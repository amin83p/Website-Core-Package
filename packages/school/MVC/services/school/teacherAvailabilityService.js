'use strict';

const schoolDataService = require('./schoolDataService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const schedulingTimePolicyModel = require('../../models/school/schedulingTimePolicyModel');
const schedulingTimePolicyService = require('./schedulingTimePolicyService');
const sessionStatusPolicyService = require('./sessionStatusPolicyService');
const teacherTeachingQualificationsService = require('./teacherTeachingQualificationsService');
const sessionConflictDetectionService = require('./sessionConflictDetectionService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

function normalizeDateOnly(value) {
  const token = String(value || '').trim();
  if (!token) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  const parsed = new Date(token);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

function listDatesInclusive(startDate, endDate) {
  const start = normalizeDateOnly(startDate);
  const end = normalizeDateOnly(endDate) || start;
  if (!start || !end || start > end) return [];
  const out = [];
  const cursor = new Date(`${start}T00:00:00Z`);
  const endMs = new Date(`${end}T00:00:00Z`).getTime();
  while (cursor.getTime() <= endMs) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

function clipFrameToDayBounds(frame, dayBounds) {
  const boundStart = schedulingTimePolicyService.timeToMinutes(dayBounds.earliestStart);
  const boundEnd = schedulingTimePolicyService.timeToMinutes(dayBounds.latestEnd);
  const frameStart = schedulingTimePolicyService.timeToMinutes(frame.startTime);
  const frameEnd = schedulingTimePolicyService.timeToMinutes(frame.endTime);
  const start = Math.max(frameStart, boundStart);
  const end = Math.min(frameEnd, boundEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return null;
  return {
    ...frame,
    startTime: schedulingTimePolicyService.minutesToClock(start),
    endTime: schedulingTimePolicyService.minutesToClock(end)
  };
}

const SLOT_AVAILABILITY_MAX_RANGE_DAYS = 180;
const SLOT_DURATION_DEFAULT_MINUTES = 180;
const SLOT_DURATION_MIN_MINUTES = 15;
const SLOT_DURATION_MAX_MINUTES = 480;
const SLOT_DAY_WINDOW_DEFAULT_START = '09:00';
const SLOT_DAY_WINDOW_DEFAULT_END = '18:30';
const SLOT_DAY_WINDOW_CHUNK_MINUTES = 30;

function normalizeWeekdaySet(weekdays) {
  const set = new Set();
  (Array.isArray(weekdays) ? weekdays : []).forEach((value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return;
    const day = Math.floor(n);
    if (day >= 0 && day <= 6) set.add(day);
  });
  return set;
}

function weekdayIndexFromIsoDate(isoDate) {
  const token = normalizeDateOnly(isoDate);
  if (!token) return null;
  return new Date(`${token}T12:00:00Z`).getUTCDay();
}

function listDatesForWeekdays(startDate, endDate, weekdays) {
  const weekdaySet = normalizeWeekdaySet(weekdays);
  if (!weekdaySet.size) return [];
  return listDatesInclusive(startDate, endDate).filter((date) => {
    const idx = weekdayIndexFromIsoDate(date);
    return idx != null && weekdaySet.has(idx);
  });
}

function addDaysIso(isoDate, dayCount) {
  const start = normalizeDateOnly(isoDate);
  if (!start) return '';
  const cursor = new Date(`${start}T00:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + Number(dayCount || 0));
  return cursor.toISOString().slice(0, 10);
}

const SLOT_OCCURRENCE_MAX_SESSION_COUNT = 72;
const SLOT_OCCURRENCE_COUNT_SCAN_DAYS = 730;

function normalizeBlockedDateSet(blockedDates) {
  const blocked = new Set();
  (Array.isArray(blockedDates) ? blockedDates : []).forEach((value) => {
    const token = normalizeDateOnly(value);
    if (token) blocked.add(token);
  });
  return blocked;
}

function resolveOccurrenceDates({
  startDate = '',
  endDate = '',
  limitMode = 'endDate',
  sessionCount = 1,
  weekdays = [],
  blockedDates = []
} = {}) {
  const rangeStart = normalizeDateOnly(startDate);
  const weekdaySet = normalizeWeekdaySet(weekdays);
  const blocked = normalizeBlockedDateSet(blockedDates);
  const canPlace = (date) => !blocked.has(date);
  const mode = String(limitMode || 'endDate').trim() === 'count' ? 'count' : 'endDate';
  if (!rangeStart || !weekdaySet.size) return [];

  if (mode === 'endDate') {
    const rangeEnd = normalizeDateOnly(endDate);
    if (!rangeEnd || rangeStart > rangeEnd) return [];
    return listDatesForWeekdays(rangeStart, rangeEnd, weekdays).filter(canPlace);
  }

  const targetCount = Math.max(
    1,
    Math.min(SLOT_OCCURRENCE_MAX_SESSION_COUNT, Math.round(Number(sessionCount) || 1))
  );
  const scanEnd = addDaysIso(rangeStart, SLOT_OCCURRENCE_COUNT_SCAN_DAYS);
  const out = [];
  let current = rangeStart;
  while (current && current <= scanEnd && out.length < targetCount) {
    const idx = weekdayIndexFromIsoDate(current);
    if (idx != null && weekdaySet.has(idx) && canPlace(current)) out.push(current);
    current = addDaysIso(current, 1);
  }
  return out;
}

function resolveGridDisplayDates({
  startDate = '',
  endDate = '',
  limitMode = 'endDate',
  occurrenceDates = [],
  weekdays = []
} = {}) {
  const dates = Array.isArray(occurrenceDates) ? occurrenceDates.filter(Boolean) : [];
  const mode = String(limitMode || 'endDate').trim() === 'count' ? 'count' : 'endDate';
  if (mode === 'count') {
    if (!dates.length) return [];
    return listDatesForWeekdays(dates[0], dates[dates.length - 1], weekdays);
  }
  const rangeStart = normalizeDateOnly(startDate);
  const rangeEnd = normalizeDateOnly(endDate);
  if (!rangeStart || !rangeEnd || rangeStart > rangeEnd) return [];
  return listDatesForWeekdays(rangeStart, rangeEnd, weekdays);
}

async function fetchHolidayDateSetInRange({ startDate = '', endDate = '', reqUser = null } = {}) {
  const start = normalizeDateOnly(startDate);
  const end = normalizeDateOnly(endDate) || start;
  if (!start || !end || start > end) return new Set();
  const allHolidays = await schoolDataService.fetchData('holidays', { q: '' }, reqUser).catch(() => []);
  const blocked = new Set();
  (Array.isArray(allHolidays) ? allHolidays : []).forEach((row) => {
    const dateToken = String(row?.date || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateToken)) return;
    if (dateToken >= start && dateToken <= end) blocked.add(dateToken);
  });
  return blocked;
}

function clipBusyIntervalToMinuteWindow(row, windowStartMin, windowEndMin) {
  const s = schedulingTimePolicyService.timeToMinutes(row?.startTime || row?.start);
  const e = schedulingTimePolicyService.timeToMinutes(row?.endTime || row?.end);
  if (!Number.isFinite(s) || !Number.isFinite(e) || s >= e) return null;
  const startMin = Math.max(s, windowStartMin);
  const endMin = Math.min(e, windowEndMin);
  if (startMin >= endMin) return null;
  return { startMin, endMin };
}

function mergeMinuteRanges(ranges = []) {
  const sorted = (Array.isArray(ranges) ? ranges : [])
    .filter((row) => Number.isFinite(row?.startMin) && Number.isFinite(row?.endMin) && row.endMin > row.startMin)
    .sort((a, b) => a.startMin - b.startMin);
  if (!sorted.length) return [];
  const out = [{ startMin: sorted[0].startMin, endMin: sorted[0].endMin }];
  for (let i = 1; i < sorted.length; i += 1) {
    const cur = sorted[i];
    const last = out[out.length - 1];
    if (cur.startMin <= last.endMin) {
      last.endMin = Math.max(last.endMin, cur.endMin);
    } else {
      out.push({ startMin: cur.startMin, endMin: cur.endMin });
    }
  }
  return out;
}

function buildUnionWindowBusyIntervals({
  occurrenceDates = [],
  teacherDayMap,
  personId = '',
  windowStartMin,
  windowEndMin
} = {}) {
  if (!personId || !Number.isFinite(windowStartMin) || !Number.isFinite(windowEndMin)) return [];
  const pieces = [];
  (Array.isArray(occurrenceDates) ? occurrenceDates : []).forEach((date) => {
    const busyIntervals = teacherDayMap.get(`${personId}::${date}`) || [];
    busyIntervals.forEach((row) => {
      const clipped = clipBusyIntervalToMinuteWindow(row, windowStartMin, windowEndMin);
      if (clipped) pieces.push(clipped);
    });
  });
  return mergeMinuteRanges(pieces).map((row) => ({
    startTime: schedulingTimePolicyService.minutesToClock(row.startMin),
    endTime: schedulingTimePolicyService.minutesToClock(row.endMin)
  }));
}

function listWindowTimeChunks(windowStartMin, windowEndMin, chunkMinutes = SLOT_DAY_WINDOW_CHUNK_MINUTES) {
  if (!Number.isFinite(windowStartMin) || !Number.isFinite(windowEndMin) || windowEndMin <= windowStartMin) {
    return [];
  }
  const chunk = Math.max(15, Math.min(60, Math.round(Number(chunkMinutes) || SLOT_DAY_WINDOW_CHUNK_MINUTES)));
  const chunks = [];
  for (let cursor = windowStartMin; cursor + chunk <= windowEndMin; cursor += chunk) {
    chunks.push({
      startTime: schedulingTimePolicyService.minutesToClock(cursor),
      endTime: schedulingTimePolicyService.minutesToClock(cursor + chunk),
      startMin: cursor,
      endMin: cursor + chunk
    });
  }
  return chunks;
}

function buildTeacherWindowBusyByDate({
  occurrenceDates = [],
  teacherDayMap,
  personId = '',
  windowTimeChunks = []
} = {}) {
  const out = {};
  if (!personId) return out;
  const classDates = Array.isArray(occurrenceDates) ? occurrenceDates : [];
  const chunks = Array.isArray(windowTimeChunks) ? windowTimeChunks : [];
  classDates.forEach((date) => {
    const busyIntervals = teacherDayMap.get(`${personId}::${date}`) || [];
    out[date] = chunks.map((chunk) => {
      const conflict = computeBusyMinutesInWindow(chunk.startMin, chunk.endMin, busyIntervals);
      if (conflict <= 0) return { busy: false, departments: [] };
      const departments = new Set();
      busyIntervals.forEach((row) => {
        const s = schedulingTimePolicyService.timeToMinutes(row?.startTime || row?.start);
        const e = schedulingTimePolicyService.timeToMinutes(row?.endTime || row?.end);
        if (!Number.isFinite(s) || !Number.isFinite(e) || s >= e) return;
        const overlap = schedulingTimePolicyService.intersectIntervalMinutes(
          chunk.startMin,
          chunk.endMin,
          s,
          e
        );
        if (overlap <= 0) return;
        const dept = String(row?.departmentName || '').trim();
        if (dept) departments.add(dept);
      });
      return { busy: true, departments: Array.from(departments).sort((a, b) => a.localeCompare(b)) };
    });
  });
  return out;
}

function computeBusyMinutesInWindow(windowStartMin, windowEndMin, busyIntervals = []) {
  if (!Number.isFinite(windowStartMin) || !Number.isFinite(windowEndMin) || windowStartMin >= windowEndMin) {
    return 0;
  }
  let busy = 0;
  (Array.isArray(busyIntervals) ? busyIntervals : []).forEach((row) => {
    const s = schedulingTimePolicyService.timeToMinutes(row?.startTime || row?.start);
    const e = schedulingTimePolicyService.timeToMinutes(row?.endTime || row?.end);
    if (!Number.isFinite(s) || !Number.isFinite(e) || s >= e) return;
    busy += schedulingTimePolicyService.intersectIntervalMinutes(windowStartMin, windowEndMin, s, e);
  });
  const total = windowEndMin - windowStartMin;
  return Math.max(0, Math.min(total, busy));
}

function resolveProposedSlotWindow(startTime, durationMinutes) {
  const startClock = schedulingTimePolicyService.normalizeClockTime(startTime);
  const duration = Math.max(
    SLOT_DURATION_MIN_MINUTES,
    Math.min(SLOT_DURATION_MAX_MINUTES, Math.round(Number(durationMinutes) || SLOT_DURATION_DEFAULT_MINUTES))
  );
  const startMin = schedulingTimePolicyService.timeToMinutes(startClock);
  if (!Number.isFinite(startMin)) {
    const error = new Error('A valid start time is required.');
    error.statusCode = 400;
    throw error;
  }
  const endMin = startMin + duration;
  if (endMin > 24 * 60) {
    const error = new Error('Session duration extends past midnight.');
    error.statusCode = 400;
    throw error;
  }
  return {
    startTime: startClock,
    endTime: schedulingTimePolicyService.minutesToClock(endMin),
    startMin,
    endMin,
    durationMinutes: duration
  };
}

function resolveEvaluationWindow({
  startTime = '',
  durationMinutes = SLOT_DURATION_DEFAULT_MINUTES,
  dayWindowStart = SLOT_DAY_WINDOW_DEFAULT_START,
  dayWindowEnd = SLOT_DAY_WINDOW_DEFAULT_END
} = {}) {
  const startClock = String(startTime || '').trim();
  if (startClock) {
    const slot = resolveProposedSlotWindow(startClock, durationMinutes);
    return {
      ...slot,
      evaluationMode: 'slot',
      dayWindowStart: '',
      dayWindowEnd: ''
    };
  }
  const windowStart = schedulingTimePolicyService.normalizeClockTime(
    String(dayWindowStart || SLOT_DAY_WINDOW_DEFAULT_START).trim() || SLOT_DAY_WINDOW_DEFAULT_START
  );
  const windowEnd = schedulingTimePolicyService.normalizeClockTime(
    String(dayWindowEnd || SLOT_DAY_WINDOW_DEFAULT_END).trim() || SLOT_DAY_WINDOW_DEFAULT_END
  );
  const startMin = schedulingTimePolicyService.timeToMinutes(windowStart);
  const endMin = schedulingTimePolicyService.timeToMinutes(windowEnd);
  if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) {
    const error = new Error('A valid day window start and end time are required.');
    error.statusCode = 400;
    throw error;
  }
  const duration = endMin - startMin;
  return {
    startTime: windowStart,
    endTime: windowEnd,
    startMin,
    endMin,
    durationMinutes: duration,
    evaluationMode: 'dayWindow',
    dayWindowStart: windowStart,
    dayWindowEnd: windowEnd
  };
}

async function buildTeacherDayBusyMap({ orgId, startDate, endDate, reqUser, personIdFilter = null }) {
  const personFilterSet = personIdFilter instanceof Set && personIdFilter.size
    ? personIdFilter
    : null;
  const statusMap = await sessionStatusPolicyService.getStatusMap(orgId, { includeInactive: true });
  const teacherIdentityLookup = await sessionConflictDetectionService.buildTeacherIdentityLookup({
    activeOrgId: orgId,
    reqUser
  });
  const allClasses = await schoolDataService.fetchAllData('classes', {}, reqUser).catch(() => []);
  const scopedClasses = (Array.isArray(allClasses) ? allClasses : []).filter((row) => idsEqual(row?.orgId, orgId));
  const classSessionsBundle = await Promise.all(
    scopedClasses.map(async (row) => ({
      classId: toPublicId(row?.id),
      sessions: sessionConflictDetectionService.filterSessionsForConflictWindow(
        await schoolDataService.getClassSessions(row?.id, reqUser),
        startDate,
        endDate
      )
    }))
  );

  const teacherDayMap = new Map();
  classSessionsBundle.forEach((bundle) => {
    const sourceClassId = String(bundle?.classId || '').trim();
    const sourceClassRow = scopedClasses.find((row) => idsEqual(row?.id, sourceClassId));
    const classFallbackTeacherId = toPublicId(sourceClassRow?.instructors?.[0]?.personId);
    const sessionRows = Array.isArray(bundle?.sessions) ? bundle.sessions : [];
    sessionRows.forEach((sessionRow) => {
      if (sessionStatusPolicyService.shouldExcludeFromTeacherIndexByMap(statusMap, {
        status: sessionRow?.status,
        notes: sessionRow?.notes
      })) return;
      const date = String(sessionRow?.date || '').trim();
      const startTime = schedulingTimePolicyService.normalizeClockTime(sessionRow?.startTime);
      const endTime = schedulingTimePolicyService.normalizeClockTime(sessionRow?.endTime);
      if (!date || !startTime || !endTime) return;
      const deliveryPersonIds = sessionConflictDetectionService.resolveSessionDeliveryPersonIds(
        sessionRow,
        classFallbackTeacherId,
        teacherIdentityLookup
      );
      deliveryPersonIds.forEach((personId) => {
        if (!personId) return;
        if (personFilterSet && !personFilterSet.has(personId)) return;
        const key = `${personId}::${date}`;
        if (!teacherDayMap.has(key)) teacherDayMap.set(key, []);
        const departmentName = String(
          sourceClassRow?.deliveryDepartmentName || sourceClassRow?.departmentName || ''
        ).trim();
        teacherDayMap.get(key).push({ startTime, endTime, departmentName });
      });
    });
  });
  return teacherDayMap;
}

async function rankTeachersByAvailability({
  orgId = '',
  startDate = '',
  endDate = '',
  departmentId = '',
  programId = '',
  teacherIds = null,
  reqUser = null
} = {}) {
  const activeOrgId = toPublicId(orgId);
  const rangeStart = normalizeDateOnly(startDate);
  const rangeEnd = normalizeDateOnly(endDate) || rangeStart;
  if (!activeOrgId) {
    const error = new Error('Organization is required.');
    error.statusCode = 400;
    throw error;
  }
  if (!rangeStart || !rangeEnd || rangeStart > rangeEnd) {
    const error = new Error('A valid start and end date are required.');
    error.statusCode = 400;
    throw error;
  }

  const policy = await schedulingTimePolicyModel.getPolicyForOrg(activeOrgId);
  if (!policy?.timeFrames?.length) {
    const error = new Error('Scheduling time frames are not configured for this organization.');
    error.statusCode = 400;
    throw error;
  }

  const frames = policy.timeFrames
    .map((frame) => clipFrameToDayBounds(frame, policy.dayBounds))
    .filter(Boolean);
  if (!frames.length) {
    const error = new Error('No usable scheduling time frames fall within day bounds.');
    error.statusCode = 400;
    throw error;
  }

  const teacherRows = await schoolDataService.fetchAllData('teachers', {}, reqUser).catch(() => []);
  const limitSet = Array.isArray(teacherIds) && teacherIds.length
    ? new Set(teacherIds.map((id) => toPublicId(id)).filter(Boolean))
    : null;

  let candidates = (Array.isArray(teacherRows) ? teacherRows : []).filter((row) => {
    if (!idsEqual(row?.orgId, activeOrgId)) return false;
    if (!teacherTeachingQualificationsService.isActiveTeacherRecord(row)) return false;
    if (limitSet && !limitSet.has(toPublicId(row?.id))) return false;
    return teacherTeachingQualificationsService.teacherMatchesQualificationFilter(row, {
      departmentId,
      programId,
      startDate: rangeStart,
      endDate: rangeEnd
    });
  });

  const teacherDayMap = await buildTeacherDayBusyMap({
    orgId: activeOrgId,
    startDate: rangeStart,
    endDate: rangeEnd,
    reqUser
  });

  const dates = listDatesInclusive(rangeStart, rangeEnd);
  const personIds = candidates.map((row) => toPublicId(row?.personId)).filter(Boolean);
  const personById = await schoolPersonAccessService.buildPersonByIdMap({ reqUser, personIds });

  const teachers = candidates.map((teacher) => {
    const personId = toPublicId(teacher?.personId);
    const byFrame = frames.map((frame) => {
      let freeMinutes = 0;
      dates.forEach((date) => {
        const busyKey = `${personId}::${date}`;
        const busyIntervals = teacherDayMap.get(busyKey) || [];
        freeMinutes += schedulingTimePolicyService.freeMinutesInFrame(frame, busyIntervals);
      });
      return { frameId: frame.id, label: frame.label, freeMinutes };
    });
    const totalFreeMinutes = byFrame.reduce((sum, row) => sum + Number(row.freeMinutes || 0), 0);
    let sessionCount = 0;
    dates.forEach((date) => {
      const busyKey = `${personId}::${date}`;
      sessionCount += (teacherDayMap.get(busyKey) || []).length;
    });
    const person = personById.get(personId);
    const displayName = person
      ? schoolPersonAccessService.formatPersonName(person, personId)
      : String(teacher?.employeeNumber || personId || teacher?.id || '').trim();
    return {
      teacherId: toPublicId(teacher?.id),
      personId,
      displayName,
      totalFreeMinutes,
      byFrame,
      sessionCount
    };
  }).sort((a, b) => b.totalFreeMinutes - a.totalFreeMinutes || String(a.displayName).localeCompare(String(b.displayName)));

  return {
    orgId: activeOrgId,
    startDate: rangeStart,
    endDate: rangeEnd,
    dayBounds: policy.dayBounds,
    timeFrames: frames,
    teachers
  };
}

async function evaluateTeachersProgramSlotAvailability({
  orgId = '',
  startDate = '',
  endDate = '',
  limitMode = 'endDate',
  sessionCount = 4,
  skipHolidays = true,
  blockedDates = null,
  weekdays = [],
  startTime = '',
  durationMinutes = SLOT_DURATION_DEFAULT_MINUTES,
  dayWindowStart = '',
  dayWindowEnd = '',
  departmentId = '',
  programId = '',
  reqUser = null
} = {}) {
  const activeOrgId = toPublicId(orgId);
  const rangeStart = normalizeDateOnly(startDate);
  if (!activeOrgId) {
    const error = new Error('Organization is required.');
    error.statusCode = 400;
    throw error;
  }
  if (!rangeStart) {
    const error = new Error('A valid start date is required.');
    error.statusCode = 400;
    throw error;
  }
  const programFilter = String(programId || '').trim();
  if (!programFilter) {
    const error = new Error('Select a program.');
    error.statusCode = 400;
    throw error;
  }
  const weekdaySet = normalizeWeekdaySet(weekdays);
  if (!weekdaySet.size) {
    const error = new Error('Select at least one weekday.');
    error.statusCode = 400;
    throw error;
  }
  const resolvedLimitMode = String(limitMode || 'endDate').trim() === 'count' ? 'count' : 'endDate';
  const rangeEndInput = normalizeDateOnly(endDate);
  if (resolvedLimitMode === 'endDate') {
    if (!rangeEndInput || rangeStart > rangeEndInput) {
      const error = new Error('A valid end date is required.');
      error.statusCode = 400;
      throw error;
    }
  } else {
    const count = Math.round(Number(sessionCount));
    if (!Number.isFinite(count) || count < 1 || count > SLOT_OCCURRENCE_MAX_SESSION_COUNT) {
      const error = new Error(`Number of sessions must be between 1 and ${SLOT_OCCURRENCE_MAX_SESSION_COUNT}.`);
      error.statusCode = 400;
      throw error;
    }
  }

  let blockedList = Array.isArray(blockedDates) ? blockedDates : [];
  const shouldSkipHolidays = skipHolidays !== false && skipHolidays !== 0 && skipHolidays !== 'false';
  let holidayDateSet = new Set();
  if (shouldSkipHolidays) {
    const holidayRangeEnd = resolvedLimitMode === 'endDate'
      ? rangeEndInput
      : addDaysIso(rangeStart, SLOT_OCCURRENCE_COUNT_SCAN_DAYS);
    holidayDateSet = await fetchHolidayDateSetInRange({
      startDate: rangeStart,
      endDate: holidayRangeEnd,
      reqUser
    });
    blockedList = Array.from(new Set([...blockedList, ...holidayDateSet]));
  }

  const occurrenceDates = resolveOccurrenceDates({
    startDate: rangeStart,
    endDate: rangeEndInput,
    limitMode: resolvedLimitMode,
    sessionCount,
    weekdays,
    blockedDates: blockedList
  });
  if (!occurrenceDates.length) {
    const error = new Error('No matching class days were found for this schedule.');
    error.statusCode = 400;
    throw error;
  }
  const rangeEnd = occurrenceDates[occurrenceDates.length - 1];
  const displayDates = resolveGridDisplayDates({
    startDate: rangeStart,
    endDate: resolvedLimitMode === 'endDate' ? rangeEndInput : rangeEnd,
    limitMode: resolvedLimitMode,
    occurrenceDates,
    weekdays
  });
  const holidayDates = displayDates.filter((date) => holidayDateSet.has(date));
  if (occurrenceDates.length > SLOT_AVAILABILITY_MAX_RANGE_DAYS) {
    const error = new Error(`Date range is too long (max ${SLOT_AVAILABILITY_MAX_RANGE_DAYS} class days).`);
    error.statusCode = 400;
    throw error;
  }
  const slot = resolveEvaluationWindow({
    startTime,
    durationMinutes,
    dayWindowStart,
    dayWindowEnd
  });
  let windowTimeChunks = [];
  if (slot.evaluationMode === 'dayWindow') {
    windowTimeChunks = listWindowTimeChunks(slot.startMin, slot.endMin, SLOT_DAY_WINDOW_CHUNK_MINUTES);
    if (!windowTimeChunks.length) {
      const error = new Error('Day window must be long enough for at least one 30-minute chunk.');
      error.statusCode = 400;
      throw error;
    }
  }

  const teacherRows = await schoolDataService.fetchAllData('teachers', {}, reqUser).catch(() => []);
  const candidates = (Array.isArray(teacherRows) ? teacherRows : []).filter((row) => {
    if (!idsEqual(row?.orgId, activeOrgId)) return false;
    if (!teacherTeachingQualificationsService.isActiveTeacherRecord(row)) return false;
    return teacherTeachingQualificationsService.teacherMatchesQualificationFilter(row, {
      departmentId,
      programId: programFilter,
      startDate: rangeStart,
      endDate: rangeEnd
    });
  });

  const personIdFilter = new Set(
    candidates.map((row) => toPublicId(row?.personId)).filter(Boolean)
  );
  const teacherDayMap = await buildTeacherDayBusyMap({
    orgId: activeOrgId,
    startDate: rangeStart,
    endDate: rangeEnd,
    reqUser,
    personIdFilter
  });

  const personIds = Array.from(personIdFilter);
  const personById = await schoolPersonAccessService.buildPersonByIdMap({ reqUser, personIds });

  const teachers = candidates.map((teacher) => {
    const personId = toPublicId(teacher?.personId);
    const daySegments = occurrenceDates.map((date) => {
      const busyKey = `${personId}::${date}`;
      const busyIntervals = teacherDayMap.get(busyKey) || [];
      const conflictMinutes = computeBusyMinutesInWindow(slot.startMin, slot.endMin, busyIntervals);
      const freeMinutes = Math.max(0, slot.durationMinutes - conflictMinutes);
      return {
        date,
        slotMinutes: slot.durationMinutes,
        conflictMinutes,
        freeMinutes,
        conflictPercent: slot.durationMinutes > 0
          ? Math.round((conflictMinutes / slot.durationMinutes) * 1000) / 10
          : 0
      };
    });
    const totalSlotMinutes = slot.durationMinutes * daySegments.length;
    const conflictMinutes = daySegments.reduce((sum, row) => sum + Number(row.conflictMinutes || 0), 0);
    const freeMinutes = Math.max(0, totalSlotMinutes - conflictMinutes);
    const conflictPercent = totalSlotMinutes > 0
      ? Math.round((conflictMinutes / totalSlotMinutes) * 1000) / 10
      : 0;
    const freePercent = totalSlotMinutes > 0
      ? Math.round((freeMinutes / totalSlotMinutes) * 1000) / 10
      : 100;
    let sessionCount = 0;
    occurrenceDates.forEach((date) => {
      sessionCount += (teacherDayMap.get(`${personId}::${date}`) || []).length;
    });
    const person = personById.get(personId);
    const displayName = person
      ? schoolPersonAccessService.formatPersonName(person, personId)
      : String(teacher?.employeeNumber || personId || teacher?.id || '').trim();
    const rowPayload = {
      teacherId: toPublicId(teacher?.id),
      personId,
      displayName,
      totalSlotMinutes,
      conflictMinutes,
      freeMinutes,
      conflictPercent,
      freePercent,
      sessionCount,
      daySegments
    };
    if (slot.evaluationMode === 'dayWindow') {
      rowPayload.windowBusyByDate = buildTeacherWindowBusyByDate({
        occurrenceDates: displayDates,
        teacherDayMap,
        personId,
        windowTimeChunks
      });
    }
    return rowPayload;
  }).sort((a, b) => (
    a.conflictPercent - b.conflictPercent
    || b.freePercent - a.freePercent
    || String(a.displayName).localeCompare(String(b.displayName))
  ));

  return {
    orgId: activeOrgId,
    programId: programFilter,
    departmentId: String(departmentId || '').trim(),
    startDate: rangeStart,
    endDate: rangeEnd,
    limitMode: resolvedLimitMode,
    sessionCount: resolvedLimitMode === 'count'
      ? Math.max(1, Math.min(SLOT_OCCURRENCE_MAX_SESSION_COUNT, Math.round(Number(sessionCount) || 1)))
      : null,
    skipHolidays: shouldSkipHolidays,
    weekdays: Array.from(weekdaySet).sort((a, b) => a - b),
    evaluationMode: slot.evaluationMode || 'slot',
    dayWindowStart: slot.dayWindowStart || '',
    dayWindowEnd: slot.dayWindowEnd || '',
    startTime: slot.startTime,
    endTime: slot.endTime,
    durationMinutes: slot.durationMinutes,
    occurrenceDates,
    displayDates,
    holidayDates,
    windowChunkMinutes: slot.evaluationMode === 'dayWindow' ? SLOT_DAY_WINDOW_CHUNK_MINUTES : null,
    windowTimeChunks: slot.evaluationMode === 'dayWindow'
      ? windowTimeChunks.map((row) => ({ startTime: row.startTime, endTime: row.endTime }))
      : [],
    occurrenceCount: occurrenceDates.length,
    teachers
  };
}

module.exports = {
  rankTeachersByAvailability,
  evaluateTeachersProgramSlotAvailability,
  listDatesInclusive,
  listDatesForWeekdays,
  resolveOccurrenceDates,
  resolveGridDisplayDates,
  normalizeWeekdaySet,
  computeBusyMinutesInWindow,
  resolveProposedSlotWindow,
  resolveEvaluationWindow,
  mergeMinuteRanges,
  buildUnionWindowBusyIntervals,
  listWindowTimeChunks,
  buildTeacherWindowBusyByDate,
  clipFrameToDayBounds,
  SLOT_DAY_WINDOW_CHUNK_MINUTES,
  SLOT_AVAILABILITY_MAX_RANGE_DAYS,
  SLOT_OCCURRENCE_MAX_SESSION_COUNT,
  SLOT_DURATION_DEFAULT_MINUTES,
  SLOT_DAY_WINDOW_DEFAULT_START,
  SLOT_DAY_WINDOW_DEFAULT_END
};
