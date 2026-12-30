'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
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

function mailVolume(t) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mail-volume-')));
  const env = { UPLOAD_MODE: 'local', MICROSOFT_MAIL_VOLUME_ROOT: directory, MICROSOFT_MAIL_CONNECTIONS: '[]', MICROSOFT_MAIL_CERTIFICATES: '[]' };
  for (const [key, value] of Object.entries(env)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
  }
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return name => {
    const folder = path.join(directory, name);
    fs.mkdirSync(folder, { recursive: true });
    return { certificatePath: path.join(folder, 'aminapp.crt'), privateKeyPath: path.join(folder, 'aminapp.key') };
  };
}

test('the folder picker preserves aliases and excludes unrelated and organization-restricted folders', async t => {
  const makeFolder = mailVolume(t);
  const first = makeFolder('aminapp');
  const second = makeFolder('school2');
  makeFolder('unrelated');
  fs.writeFileSync(first.certificatePath, 'placeholder');
  fs.writeFileSync(second.certificatePath, 'placeholder');
  process.env.MICROSOFT_MAIL_CERTIFICATES = JSON.stringify([{ id: 'school-v1', orgId: 'A', ...first }]);
  const mailAdmin = { root: true, orgId: 'A', categories: admin.categories, choices: [] };
  const settings = admin.formOptions(null, mailAdmin);
  assert.deepEqual(settings.certificates.map(item => item.id), ['default', 'school-v1', 'volume:school2']);
  const html = await require('ejs').renderFile('MVC/views/emailManagement/providerForm.ejs', {
    profile: null, mailAdmin, settings, activeOrgContext: { activeOrgLabel: 'School' }, actionStateId: 'test'
  });
  assert.match(html, /school-v1 — [^<]+\/aminapp</);
  assert.match(html, /<input type="text" name="certificateId" list="certificateLocations"/);
  assert.match(html, /<option value="[^"]+\/school2">/);
  assert.doesNotMatch(html, /unrelated/);
  assert.deepEqual(graph.certificateOptions('B').map(item => item.id), ['default', 'volume:school2']);
  assert.equal(graph.certificateIdForInput('A', path.dirname(first.certificatePath)), 'school-v1');
  assert.throws(() => graph.certificateIdForInput('B', path.dirname(first.certificatePath)), /unavailable/);
  const rootDir = process.env.MICROSOFT_MAIL_VOLUME_ROOT;
  for (const invalid of [rootDir, rootDir + '-other/mail', rootDir + '/other/../aminapp', 'domain/mail', 'volume:mail/../school']) {
    assert.throws(() => graph.certificateIdForInput('A', invalid), /Enter a certificate folder/);
  }
  for (const id of ['school-v1', 'volume:aminapp', 'volume:../aminapp', 'volume:..', first.certificatePath]) {
    assert.match((await graph.inspectCertificate('B', id)).error, /unavailable|Select a Microsoft/);
  }
  assert.match((await graph.inspectCertificate('A', 'volume:school2')).error, /aminapp.key.*not found/);
  assert.equal(admin.formOptions(null, { ...mailAdmin, root: false }).certificates, undefined);
});

