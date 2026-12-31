const schoolDataService = require('./schoolDataService');
const activityAssigneeTimingService = require('./activityAssigneeTimingService');
const activityEntryIdService = require('./activityEntryIdService');
const schoolDependencyService = require('./schoolDependencyService');
const timesheetPeriodNavigationService = require('./timesheetPeriodNavigationService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual } = requireCoreModule('MVC/utils/idAdapter');
const activityModel = require('../../models/school/activityModel');
const activityCategoryModel = require('../../models/school/activityCategoryModel');
const schoolIdentityLookupService = require('./schoolIdentityLookupService');

function normalizeEvaluationType(value) {
  try {
    return activityModel.normalizeEvaluationType(value || 'attendance');
  } catch (_error) {
    return 'attendance';
  }
}

function normalizeCompletionStatus(assignee = {}) {
  return normalizeStatus(assignee.completionStatus, 'pending');
}

const ENTRY_TIMESHEET_EDITABLE_FIELDS = ['title', 'location', 'notes'];
const ENTRY_TIMESHEET_CORE_LOCKED_FIELDS = ['date', 'startTime', 'endTime', 'durationHours', 'status'];

function isAssigneeTimesheetLocked(assignee = {}) {
  if (assignee?.locked === true || String(assignee?.locked) === 'true') {
    return String(assignee?.lockReason || '') === 'timesheet_approved';
  }
  return false;
}

function entryHasTimesheetLockedAssignee(entry = {}) {
  const assignees = Array.isArray(entry?.assignees) ? entry.assignees : [];
  return assignees.some(isAssigneeTimesheetLocked);
}

function getEntryLockedAssigneeIds(entry = {}) {
  const assignees = Array.isArray(entry?.assignees) ? entry.assignees : [];
  return new Set(assignees
    .filter(isAssigneeTimesheetLocked)
    .map((row) => normalizeId(row.personId))
    .filter(Boolean));
}

function isWorkSessionAssigneeLocked(entry = {}, assignee = {}) {
  if (isAssigneeTimesheetLocked(assignee)) return true;
  const assignees = (Array.isArray(entry?.assignees) ? entry.assignees : [])
    .filter((row) => row && typeof row === 'object');
  if (assignees.length > 1) return false;
  if (schoolDependencyService.isActivityEntryTimesheetLocked(entry)) {
    const reason = String(entry?.lockReason || '').trim();
    if (reason === 'timesheet_approved' || normalizeId(entry?.lockedTimesheetId)) return true;
  }
  return false;
}

function activityHasLockedAssigneeRows(activity = {}) {
  const entries = Array.isArray(activity.entries) ? activity.entries : [];
  for (const entry of entries) {
    const assignees = Array.isArray(entry.assignees) ? entry.assignees : [];
    if (assignees.some(isAssigneeTimesheetLocked)) return true;
    if (schoolDependencyService.isActivityEntryTimesheetLocked(entry)
      && String(entry?.lockReason || '') === 'timesheet_approved') {
      return true;
    }
  }
  if ((activity?.locked === true || String(activity?.locked) === 'true')
    && String(activity?.lockReason || '') === 'timesheet_approved') {
    return true;
  }
  return false;
}

function dedupeStatHolidayActivitySessionsForPerson(sessions = []) {
  const byKey = new Map();
  const nonStat = [];
  (Array.isArray(sessions) ? sessions : []).forEach((row) => {
    const statHolidayId = normalizeId(row?.statHolidayId);
    if (!statHolidayId) {
      nonStat.push(row);
      return;
    }
    const schemeId = normalizeId(row?.statHolidaySchemeId) || 'equilibrium_school';
    const key = `${schemeId}|${statHolidayId}|${normalizeId(row?.date)}`;
    const prior = byKey.get(key);
    const rowHours = Number(row?.timesheetHours ?? row?.hours ?? 0);
    const priorHours = Number(prior?.timesheetHours ?? prior?.hours ?? 0);
    if (!prior || rowHours > priorHours) {
      byKey.set(key, row);
    }
  });
  return [...nonStat, ...byKey.values()];
}

function resolveActivityTimesheetEntryHours(activity = {}, assignee = {}, entry = {}) {
  const statHolidayId = normalizeId(assignee?.statHolidayId || entry?.statHolidayId);
  const statHolidayPersonId = normalizeId(assignee?.statHolidayPersonId || entry?.statHolidayPersonId);
  if (statHolidayId || statHolidayPersonId) {
    const paidHours = Number(assignee?.paidHours);
    return Number.isFinite(paidHours) && paidHours >= 0 ? Number(paidHours.toFixed(2)) : 0;
  }
  const hasImportAssigneeTrace = Boolean(
    normalizeId(assignee?.legacyImportBatchId)
    || normalizeId(assignee?.legacyImportClassName)
    || normalizeId(assignee?.legacyImportPersonId)
  );
  if (hasImportAssigneeTrace) {
    const importPaidHours = Number(assignee?.paidHours);
    return Number.isFinite(importPaidHours) && importPaidHours >= 0
      ? Number(importPaidHours.toFixed(2))
      : 0;
  }
  if (assignee.paid === false || assignee.status === 'absent') return 0;
  return Number(assignee.paidHours ?? (activityAssigneeTimingService.scheduledHours(assignee, entry) || entry.durationHours || 0));
}

function isAssigneeTimesheetCountableStatus(status) {
  const normalized = normalizeStatus(status, 'attended');
  return normalized === 'attended' || normalized === 'excused';
}

function isAssigneeEligibleForTimesheet(activity = {}, assignee = {}) {
  const status = normalizeStatus(assignee.status, 'attended');
  const type = normalizeEvaluationType(activity.evaluationType);
  if (type === 'completion') {
    return normalizeCompletionStatus(assignee) === 'completed';
  }
  if (!isAssigneeTimesheetCountableStatus(status)) return false;
  if (activity.paid === true) {
    if (status === 'excused') return true;
    return status === 'attended' && assignee.paid !== false;
  }
  return isAssigneeTimesheetCountableStatus(status);
}

function normalizeId(value) {
  return String(value || '').trim();
}

function getActiveOrgId(reqUser = {}) {
  return normalizeId(reqUser.activeOrgId || reqUser.orgId || reqUser.organizationId);
}

function belongsToOrg(row = {}, orgId = '') {
  return !orgId || idsEqual(row?.orgId, orgId);
}

function normalizeStatus(value, fallback = '') {
  return String(value || fallback || '').trim().toLowerCase();
}

function isRecordedAttendanceStatus(status) {
  return ['attended', 'absent', 'excused'].includes(normalizeStatus(status, ''));
}

function normalizeActivityVisibilityScope(value) {
  return activityModel.normalizeActivityVisibilityScope(value);
}

function isActiveIdentity(row = {}) {
  const status = normalizeStatus(row.status || row.state || row.lifecycleStatus, 'active');
  return !['archived', 'deleted', 'inactive', 'disabled', 'removed'].includes(status);
}

function formatPersonName(person = {}, fallback = '') {
  const preferred = normalizeId(person.preferredName || person.name?.preferred);
  if (preferred) return preferred;
  const first = normalizeId(person.firstName || person.name?.first);
  const last = normalizeId(person.lastName || person.name?.last);
  return [first, last].filter(Boolean).join(' ') || normalizeId(person.displayName || person.name) || fallback;
}

async function enrichActivityAttendeeNames(activity = {}, reqUser) {
  const normalized = normalizeActivityRecord(activity);
  const entries = getActivityEntries(normalized);
  const attendees = normalizeActivityAssigneeRows(normalized.attendees);
  const entryAssignees = entries.flatMap((entry) => normalizeActivityAssigneeRows(entry.assignees));
  if (!attendees.length && !entryAssignees.length) return normalized;
  const personIds = [...new Set([...attendees, ...entryAssignees].map((row) => normalizeId(row.personId)).filter(Boolean))];
  if (!personIds.length) return normalized;
  let persons = [];
  try {
    const payload = await schoolIdentityLookupService.listSchoolPersons({
      reqUser,
      requireSchoolRole: false,
      query: { limit: 1000 }
    });
    persons = payload.allRows || payload.rows || [];
  } catch (_error) {
    persons = [];
  }
  const personMap = new Map((Array.isArray(persons) ? persons : [])
    .map((person) => [normalizeId(person.id || person.personId), person])
    .filter(([id]) => personIds.includes(id)));
  const enrichAssignee = (assignee) => {
    if (!assignee || typeof assignee !== 'object') return null;
    const personId = normalizeId(assignee.personId);
    if (!personId) return null;
    const person = personMap.get(personId);
    const personName = person ? formatPersonName(person, assignee.personName || personId) : (assignee.personName || personId);
    return { ...assignee, personName };
  };
  return {
    ...normalized,
    attendees: attendees.map(enrichAssignee).filter(Boolean),
    entries: entries.map((entry) => ({
      ...entry,
      assignees: normalizeActivityAssigneeRows(entry.assignees).map(enrichAssignee).filter(Boolean)
    }))
  };
}

function parseJsonArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (_error) {
    return [];
  }
}

function normalizePersonIdList(value) {
  const source = Array.isArray(value) ? value : parseJsonArray(value);
  const seen = new Set();
  return source
    .map((item) => normalizeId(
      typeof item === 'string'
        ? item
        : (item?.personId || item?.id || item?.value || item?.person?.id || '')
    ))
    .filter((personId) => {
      if (!personId || seen.has(personId)) return false;
      seen.add(personId);
      return true;
    });
}

function listAssigneePersonIds(entries = []) {
  return [...new Set((Array.isArray(entries) ? entries : [])
    .flatMap((entry) => (Array.isArray(entry?.assignees) ? entry.assignees : []))
    .map((assignee) => normalizeId(assignee?.personId))
    .filter(Boolean))];
}

function collectActivityAssigneePersonIds(activity = {}) {
  const entries = getActivityEntries(activity);
  return [...new Set([
    ...listAssigneePersonIds(entries),
    ...listLegacyAttendeePersonIds(activity)
  ])];
}

