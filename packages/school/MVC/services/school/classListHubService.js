'use strict';

const schoolDataService = require('./schoolDataService');
const weeklyReportsHubService = require('./weeklyReportsHubService');
const sessionEnrollmentContextService = require('./sessionEnrollmentContextService');
const classEnrollmentPeriodProgressService = require('./classEnrollmentPeriodProgressService');
const classEnrollmentSessionApplicabilityService = require('./classEnrollmentSessionApplicabilityService');
const sessionStatusPolicyService = require('./sessionStatusPolicyService');
const schoolStudentProfileLinkService = require('./schoolStudentProfileLinkService');
const rollingEnrollmentFunderService = require('./rollingEnrollmentFunderService');
const studentClaimNumberService = require('./studentClaimNumberService');
const scheduleEnrollStudentsService = require('./scheduleEnrollStudentsService');
const reportHubStudentDirectoryService = require('./reportHubStudentDirectoryService');
const enrollmentCompletionsHubService = require('./enrollmentCompletionsHubService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { formatPersonGenderLabel } = requireCoreModule('MVC/constants/personGenderConstants');

const {
  parseMonthKey,
  isRollingClass,
  isIncludedPeriodStatus,
  formatTeacherNames,
  buildEnrollmentPeriodNotes,
  buildEnrollmentCompletionsPersonNameMap,
  formatClbGoalCurrentFields,
  getLatestClbLevelEntry,
  resolveStudentDisplayName,
  resolveClaimNumberDisplay,
  buildFunderGroupKey,
  parseFunderFilterIdList,
  rowMatchesFunderFilter,
  resolveFilterOptions
} = enrollmentCompletionsHubService;

const CLASS_LIST_EXTRA_EXCLUDED_STATUSES = new Set(['planning']);
const ALL_ENROLLMENT_SCOPE_STATUSES = new Set(['active', 'planned', 'completed', 'withdrawn']);
const VALID_IN_MONTH_SCOPE = 'valid_in_month';
const VALID_ON_DATE_SCOPE = 'valid_on_date';
const ALL_ENROLLMENTS_SCOPE = 'all';
const PLANNING_ENROLLMENT_NOTATION = 'Planning';

function hubError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function normalizeDateOnly(value) {
  return classEnrollmentSessionApplicabilityService.normalizeDateOnly(value);
}

function normalizeEnrollmentScope(value = '') {
  const token = String(value || '').trim().toLowerCase();
  if (token === ALL_ENROLLMENTS_SCOPE) return ALL_ENROLLMENTS_SCOPE;
  if (token === VALID_ON_DATE_SCOPE) return VALID_ON_DATE_SCOPE;
  return VALID_IN_MONTH_SCOPE;
}

function resolveDefaultMonthKey(orgToday = '') {
  const today = normalizeDateOnly(orgToday) || new Date().toISOString().slice(0, 10);
  return today.slice(0, 7);
}

function resolveDefaultAsOfDate(orgToday = '') {
  return normalizeDateOnly(orgToday) || new Date().toISOString().slice(0, 10);
}

function formatAsOfDateLabel(asOfDate = '') {
  const dateOnly = normalizeDateOnly(asOfDate);
  if (!dateOnly) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOnly);
  if (!match) return dateOnly;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return dateOnly;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  });
}

function isPlanningPeriod(period = {}) {
  return String(period?.status || '').trim().toLowerCase() === 'planning';
}

function isPeriodIncludedForClassList(period = {}, enrollmentScope = VALID_IN_MONTH_SCOPE) {
  if (isPlanningPeriod(period)) return false;
  const status = String(period?.status || '').trim().toLowerCase();
  if (!status) return false;
  if (CLASS_LIST_EXTRA_EXCLUDED_STATUSES.has(status)) return false;
  if (enrollmentScope === ALL_ENROLLMENTS_SCOPE) {
    if (!ALL_ENROLLMENT_SCOPE_STATUSES.has(status)) return false;
    if (enrollmentCompletionsHubService.EXCLUDED_PERIOD_STATUSES.has(status) && status !== 'planned') {
      return false;
    }
    return true;
  }
  return isIncludedPeriodStatus(period);
}

function periodOverlapsMonth(startDate = '', endDate = '', monthStart = '', monthEnd = '') {
  const start = normalizeDateOnly(startDate);
  const effectiveEnd = normalizeDateOnly(endDate) || '9999-12-31';
  if (!start || !monthStart || !monthEnd) return false;
  return start <= monthEnd && effectiveEnd >= monthStart;
}