test('new Microsoft profiles check a selected volume pair before save and reuse it for connection tests and delivery', async t => {
  try { execFileSync('openssl', ['version']); } catch { return t.skip('Requires OpenSSL'); }
  const makeFolder = mailVolume(t);
  const files = makeFolder('aminapp');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '5',
    '-keyout', files.privateKeyPath, '-out', files.certificatePath, '-subj', '/CN=mail-volume-test'], { stdio: 'ignore' });
  const draft = setup(t);
  graph.inspectCertificate.mock.restore();
  const mailAdmin = { root: true, orgId: 'A' };
  const { tenantId, clientId } = draft.mailSettings;
  const certificateId = 'volume:aminapp';
  if (!fs.existsSync('/etc/aminapp/aminapp.crt')) assert.equal(draft.mailSettings.certificateId, certificateId);
  const req = { user: root, mailAdmin, params: {}, body: { test: 'certificate', certificateId, tenantId, clientId } };
  const checked = await controller.testProvider(req, response());
  assert.equal(checked.status, 'success', checked.message);
  assert.match(checked.message, /Certificate and key match/);
  const auth = t.mock.method(require('@azure/msal-node').ConfidentialClientApplication.prototype,
    'acquireTokenByClientCredential', async () => ({ accessToken: 'synthetic' }));
  req.body.test = 'connection';
  assert.equal((await controller.testProvider(req, response())).status, 'success');
  draft.isActive = true;
  draft.mailSettings.certificateId = certificateId;
  const saved = await profiles.createProfile(draft, root);
  assert.equal(saved.mailSettings.certificateId, certificateId);
  assert.ok(checked.message.includes(saved.mailSettings.certificate.thumbprint));
  assert.equal(JSON.stringify(saved).includes('aminapp.key'), false);
  assert.equal(admin.formOptions(saved, mailAdmin).certificateId, certificateId);
  await graph.testConnection(graph.resolveProfile(saved));
  assert.equal(auth.mock.callCount(), 2);
  // This second domain has its own pair in a nested directory outside the suggestions.
  const nested = makeFolder('mail/second.example');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '5',
    '-keyout', nested.privateKeyPath, '-out', nested.certificatePath, '-subj', '/CN=second-mail-test'], { stdio: 'ignore' });
  const folder = path.dirname(nested.certificatePath).replaceAll('\\', '/');
  const secondId = 'volume:mail/second.example';
  assert.ok(!graph.certificateOptions('A').some(item => item.id === secondId));
  const secondReq = { ...req, body: { ...req.body, certificateId: folder + '/', test: 'certificate' } };
  const secondCheck = await controller.testProvider(secondReq, response());
  assert.equal(secondCheck.status, 'success', secondCheck.message);
  secondReq.body.test = 'connection';
  assert.equal((await controller.testProvider(secondReq, response())).status, 'success');
  const second = await profiles.createProfile({ ...draft, label: 'Second provider', defaultFromEmail: 'office@second.example',
    mailSettings: { ...draft.mailSettings, certificateId: folder, staffDomain: 'second.example', domains: ['second.example'],
      mailboxes: [{ email: 'office@second.example', active: true }], routes: {} } }, root);
  assert.equal(second.mailSettings.certificateId, secondId);
  assert.equal(admin.formOptions(second, mailAdmin).certificateInput, folder);
  assert.notEqual(saved.mailSettings.certificate.thumbprint, second.mailSettings.certificate.thumbprint);
  assert.ok(secondCheck.message.includes(second.mailSettings.certificate.thumbprint));
  await graph.testConnection(graph.resolveProfile(second));
  assert.equal(auth.mock.callCount(), 4);
  const alias = makeFolder('school');
  fs.copyFileSync(files.certificatePath, alias.certificatePath);
  fs.copyFileSync(files.privateKeyPath, alias.privateKeyPath);
  process.env.MICROSOFT_MAIL_CERTIFICATES = JSON.stringify([{ id: 'school-v1', orgId: 'A', ...alias }]);
  fs.unlinkSync(files.privateKeyPath);
  assert.match((await controller.testProvider(req, response())).message, /aminapp.key.*not found/);
  assert.equal(auth.mock.callCount(), 4);
  req.body.certificateId = 'school-v1';
  assert.equal((await controller.testProvider(req, response())).status, 'success');
  assert.equal(auth.mock.callCount(), 5);
});

test('Railway proxy checks a remote pair, tests authentication and validates activation through the signed gateway', async t => {
  try { execFileSync('openssl', ['version']); } catch { return t.skip('Requires OpenSSL'); }
  const express = require('express');
  const gateway = require('../MVC/routes/internal/fileGatewayRoutes');
  const files = mailVolume(t)('aminapp');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '5',
    '-keyout', files.privateKeyPath, '-out', files.certificatePath, '-subj', '/CN=gateway-test'], { stdio: 'ignore' });
  const mount = process.env.MICROSOFT_MAIL_VOLUME_ROOT;
  const draft = setup(t);
  graph.inspectCertificate.mock.restore();
  const auth = t.mock.method(require('@azure/msal-node').ConfidentialClientApplication.prototype,
    'acquireTokenByClientCredential', async () => ({ accessToken: 'never-return-this-token' }));
  const requests = [], results = [];
  const app = express();
  app.use(express.json());
  app.use('/internal/file-gateway', (req, res, next) => {
    // Only the gateway can see the temporary volume.
    process.env.MICROSOFT_MAIL_VOLUME_ROOT = mount;
    res.on('finish', () => { process.env.MICROSOFT_MAIL_VOLUME_ROOT = '/data'; });
    requests.push(req.body);
    const json = res.json.bind(res);
    res.json = body => { results.push(body); return json(body); };
    next();
  }, gateway);
  const server = await new Promise(resolve => {
    const http = app.listen(0, '127.0.0.1', () => resolve(http));
  });
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  for (const [key, value] of Object.entries({ RAILWAY_GATEWAY_BASE_URL: base, FILE_GATEWAY_SHARED_KEY: 'test-only-secret' })) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
  }
  process.env.UPLOAD_MODE = 'railway_proxy';
  process.env.MICROSOFT_MAIL_VOLUME_ROOT = '/data';
  const route = base + '/internal/file-gateway/microsoft-mail/validate';
  assert.equal((await fetch(route, { method: 'POST' })).status, 401);
  const mailAdmin = { root: true, orgId: 'A' };
  assert.equal(admin.formOptions(null, mailAdmin).railwayProxy, true);
  const { tenantId, clientId } = draft.mailSettings;
  const req = { user: root, mailAdmin, params: {}, body: { test: 'certificate', certificateId: '/data/aminapp', tenantId, clientId } };
  const checked = await controller.testProvider(req, response());
  assert.equal(checked.status, 'success', checked.message);
  assert.deepEqual(requests.at(-1), { orgId: 'A', certificateId: 'volume:aminapp', test: 'certificate' });
  assert.equal(auth.mock.callCount(), 0);
  req.body.test = 'connection';
  assert.equal((await controller.testProvider(req, response())).status, 'success');
  assert.equal(auth.mock.callCount(), 1);
  assert.equal(requests.at(-1).test, 'connection');
  draft.isActive = true;
  draft.mailSettings.certificateId = '/data/aminapp';
  const saved = await profiles.createProfile(draft, root);
  assert.equal(saved.mailSettings.certificateId, 'volume:aminapp');
  assert.ok(checked.message.includes(saved.mailSettings.certificate.thumbprint));
  assert.equal(requests.at(-1).test, 'certificate');
  assert.doesNotMatch(JSON.stringify(results), /PRIVATE KEY|privateKey|accessToken|never-return-this-token/);
  assert.match((await graph.inspectCertificate('A', 'volume:../aminapp')).error, /Select a Microsoft/);
  process.env.RAILWAY_GATEWAY_BASE_URL = base + '/outdated';
  const outdated = await graph.inspectCertificate('A', 'volume:aminapp');
  assert.match(outdated.error, /Railway Proxy.*HTTP 404.*folder was not checked.*Deploy the updated file gateway/);
  process.env.RAILWAY_GATEWAY_BASE_URL = base;
  // When no environment override is set, use the current App Defaults setting on every request.
  delete process.env.UPLOAD_MODE;
  let backend = 'railway_proxy';
  t.mock.method(require('../MVC/services/settingService'), 'getValue', (section, key) =>
    section === 'app' && key === 'uploadStorageBackend' ? backend : '');
  assert.equal((await graph.inspectCertificate('A', 'volume:aminapp')).thumbprint, saved.mailSettings.certificate.thumbprint);
  const count = requests.length;
  backend = 'local';
  process.env.MICROSOFT_MAIL_VOLUME_ROOT = mount;
  assert.equal((await graph.inspectCertificate('A', 'volume:aminapp')).thumbprint, saved.mailSettings.certificate.thumbprint);
  backend = 'azure_blob';
  assert.match((await graph.inspectCertificate('A', 'volume:aminapp')).error, /azure_blob.*cannot check/);
  assert.equal(requests.length, count);
  process.env.UPLOAD_MODE = 'railway_proxy';
  process.env.MICROSOFT_MAIL_VOLUME_ROOT = '/data';
  fs.unlinkSync(files.privateKeyPath);
  await assert.rejects(profiles.createProfile(draft, root), /aminapp.key.*not found/);
});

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

