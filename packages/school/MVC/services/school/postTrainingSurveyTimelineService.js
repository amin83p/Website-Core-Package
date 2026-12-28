'use strict';

const postTrainingSurveyService = require('./postTrainingSurveyService');
const schoolTimelineShared = require('./schoolTimelineShared');
const { requireCoreModule } = require('./schoolCoreContracts');
const {
  getDateKeyInTimezone,
  resolveActiveOrgTimezoneFromUser,
  resolveDefaultTimezone
} = requireCoreModule('MVC/utils/timezoneUtils');

const {
  sortTimelineEvents,
  computeTimelineDateRange,
  filterTimelineEventsByDateRange,
  filterTimelineEventsBySources,
  countEventsBySource,
  normalizeTimelineSources,
  parseTimelineLoadQuery,
  buildSourceCatalog,
  isValidTimelineDate
} = schoolTimelineShared;

const SURVEY_TIMELINE_SOURCE_KEYS = Object.freeze([
  'creation',
  'modifications',
  'notes',
  'status_changes',
  'assignee',
  'email',
  'student',
  'phone',
  'meeting'
]);

const SURVEY_TIMELINE_SOURCE_LABELS = Object.freeze({
  creation: 'Creation',
  modifications: 'Modifications',
  notes: 'Notes',
  status_changes: 'Status changes',
  assignee: 'Assignee changes',
  email: 'Email updates',
  student: 'Student survey activity',
  phone: 'Phone updates',
  meeting: 'Meeting updates'
});

function normalizeText(value) {
  return String(value || '').trim();
}

function resolveSurveyDisplayTimeZone(reqUser) {
  if (!reqUser || typeof reqUser !== 'object') return resolveDefaultTimezone();
  return resolveActiveOrgTimezoneFromUser(reqUser);
}

function resolveSurveyEventSource(event) {
  const type = normalizeText(event?.type).toLowerCase();
  if (type === 'created') return 'creation';
  if (type === 'status_changed') return 'status_changes';
  if (type === 'assignee_changed') return 'assignee';
  if (type === 'survey_update') {
    const channel = normalizeText(event?.updateChannel).toLowerCase();
    if (channel === 'phone_survey') return 'phone';
    if (channel === 'email' || channel === 'phone' || channel === 'meeting') return channel;
    return 'modifications';
  }
  if (type === 'survey_email' || type === 'survey_email_status') return 'email';
  if (type === 'survey_invitation_opened' || type === 'survey_started' || type === 'survey_auth_failed') {
    return 'student';
  }
  if (type === 'survey_response') return 'status_changes';
  if (type === 'updated') {
    const changes = Array.isArray(event?.changes) ? event.changes : [];
    const paths = changes
      .map((row) => normalizeText(row?.path).toLowerCase())
      .filter(Boolean);
    if (paths.length > 0 && paths.every((path) => path === 'notes')) return 'notes';
    return 'modifications';
  }
  return 'modifications';
}

function instantToTimelineDate(iso, timeZone) {
  const raw = normalizeText(iso);
  if (!raw) return '';
  const dateKey = getDateKeyInTimezone(raw, timeZone);
  return isValidTimelineDate(dateKey) ? dateKey : raw.slice(0, 10);
}

function buildSurveyTooltipLines(activityEvent) {
  const lines = [];
  const actor = normalizeText(activityEvent?.actorName);
  if (actor && actor !== '—') lines.push('By: ' + actor);
  const detail = normalizeText(activityEvent?.detail);
  if (detail) lines.push(detail);
  const email = activityEvent?.email && typeof activityEvent.email === 'object' ? activityEvent.email : null;
  if (email) {
    const templateName = normalizeText(email.templateName);
    const recipient = normalizeText(email.recipient);
    const status = normalizeText(email.status);
    if (templateName) lines.push(`Template: ${templateName}`);
    if (recipient) lines.push(`Recipient: ${recipient}`);
    if (status) lines.push(`Delivery: ${status}`);
    if (normalizeText(email.error)) lines.push(`Error: ${normalizeText(email.error)}`);
  }
  const changes = Array.isArray(activityEvent?.changes) ? activityEvent.changes : [];
  changes.forEach((row) => {
    const label = normalizeText(row?.label || row?.path || 'Field');
    const from = normalizeText(row?.from) || '—';
    const to = normalizeText(row?.to) || '—';
    lines.push(`${label}: ${from} → ${to}`);
  });
  return lines;
}

