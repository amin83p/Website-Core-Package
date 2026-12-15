'use strict';

const crypto = require('crypto');
const schoolDataService = require('./schoolDataService');
const scheduleSessionContextService = require('./scheduleSessionContextService');
const scheduleMoveSessionsService = require('./scheduleMoveSessionsService');
const classSessionCapacityService = require('./classSessionCapacityService');
const classEnrollmentSessionApplicabilityService = require('./classEnrollmentSessionApplicabilityService');
const rollingEnrollmentSessionAlignmentService = require('./rollingEnrollmentSessionAlignmentService');
const sessionStatusPolicyService = require('./sessionStatusPolicyService');
const enrollmentMoveService = require('./enrollmentMoveService');
const classEnrollmentPeriodService = require('./classEnrollmentPeriodService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const OPEN_STATUSES = scheduleMoveSessionsService.OPEN_STATUSES;

let dependencies = {
  schoolDataService,
  scheduleSessionContextService,
  scheduleMoveSessionsService,
  classSessionCapacityService,
  classEnrollmentSessionApplicabilityService,
  rollingEnrollmentSessionAlignmentService,
  sessionStatusPolicyService,
  enrollmentMoveService
};

function normalizeDateOnly(value) {
  const token = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  return '';
}

function sessionIdentity(session = {}) {
  return scheduleMoveSessionsService.sessionIdentity(session);
}

function sessionDate(session = {}) {
  return scheduleMoveSessionsService.sessionDate(session);
}

function sessionStart(session = {}) {
  return String(session?.startTime || session?.start || '').trim();
}

function sessionEnd(session = {}) {
  return String(session?.endTime || session?.end || '').trim();
}

function buildPreviewHash(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

async function loadSessionBundle({ classId, sessionId, reqUser, accessContext }) {
  const ctx = await dependencies.scheduleSessionContextService.loadSessionContext(classId, sessionId, reqUser);
  const classData = ctx.classData;
  if (!dependencies.classSessionCapacityService.isRollingCapacityOneClass(classData)) {
    throw new Error('This action is only available for rolling one-on-one classes.');
  }
  const registrationMode = dependencies.classSessionCapacityService.getClassRegistrationModeKey(classData);
  if (registrationMode !== 'rolling') {
    throw new Error('This action is only available for rolling enrollment classes.');
  }
  return ctx;
}

async function resolveStudentAndPeriod({ ctx, session, reqUser }) {
  const sessionDay = sessionDate(session);
  const periods = await dependencies.schoolDataService.getClassEnrollmentPeriodsByClassId(
    ctx.classData.id,
    reqUser
  );
  const oneOnOne = await dependencies.classSessionCapacityService.resolveSessionOneOnOneContext({
    classData: ctx.classData,
    session,
    reqUser,
    activeOrgId: ctx.activeOrgId,
    studentToPersonMap: ctx.studentToPersonMap,
    enrollmentPeriods: periods
  });
  let studentId = toPublicId(oneOnOne?.singleStudentId || oneOnOne?.soloStudentId || '');
  let studentPersonId = toPublicId(oneOnOne?.singleStudentPersonId || '');

  if (!studentId) {
    const coveringPeriods = (Array.isArray(periods) ? periods : []).filter((period) => {
      const status = String(period?.status || '').trim().toLowerCase();
      if (!OPEN_STATUSES.has(status)) return false;
      return dependencies.classEnrollmentSessionApplicabilityService.periodCoversSession(period, { date: sessionDay });
    });
    const studentIdsFromPeriods = new Set(
      coveringPeriods.map((row) => toPublicId(row?.studentId)).filter(Boolean)
    );
    if (studentIdsFromPeriods.size === 1) {
      studentId = [...studentIdsFromPeriods][0];
      studentPersonId = toPublicId(ctx.studentToPersonMap.get(studentId) || '');
    } else if (studentIdsFromPeriods.size > 1) {
      throw new Error('Multiple enrollments cover this session. Resolve in Rolling Enrollment first.');
    }
  }

  if (!studentId) {
    throw new Error('Could not resolve the student for this one-on-one session.');
  }
  if (!studentPersonId) {
    studentPersonId = toPublicId(ctx.studentToPersonMap.get(studentId) || '');
  }
  const matching = (Array.isArray(periods) ? periods : []).filter((period) => {
    const status = String(period?.status || '').trim().toLowerCase();
    if (!OPEN_STATUSES.has(status)) return false;
    if (!idsEqual(period?.studentId, studentId)) return false;
    return dependencies.classEnrollmentSessionApplicabilityService.periodCoversSession(period, { date: sessionDay });
  });
  if (!matching.length) {
    throw new Error('No active enrollment was found for this session.');
  }
  if (matching.length > 1) {
    throw new Error('Multiple active enrollments match this session. Resolve in Rolling Enrollment first.');
  }
  return {
    studentId,
    studentPersonId,
    period: matching[0]
  };
}

function mapSessionRow(session) {
  return {
    sessionId: sessionIdentity(session),
    date: sessionDate(session),
    startTime: sessionStart(session),
    endTime: sessionEnd(session)
  };
}

async function buildEnrollmentScope({ ctx, period, studentId, studentPersonId, sessions }) {
  const enrollmentStartDate = normalizeDateOnly(period?.startDate);
  const enrollmentEndDate = normalizeDateOnly(period?.endDate) || '';
  const activeOrgId = String(ctx.activeOrgId || '').trim();
  const statusMap = await dependencies.sessionStatusPolicyService.getStatusMap(activeOrgId, { includeInactive: true });
  const excludePersonId = toPublicId(studentPersonId);

  const listed = dependencies.rollingEnrollmentSessionAlignmentService.listSessionsInWindow({
    sessions,
    startDate: enrollmentStartDate,
    endDate: enrollmentEndDate,
    statusMap
  });
  const occupied = dependencies.rollingEnrollmentSessionAlignmentService.resolveOccupiedSessionIdsFromSessions(
    sessions,
    { excludePersonId }
  );

  const applicableCountable = listed.countableSessions.filter((row) => {
    const sessionId = toPublicId(row?.sessionId);
    return sessionId && !occupied.has(sessionId)
      && dependencies.classEnrollmentSessionApplicabilityService.periodCoversSession(period, { date: row.date });
  });

  const firstApplicable = applicableCountable[0] || null;
  const firstSessionDate = normalizeDateOnly(firstApplicable?.date) || enrollmentStartDate;

  const hourTarget = dependencies.classEnrollmentSessionApplicabilityService.normalizeTargetHours(period?.targetHours);
  const sessionTarget = dependencies.classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(
    period?.targetSessionCount
  );

  const allocation = dependencies.rollingEnrollmentSessionAlignmentService.computeOneOnOneUnmarkSessionIdsForCap({
    sessions,
    startDate: enrollmentStartDate,
    endDate: enrollmentEndDate,
    targetHours: hourTarget,
    targetSessionCount: sessionTarget,
    statusMap,
    occupiedSessionIds: occupied
  });

  const sessionById = new Map(
    (Array.isArray(sessions) ? sessions : []).map((row) => [sessionIdentity(row), row])
  );
  const sessionsInScope = allocation.sessionIds
    .map((id) => sessionById.get(toPublicId(id)))
    .filter(Boolean)
    .map(mapSessionRow)
    .filter((row) => row.date && (!firstSessionDate || row.date >= firstSessionDate))
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));

  const firstSessionInScope = sessionsInScope[0] || null;
  const lastSessionInScope = sessionsInScope.length ? sessionsInScope[sessionsInScope.length - 1] : null;

  const applicability = dependencies.classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentApplicability({
    sessions,
    periodRows: [period],
    allowedStatuses: OPEN_STATUSES
  });
  const summary = applicability.summariesByPeriodId.get(toPublicId(period.id));

  return {
    enrollmentStartDate,
    enrollmentEndDate,
    firstSessionInScope,
    lastSessionInScope,
    sessionsInScope,
    sessionIdsInScope: sessionsInScope.map((row) => row.sessionId).filter(Boolean),
    targetSessionCount: sessionTarget || null,
    targetHours: hourTarget || null,
    consumedCount: summary?.consumedCount ?? null,
    consumedHours: summary?.consumedHours ?? null,
    mayNeedMoreSessions: Boolean(
      (allocation.gapCount > 0 || allocation.gapHours > 0)
      || (Array.isArray(allocation.warnings) && allocation.warnings.length)
    ),
    allocationWarnings: Array.isArray(allocation.warnings) ? allocation.warnings.slice() : []
  };
}

