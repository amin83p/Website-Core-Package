'use strict';

const sessionUncompletedNotificationService = require('./sessionUncompletedNotificationService');
const personDisplayNameService = require('./personDisplayNameService');
const notificationRuleModel = require('../../models/school/notificationRuleModel');
const studentMetricsRuleService = require('./notificationCenterStudentMetricsRuleService');
const { requireCoreModule } = require('./schoolCoreContracts');
const appPublicUrlService = requireCoreModule('MVC/services/appPublicUrlService');
const {
  buildBrandedEmailLayout,
  buildEmailButton,
  escapeHtml,
  NC_EMAIL_CLASSES,
  NEWS_INK,
  NEWS_MUTED,
  NEWS_LINE
} = requireCoreModule('MVC/utils/brandedEmailLayout');

function buildSessionRuleBodyHtml(introHtml = '') {
  const prose = NC_EMAIL_CLASSES.prose;
  return [
    `<p class="${prose}" style="margin:0 0 18px;font-size:16px;color:${NEWS_INK};">Hi {{TEACHER_NAME}},</p>`,
    `<p class="${prose}" style="margin:0 0 20px;color:${NEWS_MUTED};">${introHtml}</p>`,
    '{{SESSION_LIST_HTML}}',
    `<p class="${prose}" style="margin:24px 0 0;color:${NEWS_MUTED};">Thank you,<br><strong style="color:${NEWS_INK};">{{ORG_NAME}}</strong></p>`
  ].join('');
}

const PLACEHOLDER_TOKEN_REGEX = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
const COMPOSE_PREVIEW_BUILD_VERSION = 4;
const { sanitizeEmailHtml } = require('./schoolEmailTemplateHtmlSanitizer');

const PLACEHOLDER_DEFINITIONS = Object.freeze([
  { token: 'TEACHER_NAME', description: 'Recipient display name.' },
  { token: 'ORG_NAME', description: 'Organization name.' },
  { token: 'RULE_LABEL', description: 'This notification rule label.' },
  { token: 'ITEM_COUNT', description: 'Number of selected items in the email.' },
  { token: 'SESSION_COUNT', description: 'Number of selected sessions in the email.' },
  { token: 'SESSION_LIST', description: 'Plain-text list of sessions with links.' },
  { token: 'SESSION_LIST_HTML', description: 'HTML table of sessions (for HTML body).' },
  { token: 'ITEM_LIST', description: 'Plain bullet list of item titles (non-session rules).' },
  { token: 'ITEM_LIST_HTML', description: 'HTML bullet list of item titles.' },
  { token: 'APP_NAME', description: 'Application display name from branding.' },
  { token: 'MANAGER_NAME', description: 'Manager recipient display name (manager summary).' },
  { token: 'TEACHER_SUMMARY_LIST', description: 'Plain-text teacher name and item count table (manager summary).' },
  { token: 'TEACHER_SUMMARY_LIST_HTML', description: 'HTML teacher name and item count table (manager summary).' },
  { token: 'TEACHER_COUNT', description: 'Number of teachers in the run (manager summary).' },
  { token: 'TOTAL_ITEM_COUNT', description: 'Total items across all teachers (manager summary).' },
  { token: 'RUN_DATE', description: 'Run as-of date (manager summary).' },
  { token: 'PERIOD_LABEL', description: 'Human label for the evaluation date range (student metrics rules).' },
  { token: 'STUDENT_LIST', description: 'Plain-text student list with metric summary (student metrics rules).' },
  { token: 'STUDENT_LIST_HTML', description: 'HTML student list (student metrics rules).' }
]);

const MONITORING_PLACEHOLDERS = [
  { token: 'PERIOD_LABEL', description: 'Resolved reporting dates in a readable range.' },
  { token: 'PERIOD_START_DATE', description: 'First date in the reporting period.' },
  { token: 'PERIOD_END_DATE', description: 'Last date in the reporting period.' },
  { token: 'STUDENT_COUNT', description: 'Number of students evaluated for the period.' },
  { token: 'FLAGGED_STUDENT_COUNT', description: 'Number of students who met the flagging criteria.' },
  ...[
    ['ATTENDANCE_REPORT', 'Attendance table for matched students with criteria met, period totals, and report links'],
    ['ATTENDANCE_STUDENT_TABLE', 'Matched students with attendance counts, criteria met, and report links'],
    ['ATTENDANCE_PERIOD_ROLLUP', 'Combined period totals for matched students']
  ].flatMap(([token, description]) => [
    { token, description: `${description} (plain text).` },
    { token: `${token}_HTML`, description: `${description} (HTML block).` }
  ])
];