function filterSessionsInMonth(sessions = [], monthStart = '', monthEnd = '') {
  return (Array.isArray(sessions) ? sessions : []).filter((session) => {
    const date = normalizeDateOnly(session?.date);
    return date && date >= monthStart && date <= monthEnd;
  });
}

function hasApplicableSessionInMonth({
  stateByKey = new Map(),
  monthSessions = [],
  studentPersonId = '',
  periodId = ''
} = {}) {
  const pid = toPublicId(studentPersonId);
  const normalizedPeriodId = toPublicId(periodId);
  if (!pid || !normalizedPeriodId) return false;
  const sessions = Array.isArray(monthSessions) ? monthSessions : [];
  if (!sessions.length) return false;
  const getApplicabilityState = classEnrollmentSessionApplicabilityService.getApplicabilityState;
  for (const session of sessions) {
    const state = getApplicabilityState(stateByKey, pid, session);
    if (state?.expected === true && idsEqual(state?.periodId, normalizedPeriodId)) return true;
  }
  return false;
}

function periodCoversAsOfDate(period = {}, asOfDate = '') {
  const date = normalizeDateOnly(asOfDate);
  if (!date) return false;
  return classEnrollmentSessionApplicabilityService.periodCoversSession(
    period,
    { date },
    { honorCompletion: true }
  );
}

function filterSessionsOnDate(sessions = [], asOfDate = '') {
  const date = normalizeDateOnly(asOfDate);
  if (!date) return [];
  return (Array.isArray(sessions) ? sessions : []).filter((session) => normalizeDateOnly(session?.date) === date);
}

function hasApplicableSessionOnDate({
  stateByKey = new Map(),
  daySessions = [],
  studentPersonId = '',
  periodId = ''
} = {}) {
  const pid = toPublicId(studentPersonId);
  const normalizedPeriodId = toPublicId(periodId);
  if (!pid || !normalizedPeriodId) return false;
  const sessions = Array.isArray(daySessions) ? daySessions : [];
  if (!sessions.length) return false;
  const getApplicabilityState = classEnrollmentSessionApplicabilityService.getApplicabilityState;
  for (const session of sessions) {
    const state = getApplicabilityState(stateByKey, pid, session);
    if (state?.expected === true && idsEqual(state?.periodId, normalizedPeriodId)) return true;
  }
  return false;
}

function isPlanningIncludedOnDate(period = {}, asOfDate = '') {
  if (!isPlanningPeriod(period)) return false;
  const date = normalizeDateOnly(asOfDate);
  const start = normalizeDateOnly(period?.startDate);
  const end = normalizeDateOnly(period?.endDate) || '9999-12-31';
  if (!date || !start) return false;
  return start <= date && end >= date;
}

function isValidEnrollmentOnAsOfDate({
  period = {},
  asOfDate = '',
  daySessions = [],
  stateByKey = new Map(),
  studentPersonId = '',
  enrichedPeriods = [],
  studentToPersonMap = new Map(),
  activeOrgId = ''
} = {}) {
  if (!isPeriodIncludedForClassList(period, VALID_ON_DATE_SCOPE)) return false;
  if (!periodCoversAsOfDate(period, asOfDate)) return false;

  const sessionsOnDay = Array.isArray(daySessions) ? daySessions : [];
  if (sessionsOnDay.length) {
    return hasApplicableSessionOnDate({
      stateByKey,
      daySessions: sessionsOnDay,
      studentPersonId,
      periodId: period?.id
    });
  }

  const window = classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentWindowForPerson({
    periodRows: enrichedPeriods,
    studentToPersonMap,
    personId: studentPersonId,
    session: { date: normalizeDateOnly(asOfDate) },
    activeOrgId,
    allowedStatuses: classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES
  });
  return window.withinEnrollmentWindow === true
    && idsEqual(window.periodId, toPublicId(period?.id));
}

function formatConsumedLabel(period = {}) {
  const consumedSessionCount = period?.consumedSessionCount;
  const consumedHours = period?.consumedHours;
  const targetHours = Number(period?.targetHours || 0);
  if (consumedSessionCount === null || consumedSessionCount === undefined) return '—';
  const count = Number(consumedSessionCount || 0);
  if (targetHours > 0 && consumedHours != null && consumedHours !== '') {
    return `${count} (${Number(consumedHours).toFixed(1)} hr)`;
  }
  return String(count);
}

function resolveGenderLabel(studentRecord = null, person = null) {
  const demographics = person?.demographics && typeof person.demographics === 'object' ? person.demographics : {};
  const raw = demographics.gender || person?.gender || studentRecord?.gender || '';
  const classified = reportHubStudentDirectoryService.classifyHubStudentGender(raw);
  if (classified === 'female') return 'Female';
  if (classified === 'male') return 'Male';
  if (classified === 'other') return 'Other';
  const formatted = formatPersonGenderLabel(raw);
  return formatted || '';
}

