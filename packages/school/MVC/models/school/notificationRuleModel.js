const { requireCoreModule, resolveCoreRoot } = require('../../services/school/schoolCoreModuleResolver');
const fs = require('fs').promises;
const fsSync = require('fs');
const path = require('path');
const { queueWrite } = requireCoreModule('MVC/models/fileQueue');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const notificationEntityIdService = require('../../services/school/notificationEntityIdService');
const { resolveSchoolCreateId } = require('../../services/school/schoolEntityIdAllocationService');

const dataPath = path.join(resolveCoreRoot(), 'data/school/notificationRules.json');

fsSync.mkdirSync(path.dirname(dataPath), { recursive: true });
if (!fsSync.existsSync(dataPath)) {
  fsSync.writeFileSync(dataPath, '[]');
}

const SESSION_DATE_RANGE_TYPES = Object.freeze([
  'today',
  'this_week',
  'two_weeks',
  'this_month',
  'days_before_today',
  'timesheet_period'
]);

const METRIC_SESSION_STATUSES = Object.freeze(['absent', 'late', 'leftEarly', 'present']);

const ATTENDANCE_MONITORING_RULE_TYPE = 'student_attendance_monitoring';
const ATTENDANCE_MONITORING_PERIODS = Object.freeze({
  today: 'Today',
  this_week: 'This week',
  two_weeks: 'This and previous week',
  this_month: 'This month',
  days_before_today: 'Last N days',
  custom: 'Custom dates'
});
const ATTENDANCE_MONITORING_STATUSES = Object.freeze({
  present: 'Present',
  late: 'Late',
  lateExcused: 'Late (excused)',
  leftEarly: 'Left early',
  leftEarlyExcused: 'Left early (excused)',
  absent: 'Absent',
  absentExcused: 'Absent (excused)',
  acf: 'Absent Camera Off',
  acfExcused: 'Absent Camera Off (excused)',
  notApplicable: 'N/A',
  unmarked: 'Unmarked'
});
const LEGACY_MONITORING_EXCUSE_LABEL = 'Excused absence or ACF (combined)';

const NOTIFICATION_RULE_TYPE_LABELS = Object.freeze({
  session_without_book_report: 'Sessions without Book Coverage Reports',
  session_without_notes: 'Sessions without Notes',
  session_with_cases: 'Sessions with Cases',
  session_with_activities: 'Sessions with Activities',
  session_assigned_reports_not_submitted: 'Not Submitted Assigned Reports',
  session_class_conduct_not_completed: 'Not Completed Class Conduct',
  student_poor_attendance: 'Students with Poor Attendance',
  student_poor_punctuality: 'Students with Poor Punctuality',
  [ATTENDANCE_MONITORING_RULE_TYPE]: 'Attendance Monitoring'
});

const STUDENT_METRIC_RULE_TYPES = Object.freeze([
  'student_poor_attendance',
  'student_poor_punctuality'
]);

const THRESHOLD_CONDITION_LOGIC = Object.freeze(['all', 'any']);

const STUDENT_METRIC_EVALUATION_MODES = Object.freeze([
  'period_thresholds',
  'daily_session_status'
]);

