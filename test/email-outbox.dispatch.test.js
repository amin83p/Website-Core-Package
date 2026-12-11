const test = require('node:test');
const assert = require('node:assert/strict');

const emailOutboxService = require('../MVC/services/emailOutboxService');
const emailOutboxDispatchService = require('../MVC/services/emailOutboxDispatchService');
const emailOutboxRepository = require('../MVC/repositories/emailOutboxRepository');
const resendEmailService = require('../MVC/services/resendEmailService');
const emailProviderProfileService = require('../MVC/services/emailProviderProfileService');
const { applyGenericFilter } = require('../MVC/utils/queryEngine');

const originalCreate = emailOutboxRepository.create;
const originalList = emailOutboxRepository.list;
const originalUpdate = emailOutboxRepository.update;
const originalGetById = emailOutboxRepository.getById;
const originalRemove = emailOutboxRepository.remove;
const originalSendEmail = resendEmailService.sendEmail;
const originalResolveCredentials = emailProviderProfileService.resolveProviderCredentials;

const memory = new Map();

function resetMemory() {
  memory.clear();
}

test.beforeEach(() => {
  resetMemory();
  let seq = 1;
  emailOutboxRepository.create = async (payload) => {
    const row = {
      id: `OUT_${seq += 1}`,
      status: 'queued',
      preparedAt: new Date().toISOString(),
      ...payload
    };
    memory.set(row.id, row);
    return row;
  };
  emailOutboxRepository.list = async ({ query } = {}) => applyGenericFilter([...memory.values()], query);
  emailOutboxRepository.update = async (id, patch, { expectedStatus } = {}) => {
    const existing = memory.get(id);
    if (expectedStatus && existing?.status !== expectedStatus) return null;
    const next = { ...existing, ...patch };
    memory.set(id, next);
    return next;
  };
  emailOutboxRepository.getById = async (id) => memory.get(id) || null;
  emailOutboxRepository.remove = async (id) => {
    if (!memory.has(id)) throw new Error('Email outbox entry not found.');
    memory.delete(id);
    return true;
  };
});

test.after(() => {
  emailOutboxRepository.create = originalCreate;
  emailOutboxRepository.list = originalList;
  emailOutboxRepository.update = originalUpdate;
  emailOutboxRepository.getById = originalGetById;
  emailOutboxRepository.remove = originalRemove;
  resendEmailService.sendEmail = originalSendEmail;
  emailProviderProfileService.resolveProviderCredentials = originalResolveCredentials;
});

test('enqueueBatch dedupes queued rows by dedupeKey', async () => {
  const payload = {
    orgId: 'ORG_1',
    to: 'teacher@example.com',
    subject: 'Digest',
    text: 'Hello',
    sendAt: '2026-08-30T18:00:00.000Z',
    dedupeKey: 'ORG_1::digest::teacher::email::2026-08-30'
  };

  const first = await emailOutboxService.enqueue(payload);
  const second = await emailOutboxService.enqueue(payload);

  assert.ok(first);
  assert.equal(second, null);
  assert.equal(memory.size, 1);
});

test('enqueueBatch reactivates cancelled rows instead of inserting duplicates', async () => {
  const dedupeKey = '900000::daily_digest::434558::email::2026-08-30';
  const original = await emailOutboxService.enqueue({
    orgId: '900000',
    to: 'teacher@example.com',
    subject: 'Old subject',
    text: 'Old body',
    sendAt: '2026-08-30T08:00:00.000Z',
    dedupeKey
  });
  await emailOutboxService.cancelById(original.id);

  const requeued = await emailOutboxService.enqueue({
    orgId: '900000',
    to: 'teacher@example.com',
    subject: 'New subject',
    text: 'New body',
    sendAt: '2026-08-30T18:00:00.000Z',
    dedupeKey
  });

  assert.ok(requeued);
  assert.equal(requeued.id, original.id);
  assert.equal(requeued.status, 'queued');
  assert.equal(requeued.subject, 'New subject');
  assert.equal(requeued.sendNowRequested, false);
  assert.equal(memory.size, 1);
});