async function studentDisplayLabel(studentId, reqUser, accessContext) {
  try {
    const student = await dependencies.schoolDataService.getDataById('students', studentId, reqUser, accessContext);
    const displayName = String(student?.displayName || '').trim();
    if (displayName) return displayName;
    const name = student?.name;
    if (typeof name === 'string' && name.trim()) return name.trim();
    if (name && typeof name === 'object') {
      const full = `${String(name.first || '').trim()} ${String(name.last || '').trim()}`.trim();
      if (full) return full;
    }
  } catch (_) {
    // ignore
  }
  return studentId;
}

async function buildEnrollmentScopePayload({
  classId,
  sessionId,
  reqUser,
  accessContext
} = {}) {
  const ctx = await loadSessionBundle({ classId, sessionId, reqUser, accessContext });
  const { studentId, studentPersonId, period } = await resolveStudentAndPeriod({
    ctx,
    session: ctx.session,
    reqUser
  });
  const scope = await buildEnrollmentScope({
    ctx,
    period,
    studentId,
    studentPersonId,
    sessions: ctx.sessions
  });
  const clickedSessionId = sessionIdentity(ctx.session);
  const clickedInScope = scope.sessionIdsInScope.includes(clickedSessionId);

  const teacherMeta = scheduleMoveSessionsService.resolveTargetTeacher(ctx.classData);
  let teacherName = String(teacherMeta.teacherName || '').trim();
  if (!teacherName && teacherMeta.teacherId) {
    try {
      const person = await dependencies.schoolDataService.getDataById('persons', teacherMeta.teacherId, reqUser, accessContext);
      teacherName = String(person?.displayName || person?.name || '').trim();
    } catch (_) {
      teacherName = teacherMeta.teacherId;
    }
  }

  return {
    classId: toPublicId(ctx.classData.id),
    classTitle: String(ctx.classData?.title || ctx.classData.id || '').trim(),
    teacherName,
    sessionId: clickedSessionId,
    sessionDate: sessionDate(ctx.session),
    sessionStart: sessionStart(ctx.session),
    sessionEnd: sessionEnd(ctx.session),
    studentId: toPublicId(studentId),
    studentLabel: await studentDisplayLabel(studentId, reqUser, accessContext),
    periodId: toPublicId(period.id),
    enrollmentStatus: String(period?.status || '').trim(),
    enrollmentStartDate: scope.enrollmentStartDate,
    enrollmentEndDate: scope.enrollmentEndDate,
    targetSessionCount: scope.targetSessionCount,
    targetHours: scope.targetHours,
    consumedCount: scope.consumedCount,
    consumedHours: scope.consumedHours,
    firstSessionInScope: scope.firstSessionInScope,
    lastSessionInScope: scope.lastSessionInScope,
    sessionsInScope: scope.sessionsInScope,
    sessionIdsInScope: scope.sessionIdsInScope,
    clickedSessionInScope: clickedInScope,
    mayNeedMoreSessions: scope.mayNeedMoreSessions,
    scopeWarnings: scope.allocationWarnings
  };
}

