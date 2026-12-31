const { readScheduleClassSessions } = require('./scheduleClassSessions');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { OPERATIONS } = require('../../../config/accessConstants');
const scheduleAccessService = require('./scheduleAccessService');
const schoolDataService = require('./schoolDataService');
const schoolRecordAccessService = require('./schoolRecordAccessService');
const schoolIndexService = require('./schoolIndexService');
const schoolAdminAccessService = require('./schoolAdminAccessService');
const schoolDependencyService = require('./schoolDependencyService');
const sessionStatusPolicyService = require('./sessionStatusPolicyService');
const sessionNavigationService = require('./sessionNavigationService');
const classSessionCapacityService = require('./classSessionCapacityService');
const rollingEnrollmentSessionAlignmentService = require('./rollingEnrollmentSessionAlignmentService');
const activityWorkSessionService = require('./activityWorkSessionService');
const activityService = require('./activityService');
const sessionManagementService = require('./sessionManagementService');
const workSessionScheduleConflictService = require('./workSessionScheduleConflictService');
const workSessionAccessService = require('./workSessionAccessService');
const masterScheduleManageActivitiesService = require('./masterScheduleManageActivitiesService');
const path = require('path');
const scheduleUtils = require(path.join(__dirname, '../../../public/scripts/activityWorkSessionScheduleUtils.js'));

const {
  applyPlanToEntries,
  assertPlanConflicts,
  entryIsTimesheetLocked
} = masterScheduleManageActivitiesService;

/**
 * Master Schedule's single session-schedule mutation boundary.
 * Controllers delegate here; conflict detection, management blockers, and persistence
 * stay behind this service instead of being reimplemented by individual schedule surfaces.
 */