function isActivityWorkSessionAssignee(activity = {}, personId) {
  const targetPersonId = normalizeId(personId);
  if (!targetPersonId) return false;
  return collectActivityAssigneePersonIds(activity).includes(targetPersonId);
}

function normalizeHiddenPersonIds(activity = {}, allowedPersonIds = [], excludedPersonIds = []) {
  const allowedSet = new Set(normalizePersonIdList(allowedPersonIds));
  const excludedSet = new Set(normalizePersonIdList(excludedPersonIds));
  return normalizePersonIdList(activity?.hiddenPersonIds || activity?.hiddenPersons || [])
    .filter((personId) => allowedSet.has(personId) && !excludedSet.has(personId));
}

function isPersonHiddenFromTimesheetSelection(activity = {}, personId) {
  const targetPersonId = normalizeId(personId);
  if (!targetPersonId) return false;
  const hiddenSet = new Set(normalizeHiddenPersonIds(
    activity,
    activity?.allowedPersonIds || [],
    activity?.excludedPersonIds || []
  ));
  return hiddenSet.has(targetPersonId);
}

function isActivityShownInTimesheetManualSelection(activity = {}) {
  return activity.showInTimesheetActivities !== false;
}

function isPersonEligibleForManualTimesheetActivity(activity = {}, personId) {
  if (!isActivityShownInTimesheetManualSelection(activity)) return false;
  if (isPersonHiddenFromTimesheetSelection(activity, personId)) return false;
  return isPersonEligibleForActivity(activity, personId);
}

function listLegacyAttendeePersonIds(activity = {}) {
  return normalizePersonIdList(activity?.attendees || []);
}

function getEffectiveActivityAllowedIds(activity = {}, orgPersonPool = []) {
  const visibilityScope = normalizeActivityVisibilityScope(activity.visibilityScope || activity.calendarScope || activity.scope);
  const normalizedEntries = getActivityEntries(activity);
  const normalizedActivity = {
    ...activity,
    entries: normalizedEntries,
    allowedPersonIds: normalizePersonIdList(activity.allowedPersonIds || activity.allowedPersons || []),
    excludedPersonIds: normalizePersonIdList(activity.excludedPersonIds || activity.excludedPersons || [])
  };
  if (visibilityScope === 'individual' && !normalizedActivity.allowedPersonIds.length) {
    normalizedActivity.allowedPersonIds = [...new Set([
      ...listAssigneePersonIds(normalizedEntries),
      ...listLegacyAttendeePersonIds(activity)
    ])];
  }
  return activityModel.resolveActivityScopeAllowedSet(normalizedActivity, orgPersonPool);
}

function getEffectiveEntryAllowedIds(activity = {}, entry = {}, orgPersonPool = []) {
  const normalizedEntry = {
    ...(entry || {}),
    excludedPersonIds: normalizePersonIdList(entry?.excludedPersonIds || entry?.excludedPersons || [])
  };
  return activityModel.resolveEntryEligibleSet({
    ...activity,
    allowedPersonIds: normalizePersonIdList(activity?.allowedPersonIds || activity?.allowedPersons || []),
    excludedPersonIds: normalizePersonIdList(activity?.excludedPersonIds || activity?.excludedPersons || []),
    entries: getActivityEntries(activity)
  }, normalizedEntry, orgPersonPool);
}

function isPersonEligibleForActivity(activity = {}, personId, orgPersonPool = []) {
  const targetPersonId = normalizeId(personId);
  if (!targetPersonId) return false;
  const pool = Array.isArray(orgPersonPool) && orgPersonPool.length
    ? orgPersonPool
    : [{ id: targetPersonId, personId: targetPersonId }];
  return new Set(getEffectiveActivityAllowedIds(activity, pool)).has(targetPersonId);
}

function resolveActivityEntryPersonRole(attendee = {}) {
  const tokens = [
    attendee.personRole,
    attendee.matchedRole,
    attendee.role,
    ...(Array.isArray(attendee.roles) ? attendee.roles : [])
  ]
    .filter(Boolean)
    .map((value) => String(value).trim().toLowerCase());
  for (const token of tokens) {
    if (token.includes('staff') && !token.includes('teacher')) return 'staff';
    if (token.includes('teacher')) return 'teacher';
    if (token === 'staff') return 'staff';
  }
  return '';
}

function isPersonEligibleForEntry(activity = {}, entry = {}, personId, orgPersonPool = []) {
  const targetPersonId = normalizeId(personId);
  if (!targetPersonId) return false;
  const pool = Array.isArray(orgPersonPool) && orgPersonPool.length
    ? orgPersonPool
    : [{ id: targetPersonId, personId: targetPersonId }];
  return new Set(getEffectiveEntryAllowedIds(activity, entry, pool)).has(targetPersonId);
}

function normalizeActivityAssigneeRows(rows = []) {
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row && typeof row === 'object')
    .map((row) => {
      const personId = normalizeId(row.personId || row.id);
      if (!personId) return null;
      return {
        ...row,
        personId,
        personName: row.personName || row.displayName || row.name || personId
      };
    })
    .filter(Boolean);
}

function copyTimesheetLockFields(source = {}, target = {}) {
  if (source?.locked === true || String(source?.locked) === 'true') {
    target.locked = true;
    if (source.lockedAt) target.lockedAt = source.lockedAt;
    if (source.lockedBy) target.lockedBy = source.lockedBy;
    if (source.lockReason) target.lockReason = source.lockReason;
    if (source.lockedTimesheetId) target.lockedTimesheetId = source.lockedTimesheetId;
    if (source.unlockedAt) target.unlockedAt = source.unlockedAt;
    if (source.unlockedBy) target.unlockedBy = source.unlockedBy;
    if (source.forceUnlockReason) target.forceUnlockReason = source.forceUnlockReason;
  }
  return target;
}

function pickLegacyImportTraceFields(entry = {}) {
  const fields = [
    'legacyEntryId',
    'legacyImportBatchId',
    'legacyImportPersonId',
    'legacyImportPeriodId',
    'legacyImportSourceFileName',
    'legacyImportRowIndex',
    'legacyImportClassName',
    'statHolidayId',
    'statHolidayPeriodId',
    'statHolidayPersonId'
  ];
  const out = {};
  fields.forEach((field) => {
    const value = entry?.[field];
    if (value == null || String(value).trim() === '') return;
    out[field] = value;
  });
  return out;
}

function isStatutoryHolidayPayableActivity(activity = {}) {
  return /STATUTORY HOLIDAY/i.test(String(activity?.title || activity?.name || '').trim());
}

function looksLikeStatHolidayDayEntry(entry = {}) {
  if (normalizeId(entry?.statHolidayId) || normalizeId(entry?.statHolidayPersonId)) return true;
  const notes = String(entry?.notes || '').trim().toLowerCase();
  if (notes.includes('statutory holiday')) return true;
  const start = String(entry?.startTime || '').trim();
  const end = String(entry?.endTime || '').trim();
  const hours = Number(Number(entry?.durationHours || 0).toFixed(2));
  return start === '08:00' && end === '20:00' && hours === 12;
}

function isStatHolidayActivityEntry(activity = {}, entry = {}) {
  return isStatutoryHolidayPayableActivity(activity) || looksLikeStatHolidayDayEntry(entry);
}

function shouldIncludeActivityEntryOnSchoolCalendar(activity = {}, entry = {}) {
  if (!isStatHolidayActivityEntry(activity, entry)) return true;
  return isActivityShownInTimesheetManualSelection(activity);
}

function assigneeHasStatHolidayStamp(assignee = {}) {
  return Boolean(normalizeId(assignee?.statHolidayId) || normalizeId(assignee?.statHolidayPersonId));
}

function resolveStatHolidayActivityEntryAssignees(entry = {}, assignees = []) {
  const list = normalizeActivityAssigneeRows(assignees);
  if (!list.length) return [];
  const entryHolidayId = normalizeId(entry?.statHolidayId);
  return list.filter((assignee) => {
    if (!assigneeHasStatHolidayStamp(assignee)) return false;
    if (!entryHolidayId) return false;
    return idsEqual(assignee.statHolidayId, entryHolidayId);
  });
}

function normalizeActivityEntry(entry = {}, activity = {}, index = 0) {
  const assignees = normalizeActivityAssigneeRows(parseJsonArray(entry.assignees));
  const fallbackAssignees = normalizeActivityAssigneeRows(parseJsonArray(entry.attendees));
  const startTime = normalizeId(entry.startTime || activity.startTime);
  const endTime = normalizeId(entry.endTime || activity.endTime);
  const durationHours = Number(entry.durationHours || calculateDurationHours(startTime, endTime) || 0);
  const entryStatHolidayId = normalizeId(entry.statHolidayId);
  const statHolidayEntry = isStatHolidayActivityEntry(activity, entry);
  const hasExplicitAssigneeList = Array.isArray(entry.assignees)
    || (typeof entry.assignees === 'string' && String(entry.assignees).trim() !== '');
  let resolvedAssignees;
  if (assignees.length) {
    resolvedAssignees = statHolidayEntry
      ? resolveStatHolidayActivityEntryAssignees(entry, assignees)
      : assignees;
  } else if (statHolidayEntry || entryStatHolidayId) {
    resolvedAssignees = [];
  } else if (hasExplicitAssigneeList) {
    resolvedAssignees = [];
  } else {
    resolvedAssignees = fallbackAssignees.length
      ? fallbackAssignees
      : normalizeActivityAssigneeRows(parseJsonArray(activity.attendees));
  }
  return copyTimesheetLockFields(entry, {
    ...pickLegacyImportTraceFields(entry),
    entryId: normalizeId(entry.entryId || entry.id || `ENTRY-${index + 1}`),
    title: normalizeId(entry.title),
    date: normalizeId(entry.date || entry.activityDate || entry.startDate || activity.date || activity.activityDate || activity.startDate),
    startTime,
    endTime,
    durationHours,
    location: normalizeId(entry.location || activity.location),
    notes: normalizeId(entry.notes),
    status: normalizeStatus(entry.status, 'posted') || 'posted',
    excludedPersonIds: normalizePersonIdList(entry.excludedPersonIds || entry.excludedPersons || []),
    assignees: resolvedAssignees
  });
}

