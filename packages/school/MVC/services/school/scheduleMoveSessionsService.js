'use strict';

const crypto = require('crypto');
const schoolDataService = require('./schoolDataService');
const schoolRepositories = require('../../repositories/school');
const classSessionCapacityService = require('./classSessionCapacityService');
const classEnrollmentSessionApplicabilityService = require('./classEnrollmentSessionApplicabilityService');
const sessionIdService = require('./sessionIdService');
const sessionConflictDetectionService = require('./sessionConflictDetectionService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const OPEN_STATUSES = new Set(['draft', 'planned', 'to_be_confirmed', 'waiting_list', 'active']);

let dependencies = {
  schoolDataService,
  schoolRepositories,
  classSessionCapacityService,
  classEnrollmentSessionApplicabilityService,
  enrollmentMoveService: null,
  sessionIdService,
  sessionConflictDetectionService
};

function resolveEnrollmentMoveService() {
  const injected = dependencies.enrollmentMoveService;
  if (injected && typeof injected.previewMoveEnrollment === 'function') {
    return injected;
  }
  const live = require('./enrollmentMoveService');
  dependencies.enrollmentMoveService = live;
  return live;
}

function normalizeDateOnly(value) {
  const token = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  return '';
}

function addDaysIso(dateStr, days) {
  const date = normalizeDateOnly(dateStr);
  if (!date) return '';
  const [year, month, day] = date.split('-').map(Number);
  const cursor = new Date(year, month - 1, day);
  cursor.setDate(cursor.getDate() + Number(days || 0));
  const nextMonth = String(cursor.getMonth() + 1).padStart(2, '0');
  const nextDay = String(cursor.getDate()).padStart(2, '0');
  return `${cursor.getFullYear()}-${nextMonth}-${nextDay}`;
}

function timeToMinutes(value) {
  const match = String(value || '').trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return NaN;
  return (Number(match[1]) * 60) + Number(match[2]);
}

function minutesToTime(total) {
  const minutes = Math.max(0, Math.floor(Number(total) || 0));
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function sessionIdentity(session = {}) {
  return toPublicId(session.sessionId || session.id || '');
}

function sessionDate(session = {}) {
  return normalizeDateOnly(session.date || session.sessionDate || session.startDate);
}

function sessionStart(session = {}) {
  return String(session.startTime || session.start || '').trim();
}

function sessionEnd(session = {}) {
  return String(session.endTime || session.end || '').trim();
}

function durationMinutes(session = {}) {
  const start = timeToMinutes(sessionStart(session));
  const end = timeToMinutes(sessionEnd(session));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return end - start;
}

function isRollingClass(classRow) {
  return dependencies.classSessionCapacityService.getClassRegistrationModeKey(classRow) === 'rolling';
}

function isClosedForNewEnrollment(classRow) {
  return classRow?.isClosedForNewEnrollment === true
    || String(classRow?.isClosedForNewEnrollment || '').trim().toLowerCase() === 'true';
}

function evaluateCapacityGate({
  sourceClass,
  targetClass
} = {}) {
  const blockers = [];
  if (!targetClass) {
    blockers.push({ code: 'TARGET_CLASS_REQUIRED', message: 'Choose a target class.' });
    return blockers;
  }
  if (!isRollingClass(targetClass)) {
    blockers.push({ code: 'TARGET_NOT_ROLLING', message: 'Target class must use rolling enrollment.' });
  }
  if (sourceClass && !idsEqual(targetClass.orgId, sourceClass.orgId)) {
    blockers.push({ code: 'ORG_MISMATCH', message: 'Target class must belong to the same organization.' });
  }
  if (sourceClass && idsEqual(targetClass.id, sourceClass.id)) {
    blockers.push({ code: 'SAME_CLASS', message: 'Choose a different class than the one you selected sessions from.' });
  }
  if (isClosedForNewEnrollment(targetClass)) {
    blockers.push({ code: 'TARGET_CLOSED', message: 'Target class cycle is closed for new enrollment.' });
  }
  const sourceCapacity = dependencies.classSessionCapacityService.resolveClassMaxCapacity(sourceClass || {});
  const targetCapacity = dependencies.classSessionCapacityService.resolveClassMaxCapacity(targetClass);
  if (sourceCapacity === 1 && targetCapacity !== 1) {
    blockers.push({
      code: 'CAPACITY_MISMATCH',
      message: 'The original class has capacity 1, so the target class must also have capacity 1.'
    });
  }
  return blockers;
}

function sessionBlockerMessage(code, count, targetCapacity) {
  const these = count === 1 ? 'This session' : 'These sessions';
  switch (code) {
    case 'INVALID_DURATION':
      return `${these} ${count === 1 ? 'does' : 'do'} not have a valid start and end time.`;
    case 'END_TIME_OVERFLOW':
      return `${these} would end after midnight with this start time.`;
    case 'OUT_OF_CYCLE':
      return `${these} ${count === 1 ? 'is' : 'are'} outside the target class cycle.`;
    case 'TIME_MISMATCH':
      return count === 1
        ? 'The target class already has a session on this date in this time range, but the start time or length does not match. Resolve that session before continuing.'
        : 'The target class already has sessions in this time range on these dates, but the start time or length does not match. Resolve those sessions before continuing.';
    case 'OCCUPIED_ONE_ON_ONE':
      return count === 1
        ? 'The matching session already has an enrollment, and the target class capacity is 1. Resolve that enrollment before continuing.'
        : 'The matching sessions already have an enrollment, and the target class capacity is 1. Resolve those enrollments before continuing.';
    case 'CAPACITY_EXCEEDED':
      return count === 1
        ? `The matching session cannot hold the current enrollments plus the enrollments being moved (capacity ${targetCapacity}). Resolve that before continuing.`
        : `The matching sessions cannot hold the current enrollments plus the enrollments being moved (capacity ${targetCapacity}). Resolve that before continuing.`;
    default:
      return count === 1
        ? 'Resolve this session before continuing.'
        : 'Resolve these sessions before continuing.';
  }
}

function groupSessionBlockers(rows, targetCapacity) {
  const grouped = [];
  const byCode = new Map();
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    let group = byCode.get(row.code);
    if (!group) {
      group = { code: row.code, sessions: [] };
      byCode.set(row.code, group);
      grouped.push(group);
    }
    group.sessions.push({
      sessionId: row.sessionId,
      date: row.date,
      startTime: row.startTime || '',
      endTime: row.endTime || ''
    });
  });
  return grouped.map((group) => ({
    code: group.code,
    message: sessionBlockerMessage(group.code, group.sessions.length, targetCapacity),
    sessions: group.sessions
  }));
}

function resolveMoveMode(sourceClass) {
  return dependencies.classSessionCapacityService.isRollingCapacityOneClass(sourceClass)
    ? 'one_on_one'
    : 'group';
}