async function buildFunderLabelByIdMap(activeOrgId = '', reqUser = null) {
  const activeFunders = await scheduleEnrollStudentsService.loadActiveFunderOptions(reqUser, activeOrgId).catch(() => []);
  const map = new Map();
  (Array.isArray(activeFunders) ? activeFunders : []).forEach((row) => {
    const id = toPublicId(row?.id);
    if (!id) return;
    const label = String(row?.label || id).trim();
    map.set(id, label);
    const rawId = String(row?.id || '').trim();
    if (rawId && !idsEqual(rawId, id)) map.set(rawId, label);
  });
  return map;
}

function buildStudentsByPersonId(students = []) {
  const map = new Map();
  (Array.isArray(students) ? students : []).forEach((student) => {
    const pid = toPublicId(student?.personId);
    if (pid) map.set(pid, student);
  });
  return map;
}

function buildStudentsByRecordId(students = []) {
  const map = new Map();
  (Array.isArray(students) ? students : []).forEach((student) => {
    const id = toPublicId(student?.id);
    if (id) map.set(id, student);
  });
  return map;
}

function sortClassListRows(rows = [], enrollmentScope = VALID_IN_MONTH_SCOPE) {
  const list = Array.isArray(rows) ? rows.slice() : [];
  list.sort((a, b) => {
    if (enrollmentScope === VALID_ON_DATE_SCOPE) {
      const planA = a.isPlanningEnrollment === true ? 1 : 0;
      const planB = b.isPlanningEnrollment === true ? 1 : 0;
      if (planA !== planB) return planA - planB;
    }
    if (enrollmentScope === ALL_ENROLLMENTS_SCOPE) {
      const startCmp = String(a.startDate || '').localeCompare(String(b.startDate || ''));
      if (startCmp !== 0) return startCmp;
      const endCmp = String(a.endDate || '').localeCompare(String(b.endDate || ''));
      if (endCmp !== 0) return endCmp;
    }
    return String(a.studentName || '').localeCompare(String(b.studentName || ''), undefined, { sensitivity: 'base' });
  });
  return list;
}