test('activating a default reports every conflicting category and can keep existing assignments on retry', async t => {
  const draft = setup(t);
  const saved = await profiles.createProfile(draft, root);
  graph.inspectCertificate.mock.mockImplementation(() => ({ thumbprint: 'test', expiresAt: '2030-01-01' }));
  const current = { id: 'old', orgId: 'A', label: 'Existing provider', isDefault: true, isActive: true,
    mailSettings: { routes: { reset: 'default', accounts: office } } };
  const unrelated = { orgId: 'B', label: 'Other school', isActive: true, mailSettings: { routes: { reports: 'default' } } };
  repo.list.mock.mockImplementation(async () => [current, unrelated, { ...unrelated, orgId: 'A', isActive: false },
    { ...unrelated, orgId: 'A', id: saved.id }]);
  t.mock.method(data, 'getDataById', async () => saved);
  const update = t.mock.method(data, 'updateData', async (_, id, row) => row);
  const req = { headers: { 'x-ajax-request': 'true' }, user: root, params: { id: saved.id },
    body: { ...draft, isActive: true, isDefault: true, mailSettings: { ...draft.mailSettings,
      routes: { reset: accounts, accounts: 'default', reports: office } } } };
  const res = response();
  const conflict = await controller.editProvider(req, res);
  assert.equal(res.code, 409);
  assert.match(conflict.message, /Existing provider.*Password resets.*Account verification/);
  assert.doesNotMatch(conflict.message, /Other school/);
  assert.deepEqual(conflict.conflictingRoutes, ['reset', 'accounts']);
  assert.equal(update.mock.callCount(), 0);
  for (const key of conflict.conflictingRoutes) req.body.mailSettings.routes[key] = '';
  assert.equal((await controller.editProvider(req, response())).status, 'success');
  assert.equal(update.mock.callCount(), 1);
  const updated = update.mock.calls[0].arguments[2];
  assert.equal(updated.isDefault, true);
  assert.equal(updated.isActive, true);
  assert.deepEqual(updated.mailSettings.routes, { reports: office });
  assert.deepEqual(current.mailSettings.routes, { reset: 'default', accounts: office });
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
    assert.doesNotMatch(html, /id="mailStatus"/);
    assert.equal((html.match(/data-route=/g) || []).length, Object.keys(admin.categories).length);
    assert.equal(html.includes('id="provider-history-tab"'), privileged);
    assert.equal(html.includes('id="provider-access-tab"'), privileged);
    assert.equal(html.includes('id="provider-connection-tab"'), privileged);
    for (const [, panel] of html.matchAll(/aria-controls="([^"]+)"/g)) {
      assert.ok(html.includes('id="' + panel + '" role="tabpanel"'));
    }
  }
});