function expandSessionsForMove({
  sourceSessions = [],
  selectedSessions = [],
  sourcePeriods = [],
  selectedDates = [],
  mode = 'group',
  transferAnchorDate = '',
  limitPeriodIds = []
} = {}) {
  const sortedDates = (Array.isArray(selectedDates) ? selectedDates : [])
    .map(normalizeDateOnly)
    .filter(Boolean)
    .sort();
  const firstSelectedDate = sortedDates[0] || '';

  if (mode !== 'one_on_one') {
    return {
      moveMode: 'group',
      firstSelectedDate,
      transferSessions: (Array.isArray(selectedSessions) ? selectedSessions : []).slice(),
      enrollmentDetails: []
    };
  }

  const allSource = Array.isArray(sourceSessions) ? sourceSessions : [];
  const transferIdSet = new Set();
  const enrollmentDetails = [];
  const limitSet = new Set(
    (Array.isArray(limitPeriodIds) ? limitPeriodIds : [])
      .map((id) => toPublicId(id))
      .filter(Boolean)
  );
  const anchorOverride = normalizeDateOnly(transferAnchorDate);

  (Array.isArray(sourcePeriods) ? sourcePeriods : []).forEach((period) => {
    const status = String(period?.status || '').trim().toLowerCase();
    if (!OPEN_STATUSES.has(status)) return;
    const periodId = toPublicId(period.id);
    if (limitSet.size && !limitSet.has(periodId)) return;
    const coveredDates = sortedDates.filter((date) => (
      dependencies.classEnrollmentSessionApplicabilityService.periodCoversSession(period, { date })
    ));
    if (!coveredDates.length && !anchorOverride) return;
    const firstCovered = coveredDates[0] || '';
    let anchor = firstCovered || anchorOverride;
    if (firstCovered && anchorOverride && anchorOverride > firstCovered) anchor = anchorOverride;
    else if (!firstCovered) anchor = anchorOverride;
    if (!anchor) return;
    const periodEnd = normalizeDateOnly(period?.endDate) || '';
    const retained = [];
    const transfer = [];

    allSource.forEach((session) => {
      const date = sessionDate(session);
      if (!date) return;
      if (!dependencies.classEnrollmentSessionApplicabilityService.periodCoversSession(period, session)) return;
      if (periodEnd && date > periodEnd) return;
      if (date < anchor) {
        retained.push(session);
        return;
      }
      transfer.push(session);
      transferIdSet.add(sessionIdentity(session));
    });

    retained.sort((a, b) => sessionDate(a).localeCompare(sessionDate(b)));
    transfer.sort((a, b) => sessionDate(a).localeCompare(sessionDate(b)));

    enrollmentDetails.push({
      periodId: toPublicId(period.id),
      studentId: toPublicId(period.studentId),
      anchorDate: anchor,
      transferCount: transfer.length,
      retainedCount: retained.length,
      retainedDateFrom: retained.length ? sessionDate(retained[0]) : '',
      retainedDateTo: retained.length ? sessionDate(retained[retained.length - 1]) : '',
      retainedSessions: retained.slice(0, 8).map((session) => ({
        sessionId: sessionIdentity(session),
        date: sessionDate(session),
        startTime: sessionStart(session),
        endTime: sessionEnd(session)
      }))
    });
  });

  const transferSessions = allSource
    .filter((session) => transferIdSet.has(sessionIdentity(session)))
    .sort((a, b) => sessionDate(a).localeCompare(sessionDate(b)) || sessionIdentity(a).localeCompare(sessionIdentity(b)));

  return {
    moveMode: 'one_on_one',
    firstSelectedDate,
    transferSessions,
    enrollmentDetails
  };
}

function studentsCoveringDate(periods, date) {
  const ids = new Set();
  (Array.isArray(periods) ? periods : []).forEach((period) => {
    const status = String(period?.status || '').trim().toLowerCase();
    if (!OPEN_STATUSES.has(status)) return;
    if (!dependencies.classEnrollmentSessionApplicabilityService.periodCoversSession(period, { date })) return;
    const studentId = toPublicId(period.studentId);
    if (studentId) ids.add(studentId);
  });
  return ids;
}

function evaluateSessionConflicts({
  selectedSessions = [],
  targetSessions = [],
  startTime = '',
  targetCapacity = 0,
  sourcePeriods = [],
  targetPeriods = [],
  cycleStartDate = '',
  cycleEndDate = ''
} = {}) {
  const blockers = [];
  const sessionBlockers = [];
  const notices = [];
  const plans = [];
  const newStartMin = timeToMinutes(startTime);
  if (!Number.isFinite(newStartMin)) {
    blockers.push({ code: 'START_TIME_REQUIRED', message: 'Enter a start time for the sessions on the target class.' });
    return { blockers, notices, plans };
  }

  const selected = (Array.isArray(selectedSessions) ? selectedSessions : [])
    .map((session) => ({
      session,
      sessionId: sessionIdentity(session),
      date: sessionDate(session),
      duration: durationMinutes(session)
    }))
    .filter((row) => row.sessionId && row.date)
    .sort((a, b) => a.date.localeCompare(b.date) || a.sessionId.localeCompare(b.sessionId));

  selected.forEach((row) => {
    const sessionRef = {
      date: row.date,
      sessionId: row.sessionId,
      startTime: sessionStart(row.session),
      endTime: sessionEnd(row.session)
    };
    if (!row.duration) {
      sessionBlockers.push({ code: 'INVALID_DURATION', ...sessionRef });
      return;
    }
    const proposedStart = newStartMin;
    const proposedEnd = newStartMin + row.duration;
    if (proposedEnd > (24 * 60)) {
      sessionBlockers.push({ code: 'END_TIME_OVERFLOW', ...sessionRef });
      return;
    }
    const cycleStart = normalizeDateOnly(cycleStartDate);
    const cycleEnd = normalizeDateOnly(cycleEndDate);
    if ((cycleStart && row.date < cycleStart) || (cycleEnd && row.date > cycleEnd)) {
      sessionBlockers.push({ code: 'OUT_OF_CYCLE', ...sessionRef });
      return;
    }

    const sameDay = (Array.isArray(targetSessions) ? targetSessions : []).filter((session) => sessionDate(session) === row.date);
    const overlaps = sameDay.filter((session) => {
      const start = timeToMinutes(sessionStart(session));
      const end = timeToMinutes(sessionEnd(session));
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return false;
      return proposedStart < end && start < proposedEnd;
    });
    const exact = overlaps.find((session) => {
      const start = timeToMinutes(sessionStart(session));
      return start === proposedStart && durationMinutes(session) === row.duration;
    });
    const mismatched = overlaps.filter((session) => session !== exact);
    if (mismatched.length) {
      sessionBlockers.push({ code: 'TIME_MISMATCH', ...sessionRef });
      return;
    }
    if (exact) {
      const targetStudents = studentsCoveringDate(targetPeriods, row.date);
      const movingStudents = studentsCoveringDate(sourcePeriods, row.date);
      const combined = new Set([...targetStudents, ...movingStudents]);
      if (targetCapacity === 1 && targetStudents.size > 0) {
        sessionBlockers.push({
          code: 'OCCUPIED_ONE_ON_ONE',
          ...sessionRef,
          sessionId: sessionIdentity(exact) || row.sessionId
        });
        return;
      }
      if (targetCapacity > 1 && combined.size > targetCapacity) {
        sessionBlockers.push({
          code: 'CAPACITY_EXCEEDED',
          ...sessionRef,
          sessionId: sessionIdentity(exact) || row.sessionId
        });
        return;
      }
      plans.push({
        action: 'reuse',
        date: row.date,
        sourceSessionId: row.sessionId,
        targetSessionId: sessionIdentity(exact),
        startTime: minutesToTime(proposedStart),
        endTime: minutesToTime(proposedEnd)
      });
      return;
    }
    plans.push({
      action: 'create',
      date: row.date,
      sourceSessionId: row.sessionId,
      targetSessionId: '',
      startTime: minutesToTime(proposedStart),
      endTime: minutesToTime(proposedEnd)
    });
  });

  const reuseCount = plans.filter((row) => row.action === 'reuse').length;
  const createCount = plans.filter((row) => row.action === 'create').length;
  const groupedBlockers = groupSessionBlockers(sessionBlockers, targetCapacity);
  blockers.push(...groupedBlockers);
  if (!blockers.length && reuseCount > 0 && createCount > 0) {
    notices.push({
      code: 'PARTIAL_CREATE',
      message: `This will create ${createCount} missing session(s) on the target class and will not change the ${reuseCount} session(s) that already match.`
    });
  }
  return { blockers, notices, plans };
}

/**
 * Like evaluateSessionConflicts but keeps each source session's start/end on the same date.
 */