function getActivityEntries(activity = {}) {
  if (Array.isArray(activity.entries) && activity.entries.length === 0) {
    return [];
  }
  const entries = parseJsonArray(activity.entries);
  if (entries.length) {
    return entries.map((entry, index) => normalizeActivityEntry(entry, activity, index));
  }
  return [normalizeActivityEntry({
    entryId: 'ENTRY-1',
    title: '',
    date: activity.date || activity.activityDate || activity.startDate,
    startTime: activity.startTime,
    endTime: activity.endTime,
    durationHours: activity.durationHours,
    location: activity.location,
    notes: '',
    status: 'posted',
    assignees: parseJsonArray(activity.attendees)
  }, activity, 0)];
}

function flattenActivityAssignees(entries = []) {
  const byPersonId = new Map();
  entries.forEach((entry) => {
    (Array.isArray(entry.assignees) ? entry.assignees : []).forEach((assignee) => {
      if (!assignee || typeof assignee !== 'object') return;
      const personId = normalizeId(assignee.personId);
      if (!personId) return;
      const existing = byPersonId.get(personId);
      if (!existing) {
        byPersonId.set(personId, { ...assignee });
        return;
      }
      const roles = [...new Set([...(existing.roles || []), ...(assignee.roles || [])].filter(Boolean))];
      byPersonId.set(personId, {
        ...existing,
        personName: existing.personName || assignee.personName || personId,
        roles: roles.length ? roles : existing.roles,
        role: existing.role || assignee.role,
        paid: existing.paid !== false || assignee.paid !== false,
        paidHours: Number(((Number(existing.paidHours) || 0) + (Number(assignee.paidHours) || 0)).toFixed(2))
      });
    });
  });
  return [...byPersonId.values()];
}

function normalizeActivityRecord(activity = {}) {
  const parsedAttendees = parseJsonArray(activity.attendees);
  const usesExplicitEntryList = Array.isArray(activity.entries);
  const entries = getActivityEntries(activity);
  const firstEntry = entries[0] || {};
  const attendees = parsedAttendees.length ? normalizeActivityAssigneeRows(parsedAttendees) : flattenActivityAssignees(entries);
  const visibilityScope = normalizeActivityVisibilityScope(activity.visibilityScope || activity.calendarScope || activity.scope);
  const excludedPersonIds = normalizePersonIdList(activity.excludedPersonIds || activity.excludedPersons || []);
  let allowedPersonIds = normalizePersonIdList(activity.allowedPersonIds || activity.allowedPersons || []);
  if (visibilityScope === 'individual' && !allowedPersonIds.length) {
    allowedPersonIds = [...new Set([
      ...listAssigneePersonIds(entries),
      ...listLegacyAttendeePersonIds(activity)
    ])];
  }
  const excludedSet = new Set(excludedPersonIds);
  allowedPersonIds = allowedPersonIds.filter((personId) => !excludedSet.has(personId));
  const hiddenPersonIds = normalizeHiddenPersonIds(activity, allowedPersonIds, excludedPersonIds);
  const computedTotalDurationHours = Number(entries.reduce((sum, entry) => {
    return sum + (Number(entry.durationHours) || 0);
  }, 0).toFixed(2));
  return {
    ...activity,
    date: usesExplicitEntryList
      ? (firstEntry.date || '')
      : (activity.date || firstEntry.date || ''),
    startTime: usesExplicitEntryList
      ? (firstEntry.startTime || '')
      : (activity.startTime || firstEntry.startTime || ''),
    endTime: usesExplicitEntryList
      ? (firstEntry.endTime || '')
      : (activity.endTime || firstEntry.endTime || ''),
    durationHours: usesExplicitEntryList
      ? (entries.length ? Number(firstEntry.durationHours || 0) : 0)
      : Number(activity.durationHours || firstEntry.durationHours || 0),
    totalDurationHours: usesExplicitEntryList
      ? computedTotalDurationHours
      : Number(activity.totalDurationHours || computedTotalDurationHours || 0),
    evaluationType: normalizeEvaluationType(activity.evaluationType),
    visibilityScope,
    allowedPersonIds,
    excludedPersonIds,
    hiddenPersonIds,
    showInTimesheetActivities: isActivityShownInTimesheetManualSelection(activity),
    attendees,
    entries
  };
}

function enforceScopePersonRules(existing = {}, nextData = {}) {
  const assigneeIds = new Set(collectActivityAssigneePersonIds(nextData));
  const priorAllowed = new Set(normalizePersonIdList(existing.allowedPersonIds || existing.allowedPersons || []));
  const nextAllowed = new Set(normalizePersonIdList(nextData.allowedPersonIds || nextData.allowedPersons || []));
  for (const personId of priorAllowed) {
    if (nextAllowed.has(personId)) continue;
    if (assigneeIds.has(personId)) {
      throw new Error(`Allowed person ${personId} is assigned to a work session and cannot be removed. Hide them from timesheet selection instead.`);
    }
  }
  const nextExcluded = normalizePersonIdList(nextData.excludedPersonIds || nextData.excludedPersons || []);
  for (const personId of nextExcluded) {
    if (assigneeIds.has(personId)) {
      throw new Error(`Person ${personId} is assigned to a work session and cannot be excluded.`);
    }
  }
}

function calculateDurationHours(startTime, endTime) {
  if (!startTime || !endTime) return 0;
  const [sh, sm] = String(startTime).split(':').map(Number);
  const [eh, em] = String(endTime).split(':').map(Number);
  if (![sh, sm, eh, em].every(Number.isFinite)) return 0;
  const start = (sh * 60) + sm;
  const end = (eh * 60) + em;
  if (end <= start) return 0;
  return Number(((end - start) / 60).toFixed(2));
}

async function loadActivityLookups(reqUser) {
  const [categories, departments] = await Promise.all([
    schoolDataService.fetchAllData('activityCategories', {}, reqUser),
    schoolDataService.fetchAllData('departments', {}, reqUser)
  ]);
  const categoryMap = new Map((Array.isArray(categories) ? categories : []).map((row) => [normalizeId(row.id), row]));
  const departmentMap = new Map((Array.isArray(departments) ? departments : []).map((row) => [normalizeId(row.id), row]));
  return { categories, departments, categoryMap, departmentMap };
}

async function listActivitiesForOrg(orgId, reqUser, query = {}, accessContext = {}) {
  const rows = await schoolDataService.fetchData('activities', query, reqUser, accessContext);
  return (Array.isArray(rows) ? rows : []).filter((row) => belongsToOrg(row, orgId));
}

function enrichActivity(activity = {}, lookups = {}) {
  const normalized = normalizeActivityRecord(activity);
  const category = lookups.categoryMap?.get(normalizeId(normalized.categoryId));
  const department = lookups.departmentMap?.get(normalizeId(normalized.departmentId));
  return {
    ...normalized,
    categoryName: normalized.categoryName || category?.name || normalized.categoryId || '',
    departmentName: normalized.departmentName || department?.name || department?.code || normalized.departmentId || '',
    durationHours: Number(normalized.durationHours || calculateDurationHours(normalized.startTime, normalized.endTime) || 0),
    totalDurationHours: Number(normalized.totalDurationHours || normalized.durationHours || 0)
  };
}

async function listActivityCategories({ orgId, reqUser, includeInactive = false } = {}) {
  const rows = await schoolDataService.fetchAllData('activityCategories', {}, reqUser);
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => belongsToOrg(row, orgId))
    .filter((row) => includeInactive || row.active !== false)
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}

async function listActivities({ orgId, reqUser, query = {}, accessContext = {}, workSessionFilters } = {}) {
  if (workSessionFilters) {
    const { isMongoBackendActive } = requireCoreModule('MVC/infrastructure/runtime/dataBackendRuntime');
    if (isMongoBackendActive()) {
      const { buildSchoolListScope } = require('./schoolDataScopeBuilder');
      return require('../../repositories/school').activities.listWorkSessionActivities({
        orgId, scope: buildSchoolListScope(reqUser, { accessContext }), filters: workSessionFilters
      });
    }
    return listActivitiesForOrg(orgId, reqUser, { limit: 0 }, accessContext);
  }
  const lookups = await loadActivityLookups(reqUser);
  const rows = await listActivitiesForOrg(orgId, reqUser, query, accessContext);
  return rows
    .map((row) => enrichActivity(row, lookups))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(a.startTime || '').localeCompare(String(b.startTime || '')));
}

async function getActivity(id, reqUser, accessContext = {}, { raw = false } = {}) {
  let activity = await schoolDataService.getDataById('activities', id, reqUser, accessContext);
  if (!activity) return null;
  if (raw) return activity;
  activity = await schoolDependencyService.reinforceActivityTimesheetLocksIfNeeded({ activity, reqUser });
  const lookups = await loadActivityLookups(reqUser);
  return enrichActivityAttendeeNames(enrichActivity(activity, lookups), reqUser);
}

function buildActivityEntryIdPresenceSet(entries = []) {
  const ids = new Set();
  (Array.isArray(entries) ? entries : []).forEach((entry) => {
    const entryId = normalizeId(entry?.entryId);
    if (entryId) ids.add(entryId);
    const legacyEntryId = normalizeId(entry?.legacyEntryId);
    if (legacyEntryId) ids.add(legacyEntryId);
  });
  return ids;
}

function resolveExistingActivityEntry(existingEntries, nextEntry) {
  if (!existingEntries || !nextEntry) return null;
  const entryId = normalizeId(nextEntry.entryId);
  if (entryId && existingEntries.has(entryId)) {
    return existingEntries.get(entryId);
  }
  const legacyEntryId = normalizeId(nextEntry.legacyEntryId);
  if (legacyEntryId && existingEntries.has(legacyEntryId)) {
    return existingEntries.get(legacyEntryId);
  }
  return null;
}

