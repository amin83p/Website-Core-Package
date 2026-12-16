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
const classListHubScheduleSlotService = require('./classListHubScheduleSlotService');
const classListHubClassClbService = require('./classListHubClassClbService');
const teacherTeachingQualificationsService = require('./teacherTeachingQualificationsService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { formatPersonGenderLabel } = requireCoreModule('MVC/constants/personGenderConstants');

const {
  parseMonthKey,
  isRollingClass,
  isIncludedPeriodStatus,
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
const STUDENT_LIST_LAYOUT = 'student_list';
const CLASS_SUMMARY_LAYOUT = 'class_summary';
const CLASS_SUMMARY_SCHEDULE_LAYOUT = 'class_summary_schedule';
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

function normalizeReportLayout(value = '') {
  const token = String(value || '').trim().toLowerCase();
  if (token === CLASS_SUMMARY_SCHEDULE_LAYOUT) return CLASS_SUMMARY_SCHEDULE_LAYOUT;
  if (token === CLASS_SUMMARY_LAYOUT) return CLASS_SUMMARY_LAYOUT;
  return STUDENT_LIST_LAYOUT;
}

function isClassSummaryReportLayout(reportLayout = '') {
  const layout = normalizeReportLayout(reportLayout);
  return layout === CLASS_SUMMARY_LAYOUT || layout === CLASS_SUMMARY_SCHEDULE_LAYOUT;
}

function countUniqueStudentsInClassListRows(rows = []) {
  const ids = new Set();
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const pid = toPublicId(row?.studentPersonId);
    if (pid) ids.add(pid);
  });
  return ids.size;
}

function buildClassSummaryTeacherGroups(classSummaryRows = []) {
  const rows = Array.isArray(classSummaryRows) ? classSummaryRows : [];
  const byTeacher = new Map();
  rows.forEach((row) => {
    const teacherLabel = String(row.teacherNames || 'Unassigned').trim() || 'Unassigned';
    if (!byTeacher.has(teacherLabel)) byTeacher.set(teacherLabel, []);
    byTeacher.get(teacherLabel).push(row);
  });

  const groups = [...byTeacher.entries()].map(([teacherLabel, teacherRows]) => {
    const sortedClasses = teacherRows.slice().sort(classListHubClassClbService.compareClassListClassesByClbThenName);
    return {
      teacherLabel,
      classes: sortedClasses.map((row) => ({
        classId: toPublicId(row.classId),
        className: String(row.className || '').trim(),
        studentCount: Number(row.studentCount) || 0,
        clbLabel: String(row.clbLabel || '—').trim() || '—'
      })),
      teacherRowSpan: sortedClasses.length,
      _leadRow: sortedClasses[0]
    };
  });

  groups.sort((a, b) => {
    const clbCmp = classListHubClassClbService.compareClassListClassesByClbThenName(a._leadRow, b._leadRow);
    if (clbCmp !== 0) return clbCmp;
    return String(a.teacherLabel || '').localeCompare(String(b.teacherLabel || ''), undefined, { sensitivity: 'base' });
  });

  groups.forEach((group) => {
    delete group._leadRow;
  });

  return groups;
}

function buildTeacherRecordLookupMaps(teachers = []) {
  const byPersonId = new Map();
  const byTeacherId = new Map();
  (Array.isArray(teachers) ? teachers : []).forEach((teacher) => {
    const teacherId = toPublicId(teacher?.id);
    const personId = toPublicId(teacher?.personId);
    if (teacherId) byTeacherId.set(teacherId, teacher);
    if (personId) byPersonId.set(personId, teacher);
  });
  return { byPersonId, byTeacherId };
}

function resolveTeacherRecordForInstructor(instructorRow = {}, teacherLookup = {}) {
  const personId = toPublicId(instructorRow?.personId);
  if (personId && teacherLookup.byPersonId?.has(personId)) {
    return teacherLookup.byPersonId.get(personId);
  }
  const teacherId = toPublicId(instructorRow?.teacherId || instructorRow?.id);
  if (teacherId && teacherLookup.byTeacherId?.has(teacherId)) {
    return teacherLookup.byTeacherId.get(teacherId);
  }
  return null;
}

