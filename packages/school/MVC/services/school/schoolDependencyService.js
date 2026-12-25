/**
 * Cross-entity dependency scans and timesheet-approval source locking.
 * Timesheet reference scanners are also consumed by schoolDeletionRuleRegistry.
 */
const schoolDataService = require('./schoolDataService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const TIMESHEET_STATUS_RANK = Object.freeze({
  draft: 0,
  submitted: 1,
  approved: 2,
  processed: 3
});

const GUARD_MIN_STATUS = 'approved';

function normalizeId(value) {
  return String(value || '').trim();
}

function timesheetStatusRank(status) {
  const token = String(status || 'draft').trim().toLowerCase();
  return TIMESHEET_STATUS_RANK[token] ?? 0;
}

function meetsMinTimesheetStatus(status, minStatus = GUARD_MIN_STATUS) {
  return timesheetStatusRank(status) >= timesheetStatusRank(minStatus);
}

function parseActivitySessionId(sessionId) {
  const token = normalizeId(sessionId);
  if (!token.startsWith('act-')) return null;
  const scoped = token.match(/^act-(.+?)-(ENT-.+?-\d{4,}|ENTRY-\d+)-(.+)$/);
  if (scoped) return { activityId: scoped[1], activityEntryId: scoped[2], personId: scoped[3] };
  const body = token.slice(4);
  const entryMarker = body.indexOf('-ENTRY');
  if (entryMarker < 0) return null;
  const activityId = body.slice(0, entryMarker);
  const rest = body.slice(entryMarker + 1);
  const lastDash = rest.lastIndexOf('-');
  if (lastDash <= 0) return null;
  return {
    activityId: normalizeId(activityId),
    activityEntryId: normalizeId(rest.slice(0, lastDash)),
    personId: normalizeId(rest.slice(lastDash + 1))
  };
}

function parseMaterializedManualActivitySessionId(sessionId) {
  const scoped = parseActivitySessionId(sessionId);
  if (scoped) return scoped;
  const token = normalizeId(sessionId);
  if (!token.startsWith('act-')) return null;
  const parts = token.slice(4).split('-').filter(Boolean);
  if (parts.length < 3) return null;
  const personId = normalizeId(parts.pop());
  const activityEntryId = normalizeId(parts.pop());
  const activityId = normalizeId(parts.join('-'));
  if (!activityId || !activityEntryId || !personId) return null;
  return { activityId, activityEntryId, personId };
}

function parseReportReflectionSessionId(sessionId) {
  const token = normalizeId(sessionId);
  if (!token.startsWith('rptref-')) return null;
  return { assignmentId: normalizeId(token.slice(7)) };
}

function manualTimesheetEntryShouldSkipActivityLock(entry = {}) {
  if (entry?.isManual !== true) return false;
  const approval = String(entry?.approvalStatus || '').trim().toLowerCase();
  return ['pending_approval', 'rejected', 'unpaid'].includes(approval);
}

function collectRefsFromEntry(entry = {}) {
  if (!entry || entry.isDeleted === true) return [];
  const refs = [];
  const sessionId = normalizeId(entry.sessionId);
  const classId = normalizeId(entry.classId);
  if (sessionId && classId && !sessionId.startsWith('act-') && !sessionId.startsWith('rptref-')) {
    refs.push({ type: 'classSession', classId, sessionId });
  }
  const activityId = normalizeId(entry.activityId);
  let activityEntryId = normalizeId(entry.activityEntryId);
  let activityPersonId = normalizeId(entry.personId || '');
  if (activityId && !manualTimesheetEntryShouldSkipActivityLock(entry)) {
    if (!activityEntryId) {
      const parsedMaterialized = parseMaterializedManualActivitySessionId(entry.materializedSessionId);
      if (parsedMaterialized && idsEqual(parsedMaterialized.activityId, activityId)) {
        activityEntryId = parsedMaterialized.activityEntryId;
        if (!activityPersonId) activityPersonId = parsedMaterialized.personId;
      }
    }
    refs.push({
      type: 'activity',
      activityId,
      activityEntryId: activityEntryId || '',
      personId: activityPersonId
    });
  }
  if (sessionId.startsWith('act-')) {
    const parsed = parseActivitySessionId(sessionId);
    if (parsed?.activityId) {
      refs.push({
        type: 'activity',
        activityId: parsed.activityId,
        activityEntryId: parsed.activityEntryId || '',
        personId: parsed.personId || ''
      });
    }
  }
  if (sessionId.startsWith('rptref-')) {
    const parsed = parseReportReflectionSessionId(sessionId);
    if (parsed?.assignmentId) {
      refs.push({ type: 'reportAssignment', assignmentId: parsed.assignmentId });
    }
  }
  const sourceSessionId = normalizeId(entry?.adjustmentMeta?.sourceSessionId);
  const sourceClassId = normalizeId(entry?.adjustmentMeta?.sourceClassId);
  if (sourceSessionId) {
    refs.push({
      type: 'classSession',
      classId: sourceClassId,
      sessionId: sourceSessionId
    });
  }
  return refs;
}

function dedupeRefs(refs = []) {
  const seen = new Set();
  const out = [];
  refs.forEach((ref) => {
    if (!ref || !ref.type) return;
    const key = JSON.stringify(ref);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(ref);
  });
  return out;
}

function getTimesheetBillableEntries(timesheet = {}) {
  const entries = [];
  const keepEntry = (entry) => (
    entry?.reconciliationRequired !== true && entry?.isPriorPeriodAdjustment !== true
  );
  if (Array.isArray(timesheet?.submissionSnapshot?.entries)) {
    entries.push(...timesheet.submissionSnapshot.entries.filter(keepEntry));
  }
  if (Array.isArray(timesheet?.entries)) {
    entries.push(...timesheet.entries.filter(keepEntry));
  }
  return entries;
}

function resolveActivityRefPersonId(ref = {}, timesheet = {}) {
  return normalizeId(ref.personId) || normalizeId(timesheet?.teacherId);
}

function timesheetEntryReferencesActivityPerson(entry = {}, sourceRef = {}, timesheet = {}) {
  const activityId = normalizeId(sourceRef.activityId);
  const activityEntryId = normalizeId(sourceRef.activityEntryId);
  const targetPersonId = normalizeId(sourceRef.personId);
  if (!activityId || !targetPersonId) return false;
  return collectRefsFromEntry(entry).some((ref) => {
    if (ref.type !== 'activity') return false;
    if (!idsEqual(ref.activityId, activityId)) return false;
    if (activityEntryId && !idsEqual(ref.activityEntryId, activityEntryId)) return false;
    return idsEqual(resolveActivityRefPersonId(ref, timesheet), targetPersonId);
  });
}

function collectTimesheetSourceRefs(timesheet = {}) {
  const teacherId = normalizeId(timesheet?.teacherId);
  const entries = getTimesheetBillableEntries(timesheet);
  const refs = dedupeRefs(entries.flatMap(collectRefsFromEntry));
  if (!teacherId) return refs;
  return refs.map((ref) => {
    if (ref.type !== 'activity') return ref;
    if (normalizeId(ref.personId)) return ref;
    if (!normalizeId(ref.activityEntryId)) return ref;
    return { ...ref, personId: teacherId };
  });
}

function entryReferencesSource(entry = {}, sourceType, sourceRef = {}) {
  const refs = collectRefsFromEntry(entry);
  return refs.some((ref) => {
    if (ref.type !== sourceType) return false;
    if (sourceType === 'classSession') {
      const classMatch = !sourceRef.classId || idsEqual(ref.classId, sourceRef.classId);
      const sessionMatch = idsEqual(ref.sessionId, sourceRef.sessionId);
      return classMatch && sessionMatch;
    }
    if (sourceType === 'activity') {
      if (!idsEqual(ref.activityId, sourceRef.activityId)) return false;
      if (sourceRef.activityEntryId && !idsEqual(ref.activityEntryId, sourceRef.activityEntryId)) return false;
      if (sourceRef.personId && ref.personId && !idsEqual(ref.personId, sourceRef.personId)) return false;
      return true;
    }
    if (sourceType === 'reportAssignment') {
      return idsEqual(ref.assignmentId, sourceRef.assignmentId);
    }
    return false;
  });
}

function timesheetReferencesSource(timesheet = {}, sourceType, sourceRef = {}, minStatus = GUARD_MIN_STATUS) {
  const status = String(timesheet?.status || 'draft').trim().toLowerCase();
  if (!meetsMinTimesheetStatus(status, minStatus)) return false;
  const entries = getTimesheetBillableEntries(timesheet);
  if (sourceType === 'timesheetPeriod' && idsEqual(timesheet?.periodId, sourceRef.periodId)) {
    return meetsMinTimesheetStatus(status);
  }
  if (sourceType === 'activity' && normalizeId(sourceRef.personId)) {
    return entries.some((entry) => timesheetEntryReferencesActivityPerson(entry, sourceRef, timesheet));
  }
  return entries.some((entry) => entryReferencesSource(entry, sourceType, sourceRef));
}

async function listTimesheets(reqUser, orgId) {
  const rows = await schoolDataService.fetchAllData('timesheets', {}, reqUser);
  return (Array.isArray(rows) ? rows : []).filter((row) => !orgId || idsEqual(row?.orgId, orgId));
}

async function findTimesheetsReferencingSource({ orgId, sourceType, sourceRef, minStatus = GUARD_MIN_STATUS, reqUser }) {
  const timesheets = await listTimesheets(reqUser, orgId);
  return timesheets.filter((row) => (
    timesheetReferencesSource(row, sourceType, sourceRef, minStatus)
  ));
}

