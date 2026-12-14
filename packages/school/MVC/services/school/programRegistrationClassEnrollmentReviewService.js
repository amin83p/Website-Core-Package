const schoolRepositories = require('../../repositories/school');
const dataService = require('./schoolDataService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

function normalizeStatus(status) {
  return String(status || '').trim().toLowerCase();
}

function classAllowsProgramId(classRow, programId) {
  const targetProgramId = toPublicId(programId);
  if (!targetProgramId) return false;
  const allowed = Array.isArray(classRow?.allowedProgramTerms) ? classRow.allowedProgramTerms : [];
  if (!allowed.length) return true;
  return allowed.some((row) => idsEqual(row?.programId, targetProgramId));
}

function describeClassProgramLabels(classRow, programMap = new Map()) {
  const allowed = Array.isArray(classRow?.allowedProgramTerms) ? classRow.allowedProgramTerms : [];
  if (!allowed.length) return [];
  return allowed.map((row) => {
    const programId = toPublicId(row?.programId);
    const fromClass = [String(row?.programCode || '').trim(), String(row?.programName || '').trim()].filter(Boolean).join(' - ');
    const fromCatalog = programMap.get(programId);
    const fromCatalogLabel = fromCatalog
      ? [String(fromCatalog?.code || '').trim(), String(fromCatalog?.name || '').trim()].filter(Boolean).join(' - ')
      : '';
    return {
      programId: programId || '',
      label: fromClass || fromCatalogLabel || programId || '-'
    };
  });
}

function classifyEnrollmentPeriodForProgramRollback(period, programId, classById, programMap = new Map()) {
  const isBlockingStatus = schoolRepositories.isBlockingClassEnrollmentForProgramRollback
    ? schoolRepositories.isBlockingClassEnrollmentForProgramRollback(period?.status)
    : !['withdrawn', 'cancelled', 'archived', 'error', 'void', 'rolled_back'].includes(normalizeStatus(period?.status));

  const enrollmentProgramId = toPublicId(period?.programId);
  const targetProgramId = toPublicId(programId);
  const classId = toPublicId(period?.classId);
  const classRow = classById.get(classId) || null;

  const enrollmentProgram = programMap.get(enrollmentProgramId);
  const enrollmentProgramLabel = enrollmentProgram
    ? [String(enrollmentProgram?.code || '').trim(), String(enrollmentProgram?.name || '').trim()].filter(Boolean).join(' - ')
    : enrollmentProgramId;

  const classLabel = String(classRow?.title || classRow?.name || classId || '').trim() || classId || '-';
  const classCurrentPrograms = describeClassProgramLabels(classRow, programMap);
  const classCurrentProgramsLabel = classCurrentPrograms.map((row) => row.label).filter(Boolean).join('; ') || '-';

  const matchesRegistrationProgram = Boolean(targetProgramId && idsEqual(enrollmentProgramId, targetProgramId));
  let rollbackImpact = 'not_applicable';
  if (isBlockingStatus && matchesRegistrationProgram) {
    if (!classRow) {
      rollbackImpact = ['completed', 'cancelled', 'withdrawn', 'archived'].includes(normalizeStatus(period?.status))
        ? 'stale'
        : 'blocks';
    } else if (classAllowsProgramId(classRow, targetProgramId)) {
      rollbackImpact = 'blocks';
    } else {
      rollbackImpact = 'stale';
    }
  }

  return {
    enrollmentPeriodId: toPublicId(period?.id),
    classId,
    classLabel,
    status: String(period?.status || '').trim() || '-',
    enrollmentProgramId,
    enrollmentProgramLabel: enrollmentProgramLabel || '-',
    classCurrentPrograms,
    classCurrentProgramsLabel,
    matchesRegistrationProgram,
    isBlockingStatus,
    rollbackImpact,
    blocksProgramRollback: rollbackImpact === 'blocks'
  };
}

async function loadClassMapForPeriods(periods, reqUser) {
  const classIds = [...new Set((Array.isArray(periods) ? periods : [])
    .map((row) => toPublicId(row?.classId))
    .filter(Boolean))];
  const classById = new Map();
  await Promise.all(classIds.map(async (classId) => {
    try {
      const row = await dataService.getDataById('classes', classId, reqUser);
      if (row) classById.set(classId, row);
    } catch (_error) {
      /* ignore inaccessible class */
    }
  }));
  return classById;
}

async function listCandidateEnrollmentPeriods(studentId, programId, options = {}) {
  const normalizedStudentId = toPublicId(studentId);
  const normalizedProgramId = toPublicId(programId);
  if (!normalizedStudentId || !normalizedProgramId) return [];

  const orgId = options?.orgId ? toPublicId(options.orgId) : '';
  const rows = await schoolRepositories.classEnrollmentPeriods.list({
    query: {
      studentId__eq: normalizedStudentId,
      programId__eq: normalizedProgramId,
      ...(orgId ? { orgId__eq: orgId } : {})
    },
    scope: { canViewAll: true }
  });
  return Array.isArray(rows) ? rows : [];
}

async function reviewClassEnrollmentsForProgramRollback(studentId, programId, options = {}) {
  const reqUser = options?.reqUser || null;
  const programMap = options?.programMap instanceof Map ? options.programMap : new Map();
  const classByIdSeed = options?.classById instanceof Map ? options.classById : null;

  const periods = await listCandidateEnrollmentPeriods(studentId, programId, options);
  const classById = classByIdSeed || await loadClassMapForPeriods(periods, reqUser);
  const rows = periods.map((period) => classifyEnrollmentPeriodForProgramRollback(
    period,
    programId,
    classById,
    programMap
  ));

  const blockingRows = rows.filter((row) => row.blocksProgramRollback);
  const staleRows = rows.filter((row) => row.rollbackImpact === 'stale');
  const inactiveRows = rows.filter((row) => !row.isBlockingStatus);

  return {
    rows,
    blockingRows,
    staleRows,
    inactiveRows,
    blockingCount: blockingRows.length,
    staleCount: staleRows.length
  };
}

async function countBlockingClassEnrollments(studentId, programId, options = {}) {
  const review = await reviewClassEnrollmentsForProgramRollback(studentId, programId, options);
  return review.blockingCount;
}

async function findBlockingClassEnrollments(studentId, programId, options = {}) {
  const limit = Number(options?.limit) > 0 ? Number(options.limit) : null;
  const review = await reviewClassEnrollmentsForProgramRollback(studentId, programId, options);
  const periods = await listCandidateEnrollmentPeriods(studentId, programId, options);
  const periodById = new Map(periods.map((row) => [toPublicId(row?.id), row]));
  const blocking = review.blockingRows
    .map((row) => periodById.get(row.enrollmentPeriodId))
    .filter(Boolean);
  return limit ? blocking.slice(0, limit) : blocking;
}

function enrollmentPeriodBlocksProgramRollback(period, programId, classById) {
  return classifyEnrollmentPeriodForProgramRollback(period, programId, classById).blocksProgramRollback;
}

module.exports = {
  classAllowsProgramId,
  classifyEnrollmentPeriodForProgramRollback,
  reviewClassEnrollmentsForProgramRollback,
  countBlockingClassEnrollments,
  findBlockingClassEnrollments,
  enrollmentPeriodBlocksProgramRollback
};