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
  const headerEnd = Math.min(source.length, start + 12000);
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

test('buildEventsForPersonAndRange uses person index views and scoped assignment prefetch', () => {
  const controller = read('MVC/controllers/school/scheduleController.js');
  const buildFn = extractFunctionSource(controller, 'buildEventsForPersonAndRange');
  assert.match(buildFn, /schedulePersonIndexCacheService/);
  assert.match(buildFn, /buildSchedulePersonIndexViews/);
  assert.match(buildFn, /schedulePersonPrefetchService\.listReportAssignmentsForPersonSchedule/);
  assert.match(buildFn, /reportAssignmentsScoped/);
  assert.match(buildFn, /enrichReportTemplateTitleMap/);
  assert.doesNotMatch(buildFn, /listReportTemplatesForScheduleBuild\(/);
  assert.doesNotMatch(buildFn, /fetchAllData\(\s*'classes',\s*\{\},\s*reqUser,\s*accessContext\)/);
});

test('scoped assignment helper queries classId__in', () => {
  const prefetch = read('MVC/services/school/schedulePersonPrefetchService.js');
  assert.match(prefetch, /classId__in/);
});

test('activities schedule events use scoped repository list', () => {
  const activity = read('MVC/services/school/activityService.js');
  const scheduleFn = extractFunctionSource(activity, 'getScheduleEventsForPerson');
  assert.match(scheduleFn, /schoolRepositories\.activities\.list/);
  assert.match(scheduleFn, /subjectPersonScope/);
  assert.doesNotMatch(scheduleFn, /listActivities\(\{ orgId, reqUser \}\)/);
});