function formatNotificationTokenLabel(value) {
  const text = cleanString(value, { max: 200, allowEmpty: true });
  if (!text) return '';
  const labeled = NOTIFICATION_RULE_TYPE_LABELS[text.toLowerCase()];
  if (labeled) return labeled;
  return text
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

const NOTIFICATION_RULE_TYPES = Object.freeze([
  'session_not_final',
  'session_attendance_incomplete',
  'session_without_book_report',
  'session_without_notes',
  'session_with_cases',
  'session_with_activities',
  'session_assigned_reports_not_submitted',
  'session_class_conduct_not_completed',
  'timesheet_not_submitted',
  'student_poor_attendance',
  'student_poor_punctuality',
  ATTENDANCE_MONITORING_RULE_TYPE
]);

function isStudentMetricRuleType(ruleType = '') {
  const token = cleanString(ruleType, { max: 80, allowEmpty: true }).toLowerCase();
  return STUDENT_METRIC_RULE_TYPES.includes(token);
}

const LEGACY_SESSION_RULE_KEY = 'legacy_session_not_final';

const SESSION_NOTIFICATION_TIMING_MODES = Object.freeze(['same_day', 'next_day', 'daily_digest']);

const SESSION_RULE_TYPES_WITH_TIMING = new Set([
  'session_not_final',
  'session_attendance_incomplete',
  'session_without_book_report',
  'session_without_notes',
  'session_with_cases',
  'session_with_activities',
  'session_assigned_reports_not_submitted',
  'session_class_conduct_not_completed'
]);

function normalizeNotificationTimingMode(value, fallback = 'daily_digest') {
  const token = cleanString(value, { max: 40, allowEmpty: true }).toLowerCase();
  if (token === 'daily_all') return 'daily_digest';
  if (SESSION_NOTIFICATION_TIMING_MODES.includes(token)) return token;
  return fallback;
}

function notificationTimingModeToSendWhen(mode) {
  const normalized = normalizeNotificationTimingMode(mode);
  return normalized === 'daily_digest' ? 'daily_all' : normalized;
}

function resolveRuleNotificationTimingMode(rule = {}) {
  const criteriaMode = rule?.criteria?.notificationTiming?.mode;
  if (criteriaMode) return normalizeNotificationTimingMode(criteriaMode);
  const emailSendWhen = cleanString(rule?.channels?.email?.sendWhen, { max: 40, allowEmpty: true }).toLowerCase();
  if (emailSendWhen) {
    return normalizeNotificationTimingMode(emailSendWhen === 'daily_all' ? 'daily_digest' : emailSendWhen);
  }
  return 'daily_digest';
}

function isDailyDigestNotificationTiming(rule = {}) {
  return resolveRuleNotificationTimingMode(rule) === 'daily_digest';
}

function shouldUseNotificationCenterRunBatchDispatch(rule = {}) {
  const ruleType = cleanString(rule?.ruleType, { max: 80, allowEmpty: true }).toLowerCase();
  if (isStudentMetricRuleType(ruleType) || ruleType === ATTENDANCE_MONITORING_RULE_TYPE) return true;
  if (ruleType === 'timesheet_not_submitted') return true;
  return isDailyDigestNotificationTiming(rule);
}

function normalizeSessionDateRange(raw = {}) {
  const input = isPlainObject(raw) ? raw : {};
  const type = cleanString(input.type, { max: 40, allowEmpty: true }) || 'this_week';
  let daysBeforeToday = input.daysBeforeToday;
  if (daysBeforeToday !== undefined && daysBeforeToday !== null && String(daysBeforeToday).trim() !== '') {
    const parsed = Number.parseInt(String(daysBeforeToday), 10);
    daysBeforeToday = Number.isFinite(parsed) ? Math.max(1, Math.min(365, parsed)) : null;
  } else {
    daysBeforeToday = null;
  }
  return { type, daysBeforeToday };
}

function normalizeNotificationTiming(raw = {}, ruleType = 'session_not_final') {
  if (!SESSION_RULE_TYPES_WITH_TIMING.has(ruleType)) {
    return { mode: 'daily_digest' };
  }
  const input = isPlainObject(raw) ? raw : {};
  return { mode: normalizeNotificationTimingMode(input.mode) };
}

function applyNotificationTimingToChannels(rule = {}) {
  if (!rule || typeof rule !== 'object') return rule;
  if (!SESSION_RULE_TYPES_WITH_TIMING.has(rule.ruleType)) return rule;
  const sendWhen = notificationTimingModeToSendWhen(resolveRuleNotificationTimingMode(rule));
  const channels = rule.channels && typeof rule.channels === 'object' ? rule.channels : {};
  rule.channels = {
    email: { ...(channels.email || {}), sendWhen },
    sms: { ...(channels.sms || {}), sendWhen }
  };
  return rule;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cleanString(value, { max = 5000, allowEmpty = true } = {}) {
  if (value === undefined || value === null) return allowEmpty ? '' : null;
  const text = String(value).replace(/\0/g, '').trim();
  if (!allowEmpty && !text) return null;
  return text.length > max ? text.slice(0, max) : text;
}

function cleanId(value, { max = 120, allowEmpty = false } = {}) {
  const text = cleanString(value, { max, allowEmpty });
  if (text === null) return null;
  if (!text) return allowEmpty ? '' : null;
  if (!/^[A-Za-z0-9:_./-]+$/.test(text)) throw new Error('Invalid id format.');
  return text;
}

function normalizeRuleType(value, fallback = 'session_not_final') {
  const token = cleanString(value, { max: 80, allowEmpty: true }).toLowerCase();
  return NOTIFICATION_RULE_TYPES.includes(token) ? token : fallback;
}

function normalizeBoolean(value, fallback = true) {
  if (value === true || value === false) return value;
  const token = cleanString(value, { max: 20, allowEmpty: true }).toLowerCase();
  if (['true', '1', 'yes', 'on', 'active'].includes(token)) return true;
  if (['false', '0', 'no', 'off', 'inactive'].includes(token)) return false;
  return fallback;
}

function normalizeEmailBodyMode(value) {
  const token = cleanString(value, { max: 20, allowEmpty: true }).toLowerCase();
  return token === 'plain' ? 'plain' : 'html';
}

function normalizeChannelBlock(raw = {}) {
  const input = isPlainObject(raw) ? raw : {};
  return {
    enabled: normalizeBoolean(input.enabled, false),
    sendWhen: cleanString(input.sendWhen, { max: 40, allowEmpty: true }) || 'same_day',
    prepareAtTime: cleanString(input.prepareAtTime || input.sendAtTime, { max: 8, allowEmpty: true }).slice(0, 5) || '17:00',
    sendAtTime: cleanString(input.sendAtTime, { max: 8, allowEmpty: true }).slice(0, 5) || '18:00',
    sessionDateRange: isPlainObject(input.sessionDateRange) ? {
      type: cleanString(input.sessionDateRange.type, { max: 40, allowEmpty: true }) || 'this_week',
      daysBeforeToday: input.sessionDateRange.daysBeforeToday
    } : { type: 'this_week', daysBeforeToday: null },
    emailTemplateId: cleanId(input.emailTemplateId, { max: 120, allowEmpty: true }) || '',
    emailTemplateName: cleanString(input.emailTemplateName, { max: 200, allowEmpty: true }),
    subjectTemplate: cleanString(input.subjectTemplate, { max: 500, allowEmpty: true }),
    bodyTextTemplate: cleanString(input.bodyTextTemplate, { max: 20000, allowEmpty: true }),
    bodyHtmlTemplate: cleanString(input.bodyHtmlTemplate, { max: 20000, allowEmpty: true }),
    smsTemplateId: cleanId(input.smsTemplateId, { max: 120, allowEmpty: true }) || '',
    smsTemplateName: cleanString(input.smsTemplateName, { max: 200, allowEmpty: true })
  };
}

function normalizeRecipientPersonIds(raw) {
  let values = [];
  if (Array.isArray(raw)) {
    values = raw;
  } else if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
    values = [raw];
  }
  return [...new Set(
    values
      .map((value) => toPublicId(value))
      .filter(Boolean)
  )];
}

function normalizeManagerSummary(raw = {}) {
  const input = isPlainObject(raw) ? raw : {};
  const enabled = normalizeBoolean(input.enabled, false);
  const recipientPersonIds = normalizeRecipientPersonIds(input.recipientPersonIds);
  if (enabled && !recipientPersonIds.length) {
    throw new Error('Select at least one manager recipient when manager summary is enabled.');
  }
  return {
    enabled,
    recipientPersonIds,
    subjectTemplate: cleanString(input.subjectTemplate, { max: 500, allowEmpty: true }),
    bodyTextTemplate: cleanString(input.bodyTextTemplate, { max: 20000, allowEmpty: true }),
    bodyHtmlTemplate: cleanString(input.bodyHtmlTemplate, { max: 20000, allowEmpty: true })
  };
}

function normalizeChannels(raw = {}) {
  const input = isPlainObject(raw) ? raw : {};
  const emailInput = isPlainObject(input.email) ? input.email : {};
  return {
    email: {
      ...normalizeChannelBlock(emailInput),
      emailBodyMode: normalizeEmailBodyMode(emailInput.emailBodyMode),
      ...(normalizeBoolean(emailInput.useHtmlSource, false) ? { useHtmlSource: true } : {})
    },
    sms: normalizeChannelBlock(input.sms)
  };
}

function normalizeDaysOfWeek(raw) {
  let values = [];
  if (Array.isArray(raw)) {
    values = raw;
  } else if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
    values = [raw];
  }
  return [...new Set(
    values
      .map((value) => Number.parseInt(String(value), 10))
      .filter((day) => Number.isFinite(day) && day >= 0 && day <= 6)
  )].sort((a, b) => a - b);
}

