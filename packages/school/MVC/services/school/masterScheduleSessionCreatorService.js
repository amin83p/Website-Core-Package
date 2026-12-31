'use strict';

const schoolDataService = require('./schoolDataService');
const classSessionCapacityService = require('./classSessionCapacityService');
const classEnrollmentReadService = require('./classEnrollmentReadService');
const rollingEnrollmentSessionAlignmentService = require('./rollingEnrollmentSessionAlignmentService');
const sessionConflictDetectionService = require('./sessionConflictDetectionService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const MAX_CONFLICT_LINES = 5;

function cleanText(value) {
  return String(value || '').trim();
}

function normalizeDateOnly(value) {
  const token = cleanText(value);
  if (!token) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  const parsed = new Date(token);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

function normalizeDaysOfWeek(input) {
  const DAY_NAME_TO_INDEX = {
    Sunday: 0,
    Monday: 1,
    Tuesday: 2,
    Wednesday: 3,
    Thursday: 4,
    Friday: 5,
    Saturday: 6
  };
  if (!Array.isArray(input)) return [];
  return input
    .map((row) => {
      if (typeof row === 'number' && row >= 0 && row <= 6) return row;
      const name = cleanText(row);
      if (Object.prototype.hasOwnProperty.call(DAY_NAME_TO_INDEX, name)) return DAY_NAME_TO_INDEX[name];
      const parsed = Number.parseInt(name, 10);
      return Number.isFinite(parsed) && parsed >= 0 && parsed <= 6 ? parsed : null;
    })
    .filter((row) => row !== null);
}

function isActiveSchoolIdentityRow(row = {}) {
  const status = String(row.status || row.state || '').trim().toLowerCase();
  return !['archived', 'deleted', 'inactive', 'disabled', 'removed'].includes(status);
}

function rowBelongsToActiveOrg(row = {}, activeOrgId = '') {
  const orgId = toPublicId(activeOrgId);
  if (!orgId) return true;
  const rowOrgIds = [
    row.orgId,
    row.organizationId,
    row.schoolOrgId,
    row.activeOrgId
  ].map((value) => toPublicId(value)).filter(Boolean);
  if (!rowOrgIds.length) return true;
  return rowOrgIds.some((rowOrgId) => idsEqual(rowOrgId, orgId));
}

function isRollingGroupClass(classData = {}) {
  if (classSessionCapacityService.getClassRegistrationModeKey(classData) !== 'rolling') return false;
  return !classSessionCapacityService.isRollingCapacityOneClass(classData);
}

function buildTeacherPersonIdSet(teachers = [], activeOrgId = '') {
  const activeIds = new Set();
  (Array.isArray(teachers) ? teachers : []).forEach((row) => {
    if (!rowBelongsToActiveOrg(row, activeOrgId) || !isActiveSchoolIdentityRow(row)) return;
    const personId = toPublicId(row?.personId || row?.id);
    if (personId) activeIds.add(personId);
  });
  return activeIds;
}

function resolveDeliveryTeacherActiveOnClass(classData = {}, activeTeacherPersonIds = new Set()) {
  const resolved = rollingEnrollmentSessionAlignmentService.resolveDefaultTeacherFromClass(classData, {});
  const teacherId = toPublicId(resolved.teacherId);
  if (!teacherId) {
    return { active: false, teacherId: '', teacherName: '', reason: 'No instructor assigned.' };
  }
  const instructors = Array.isArray(classData?.instructors) ? classData.instructors : [];
  const instructorRow = instructors.find((row) => idsEqual(toPublicId(row?.personId), teacherId)) || null;
  const instructorStatus = String(instructorRow?.status || '').trim().toLowerCase();
  if (instructorStatus && instructorStatus !== 'active') {
    return {
      active: false,
      teacherId,
      teacherName: cleanText(resolved.teacherName || instructorRow?.name),
      reason: 'Class instructor is not active.'
    };
  }
  if (!activeTeacherPersonIds.has(teacherId)) {
    return {
      active: false,
      teacherId,
      teacherName: cleanText(resolved.teacherName || instructorRow?.name),
      reason: 'Teacher identity is not active.'
    };
  }
  return {
    active: true,
    teacherId,
    teacherName: cleanText(resolved.teacherName || instructorRow?.name),
    reason: ''
  };
}

function formatTimeRange(startTime = '', endTime = '') {
  const start = cleanText(startTime);
  const end = cleanText(endTime);
  if (!start && !end) return '';
  if (start && end) return `${start} – ${end}`;
  return start || end;
}

function normalizeSessionClockTime(value = '') {
  const token = cleanText(value);
  const match = token.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return '';
  const hours = Number.parseInt(match[1], 10);
  const minutes = Number.parseInt(match[2], 10);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return '';
  }
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function resolveUsualSessionTimes(classData = {}, existingSessions = []) {
  const defaults = rollingEnrollmentSessionAlignmentService.extractScheduleDefaults(classData);
  const fromScheduleStart = normalizeSessionClockTime(defaults.startTime);
  const fromScheduleEnd = normalizeSessionClockTime(defaults.endTime);
  if (fromScheduleStart && fromScheduleEnd) {
    return {
      startTime: fromScheduleStart,
      endTime: fromScheduleEnd,
      timeSource: 'schedule'
    };
  }

  const counts = new Map();
  (Array.isArray(existingSessions) ? existingSessions : []).forEach((session) => {
    const startTime = normalizeSessionClockTime(session?.startTime || session?.start);
    const endTime = normalizeSessionClockTime(session?.endTime || session?.end);
    if (!startTime || !endTime) return;
    const key = `${startTime}|${endTime}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  let bestKey = '';
  let bestCount = 0;
  counts.forEach((count, key) => {
    if (count > bestCount) {
      bestCount = count;
      bestKey = key;
    }
  });
  if (bestKey) {
    const [startTime, endTime] = bestKey.split('|');
    return {
      startTime,
      endTime,
      timeSource: 'sessions',
      sessionTimeSampleCount: bestCount
    };
  }

  return {
    startTime: fromScheduleStart,
    endTime: fromScheduleEnd,
    timeSource: 'none'
  };
}

function buildClassTimeOverrideMap(classTimes = []) {
  const map = new Map();
  (Array.isArray(classTimes) ? classTimes : []).forEach((row) => {
    const classId = toPublicId(row?.classId);
    if (!classId) return;
    const startTime = normalizeSessionClockTime(row?.startTime);
    const endTime = normalizeSessionClockTime(row?.endTime);
    if (!startTime || !endTime) return;
    map.set(classId, { startTime, endTime });
  });
  return map;
}

function assertClassTimesForSelectedClasses(classIds = [], classTimeMap = new Map()) {
  const missing = (Array.isArray(classIds) ? classIds : [])
    .map((id) => toPublicId(id))
    .filter(Boolean)
    .filter((classId) => {
      const row = classTimeMap.get(classId);
      return !row?.startTime || !row?.endTime;
    });
  if (missing.length) {
    throw new Error('Enter a session start and end time for each selected class.');
  }
}

function iterateMatchingDatesInRange({ startDate = '', endDate = '', daysOfWeek = [], exceptionDates = new Set() } = {}) {
  const start = normalizeDateOnly(startDate);
  const end = normalizeDateOnly(endDate);
  const days = normalizeDaysOfWeek(daysOfWeek);
  if (!start || !end || start > end || !days.length) return [];

  const out = [];
  const [startYear, startMonth, startDay] = start.split('-').map(Number);
  const [endYear, endMonth, endDay] = end.split('-').map(Number);
  const current = new Date(startYear, startMonth - 1, startDay);
  const endDateObj = new Date(endYear, endMonth - 1, endDay);

  while (current <= endDateObj) {
    const y = current.getFullYear();
    const m = String(current.getMonth() + 1).padStart(2, '0');
    const d = String(current.getDate()).padStart(2, '0');
    const dateString = `${y}-${m}-${d}`;
    if (days.includes(current.getDay()) && !exceptionDates.has(dateString)) {
      out.push(dateString);
    }
    current.setDate(current.getDate() + 1);
  }
  return out;
}

function getSessionDate(session = {}) {
  return normalizeDateOnly(session.date || session.sessionDate || session.startDate);
}

function normalizeSkipHolidays(value) {
  return value !== false && String(value).toLowerCase() !== 'false';
}

function collectClassProgramIds(classData = {}) {
  const ids = new Set();
  const terms = Array.isArray(classData?.allowedProgramTerms) ? classData.allowedProgramTerms : [];
  terms.forEach((row) => {
    const programId = toPublicId(row?.programId);
    if (programId) ids.add(programId);
  });
  const allowedProgramIds = Array.isArray(classData?.allowedProgramIds) ? classData.allowedProgramIds : [];
  allowedProgramIds.forEach((row) => {
    const programId = toPublicId(row);
    if (programId) ids.add(programId);
  });
  return ids;
}

function classMatchesProgramFilter(classData = {}, programIds = []) {
  const filter = new Set((Array.isArray(programIds) ? programIds : []).map((id) => toPublicId(id)).filter(Boolean));
  if (!filter.size) return false;
  const classPrograms = collectClassProgramIds(classData);
  for (const programId of filter) {
    if (classPrograms.has(programId)) return true;
  }
  return false;
}

function matchedProgramLabels(classData = {}, programIds = [], programLabelById = new Map()) {
  const filter = new Set((Array.isArray(programIds) ? programIds : []).map((id) => toPublicId(id)).filter(Boolean));
  const classPrograms = collectClassProgramIds(classData);
  const labels = [];
  filter.forEach((programId) => {
    if (!classPrograms.has(programId)) return;
    labels.push(programLabelById.get(programId) || programId);
  });
  return labels;
}

async function resolveHolidayExceptionDates({
  reqUser,
  startDate = '',
  endDate = '',
  skipHolidays = true
} = {}) {
  if (!normalizeSkipHolidays(skipHolidays)) return [];
  const start = normalizeDateOnly(startDate);
  const end = normalizeDateOnly(endDate);
  if (!start || !end) return [];
  const allHolidays = await schoolDataService.fetchAllData('holidays', {}, reqUser);
  return (Array.isArray(allHolidays) ? allHolidays : [])
    .map((row) => normalizeDateOnly(row?.date || row?.holidayDate || row?.startDate))
    .filter((date) => date && date >= start && date <= end);
}

function buildBatchSpecForClass(classData, {
  startDate,
  endDate,
  daysOfWeek,
  holidayExceptionDates = [],
  startTime: overrideStartTime = '',
  endTime: overrideEndTime = ''
} = {}) {
  const defaults = rollingEnrollmentSessionAlignmentService.extractScheduleDefaults(classData);
  const startTime = normalizeSessionClockTime(overrideStartTime) || normalizeSessionClockTime(defaults.startTime);
  const endTime = normalizeSessionClockTime(overrideEndTime) || normalizeSessionClockTime(defaults.endTime);
  const exceptionDates = [
    ...(Array.isArray(defaults.exceptionDates) ? defaults.exceptionDates : []),
    ...(Array.isArray(holidayExceptionDates) ? holidayExceptionDates : [])
  ]
    .map((row) => normalizeDateOnly(row))
    .filter(Boolean);
  const uniqueExceptions = [...new Set(exceptionDates)];
  return {
    startDate: normalizeDateOnly(startDate),
    endDate: normalizeDateOnly(endDate),
    daysOfWeek: normalizeDaysOfWeek(daysOfWeek),
    startTime,
    endTime,
    room: defaults.room,
    teacherId: defaults.teacherId,
    teacherName: defaults.teacherName,
    exceptionDates: uniqueExceptions,
    skipExistingDates: true,
    status: 'scheduled'
  };
}

function validateBulkInputs({
  startDate,
  endDate,
  daysOfWeek,
  classIds,
  programIds,
  skipHolidays,
  classTimes
} = {}) {
  const normalizedStart = normalizeDateOnly(startDate);
  const normalizedEnd = normalizeDateOnly(endDate);
  const normalizedDays = normalizeDaysOfWeek(daysOfWeek);
  const ids = (Array.isArray(classIds) ? classIds : []).map((id) => toPublicId(id)).filter(Boolean);
  if (!normalizedStart || !normalizedEnd) {
    throw new Error('Start date and end date are required.');
  }
  if (normalizedStart > normalizedEnd) {
    throw new Error('Start date must be on or before end date.');
  }
  if (!normalizedDays.length) {
    throw new Error('Select at least one day of the week.');
  }
  if (!ids.length) {
    throw new Error('Select at least one class.');
  }
  const normalizedProgramIds = (Array.isArray(programIds) ? programIds : [])
    .map((id) => toPublicId(id))
    .filter(Boolean);
  const classTimeMap = buildClassTimeOverrideMap(classTimes);
  assertClassTimesForSelectedClasses(ids, classTimeMap);
  return {
    startDate: normalizedStart,
    endDate: normalizedEnd,
    daysOfWeek: normalizedDays,
    classIds: ids,
    programIds: normalizedProgramIds,
    skipHolidays: normalizeSkipHolidays(skipHolidays),
    classTimeMap
  };
}

function validateProgramIds(programIds = []) {
  const ids = (Array.isArray(programIds) ? programIds : []).map((id) => toPublicId(id)).filter(Boolean);
  if (!ids.length) throw new Error('Add at least one program.');
  return ids;
}

function validateClassIds(classIds = []) {
  const ids = (Array.isArray(classIds) ? classIds : []).map((id) => toPublicId(id)).filter(Boolean);
  if (!ids.length) throw new Error('Add at least one class.');
  return ids;
}

function classProgramLabelsFromTerms(classData = {}) {
  const terms = Array.isArray(classData?.allowedProgramTerms) ? classData.allowedProgramTerms : [];
  const labels = terms
    .map((row) => cleanText(row?.programName || row?.programId))
    .filter(Boolean);
  if (labels.length) return labels;
  return collectClassProgramIds(classData);
}

async function loadSessionCreatorOrgContext({ activeOrgId, reqUser } = {}) {
  const orgId = toPublicId(activeOrgId);
  if (!orgId) throw new Error('Active organization is required.');
  const [allClasses, teachers] = await Promise.all([
    schoolDataService.fetchAllData('classes', {}, reqUser),
    schoolDataService.fetchAllData('teachers', {}, reqUser)
  ]);
  const activeTeacherPersonIds = buildTeacherPersonIdSet(teachers, orgId);
  return {
    orgId,
    allClasses: Array.isArray(allClasses) ? allClasses : [],
    activeTeacherPersonIds
  };
}

function rollingGroupTeacherStateOrReason(classData = {}, orgId = '', activeTeacherPersonIds = new Set()) {
  if (!rowBelongsToActiveOrg(classData, orgId)) {
    return { ok: false, reason: 'Class is not in the active organization.' };
  }
  if (!isRollingGroupClass(classData)) {
    return { ok: false, reason: 'Class is not an eligible rolling group class.' };
  }
  const teacherState = resolveDeliveryTeacherActiveOnClass(classData, activeTeacherPersonIds);
  if (!teacherState.active) {
    return { ok: false, reason: teacherState.reason || 'Instructor is not active.', teacherState };
  }
  return { ok: true, teacherState };
}

async function buildSessionCreatorClassTableRow({
  classData,
  orgId,
  reqUser,
  normalizedStart,
  normalizedEnd,
  activeTeacherPersonIds,
  programLabels = [],
  includeWhenIneligible = false,
  allowZeroEnrollment = false
} = {}) {
  const classId = toPublicId(classData?.id);
  if (!classId) return null;
  const title = cleanText(classData?.title || classData?.name || classId);
  const eligibility = rollingGroupTeacherStateOrReason(classData, orgId, activeTeacherPersonIds);
  if (!eligibility.ok && !includeWhenIneligible) return null;

  const enrollmentSnapshot = await classEnrollmentReadService.listActiveStudentIdsForClass({
    classId,
    classItem: classData,
    reqUser,
    activeOrgId: orgId,
    startDate: normalizedStart,
    endDate: normalizedEnd
  });
  const enrollmentCount = enrollmentSnapshot?.studentIds instanceof Set
    ? enrollmentSnapshot.studentIds.size
    : 0;

  if (!eligibility.ok) {
    return {
      classId,
      title,
      teacherId: eligibility.teacherState?.teacherId || '',
      teacherName: eligibility.teacherState?.teacherName || '',
      enrollmentCount,
      programLabels: Array.isArray(programLabels) ? programLabels : [],
      usualTimeLabel: '',
      startTime: '',
      endTime: '',
      timeSource: 'none',
      sessionTimeSampleCount: 0,
      dayNames: [],
      selectable: false,
      ineligibleReason: eligibility.reason || 'Class is not eligible.'
    };
  }

  const existingSessions = await schoolDataService.getClassSessions(classData.id, reqUser);
  const timeInfo = resolveUsualSessionTimes(classData, existingSessions);
  const defaults = rollingEnrollmentSessionAlignmentService.extractScheduleDefaults(classData);

  if (enrollmentCount < 1) {
    if (!includeWhenIneligible) return null;
    if (allowZeroEnrollment) {
      return {
        classId,
        title,
        teacherId: eligibility.teacherState.teacherId,
        teacherName: eligibility.teacherState.teacherName,
        enrollmentCount: 0,
        programLabels: Array.isArray(programLabels) ? programLabels : [],
        usualTimeLabel: formatTimeRange(timeInfo.startTime, timeInfo.endTime),
        startTime: timeInfo.startTime,
        endTime: timeInfo.endTime,
        timeSource: timeInfo.timeSource,
        sessionTimeSampleCount: Number(timeInfo.sessionTimeSampleCount) || 0,
        dayNames: defaults.dayNames,
        selectable: true,
        enrollmentWarning: 'No active enrollment in the selected date range. Sessions can still be created.'
      };
    }
    return {
      classId,
      title,
      teacherId: eligibility.teacherState.teacherId,
      teacherName: eligibility.teacherState.teacherName,
      enrollmentCount: 0,
      programLabels: Array.isArray(programLabels) ? programLabels : [],
      usualTimeLabel: formatTimeRange(timeInfo.startTime, timeInfo.endTime),
      startTime: timeInfo.startTime,
      endTime: timeInfo.endTime,
      timeSource: timeInfo.timeSource,
      sessionTimeSampleCount: Number(timeInfo.sessionTimeSampleCount) || 0,
      dayNames: defaults.dayNames,
      selectable: false,
      ineligibleReason: 'No active enrollment overlaps the selected date range.'
    };
  }

  return {
    classId,
    title,
    teacherId: eligibility.teacherState.teacherId,
    teacherName: eligibility.teacherState.teacherName,
    enrollmentCount,
    programLabels: Array.isArray(programLabels) ? programLabels : [],
    usualTimeLabel: formatTimeRange(timeInfo.startTime, timeInfo.endTime),
    startTime: timeInfo.startTime,
    endTime: timeInfo.endTime,
    timeSource: timeInfo.timeSource,
    sessionTimeSampleCount: Number(timeInfo.sessionTimeSampleCount) || 0,
    dayNames: defaults.dayNames,
    selectable: true
  };
}

async function loadClassMapForOrg({ activeOrgId, reqUser, classIds = [] } = {}) {
  const allClasses = await schoolDataService.fetchAllData('classes', {}, reqUser);
  const idSet = classIds.length ? new Set(classIds.map((id) => toPublicId(id))) : null;
  const map = new Map();
  (Array.isArray(allClasses) ? allClasses : []).forEach((row) => {
    if (!rowBelongsToActiveOrg(row, activeOrgId)) return;
    const id = toPublicId(row?.id);
    if (!id) return;
    if (idSet && !idSet.has(id)) return;
    map.set(id, row);
  });
  return map;
}

async function listEligibleClassesForPrograms({
  activeOrgId,
  reqUser,
  startDate = '',
  endDate = '',
  programIds = [],
  programLabelById = null
} = {}) {
  const orgId = toPublicId(activeOrgId);
  if (!orgId) throw new Error('Active organization is required.');
  const normalizedStart = normalizeDateOnly(startDate);
  const normalizedEnd = normalizeDateOnly(endDate);
  if (!normalizedStart || !normalizedEnd) {
    throw new Error('Start date and end date are required.');
  }
  if (normalizedStart > normalizedEnd) {
    throw new Error('Start date must be on or before end date.');
  }
  const normalizedProgramIds = validateProgramIds(programIds);

  const labelMap = programLabelById instanceof Map
    ? programLabelById
    : new Map(
      (Array.isArray(programIds) ? programIds : [])
        .map((row) => {
          if (row && typeof row === 'object') {
            const programId = toPublicId(row.programId || row.id);
            const label = cleanText(row.label || row.name || programId);
            return programId ? [programId, label] : null;
          }
          const programId = toPublicId(row);
          return programId ? [programId, programId] : null;
        })
        .filter(Boolean)
    );

  const { allClasses, activeTeacherPersonIds } = await loadSessionCreatorOrgContext({ activeOrgId: orgId, reqUser });
  const candidates = allClasses.filter((classData) => {
    if (!classMatchesProgramFilter(classData, normalizedProgramIds)) return false;
    return rollingGroupTeacherStateOrReason(classData, orgId, activeTeacherPersonIds).ok;
  });

  const classes = [];
  await Promise.all(candidates.map(async (classData) => {
    const programLabels = matchedProgramLabels(classData, normalizedProgramIds, labelMap);
    const row = await buildSessionCreatorClassTableRow({
      classData,
      orgId,
      reqUser,
      normalizedStart,
      normalizedEnd,
      activeTeacherPersonIds,
      programLabels,
      includeWhenIneligible: false
    });
    if (row) classes.push(row);
  }));

  classes.sort((a, b) => String(a.title).localeCompare(String(b.title), undefined, { sensitivity: 'base' }));
  return {
    startDate: normalizedStart,
    endDate: normalizedEnd,
    programIds: normalizedProgramIds,
    classes
  };
}

async function listEligibleClassChoicesForSessionCreator({
  activeOrgId,
  reqUser
} = {}) {
  const { orgId, allClasses, activeTeacherPersonIds } = await loadSessionCreatorOrgContext({ activeOrgId, reqUser });
  const classChoices = [];
  allClasses.forEach((classData) => {
    const eligibility = rollingGroupTeacherStateOrReason(classData, orgId, activeTeacherPersonIds);
    if (!eligibility.ok) return;
    const classId = toPublicId(classData?.id);
    if (!classId) return;
    const title = cleanText(classData?.title || classData?.name || classId);
    const teacherName = cleanText(eligibility.teacherState?.teacherName);
    const programLabels = classProgramLabelsFromTerms(classData);
    const searchText = [title, teacherName, classId, programLabels.join(' ')]
      .map((part) => cleanText(part))
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    classChoices.push({
      classId,
      title,
      teacherName,
      programLabels,
      searchText
    });
  });
  classChoices.sort((a, b) => String(a.title).localeCompare(String(b.title), undefined, { sensitivity: 'base' }));
  return { classChoices };
}

async function listEligibleClassesForClassIds({
  activeOrgId,
  reqUser,
  startDate = '',
  endDate = '',
  classIds = []
} = {}) {
  const orgId = toPublicId(activeOrgId);
  if (!orgId) throw new Error('Active organization is required.');
  const normalizedStart = normalizeDateOnly(startDate);
  const normalizedEnd = normalizeDateOnly(endDate);
  if (!normalizedStart || !normalizedEnd) {
    throw new Error('Start date and end date are required.');
  }
  if (normalizedStart > normalizedEnd) {
    throw new Error('Start date must be on or before end date.');
  }
  const normalizedClassIds = validateClassIds(classIds);
  const { allClasses, activeTeacherPersonIds } = await loadSessionCreatorOrgContext({ activeOrgId: orgId, reqUser });
  const classById = new Map();
  allClasses.forEach((row) => {
    const id = toPublicId(row?.id);
    if (id) classById.set(id, row);
  });

  const classes = [];
  await Promise.all(normalizedClassIds.map(async (classId) => {
    const classData = classById.get(classId);
    if (!classData) {
      classes.push({
        classId,
        title: classId,
        teacherId: '',
        teacherName: '',
        enrollmentCount: 0,
        programLabels: [],
        usualTimeLabel: '',
        startTime: '',
        endTime: '',
        timeSource: 'none',
        sessionTimeSampleCount: 0,
        dayNames: [],
        selectable: false,
        ineligibleReason: 'Class is not available for session creation.'
      });
      return;
    }
    const row = await buildSessionCreatorClassTableRow({
      classData,
      orgId,
      reqUser,
      normalizedStart,
      normalizedEnd,
      activeTeacherPersonIds,
      programLabels: classProgramLabelsFromTerms(classData),
      includeWhenIneligible: true,
      allowZeroEnrollment: true
    });
    if (row) classes.push(row);
  }));

  classes.sort((a, b) => String(a.title).localeCompare(String(b.title), undefined, { sensitivity: 'base' }));
  return {
    startDate: normalizedStart,
    endDate: normalizedEnd,
    classIds: normalizedClassIds,
    classes
  };
}

function classNeedsCycleEndExtensionOnBatch(previousCycleEnd = '', proposedCycleEnd = '') {
  const previous = normalizeDateOnly(previousCycleEnd);
  const proposed = normalizeDateOnly(proposedCycleEnd);
  return Boolean(previous && proposed && proposed > previous);
}

function formatCycleExtensionPreflightWarning(previousCycleEnd = '', proposedCycleEnd = '') {
  const previous = normalizeDateOnly(previousCycleEnd);
  const proposed = normalizeDateOnly(proposedCycleEnd);
  if (!previous || !proposed || proposed <= previous) return '';
  return `Class cycle end (${previous}) does not cover all new sessions. It will be extended to ${proposed} when sessions are created.`;
}

function summarizeRollingCycleIssues(classData = {}, proposedSessions = [], options = {}) {
  const mode = String(classData?.registrationMode || '').trim().toLowerCase();
  if (mode !== 'rolling') return [];

  const warnings = [];
  const cycleStart = normalizeDateOnly(classData?.cycleStartDate);
  const cycleEnd = normalizeDateOnly(classData?.cycleEndDate);
  if (!cycleStart) {
    warnings.push('Cycle start date is required for this rolling class.');
    return warnings;
  }

  const rows = Array.isArray(proposedSessions) ? proposedSessions : [];
  const outside = rows
    .map((row) => normalizeDateOnly(row?.date))
    .filter((date) => {
      if (!date) return false;
      if (date < cycleStart) return true;
      if (options.skipBeyondCycleEndWarning && cycleEnd && date > cycleEnd) return false;
      return Boolean(cycleEnd && date > cycleEnd);
    });

  if (outside.length) {
    const sample = outside.slice(0, 3).join(', ');
    const suffix = outside.length > 3 ? ` (+${outside.length - 3} more)` : '';
    warnings.push(`Some proposed session dates fall outside the class cycle (${cycleStart}${cycleEnd ? ` – ${cycleEnd}` : ''}): ${sample}${suffix}.`);
  }
  return warnings;
}

function mapConflictWarnings(conflictResult = {}) {
  const all = Array.isArray(conflictResult.allConflicts) ? conflictResult.allConflicts : [];
  if (!all.length) return [];
  const lines = all
    .slice(0, MAX_CONFLICT_LINES)
  .map((row) => sessionConflictDetectionService.formatScheduleConflictSummaryLine(row));
  if (all.length > MAX_CONFLICT_LINES) {
    lines.push(`(+${all.length - MAX_CONFLICT_LINES} more conflict(s))`);
  }
  return lines;
}

async function buildSessionCreatorPreflightContext({
  activeOrgId,
  reqUser,
  classIds = [],
  startDate = '',
  endDate = ''
} = {}) {
  const normalizedIds = (Array.isArray(classIds) ? classIds : [])
    .map((id) => toPublicId(id))
    .filter(Boolean);
  const existingSessionsByClassId = new Map();
  await Promise.all(normalizedIds.map(async (classId) => {
    const sessions = await schoolDataService.getClassSessions(classId, reqUser);
    existingSessionsByClassId.set(classId, Array.isArray(sessions) ? sessions : []);
  }));
  const allStudents = await schoolDataService.fetchAllData('students', {}, reqUser);
  return {
    activeOrgId,
    reqUser,
    startDate: normalizeDateOnly(startDate),
    endDate: normalizeDateOnly(endDate),
    existingSessionsByClassId,
    studentRows: Array.isArray(allStudents) ? allStudents : [],
    studentEventsCache: new Map(),
    teacherPrefetchByInstructor: new Map()
  };
}

async function resolveTeacherPrefetchForContext(preflightContext, instructorPersonId = '') {
  if (!preflightContext) return null;
  const instructorId = toPublicId(instructorPersonId);
  if (!instructorId) return null;
  const cacheKey = `${instructorId}::${preflightContext.startDate}::${preflightContext.endDate}`;
  if (preflightContext.teacherPrefetchByInstructor.has(cacheKey)) {
    return preflightContext.teacherPrefetchByInstructor.get(cacheKey);
  }
  const prefetch = await sessionConflictDetectionService.buildTeacherScheduleConflictPrefetch({
    activeOrgId: preflightContext.activeOrgId,
    reqUser: preflightContext.reqUser,
    instructorPersonId: instructorId,
    startDate: preflightContext.startDate,
    endDate: preflightContext.endDate
  });
  preflightContext.teacherPrefetchByInstructor.set(cacheKey, prefetch);
  return prefetch;
}

async function preflightClass({ classData, batchSpec, reqUser, preflightContext = null } = {}) {
  const classId = toPublicId(classData?.id);
  const warnings = [];
  const errors = [];

  if (!batchSpec.startTime || !batchSpec.endTime) {
    return {
      classId,
      status: 'skipped',
      sessionsToCreate: 0,
      skippedExistingCount: 0,
      matchingDatesCount: 0,
      needsCycleExtension: false,
      proposedCycleEndDate: '',
      warnings: [],
      errors: ['Missing usual session times on the class.']
    };
  }

  let preview;
  const cachedSessions = preflightContext?.existingSessionsByClassId?.get(classId);
  try {
    preview = await rollingEnrollmentSessionAlignmentService.previewGapBatchSessions({
      classData,
      batchSpec,
      reqUser,
      ...(Array.isArray(cachedSessions) ? { existingSessions: cachedSessions } : {})
    });
  } catch (error) {
    return {
      classId,
      status: 'error',
      sessionsToCreate: 0,
      skippedExistingCount: 0,
      matchingDatesCount: 0,
      needsCycleExtension: false,
      proposedCycleEndDate: '',
      warnings: [],
      errors: [error?.message || 'Unable to preview sessions.']
    };
  }

  const proposedSessions = Array.isArray(preview?.proposedSessions) ? preview.proposedSessions : [];
  const existingSessions = Array.isArray(preview?.existingSessions) ? preview.existingSessions : [];

  const exceptionSet = new Set(
    (Array.isArray(batchSpec.exceptionDates) ? batchSpec.exceptionDates : [])
      .map((row) => normalizeDateOnly(row))
      .filter(Boolean)
  );
  const matchingDates = iterateMatchingDatesInRange({
    startDate: batchSpec.startDate,
    endDate: batchSpec.endDate,
    daysOfWeek: batchSpec.daysOfWeek,
    exceptionDates: exceptionSet
  });
  const existingDateSet = new Set(existingSessions.map((row) => getSessionDate(row)).filter(Boolean));
  const skippedExistingCount = matchingDates.filter((date) => existingDateSet.has(date)).length;

  const previousCycleEnd = normalizeDateOnly(classData?.cycleEndDate);
  const proposedCycleEndDate = rollingEnrollmentSessionAlignmentService.computeProposedCycleEndDate({
    cycleEndDate: previousCycleEnd,
    sessions: [...existingSessions, ...proposedSessions],
    existingSessions
  });
  const needsCycleExtension = classNeedsCycleEndExtensionOnBatch(previousCycleEnd, proposedCycleEndDate);
  const cycleExtensionWarning = formatCycleExtensionPreflightWarning(previousCycleEnd, proposedCycleEndDate);
  if (cycleExtensionWarning) {
    warnings.push(cycleExtensionWarning);
  }

  warnings.push(...summarizeRollingCycleIssues(classData, proposedSessions, {
    skipBeyondCycleEndWarning: needsCycleExtension
  }));

  const resolvedTeacher = rollingEnrollmentSessionAlignmentService.resolveDefaultTeacherFromClass(classData, batchSpec);
  const teacherConflictPrefetch = await resolveTeacherPrefetchForContext(
    preflightContext,
    resolvedTeacher.teacherId
  );
  const conflictResult = await sessionConflictDetectionService.evaluateEnrollmentGapBatchConflicts({
    classData,
    proposedSessions,
    teacherId: resolvedTeacher.teacherId,
    enrollingStudentId: '',
    reqUser,
    teacherConflictPrefetch,
    studentsPreload: preflightContext?.studentRows,
    studentEventsCache: preflightContext?.studentEventsCache,
    conflictStartDate: batchSpec.startDate,
    conflictEndDate: batchSpec.endDate
  });
  if (conflictResult.hasConflicts) {
    warnings.push(...mapConflictWarnings(conflictResult));
  }

  if (skippedExistingCount > 0) {
    warnings.push(`${skippedExistingCount} date(s) in range already have sessions and will be skipped.`);
  }

  return {
    classId,
    title: cleanText(classData?.title || classData?.name || classId),
    status: errors.length ? 'error' : 'ok',
    sessionsToCreate: proposedSessions.length,
    skippedExistingCount,
    matchingDatesCount: matchingDates.length,
    needsCycleExtension,
    proposedCycleEndDate: proposedCycleEndDate || '',
    previousCycleEndDate: previousCycleEnd,
    warnings,
    errors
  };
}

async function preflightBulk({
  activeOrgId,
  reqUser,
  startDate,
  endDate,
  daysOfWeek,
  classIds,
  programIds,
  skipHolidays,
  classTimes
} = {}) {
  const normalized = validateBulkInputs({
    startDate,
    endDate,
    daysOfWeek,
    classIds,
    programIds,
    skipHolidays,
    classTimes
  });
  const holidayExceptionDates = await resolveHolidayExceptionDates({
    reqUser,
    startDate: normalized.startDate,
    endDate: normalized.endDate,
    skipHolidays: normalized.skipHolidays
  });
  const classMap = await loadClassMapForOrg({
    activeOrgId,
    reqUser,
    classIds: normalized.classIds
  });

  const missingIds = normalized.classIds.filter((id) => !classMap.has(id));
  if (missingIds.length) {
    throw new Error('One or more selected classes are not available for session creation.');
  }

  const teachers = await schoolDataService.fetchAllData('teachers', {}, reqUser);
  const activeTeacherPersonIds = buildTeacherPersonIdSet(teachers, activeOrgId);

  const preflightContext = await buildSessionCreatorPreflightContext({
    activeOrgId,
    reqUser,
    classIds: normalized.classIds,
    startDate: normalized.startDate,
    endDate: normalized.endDate
  });

  const perClass = await Promise.all(normalized.classIds.map(async (classId) => {
    const classData = classMap.get(classId);
    if (!isRollingGroupClass(classData)) {
      return {
        classId,
        status: 'skipped',
        sessionsToCreate: 0,
        skippedExistingCount: 0,
        matchingDatesCount: 0,
        needsCycleExtension: false,
        warnings: [],
        errors: ['Class is not an eligible rolling group class.']
      };
    }
    const teacherState = resolveDeliveryTeacherActiveOnClass(classData, activeTeacherPersonIds);
    if (!teacherState.active) {
      return {
        classId,
        status: 'skipped',
        sessionsToCreate: 0,
        skippedExistingCount: 0,
        matchingDatesCount: 0,
        needsCycleExtension: false,
        warnings: [],
        errors: [teacherState.reason || 'Instructor is not active.']
      };
    }

    const classTime = normalized.classTimeMap.get(classId) || {};
    const batchSpec = buildBatchSpecForClass(classData, {
      startDate: normalized.startDate,
      endDate: normalized.endDate,
      daysOfWeek: normalized.daysOfWeek,
      holidayExceptionDates,
      startTime: classTime.startTime,
      endTime: classTime.endTime
    });
    return preflightClass({ classData, batchSpec, reqUser, preflightContext });
  }));

  const totalToCreate = perClass.reduce((sum, row) => sum + (Number(row.sessionsToCreate) || 0), 0);
  const classesWithWarnings = perClass.filter((row) => (Array.isArray(row.warnings) ? row.warnings.length : 0) > 0).length;

  return {
    startDate: normalized.startDate,
    endDate: normalized.endDate,
    daysOfWeek: normalized.daysOfWeek,
    classIds: normalized.classIds,
    programIds: normalized.programIds,
    skipHolidays: normalized.skipHolidays,
    classTimes: normalized.classIds.map((classId) => {
      const row = normalized.classTimeMap.get(classId) || {};
      return { classId, startTime: row.startTime || '', endTime: row.endTime || '' };
    }),
    holidayDatesSkippedCount: holidayExceptionDates.length,
    totalToCreate,
    classesWithWarnings,
    perClass
  };
}

async function executeBulk({
  activeOrgId,
  reqUser,
  startDate,
  endDate,
  daysOfWeek,
  classIds,
  programIds,
  skipHolidays,
  classTimes,
  extendCycleEndDate = true
} = {}) {
  const normalized = validateBulkInputs({
    startDate,
    endDate,
    daysOfWeek,
    classIds,
    programIds,
    skipHolidays,
    classTimes
  });
  const holidayExceptionDates = await resolveHolidayExceptionDates({
    reqUser,
    startDate: normalized.startDate,
    endDate: normalized.endDate,
    skipHolidays: normalized.skipHolidays
  });
  const classMap = await loadClassMapForOrg({
    activeOrgId,
    reqUser,
    classIds: normalized.classIds
  });

  const teachers = await schoolDataService.fetchAllData('teachers', {}, reqUser);
  const activeTeacherPersonIds = buildTeacherPersonIdSet(teachers, activeOrgId);

  const results = [];
  let totalCreated = 0;

  for (const classId of normalized.classIds) {
    const classData = classMap.get(classId);
    if (!classData || !isRollingGroupClass(classData)) {
      results.push({
        classId,
        status: 'error',
        createdCount: 0,
        message: 'Class is not eligible for session creation.'
      });
      continue;
    }
    const teacherState = resolveDeliveryTeacherActiveOnClass(classData, activeTeacherPersonIds);
    if (!teacherState.active) {
      results.push({
        classId,
        status: 'error',
        createdCount: 0,
        message: teacherState.reason || 'Instructor is not active.'
      });
      continue;
    }

    const classTime = normalized.classTimeMap.get(classId) || {};
    const batchSpec = buildBatchSpecForClass(classData, {
      startDate: normalized.startDate,
      endDate: normalized.endDate,
      daysOfWeek: normalized.daysOfWeek,
      holidayExceptionDates,
      startTime: classTime.startTime,
      endTime: classTime.endTime
    });
    if (!batchSpec.startTime || !batchSpec.endTime) {
      results.push({
        classId,
        status: 'error',
        createdCount: 0,
        message: 'Missing usual session times on the class.'
      });
      continue;
    }

    try {
      const commitResult = await rollingEnrollmentSessionAlignmentService.commitGapBatchSessions({
        classData,
        batchSpec: {
          ...batchSpec,
          extendCycleEndDate: extendCycleEndDate === true
        },
        reqUser,
        extendCycleEndDate: extendCycleEndDate === true
      });
      const createdCount = Number(commitResult?.createdCount) || 0;
      totalCreated += createdCount;
      results.push({
        classId,
        title: cleanText(classData?.title || classData?.name || classId),
        status: 'success',
        createdCount,
        cycleEndDateExtended: commitResult?.cycleEndDateExtended === true,
        newCycleEndDate: commitResult?.newCycleEndDate || '',
        message: createdCount
          ? `Created ${createdCount} session(s).`
          : 'No new sessions were created (existing dates may already be filled).'
      });
    } catch (error) {
      results.push({
        classId,
        title: cleanText(classData?.title || classData?.name || classId),
        status: 'error',
        createdCount: 0,
        message: error?.message || 'Unable to create sessions for this class.'
      });
    }
  }

  const successCount = results.filter((row) => row.status === 'success' && (Number(row.createdCount) || 0) > 0).length;
  return {
    totalCreated,
    successCount,
    results
  };
}

module.exports = {
  listEligibleClassesForPrograms,
  listEligibleClassChoicesForSessionCreator,
  listEligibleClassesForClassIds,
  preflightBulk,
  executeBulk,
  buildBatchSpecForClass,
  normalizeDaysOfWeek,
  normalizeSkipHolidays,
  normalizeSessionClockTime,
  resolveUsualSessionTimes,
  buildClassTimeOverrideMap,
  validateBulkInputs,
  validateProgramIds,
  resolveHolidayExceptionDates,
  classMatchesProgramFilter,
  isRollingGroupClass,
  resolveDeliveryTeacherActiveOnClass,
  classNeedsCycleEndExtensionOnBatch,
  formatCycleExtensionPreflightWarning,
  summarizeRollingCycleIssues
};