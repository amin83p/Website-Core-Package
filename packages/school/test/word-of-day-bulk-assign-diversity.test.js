'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const wordOfDayModel = require('../MVC/models/school/wordOfDayModel');
const {
  sortApprovedByDisplayCount,
  buildScheduleEntryUseByYear,
  pickFromPoolForDate,
  filterPoolForYear,
  removeFromPool
} = require('../MVC/services/school/wordOfDayDisplayScheduleService');

const rows = [
  { id: 'a', word: 'Alpha', display: { displayCount: 0 }, audit: { createDateTime: '2026-01-02' } },
  { id: 'b', word: 'Beta', display: { displayCount: 0 }, audit: { createDateTime: '2026-01-01' } },
  { id: 'c', word: 'Gamma', display: { displayCount: 1 }, audit: { createDateTime: '2026-01-03' } }
];

test('sortApprovedByDisplayCount orders by display count then create date', () => {
  const sorted = sortApprovedByDisplayCount(rows);
  assert.deepEqual(sorted.map((r) => r.id), ['b', 'a', 'c']);
});

test('sequential picks deplete pool without repeating entryIds', () => {
  const remainingPool = rows.map((r) => ({ ...r }));
  const scheduleUseByYear = new Map();
  const batchYearUsed = new Map();
  const picks = [];
  for (let day = 1; day <= 3; day += 1) {
    const dateKey = `2026-06-${String(day).padStart(2, '0')}`;
    const pick = pickFromPoolForDate({ remainingPool, dateKey, scheduleUseByYear, batchYearUsed });
    assert.ok(pick?.picked?.id);
    picks.push(pick.picked.id);
    removeFromPool(remainingPool, pick.picked.id);
    const year = dateKey.slice(0, 4);
    if (!batchYearUsed.has(year)) batchYearUsed.set(year, new Set());
    batchYearUsed.get(year).add(pick.picked.id);
  }
  assert.equal(new Set(picks).size, 3);
  assert.equal(remainingPool.length, 0);
});

test('occasion word is removed from pool for a second matching day', () => {
  const occasion = {
    id: 'occ',
    word: 'Festive',
    display: { displayCount: 0 },
    displaySuggestion: { startDate: '2026-03-10', endDate: '2026-03-12', reviewerCleared: false }
  };
  const remainingPool = [occasion, ...rows.map((r) => ({ ...r }))];
  const scheduleUseByYear = new Map();
  const batchYearUsed = new Map();
  const first = pickFromPoolForDate({
    remainingPool,
    dateKey: '2026-03-10',
    scheduleUseByYear,
    batchYearUsed
  });
  assert.equal(first?.picked?.id, 'occ');
  assert.equal(first?.source, 'occasion');
  removeFromPool(remainingPool, 'occ');
  mark('2026-03-10', 'occ', batchYearUsed);
  const second = pickFromPoolForDate({
    remainingPool,
    dateKey: '2026-03-11',
    scheduleUseByYear,
    batchYearUsed
  });
  assert.notEqual(second?.picked?.id, 'occ');
});

function mark(dateKey, entryId, batchYearUsed) {
  const year = dateKey.slice(0, 4);
  if (!batchYearUsed.has(year)) batchYearUsed.set(year, new Set());
  batchYearUsed.get(year).add(entryId);
}

test('buildScheduleEntryUseByYear blocks re-use in same year', () => {
  const byDate = {
    '2026-05-01': { entryId: 'a' },
    '2026-08-01': { entryId: 'b' }
  };
  const map = buildScheduleEntryUseByYear(byDate);
  const available = filterPoolForYear(rows, '2026-05-15', map, new Map());
  assert.ok(!available.some((r) => r.id === 'a'));
  assert.ok(!available.some((r) => r.id === 'b'));
  assert.ok(available.some((r) => r.id === 'c'));
});

test('more days than pool yields empty available after depletion', () => {
  const remainingPool = rows.slice(0, 2).map((r) => ({ ...r }));
  const scheduleUseByYear = new Map();
  const batchYearUsed = new Map();
  removeFromPool(remainingPool, 'a');
  removeFromPool(remainingPool, 'b');
  const pick = pickFromPoolForDate({
    remainingPool,
    dateKey: '2026-07-03',
    scheduleUseByYear,
    batchYearUsed
  });
  assert.equal(pick, null);
});

test('sanitized entry display stats track distinct displayedOnDateKeys', () => {
  const first = wordOfDayModel.sanitizeWordOfDayInput({
    orgId: 'org-1',
    word: 'Test',
    meaning: 'meaning',
    difficulty: 'easy',
    display: { displayedOnDateKeys: ['2026-03-01'], displayCount: 1 }
  });
  assert.equal(first.display.displayCount, 1);
  assert.deepEqual(first.display.displayedOnDateKeys, ['2026-03-01']);
  const second = wordOfDayModel.sanitizeWordOfDayInput({
    orgId: 'org-1',
    word: 'Test2',
    meaning: 'meaning',
    difficulty: 'easy',
    display: { displayedOnDateKeys: ['2026-03-01', '2026-03-02'], displayCount: 2 }
  });
  assert.equal(second.display.displayCount, 2);
});