'use strict';

const path = require('path');
const emailDispatchService = require('./emailDispatchService');
const emailDelivery = require('./emailDeliveryService');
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
    if (row.personalSend) throw new Error('Event mail requires a service sender.');
    return emailDispatchService.sendByEvent({
      orgId,
      eventKey,
      to,
      injectedValues,
      templateId,
      providerProfileId,
      meta: { ...(row.meta || {}), outboxId: row.id }
    });
  }

  const credentials = await emailProviderProfileService.resolveProviderCredentials(orgId, providerProfileId,
    row.personalSend ? {} : { eventKey, meta: row.meta || {} });
  return emailDelivery.sendQueued(row, credentials, {
    to: row.meta?.source === 'post_training_survey' && Array.isArray(row.meta.recipients) && row.meta.recipients.length
      ? row.meta.recipients
      : to,
    subject: cleanText(row.subject),
    text: cleanText(row.text),
    html: cleanText(row.html),
    replyTo: cleanText(row.replyTo) || undefined,
    meta: {
      ...(row.meta || {}),
      outboxId: row.id, orgId, eventKey: eventKey || 'EMAIL_OUTBOX',
      purpose: row.meta?.purpose || 'scheduled_outbox_dispatch'
    }
  });
}

const emailOutboxDispatchService = {
  async dispatchDue({ now = new Date(), orgId = '', logger = null } = {}) {
    await require('./microsoftMailService').checkCertificates(logger);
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
        const claimed = await emailOutboxService.markSending(id, { expectedStatus: 'queued', attemptCount: Number(row.attemptCount || 0) + 1 });
        if (!claimed) {
          metrics.skipped += 1;
          continue;
        }
        const surveyDelivery = getSurveyDeliveryService(claimed);
        if (surveyDelivery && !await surveyDelivery.canDispatchInvitation(claimed)) {
          await emailOutboxService.cancelById(id);
          metrics.skipped += 1;
          continue;
        }
        const result = await sendOutboxRow(claimed);
        const sentRow = await emailOutboxService.markSent(id, { delivery: result?.delivery });
        await syncSchoolPostTrainingSurveyStatus({ ...claimed, ...(sentRow || {}) }, 'sent');
        metrics.sent += 1;
        if (logger) logger.info(`Sent outbox email ${id} to ${cleanText(row.to)}`);
      } catch (error) {
        if (error.retryAfterSeconds && Number(row.attemptCount || 0) < 4) {
          await emailOutboxService.deferThrottled(id, error.retryAfterSeconds, error.delivery);
          metrics.skipped += 1;
          continue;
        }
        const failedRow = await emailOutboxService.markFailed(id, error?.message || String(error), { delivery: error.delivery });
        await syncSchoolPostTrainingSurveyStatus({ ...row, ...(failedRow || {}) }, 'failed', error?.message || String(error));
        metrics.failed += 1;
        if (logger) logger.error(`Failed outbox email ${id}: ${error?.message || error}`);
      }
    }

    return metrics;
  }
};

module.exports = emailOutboxDispatchService;