function normalizeSchedule(raw = {}, { allowLegacyAllDays = true } = {}) {
  const input = isPlainObject(raw) ? raw : {};
  const scheduleEnabled = normalizeBoolean(input.scheduleEnabled, false);
  let runAtTime = cleanString(input.runAtTime, { max: 8, allowEmpty: true }).slice(0, 5);
  if (scheduleEnabled && !/^\d{2}:\d{2}$/.test(runAtTime)) {
    runAtTime = '08:00';
  }
  const hadExplicitDays = input.daysOfWeek !== undefined && input.daysOfWeek !== null && input.daysOfWeek !== '';
  let daysOfWeek = normalizeDaysOfWeek(input.daysOfWeek);
  if (scheduleEnabled && !daysOfWeek.length && allowLegacyAllDays && !hadExplicitDays) {
    daysOfWeek = [0, 1, 2, 3, 4, 5, 6];
  }
  if (scheduleEnabled && !daysOfWeek.length) {
    throw new Error('Select at least one weekday for scheduled evaluation.');
  }
  return {
    autoQueueOnSchedule: normalizeBoolean(input.autoQueueOnSchedule, false),
    scheduleEnabled,
    runAtTime,
    daysOfWeek
  };
}

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function normalizeDateKey(value, { required = false } = {}) {
  const text = cleanString(value, { max: 12, allowEmpty: !required });
  if (!text) {
    if (required) throw new Error('Date is required.');
    return '';
  }
  if (!DATE_KEY_PATTERN.test(text)) throw new Error('Invalid date format. Use YYYY-MM-DD.');
  return text;
}