test('enqueueBatch always inserts when prepareRunId is set', async () => {
  const dedupeKey = 'ORG_1::digest::teacher::email::2026-08-30::RUN_1';
  const first = await emailOutboxService.enqueue({
    orgId: 'ORG_1',
    to: 'teacher@example.com',
    subject: 'First',
    text: 'Hello',
    sendAt: '2026-08-30T18:00:00.000Z',
    dedupeKey,
    meta: { prepareRunId: 'RUN_1', purpose: 'uncompleted_session_notification' }
  });
  const second = await emailOutboxService.enqueue({
    orgId: 'ORG_1',
    to: 'teacher@example.com',
    subject: 'Second',
    text: 'Hello again',
    sendAt: '2026-08-30T19:00:00.000Z',
    dedupeKey: `${dedupeKey}_2`,
    meta: { prepareRunId: 'RUN_2', purpose: 'uncompleted_session_notification' }
  });

  assert.ok(first);
  assert.ok(second);
  assert.notEqual(first.id, second.id);
  assert.equal(memory.size, 2);
});

test('deleteById only allows terminal rows', async () => {
  const queued = await emailOutboxService.enqueue({
    orgId: 'ORG_1',
    to: 'queued@example.com',
    subject: 'Queued',
    text: 'Queued',
    sendAt: '2026-08-30T18:00:00.000Z',
    dedupeKey: 'delete-queued'
  });
  await assert.rejects(
    () => emailOutboxService.deleteById(queued.id),
    /Only cancelled, failed, or sent outbox emails can be deleted/i
  );

  await emailOutboxService.cancelById(queued.id);
  await emailOutboxService.deleteById(queued.id);
  assert.equal(memory.has(queued.id), false);
});

test('cancelByIds returns partial success summary', async () => {
  const first = await emailOutboxService.enqueue({
    orgId: 'ORG_1',
    to: 'a@example.com',
    subject: 'A',
    text: 'A',
    sendAt: '2026-08-30T18:00:00.000Z',
    dedupeKey: 'bulk-a'
  });
  const second = await emailOutboxService.enqueue({
    orgId: 'ORG_1',
    to: 'b@example.com',
    subject: 'B',
    text: 'B',
    sendAt: '2026-08-30T18:00:00.000Z',
    dedupeKey: 'bulk-b'
  });
  await emailOutboxService.markSent(second.id);

  const result = await emailOutboxService.cancelByIds([first.id, second.id, 'MISSING']);
  assert.equal(result.succeeded.length, 1);
  assert.equal(result.failed.length, 2);
});

test('dispatchDue sends only queued rows at or before now', async () => {
  await emailOutboxService.enqueue({
    orgId: 'ORG_1',
    to: 'due@example.com',
    subject: 'Due',
    text: 'Due now',
    sendAt: '2026-08-30T17:00:00.000Z',
    dedupeKey: 'due-1'
  });
  await emailOutboxService.enqueue({
    orgId: 'ORG_1',
    to: 'future@example.com',
    subject: 'Future',
    text: 'Later',
    sendAt: '2026-08-30T20:00:00.000Z',
    dedupeKey: 'future-1'
  });

  let sentTo = null;
  emailProviderProfileService.resolveProviderCredentials = async () => ({
    apiKey: 're_test',
    fromEmail: 'noreply@example.com',
    verifiedDomains: ['example.com']
  });
  resendEmailService.sendEmail = async (payload) => {
    sentTo = payload.to;
    return { id: 'msg_1' };
  };

  const metrics = await emailOutboxDispatchService.dispatchDue({
    now: new Date('2026-08-30T18:00:00.000Z')
  });

  assert.equal(metrics.sent, 1);
  assert.equal(metrics.failed, 0);
  assert.equal(sentTo, 'due@example.com');
  const futureRow = [...memory.values()].find((row) => row.to === 'future@example.com');
  assert.equal(futureRow.status, 'queued');
});

test('Send Now prioritizes the same queued row ahead of the backlog without duplicating it', async () => {
  const scheduled = await emailOutboxService.enqueue({
    orgId: 'ORG_1', to: 'scheduled@example.com', subject: 'Scheduled', text: 'Message',
    sendAt: '2026-08-30T20:00:00.000Z', dedupeKey: 'expedite-1'
  });
  const older = await emailOutboxService.enqueue({
    orgId: 'ORG_1', to: 'older@example.com', subject: 'Older', text: 'Message',
    sendAt: '2026-08-30T17:00:00.000Z', dedupeKey: 'expedite-2'
  });
  const now = new Date('2026-08-30T18:00:00.000Z');
  assert.deepEqual(await emailOutboxService.listDue(now, { limit: 1 }), [older]);

  const prioritized = await emailOutboxService.sendNow(scheduled.id, { now });
  assert.deepEqual(prioritized, { ...scheduled, sendAt: now.toISOString(), sendNowRequested: true });
  assert.deepEqual(await emailOutboxService.listDue(now, { limit: 1 }), [prioritized]);
  assert.deepEqual(await emailOutboxService.listDue(now, { limit: 3 }), [prioritized, older]);
  assert.deepEqual(await emailOutboxService.sendNow(scheduled.id, { now: new Date('2026-08-30T18:01:00.000Z') }), prioritized);
  assert.equal(memory.size, 2);
});