function getTemplatePlaceholders(ruleType, audience) {
  const shared = ['ORG_NAME', 'RULE_LABEL'];
  if (ruleType === notificationRuleModel.ATTENDANCE_MONITORING_RULE_TYPE) {
    return audience === 'manager'
      ? [...PLACEHOLDER_DEFINITIONS.filter(({ token }) => [...shared, 'MANAGER_NAME', 'RUN_DATE'].includes(token)), ...MONITORING_PLACEHOLDERS]
      : [];
  }
  if (audience === 'manager') {
    const manager = [...shared, 'MANAGER_NAME', 'RUN_DATE', 'TEACHER_COUNT', 'TOTAL_ITEM_COUNT', 'ITEM_COUNT', 'TEACHER_SUMMARY_LIST', 'TEACHER_SUMMARY_LIST_HTML'];
    return PLACEHOLDER_DEFINITIONS.filter(({ token }) => manager.includes(token));
  }
  const recipient = [...shared, 'APP_NAME', 'ITEM_COUNT', 'ITEM_LIST', 'ITEM_LIST_HTML'];
  if (notificationRuleModel.isStudentMetricRuleType(ruleType)) {
    recipient.push('MANAGER_NAME', 'PERIOD_LABEL', 'STUDENT_LIST', 'STUDENT_LIST_HTML');
  } else {
    recipient.push('TEACHER_NAME');
  }
  if (ruleType.startsWith('session_')) recipient.push('SESSION_COUNT', 'SESSION_LIST', 'SESSION_LIST_HTML');
  return PLACEHOLDER_DEFINITIONS.filter(({ token }) => recipient.includes(token));
}

function cleanText(value) {
  return String(value || '').trim();
}

function resolveAppDisplayName() {
  try {
    const appBrandingService = requireCoreModule('MVC/services/appBrandingService');
    const brand = appBrandingService.getBrand?.() || {};
    return cleanText(brand.appName || brand.appShortName) || 'School Portal';
  } catch (_) {
    return 'School Portal';
  }
}

function camelToSnakeUpper(token = '') {
  return cleanText(token)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toUpperCase();
}

function resolveTemplateContextValue(token, context = {}) {
  const raw = cleanText(token);
  if (!raw) return undefined;
  if (Object.prototype.hasOwnProperty.call(context, raw)) {
    return context[raw];
  }
  const upper = raw.toUpperCase();
  if (Object.prototype.hasOwnProperty.call(context, upper)) {
    return context[upper];
  }
  const snake = camelToSnakeUpper(raw);
  if (snake !== upper && Object.prototype.hasOwnProperty.call(context, snake)) {
    return context[snake];
  }
  return undefined;
}

function renderTemplate(template, context = {}) {
  const text = String(template || '');
  if (!text) return '';
  return text.replace(PLACEHOLDER_TOKEN_REGEX, (match, token) => {
    const resolved = resolveTemplateContextValue(token, context);
    if (resolved !== undefined) return String(resolved ?? '');
    return match;
  });
}

function tokenInMarkup(template, offset) {
  return template.lastIndexOf('<', offset) > template.lastIndexOf('>', offset);
}

function renderHtmlTemplate(template, context = {}) {
  const source = String(template || '');
  const body = source.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i);
  const inner = body ? (source.match(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i)?.[1] || '') + body[1] : source;
  return sanitizeEmailHtml(inner.replace(PLACEHOLDER_TOKEN_REGEX, (match, token, offset) => {
    const value = resolveTemplateContextValue(token, context);
    if (value === undefined) return match;
    if (camelToSnakeUpper(token).endsWith('_HTML')) return tokenInMarkup(inner, offset) ? '' : String(value ?? '');
    return escapeHtml(String(value ?? ''));
  }));
}

function getTemplateWarnings({ templates, ruleType, audience }) {
  const allowed = new Set(getTemplatePlaceholders(ruleType, audience).map(({ token }) => token));
  const legacyAliases = audience === 'recipient' && notificationRuleModel.isStudentMetricRuleType(ruleType)
    ? ['TEACHER_NAME', 'SESSION_COUNT', 'SESSION_LIST', 'SESSION_LIST_HTML'] : [];
  const warnings = new Set();
  for (const [field, value] of Object.entries(templates)) {
    for (const match of String(value || '').matchAll(PLACEHOLDER_TOKEN_REGEX)) {
      const token = /^[A-Z0-9_]+$/.test(match[1]) ? match[1] : camelToSnakeUpper(match[1]);
      if (!allowed.has(token) && !legacyAliases.includes(token)) {
        warnings.add(`{{${match[1]}}} is unavailable for this rule and audience.`);
      } else if (token.endsWith('_HTML') && (field !== 'bodyHtmlTemplate' || tokenInMarkup(value, match.index))) {
        warnings.add(`Place {{${match[1]}}} between tags in the HTML source.`);
      }
    }
  }
  return [...warnings];
}

