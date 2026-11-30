'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  assignmentOverlapsScheduleRange,
  collectAssignmentScheduleDates
} = require('../MVC/services/school/schedulePersonPrefetchService');

test('assignmentOverlapsScheduleRange includes active target row session dates', () => {
  const assignment = {
    sessionDate: '2026-01-01',
    dueDate: '2026-01-01',
    targetRows: [
      {
        status: 'active',
        sessionDate: '2026-11-28',
        reportStartDate: '2026-11-28',
        reportDueDate: '2026-12-01'
      }
    ]
  };
  assert.deepEqual(collectAssignmentScheduleDates(assignment), [
    '2026-01-01',
    '2026-11-28',
    '2026-12-01'
  ]);
  assert.equal(assignmentOverlapsScheduleRange(assignment, '2026-11-26', '2026-12-06'), true);
  assert.equal(assignmentOverlapsScheduleRange(assignment, '2026-10-01', '2026-10-15'), false);
});