function remainingTermsAfterConsumed(period, sessions, closeDate) {
  const prior = (Array.isArray(sessions) ? sessions : []).filter((session) => {
    const date = sessionDate(session);
    return date && closeDate && date <= closeDate;
  });
  if (!prior.length) {
    return {
      targetHours: dependencies.classEnrollmentSessionApplicabilityService.normalizeTargetHours(period?.targetHours),
      targetSessionCount: dependencies.classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(
        period?.targetSessionCount
      ),
      endDate: normalizeDateOnly(period?.endDate)
    };
  }
  const result = dependencies.classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentApplicability({
    sessions: prior,
    periodRows: [period],
    allowedStatuses: OPEN_STATUSES
  });
  const summary = result.summariesByPeriodId.get(toPublicId(period.id));
  const hourTarget = dependencies.classEnrollmentSessionApplicabilityService.normalizeTargetHours(period?.targetHours);
  const sessionTarget = dependencies.classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(
    period?.targetSessionCount
  );
  if (hourTarget > 0) {
    const consumed = Number(summary?.consumedHours || 0);
    return {
      targetHours: Math.max(0, dependencies.classEnrollmentSessionApplicabilityService.roundTargetHours(
        hourTarget - consumed
      )),
      targetSessionCount: 0,
      endDate: ''
    };
  }
  if (sessionTarget > 0) {
    const consumed = Number(summary?.consumedCount || 0);
    return {
      targetHours: 0,
      targetSessionCount: Math.max(0, sessionTarget - consumed),
      endDate: ''
    };
  }
  return {
    targetHours: 0,
    targetSessionCount: 0,
    endDate: normalizeDateOnly(period?.endDate)
  };
}