function normalizeActivityDateWindow(raw = {}) {
  const input = isPlainObject(raw) ? raw : {};
  const enabled = normalizeBoolean(input.enabled, false);
  if (!enabled) {
    return { enabled: false, startDate: '', endDate: '' };
  }
  const startDate = normalizeDateKey(input.startDate, { required: true });
  const endDate = normalizeDateKey(input.endDate, { required: true });
  if (startDate > endDate) {
    throw new Error('Activity date window start date must be on or before end date.');
  }
  return { enabled: true, startDate, endDate };
}

function isActivityDateWindowConfigured(window = {}) {
  if (!isPlainObject(window) || window.enabled !== true) return false;
  const startDate = cleanString(window.startDate, { max: 12, allowEmpty: true });
  const endDate = cleanString(window.endDate, { max: 12, allowEmpty: true });
  return DATE_KEY_PATTERN.test(startDate) && DATE_KEY_PATTERN.test(endDate);
}

function isDateWithinActivityWindow(window = {}, dateKey = '') {
  if (!isActivityDateWindowConfigured(window)) return true;
  const key = cleanString(dateKey, { max: 12, allowEmpty: true });
  if (!DATE_KEY_PATTERN.test(key)) return false;
  return key >= window.startDate && key <= window.endDate;
}

function isRuleScheduleConfigured(rule = {}) {
  if (rule.enabled !== true) return false;
  const schedule = rule.schedule && typeof rule.schedule === 'object' ? rule.schedule : {};
  if (schedule.scheduleEnabled !== true) return false;
  const runAtTime = cleanString(schedule.runAtTime, { max: 8, allowEmpty: true }).slice(0, 5);
  if (!/^\d{2}:\d{2}$/.test(runAtTime)) return false;
  const hadExplicitDays = schedule.daysOfWeek !== undefined && schedule.daysOfWeek !== null && schedule.daysOfWeek !== '';
  const days = normalizeDaysOfWeek(schedule.daysOfWeek);
  if (days.length) return true;
  if (!hadExplicitDays) return true;
  return false;
}

function isRuleScheduledEvaluationAllowed(rule = {}, dateKey = '') {
  if (!isRuleScheduleConfigured(rule)) return false;
  return isDateWithinActivityWindow(rule.activityDateWindow, dateKey);
}

function normalizeCombineWithPrevious(value, fallback = 'or') {
  const token = cleanString(value, { max: 8, allowEmpty: true }).toLowerCase();
  if (token === 'and' || token === 'or') return token;
  return fallback === 'and' ? 'and' : 'or';
}

function normalizeThresholdToggle(raw = {}, { min = 0, max = 99999, integer = true } = {}) {
  const input = isPlainObject(raw) ? raw : {};
  const enabled = normalizeBoolean(input.enabled, false);
  let value = Number(input.value);
  if (!Number.isFinite(value)) value = min;
  if (integer) value = Math.floor(value);
  value = Math.max(min, Math.min(max, value));
  const combineWithPrevious = normalizeCombineWithPrevious(input.combineWithPrevious, 'or');
  return { enabled, value, combineWithPrevious };
}

function normalizeConditionLogic(value, fallback = 'any') {
  const token = cleanString(value, { max: 8, allowEmpty: true }).toLowerCase();
  return THRESHOLD_CONDITION_LOGIC.includes(token) ? token : fallback;
}

function normalizeDepartmentIds(raw = '') {
  const source = Array.isArray(raw)
    ? raw
    : String(raw || '').split(/[,;\s]+/);
  const seen = new Set();
  const out = [];
  source.forEach((entry) => {
    const id = toPublicId(cleanId(entry, { max: 120, allowEmpty: true }));
    if (!id) return;
    const key = id.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(id);
  });
  return out.sort((a, b) => a.localeCompare(b));
}

function normalizeStudentIds(raw = '') {
  return normalizeDepartmentIds(raw);
}

