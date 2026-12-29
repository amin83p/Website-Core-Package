'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const policyService = require('../MVC/services/school/finalStatementPolicyService');
const analyzeService = require('../MVC/services/school/finalStatementAnalyzeService');
const analyzeSource = require('fs').readFileSync(
  require('path').join(__dirname, '../MVC/services/school/finalStatementAnalyzeService.js'),
  'utf8'
);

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

test('analyzeFinalStatement wires semiMonthlyPreview from mark rows', () => {
  assert.match(analyzeSource, /semiMonthlyPreview/);
  assert.match(analyzeSource, /finalStatementSemiMonthlyPreviewService/);
  assert.match(analyzeSource, /semiMonthlyAnchorDates/);
  assert.match(analyzeSource, /attendancePreview/);
  assert.match(analyzeSource, /computeOverallDateSpan\(/);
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

test('pickLatestClbResultBlock skips newer entries without results', () => {
  const block = analyzeService.pickLatestClbResultBlock({
    clbLevelHistory: [
      {
        id: 'new-no-result',
        recordedAt: '2027-01-01',
        current: { listening: '8' }
      },
      {
        id: 'older-result',
        recordedAt: '2026-03-01',
        resultRecordedAt: '2026-04-15',
        result: { listening: '6', speaking: '6', reading: '5', writing: '5' }
      }
    ]
  });
  assert.equal(block.hasResult, true);
  assert.equal(block.listening, '6');
  assert.equal(block.resultRecordedAt, '2026-04-15');
});

test('pickLatestClbResultBlock uses newest history row per skill when both are complete', () => {
  const block = analyzeService.pickLatestClbResultBlock({
    clbLevelHistory: [
      {
        id: 'recent-entry',
        recordedAt: '2027-01-01',
        resultRecordedAt: '2027-01-10',
        result: { listening: '8', speaking: '8', reading: '8', writing: '8' }
      },
      {
        id: 'earlier-entry',
        recordedAt: '2026-01-01',
        resultRecordedAt: '2027-06-01',
        result: { listening: '9', speaking: '9', reading: '9', writing: '9' }
      }
    ]
  });
  assert.equal(block.listening, '8');
  assert.equal(block.resultRecordedAt, '2027-01-10');
});

test('pickLatestClbResultBlock skips entry with dash placeholders and fills per skill', () => {
  const block = analyzeService.pickLatestClbResultBlock({
    clbLevelHistory: [
      {
        id: 'partial-dashes',
        recordedAt: '2027-02-01',
        resultRecordedAt: '2027-02-01',
        result: { listening: '8', speaking: '-', reading: '—', writing: '' }
      },
      {
        id: 'complete-older',
        recordedAt: '2026-05-01',
        resultRecordedAt: '2026-06-01',
        result: { listening: '7', speaking: '7', reading: '6', writing: '6' }
      }
    ]
  });
  assert.equal(block.hasResult, true);
  assert.equal(block.listening, '8');
  assert.equal(block.speaking, '7');
  assert.equal(block.reading, '6');
  assert.equal(block.writing, '6');
  assert.equal(block.resultRecordedAt, '2027-02-01');
});