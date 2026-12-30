const schoolDataService = require('./schoolDataService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { resolveOrgTodayFromContext } = requireCoreModule('MVC/utils/timezoneUtils');
const classEnrollmentSessionApplicabilityService = require('./classEnrollmentSessionApplicabilityService');

const OPEN_PERIOD_STATUSES = new Set(['active', 'planned']);
const REPORT_ROSTER_OPEN_STATUSES = Object.freeze(['active', 'planned', 'to_be_confirmed']);
const HISTORICAL_ROLLING_ROSTER_STATUSES = Object.freeze(['active', 'planned', 'completed']);
/** Student attendance reports: include closed withdrawals that overlap the report window. */
const STUDENT_ATTENDANCE_REPORT_ROSTER_STATUSES = Object.freeze([
  'active',
  'planned',
  'completed',
  'withdrawn'
]);
/** Closed enrollments that still count when their effective dates overlap a report assignment window. */
const REPORT_ASSIGNMENT_PICKER_HISTORICAL_STATUSES = Object.freeze([
  'active',
  'planned',
  'to_be_confirmed',
  'completed',
  'withdrawn'
]);

function normalizeStatus(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizeDateOnly(value) {
  const token = String(value || '').trim();
  if (!token) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  const parsed = new Date(token);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

function getReferenceDate(referenceDate = '', orgToday = '', reqUser = null) {
  return normalizeDateOnly(referenceDate)
    || normalizeDateOnly(orgToday)
    || resolveOrgTodayFromContext({ orgToday, user: reqUser });
}

function isOpenCanonicalPeriod(row, referenceDate = '') {
  const status = normalizeStatus(row?.status);
  if (!OPEN_PERIOD_STATUSES.has(status)) return false;
  const day = getReferenceDate(referenceDate);
  const start = normalizeDateOnly(row?.startDate);
  const end = classEnrollmentSessionApplicabilityService.periodEffectiveEndDate(row);
  if (start && start > day && status !== 'planned') return false;
  if (end && end < day) return false;
  return true;
}

function parseWindowDates({
  sessionDates = [],
  startDate = '',
  endDate = '',
  orgToday = ''
} = {}) {
  const candidates = [];
  (Array.isArray(sessionDates) ? sessionDates : []).forEach((value) => {
    const normalized = normalizeDateOnly(value);
    if (normalized) candidates.push(normalized);
  });
  const normalizedStart = normalizeDateOnly(startDate);
  const normalizedEnd = normalizeDateOnly(endDate);
  if (normalizedStart) candidates.push(normalizedStart);
  if (normalizedEnd) candidates.push(normalizedEnd);
  if (!candidates.length) {
    const today = normalizeDateOnly(orgToday) || resolveOrgTodayFromContext({ orgToday });
    return { start: today, end: today };
  }
  candidates.sort();
  return {
    start: normalizedStart || candidates[0],
    end: normalizedEnd || candidates[candidates.length - 1]
  };
}

function periodOverlapsWindow(row, windowStart, windowEnd, allowedStatuses = OPEN_PERIOD_STATUSES) {
  const status = normalizeStatus(row?.status);
  const statusSet = allowedStatuses instanceof Set
    ? allowedStatuses
    : (Array.isArray(allowedStatuses)
      ? new Set(allowedStatuses.map((value) => normalizeStatus(value)).filter(Boolean))
      : OPEN_PERIOD_STATUSES);
  if (!statusSet.has(status)) return false;
  const start = normalizeDateOnly(row?.startDate);
  const end = classEnrollmentSessionApplicabilityService.periodEffectiveEndDate(row);
  if (!start) return false;
  const normalizedStart = normalizeDateOnly(windowStart);
  const normalizedEnd = normalizeDateOnly(windowEnd);
  if (!normalizedStart || !normalizedEnd) return false;
  return start <= normalizedEnd && end >= normalizedStart;
}

async function loadCanonicalOrgPeriods({ reqUser, activeOrgId }) {
  const targetOrgId = toPublicId(activeOrgId);
  if (!targetOrgId) return [];
  const rows = await schoolDataService.getClassEnrollmentPeriodsByOrg(targetOrgId, reqUser);
  return (Array.isArray(rows) ? rows : []).filter((row) => idsEqual(row?.orgId, targetOrgId));
}

function buildCountMapFromCanonical(rows = [], referenceDate = '') {
  const map = new Map();
  (Array.isArray(rows) ? rows : [])
    .filter((row) => isOpenCanonicalPeriod(row, referenceDate))
    .forEach((row) => {
      const classId = toPublicId(row?.classId);
      if (!classId) return;
      map.set(classId, (map.get(classId) || 0) + 1);
    });
  return map;
}

function isRollingClassItem(classItem = {}) {
  return normalizeStatus(classItem?.registrationMode) === 'rolling';
}

function getReportRosterStatusesForClass(classItem = {}) {
  return isRollingClassItem(classItem)
    ? STUDENT_ATTENDANCE_REPORT_ROSTER_STATUSES
    : REPORT_ROSTER_OPEN_STATUSES;
}

/** Report assignment picker: include closed periods that overlap the row's report window. */
function getAssignmentPickerRosterStatusesForClass(classItem = {}) {
  return isRollingClassItem(classItem)
    ? Object.freeze(['active', 'planned', 'completed', 'withdrawn'])
    : REPORT_ASSIGNMENT_PICKER_HISTORICAL_STATUSES;
}

const classEnrollmentReadService = {
  HISTORICAL_ROLLING_ROSTER_STATUSES,
  STUDENT_ATTENDANCE_REPORT_ROSTER_STATUSES,
  REPORT_ASSIGNMENT_PICKER_HISTORICAL_STATUSES,
  getReportRosterStatusesForClass,
  getAssignmentPickerRosterStatusesForClass,
  isRollingClassItem,

  async listActiveStudentIdsForClass({
    classId,
    classItem = null,
    reqUser,
    activeOrgId = '',
    sessionDates = [],
    startDate = '',
    endDate = '',
    prefetchedPeriods = null,
    canonicalStatuses = null,
    orgToday = ''
  } = {}) {
    const normalizedClassId = toPublicId(classId || classItem?.id);
    if (!normalizedClassId) return { source: 'none', studentIds: new Set(), usedFallback: false };

    const canonicalRows = Array.isArray(prefetchedPeriods)
      ? prefetchedPeriods
      : await schoolDataService.getClassEnrollmentPeriodsByClassId(normalizedClassId, reqUser);
    const scopedCanonicalRows = (Array.isArray(canonicalRows) ? canonicalRows : []).filter((row) => {
      if (!activeOrgId) return true;
      return idsEqual(row?.orgId, activeOrgId);
    });
    if (!scopedCanonicalRows.length) {
      return { source: 'canonical', studentIds: new Set(), usedFallback: false };
    }

    const window = parseWindowDates({ sessionDates, startDate, endDate, orgToday: orgToday || reqUser?.orgToday });
    const normalizedStatusSet = Array.isArray(canonicalStatuses) && canonicalStatuses.length
      ? new Set(canonicalStatuses.map((value) => normalizeStatus(value)).filter(Boolean))
      : OPEN_PERIOD_STATUSES;
    const canonicalSet = new Set(
      scopedCanonicalRows
        .filter((row) => periodOverlapsWindow(row, window.start, window.end, normalizedStatusSet))
        .map((row) => toPublicId(row?.studentId))
        .filter(Boolean)
    );

    return { source: 'canonical', studentIds: canonicalSet, usedFallback: false };
  },

  async listPersonIdsOverlappingEnrollmentWindow({
    classId,
    classItem = null,
    reqUser,
    activeOrgId = '',
    sessionDates = [],
    startDate = '',
    endDate = '',
    canonicalStatuses = null,
    studentToPersonMap = new Map(),
    orgToday = ''
  } = {}) {
    const snapshot = await classEnrollmentReadService.listActiveStudentIdsForClass({
      classId,
      classItem,
      reqUser,
      activeOrgId,
      sessionDates,
      startDate,
      endDate,
      canonicalStatuses,
      orgToday
    });
    const personIds = new Set();
    const studentIds = snapshot.studentIds instanceof Set ? snapshot.studentIds : new Set();
    const map = studentToPersonMap instanceof Map ? studentToPersonMap : new Map();
    studentIds.forEach((id) => {
      const studentId = String(id || '').trim();
      if (!studentId) return;
      const personId = String(map.get(studentId) || studentId).trim();
      if (personId) personIds.add(personId);
    });
    return {
      source: snapshot.source,
      personIds,
      usedFallback: Boolean(snapshot.usedFallback)
    };
  },

  periodOverlapsWindow,

  async buildClassEnrollmentCountMap({
    classes = [],
    reqUser,
    activeOrgId = '',
    referenceDate = ''
  } = {}) {
    const canonicalRows = await loadCanonicalOrgPeriods({ reqUser, activeOrgId });
    return {
      source: 'canonical',
      map: buildCountMapFromCanonical(canonicalRows, referenceDate),
      usedFallback: false
    };
  },

  async listClassStudentMatchesForReportWindow({
    reqUser,
    activeOrgId = '',
    startDate = '',
    endDate = '',
    selectedStudentRecordIds = [],
    canonicalStatuses = HISTORICAL_ROLLING_ROSTER_STATUSES
  } = {}) {
    const studentIdSet = new Set(
      (Array.isArray(selectedStudentRecordIds) ? selectedStudentRecordIds : [])
        .map((id) => toPublicId(id))
        .filter(Boolean)
    );
    const matchesByClassId = new Map();
    if (!studentIdSet.size) {
      return { source: 'none', matchesByClassId };
    }

    const canonicalRows = await loadCanonicalOrgPeriods({ reqUser, activeOrgId });
    const normalizedStatusSet = Array.isArray(canonicalStatuses) && canonicalStatuses.length
      ? new Set(canonicalStatuses.map((value) => normalizeStatus(value)).filter(Boolean))
      : OPEN_PERIOD_STATUSES;
    const windowStart = normalizeDateOnly(startDate);
    const windowEnd = normalizeDateOnly(endDate);
    if (!windowStart || !windowEnd) {
      return { source: 'canonical', matchesByClassId };
    }

    canonicalRows.forEach((row) => {
      const studentId = toPublicId(row?.studentId);
      if (!studentId || !studentIdSet.has(studentId)) return;
      if (!periodOverlapsWindow(row, windowStart, windowEnd, normalizedStatusSet)) return;
      const classId = toPublicId(row?.classId);
      if (!classId) return;
      if (!matchesByClassId.has(classId)) {
        matchesByClassId.set(classId, new Set());
      }
      matchesByClassId.get(classId).add(studentId);
    });

    return { source: 'canonical', matchesByClassId };
  },

  async getActiveClassIdsForStudent({
    studentId,
    classes = [],
    reqUser,
    activeOrgId = '',
    referenceDate = '',
    excludeEnrollmentPeriodId = ''
  } = {}) {
    const normalizedStudentId = toPublicId(studentId);
    if (!normalizedStudentId) return { source: 'none', classIds: new Set(), usedFallback: false };

    const canonicalRows = await loadCanonicalOrgPeriods({ reqUser, activeOrgId });
    const excludedPeriodId = toPublicId(excludeEnrollmentPeriodId);
    const openRows = canonicalRows
      .filter((row) => idsEqual(row?.studentId, normalizedStudentId))
      .filter((row) => isOpenCanonicalPeriod(row, referenceDate));
    const canonicalSet = new Set(
      openRows
        .map((row) => toPublicId(row?.classId))
        .filter(Boolean)
    );

    if (excludedPeriodId) {
      const excludedRow = openRows.find((row) => idsEqual(row?.id, excludedPeriodId));
      if (excludedRow) {
        const excludedClassId = toPublicId(excludedRow?.classId);
        const hasOtherOpenOnClass = openRows.some((row) =>
          idsEqual(row?.classId, excludedClassId) && !idsEqual(row?.id, excludedPeriodId)
        );
        if (!hasOtherOpenOnClass && excludedClassId) {
          canonicalSet.delete(excludedClassId);
        }
      }
    }

    return { source: 'canonical', classIds: canonicalSet, usedFallback: false };
  },

  async hasActiveEnrollmentForStudentInClass({
    classId,
    studentId,
    classItem = null,
    reqUser,
    activeOrgId = '',
    referenceDate = ''
  } = {}) {
    const normalizedClassId = toPublicId(classId || classItem?.id);
    const normalizedStudentId = toPublicId(studentId);
    if (!normalizedClassId || !normalizedStudentId) return { exists: false, source: 'none', row: null };
    const canonicalRows = await schoolDataService.getClassEnrollmentPeriodsByClassId(normalizedClassId, reqUser);
    const scopedCanonicalRows = (Array.isArray(canonicalRows) ? canonicalRows : []).filter((row) => {
      if (!activeOrgId) return true;
      return idsEqual(row?.orgId, activeOrgId);
    });
    const canonicalMatch = scopedCanonicalRows.find((row) =>
      idsEqual(row?.studentId, normalizedStudentId) &&
      isOpenCanonicalPeriod(row, referenceDate)
    );
    return { exists: Boolean(canonicalMatch), source: 'canonical', row: canonicalMatch || null, usedFallback: false };
  },

  async discoverClassEnrollmentRowsByRegistrationId({
    registrationId,
    reqUser,
    activeOrgId = '',
    classes = []
  } = {}) {
    const normalizedRegistrationId = String(registrationId || '').trim();
    if (!normalizedRegistrationId) return { source: 'none', rows: [] };
    const canonicalRows = await loadCanonicalOrgPeriods({ reqUser, activeOrgId });

    const canonicalMatches = canonicalRows
      .filter((row) =>
        idsEqual(row?.authorizationRef || '', normalizedRegistrationId) ||
        String(row?.reasonStart || '').includes(normalizedRegistrationId) ||
        String(row?.reasonEnd || '').includes(normalizedRegistrationId)
      )
      .map((row) => ({
        classId: String(row?.classId || '').trim(),
        enrollmentId: String(row?.id || '').trim()
      }))
      .filter((row) => row.classId && row.enrollmentId);

    return { source: 'canonical', rows: canonicalMatches, usedFallback: false };
  }
};

module.exports = classEnrollmentReadService;
