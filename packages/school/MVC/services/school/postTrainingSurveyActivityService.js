'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');
const { buildActionStateDiff } = requireCoreModule('MVC/utils/actionStateDiff');
const { idsEqual } = requireCoreModule('MVC/utils/idAdapter');
const {
  normalizeActivityLog,
  normalizeActivityLogEntry,
  POST_TRAINING_SURVEY_ACTIVITY_LOG_MAX
} = require('../../models/school/schoolPostTrainingSurveyModel');

const DEDUPE_MS = 1000;

function normalizeText(value) {
  return String(value || '').trim();
}

function statusLabel(status) {
  const token = normalizeText(status).toLowerCase();
  if (token === 'draft') return 'Draft';
  if (token === 'in_progress') return 'In Progress';
  if (token === 'read') return 'Read (legacy)';
  if (token === 'completed') return 'Completed';
  if (token === 'closed') return 'Closed';
  if (token === 'swag_sent') return 'SWAG Sent';
  return 'New';
}

function countIncludedEnrollments(enrollments) {
  return (Array.isArray(enrollments) ? enrollments : []).filter((row) => row?.included !== false).length;
}

function summarizeDeliveryMethods(methods) {
  return (Array.isArray(methods) ? methods : [])
    .filter((row) => row?.enabled !== false)
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
    .map((row) => {
      const ch = normalizeText(row.channel).toLowerCase();
      const label = ch === 'phone' ? 'Phone' : ch === 'in_person' ? 'In Person' : 'Email';
      return `${label} (${row.maxAttempts || 0})`;
    })
    .join(' · ');
}

function buildTimelineComparableSurvey(row = {}) {
  return {
    status: normalizeText(row.status).toLowerCase(),
    assigneeNameSnapshot: normalizeText(row.assigneeNameSnapshot),
    notes: normalizeText(row.notes),
    offerSwagAfterCompletion: row.offerSwagAfterCompletion === true,
    eligibleSwagIds: Array.isArray(row.eligibleSwagIds) ? [...row.eligibleSwagIds].sort() : [],
    deliveryMethods: summarizeDeliveryMethods(row.deliveryMethods),
    includedEnrollmentCount: countIncludedEnrollments(row.enrollments)
  };
}

function formatChangeValue(value) {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  if (value == null || value === '') return '—';
  if (Array.isArray(value)) return value.join(', ');
  return String(value);
}

function humanizeChangePath(path) {
  const map = {
    status: 'Status',
    assigneeNameSnapshot: 'Assignee',
    notes: 'Notes',
    offerSwagAfterCompletion: 'Offer swag',
    eligibleSwagIds: 'Eligible swag items',
    deliveryMethods: 'Delivery methods',
    includedEnrollmentCount: 'Included enrollments'
  };
  return map[path] || path;
}

function buildSemanticChanges(beforeRow, afterRow) {
  const before = buildTimelineComparableSurvey(beforeRow);
  const after = buildTimelineComparableSurvey(afterRow);
  const diff = buildActionStateDiff(before, after);
  const changes = (diff?.changes || []).map((row) => ({
    path: row.path,
    label: humanizeChangePath(row.path),
    type: row.type,
    from: formatChangeValue(row.from),
    to: formatChangeValue(row.to)
  }));
  return changes;
}

function resolveActorFromUser(reqUser, actorNameFallback = '') {
  const actorUserId = String(reqUser?.id || '').trim();
  const actorName = normalizeText(reqUser?.name || reqUser?.displayName || actorNameFallback) || actorUserId || 'System';
  return { actorUserId, actorName };
}

function appendActivityLog(existingLog, entry) {
  if (entry == null) return normalizeActivityLog(existingLog);
  const normalizedEntry = normalizeActivityLogEntry(entry);
  if (!normalizedEntry) return normalizeActivityLog(existingLog);
  const log = normalizeActivityLog(existingLog);
  const next = [...log, normalizedEntry];
  if (next.length <= POST_TRAINING_SURVEY_ACTIVITY_LOG_MAX) return next;
  return next.slice(next.length - POST_TRAINING_SURVEY_ACTIVITY_LOG_MAX);
}