async function buildClassListReport({
  reqUser,
  orgToday = '',
  month = '',
  asOfDate: asOfDateInput = '',
  departmentIds = [],
  programIds = [],
  funderIds = [],
  enrollmentScope: enrollmentScopeInput = VALID_IN_MONTH_SCOPE
} = {}) {
  const enrollmentScope = normalizeEnrollmentScope(enrollmentScopeInput);
  const activeOrgId = String(reqUser?.activeOrgId || '').trim();
  const normalizedDepartmentIds = weeklyReportsHubService.parseFilterIdList(departmentIds);
  const normalizedProgramIds = weeklyReportsHubService.parseFilterIdList(programIds);
  const normalizedFunderIds = parseFunderFilterIdList(funderIds);

  let parsedMonth = null;
  let normalizedAsOfDate = '';
  if (enrollmentScope === VALID_ON_DATE_SCOPE) {
    normalizedAsOfDate = normalizeDateOnly(asOfDateInput || resolveDefaultAsOfDate(orgToday));
    if (!normalizedAsOfDate) throw hubError('Choose a valid date (YYYY-MM-DD).');
  } else if (enrollmentScope === VALID_IN_MONTH_SCOPE) {
    parsedMonth = parseMonthKey(month || resolveDefaultMonthKey(orgToday));
    if (!parsedMonth) throw hubError('Choose a valid month (YYYY-MM).');
  } else {
    const monthKey = String(month || '').trim() || resolveDefaultMonthKey(orgToday);
    parsedMonth = parseMonthKey(monthKey);
  }

  const allClasses = await schoolDataService.fetchAllData('classes', {}, reqUser);
  const classes = weeklyReportsHubService
    .filterClassesForEnrollmentCompletions(allClasses, {
      activeOrgId,
      departmentIds: normalizedDepartmentIds,
      programIds: normalizedProgramIds
    })
    .filter(isRollingClass);

  const [students, teachers, persons] = await Promise.all([
    schoolDataService.fetchAllData('students', {}, reqUser),
    schoolDataService.fetchAllData('teachers', {}, reqUser),
    schoolDataService.fetchAllData('persons', {}, reqUser).catch(() => [])
  ]);

  const personNameById = await buildEnrollmentCompletionsPersonNameMap(reqUser, students, persons, teachers);
  const personById = new Map();
  (Array.isArray(persons) ? persons : []).forEach((person) => {
    const id = toPublicId(person?.id);
    if (id) personById.set(id, person);
  });
  const funderLabelById = await buildFunderLabelByIdMap(activeOrgId, reqUser);
  const studentsByPersonId = buildStudentsByPersonId(students);
  const studentsByRecordId = buildStudentsByRecordId(students);
  const studentToPersonMap = classEnrollmentSessionApplicabilityService.normalizeStudentToPersonMap(students);
  const personToStudentMap = schoolStudentProfileLinkService.buildPersonIdToStudentRecordIdMap(students, activeOrgId);

  const statusMapByOrgKey = new Map();
  const classOutputs = [];
  let totalRows = 0;

  for (const classRow of classes) {
    const classId = toPublicId(classRow?.id);
    if (!classId) continue;

    const periodRows = await schoolDataService.getClassEnrollmentPeriodsByClassId(classId, reqUser);
    if (!Array.isArray(periodRows) || !periodRows.length) continue;

    const enrichedPeriods = await classEnrollmentPeriodProgressService.attachSessionProgressToEnrollmentPeriodRows(
      periodRows,
      classRow,
      reqUser,
      students
    );

    const orgKey = String(toPublicId(classRow?.orgId) || activeOrgId || '').trim();
    let statusMap = statusMapByOrgKey.get(orgKey);
    if (!statusMap) {
      statusMap = await sessionStatusPolicyService.getStatusMap(classRow?.orgId || activeOrgId, { includeInactive: true });
      statusMapByOrgKey.set(orgKey, statusMap);
    }

    const sessions = await schoolDataService.getClassSessions(classId, reqUser);
    const className = String(classRow?.title || classRow?.name || classId).trim();
    const teacherNames = formatTeacherNames(classRow, personNameById);

    let applicabilityStateByKey = new Map();
    let monthSessions = [];
    let daySessions = [];
    if (enrollmentScope === VALID_IN_MONTH_SCOPE && parsedMonth) {
      monthSessions = filterSessionsInMonth(sessions, parsedMonth.monthStart, parsedMonth.monthEnd);
      if (monthSessions.length) {
        const applicability = await classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentApplicabilityWithLeaves({
          sessions: monthSessions,
          periodRows: enrichedPeriods,
          studentToPersonMap,
          activeOrgId,
          orgId: activeOrgId,
          reqUser,
          allowedStatuses: classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES
        });
        applicabilityStateByKey = applicability?.stateByKey instanceof Map
          ? applicability.stateByKey
          : new Map();
      }
    } else if (enrollmentScope === VALID_ON_DATE_SCOPE && normalizedAsOfDate) {
      daySessions = filterSessionsOnDate(sessions, normalizedAsOfDate);
      if (daySessions.length) {
        const applicability = await classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentApplicabilityWithLeaves({
          sessions: daySessions,
          periodRows: enrichedPeriods,
          studentToPersonMap,
          activeOrgId,
          orgId: activeOrgId,
          reqUser,
          allowedStatuses: classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES
        });
        applicabilityStateByKey = applicability?.stateByKey instanceof Map
          ? applicability.stateByKey
          : new Map();
      }
    }

    const pendingRows = [];
    for (const period of enrichedPeriods) {
      const studentPersonId = classEnrollmentSessionApplicabilityService.resolveStudentPersonId(period, studentToPersonMap);
      if (!studentPersonId) continue;

      let isPlanningEnrollment = false;
      let enrollmentNotation = '';

      if (enrollmentScope === VALID_ON_DATE_SCOPE) {
        if (isPlanningPeriod(period)) {
          if (!isPlanningIncludedOnDate(period, normalizedAsOfDate)) continue;
          isPlanningEnrollment = true;
          enrollmentNotation = PLANNING_ENROLLMENT_NOTATION;
        } else if (!isValidEnrollmentOnAsOfDate({
          period,
          asOfDate: normalizedAsOfDate,
          daySessions,
          stateByKey: applicabilityStateByKey,
          studentPersonId,
          enrichedPeriods,
          studentToPersonMap,
          activeOrgId
        })) {
          continue;
        }
      } else {
        if (!isPeriodIncludedForClassList(period, enrollmentScope)) continue;
      }

      const startDate = normalizeDateOnly(period?.startDate);
      const endDate = sessionEnrollmentContextService.resolveExpectedFinishDate({
        period,
        sessions,
        statusMap,
        enrichedPeriodRow: period
      });

      if (enrollmentScope === VALID_IN_MONTH_SCOPE && parsedMonth) {
        if (!periodOverlapsMonth(startDate, endDate, parsedMonth.monthStart, parsedMonth.monthEnd)) continue;
        if (!hasApplicableSessionInMonth({
          stateByKey: applicabilityStateByKey,
          monthSessions,
          studentPersonId,
          periodId: period?.id
        })) continue;
      }

      const studentRecordId = schoolStudentProfileLinkService.resolveStudentRecordId({
        personId: studentPersonId,
        personToStudentMap
      });
      const studentRecord = studentsByPersonId.get(toPublicId(studentPersonId))
        || studentsByRecordId.get(toPublicId(period?.studentId))
        || studentsByRecordId.get(toPublicId(studentRecordId))
        || null;
      const person = personById.get(toPublicId(studentPersonId)) || null;
      const studentName = resolveStudentDisplayName({
        studentPersonId,
        studentRecord,
        personNameById,
        period
      });
      const genderLabel = resolveGenderLabel(studentRecord, person);
      const latestClb = getLatestClbLevelEntry(studentRecord || {});
      const { clbGoalLabel, clbCurrentLabel } = formatClbGoalCurrentFields(latestClb);
      const funderSelection = rollingEnrollmentFunderService.normalizeEnrollmentFunderSelection(period);
      const funderLabel = rollingEnrollmentFunderService.resolveEnrollmentFunderLabel(period, funderLabelById);
      const funderGroupKey = buildFunderGroupKey(funderSelection.funderId, funderSelection.funderType);
      const claimNumber = resolveClaimNumberDisplay(period, studentRecord) || '—';
      const comment = buildEnrollmentPeriodNotes({
        period,
        periodRows: enrichedPeriods,
        effectiveFinish: endDate,
        studentPersonId,
        studentToPersonMap
      });

      const funderRow = {
        funderGroupKey,
        funderId: funderSelection.funderId,
        funderType: funderSelection.funderType,
        funderLabel
      };
      if (!rowMatchesFunderFilter(funderRow, normalizedFunderIds)) continue;

      pendingRows.push({
        studentPersonId: toPublicId(studentPersonId),
        studentRecordId: toPublicId(studentRecordId),
        studentName,
        genderLabel,
        claimNumber,
        startDate: startDate || '—',
        endDate: endDate || '—',
        consumedLabel: formatConsumedLabel(period),
        clbGoalLabel,
        clbCurrentLabel,
        comment: comment || '',
        enrollmentNotation,
        isPlanningEnrollment
      });
    }

    if (!pendingRows.length) continue;
    const rows = sortClassListRows(pendingRows, enrollmentScope);
    totalRows += rows.length;
    classOutputs.push({
      classId,
      className,
      teacherNames,
      rows
    });
  }

  classOutputs.sort((a, b) => String(a.className || '').localeCompare(String(b.className || ''), undefined, { sensitivity: 'base' }));

  const monthKey = parsedMonth ? parsedMonth.monthKey : '';
  const monthLabel = parsedMonth ? parsedMonth.monthLabel : '';
  const asOfDateLabel = enrollmentScope === VALID_ON_DATE_SCOPE
    ? formatAsOfDateLabel(normalizedAsOfDate)
    : '';

  return {
    classes: classOutputs,
    filters: {
      month: monthKey,
      asOfDate: enrollmentScope === VALID_ON_DATE_SCOPE ? normalizedAsOfDate : '',
      departmentIds: normalizedDepartmentIds,
      programIds: normalizedProgramIds,
      funderIds: normalizedFunderIds,
      enrollmentScope,
      orgToday: String(orgToday || '').trim()
    },
    monthLabel,
    asOfDate: enrollmentScope === VALID_ON_DATE_SCOPE ? normalizedAsOfDate : '',
    asOfDateLabel,
    summary: {
      classCount: classOutputs.length,
      totalRows
    },
    refreshedAt: new Date().toISOString()
  };
}

module.exports = {
  VALID_IN_MONTH_SCOPE,
  VALID_ON_DATE_SCOPE,
  ALL_ENROLLMENTS_SCOPE,
  PLANNING_ENROLLMENT_NOTATION,
  CLASS_LIST_EXTRA_EXCLUDED_STATUSES,
  resolveDefaultMonthKey,
  resolveDefaultAsOfDate,
  formatAsOfDateLabel,
  normalizeEnrollmentScope,
  isPeriodIncludedForClassList,
  isPlanningIncludedOnDate,
  isValidEnrollmentOnAsOfDate,
  periodCoversAsOfDate,
  periodOverlapsMonth,
  filterSessionsInMonth,
  filterSessionsOnDate,
  hasApplicableSessionInMonth,
  hasApplicableSessionOnDate,
  formatConsumedLabel,
  buildClassListReport,
  resolveFilterOptions
};