function countUnrenderedTemplateTokens(text = '') {
  const haystack = String(text || '');
  if (!haystack) return 0;
  const matches = haystack.match(PLACEHOLDER_TOKEN_REGEX);
  return matches ? matches.length : 0;
}

function buildDefaultTemplates(ruleType = '') {
  const type = cleanText(ruleType).toLowerCase() || 'session_not_final';
  const subject = '{{RULE_LABEL}} ({{ITEM_COUNT}} item(s))';
  const sms = '{{RULE_LABEL}}: {{ITEM_COUNT}} item(s) need attention.';

  const templates = {
    session_not_final: {
      subject,
      bodyText: '',
      bodyHtml: '',
      emailTitle: 'Session completion reminder',
      eyebrow: 'School notification',
      smsText: sms,
      useUncompletedBuilder: true
    },
    session_attendance_incomplete: {
      subject,
      bodyText: [
        'Hi {{TEACHER_NAME}},',
        '',
        'The following session(s) still need attendance finalized. Open each session below and complete attendance when you are ready.',
        '',
        '{{SESSION_LIST}}',
        '',
        'Thank you,',
        '{{ORG_NAME}}'
      ].join('\n'),
      bodyHtml: buildSessionRuleBodyHtml(
        'The following session(s) still need attendance finalized. Open each session below and complete attendance when you are ready.'
      ),
      emailTitle: 'Attendance reminder',
      eyebrow: 'School notification',
      smsText: sms,
      useUncompletedBuilder: false
    },
    session_without_book_report: {
      subject,
      bodyText: [
        'Hi {{TEACHER_NAME}},',
        '',
        'The following session(s) are missing a submitted book coverage report. Open each session, go to the Book coverage tab, and use Add Book Report to record coverage for the class book.',
        '',
        '{{SESSION_LIST}}',
        '',
        'Thank you,',
        '{{ORG_NAME}}'
      ].join('\n'),
      bodyHtml: buildSessionRuleBodyHtml(
        `The following session(s) are missing a submitted book coverage report. Open each session, go to the <strong>Book coverage</strong> tab, and use <strong>Add Book Report</strong> to record coverage for the class book.`
      ),
      emailTitle: 'Book coverage reminder',
      eyebrow: 'School notification',
      smsText: sms,
      useUncompletedBuilder: false
    },
    session_without_notes: {
      subject,
      bodyText: [
        'Hi {{TEACHER_NAME}},',
        '',
        'The following session(s) are missing session notes. Open each session below and add notes on the Manage Session page when you are ready.',
        '',
        '{{SESSION_LIST}}',
        '',
        'Thank you,',
        '{{ORG_NAME}}'
      ].join('\n'),
      bodyHtml: buildSessionRuleBodyHtml(
        'The following session(s) are missing session notes. Open each session below and add notes on the Manage Session page when you are ready.'
      ),
      emailTitle: 'Session notes reminder',
      eyebrow: 'School notification',
      smsText: sms,
      useUncompletedBuilder: false
    },
    session_with_cases: {
      subject,
      bodyText: [
        'Hi {{TEACHER_NAME}},',
        '',
        'The following session(s) have student cases that need your attention. Review each session below and follow up on the open cases.',
        '',
        '{{SESSION_LIST}}',
        '',
        'Thank you,',
        '{{ORG_NAME}}'
      ].join('\n'),
      bodyHtml: buildSessionRuleBodyHtml(
        'The following session(s) have student cases that need your attention. Review each session below and follow up on the open cases.'
      ),
      emailTitle: 'Student cases reminder',
      eyebrow: 'School notification',
      smsText: sms,
      useUncompletedBuilder: false
    },
    session_with_activities: {
      subject,
      bodyText: [
        'Hi {{TEACHER_NAME}},',
        '',
        'The following session(s) have instructional activities that may need your review. Open each session below when you are ready.',
        '',
        '{{SESSION_LIST}}',
        '',
        'Thank you,',
        '{{ORG_NAME}}'
      ].join('\n'),
      bodyHtml: buildSessionRuleBodyHtml(
        'The following session(s) have instructional activities that may need your review. Open each session below when you are ready.'
      ),
      emailTitle: 'Session activities reminder',
      eyebrow: 'School notification',
      smsText: sms,
      useUncompletedBuilder: false
    },
    session_assigned_reports_not_submitted: {
      subject,
      bodyText: [
        'Hi {{TEACHER_NAME}},',
        '',
        'The following session(s) still have assigned report(s) that must be submitted. Open each session below, go to the Reports tab, and submit each report instance before marking the session completed.',
        '',
        '{{SESSION_LIST}}',
        '',
        'Thank you,',
        '{{ORG_NAME}}'
      ].join('\n'),
      bodyHtml: buildSessionRuleBodyHtml(
        'The following session(s) still have assigned report(s) that must be submitted. Open each session below, go to the <strong>Reports</strong> tab, and submit each report instance before marking the session completed.'
      ),
      emailTitle: 'Assigned reports reminder',
      eyebrow: 'School notification',
      smsText: sms,
      useUncompletedBuilder: false
    },
    session_class_conduct_not_completed: {
      subject,
      bodyText: [
        'Hi {{TEACHER_NAME}},',
        '',
        'The following session(s) still need class conduct saved on Manage Session → Reports. Complete the ratings and use Save class conduct before filling reports for these sessions.',
        '',
        '{{SESSION_LIST}}',
        '',
        'Thank you,',
        '{{ORG_NAME}}'
      ].join('\n'),
      bodyHtml: buildSessionRuleBodyHtml(
        'The following session(s) still need class conduct saved on Manage Session → <strong>Reports</strong>. Complete the ratings and use <strong>Save class conduct</strong> before filling reports for these sessions.'
      ),
      emailTitle: 'Class conduct reminder',
      eyebrow: 'School notification',
      smsText: sms,
      useUncompletedBuilder: false
    },
    timesheet_not_submitted: {
      subject,
      bodyText: [
        'Hi {{TEACHER_NAME}},',
        '',
        'The following timesheet period(s) still need to be submitted:',
        '',
        '{{ITEM_LIST}}',
        '',
        'Thank you,',
        '{{ORG_NAME}}'
      ].join('\n'),
      bodyHtml: [
        `<p class="${NC_EMAIL_CLASSES.prose}" style="margin:0 0 18px;font-size:16px;color:${NEWS_INK};">Hi {{TEACHER_NAME}},</p>`,
        `<p class="${NC_EMAIL_CLASSES.prose}" style="margin:0 0 20px;color:${NEWS_MUTED};">The following timesheet period(s) still need to be submitted:</p>`,
        `<div style="padding:14px 16px;border:1px solid ${NEWS_LINE};border-radius:12px;background:#f8fbfd;">{{ITEM_LIST_HTML}}</div>`,
        `<p class="${NC_EMAIL_CLASSES.prose}" style="margin:24px 0 0;color:${NEWS_MUTED};">Thank you,<br><strong style="color:${NEWS_INK};">{{ORG_NAME}}</strong></p>`
      ].join(''),
      emailTitle: 'Timesheet reminder',
      eyebrow: 'School notification',
      smsText: sms,
      useUncompletedBuilder: false
    },
    student_poor_attendance: {
      subject,
      bodyText: [
        'Hi {{TEACHER_NAME}},',
        '',
        'The following students matched this rule\'s attendance criteria for {{PERIOD_LABEL}}:',
        '',
        '{{STUDENT_LIST}}',
        '',
        'Thank you,',
        '{{ORG_NAME}}'
      ].join('\n'),
      bodyHtml: [
        `<p class="${NC_EMAIL_CLASSES.prose}" style="margin:0 0 18px;font-size:16px;color:${NEWS_INK};">Hi {{TEACHER_NAME}},</p>`,
        `<p class="${NC_EMAIL_CLASSES.prose}" style="margin:0 0 20px;color:${NEWS_MUTED};">The following students matched this rule&rsquo;s attendance criteria for <strong>{{PERIOD_LABEL}}</strong>:</p>`,
        `<div style="padding:14px 16px;border:1px solid ${NEWS_LINE};border-radius:12px;background:#f8fbfd;">{{STUDENT_LIST_HTML}}</div>`,
        `<p class="${NC_EMAIL_CLASSES.prose}" style="margin:24px 0 0;color:${NEWS_MUTED};">Thank you,<br><strong style="color:${NEWS_INK};">{{ORG_NAME}}</strong></p>`
      ].join(''),
      emailTitle: 'Student attendance alert',
      eyebrow: 'School notification',
      smsText: sms,
      useUncompletedBuilder: false
    },
    student_poor_punctuality: {
      subject,
      bodyText: [
        'Hi {{TEACHER_NAME}},',
        '',
        'The following students matched this rule\'s punctuality criteria for {{PERIOD_LABEL}}:',
        '',
        '{{STUDENT_LIST}}',
        '',
        'Thank you,',
        '{{ORG_NAME}}'
      ].join('\n'),
      bodyHtml: [
        `<p class="${NC_EMAIL_CLASSES.prose}" style="margin:0 0 18px;font-size:16px;color:${NEWS_INK};">Hi {{TEACHER_NAME}},</p>`,
        `<p class="${NC_EMAIL_CLASSES.prose}" style="margin:0 0 20px;color:${NEWS_MUTED};">The following students matched this rule&rsquo;s punctuality criteria for <strong>{{PERIOD_LABEL}}</strong>:</p>`,
        `<div style="padding:14px 16px;border:1px solid ${NEWS_LINE};border-radius:12px;background:#f8fbfd;">{{STUDENT_LIST_HTML}}</div>`,
        `<p class="${NC_EMAIL_CLASSES.prose}" style="margin:24px 0 0;color:${NEWS_MUTED};">Thank you,<br><strong style="color:${NEWS_INK};">{{ORG_NAME}}</strong></p>`
      ].join(''),
      emailTitle: 'Student punctuality alert',
      eyebrow: 'School notification',
      smsText: sms,
      useUncompletedBuilder: false
    }
  };

  return templates[type] || templates.session_not_final;
}