function eventKey(type, at) {
  const ms = Date.parse(at || '');
  return `${normalizeText(type)}@${Number.isFinite(ms) ? Math.floor(ms / DEDUPE_MS) : at}`;
}

function dedupeEvents(events) {
  const seen = new Set();
  const out = [];
  (Array.isArray(events) ? events : []).forEach((row) => {
    const key = eventKey(row.type, row.at);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(row);
  });
  return out;
}

function mapLogToTimelineEvent(entry, formatAt) {
  const bag = {
    source: 'log',
    at: entry.at,
    atLabel: formatAt(entry.at),
    type: entry.type,
    title: entry.title,
    detail: entry.detail,
    actorName: entry.actorName,
    changes: Array.isArray(entry.changes) ? entry.changes : []
  };
  if (entry.updateChannel) bag.updateChannel = entry.updateChannel;
  if (entry.outcome) bag.outcome = entry.outcome;
  if (entry.email) bag.email = entry.email;
  return bag;
}

function synthesizeLegacyEvents(survey, formatAt) {
  const events = [];
  const createdAt = normalizeText(survey?.audit?.createDateTime);
  if (createdAt) {
    const assignee = normalizeText(survey.assigneeNameSnapshot);
    const status = statusLabel(survey.status);
    events.push({
      source: 'legacy',
      at: createdAt,
      atLabel: formatAt(createdAt),
      type: 'created',
      title: 'Survey created',
      detail: assignee
        ? `Status: ${status}. Assignee: ${assignee}.`
        : `Status: ${status}.`,
      actorName: normalizeText(survey.createdByNameSnapshot) || '—',
      changes: []
    });
  }

  const history = Array.isArray(survey.assigneeHistory) ? survey.assigneeHistory : [];
  history.forEach((row) => {
    const assignedAt = normalizeText(row?.assignedAt);
    const name = normalizeText(row?.nameSnapshot) || normalizeText(row?.personId);
    if (assignedAt && name) {
      events.push({
        source: 'legacy',
        at: assignedAt,
        atLabel: formatAt(assignedAt),
        type: 'assignee_changed',
        title: 'Assignee set',
        detail: name,
        actorName: '—',
        changes: []
      });
    }
    const disabledAt = normalizeText(row?.disabledAt);
    if (disabledAt && name) {
      events.push({
        source: 'legacy',
        at: disabledAt,
        atLabel: formatAt(disabledAt),
        type: 'assignee_changed',
        title: 'Assignee ended',
        detail: name,
        actorName: '—',
        changes: []
      });
    }
  });

  const readAt = normalizeText(survey?.readAt);
  if (readAt) {
    events.push({
      source: 'legacy',
      at: readAt,
      atLabel: formatAt(readAt),
      type: 'status_changed',
      title: 'Marked as read',
      detail: 'Status changed from New to Read.',
      actorName: '—',
      changes: [{ path: 'status', label: 'Status', type: 'changed', from: 'New', to: 'Read' }]
    });
  }

  return events;
}

function sortEventsAscending(events) {
  return [...events].sort((a, b) => {
    const ta = Date.parse(a?.at || '');
    const tb = Date.parse(b?.at || '');
    if (Number.isNaN(ta) && Number.isNaN(tb)) return 0;
    if (Number.isNaN(ta)) return 1;
    if (Number.isNaN(tb)) return -1;
    return ta - tb;
  });
}

