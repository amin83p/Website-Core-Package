'use strict';

const schoolPersonAccessService = require('./schoolPersonAccessService');
const personDisplayNameService = require('./personDisplayNameService');
const notificationSendLedgerModel = require('../../models/school/notificationSendLedgerModel');
const notificationCenterComposeService = require('./notificationCenterComposeService');
const notificationCenterEmailComposeService = require('./notificationCenterEmailComposeService');
const attendanceMonitoringService = require('./notificationCenterAttendanceMonitoringService');
const { NC_META_SOURCE } = require('./notificationCenterComposeService');
const { requireCoreModule } = require('./schoolCoreContracts');
const {
  buildBrandedEmailLayout,
  escapeHtml,
  NC_EMAIL_CLASSES,
  NEWS_INK,
  NEWS_MUTED,
  NEWS_LINE
} = requireCoreModule('MVC/utils/brandedEmailLayout');
const {
  getTodayDateKeyInTimezone,
  resolveDefaultTimezone,
  resolveOrganizationTimezoneFromRow,
  zonedWallClockToIso
} = requireCoreModule('MVC/utils/timezoneUtils');
const emailOutboxService = requireCoreModule('MVC/services/emailOutboxService');
const appPublicUrlService = requireCoreModule('MVC/services/appPublicUrlService');
const notificationRuleModel = require('../../models/school/notificationRuleModel');
const { ATTENDANCE_MONITORING_RULE_TYPE } = notificationRuleModel;
const pendingMonitoringReports = new Map();
const DEFAULT_SUBJECT = '{{RULE_LABEL}} — manager summary ({{TEACHER_COUNT}} teachers, {{TOTAL_ITEM_COUNT}} items)';
const DEFAULT_BODY_TEXT = [
  'Hi {{MANAGER_NAME}},',
  '',
  'Summary for {{RULE_LABEL}} as of {{RUN_DATE}}:',
  '',
  '{{TEACHER_SUMMARY_LIST}}',
  '',
  'Thank you,',
  '{{ORG_NAME}}'
].join('\n');

const DEFAULT_BODY_HTML = [
  `<p class="${NC_EMAIL_CLASSES.prose}" style="margin:0 0 18px;font-size:16px;color:${NEWS_INK};">Hi {{MANAGER_NAME}},</p>`,
  `<p class="${NC_EMAIL_CLASSES.prose}" style="margin:0 0 20px;color:${NEWS_MUTED};">Summary for <strong style="color:${NEWS_INK};">{{RULE_LABEL}}</strong> as of {{RUN_DATE}}:</p>`,
  '{{TEACHER_SUMMARY_LIST_HTML}}',
  `<p class="${NC_EMAIL_CLASSES.prose}" style="margin:24px 0 0;color:${NEWS_MUTED};">Thank you,<br><strong style="color:${NEWS_INK};">{{ORG_NAME}}</strong></p>`
].join('');

function cleanText(value) {
  return String(value || '').trim();
}

async function resolveOrgDisplayName(orgId) {
  try {
    const organizationModel = requireCoreModule('MVC/models/organizationModel');
    const row = await organizationModel.getOrganizationById(orgId);
    return cleanText(row?.name || row?.displayName || row?.title);
  } catch (_) {
    return '';
  }
}

async function resolveOrgTimeZone(orgId) {
  return notificationCenterComposeService.resolveOrgTimeZone(orgId);
}

function buildSendAtIso(cycleDate, sendAtTime, timeZone) {
  return zonedWallClockToIso(cycleDate, sendAtTime || '18:00', timeZone);
}

