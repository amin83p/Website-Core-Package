'use strict';

const schoolDataService = require('./schoolDataService');
const schoolRepositories = require('../../repositories/school');
const classEnrollmentDeleteService = require('./classEnrollmentDeleteService');
const rollingEnrollmentSessionAlignmentService = require('./rollingEnrollmentSessionAlignmentService');
const registrationIntegrityService = require('./registrationIntegrityService');
const { isVoidPolicy } = require('./schoolDeletionPolicyRegistry');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const adminAuthorityService = requireCoreModule('MVC/services/adminAuthorityService');

const RELATED_PURGE_ENTITY_TYPES = Object.freeze([
  'examAssignments',
  'examAllocations',
  'reportInstances',
  'sessionStudentCases'
]);

let dependencies = {
  adminAuthorityService,
  schoolDataService,
  schoolRepositories,
  classEnrollmentDeleteService,
  rollingEnrollmentSessionAlignmentService,
  registrationIntegrityService
};

function surveyReferencesEnrollmentPeriod(survey, periodId) {
  const want = toPublicId(periodId);
  if (!survey || !want) return false;
  const enrollments = Array.isArray(survey.enrollments) ? survey.enrollments : [];
  if (enrollments.some((row) => idsEqual(row?.enrollmentPeriodId, want))) return true;
  const programs = Array.isArray(survey.programs) ? survey.programs : [];
  return programs.some((program) => (
    Array.isArray(program?.instructors)
    && program.instructors.some((instructor) => idsEqual(instructor?.enrollmentPeriodId, want))
  ));
}

async function listPostTrainingSurveyIdsForPeriod(periodId, reqUser) {
  const rows = await dependencies.schoolDataService.fetchData('postTrainingSurveys', { page: 1, pageSize: 5000 }, reqUser);
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => surveyReferencesEnrollmentPeriod(row, periodId))
    .map((row) => toPublicId(row?.id))
    .filter(Boolean);
}

async function purgeEntityRows(entityType, rows, reqUser, options = {}) {
  const deleted = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = toPublicId(row?.id);
    if (!id) continue;
    if (isVoidPolicy(entityType)) {
      await dependencies.schoolDataService.deleteData(entityType, id, reqUser, {
        ...options,
        skipDeletionGuard: true,
        voidReason: options.reason || 'Removed with void enrollment purge.'
      });
    } else if (typeof dependencies.schoolDataService.purgeData === 'function') {
      try {
        await dependencies.schoolDataService.purgeData(entityType, id, reqUser, { ...options, skipDeletionGuard: true });
      } catch (error) {
        await dependencies.schoolDataService.deleteData(entityType, id, reqUser, { ...options, skipDeletionGuard: true });
      }
    } else {
      await dependencies.schoolDataService.deleteData(entityType, id, reqUser, { ...options, skipDeletionGuard: true });
    }
    deleted.push(id);
  }
  return deleted;
}

function assertSuperAdmin(reqUser) {
  if (!dependencies.adminAuthorityService.isSuperAdmin(reqUser)) {
    const error = new Error('Only a super user can permanently remove void enrollments.');
    error.statusCode = 403;
    throw error;
  }
}

function assertVoidEnrollmentPeriod(period) {
  const status = String(period?.status || '').trim().toLowerCase();
  if (status !== 'void') {
    const error = new Error('Only void enrollment periods can be permanently removed.');
    error.statusCode = 400;
    throw error;
  }
}

function assertNoPostedTransactions(period) {
  const postedTransactionIds = Array.isArray(period?.transactionSummary?.postedTransactionIds)
    ? period.transactionSummary.postedTransactionIds.map((id) => toPublicId(id)).filter(Boolean)
    : [];
  if (postedTransactionIds.length) {
    const error = new Error('Rollback or clear posted enrollment transactions before permanently removing this void enrollment.');
    error.statusCode = 400;
    error.code = 'ENROLLMENT_POSTED';
    throw error;
  }
}