function buildSurveyActivityTimeline(survey, reqUser, formatAt) {
  const formatFn = typeof formatAt === 'function'
    ? formatAt
    : (iso) => (iso ? String(iso) : '—');

  const fromLog = normalizeActivityLog(survey?.activityLog).map((entry) => mapLogToTimelineEvent(entry, formatFn));
  const synthesized = synthesizeLegacyEvents(survey, formatFn);
  const merged = dedupeEvents(sortEventsAscending([...fromLog, ...synthesized]));

  return {
    surveyId: String(survey?.id || '').trim(),
    studentId: String(survey?.studentId || '').trim(),
    studentLabel: normalizeText(survey?.studentNameSnapshot) || String(survey?.studentId || '').trim(),
    events: merged
  };
}

function buildCreatedActivityEntry(survey, reqUser) {
  const { actorUserId, actorName } = resolveActorFromUser(reqUser, survey?.createdByNameSnapshot);
  const now = survey?.audit?.createDateTime || new Date().toISOString();
  const status = statusLabel(survey?.status);
  const assignee = normalizeText(survey?.assigneeNameSnapshot);
  return normalizeActivityLogEntry({
    at: now,
    type: 'created',
    actorUserId,
    actorName,
    title: 'Survey created',
    detail: assignee ? `Status: ${status}. Assignee: ${assignee}.` : `Status: ${status}.`,
    changes: []
  });
}

function buildUpdatedActivityEntry(beforeRow, afterRow, reqUser) {
  const changes = buildSemanticChanges(beforeRow, afterRow);
  if (!changes.length) return null;
  const { actorUserId, actorName } = resolveActorFromUser(reqUser);
  return normalizeActivityLogEntry({
    at: new Date().toISOString(),
    type: 'updated',
    actorUserId,
    actorName,
    title: 'Survey updated',
    detail: `${changes.length} field(s) changed.`,
    changes
  });
}

function buildStatusChangedActivityEntry(fromStatus, toStatus, reqUser, atIso) {
  const fromLabel = statusLabel(fromStatus);
  const toLabel = statusLabel(toStatus);
  if (normalizeText(fromStatus).toLowerCase() === normalizeText(toStatus).toLowerCase()) return null;
  const { actorUserId, actorName } = resolveActorFromUser(reqUser);
  return normalizeActivityLogEntry({
    at: atIso || new Date().toISOString(),
    type: 'status_changed',
    actorUserId,
    actorName,
    title: 'Status changed',
    detail: `${fromLabel} → ${toLabel}`,
    changes: [{
      path: 'status',
      label: 'Status',
      type: 'changed',
      from: fromLabel,
      to: toLabel
    }]
  });
}

const UPDATE_CHANNEL_LABELS = {
  email: 'Email',
  phone: 'Phone',
  phone_survey: 'Phone survey',
  meeting: 'Meeting'
};

function updateChannelLabel(channel) {
  const token = normalizeText(channel).toLowerCase();
  return UPDATE_CHANNEL_LABELS[token] || token || 'Update';
}

function buildSurveyUpdateActivityEntry(payload, reqUser) {
  const channel = normalizeText(payload?.updateChannel).toLowerCase();
  const notes = normalizeText(payload?.notes);
  const outcome = normalizeText(payload?.outcome).toLowerCase();
  const recordedAt = normalizeText(payload?.recordedAt) || new Date().toISOString();
  const { actorUserId, actorName } = resolveActorFromUser(reqUser);
  const channelLabel = updateChannelLabel(channel);
  return normalizeActivityLogEntry({
    at: recordedAt,
    type: 'survey_update',
    actorUserId,
    actorName,
    title: `${channelLabel} update`,
    detail: notes,
    updateChannel: channel,
    outcome,
    changes: []
  });
}

function buildSurveyInvitationOpenedEntry({ tokenId, at } = {}) {
  const id = normalizeText(tokenId);
  if (!id) return null;
  return normalizeActivityLogEntry({
    at: normalizeText(at) || new Date().toISOString(),
    type: 'survey_invitation_opened',
    actorUserId: 'STUDENT',
    actorName: 'Student',
    title: 'Survey link opened',
    detail: 'Student opened the survey invitation link.',
    updateChannel: 'email',
    email: { attemptId: id, status: 'opened' },
    changes: []
  });
}