function buildBlockedMessage(label, blockers = []) {
  if (!blockers.length) {
    return `${label} is referenced by approved timesheet data and cannot be modified.`;
  }
  const items = blockers.slice(0, 8).map((row) => {
    const period = String(row.periodName || row.periodId || '').trim();
    const teacher = String(row.teacherLabel || row.teacherId || '').trim();
    const status = String(row.status || '').trim();
    return `<li><strong>${period || 'Period'}</strong> — ${teacher || 'Teacher'} (${status || 'approved'})</li>`;
  });
  const extra = blockers.length > 8 ? `<li>…and ${blockers.length - 8} more</li>` : '';
  return `${label} is referenced by approved timesheet data and cannot be removed or structurally changed:<ul>${items.join('')}${extra}</ul>`;
}

async function buildTimesheetBlockers({ orgId, sourceType, sourceRef, minStatus = GUARD_MIN_STATUS, reqUser }) {
  const matches = await findTimesheetsReferencingSource({ orgId, sourceType, sourceRef, minStatus, reqUser });
  if (!matches.length) return [];
  const periods = await schoolDataService.fetchAllData('timesheetPeriods', {}, reqUser);
  const periodMap = new Map((Array.isArray(periods) ? periods : []).map((row) => [normalizeId(row?.id), row]));
  return matches.map((row) => {
    const period = periodMap.get(normalizeId(row?.periodId)) || {};
    return {
      timesheetId: normalizeId(row?.id),
      periodId: normalizeId(row?.periodId),
      periodName: String(period?.name || row?.periodId || '').trim(),
      teacherId: normalizeId(row?.teacherId),
      teacherLabel: normalizeId(row?.teacherId),
      status: String(row?.status || '').trim()
    };
  });
}

async function assertSourceNotReferenced({ orgId, sourceType, sourceRef, label, minStatus = GUARD_MIN_STATUS, reqUser }) {
  const blockers = await buildTimesheetBlockers({ orgId, sourceType, sourceRef, minStatus, reqUser });
  if (!blockers.length) return [];
  throw new Error(buildBlockedMessage(label || 'This record', blockers));
}

async function assertPeriodHasNoTimesheets({ periodId, orgId, reqUser }) {
  const timesheets = await listTimesheets(reqUser, orgId);
  const matches = timesheets.filter((row) => idsEqual(row?.periodId, periodId));
  if (!matches.length) return;
  throw new Error(`Cannot delete this timesheet period because ${matches.length} timesheet record(s) exist for it.`);
}

function isSessionTimesheetLocked(session = {}) {
  return session?.locked === true || String(session?.locked) === 'true';
}

function isActivityEntryTimesheetLocked(entry = {}) {
  return entry?.locked === true || String(entry?.locked) === 'true';
}

function isAssigneeTimesheetLocked(assignee = {}) {
  if (assignee?.locked === true || String(assignee?.locked) === 'true') {
    return String(assignee?.lockReason || '') === 'timesheet_approved';
  }
  return false;
}

function isActivityTimesheetLocked(activity = {}) {
  if (activity?.locked === true || String(activity?.locked) === 'true') return true;
  return (Array.isArray(activity?.entries) ? activity.entries : []).some(isActivityEntryTimesheetLocked);
}

async function lockClassSessions({ classId, sessionIds, timesheetId, reqUser }) {
  const normalizedClassId = normalizeId(classId);
  if (!normalizedClassId) return { locked: 0, missing: [] };
  const sessions = await schoolDataService.getClassSessions(normalizedClassId, reqUser);
  const idSet = new Set((Array.isArray(sessionIds) ? sessionIds : []).map(normalizeId).filter(Boolean));
  let changed = false;
  const summary = { locked: 0, alreadyLocked: 0, missing: [] };
  (Array.isArray(sessions) ? sessions : []).forEach((session) => {
    const currentId = normalizeId(session?.sessionId || session?.id);
    if (!idSet.has(currentId)) return;
    if (isSessionTimesheetLocked(session) && String(session?.lockReason || '') === 'timesheet_approved') {
      summary.alreadyLocked += 1;
      return;
    }
    session.locked = true;
    session.lockedAt = new Date().toISOString();
    session.lockedBy = toPublicId(reqUser?.id);
    session.lockReason = 'timesheet_approved';
    session.lockedTimesheetId = normalizeId(timesheetId);
    summary.locked += 1;
    changed = true;
  });
  idSet.forEach((sessionId) => {
    const found = (Array.isArray(sessions) ? sessions : []).some((session) => idsEqual(session?.sessionId || session?.id, sessionId));
    if (!found) summary.missing.push({ classId: normalizedClassId, sessionId });
  });
  if (changed) {
    await schoolDataService.saveClassSessions(normalizedClassId, sessions, reqUser);
  }
  return summary;
}

async function lockActivityAssignees({ activityId, locks = [], timesheetId, reqUser }) {
  const normalizedActivityId = normalizeId(activityId);
  if (!normalizedActivityId) return { locked: 0, alreadyLocked: 0, missing: [] };
  const activity = await schoolDataService.getDataById('activities', normalizedActivityId, reqUser);
  if (!activity) return { locked: 0, alreadyLocked: 0, missing: [{ activityId: normalizedActivityId }], missingActivity: true };
  const lockTargets = (Array.isArray(locks) ? locks : []).map((row) => ({
    entryId: normalizeId(row.entryId || row.activityEntryId),
    personId: normalizeId(row.personId)
  })).filter((row) => row.entryId);
  if (!lockTargets.length) return { locked: 0, alreadyLocked: 0, missing: [] };
  const targetSet = new Set(lockTargets.map((row) => `${row.entryId}::${row.personId}`));
  let changed = false;
  const summary = { locked: 0, alreadyLocked: 0, missing: [] };
  const entries = (Array.isArray(activity.entries) ? activity.entries : []).map((entry) => {
    const entryId = normalizeId(entry?.entryId || entry?.id);
    const assignees = (Array.isArray(entry?.assignees) ? entry.assignees : [])
      .filter((assignee) => assignee && typeof assignee === 'object')
      .map((assignee) => {
      const personId = normalizeId(assignee.personId || assignee.id);
      const key = `${entryId}::${personId}`;
      if (!targetSet.has(key)) return assignee;
      if (isAssigneeTimesheetLocked(assignee)) {
        summary.alreadyLocked += 1;
        return assignee;
      }
      changed = true;
      summary.locked += 1;
      return {
        ...assignee,
        locked: true,
        lockedAt: new Date().toISOString(),
        lockedBy: toPublicId(reqUser?.id),
        lockReason: 'timesheet_approved',
        lockedTimesheetId: normalizeId(timesheetId)
      };
    });
    const allAssigneesLocked = assignees.length > 0 && assignees.every(isAssigneeTimesheetLocked);
    return {
      ...entry,
      assignees,
      locked: allAssigneesLocked ? true : entry.locked,
      lockedAt: allAssigneesLocked ? (entry.lockedAt || new Date().toISOString()) : entry.lockedAt,
      lockedBy: allAssigneesLocked ? (entry.lockedBy || toPublicId(reqUser?.id)) : entry.lockedBy,
      lockReason: allAssigneesLocked ? 'timesheet_approved' : entry.lockReason,
      lockedTimesheetId: allAssigneesLocked ? normalizeId(timesheetId) : entry.lockedTimesheetId
    };
  });
  lockTargets.forEach((target) => {
    const entry = (Array.isArray(activity.entries) ? activity.entries : [])
      .find((row) => idsEqual(row?.entryId || row?.id, target.entryId));
    if (!entry) {
      summary.missing.push(target);
      return;
    }
    const assignee = (Array.isArray(entry.assignees) ? entry.assignees : [])
      .filter((row) => row && typeof row === 'object')
      .find((row) => idsEqual(row.personId || row.id, target.personId));
    if (!assignee) summary.missing.push(target);
  });
  const nextActivity = {
    ...activity,
    entries,
    locked: entries.some((entry) => isActivityEntryTimesheetLocked(entry))
      || entries.some((entry) => (Array.isArray(entry?.assignees) ? entry.assignees : [])
        .filter((assignee) => assignee && typeof assignee === 'object')
        .some(isAssigneeTimesheetLocked))
  };
  if (changed) {
    await schoolDataService.updateData('activities', normalizedActivityId, nextActivity, reqUser);
  }
  return summary;
}

async function assertActivityAssigneeNotReferencedBySubmittedTimesheet({
  orgId,
  activityId,
  entryId,
  personId,
  reqUser
} = {}) {
  const blockers = await buildTimesheetBlockers({
    orgId,
    sourceType: 'activity',
    sourceRef: {
      activityId: normalizeId(activityId),
      activityEntryId: normalizeId(entryId),
      personId: normalizeId(personId)
    },
    minStatus: 'submitted',
    reqUser
  });
  if (!blockers.length) return;
  throw new Error(buildBlockedMessage('This work session assignee', blockers));
}

async function lockActivitySources({ activityId, entryIds = [], locks = [], timesheetId, reqUser }) {
  const normalizedLocks = (Array.isArray(locks) ? locks : []).filter((row) => row?.entryId || row?.activityEntryId);
  if (normalizedLocks.length) {
    return lockActivityAssignees({ activityId, locks: normalizedLocks, timesheetId, reqUser });
  }
  const normalizedActivityId = normalizeId(activityId);
  if (!normalizedActivityId) return { locked: false };
  // Bulk entry-level locking is intentionally disabled: timesheet approval must lock
  // named assignees via lockActivityAssignees (personId + activityEntryId on timesheet refs).
  return { locked: false };
}