test('Send Now rejects terminal rows and leaves a concurrent dispatch claim intact', async (t) => {
  const scheduled = await emailOutboxService.enqueue({
    to: 'example@example.com', subject: 'Scheduled', text: 'Message', sendAt: '2026-08-30T20:00:00.000Z'
  });
  const update = emailOutboxRepository.update;
  t.mock.method(emailOutboxRepository, 'update', async (id, patch, options) => {
    if (patch.sendNowRequested) await update(id, { status: 'sending' });
    return update(id, patch, options);
  });

  await assert.rejects(() => emailOutboxService.sendNow(scheduled.id), /no longer queued/);
  assert.equal(memory.get(scheduled.id).sendAt, scheduled.sendAt);
  await emailOutboxService.markSent(scheduled.id);
  await assert.rejects(() => emailOutboxService.sendNow(scheduled.id), /Only queued emails/);
  await assert.rejects(() => emailOutboxService.sendNow('missing'), /entry not found/);
});

test('concurrent dispatch passes can claim a prioritized email only once', async (t) => {
  const now = new Date('2026-08-30T18:00:00.000Z');
  const scheduled = await emailOutboxService.enqueue({
    to: 'example@example.com', subject: 'Scheduled', text: 'Message', sendAt: '2026-08-30T20:00:00.000Z'
  });
  await emailOutboxService.sendNow(scheduled.id, { now });
  t.mock.method(emailProviderProfileService, 'resolveProviderCredentials', async () => ({
    apiKey: 're_test', fromEmail: 'noreply@example.com', verifiedDomains: ['example.com']
  }));
  const send = t.mock.method(resendEmailService, 'sendEmail', async () => ({ id: 'test-delivery' }));
  const results = await Promise.all([
    emailOutboxDispatchService.dispatchDue({ now }),
    emailOutboxDispatchService.dispatchDue({ now })
  ]);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(results[0].sent + results[1].sent, 1);
  assert.equal(memory.get(scheduled.id).status, 'sent');
});

test('cancelById rejects non-queued rows', async () => {
  const row = await emailOutboxService.enqueue({
    orgId: 'ORG_1',
    to: 'sent@example.com',
    subject: 'Sent',
    text: 'Done',
    sendAt: '2026-08-30T18:00:00.000Z',
    dedupeKey: 'sent-1'
  });
  await emailOutboxService.markSent(row.id);

  await assert.rejects(
    () => emailOutboxService.cancelById(row.id),
    /Only queued or sending outbox emails can be cancelled/i
  );
});

test('survey email dispatch sends one message to all chosen addresses', async (t) => {
  const surveyDelivery = require('../packages/school/MVC/services/school/postTrainingSurveyEmailDeliveryService');
  const recipients = ['primary@example.com', 'alternate@example.com'];
  await emailOutboxService.enqueue({
    orgId: 'ORG_1',
    to: recipients[0],
    subject: 'Survey invitation',
    text: 'Use the same invitation link',
    sendAt: '2026-08-30T17:00:00.000Z',
    dedupeKey: 'survey-recipients',
    meta: { source: surveyDelivery.SOURCE, recipients }
  });
  t.mock.method(surveyDelivery, 'canDispatchInvitation', async () => true);
  const sync = t.mock.method(surveyDelivery, 'syncOutboxStatus', async () => {});
  t.mock.method(emailProviderProfileService, 'resolveProviderCredentials', async () => ({
    apiKey: 're_test', fromEmail: 'noreply@example.com', verifiedDomains: ['example.com']
  }));
  const send = t.mock.method(resendEmailService, 'sendEmail', async () => ({ id: 'msg_survey' }));
  const metrics = await emailOutboxDispatchService.dispatchDue({ now: new Date('2026-08-30T18:00:00.000Z') });
  assert.equal(metrics.sent, 1);
  assert.equal(send.mock.callCount(), 1);
  assert.deepEqual(send.mock.calls[0].arguments[0].to, recipients);
  assert.equal(sync.mock.calls[0].arguments[1], 'sent');
});
