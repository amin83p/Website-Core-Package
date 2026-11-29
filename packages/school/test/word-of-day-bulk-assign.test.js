'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  applyAssignmentProposals,
  proposeAssignmentsForRange,
  dateInDisplaySuggestionRange
} = require('../MVC/services/school/wordOfDayDisplayScheduleService');
const { pickDailyEntryForDate } = require('../MVC/services/school/wordOfDayDisplayService');

test('applyAssignmentProposals returns empty applied for empty input', async () => {
  const result = await applyAssignmentProposals({
    orgId: 'org-test',
    assignments: [],
    auditUserId: 'user-1'
  });
  assert.deepEqual(result.applied, []);
  assert.deepEqual(result.failed, []);
  assert.equal(result.stats.applied, 0);
});

test('applyAssignmentProposals rejects more than 366 assignments', async () => {
  const assignments = Array.from({ length: 367 }, (_, i) => ({
    dateKey: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
    entryId: 'E1'
  }));
  await assert.rejects(
    () => applyAssignmentProposals({ orgId: 'org-test', assignments, auditUserId: 'u1' }),
    (err) => /366/.test(err.message)
  );
});

test('proposeAssignmentsForRange rejects invalid date range', async () => {
  await assert.rejects(
    () => proposeAssignmentsForRange({ orgId: 'org-test', from: 'bad', to: '2026-01-05' })
  );
});

test('pickDailyEntryForDate prefers occasion pool when date matches display suggestion', () => {
  const dateKey = '2026-03-12';
  const suggestion = {
    id: 'suggest-1',
    display: { displayCount: 5 },
    displaySuggestion: { startDate: '2026-03-10', endDate: '2026-03-15', reviewerCleared: false }
  };
  const otherLow = {
    id: 'other-low',
    display: { displayCount: 0 },
    displaySuggestion: { startDate: '2026-04-01', endDate: '2026-04-02', reviewerCleared: false }
  };
  const picked = pickDailyEntryForDate([otherLow, suggestion], '900000', dateKey);
  assert.equal(picked?.id, 'suggest-1');
  assert.equal(dateInDisplaySuggestionRange(dateKey, suggestion.displaySuggestion), true);
});