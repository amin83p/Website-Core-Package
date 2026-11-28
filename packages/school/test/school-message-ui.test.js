'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..', '..');

function loadSchoolMessageUi() {
  const code = fs.readFileSync(path.join(repoRoot, 'public', 'scripts', 'schoolMessageUi.js'), 'utf8');
  const sandbox = { window: {}, global: {} };
  sandbox.global = sandbox.window;
  vm.runInContext(code, vm.createContext(sandbox));
  return sandbox.window.SchoolMessageUi;
}

test('resolveMessageBody escapes plain text', () => {
  const ui = loadSchoolMessageUi();
  const out = ui.resolveMessageBody('Hello & world', {});
  assert.equal(out, 'Hello &amp; world');
  assert.doesNotMatch(out, /<p/i);
});

test('resolveMessageBody renders safe HTML when tags are present', () => {
  const ui = loadSchoolMessageUi();
  const message = 'Done.<p class="small text-muted mb-0 mt-2">Ledger note.</p>';
  const out = ui.resolveMessageBody(message, {});
  assert.match(out, /<p class="small/);
  assert.doesNotMatch(out, /&lt;p/);
});

test('resolveMessageBody decodes entity-encoded safe tags', () => {
  const ui = loadSchoolMessageUi();
  const message = 'Line one&lt;br&gt;Line two';
  const out = ui.resolveMessageBody(message, {});
  assert.match(out, /<br>/i);
  assert.doesNotMatch(out, /&lt;br/);
});

test('resolveMessageBody html:false forces escape even with tags', () => {
  const ui = loadSchoolMessageUi();
  const out = ui.resolveMessageBody('<p>hidden</p>', { html: false });
  assert.match(out, /&lt;p&gt;/);
});

test('message modal partial resolves body before innerHTML', () => {
  const modal = fs.readFileSync(path.join(repoRoot, 'MVC', 'views', 'partials', 'modal.ejs'), 'utf8');
  assert.match(modal, /resolveMessageModalBodyForDisplay/);
  assert.match(modal, /bodyEl\.innerHTML = resolveMessageModalBodyForDisplay/);
  assert.match(modal, /html = undefined/);
});