function allocateSessionsForWindow({
  sessions,
  startDate,
  endDate,
  period,
  excludePersonId,
  targetHours,
  targetSessionCount,
  statusMap
}) {
  const occupied = dependencies.rollingEnrollmentSessionAlignmentService.resolveOccupiedSessionIdsFromSessions(
    sessions,
    { excludePersonId: toPublicId(excludePersonId) }
  );
  return dependencies.rollingEnrollmentSessionAlignmentService.computeOneOnOneUnmarkSessionIdsForCap({
    sessions,
    startDate,
    endDate,
    targetHours,
    targetSessionCount,
    statusMap,
    occupiedSessionIds: occupied
  });
}

function resolveProposedEndDate({
  period,
  sessionsInScope,
  newStartDate,
  newEndDateCandidate
} = {}) {
  const cappedEnd = normalizeDateOnly(newEndDateCandidate);
  if (cappedEnd) return cappedEnd;
  const lastSession = sessionsInScope.length ? sessionsInScope[sessionsInScope.length - 1] : null;
  if (lastSession?.date) return lastSession.date;
  return normalizeDateOnly(period?.endDate) || newStartDate;
}

async function buildShiftStartPreview({
  classId,
  periodId,
  anchorSessionId,
  newStartDate,
  reqUser,
  accessContext
} = {}) {
  const normalizedStart = normalizeDateOnly(newStartDate);
  if (!normalizedStart) throw new Error('New start date is required.');

  const ctx = await loadSessionBundle({ classId, sessionId: anchorSessionId, reqUser, accessContext });
  const { studentId, studentPersonId, period } = await resolveStudentAndPeriod({
    ctx,
    session: ctx.session,
    reqUser
  });
  if (!idsEqual(period.id, periodId)) {
    throw new Error('Enrollment period does not match this session.');
  }

  const enrollmentStart = normalizeDateOnly(period.startDate);
  const enrollmentEnd = normalizeDateOnly(period.endDate) || '';
  const blockers = [];
  const warnings = [];

  if (enrollmentEnd && normalizedStart > enrollmentEnd) {
    blockers.push({
      code: 'START_AFTER_END',
      message: 'New start date cannot be after the enrollment end date.'
    });
  }

  const activeOrgId = String(ctx.activeOrgId || '').trim();
  const statusMap = await dependencies.sessionStatusPolicyService.getStatusMap(activeOrgId, { includeInactive: true });

  const hourTarget = dependencies.classEnrollmentSessionApplicabilityService.normalizeTargetHours(period?.targetHours);
  const sessionTarget = dependencies.classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(
    period?.targetSessionCount
  );

  let action = 'update_start';
  let closeDate = '';
  let continuationTargetHours = hourTarget;
  let continuationTargetSessionCount = sessionTarget;
  let continuationEndDate = enrollmentEnd;

  if (normalizedStart > enrollmentStart) {
    action = 'close_and_open';
    closeDate = scheduleMoveSessionsService.addDaysIso(normalizedStart, -1);
    const terms = remainingTermsAfterConsumed(period, ctx.sessions, closeDate);
    continuationTargetHours = terms.targetHours;
    continuationTargetSessionCount = terms.targetSessionCount;
    continuationEndDate = terms.endDate || enrollmentEnd;
  } else if (normalizedStart < enrollmentStart) {
    action = 'extend_start';
  }

  const allocation = allocateSessionsForWindow({
    sessions: ctx.sessions,
    startDate: normalizedStart,
    endDate: continuationEndDate,
    period,
    excludePersonId: studentPersonId,
    targetHours: continuationTargetHours,
    targetSessionCount: continuationTargetSessionCount,
    statusMap
  });

  const sessionById = new Map(ctx.sessions.map((row) => [sessionIdentity(row), row]));
  const proposedSessions = allocation.sessionIds
    .map((id) => mapSessionRow(sessionById.get(toPublicId(id))))
    .filter((row) => row.sessionId && row.date)
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));

  const proposedEndDate = resolveProposedEndDate({
    period,
    sessionsInScope: proposedSessions,
    newStartDate: normalizedStart,
    newEndDateCandidate: continuationEndDate
  });

  if (allocation.gapCount > 0 || allocation.gapHours > 0) {
    warnings.push({
      code: 'INSUFFICIENT_SCHEDULED_SESSIONS',
      message: 'The class does not have enough scheduled sessions to cover the enrollment cap from the new start date.'
    });
  }

  if (blockers.length) {
    return {
      canContinue: false,
      blockers,
      warnings,
      action,
      newStartDate: normalizedStart,
      proposedEndDate,
      proposedSessions,
      previewHash: ''
    };
  }

  const hashPayload = {
    action,
    classId: toPublicId(classId),
    periodId: toPublicId(period.id),
    newStartDate: normalizedStart,
    proposedEndDate,
    sessionIds: proposedSessions.map((row) => row.sessionId),
    closeDate,
    continuationTargetHours,
    continuationTargetSessionCount,
    continuationEndDate
  };

  return {
    canContinue: true,
    blockers: [],
    warnings,
    action,
    closeDate,
    currentStartDate: enrollmentStart,
    newStartDate: normalizedStart,
    proposedEndDate,
    proposedSessions,
    studentId: toPublicId(studentId),
    continuationTargetHours,
    continuationTargetSessionCount,
    previewHash: buildPreviewHash(hashPayload)
  };
}

