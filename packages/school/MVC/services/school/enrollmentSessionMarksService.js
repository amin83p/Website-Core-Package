const schoolRepositories = require('../../repositories/school');
const classEnrollmentPeriodService = require('./classEnrollmentPeriodService');
const enrollmentCycleSummaryService = require('./enrollmentCycleSummaryService');
const rollingEnrollmentSessionAlignmentService = require('./rollingEnrollmentSessionAlignmentService');
const classEnrollmentSessionApplicabilityService = require('./classEnrollmentSessionApplicabilityService');
const classSessionCapacityService = require('./classSessionCapacityService');
const attendanceMatrixMetricsService = require('./attendanceMatrixMetricsService');
const sessionStatusPolicyService = require('./sessionStatusPolicyService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { toPublicId, idsEqual } = requireCoreModule('MVC/utils/idAdapter');

let dependencies = {
  repositories: schoolRepositories,
  enrollmentPeriodService: classEnrollmentPeriodService
};

function resolveActor(requestingUser, fallback = 'system') {
  return String(
    requestingUser?.id ||
    requestingUser?.userId ||
    requestingUser?.personId ||
    requestingUser?.username ||
    requestingUser?.email ||
    fallback
  ).trim() || fallback;
}

function normalizeDateOnly(value) {
  const token = String(value || '').trim();
  if (!token) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  const parsed = new Date(token);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

function getSessionId(session = {}) {
  return toPublicId(session.sessionId || session.id || '');
}

function getMarksMap(period = {}) {
  const map = new Map();
  const marks = Array.isArray(period?.enrollmentSessionMarks) ? period.enrollmentSessionMarks : [];
  marks.forEach((mark) => {
    const sessionId = toPublicId(mark?.sessionId);
    if (!sessionId) return;
    map.set(sessionId, mark);
  });
  const legacy = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(period?.plannedNotApplicableSessionIds);
  legacy.forEach((sessionId) => {
    if (!map.has(sessionId)) {
      map.set(sessionId, {
        sessionId,
        status: 'not_applicable',
        note: '',
        markedAt: '',
        markedBy: '',
        locked: true
      });
    }
  });
  return map;
}

function marksArrayFromMap(map) {
  return [...map.values()].slice(0, 500);
}

function syncPlannedNaIds(marks) {
  return marks
    .filter((mark) => String(mark?.status || '').toLowerCase() === 'not_applicable')
    .map((mark) => toPublicId(mark.sessionId))
    .filter(Boolean);
}

async function getPeriodOrThrow(periodId, options = {}) {
  const id = toPublicId(periodId);
  if (!id) throw new Error('periodId is required.');
  const period = await dependencies.repositories.classEnrollmentPeriods.getById(id, options);
  if (!period) throw new Error('Enrollment period not found.');
  return period;
}

async function getClassSessions(classId, options = {}) {
  const classRow = await dependencies.repositories.classes.getById(toPublicId(classId), options);
  return Array.isArray(classRow?.sessions) ? classRow.sessions : [];
}

function listEnrollmentWindowSessionsForStudent(period, sessions, options = {}) {
  const periodRow = period && typeof period === 'object' ? period : null;
  const allSessions = Array.isArray(sessions) ? sessions : [];
  if (!periodRow) return [];
  const personId = toPublicId(periodRow.personId);
  const dateWindow = enrollmentCycleSummaryService.listSessionsInEnrollmentWindow(periodRow, allSessions);
  const respectEnrollmentExclusions = options.respectEnrollmentExclusions !== false;
  const excluded = respectEnrollmentExclusions
    ? classEnrollmentSessionApplicabilityService.getEnrollmentExcludedSessionIds(periodRow)
    : new Set();
  return dateWindow.filter((session) => {
    const sessionId = getSessionId(session);
    if (!sessionId || excluded.has(sessionId)) return false;
    if (!personId) return true;
    const roster = Array.isArray(session?.roster) ? session.roster : [];
    return roster.some((row) => idsEqual(row?.personId, personId));
  });
}

async function listSessionsAssignedToEnrollmentPeriod(period, sessions, options = {}) {
  const periodRow = period && typeof period === 'object' ? period : null;
  const allSessions = Array.isArray(sessions) ? sessions : [];
  if (!periodRow) return [];
  const personId = toPublicId(periodRow.personId);
  const studentId = toPublicId(periodRow.studentId);
  const activeOrgId = toPublicId(periodRow.orgId || options.activeOrgId || '');
  const statusMap = options.statusMap
    || await sessionStatusPolicyService.getStatusMap(activeOrgId, { includeInactive: true });
  const studentToPersonMap = options.studentToPersonMap instanceof Map
    ? options.studentToPersonMap
    : new Map();
  if (studentId && personId && !studentToPersonMap.has(studentId)) {
    studentToPersonMap.set(studentId, personId);
  }

  const applicabilityService = classEnrollmentSessionApplicabilityService;
  const enrollmentStartDate = applicabilityService.normalizeDateOnly(periodRow.startDate);
  const effectiveEndDate = applicabilityService.periodEffectiveEndDate(periodRow);
  const listed = rollingEnrollmentSessionAlignmentService.listSessionsInWindow({
    sessions: allSessions,
    startDate: enrollmentStartDate,
    endDate: effectiveEndDate,
    statusMap
  });
  const occupied = rollingEnrollmentSessionAlignmentService.resolveOccupiedSessionIdsFromSessions(allSessions, {
    excludePersonId: personId
  });
  const excluded = applicabilityService.getEnrollmentExcludedSessionIds(periodRow);
  const candidates = listed.countableSessions.filter(({ sessionId }) => (
    sessionId && !occupied.has(sessionId) && !excluded.has(sessionId)
  ));
  const sessionById = new Map(
    allSessions
      .map((row) => [getSessionId(row), row])
      .filter(([sessionId]) => Boolean(sessionId))
  );
  const applicability = applicabilityService.resolveRollingEnrollmentApplicability({
    sessions: candidates.map(({ sessionId }) => sessionById.get(sessionId)).filter(Boolean),
    periodRows: [periodRow],
    studentToPersonMap,
    allowedStatuses: applicabilityService.OPEN_STATUSES
  });
  const eligible = personId
    ? candidates.filter(({ sessionId }) => {
      const session = sessionById.get(sessionId);
      if (!session) return false;
      return applicabilityService.getApplicabilityState(
        applicability.stateByKey,
        personId,
        session,
        sessionId
      )?.expected === true;
    })
    : candidates;
  const hourTarget = applicabilityService.normalizeTargetHours(periodRow.targetHours);
  const sessionTarget = applicabilityService.normalizeTargetSessionCount(periodRow.targetSessionCount);
  const allocation = hourTarget || sessionTarget
    ? rollingEnrollmentSessionAlignmentService.computeOneOnOneUnmarkSessionIdsForCap({
      sessions: eligible.map(({ sessionId }) => sessionById.get(sessionId)).filter(Boolean),
      startDate: enrollmentStartDate,
      endDate: effectiveEndDate,
      targetHours: hourTarget,
      targetSessionCount: sessionTarget,
      statusMap,
      occupiedSessionIds: occupied
    })
    : null;
  const applyCapAllocation = options.applyCapAllocation === true;
  const allocatedIds = allocation ? new Set(allocation.sessionIds) : null;
  let eligibleRows = applyCapAllocation && allocatedIds
    ? eligible.filter(({ sessionId }) => allocatedIds.has(sessionId))
    : eligible;
  if (!eligibleRows.length) {
    const dateWindow = enrollmentCycleSummaryService.listSessionsInEnrollmentWindow(periodRow, allSessions);
    const fallbackApplicability = applicabilityService.resolveRollingEnrollmentApplicability({
      sessions: dateWindow,
      periodRows: [periodRow],
      studentToPersonMap,
      allowedStatuses: applicabilityService.OPEN_STATUSES
    });
    eligibleRows = dateWindow
      .map((session) => ({ sessionId: getSessionId(session), session }))
      .filter(({ sessionId, session }) => {
        if (!sessionId || occupied.has(sessionId) || excluded.has(sessionId)) return false;
        if (!personId) return true;
        const roster = Array.isArray(session?.roster) ? session.roster : [];
        const onRoster = roster.some((row) => idsEqual(row?.personId, personId));
        const state = applicabilityService.getApplicabilityState(
          fallbackApplicability.stateByKey,
          personId,
          session,
          sessionId
        );
        return onRoster || state?.expected === true;
      });
  }
  return eligibleRows
    .map(({ sessionId }) => sessionById.get(sessionId))
    .filter(Boolean)
    .sort((left, right) => {
      const leftDate = normalizeDateOnly(left?.date || left?.sessionDate);
      const rightDate = normalizeDateOnly(right?.date || right?.sessionDate);
      if (leftDate !== rightDate) return leftDate.localeCompare(rightDate);
      const leftStart = String(left?.startTime || left?.start || '').trim();
      const rightStart = String(right?.startTime || right?.start || '').trim();
      return leftStart.localeCompare(rightStart);
    });
}

async function buildSessionWindowPayload(periodId, options = {}) {
  const period = await getPeriodOrThrow(periodId, options);
  const sessions = await getClassSessions(period.classId, options);
  const marksMap = getMarksMap(period);
  const windowSessions = await listSessionsAssignedToEnrollmentPeriod(period, sessions, {
    ...options,
    applyCapAllocation: true
  });
  const personId = toPublicId(period.personId);

  const rows = windowSessions.map((session) => {
    const sessionId = getSessionId(session);
    const roster = Array.isArray(session?.roster) ? session.roster : [];
    const rosterRow = roster.find((row) => idsEqual(row?.personId, personId)) || null;
    const mark = marksMap.get(sessionId) || null;
    const attendance = rosterRow
      ? attendanceMatrixMetricsService.normalizeAttendanceStatusForSave(rosterRow.attendance, '')
      : '';
    return {
      sessionId,
      date: normalizeDateOnly(session.date || session.sessionDate),
      startTime: String(session.startTime || session.start || '').trim(),
      endTime: String(session.endTime || session.end || '').trim(),
      status: String(session.status || '').trim(),
      attendance,
      lateMinutes: Number(rosterRow?.lateMinutes || 0),
      earlyLeaveMinutes: Number(rosterRow?.earlyLeaveMinutes || 0),
      mark: mark ? { ...mark } : null,
      locked: Boolean(mark?.locked)
    };
  });

  return {
    periodId: period.id,
    classId: period.classId,
    studentId: period.studentId,
    startDate: period.startDate,
    endDate: period.endDate || '',
    enrollmentKind: period.enrollmentKind || 'standard',
    targetSessionCount: period.targetSessionCount || 0,
    targetHours: period.targetHours || 0,
    cycleAttendanceSummary: period.cycleAttendanceSummary || null,
    sessions: rows
  };
}

function resolveMarkWindowSessionsForApply(period, sessions, classRow = {}) {
  const allSessions = Array.isArray(sessions) ? sessions : [];
  if (classSessionCapacityService.isRollingCapacityOneClass(classRow)) {
    return enrollmentCycleSummaryService.listSessionsInEnrollmentWindow(period, allSessions);
  }
  return listEnrollmentWindowSessionsForStudent(period, allSessions, {
    respectEnrollmentExclusions: false
  });
}

async function applySessionMarks(periodId, changes = [], requestingUser = null, options = {}) {
  const period = await getPeriodOrThrow(periodId, options);
  const actor = resolveActor(requestingUser);
  const marksMap = getMarksMap(period);
  const sessions = await getClassSessions(period.classId, options);
  const classRow = await dependencies.repositories.classes.getById(toPublicId(period.classId), options);
  const markWindowSessions = resolveMarkWindowSessionsForApply(period, sessions, classRow || {});
  const windowIds = new Set(
    markWindowSessions.map((session) => getSessionId(session)).filter(Boolean)
  );

  (Array.isArray(changes) ? changes : []).forEach((change) => {
    if (!change || typeof change !== 'object') return;
    const sessionId = toPublicId(change.sessionId);
    if (!sessionId || !windowIds.has(sessionId)) return;
    const action = String(change.action || '').trim().toLowerCase();
    if (action === 'unmark') {
      marksMap.delete(sessionId);
      return;
    }
    if (action !== 'mark_na') return;
    const note = String(change.note || '').trim();
    marksMap.set(sessionId, {
      sessionId,
      status: 'not_applicable',
      note,
      markedAt: new Date().toISOString(),
      markedBy: actor,
      locked: true
    });
  });

  const marks = marksArrayFromMap(marksMap);
  const plannedIds = syncPlannedNaIds(marks);

  const windowSessions = markWindowSessions;
  const countableSessions = windowSessions.map((session) => {
    const sessionId = getSessionId(session);
    return {
      sessionId,
      durationHours: classEnrollmentSessionApplicabilityService.resolveSessionDurationHours(session),
      startTime: String(session.startTime || session.start || '').trim(),
      endTime: String(session.endTime || session.end || '').trim(),
      date: normalizeDateOnly(session.date || session.sessionDate)
    };
  }).filter((row) => row.sessionId);
  const sessionsById = new Map(
    windowSessions
      .map((session) => [getSessionId(session), session])
      .filter(([sessionId]) => Boolean(sessionId))
  );
  const targetSessionCount = classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(period.targetSessionCount);
  const targetHours = classEnrollmentSessionApplicabilityService.normalizeTargetHours(period.targetHours);
  const normalizedChanges = (Array.isArray(changes) ? changes : [])
    .filter((row) => row && typeof row === 'object');
  const hasMarkNaChange = normalizedChanges.some((row) => String(row?.action || '').toLowerCase() === 'mark_na');
  const onlyUnmarkChanges = normalizedChanges.length > 0
    && normalizedChanges.every((row) => String(row?.action || '').toLowerCase() === 'unmark');
  const requiredNaCount = targetSessionCount > 0 && countableSessions.length > targetSessionCount
    ? countableSessions.length - targetSessionCount
    : 0;
  const availableHours = countableSessions.reduce(
    (sum, row) => sum + classEnrollmentSessionApplicabilityService.resolveSessionDurationHours(row),
    0
  );
  const requiredNaHours = targetHours > 0 && availableHours > targetHours
    ? classEnrollmentSessionApplicabilityService.roundTargetHours(availableHours - targetHours)
    : 0;
  const isUnderSessionTarget = targetSessionCount > 0 && countableSessions.length < targetSessionCount;
  const isUnderHourTarget = targetHours > 0 && availableHours < targetHours;
  const allowOptionalNaMarks = hasMarkNaChange && (isUnderSessionTarget || isUnderHourTarget);
  const allowIncrementalUnmarkCleanup = plannedIds.length > 0
    && onlyUnmarkChanges
    && ((targetSessionCount > 0 && requiredNaCount === 0) || (targetHours > 0 && requiredNaHours <= 0));

  if (targetSessionCount > 0 || targetHours > 0) {
    if (hasMarkNaChange
      && !allowOptionalNaMarks
      && ((targetSessionCount > 0 && requiredNaCount === 0) || (targetHours > 0 && requiredNaHours <= 0))) {
      throw new Error('No N/A session selection is required for this enrollment.');
    }
    if (!allowIncrementalUnmarkCleanup && !allowOptionalNaMarks) {
      const validation = rollingEnrollmentSessionAlignmentService.validatePlannedNaSelection({
        countableSessions,
        targetSessionCount,
        targetHours,
        plannedNaSessionIds: plannedIds,
        sessionsById
      });
      if (!validation.valid) {
        throw new Error(validation.message || 'Enrollment session marks do not match the target.');
      }
    }
  }

  const updated = await dependencies.repositories.classEnrollmentPeriods.update(period.id, {
    enrollmentSessionMarks: marks,
    plannedNotApplicableSessionIds: plannedIds,
    updatedBy: actor
  }, options);

  const personId = toPublicId(period.personId);
  if (personId && plannedIds.length) {
    await removePersonFromExcludedSessions({
      classId: period.classId,
      personId,
      sessionIds: plannedIds,
      requestingUser,
      options
    });
  }

  const unmarkIds = (Array.isArray(changes) ? changes : [])
    .filter((row) => String(row?.action || '').toLowerCase() === 'unmark')
    .map((row) => toPublicId(row.sessionId))
    .filter(Boolean);
  if (unmarkIds.length && personId) {
    await clearRosterNaForSessions({
      classId: period.classId,
      personId,
      sessionIds: unmarkIds,
      requestingUser,
      options
    });
  }

  return updated;
}

async function removePersonFromExcludedSessions({
  classId,
  personId,
  sessionIds = [],
  requestingUser = null,
  options = {}
} = {}) {
  const normalizedClassId = toPublicId(classId);
  const targetPersonId = toPublicId(personId);
  const ids = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(sessionIds);
  if (!normalizedClassId || !targetPersonId || !ids.length) return { updatedCount: 0 };

  const classRow = await dependencies.repositories.classes.getById(normalizedClassId, options);
  if (!classRow) throw new Error('Class not found.');
  const sessions = Array.isArray(classRow.sessions) ? classRow.sessions : [];
  const { nextSessions, updatedCount } = rollingEnrollmentSessionAlignmentService
    .removePersonFromExcludedSessionRosters(sessions, targetPersonId, ids);
  if (!updatedCount) return { updatedCount: 0 };

  await dependencies.repositories.classes.update(normalizedClassId, {
    sessions: nextSessions,
    updatedBy: resolveActor(requestingUser)
  }, options);
  return { updatedCount };
}

async function clearRosterNaForSessions({
  classId,
  personId,
  sessionIds = [],
  requestingUser = null,
  options = {}
} = {}) {
  const normalizedClassId = toPublicId(classId);
  const targetPersonId = toPublicId(personId);
  const ids = (Array.isArray(sessionIds) ? sessionIds : []).map((id) => toPublicId(id)).filter(Boolean);
  if (!normalizedClassId || !targetPersonId || !ids.length) return { updatedCount: 0 };

  const classRow = await dependencies.repositories.classes.getById(normalizedClassId, options);
  if (!classRow) throw new Error('Class not found.');
  const sessions = Array.isArray(classRow.sessions) ? classRow.sessions : [];
  let updatedCount = 0;
  const nextSessions = sessions.map((session) => {
    const sessionId = getSessionId(session);
    if (!ids.includes(sessionId)) return session;
    const roster = Array.isArray(session.roster) ? session.roster : [];
    const nextRoster = roster.map((row) => {
      if (!idsEqual(row?.personId, targetPersonId)) return row;
      const status = attendanceMatrixMetricsService.normalizeAttendanceStatusForSave(row.attendance, '');
      if (status !== attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE) return row;
      updatedCount += 1;
      return {
        ...row,
        attendance: '',
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
        lateExcused: false,
        earlyLeaveExcused: false,
        absenceExcused: false
      };
    });
    return { ...session, roster: nextRoster };
  });

  if (!updatedCount) return { updatedCount: 0 };
  await dependencies.repositories.classes.update(normalizedClassId, {
    sessions: nextSessions,
    updatedBy: resolveActor(requestingUser)
  }, options);
  return { updatedCount };
}

function findLockedEnrollmentNaMark(periodRows = [], classId, sessionId, personId) {
  const normalizedSessionId = toPublicId(sessionId);
  const normalizedPersonId = toPublicId(personId);
  if (!normalizedSessionId || !normalizedPersonId) return null;
  const periods = Array.isArray(periodRows) ? periodRows : [];
  for (const period of periods) {
    if (classId && !idsEqual(period?.classId, classId)) continue;
    if (personId && !idsEqual(period?.personId, normalizedPersonId)) continue;
    const mark = getMarksMap(period).get(normalizedSessionId);
    if (mark?.locked) return { periodId: period.id, mark };
  }
  return null;
}

function __setDependenciesForTest(nextDeps = {}) {
  dependencies = { ...dependencies, ...nextDeps };
}

function __resetDependenciesForTest() {
  dependencies = {
    repositories: schoolRepositories,
    enrollmentPeriodService: classEnrollmentPeriodService
  };
}

module.exports = {
  buildSessionWindowPayload,
  listSessionsAssignedToEnrollmentPeriod,
  applySessionMarks,
  clearRosterNaForSessions,
  findLockedEnrollmentNaMark,
  getMarksMap,
  __setDependenciesForTest,
  __resetDependenciesForTest
};
