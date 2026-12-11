'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const notificationSendLedgerModel = require('../../models/school/notificationSendLedgerModel');
const sessionNotificationDeliveryService = require('./sessionNotificationDeliveryService');
const notificationRuleModel = require('../../models/school/notificationRuleModel');
const { NC_META_SOURCE } = require('./notificationCenterComposeService');
const {
  getTodayDateKeyInTimezone,
  resolveDefaultTimezone,
  resolveOrganizationTimezoneFromRow,
  zonedWallClockToIso
} = requireCoreModule('MVC/utils/timezoneUtils');
const emailOutboxService = requireCoreModule('MVC/services/emailOutboxService');
const smsOutboxService = requireCoreModule('MVC/services/smsOutboxService');
const appPublicUrlService = requireCoreModule('MVC/services/appPublicUrlService');
const notificationCenterManagerSummaryService = require('./notificationCenterManagerSummaryService');

function cleanText(value) {
  return String(value || '').trim();
}

function buildNcEmailOutboxBodies({ preview = {}, channelConfig = {}, resolved = {} } = {}) {
  const mode = notificationRuleModel.normalizeEmailBodyMode(channelConfig.emailBodyMode);
  const plainSource = cleanText(resolved.body) || cleanText(preview.plainText);
  const htmlSource = cleanText(resolved.html) || cleanText(preview.htmlBody);
  if (mode === 'plain') {
    return { text: plainSource, html: '' };
  }
  return { text: '', html: htmlSource };
}

async function resolveOrgTimeZone(orgId) {
  try {
    const organizationModel = requireCoreModule('MVC/models/organizationModel');
    const row = await organizationModel.getOrganizationById(orgId);
    if (row) return resolveOrganizationTimezoneFromRow(row);
  } catch (_) {
    // fall through
  }
  return resolveDefaultTimezone();
}

function buildSendAtIso(cycleDate, sendAtTime, timeZone) {
  return zonedWallClockToIso(cycleDate, sendAtTime || '18:00', timeZone);
}

function ncBatchPreviewHasDeliveryBody(preview = {}, channelName = 'email') {
  if (channelName === 'email') {
    return Boolean(cleanText(preview.plainText) || cleanText(preview.htmlBody));
  }
  return Boolean(cleanText(preview.smsText) || cleanText(preview.plainText));
}

async function queueChannelForBatch({
  orgId,
  rule,
  run,
  batch,
  channelName,
  channelConfig,
  cycleDate,
  sendAt,
  logger
}) {
  if (!channelConfig?.enabled) return { queued: 0, skipped: 1 };
  const teacherId = cleanText(batch.recipientPersonId);
  const teacher = await schoolPersonAccessService.getPersonById({
    reqUser: { activeOrgId: orgId },
    personId: teacherId
  }).catch(() => null);
  if (!teacher) return { queued: 0, skipped: 1 };

  const preview = batch.preview || {};
  const semanticDedupeKey = notificationSendLedgerModel.buildDedupeKey({
    orgId,
    ruleId: rule.id,
    recipientPersonId: teacherId,
    channel: channelName,
    cycleDate,
    semanticKey: cleanText(batch.id)
  });
  if (await notificationSendLedgerModel.hasSentEntry(semanticDedupeKey)) {
    return { queued: 0, skipped: 1 };
  }

  const context = {
    teacherName: preview.recipientName || teacherId,
    sessionCount: batch.itemCount || 0,
    sessionListText: preview.plainText || '',
    sessionListHtml: preview.htmlBody || '',
    orgName: orgId
  };

  let resolved = {
    status: 'ready',
    subject: preview.subject,
    body: preview.plainText,
    html: preview.htmlBody,
    text: preview.plainText
  };

  const useNcBatchPreview = ncBatchPreviewHasDeliveryBody(preview, channelName);
  if (!useNcBatchPreview) {
    const resolvePayload = channelName === 'email'
      ? sessionNotificationDeliveryService.resolveEmailDeliveryPayload?.bind(sessionNotificationDeliveryService)
      : sessionNotificationDeliveryService.resolveSmsPayload?.bind(sessionNotificationDeliveryService);
    if (typeof resolvePayload === 'function') {
      if (channelName === 'email') {
        resolved = await resolvePayload({
          emailChannel: channelConfig,
          teacher,
          context,
          orgId
        });
      } else {
        resolved = await resolvePayload({ channelConfig, teacher, context, orgId });
      }
    }
  }

  if (resolved.status !== 'ready') {
    if (channelName === 'email') {
      resolved = {
        status: 'ready',
        subject: preview.subject || rule.label,
        body: preview.plainText,
        html: preview.htmlBody
      };
    } else {
      resolved = {
        status: 'ready',
        body: preview.smsText || preview.plainText
      };
    }
  }

  const outboxService = channelName === 'email' ? emailOutboxService : smsOutboxService;
  const to = channelName === 'email'
    ? cleanText(schoolPersonAccessService.readPersonEmail(teacher || {}))
    : cleanText(teacher?.mobile || teacher?.phone);
  if (!to) return { queued: 0, skipped: 1 };

  const meta = {
    source: NC_META_SOURCE,
    ruleId: rule.id,
    runId: run.id,
    batchId: batch.id,
    channel: channelName
  };

  let entry;
  if (channelName === 'email') {
    const { text, html } = buildNcEmailOutboxBodies({ preview, channelConfig, resolved });
    if (!text && !html) return { queued: 0, skipped: 1 };
    const subjectLine = cleanText(resolved.subject)
      || cleanText(resolved.payload?.subject)
      || cleanText(preview.subject)
      || cleanText(rule?.label)
      || `${cleanText(rule?.ruleType) || 'notification'} reminder`;
    entry = {
      orgId,
      to,
      subject: subjectLine,
      text,
      html: html || undefined,
      sendAt,
      dedupeKey: semanticDedupeKey,
      meta
    };
  } else {
    const body = cleanText(resolved.body || preview.smsText || preview.plainText);
    if (!body) return { queued: 0, skipped: 1 };
    entry = {
      orgId,
      to,
      body,
      sendAt,
      dedupeKey: semanticDedupeKey,
      meta
    };
  }

  const created = await outboxService.enqueue(entry);
  if (!created) return { queued: 0, skipped: 1 };

  await notificationSendLedgerModel.appendEntry({
    dedupeKey: semanticDedupeKey,
    orgId,
    ruleId: rule.id,
    runId: run.id,
    batchId: batch.id,
    recipientPersonId: teacherId,
    channel: channelName,
    cycleDate,
    status: 'queued',
    recipient: to,
    message: `${batch.itemCount || 0} item(s)`
  });
  if (logger) logger.info(`Queued ${channelName} for ${teacherId} rule ${rule.id}`);
  return { queued: 1, skipped: 0 };
}

