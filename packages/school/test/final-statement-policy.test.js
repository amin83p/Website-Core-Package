'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

test('school settings catalog and routes expose final-statement', () => {
  const catalog = fs.readFileSync(path.join(ROOT, 'MVC', 'config', 'schoolSettingsCatalog.js'), 'utf8');
  const routes = fs.readFileSync(path.join(ROOT, 'MVC', 'routes', 'schoolSettingsRoutes.js'), 'utf8');
  const settingsView = fs.readFileSync(path.join(ROOT, 'MVC', 'views', 'school', 'settings', 'index.ejs'), 'utf8');
  assert.match(catalog, /final-statement/);
  assert.match(routes, /\/final-statement/);
  assert.match(routes, /saveFinalStatementSettings/);
  assert.match(settingsView, /id="final-statement"/);
  assert.match(settingsView, /finalStatementSettingsForm/);
  assert.match(settingsView, /btnPickFinalStatementPrograms/);
  assert.match(settingsView, /schoolProgramPickerAssets/);
  assert.match(settingsView, /schoolProgramPickerScripts/);
  assert.match(settingsView, /multiselect: true/);
});