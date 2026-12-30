'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const script = fs.readFileSync(require.resolve('../public/scripts/mailAdmin.js'), 'utf8');

function providerForm(responses, choice) {
  const requests = [], dialogs = [], events = {}, focused = [], redirects = [];
  const routes = ['reset', 'reports'].map(route => ({
    dataset: { route }, replaceChildren() {}, add() {}, closest: () => null, focus: () => focused.push(route)
  }));
  const fields = { provider: { value: 'microsoft365' }, label: { value: 'Microsoft' },
    actionStateId: { value: 'token' }, isDefault: { checked: true }, isActive: { checked: true } };
  const form = {
    dataset: { canChoose: 'true', canRoute: 'true', return: '/providers' }, action: '/providers/P',
    elements: { namedItem: name => fields[name] },
    querySelectorAll: selector => selector === '[data-route]' ? routes : [],
    querySelector: selector => selector === ':invalid' ? fields.label : null,
    addEventListener: (type, fn) => { events[type] = fn; }
  };
  const elements = { emailProviderProfileForm: form, mailRows: { children: [] },
    mailInitial: { textContent: JSON.stringify({ mailboxes: [], routes: { reset: 'default', reports: 'default' } }) } };
  const document = { getElementById: id => elements[id], querySelector: () => null };
  const window = {
    showMessageModal: async dialog => {
      dialogs.push(dialog);
      assert.equal(redirects.length, 0);
      return dialog.buttons?.[choice]?.text || 'closed';
    },
    location: { assign: url => redirects.push(url) }
  };
  async function fetch(url, init) {
    requests.push(JSON.parse(init.body));
    const data = responses.shift();
    return { ok: data.status === 'success', status: data.conflictingRoutes ? 409 : 200, json: async () => data };
  }
  vm.runInNewContext(script, { window, document, fetch, Option: class {} });
  return { requests, dialogs, focused, redirects, routes, fields, events,
    async save() {
      events.submit({ preventDefault() {} });
      await new Promise(resolve => setImmediate(resolve));
    }
  };
}

const conflict = { status: 'error', message: 'Another provider handles Password resets.', conflictingRoutes: ['reset'] };
test('the editable Microsoft path is used for both checks and the saved profile', async () => {
  const form = providerForm(Array(3).fill({ status: 'success', message: 'OK' }));
  const folder = '/data/mail/example.org';
  form.fields.certificateId = { value: folder };
  for (const test of ['certificate', 'connection']) {
    const target = { dataset: { test }, closest: selector => selector === '[data-test]' ? target : null };
    form.events.click({ target });
    await new Promise(resolve => setImmediate(resolve));
  }
  await form.save();
  assert.equal(form.requests[0].certificateId, folder);
  assert.equal(form.requests[1].certificateId, folder);
  assert.equal(form.requests[2].mailSettings.certificateId, folder);
});

test('the message modal can keep existing routes, retry only once and acknowledge success before navigation', async () => {
  const form = providerForm([conflict, { status: 'success', message: 'Saved' }], 1);
  await form.save();
  assert.deepEqual(form.dialogs.map(dialog => dialog.icon), ['warning', 'success']);
  assert.deepEqual(form.requests.map(body => body.mailSettings.routes), [
    { reset: 'default', reports: 'default' }, { reset: '', reports: 'default' }
  ]);
  assert.equal(form.requests[1].isDefault, true);
  assert.deepEqual(form.redirects, ['/providers']);
});

test('reviewing or dismissing a routing conflict leaves all selections untouched', async () => {
  for (const choice of [0, undefined]) {
    const form = providerForm([conflict], choice);
    await form.save();
    assert.equal(form.requests.length, 1);
    assert.deepEqual(form.routes.map(select => select.value), ['default', 'default']);
    assert.deepEqual(form.focused, choice === 0 ? ['reset'] : []);
    assert.deepEqual(form.redirects, []);
  }
});

test('native validation and certificate errors use the shared modal as plain text', async () => {
  const form = providerForm([{ status: 'error', message: 'Missing <key>' }]);
  let prevented = false;
  Object.assign(form.fields.label, { validationMessage: 'Required', closest: () => null, focus() {} });
  await form.events.invalid({ target: form.fields.label, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  const target = { dataset: { test: 'certificate' }, closest: selector => selector === '[data-test]' ? target : null };
  form.events.click({ target });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(form.dialogs.map(({ icon, message, html }) => [icon, message, html]),
    [['warning', 'Required', false], ['error', 'Missing <key>', false]]);
  assert.deepEqual(form.redirects, []);
});
