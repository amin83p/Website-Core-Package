'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { ConfidentialClientApplication } = require('@azure/msal-node');
const graph = require('../MVC/services/microsoftMailService');
const delivery = require('../MVC/services/emailDeliveryService');
const profiles = require('../MVC/services/emailProviderProfileService');
const model = require('../MVC/models/emailProviderProfileModel');
const repo = require('../MVC/repositories/emailProviderProfileRepository');
const data = require('../MVC/services/dataService');
const ledger = require('../MVC/services/emailLedgerService');
const outbox = require('../MVC/services/emailOutboxService');
const dispatcher = require('../MVC/services/emailOutboxDispatchService');
const resend = require('../MVC/services/resendEmailService');
const events = require('../MVC/services/emailDispatchService');
const templates = require('../MVC/services/emailManagementService');
const orgId = 'school';
const from = 'service@school.example';
const profile = { id: 'mail', provider: 'microsoft365', orgId, label: 'School', defaultFromEmail: from,
  allowPersonal: true, isDefault: true, isActive: true };

function setup(t, overrides = {}) {
  const previousMode = process.env.UPLOAD_MODE;
  process.env.UPLOAD_MODE = 'local';
  t.after(() => {
    if (previousMode === undefined) delete process.env.UPLOAD_MODE;
    else process.env.UPLOAD_MODE = previousMode;
  });
  const config = { orgId, tenantId: randomUUID(), clientId: randomUUID(), staffDomain: 'school.example',
    allowPersonal: true, serviceMailboxes: [from], ...overrides };
  const previous = process.env.MICROSOFT_MAIL_CONNECTIONS;
  process.env.MICROSOFT_MAIL_CONNECTIONS = JSON.stringify([config]);
  t.after(() => {
    if (previous === undefined) delete process.env.MICROSOFT_MAIL_CONNECTIONS;
    else process.env.MICROSOFT_MAIL_CONNECTIONS = previous;
  });
  t.mock.method(repo, 'getDefaultProfile', async () => profile);
  t.mock.method(repo, 'getById', async () => profile);
  t.mock.method(repo, 'list', async () => [profile]);
  const session = { status: 'active', userId: 'staff', currentOrgId: orgId,
    lastActivityAt: new Date().toISOString(), absoluteExpiry: new Date(Date.now() + 3600000).toISOString(),
    deviceFingerprint: { authProvider: 'microsoft', microsoftMail: {
      email: 'staff@school.example', objectId: randomUUID(), tenantId: config.tenantId, reference: randomUUID()
    } } };
  const user = { id: 'staff', activeOrgId: orgId, active: true, status: 'active',
    organizations: [{ orgId, memberStatus: 'active' }] };
  t.mock.method(data, 'getDataById', async () => user);
  t.mock.method(data, 'fetchData', async () => [session]);
  const req = { userSession: session, user, body: { from: 'someone@school.example' } };
  return { config, session, req, user, credentials: graph.resolveProfile(profile) };
}

test('Graph profiles have no API key and cannot select another school or unapproved service mailbox', async t => {
  setup(t);
  const record = model.normalizeProfileRecord({ ...profile, apiKey: 'ignored' }, null, true);
  assert.equal(record.apiKeyEncrypted, '');
  assert.equal(record.allowPersonal, true);
  assert.throws(() => model.normalizeProfileRecord({ ...profile, defaultFromEmail: '' }, null, true), /service email/);
  assert.throws(() => graph.resolveProfile({ ...profile, defaultFromEmail: 'staff@school.example' }), /approved/);
  assert.throws(() => graph.resolveProfile({ ...profile, orgId: 'other' }), /connection/);
  await assert.rejects(profiles.resolveProviderCredentials('other', 'mail'), /organization/);
  const resolved = await profiles.resolveProviderCredentials(orgId);
  assert.equal(resolved.fromEmail, from);
  assert.equal(resolved.apiKey, undefined);
  assert.equal(resolved.provider, 'microsoft365');
  assert.equal(graph.describe(orgId).privateKeyPath, undefined);
});