function resolveStudentMetricHref(href = '', baseUrl = '') {
  const token = cleanText(href);
  if (!token) return '';
  if (/^https?:\/\//i.test(token)) return token;
  const origin = cleanText(baseUrl).replace(/\/$/, '');
  if (!origin) return token;
  return `${origin}${token.startsWith('/') ? token : `/${token}`}`;
}

function buildStudentMetricListText(items = [], baseUrl = '', ruleType = '', criteria = {}) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return 'No students matched this rule.';
  const rows = list.map((item) => studentMetricsRuleService.resolveStudentMetricTableRow(item, ruleType, criteria));
  const nameWidth = Math.max(7, ...rows.map((row) => row.name.length));
  const classWidth = Math.max(5, ...rows.map((row) => row.classNameLabel.length));
  const isDaily = criteria?.evaluationMode === 'daily_session_status';
  const missedHeader = isDaily ? 'Status' : (ruleType === 'student_poor_punctuality' ? 'Issues' : 'Missed');
  const percentHeader = isDaily ? 'Sessions' : '%';
  const lines = [
    `${'Student'.padEnd(nameWidth)}  ${missedHeader.padEnd(6)}  ${percentHeader.padEnd(7)}  ${'Class'.padEnd(classWidth)}`,
    `${'-'.repeat(nameWidth)}  ${'-'.repeat(6)}  ${'-'.repeat(7)}  ${'-'.repeat(classWidth)}`
  ];
  rows.forEach((row) => {
    const href = resolveStudentMetricHref(row.href, baseUrl);
    lines.push(
      `${row.name.padEnd(nameWidth)}  ${row.missedLabel.padEnd(6)}  ${row.percentLabel.padEnd(6)}  ${row.classNameLabel.padEnd(classWidth)}`
    );
    if (href) lines.push(`  ${href}`);
  });
  const allHref = resolveStudentMetricHref(
    studentMetricsRuleService.buildStudentAttendanceReportAllHref(list),
    baseUrl
  );
  if (allHref && list.length > 1) {
    lines.push('', `Open all ${list.length} students in the attendance report:`, allHref);
  } else if (allHref && list.length === 1) {
    lines.push('', `Open in attendance report: ${allHref}`);
  }
  return lines.join('\n');
}