function buildManagerSummaryRows(run = {}) {
  const batches = Array.isArray(run?.batches) ? run.batches : [];
  return batches
    .map((batch) => {
      const personId = cleanText(batch?.recipientPersonId);
      if (!personId) return null;
      const items = Array.isArray(batch?.items) ? batch.items : [];
      const itemCount = Number.isFinite(Number(batch?.itemCount))
        ? Number(batch.itemCount)
        : items.length;
      return {
        personId,
        name: cleanText(batch?.recipientName) || personId,
        itemCount
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function buildTeacherSummaryListText(rows = []) {
  if (!rows.length) return 'No teachers in this run.';
  const nameWidth = Math.max(6, ...rows.map((row) => row.name.length));
  const lines = [`${'Teacher'.padEnd(nameWidth)}  Items`, `${'-'.repeat(nameWidth)}  -----`];
  rows.forEach((row) => {
    lines.push(`${row.name.padEnd(nameWidth)}  ${row.itemCount}`);
  });
  return lines.join('\n');
}

function resolveSummaryRecipientColumnLabel(rule = {}) {
  const ruleType = cleanText(rule?.ruleType).toLowerCase();
  if (notificationRuleModel.isStudentMetricRuleType(ruleType)) {
    return 'Recipient';
  }
  return 'Teacher';
}

function buildTeacherSummaryListHtml(rows = [], { recipientColumnLabel = 'Teacher' } = {}) {
  if (!rows.length) {
    return `<p style="margin:0;color:${NEWS_MUTED};">No recipients in this run.</p>`;
  }
  const columnLabel = cleanText(recipientColumnLabel) || 'Recipient';
  const tableClass = NC_EMAIL_CLASSES.summaryTable;
  const bodyRows = rows.map((row) => (
    '<tr>'
    + `<td class="nc-summary-teacher" style="padding:10px 14px;border-bottom:1px solid ${NEWS_LINE};color:${NEWS_INK};">${escapeHtml(row.name)}</td>`
    + `<td class="nc-summary-items" style="padding:10px 14px;border-bottom:1px solid ${NEWS_LINE};text-align:right;color:${NEWS_INK};">${escapeHtml(String(row.itemCount))}</td>`
    + '</tr>'
  )).join('');
  return `<table role="presentation" cellpadding="0" cellspacing="0" class="${tableClass}" width="100%"`
    + ` style="width:100%;border-collapse:collapse;border:1px solid ${NEWS_LINE};border-radius:12px;overflow:hidden;background:#ffffff;">`
    + '<thead><tr style="background:#f4f8fc;">'
    + `<th style="padding:10px 14px;text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:0.04em;color:${NEWS_MUTED};">${escapeHtml(columnLabel)}</th>`
    + `<th style="padding:10px 14px;text-align:right;font-size:12px;text-transform:uppercase;letter-spacing:0.04em;color:${NEWS_MUTED};">Items</th>`
    + `</tr></thead><tbody>${bodyRows}</tbody></table>`;
}

function buildManagerSummaryContext({
  run = {},
  rule = {},
  orgName = '',
  managerName = 'Manager',
  baseUrl = '',
  rows
} = {}) {
  if (run.attendanceMonitoring) {
    return {
      MANAGER_NAME: managerName,
      ORG_NAME: orgName || 'School',
      RULE_LABEL: cleanText(run.ruleLabel) || cleanText(rule.label) || 'Attendance Monitoring',
      RUN_DATE: cleanText(run.asOfDate),
      ...attendanceMonitoringService.buildReportContext(run.attendanceMonitoring, run.asOfDate, baseUrl, rows)
    };
  }
  const teacherRows = rows?.length ? rows : buildManagerSummaryRows(run);
  const totalItemCount = teacherRows.reduce((sum, row) => sum + Number(row.itemCount || 0), 0);
  return {
    MANAGER_NAME: managerName,
    ORG_NAME: orgName || 'School',
    RULE_LABEL: cleanText(rule?.label) || cleanText(run?.ruleLabel) || 'Notification rule',
    RUN_DATE: cleanText(run?.asOfDate) || getTodayDateKeyInTimezone(resolveDefaultTimezone()),
    TEACHER_COUNT: String(teacherRows.length),
    TOTAL_ITEM_COUNT: String(totalItemCount),
    ITEM_COUNT: String(totalItemCount),
    TEACHER_SUMMARY_LIST: buildTeacherSummaryListText(teacherRows),
    TEACHER_SUMMARY_LIST_HTML: buildTeacherSummaryListHtml(teacherRows, {
      recipientColumnLabel: resolveSummaryRecipientColumnLabel(rule)
    })
  };
}

async function buildManagerSummaryPreview({
  run = {},
  rule = {},
  orgId = '',
  managerPersonId = '',
  managerName = '',
  baseUrl = '',
  orgName: suppliedOrgName = ''
} = {}) {
  const orgKey = cleanText(orgId);
  const orgName = suppliedOrgName || (orgKey ? await resolveOrgDisplayName(orgKey) : '');
  const managerId = cleanText(managerPersonId);
  const resolvedManagerName = cleanText(managerName)
    || (managerId ? await personDisplayNameService.resolvePersonDisplayName(managerId, { fallback: managerId }) : 'Manager');
  const monitoring = run.attendanceMonitoring;
  const rows = monitoring ? attendanceMonitoringService.selectMatchedStudents(monitoring) : buildManagerSummaryRows(run);
  const resolvedBaseUrl = cleanText(baseUrl) || appPublicUrlService.resolvePublicSiteUrl();
  const context = buildManagerSummaryContext({
    run,
    rule,
    orgName,
    managerName: resolvedManagerName,
    baseUrl: resolvedBaseUrl,
    rows
  });
  const custom = rule?.managerSummary && typeof rule.managerSummary === 'object' ? rule.managerSummary : {};
  const defaults = monitoring ? attendanceMonitoringService.DEFAULT_TEMPLATES
    : { subject: DEFAULT_SUBJECT, bodyText: DEFAULT_BODY_TEXT, bodyHtml: DEFAULT_BODY_HTML };
  const subjectTemplate = cleanText(custom.subjectTemplate) || defaults.subject;
  const bodyTextTemplate = monitoring
    ? attendanceMonitoringService.resolveBodyTemplate(custom.bodyTextTemplate, 'bodyText')
    : cleanText(custom.bodyTextTemplate) || defaults.bodyText;
  const bodyHtmlTemplate = monitoring
    ? attendanceMonitoringService.resolveBodyTemplate(custom.bodyHtmlTemplate, 'bodyHtml')
    : cleanText(custom.bodyHtmlTemplate) || defaults.bodyHtml;
  const subjectRendered = notificationCenterEmailComposeService.renderTemplate(subjectTemplate, context);
  const subject = cleanText(subjectRendered)
    || notificationCenterEmailComposeService.renderTemplate(defaults.subject, context);
  const plainText = notificationCenterEmailComposeService.renderTemplate(bodyTextTemplate, context);
  const bodyInner = notificationCenterEmailComposeService.renderHtmlTemplate(bodyHtmlTemplate, context);
  const htmlBody = buildBrandedEmailLayout({
    baseUrl: resolvedBaseUrl,
    eyebrow: monitoring ? 'Manager report' : 'Manager summary',
    title: context.RULE_LABEL,
    preheader: monitoring ? `Attendance for ${context.PERIOD_LABEL} · ${context.FLAGGED_STUDENT_COUNT} matched`
      : `Manager summary — ${context.TEACHER_COUNT} teachers, ${context.TOTAL_ITEM_COUNT} items`,
    bodyHtml: bodyInner
  });
  return {
    recipientPersonId: managerId,
    recipientName: resolvedManagerName,
    subject,
    plainText,
    htmlBody,
    rows
  };
}

async function queueManagerSummaryForRun({
  orgId,
  rule,
  run,
  user = null,
  sendAtIso = '',
  sendNow = false,
  baseUrl = '',
  logger = null
} = {}) {
  const orgKey = cleanText(orgId);
  const isMonitoring = run?.ruleType === ATTENDANCE_MONITORING_RULE_TYPE;
  if (isMonitoring !== (rule?.ruleType === ATTENDANCE_MONITORING_RULE_TYPE)
    || (isMonitoring && !run.attendanceMonitoring)) {
    return { queued: 0, skipped: 0, reason: 'no_report' };
  }
  const summaryConfig = rule?.managerSummary;
  if (!summaryConfig?.enabled) return { queued: 0, skipped: 0, reason: 'disabled' };
  const configuredIds = Array.isArray(summaryConfig.recipientPersonIds)
    ? summaryConfig.recipientPersonIds.map((id) => cleanText(id)).filter(Boolean)
    : [];
  const recipientIds = [...new Set(configuredIds)];
  const batches = Array.isArray(run?.batches) ? run.batches : [];
  if (!recipientIds.length || (!isMonitoring && !batches.length)) {
    return { queued: 0, skipped: recipientIds.length, reason: 'no_recipients_or_batches' };
  }

  const timeZone = await resolveOrgTimeZone(orgKey);
  const cycleDate = getTodayDateKeyInTimezone(timeZone);
  const emailSendTime = cleanText(rule?.channels?.email?.sendAtTime) || '18:00';
  let resolvedSendAt = cleanText(sendAtIso);
  if (notificationCenterComposeService.isTruthySendNow(sendNow)) {
    resolvedSendAt = notificationCenterComposeService.buildImmediateSendAtIso();
  } else if (!resolvedSendAt) {
    resolvedSendAt = buildSendAtIso(cycleDate, emailSendTime, timeZone);
  }
  const cycleKey = isMonitoring ? cleanText(run.asOfDate) : resolvedSendAt.slice(0, 10);

  let queued = 0;
  let skipped = 0;
  const reqUser = { ...user, activeOrgId: orgKey };

  for (const managerId of recipientIds) {
    const preview = await buildManagerSummaryPreview({
      run,
      rule,
      orgId: orgKey,
      managerPersonId: managerId,
      baseUrl
    });
    const manager = await schoolPersonAccessService.getPersonById({
      reqUser,
      personId: managerId
    }).catch(() => null);
    const to = cleanText(schoolPersonAccessService.readPersonEmail(manager || {}));
    if (!to) {
      skipped += 1;
      continue;
    }

    const dedupeKey = notificationSendLedgerModel.buildDedupeKey({
      orgId: orgKey,
      ruleId: rule.id,
      recipientPersonId: managerId,
      channel: 'manager_summary_email',
      cycleDate: cycleKey,
      semanticKey: cleanText(run?.id)
    });
    if (await notificationSendLedgerModel.hasSentEntry(dedupeKey)) {
      skipped += 1;
      continue;
    }

    const managerSubject = cleanText(preview.subject)
      || `${cleanText(rule?.label || run?.ruleLabel) || 'Notification rule'} — manager summary`;
    const created = await emailOutboxService.enqueue({
      orgId: orgKey,
      to,
      subject: managerSubject,
      text: preview.plainText,
      html: preview.htmlBody || undefined,
      sendAt: resolvedSendAt,
      dedupeKey,
      meta: {
        source: NC_META_SOURCE,
        audience: 'manager_summary',
        ruleId: rule.id,
        runId: run.id,
        recipientPersonId: managerId
      }
    }).catch(async (error) => {
      // The outbox has a unique org/dedupe index when another worker wins the enqueue.
      if (isMonitoring && error.code === 11000 && await emailOutboxService.hasActiveEntry(orgKey, dedupeKey)) return null;
      throw error;
    });
    if (!created) {
      skipped += 1;
      continue;
    }

    await notificationSendLedgerModel.appendEntry({
      dedupeKey,
      orgId: orgKey,
      ruleId: rule.id,
      runId: run.id,
      batchId: '',
      recipientPersonId: managerId,
      channel: 'manager_summary_email',
      cycleDate: cycleKey,
      status: 'queued',
      recipient: to,
      message: isMonitoring ? `${preview.rows.length} matched student(s)` : `${preview.rows.length} teacher(s)`
    });
    if (logger) logger.info(`Queued manager summary for ${managerId} rule ${rule.id} run ${run.id}`);
    queued += 1;
  }

  return { queued, skipped };
}

function queueMonitoringOrManagerSummary(options = {}) {
  if (options.run?.ruleType !== ATTENDANCE_MONITORING_RULE_TYPE) return queueManagerSummaryForRun(options);
  const key = JSON.stringify([options.orgId, options.run.id]);
  const previous = pendingMonitoringReports.get(key);
  const pending = previous
    ? previous.catch(() => {}).then(() => queueManagerSummaryForRun(options))
    : queueManagerSummaryForRun(options);
  pendingMonitoringReports.set(key, pending);
  return pending.finally(() => {
    if (pendingMonitoringReports.get(key) === pending) pendingMonitoringReports.delete(key);
  });
}

module.exports = {
  buildManagerSummaryRows,
  buildManagerSummaryPreview,
  buildManagerSummaryContext,
  buildTeacherSummaryListText,
  buildTeacherSummaryListHtml,
  queueManagerSummaryForRun: queueMonitoringOrManagerSummary
};