function evaluateSessionTransferPlans({
  selectedSessions = [],
  targetSessions = [],
  targetCapacity = 0,
  sourcePeriods = [],
  targetPeriods = [],
  cycleStartDate = '',
  cycleEndDate = ''
} = {}) {
  const blockers = [];
  const sessionBlockers = [];
  const notices = [];
  const plans = [];

  const selected = (Array.isArray(selectedSessions) ? selectedSessions : [])
    .map((session) => ({
      session,
      sessionId: sessionIdentity(session),
      date: sessionDate(session),
      duration: durationMinutes(session)
    }))
    .filter((row) => row.sessionId && row.date)
    .sort((a, b) => a.date.localeCompare(b.date) || a.sessionId.localeCompare(b.sessionId));

  selected.forEach((row) => {
    const sessionRef = {
      date: row.date,
      sessionId: row.sessionId,
      startTime: sessionStart(row.session),
      endTime: sessionEnd(row.session)
    };
    if (!row.duration) {
      sessionBlockers.push({ code: 'INVALID_DURATION', ...sessionRef });
      return;
    }
    const proposedStart = timeToMinutes(sessionStart(row.session));
    if (!Number.isFinite(proposedStart)) {
      sessionBlockers.push({ code: 'INVALID_DURATION', ...sessionRef });
      return;
    }
    const proposedEnd = proposedStart + row.duration;
    if (proposedEnd > (24 * 60)) {
      sessionBlockers.push({ code: 'END_TIME_OVERFLOW', ...sessionRef });
      return;
    }
    const cycleStart = normalizeDateOnly(cycleStartDate);
    const cycleEnd = normalizeDateOnly(cycleEndDate);
    if ((cycleStart && row.date < cycleStart) || (cycleEnd && row.date > cycleEnd)) {
      sessionBlockers.push({ code: 'OUT_OF_CYCLE', ...sessionRef });
      return;
    }

    const sameDay = (Array.isArray(targetSessions) ? targetSessions : []).filter((session) => sessionDate(session) === row.date);
    const overlaps = sameDay.filter((session) => {
      const start = timeToMinutes(sessionStart(session));
      const end = timeToMinutes(sessionEnd(session));
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return false;
      return proposedStart < end && start < proposedEnd;
    });
    const exact = overlaps.find((session) => {
      const start = timeToMinutes(sessionStart(session));
      return start === proposedStart && durationMinutes(session) === row.duration;
    });
    const mismatched = overlaps.filter((session) => session !== exact);
    if (mismatched.length) {
      sessionBlockers.push({ code: 'TIME_MISMATCH', ...sessionRef });
      return;
    }
    if (exact) {
      const targetStudents = studentsCoveringDate(targetPeriods, row.date);
      const movingStudents = studentsCoveringDate(sourcePeriods, row.date);
      const combined = new Set([...targetStudents, ...movingStudents]);
      if (targetCapacity === 1 && targetStudents.size > 0) {
        sessionBlockers.push({
          code: 'OCCUPIED_ONE_ON_ONE',
          ...sessionRef,
          sessionId: sessionIdentity(exact) || row.sessionId
        });
        return;
      }
      if (targetCapacity > 1 && combined.size > targetCapacity) {
        sessionBlockers.push({
          code: 'CAPACITY_EXCEEDED',
          ...sessionRef,
          sessionId: sessionIdentity(exact) || row.sessionId
        });
        return;
      }
      plans.push({
        action: 'reuse',
        date: row.date,
        sourceSessionId: row.sessionId,
        targetSessionId: sessionIdentity(exact),
        startTime: minutesToTime(proposedStart),
        endTime: minutesToTime(proposedEnd)
      });
      return;
    }
    plans.push({
      action: 'create',
      date: row.date,
      sourceSessionId: row.sessionId,
      targetSessionId: '',
      startTime: minutesToTime(proposedStart),
      endTime: minutesToTime(proposedEnd)
    });
  });

  const reuseCount = plans.filter((row) => row.action === 'reuse').length;
  const createCount = plans.filter((row) => row.action === 'create').length;
  const groupedBlockers = groupSessionBlockers(sessionBlockers, targetCapacity);
  blockers.push(...groupedBlockers);
  if (!blockers.length && reuseCount > 0 && createCount > 0) {
    notices.push({
      code: 'PARTIAL_CREATE',
      message: `This will create ${createCount} missing session(s) on the target class and will not change the ${reuseCount} session(s) that already match.`
    });
  }
  return { blockers, notices, plans };
}

function consumedBeforeDate(period, sessions, closeDate) {
  const prior = (Array.isArray(sessions) ? sessions : []).filter((session) => {
    const date = sessionDate(session);
    return date && closeDate && date <= closeDate;
  });
  if (!toPublicId(period?.personId) || !prior.length) {
    return { count: 0, hours: 0 };
  }
  const result = dependencies.classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentApplicability({
    sessions: prior,
    periodRows: [period],
    allowedStatuses: OPEN_STATUSES
  });
  const summary = result.summariesByPeriodId.get(toPublicId(period.id));
  return {
    count: Number(summary?.consumedCount || 0),
    hours: Number(summary?.consumedHours || 0)
  };
}

function remainingEnrollmentTerms(period, consumed) {
  const applicability = dependencies.classEnrollmentSessionApplicabilityService;
  const targetHours = applicability.normalizeTargetHours(period?.targetHours);
  const targetSessionCount = applicability.normalizeTargetSessionCount(period?.targetSessionCount);
  if (targetHours > 0) {
    return {
      targetHours: Math.max(0, applicability.roundTargetHours(targetHours - Number(consumed?.hours || 0))),
      targetSessionCount: 0,
      endDate: ''
    };
  }
  if (targetSessionCount > 0) {
    return {
      targetHours: 0,
      targetSessionCount: Math.max(0, targetSessionCount - Number(consumed?.count || 0)),
      endDate: ''
    };
  }
  return {
    targetHours: 0,
    targetSessionCount: 0,
    endDate: normalizeDateOnly(period?.endDate)
  };
}

function classifyMoveEnrollments({
  periods = [],
  selectedDates = [],
  sourceSessions = [],
  targetEnrollmentStartDate = ''
} = {}) {
  const dates = (Array.isArray(selectedDates) ? selectedDates : []).map(normalizeDateOnly).filter(Boolean).sort();
  const firstSelectedDate = dates[0] || '';
  const enrollmentStartOverride = normalizeDateOnly(targetEnrollmentStartDate);
  const rows = [];
  (Array.isArray(periods) ? periods : []).forEach((period) => {
    const status = String(period?.status || '').trim().toLowerCase();
    if (!OPEN_STATUSES.has(status)) return;
    const coveredDates = dates.filter((date) => (
      dependencies.classEnrollmentSessionApplicabilityService.periodCoversSession(period, { date })
    ));
    if (!coveredDates.length) return;
    const startDate = normalizeDateOnly(period.startDate);
    const anchorDate = coveredDates[0];
    const preferredAnchor = enrollmentStartOverride || anchorDate;
    const moveAnchor = startDate && startDate > preferredAnchor ? startDate : preferredAnchor;
    const termsBase = { periodId: toPublicId(period.id), studentId: toPublicId(period.studentId), startDate };
    if (startDate && startDate === moveAnchor) {
      rows.push({
        ...termsBase,
        action: 'reassign',
        closeDate: '',
        newStartDate: startDate,
        ...remainingEnrollmentTerms(period, { count: 0, hours: 0 }),
        endDate: normalizeDateOnly(period.endDate)
      });
      const last = rows[rows.length - 1];
      if (dependencies.classEnrollmentSessionApplicabilityService.hasEnrollmentCap(period)) {
        last.endDate = '';
      }
      return;
    }
    const closeDate = addDaysIso(moveAnchor, -1);
    const consumed = consumedBeforeDate(period, sourceSessions, closeDate);
    const terms = remainingEnrollmentTerms(period, consumed);
    rows.push({
      ...termsBase,
      action: 'close_and_open',
      closeDate,
      newStartDate: moveAnchor,
      targetHours: terms.targetHours,
      targetSessionCount: terms.targetSessionCount,
      endDate: terms.endDate
    });
  });
  return rows;
}

function collectClassAllowedProgramIds(classRow = {}) {
  const rows = Array.isArray(classRow?.allowedProgramTerms) ? classRow.allowedProgramTerms : [];
  const ids = [];
  rows.forEach((row) => {
    const programId = toPublicId(row?.programId);
    if (!programId) return;
    if (!ids.some((id) => idsEqual(id, programId))) ids.push(programId);
  });
  return ids;
}

function resolveEffectiveEnrollmentProgramForTargetClass(period = {}, sourceClass = {}) {
  const enrollmentProgramId = toPublicId(period?.programId);
  const sourceAllowed = collectClassAllowedProgramIds(sourceClass);
  if (!enrollmentProgramId) {
    return sourceAllowed.length === 1 ? sourceAllowed[0] : '';
  }
  if (!sourceAllowed.length) return enrollmentProgramId;
  if (sourceAllowed.some((id) => idsEqual(id, enrollmentProgramId))) return enrollmentProgramId;
  if (sourceAllowed.length === 1) return sourceAllowed[0];
  return enrollmentProgramId;
}

