'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const admin = require('../MVC/services/mailAdministrationService');
const profiles = require('../MVC/services/emailProviderProfileService');
const graph = require('../MVC/services/microsoftMailService');
const controller = require('../MVC/controllers/emailProviderProfileController');
const model = require('../MVC/models/emailProviderProfileModel');
const repo = require('../MVC/repositories/emailProviderProfileRepository');
const organizations = require('../MVC/repositories/organizationRepository');
const data = require('../MVC/services/dataService');
const root = { id: 'ROOT_002', isVirtualSuperAdmin: true, activeOrgId: 'A' };
const local = { id: 'LOCAL', activeOrgId: 'A', accessLevel: 10 };
const office = 'office@equilibrium.ab.ca';
const accounts = 'accounts@equilibrium.ab.ca';

function setup(t) {
  t.mock.method(organizations, 'list', async () => [{ id: 'A' }, { id: 'B' }]);
  t.mock.method(organizations, 'getById', async id => ({ id }));
  t.mock.method(repo, 'list', async () => []);
  t.mock.method(repo, 'getDefaultProfile', async () => null);
  t.mock.method(graph, 'describe', () => ({ serviceMailboxes: [] }));
  t.mock.method(graph, 'inspectCertificate', () => ({ error: 'Missing certificate.' }));
  t.mock.method(data, 'addData', async (_, row) => model.normalizeProfileRecord({ ...row, id: 'P' }, null, true));
  t.mock.method(require('../MVC/services/adminChekersService'), 'isOrgAdmin', () => true);
  const mailSettings = admin.formOptions(null, { orgId: 'A', root: true });
  mailSettings.mailboxes = [office, accounts].map(email => ({ email, active: true }));
  mailSettings.routes = { reset: accounts };
  return { orgId: 'B', label: 'School', provider: 'microsoft365', mailSettings,
    defaultFromEmail: office, isActive: false, isDefault: false };
}

function response() {
  return { locals: {}, status(code) { this.code = code; return this; },
    json(body) { this.body = body; return body; } };
}

test('both built-in admins follow the sidebar organization and ignore URL overrides', async t => {
  setup(t);
  for (const id of ['ROOT_001', 'ROOT_002']) {
    const req = { user: { ...root, id }, query: { mailOrgId: 'B' } };
    await admin.scope(req, response(), () => {});
    assert.equal(req.mailAdmin.root, true);
    assert.equal(req.mailUser.activeOrgId, 'A');
    assert.equal(req.user.activeOrgId, 'A');
    assert.equal(req.mailAdmin.orgId, 'A');
    assert.deepEqual(req.mailAdmin.choices, []);
    const stale = response();
    await admin.scope({ user: req.user, body: { expectedOrgId: 'B' } }, stale, assert.fail);
    assert.equal(stale.code, 403);
  }
  const missing = response();
  await admin.scope({ user: { ...root, activeOrgId: '' } }, missing, assert.fail);
  assert.equal(missing.code, 403);
  for (const req of [
    { user: local }, { user: { ...local, isVirtualSuperAdmin: true } },
    { user: root, userSession: { impersonatedByUserId: 'X' } }
  ]) {
    const res = response();
    await admin.scope({ ...req, body: { mailOrgId: 'B' } }, res, assert.fail);
    assert.equal(res.code, 403);
  }
});

test('Microsoft drafts persist mailbox settings without certificate files or private material', async t => {
  const draft = setup(t);
  draft.mailSettings.privateKeyPath = 'ignore';
  const row = await profiles.createProfile(draft, root);
  assert.equal(row.orgId, 'A');
  assert.equal(row.mailSettings.routes.reset, accounts);
  assert.equal(row.configurationHistory[0].actor, root.id);
  assert.equal(row.mailSettings.privateKeyPath, undefined);
  assert.equal(row.mailSettings.certificate, null);
  assert.equal(row.apiKeyEncrypted, '');
  await assert.rejects(profiles.createProfile({ ...draft, isActive: true }, root), /certificate/);
  await assert.rejects(profiles.createProfile(draft, local), /SuperAdmins/);
  await assert.rejects(profiles.createProfile({ ...draft, defaultFromEmail: 'staff@equilibrium.ab.ca' }, root), /active default/);
  draft.mailSettings.mailboxes[1].active = false;
  await assert.rejects(profiles.createProfile(draft, root), /route/);
});