function mapActivityToAxisEvent(activityEvent, surveyId, timeZone, index) {
  const date = instantToTimelineDate(activityEvent?.at, timeZone);
  if (!isValidTimelineDate(date)) return null;
  const source = resolveSurveyEventSource(activityEvent);
  const type = normalizeText(activityEvent?.type) || 'event';
  const label = normalizeText(activityEvent?.title) || type;
  const id = [
    'pts',
    surveyId,
    source,
    type,
    String(activityEvent?.at || index),
    String(index)
  ].join(':');
  return {
    id,
    date,
    source,
    type: 'survey_' + type,
    label,
    sublabel: normalizeText(activityEvent?.atLabel),
    tooltipLines: buildSurveyTooltipLines(activityEvent),
    action: { kind: 'noop' }
  };
}

async function loadSurveyAxisEvents(surveyId, orgId, reqUser, ipAddress) {
  const row = await postTrainingSurveyService.getSurveyById(surveyId, orgId, reqUser, { ipAddress });
  const timeZone = resolveSurveyDisplayTimeZone(reqUser);
  const timeline = await postTrainingSurveyService.getSurveyActivityTimeline(surveyId, orgId, reqUser, ipAddress);

  const events = [];
  (Array.isArray(timeline.events) ? timeline.events : []).forEach((activityEvent, index) => {
    const axis = mapActivityToAxisEvent(activityEvent, surveyId, timeZone, index);
    if (axis) events.push(axis);
  });

  const studentLabel = normalizeText(row.studentNameSnapshot) || normalizeText(row.studentId);
  return {
    subject: {
      id: String(row.id || '').trim(),
      label: [studentLabel, String(row.id || '').trim()].filter(Boolean).join(' · ')
    },
    events,
    surveyRow: row
  };
}

function buildSurveyTimelineSourceCatalog() {
  return buildSourceCatalog(SURVEY_TIMELINE_SOURCE_KEYS, SURVEY_TIMELINE_SOURCE_LABELS);
}

async function buildSurveyTimelineLoadOptions(surveyId, orgId, reqUser, ipAddress) {
  const collected = await loadSurveyAxisEvents(surveyId, orgId, reqUser, ipAddress);
  const sorted = sortTimelineEvents(collected.events);
  return {
    fullRange: computeTimelineDateRange(sorted),
    sources: buildSurveyTimelineSourceCatalog(),
    countsBySource: countEventsBySource(sorted, SURVEY_TIMELINE_SOURCE_KEYS, resolveSurveyEventSource)
  };
}

async function buildSurveyTimeline(surveyId, orgId, reqUser, options = {}) {
  const opt = options && typeof options === 'object' ? options : {};
  const collected = await loadSurveyAxisEvents(surveyId, orgId, reqUser, opt.ipAddress);
  const sourceList = normalizeTimelineSources(opt.sources, SURVEY_TIMELINE_SOURCE_KEYS);
  const startDate = isValidTimelineDate(opt.startDate) ? normalizeText(opt.startDate) : '';
  const endDate = isValidTimelineDate(opt.endDate) ? normalizeText(opt.endDate) : '';

  const bySource = filterTimelineEventsBySources(
    collected.events,
    sourceList,
    SURVEY_TIMELINE_SOURCE_KEYS
  );
  const sortedBeforeDate = sortTimelineEvents(bySource);
  const fullRange = computeTimelineDateRange(sortTimelineEvents(collected.events));
  const dateFiltered = filterTimelineEventsByDateRange(sortedBeforeDate, startDate, endDate);
  const sorted = sortTimelineEvents(dateFiltered);
  const range = computeTimelineDateRange(sorted);

  const appliedRange = {
    startDate: startDate || range.minDate || fullRange.minDate,
    endDate: endDate || range.maxDate || fullRange.maxDate
  };

  return {
    subject: collected.subject,
    student: collected.subject,
    range,
    events: sorted,
    truncated: false,
    meta: {
      fullRange,
      appliedRange,
      appliedSources: sourceList,
      countsBySource: countEventsBySource(
        sortTimelineEvents(collected.events),
        SURVEY_TIMELINE_SOURCE_KEYS,
        resolveSurveyEventSource
      ),
      sourceCatalog: buildSurveyTimelineSourceCatalog()
    }
  };
}

module.exports = {
  SURVEY_TIMELINE_SOURCE_KEYS,
  SURVEY_TIMELINE_SOURCE_LABELS,
  resolveSurveyEventSource,
  parseTimelineLoadQuery: (query) => parseTimelineLoadQuery(query, SURVEY_TIMELINE_SOURCE_KEYS),
  buildSurveyTimelineLoadOptions,
  buildSurveyTimeline
};
