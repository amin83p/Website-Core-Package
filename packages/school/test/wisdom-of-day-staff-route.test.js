'use strict';

const path = require('path');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const manifestPath = path.join(ROOT, 'packages', 'school', 'package.manifest.json');
const schoolMainPath = path.join(ROOT, 'packages', 'school', 'MVC', 'routes', 'schoolMainRoute.js');

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const mainSource = fs.readFileSync(schoolMainPath, 'utf8');

const wisdomManifestRoute = (manifest.routes || []).find(
  (row) => String(row.router || '').includes('wisdomOfDayRoutes')
);
assert.ok(wisdomManifestRoute, 'package.manifest should declare wisdomOfDayRoutes');
assert.equal(wisdomManifestRoute.path, '/school/wisdom-of-day');
assert.match(mainSource, /wisdom-of-day.*wisdomOfDayRoutes/);

const packageManifestService = require(path.join(ROOT, 'MVC/services/packageManifestService'));
assert.doesNotThrow(() => packageManifestService.validatePackageManifest(manifest));

require(path.join(ROOT, 'packages', 'school', 'MVC', 'routes', 'wisdomOfDayRoutes'));

const pkgCss = path.join(ROOT, 'packages', 'school', 'public', 'styles', 'wisdomOfDayDisplayScheduleCalendar.css');
const servedCss = path.join(ROOT, 'public', 'styles', 'wisdomOfDayDisplayScheduleCalendar.css');
const modalPartial = fs.readFileSync(
  path.join(ROOT, 'packages', 'school', 'MVC', 'views', 'school', 'wisdomOfDay', 'partials', 'displayScheduleModal.ejs'),
  'utf8'
);
assert.match(modalPartial, /wisdomOfDayDisplayScheduleCalendar\.css/);
assert.match(modalPartial, /include\('partials\/modal_GenericPicker'/);
assert.ok(fs.existsSync(pkgCss), 'package wisdom display schedule CSS should exist');
assert.ok(fs.existsSync(servedCss), 'root public wisdom display schedule CSS should exist');
assert.match(fs.readFileSync(pkgCss, 'utf8'), /#wisdomOfDayDisplayScheduleModal/);
assert.match(fs.readFileSync(pkgCss, 'utf8'), /wotd-schedule-modal-dialog/);

console.log('wisdom-of-day-staff-route.test.js: ok');