async function dispatchRunBatches({ orgId, rule, run, user, logger } = {}) {
  const orgKey = cleanText(orgId);
  const timeZone = await resolveOrgTimeZone(orgKey);
  const cycleDate = getTodayDateKeyInTimezone(timeZone);
  const channels = rule?.channels || {};
  const managerOnly = rule?.ruleType === notificationRuleModel.ATTENDANCE_MONITORING_RULE_TYPE
    || run?.ruleType === notificationRuleModel.ATTENDANCE_MONITORING_RULE_TYPE;
  const batches = !managerOnly && Array.isArray(run?.batches) ? run.batches : [];
  let queued = 0;
  let skipped = 0;

  for (const batch of batches) {
    for (const channelName of ['email', 'sms']) {
      const channelConfig = channels[channelName] || {};
      const sendAt = buildSendAtIso(cycleDate, channelConfig.sendAtTime, timeZone);
      const result = await queueChannelForBatch({
        orgId: orgKey,
        rule,
        run,
        batch,
        channelName,
        channelConfig,
        cycleDate,
        sendAt,
        logger
      });
      queued += result.queued;
      skipped += result.skipped;
    }
  }

  const managerSummary = await notificationCenterManagerSummaryService.queueManagerSummaryForRun({
    orgId: orgKey,
    rule,
    run,
    user,
    baseUrl: appPublicUrlService.resolvePublicSiteUrl(),
    logger
  });

  return { queued, skipped, batches: batches.length, managerSummary };
}

async function prepareScheduledRule({ orgId, ruleId, logger, now = new Date() } = {}) {
  const notificationCenterRunService = require('./notificationCenterRunService');
  const notificationCenterRuleService = require('./notificationCenterRuleService');
  const orgKey = cleanText(orgId);
  const rule = await notificationCenterRuleService.getRule(orgKey, ruleId, { activeOrgId: orgKey, id: 'scheduled-task' });
  if (!rule || rule.enabled !== true) return { prepared: 0, skipped: 0 };
  const orgTimeZone = await resolveOrgTimeZone(orgKey);
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const todayKey = getTodayDateKeyInTimezone(orgTimeZone, nowMs);
  if (!notificationRuleModel.isRuleScheduledEvaluationAllowed(rule, todayKey)) {
    return { prepared: 0, skipped: 1, reason: 'outside_activity_window' };
  }
  const autoQueue = rule?.schedule?.autoQueueOnSchedule === true;
  const run = await notificationCenterRunService.executeRun({
    orgId: orgKey,
    ruleId: rule.id,
    user: {
      activeOrgId: orgKey,
      id: 'scheduled-task',
      activeOrgTimeZone: orgTimeZone,
      notificationCenterInternalEvaluation: true
    },
    trigger: 'scheduled',
    asOfDate: todayKey,
    queueDelivery: autoQueue
  });
  if (!run) return { prepared: 0, skipped: 1 };
  return {
    prepared: run.attendanceMonitoring?.recipientPersonIds.length ?? run.batchCount ?? 0,
    skipped: 0,
    runId: run.id,
    mode: autoQueue ? 'queued' : 'preview'
  };
}

module.exports = {
  buildNcEmailOutboxBodies,
  dispatchRunBatches,
  prepareScheduledRule,
  queueChannelForBatch
};