function normalizeStudentMetricEvaluationMode(value, fallback = 'period_thresholds') {
  const token = cleanString(value, { max: 40, allowEmpty: true }).toLowerCase();
  return STUDENT_METRIC_EVALUATION_MODES.includes(token) ? token : fallback;
}

function normalizeSessionStatusToggles(raw = {}) {
  const input = isPlainObject(raw) ? raw : {};
  const keys = ['absent', 'late', 'leftEarly', 'present'];
  const out = {};
  keys.forEach((key) => {
    const row = input[key];
    const enabled = isPlainObject(row) ? normalizeBoolean(row.enabled, false) : normalizeBoolean(row, false);
    out[key] = { enabled };
  });
  return out;
}

function normalizeMetricConditionRow(raw = {}) {
  const input = isPlainObject(raw) ? raw : {};
  const statusToken = cleanString(input.status, { max: 32, allowEmpty: true }).trim();
  const status = METRIC_SESSION_STATUSES.includes(statusToken) ? statusToken : 'absent';
  let minOccurrences = Number.parseInt(String(input.minOccurrences ?? ''), 10);
  if (!Number.isFinite(minOccurrences)) minOccurrences = 1;
  minOccurrences = Math.max(1, Math.min(9999, minOccurrences));
  const enabled = normalizeBoolean(input.enabled, false);
  const combineWithPrevious = normalizeCombineWithPrevious(input.combineWithPrevious, 'or');
  return { status, minOccurrences, enabled, combineWithPrevious };
}

function normalizeMetricConditions(raw) {
  const source = Array.isArray(raw) ? raw : [];
  return source.map((row) => normalizeMetricConditionRow(row));
}

function normalizeStudentMetricScopeCriteria(input = {}) {
  return {
    studentIds: normalizeStudentIds(input.studentIds),
    evaluationMode: normalizeStudentMetricEvaluationMode(input.evaluationMode),
    sessionStatuses: normalizeSessionStatusToggles(input.sessionStatuses),
    metricConditions: normalizeMetricConditions(input.metricConditions)
  };
}

function normalizeStudentPoorAttendanceCriteria(input = {}) {
  const thresholdsRaw = isPlainObject(input.thresholds) ? input.thresholds : {};
  const thresholds = {
    minAbsenceCount: normalizeThresholdToggle(thresholdsRaw.minAbsenceCount, { min: 1, max: 9999 }),
    minConsecutiveAbsenceSessions: normalizeThresholdToggle(thresholdsRaw.minConsecutiveAbsenceSessions, { min: 1, max: 9999 }),
    maxAttendancePercent: normalizeThresholdToggle(thresholdsRaw.maxAttendancePercent, { min: 0, max: 100 })
  };
  return {
    sessionDateRange: normalizeSessionDateRange(input.sessionDateRange),
    thresholds,
    conditionLogic: normalizeConditionLogic(input.conditionLogic, 'any'),
    includeExcusedAbsences: normalizeBoolean(input.includeExcusedAbsences, false),
    departmentIds: normalizeDepartmentIds(input.departmentIds),
    ...normalizeStudentMetricScopeCriteria(input)
  };
}

function normalizeStudentPoorPunctualityCriteria(input = {}) {
  const thresholdsRaw = isPlainObject(input.thresholds) ? input.thresholds : {};
  const thresholds = {
    minLateSessions: normalizeThresholdToggle(thresholdsRaw.minLateSessions, { min: 1, max: 9999 }),
    minEarlyLeaveSessions: normalizeThresholdToggle(thresholdsRaw.minEarlyLeaveSessions, { min: 1, max: 9999 }),
    maxPunctualityPercent: normalizeThresholdToggle(thresholdsRaw.maxPunctualityPercent, { min: 0, max: 100 })
  };
  return {
    sessionDateRange: normalizeSessionDateRange(input.sessionDateRange),
    thresholds,
    conditionLogic: normalizeConditionLogic(input.conditionLogic, 'any'),
    departmentIds: normalizeDepartmentIds(input.departmentIds),
    ...normalizeStudentMetricScopeCriteria(input)
  };
}

function normalizeMonitoringDate(value) {
  const date = normalizeDateKey(value, { required: true });
  const instant = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(instant.getTime()) || !instant.toISOString().startsWith(date)) {
    throw new Error('Enter a valid reporting date.');
  }
  return date;
}