function classAllowsEnrollmentProgram(period = {}, targetClass = {}, options = {}) {
  const allowed = Array.isArray(targetClass?.allowedProgramTerms) ? targetClass.allowedProgramTerms : [];
  if (!allowed.length) return [];
  const sourceClass = options?.sourceClass;
  const effectiveProgramId = sourceClass
    ? resolveEffectiveEnrollmentProgramForTargetClass(period, sourceClass)
    : toPublicId(period?.programId);
  const periodForCheck = effectiveProgramId && !idsEqual(effectiveProgramId, period?.programId)
    ? { ...period, programId: effectiveProgramId }
    : period;
  const programId = toPublicId(periodForCheck?.programId);
  if (!programId) {
    return [{
      code: 'PROGRAM_REQUIRED',
      message: 'This enrollment has no program, but the target class only allows specific programs.'
    }];
  }
  const matches = allowed.filter((row) => idsEqual(row?.programId, programId));
  if (!matches.length) {
    return [{
      code: 'PROGRAM_NOT_ALLOWED',
      message: 'This enrollment\'s program is not allowed on the target class.'
    }];
  }
  const termId = toPublicId(periodForCheck?.termId);
  if (!termId) return [];
  const requiringTerm = matches.filter((row) => toPublicId(row?.termId));
  if (!requiringTerm.length) return [];
  const termOk = requiringTerm.some((row) => idsEqual(row?.termId, termId))
    || matches.some((row) => !toPublicId(row?.termId));
  if (!termOk) {
    return [{
      code: 'TERM_NOT_ALLOWED',
      message: 'This enrollment\'s term is not allowed for its program on the target class.'
    }];
  }
  return [];
}

function annotateEnrollmentBlockers(blockers = [], row = {}) {
  const label = String(row.studentLabel || row.studentId || '').trim();
  return (Array.isArray(blockers) ? blockers : []).map((blocker) => {
    const message = String(blocker?.message || '').trim();
    return {
      ...blocker,
      periodId: toPublicId(row.periodId),
      studentLabel: label,
      message: label && message ? `${label}: ${message}` : (message || 'Enrollment move is blocked.')
    };
  });
}

function resolveMoveTargetTermForProgram(targetClass = {}, programId = '', fallbackTermId = '') {
  const rows = (Array.isArray(targetClass?.allowedProgramTerms) ? targetClass.allowedProgramTerms : [])
    .filter((entry) => idsEqual(entry?.programId, programId));
  const requiringTerm = rows.filter((entry) => toPublicId(entry?.termId));
  const fallback = toPublicId(fallbackTermId);
  if (!requiringTerm.length) return fallback;
  if (fallback && requiringTerm.some((entry) => idsEqual(entry?.termId, fallback))) return fallback;
  return toPublicId(requiringTerm[0]?.termId) || fallback;
}

function resolveMoveTargetEnrollmentProgramFields(period = {}, sourceClass = {}, targetClass = {}) {
  const storedProgramId = toPublicId(period?.programId);
  const programId = resolveEffectiveEnrollmentProgramForTargetClass(period, sourceClass) || storedProgramId;
  const termId = resolveMoveTargetTermForProgram(targetClass, programId, period?.termId);
  let programRegistrationId = toPublicId(period?.programRegistrationId);
  if (programRegistrationId && programId && !idsEqual(programId, storedProgramId)) {
    programRegistrationId = '';
  }
  return { programId, termId, programRegistrationId };
}

function buildScheduleMoveEnrollmentPayload(row, period, targetClass, sourceClass = null) {
  const targetCapacity = dependencies.classSessionCapacityService.resolveClassMaxCapacity(targetClass);
  const programFields = sourceClass
    ? resolveMoveTargetEnrollmentProgramFields(period, sourceClass, targetClass)
    : {
      programId: toPublicId(period?.programId),
      termId: toPublicId(period?.termId),
      programRegistrationId: toPublicId(period?.programRegistrationId)
    };
  return {
    close: {
      effectiveDate: row.closeDate,
      reason: 'Sessions moved to another class.'
    },
    target: {
      classId: toPublicId(targetClass.id),
      startDate: row.newStartDate,
      endDate: row.endDate,
      targetSessionCount: row.targetSessionCount,
      targetHours: row.targetHours,
      funder: {
        funderId: period.funderId || 'self',
        funderType: period.funderType || 'self'
      },
      reasonStart: 'Continued after sessions were moved to this class.',
      status: String(period.status || 'active').trim().toLowerCase() || 'active',
      claimNumber: period.claimNumber || '',
      claimNumberId: period.claimNumberId || '',
      sessionCountPolicy: period.sessionCountPolicy,
      programId: programFields.programId,
      termId: programFields.termId,
      programRegistrationId: programFields.programRegistrationId,
      sessionCapacityType: targetCapacity === 1 ? 'one_on_one' : (period.sessionCapacityType || 'group'),
      notes: period.notes || ''
    }
  };
}

function buildScheduleMoveContext({ selectedSessions = [], sessionPlans = [], targetSessionsAfter = [] } = {}) {
  const plans = Array.isArray(sessionPlans) ? sessionPlans : [];
  return {
    prefilledSessionTransferPlan: {
      sourceSessionIds: (Array.isArray(selectedSessions) ? selectedSessions : []).map(sessionIdentity),
      plans: [],
      targetUnmarkSessionIds: resolveTargetUnmarkSessionIdsFromPlans(plans, targetSessionsAfter),
      createCount: plans.filter((plan) => plan.action === 'create').length,
      reuseCount: plans.filter((plan) => plan.action === 'reuse').length
    }
  };
}

function computeTargetSessionsAfterPlans({
  targetClass,
  sourceSessions = [],
  targetSessions = [],
  sessionPlans = []
} = {}) {
  const teacher = resolveTargetTeacher(targetClass);
  const sourceById = new Map(
    (Array.isArray(sourceSessions) ? sourceSessions : []).map((session) => [sessionIdentity(session), session])
  );
  const beforeIds = new Set(
    (Array.isArray(targetSessions) ? targetSessions : []).map((session) => sessionIdentity(session)).filter(Boolean)
  );
  let targetSessionsWorking = (Array.isArray(targetSessions) ? targetSessions : []).slice();
  const createdSessionIds = [];
  (Array.isArray(sessionPlans) ? sessionPlans : []).forEach((plan) => {
    const sourceSession = sourceById.get(toPublicId(plan.sourceSessionId || ''));
    if (!sourceSession) return;
    if (plan.action === 'create') {
      const session = buildCreatedSession({
        classId: targetClass.id,
        sourceSession,
        plan,
        existingSessions: targetSessionsWorking,
        teacher
      });
      targetSessionsWorking.push(session);
      createdSessionIds.push(session.sessionId);
      return;
    }
    const targetId = toPublicId(plan.targetSessionId || '');
    targetSessionsWorking = targetSessionsWorking.map((session) => {
      if (!idsEqual(sessionIdentity(session), targetId)) return session;
      return { ...session, roster: mergeRoster(session.roster, sourceSession.roster) };
    });
  });
  const newlyCreated = createdSessionIds.length
    ? createdSessionIds
    : targetSessionsWorking
      .map((session) => sessionIdentity(session))
      .filter((id) => id && !beforeIds.has(id));
  return { sessions: targetSessionsWorking, createdSessionIds: newlyCreated };
}

