'use strict';

const path = require('path');
const activityService = require('./activityService');
const activityEntryIdService = require('./activityEntryIdService');
const workSessionScheduleConflictService = require('./workSessionScheduleConflictService');
const schoolDependencyService = require('./schoolDependencyService');
const schoolDataService = require('./schoolDataService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const { buildSchoolListScope } = require('./schoolDataScopeBuilder');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const utilsPath = path.join(__dirname, '../../../public/scripts/activityWorkSessionScheduleUtils.js');
const scheduleUtils = require(utilsPath);

function normalizeId(value) {
  return String(value || '').trim();
}

function normalizeStatus(value, fallback = '') {
  return String(value || fallback || '').trim().toLowerCase();
}

function parseForceConflicts(value) {
  return workSessionScheduleConflictService.parseForceConflicts(value);
}

function normalizeHolidayDate(value) {
  const date = normalizeId(value);
  if (!date) return '';
  return date.slice(0, 10);
}

function resolveHolidayRangeEnd(parsed = {}) {
  const startDate = normalizeHolidayDate(parsed.startDate);
  if (!startDate) return '';
  if (parsed.limitMode === 'throughDate') {
    return normalizeHolidayDate(parsed.throughDate) || startDate;
  }
  if (parsed.limitMode === 'weeks') {
    return scheduleUtils.resolveStageRangeEndFromOptions(parsed, startDate) || startDate;
  }
  const targetDates = scheduleUtils.listTargetDatesFromStageSchedule({
    ...parsed,
    skipHolidays: false,
    holidays: new Set(),
    count: Math.max(1, Math.min(72, Math.round(Number(parsed.count || 4))))
  });
  if (targetDates.length) {
    return normalizeHolidayDate(targetDates[targetDates.length - 1]?.date);
  }
  return scheduleUtils.resolveStageRangeEndFromOptions(parsed, startDate) || startDate;
}

async function attachHolidayBlockedDates(scheduleInput = {}, reqUser) {
  const parsed = parseStageScheduleInput(scheduleInput);
  if (!parsed.skipHolidays) return scheduleInput;
  if (parsed.holidays.size > 0) {
    return { ...scheduleInput, blockedDates: [...parsed.holidays] };
  }
  const startDate = normalizeHolidayDate(parsed.startDate);
  const endDate = resolveHolidayRangeEnd(parsed);
  if (!startDate || !endDate) return scheduleInput;
  const rows = await schoolDataService.fetchAllData('holidays', {}, reqUser);
  const blockedDates = (Array.isArray(rows) ? rows : [])
    .map((row) => normalizeHolidayDate(row?.date || row?.holidayDate || row?.startDate))
    .filter((date) => date && date >= startDate && date <= endDate);
  return { ...scheduleInput, blockedDates: [...new Set(blockedDates)] };
}

function parseStageScheduleInput(input = {}) {
  const startDate = normalizeId(input.startDate || input.anchorDate);
  const limitModeRaw = String(input.limitMode || 'count').trim();
  const limitMode = limitModeRaw === 'throughDate'
    ? 'throughDate'
    : (limitModeRaw === 'weeks' ? 'weeks' : 'count');
  const throughDate = normalizeId(input.throughDate || input.endDate);
  const weekCount = Math.max(1, Math.min(52, Math.round(Number(input.weekCount || 4))));
  const count = Number(input.count || 4);
  const weekdays = Array.isArray(input.weekdays) ? input.weekdays : [];
  const startTime = scheduleUtils.normalizeClockTime(input.startTime || input.startTime24);
  const durationHours = Number(input.durationHours || 0);
  const endTime = scheduleUtils.normalizeClockTime(input.endTime)
    || scheduleUtils.addDurationToTime(startTime, durationHours);
  const skipHolidays = input.skipHolidays !== false;
  const holidays = new Set(Array.isArray(input.blockedDates) ? input.blockedDates : []);
  return {
    startDate,
    limitMode,
    throughDate,
    weekCount,
    count,
    weekdays,
    startTime,
    durationHours,
    reqStartTime: startTime,
    reqEndTime: endTime,
    skipHolidays,
    holidays,
    exceptions: new Set()
  };
}

function entryIsTimesheetLocked(entry = {}) {
  return activityService.entryHasTimesheetLockedAssignee(entry)
    || schoolDependencyService.isActivityEntryTimesheetLocked(entry);
}

function canAssignPersonToEntry(activity, entry, personId) {
  return activityService.isPersonEligibleForEntry(activity, entry, personId);
}

async function resolveActivityForManage(activityId, reqUser, accessContext = {}) {
  const id = normalizeId(activityId);
  if (!id) throw new Error('activityId is required.');
  const activity = await activityService.getActivity(id, reqUser, accessContext, { raw: true });
  if (!activity) throw new Error('Activity not found.');
  return activityService.normalizeActivityRecord(activity);
}

function buildPlanForActivity(activity, options = {}) {
  const personId = normalizeId(options.personId);
  const entries = activityService.getActivityEntries(activity);
  const stage = parseStageScheduleInput(options.schedule || options);
  return scheduleUtils.planPersonAssigneeToActivitySchedule(entries, {
    ...stage,
    personId,
    personName: String(options.personName || personId).trim(),
    assigneePaid: options.assigneePaid !== false,
    allowedStatuses: new Set(['posted', 'draft']),
    defaultEntryTitle: activity.title || 'Work session',
    newEntryStatus: 'posted',
    isEntryLocked: entryIsTimesheetLocked,
    canAssignPerson: (entry, _entryIndex, targetPersonId) => (
      canAssignPersonToEntry(activity, entry, targetPersonId)
    )
  });
}

function filterPlanByRowKeys(plan, selectedRowKeys) {
  const keys = new Set((Array.isArray(selectedRowKeys) ? selectedRowKeys : []).map(String));
  if (!keys.size) {
    return { rows: [], patches: [], creates: [], summary: { included: 0 } };
  }
  const rows = (plan.rows || []).filter((row) => keys.has(String(row.slotIndex)));
  const selectedSlots = new Set(rows.map((row) => row.slotIndex));
  const patches = (plan.patches || []).filter((patch) => {
    const updatedRow = (plan.rows || []).find((row) => (
      row.outcome === 'updated' && row.entryIndex === patch.entryIndex
    ));
    return updatedRow && selectedSlots.has(updatedRow.slotIndex);
  });
  const creates = (plan.creates || []).filter((create) => selectedSlots.has(create.slotIndex));
  return {
    rows,
    patches,
    creates,
    summary: {
      included: rows.filter((row) => row.outcome === 'updated' || row.outcome === 'created').length
    }
  };
}

function allocateCreateEntryIds(activityId, entries, creates) {
  let maxSeq = 0;
  (Array.isArray(entries) ? entries : []).forEach((entry) => {
    const parsed = activityEntryIdService.parseEntryId(entry?.entryId);
    if (parsed?.sequence > maxSeq) maxSeq = parsed.sequence;
  });
  return creates.map((create) => {
    maxSeq += 1;
    const entryId = activityEntryIdService.buildEntryId(activityId, maxSeq);
    return { ...create, entryId };
  });
}

function planTouchDateRange(patches, creates, priorByIndex) {
  const dates = [];
  (Array.isArray(patches) ? patches : []).forEach((patch) => {
    const prior = priorByIndex[Number(patch.entryIndex)] || {};
    const date = String(prior.date || patch.date || '').trim();
    if (date) dates.push(date);
  });
  (Array.isArray(creates) ? creates : []).forEach((create) => {
    const date = String(create.date || '').trim();
    if (date) dates.push(date);
  });
  dates.sort();
  if (!dates.length) return null;
  return { startDate: dates[0], endDate: dates[dates.length - 1] };
}

function collectPersonIdsFromAssignees(assignees = []) {
  return [...new Set((Array.isArray(assignees) ? assignees : [])
    .map((row) => toPublicId(row?.personId))
    .filter(Boolean))];
}

async function loadScheduleEventsByPerson({
  personIds,
  startDate,
  endDate,
  reqUser,
  accessContext = {},
  orgId = ''
} = {}) {
  if (!personIds.length || !startDate || !endDate) return new Map();
  const scheduleController = require('../../controllers/school/scheduleController');
  const schedulePersonIndexCacheService = require('./schedulePersonIndexCacheService');
  const sessionStatusPolicyService = require('./sessionStatusPolicyService');
  const context = accessContext && typeof accessContext === 'object' ? accessContext : {};
  if (!context.scheduleListCache) {
    context.scheduleListCache = { assignments: new Map(), templates: new Map() };
  }
  const statusMap = await sessionStatusPolicyService.getStatusMap(orgId, { includeInactive: true });
  await schedulePersonIndexCacheService.ensureScheduleIndexCache(context);
  const eventsByPerson = new Map();
  await Promise.all(personIds.map(async (personId) => {
    const scheduleResult = await scheduleController.buildEventsForPersonAndRange({
      personId,
      startDate,
      endDate,
      reqUser,
      accessContext: context,
      statusMap,
      skipEnrichment: true,
      activeOrgId: orgId,
      includeDraftActivityEntries: true
    });
    eventsByPerson.set(personId, Array.isArray(scheduleResult?.events) ? scheduleResult.events : []);
  }));
  return eventsByPerson;
}

async function collectPlanConflicts({
  activity,
  entries,
  patches,
  creates,
  reqUser,
  orgId,
  accessContext = {},
  eventsByPerson: preloadedEventsByPerson = null
}) {
  const activityId = normalizeId(activity.id);
  const conflicts = [];
  const priorByIndex = activityService.getActivityEntries(activity);
  const range = planTouchDateRange(patches, creates, priorByIndex);
  if (!range) return [];

  const probes = [];
  const personIdSet = new Set();
  const addProbe = (entryId, entryRow, priorEntry) => {
    probes.push({ entryId, entryRow, priorEntry });
    collectPersonIdsFromAssignees(entryRow.assignees).forEach((id) => personIdSet.add(id));
  };

  let working = entries.slice();
  for (const patch of patches) {
    const entryIndex = Number(patch.entryIndex);
    const priorEntry = priorByIndex[entryIndex] || {};
    const nextEntry = { ...priorEntry };
    if (patch.startTime) nextEntry.startTime = patch.startTime;
    if (patch.endTime) nextEntry.endTime = patch.endTime;
    if (patch.durationHours !== undefined) nextEntry.durationHours = patch.durationHours;
    nextEntry.assignees = (Array.isArray(priorEntry.assignees) ? priorEntry.assignees : [])
      .concat(Array.isArray(patch.assigneesToAdd) ? patch.assigneesToAdd : []);
    addProbe(normalizeId(priorEntry.entryId || patch.entryId), nextEntry, priorEntry);
  }

  const allocatedCreates = allocateCreateEntryIds(activityId, working, creates);
  allocatedCreates.forEach((create) => {
    addProbe(create.entryId, {
      date: create.date,
      startTime: create.startTime,
      endTime: create.endTime,
      assignees: create.assignees
    }, null);
  });

  const personIds = [...personIdSet];
  if (!personIds.length) return [];

  const eventsByPerson = preloadedEventsByPerson instanceof Map
    ? preloadedEventsByPerson
    : await loadScheduleEventsByPerson({
      personIds,
      startDate: range.startDate,
      endDate: range.endDate,
      reqUser,
      accessContext,
      orgId
    });
  const personDisplayMap = await schoolPersonAccessService.buildPersonByIdMap({
    reqUser,
    personIds,
    namesOnly: true
  });

  function pushConflictsForEntry(entryId, entryRow, priorEntry) {
    const assignees = Array.isArray(entryRow.assignees) ? entryRow.assignees : [];
    const runForAssignees = (rows) => {
      rows.forEach((assignee) => {
        const personId = toPublicId(assignee?.personId);
        if (!personId) return;
        const personName = schoolPersonAccessService.formatPersonName(personDisplayMap.get(personId), personId);
        const detected = workSessionScheduleConflictService.matchAssigneeScheduleConflicts({
          activityId,
          entryId,
          date: entryRow.date,
          startTime: entryRow.startTime,
          endTime: entryRow.endTime,
          assignee,
          personId,
          personName,
          events: eventsByPerson.get(personId) || []
        });
        conflicts.push(...detected);
      });
    };
    runForAssignees(assignees);
  }

  probes.forEach(({ entryId, entryRow, priorEntry }) => {
    pushConflictsForEntry(entryId, entryRow, priorEntry);
  });

  const deduped = [];
  const seen = new Set();
  conflicts.forEach((row) => {
    const key = `${row.personId}|${row.date}|${row.existTime}|${row.conflictClass}`;
    if (seen.has(key)) return;
    seen.add(key);
    deduped.push(row);
  });

  return deduped;
}

async function assertPlanConflicts(options = {}) {
  const deduped = await collectPlanConflicts(options);
  if (deduped.length && !parseForceConflicts(options.forceConflicts)) {
    const error = new Error('The updated work session date or time conflicts with existing schedule entries for one or more assignees.');
    error.statusCode = 409;
    error.code = 'SESSION_METADATA_CONFLICTS';
    error.data = {
      requiresConfirmation: true,
      conflicts: deduped.slice(0, 12).map((row) => ({
        date: row?.date || '',
        teacherName: row?.teacherName || '',
        conflictClass: row?.conflictClass || 'schedule conflict',
        existTime: row?.existTime || ''
      }))
    };
    throw error;
  }
  return deduped;
}

function formatConflictsForClient(conflicts = []) {
  return conflicts.slice(0, 24).map((row) => ({
    date: row?.date || '',
    teacherName: row?.teacherName || '',
    conflictClass: row?.conflictClass || 'schedule conflict',
    existTime: row?.existTime || ''
  }));
}

function resolveAssigneePreviewTimesForPlanRow(row, plan) {
  const fallbackStart = scheduleUtils.normalizeClockTime(row?.timeAfter?.start);
  const fallbackEnd = scheduleUtils.normalizeClockTime(row?.timeAfter?.end);
  if (row?.outcome === 'created') {
    const create = (Array.isArray(plan?.creates) ? plan.creates : [])
      .find((entry) => entry.slotIndex === row.slotIndex);
    const assignee = Array.isArray(create?.assignees) ? create.assignees[0] : null;
    const assigneeStart = scheduleUtils.normalizeClockTime(assignee?.startTime);
    const assigneeEnd = scheduleUtils.normalizeClockTime(assignee?.endTime);
    if (assigneeStart && assigneeEnd) {
      return { start: assigneeStart, end: assigneeEnd };
    }
  }
  if (row?.outcome === 'updated') {
    const patch = (Array.isArray(plan?.patches) ? plan.patches : [])
      .find((entry) => entry.entryIndex === row.entryIndex);
    const assignee = Array.isArray(patch?.assigneesToAdd) ? patch.assigneesToAdd[0] : null;
    const assigneeStart = scheduleUtils.normalizeClockTime(assignee?.startTime);
    const assigneeEnd = scheduleUtils.normalizeClockTime(assignee?.endTime);
    if (assigneeStart && assigneeEnd) {
      return { start: assigneeStart, end: assigneeEnd };
    }
  }
  return { start: fallbackStart, end: fallbackEnd };
}

function buildPreviewSessionsFromPlan(plan, { activityId, activityTitle, personName } = {}) {
  const rows = (Array.isArray(plan?.rows) ? plan.rows : [])
    .filter((row) => row.outcome === 'updated' || row.outcome === 'created');
  return rows.map((row) => {
    const { start, end } = resolveAssigneePreviewTimesForPlanRow(row, plan);
    const durationHours = scheduleUtils.calculateDurationHours(start, end);
    return {
      sessionId: `ACT-PREVIEW-${normalizeId(activityId)}-${row.slotIndex}`,
      date: row.date,
      start,
      end,
      startTime: start,
      endTime: end,
      durationHours,
      teacherName: personName || 'Assignee',
      className: row.title || activityTitle || 'Activity',
      title: row.title || activityTitle || 'Activity',
      isStaged: true,
      isActivityPreview: true,
      selectable: false,
      previewSlotIndex: row.slotIndex,
      changeType: row.changeType || row.outcome
    };
  });
}

function mapScheduleEventToEnrollmentCalendar(event = {}) {
  const sessionId = String(event?.id || event?.sessionId || '').trim()
    || `SCH-${String(event?.date || '').trim()}-${String(event?.start || '').trim()}`;
  const start = scheduleUtils.normalizeClockTime(event?.start || event?.startTime);
  const end = scheduleUtils.normalizeClockTime(event?.end || event?.endTime);
  return {
    sessionId,
    date: String(event?.date || '').trim(),
    start,
    end,
    startTime: start,
    endTime: end,
    durationHours: Number(event?.duration ?? event?.paidHours ?? scheduleUtils.calculateDurationHours(start, end) ?? 0),
    teacherName: String(event?.className || event?.title || 'Scheduled').trim(),
    className: String(event?.className || event?.title || '').trim(),
    title: String(event?.title || event?.className || '').trim(),
    isStaged: event?.isDraft === true,
    selectable: false,
    isExistingSchedule: true,
    eventType: String(event?.eventType || '').trim()
  };
}

function mapRawScheduleEventsToPreview(events = []) {
  return (Array.isArray(events) ? events : [])
    .map(mapScheduleEventToEnrollmentCalendar)
    .filter((row) => row.date);
}

async function loadExistingScheduleForPreview({
  personId,
  plan,
  reqUser,
  accessContext,
  orgId,
  preloadedEvents = null
} = {}) {
  const rows = (Array.isArray(plan?.rows) ? plan.rows : [])
    .filter((row) => row.outcome === 'updated' || row.outcome === 'created');
  const dates = rows.map((row) => String(row?.date || '').trim()).filter(Boolean).sort();
  if (!dates.length) return { startDate: '', endDate: '', events: [] };
  const startDate = dates[0];
  const endDate = dates[dates.length - 1];
  if (Array.isArray(preloadedEvents)) {
    return {
      startDate,
      endDate,
      events: mapRawScheduleEventsToPreview(preloadedEvents)
    };
  }
  const eventsByPerson = await loadScheduleEventsByPerson({
    personIds: [toPublicId(personId)].filter(Boolean),
    startDate,
    endDate,
    reqUser,
    accessContext,
    orgId
  });
  const raw = eventsByPerson.get(toPublicId(personId)) || [];
  return { startDate, endDate, events: mapRawScheduleEventsToPreview(raw) };
}

function applyPlanToEntries(activityId, entries, plan) {
  let next = entries.slice();
  next = scheduleUtils.applyAssigneePatches(next, plan.patches);
  const creates = allocateCreateEntryIds(activityId, next, plan.creates || []);
  creates.forEach((create) => {
    next.push({
      entryId: create.entryId,
      title: create.title || 'Work session',
      date: create.date,
      startTime: create.startTime,
      endTime: create.endTime,
      durationHours: create.durationHours,
      status: create.status || 'posted',
      assignees: Array.isArray(create.assignees) ? create.assignees : [],
      location: '',
      notes: ''
    });
  });
  return next;
}

async function listPersonActivitySummary({ personId, reqUser, accessContext = {}, orgId = '' } = {}) {
  const targetPersonId = normalizeId(personId);
  if (!targetPersonId) return [];
  const schoolRepositories = require('../../repositories/school');
  const scope = buildSchoolListScope(reqUser, { accessContext, personId: targetPersonId });
  const rows = await schoolRepositories.activities.list({
    query: { limit: 0 },
    scope,
    requestingUser: reqUser
  });
  const summaryById = new Map();
  for (const row of rows || []) {
    if (orgId && String(row.orgId || '') !== String(orgId)) continue;
    const activityStatus = normalizeStatus(row.status);
    if (['void', 'cancelled'].includes(activityStatus)) continue;
    const activity = activityService.normalizeActivityRecord(row);
    const entries = activityService.getActivityEntries(activity);
    const matching = entries.filter((entry) => {
      const entryStatus = normalizeStatus(entry.status);
      if (['void', 'cancelled'].includes(entryStatus)) return false;
      return (Array.isArray(entry.assignees) ? entry.assignees : [])
        .some((assignee) => idsEqual(assignee.personId, targetPersonId));
    });
    if (!matching.length) continue;
    const draftCount = matching.filter((entry) => normalizeStatus(entry.status) === 'draft').length;
    const postedCount = matching.filter((entry) => normalizeStatus(entry.status) === 'posted').length;
    summaryById.set(activity.id, {
      activityId: activity.id,
      title: activity.title || activity.id,
      status: activityStatus,
      entryCount: matching.length,
      draftEntryCount: draftCount,
      postedEntryCount: postedCount,
      manageUrl: `/school/activities/${encodeURIComponent(activity.id)}/work-sessions/manage`
    });
  }
  return [...summaryById.values()].sort((a, b) => String(a.title).localeCompare(String(b.title)));
}

async function listActivityOptions({ reqUser, accessContext = {}, orgId = '' } = {}) {
  const schoolRepositories = require('../../repositories/school');
  const scope = buildSchoolListScope(reqUser, { accessContext });
  const rows = await schoolRepositories.activities.list({
    query: { limit: 0 },
    scope,
    requestingUser: reqUser
  });
  return (rows || [])
    .filter((row) => !orgId || String(row.orgId || '') === String(orgId))
    .filter((row) => !['void', 'cancelled'].includes(normalizeStatus(row.status)))
    .map((row) => {
      const activity = activityService.normalizeActivityRecord(row);
      return {
        id: activity.id,
        title: activity.title || activity.id,
        paid: activity.paid === true,
        status: normalizeStatus(activity.status, 'draft')
      };
    })
    .sort((a, b) => String(a.title).localeCompare(String(b.title)));
}

async function previewAddAssignee({
  activityId,
  personId,
  personName,
  assigneePaid,
  schedule,
  reqUser,
  accessContext = {},
  orgId = ''
} = {}) {
  const activity = await resolveActivityForManage(activityId, reqUser, accessContext);
  const scheduleWithHolidays = await attachHolidayBlockedDates(schedule, reqUser);
  const plan = buildPlanForActivity(activity, {
    personId,
    personName,
    assigneePaid,
    schedule: scheduleWithHolidays
  });
  const priorEntries = activityService.getActivityEntries(activity);
  const activeOrgId = orgId || activity.orgId || reqUser?.activeOrgId || '';
  const priorByIndex = activityService.getActivityEntries(activity);
  const range = planTouchDateRange(plan.patches, plan.creates, priorByIndex);
  const conflictPersonIds = collectPersonIdsFromAssignees(
    [...(plan.patches || []).flatMap((patch) => {
      const prior = priorByIndex[Number(patch.entryIndex)] || {};
      return (Array.isArray(prior.assignees) ? prior.assignees : [])
        .concat(Array.isArray(patch.assigneesToAdd) ? patch.assigneesToAdd : []);
    }), ...(plan.creates || []).flatMap((create) => create.assignees || [])]
  );
  const calendarPersonId = toPublicId(personId);
  const schedulePersonIds = [...new Set([...conflictPersonIds, calendarPersonId].filter(Boolean))];
  let eventsByPerson = new Map();
  if (range && schedulePersonIds.length) {
    eventsByPerson = await loadScheduleEventsByPerson({
      personIds: schedulePersonIds,
      startDate: range.startDate,
      endDate: range.endDate,
      reqUser,
      accessContext,
      orgId: activeOrgId
    });
  }
  const conflicts = await collectPlanConflicts({
    activity,
    entries: priorEntries,
    patches: plan.patches,
    creates: plan.creates,
    reqUser,
    orgId: activeOrgId,
    accessContext,
    eventsByPerson
  });
  const previewSessions = buildPreviewSessionsFromPlan(plan, {
    activityId: activity.id,
    activityTitle: activity.title,
    personName
  });
  const existing = await loadExistingScheduleForPreview({
    personId,
    plan,
    reqUser,
    accessContext,
    orgId: activeOrgId,
    preloadedEvents: calendarPersonId ? eventsByPerson.get(calendarPersonId) : null
  });
  return {
    activityId: activity.id,
    activityTitle: activity.title,
    plan,
    conflicts: formatConflictsForClient(conflicts),
    requiresConflictConfirmation: conflicts.length > 0,
    previewSessions,
    existingEvents: existing.events,
    calendarRange: { startDate: existing.startDate, endDate: existing.endDate }
  };
}

async function saveAddAssigneeDraft({
  activityId,
  personId,
  personName,
  assigneePaid,
  schedule,
  selectedRowKeys,
  forceConflicts,
  reqUser,
  accessContext = {},
  orgId = '',
  startDate = '',
  endDate = ''
} = {}) {
  const activity = await resolveActivityForManage(activityId, reqUser, accessContext);
  const scheduleWithHolidays = await attachHolidayBlockedDates(schedule, reqUser);
  const fullPlan = buildPlanForActivity(activity, {
    personId,
    personName,
    assigneePaid,
    schedule: scheduleWithHolidays
  });
  const plan = filterPlanByRowKeys(fullPlan, selectedRowKeys);
  if (!plan.summary.included) throw new Error('Select at least one work session to save.');
  const priorEntries = activityService.getActivityEntries(activity);
  await assertPlanConflicts({
    activity,
    entries: priorEntries,
    patches: plan.patches,
    creates: plan.creates,
    forceConflicts,
    reqUser,
    orgId: orgId || activity.orgId || reqUser?.activeOrgId || ''
  });
  const nextEntries = applyPlanToEntries(activity.id, priorEntries, plan);
  const saved = await activityService.saveActivity({
    ...activity,
    entries: nextEntries,
    attendees: activityService.flattenActivityAssignees(nextEntries)
  }, reqUser);
  const targetPersonId = normalizeId(personId);
  const rangeStart = normalizeId(startDate);
  const rangeEnd = normalizeId(endDate);
  let events = [];
  if (targetPersonId && rangeStart && rangeEnd) {
    const eventsByPerson = await loadScheduleEventsByPerson({
      personIds: [toPublicId(targetPersonId)].filter(Boolean),
      startDate: rangeStart,
      endDate: rangeEnd,
      reqUser,
      accessContext,
      orgId: orgId || activity.orgId || reqUser?.activeOrgId || ''
    });
    events = eventsByPerson.get(toPublicId(targetPersonId)) || [];
  }
  return {
    activityId: saved?.id || activity.id,
    plan,
    events
  };
}

async function resolvePersonDisplayName(personId, reqUser) {
  const id = normalizeId(personId);
  if (!id) return '';
  try {
    const map = await schoolPersonAccessService.buildPersonByIdMap({
      reqUser,
      personIds: [id],
      namesOnly: true
    });
    return schoolPersonAccessService.formatPersonName(map.get(id), id);
  } catch (_err) {
    return id;
  }
}

module.exports = {
  listPersonActivitySummary,
  listActivityOptions,
  previewAddAssignee,
  saveAddAssigneeDraft,
  buildPlanForActivity,
  resolvePersonDisplayName,
  parseStageScheduleInput,
  attachHolidayBlockedDates,
  applyPlanToEntries,
  assertPlanConflicts,
  entryIsTimesheetLocked
};