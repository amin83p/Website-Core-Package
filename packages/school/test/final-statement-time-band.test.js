'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const timeBand = require('../MVC/services/school/finalStatementTimeBandService');

test('classifyTimeBand detects evening, morning, afternoon, unknown', () => {
  assert.equal(timeBand.classifyTimeBand('EAL EVENING Group'), timeBand.TIME_BAND.EVENING);
  assert.equal(timeBand.classifyTimeBand('Roxane AM Class'), timeBand.TIME_BAND.MORNING);
  assert.equal(timeBand.classifyTimeBand('Literacy P.M.'), timeBand.TIME_BAND.AFTERNOON);
  assert.equal(timeBand.classifyTimeBand('One-on-one'), timeBand.TIME_BAND.UNKNOWN);
});

test('assertNonOverlappingPeriods rejects overlaps', () => {
  assert.throws(() => {
    timeBand.assertNonOverlappingPeriods([
      { id: 'a', startDate: '2026-01-01', endDate: '2026-03-01', classTitle: 'A' },
      { id: 'b', startDate: '2026-02-01', endDate: '2026-04-01', classTitle: 'B' }
    ]);
  }, /overlap/i);
});

test('summarizeBand spans earliest to latest and counts enrollments', () => {
  const summary = timeBand.summarizeBand(timeBand.TIME_BAND.MORNING, [
    { id: '1', classId: 'c1', startDate: '2026-06-01', endDate: '2026-08-01', classTitle: 'AM 1' },
    { id: '2', classId: 'c2', startDate: '2026-07-15', endDate: '2026-09-01', classTitle: 'AM 2' }
  ]);
  assert.equal(summary.enrollmentCount, 2);
  assert.equal(summary.startDate, '2026-06-01');
  assert.equal(summary.endDate, '2026-09-01');
  assert.deepEqual(summary.classIds.sort(), ['c1', 'c2']);
});