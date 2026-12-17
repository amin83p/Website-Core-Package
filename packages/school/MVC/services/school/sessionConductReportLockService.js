'use strict';

const schoolDataService = require('./schoolDataService');
const sessionConductService = require('./sessionConductService');
const schoolAdminAccessService = require('./schoolAdminAccessService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const adminAuthorityService = requireCoreModule('MVC/services/adminAuthorityService');
const effectiveAccessResolverService = requireCoreModule('MVC/services/security/effectiveAccessResolverService');
const accessService = requireCoreModule('MVC/services/security/accessControl');
const { SECTIONS, OPERATIONS } = require('../../../config/accessConstants');

const CONDUCT_LOCK_FIELDS = Object.freeze([
  'conductLockedByReportAt',
  'conductLockedByReportInstanceId'
]);

function personKey(value) {
  return String(toPublicId(value) || value || '').trim();
}

function instanceLinksConductForLock(assignment = {}, instance = {}) {
  if (!sessionConductService.assignmentTargetsSession(assignment, instance)) return false;
  return sessionConductService.assignmentRequiresConductBeforeFill(assignment, instance);
}

function isRosterConductLockedByReport(row = {}) {
  return Boolean(String(row?.conductLockedByReportAt || '').trim());
}

function isReportInstanceStatusConductLocking(status = '') {
  const st = String(status || '').trim().toLowerCase();
  return st === 'submitted' || st === 'locked';
}

function instanceMatchesSessionFilter(instance = {}, assignment = {}, sessionId = '') {
  const cleanSessionId = String(sessionId || '').trim();
  if (!cleanSessionId) return true;
  const instanceSessionId = sessionConductService.resolveSessionIdFromAssignmentContext(assignment, instance);
  return idsEqual(instanceSessionId, cleanSessionId);
}

function buildStudentIdToPersonIdMap(students = []) {
  return new Map(
    (Array.isArray(students) ? students : [])
      .map((row) => [toPublicId(row?.id), personKey(row?.personId)])
      .filter(([studentId, personId]) => Boolean(studentId && personId))
  );
}

async function resolvePersonIdForInstanceStudentWithMap(studentId = '', {
  reqUser = null,
  studentIdToPersonId = null
} = {}) {
  const token = personKey(studentId);
  if (!token) return '';
  if (studentIdToPersonId instanceof Map) {
    const mapped = personKey(studentIdToPersonId.get(token));
    if (mapped) return mapped;
  }
  return resolvePersonIdForInstanceStudent(studentId, reqUser);
}

async function buildSubmittedConductLockPersonIdSet({
  classId = '',
  sessionId = '',
  reqUser = null,
  prefetchedInstances = null,
  prefetchedAssignments = null,
  prefetchedStudents = null
} = {}) {
  const cleanClassId = toPublicId(classId);
  const cleanSessionId = String(sessionId || '').trim();
  if (!cleanClassId || !cleanSessionId) return new Set();

  let instances = Array.isArray(prefetchedInstances) ? prefetchedInstances : null;
  let assignments = prefetchedAssignments;
  if (!instances || !assignments) {
    const [fetchedInstances, fetchedAssignments] = await Promise.all([
      instances ? Promise.resolve(instances) : schoolDataService.fetchData('reportInstances', {
        classId__eq: cleanClassId,
        sessionId__eq: cleanSessionId,
        page: 1,
        limit: 10000
      }, reqUser),
      assignments ? Promise.resolve(assignments) : schoolDataService.fetchData('reportAssignments', {
        classId__eq: cleanClassId,
        page: 1,
        limit: 10000
      }, reqUser)
    ]);
    instances = fetchedInstances;
    assignments = fetchedAssignments;
  }
  const assignmentRows = Array.isArray(assignments)
    ? assignments
    : (assignments instanceof Map ? [...assignments.values()] : []);
  const assignmentMap = assignments instanceof Map
    ? assignments
    : new Map(
      assignmentRows
        .map((row) => [toPublicId(row?.id), row])
        .filter(([id]) => Boolean(id))
    );
  const studentIdToPersonId = buildStudentIdToPersonIdMap(prefetchedStudents);
  const lockedPersonIds = new Set();
  for (const instance of Array.isArray(instances) ? instances : []) {
    if (!isReportInstanceStatusConductLocking(instance?.status)) continue;
    const assignment = assignmentMap.get(toPublicId(instance?.assignmentId));
    if (!assignment || !instanceLinksConductForLock(assignment, instance)) continue;
    if (!instanceMatchesSessionFilter(instance, assignment, cleanSessionId)) continue;
    // eslint-disable-next-line no-await-in-loop
    const personId = await resolvePersonIdForInstanceStudentWithMap(instance?.studentId, {
      reqUser,
      studentIdToPersonId
    });
    if (personId) lockedPersonIds.add(personKey(personId));
  }
  return lockedPersonIds;
}

async function fetchReportInstancesByIds(instanceIds = [], reqUser = null) {
  const ids = [...new Set(
    (Array.isArray(instanceIds) ? instanceIds : [])
      .map((id) => toPublicId(id))
      .filter(Boolean)
  )];
  if (!ids.length) return [];
  const rows = await schoolDataService.fetchData('reportInstances', {
    id__in: ids.join(','),
    page: 1,
    limit: Math.max(ids.length, 50)
  }, reqUser).catch(() => []);
  return Array.isArray(rows) ? rows : [];
}

async function buildEffectiveConductLockPersonIdSet({
  classId = '',
  sessionId = '',
  session = null,
  reqUser = null,
  prefetchedInstances = null,
  prefetchedAssignments = null,
  prefetchedStudents = null
} = {}) {
  const lockSet = await buildSubmittedConductLockPersonIdSet({
    classId,
    sessionId,
    reqUser,
    prefetchedInstances,
    prefetchedAssignments,
    prefetchedStudents
  });
  const roster = Array.isArray(session?.roster) ? session.roster : [];
  const pendingInstanceIds = [];
  roster.forEach((row) => {
    if (!isRosterConductLockedByReport(row)) return;
    const pid = personKey(row?.personId);
    if (!pid || lockSet.has(pid)) return;
    const instanceId = personKey(row?.conductLockedByReportInstanceId);
    if (instanceId) pendingInstanceIds.push(instanceId);
  });
  if (!pendingInstanceIds.length) return lockSet;

  const instanceRows = await fetchReportInstancesByIds(pendingInstanceIds, reqUser);
  const instanceById = new Map(
    instanceRows.map((row) => [toPublicId(row?.id), row]).filter(([id]) => Boolean(id))
  );
  roster.forEach((row) => {
    if (!isRosterConductLockedByReport(row)) return;
    const pid = personKey(row?.personId);
    if (!pid || lockSet.has(pid)) return;
    const instanceId = personKey(row?.conductLockedByReportInstanceId);
    if (!instanceId) return;
    const instance = instanceById.get(instanceId);
    if (instance && isReportInstanceStatusConductLocking(instance.status)) {
      lockSet.add(pid);
    }
  });
  return lockSet;
}

async function reconcileStaleConductLockFieldsOnSession({
  classId = '',
  sessionId = '',
  session = null,
  reqUser = null,
  effectiveLockSet = null
} = {}) {
  const cleanClassId = toPublicId(classId);
  const cleanSessionId = String(sessionId || '').trim();
  const roster = Array.isArray(session?.roster) ? session.roster : [];
  if (!cleanClassId || !cleanSessionId || !roster.length) return { changed: false };

  const lockSet = effectiveLockSet instanceof Set
    ? effectiveLockSet
    : await buildEffectiveConductLockPersonIdSet({ classId: cleanClassId, sessionId: cleanSessionId, session, reqUser });

  let dirty = false;
  const nextRoster = roster.map((row) => {
    if (!isRosterConductLockedByReport(row)) return row;
    const pid = personKey(row?.personId);
    if (lockSet.has(pid)) return row;
    dirty = true;
    return clearLockFieldsFromRosterRow(row);
  });
  if (!dirty) return { changed: false };

  const sessions = await schoolDataService.getClassSessions(cleanClassId, reqUser);
  const sessionIndex = (Array.isArray(sessions) ? sessions : []).findIndex((row) => (
    idsEqual(row?.sessionId || row?.id, cleanSessionId)
  ));
  if (sessionIndex < 0) return { changed: false, reason: 'session_not_found' };

  sessions[sessionIndex] = { ...sessions[sessionIndex], roster: nextRoster };
  await schoolDataService.saveClassSessions(cleanClassId, sessions, reqUser);
  if (session && typeof session === 'object') {
    session.roster = nextRoster;
  }
  return { changed: true };
}

async function isPersonConductLockedForSession({
  personId = '',
  rosterRow = null,
  submittedLockSet = null,
  classId = '',
  sessionId = '',
  session = null,
  reqUser = null
} = {}) {
  const pid = personKey(personId || rosterRow?.personId);
  if (!pid) return false;
  const lockSet = submittedLockSet instanceof Set
    ? submittedLockSet
    : await buildEffectiveConductLockPersonIdSet({
      classId,
      sessionId,
      session,
      reqUser
    });
  return lockSet.has(pid);
}

async function resolvePersonIdForInstanceStudent(studentId = '', reqUser = null) {
  const token = personKey(studentId);
  if (!token) return '';
  try {
    const student = await schoolDataService.getDataById('students', token, reqUser);
    const fromRecord = personKey(student?.personId);
    if (fromRecord) return fromRecord;
  } catch (_) {
    // studentId may already be a person id
  }
  return token;
}

function applyLockFieldsToRosterRow(row = {}, { instanceId = '', lockedAt = '' } = {}) {
  const next = { ...row };
  const at = String(lockedAt || new Date().toISOString()).trim();
  const iid = personKey(instanceId);
  next.conductLockedByReportAt = at;
  next.conductLockedByReportInstanceId = iid;
  return next;
}

function clearLockFieldsFromRosterRow(row = {}) {
  const next = { ...row };
  CONDUCT_LOCK_FIELDS.forEach((key) => {
    if (Object.prototype.hasOwnProperty.call(next, key)) delete next[key];
  });
  return next;
}

async function lockConductForSubmittedReport({
  instance = null,
  assignment = null,
  reqUser = null
} = {}) {
  if (!instance || !assignment) {
    return { applied: false, reason: 'missing_context' };
  }
  if (!instanceLinksConductForLock(assignment, instance)) {
    return { applied: false, reason: 'not_linked' };
  }
  const classId = toPublicId(assignment?.classId || instance?.classId);
  const sessionId = sessionConductService.resolveSessionIdFromAssignmentContext(assignment, instance);
  if (!classId || !sessionId) return { applied: false, reason: 'missing_session' };

  const personId = await resolvePersonIdForInstanceStudent(instance?.studentId, reqUser);
  if (!personId) return { applied: false, reason: 'missing_person' };

  const sessions = await schoolDataService.getClassSessions(classId, reqUser);
  const sessionIndex = (Array.isArray(sessions) ? sessions : []).findIndex((row) => (
    idsEqual(row?.sessionId || row?.id, sessionId)
  ));
  if (sessionIndex < 0) return { applied: false, reason: 'session_not_found' };

  const session = sessions[sessionIndex];
  const roster = Array.isArray(session?.roster) ? session.roster : [];
  let rowIndex = roster.findIndex((row) => idsEqual(row?.personId, personId));
  if (rowIndex < 0) {
    roster.push({ personId });
    rowIndex = roster.length - 1;
  }

  const existing = roster[rowIndex] || {};
  const existingInstanceLock = personKey(existing?.conductLockedByReportInstanceId);
  const targetInstanceId = personKey(instance?.id);
  if (
    isRosterConductLockedByReport(existing)
    && existingInstanceLock
    && targetInstanceId
    && !idsEqual(existingInstanceLock, targetInstanceId)
  ) {
    return { applied: false, reason: 'already_locked_other_instance' };
  }

  const lockedAt = String(instance?.audit?.submittedAt || new Date().toISOString()).trim();
  roster[rowIndex] = applyLockFieldsToRosterRow(existing, {
    instanceId: targetInstanceId,
    lockedAt
  });
  sessions[sessionIndex] = { ...session, roster };
  await schoolDataService.saveClassSessions(classId, sessions, reqUser);
  return { applied: true, classId, sessionId, personId };
}

async function unlockConductForReopenedReport({
  instance = null,
  assignment = null,
  reqUser = null
} = {}) {
  if (!instance || !assignment) return { applied: false, reason: 'missing_context' };
  if (!instanceLinksConductForLock(assignment, instance)) {
    return { applied: false, reason: 'not_linked' };
  }
  const classId = toPublicId(assignment?.classId || instance?.classId);
  const sessionId = sessionConductService.resolveSessionIdFromAssignmentContext(assignment, instance);
  if (!classId || !sessionId) return { applied: false, reason: 'missing_session' };

  const personId = await resolvePersonIdForInstanceStudent(instance?.studentId, reqUser);
  if (!personId) return { applied: false, reason: 'missing_person' };

  const targetInstanceId = personKey(instance?.id);
  const sessions = await schoolDataService.getClassSessions(classId, reqUser);
  const sessionIndex = (Array.isArray(sessions) ? sessions : []).findIndex((row) => (
    idsEqual(row?.sessionId || row?.id, sessionId)
  ));
  if (sessionIndex < 0) return { applied: false, reason: 'session_not_found' };

  const session = sessions[sessionIndex];
  const roster = Array.isArray(session?.roster) ? session.roster : [];
  const rowIndex = roster.findIndex((row) => idsEqual(row?.personId, personId));
  if (rowIndex < 0) return { applied: false, reason: 'roster_row_not_found' };

  const existing = roster[rowIndex] || {};
  if (!isRosterConductLockedByReport(existing)) {
    return { applied: false, reason: 'not_locked' };
  }
  const lockInstanceId = personKey(existing?.conductLockedByReportInstanceId);
  if (lockInstanceId && targetInstanceId && !idsEqual(lockInstanceId, targetInstanceId)) {
    return { applied: false, reason: 'locked_by_other_instance' };
  }

  roster[rowIndex] = clearLockFieldsFromRosterRow(existing);
  sessions[sessionIndex] = { ...session, roster };
  await schoolDataService.saveClassSessions(classId, sessions, reqUser);
  return { applied: true, classId, sessionId, personId };
}

async function canOverrideConductLockForSection(reqUser, sectionId, ipAddress = '') {
  const orgId = reqUser?.activeOrgId;
  const operationId = OPERATIONS.UPDATE;
  const authority = await adminAuthorityService.resolveAdminAuthorityAsync({
    user: reqUser,
    sectionId,
    operationId,
    orgId,
    section: { id: sectionId, category: 'SCHOOL' }
  });
  if (schoolAdminAccessService.isFamilyABypassAdminAuthority(authority)) return true;
  if (authority.isOperationAdminForRequest) return true;

  const evaluation = await accessService.evaluateAccess({
    user: reqUser,
    sectionId,
    operationId,
    orgId,
    ipAddress: String(ipAddress || '').trim()
  });
  if (!evaluation?.allowed) return false;
  if (schoolAdminAccessService.isFamilyABypassAdminAuthority(evaluation.adminContext || {})) {
    return true;
  }
  const { adminFamily, scopeMode } = await schoolAdminAccessService.resolveOperationAdminAccess(evaluation);
  if (adminFamily === 'A') return true;
  if (schoolAdminAccessService.isFamilyBReadAllOrgOrAdminScope(scopeMode)) return true;
  const scopeId = String(
    evaluation.scopeId || evaluation.effectiveAccess?.operation?.scopeId || ''
  ).trim();
  const resolvedScopeMode = scopeId ? await effectiveAccessResolverService.getScopeMode(scopeId) : '';
  return schoolAdminAccessService.isFamilyBReadAllOrgOrAdminScope(resolvedScopeMode);
}

async function canOverrideReportLinkedConductLock(reqUser = null, ipAddress = '') {
  if (!reqUser) return false;
  const ip = String(ipAddress || '').trim();
  const sectionIds = [
    SECTIONS.SCHOOL_CLASS_CONDUCT_MATRIX,
    SECTIONS.SCHOOL_CLASSES
  ];
  for (const sectionId of sectionIds) {
    // eslint-disable-next-line no-await-in-loop
    if (await canOverrideConductLockForSection(reqUser, sectionId, ip)) {
      return true;
    }
  }
  return false;
}

function conductPayloadDiffers(existing = {}, incoming = {}) {
  const keys = sessionConductService.CONDUCT_PERCENT_KEYS;
  return keys.some((key) => {
    if (!Object.prototype.hasOwnProperty.call(incoming, key)) return false;
    const inc = incoming[key];
    const ex = existing[key];
    return String(inc ?? '') !== String(ex ?? '');
  });
}

async function assertCanEditRosterConduct({
  existingRow = null,
  incomingRow = null,
  reqUser = null,
  ipAddress = '',
  classId = '',
  sessionId = '',
  session = null,
  submittedLockSet = null
} = {}) {
  const personId = personKey(incomingRow?.personId || existingRow?.personId);
  const locked = await isPersonConductLockedForSession({
    personId,
    rosterRow: existingRow,
    submittedLockSet,
    classId,
    sessionId,
    session,
    reqUser
  });
  if (!locked) return;
  const overrideAllowed = await canOverrideReportLinkedConductLock(reqUser, ipAddress);
  if (overrideAllowed) return;
  if (incomingRow && !conductPayloadDiffers(existingRow, incomingRow)) return;
  const err = new Error('Class conduct for this student is locked because a linked report was submitted.');
  err.code = 'CONDUCT_LOCKED_BY_REPORT';
  err.statusCode = 403;
  throw err;
}

module.exports = {
  CONDUCT_LOCK_FIELDS,
  instanceLinksConductForLock,
  isRosterConductLockedByReport,
  isReportInstanceStatusConductLocking,
  buildSubmittedConductLockPersonIdSet,
  buildEffectiveConductLockPersonIdSet,
  reconcileStaleConductLockFieldsOnSession,
  isPersonConductLockedForSession,
  resolvePersonIdForInstanceStudent,
  lockConductForSubmittedReport,
  unlockConductForReopenedReport,
  canOverrideReportLinkedConductLock,
  assertCanEditRosterConduct,
  applyLockFieldsToRosterRow,
  clearLockFieldsFromRosterRow,
  conductPayloadDiffers
};