function formatWorkSessionLabel(entry = {}, prior = {}) {
  const title = String(entry?.title || prior?.title || '').trim();
  if (title) return `"${title}"`;
  const legacyId = normalizeId(entry?.legacyEntryId || prior?.legacyEntryId);
  if (legacyId) return legacyId;
  return normalizeId(entry?.entryId || prior?.entryId) || 'this work session';
}

function formatAssigneeLockLabel(personId, assigneeRow = {}) {
  const name = String(assigneeRow?.personName || assigneeRow?.displayName || '').trim();
  if (name && normalizeId(name) !== normalizeId(personId)) return name;
  if (name) return name;
  return 'An assigned person';
}

function mergeMissingLockedAssignees(existing = {}, nextData = {}) {
  const existingEntries = new Map(
    (Array.isArray(existing.entries) ? existing.entries : []).map((entry) => [normalizeId(entry.entryId), entry])
  );
  const entries = (Array.isArray(nextData.entries) ? nextData.entries : []).map((entry) => {
    const prior = resolveExistingActivityEntry(existingEntries, entry);
    if (!prior) return entry;
    const nextAssignees = normalizeActivityAssigneeRows(entry.assignees);
    const nextByPerson = new Map(nextAssignees.map((row) => [normalizeId(row.personId), row]));
    const merged = [...nextAssignees];
    normalizeActivityAssigneeRows(prior.assignees).forEach((priorRow) => {
      if (!isAssigneeTimesheetLocked(priorRow)) return;
      const personId = normalizeId(priorRow.personId);
      if (!personId || nextByPerson.has(personId)) return;
      merged.push({ ...priorRow });
    });
    return { ...entry, assignees: merged };
  });
  return { ...nextData, entries };
}

function preserveActivityLockMetadata(existing = {}, nextData = {}) {
  const existingEntries = new Map(
    (Array.isArray(existing.entries) ? existing.entries : []).map((entry) => [normalizeId(entry.entryId), entry])
  );
  const mergeAssigneeLocks = (nextAssignees = [], priorAssignees = []) => {
    const priorByPerson = new Map(normalizeActivityAssigneeRows(priorAssignees)
      .map((row) => [normalizeId(row.personId), row]));
    return normalizeActivityAssigneeRows(nextAssignees).map((assignee) => {
      const prior = priorByPerson.get(normalizeId(assignee.personId));
      if (!prior || !isAssigneeTimesheetLocked(prior)) return assignee;
      return {
        ...assignee,
        completionStatus: prior.completionStatus || assignee.completionStatus,
        completedAt: prior.completedAt || assignee.completedAt,
        completedBy: prior.completedBy || assignee.completedBy,
        locked: prior.locked,
        lockedAt: prior.lockedAt,
        lockedBy: prior.lockedBy,
        lockReason: prior.lockReason,
        lockedTimesheetId: prior.lockedTimesheetId
      };
    });
  };
  const entries = (Array.isArray(nextData.entries) ? nextData.entries : []).map((entry) => {
    const prior = resolveExistingActivityEntry(existingEntries, entry);
    if (!prior) return entry;
    const assignees = mergeAssigneeLocks(entry.assignees, prior.assignees);
    if (!schoolDependencyService.isActivityEntryTimesheetLocked(prior)) {
      return { ...entry, assignees };
    }
    if (String(prior.lockReason || '') !== 'timesheet_approved') {
      return { ...entry, assignees };
    }
    return {
      ...entry,
      assignees,
      locked: prior.locked,
      lockedAt: prior.lockedAt,
      lockedBy: prior.lockedBy,
      lockReason: prior.lockReason,
      lockedTimesheetId: prior.lockedTimesheetId
    };
  });
  const locked = existing.locked === true
    || entries.some(schoolDependencyService.isActivityEntryTimesheetLocked)
    || entries.some((entry) => (Array.isArray(entry.assignees) ? entry.assignees : []).some(isAssigneeTimesheetLocked));
  return {
    ...nextData,
    entries,
    locked: locked || nextData.locked === true
  };
}

function enforceActivityLockRules(existing = {}, nextData = {}, personId = '') {
  const existingEntryCount = (Array.isArray(existing.entries) ? existing.entries : []).length;
  if (existingEntryCount > 0) {
    const beforeScope = normalizeActivityVisibilityScope(existing.visibilityScope);
    const afterScope = normalizeActivityVisibilityScope(nextData.visibilityScope);
    if (beforeScope !== afterScope) {
      throw new Error('Calendar scope cannot be changed after work sessions have been added.');
    }
  }
  const existingEntries = new Map(
    (Array.isArray(existing.entries) ? existing.entries : []).map((entry) => [normalizeId(entry.entryId), entry])
  );
  const nextIds = buildActivityEntryIdPresenceSet(nextData.entries);
  for (const [entryId, prior] of existingEntries.entries()) {
    if (nextIds.has(entryId)) continue;
    const entryLocked = schoolDependencyService.isActivityEntryTimesheetLocked(prior)
      && String(prior.lockReason || '') === 'timesheet_approved';
    if (entryLocked || entryHasTimesheetLockedAssignee(prior)) {
      throw new Error(`Work session ${formatWorkSessionLabel({}, prior)} is locked by an approved timesheet and cannot be removed.`);
    }
  }
  const parentFields = ['title', 'categoryId', 'departmentId', 'paid', 'visibilityScope', 'allowedPersonIds', 'excludedPersonIds', 'status'];
  if (activityHasLockedAssigneeRows(existing)) {
    const beforeType = normalizeEvaluationType(existing.evaluationType);
    const afterType = normalizeEvaluationType(nextData.evaluationType);
    if (beforeType !== afterType) {
      throw new Error('Evaluation type cannot be changed while timesheet-locked assignee rows exist.');
    }
  }
  if (existing.locked === true && String(existing.lockReason || '') === 'timesheet_approved') {
    parentFields.forEach((field) => {
      const before = JSON.stringify(existing[field] ?? null);
      const after = JSON.stringify(nextData[field] ?? null);
      if (before !== after) {
        throw new Error('This activity is locked by an approved timesheet and cannot be structurally modified.');
      }
    });
  }
  (Array.isArray(nextData.entries) ? nextData.entries : []).forEach((entry) => {
    const prior = resolveExistingActivityEntry(existingEntries, entry);
    if (!prior) return;
    const structuralFields = ['date', 'startTime', 'endTime', 'durationHours', 'status'];
    const structuralChanged = structuralFields.some((field) => String(prior[field] ?? '') !== String(entry[field] ?? ''));
    const priorAssignees = normalizeActivityAssigneeRows(prior.assignees);
    const nextAssignees = normalizeActivityAssigneeRows(entry.assignees);
    if (personId) {
      const ownRow = nextAssignees.find((row) => idsEqual(row.personId, personId));
      if (ownRow) {
        const original = priorAssignees.find((row) => idsEqual(row.personId, personId));
        activityAssigneeTimingService.protectedAssigneeTimes(original, original ? prior : entry, ownRow);
      }
    }
    const priorLockedByPerson = new Map(priorAssignees
      .filter(isAssigneeTimesheetLocked)
      .map((row) => [normalizeId(row.personId), row]));
    nextAssignees.forEach((assignee) => {
      const lockedPrior = priorLockedByPerson.get(normalizeId(assignee.personId));
      if (!lockedPrior) return;
      const changed = JSON.stringify({
        personId: assignee.personId,
        status: assignee.status,
        paid: assignee.paid,
        paidHours: assignee.paidHours,
        startTime: assignee.startTime || prior.startTime,
        endTime: assignee.endTime || prior.endTime,
        paidHoursMode: activityAssigneeTimingService.paidHoursMode(assignee, prior),
        manualPaidHours: assignee.manualPaidHours,
        notes: assignee.notes,
        completionStatus: assignee.completionStatus
      }) !== JSON.stringify({
        personId: lockedPrior.personId,
        status: lockedPrior.status,
        paid: lockedPrior.paid,
        paidHours: lockedPrior.paidHours,
        startTime: lockedPrior.startTime || prior.startTime,
        endTime: lockedPrior.endTime || prior.endTime,
        paidHoursMode: activityAssigneeTimingService.paidHoursMode(lockedPrior, prior),
        manualPaidHours: lockedPrior.manualPaidHours,
        notes: lockedPrior.notes,
        completionStatus: lockedPrior.completionStatus
      });
      if (changed) {
        throw new Error(`Assignee row for ${assignee.personName || assignee.personId} is locked by an approved timesheet and cannot be modified.`);
      }
    });

    const hasLockedAssignee = entryHasTimesheetLockedAssignee(prior);
    const entryTimesheetLocked = schoolDependencyService.isActivityEntryTimesheetLocked(prior)
      && String(prior.lockReason || '') === 'timesheet_approved';
    if (!hasLockedAssignee && !entryTimesheetLocked) return;

    if (structuralChanged) {
      throw new Error(`Work session ${formatWorkSessionLabel(entry, prior)} is locked by an approved timesheet and cannot be modified.`);
    }

    const lockedAssigneeIds = getEntryLockedAssigneeIds(prior);
    const nextPersonIds = new Set(nextAssignees.map((row) => normalizeId(row.personId)).filter(Boolean));
    for (const lockedId of lockedAssigneeIds) {
      if (!nextPersonIds.has(lockedId)) {
        const priorRow = priorAssignees.find((row) => normalizeId(row.personId) === lockedId) || {};
        throw new Error(`${formatAssigneeLockLabel(lockedId, priorRow)} is locked by an approved timesheet and cannot be removed from work session ${formatWorkSessionLabel(entry, prior)}.`);
      }
    }
  });
}