async function lockReportAssignment({ assignmentId, timesheetId, reqUser }) {
  const id = normalizeId(assignmentId);
  if (!id) return { locked: false };
  const assignment = await schoolDataService.getDataById('reportAssignments', id, reqUser);
  if (!assignment) return { locked: false, missing: true };
  if (assignment.timesheetLocked === true) return { locked: false, alreadyLocked: true };
  await schoolDataService.updateData('reportAssignments', id, {
    ...assignment,
    timesheetLocked: true,
    timesheetLockedAt: new Date().toISOString(),
    timesheetLockedBy: toPublicId(reqUser?.id),
    lockedTimesheetId: normalizeId(timesheetId)
  }, reqUser);
  return { locked: true };
}

async function getActivityEntrySubmittedTimesheetLockMap({
  orgId,
  activityId,
  entryId,
  minStatus = 'submitted',
  reqUser
} = {}) {
  const normalizedActivityId = normalizeId(activityId);
  const normalizedEntryId = normalizeId(entryId);
  const lockMap = new Map();
  if (!normalizedActivityId || !normalizedEntryId) return lockMap;
  const matches = await findTimesheetsReferencingSource({
    orgId,
    sourceType: 'activity',
    sourceRef: { activityId: normalizedActivityId, activityEntryId: normalizedEntryId },
    minStatus,
    reqUser
  });
  matches.forEach((timesheet) => {
    const timesheetId = normalizeId(timesheet?.id);
    getTimesheetBillableEntries(timesheet).forEach((entry) => {
      collectRefsFromEntry(entry).forEach((ref) => {
        if (ref.type !== 'activity') return;
        if (!idsEqual(ref.activityId, normalizedActivityId)) return;
        if (!idsEqual(ref.activityEntryId, normalizedEntryId)) return;
        const personId = resolveActivityRefPersonId(ref, timesheet);
        if (personId) lockMap.set(personId, timesheetId);
      });
    });
  });
  return lockMap;
}

async function assigneeTimesheetLockStillValid(assignee, reqUser, minStatus = 'submitted') {
  if (!isAssigneeTimesheetLocked(assignee)) return false;
  const timesheetId = normalizeId(assignee.lockedTimesheetId);
  if (!timesheetId) return false;
  const timesheet = await schoolDataService.getDataById('timesheets', timesheetId, reqUser);
  if (!timesheet) return false;
  return meetsMinTimesheetStatus(String(timesheet?.status || '').toLowerCase(), minStatus);
}

