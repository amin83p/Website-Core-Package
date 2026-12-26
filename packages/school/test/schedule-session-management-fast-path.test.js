'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8');
}

function extractFunctionSource(source, name) {
  const fnPattern = new RegExp(`async function ${name}\\s*\\(`);
  const fnMatch = fnPattern.exec(source);
  assert.ok(fnMatch, `missing function ${name}`);
  const start = fnMatch.index;
  const headerEnd = Math.min(source.length, start + 20000);
  const header = source.slice(start, headerEnd);
  const bodyOpenRel = header.search(/\)\s*\{/);
  assert.ok(bodyOpenRel >= 0, `missing body for ${name}`);
  const bodyOpen = start + bodyOpenRel + header.slice(bodyOpenRel).indexOf('{');
  let depth = 0;
  for (let i = bodyOpen; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`could not parse ${name}`);
}

test('sessionManagementOnly uses fast path without department or person-name label enrichment', () => {
  const controller = read('MVC/controllers/school/scheduleController.js');
  const buildFn = extractFunctionSource(controller, 'buildEventsForPersonAndRange');
  assert.match(buildFn, /sessionManagementFastPath/);
  assert.match(buildFn, /if \(!sessionManagementFastPath && !versionOnly\) \{[\s\S]*fetchAllData\('departments'/);
  assert.match(buildFn, /if \(!sessionManagementFastPath && !versionOnly\) \{[\s\S]*buildSchedulePersonNameById/);
  assert.match(buildFn, /sessionManagementFastPath: true/);
});

test('session management fast path emits minimal class_session stubs with roles', () => {
  const controller = read('MVC/controllers/school/scheduleController.js');
  const buildFn = extractFunctionSource(controller, 'buildEventsForPersonAndRange');
  assert.match(buildFn, /if \(sessionManagementFastPath\) \{[\s\S]*eventType: 'class_session'/);
  assert.match(buildFn, /roleLabel: roles\.join/);
});

test('master schedule viewer does not reference unused session management policy API constant', () => {
  const viewer = read('public/scripts/masterScheduleViewer.js');
  assert.doesNotMatch(viewer, /SCHEDULE_SESSION_MANAGEMENT_POLICY_API/);
  assert.match(viewer, /SCHEDULE_PERSON_SESSION_MANAGEMENT_API/);
});