test('delegation cannot change credentials, permissions, activation, domains or mailbox registration', async t => {
  const draft = setup(t);
  const previous = await profiles.createProfile(draft, root);
  t.mock.method(data, 'getDataById', async () => previous);
  t.mock.method(data, 'updateData', async (_, id, row) => row);
  const changes = { ...draft, label: 'Changed', isActive: true, defaultFromEmail: accounts,
    mailSettings: { clientId: 'bad', allowOrgTests: true, mailboxes: [], routes: { notifications: accounts } } };
  await assert.rejects(profiles.updateProfile('P', changes, local), /SuperAdmins/);
  previous.mailSettings.allowOrgRouting = true;
  const updated = await profiles.updateProfile('P', changes, local);
  assert.equal(updated.label, previous.label);
  assert.equal(updated.defaultFromEmail, office);
  assert.equal(updated.isActive, false);
  assert.equal(updated.mailSettings.clientId, previous.mailSettings.clientId);
  assert.equal(updated.mailSettings.allowOrgTests, false);
  assert.equal(updated.mailSettings.mailboxes.length, 2);
  assert.deepEqual(updated.mailSettings.routes, { notifications: accounts });
  assert.equal(updated.configurationHistory.length, 2);
  assert.equal(await profiles.getProfileById('P', { ...root, activeOrgId: 'B' }), null);
  await assert.rejects(profiles.deleteProfile('P', local), /SuperAdmins/);
});

test('delivery uses category, default and explicit shared profile rules and rejects inactive senders', async t => {
  const row = await profiles.createProfile(setup(t), root);
  row.isActive = true;
  row.isDefault = true;
  row.allowPersonal = true;
  repo.list.mock.mockImplementation(async () => [row]);
  t.mock.method(repo, 'getById', async () => row);
  const resolve = (orgId, eventKey, id = '') => profiles.resolveProviderCredentials(orgId, id, { eventKey });
  assert.equal((await resolve('A','AUTH_PASSWORD_RESET_CODE')).fromEmail, accounts);
  repo.getDefaultProfile.mock.mockImplementation(async () => row);
  assert.equal((await resolve('A','CONTACT_NOTIFICATION')).fromEmail, office);
  repo.getDefaultProfile.mock.mockImplementation(async () => null);
  row.orgId = 'SYSTEM';
  row.mailSettings.sharedOrgIds = ['B'];
  await assert.rejects(resolve('A','CONTACT_NOTIFICATION','P'), /belong/);
  await assert.rejects(resolve('A','CONTACT_NOTIFICATION'), /No default/);
  const shared = await resolve('B','AUTH_PASSWORD_RESET_CODE');
  assert.equal(shared.orgId, 'B');
  assert.equal(shared.connectionOrgId, 'SYSTEM');
  assert.equal(shared.allowPersonal, false);
  assert.equal(shared.fromEmail, accounts);
  row.mailSettings.mailboxes[1].active = false;
  await assert.rejects(resolve('B','AUTH_PASSWORD_RESET_CODE'), /inactive/);
  row.mailSettings.allowAutomated = false;
  await assert.rejects(resolve('B','CONTACT_NOTIFICATION'), /disabled/);
});

test('test deliveries require approval and only use saved active addresses as both sender and recipient', async t => {
  const row = await profiles.createProfile(setup(t), root);
  row.isActive = true;
  t.mock.method(data, 'getDataById', async () => row);
  t.mock.method(repo, 'getById', async () => row);
  const send = t.mock.method(graph, 'send', async () => ({}));
  const req = { user: local, mailAdmin: { root: false }, params: { id: row.id },
    body: { test: 'mail', mailbox: accounts, to: 'external@example.org' } };
  assert.equal((await controller.testProvider(req, response())).status, 'error');
  row.mailSettings.allowOrgTests = true;
  assert.equal((await controller.testProvider(req, response())).status, 'success');
  req.body.mailbox = 'external@example.org';
  assert.equal((await controller.testProvider(req, response())).status, 'error');
  assert.equal(send.mock.callCount(), 1);
  const message = send.mock.calls[0].arguments[0];
  assert.equal(message.from, accounts);
  assert.equal(message.to, accounts);
});

