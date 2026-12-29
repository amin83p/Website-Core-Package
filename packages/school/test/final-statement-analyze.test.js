'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const policyService = require('../MVC/services/school/finalStatementPolicyService');
const analyzeService = require('../MVC/services/school/finalStatementAnalyzeService');

test('approvedProgramIdSet honors configured programs', () => {
  const set = policyService.approvedProgramIdSet({
    approvedPrograms: [{ programId: 'prog-1' }, { programId: 'prog-2' }]
  });
  assert.equal(set.size, 2);
  assert.ok(set.has('prog-1'));
});

test('parseEnrollmentPeriodIds accepts JSON array', () => {
  const ids = analyzeService.parseEnrollmentPeriodIds({
    enrollmentPeriodIdsJson: '["e1","e2"]'
  });
  assert.deepEqual(ids, ['e1', 'e2']);
});

test('pickLatestClbResultBlock prefers newest entry with result skills', () => {
  const block = analyzeService.pickLatestClbResultBlock({
    clbLevelHistory: [
      {
        id: 'old',
        recordedAt: '2026-01-01',
        result: { listening: '5' }
      },
      {
        id: 'new',
        recordedAt: '2026-06-01',
        result: { listening: '7', speaking: '6' }
      }
    ]
  });
  assert.equal(block.hasResult, true);
  assert.equal(block.listening, '7');
  assert.equal(block.speaking, '6');
});