function buildStudentMetricListHtml(items = [], baseUrl = '', ruleType = '', criteria = {}) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) {
    return `<p style="margin:0;color:${NEWS_MUTED};">No students matched this rule.</p>`;
  }
  const isDaily = criteria?.evaluationMode === 'daily_session_status';
  const missedHeader = isDaily ? 'Status today' : (ruleType === 'student_poor_punctuality' ? 'Late / early' : 'Missed sessions');
  const percentHeader = isDaily ? 'Sessions' : (ruleType === 'student_poor_punctuality' ? 'Punctuality %' : 'Attendance %');
  const tableClass = NC_EMAIL_CLASSES.summaryTable;
  const bodyRows = list.map((item) => {
    const row = studentMetricsRuleService.resolveStudentMetricTableRow(item, ruleType, criteria);
    const href = resolveStudentMetricHref(row.href, baseUrl);
    const nameCell = href
      ? `<a href="${escapeHtml(href)}" style="color:${NEWS_INK};text-decoration:underline;">${escapeHtml(row.name)}</a>`
      : escapeHtml(row.name);
    return [
      '<tr>',
      `<td style="padding:10px 14px;border-bottom:1px solid ${NEWS_LINE};color:${NEWS_INK};">${nameCell}</td>`,
      `<td style="padding:10px 14px;border-bottom:1px solid ${NEWS_LINE};text-align:right;color:${NEWS_INK};">${escapeHtml(row.missedLabel)}</td>`,
      `<td style="padding:10px 14px;border-bottom:1px solid ${NEWS_LINE};text-align:right;color:${NEWS_INK};">${escapeHtml(row.percentLabel)}</td>`,
      `<td style="padding:10px 14px;border-bottom:1px solid ${NEWS_LINE};color:${NEWS_MUTED};">${escapeHtml(row.classNameLabel)}</td>`,
      '</tr>'
    ].join('');
  }).join('');
  const tableHtml = [
    `<table role="presentation" cellpadding="0" cellspacing="0" class="${tableClass}" width="100%"`,
    ` style="width:100%;border-collapse:collapse;border:1px solid ${NEWS_LINE};border-radius:12px;overflow:hidden;background:#ffffff;">`,
    '<thead><tr style="background:#f4f8fc;">',
    `<th style="padding:10px 14px;text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:0.04em;color:${NEWS_MUTED};">Student</th>`,
    `<th style="padding:10px 14px;text-align:right;font-size:12px;text-transform:uppercase;letter-spacing:0.04em;color:${NEWS_MUTED};">${escapeHtml(missedHeader)}</th>`,
    `<th style="padding:10px 14px;text-align:right;font-size:12px;text-transform:uppercase;letter-spacing:0.04em;color:${NEWS_MUTED};">${escapeHtml(percentHeader)}</th>`,
    `<th style="padding:10px 14px;text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:0.04em;color:${NEWS_MUTED};">Class</th>`,
    `</tr></thead><tbody>${bodyRows}</tbody></table>`
  ].join('');
  const allHref = resolveStudentMetricHref(
    studentMetricsRuleService.buildStudentAttendanceReportAllHref(list),
    baseUrl
  );
  const countLabel = list.length === 1 ? '1 student' : `${list.length} students`;
  const allButton = allHref
    ? buildEmailButton(allHref, list.length > 1 ? `Open all ${countLabel} in report` : 'Open student in report', { compact: false })
    : '';
  return [
    tableHtml,
    allButton
      ? `<div style="margin:16px 0 0;text-align:center;">${allButton}</div>`
      : ''
  ].join('');
}

