'use strict';

const { validateCustomMappings } = require('./sessionNotificationEmailPlaceholderMappingService');
const SEND_WHEN_VALUES = Object.freeze(['same_day', 'next_day', 'daily_all']);
const DAILY_DIGEST_SESSION_ID = 'daily_digest';
const SESSION_DATE_RANGE_TYPES = Object.freeze([
  'today',
  'this_week',
  'two_weeks',
  'this_month',
  'timesheet_period',
  'days_before_today'
]);
const WINDOW_TYPE_VALUES = Object.freeze([
  'end_of_week',
  'end_of_month',
  'timesheet_period',
  'days_after_session'
]);
const GRADEBOOK_ACTIVITY_MAKEUP_WINDOW_TYPES = Object.freeze([
  'month_half',
  'last_week',
  'last_two_weeks',
  'this_week',
  'this_month',
  'last_n_days'
]);
const DEFAULT_GRADEBOOK_ACTIVITY_MAKEUP = Object.freeze({
  windowType: 'last_n_days',
  lookbackDays: 15
});
const COMPLETED_SESSION_EDIT_POLICY_KEYS = Object.freeze([
  'completedSessionAttendanceEdit',
  'completedSessionNotesEdit',
  'completedSessionGradebookEdit',
  'completedSessionConductEdit',
  'completedSessionCurriculumEdit',
  'completedSessionStudentCasesEdit'
]);

const TEMPLATE_TOKENS = Object.freeze([
  'className',
  'classId',
  'sessionName',
  'sessionId',
  'sessionDate',
  'sessionTime',
  'teacherName',
  'teacherEmail',
  'orgName',
  'sessionManagerUrl',
  'sessionCount',
  'sessionList',
  'sessionListHtml'
]);

const DEFAULT_SESSION_DATE_RANGE = Object.freeze({
  type: 'this_week',
  daysBeforeToday: null
});

const DEFAULT_CHANNEL_SCHEDULE = Object.freeze({
  sendWhen: 'same_day',
  sendAtTime: '18:00',
  prepareAtTime: '17:00',
  sessionDateRange: DEFAULT_SESSION_DATE_RANGE
});

const DEFAULT_POLICY = Object.freeze({
  uncompletedSessionNotification: Object.freeze({
    enabled: false,
    channels: Object.freeze({
      email: Object.freeze({
        enabled: true,
        sendWhen: 'daily_all',
        sendAtTime: '18:00',
        prepareAtTime: '17:00',
        sessionDateRange: DEFAULT_SESSION_DATE_RANGE,
        emailTemplateId: '',
        fromEmail: '',
        subjectTemplate: 'Reminder: {{sessionCount}} uncompleted session(s) need attention',
        bodyTemplate: [
          '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#212529;">',
          '<p style="margin:0 0 16px;">Hi {{teacherName}},</p>',
          '<p style="margin:0 0 16px;">You have <strong>{{sessionCount}}</strong> uncompleted session(s) that still need your attention. Please review each session below and complete attendance when you are ready.</p>',
          '{{sessionListHtml}}',
          '<p style="margin:24px 0 0;font-size:13px;color:#6c757d;">Thank you,<br>{{orgName}}</p>',
          '</div>'
        ].join(''),
        wrapperPlaceholderMappings: []
      }),
      sms: Object.freeze({
        enabled: false,
        sendWhen: 'same_day',
        sendAtTime: '18:00',
        prepareAtTime: '17:00',
        sessionDateRange: DEFAULT_SESSION_DATE_RANGE,
        bodyTemplate: '{{orgName}}: {{sessionCount}} uncompleted session(s) need attention.'
      })
    })
  }),
  completedSessionAttendanceEdit: Object.freeze({
    enabled: true,
    windowType: 'timesheet_period',
    daysAfterSession: null
  }),
  completedSessionNotesEdit: Object.freeze({
    enabled: true,
    windowType: 'timesheet_period',
    daysAfterSession: null
  }),
  completedSessionGradebookEdit: Object.freeze({
    enabled: true,
    windowType: 'timesheet_period',
    daysAfterSession: null
  }),
  completedSessionConductEdit: Object.freeze({
    enabled: true,
    windowType: 'timesheet_period',
    daysAfterSession: null
  }),
  completedSessionCurriculumEdit: Object.freeze({
    enabled: true,
    windowType: 'timesheet_period',
    daysAfterSession: null
  }),
  completedSessionStudentCasesEdit: Object.freeze({
    enabled: true,
    windowType: 'timesheet_period',
    daysAfterSession: null
  }),
  naAttendanceVisibility: Object.freeze({
    teacherNa: true,
    onHoldNa: true,
    enrollmentExcludedNa: false,
    approvedLeaveNa: true,
    makeupRequiredNa: false,
    capReachedNa: false
  }),
  naMarkingAccess: Object.freeze({
    restrictManualNaMarking: true,
    allowAdminFamilyA: true,
    allowAdminFamilyB: true
  }),
  gradebookActivityMakeup: DEFAULT_GRADEBOOK_ACTIVITY_MAKEUP
});