async function saveActivity(payload = {}, reqUser, options = {}) {
  const orgId = payload.orgId || getActiveOrgId(reqUser);
  const [category, department] = options.expectedCurrentFields
    ? await Promise.all([
      payload.categoryId && schoolDataService.getDataById('activityCategories', payload.categoryId, reqUser),
      payload.departmentId && schoolDataService.getDataById('departments', payload.departmentId, reqUser)
    ])
    : await loadActivityLookups(reqUser).then(({ categoryMap, departmentMap }) =>
      [categoryMap.get(normalizeId(payload.categoryId)), departmentMap.get(normalizeId(payload.departmentId))]);
  const data = activityModel.sanitizeActivityPayload({
    ...payload,
    orgId,
    categoryName: category?.name || payload.categoryName || '',
    departmentName: department?.name || department?.code || payload.departmentName || ''
  });
  const normalized = normalizeActivityRecord(data);
  const personIds = options.expectedCurrentFields ? [
    ...normalized.allowedPersonIds, ...normalized.excludedPersonIds,
    ...normalized.entries.flatMap((entry) => [
      ...entry.excludedPersonIds, ...entry.assignees.map((row) => row.personId)
    ])
  ] : undefined;
  const eligiblePersons = await getEligiblePersons({ orgId, reqUser, personIds, q: '' });
  const eligiblePersonIds = [...new Set((Array.isArray(eligiblePersons) ? eligiblePersons : [])
    .map((row) => normalizeId(row?.personId || row?.id))
    .filter(Boolean))];
  const eligibleSet = new Set(eligiblePersonIds);
  const activityExcludedSet = new Set(normalized.excludedPersonIds || []);
  const activityAllowedIds = getEffectiveActivityAllowedIds(normalized, eligiblePersonIds);
  const activityAllowedSet = new Set(activityAllowedIds);
  const scopeLabel = normalized.visibilityScope === 'individual' ? 'individual' : 'school';
  const persistedAllowedPersonIds = scopeLabel === 'individual'
    ? activityAllowedIds
    : (normalized.allowedPersonIds || []).filter((personId) => !activityExcludedSet.has(personId));
  if (scopeLabel === 'individual' && !activityAllowedIds.length) {
    throw new Error('Individual scope activities must include at least one allowed person.');
  }
  const invalidActivityPersonIds = [...new Set([
    ...(normalized.allowedPersonIds || []),
    ...(normalized.excludedPersonIds || [])
  ])].filter((personId) => !eligibleSet.has(personId));
  if (invalidActivityPersonIds.length) {
    throw new Error('Activity person controls include unknown people. Please refresh and reselect.');
  }
  const validatedEntries = getActivityEntries(normalized).map((entry) => {
    const entryExcludedIds = normalizePersonIdList(entry.excludedPersonIds || []);
    const invalidEntryExcluded = entryExcludedIds.filter((personId) => !eligibleSet.has(personId));
    if (invalidEntryExcluded.length) {
      throw new Error('Work session exclusions include unknown people. Please refresh and reselect.');
    }
    const nonSubsetExclusions = entryExcludedIds.filter((personId) => !activityAllowedSet.has(personId));
    if (nonSubsetExclusions.length) {
      throw new Error('Work session exclusions must be selected from activity-level eligible people.');
    }
    const entryExcludedSet = new Set(entryExcludedIds);
    const assignees = (Array.isArray(entry.assignees) ? entry.assignees : []).map((assignee) => ({
      ...assignee,
      personId: normalizeId(assignee?.personId)
    })).filter((assignee) => assignee.personId);
    const invalidAssignees = assignees.filter((assignee) => !eligibleSet.has(assignee.personId));
    if (invalidAssignees.length) {
      throw new Error('Assigned people include unknown school identities. Please refresh and reselect.');
    }
    const blockedAssignees = assignees.filter((assignee) => {
      if (isAssigneeTimesheetLocked(assignee)) return false;
      return !activityAllowedSet.has(assignee.personId) || entryExcludedSet.has(assignee.personId);
    });
    if (blockedAssignees.length) {
      const blockedName = formatAssigneeLockLabel(
        blockedAssignees[0]?.personId,
        blockedAssignees[0]
      );
      throw new Error(`Assigned person "${blockedName}" is excluded from this activity scope/session.`);
    }
    return {
      ...entry,
      excludedPersonIds: entryExcludedIds.filter((personId) => !activityExcludedSet.has(personId)),
      assignees
    };
  });
  const firstEntry = validatedEntries[0] || {};
  const totalDurationHours = Number(validatedEntries.reduce((sum, entry) => {
    return sum + (Number(entry.durationHours) || 0);
  }, 0).toFixed(2));
  let normalizedData = {
    ...normalized,
    allowedPersonIds: persistedAllowedPersonIds,
    excludedPersonIds: [...activityExcludedSet],
    hiddenPersonIds: normalizeHiddenPersonIds(
      normalized,
      persistedAllowedPersonIds,
      [...activityExcludedSet]
    ),
    entries: validatedEntries,
    attendees: flattenActivityAssignees(validatedEntries),
    date: firstEntry.date || normalized.date || '',
    startTime: firstEntry.startTime || normalized.startTime || '',
    endTime: firstEntry.endTime || normalized.endTime || '',
    durationHours: Number(firstEntry.durationHours || normalized.durationHours || 0),
    totalDurationHours
  };
  const targetActivityId = normalizeId(payload.id);
  if (targetActivityId && Array.isArray(normalizedData.entries)) {
    const ensuredEntries = activityEntryIdService.ensureActivityEntryIds(targetActivityId, normalizedData.entries);
    normalizedData.entries = ensuredEntries.entries;
  }
  if (payload.id) {
    const existing = await schoolDataService.getDataById('activities', payload.id, reqUser);
    if (existing) {
      normalizedData = mergeMissingLockedAssignees(existing, normalizedData);
      enforceScopePersonRules(existing, normalizedData);
      enforceActivityLockRules(existing, normalizedData, reqUser?.personId);
      const lockedData = preserveActivityLockMetadata(existing, normalizedData);
      return schoolDataService.updateData('activities', payload.id, lockedData, reqUser, options);
    }
    if (options.expectedCurrentFields) throw new Error('School activity not found.');
    return schoolDataService.updateData('activities', payload.id, normalizedData, reqUser);
  }
  enforceScopePersonRules({}, normalizedData);
  const created = await schoolDataService.addData('activities', normalizedData, reqUser);
  const createdId = normalizeId(created?.id);
  if (createdId && Array.isArray(created?.entries) && created.entries.length) {
    const ensuredEntries = activityEntryIdService.ensureActivityEntryIds(createdId, created.entries);
    if (ensuredEntries.reassigned > 0) {
      return schoolDataService.updateData('activities', createdId, { entries: ensuredEntries.entries }, reqUser);
    }
  }
  return created;
}

async function setShowInTimesheetActivities(activityId, showInTimesheetActivities, reqUser) {
  const targetId = normalizeId(activityId);
  if (!targetId) return null;
  const existing = await schoolDataService.getDataById('activities', targetId, reqUser);
  if (!existing) return null;
  const visible = showInTimesheetActivities !== false;
  if (isActivityShownInTimesheetManualSelection(existing) === visible) return existing;
  const next = normalizeActivityRecord({
    ...existing,
    showInTimesheetActivities: visible
  });
  return schoolDataService.updateData('activities', targetId, {
    ...existing,
    showInTimesheetActivities: next.showInTimesheetActivities
  }, reqUser);
}

async function saveActivityCategory(payload = {}, reqUser) {
  const orgId = payload.orgId || getActiveOrgId(reqUser);
  const data = activityCategoryModel.sanitizeCategoryPayload({ ...payload, orgId });
  if (payload.id) {
    return schoolDataService.updateData('activityCategories', payload.id, data, reqUser);
  }
  return schoolDataService.addData('activityCategories', data, reqUser);
}
function buildEligiblePersonSearchHaystack({ person = {}, row = {}, role = '', displayName = '' } = {}) {
  const personId = normalizeId(person.id || person.personId || row.personId);
  const firstName = normalizeId(person.firstName || person.name?.first);
  const lastName = normalizeId(person.lastName || person.name?.last);
  const preferredName = normalizeId(person.preferredName || person.name?.preferred);
  const personName = normalizeId(row.personName || person.personName || person.displayName);
  const fullLegalName = [firstName, lastName].filter(Boolean).join(' ');
  return [
    personId,
    displayName,
    personName,
    preferredName,
    firstName,
    lastName,
    fullLegalName,
    role,
    row.id
  ].join(' ').toLowerCase();
}

function matchesEligiblePersonQuery(haystack = '', query = '') {
  const normalizedHaystack = String(haystack || '').trim().toLowerCase();
  const normalizedQuery = String(query || '').trim().toLowerCase();
  if (!normalizedQuery) return true;
  if (normalizedHaystack.includes(normalizedQuery)) return true;
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  return tokens.length > 0 && tokens.every((token) => normalizedHaystack.includes(token));
}