function normalizeAttendanceMonitoringCriteria(input) {
  const studentIds = normalizeStudentIds(input.studentIds);
  if (!studentIds.length) throw new Error('Select at least one student for Attendance Monitoring.');
  const sessionDateRange = normalizeSessionDateRange(input.sessionDateRange);
  if (!Object.hasOwn(ATTENDANCE_MONITORING_PERIODS, sessionDateRange.type)) {
    throw new Error('Select a reporting period.');
  }
  if (sessionDateRange.type === 'days_before_today' && !sessionDateRange.daysBeforeToday) {
    throw new Error('Enter the number of days in the reporting period.');
  }
  if (sessionDateRange.type === 'custom') {
    sessionDateRange.startDate = normalizeMonitoringDate(input.sessionDateRange.startDate);
    sessionDateRange.endDate = normalizeMonitoringDate(input.sessionDateRange.endDate);
    if (sessionDateRange.startDate > sessionDateRange.endDate) {
      throw new Error('Reporting end date must be on or after the start date.');
    }
  }
  const statusConditions = (Array.isArray(input.statusConditions) ? input.statusConditions : []).map((condition) => {
    const status = cleanString(condition?.status, { max: 32 });
    const minOccurrences = Number(condition?.minOccurrences);
    if ((!Object.hasOwn(ATTENDANCE_MONITORING_STATUSES, status) && status !== 'excused')
      || !Number.isInteger(minOccurrences) || minOccurrences < 1 || minOccurrences > 9999) {
      throw new Error('Each attendance condition needs a status and a count from 1 to 9999.');
    }
    return { status, minOccurrences, combineWithNext: normalizeCombineWithPrevious(condition.combineWithNext) };
  });
  return { studentIds, sessionDateRange, statusConditions };
}

function studentMetricCriteriaHasEnabledSessionStatus(criteria = {}) {
  const statuses = criteria?.sessionStatuses;
  if (!isPlainObject(statuses)) return false;
  return METRIC_SESSION_STATUSES.some((key) => statuses[key]?.enabled === true);
}

function studentMetricCriteriaHasEnabledMetricCondition(criteria = {}) {
  const list = criteria?.metricConditions;
  if (!Array.isArray(list) || !list.length) return false;
  return list.some((row) => row && row.enabled === true);
}

function studentMetricCriteriaHasEnabledThreshold(criteria = {}, ruleType = '') {
  const thresholds = criteria?.thresholds;
  if (!isPlainObject(thresholds)) return false;
  if (ruleType === 'student_poor_attendance') {
    return (thresholds.minAbsenceCount?.enabled === true)
      || (thresholds.minConsecutiveAbsenceSessions?.enabled === true)
      || (thresholds.maxAttendancePercent?.enabled === true);
  }
  if (ruleType === 'student_poor_punctuality') {
    return (thresholds.minLateSessions?.enabled === true)
      || (thresholds.minEarlyLeaveSessions?.enabled === true)
      || (thresholds.maxPunctualityPercent?.enabled === true);
  }
  return false;
}

function validateStudentMetricRuleInput(ruleType, criteria, managerSummary) {
  if (!isStudentMetricRuleType(ruleType)) return;
  const recipients = normalizeRecipientPersonIds(managerSummary?.recipientPersonIds);
  if (!recipients.length) {
    throw new Error('Add at least one manager recipient for this student metrics rule.');
  }
  const evaluationMode = normalizeStudentMetricEvaluationMode(criteria?.evaluationMode);
  const hasMetricConditions = studentMetricCriteriaHasEnabledMetricCondition(criteria);
  const hasThresholds = studentMetricCriteriaHasEnabledThreshold(criteria, ruleType);
  const hasLegacyDaily = evaluationMode === 'daily_session_status'
    && studentMetricCriteriaHasEnabledSessionStatus(criteria);
  if (!hasMetricConditions && !hasThresholds && !hasLegacyDaily) {
    throw new Error('Enable at least one session status condition or period rollup threshold on the Criteria tab.');
  }
}