test('profile administration uses the approved mailbox list and ignores client credential paths', async t => {
  const { user } = setup(t);
  user.id = 'ROOT_001';
  t.mock.method(require('../MVC/services/adminChekersService'), 'isOrgAdmin', () => true);
  t.mock.method(require('../MVC/repositories/organizationRepository'), 'getById', async () => ({ id: orgId }));
  t.mock.method(data, 'addData', async (_entity, row) => row);
  const draft = { ...profile, isDefault: false, isActive: false, privateKeyPath: 'not-a-file', apiKey: 'ignored' };
  const saved = await profiles.createProfile(draft, user);
  assert.equal(saved.privateKeyPath, undefined);
  assert.equal(saved.apiKey, undefined);
  assert.deepEqual(saved.verifiedDomains, ['school.example']);
  await assert.rejects(profiles.createProfile({ ...draft, isActive: true }, user), /certificate/);
  await assert.rejects(profiles.createProfile({ ...draft, defaultFromEmail: 'staff@school.example' }, user), /approved/);
  await assert.rejects(profiles.createProfile({ ...draft, isDefault: true }, user), /must be active/);
  await assert.rejects(profiles.createProfile({ ...draft, provider: 'resend', defaultFromEmail: '' }, user), /service email/);
});

test('an unavailable Microsoft profile can be retired without replacing its approved address', async t => {
  const { user } = setup(t);
  user.id = 'ROOT_001';
  delete process.env.MICROSOFT_MAIL_CONNECTIONS;
  t.mock.method(require('../MVC/services/adminChekersService'), 'isOrgAdmin', () => true);
  t.mock.method(data, 'getDataById', async () => profile);
  t.mock.method(data, 'updateData', async (_, id, row) => row);
  const updated = await profiles.updateProfile(profile.id, {
    isActive: false, isDefault: false, defaultFromEmail: 'unapproved@example.com'
  }, user);
  assert.equal(updated.defaultFromEmail, from);
  assert.equal(updated.allowPersonal, false);
  assert.equal(updated.isActive, false);
});

test('an admin test message has a fixed destination and can only use the saved organization profile', async t => {
  const { user } = setup(t);
  user.id = 'ROOT_001';
  t.mock.method(require('../MVC/services/adminChekersService'), 'isOrgAdmin', () => true);
  t.mock.method(require('../MVC/repositories/organizationRepository'), 'getById', async () => ({ id: orgId }));
  t.mock.method(profiles, 'getProfileById', async () => profile);
  const send = t.mock.method(graph, 'send', async () => ({}));
  const { testProvider } = require('../MVC/controllers/emailProviderProfileController');
  const response = { status(code) { this.code = code; return this; }, json(body) { return body; } };
  const req = { user, params: { id: profile.id }, body: { test: 'mail', to: 'outside@example.com', from: 'staff@school.example' } };
  assert.equal((await testProvider(req, response)).status, 'success');
  assert.equal(send.mock.calls[0].arguments[0].to, from);
  assert.equal(send.mock.calls[0].arguments[0].from, from);
  req.user.activeOrgId = 'second';
  assert.equal((await testProvider(req, response)).status, 'error');
  assert.equal(send.mock.callCount(), 1);
});

test('reset, newsletter and notification mail always override template and metadata with the service sender', async t => {
  const { credentials } = setup(t);
  const send = t.mock.method(graph, 'send', async () => ({ ok: true }));
  require('../packages/school/MVC/services/school/schoolEmailEventRegistration').registerSchoolEmailEvents();
  t.after(() => require('../MVC/services/emailEventRegistry').clearPackageEmailEventsForTests());
  const personal = 'staff@school.example';
  t.mock.method(templates, 'resolveTemplateForEvent', async () => ({
    from: personal, subject: 'Reset', text: 'Example', to: ['student@example.com']
  }));
  for (const eventKey of ['AUTH_PASSWORD_RESET_CODE', 'NEWSLETTER_WELCOME', 'SCHOOL_UNCOMPLETED_SESSION_EMAIL']) {
    await events.sendByEvent({ orgId, eventKey, meta: { senderMode: 'personal', from: personal } });
  }
  await delivery.sendQueued({ orgId, from: personal, meta: { source: 'notification_center' } }, credentials,
    { from: personal, meta: { senderMode: 'personal' } });
  assert.equal(send.mock.callCount(), 4);
  for (const call of send.mock.calls) {
    const [message] = call.arguments;
    assert.equal(message.meta.senderMode, 'service');
    assert.equal(message.from, from);
    assert.equal(message.personal, null);
  }
  const existing = t.mock.method(resend, 'sendEmail', async () => ({}));
  await delivery.sendService({ provider: 'resend', fromEmail: from, apiKey: 'test' }, { from: personal });
  assert.equal(existing.mock.calls[0].arguments[0].from, from);
  await assert.rejects(delivery.sendService({ apiKey: 'test' }, { from: personal }), /service email/);
});

