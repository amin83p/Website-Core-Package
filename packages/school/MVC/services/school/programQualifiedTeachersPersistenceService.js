'use strict';

const schoolDataService = require('./schoolDataService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const teacherTeachingQualificationsService = require('./teacherTeachingQualificationsService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { SECTIONS, OPERATIONS } = require('../../../config/accessConstants');
const adminAuthority = requireCoreModule('MVC/services/adminAuthorityService');
const { createTransactionContext } = requireCoreModule('MVC/services/transactionContextService');

async function canManageProgramQualifiedTeachers(reqUser) {
  return adminAuthority.isAdminForRequestAsync(
    reqUser,
    SECTIONS.SCHOOL_TEACHERS,
    OPERATIONS.UPDATE,
    { section: { id: SECTIONS.SCHOOL_TEACHERS } }
  );
}

async function loadScopedTeachersAndCatalog(reqUser, orgId) {
  const publicOrgId = toPublicId(orgId);
  const [allTeachers, programs, departments] = await Promise.all([
    schoolDataService.fetchAllData('teachers', {}, reqUser),
    schoolDataService.fetchAllData('programs', {}, reqUser),
    schoolDataService.fetchAllData('departments', {}, reqUser)
  ]);
  const scopedTeachers = (Array.isArray(allTeachers) ? allTeachers : [])
    .filter((row) => idsEqual(row?.orgId, publicOrgId));
  return {
    orgId: publicOrgId,
    scopedTeachers,
    catalogContext: { orgId: publicOrgId, programs, departments }
  };
}

async function buildTeacherNameById(reqUser, scopedTeachers) {
  const teachers = Array.isArray(scopedTeachers) ? scopedTeachers : [];
  const personById = await schoolPersonAccessService.buildPersonByIdMap({
    reqUser,
    personIds: teachers.map((row) => row.personId)
  });
  const teacherNameById = {};
  teachers.forEach((teacher) => {
    const teacherId = String(teacher?.id || '').trim();
    if (!teacherId) return;
    const person = personById.get(toPublicId(teacher.personId));
    teacherNameById[teacherId] = schoolPersonAccessService.formatPersonName(person, teacherId);
  });
  return teacherNameById;
}

function mergePartialQualifiedTeacherRows(existingItems, partialRows) {
  const existing = Array.isArray(existingItems) ? existingItems : [];
  const partial = Array.isArray(partialRows) ? partialRows : [];
  const partialQualificationIds = new Set(
    partial.map((row) => String(row?.qualificationId || row?.id || '').trim()).filter(Boolean)
  );
  const partialTeacherIds = new Set(
    partial.map((row) => String(row?.teacherId || '').trim()).filter(Boolean)
  );
  const partialPreviousTeacherIds = new Set(
    partial.map((row) => String(row?.previousTeacherId || '').trim()).filter(Boolean)
  );
  const toDesired = (row) => ({
    teacherId: String(row?.teacherId || '').trim(),
    qualificationId: String(row?.qualificationId || row?.id || '').trim(),
    effectiveFrom: String(row?.effectiveFrom || '').trim(),
    effectiveTo: String(row?.effectiveTo || '').trim(),
    notes: String(row?.notes || '').trim()
  });
  const kept = existing
    .filter((row) => {
      const qualificationId = String(row?.qualificationId || row?.id || '').trim();
      const teacherId = String(row?.teacherId || '').trim();
      if (qualificationId && partialQualificationIds.has(qualificationId)) return false;
      if (partialPreviousTeacherIds.has(teacherId)) return false;
      if (partialTeacherIds.has(teacherId)) return false;
      return true;
    })
    .map(toDesired);
  return [...kept, ...partial.map(toDesired).filter((row) => row.teacherId)];
}

function cloneTeachersWithQualifications(scopedTeachers) {
  return (Array.isArray(scopedTeachers) ? scopedTeachers : []).map((row) => ({
    ...row,
    teachingQualifications: Array.isArray(row?.teachingQualifications)
      ? row.teachingQualifications.map((qualification) => ({ ...qualification }))
      : []
  }));
}

function computeProgramQualifiedTeacherUpdates({
  scopedTeachers,
  catalogContext,
  programId,
  departmentId,
  desiredRows,
  departmentChanged = false,
  oldDepartmentId = '',
  newDepartmentId = '',
  teacherNameById = {}
} = {}) {
  const progId = String(programId || '').trim();
  const deptId = String(departmentId || newDepartmentId || '').trim();
  const teachersBefore = cloneTeachersWithQualifications(scopedTeachers);
  let workingTeachers = teachersBefore.map((row) => ({
    ...row,
    teachingQualifications: row.teachingQualifications.map((qualification) => ({ ...qualification }))
  }));

  if (departmentChanged && progId && deptId) {
    workingTeachers = teacherTeachingQualificationsService.migrateProgramQualificationDepartment(
      workingTeachers,
      progId,
      deptId
    );
  }

  const updateMap = new Map();

  if (departmentChanged) {
    const migratedById = new Map(workingTeachers.map((row) => [String(row.id || '').trim(), row]));
    teachersBefore.forEach((before) => {
      const teacherId = String(before?.id || '').trim();
      if (!teacherId) return;
      const after = migratedById.get(teacherId);
      if (!after) return;
      if (JSON.stringify(before.teachingQualifications) !== JSON.stringify(after.teachingQualifications)) {
        updateMap.set(teacherId, {
          teacherId,
          beforeTeachingQualifications: before.teachingQualifications,
          teachingQualifications: after.teachingQualifications
        });
      }
    });
  }

  if (Array.isArray(desiredRows)) {
    const reconcileUpdates = teacherTeachingQualificationsService.reconcileProgramQualifications({
      teachers: workingTeachers,
      programId: progId,
      departmentId: deptId,
      desiredRows,
      catalogContext,
      teacherNameById
    });
    const beforeById = new Map(teachersBefore.map((row) => [String(row.id || '').trim(), row]));
    reconcileUpdates.forEach((update) => {
      const teacherId = String(update.teacherId || '').trim();
      if (!teacherId) return;
      const before = beforeById.get(teacherId);
      updateMap.set(teacherId, {
        teacherId,
        beforeTeachingQualifications: Array.isArray(before?.teachingQualifications)
          ? before.teachingQualifications
          : [],
        teachingQualifications: update.teachingQualifications
      });
    });
  }

  return [...updateMap.values()];
}

async function applyTeacherQualificationUpdates({
  reqUser,
  updates,
  transactionContext = null,
  transactionName = 'program_qualified_teachers_save',
  transactionMetadata = {}
} = {}) {
  const list = Array.isArray(updates) ? updates : [];
  if (!list.length) return { applied: 0 };

  const ownsTransaction = !transactionContext;
  const txContext = transactionContext || createTransactionContext({
    name: transactionName,
    metadata: transactionMetadata
  });

  for (const update of list) {
    const teacherId = String(update.teacherId || '').trim();
    if (!teacherId) continue;
    const before = Array.isArray(update.beforeTeachingQualifications)
      ? update.beforeTeachingQualifications
      : [];
    await schoolDataService.updateData(
      'teachers',
      teacherId,
      { teachingQualifications: update.teachingQualifications },
      reqUser,
      { transactionContext: txContext }
    );
    txContext.addCompensation(async () => {
      await schoolDataService.updateData(
        'teachers',
        teacherId,
        { teachingQualifications: before },
        reqUser
      );
    }, { type: 'restore_teacher_qualifications', teacherId });
  }

  if (ownsTransaction) {
    await txContext.commit({ flow: transactionName, ...transactionMetadata });
  }
  return { applied: list.length, transactionContext: txContext };
}

async function listQualifiedTeachersForProgram({
  reqUser,
  orgId,
  programId,
  departmentId = '',
  checkStartDate = '',
  checkEndDate = ''
} = {}) {
  const progId = String(programId || '').trim();
  if (!progId) return [];
  const deptId = String(departmentId || '').trim();
  const { scopedTeachers } = await loadScopedTeachersAndCatalog(reqUser, orgId);
  const personById = await schoolPersonAccessService.buildPersonByIdMap({
    reqUser,
    personIds: scopedTeachers.map((row) => row.personId)
  });
  const teacherById = new Map(
    scopedTeachers.map((row) => [String(row?.id || '').trim(), row]).filter(([id]) => id)
  );
  const teacherNameById = {};
  scopedTeachers.forEach((teacher) => {
    const teacherId = String(teacher?.id || '').trim();
    if (!teacherId) return;
    const person = personById.get(toPublicId(teacher.personId));
    teacherNameById[teacherId] = schoolPersonAccessService.formatPersonName(person, teacherId);
  });

  const rows = teacherTeachingQualificationsService.listQualificationRowsForProgram(scopedTeachers, {
    programId: progId,
    departmentId: deptId,
    teacherNameById
  });

  const checkStart = String(checkStartDate || '').trim();
  const checkEnd = String(checkEndDate || '').trim();

  return rows.map((row) => {
    const teacher = teacherById.get(String(row.teacherId || '').trim());
    const teacherStatus = String(teacher?.status || 'Active').trim();
    const qualification = {
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo
    };
    const activeForCheckRange = checkStart
      ? teacherTeachingQualificationsService.qualificationActiveInRange(qualification, checkStart, checkEnd || checkStart)
      : null;
    const teacherRecordActive = teacherTeachingQualificationsService.isActiveTeacherRecord(teacher || {});
    return {
      ...row,
      teacherStatus,
      teacherRecordActive,
      activeForCheckRange: activeForCheckRange === null
        ? teacherRecordActive
        : (teacherRecordActive && activeForCheckRange === true)
    };
  });
}

async function saveQualifiedTeachersForProgram({
  reqUser,
  orgId,
  programId,
  departmentId,
  qualifiedTeachers,
  partialSave = false
} = {}) {
  const progId = String(programId || '').trim();
  if (!progId) {
    const error = new Error('programId is required.');
    error.statusCode = 400;
    throw error;
  }
  const payloadRows = Array.isArray(qualifiedTeachers) ? qualifiedTeachers : null;
  if (!payloadRows) {
    const error = new Error('Invalid qualified teachers payload.');
    error.statusCode = 400;
    throw error;
  }
  const deptId = String(departmentId || '').trim();
  if (!deptId) {
    const error = new Error('departmentId is required.');
    error.statusCode = 400;
    throw error;
  }

  const { scopedTeachers, catalogContext } = await loadScopedTeachersAndCatalog(reqUser, orgId);
  const teacherNameById = await buildTeacherNameById(reqUser, scopedTeachers);
  let desiredRows = payloadRows;
  if (partialSave === true) {
    const existingItems = await listQualifiedTeachersForProgram({
      reqUser,
      orgId,
      programId: progId,
      departmentId: deptId
    });
    desiredRows = mergePartialQualifiedTeacherRows(existingItems, payloadRows);
  }
  let updates;
  try {
    updates = computeProgramQualifiedTeacherUpdates({
      scopedTeachers,
      catalogContext,
      programId: progId,
      departmentId: deptId,
      desiredRows,
      teacherNameById
    });
  } catch (error) {
    if (Array.isArray(error?.details) && error.details.length) throw error;
    const aggregate = new Error(error?.message || 'Unable to save qualified teachers.');
    aggregate.statusCode = error?.statusCode || 400;
    aggregate.details = [error?.message].filter(Boolean);
    throw aggregate;
  }
  await applyTeacherQualificationUpdates({
    reqUser,
    updates,
    transactionName: 'tpsa_program_qualified_teachers_save',
    transactionMetadata: { programId: progId }
  });
  return { updatedTeacherCount: updates.length };
}

module.exports = {
  canManageProgramQualifiedTeachers,
  loadScopedTeachersAndCatalog,
  buildTeacherNameById,
  mergePartialQualifiedTeacherRows,
  computeProgramQualifiedTeacherUpdates,
  applyTeacherQualificationUpdates,
  listQualifiedTeachersForProgram,
  saveQualifiedTeachersForProgram
};