function mapItemsToSessionEntries(items = []) {
  const mapped = [];
  (Array.isArray(items) ? items : []).forEach((item) => {
    if (item?.payload?.session) {
      mapped.push({
        ...(item.payload && typeof item.payload === 'object' ? item.payload : {}),
        title: item.title
      });
      return;
    }
    const payload = item?.payload && typeof item.payload === 'object' ? item.payload : {};
    const classData = payload.classData && typeof payload.classData === 'object' ? payload.classData : {};
    const sessionDate = cleanText(item?.sessionDate);
    const sessionId = cleanText(item?.id);
    if (!sessionDate && !sessionId) return;
    mapped.push({
      classData,
      session: {
        sessionId: sessionId || sessionDate,
        date: sessionDate,
        startTime: cleanText(item?.title).match(/\d{2}:\d{2}/)?.[0] || '',
        endTime: ''
      },
      title: item.title
    });
  });
  return mapped;
}

async function buildListContext({
  items = [],
  sessionEntries = [],
  orgId = '',
  orgTimeZone = 'UTC',
  baseUrl = '',
  teacherName = '',
  orgName = '',
  ruleLabel = '',
  periodLabel = '',
  ruleType = '',
  ruleCriteria = null
} = {}) {
  const criteria = ruleCriteria && typeof ruleCriteria === 'object' ? ruleCriteria : {};
  const metricRuleType = cleanText(ruleType).toLowerCase();
  const timingMap = orgId && sessionEntries.length
    ? await sessionUncompletedNotificationService.buildSessionTimingMap(sessionEntries, { orgId, orgTimeZone })
    : null;
  const sessionList = sessionEntries.length
    ? sessionUncompletedNotificationService.buildSessionListText(sessionEntries, { baseUrl, sessionTimingByKey: timingMap })
    : '';
  const sessionListHtml = sessionEntries.length
    ? sessionUncompletedNotificationService.buildSessionListHtml(sessionEntries, { baseUrl, sessionTimingByKey: timingMap, formal: true })
    : '';
  const itemList = items.map((item) => `- ${cleanText(item?.title) || 'Item'}`).join('\n');
  const itemListHtml = [
    `<ul style="margin:0;padding:0 0 0 20px;color:${NEWS_INK};">`,
    items.map((item) => `<li style="margin:0 0 8px;line-height:1.5;">${escapeHtml(cleanText(item?.title) || 'Item')}</li>`).join(''),
    '</ul>'
  ].join('');
  const org = cleanText(orgName) || 'School';
  const itemCount = String(items.length);
  const studentList = buildStudentMetricListText(items, baseUrl, metricRuleType, criteria);
  const studentListHtml = buildStudentMetricListHtml(items, baseUrl, metricRuleType, criteria);
  const period = cleanText(periodLabel) || 'the selected period';
  return {
    TEACHER_NAME: teacherName,
    MANAGER_NAME: teacherName,
    teacherName,
    ORG_NAME: org,
    orgName: org,
    RULE_LABEL: cleanText(ruleLabel) || 'School reminder',
    ITEM_COUNT: itemCount,
    itemCount,
    SESSION_COUNT: itemCount,
    sessionCount: itemCount,
    SESSION_LIST: sessionList,
    sessionList,
    SESSION_LIST_HTML: sessionListHtml,
    sessionListHtml,
    ITEM_LIST: itemList,
    itemList,
    ITEM_LIST_HTML: itemListHtml,
    itemListHtml,
    PERIOD_LABEL: period,
    periodLabel: period,
    STUDENT_LIST: studentList,
    studentList,
    STUDENT_LIST_HTML: studentListHtml,
    studentListHtml,
    APP_NAME: resolveAppDisplayName()
  };
}