const NA_MARKING_ACCESS_POLICY_KEYS = Object.freeze([
  'restrictManualNaMarking',
  'allowAdminFamilyA',
  'allowAdminFamilyB'
]);

const NA_VISIBILITY_LOCKED = Object.freeze({
  teacherNa: true,
  capReachedNa: false
});

const NA_VISIBILITY_POLICY_KEYS = Object.freeze([
  'teacherNa',
  'onHoldNa',
  'enrollmentExcludedNa',
  'approvedLeaveNa',
  'makeupRequiredNa',
  'capReachedNa'
]);

function boolFlag(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback === true;
  if (value === true || value === 1) return true;
  const token = String(value).trim().toLowerCase();
  if (['true', '1', 'on', 'yes'].includes(token)) return true;
  if (['false', '0', 'off', 'no'].includes(token)) return false;
  return fallback === true;
}

function cleanText(value, { max = 4000, allowEmpty = true } = {}) {
  const text = String(value ?? '').replace(/\0/g, '').trim();
  if (!allowEmpty && !text) return '';
  if (!text) return '';
  return text.length > max ? text.slice(0, max) : text;
}

function normalizeTimeHm(value, fallback = '18:00') {
  const token = cleanText(value, { max: 8 });
  if (/^\d{2}:\d{2}$/.test(token)) {
    const [hours, minutes] = token.split(':').map((part) => Number(part));
    if (Number.isInteger(hours) && Number.isInteger(minutes) && hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
      return token;
    }
  }
  return normalizeTimeHm(fallback, '18:00');
}

function timeHmToMinutes(value = '') {
  const token = normalizeTimeHm(value, '00:00');
  const [hours, minutes] = token.split(':').map((part) => Number(part));
  return (hours * 60) + minutes;
}

const MIN_PREPARE_SEND_GAP_MINUTES = 10;

function computePrepareSendGapMinutes(prepareAtTime = '', sendAtTime = '') {
  const prep = timeHmToMinutes(prepareAtTime || '17:00');
  const send = timeHmToMinutes(sendAtTime || '18:00');
  return send > prep ? (send - prep) : ((24 * 60) - prep) + send;
}

function isChannelScheduleGapValid(channel = {}) {
  const gap = computePrepareSendGapMinutes(
    channel.prepareAtTime || channel.sendAtTime || '17:00',
    channel.sendAtTime || '18:00'
  );
  return gap >= MIN_PREPARE_SEND_GAP_MINUTES;
}

function validateChannelScheduleGap(channel = {}, channelLabel = 'Notification channel') {
  if (!isChannelScheduleGapValid(channel)) {
    const error = new Error(
      `${channelLabel}: Prepare and Send must be at least 10 minutes apart (send may be earlier on the clock if it is the next morning).`
    );
    error.statusCode = 400;
    throw error;
  }
}

function validateNotificationScheduleTimes(notification = {}) {
  if (notification?.enabled !== true) return;
  const channels = notification.channels || {};
  if (channels.email?.enabled === true) {
    validateChannelScheduleGap(channels.email, 'Email notifications');
  }
  if (channels.sms?.enabled === true) {
    validateChannelScheduleGap(channels.sms, 'SMS notifications');
  }
}