async function previewScheduleMoveEnrollments({
  context,
  enrollments = [],
  sessionPlans = [],
  reqUser,
  orgId,
  accessContext
} = {}) {
  const enrollmentPreviews = [];
  const enrollmentBlockers = [];
  const enrollmentWarnings = [];
  if (!context?.targetClass) {
    return { enrollmentPreviews, enrollmentBlockers, enrollmentWarnings };
  }
  const simulated = computeTargetSessionsAfterPlans({
    targetClass: context.targetClass,
    sourceSessions: context.selectedSessions,
    targetSessions: context.targetSessions,
    sessionPlans
  });
  const scheduleMoveContext = buildScheduleMoveContext({
    selectedSessions: context.selectedSessions,
    sessionPlans,
    targetSessionsAfter: simulated.sessions
  });
  const enrollmentMove = resolveEnrollmentMoveService();
  const moveOptions = {
    accessContext,
    sessionsTransferredByScheduleMove: true,
    prefilledSessionTransferPlan: scheduleMoveContext.prefilledSessionTransferPlan
  };

  for (const row of Array.isArray(enrollments) ? enrollments : []) {
    const period = context.sourcePeriods.find((item) => idsEqual(item.id, row.periodId));
    if (!period) continue;

    if (row.action === 'reassign') {
      const rawBlockers = classAllowsEnrollmentProgram(period, context.targetClass, {
        sourceClass: context.sourceClass
      });
      const blockers = annotateEnrollmentBlockers(rawBlockers, row);
      const canApply = blockers.length === 0;
      if (!canApply) enrollmentBlockers.push(...blockers);
      enrollmentPreviews.push({
        periodId: toPublicId(row.periodId),
        canApply,
        blockers,
        warnings: [],
        summary: canApply ? 'Update enrollment onto target class.' : '',
        previewHash: ''
      });
      continue;
    }

    const payload = buildScheduleMoveEnrollmentPayload(row, period, context.targetClass, context.sourceClass);
    const movePreview = await enrollmentMove.previewMoveEnrollment({
      sourcePeriodId: period.id,
      payload,
      reqUser,
      orgId,
      options: moveOptions
    });
    const blockers = annotateEnrollmentBlockers(movePreview.blockers || [], row);
    const warnings = Array.isArray(movePreview.warnings) ? movePreview.warnings : [];
    const canApply = movePreview.canApply === true;
    if (!canApply) enrollmentBlockers.push(...blockers);
    enrollmentWarnings.push(...warnings);
    enrollmentPreviews.push({
      periodId: toPublicId(row.periodId),
      canApply,
      blockers,
      warnings,
      summary: String(movePreview.summary || '').trim(),
      previewHash: String(movePreview.previewHash || '').trim()
    });
  }

  return { enrollmentPreviews, enrollmentBlockers, enrollmentWarnings };
}