test('personal sending requires Microsoft sign-in, the configured tenant, and an immediate staff action', async t => {
  const { req, session } = setup(t);
  const device = session.deviceFingerprint;
  const identity = device.microsoftMail;
  const blocked = [
    { impersonatedByUserId: 'admin' }, { status: 'revoked' }, { currentOrgId: 'another' },
    { userId: 'another' }, { absoluteExpiry: new Date(0).toISOString() },
    { deviceFingerprint: { ...device, authProvider: 'password' } },
    { deviceFingerprint: { ...device, microsoftMail: { ...identity, tenantId: randomUUID() } } },
    { deviceFingerprint: { ...device, microsoftMail: { ...identity, email: 'staff@other.example' } } }
  ];
  for (const change of blocked) {
    const request = { ...req, userSession: { ...session, ...change } };
    await assert.rejects(delivery.authorizeSurvey(request, orgId, profile.id, true), /Sign in/);
    assert.deepEqual((await delivery.surveySenderOptions(request, orgId)).profiles, []);
  }
  await assert.rejects(delivery.authorizeSurvey(req, orgId, profile.id, false), /immediate/);
  assert.equal((await delivery.surveySenderOptions(req, orgId)).profiles[0].email, identity.email);
});

test('queued survey authority survives storage, is scoped to one login and is rechecked at dispatch', async t => {
  const { req, session, credentials, user } = setup(t);
  const route = await delivery.authorizeSurvey(req, orgId, profile.id, true);
  const row = require('../MVC/models/emailOutboxModel').normalizeEmailOutboxRecord({
    ...route, orgId, to: 'student@example.com', text: 'Invitation', subject: 'Survey',
    meta: { source: 'post_training_survey', tokenId: 'link', surveyId: 'survey' }
  }, null, { strict: true });
  const send = t.mock.method(graph, 'send', async () => ({}));
  await delivery.sendQueued(row, credentials, { meta: {} });
  assert.equal(send.mock.calls[0].arguments[0].personal.objectId, session.deviceFingerprint.microsoftMail.objectId);
  for (const patch of [{ eventKey: 'AUTH_PASSWORD_RESET_CODE' }, { meta: { source: 'notification_center' } },
    { personalSend: { ...row.personalSend, expiresAt: 1 } }, { providerProfileId: 'other' }]) {
    await assert.rejects(delivery.sendQueued({ ...row, ...patch }, credentials, { meta: {} }));
  }
  user.organizations[0].memberStatus = 'inactive';
  await assert.rejects(delivery.sendQueued(row, credentials, { meta: {} }), /membership/);
  user.organizations[0].memberStatus = 'active';
  session.status = 'revoked';
  await assert.rejects(delivery.sendQueued(row, credentials, { meta: {} }), /Sign in/);
  assert.equal(send.mock.callCount(), 1);
});

test('Graph throttling reschedules the same queued row and never switches providers', async t => {
  setup(t);
  const row = { orgId, id: 'queue', to: 'student@example.com', status: 'queued' };
  t.mock.method(outbox, 'listDue', async () => [row]);
  t.mock.method(outbox, 'markSending', async () => row);
  const defer = t.mock.method(outbox, 'deferThrottled', async () => {});
  const fallback = t.mock.method(resend, 'sendEmail', async () => {});
  t.mock.method(graph, 'send', async () => { throw Object.assign(new Error('Throttled'), { retryAfterSeconds: 11 }); });
  assert.deepEqual(await dispatcher.dispatchDue(), { sent: 0, failed: 0, skipped: 1 });
  assert.deepEqual(defer.mock.calls[0].arguments.slice(0, 2), ['queue', 11]);
  assert.equal(defer.mock.calls[0].arguments[2].providerProfileId, profile.id);
  assert.equal(fallback.mock.callCount(), 0);
});