test('Resend service addresses survive a JSON save, key-preserving edit and reload', async t => {
  const files = require('node:fs').promises;
  let storage = '[]';
  t.mock.method(files, 'readFile', async file => {
    assert.ok(file.endsWith('emailProviderProfiles.json'));
    return storage;
  });
  t.mock.method(files, 'writeFile', async (file, content) => {
    assert.ok(file.endsWith('emailProviderProfiles.json'));
    storage = content;
  });
  const options = { backendMode: 'json' };
  const draft = { label: 'Resend', orgId: 'A', provider: 'resend', isActive: true, isDefault: true,
    apiKey: 'test-only-resend-key', defaultFromEmail: office };
  const settings = { domains: ['equilibrium.ab.ca'], mailboxes: [{ email: office }, { email: accounts }] };
  await admin.configure(draft, { mailSettings: settings }, root);
  const row = await repo.create(draft, options);
  assert.equal(row.apiKeyEncrypted, undefined);
  assert.equal(storage.includes(draft.apiKey), false);
  assert.equal((await repo.getDefaultProfile('A',options)).defaultFromEmail, office);
  const change = { ...row, defaultFromEmail: accounts };
  await admin.configure(change, { mailSettings: settings }, root, row);
  await repo.update(row.id, change, options);
  const saved = await repo.getById(row.id, options);
  assert.equal(saved.defaultFromEmail, accounts);
  assert.deepEqual(saved.mailSettings.mailboxes.map(box => box.email), [office, accounts]);
  assert.equal(saved.configurationHistory.length, 2);
  assert.equal(await repo.getDecryptedApiKeyById(row.id, options), draft.apiKey);
});

test('provider credentials stay out of saved action payloads', () => {
  const { buildActionStatePayload } = require('../MVC/middleware/actionStateMiddleware')._test;
  const saved = buildActionStatePayload('POST', {
    apiKey: 'secret', label: 'Resend', mailSettings: { privateKey: 'sensitive', apiKeyEncrypted: 'encrypted' }
  });
  assert.deepEqual(saved, { label: 'Resend', mailSettings: {} });
});

test('template preview follows local routing, explicit providers and shared defaults', () => {
  const senders = profiles.templateSenders([
    { id: 'P', defaultFromEmail: office, routes: { reset: accounts } },
    { id: 'G', isDefault: true, source: 'system', defaultFromEmail: 'global@example.org' }
  ], [{ eventKey: 'AUTH_PASSWORD_RESET_CODE' }, { eventKey: 'CONTACT_NOTIFICATION' }]);
  assert.equal(senders.AUTH_PASSWORD_RESET_CODE[''], accounts);
  assert.equal(senders.CONTACT_NOTIFICATION[''], 'global@example.org');
  assert.equal(senders.CONTACT_NOTIFICATION.P, office);
});

test('provider tabs follow permissions and keep category rows inside a single form', async t => {
  const profile = { ...setup(t), id: 'P', configurationHistory: [{ actor: root.id, changes: ['label'] }] };
  for (const privileged of [true, false]) {
    const mailAdmin = { root: privileged, orgId: 'A', categories: admin.categories, choices: [] };
    const html = await require('ejs').renderFile('MVC/views/emailManagement/providerForm.ejs', {
      profile, mailAdmin, settings: admin.formOptions(profile, mailAdmin),
      activeOrgContext: { activeOrgLabel: 'School' }, actionStateId: 'test'
    });
    assert.equal((html.match(/<form /g) || []).length, 1);
    assert.equal((html.match(/data-route=/g) || []).length, Object.keys(admin.categories).length);
    assert.equal(html.includes('id="provider-history-tab"'), privileged);
    assert.equal(html.includes('id="provider-access-tab"'), privileged);
    assert.equal(html.includes('id="provider-connection-tab"'), privileged);
    for (const [, panel] of html.matchAll(/aria-controls="([^"]+)"/g)) {
      assert.ok(html.includes('id="' + panel + '" role="tabpanel"'));
    }
  }
});