function readEmailTemplates(rule = {}) {
  const email = rule?.channels?.email && typeof rule.channels.email === 'object'
    ? rule.channels.email
    : {};
  const legacyBody = cleanText(email.bodyTemplate);
  const legacyPlain = legacyBody && !/<[a-z][\s\S]*>/i.test(legacyBody) ? legacyBody : '';
  const legacyHtml = legacyBody && /<[a-z][\s\S]*>/i.test(legacyBody) ? legacyBody : '';
  return {
    subjectTemplate: cleanText(email.subjectTemplate),
    bodyTextTemplate: cleanText(email.bodyTextTemplate) || legacyPlain,
    bodyHtmlTemplate: cleanText(email.bodyHtmlTemplate) || legacyHtml,
    useHtmlSource: email.useHtmlSource === true
  };
}

function hasCustomBodyTemplates(templates = {}) {
  return Boolean(templates.bodyTextTemplate || templates.bodyHtmlTemplate);
}

function usesLegacySessionListBodyTemplate(templates = {}) {
  const html = cleanText(templates.bodyHtmlTemplate);
  if (!html) return false;
  return /\{\{\s*sessionListHtml\s*\}\}/i.test(html)
    || /\{\{\s*SESSION_LIST_HTML\s*\}\}/i.test(html)
    || /\{\{\s*sessionList\s*\}\}/i.test(html)
    || /\{\{\s*SESSION_LIST\s*\}\}/i.test(html);
}

function shouldUseUncompletedRichEmailBody(defaults, custom, sessionEntries, items = []) {
  const sessionCount = sessionEntries.length
    || (Array.isArray(items) ? items.filter((item) => cleanText(item?.id)).length : 0);
  if (!defaults.useUncompletedBuilder || !sessionCount) return false;
  if (!hasCustomBodyTemplates(custom)) return true;
  if (custom.useHtmlSource && custom.bodyHtmlTemplate) return false;
  if (usesLegacySessionListBodyTemplate(custom)) return true;
  const html = cleanText(custom.bodyHtmlTemplate);
  if (html && /\{\{\s*[a-z][a-zA-Z0-9_]*\s*\}\}/.test(html)) return true;
  return false;
}

async function applySessionEmailPreviewFallback(preview, {
  defaults,
  custom,
  sessionEntries,
  items,
  name,
  orgName,
  baseUrl,
  orgId,
  orgTimeZone,
  context,
  ruleLabel
}) {
  const before = countUnrenderedTemplateTokens(preview.htmlBody);
  if (!before) return preview;
  const entries = sessionEntries.length ? sessionEntries : mapItemsToSessionEntries(items);
  if (defaults.useUncompletedBuilder && entries.length) {
    const emailContent = await sessionUncompletedNotificationService.buildTeacherReviewEmailContent({
      teacherName: name,
      orgName,
      entries,
      baseUrl,
      orgId,
      orgTimeZone
    });
    preview.htmlBody = emailContent.htmlBody;
    if (!custom.bodyTextTemplate) preview.plainText = emailContent.plainText;
  } else if (custom.bodyHtmlTemplate) {
    const bodyInner = renderHtmlTemplate(custom.bodyHtmlTemplate, context);
    preview.htmlBody = buildBrandedEmailLayout({
      baseUrl,
      eyebrow: defaults.eyebrow,
      title: defaults.emailTitle || ruleLabel,
      preheader: `${ruleLabel} — ${items.length} item(s)`,
      bodyHtml: bodyInner
    });
  }
  return preview;
}