async function getEligiblePersons({ orgId, reqUser, q = '', personIds, names } = {}) {
  const wanted = Array.isArray(personIds) ? new Set(personIds.map(normalizeId).filter(Boolean)) : null;
  if (wanted && !wanted.size) return [];
  const { isMongoBackendActive } = requireCoreModule('MVC/infrastructure/runtime/dataBackendRuntime');
  const readRoles = (entity) => wanted && isMongoBackendActive()
    ? require('../../repositories/school').activities.readWorkSessionRoles(entity, orgId, [...wanted])
    : schoolDataService.fetchAllData(entity, {}, reqUser);
  const [personPayload, students, teachers, staff] = await Promise.all([
    names ? Promise.resolve(names).then((map) => ({ allRows: [...map.values()] })) : schoolIdentityLookupService.listSchoolPersons({
      reqUser, personIds, requireSchoolRole: false, query: { limit: 1000 }
    }),
    readRoles('students'),
    readRoles('teachers'),
    readRoles('staff')
  ]);
  const persons = personPayload.allRows || personPayload.rows || [];
  const personMap = new Map((Array.isArray(persons) ? persons : []).map((person) => [normalizeId(person.id || person.personId), person]));
  const outputByPerson = new Map();
  const query = String(q || '').trim().toLowerCase();
  const add = (role, row) => {
    if (!belongsToOrg(row, orgId) || !isActiveIdentity(row)) return;
    const personId = normalizeId(row.personId);
    if (!personId || (wanted && !wanted.has(personId))) return;
    const person = personMap.get(personId) || {};
    const displayName = formatPersonName(person, row.personName || personId);
    const haystack = buildEligiblePersonSearchHaystack({ person, row, role, displayName });
    if (!matchesEligiblePersonQuery(haystack, query)) return;
    const existing = outputByPerson.get(personId);
    const roles = new Set([...(existing?.roles || []), role]);
    outputByPerson.set(personId, {
      id: personId,
      personId,
      displayName,
      firstName: person.firstName || person.name?.first || '',
      lastName: person.lastName || person.name?.last || '',
      preferredName: person.preferredName || person.name?.preferred || '',
      roles: [...roles],
      matchedRole: existing?.matchedRole || role
    });
  };
  (Array.isArray(students) ? students : []).forEach((row) => add('student', row));
  (Array.isArray(teachers) ? teachers : []).forEach((row) => add('teacher', row));
  (Array.isArray(staff) ? staff : []).forEach((row) => add('staff', row));
  return [...outputByPerson.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
}

async function getScheduleEventsForPerson({
  orgId,
  personId,
  startDate,
  endDate,
  reqUser,
  accessContext = {},
  versionOnly = false,
  subjectPersonScope = null,
  includeDraftEntries = false
} = {}) {
  const targetPersonId = normalizeId(personId);
  const schoolRepositories = require('../../repositories/school');
  const { buildSchoolListScope } = require('./schoolDataScopeBuilder');
  const scope = subjectPersonScope && typeof subjectPersonScope === 'object'
    ? subjectPersonScope
    : buildSchoolListScope(reqUser, { accessContext, personId: targetPersonId });
  const rows = await schoolRepositories.activities.list({
    query: { limit: 0 },
    scope,
    requestingUser: reqUser
  });
  const activities = [];
  for (const row of rows || []) {
    if (!belongsToOrg(row, orgId) || normalizeStatus(row.status) !== 'posted') continue;
    const activity = normalizeActivityRecord(row);
    const entries = activity.entries.filter(entry => {
      const entryStatus = normalizeStatus(entry.status, 'posted');
      const statusAllowed = entryStatus === 'posted'
        || (includeDraftEntries === true && entryStatus === 'draft');
      return statusAllowed
        && entry.date && entry.date >= startDate && entry.date <= endDate
        && isPersonEligibleForEntry(activity, entry, targetPersonId)
        && entry.assignees.some(attendee => idsEqual(attendee.personId, targetPersonId));
    });
    if (entries.length) activities.push({ activity, entries });
  }
  if (!activities.length) return [];
  const lookups = versionOnly ? null : await loadActivityLookups(reqUser);
  return activities.flatMap(({ activity: normalized, entries }) => {
    const activity = lookups ? enrichActivity(normalized, lookups) : normalized;
    return entries.flatMap((entry) => {
      const assignees = normalizeActivityAssigneeRows(entry.assignees);
      const entryTitle = entry.title && entry.title !== activity.title ? `${activity.title}: ${entry.title}` : activity.title;
      const evaluationType = normalizeEvaluationType(activity.evaluationType);
      return assignees
        .filter((attendee) => idsEqual(attendee.personId, targetPersonId))
        .map((attendee) => {
          const attendeeStatus = normalizeStatus(attendee.status, 'attended');
          const completionScan = buildActivityScheduleCompletionScan(activity, attendee);
          const statusLabel = buildIncompleteActivityStatusLabel(activity, attendee);
          const status = evaluationType === 'completion'
            ? (completionScan.isComplete ? 'completed' : 'pending_completion')
            : (isRecordedAttendanceStatus(attendeeStatus) ? attendeeStatus : 'pending_attendance');
          const timing = activityAssigneeTimingService.resolveAssigneeTiming({ assignee: attendee, entry });
          const entryStartTime = activityAssigneeTimingService.normalizeClockTime(entry.startTime);
          const entryEndTime = activityAssigneeTimingService.normalizeClockTime(entry.endTime);
          const assigneeStartTime = activityAssigneeTimingService.normalizeClockTime(timing.startTime);
          const assigneeEndTime = activityAssigneeTimingService.normalizeClockTime(timing.endTime);
          const entryIsDraft = normalizeStatus(entry.status) === 'draft';
          const draftEvent = includeDraftEntries === true && entryIsDraft;
          return {
            id: `ACT-${activity.id}-${entry.entryId}-${targetPersonId}`,
            activityId: activity.id,
            activityEntryId: entry.entryId,
            targetType: 'activity',
            personId: targetPersonId,
            date: entry.date,
            start: assigneeStartTime || entryStartTime,
            end: assigneeEndTime || entryEndTime,
            assigneeStartTime,
            assigneeEndTime,
            entryStartTime,
            entryEndTime,
            title: entryTitle,
            className: entryTitle,
            categoryName: activity.categoryName,
            departmentId: activity.departmentId,
            departmentName: activity.departmentName,
            visibilityScope: activity.visibilityScope,
            duration: resolveActivityTimesheetEntryHours(activity, attendee, entry),
            paidHours: resolveActivityTimesheetEntryHours(activity, attendee, entry),
            paid: activity.paid === true && attendee.paid !== false,
            status: draftEvent ? 'draft' : status,
            statusLabel: draftEvent ? 'Draft' : statusLabel,
            isDraft: draftEvent === true,
            evaluationType,
            completionStatus: normalizeCompletionStatus(attendee),
            completionScan,
            roles: [resolveActivityEntryPersonRole(attendee) || attendee.role || 'participant'],
            roleLabel: activity.paid === true && attendee.paid !== false ? 'Paid Activity' : 'Activity',
            detailsUrl: `/school/activities/${encodeURIComponent(activity.id)}/work-sessions/${encodeURIComponent(entry.entryId)}/manage`,
            hasOverlap: false,
            eventType: draftEvent ? 'school_activity_draft' : 'school_activity'
          };
        });
    });
  });
}

function buildActivityScheduleCompletionScan(activity = {}, assignee = {}) {
  const evaluationType = normalizeEvaluationType(activity.evaluationType);
  const statusLabel = buildIncompleteActivityStatusLabel(activity, assignee);
  if (evaluationType === 'completion') {
    const isComplete = normalizeCompletionStatus(assignee) === 'completed';
    return {
      state: isComplete ? 'completed' : 'pending',
      isComplete,
      scanLabel: statusLabel
    };
  }
  const isComplete = isRecordedAttendanceStatus(assignee.status);
  return {
    state: isComplete ? 'completed' : 'pending',
    isComplete,
    scanLabel: statusLabel
  };
}

function buildIncompleteActivityStatusLabel(activity = {}, assignee = {}) {
  const evaluationType = normalizeEvaluationType(activity.evaluationType);
  if (evaluationType === 'completion') {
    return normalizeCompletionStatus(assignee) === 'completed' ? 'Completed' : 'Pending completion';
  }
  const status = normalizeStatus(assignee.status, 'attended');
  if (!status) return 'Not set';
  return status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, ' ');
}

function buildActivityTimesheetRowStatus(activity = {}, assignee = {}) {
  const evaluationType = normalizeEvaluationType(activity.evaluationType);
  if (evaluationType === 'completion') {
    const isComplete = normalizeCompletionStatus(assignee) === 'completed';
    return {
      statusCode: isComplete ? 'completed' : 'pending',
      statusLabel: isComplete ? 'Completed activity' : 'Pending completion',
      evaluationType,
      isFinalStatus: isComplete
    };
  }
  const attendeeStatus = normalizeStatus(assignee.status, 'attended');
  const isRecorded = isRecordedAttendanceStatus(attendeeStatus);
  const isAttended = attendeeStatus === 'attended';
  return {
    statusCode: isRecorded ? attendeeStatus : 'pending',
    statusLabel: isAttended ? 'Attended activity' : (isRecorded ? buildIncompleteActivityStatusLabel(activity, assignee) : 'Not attended'),
    evaluationType,
    isFinalStatus: isRecorded
  };
}

async function getIncompleteActivityWorkSessionsForPerson({ orgId, personId, periodStartDate, periodEndDate, reqUser } = {}) {
  const activities = await listActivities({ orgId, reqUser });
  const targetPersonId = normalizeId(personId);
  return activities.flatMap((activity) => {
    if (normalizeStatus(activity.status) !== 'posted' || activity.paid !== true) return [];
    return getActivityEntries(activity).flatMap((entry) => {
      if (normalizeStatus(entry.status, 'posted') !== 'posted') return [];
      if (!entry.date || entry.date < periodStartDate || entry.date > periodEndDate) return [];
      if (!isPersonEligibleForEntry(activity, entry, targetPersonId)) return [];
      const assignees = normalizeActivityAssigneeRows(entry.assignees);
      const entryTitle = entry.title && entry.title !== activity.title ? `${activity.title}: ${entry.title}` : activity.title;
      const evaluationType = normalizeEvaluationType(activity.evaluationType);
      return assignees
        .filter((attendee) => idsEqual(attendee.personId, targetPersonId))
        .filter((attendee) => !isAssigneeEligibleForTimesheet(activity, attendee))
        .map((attendee) => {
          const statusLabel = buildIncompleteActivityStatusLabel(activity, attendee);
          const status = evaluationType === 'completion'
            ? normalizeCompletionStatus(attendee)
            : normalizeStatus(attendee.status, 'attended');
          return {
            sessionType: 'activity',
            sessionId: `act-${activity.id}-${entry.entryId}-${targetPersonId}`,
            activityId: activity.id,
            activityEntryId: entry.entryId,
            className: entryTitle,
            date: entry.date,
            startTime: entry.startTime,
            endTime: entry.endTime,
            status,
            statusLabel,
            evaluationType
          };
        });
    });
  });
}

function isActiveManualEntryActivityRow(row = {}) {
  const status = normalizeStatus(row?.status);
  return !['archived', 'deleted', 'inactive', 'removed'].includes(status);
}