async function purgeVoidEnrollmentPeriod({
  periodId,
  periodRow = null,
  classRow = null,
  reqUser,
  accessContext = null,
  reason = ''
} = {}) {
  assertSuperAdmin(reqUser);
  const periodToken = toPublicId(periodId);
  if (!periodToken) {
    const error = new Error('periodId is required.');
    error.statusCode = 400;
    throw error;
  }

  const loadContext = accessContext && typeof accessContext === 'object'
    ? { ...accessContext, includeVoided: true }
    : { includeVoided: true };
  const period = periodRow || await dependencies.schoolDataService.getDataById(
    'classEnrollmentPeriods',
    periodToken,
    reqUser,
    loadContext
  );
  if (!period) {
    const error = new Error('Enrollment period not found.');
    error.statusCode = 404;
    throw error;
  }
  assertVoidEnrollmentPeriod(period);
  assertNoPostedTransactions(period);

  const classData = classRow || await dependencies.schoolDataService.getDataById(
    'classes',
    period.classId,
    reqUser,
    loadContext
  );
  if (!classData) {
    const error = new Error('Class not found for this enrollment period.');
    error.statusCode = 404;
    throw error;
  }

  const lockedSessions = await dependencies.classEnrollmentDeleteService.findLockedSessionsForEnrollment(
    period,
    classData,
    reqUser
  );
  if (lockedSessions.length) {
    const error = new Error('One or more class sessions overlapping this enrollment are locked by an approved timesheet.');
    error.statusCode = 400;
    error.code = 'TIMESHEET_LOCKED_SESSION';
    throw error;
  }

  const academicEntryIds = await dependencies.registrationIntegrityService.discoverRollingClassEnrollmentLedgerEntryIds({
    periodId: periodToken,
    classId: period?.classId,
    studentId: period?.studentId,
    reqUser
  });
  if (academicEntryIds.length) {
    const error = new Error('Cannot purge this void enrollment because academic ledger entries are linked to it.');
    error.statusCode = 400;
    error.code = 'ACADEMIC_LEDGER_LINKED';
    throw error;
  }

  const deleteOptions = {
    accessContext: loadContext,
    orgId: toPublicId(classData.orgId || period.orgId),
    reason: String(reason || '').trim() || 'Void enrollment permanently removed by super user.'
  };

  const deletedCounts = {
    examAssignments: 0,
    examAllocations: 0,
    reportInstances: 0,
    sessionStudentCases: 0,
    postTrainingSurveys: 0,
    classEnrollmentPeriods: 0
  };

  const related = await dependencies.classEnrollmentDeleteService.listRelatedEnrollmentRecordsInWindow(
    period,
    classData,
    reqUser
  );
  for (const entityType of RELATED_PURGE_ENTITY_TYPES) {
    const deletedIds = await purgeEntityRows(entityType, related[entityType], reqUser, deleteOptions);
    deletedCounts[entityType] = deletedIds.length;
  }

  const surveyIds = await listPostTrainingSurveyIdsForPeriod(periodToken, reqUser);
  for (const surveyId of surveyIds) {
    await dependencies.schoolDataService.deleteData('postTrainingSurveys', surveyId, reqUser, {
      ...deleteOptions,
      skipDeletionGuard: true
    });
    deletedCounts.postTrainingSurveys += 1;
  }

  await dependencies.rollingEnrollmentSessionAlignmentService.purgePersonFromEnrollmentWindowRosters({
    classId: period?.classId || classData?.id,
    personId: period?.personId || period?.studentId,
    startDate: period?.startDate,
    endDate: period?.endDate,
    reqUser
  });

  await dependencies.schoolRepositories.classEnrollmentPeriods.remove(periodToken, deleteOptions);
  deletedCounts.classEnrollmentPeriods = 1;

  return {
    operation: 'physical-delete',
    entityType: 'classEnrollmentPeriod',
    id: periodToken,
    deletedCounts
  };
}

function __setDependenciesForTest(nextDeps = {}) {
  dependencies = { ...dependencies, ...nextDeps };
}

function __resetDependenciesForTest() {
  dependencies = {
    adminAuthorityService,
    schoolDataService,
    schoolRepositories,
    classEnrollmentDeleteService,
    rollingEnrollmentSessionAlignmentService,
    registrationIntegrityService
  };
}

module.exports = {
  purgeVoidEnrollmentPeriod,
  surveyReferencesEnrollmentPeriod,
  __setDependenciesForTest,
  __resetDependenciesForTest
};