test('certificate transport sends to the correct mailbox and records acceptance, throttling and failures safely', async t => {
  try { execFileSync('openssl', ['version']); } catch { return t.skip('Requires OpenSSL'); }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'school-mail-'));
  const certificatePath = path.join(directory, 'test.crt');
  const privateKeyPath = path.join(directory, 'test.key');
  t.after(() => {
    for (const file of [certificatePath, privateKeyPath]) fs.rmSync(file, { force: true });
    fs.rmdirSync(directory);
  });
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '5',
    '-keyout', privateKeyPath, '-out', certificatePath, '-subj', '/CN=local-mail-test'], { stdio: 'ignore' });
  const { credentials, req, session } = setup(t, { certificatePath, privateKeyPath });
  assert.equal(graph.describe(orgId).warningDays, 7);
  t.mock.method(ConfidentialClientApplication.prototype, 'acquireTokenByClientCredential', async options => {
    assert.deepEqual(options.scopes, ['https://graph.microsoft.com/.default']);
    return { accessToken: 'synthetic-token' };
  });
  let status = 202;
  const request = t.mock.method(global, 'fetch', async () => new Response(null, { status, headers: { 'Retry-After': '17' } }));
  const history = t.mock.method(ledger, 'recordOutboundEmail', async () => {});
  const msg = { subject: 'Mail', to: ['a@example.com','b@example.com'], html: '<p>Hello</p>', meta: {} };
  await graph.testConnection(credentials);
  await delivery.sendService(credentials, msg);
  const [url, init] = request.mock.calls[0].arguments;
  assert.ok(url.endsWith('/users/' + encodeURIComponent(from) + '/sendMail'));
  const body = JSON.parse(init.body);
  assert.equal(body.saveToSentItems, true);
  assert.equal(body.message.toRecipients.length, 2);
  assert.equal(body.message.body.contentType, 'HTML');
  assert.equal(history.mock.calls[0].arguments[0].status, 'accepted');
  assert.ok(history.mock.calls[0].arguments[0].html || history.mock.calls[0].arguments[0].text);
  const route = await delivery.authorizeSurvey(req, orgId, profile.id, true);
  await delivery.sendQueued({ ...route, orgId, meta: { source: 'post_training_survey', surveyId: 's', tokenId: 't' } }, credentials, msg);
  assert.ok(request.mock.calls[1].arguments[0].endsWith('/users/' + session.deviceFingerprint.microsoftMail.objectId + '/sendMail'));
  const managed = graph.resolveProfile({ ...profile, mailSettings: {
    clientId: credentials.clientId, tenantId: credentials.tenantId, certificateId: 'legacy',
    mailboxes: [{ email: from, active: true }], saveToSentItems: false, logDelivery: false
  } });
  const count = history.mock.callCount();
  await delivery.sendService(managed, msg);
  assert.equal(JSON.parse(request.mock.calls.at(-1).arguments[1].body).saveToSentItems, false);
  assert.equal(history.mock.callCount(), count);
  assert.equal((await graph.inspectCertificate(orgId, 'legacy')).warningDays, 7);
  assert.deepEqual(graph.certificateOptions(orgId).find(item => item.id === 'legacy'), { id: 'legacy' });
  status = 429;
  await assert.rejects(delivery.sendService(credentials, msg), { retryAfterSeconds: 17 });
  status = 403;
  await assert.rejects(delivery.sendService(credentials, msg), /HTTP 403/);
  assert.equal(history.mock.calls.at(-1).arguments[0].status, 'failed');
  assert.doesNotMatch(JSON.stringify(history.mock.calls.map(call => call.arguments)), /synthetic-token|PRIVATE KEY/);
});