async function listManualEntryActivitiesForPerson({ orgId, personId, reqUser } = {}) {
  const activities = await listActivities({ orgId, reqUser });
  const targetPersonId = normalizeId(personId);
  return activities.filter((activity) => {
    if (!belongsToOrg(activity, orgId)) return false;
    if (normalizeStatus(activity.status) !== 'posted') return false;
    if (!isActiveManualEntryActivityRow(activity)) return false;
    return isPersonEligibleForManualTimesheetActivity(activity, targetPersonId);
  });
}

function buildManualWorkSessionLabel(activity = {}, entry = {}) {
  const entryId = normalizeId(entry?.entryId || entry?.id);
  const date = normalizeId(entry?.date);
  const start = normalizeId(entry?.startTime);
  const end = normalizeId(entry?.endTime);
  const title = normalizeId(entry?.title);
  const activityTitle = normalizeId(activity?.title || activity?.name);
  const namePart = title && title !== activityTitle
    ? `${activityTitle}: ${title}`
    : (title || activityTitle || entryId || 'Work session');
  const timePart = start && end ? `${start}–${end}` : '';
  return [entryId, date, timePart, namePart].filter(Boolean).join(' · ');
}

/**
 * Posted work sessions on a public activity that the person may claim for a manual timesheet row.
 */