function normalizeCriteria(raw = {}, ruleType = 'session_not_final') {
  const input = isPlainObject(raw) ? raw : {};
  const base = {
    sessionDateRange: normalizeSessionDateRange(input.sessionDateRange),
    notificationTiming: normalizeNotificationTiming(input.notificationTiming, ruleType),
    includeLockedSessions: normalizeBoolean(input.includeLockedSessions, false),
    timesheetPeriodId: cleanId(input.timesheetPeriodId, { max: 120, allowEmpty: true }) || '',
    submissionDeadlineDate: cleanString(input.submissionDeadlineDate, { max: 12, allowEmpty: true }),
    minUnmarkedCount: Number.isFinite(Number(input.minUnmarkedCount)) ? Math.max(1, Number(input.minUnmarkedCount)) : 1
  };
  if (ruleType === 'timesheet_not_submitted') {
    return {
      timesheetPeriodId: base.timesheetPeriodId,
      submissionDeadlineDate: base.submissionDeadlineDate,
      statuses: Array.isArray(input.statuses) ? input.statuses.map((s) => cleanString(s, { max: 40 })).filter(Boolean) : ['draft', 'not_started']
    };
  }
  if (ruleType === 'student_poor_attendance') {
    return normalizeStudentPoorAttendanceCriteria(input);
  }
  if (ruleType === 'student_poor_punctuality') {
    return normalizeStudentPoorPunctualityCriteria(input);
  }
  if (ruleType === ATTENDANCE_MONITORING_RULE_TYPE) {
    return normalizeAttendanceMonitoringCriteria(input);
  }
  if (ruleType === 'session_attendance_incomplete') {
    return {
      sessionDateRange: base.sessionDateRange,
      notificationTiming: base.notificationTiming,
      includeLockedSessions: base.includeLockedSessions,
      minUnmarkedCount: base.minUnmarkedCount
    };
  }
  return {
    sessionDateRange: base.sessionDateRange,
    notificationTiming: base.notificationTiming,
    includeLockedSessions: base.includeLockedSessions
  };
}

function resolveAuditUserId(auditUserIdOrOptions = '') {
  if (typeof auditUserIdOrOptions === 'string') return auditUserIdOrOptions;
  if (!auditUserIdOrOptions || typeof auditUserIdOrOptions !== 'object') return '';
  const user = auditUserIdOrOptions.requestingUser || auditUserIdOrOptions;
  const id = user?.id || user?.userId || user?._id;
  return cleanString(id, { max: 120, allowEmpty: true });
}