async function buildEmailPreview({
  rule = {},
  recipientPersonId = '',
  items = [],
  orgId = '',
  baseUrl = '',
  orgTimeZone = 'UTC',
  orgName = '',
  recipientName = ''
} = {}) {
  const teacherId = cleanText(recipientPersonId);
  const name = recipientName || await personDisplayNameService.resolvePersonDisplayName(teacherId, { fallback: teacherId });
  const ruleType = cleanText(rule?.ruleType).toLowerCase() || 'session_not_final';
  const ruleLabel = cleanText(rule?.label) || notificationRuleModel.formatNotificationTokenLabel(ruleType) || 'School reminder';
  const sessionEntries = mapItemsToSessionEntries(items);
  const custom = readEmailTemplates(rule);
  const defaults = buildDefaultTemplates(ruleType);
  const criteria = rule?.criteria && typeof rule.criteria === 'object' ? rule.criteria : {};
  const periodFromItems = studentMetricsRuleService.collectStudentMetricReportPeriod(items);
  const asOfForPeriod = cleanText(periodFromItems.throughDate) || cleanText(periodFromItems.fromDate);
  const periodLabel = sessionUncompletedNotificationService.formatNotificationEmailPeriodLabel(
    criteria.sessionDateRange || {},
    asOfForPeriod
  );
  const resolvedBaseUrl = cleanText(baseUrl) || appPublicUrlService.resolvePublicSiteUrl();
  let resolvedOrgName = cleanText(orgName);
  if (!resolvedOrgName && cleanText(orgId)) {
    try {
      const organizationModel = requireCoreModule('MVC/models/organizationModel');
      const row = await organizationModel.getOrganizationById(orgId);
      resolvedOrgName = cleanText(row?.name || row?.displayName || row?.title);
    } catch (_) {
      resolvedOrgName = '';
    }
  }
  const context = await buildListContext({
    items,
    sessionEntries,
    orgId,
    orgTimeZone,
    baseUrl: resolvedBaseUrl,
    teacherName: name,
    orgName: resolvedOrgName,
    ruleLabel,
    periodLabel,
    ruleType,
    ruleCriteria: rule?.criteria
  });
  const useRich = shouldUseUncompletedRichEmailBody(defaults, custom, sessionEntries, items);

  let preview;
  if (useRich) {
    const emailContent = await sessionUncompletedNotificationService.buildTeacherReviewEmailContent({
      teacherName: name,
      orgName,
      entries: sessionEntries.length ? sessionEntries : mapItemsToSessionEntries(items),
      baseUrl: resolvedBaseUrl,
      orgId,
      orgTimeZone
    });
    const subject = renderTemplate(custom.subjectTemplate || defaults.subject, context);
    preview = {
      recipientPersonId: teacherId,
      recipientName: name,
      subject: subject || `${ruleLabel} (${items.length} item(s))`,
      plainText: custom.bodyTextTemplate
        ? renderTemplate(custom.bodyTextTemplate, context)
        : emailContent.plainText,
      htmlBody: emailContent.htmlBody,
      smsText: renderTemplate(defaults.smsText, context),
      previewBuildVersion: COMPOSE_PREVIEW_BUILD_VERSION
    };
  } else {
    const subjectTemplate = custom.subjectTemplate || defaults.subject;
    const bodyTextTemplate = custom.bodyTextTemplate || defaults.bodyText
      || 'Hi {{TEACHER_NAME}},\n\n{{SESSION_LIST}}\n\n{{ORG_NAME}}';
    const bodyHtmlTemplate = custom.bodyHtmlTemplate || defaults.bodyHtml;
    const plainText = renderTemplate(bodyTextTemplate, context);
    const bodyInner = custom.bodyHtmlTemplate ? renderHtmlTemplate(bodyHtmlTemplate, context) : renderTemplate(bodyHtmlTemplate, context);
    preview = {
      recipientPersonId: teacherId,
      recipientName: name,
      subject: renderTemplate(subjectTemplate, context) || `${ruleLabel} (${items.length} item(s))`,
      plainText,
      htmlBody: buildBrandedEmailLayout({
        baseUrl: resolvedBaseUrl,
        eyebrow: defaults.eyebrow,
        title: defaults.emailTitle || ruleLabel,
        preheader: `${ruleLabel} — ${items.length} item(s)`,
        bodyHtml: bodyInner
      }),
      smsText: renderTemplate(defaults.smsText, context),
      previewBuildVersion: COMPOSE_PREVIEW_BUILD_VERSION
    };
  }

  const unrenderedBefore = countUnrenderedTemplateTokens(preview.htmlBody);
  if (unrenderedBefore > 0 && !custom.useHtmlSource) {
    preview = await applySessionEmailPreviewFallback(preview, {
      defaults,
      custom,
      sessionEntries,
      items,
      name,
      orgName,
      baseUrl: resolvedBaseUrl,
      orgId,
      orgTimeZone,
      context,
      ruleLabel
    });
  }

  return preview;
}

module.exports = {
  PLACEHOLDER_DEFINITIONS,
  getTemplatePlaceholders,
  getTemplateWarnings,
  renderTemplate,
  renderHtmlTemplate,
  resolveTemplateContextValue,
  countUnrenderedTemplateTokens,
  COMPOSE_PREVIEW_BUILD_VERSION,
  shouldUseUncompletedRichEmailBody,
  usesLegacySessionListBodyTemplate,
  buildDefaultTemplates,
  buildEmailPreview,
  buildListContext
};
