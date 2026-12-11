'use strict';

const notificationRuleModel = require('../../models/school/notificationRuleModel');
const sessionUncompletedNotificationService = require('./sessionUncompletedNotificationService');
const studentMetricsRuleService = require('./notificationCenterStudentMetricsRuleService');
const attendanceMonitoringService = require('./notificationCenterAttendanceMonitoringService');

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const SESSION_TIMING_LABELS = {
  same_day: 'same day as session',
  next_day: 'day after session',
  daily_digest: 'daily digest of sessions'
};

function cleanText(value) {
  return String(value || '').trim();
}

function formatWeekdaysLabel(daysOfWeek = []) {
  const days = notificationRuleModel.normalizeDaysOfWeek(daysOfWeek);
  if (!days.length) return '';
  if (days.length >= 7) return 'Daily';
  return days.map((d) => WEEKDAY_SHORT[Number(d)]).filter(Boolean).join(' · ');
}

function resolveRuleDaysOfWeekFromSchedule(schedule = {}) {
  const hadExplicitDays = schedule.daysOfWeek !== undefined && schedule.daysOfWeek !== null && schedule.daysOfWeek !== '';
  const days = notificationRuleModel.normalizeDaysOfWeek(schedule.daysOfWeek);
  if (days.length) return days;
  if (schedule.scheduleEnabled === true && !hadExplicitDays) return [0, 1, 2, 3, 4, 5, 6];
  return [];
}

function resolveNotificationCenterTaskScheduleType(daysOfWeek = []) {
  const days = notificationRuleModel.normalizeDaysOfWeek(daysOfWeek);
  const unique = [...new Set(days.map((d) => Number(d)).filter((n) => Number.isFinite(n) && n >= 0 && n <= 6))];
  if (unique.length >= 7) {
    return { scheduleType: 'daily', daysOfWeek: [] };
  }
  return { scheduleType: 'weekly', daysOfWeek: unique.sort((a, b) => a - b) };
}

function formatRuleRunScheduleSummary(rule = {}, orgTimeZone = 'UTC') {
  const schedule = rule.schedule && typeof rule.schedule === 'object' ? rule.schedule : {};
  if (schedule.scheduleEnabled !== true) {
    return 'Scheduled evaluation off';
  }
  const runAtTime = cleanText(schedule.runAtTime).slice(0, 5) || '08:00';
  const tz = cleanText(orgTimeZone) || 'UTC';
  const days = resolveRuleDaysOfWeekFromSchedule(schedule);
  if (!days.length) return 'Scheduled evaluation enabled (no weekdays selected)';
  const weekdayLabel = formatWeekdaysLabel(days);
  return `Runs ${weekdayLabel} at ${runAtTime} (${tz})`;
}

function formatStudentDailyStatusList(criteria = {}) {
  const toggles = criteria.sessionStatuses && typeof criteria.sessionStatuses === 'object'
    ? criteria.sessionStatuses
    : {};
  const keys = ['absent', 'late', 'leftEarly', 'present'];
  const enabled = keys.filter((key) => toggles[key]?.enabled === true);
  if (!enabled.length) return 'run date (no statuses enabled)';
  const labels = enabled.map((key) => studentMetricsRuleService.formatSessionStatusLabel(key));
  return `run date — ${labels.join(', ')}`;
}

function formatRuleCriteriaSummary(rule = {}) {
  const ruleType = cleanText(rule.ruleType).toLowerCase();
  const criteria = rule.criteria && typeof rule.criteria === 'object' ? rule.criteria : {};

  if (ruleType === notificationRuleModel.ATTENDANCE_MONITORING_RULE_TYPE) {
    const range = criteria.sessionDateRange || { type: 'this_week' };
    const period = range.type === 'custom' ? `${range.startDate} to ${range.endDate}`
      : range.type === 'days_before_today' ? `Last ${range.daysBeforeToday} days`
        : notificationRuleModel.ATTENDANCE_MONITORING_PERIODS[range.type];
    const count = criteria.studentIds?.length || 0;
    return `${count} selected ${count === 1 ? 'student' : 'students'} · ${period} · ${attendanceMonitoringService.describeConditions(criteria.statusConditions)}`;
  }

  if (notificationRuleModel.isStudentMetricRuleType(ruleType)) {
    const period = sessionUncompletedNotificationService.describeSessionDateRange(criteria.sessionDateRange || {});
    const mode = notificationRuleModel.normalizeStudentMetricEvaluationMode(criteria.evaluationMode);
    const hasConditions = notificationRuleModel.studentMetricCriteriaHasEnabledMetricCondition(criteria);
    if (hasConditions) {
      const logic = String(criteria.conditionLogic || 'any').toLowerCase() === 'all' ? 'all' : 'any';
      return `Evaluates: session status conditions (${logic}) in ${period}`;
    }
    if (mode === 'daily_session_status') {
      return `Evaluates: ${formatStudentDailyStatusList(criteria)}`;
    }
    return `Evaluates: attendance rollup through run date (${period})`;
  }

  if (ruleType === 'timesheet_not_submitted') {
    return 'Evaluates: timesheet submission status for selected period';
  }

  const timingMode = notificationRuleModel.normalizeNotificationTimingMode(
    criteria.notificationTiming?.mode,
    'daily_digest'
  );
  const timingLabel = SESSION_TIMING_LABELS[timingMode] || timingMode;
  if (timingMode === 'daily_digest') {
    const period = sessionUncompletedNotificationService.describeSessionDateRange(criteria.sessionDateRange || {});
    return `Evaluates: ${timingLabel} (${period})`;
  }
  return `Evaluates: sessions on ${timingLabel}`;
}

function formatRuleDeliverySummary(rule = {}) {
  const channels = rule.channels && typeof rule.channels === 'object' ? rule.channels : {};
  const email = channels.email && typeof channels.email === 'object' ? channels.email : {};
  const sms = channels.sms && typeof channels.sms === 'object' ? channels.sms : {};
  if (rule.ruleType === notificationRuleModel.ATTENDANCE_MONITORING_RULE_TYPE) {
    return `Manager report email at ${cleanText(email.sendAtTime).slice(0, 5) || '18:00'}`;
  }
  const parts = [];
  if (email.enabled === true) {
    parts.push(`Email at ${cleanText(email.sendAtTime).slice(0, 5) || '18:00'}`);
  }
  if (sms.enabled === true) {
    parts.push(`SMS at ${cleanText(sms.sendAtTime).slice(0, 5) || '18:00'}`);
  }
  if (!parts.length) return 'Delivery channels off';
  return `Sends: ${parts.join('; ')}`;
}

function formatRuleAtAGlance(rule = {}, orgTimeZone = 'UTC') {
  return {
    runSchedule: formatRuleRunScheduleSummary(rule, orgTimeZone),
    criteria: formatRuleCriteriaSummary(rule),
    delivery: formatRuleDeliverySummary(rule)
  };
}

function buildNotificationCenterTaskDescription(rule = {}) {
  return formatRuleCriteriaSummary(rule);
}

module.exports = {
  WEEKDAY_SHORT,
  formatWeekdaysLabel,
  resolveRuleDaysOfWeekFromSchedule,
  resolveNotificationCenterTaskScheduleType,
  formatRuleRunScheduleSummary,
  formatRuleCriteriaSummary,
  formatRuleDeliverySummary,
  formatRuleAtAGlance,
  buildNotificationCenterTaskDescription
};