function formatClassListTeacherNames(classRow = {}, personNameById = new Map(), teacherLookup = {}) {
  const instructors = (Array.isArray(classRow?.instructors) ? classRow.instructors : [])
    .filter((instructorRow) => {
      if (!weeklyReportsHubService.isActiveClassInstructor(instructorRow)) return false;
      const teacherRecord = resolveTeacherRecordForInstructor(instructorRow, teacherLookup);
      if (!teacherRecord) return false;
      return teacherTeachingQualificationsService.isActiveTeacherRecord(teacherRecord);
    });
  const names = instructors.map((instructorRow) => {
    const personId = toPublicId(instructorRow?.personId);
    const fromMap = personId ? String(personNameById.get(personId) || '').trim() : '';
    if (fromMap) return fromMap;
    return String(instructorRow?.name || instructorRow?.displayName || '').trim();
  }).filter(Boolean);
  return names.length ? names.join(', ') : 'Unassigned';
}

function hasActiveClassListTeacherAssignment(teacherNames = '') {
  const label = String(teacherNames || '').trim();
  return Boolean(label && !/^unassigned$/i.test(label));
}

function buildTeacherStripTokensFromDisplayName(displayName = '') {
  const parts = String(displayName || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const tokens = [parts.join(' '), parts[0]];
  if (parts.length >= 2) {
    const first = parts[0];
    const lastInitial = parts[parts.length - 1].charAt(0);
    tokens.push(`${first} ${lastInitial}`, `${first.toUpperCase()} ${lastInitial.toUpperCase()}`);
  }
  return tokens;
}

function collectTeacherStripTokensForTitle(classRow = {}, personNameById = new Map(), scheduleClassName = '', teacherNamesLabel = '') {
  const tokens = new Set();
  String(teacherNamesLabel || '')
    .split(',')
    .map((part) => String(part || '').trim())
    .filter((part) => part && !/^unassigned$/i.test(part))
    .forEach((part) => buildTeacherStripTokensFromDisplayName(part).forEach((token) => tokens.add(token)));

  (Array.isArray(classRow?.instructors) ? classRow.instructors : []).forEach((instructorRow) => {
    const personId = toPublicId(instructorRow?.personId);
    const display = personId
      ? String(personNameById.get(personId) || '').trim()
      : String(instructorRow?.name || instructorRow?.displayName || '').trim();
    buildTeacherStripTokensFromDisplayName(display).forEach((token) => tokens.add(token));
  });

  const encodedLabel = classListHubScheduleSlotService.parseEncodedTeacherLabelFromClassName(scheduleClassName);
  if (encodedLabel) tokens.add(encodedLabel);

  return [...tokens].sort((a, b) => b.length - a.length);
}

function resolveClassListNames(classRow = {}, personNameById = new Map(), teacherLookup = {}, fallbackId = '') {
  const scheduleClassName = String(classRow?.title || classRow?.name || fallbackId || '').trim();
  const teacherNames = formatClassListTeacherNames(classRow, personNameById, teacherLookup);
  const teacherStripTokens = collectTeacherStripTokensForTitle(
    classRow,
    personNameById,
    scheduleClassName,
    teacherNames
  );
  const className = classListHubScheduleSlotService.formatClassListDisplayName(scheduleClassName, {
    teacherStripTokens
  });
  return { scheduleClassName, className, teacherNames };
}

function buildClassSummaryScheduleSections(classSummaryRows = []) {
  const rows = Array.isArray(classSummaryRows) ? classSummaryRows : [];
  const buckets = new Map();
  classListHubScheduleSlotService.SCHEDULE_SECTION_ORDER.forEach((section) => {
    buckets.set(section.sectionKey, []);
  });

  rows.forEach((row) => {
    const scheduleTitle = String(row?.scheduleClassName || row?.className || '').trim();
    const sectionKey = String(row?.scheduleSectionKey || row?.sectionKey || '').trim()
      || classListHubScheduleSlotService.resolveScheduleSectionKeyForClassName(scheduleTitle);
    const sectionMeta = classListHubScheduleSlotService.SCHEDULE_SECTION_ORDER
      .find((section) => section.sectionKey === sectionKey)
      || {
        classFormat: row?.scheduleClassFormat
          || classListHubScheduleSlotService.parseClassFormatFromClassName(scheduleTitle)
      };
    if (!classListHubScheduleSlotService.shouldIncludeClassInScheduleSection(row, sectionMeta)) return;

    const bucket = buckets.get(sectionKey);
    if (bucket) {
      bucket.push(row);
      return;
    }
    const formatToken = String(sectionMeta?.classFormat || row?.scheduleClassFormat || '').trim()
      || classListHubScheduleSlotService.CLASS_FORMAT_GROUP;
    const otherKey = `${classListHubScheduleSlotService.SECTION_OTHER}_${formatToken}`;
    const otherBucket = buckets.get(otherKey);
    if (otherBucket) otherBucket.push(row);
  });

  return classListHubScheduleSlotService.SCHEDULE_SECTION_ORDER
    .map((section) => {
      const sectionRows = buckets.get(section.sectionKey) || [];
      const teacherGroups = buildClassSummaryTeacherGroups(sectionRows);
      return {
        sectionKey: section.sectionKey,
        sectionLabel: section.sectionLabel,
        teacherGroups,
        classCount: sectionRows.length
      };
    })
    .filter((section) => section.classCount > 0);
}

function pushClassSummaryRow(classSummaryRows, {
  classId,
  className,
  scheduleClassName,
  teacherNames,
  studentCount,
  clbLabel,
  classRow = {}
} = {}) {
  const scheduleTitle = String(scheduleClassName || className || '').trim();
  const slot = classListHubScheduleSlotService.parseClassScheduleSlotFromClassName(scheduleTitle);
  classSummaryRows.push({
    classId,
    className: String(className || '').trim() || scheduleTitle,
    scheduleClassName: scheduleTitle,
    teacherNames,
    studentCount: Number(studentCount) || 0,
    clbLabel: String(clbLabel || '—').trim() || '—',
    scheduleSectionKey: slot.sectionKey,
    schedulePeriod: slot.period,
    scheduleDelivery: slot.delivery,
    scheduleClassFormat: slot.classFormat,
    classFormat: slot.classFormat
  });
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
  enrollmentScope: enrollmentScopeInput = VALID_IN_MONTH_SCOPE,
  reportLayout: reportLayoutInput = STUDENT_LIST_LAYOUT
} = {}) {
  const reportLayout = normalizeReportLayout(reportLayoutInput);
  let enrollmentScope = normalizeEnrollmentScope(enrollmentScopeInput);
  if (isClassSummaryReportLayout(reportLayout)) {
    enrollmentScope = VALID_ON_DATE_SCOPE;
  }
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

  const [students, teachers, persons, subjects] = await Promise.all([
    schoolDataService.fetchAllData('students', {}, reqUser),
    schoolDataService.fetchAllData('teachers', {}, reqUser),
    schoolDataService.fetchAllData('persons', {}, reqUser).catch(() => []),
    schoolDataService.fetchAllData('subjects', {}, reqUser).catch(() => [])
  ]);
  const subjectCatalogMap = classListHubClassClbService.buildSubjectCatalogMap(subjects);

  const personNameById = await buildEnrollmentCompletionsPersonNameMap(reqUser, students, persons, teachers);
  const teacherRecordLookup = buildTeacherRecordLookupMaps(teachers);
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
  const classSummaryRows = [];
  let totalRows = 0;

  for (const classRow of classes) {
    const classId = toPublicId(classRow?.id);
    if (!classId) continue;

    const {
      scheduleClassName,
      className,
      teacherNames
    } = resolveClassListNames(classRow, personNameById, teacherRecordLookup, classId);

    if (!hasActiveClassListTeacherAssignment(teacherNames)) {
      continue;
    }

    const periodRows = await schoolDataService.getClassEnrollmentPeriodsByClassId(classId, reqUser);
    const hasPeriodRows = Array.isArray(periodRows) && periodRows.length > 0;
    const clbLabel = classListHubClassClbService.formatClassCurriculumClbLabel(classRow, subjectCatalogMap);

    if (!hasPeriodRows && reportLayout === STUDENT_LIST_LAYOUT) continue;
    if (!hasPeriodRows && isClassSummaryReportLayout(reportLayout)) {
      pushClassSummaryRow(classSummaryRows, {
        classId,
        className,
        scheduleClassName: scheduleClassName || classId,
        teacherNames,
        studentCount: 0,
        clbLabel,
        classRow
      });
      continue;
    }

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

    if (isClassSummaryReportLayout(reportLayout)) {
      const rows = sortClassListRows(pendingRows, enrollmentScope);
      const studentCount = countUniqueStudentsInClassListRows(rows);
      pushClassSummaryRow(classSummaryRows, {
        classId,
        className,
        scheduleClassName: scheduleClassName || classId,
        teacherNames,
        studentCount,
        clbLabel,
        classRow
      });
      totalRows += studentCount;
      continue;
    }

    if (!pendingRows.length) continue;
    const rows = sortClassListRows(pendingRows, enrollmentScope);
    totalRows += rows.length;
    classOutputs.push({
      classId,
      className,
      scheduleClassName: scheduleClassName || classId,
      teacherNames,
      clbLabel,
      rows
    });
  }

  classOutputs.sort(classListHubClassClbService.compareClassListClassesByClbThenName);

  const teacherGroups = reportLayout === CLASS_SUMMARY_LAYOUT
    ? buildClassSummaryTeacherGroups(classSummaryRows)
    : [];
  const scheduleSections = reportLayout === CLASS_SUMMARY_SCHEDULE_LAYOUT
    ? buildClassSummaryScheduleSections(classSummaryRows)
    : [];

  const monthKey = parsedMonth ? parsedMonth.monthKey : '';
  const monthLabel = parsedMonth ? parsedMonth.monthLabel : '';
  const asOfDateLabel = enrollmentScope === VALID_ON_DATE_SCOPE
    ? formatAsOfDateLabel(normalizedAsOfDate)
    : '';

  const classCount = isClassSummaryReportLayout(reportLayout)
    ? classSummaryRows.length
    : classOutputs.length;
  const summaryTotalStudents = isClassSummaryReportLayout(reportLayout)
    ? classSummaryRows.reduce((sum, row) => sum + (Number(row.studentCount) || 0), 0)
    : totalRows;

  return {
    reportLayout,
    classes: isClassSummaryReportLayout(reportLayout) ? [] : classOutputs,
    teacherGroups,
    scheduleSections,
    filters: {
      month: monthKey,
      asOfDate: enrollmentScope === VALID_ON_DATE_SCOPE ? normalizedAsOfDate : '',
      departmentIds: normalizedDepartmentIds,
      programIds: normalizedProgramIds,
      funderIds: normalizedFunderIds,
      enrollmentScope,
      reportLayout,
      orgToday: String(orgToday || '').trim()
    },
    monthLabel,
    asOfDate: enrollmentScope === VALID_ON_DATE_SCOPE ? normalizedAsOfDate : '',
    asOfDateLabel,
    summary: {
      classCount,
      totalRows: isClassSummaryReportLayout(reportLayout) ? summaryTotalStudents : totalRows,
      totalStudents: summaryTotalStudents
    },
    refreshedAt: new Date().toISOString()
  };
}

module.exports = {
  VALID_IN_MONTH_SCOPE,
  VALID_ON_DATE_SCOPE,
  ALL_ENROLLMENTS_SCOPE,
  STUDENT_LIST_LAYOUT,
  CLASS_SUMMARY_LAYOUT,
  CLASS_SUMMARY_SCHEDULE_LAYOUT,
  PLANNING_ENROLLMENT_NOTATION,
  CLASS_LIST_EXTRA_EXCLUDED_STATUSES,
  resolveDefaultMonthKey,
  resolveDefaultAsOfDate,
  formatAsOfDateLabel,
  normalizeEnrollmentScope,
  normalizeReportLayout,
  countUniqueStudentsInClassListRows,
  buildClassSummaryTeacherGroups,
  buildClassSummaryScheduleSections,
  buildTeacherRecordLookupMaps,
  formatClassListTeacherNames,
  hasActiveClassListTeacherAssignment,
  isClassSummaryReportLayout,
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