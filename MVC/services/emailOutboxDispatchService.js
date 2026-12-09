'use strict';

const path = require('path');
const emailDispatchService = require('./emailDispatchService');
const resendEmailService = require('./resendEmailService');
const emailProviderProfileService = require('./emailProviderProfileService');
const emailOutboxService = require('./emailOutboxService');

function getSurveyDeliveryService(row) {
  if (cleanText(row?.meta?.source) !== 'post_training_survey') return null;
  return require(path.join(__dirname, '../../packages/school/MVC/services/school/postTrainingSurveyEmailDeliveryService'));
}

async function syncSchoolPostTrainingSurveyStatus(row, status, errorMessage = '') {
  try {
    await getSurveyDeliveryService(row)?.syncOutboxStatus(row, status, errorMessage);
  } catch (_) {
    // Delivery should not be marked failed because an optional survey activity log failed.
  }
}

function cleanText(value) {
  return String(value || '').trim();
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? '').trim(), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

async function sendOutboxRow(row = {}) {
  const orgId = cleanText(row.orgId);
  const eventKey = cleanText(row.eventKey);
  const to = cleanText(row.to);
  const templateId = cleanText(row.templateId);
  const providerProfileId = cleanText(row.providerProfileId);
  const injectedValues = row.injectedValues && typeof row.injectedValues === 'object' ? row.injectedValues : {};

  if (eventKey && templateId) {
    await emailDispatchService.sendByEvent({
      orgId,
      eventKey,
      to,
      injectedValues,
      templateId,
      providerProfileId,
      meta: row.meta || {}
    });
    return;
  }

  const credentials = await emailProviderProfileService.resolveProviderCredentials(orgId, providerProfileId);
  const sender = cleanText(row.from) || cleanText(credentials.fromEmail) || undefined;
  if (sender) {
    emailProviderProfileService.validateSenderDomain(sender, credentials.verifiedDomains);
  }
  await resendEmailService.sendEmail({
    to: row.meta?.source === 'post_training_survey' && Array.isArray(row.meta.recipients) && row.meta.recipients.length
      ? row.meta.recipients
      : to,
    subject: cleanText(row.subject),
    text: cleanText(row.text),
    html: cleanText(row.html),
    from: sender,
    replyTo: cleanText(row.replyTo) || undefined,
    credentials: {
      apiKey: credentials.apiKey,
      from: credentials.fromEmail || sender
    },
    meta: {
      orgId,
      eventKey: eventKey || 'EMAIL_OUTBOX',
      purpose: 'scheduled_outbox_dispatch',
      ...(row.meta || {})
    }
  });
}

const emailOutboxDispatchService = {
  async dispatchDue({ now = new Date(), orgId = '', logger = null } = {}) {
    const batchLimit = parsePositiveInt(process.env.EMAIL_OUTBOX_DISPATCH_BATCH_SIZE, 50);
    const dueRows = await emailOutboxService.listDue(now, { limit: batchLimit, orgId });
    const metrics = { sent: 0, failed: 0, skipped: 0 };

    for (const row of dueRows) {
      const id = cleanText(row?.id);
      if (!id) {
        metrics.skipped += 1;
        continue;
      }
      try {
        const surveyDelivery = getSurveyDeliveryService(row);
        const claimed = await emailOutboxService.markSending(id, surveyDelivery ? { expectedStatus: 'queued' } : {});
        if (surveyDelivery && !claimed) {
          metrics.skipped += 1;
          continue;
        }
        if (surveyDelivery && !await surveyDelivery.canDispatchInvitation(row)) {
          await emailOutboxService.cancelById(id);
          metrics.skipped += 1;
          continue;
        }
        await sendOutboxRow(row);
        const sentRow = await emailOutboxService.markSent(id);
        await syncSchoolPostTrainingSurveyStatus({ ...row, ...(sentRow || {}) }, 'sent');
        metrics.sent += 1;
        if (logger) logger.info(`Sent outbox email ${id} to ${cleanText(row.to)}`);
      } catch (error) {
        const failedRow = await emailOutboxService.markFailed(id, error?.message || String(error));
        await syncSchoolPostTrainingSurveyStatus({ ...row, ...(failedRow || {}) }, 'failed', error?.message || String(error));
        metrics.failed += 1;
        if (logger) logger.error(`Failed outbox email ${id}: ${error?.message || error}`);
      }
    }

    return metrics;
  }
};

module.exports = emailOutboxDispatchService;
