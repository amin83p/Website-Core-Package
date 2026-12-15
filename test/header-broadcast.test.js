'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const headerBroadcastService = require('../MVC/services/headerBroadcastService');

test('resolveForClient is null when disabled or empty message', () => {
  assert.equal(headerBroadcastService.resolveForClient({ headerBroadcast: { enabled: false, message: 'Hi' } }), null);
  assert.equal(headerBroadcastService.resolveForClient({ headerBroadcast: { enabled: true, message: '' } }), null);
  assert.equal(headerBroadcastService.resolveForClient({}), null);
});

test('resolveForClient audience gating', () => {
  const app = {
    headerBroadcast: {
      enabled: true,
      message: 'Hello',
      audience: 'logged_in',
      severity: 'warning',
      useTypewriter: true,
      typewriterMsPerChar: 40
    }
  };
  assert.equal(headerBroadcastService.resolveForClient(app, { user: null }), null);
  const payload = headerBroadcastService.resolveForClient(app, { user: { id: '1' } });
  assert.ok(payload);
  assert.equal(payload.message, 'Hello');
  assert.equal(payload.severity, 'warning');
  assert.equal(payload.useTypewriter, true);
  assert.equal(payload.typewriterMsPerChar, 40);

  const allAudience = headerBroadcastService.resolveForClient(
    { headerBroadcast: { ...app.headerBroadcast, audience: 'all' } },
    { user: null }
  );
  assert.equal(allAudience.message, 'Hello');
});

test('sanitizePlainMessage strips HTML, preserves line breaks, and clamps length', () => {
  assert.equal(headerBroadcastService.sanitizePlainMessage('<b>Hi</b>'), 'Hi');
  assert.equal(headerBroadcastService.sanitizePlainMessage('Line one\nLine two'), 'Line one\nLine two');
  const long = 'a'.repeat(600);
  assert.equal(headerBroadcastService.sanitizePlainMessage(long).length, headerBroadcastService.MESSAGE_MAX_LENGTH);
});

test('normalizeFromForm reads checkbox presence fields', () => {
  const off = headerBroadcastService.normalizeFromForm({
    headerBroadcastEnabled_present: '1',
    headerBroadcastUseTypewriter_present: '1',
    headerBroadcastMessage: '  Notice  ',
    headerBroadcastAudience: 'all',
    headerBroadcastSeverity: 'critical',
    headerBroadcastTypewriterMsPerChar: '99'
  });
  assert.equal(off.enabled, false);
  assert.equal(off.message, 'Notice');
  assert.equal(off.audience, 'all');
  assert.equal(off.severity, 'critical');
  assert.equal(off.useTypewriter, false);
  assert.equal(off.typewriterMsPerChar, 80);

  const on = headerBroadcastService.normalizeFromForm({
    headerBroadcastEnabled_present: '1',
    headerBroadcastEnabled: 'true',
    headerBroadcastUseTypewriter_present: '1',
    headerBroadcastUseTypewriter: 'true',
    headerBroadcastMessage: 'Go',
    headerBroadcastAudience: 'logged_in',
    headerBroadcastSeverity: 'info',
    headerBroadcastTypewriterMsPerChar: '10'
  });
  assert.equal(on.enabled, true);
  assert.equal(on.useTypewriter, true);
  assert.equal(on.typewriterMsPerChar, 25);
});

test('validatePolicyInput requires message when enabled', () => {
  assert.throws(
    () => headerBroadcastService.validatePolicyInput({ enabled: true, message: '' }),
    /message is required/i
  );
  const ok = headerBroadcastService.validatePolicyInput({ enabled: true, message: 'OK' });
  assert.equal(ok.message, 'OK');
});

test('wiring: header, app settings form, app.js, main.js', () => {
  const header = fs.readFileSync(path.resolve(__dirname, '../MVC/views/partials/header.ejs'), 'utf8');
  const appSettings = fs.readFileSync(path.resolve(__dirname, '../MVC/views/systemSettings/appSettings.ejs'), 'utf8');
  const appJs = fs.readFileSync(path.resolve(__dirname, '../app.js'), 'utf8');
  const mainJs = fs.readFileSync(path.resolve(__dirname, '../public/scripts/main.js'), 'utf8');
  const css = fs.readFileSync(path.resolve(__dirname, '../public/styles/main.css'), 'utf8');
  const controller = fs.readFileSync(
    path.resolve(__dirname, '../MVC/controllers/systemSettingsController.js'),
    'utf8'
  );

  assert.match(header, /header-broadcast/);
  assert.match(header, /data-header-broadcast-text/);
  assert.match(appSettings, /headerBroadcastEnabled_present/);
  assert.match(appSettings, /headerBroadcastMessage/);
  assert.match(appSettings, /headerBroadcastAudience/);
  assert.match(appJs, /headerBroadcastService/);
  assert.match(appJs, /res\.locals\.headerBroadcast/);
  assert.match(controller, /headerBroadcastService\.validatePolicyInput/);
  assert.match(mainJs, /initHeaderBroadcastDisplay/);
  assert.match(mainJs, /prefers-reduced-motion: reduce/);
  const headerBroadcastInitJs = fs.readFileSync(
    path.resolve(__dirname, '../public/scripts/headerBroadcastInit.js'),
    'utf8'
  );
  assert.match(headerBroadcastInitJs, /initHeaderBroadcastDisplay/);
  assert.match(header, /headerBroadcastInit\.js/);
  assert.match(header, /href="\/site-notice"/);
  assert.match(header, /header-broadcast-link/);
  const homeRoutes = fs.readFileSync(
    path.resolve(__dirname, '../MVC/routes/homeRoutes.js'),
    'utf8'
  );
  const noticeView = fs.readFileSync(
    path.resolve(__dirname, '../MVC/views/headerBroadcastNotice.ejs'),
    'utf8'
  );
  assert.match(homeRoutes, /\/site-notice/);
  assert.match(noticeView, /app-error-surface/);
  assert.match(header, /header-broadcast-viewport/);
  assert.match(header, /encodeURIComponent\(headerBroadcast\.message\)/);
  assert.match(css, /\.header-broadcast/);
});