async function applyShiftStart({
  classId,
  periodId,
  anchorSessionId,
  newStartDate,
  previewHash,
  reqUser,
  req,
  accessContext,
  buildEngineHooks
} = {}) {
  const preview = await buildShiftStartPreview({
    classId,
    periodId,
    anchorSessionId,
    newStartDate,
    reqUser,
    accessContext
  });
  if (!preview.canContinue) {
    throw new Error(preview.blockers[0]?.message || 'Cannot apply start date change.');
  }
  if (!previewHash || previewHash !== preview.previewHash) {
    throw new Error('Preview is stale. Run Preview again before applying.');
  }

  const ctx = await loadSessionBundle({ classId, sessionId: anchorSessionId, reqUser, accessContext });
  const { period } = await resolveStudentAndPeriod({ ctx, session: ctx.session, reqUser });
  if (!idsEqual(period.id, periodId)) throw new Error('Enrollment period does not match.');

  const classData = ctx.classData;
  const orgId = toPublicId(classData.orgId);

  if (preview.action !== 'close_and_open') {
    await classEnrollmentPeriodService.updatePeriod(period.id, {
      startDate: preview.newStartDate,
      endDate: preview.proposedEndDate || normalizeDateOnly(period.endDate)
    }, reqUser, { accessContext });
    return {
      periodId: toPublicId(period.id),
      newStartDate: preview.newStartDate,
      proposedEndDate: preview.proposedEndDate,
      upsertedSessions: [],
      removedSessions: []
    };
  }

  const row = {
    periodId: toPublicId(period.id),
    studentId: toPublicId(period.studentId),
    action: 'close_and_open',
    closeDate: preview.closeDate,
    newStartDate: preview.newStartDate,
    targetHours: preview.continuationTargetHours,
    targetSessionCount: preview.continuationTargetSessionCount,
    endDate: preview.proposedEndDate
  };
  const payload = scheduleMoveSessionsService.buildScheduleMoveEnrollmentPayload(row, period, classData);
  payload.close.reason = 'Enrollment start date adjusted from Master Schedule.';
  payload.target.reasonStart = 'Continued after enrollment start date was adjusted.';
  payload.target.startDate = preview.newStartDate;
  payload.target.endDate = preview.proposedEndDate || payload.target.endDate;

  const enrollmentMove = dependencies.enrollmentMoveService;
  const moveOptions = { accessContext };
  const movePreview = await enrollmentMove.previewMoveEnrollment({
    sourcePeriodId: period.id,
    payload,
    reqUser,
    orgId,
    options: moveOptions
  });
  if (!movePreview.canApply) {
    throw new Error(movePreview.blockers?.[0]?.message || 'Enrollment update is blocked.');
  }
  const hooks = typeof buildEngineHooks === 'function' ? buildEngineHooks(req, classData) : {};
  await enrollmentMove.applyMoveEnrollment({
    sourcePeriodId: period.id,
    payload,
    previewHash: movePreview.previewHash,
    reqUser,
    orgId,
    engineHooks: hooks,
    options: moveOptions
  });

  return {
    periodId: toPublicId(period.id),
    newStartDate: preview.newStartDate,
    proposedEndDate: preview.proposedEndDate,
    upsertedSessions: [],
    removedSessions: []
  };
}

function __setDependenciesForTest(nextDeps = {}) {
  Object.assign(dependencies, nextDeps);
}

function __resetDependenciesForTest() {
  dependencies = {
    schoolDataService,
    scheduleSessionContextService,
    scheduleMoveSessionsService,
    classSessionCapacityService,
    classEnrollmentSessionApplicabilityService,
    rollingEnrollmentSessionAlignmentService,
    sessionStatusPolicyService,
    enrollmentMoveService
  };
}

module.exports = {
  buildEnrollmentScopePayload,
  buildShiftStartPreview,
  applyShiftStart,
  buildEnrollmentScope,
  __setDependenciesForTest,
  __resetDependenciesForTest
};