function normalizeSendWhen(value, fallback = 'same_day') {
  const token = cleanText(value, { max: 32 }).toLowerCase();
  return SEND_WHEN_VALUES.includes(token) ? token : fallback;
}

function normalizeSessionDateRangeType(value, fallback = 'this_week') {
  const token = cleanText(value, { max: 64 }).toLowerCase();
  return SESSION_DATE_RANGE_TYPES.includes(token) ? token : fallback;
}

function normalizeDaysBeforeToday(value) {
  const parsed = Number.parseInt(String(value ?? '').trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return null;
  return Math.min(parsed, 365);
}

function normalizeSessionDateRange(input = {}, fallback = DEFAULT_SESSION_DATE_RANGE) {
  const type = normalizeSessionDateRangeType(input?.type, fallback.type);
  const daysBeforeToday = type === 'days_before_today'
    ? normalizeDaysBeforeToday(input?.daysBeforeToday)
    : null;
  return { type, daysBeforeToday };
}

function normalizeWindowType(value, fallback = 'timesheet_period') {
  const token = cleanText(value, { max: 64 }).toLowerCase();
  return WINDOW_TYPE_VALUES.includes(token) ? token : fallback;
}

function normalizeDaysAfterSession(value) {
  const parsed = Number.parseInt(String(value ?? '').trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return null;
  return Math.min(parsed, 365);
}

function normalizeGradebookActivityMakeupWindowType(value, fallback = DEFAULT_GRADEBOOK_ACTIVITY_MAKEUP.windowType) {
  const token = cleanText(value, { max: 64 }).toLowerCase();
  return GRADEBOOK_ACTIVITY_MAKEUP_WINDOW_TYPES.includes(token) ? token : fallback;
}

function normalizeGradebookActivityMakeupLookbackDays(value, fallback = DEFAULT_GRADEBOOK_ACTIVITY_MAKEUP.lookbackDays) {
  const parsed = normalizeDaysAfterSession(value);
  if (parsed != null) return parsed;
  const fallbackParsed = normalizeDaysAfterSession(fallback);
  return fallbackParsed != null ? fallbackParsed : DEFAULT_GRADEBOOK_ACTIVITY_MAKEUP.lookbackDays;
}

function normalizeGradebookActivityMakeupSettings(
  input = {},
  fallback = DEFAULT_POLICY.gradebookActivityMakeup
) {
  const windowType = normalizeGradebookActivityMakeupWindowType(input?.windowType, fallback?.windowType);
  const lookbackDays = windowType === 'last_n_days'
    ? normalizeGradebookActivityMakeupLookbackDays(input?.lookbackDays, fallback?.lookbackDays)
    : null;
  return { windowType, lookbackDays };
}

function normalizeChannelSchedule(input = {}, legacy = {}, fallback = DEFAULT_CHANNEL_SCHEDULE) {
  return {
    sendWhen: normalizeSendWhen(
      input.sendWhen ?? legacy.sendWhen,
      fallback.sendWhen
    ),
    sendAtTime: normalizeTimeHm(
      input.sendAtTime ?? legacy.sendAtTime,
      fallback.sendAtTime
    ),
    prepareAtTime: normalizeTimeHm(
      input.prepareAtTime ?? legacy.prepareAtTime,
      fallback.prepareAtTime || fallback.sendAtTime
    ),
    sessionDateRange: normalizeSessionDateRange(
      input.sessionDateRange,
      fallback.sessionDateRange
    )
  };
}

function normalizeEmailChannel(input = {}, legacy = {}, fallback = DEFAULT_POLICY.uncompletedSessionNotification.channels.email) {
  const schedule = normalizeChannelSchedule(input, legacy, fallback);
  const emailTemplateId = cleanText(input.emailTemplateId, { max: 120 });
  const fromEmail = cleanText(input.fromEmail, { max: 254 });
  const subjectTemplate = cleanText(input.subjectTemplate, { max: 500, allowEmpty: true });
  const bodyTemplate = cleanText(input.bodyTemplate, { max: 30000, allowEmpty: true });
  let wrapperPlaceholderMappings = [];
  if (Array.isArray(input.wrapperPlaceholderMappings)) {
    wrapperPlaceholderMappings = validateCustomMappings(input.wrapperPlaceholderMappings);
  } else if (legacy.wrapperPlaceholderMappings || fallback.wrapperPlaceholderMappings) {
    wrapperPlaceholderMappings = validateCustomMappings(
      legacy.wrapperPlaceholderMappings || fallback.wrapperPlaceholderMappings || []
    );
  }
  return {
    enabled: boolFlag(input.enabled, fallback.enabled === true),
    ...schedule,
    emailTemplateId,
    fromEmail,
    subjectTemplate: subjectTemplate || fallback.subjectTemplate,
    bodyTemplate: bodyTemplate || fallback.bodyTemplate,
    wrapperPlaceholderMappings
  };
}

function hasLegacyEmailTemplates(channel = {}) {
  return Boolean(
    cleanText(channel?.fromEmail, { max: 254 })
    || cleanText(channel?.subjectTemplate, { max: 500 })
    || cleanText(channel?.bodyTemplate, { max: 30000 })
  );
}

function usesManagedEmailTemplate(channel = {}) {
  return Boolean(cleanText(channel?.emailTemplateId, { max: 120 }));
}

function normalizeSmsChannel(input = {}, legacy = {}, fallback = DEFAULT_POLICY.uncompletedSessionNotification.channels.sms) {
  const schedule = normalizeChannelSchedule(input, legacy, fallback);
  return {
    enabled: boolFlag(input.enabled, fallback.enabled === true),
    ...schedule,
    bodyTemplate: cleanText(
      input.bodyTemplate,
      { max: 320, allowEmpty: false }
    ) || fallback.bodyTemplate
  };
}

function normalizeNotificationSettings(input = {}) {
  const fallback = DEFAULT_POLICY.uncompletedSessionNotification;
  const channels = input.channels && typeof input.channels === 'object' ? input.channels : {};
  const legacySchedule = {
    sendWhen: input.sendWhen,
    sendAtTime: input.sendAtTime
  };
  return {
    enabled: boolFlag(input.enabled, fallback.enabled === true),
    channels: {
      email: normalizeEmailChannel(channels.email, legacySchedule, fallback.channels.email),
      sms: normalizeSmsChannel(channels.sms, legacySchedule, fallback.channels.sms)
    }
  };
}

function normalizeCompletedSessionEditSettings(
  input = {},
  fallback = DEFAULT_POLICY.completedSessionAttendanceEdit
) {
  const windowType = normalizeWindowType(input.windowType, fallback.windowType);
  const daysAfterSession = windowType === 'days_after_session'
    ? normalizeDaysAfterSession(input.daysAfterSession)
    : null;
  return {
    enabled: boolFlag(input.enabled, fallback.enabled === true),
    windowType,
    daysAfterSession
  };
}

function normalizeAttendanceEditSettings(input = {}) {
  return normalizeCompletedSessionEditSettings(input, DEFAULT_POLICY.completedSessionAttendanceEdit);
}

function normalizeNaAttendanceVisibility(input = {}, fallback = DEFAULT_POLICY.naAttendanceVisibility) {
  const source = input && typeof input === 'object' ? input : {};
  const base = fallback && typeof fallback === 'object' ? fallback : DEFAULT_POLICY.naAttendanceVisibility;
  const normalized = {};
  NA_VISIBILITY_POLICY_KEYS.forEach((key) => {
    normalized[key] = boolFlag(source[key], base[key] === true);
  });
  if (NA_VISIBILITY_LOCKED.teacherNa === true) {
    normalized.teacherNa = true;
  }
  if (NA_VISIBILITY_LOCKED.capReachedNa === false) {
    normalized.capReachedNa = false;
  }
  return normalized;
}

function resolveNaAttendanceVisibility(input = {}) {
  return normalizeNaAttendanceVisibility(input, DEFAULT_POLICY.naAttendanceVisibility);
}

function normalizeNaMarkingAccess(input = {}, fallback = DEFAULT_POLICY.naMarkingAccess) {
  const source = input && typeof input === 'object' ? input : {};
  const base = fallback && typeof fallback === 'object' ? fallback : DEFAULT_POLICY.naMarkingAccess;
  const normalized = {};
  NA_MARKING_ACCESS_POLICY_KEYS.forEach((key) => {
    normalized[key] = boolFlag(source[key], base[key] === true);
  });
  return normalized;
}

function resolveNaMarkingAccess(input = {}) {
  return normalizeNaMarkingAccess(input, DEFAULT_POLICY.naMarkingAccess);
}

function normalizePolicyFromStored(input = {}) {
  return {
    uncompletedSessionNotification: normalizeNotificationSettings(input.uncompletedSessionNotification),
    completedSessionAttendanceEdit: normalizeCompletedSessionEditSettings(
      input.completedSessionAttendanceEdit,
      DEFAULT_POLICY.completedSessionAttendanceEdit
    ),
    completedSessionNotesEdit: normalizeCompletedSessionEditSettings(
      input.completedSessionNotesEdit,
      DEFAULT_POLICY.completedSessionNotesEdit
    ),
    completedSessionGradebookEdit: normalizeCompletedSessionEditSettings(
      input.completedSessionGradebookEdit,
      DEFAULT_POLICY.completedSessionGradebookEdit
    ),
    completedSessionConductEdit: normalizeCompletedSessionEditSettings(
      input.completedSessionConductEdit,
      DEFAULT_POLICY.completedSessionConductEdit
    ),
    completedSessionCurriculumEdit: normalizeCompletedSessionEditSettings(
      input.completedSessionCurriculumEdit,
      DEFAULT_POLICY.completedSessionCurriculumEdit
    ),
    completedSessionStudentCasesEdit: normalizeCompletedSessionEditSettings(
      input.completedSessionStudentCasesEdit,
      DEFAULT_POLICY.completedSessionStudentCasesEdit
    ),
    naAttendanceVisibility: normalizeNaAttendanceVisibility(
      input.naAttendanceVisibility,
      DEFAULT_POLICY.naAttendanceVisibility
    ),
    naMarkingAccess: normalizeNaMarkingAccess(
      input.naMarkingAccess,
      DEFAULT_POLICY.naMarkingAccess
    ),
    gradebookActivityMakeup: normalizeGradebookActivityMakeupSettings(
      input.gradebookActivityMakeup,
      DEFAULT_POLICY.gradebookActivityMakeup
    )
  };
}

function normalizePolicyFromForm(input = {}) {
  let policyInput = input;
  if (typeof input.policy === 'string' && input.policy.trim()) {
    try {
      policyInput = JSON.parse(input.policy);
    } catch (_) {
      const error = new Error('Session access settings must be valid JSON.');
      error.statusCode = 400;
      throw error;
    }
  } else if (input.policy && typeof input.policy === 'object' && !Array.isArray(input.policy)) {
    policyInput = input.policy;
  }
  return normalizePolicyFromStored(policyInput);
}

function resolvePolicy(input = {}) {
  return normalizePolicyFromStored(input);
}

function validateChannelSessionDateRanges(notification = {}) {
  const channels = notification?.channels || {};
  for (const channelName of ['email', 'sms']) {
    const channel = channels[channelName] || {};
    if (channel.sessionDateRange?.type === 'days_before_today' && !channel.sessionDateRange?.daysBeforeToday) {
      const error = new Error(`Days before today is required for ${channelName} session date range.`);
      error.statusCode = 400;
      throw error;
    }
  }
}

function resolvePolicyInputObject(input = {}) {
  if (typeof input.policy === 'string' && input.policy.trim()) {
    try {
      return JSON.parse(input.policy);
    } catch (_) {
      const error = new Error('Session access settings must be valid JSON.');
      error.statusCode = 400;
      throw error;
    }
  }
  if (input.policy && typeof input.policy === 'object' && !Array.isArray(input.policy)) {
    return input.policy;
  }
  return input;
}

function validatePolicyInput(input = {}) {
  const policyInput = resolvePolicyInputObject(input);
  const rawMakeup = policyInput?.gradebookActivityMakeup;
  if (rawMakeup && String(rawMakeup.windowType || '').trim().toLowerCase() === 'last_n_days') {
    const days = normalizeDaysAfterSession(rawMakeup.lookbackDays);
    if (!days) {
      const error = new Error('Days before session is required for the gradebook make-up source window.');
      error.statusCode = 400;
      throw error;
    }
  }

  const normalized = normalizePolicyFromForm(input);
  COMPLETED_SESSION_EDIT_POLICY_KEYS.forEach((key) => {
    const sectionPolicy = normalized?.[key] || {};
    if (sectionPolicy.windowType === 'days_after_session' && !sectionPolicy.daysAfterSession) {
      const error = new Error('Days after session is required when that edit window is selected.');
      error.statusCode = 400;
      throw error;
    }
  });
  return normalized;
}

function findInvalidTemplateTokens(templates = []) {
  const allowed = new Set(TEMPLATE_TOKENS.map((token) => token.toLowerCase()));
  const invalid = new Set();
  templates.forEach((template) => {
    const matches = String(template || '').match(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g) || [];
    matches.forEach((match) => {
      const key = match.replace(/[{}\s]/g, '');
      if (!allowed.has(String(key || '').toLowerCase())) invalid.add(key);
    });
  });
  return [...invalid];
}

function renderTemplate(template = '', context = {}) {
  const contextKeys = Object.keys(context || {});
  return String(template || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key) => {
    const token = String(key || '').trim();
    const resolvedKey = contextKeys.find((entry) => entry.toLowerCase() === token.toLowerCase()) || token;
    const value = context[resolvedKey];
    return value == null ? '' : String(value);
  });
}

function buildSchoolEmailBodyContent(emailChannel = {}, context = {}) {
  let template = String(emailChannel?.bodyTemplate || '');
  const sessionListHtml = cleanText(context?.sessionListHtml);
  if (sessionListHtml
    && /<[a-z][\s\S]*>/i.test(template)
    && /\{\{\s*sessionList\s*\}\}/i.test(template)
    && !/\{\{\s*sessionListHtml\s*\}\}/i.test(template)) {
    template = template.replace(/\{\{\s*sessionList\s*\}\}/gi, '{{sessionListHtml}}');
  }
  return renderTemplate(template, context);
}

module.exports = {
  SEND_WHEN_VALUES,
  DAILY_DIGEST_SESSION_ID,
  SESSION_DATE_RANGE_TYPES,
  WINDOW_TYPE_VALUES,
  GRADEBOOK_ACTIVITY_MAKEUP_WINDOW_TYPES,
  DEFAULT_GRADEBOOK_ACTIVITY_MAKEUP,
  COMPLETED_SESSION_EDIT_POLICY_KEYS,
  normalizeGradebookActivityMakeupSettings,
  NA_VISIBILITY_LOCKED,
  NA_VISIBILITY_POLICY_KEYS,
  NA_MARKING_ACCESS_POLICY_KEYS,
  TEMPLATE_TOKENS,
  DEFAULT_POLICY,
  normalizeNaAttendanceVisibility,
  resolveNaAttendanceVisibility,
  normalizeNaMarkingAccess,
  resolveNaMarkingAccess,
  normalizePolicyFromStored,
  normalizePolicyFromForm,
  resolvePolicy,
  validatePolicyInput,
  renderTemplate,
  buildSchoolEmailBodyContent,
  findInvalidTemplateTokens,
  hasLegacyEmailTemplates,
  usesManagedEmailTemplate,
  timeHmToMinutes,
  computePrepareSendGapMinutes,
  isChannelScheduleGapValid,
  validateChannelScheduleGap,
  validateNotificationScheduleTimes,
  MIN_PREPARE_SEND_GAP_MINUTES
};