function generateRuleId(existingIds = new Set()) {
  for (let i = 0; i < 50; i++) {
    const candidate = `SNCR-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    if (!existingIds.has(candidate)) return candidate;
  }
  return `SNCR-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

function sanitizeRuleInput(input, { isUpdate = false } = {}) {
  if (!isPlainObject(input)) throw new Error('Invalid notification rule payload.');
  const ruleType = normalizeRuleType(input.ruleType, 'session_not_final');
  const out = {
    orgId: cleanId(input.orgId, { max: 120, allowEmpty: isUpdate }) || '',
    label: cleanString(input.label, { max: 160, allowEmpty: true })
      || (ruleType === ATTENDANCE_MONITORING_RULE_TYPE ? 'Attendance Monitoring' : 'Notification rule'),
    ruleType,
    enabled: normalizeBoolean(input.enabled, true),
    legacyKey: cleanString(input.legacyKey, { max: 80, allowEmpty: true }),
    criteria: normalizeCriteria(input.criteria, ruleType),
    channels: normalizeChannels(input.channels),
    schedule: normalizeSchedule(input.schedule),
    activityDateWindow: normalizeActivityDateWindow(input.activityDateWindow),
    alsoCreateTask: normalizeBoolean(input.alsoCreateTask, false),
    managerSummary: normalizeManagerSummary(input.managerSummary)
  };
  if (isStudentMetricRuleType(out.ruleType)) {
    out.managerSummary = {
      ...out.managerSummary,
      enabled: true,
      recipientPersonIds: out.managerSummary.recipientPersonIds.length
        ? out.managerSummary.recipientPersonIds
        : normalizeRecipientPersonIds(input.managerSummary?.recipientPersonIds)
    };
    validateStudentMetricRuleInput(out.ruleType, out.criteria, out.managerSummary);
  }
  if (ruleType === ATTENDANCE_MONITORING_RULE_TYPE) {
    out.managerSummary = normalizeManagerSummary({ ...input.managerSummary, enabled: true });
    out.channels.email = { ...normalizeChannels({}).email, sendAtTime: out.channels.email.sendAtTime };
    out.channels.sms = normalizeChannelBlock();
  }
  applyNotificationTimingToChannels(out);
  if (!isUpdate && !out.orgId) throw new Error('Organization is required.');
  if (input.id) out.id = cleanId(input.id, { max: 120, allowEmpty: false });
  return out;
}

async function getAllNotificationRules() {
  try {
    const data = await fs.readFile(dataPath, 'utf8');
    const trimmed = String(data || '').trim();
    if (!trimmed) return [];
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    if (error instanceof SyntaxError) {
      console.error('School notification rules JSON parse error:', error.message);
      return [];
    }
    throw new Error('Failed to retrieve school notification rules.');
  }
}

async function saveAll(rows) {
  const payload = JSON.stringify(Array.isArray(rows) ? rows : [], null, 2);
  await queueWrite(async () => fs.writeFile(dataPath, payload));
}

async function getNotificationRuleById(id) {
  const all = await getAllNotificationRules();
  return all.find((row) => idsEqual(row?.id, id)) || null;
}

async function addNotificationRule(input, auditUserIdOrOptions = '') {
  const auditUserId = resolveAuditUserId(auditUserIdOrOptions);
  const sanitized = sanitizeRuleInput(input, { isUpdate: false });
  const all = await getAllNotificationRules();
  const existingIds = new Set(all.map((row) => String(row?.id || '')));
  const now = new Date().toISOString();
  const id = await resolveSchoolCreateId({
    requestedId: input?.id,
    reservedIds: existingIds,
    allocateNext: () => notificationEntityIdService.allocateUniqueNotificationRuleId({
      existingIds,
      reservedIds: existingIds
    })
  });
  const row = {
    ...sanitized,
    id,
    audit: {
      createDateTime: now,
      createUserId: cleanString(auditUserId, { max: 120 }),
      lastUpdateDateTime: now,
      lastUpdateUserId: cleanString(auditUserId, { max: 120 })
    }
  };
  all.push(row);
  await saveAll(all);
  return row;
}

async function updateNotificationRule(id, input, auditUserIdOrOptions = '') {
  const auditUserId = resolveAuditUserId(auditUserIdOrOptions);
  const targetId = cleanId(id, { max: 120, allowEmpty: false });
  const sanitized = sanitizeRuleInput({ ...input, id: targetId }, { isUpdate: true });
  const all = await getAllNotificationRules();
  const index = all.findIndex((row) => idsEqual(row?.id, targetId));
  if (index < 0) throw new Error('Notification rule not found.');
  const now = new Date().toISOString();
  const prior = all[index];
  const row = {
    ...prior,
    ...sanitized,
    id: targetId,
    orgId: sanitized.orgId || prior.orgId,
    audit: {
      ...(prior.audit || {}),
      lastUpdateDateTime: now,
      lastUpdateUserId: cleanString(auditUserId, { max: 120 })
    }
  };
  all[index] = row;
  await saveAll(all);
  return row;
}

async function deleteNotificationRule(id) {
  const targetId = cleanId(id, { max: 120, allowEmpty: false });
  const all = await getAllNotificationRules();
  const next = all.filter((row) => !idsEqual(row?.id, targetId));
  if (next.length === all.length) throw new Error('Notification rule not found.');
  await saveAll(next);
  return true;
}

async function listNotificationRulesByOrg(orgId) {
  const key = cleanId(orgId, { max: 120, allowEmpty: false });
  const all = await getAllNotificationRules();
  return all.filter((row) => idsEqual(row?.orgId, key));
}

module.exports = {
  ATTENDANCE_MONITORING_RULE_TYPE,
  ATTENDANCE_MONITORING_PERIODS,
  ATTENDANCE_MONITORING_STATUSES,
  LEGACY_MONITORING_EXCUSE_LABEL,
  NOTIFICATION_RULE_TYPES,
  NOTIFICATION_RULE_TYPE_LABELS,
  STUDENT_METRIC_RULE_TYPES,
  STUDENT_METRIC_EVALUATION_MODES,
  THRESHOLD_CONDITION_LOGIC,
  isStudentMetricRuleType,
  studentMetricCriteriaHasEnabledThreshold,
  studentMetricCriteriaHasEnabledMetricCondition,
  studentMetricCriteriaHasEnabledSessionStatus,
  normalizeMetricConditions,
  METRIC_SESSION_STATUSES,
  normalizeStudentIds,
  normalizeSessionStatusToggles,
  normalizeStudentMetricEvaluationMode,
  SESSION_DATE_RANGE_TYPES,
  formatNotificationTokenLabel,
  LEGACY_SESSION_RULE_KEY,
  SESSION_NOTIFICATION_TIMING_MODES,
  normalizeNotificationTimingMode,
  notificationTimingModeToSendWhen,
  resolveRuleNotificationTimingMode,
  isDailyDigestNotificationTiming,
  shouldUseNotificationCenterRunBatchDispatch,
  normalizeSessionDateRange,
  applyNotificationTimingToChannels,
  sanitizeRuleInput,
  normalizeDaysOfWeek,
  normalizeActivityDateWindow,
  isActivityDateWindowConfigured,
  isDateWithinActivityWindow,
  isRuleScheduleConfigured,
  isRuleScheduledEvaluationAllowed,
  generateRuleId,
  normalizeChannels,
  normalizeEmailBodyMode,
  normalizeCriteria,
  normalizeSchedule,
  normalizeManagerSummary,
  normalizeRecipientPersonIds,
  getAllNotificationRules,
  getNotificationRuleById,
  addNotificationRule,
  updateNotificationRule,
  deleteNotificationRule,
  listNotificationRulesByOrg
};