function normalizeDateOnly(value) {
  const token = String(value || '').trim();
  if (!token) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  const parsed = new Date(token);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

function normalizeClockTime(value) {
  const token = String(value || '').trim();
  if (!token) return '';
  const match = token.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return '';
  const hh = String(Math.max(0, Math.min(23, Number(match[1] || 0)))).padStart(2, '0');
  const mm = String(Math.max(0, Math.min(59, Number(match[2] || 0)))).padStart(2, '0');
  return `${hh}:${mm}`;
}

function calculateSessionDurationHours(startTime = '', endTime = '', fallback = 0) {
  const start = normalizeClockTime(startTime);
  const end = normalizeClockTime(endTime);
  if (!start || !end || start >= end) {
    const fallbackNumber = Number(fallback);
    return Number.isFinite(fallbackNumber) && fallbackNumber > 0 ? Number(fallbackNumber.toFixed(2)) : 0;
  }
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  const minutes = ((eh * 60) + em) - ((sh * 60) + sm);
  return minutes > 0 ? Number((minutes / 60).toFixed(2)) : 0;
}

function findSessionInList(sessions, sessionId, sessionDate = '') {
  const list = Array.isArray(sessions) ? sessions : [];
  const normalizedDate = sessionNavigationService.normalizeSessionDate(sessionDate);
  if (normalizedDate) {
    const datedIndex = list.findIndex((row) => sessionNavigationService.sessionMatchesIdentity(row, sessionId, normalizedDate));
    if (datedIndex >= 0) return { index: datedIndex, session: list[datedIndex] };
  }
  const index = list.findIndex((row) => idsEqual(row?.sessionId || row?.id, sessionId));
  return { index, session: index >= 0 ? list[index] : null };
}

function isSessionAdministrativelyLocked(session = {}) {
  if (session?.locked === true || String(session?.locked) === 'true') return true;
  return schoolDependencyService.isSessionTimesheetApprovedLock(session);
}

function isScheduledEditableSession(session = {}) {
  const status = sessionStatusPolicyService.normalizeStatusCode(session?.status || '');
  return status === 'scheduled' && !isSessionAdministrativelyLocked(session);
}

function assertSessionScope(req, classData, session) {
  schoolRecordAccessService.assertSessionAccessible({
    classRow: classData,
    session,
    access: schoolRecordAccessService.resolveAccessFromRequest(req),
    context: 'manageSession'
  });
}

async function assertScheduleMutationAccess(req) {
  const capabilities = await scheduleAccessService.buildScheduleCapabilities(req.user, {
    accessScope: req?.accessScope || '',
    ipAddress: req?.ip || ''
  });
  if (!capabilities.canDragCreateSessions) {
    const error = new Error('You do not have permission to edit sessions from Master Schedule.');
    error.statusCode = 403;
    throw error;
  }
  return capabilities;
}

async function loadClassSessionContext(req, { classId, sessionId, sessionDate }) {
  const accessContext = schoolDataService.buildRouteAccessContext(req);
  const classData = await schoolDataService.getDataById('classes', classId, req.user, accessContext);
  if (!classData) throw new Error('Class not found.');
  const sessions = await readScheduleClassSessions(schoolDataService, classData, classId, req.user, accessContext);
  const { index, session } = findSessionInList(sessions, sessionId, sessionDate);
  if (index < 0 || !session) throw new Error('Session not found.');
  assertSessionScope(req, classData, session);
  return { accessContext, classData, sessions, sessionIndex: index, session };
}

async function resolveCapacityMode(classData, session, reqUser) {
  const students = await schoolDataService.fetchAllData('students', {}, reqUser).catch(() => []);
  const studentToPersonMap = new Map(
    (Array.isArray(students) ? students : [])
      .map((row) => [toPublicId(row?.id), toPublicId(row?.personId)])
      .filter(([studentId, personId]) => Boolean(studentId && personId))
  );
  let enrollmentPeriods = null;
  if (classSessionCapacityService.getClassRegistrationModeKey(classData) === 'rolling') {
    enrollmentPeriods = await schoolDataService.getClassEnrollmentPeriodsByClassId(classData.id, reqUser);
  }
  const context = await classSessionCapacityService.resolveSessionOneOnOneContext({
    classData,
    session,
    reqUser,
    activeOrgId: String(classData?.orgId || reqUser?.activeOrgId || '').trim(),
    studentToPersonMap,
    enrollmentPeriods
  });
  return context?.capacityMode || 'group';
}

async function assertSessionWithinWindows(classData, session, reqUser) {
  const mode = String(classData?.registrationMode || 'term_based').trim().toLowerCase();
  if (mode === 'rolling') {
    rollingEnrollmentSessionAlignmentService.assertRollingSessionsWithinCycleWindowOrThrow({
      registrationMode: classData?.registrationMode || 'term_based',
      cycleStartDate: classData?.cycleStartDate || '',
      cycleEndDate: classData?.cycleEndDate || '',
      sessions: [session]
    });
  }
}

async function persistClassSessions(classId, sessions, reqUser) {
  const savedSessions = await schoolDataService.saveClassSessions(classId, sessions, reqUser);
  await schoolIndexService.rebuildIndexesForClass(classId);
  return Array.isArray(savedSessions) ? savedSessions : sessions;
}

function applyScheduleFields(session, { date, startTime, endTime }) {
  const nextDate = normalizeDateOnly(date);
  const nextStart = normalizeClockTime(startTime);
  const nextEnd = normalizeClockTime(endTime);
  if (!nextDate) throw new Error('Session date is required.');
  if (!nextStart || !nextEnd || nextStart >= nextEnd) {
    throw new Error('Session start time must be before end time.');
  }
  session.date = nextDate;
  session.startTime = nextStart;
  session.endTime = nextEnd;
  session.durationHours = calculateSessionDurationHours(nextStart, nextEnd, session.durationHours);
  return true;
}

async function detectAndMaybeBlockConflicts({
  classData,
  sessions,
  sessionId,
  session,
  reqUser,
  forceConflicts
}) {
  const { detectSessionConflicts } = require('./sessionConflictDetectionService');
  const conflicts = await detectSessionConflicts({
    classId: classData.id,
    sessions,
    activeOrgId: classData?.orgId || reqUser?.activeOrgId || '',
    reqUser,
    fallbackTeacherId: String(session?.delivery?.deliveredBy || '').trim(),
    includeExternalScheduleConflicts: true,
    externalFocusSessionIds: [sessionId]
  });
  if (!Array.isArray(conflicts) || !conflicts.length || forceConflicts === true) {
    return { conflicts: Array.isArray(conflicts) ? conflicts : [] };
  }
  throw buildScheduleConflictError(
    conflicts,
    'Schedule conflicts were detected for the updated session date, time, or teacher.',
    session?.date
  );
}

function buildScheduleConflictError(conflicts = [], message = 'Schedule conflicts were detected.', fallbackDate = '') {
  const error = new Error(message);
  error.statusCode = 409;
  error.code = 'SESSION_METADATA_CONFLICTS';
  error.data = {
    requiresConfirmation: true,
    conflicts: (Array.isArray(conflicts) ? conflicts : []).slice(0, 12).map((row) => ({
      date: row?.date || fallbackDate,
      teacherName: row?.teacherName || '',
      conflictClass: row?.conflictClass || 'schedule conflict',
      existTime: row?.existTime || ''
    }))
  };
  return error;
}

function isMakeUpRequiredSessionByMap(statusMap, session = {}) {
  return sessionStatusPolicyService.isMakeUpRequiredByMap(statusMap, {
    status: session?.status,
    notes: session?.notes
  });
}

async function updateClassSessionSchedule(input = {}, req = {}) {
  await assertScheduleMutationAccess(req);
  const classId = toPublicId(input.classId);
  const sessionId = toPublicId(input.sessionId);
  const sessionDate = sessionNavigationService.normalizeSessionDate(input.sessionDate || input.date || '');
  if (!classId || !sessionId) throw new Error('classId and sessionId are required.');

  const { classData, sessions, sessionIndex, session } = await loadClassSessionContext(req, {
    classId,
    sessionId,
    sessionDate
  });
  const nextDate = normalizeDateOnly(input.date !== undefined ? input.date : session.date);
  const nextStart = normalizeClockTime(input.startTime !== undefined ? input.startTime : session.startTime);
  let nextEnd = normalizeClockTime(input.endTime !== undefined ? input.endTime : session.endTime);
  if (!nextEnd && input.durationHours !== undefined) {
    const durationHours = Number(input.durationHours);
    if (Number.isFinite(durationHours) && durationHours > 0 && nextStart) {
      const startParts = nextStart.split(':').map(Number);
      const totalMinutes = (startParts[0] * 60) + startParts[1] + Math.round(durationHours * 60);
      const endH = Math.floor(totalMinutes / 60) % 24;
      const endM = totalMinutes % 60;
      nextEnd = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
    }
  }

  await sessionManagementService.assertSessionScheduleUpdateAllowed({
    classId,
    sessionId,
    session,
    classData,
    allSessions: sessions,
    reqUser: req.user,
    source: 'master_schedule',
    proposedChanges: {
      date: nextDate,
      startTime: nextStart,
      endTime: nextEnd
    }
  });

  const workingSession = { ...session };
  applyScheduleFields(workingSession, { date: nextDate, startTime: nextStart, endTime: nextEnd });
  await assertSessionWithinWindows(classData, workingSession, req.user);

  const mergedSessions = sessions.map((row, idx) => (idx === sessionIndex ? workingSession : row));
  await detectAndMaybeBlockConflicts({
    classData,
    sessions: mergedSessions,
    sessionId,
    session: workingSession,
    reqUser: req.user,
    forceConflicts: input.forceConflicts === true
      || String(input.forceConflicts || '').trim().toLowerCase() === 'true'
  });

  workingSession.audit = {
    ...(workingSession.audit || {}),
    lastUpdateUser: toPublicId(req.user?.id || req.user?.username || ''),
    lastUpdateDateTime: new Date().toISOString()
  };
  sessions[sessionIndex] = workingSession;
  const savedSessions = await persistClassSessions(classId, sessions, req.user);
  const persistedSession = savedSessions[sessionIndex] || workingSession;
  return { classId, sessionId, session: persistedSession };
}

async function bulkUpdateClassSessionSchedule(input = {}, req = {}) {
  await assertScheduleMutationAccess(req);
  const classId = toPublicId(input.classId);
  const updates = Array.isArray(input.updates) ? input.updates : [];
  const forceConflicts = input.forceConflicts === true
    || String(input.forceConflicts || '').trim().toLowerCase() === 'true';
  if (!classId) throw new Error('classId is required.');
  if (!updates.length) throw new Error('At least one session update is required.');
  if (updates.length > 120) throw new Error('Too many sessions in one bulk update.');

  const accessContext = schoolDataService.buildRouteAccessContext(req);
  const classData = await schoolDataService.getDataById('classes', classId, req.user, accessContext);
  if (!classData) throw new Error('Class not found.');
  const sessions = await readScheduleClassSessions(schoolDataService, classData, classId, req.user, accessContext);
  const updatedSessionIds = [];

  for (const row of updates) {
    const sessionId = toPublicId(row?.sessionId);
    const sessionDate = sessionNavigationService.normalizeSessionDate(row?.sessionDate || row?.date || '');
    if (!sessionId) throw new Error('Each update requires sessionId.');
    const { index, session } = findSessionInList(sessions, sessionId, sessionDate);
    if (index < 0 || !session) throw new Error('Session not found.');
    assertSessionScope(req, classData, session);

    const nextDate = normalizeDateOnly(row.date !== undefined ? row.date : session.date);
    const nextStart = normalizeClockTime(row.startTime !== undefined ? row.startTime : session.startTime);
    let nextEnd = normalizeClockTime(row.endTime !== undefined ? row.endTime : session.endTime);
    if (!nextEnd && row.durationHours !== undefined) {
      const durationHours = Number(row.durationHours);
      if (Number.isFinite(durationHours) && durationHours > 0 && nextStart) {
        const startParts = nextStart.split(':').map(Number);
        const totalMinutes = (startParts[0] * 60) + startParts[1] + Math.round(durationHours * 60);
        const endH = Math.floor(totalMinutes / 60) % 24;
        const endM = totalMinutes % 60;
        nextEnd = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
      }
    }

    await sessionManagementService.assertSessionScheduleUpdateAllowed({
      classId,
      sessionId,
      session,
      classData,
      allSessions: sessions,
      reqUser: req.user,
      source: 'master_schedule',
      proposedChanges: {
        date: nextDate,
        startTime: nextStart,
        endTime: nextEnd
      }
    });

    const workingSession = { ...session };
    applyScheduleFields(workingSession, { date: nextDate, startTime: nextStart, endTime: nextEnd });
    await assertSessionWithinWindows(classData, workingSession, req.user);
    workingSession.audit = {
      ...(workingSession.audit || {}),
      lastUpdateUser: toPublicId(req.user?.id || req.user?.username || ''),
      lastUpdateDateTime: new Date().toISOString()
    };
    sessions[index] = workingSession;
    updatedSessionIds.push(sessionId);
  }

  const { detectSessionConflicts } = require('./sessionConflictDetectionService');
  const conflicts = await detectSessionConflicts({
    classId,
    sessions,
    activeOrgId: classData?.orgId || req.user?.activeOrgId || '',
    reqUser: req.user,
    fallbackTeacherId: '',
    includeExternalScheduleConflicts: true,
    externalFocusSessionIds: updatedSessionIds
  });
  if (Array.isArray(conflicts) && conflicts.length && forceConflicts !== true) {
    throw buildScheduleConflictError(
      conflicts,
      'Schedule conflicts were detected for one or more updated sessions.'
    );
  }

  const savedSessions = await persistClassSessions(classId, sessions, req.user);
  const updatedSessions = updatedSessionIds.map((sessionId) => {
    const persisted = findSessionInList(savedSessions, sessionId).session;
    return persisted || findSessionInList(sessions, sessionId).session;
  }).filter(Boolean);
  return {
    classId,
    updatedCount: updatedSessions.length,
    sessions: updatedSessions
  };
}

async function updateClassSessionStatus(input = {}, req = {}) {
  await assertScheduleMutationAccess(req);
  const classId = toPublicId(input.classId);
  const sessionId = toPublicId(input.sessionId);
  const sessionDate = sessionNavigationService.normalizeSessionDate(input.sessionDate || input.date || '');
  const status = sessionStatusPolicyService.normalizeStatusCode(input.status);
  if (!classId || !sessionId || !status) throw new Error('classId, sessionId, and status are required.');

  const { classData, sessions, sessionIndex, session } = await loadClassSessionContext(req, {
    classId,
    sessionId,
    sessionDate
  });
  await sessionManagementService.assertSessionOperationAllowed({
    classId,
    sessionId,
    session,
    classData,
    allSessions: sessions,
    reqUser: req.user,
    source: 'master_schedule',
    operation: sessionManagementService.SESSION_OPERATIONS.CHANGE_STATUS,
    proposedChanges: { status }
  });

  const statusMap = await sessionStatusPolicyService.getStatusMap(classData?.orgId || req.user?.activeOrgId || '', {
    includeInactive: true
  });
  if (!statusMap.has(status)) throw new Error('Invalid session status.');

  const targetDefinition = statusMap.get(status);
  if (targetDefinition?.makeUpRequired === true || targetDefinition?.mergedSessionRequired === true) {
    const error = new Error('This session status must be changed in Manage Session.');
    error.statusCode = 400;
    error.code = 'MANAGE_SESSION_REQUIRED';
    throw error;
  }

  const capacityMode = await resolveCapacityMode(classData, session, req.user);
  sessionStatusPolicyService.assertStatusSelectableByAccess(status, statusMap, {
    allowAdminStatuses: await schoolAdminAccessService.canSelectAdminSessionStatuses(req.user),
    capacityMode
  });

  const currentMakeup = isMakeUpRequiredSessionByMap(statusMap, session);
  const nextMakeup = isMakeUpRequiredSessionByMap(statusMap, { ...session, status });
  if (currentMakeup && !nextMakeup) {
    const linked = sessions.filter((row, idx) => idx !== sessionIndex
      && row?.makeup?.isMakeup === true
      && idsEqual(row?.makeup?.originalClassId, classId)
      && idsEqual(row?.makeup?.originalSessionId, sessionId));
    if (linked.length) {
      throw new Error('Remove linked make-up sessions in Manage Session before changing this status.');
    }
  }

  if (targetDefinition?.mergedSessionRequired === true) {
    const error = new Error('This session status must be changed in Manage Session.');
    error.statusCode = 400;
    error.code = 'MANAGE_SESSION_REQUIRED';
    throw error;
  }

  const workingSession = { ...session, status };
  workingSession.audit = {
    ...(workingSession.audit || {}),
    lastUpdateUser: toPublicId(req.user?.id || req.user?.username || ''),
    lastUpdateDateTime: new Date().toISOString()
  };
  sessions[sessionIndex] = workingSession;
  const savedSessions = await persistClassSessions(classId, sessions, req.user);
  return { classId, sessionId, session: savedSessions[sessionIndex] || workingSession };
}

async function assertWorkSessionScheduleMutationAccess(req) {
  await assertScheduleMutationAccess(req);
  if (!activityWorkSessionService.canManageAllActivityWorkSessions(req.user, OPERATIONS.UPDATE)) {
    const error = new Error('You do not have permission to update work sessions from Master Schedule.');
    error.statusCode = 403;
    throw error;
  }
}

async function loadMutableWorkSessionContext(activityId, entryId, req, { mutation = true } = {}) {
  const accessContext = schoolDataService.buildRouteAccessContext(req);
  const context = await activityWorkSessionService.getWorkSessionContext(
    activityId,
    entryId,
    req.user,
    accessContext,
    { mutation: mutation === true }
  );
  return { accessContext, context };
}

function resolveWorkSessionAccessBundle(context = {}) {
  return context.accessBundle || context.access || {};
}

async function persistWorkSessionContextEntries(context, entries, reqUser) {
  const { activity, snapshot } = context;
  const savedActivity = await activityService.saveActivity({
    ...activity,
    entries,
    attendees: activityService.flattenActivityAssignees(entries)
  }, reqUser, {
    backendMode: snapshot.backendMode,
    expectedCurrentFields: {
      entries: snapshot.persistedEntries,
      orgId: activity.orgId,
      status: activity.status,
      audit: snapshot.current.audit,
      updatedAt: snapshot.current.updatedAt,
      locked: snapshot.current.locked
    }
  });
  return savedActivity;
}

function resolveAssigneeEndTime(startTime, endTime, durationHours) {
  const start = normalizeClockTime(startTime);
  let end = normalizeClockTime(endTime);
  if (!end && start) {
    const hours = Number(durationHours);
    if (Number.isFinite(hours) && hours > 0) {
      end = normalizeClockTime(scheduleUtils.addDurationToTime(start, hours));
    }
  }
  return { startTime: start, endTime: end };
}

async function fetchWorkSessionEventsForPerson({
  orgId,
  personId,
  startDate,
  endDate,
  reqUser,
  accessContext
} = {}) {
  const pid = toPublicId(personId);
  if (!pid || !startDate || !endDate) return [];
  return activityService.getScheduleEventsForPerson({
    orgId: orgId || reqUser?.activeOrgId || '',
    personId: pid,
    startDate,
    endDate,
    reqUser,
    accessContext,
    includeDraftEntries: true
  });
}

function applyEntryAfterLastAssigneeRemoval(entries, entryIndex, entry, nextAssignees) {
  const next = entries.slice();
  if (!nextAssignees.length && !entryIsTimesheetLocked(entry)) {
    next.splice(entryIndex, 1);
    return { entries: next, entryRemoved: true };
  }
  next[entryIndex] = { ...entry, assignees: nextAssignees };
  return { entries: next, entryRemoved: false };
}

function resolveTargetEntryIdForPerson(entries, targetDate, personId) {
  const dateToken = normalizeDateOnly(targetDate);
  const row = (Array.isArray(entries) ? entries : []).find((entry) => (
    normalizeDateOnly(entry?.date) === dateToken
    && (Array.isArray(entry.assignees) ? entry.assignees : []).some((assignee) => idsEqual(assignee.personId, personId))
  ));
  return row ? toPublicId(row.entryId) : '';
}

function scheduleDateSpan(startA, startB) {
  const a = normalizeDateOnly(startA);
  const b = normalizeDateOnly(startB);
  if (!a) return { startDate: b, endDate: b };
  if (!b) return { startDate: a, endDate: a };
  return a <= b ? { startDate: a, endDate: b } : { startDate: b, endDate: a };
}

async function relocateOrUpdateWorkSessionAssigneeFromSchedule(input = {}, req = {}) {
  await assertWorkSessionScheduleMutationAccess(req);
  const activityId = toPublicId(input.activityId);
  const entryId = toPublicId(input.entryId);
  const personId = toPublicId(input.personId);
  if (!activityId || !entryId || !personId) {
    throw new Error('activityId, entryId, and personId are required.');
  }
  const targetDate = normalizeDateOnly(input.date);
  const { startTime, endTime } = resolveAssigneeEndTime(input.startTime, input.endTime, input.durationHours);
  if (!targetDate || !startTime || !endTime || startTime >= endTime) {
    throw new Error('date, startTime, and endTime are required.');
  }
  const forceConflicts = workSessionScheduleConflictService.parseForceConflicts(input.forceConflicts);
  const { accessContext, context } = await loadMutableWorkSessionContext(activityId, entryId, req);
  const { activity, entry: sourceEntry } = context;
  const accessBundle = resolveWorkSessionAccessBundle(context);
  const priorEntries = activityService.getActivityEntries(activity);
  const sourceIndex = priorEntries.findIndex((row) => idsEqual(row?.entryId, sourceEntry.entryId));
  if (sourceIndex < 0) throw new Error('Work session entry not found.');
  const assigneeRow = (Array.isArray(sourceEntry.assignees) ? sourceEntry.assignees : [])
    .find((row) => idsEqual(row?.personId, personId));
  if (!assigneeRow) throw new Error('Assignee not found on this work session.');

  const sourceDate = normalizeDateOnly(sourceEntry.date);
  const sourceEntryId = toPublicId(sourceEntry.entryId);
  const orgId = activity.orgId || req.user?.activeOrgId || '';
  let targetEntryId = sourceEntryId;
  let sourceEntryRemoved = false;

  if (sourceDate === targetDate) {
    const entryStart = scheduleUtils.normalizeClockTime(sourceEntry.startTime) || normalizeClockTime(sourceEntry.startTime);
    const entryEnd = scheduleUtils.normalizeClockTime(sourceEntry.endTime) || normalizeClockTime(sourceEntry.endTime);
    const extended = scheduleUtils.extendEntryTimes(entryStart, entryEnd, startTime, endTime);
    if (!extended.valid) throw new Error('Work session end time must be after start time.');
    const assigneePaidHours = calculateSessionDurationHours(startTime, endTime, input.durationHours);
    const nextAssigneesForSave = sourceEntry.assignees.map((row) => (
      idsEqual(row.personId, personId)
        ? {
          ...row,
          startTime,
          endTime,
          ...(assigneePaidHours > 0 ? { paidHours: assigneePaidHours } : {})
        }
        : row
    ));
    await activityWorkSessionService.saveWorkSessionMetadata({
      activityId,
      entryId,
      reqUser: req.user,
      accessContext,
      compact: true,
      input: {
        date: targetDate,
        startTime: extended.startTime,
        endTime: extended.endTime,
        priorSessionStartTime: entryStart,
        assignees: nextAssigneesForSave,
        forceConflicts
      }
    });
  } else {
    const personName = String(assigneeRow.personName || assigneeRow.name || personId).trim();
    const assigneeTemplate = {
      ...assigneeRow,
      personId,
      personName,
      startTime,
      endTime
    };
    let workingEntries = priorEntries.slice();
    const sourceAssigneesAfterRemove = (sourceEntry.assignees || []).filter((row) => !idsEqual(row.personId, personId));
    workSessionAccessService.assertAssigneeRosterChanges({
      priorEntryAssignees: sourceEntry.assignees,
      nextAssigneePersonIds: sourceAssigneesAfterRemove.map((row) => row.personId),
      createCapabilities: accessBundle.create,
      deleteCapabilities: accessBundle.delete
    });
    const sourcePruned = applyEntryAfterLastAssigneeRemoval(
      workingEntries,
      sourceIndex,
      sourceEntry,
      sourceAssigneesAfterRemove
    );
    workingEntries = sourcePruned.entries;
    sourceEntryRemoved = sourcePruned.entryRemoved;
    const plan = scheduleUtils.planPersonAssigneeToActivitySchedule(workingEntries, {
      personId,
      personName,
      targetDates: [{ date: targetDate, startTime, endTime }],
      assignee: assigneeTemplate,
      reqStartTime: startTime,
      reqEndTime: endTime,
      allowedStatuses: new Set(['posted', 'draft']),
      isEntryLocked: entryIsTimesheetLocked,
      canAssignPerson: (entryRow, _entryIndex, pid) => activityService.isPersonEligibleForEntry(activity, entryRow, pid)
    });
    if (!plan.summary.included) {
      throw new Error('Unable to schedule this assignee on the selected date.');
    }
    await assertPlanConflicts({
      activity,
      entries: workingEntries,
      patches: plan.patches,
      creates: plan.creates,
      forceConflicts,
      reqUser: req.user,
      orgId,
      accessContext
    });
    const nextEntries = applyPlanToEntries(activity.id, workingEntries, plan);
    await persistWorkSessionContextEntries(context, nextEntries, req.user);
    targetEntryId = resolveTargetEntryIdForPerson(nextEntries, targetDate, personId) || targetEntryId;
  }

  const { startDate: eventStart, endDate: eventEnd } = scheduleDateSpan(sourceDate, targetDate);
  const events = await fetchWorkSessionEventsForPerson({
    orgId,
    personId,
    startDate: eventStart,
    endDate: eventEnd,
    reqUser: req.user,
    accessContext
  });
  return {
    activityId,
    entryId: targetEntryId || entryId,
    personId,
    date: targetDate,
    startTime,
    endTime,
    sourceDate,
    sourceEntryId,
    targetEntryId: targetEntryId || entryId,
    sourceEntryRemoved,
    removedEntryIds: sourceEntryRemoved ? [sourceEntryId] : [],
    events
  };
}

async function removeWorkSessionAssigneeFromSchedule(input = {}, req = {}) {
  await assertWorkSessionScheduleMutationAccess(req);
  const activityId = toPublicId(input.activityId);
  const entryId = toPublicId(input.entryId);
  const personId = toPublicId(input.personId);
  if (!activityId || !entryId || !personId) {
    throw new Error('activityId, entryId, and personId are required.');
  }
  const { context } = await loadMutableWorkSessionContext(activityId, entryId, req);
  const { activity, entry } = context;
  const accessBundle = resolveWorkSessionAccessBundle(context);
  const priorEntries = activityService.getActivityEntries(activity);
  const entryIndex = priorEntries.findIndex((row) => idsEqual(row?.entryId, entry.entryId));
  if (entryIndex < 0) throw new Error('Work session entry not found.');
  const nextAssignees = (entry.assignees || []).filter((row) => !idsEqual(row.personId, personId));
  if (nextAssignees.length === (entry.assignees || []).length) {
    throw new Error('Assignee not found on this work session.');
  }
  workSessionAccessService.assertAssigneeRosterChanges({
    priorEntryAssignees: entry.assignees,
    nextAssigneePersonIds: nextAssignees.map((row) => row.personId),
    createCapabilities: accessBundle.create,
    deleteCapabilities: accessBundle.delete
  });
  const pruned = applyEntryAfterLastAssigneeRemoval(priorEntries, entryIndex, entry, nextAssignees);
  await persistWorkSessionContextEntries(context, pruned.entries, req.user);
  return {
    activityId,
    entryId,
    personId,
    removed: true,
    entryRemoved: pruned.entryRemoved,
    removedEntryIds: pruned.entryRemoved ? [entryId] : []
  };
}

async function bulkUpdateWorkSessionAssigneeTimingFromSchedule(input = {}, req = {}) {
  await assertWorkSessionScheduleMutationAccess(req);
  const activityId = toPublicId(input.activityId);
  const updates = Array.isArray(input.updates) ? input.updates : [];
  if (!activityId) throw new Error('activityId is required.');
  if (!updates.length) throw new Error('updates are required.');
  const forceConflicts = workSessionScheduleConflictService.parseForceConflicts(input.forceConflicts);
  const firstEntryId = toPublicId(updates[0]?.entryId);
  const { accessContext, context } = await loadMutableWorkSessionContext(activityId, firstEntryId, req);
  const { activity } = context;
  const priorEntries = activityService.getActivityEntries(activity);
  let workingEntries = priorEntries.slice();
  const orgId = activity.orgId || req.user?.activeOrgId || '';
  const touchedEntries = [];
  updates.forEach((row) => {
    const entryIdToken = toPublicId(row?.entryId);
    const personId = toPublicId(row?.personId);
    const date = normalizeDateOnly(row?.date);
    const { startTime, endTime } = resolveAssigneeEndTime(row?.startTime, row?.endTime, row?.durationHours);
    if (!entryIdToken || !personId || !date || !startTime || !endTime) {
      throw new Error('Each update requires entryId, personId, date, startTime, and endTime.');
    }
    const entryIndex = workingEntries.findIndex((item) => idsEqual(item?.entryId, entryIdToken));
    if (entryIndex < 0) throw new Error('Work session entry not found.');
    const entry = workingEntries[entryIndex];
    const priorEntry = priorEntries[entryIndex];
    if (normalizeDateOnly(entry.date) !== date) {
      throw new Error('Bulk work session edits cannot change dates.');
    }
    const entryStart = scheduleUtils.normalizeClockTime(entry.startTime) || normalizeClockTime(entry.startTime);
    const entryEnd = scheduleUtils.normalizeClockTime(entry.endTime) || normalizeClockTime(entry.endTime);
    const extended = scheduleUtils.extendEntryTimes(entryStart, entryEnd, startTime, endTime);
    if (!extended.valid) throw new Error('Work session end time must be after start time.');
    const assigneePaidHours = calculateSessionDurationHours(startTime, endTime, row?.durationHours);
    const nextAssignees = (entry.assignees || []).map((assignee) => (
      idsEqual(assignee.personId, personId)
        ? {
          ...assignee,
          startTime,
          endTime,
          ...(assigneePaidHours > 0 ? { paidHours: assigneePaidHours } : {})
        }
        : assignee
    ));
    if (!(nextAssignees.some((assignee) => idsEqual(assignee.personId, personId)))) {
      throw new Error('Assignee not found on work session entry.');
    }
    const nextEntry = {
      ...entry,
      startTime: extended.startTime,
      endTime: extended.endTime,
      durationHours: extended.durationHours,
      assignees: nextAssignees
    };
    workingEntries[entryIndex] = nextEntry;
    touchedEntries.push({ priorEntry, nextEntry });
  });

  await Promise.all(touchedEntries.map(({ priorEntry, nextEntry }) => workSessionScheduleConflictService.assertNoAssigneeScheduleConflicts({
    orgId,
    activityId,
    entryId: nextEntry.entryId,
    date: nextEntry.date,
    startTime: nextEntry.startTime,
    endTime: nextEntry.endTime,
    assignees: nextEntry.assignees,
    reqUser: req.user,
    priorEntry,
    status: nextEntry.status,
    forceConflicts
  })));
  await persistWorkSessionContextEntries(context, workingEntries, req.user);
  const personIds = [...new Set(updates.map((row) => toPublicId(row?.personId)).filter(Boolean))];
  const dates = updates.map((row) => normalizeDateOnly(row?.date)).filter(Boolean).sort();
  const eventsByPerson = {};
  await Promise.all(personIds.map(async (pid) => {
    eventsByPerson[pid] = await fetchWorkSessionEventsForPerson({
      orgId,
      personId: pid,
      startDate: dates[0],
      endDate: dates[dates.length - 1],
      reqUser: req.user,
      accessContext
    });
  }));
  return { activityId, updated: updates.length, eventsByPerson };
}

async function updateWorkSessionFromSchedule(input = {}, req = {}) {
  await assertWorkSessionScheduleMutationAccess(req);

  const activityId = toPublicId(input.activityId);
  const entryId = toPublicId(input.entryId);
  const personId = toPublicId(input.personId);
  if (!activityId || !entryId || !personId) {
    throw new Error('activityId, entryId, and personId are required.');
  }

  const accessContext = schoolDataService.buildRouteAccessContext(req);
  const hasScheduleFields = input.date !== undefined || input.startTime !== undefined || input.endTime !== undefined;
  if (hasScheduleFields) {
    return relocateOrUpdateWorkSessionAssigneeFromSchedule(input, req);
  }

  const completionStatus = String(input.completionStatus || '').trim().toLowerCase();
  const assigneeStatus = String(input.status || input.assigneeStatus || '').trim().toLowerCase();
  if (completionStatus === 'completed') {
    await activityWorkSessionService.completeAssignee({
      activityId,
      entryId,
      personId,
      reqUser: req.user,
      input: { personId },
      accessContext
    });
  } else if (completionStatus === 'pending') {
    await activityWorkSessionService.resetAssigneeCompletion({
      activityId,
      entryId,
      personId,
      reqUser: req.user,
      input: { personId },
      accessContext
    });
  } else if (assigneeStatus) {
    await activityWorkSessionService.saveAssigneeRow({
      activityId,
      entryId,
      personId,
      reqUser: req.user,
      input: { personId, status: assigneeStatus },
      accessContext
    });
  }

  const context = await activityWorkSessionService.getWorkSessionContext(activityId, entryId, req.user, accessContext);
  return {
    activityId,
    entryId,
    personId,
    entry: context?.entry || null
  };
}

module.exports = {
  updateClassSessionSchedule,
  bulkUpdateClassSessionSchedule,
  updateClassSessionStatus,
  updateWorkSessionFromSchedule,
  relocateOrUpdateWorkSessionAssigneeFromSchedule,
  removeWorkSessionAssigneeFromSchedule,
  bulkUpdateWorkSessionAssigneeTimingFromSchedule,
  isScheduledEditableSession,
  isSessionAdministrativelyLocked
};