async function listManualEntryWorkSessionsForPerson({
  orgId,
  activityId,
  personId,
  periodStartDate = '',
  periodEndDate = '',
  reqUser
} = {}) {
  const targetActivityId = normalizeId(activityId);
  const targetPersonId = normalizeId(personId);
  if (!targetActivityId || !targetPersonId) return [];

  const activity = await getActivity(targetActivityId, reqUser);
  if (!activity || !belongsToOrg(activity, orgId)) return [];
  if (normalizeStatus(activity.status) !== 'posted') return [];
  if (!isActiveManualEntryActivityRow(activity)) return [];
  if (!isPersonEligibleForManualTimesheetActivity(activity, targetPersonId)) return [];

  const visibilityScope = normalizeActivityVisibilityScope(
    activity.visibilityScope || activity.calendarScope || activity.scope
  );
  if (visibilityScope !== 'school') return [];

  const periodStart = normalizeId(periodStartDate);
  const periodEnd = normalizeId(periodEndDate);

  return getActivityEntries(activity)
    .filter((entry) => normalizeStatus(entry.status, 'posted') === 'posted')
    .filter((entry) => isPersonEligibleForEntry(activity, entry, targetPersonId))
    .filter((entry) => {
      const date = normalizeId(entry?.date);
      if (!date) return false;
      if (periodStart && date < periodStart) return false;
      if (periodEnd && date > periodEnd) return false;
      return Boolean(normalizeId(entry?.startTime) && normalizeId(entry?.endTime));
    })
    .map((entry) => {
      const entryId = normalizeId(entry?.entryId || entry?.id);
      const date = normalizeId(entry?.date);
      const startTime = normalizeId(entry?.startTime);
      const endTime = normalizeId(entry?.endTime);
      const hours = Number(parseFloat(entry?.durationHours) || 0);
      const sessionName = normalizeId(entry?.title)
        || normalizeId(activity.title || activity.name)
        || entryId
        || 'Work session';
      const timeLabel = startTime && endTime ? `${startTime} – ${endTime}` : '';
      const summaryTitle = [date, timeLabel, sessionName].filter(Boolean).join(' · ');
      return {
        id: entryId,
        entryId,
        activityId: targetActivityId,
        activityName: normalizeId(activity.title || activity.name),
        sessionName,
        title: summaryTitle,
        name: sessionName,
        date,
        startTime,
        endTime,
        durationHours: hours,
        hours,
        status: normalizeStatus(entry?.status, 'posted'),
        visibilityScope: 'school',
        inPeriod: true
      };
    })
    .filter((row) => row.entryId)
    .sort((a, b) => {
      const dateCmp = String(a.date || '').localeCompare(String(b.date || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(a.startTime || '').localeCompare(String(b.startTime || ''));
    });
}

async function getTimesheetEntriesForPerson({ orgId, personId, periodStartDate, periodEndDate, reqUser } = {}) {
  const lookups = await loadActivityLookups(reqUser);
  const activities = (await listActivitiesForOrg(orgId, reqUser))
    .map((row) => enrichActivity(row, lookups));
  const targetPersonId = normalizeId(personId);
  const rows = activities.flatMap((activity) => {
    if (normalizeStatus(activity.status) !== 'posted' || activity.paid !== true) return [];
    return getActivityEntries(activity).flatMap((entry) => {
      if (normalizeStatus(entry.status, 'posted') !== 'posted') return [];
      if (!entry.date || entry.date < periodStartDate || entry.date > periodEndDate) return [];
      if (!isPersonEligibleForEntry(activity, entry, targetPersonId)) return [];
      const assignees = normalizeActivityAssigneeRows(entry.assignees);
      const entryTitle = entry.title && entry.title !== activity.title ? `${activity.title}: ${entry.title}` : activity.title;
      return assignees
        .filter((attendee) => idsEqual(attendee.personId, targetPersonId))
        .filter((attendee) => isAssigneeEligibleForTimesheet(activity, attendee))
        .map((attendee) => {
          const hours = resolveActivityTimesheetEntryHours(activity, attendee, entry);
          const timing = activityAssigneeTimingService.resolveAssigneeTiming({ assignee: attendee, entry });
          const rowStatus = buildActivityTimesheetRowStatus(activity, attendee);
          const importClassName = String(attendee?.legacyImportClassName || '').trim();
          const rowIndex = Number(attendee?.legacyImportRowIndex);
          const sessionIdSuffix = Number.isFinite(rowIndex) && rowIndex > 0 ? `-r${rowIndex}` : '';
          const className = importClassName
            ? (entryTitle.includes(importClassName) ? entryTitle : `${activity.title}: ${importClassName}`)
            : entryTitle;
          const assigneeDepartmentId = normalizeId(
            attendee?.deliveryDepartmentId || attendee?.departmentId
          );
          const assigneeDepartmentName = String(
            attendee?.deliveryDepartmentName || attendee?.departmentName || ''
          ).trim();
          const resolvedDepartmentId = assigneeDepartmentId || activity.departmentId;
          const departmentRow = lookups.departmentMap?.get(normalizeId(resolvedDepartmentId));
          const resolvedDepartmentName = String(
            departmentRow?.name
            || departmentRow?.code
            || assigneeDepartmentName
            || activity.departmentName
            || ''
          ).trim();
          const resolvedDepartmentCode = String(departmentRow?.code || '').trim();
          const activityTitle = String(activity.title || '').trim();
          const workSessionTitle = String(entry.title || '').trim();
          const workSessionName = workSessionTitle && workSessionTitle !== activityTitle
            ? workSessionTitle
            : '';
          const importedRowContent = importClassName
            ? (className.includes(importClassName) ? className : `${activityTitle}: ${importClassName}`)
            : '';
          return {
            sessionId: `act-${activity.id}-${entry.entryId}-${targetPersonId}${sessionIdSuffix}`,
            activityId: activity.id,
            activityEntryId: entry.entryId,
            date: entry.date,
            startTime: timing.startTime || entry.startTime,
            endTime: timing.endTime || entry.endTime,
            className,
            classId: null,
            activityName: activityTitle,
            workSessionName,
            assigneeNote: String(attendee.notes || '').trim(),
            importedRowContent,
            deliveryDepartmentId: resolvedDepartmentId,
            deliveryDepartmentName: resolvedDepartmentName,
            deliveryDepartmentCode: resolvedDepartmentCode,
            departmentId: resolvedDepartmentId,
            departmentName: resolvedDepartmentName,
            departmentCode: resolvedDepartmentCode,
            categoryName: activity.categoryName,
            visibilityScope: activity.visibilityScope,
            hours,
            durationHours: hours,
            timesheetHours: hours,
            status: rowStatus.statusCode,
            activityEvaluationType: rowStatus.evaluationType,
            activityStatusLabel: rowStatus.statusLabel,
            comment: String(attendee?.legacyImportTimesheetComment || '').trim()
              || entry.notes
              || activity.notes
              || '',
            statHolidayId: normalizeId(entry?.statHolidayId || attendee?.statHolidayId),
            statHolidaySchemeId: normalizeId(entry?.statHolidaySchemeId || attendee?.statHolidaySchemeId) || 'equilibrium_school',
            statHolidayPeriodId: normalizeId(entry?.statHolidayPeriodId || attendee?.statHolidayPeriodId),
            statHolidayPersonId: normalizeId(entry?.statHolidayPersonId || attendee?.statHolidayPersonId),
            isManual: false,
            isSchoolActivity: true,
            isFinalStatus: rowStatus.isFinalStatus,
            personRole: resolveActivityEntryPersonRole(attendee),
            compensationLookup: {
              personId: targetPersonId,
              departmentId: resolvedDepartmentId,
              activityId: activity.id,
              activityEntryId: entry.entryId
            }
          };
        });
    });
  });
  return dedupeStatHolidayActivitySessionsForPerson(rows);
}

function buildAssigneeLockDisplayKey(entryId, personId) {
  return `${normalizeId(entryId)}::${normalizeId(personId)}`;
}

function mapAssigneeLockReasonLabel(lockReason) {
  const reason = String(lockReason || '').trim();
  if (reason === 'timesheet_approved') return 'Locked — linked to submitted timesheet';
  if (reason) return `Locked — ${reason}`;
  return 'Locked';
}

function sumAssigneeHoursOnTimesheet(timesheet, {
  activityId = '',
  entryId = '',
  personId = ''
} = {}) {
  const entries = Array.isArray(timesheet?.entries) ? timesheet.entries : [];
  const teacherId = normalizeId(timesheet?.teacherId);
  const targetPersonId = normalizeId(personId);
  const total = entries
    .filter((row) => row && !row.isDeleted)
    .filter((row) => !activityId || idsEqual(row.activityId, activityId))
    .filter((row) => !entryId || idsEqual(row.activityEntryId, entryId))
    .filter((row) => {
      const rowPersonId = normalizeId(row.personId);
      if (rowPersonId) return idsEqual(rowPersonId, targetPersonId);
      return !targetPersonId || idsEqual(teacherId, targetPersonId);
    })
    .reduce((sum, row) => sum + (Number(row.hours) || 0), 0);
  return Number(total.toFixed(2));
}

async function buildActivityAssigneeLockDisplays(activity, reqUser, snapshot = null) {
  if (!activity || typeof activity !== 'object') return {};
  const orgId = String(activity.orgId || getActiveOrgId(reqUser) || '').trim();
  const activityId = normalizeId(activity.id);

  const lockedTargets = [];
  const timesheetIdsNeeded = new Set();
  getActivityEntries(activity).forEach((entry) => {
    const entryId = normalizeId(entry.entryId);
    normalizeActivityAssigneeRows(entry.assignees).forEach((assignee) => {
      if (!isAssigneeTimesheetLocked(assignee)) return;
      const personId = normalizeId(assignee.personId);
      if (!entryId || !personId) return;
      const timesheetId = normalizeId(assignee.lockedTimesheetId);
      lockedTargets.push({ entryId, assignee, personId, timesheetId });
      if (timesheetId) timesheetIdsNeeded.add(timesheetId);
    });
  });
  if (!lockedTargets.length) return {};

  const existingTimesheetIds = snapshot
    ? new Set(snapshot.timesheetById.keys())
    : await schoolDependencyService.listExistingTimesheetIds(reqUser, orgId);
  const lockMapByEntryId = snapshot?.lockMapByEntryId || new Map();
  const entryIdsForLockMap = [...new Set(lockedTargets.map((row) => row.entryId))];
  if (!snapshot) await Promise.all(entryIdsForLockMap.map(async (entryId) => {
    const lockMap = await schoolDependencyService.getActivityEntrySubmittedTimesheetLockMap({
      orgId,
      activityId,
      entryId,
      reqUser
    });
    lockMapByEntryId.set(entryId, lockMap);
  }));
  lockedTargets.forEach((target) => {
    const lockMap = lockMapByEntryId.get(target.entryId);
    const mapTimesheetId = lockMap ? normalizeId(lockMap.get(target.personId)) : '';
    if (mapTimesheetId) {
      target.displayTimesheetId = mapTimesheetId;
      timesheetIdsNeeded.add(mapTimesheetId);
    } else {
      target.displayTimesheetId = target.timesheetId;
    }
  });

  const allTimesheets = snapshot ? [] : await schoolDataService.fetchAllData('timesheets', {}, reqUser);
  const timesheetById = snapshot?.timesheetById || new Map();
  (Array.isArray(allTimesheets) ? allTimesheets : [])
    .filter((row) => belongsToOrg(row, orgId))
    .forEach((row) => {
      const id = normalizeId(row?.id);
      if (id && timesheetIdsNeeded.has(id)) timesheetById.set(id, row);
    });

  const periodIds = new Set();
  timesheetById.forEach((timesheet) => {
    const periodId = normalizeId(timesheet.periodId);
    if (periodId) periodIds.add(periodId);
  });
  const periodById = snapshot?.periodById || new Map();
  if (!snapshot) await Promise.all([...periodIds].map(async (periodId) => {
    try {
      const period = await schoolDataService.getDataById('timesheetPeriods', periodId, reqUser);
      if (period) periodById.set(periodId, period);
    } catch (_error) {
      /* ignore missing period */
    }
  }));

  const displays = {};
  lockedTargets.forEach(({ entryId, assignee, personId, timesheetId, displayTimesheetId }) => {
    const resolvedTimesheetId = normalizeId(displayTimesheetId) || normalizeId(timesheetId);
    const displayAssignee = resolvedTimesheetId && resolvedTimesheetId !== normalizeId(timesheetId)
      ? { ...assignee, lockedTimesheetId: resolvedTimesheetId }
      : assignee;
    const isOrphan = schoolDependencyService.isOrphanTimesheetLock(displayAssignee, existingTimesheetIds);
    const timesheet = resolvedTimesheetId ? timesheetById.get(resolvedTimesheetId) : null;
    const periodId = timesheet ? normalizeId(timesheet.periodId) : '';
    const period = periodId ? periodById.get(periodId) : null;
    const hours = timesheet
      ? sumAssigneeHoursOnTimesheet(timesheet, { activityId, entryId, personId })
      : 0;
    displays[buildAssigneeLockDisplayKey(entryId, personId)] = {
      reasonLabel: mapAssigneeLockReasonLabel(assignee.lockReason),
      isOrphan,
      timesheetId: resolvedTimesheetId || '',
      timesheetStatus: timesheet ? String(timesheet.status || '').trim() : '',
      periodLabel: period ? String(period.name || period.label || '').trim() : '',
      hours,
      editorUrl: (!isOrphan && timesheet && periodId)
        ? timesheetPeriodNavigationService.buildTimesheetEditorHref({ periodId, teacherId: personId })
        : ''
    };
  });
  return displays;
}

async function listOrphanActivityTimesheetLocks({
  activityId = '',
  activity = null,
  reqUser = null,
  accessContext = {},
  orgId = ''
} = {}) {
  const row = activity || (activityId
    ? await getActivity(String(activityId || '').trim(), reqUser, accessContext)
    : null);
  if (!row) return [];
  const resolvedOrgId = String(orgId || row.orgId || '').trim();
  const existingTimesheetIds = await schoolDependencyService.listExistingTimesheetIds(reqUser, resolvedOrgId);
  return schoolDependencyService.listOrphanTimesheetLockedActivityEntries(row, existingTimesheetIds);
}

async function forceUnlockActivityWorkSessionTimesheetLocks({
  activityId,
  entryId = '',
  unlockAll = false,
  note = '',
  reqUser = null,
  accessContext = {}
} = {}) {
  const id = String(activityId || '').trim();
  if (!id) throw new Error('Activity id is required.');
  const reason = String(note || '').trim();
  if (reason.length < 3) throw new Error('A short reason is required to force unlock (at least 3 characters).');

  const activity = await getActivity(id, reqUser, accessContext);
  if (!activity) throw new Error('School activity not found.');

  let result;
  if (unlockAll) {
    const existingTimesheetIds = await schoolDependencyService.listExistingTimesheetIds(
      reqUser,
      activity.orgId
    );
    result = schoolDependencyService.forceUnlockAllActivityTimesheetLocks({
      activity,
      reqUser,
      note: reason,
      existingTimesheetIds
    });
  } else {
    result = schoolDependencyService.forceUnlockActivityEntryTimesheetLocks({
      activity,
      entryId,
      reqUser,
      note: reason
    });
  }

  if (!result.changed) {
    return {
      activity: result.activity,
      changed: false,
      unlockedEntryIds: result.unlockedEntryIds || [],
      skippedLiveLockEntryIds: result.skippedLiveLockEntryIds || [],
      message: unlockAll
        ? 'No orphan timesheet locks found on this activity.'
        : 'This work session is not timesheet-locked.'
    };
  }

  const saved = await schoolDataService.updateData('activities', id, {
    ...result.activity,
    allowEmptyEntries: true
  }, reqUser);

  const unlockedCount = Array.isArray(result.unlockedEntryIds) ? result.unlockedEntryIds.length : 0;
  return {
    activity: saved || result.activity,
    changed: true,
    entryId: result.entryId || '',
    unlockedEntryIds: result.unlockedEntryIds || [],
    skippedLiveLockEntryIds: result.skippedLiveLockEntryIds || [],
    message: unlockAll
      ? `Unlocked ${unlockedCount} orphan work session(s).`
      : `Unlocked work session ${result.entryId}.`
  };
}

module.exports = {
  listActivityCategories,
  listActivities,
  getActivity,
  saveActivity,
  saveActivityCategory,
  getEligiblePersons,
  buildEligiblePersonSearchHaystack,
  matchesEligiblePersonQuery,
  getActivityEntries,
  normalizeActivityRecord,
  formatPersonName,
  normalizeActivityVisibilityScope,
  getEffectiveActivityAllowedIds,
  getEffectiveEntryAllowedIds,
  isPersonEligibleForActivity,
  isPersonEligibleForEntry,
  collectActivityAssigneePersonIds,
  isActivityWorkSessionAssignee,
  normalizeHiddenPersonIds,
  isPersonHiddenFromTimesheetSelection,
  isActivityShownInTimesheetManualSelection,
  isStatHolidayActivityEntry,
  shouldIncludeActivityEntryOnSchoolCalendar,
  isPersonEligibleForManualTimesheetActivity,
  setShowInTimesheetActivities,
  enforceScopePersonRules,
  getScheduleEventsForPerson,
  buildActivityScheduleCompletionScan,
  listManualEntryActivitiesForPerson,
  listManualEntryWorkSessionsForPerson,
  getTimesheetEntriesForPerson,
  getIncompleteActivityWorkSessionsForPerson,
  buildIncompleteActivityStatusLabel,
  buildActivityTimesheetRowStatus,
  calculateDurationHours,
  enrichActivityAttendeeNames,
  flattenActivityAssignees,
  normalizeActivityAssigneeRows,
  parseJsonArray,
  normalizeEvaluationType,
  normalizeCompletionStatus,
  isRecordedAttendanceStatus,
  isAssigneeTimesheetCountableStatus,
  ENTRY_TIMESHEET_EDITABLE_FIELDS,
  ENTRY_TIMESHEET_CORE_LOCKED_FIELDS,
  isAssigneeTimesheetLocked,
  entryHasTimesheetLockedAssignee,
  getEntryLockedAssigneeIds,
  isWorkSessionAssigneeLocked,
  activityHasLockedAssigneeRows,
  resolveActivityTimesheetEntryHours,
  dedupeStatHolidayActivitySessionsForPerson,
  isAssigneeEligibleForTimesheet,
  enforceActivityLockRules,
  mergeMissingLockedAssignees,
  listOrphanActivityTimesheetLocks,
  forceUnlockActivityWorkSessionTimesheetLocks,
  buildAssigneeLockDisplayKey,
  sumAssigneeHoursOnTimesheet,
  buildActivityAssigneeLockDisplays
};