function buildMovePreviewHash(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function parseSelectedSessionIds(body = {}) {
  const rows = Array.isArray(body.sessions) ? body.sessions : [];
  const ids = rows.map((row) => toPublicId(row?.sessionId || row?.id)).filter(Boolean);
  return Array.from(new Set(ids));
}

function studentDisplayName(student, fallback) {
  if (!student || typeof student !== 'object') return fallback;
  const displayName = String(student.displayName || '').trim();
  if (displayName) return displayName;
  const name = student.name;
  if (typeof name === 'string' && name.trim()) return name.trim();
  if (name && typeof name === 'object') {
    const full = `${String(name.first || '').trim()} ${String(name.last || '').trim()}`.trim();
    if (full) return full;
  }
  return fallback;
}

async function resolveTeacherDisplayName(classData, reqUser, accessContext) {
  const meta = resolveTargetTeacher(classData || {});
  const fromClass = String(meta.teacherName || '').trim();
  if (fromClass) return fromClass;
  const teacherId = toPublicId(meta.teacherId);
  if (!teacherId || !dependencies.schoolDataService?.getDataById) return teacherId || '—';
  try {
    const person = await dependencies.schoolDataService.getDataById('persons', teacherId, reqUser, accessContext);
    const label = String(person?.displayName || person?.name || '').trim();
    if (label) return label;
  } catch (error) {
    void error;
  }
  return teacherId;
}

function buildProposedSessionsForTeacherCheck({
  transferSessions = [],
  sessionPlans = []
} = {}) {
  const sourceById = new Map(
    (Array.isArray(transferSessions) ? transferSessions : []).map((session) => [sessionIdentity(session), session])
  );
  return (Array.isArray(sessionPlans) ? sessionPlans : []).map((plan) => {
    const sourceSession = sourceById.get(toPublicId(plan.sourceSessionId || ''));
    return {
      sessionId: toPublicId(plan.targetSessionId || plan.sourceSessionId || ''),
      date: normalizeDateOnly(plan.date) || sessionDate(sourceSession),
      startTime: String(plan.startTime || sessionStart(sourceSession) || '').trim(),
      endTime: String(plan.endTime || sessionEnd(sourceSession) || '').trim(),
      delivery: { deliveredBy: '', coTeachers: [] }
    };
  }).filter((row) => row.date && row.startTime && row.endTime);
}

async function detectTargetTeacherConflicts({
  targetClass,
  transferSessions = [],
  sessionPlans = [],
  reqUser,
  accessContext
} = {}) {
  const detector = dependencies.sessionConflictDetectionService;
  if (!targetClass || !detector || typeof detector.detectSessionConflicts !== 'function') {
    return [];
  }
  const teacherId = toPublicId(resolveTargetTeacher(targetClass).teacherId);
  const proposed = buildProposedSessionsForTeacherCheck({ transferSessions, sessionPlans });
  if (!teacherId || !proposed.length) return [];

  const dates = proposed.map((row) => row.date).filter(Boolean).sort();
  const conflicts = await detector.detectSessionConflicts({
    classId: toPublicId(targetClass.id),
    sessions: proposed.map((row) => ({
      ...row,
      delivery: {
        deliveredBy: teacherId,
        deliveredByName: '',
        coTeachers: []
      }
    })),
    activeOrgId: toPublicId(targetClass.orgId),
    reqUser,
    includeExternalScheduleConflicts: true,
    excludeSessionKeys: (Array.isArray(transferSessions) ? transferSessions : []).map((session) => (
      `${toPublicId(targetClass.id)}::${sessionIdentity(session)}`
    )),
    startDate: dates[0] || '',
    endDate: dates[dates.length - 1] || ''
  });

  const filtered = (Array.isArray(conflicts) ? conflicts : []).filter((row) => {
    const conflictType = String(row?.conflictType || '').trim();
    if (conflictType === 'student_approved_leave' || conflictType === 'student_schedule') return false;
    return String(row?.conflictClass || '').trim() !== 'Another unsaved session in this list';
  });
  if (!filtered.length) return [];
  return [{
    code: 'TEACHER_CONFLICT',
    message: filtered.length === 1
      ? 'The target teacher has a schedule conflict for 1 moved session.'
      : `The target teacher has schedule conflicts for ${filtered.length} moved sessions.`,
    sessions: filtered.slice(0, 12).map((row) => ({
      date: normalizeDateOnly(row?.date) || '',
      startTime: '',
      endTime: '',
      detail: `${String(row?.conflictClass || 'Conflict').trim()} ${String(row?.existTime || '').trim()}`.trim()
    }))
  }];
}

async function loadMoveContext({
  classId,
  targetClassId,
  sessionIds = [],
  reqUser,
  accessContext
} = {}) {
  const sourceId = toPublicId(classId);
  const targetId = toPublicId(targetClassId);
  const sourceClass = sourceId
    ? await dependencies.schoolDataService.getDataById('classes', sourceId, reqUser, accessContext)
    : null;
  const targetClass = targetId
    ? await dependencies.schoolDataService.getDataById('classes', targetId, reqUser, accessContext)
    : null;
  if (!sourceClass) throw new Error('Source class not found.');
  const sourceSessions = await dependencies.schoolDataService.getClassSessions(sourceId, reqUser);
  const selected = (Array.isArray(sourceSessions) ? sourceSessions : []).filter((session) => (
    sessionIds.includes(sessionIdentity(session))
  ));
  if (!selected.length) throw new Error('Select at least one saved session from the source class.');
  const targetSessions = targetClass
    ? await dependencies.schoolDataService.getClassSessions(targetId, reqUser)
    : [];
  const sourcePeriods = await dependencies.schoolDataService.getClassEnrollmentPeriodsByClassId(sourceId, reqUser);
  const targetPeriods = targetClass
    ? await dependencies.schoolDataService.getClassEnrollmentPeriodsByClassId(targetId, reqUser)
    : [];
  return {
    sourceClass,
    targetClass,
    sourceSessions: Array.isArray(sourceSessions) ? sourceSessions : [],
    selectedSessions: selected,
    targetSessions: Array.isArray(targetSessions) ? targetSessions : [],
    sourcePeriods: Array.isArray(sourcePeriods) ? sourcePeriods : [],
    targetPeriods: Array.isArray(targetPeriods) ? targetPeriods : []
  };
}

async function buildMovePreview({
  classId,
  targetClassId,
  startTime = '',
  sessionIds = [],
  targetEnrollmentStartDate = '',
  scopedPeriodId = '',
  transferAnchorDate = '',
  knownStudentLabel = '',
  reqUser,
  accessContext
} = {}) {
  const context = await loadMoveContext({
    classId,
    targetClassId,
    sessionIds,
    reqUser,
    accessContext
  });
  const scopePeriodId = toPublicId(scopedPeriodId);
  const scopedSourcePeriods = scopePeriodId
    ? (Array.isArray(context.sourcePeriods) ? context.sourcePeriods : [])
      .filter((period) => idsEqual(period.id, scopePeriodId))
    : (Array.isArray(context.sourcePeriods) ? context.sourcePeriods : []);
  if (scopePeriodId && !scopedSourcePeriods.length) {
    throw new Error('Enrollment period not found on the source class.');
  }
  const moveAnchorDate = normalizeDateOnly(transferAnchorDate) || normalizeDateOnly(targetEnrollmentStartDate);
  const capacityBlockers = evaluateCapacityGate({
    sourceClass: context.sourceClass,
    targetClass: context.targetClass
  });
  const targetCapacity = context.targetClass
    ? dependencies.classSessionCapacityService.resolveClassMaxCapacity(context.targetClass)
    : 0;
  const sourceCapacity = dependencies.classSessionCapacityService.resolveClassMaxCapacity(context.sourceClass);
  const moveMode = resolveMoveMode(context.sourceClass);
  const selectedDates = context.selectedSessions.map(sessionDate).filter(Boolean).sort();
  const expansion = expandSessionsForMove({
    sourceSessions: context.sourceSessions,
    selectedSessions: context.selectedSessions,
    sourcePeriods: scopedSourcePeriods,
    selectedDates,
    mode: moveMode,
    transferAnchorDate: moveAnchorDate,
    limitPeriodIds: scopePeriodId ? [scopePeriodId] : []
  });
  const transferSessions = expansion.transferSessions;
  const transferSessionIds = transferSessions.map(sessionIdentity).filter(Boolean).sort();
  const enrollments = classifyMoveEnrollments({
    periods: scopedSourcePeriods,
    selectedDates,
    sourceSessions: context.sourceSessions,
    targetEnrollmentStartDate
  });
  let conflict = { blockers: [], notices: [], plans: [] };
  const startToken = String(startTime || '').trim();
  if (context.targetClass) {
    if (startToken) {
      conflict = evaluateSessionConflicts({
        selectedSessions: transferSessions,
        targetSessions: context.targetSessions,
        startTime,
        targetCapacity,
        sourcePeriods: context.sourcePeriods,
        targetPeriods: context.targetPeriods,
        cycleStartDate: context.targetClass.cycleStartDate,
        cycleEndDate: context.targetClass.cycleEndDate
      });
    } else {
      conflict = evaluateSessionTransferPlans({
        selectedSessions: transferSessions,
        targetSessions: context.targetSessions,
        targetCapacity,
        sourcePeriods: context.sourcePeriods,
        targetPeriods: context.targetPeriods,
        cycleStartDate: context.targetClass.cycleStartDate,
        cycleEndDate: context.targetClass.cycleEndDate
      });
    }
  }
  let blockers = [...capacityBlockers, ...conflict.blockers];
  const studentLabelHint = String(knownStudentLabel || '').trim();
  const labeled = [];
  for (const row of enrollments) {
    let label = row.studentId;
    const canUseKnownLabel = studentLabelHint
      && enrollments.length === 1
      && (!scopePeriodId || idsEqual(row.periodId, scopePeriodId));
    if (canUseKnownLabel) {
      label = studentLabelHint;
    } else {
      try {
        const student = await dependencies.schoolDataService.getDataById('students', row.studentId, reqUser, accessContext);
        label = studentDisplayName(student, row.studentId);
      } catch (error) {
        label = row.studentId;
      }
    }
    labeled.push({ ...row, studentLabel: label });
  }

  let enrollmentPreviews = [];
  let enrollmentWarnings = [];
  if (context.targetClass && blockers.length === 0) {
    const teacherConflictBlockers = await detectTargetTeacherConflicts({
      targetClass: context.targetClass,
      transferSessions,
      sessionPlans: conflict.plans,
      reqUser,
      accessContext
    });
    if (teacherConflictBlockers.length) {
      blockers = [...blockers, ...teacherConflictBlockers];
    }
  }
  if (context.targetClass && blockers.length === 0) {
    const enrollmentPreview = await previewScheduleMoveEnrollments({
      context: {
        ...context,
        selectedSessions: transferSessions
      },
      enrollments: labeled,
      sessionPlans: conflict.plans,
      reqUser,
      orgId: toPublicId(context.sourceClass.orgId),
      accessContext
    });
    enrollmentPreviews = enrollmentPreview.enrollmentPreviews;
    enrollmentWarnings = enrollmentPreview.enrollmentWarnings;
    if (enrollmentPreview.enrollmentBlockers.length) {
      blockers = [...blockers, ...enrollmentPreview.enrollmentBlockers];
    }
  }

  const previewByPeriod = new Map(
  enrollmentPreviews.map((row) => [toPublicId(row.periodId), row])
  );
  const labeledWithPreview = labeled.map((row) => {
    const previewRow = previewByPeriod.get(toPublicId(row.periodId));
    if (!previewRow) return { ...row, canApply: true, blockers: [] };
    return {
      ...row,
      canApply: previewRow.canApply === true,
      blockers: previewRow.blockers || [],
      summary: previewRow.summary || '',
      enrollmentPreviewHash: previewRow.previewHash || ''
    };
  });

  const sessionPlanSummary = {
    createCount: conflict.plans.filter((plan) => plan.action === 'create').length,
    reuseCount: conflict.plans.filter((plan) => plan.action === 'reuse').length
  };

  const labelByPeriodId = new Map(labeled.map((row) => [toPublicId(row.periodId), row.studentLabel]));
  const summaryEnrollments = (Array.isArray(expansion.enrollmentDetails) ? expansion.enrollmentDetails : []).map((row) => ({
    ...row,
    studentLabel: labelByPeriodId.get(toPublicId(row.periodId)) || row.studentId || ''
  }));
  const [sourceTeacherName, targetTeacherName] = await Promise.all([
    resolveTeacherDisplayName(context.sourceClass, reqUser, accessContext),
    context.targetClass
      ? resolveTeacherDisplayName(context.targetClass, reqUser, accessContext)
      : Promise.resolve('')
  ]);

  const hashPayload = {
    sourceClassId: toPublicId(context.sourceClass.id),
    targetClassId: toPublicId(context.targetClass?.id),
    moveMode,
    startTime: startToken,
    targetEnrollmentStartDate: normalizeDateOnly(targetEnrollmentStartDate),
    sessionIds: context.selectedSessions.map(sessionIdentity).sort(),
    transferSessionIds,
    plans: conflict.plans,
    enrollments: labeledWithPreview.map((row) => ({
      periodId: row.periodId,
      action: row.action,
      closeDate: row.closeDate,
      newStartDate: row.newStartDate,
      endDate: row.endDate,
      targetHours: row.targetHours,
      targetSessionCount: row.targetSessionCount,
      canApply: row.canApply === true,
      blockerCodes: (row.blockers || []).map((blocker) => String(blocker.code || '').trim()).filter(Boolean).sort()
    }))
  };
  const notices = [
    ...(conflict.notices || []),
    ...enrollmentWarnings,
    ...(moveMode === 'one_on_one' ? [{
      code: 'SOURCE_SESSIONS_RETAINED',
      message: 'Sessions before the move date stay on the source class. Only sessions from the move date forward transfer to the target class.'
    }] : [])
  ];
  return {
    canContinue: blockers.length === 0 && Boolean(context.targetClass),
    blockers,
    notices,
    moveMode,
    sourceCapacity,
    targetCapacity,
    transferSessionIds,
    transferSessionCount: transferSessions.length,
    targetClass: context.targetClass ? {
      id: toPublicId(context.targetClass.id),
      title: String(context.targetClass.title || context.targetClass.id || '').trim()
    } : null,
    firstSelectedDate: expansion.firstSelectedDate || selectedDates[0] || '',
    sessionPlans: conflict.plans,
    sessionPlanSummary,
    enrollments: labeledWithPreview,
    previewHash: buildMovePreviewHash(hashPayload),
    summary: {
      sourceClass: {
        id: toPublicId(context.sourceClass.id),
        title: String(context.sourceClass.title || context.sourceClass.id || '').trim()
      },
      sourceTeacherName,
      targetClass: context.targetClass ? {
        id: toPublicId(context.targetClass.id),
        title: String(context.targetClass.title || context.targetClass.id || '').trim()
      } : null,
      targetTeacherName,
      moveMode,
      firstSelectedDate: expansion.firstSelectedDate || selectedDates[0] || '',
      transferSessionCount: transferSessions.length,
      enrollments: summaryEnrollments.length
        ? summaryEnrollments
        : labeledWithPreview.map((row) => ({
          periodId: toPublicId(row.periodId),
          studentId: toPublicId(row.studentId),
          studentLabel: row.studentLabel || '',
          anchorDate: row.newStartDate || expansion.firstSelectedDate || '',
          transferCount: transferSessions.length,
          retainedCount: 0,
          retainedDateFrom: '',
          retainedDateTo: '',
          retainedSessions: []
        }))
    }
  };
}

function resolveTargetTeacher(classData = {}) {
  const primary = toPublicId(classData?.primaryTeacherId);
  if (primary) return { teacherId: primary, teacherName: '' };
  const instructors = Array.isArray(classData?.instructors) ? classData.instructors : [];
  const active = instructors.find((row) => String(row?.status || '').trim().toLowerCase() === 'active') || instructors[0] || null;
  return {
    teacherId: toPublicId(active?.personId),
    teacherName: String(active?.name || '').trim()
  };
}

function mergeRoster(targetRoster, sourceRoster) {
  const next = (Array.isArray(targetRoster) ? targetRoster : []).map((row) => ({ ...row }));
  const seen = new Set(next.map((row) => toPublicId(row?.personId)).filter(Boolean));
  (Array.isArray(sourceRoster) ? sourceRoster : []).forEach((row) => {
    const personId = toPublicId(row?.personId);
    if (!personId || seen.has(personId)) return;
    seen.add(personId);
    next.push({ ...row });
  });
  return next;
}

function buildCreatedSession({ classId, sourceSession, plan, existingSessions, teacher }) {
  const sessionId = dependencies.sessionIdService.buildNextSessionId(classId, existingSessions);
  const status = String(sourceSession?.status || '').trim() || 'scheduled';
  return {
    sessionId,
    date: plan.date,
    originalDate: plan.date,
    startTime: plan.startTime,
    endTime: plan.endTime,
    durationHours: dependencies.classEnrollmentSessionApplicabilityService.computeDurationHoursFromTimes(plan.startTime, plan.endTime),
    room: String(sourceSession?.room || '').trim(),
    status,
    notes: String(sourceSession?.notes || '').trim(),
    locked: Boolean(sourceSession?.locked),
    delivery: {
      deliveredBy: teacher.teacherId || null,
      deliveredByName: teacher.teacherName || '',
      substitute: false,
      coTeachers: []
    },
    roster: mergeRoster([], sourceSession?.roster)
  };
}

async function applyEnrollmentRow({
  row,
  period,
  targetClass,
  sourceClass = null,
  reqUser,
  orgId,
  engineHooks,
  scheduleMoveContext = null,
  accessContext = null
} = {}) {
  const targetCapacity = dependencies.classSessionCapacityService.resolveClassMaxCapacity(targetClass);
  if (row.action === 'reassign') {
    const programBlockers = classAllowsEnrollmentProgram(period, targetClass, {
      sourceClass: sourceClass || undefined
    });
    if (programBlockers.length) {
      throw new Error(programBlockers[0].message || 'Enrollment cannot be moved to the target class.');
    }
    const patch = {
      classId: toPublicId(targetClass.id),
      updatedBy: toPublicId(reqUser?.id || reqUser?.userId || 'system')
    };
    if (targetCapacity === 1) patch.sessionCapacityType = 'one_on_one';
    return dependencies.schoolRepositories.classEnrollmentPeriods.update(period.id, patch, { allowClassChange: true });
  }
  const payload = buildScheduleMoveEnrollmentPayload(row, period, targetClass, sourceClass);
  const enrollmentMove = resolveEnrollmentMoveService();
  const moveOptions = { accessContext };
  if (scheduleMoveContext?.prefilledSessionTransferPlan) {
    moveOptions.sessionsTransferredByScheduleMove = true;
    moveOptions.prefilledSessionTransferPlan = scheduleMoveContext.prefilledSessionTransferPlan;
  }
  const movePreview = await enrollmentMove.previewMoveEnrollment({
    sourcePeriodId: period.id,
    payload,
    reqUser,
    orgId,
    options: moveOptions
  });
  if (!movePreview.canApply) {
    throw new Error(movePreview.blockers?.[0]?.message || 'Enrollment move is blocked.');
  }
  return enrollmentMove.applyMoveEnrollment({
    sourcePeriodId: period.id,
    payload,
    previewHash: movePreview.previewHash,
    reqUser,
    orgId,
    engineHooks,
    options: moveOptions
  });
}

function resolveTargetUnmarkSessionIdsFromPlans(sessionPlans = [], targetSessionsAfter = []) {
  const ids = [];
  (Array.isArray(sessionPlans) ? sessionPlans : []).forEach((plan) => {
    const explicit = toPublicId(plan?.targetSessionId || '');
    if (explicit) {
      ids.push(explicit);
      return;
    }
    const sourceId = toPublicId(plan?.sourceSessionId || '');
    if (!sourceId) return;
    const match = (Array.isArray(targetSessionsAfter) ? targetSessionsAfter : []).find((session) => {
      if (sessionDate(session) !== normalizeDateOnly(plan?.date)) return false;
      return timeToMinutes(sessionStart(session)) === timeToMinutes(plan?.startTime)
        && durationMinutes(session) === (timeToMinutes(plan?.endTime) - timeToMinutes(plan?.startTime));
    });
    if (match) ids.push(sessionIdentity(match));
  });
  return Array.from(new Set(ids.map((id) => toPublicId(id)).filter(Boolean)));
}

async function applySessionTransferPlans({
  sourceClass,
  targetClass,
  sourceSessions = [],
  targetSessions = [],
  sessionPlans = [],
  reqUser,
  accessContext
} = {}) {
  if (!targetClass?.id) throw new Error('Target class is required.');
  const plans = Array.isArray(sessionPlans) ? sessionPlans : [];
  if (!plans.length) {
    return {
      targetSessionsAfter: Array.isArray(targetSessions) ? targetSessions : [],
      createdSessionIds: [],
      targetUnmarkSessionIds: [],
      rollbackTargetSessions: Array.isArray(targetSessions) ? targetSessions : []
    };
  }
  const targetSessionsBefore = JSON.parse(JSON.stringify(Array.isArray(targetSessions) ? targetSessions : []));
  const computed = computeTargetSessionsAfterPlans({
    targetClass,
    sourceSessions,
    targetSessions: targetSessionsBefore,
    sessionPlans: plans
  });
  const targetSessionsWorking = computed.sessions;
  const created = computed.createdSessionIds;
  await dependencies.schoolDataService.saveClassSessions(
    targetClass.id,
    targetSessionsWorking,
    reqUser,
    accessContext
  );
  const targetUnmarkSessionIds = resolveTargetUnmarkSessionIdsFromPlans(plans, targetSessionsWorking);
  return {
    targetSessionsAfter: targetSessionsWorking,
    createdSessionIds: created,
    targetUnmarkSessionIds,
    rollbackTargetSessions: targetSessionsBefore
  };
}

async function rollbackTargetSessionTransfer({
  targetClassId,
  rollbackTargetSessions,
  reqUser,
  accessContext
} = {}) {
  const targetId = toPublicId(targetClassId);
  if (!targetId || !Array.isArray(rollbackTargetSessions)) return;
  await dependencies.schoolDataService.saveClassSessions(
    targetId,
    rollbackTargetSessions,
    reqUser,
    accessContext
  );
}

async function removeSourceSessionsAfterTransfer({
  sourceClassId,
  sourceSessions = [],
  sourceSessionIdsToRemove = [],
  reqUser,
  accessContext
} = {}) {
  const removeIds = new Set(
    (Array.isArray(sourceSessionIdsToRemove) ? sourceSessionIdsToRemove : [])
      .map((id) => toPublicId(id))
      .filter(Boolean)
  );
  if (!removeIds.size) return { removedSessionIds: [] };
  const remaining = (Array.isArray(sourceSessions) ? sourceSessions : []).filter((session) => (
    !removeIds.has(sessionIdentity(session))
  ));
  await dependencies.schoolDataService.saveClassSessions(
    sourceClassId,
    remaining,
    reqUser,
    accessContext
  );
  return { removedSessionIds: [...removeIds] };
}

async function applyMoveSessions({
  classId,
  targetClassId,
  startTime = '',
  sessionIds = [],
  targetEnrollmentStartDate = '',
  scopedPeriodId = '',
  transferAnchorDate = '',
  knownStudentLabel = '',
  previewHash = '',
  reqUser,
  req,
  accessContext,
  buildEngineHooks
} = {}) {
  const preview = await buildMovePreview({
    classId,
    targetClassId,
    startTime,
    sessionIds,
    targetEnrollmentStartDate,
    scopedPeriodId,
    transferAnchorDate,
    knownStudentLabel,
    reqUser,
    accessContext
  });
  if (!preview.canContinue) {
    const error = new Error(preview.blockers[0]?.message || 'Resolve the listed issues before moving sessions.');
    error.preview = preview;
    throw error;
  }
  if (!previewHash || previewHash !== preview.previewHash) {
    throw new Error('Preview is stale. Review the move again before applying.');
  }
  const context = await loadMoveContext({
    classId,
    targetClassId,
    sessionIds,
    reqUser,
    accessContext
  });
  const blockedEnrollment = (Array.isArray(preview.enrollments) ? preview.enrollments : [])
    .find((row) => row.canApply === false);
  if (blockedEnrollment) {
    const message = blockedEnrollment.blockers?.[0]?.message
      || 'Resolve enrollment issues before moving sessions.';
    const error = new Error(message);
    error.preview = preview;
    throw error;
  }

  const transferIdSet = new Set(
    (Array.isArray(preview.transferSessionIds) ? preview.transferSessionIds : [])
      .map((id) => toPublicId(id))
      .filter(Boolean)
  );
  const transferSessions = (Array.isArray(context.sourceSessions) ? context.sourceSessions : [])
    .filter((session) => transferIdSet.has(sessionIdentity(session)));
  const sessionsToTransfer = transferSessions.length
    ? transferSessions
    : context.selectedSessions;

  let rollbackTargetSessions = JSON.parse(JSON.stringify(context.targetSessions));
  let targetSessionsAfter = context.targetSessions.slice();
  let created = [];
  try {
    const transfer = await applySessionTransferPlans({
      sourceClass: context.sourceClass,
      targetClass: context.targetClass,
      sourceSessions: sessionsToTransfer,
      targetSessions: context.targetSessions,
      sessionPlans: preview.sessionPlans,
      reqUser,
      accessContext
    });
    rollbackTargetSessions = transfer.rollbackTargetSessions;
    targetSessionsAfter = transfer.targetSessionsAfter;
    created = transfer.createdSessionIds;

    const orgId = toPublicId(context.sourceClass.orgId);
    const scheduleMoveContext = buildScheduleMoveContext({
      selectedSessions: sessionsToTransfer,
      sessionPlans: preview.sessionPlans,
      targetSessionsAfter
    });
    for (const row of preview.enrollments) {
      const period = context.sourcePeriods.find((item) => idsEqual(item.id, row.periodId));
      if (!period) continue;
      const hooks = typeof buildEngineHooks === 'function'
        ? buildEngineHooks(req, context.targetClass)
        : {};
      await applyEnrollmentRow({
        row,
        period,
        targetClass: context.targetClass,
        sourceClass: context.sourceClass,
        reqUser,
        orgId,
        engineHooks: hooks,
        scheduleMoveContext,
        accessContext
      });
    }

    await removeSourceSessionsAfterTransfer({
      sourceClassId: context.sourceClass.id,
      sourceSessions: context.sourceSessions,
      sourceSessionIdsToRemove: sessionsToTransfer.map(sessionIdentity),
      reqUser,
      accessContext
    });
  } catch (error) {
    await rollbackTargetSessionTransfer({
      targetClassId: context.targetClass.id,
      rollbackTargetSessions,
      reqUser,
      accessContext
    });
    if (!error.preview) error.preview = preview;
    throw error;
  }

  const sourceById = new Map(sessionsToTransfer.map((session) => [sessionIdentity(session), session]));
  const targetClassIdToken = toPublicId(context.targetClass.id);
  const createIds = Array.isArray(created) ? created.slice() : [];
  const upsertedSessions = [];
  preview.sessionPlans.forEach((plan) => {
    const sourceSession = sourceById.get(toPublicId(plan.sourceSessionId));
    if (!sourceSession) return;
    const upsertDate = normalizeDateOnly(plan.date) || sessionDate(sourceSession);
    if (plan.action === 'create') {
      const sessionId = toPublicId(createIds.shift() || '');
      if (sessionId) upsertedSessions.push({ classId: targetClassIdToken, sessionId, date: upsertDate });
      return;
    }
    upsertedSessions.push({
      classId: targetClassIdToken,
      sessionId: toPublicId(plan.targetSessionId),
      date: upsertDate
    });
  });

  const sourceClassId = toPublicId(context.sourceClass.id);
  const removedSessions = sessionsToTransfer.map((session) => ({
    classId: sourceClassId,
    sessionId: toPublicId(sessionIdentity(session)),
    date: sessionDate(session)
  })).filter((row) => row.sessionId && row.date);
  const removeIds = new Set(sessionsToTransfer.map(sessionIdentity));

  return {
    createdSessionIds: created,
    reusedSessionCount: preview.sessionPlans.filter((row) => row.action === 'reuse').length,
    removedSessionCount: removeIds.size,
    enrollmentCount: preview.enrollments.length,
    removedSessions,
    upsertedSessions
  };
}

function __setDependenciesForTest(nextDeps = {}) {
  dependencies = { ...dependencies, ...nextDeps };
}

function __resetDependenciesForTest() {
  dependencies = {
    schoolDataService,
    schoolRepositories,
    classSessionCapacityService,
    classEnrollmentSessionApplicabilityService,
    enrollmentMoveService: null,
    sessionIdService,
    sessionConflictDetectionService
  };
}

module.exports = {
  OPEN_STATUSES,
  addDaysIso,
  resolveMoveMode,
  expandSessionsForMove,
  evaluateCapacityGate,
  evaluateSessionConflicts,
  evaluateSessionTransferPlans,
  resolveTargetUnmarkSessionIdsFromPlans,
  applySessionTransferPlans,
  rollbackTargetSessionTransfer,
  removeSourceSessionsAfterTransfer,
  resolveTargetTeacher,
  sessionIdentity,
  sessionDate,
  classifyMoveEnrollments,
  buildMovePreviewHash,
  parseSelectedSessionIds,
  buildMovePreview,
  buildScheduleMoveEnrollmentPayload,
  buildScheduleMoveContext,
  classAllowsEnrollmentProgram,
  collectClassAllowedProgramIds,
  resolveEffectiveEnrollmentProgramForTargetClass,
  resolveMoveTargetEnrollmentProgramFields,
  previewScheduleMoveEnrollments,
  computeTargetSessionsAfterPlans,
  resolveEnrollmentMoveService,
  applyMoveSessions,
  __setDependenciesForTest,
  __resetDependenciesForTest
};