function dedupeActivityEntryRefsFromSourceRefs(refs = []) {
  const seen = new Set();
  const out = [];
  (Array.isArray(refs) ? refs : []).forEach((ref) => {
    if (ref?.type !== 'activity') return;
    const activityId = normalizeId(ref.activityId);
    const activityEntryId = normalizeId(ref.activityEntryId);
    if (!activityId || !activityEntryId) return;
    const key = `${activityId}::${activityEntryId}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ activityId, activityEntryId });
  });
  return out;
}

// Keep lock data local to this read. Never reuse it for another request or after a save.
async function loadActivityLockSnapshot(activity, reqUser) {
  const { getActiveDataBackendMode, isDataBackendRecoveryModeActive } =
    requireCoreModule('MVC/infrastructure/runtime/dataBackendRuntime');
  const backendMode = getActiveDataBackendMode();
  if (isDataBackendRecoveryModeActive()) throw new Error('Timesheet storage is unavailable. Please retry.');
  const orgId = normalizeId(activity.orgId);
  if (!orgId || !idsEqual(orgId, reqUser?.activeOrgId || reqUser?.orgId)) {
    throw new Error('School activity not found.');
  }
  const activityId = normalizeId(activity.id);
  const lockedIds = new Set();
  for (const entry of activity.entries) {
    if (entry.lockedTimesheetId) lockedIds.add(normalizeId(entry.lockedTimesheetId));
    for (const row of entry.assignees) {
      if (row.lockedTimesheetId) lockedIds.add(normalizeId(row.lockedTimesheetId));
    }
  }
  const { timesheets, periodById } = await require('../../repositories/school').activities.readWorkSessionLocks({
    activityId, orgId, lockedIds: [...lockedIds], backendMode
  });
  const timesheetById = new Map();
  const lockMapByEntryId = new Map();
  const aliases = new Map();
  const entryIds = new Set(activity.entries.map((entry) => entry.entryId));
  const entryIdsService = require('./activityEntryIdService');
  for (const entry of activity.entries) {
    const parsed = entryIdsService.parseEntryId(entry.entryId);
    if (parsed && idsEqual(parsed.activityId, activityId)) aliases.set('ENTRY-' + parsed.sequence, entry.entryId);
  }
  for (const entry of activity.entries) {
    if (entry.legacyEntryId) aliases.set(normalizeId(entry.legacyEntryId), entry.entryId);
  }
  for (const sheet of timesheets) {
    const id = normalizeId(sheet.id);
    timesheetById.set(id, sheet);
    if (!meetsMinTimesheetStatus(sheet.status, 'submitted')) continue;
    for (const ref of collectTimesheetSourceRefs(sheet)) {
      if (ref.type !== 'activity' || !idsEqual(ref.activityId, activityId) || !ref.activityEntryId || !ref.personId) continue;
      const entryId = entryIds.has(ref.activityEntryId) ? ref.activityEntryId : aliases.get(ref.activityEntryId) || ref.activityEntryId;
      if (!lockMapByEntryId.has(entryId)) lockMapByEntryId.set(entryId, new Map());
      lockMapByEntryId.get(entryId).set(ref.personId, id);
    }
  }
  return { backendMode, timesheetById, periodById, lockMapByEntryId };
}

const LOCK_FIELDS = ['locked', 'lockedAt', 'lockedBy', 'lockedTimesheetId', 'lockReason'];
function copyLockState(original, synced) {
  const next = { ...original };
  for (const field of LOCK_FIELDS) {
    if (synced[field] === undefined) delete next[field];
    else next[field] = synced[field];
  }
  return next;
}

// Reinforce all rows, but only release stale locks on the entry actually opened.
async function reconcileWorkSessionLocks({ raw, activity, entryId, reqUser }) {
  const snapshot = await loadActivityLockSnapshot(activity, reqUser);
  const originals = require('./activityService').parseJsonArray(raw.entries);
  const persisted = originals.slice();
  let changed = false;
  for (const [index, entry] of activity.entries.entries()) {
    const selected = idsEqual(entry.entryId, entryId);
    if (!selected && !entry.assignees.length && !isActivityEntryTimesheetLocked(entry)) continue;
    const result = await syncActivityEntryTimesheetLocksFromSubmittedRefs({
      activity, entry, reqUser, allowUnlock: selected, snapshot
    });
    if (!result.changed) continue;
    changed = true;
    activity.entries[index] = result.entry;
    // Preserve raw fields (including import metadata) that are absent from display rows.
    const original = originals[index] || entry;
    const next = copyLockState(original, result.entry);
    const byPerson = new Map(result.entry.assignees.map((row) => [normalizeId(row.personId), row]));
    const rows = Array.isArray(original.assignees) ? original.assignees : entry.assignees;
    next.assignees = rows.map((row) => {
      const synced = byPerson.get(normalizeId(row?.personId || row?.id));
      return synced ? copyLockState(row, synced) : row;
    });
    persisted[index] = next;
  }
  if (changed) {
    activity.locked = activity.entries.some((row) => isActivityEntryTimesheetLocked(row)
      || row.assignees.some(isAssigneeTimesheetLocked));
    const repaired = await schoolDataService.updateData('activities', activity.id, {
      entries: persisted, locked: activity.locked
    }, reqUser, {
      backendMode: snapshot.backendMode,
      repairWorkSessionLocks: true,
      expectedCurrentFields: { entries: raw.entries, orgId: raw.orgId, status: raw.status, locked: raw.locked }
    });
    snapshot.current = repaired || { ...raw, entries: persisted, locked: activity.locked };
  } else {
    snapshot.current = raw;
  }
  snapshot.persistedEntries = snapshot.current.entries;
  return snapshot;
}

async function syncActivityEntryTimesheetLocksFromSubmittedRefs({
  activity,
  entry,
  reqUser,
  minStatus = 'submitted',
  allowUnlock = true,
  snapshot = null
} = {}) {
  const entryId = normalizeId(entry?.entryId || entry?.id);
  const activityId = normalizeId(activity?.id);
  if (!activityId || !entryId) return { entry, changed: false };
  const assignees = (Array.isArray(entry.assignees) ? entry.assignees : [])
    .filter((assignee) => assignee && typeof assignee === 'object');

  const lockMap = snapshot
    ? snapshot.lockMapByEntryId.get(entryId) || new Map()
    : await getActivityEntrySubmittedTimesheetLockMap({
    orgId: activity.orgId,
    activityId,
    entryId,
    minStatus,
    reqUser
  });

  let changed = false;
  const nextAssignees = [];
  for (const assignee of assignees) {
    const personId = normalizeId(assignee.personId);
    const shouldLock = lockMap.has(personId);
    const correctTimesheetId = shouldLock ? normalizeId(lockMap.get(personId)) : '';
    const isLocked = isAssigneeTimesheetLocked(assignee);
    const currentTimesheetId = normalizeId(assignee.lockedTimesheetId);

    if (shouldLock) {
      if (isLocked && currentTimesheetId === correctTimesheetId) {
        nextAssignees.push(assignee);
        continue;
      }
      changed = true;
      nextAssignees.push({
        ...assignee,
        locked: true,
        lockedAt: assignee.lockedAt || new Date().toISOString(),
        lockedBy: assignee.lockedBy || null,
        lockReason: 'timesheet_approved',
        lockedTimesheetId: correctTimesheetId
      });
      continue;
    }

    if (!isLocked) {
      nextAssignees.push(assignee);
      continue;
    }
    if (!allowUnlock) {
      nextAssignees.push(assignee);
      continue;
    }
    // eslint-disable-next-line no-await-in-loop
    const valid = snapshot
      ? meetsMinTimesheetStatus(snapshot.timesheetById.get(currentTimesheetId)?.status, minStatus)
      : await assigneeTimesheetLockStillValid(assignee, reqUser, minStatus);
    if (valid) {
      nextAssignees.push(assignee);
      continue;
    }
    changed = true;
    const next = { ...assignee };
    next.locked = false;
    delete next.lockReason;
    delete next.lockedTimesheetId;
    delete next.lockedAt;
    delete next.lockedBy;
    nextAssignees.push(next);
  }

  const allAssigneesLocked = nextAssignees.length > 0 && nextAssignees.every(isAssigneeTimesheetLocked);
  const entryWasLocked = isActivityEntryTimesheetLocked(entry);
  let nextEntry = { ...entry, assignees: nextAssignees };
  if (allAssigneesLocked && !entryWasLocked) {
    changed = true;
    nextEntry.locked = true;
    nextEntry.lockReason = 'timesheet_approved';
    nextEntry.lockedTimesheetId = normalizeId(nextEntry.lockedTimesheetId)
      || normalizeId([...lockMap.values()][0]);
  } else if (allowUnlock && (!allAssigneesLocked || nextAssignees.length === 0) && entryWasLocked) {
    changed = true;
    nextEntry.locked = false;
    delete nextEntry.lockReason;
    delete nextEntry.lockedTimesheetId;
    delete nextEntry.lockedAt;
    delete nextEntry.lockedBy;
  }

  return { entry: nextEntry, changed };
}

async function repairActivityEntryTimesheetLocksIfNeeded({ activity, entry, reqUser } = {}) {
  const entryId = normalizeId(entry?.entryId || entry?.id);
  const activityId = normalizeId(activity?.id);
  if (!activityId || !entryId) return entry;
  const { entry: nextEntry, changed } = await syncActivityEntryTimesheetLocksFromSubmittedRefs({
    activity,
    entry,
    reqUser
  });
  if (!changed) return entry;

  const entries = (Array.isArray(activity.entries) ? activity.entries : []).map((row) => (
    idsEqual(row?.entryId || row?.id, entryId) ? nextEntry : row
  ));
  const stillActivityLocked = entries.some(isActivityEntryTimesheetLocked)
    || entries.some((row) => (Array.isArray(row?.assignees) ? row.assignees : []).some(isAssigneeTimesheetLocked));
  await schoolDataService.updateData('activities', activityId, {
    ...activity,
    entries,
    locked: stillActivityLocked
  }, reqUser);
  return nextEntry;
}

async function repairActivityTimesheetLocksIfNeeded({ activity, reqUser } = {}) {
  const activityId = normalizeId(activity?.id);
  if (!activityId) return activity;
  const sourceEntries = Array.isArray(activity.entries) ? activity.entries : [];
  if (!sourceEntries.length) return activity;
  let changed = false;
  const nextEntries = [];
  for (const entry of sourceEntries) {
    const assignees = Array.isArray(entry?.assignees) ? entry.assignees : [];
    const hasLockState = isActivityEntryTimesheetLocked(entry) || assignees.some(isAssigneeTimesheetLocked);
    if (!hasLockState) {
      nextEntries.push(entry);
      continue;
    }
    // eslint-disable-next-line no-await-in-loop
    const { entry: syncedEntry, changed: entryChanged } = await syncActivityEntryTimesheetLocksFromSubmittedRefs({
      activity,
      entry,
      reqUser
    });
    if (entryChanged) {
      changed = true;
    }
    nextEntries.push(entryChanged ? syncedEntry : entry);
  }
  if (!changed) return activity;
  const stillActivityLocked = nextEntries.some(isActivityEntryTimesheetLocked)
    || nextEntries.some((row) => (Array.isArray(row?.assignees) ? row.assignees : []).some(isAssigneeTimesheetLocked));
  const nextActivity = { ...activity, entries: nextEntries, locked: stillActivityLocked };
  await schoolDataService.updateData('activities', activityId, nextActivity, reqUser);
  return nextActivity;
}

async function reinforceActivityTimesheetLocksIfNeeded({ activity, reqUser } = {}) {
  const activityId = normalizeId(activity?.id);
  if (!activityId) return activity;
  const activityService = require('./activityService');
  const sourceEntries = activityService.parseJsonArray(activity.entries);
  if (!sourceEntries.length && Array.isArray(activity.entries)) {
    sourceEntries.push(...activity.entries);
  }
  if (!sourceEntries.length) return activity;
  let changed = false;
  const nextEntries = [];
  for (const entry of sourceEntries) {
    const assignees = activityService.normalizeActivityAssigneeRows(
      activityService.parseJsonArray(entry?.assignees)
    );
    if (!assignees.length && !isActivityEntryTimesheetLocked(entry)) {
      nextEntries.push(entry);
      continue;
    }
    // eslint-disable-next-line no-await-in-loop
    const { entry: syncedEntry, changed: entryChanged } = await syncActivityEntryTimesheetLocksFromSubmittedRefs({
      activity,
      entry,
      reqUser,
      allowUnlock: false
    });
    if (entryChanged) changed = true;
    nextEntries.push(entryChanged ? syncedEntry : entry);
  }
  if (!changed) return activity;
  const stillActivityLocked = nextEntries.some(isActivityEntryTimesheetLocked)
    || nextEntries.some((row) => (Array.isArray(row?.assignees) ? row.assignees : []).some(isAssigneeTimesheetLocked));
  const nextActivity = { ...activity, entries: nextEntries, locked: stillActivityLocked };
  await schoolDataService.updateData('activities', activityId, nextActivity, reqUser);
  return nextActivity;
}

async function reconcileActivityEntriesForTimesheetRefs({ orgId, refs, reqUser } = {}) {
  const targets = dedupeActivityEntryRefsFromSourceRefs(refs);
  if (!targets.length) return { reconciled: 0 };
  const byActivity = new Map();
  targets.forEach(({ activityId, activityEntryId }) => {
    if (!byActivity.has(activityId)) byActivity.set(activityId, new Set());
    byActivity.get(activityId).add(activityEntryId);
  });
  let reconciled = 0;
  for (const [activityId, entryIdSet] of byActivity.entries()) {
    // eslint-disable-next-line no-await-in-loop
    let activity = await schoolDataService.getDataById('activities', activityId, reqUser);
    if (!activity) continue;
    const resolvedOrgId = normalizeId(orgId) || normalizeId(activity.orgId);
    let activityChanged = false;
    const nextEntries = [...(Array.isArray(activity.entries) ? activity.entries : [])];
    for (const entryToken of entryIdSet) {
      const index = nextEntries.findIndex((row) => idsEqual(row?.entryId || row?.id, entryToken));
      if (index < 0) continue;
      // eslint-disable-next-line no-await-in-loop
      const { entry: syncedEntry, changed } = await syncActivityEntryTimesheetLocksFromSubmittedRefs({
        activity: { ...activity, orgId: resolvedOrgId || activity.orgId },
        entry: nextEntries[index],
        reqUser
      });
      if (changed) {
        nextEntries[index] = syncedEntry;
        activityChanged = true;
        reconciled += 1;
      }
    }
    if (!activityChanged) continue;
    const stillActivityLocked = nextEntries.some(isActivityEntryTimesheetLocked)
      || nextEntries.some((row) => (Array.isArray(row?.assignees) ? row.assignees : []).some(isAssigneeTimesheetLocked));
    // eslint-disable-next-line no-await-in-loop
    await schoolDataService.updateData('activities', activityId, {
      ...activity,
      entries: nextEntries,
      locked: stillActivityLocked
    }, reqUser);
  }
  return { reconciled };
}

async function lockSourcesForApprovedTimesheet(timesheet = {}, reqUser) {
  const refs = collectTimesheetSourceRefs(timesheet);
  const timesheetId = normalizeId(timesheet?.id);
  const classSessionsByClass = new Map();
  const activityEntries = new Map();
  const activityAssigneeLocks = new Map();

  refs.forEach((ref) => {
    if (ref.type === 'classSession' && ref.classId && ref.sessionId) {
      if (!classSessionsByClass.has(ref.classId)) classSessionsByClass.set(ref.classId, new Set());
      classSessionsByClass.get(ref.classId).add(ref.sessionId);
    }
    if (ref.type === 'activity' && ref.activityId) {
      if (ref.personId && ref.activityEntryId) {
        if (!activityAssigneeLocks.has(ref.activityId)) activityAssigneeLocks.set(ref.activityId, []);
        activityAssigneeLocks.get(ref.activityId).push({
          entryId: ref.activityEntryId,
          personId: ref.personId
        });
        return;
      }
      if (!activityEntries.has(ref.activityId)) activityEntries.set(ref.activityId, new Set());
      if (ref.activityEntryId) activityEntries.get(ref.activityId).add(ref.activityEntryId);
    }
  });
  const summary = {
    classSessions: [],
    activities: [],
    reportAssignments: [],
    lockedSourceRefs: refs
  };

  for (const [classId, sessionIds] of classSessionsByClass.entries()) {
    // eslint-disable-next-line no-await-in-loop
    const result = await lockClassSessions({
      classId,
      sessionIds: [...sessionIds],
      timesheetId,
      reqUser
    });
    summary.classSessions.push({ classId, ...result });
  }

  for (const [activityId, entryIds] of activityEntries.entries()) {
    if (!entryIds.size) continue;
    // eslint-disable-next-line no-await-in-loop
    const result = await lockActivitySources({
      activityId,
      entryIds: [...entryIds],
      timesheetId,
      reqUser
    });
    summary.activities.push({ activityId, ...result });
  }

  for (const [activityId, locks] of activityAssigneeLocks.entries()) {
    // eslint-disable-next-line no-await-in-loop
    const result = await lockActivityAssignees({
      activityId,
      locks,
      timesheetId,
      reqUser
    });
    summary.activities.push({ activityId, assigneeLocks: true, ...result });
  }

  const assignmentIds = refs
    .filter((ref) => ref.type === 'reportAssignment' && ref.assignmentId)
    .map((ref) => ref.assignmentId);
  for (const assignmentId of assignmentIds) {
    // eslint-disable-next-line no-await-in-loop
    const result = await lockReportAssignment({ assignmentId, timesheetId, reqUser });
    summary.reportAssignments.push({ assignmentId, ...result });
  }

  return summary;
}

async function lockReconciliationSourceRefs({ refs = [], timesheetId = '', reqUser } = {}) {
  const normalizedRefs = dedupeRefs((Array.isArray(refs) ? refs : [])
    .filter((ref) => ref?.type === 'classSession' && ref?.classId && ref?.sessionId)
    .map((ref) => ({
      type: 'classSession',
      classId: normalizeId(ref.classId),
      sessionId: normalizeId(ref.sessionId)
    })));
  const byClass = new Map();
  normalizedRefs.forEach((ref) => {
    if (!byClass.has(ref.classId)) byClass.set(ref.classId, new Set());
    byClass.get(ref.classId).add(ref.sessionId);
  });
  const classSessions = [];
  for (const [classId, sessionIds] of byClass.entries()) {
    // eslint-disable-next-line no-await-in-loop
    const result = await lockClassSessions({
      classId,
      sessionIds: [...sessionIds],
      timesheetId,
      reqUser
    });
    classSessions.push({ classId, ...result });
  }
  return { classSessions, lockedSourceRefs: normalizedRefs };
}

function dedupeSourceRefs(refs = []) {
  return dedupeRefs(refs);
}

async function unlockClassSessionsForTimesheet({ timesheetId, reqUser }) {
  const token = normalizeId(timesheetId);
  if (!token) return;
  const classes = await schoolDataService.fetchAllData('classes', {}, reqUser);
  for (const classRow of Array.isArray(classes) ? classes : []) {
    const classId = normalizeId(classRow?.id);
    if (!classId) continue;
    // eslint-disable-next-line no-await-in-loop
    const sessions = await schoolDataService.getClassSessions(classId, reqUser);
    let changed = false;
    (Array.isArray(sessions) ? sessions : []).forEach((session) => {
      if (normalizeId(session?.lockedTimesheetId) !== token) return;
      if (String(session?.lockReason || '') !== 'timesheet_approved') return;
      session.locked = false;
      delete session.lockReason;
      delete session.lockedTimesheetId;
      session.unlockedAt = new Date().toISOString();
      session.unlockedBy = toPublicId(reqUser?.id);
      changed = true;
    });
    if (changed) {
      // eslint-disable-next-line no-await-in-loop
      await schoolDataService.saveClassSessions(classId, sessions, reqUser);
    }
  }
}

async function unlockActivitySourcesForTimesheet({ timesheetId, reqUser }) {
  const token = normalizeId(timesheetId);
  if (!token) return;
  const activities = await schoolDataService.fetchAllData('activities', {}, reqUser);
  for (const activity of Array.isArray(activities) ? activities : []) {
    const activityId = normalizeId(activity?.id);
    if (!activityId) continue;
    let changed = false;
    const entries = (Array.isArray(activity.entries) ? activity.entries : []).map((entry) => {
      const assignees = (Array.isArray(entry.assignees) ? entry.assignees : []).map((assignee) => {
        if (normalizeId(assignee?.lockedTimesheetId) !== token) return assignee;
        if (String(assignee?.lockReason || '') !== 'timesheet_approved') return assignee;
        changed = true;
        const next = { ...assignee };
        next.locked = false;
        delete next.lockReason;
        delete next.lockedTimesheetId;
        next.unlockedAt = new Date().toISOString();
        next.unlockedBy = toPublicId(reqUser?.id);
        return next;
      });
      let nextEntry = { ...entry, assignees };
      if (normalizeId(entry?.lockedTimesheetId) === token && String(entry?.lockReason || '') === 'timesheet_approved') {
        changed = true;
        nextEntry = { ...nextEntry };
        nextEntry.locked = false;
        delete nextEntry.lockReason;
        delete nextEntry.lockedTimesheetId;
        nextEntry.unlockedAt = new Date().toISOString();
        nextEntry.unlockedBy = toPublicId(reqUser?.id);
      }
      const allAssigneesLocked = assignees.length > 0 && assignees.every(isAssigneeTimesheetLocked);
      if (!allAssigneesLocked && nextEntry.locked === true && normalizeId(nextEntry.lockedTimesheetId) === token) {
        nextEntry.locked = false;
        delete nextEntry.lockReason;
        delete nextEntry.lockedTimesheetId;
      }
      return nextEntry;
    });
    if (!changed) continue;
    const stillLocked = entries.some(isActivityEntryTimesheetLocked)
      || entries.some((entry) => (Array.isArray(entry.assignees) ? entry.assignees : []).some(isAssigneeTimesheetLocked));
    // eslint-disable-next-line no-await-in-loop
    await schoolDataService.updateData('activities', activityId, {
      ...activity,
      entries,
      locked: stillLocked
    }, reqUser);
  }
}

function clearTimesheetApprovedLockFields(row = {}, reqUser = null, note = '') {
  const next = { ...row };
  next.locked = false;
  delete next.lockReason;
  delete next.lockedTimesheetId;
  next.unlockedAt = new Date().toISOString();
  next.unlockedBy = toPublicId(reqUser?.id);
  const reason = String(note || '').trim();
  if (reason) next.forceUnlockReason = reason.slice(0, 500);
  return next;
}

function assigneeHasTimesheetApprovedLock(assignee = {}) {
  if (isAssigneeTimesheetLocked(assignee)) return true;
  if (!(assignee?.locked === true || String(assignee?.locked) === 'true')) return false;
  return String(assignee?.lockReason || '') === 'timesheet_approved' || Boolean(normalizeId(assignee?.lockedTimesheetId));
}

function entryHasTimesheetApprovedLock(entry = {}) {
  if (isActivityEntryTimesheetLocked(entry) && (
    String(entry?.lockReason || '') === 'timesheet_approved' || Boolean(normalizeId(entry?.lockedTimesheetId))
  )) {
    return true;
  }
  return (Array.isArray(entry?.assignees) ? entry.assignees : []).some(assigneeHasTimesheetApprovedLock);
}

function toExistingTimesheetIdSet(existingTimesheetIds) {
  if (existingTimesheetIds instanceof Set) return existingTimesheetIds;
  return new Set(
    (Array.isArray(existingTimesheetIds) ? existingTimesheetIds : [])
      .map((id) => normalizeId(id))
      .filter(Boolean)
  );
}

/**
 * Orphan = timesheet-approved lock whose lockedTimesheetId is empty or not in the live timesheet set.
 */
function isOrphanTimesheetLock(row = {}, existingTimesheetIds = []) {
  const locked = row?.locked === true || String(row?.locked) === 'true';
  const reasonApproved = String(row?.lockReason || '') === 'timesheet_approved';
  const timesheetId = normalizeId(row?.lockedTimesheetId);
  if (!locked || (!reasonApproved && !timesheetId)) return false;
  if (!timesheetId) return true;
  return !toExistingTimesheetIdSet(existingTimesheetIds).has(timesheetId);
}

function entryHasOrphanTimesheetLock(entry = {}, existingTimesheetIds = []) {
  if (isOrphanTimesheetLock(entry, existingTimesheetIds)) return true;
  return (Array.isArray(entry?.assignees) ? entry.assignees : [])
    .some((assignee) => isOrphanTimesheetLock(assignee, existingTimesheetIds));
}

function buildOrphanWorkSessionLabel(entry = {}) {
  const entryId = normalizeId(entry?.entryId || entry?.id) || 'work session';
  const date = String(entry?.date || '').trim();
  const title = String(entry?.title || entry?.label || '').trim();
  if (date && title) return `${entryId} — ${date} — ${title}`;
  if (date) return `${entryId} — ${date}`;
  if (title) return `${entryId} — ${title}`;
  return entryId;
}

function collectEntryOrphanTimesheetIds(entry = {}, existingTimesheetIds = []) {
  const ids = [];
  const pushId = (row) => {
    if (!isOrphanTimesheetLock(row, existingTimesheetIds)) return;
    const id = normalizeId(row?.lockedTimesheetId);
    if (id && !ids.includes(id)) ids.push(id);
  };
  pushId(entry);
  (Array.isArray(entry?.assignees) ? entry.assignees : []).forEach(pushId);
  return ids;
}

function listOrphanTimesheetLockedActivityEntries(activity = {}, existingTimesheetIds = []) {
  const existing = toExistingTimesheetIdSet(existingTimesheetIds);
  return (Array.isArray(activity?.entries) ? activity.entries : [])
    .filter((entry) => entryHasOrphanTimesheetLock(entry, existing))
    .map((entry) => {
      const orphanIds = collectEntryOrphanTimesheetIds(entry, existing);
      return {
        entryId: normalizeId(entry?.entryId || entry?.id),
        label: buildOrphanWorkSessionLabel(entry),
        lockedTimesheetId: orphanIds[0] || '',
        lockedTimesheetIds: orphanIds
      };
    })
    .filter((row) => row.entryId);
}

async function listExistingTimesheetIds(reqUser, orgId) {
  const rows = await listTimesheets(reqUser, orgId);
  return rows.map((row) => normalizeId(row?.id)).filter(Boolean);
}

function forceClearEntryTimesheetLocks(entry = {}, reqUser = null, note = '', options = {}) {
  const orphansOnly = options.orphansOnly === true;
  const existingTimesheetIds = toExistingTimesheetIdSet(options.existingTimesheetIds || []);
  let changed = false;
  const assignees = (Array.isArray(entry.assignees) ? entry.assignees : []).map((assignee) => {
    if (!assigneeHasTimesheetApprovedLock(assignee)) return assignee;
    if (orphansOnly && !isOrphanTimesheetLock(assignee, existingTimesheetIds)) return assignee;
    changed = true;
    return clearTimesheetApprovedLockFields(assignee, reqUser, note);
  });
  let nextEntry = { ...entry, assignees };
  const entryLocked = isActivityEntryTimesheetLocked(entry)
    || String(entry?.lockReason || '') === 'timesheet_approved'
    || Boolean(normalizeId(entry?.lockedTimesheetId));
  if (entryLocked) {
    if (!orphansOnly || isOrphanTimesheetLock(entry, existingTimesheetIds)) {
      changed = true;
      nextEntry = clearTimesheetApprovedLockFields(nextEntry, reqUser, note);
      nextEntry.assignees = assignees;
    }
  }
  return { entry: nextEntry, changed };
}

function recomputeActivityTimesheetLocked(activity = {}, entries = []) {
  const entryList = Array.isArray(entries) ? entries : [];
  const stillLocked = entryList.some(entryHasTimesheetApprovedLock);
  const next = { ...activity, entries: entryList, locked: stillLocked };
  if (!stillLocked) {
    if (String(next.lockReason || '') === 'timesheet_approved') delete next.lockReason;
    if (next.lockedTimesheetId) delete next.lockedTimesheetId;
  }
  return next;
}

/**
 * Force-clear timesheet locks on one work session (entry + assignees), even if the timesheet is gone.
 * @returns {{ activity: object, changed: boolean, entryId: string }}
 */
function forceUnlockActivityEntryTimesheetLocks({ activity, entryId, reqUser = null, note = '' } = {}) {
  if (!activity || typeof activity !== 'object') throw new Error('Activity is required.');
  const targetEntryId = normalizeId(entryId);
  if (!targetEntryId) throw new Error('Work session id is required.');
  let found = false;
  let changed = false;
  const entries = (Array.isArray(activity.entries) ? activity.entries : []).map((entry) => {
    const currentId = normalizeId(entry?.entryId || entry?.id);
    if (currentId !== targetEntryId) return entry;
    found = true;
    const result = forceClearEntryTimesheetLocks(entry, reqUser, note);
    if (result.changed) changed = true;
    return result.entry;
  });
  if (!found) throw new Error('Work session not found.');
  return {
    activity: recomputeActivityTimesheetLocked(activity, entries),
    changed,
    entryId: targetEntryId
  };
}

/**
 * Force-clear orphan timesheet locks on an activity (locks whose timesheet is missing).
 * Live timesheet locks are left intact.
 * @returns {{ activity: object, changed: boolean, unlockedEntryIds: string[], skippedLiveLockEntryIds: string[] }}
 */
function forceUnlockAllActivityTimesheetLocks({
  activity,
  reqUser = null,
  note = '',
  existingTimesheetIds = []
} = {}) {
  if (!activity || typeof activity !== 'object') throw new Error('Activity is required.');
  const existing = toExistingTimesheetIdSet(existingTimesheetIds);
  const unlockedEntryIds = [];
  const skippedLiveLockEntryIds = [];
  let changed = false;
  const entries = (Array.isArray(activity.entries) ? activity.entries : []).map((entry) => {
    const entryId = normalizeId(entry?.entryId || entry?.id);
    if (!entryHasTimesheetApprovedLock(entry)) return entry;
    if (!entryHasOrphanTimesheetLock(entry, existing)) {
      if (entryId) skippedLiveLockEntryIds.push(entryId);
      return entry;
    }
    const result = forceClearEntryTimesheetLocks(entry, reqUser, note, {
      orphansOnly: true,
      existingTimesheetIds: existing
    });
    if (result.changed) {
      changed = true;
      if (entryId) unlockedEntryIds.push(entryId);
    }
    if (entryHasTimesheetApprovedLock(result.entry)) {
      if (entryId && !skippedLiveLockEntryIds.includes(entryId)) skippedLiveLockEntryIds.push(entryId);
    }
    return result.entry;
  });
  let nextActivity = recomputeActivityTimesheetLocked(activity, entries);
  const activityOrphanLocked = (activity?.locked === true || String(activity?.locked) === 'true')
    && String(activity?.lockReason || '') === 'timesheet_approved'
    && isOrphanTimesheetLock(activity, existing);
  if (activityOrphanLocked && !nextActivity.locked) {
    changed = true;
    nextActivity = {
      ...nextActivity,
      unlockedAt: new Date().toISOString(),
      unlockedBy: toPublicId(reqUser?.id)
    };
    delete nextActivity.lockReason;
    delete nextActivity.lockedTimesheetId;
    if (String(note || '').trim()) {
      nextActivity.forceUnlockReason = String(note).trim().slice(0, 500);
    }
  }
  return { activity: nextActivity, changed, unlockedEntryIds, skippedLiveLockEntryIds };
}

function importStampMatchesPersonPeriod(entry = {}, {
  personId = '',
  periodId = ''
} = {}) {
  const targetPersonId = normalizeId(personId);
  const targetPeriodId = normalizeId(periodId);
  if (!targetPersonId) return false;

  const stampedPersonId = normalizeId(entry?.legacyImportPersonId);
  const stampedPeriodId = normalizeId(entry?.legacyImportPeriodId);
  if (stampedPersonId && idsEqual(stampedPersonId, targetPersonId)) {
    if (stampedPeriodId && targetPeriodId && idsEqual(stampedPeriodId, targetPeriodId)) return true;
    if (stampedPeriodId && !targetPeriodId) return true;
    if (!stampedPeriodId) return true;
  }

  return (Array.isArray(entry.assignees) ? entry.assignees : []).some((assignee) => {
    const assigneePersonId = normalizeId(assignee?.legacyImportPersonId);
    const assigneePeriodId = normalizeId(assignee?.legacyImportPeriodId);
    if (!assigneePersonId || !idsEqual(assigneePersonId, targetPersonId)) return false;
    if (assigneePeriodId && targetPeriodId && idsEqual(assigneePeriodId, targetPeriodId)) return true;
    if (assigneePeriodId && !targetPeriodId) return true;
    return !assigneePeriodId;
  });
}

function entryDateInImportPeriod(date, periodStartDate = '', periodEndDate = '') {
  const token = normalizeId(date);
  const start = normalizeId(periodStartDate);
  const end = normalizeId(periodEndDate);
  if (!token) return false;
  if (start && token < start) return false;
  if (end && token > end) return false;
  return true;
}

function importStampedEntryMatchesTarget(entry = {}, {
  personId = '',
  periodId = '',
  periodStartDate = '',
  periodEndDate = ''
} = {}) {
  const date = normalizeId(entry?.date);
  if (!date) return false;
  if (!entryDateInImportPeriod(date, periodStartDate, periodEndDate)) return false;
  return importStampMatchesPersonPeriod(entry, { personId, periodId });
}

function forceUnlockImportStampedActivityEntries({
  activity = {},
  personId = '',
  periodId = '',
  periodStartDate = '',
  periodEndDate = '',
  reqUser = null,
  note = ''
} = {}) {
  if (!activity || typeof activity !== 'object') {
    return { activity, changed: false, unlockedEntryIds: [] };
  }
  const unlockedEntryIds = [];
  let changed = false;
  const entries = (Array.isArray(activity.entries) ? activity.entries : []).map((entry) => {
    if (!importStampedEntryMatchesTarget(entry, {
      personId,
      periodId,
      periodStartDate,
      periodEndDate
    })) {
      return entry;
    }
    const result = forceClearEntryTimesheetLocks(entry, reqUser, note);
    if (result.changed) {
      changed = true;
      const entryId = normalizeId(entry?.entryId || entry?.id);
      if (entryId) unlockedEntryIds.push(entryId);
    }
    return result.entry;
  });
  if (!changed) return { activity, changed: false, unlockedEntryIds: [] };
  return {
    activity: recomputeActivityTimesheetLocked(activity, entries),
    changed: true,
    unlockedEntryIds
  };
}

function forceUnlockImportBatchActivityEntries({
  activity = {},
  batchId = '',
  reqUser = null,
  note = ''
} = {}) {
  const targetBatchId = normalizeId(batchId);
  if (!activity || typeof activity !== 'object' || !targetBatchId) {
    return { activity, changed: false, unlockedEntryIds: [] };
  }
  const unlockedEntryIds = [];
  let changed = false;
  const entries = (Array.isArray(activity.entries) ? activity.entries : []).map((entry) => {
    const entryBatchId = normalizeId(entry?.legacyImportBatchId);
    const assigneeBatch = (Array.isArray(entry.assignees) ? entry.assignees : [])
      .some((assignee) => idsEqual(assignee?.legacyImportBatchId, targetBatchId));
    if (!idsEqual(entryBatchId, targetBatchId) && !assigneeBatch) return entry;
    const result = forceClearEntryTimesheetLocks(entry, reqUser, note);
    if (result.changed) {
      changed = true;
      const entryId = normalizeId(entry?.entryId || entry?.id);
      if (entryId) unlockedEntryIds.push(entryId);
    }
    return result.entry;
  });
  if (!changed) return { activity, changed: false, unlockedEntryIds: [] };
  return {
    activity: recomputeActivityTimesheetLocked(activity, entries),
    changed: true,
    unlockedEntryIds
  };
}

function forceUnlockActivityEntryIdsTimesheetLocks({
  activity = {},
  entryIds = [],
  reqUser = null,
  note = ''
} = {}) {
  const targetEntryIds = new Set(
    (Array.isArray(entryIds) ? entryIds : []).map(normalizeId).filter(Boolean)
  );
  if (!activity || typeof activity !== 'object' || !targetEntryIds.size) {
    return { activity, changed: false, unlockedEntryIds: [] };
  }
  const unlockedEntryIds = [];
  let changed = false;
  const entries = (Array.isArray(activity.entries) ? activity.entries : []).map((entry) => {
    const entryId = normalizeId(entry?.entryId || entry?.id);
    if (!entryId || !targetEntryIds.has(entryId)) return entry;
    const result = forceClearEntryTimesheetLocks(entry, reqUser, note);
    if (result.changed) {
      changed = true;
      unlockedEntryIds.push(entryId);
    }
    return result.entry;
  });
  if (!changed) return { activity, changed: false, unlockedEntryIds: [] };
  return {
    activity: recomputeActivityTimesheetLocked(activity, entries),
    changed: true,
    unlockedEntryIds
  };
}

async function unlockReportAssignmentsForTimesheet({ timesheetId, reqUser }) {
  const token = normalizeId(timesheetId);
  if (!token) return;
  const assignments = await schoolDataService.fetchAllData('reportAssignments', {}, reqUser);
  for (const assignment of Array.isArray(assignments) ? assignments : []) {
    if (normalizeId(assignment?.lockedTimesheetId) !== token) continue;
    const id = normalizeId(assignment?.id);
    if (!id) continue;
    // eslint-disable-next-line no-await-in-loop
    await schoolDataService.updateData('reportAssignments', id, {
      ...assignment,
      timesheetLocked: false,
      timesheetUnlockedAt: new Date().toISOString(),
      timesheetUnlockedBy: toPublicId(reqUser?.id)
    }, reqUser);
  }
}

async function unlockSourcesForTimesheet(timesheet = {}, reqUser) {
  const timesheetId = normalizeId(timesheet?.id);
  await unlockClassSessionsForTimesheet({ timesheetId, reqUser });
  await unlockActivitySourcesForTimesheet({ timesheetId, reqUser });
  await unlockReportAssignmentsForTimesheet({ timesheetId, reqUser });
}

async function assertClassHasNoLockedSessions(classId, reqUser, label = 'This class') {
  const sessions = await schoolDataService.getClassSessions(classId, reqUser);
  const locked = (Array.isArray(sessions) ? sessions : []).filter((session) => {
    if (!isSessionTimesheetLocked(session)) return false;
    return String(session?.lockReason || '') === 'timesheet_approved';
  });
  if (!locked.length) return;
  throw new Error(`${label} has ${locked.length} timesheet-locked session(s) and cannot be deleted. Reopen the approved timesheet first.`);
}

function assertSessionNotTimesheetLocked(session = {}, label = 'This session') {
  if (!isSessionTimesheetLocked(session)) return;
  if (String(session?.lockReason || '') === 'timesheet_approved') {
    throw new Error(`${label} is locked by an approved timesheet and cannot be modified.`);
  }
}

const SESSION_TIMESHEET_LOCK_MUTATION_SCOPE = Object.freeze({
  STATUS: 'status',
  ROOM: 'room',
  DATE_TIME: 'date_time',
  TEACHER_ASSIGNMENT: 'teacher_assignment',
  CO_TEACHERS_ASSIGNMENT: 'co_teachers_assignment',
  DELETE: 'delete'
});

const SESSION_TIMESHEET_LOCK_MUTATION_LABEL = Object.freeze({
  [SESSION_TIMESHEET_LOCK_MUTATION_SCOPE.STATUS]: 'status',
  [SESSION_TIMESHEET_LOCK_MUTATION_SCOPE.ROOM]: 'room',
  [SESSION_TIMESHEET_LOCK_MUTATION_SCOPE.DATE_TIME]: 'date/time',
  [SESSION_TIMESHEET_LOCK_MUTATION_SCOPE.TEACHER_ASSIGNMENT]: 'teacher assignment',
  [SESSION_TIMESHEET_LOCK_MUTATION_SCOPE.CO_TEACHERS_ASSIGNMENT]: 'co-teachers assignment',
  [SESSION_TIMESHEET_LOCK_MUTATION_SCOPE.DELETE]: 'deletion'
});

function normalizeSessionStatusToken(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function normalizeSessionRoomToken(value) {
  return String(value || '').trim();
}

function normalizeSessionDateToken(value) {
  const token = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(token) ? token : '';
}

function normalizeSessionTimeToken(value) {
  const token = String(value || '').trim().slice(0, 5);
  return /^\d{2}:\d{2}$/.test(token) ? token : '';
}

function resolveSessionMainTeacherId(session = {}) {
  return normalizeId(
    session?.delivery?.deliveredBy
    || session?.teacherId
    || session?.deliveredBy
  );
}

function normalizePaidFlag(value) {
  const token = String(value ?? '').trim().toLowerCase();
  if (value === false || token === 'false' || token === '0' || token === 'unpaid') return false;
  return true;
}

function normalizeCoTeacherPaidHours(value) {
  const parsed = Number.parseFloat(String(value ?? '').trim());
  return Number.isFinite(parsed) ? Number(parsed.toFixed(2)) : null;
}

function normalizeSessionCoTeachersForComparison(session = {}) {
  const rows = Array.isArray(session?.delivery?.coTeachers)
    ? session.delivery.coTeachers
    : (Array.isArray(session?.coTeachers) ? session.coTeachers : []);
  const normalizeRole = (value) => {
    const token = String(value || '').trim().toLowerCase();
    if (!token || token === 'co-teacher' || token === 'coteacher') return '';
    return token;
  };
  return rows
    .map((row) => {
      const personId = normalizeId(row?.personId || row?.teacherId || row?.id);
      if (!personId) return null;
      return {
        personId,
        roleLabel: normalizeRole(row?.roleLabel || row?.role),
        canEdit: row?.canEdit === true,
        paid: normalizePaidFlag(row?.paid),
        paidHours: normalizeCoTeacherPaidHours(row?.paidHours)
      };
    })
    .filter(Boolean)
    .sort((left, right) => left.personId.localeCompare(right.personId));
}

function collectSessionTimesheetRestrictedMutationScopes({ previousSession = {}, nextSession = {} } = {}) {
  const scopes = new Set();
  if (normalizeSessionStatusToken(previousSession?.status) !== normalizeSessionStatusToken(nextSession?.status)) {
    scopes.add(SESSION_TIMESHEET_LOCK_MUTATION_SCOPE.STATUS);
  }
  if (normalizeSessionRoomToken(previousSession?.room) !== normalizeSessionRoomToken(nextSession?.room)) {
    scopes.add(SESSION_TIMESHEET_LOCK_MUTATION_SCOPE.ROOM);
  }
  const dateChanged = normalizeSessionDateToken(previousSession?.date) !== normalizeSessionDateToken(nextSession?.date);
  const startChanged = normalizeSessionTimeToken(previousSession?.startTime) !== normalizeSessionTimeToken(nextSession?.startTime);
  const endChanged = normalizeSessionTimeToken(previousSession?.endTime) !== normalizeSessionTimeToken(nextSession?.endTime);
  if (dateChanged || startChanged || endChanged) {
    scopes.add(SESSION_TIMESHEET_LOCK_MUTATION_SCOPE.DATE_TIME);
  }
  if (!idsEqual(resolveSessionMainTeacherId(previousSession), resolveSessionMainTeacherId(nextSession))) {
    scopes.add(SESSION_TIMESHEET_LOCK_MUTATION_SCOPE.TEACHER_ASSIGNMENT);
  }
  const priorCoTeachers = JSON.stringify(normalizeSessionCoTeachersForComparison(previousSession));
  const nextCoTeachers = JSON.stringify(normalizeSessionCoTeachersForComparison(nextSession));
  if (priorCoTeachers !== nextCoTeachers) {
    scopes.add(SESSION_TIMESHEET_LOCK_MUTATION_SCOPE.CO_TEACHERS_ASSIGNMENT);
  }
  return [...scopes];
}

function assertSessionTimesheetLockAllowsMutationScopes(session = {}, scopes = [], label = 'This session') {
  if (!isSessionTimesheetApprovedLock(session)) return;
  const blocked = [...new Set((Array.isArray(scopes) ? scopes : [])
    .map((scope) => String(scope || '').trim().toLowerCase())
    .filter((scope) => Object.values(SESSION_TIMESHEET_LOCK_MUTATION_SCOPE).includes(scope)))];
  if (!blocked.length) return;
  const labels = blocked
    .map((scope) => SESSION_TIMESHEET_LOCK_MUTATION_LABEL[scope] || scope)
    .filter(Boolean);
  const humanList = labels.length === 1
    ? labels[0]
    : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
  throw new Error(`${label} is locked by an approved timesheet. Reopen the timesheet to change ${humanList}.`);
}

function isSessionTimesheetApprovedLock(session = {}) {
  return isSessionTimesheetLocked(session)
    && String(session?.lockReason || '') === 'timesheet_approved';
}

function sessionLedgerId(session = {}) {
  return normalizeId(session?.sessionId || session?.id);
}

/**
 * Prevent class-form session ledger saves from dropping or unlocking
 * sessions that are locked by approved timesheets.
 */
async function assertClassSessionLedgerPreservesTimesheetLocks({
  classId,
  orgId,
  existingSessions = [],
  incomingSessions = [],
  reqUser,
  label = 'This class session ledger'
} = {}) {
  const existing = Array.isArray(existingSessions) ? existingSessions : [];
  const incoming = Array.isArray(incomingSessions) ? incomingSessions : [];
  const incomingById = new Map();
  incoming.forEach((row) => {
    const id = sessionLedgerId(row);
    if (!id) return;
    incomingById.set(id, row);
  });

  const missingLocked = [];
  const unlocked = [];

  for (const session of existing) {
    if (!isSessionTimesheetApprovedLock(session)) continue;
    const sessionId = sessionLedgerId(session);
    if (!sessionId) continue;
    const next = incomingById.get(sessionId);
    if (!next) {
      missingLocked.push(sessionId);
      continue;
    }
    if (!isSessionTimesheetApprovedLock(next)) {
      unlocked.push(sessionId);
    }
  }

  if (missingLocked.length || unlocked.length) {
    const parts = [];
    if (missingLocked.length) {
      parts.push(`${missingLocked.length} timesheet-locked session(s) were removed`);
    }
    if (unlocked.length) {
      parts.push(`${unlocked.length} timesheet-locked session(s) were unlocked`);
    }
    throw new Error(
      `${label} cannot be saved because ${parts.join(' and ')}. `
      + 'Reopen the approved timesheet first, then try again.'
    );
  }

  // Also block removing sessions still referenced by approved/processed timesheets
  // even if the stored lock flags were cleared client-side.
  const missingApprovedRefs = [];
  for (const session of existing) {
    const sessionId = sessionLedgerId(session);
    if (!sessionId || incomingById.has(sessionId)) continue;
    // eslint-disable-next-line no-await-in-loop
    const blockers = await buildTimesheetBlockers({
      orgId,
      sourceType: 'classSession',
      sourceRef: { classId: normalizeId(classId), sessionId },
      reqUser
    });
    if (blockers.length) missingApprovedRefs.push(sessionId);
  }

  if (!missingApprovedRefs.length) return;

  throw new Error(
    `${label} cannot be saved because ${missingApprovedRefs.length} session(s) referenced by approved timesheets were removed. `
    + 'Reopen the approved timesheet first, then try again.'
  );
}

function applySessionAdminLock(session = {}, locked, reqUser = {}) {
  if (!session || typeof session !== 'object') {
    throw new Error('Session is required.');
  }
  if (isSessionTimesheetApprovedLock(session)) {
    throw new Error('This session is locked by an approved timesheet. Reopen the timesheet to change the lock.');
  }
  const shouldLock = locked === true || String(locked) === 'true';
  if (shouldLock) {
    session.locked = true;
    session.lockReason = 'admin_locked';
    session.lockedAt = new Date().toISOString();
    session.lockedBy = toPublicId(reqUser?.id);
    delete session.unlockedAt;
    delete session.unlockedBy;
    return session;
  }
  session.locked = false;
  delete session.lockReason;
  delete session.lockedTimesheetId;
  session.unlockedAt = new Date().toISOString();
  session.unlockedBy = toPublicId(reqUser?.id);
  return session;
}

function assertActivityNotTimesheetLocked(activity = {}, label = 'This activity') {
  const entries = Array.isArray(activity?.entries) ? activity.entries : [];
  const entryLocked = entries.some((entry) =>
    isActivityEntryTimesheetLocked(entry) && String(entry?.lockReason || '') === 'timesheet_approved'
  );
  const parentLocked = (activity?.locked === true || String(activity?.locked) === 'true')
    && String(activity?.lockReason || '') === 'timesheet_approved';
  if (!entryLocked && !parentLocked) return;
  throw new Error(`${label} is locked by an approved timesheet and cannot be deleted or structurally modified. Reopen the timesheet first.`);
}

async function assertClassSessionsNotReferencedByApprovedTimesheets({ classId, orgId, label, reqUser }) {
  const normalizedClassId = normalizeId(classId);
  if (!normalizedClassId) return;
  const sessions = await schoolDataService.getClassSessions(normalizedClassId, reqUser);
  for (const session of Array.isArray(sessions) ? sessions : []) {
    const sessionId = normalizeId(session?.sessionId || session?.id);
    if (!sessionId) continue;
    // eslint-disable-next-line no-await-in-loop
    await assertSourceNotReferenced({
      orgId,
      sourceType: 'classSession',
      sourceRef: { classId: normalizedClassId, sessionId },
      label: label || 'This class',
      reqUser
    });
  }
}

async function assertSessionStatusNotReferenced({ statusCode, orgId, label, reqUser }) {
  const normalizedCode = String(statusCode || '').trim().toLowerCase();
  if (!normalizedCode) return;
  const classes = await schoolDataService.fetchAllData('classes', {}, reqUser);
  const scoped = (Array.isArray(classes) ? classes : []).filter((row) => !orgId || idsEqual(row?.orgId, orgId));
  for (const classRow of scoped) {
    const classId = normalizeId(classRow?.id);
    if (!classId) continue;
    // eslint-disable-next-line no-await-in-loop
    const sessions = await schoolDataService.getClassSessions(classId, reqUser);
    for (const session of Array.isArray(sessions) ? sessions : []) {
      const code = String(session?.status || '').trim().toLowerCase();
      if (code !== normalizedCode) continue;
      const sessionId = normalizeId(session?.sessionId || session?.id);
      if (!sessionId) continue;
      // eslint-disable-next-line no-await-in-loop
      await assertSourceNotReferenced({
        orgId,
        sourceType: 'classSession',
        sourceRef: { classId, sessionId },
        label: label || 'This session status',
        reqUser
      });
    }
  }
}

module.exports = {
  GUARD_MIN_STATUS,
  TIMESHEET_STATUS_RANK,
  meetsMinTimesheetStatus,
  parseActivitySessionId,
  parseReportReflectionSessionId,
  collectRefsFromEntry,
  collectTimesheetSourceRefs,
  reconcileWorkSessionLocks,
  loadActivityLockSnapshot,
  getActivityEntrySubmittedTimesheetLockMap,
  syncActivityEntryTimesheetLocksFromSubmittedRefs,
  repairActivityEntryTimesheetLocksIfNeeded,
  repairActivityTimesheetLocksIfNeeded,
  reinforceActivityTimesheetLocksIfNeeded,
  reconcileActivityEntriesForTimesheetRefs,
  dedupeActivityEntryRefsFromSourceRefs,
  resolveActivityRefPersonId,
  findTimesheetsReferencingSource,
  buildTimesheetBlockers,
  assertSourceNotReferenced,
  assertPeriodHasNoTimesheets,
  assertClassHasNoLockedSessions,
  assertClassSessionsNotReferencedByApprovedTimesheets,
  assertClassSessionLedgerPreservesTimesheetLocks,
  assertSessionStatusNotReferenced,
  assertActivityNotTimesheetLocked,
  assertSessionNotTimesheetLocked,
  SESSION_TIMESHEET_LOCK_MUTATION_SCOPE,
  collectSessionTimesheetRestrictedMutationScopes,
  assertSessionTimesheetLockAllowsMutationScopes,
  isSessionTimesheetApprovedLock,
  applySessionAdminLock,
  isSessionTimesheetLocked,
  isActivityTimesheetLocked,
  isActivityEntryTimesheetLocked,
  isAssigneeTimesheetLocked,
  lockActivityAssignees,
  lockActivitySources,
  lockSourcesForApprovedTimesheet,
  dedupeSourceRefs,
  lockReconciliationSourceRefs,
  unlockSourcesForTimesheet,
  assertActivityAssigneeNotReferencedBySubmittedTimesheet,
  entryHasTimesheetApprovedLock,
  isOrphanTimesheetLock,
  entryHasOrphanTimesheetLock,
  listOrphanTimesheetLockedActivityEntries,
  listExistingTimesheetIds,
  forceUnlockActivityEntryTimesheetLocks,
  forceUnlockAllActivityTimesheetLocks,
  forceUnlockImportStampedActivityEntries,
  forceUnlockImportBatchActivityEntries,
  forceUnlockActivityEntryIdsTimesheetLocks
};
