'use strict';

const assert = require('assert');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '../../..');

const {
  normalizeBatchLines,
  parseLimitLinePayload
} = require(path.join(ROOT, 'packages/school/MVC/services/school/schoolAiUserUsageLimitDataService'));

const { pickApplicableLimits, limitAppliesToService } = require(path.join(ROOT, 'packages/school/MVC/services/school/schoolAiUsageLimitService'));

function testParseLimitLine() {
  const row = parseLimitLinePayload({
    appliesTo: 'school.word_of_day_autofill',
    maxTotalTokens: 1000,
    maxRequestCount: 0,
    isActive: true
  });
  assert.strictEqual(row.appliesTo, 'school.word_of_day_autofill');
  assert.strictEqual(row.maxTotalTokens, 1000);
}

function testNormalizeBatchDedupes() {
  const lines = normalizeBatchLines([
    { appliesTo: 'school.word_of_day_autofill', periodType: 'monthly', maxTotalTokens: 10, maxRequestCount: 0 },
    { appliesTo: 'school.word_of_day_autofill', periodType: 'monthly', maxTotalTokens: 20, maxRequestCount: 0 }
  ]);
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0].maxTotalTokens, 20);
}

function testNormalizeBatchAllowsSameServiceDifferentPeriod() {
  const lines = normalizeBatchLines([
    { appliesTo: 'school.word_of_day_autofill', periodType: 'weekly', maxTotalTokens: 10, maxRequestCount: 0 },
    { appliesTo: 'school.word_of_day_autofill', periodType: 'monthly', maxTotalTokens: 20, maxRequestCount: 0 }
  ]);
  assert.strictEqual(lines.length, 2);
}

function testAllServicesWinsInBatchPerPeriod() {
  const lines = normalizeBatchLines([
    { appliesTo: 'school.bimpr_goals_checker', periodType: 'monthly', maxTotalTokens: 50, maxRequestCount: 0 },
    { appliesTo: 'all_services', periodType: 'monthly', maxTotalTokens: 500, maxRequestCount: 5 },
    { appliesTo: 'school.word_of_day_autofill', periodType: 'weekly', maxTotalTokens: 30, maxRequestCount: 0 }
  ]);
  assert.strictEqual(lines.length, 2);
  const monthly = lines.find((row) => row.periodType === 'monthly');
  assert.strictEqual(monthly.appliesTo, 'all_services');
  assert.ok(lines.some((row) => row.periodType === 'weekly' && row.appliesTo === 'school.word_of_day_autofill'));
}

function testPickApplicableLimitsPrecedence() {
  const limits = [
    { periodType: 'monthly', appliesTo: 'all_services', maxTotalTokens: 100, maxRequestCount: 0 },
    { periodType: 'monthly', appliesTo: 'school.word_of_day_autofill', maxTotalTokens: 10, maxRequestCount: 0 },
    { periodType: 'weekly', appliesTo: 'school.word_of_day_autofill', maxTotalTokens: 5, maxRequestCount: 0 }
  ];
  const picked = pickApplicableLimits(limits, 'school.word_of_day_autofill');
  assert.strictEqual(picked.length, 2);
  const monthly = picked.filter((row) => row.periodType === 'monthly');
  assert.strictEqual(monthly.length, 1);
  assert.strictEqual(monthly[0].appliesTo, 'all_services');
  const weekly = picked.filter((row) => row.periodType === 'weekly');
  assert.strictEqual(weekly.length, 1);
  assert.strictEqual(weekly[0].appliesTo, 'school.word_of_day_autofill');
  assert.strictEqual(limitAppliesToService({ appliesTo: 'all_services' }, 'school.bimpr_goals_checker'), true);
}

function testStaticWiring() {
  const routes = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/routes/schoolAiAssistRoutes.js'), 'utf8');
  assert.match(routes, /token-usage\/limits\/user\/:userId/);
  assert.match(routes, /saveUserUsageLimits/);

  const controller = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/controllers/school/schoolAiAssistController.js'), 'utf8');
  assert.match(controller, /saveUserLimitsBatch/);
  assert.match(controller, /limitsJson/);
  assert.match(controller, /showManageUsageLimitsForUser/);

  const form = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/views/school/aiAssist/usageLimitForm.ejs'), 'utf8');
  assert.match(form, /schoolAiUsageLimitForm\.js/);
  assert.match(form, /limitsJson/);

  const list = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/views/school/aiAssist/usageLimitList.ejs'), 'utf8');
  assert.match(list, /Manage/);
  assert.match(list, /limits\/user\//);
}

function run() {
  testParseLimitLine();
  testNormalizeBatchDedupes();
  testNormalizeBatchAllowsSameServiceDifferentPeriod();
  testAllServicesWinsInBatchPerPeriod();
  testPickApplicableLimitsPrecedence();
  testStaticWiring();
  console.log('school-ai-user-usage-limits-batch.test.js: ok');
}

run();