function buildSurveyStartedEntry({ tokenId, at } = {}) {
  const id = normalizeText(tokenId);
  if (!id) return null;
  return normalizeActivityLogEntry({
    at: normalizeText(at) || new Date().toISOString(),
    type: 'survey_started',
    actorUserId: 'STUDENT',
    actorName: 'Student',
    title: 'Survey started',
    detail: 'Student accessed the survey questionnaire.',
    updateChannel: 'email',
    email: { attemptId: id, status: 'started' },
    changes: []
  });
}

function buildSurveyAuthFailedEntry({ tokenId, at, reason, locked } = {}) {
  const id = normalizeText(tokenId);
  if (!id) return null;
  const detail = locked === true
    ? 'Identity verification failed and the survey link is temporarily locked.'
    : (normalizeText(reason) || 'Identity verification failed.');
  return normalizeActivityLogEntry({
    at: normalizeText(at) || new Date().toISOString(),
    type: 'survey_auth_failed',
    actorUserId: 'STUDENT',
    actorName: 'Student',
    title: locked === true ? 'Survey access locked' : 'Survey verification failed',
    detail,
    updateChannel: 'email',
    email: { attemptId: id, status: 'auth_failed', error: detail },
    changes: []
  });
}

function buildSurveyEmailActivityEntry(payload, reqUser) {
  const status = normalizeText(payload?.status).toLowerCase() || 'queued';
  const templateName = normalizeText(payload?.templateName) || 'Email template';
  const recipient = normalizeText(payload?.recipient);
  const statusLabel = status === 'sent'
    ? 'sent'
    : status === 'failed'
      ? 'failed'
      : status === 'scheduled'
        ? 'scheduled'
        : 'queued';
  const { actorUserId, actorName } = resolveActorFromUser(reqUser);
  const detailParts = [`${templateName} ${statusLabel}`];
  if (recipient) detailParts.push(`to ${recipient}`);
  if (payload?.error) detailParts.push(normalizeText(payload.error));
  return normalizeActivityLogEntry({
    at: normalizeText(payload?.at) || new Date().toISOString(),
    type: 'survey_email',
    actorUserId,
    actorName,
    title: status === 'sent' ? 'Survey email sent' : status === 'failed' ? 'Survey email failed' : 'Survey email scheduled',
    detail: detailParts.join(' · '),
    updateChannel: 'email',
    email: {
      attemptId: payload?.attemptId,
      outboxId: payload?.outboxId,
      templateId: payload?.templateId,
      templateName,
      recipient,
      subject: payload?.subject,
      status,
      sendAt: payload?.sendAt,
      sentAt: payload?.sentAt,
      error: payload?.error
    },
    changes: []
  });
}

function buildAssigneeChangedActivityEntry(assigneeName, reqUser, detailTitle) {
  const name = normalizeText(assigneeName);
  if (!name) return null;
  const { actorUserId, actorName } = resolveActorFromUser(reqUser);
  return normalizeActivityLogEntry({
    at: new Date().toISOString(),
    type: 'assignee_changed',
    actorUserId,
    actorName,
    title: detailTitle || 'Assignee changed',
    detail: name,
    changes: [{
      path: 'assigneeNameSnapshot',
      label: 'Assignee',
      type: 'changed',
      from: '—',
      to: name
    }]
  });
}

module.exports = {
  appendActivityLog,
  resolveActorFromUser,
  buildSurveyActivityTimeline,
  buildCreatedActivityEntry,
  buildUpdatedActivityEntry,
  buildStatusChangedActivityEntry,
  buildAssigneeChangedActivityEntry,
  buildSurveyUpdateActivityEntry,
  buildSurveyEmailActivityEntry,
  buildSurveyInvitationOpenedEntry,
  buildSurveyStartedEntry,
  buildSurveyAuthFailedEntry,
  buildSemanticChanges,
  synthesizeLegacyEvents,
  updateChannelLabel
};
