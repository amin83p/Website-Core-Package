'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const workSessionScheduleConflictService = require('../MVC/services/school/workSessionScheduleConflictService');

test('scheduleFieldsChanged detects date and time updates', () => {
  const prior = { date: '2026-03-10', startTime: '09:00', endTime: '10:00' };
  assert.equal(workSessionScheduleConflictService.scheduleFieldsChanged(prior, prior), false);
  assert.equal(
    workSessionScheduleConflictService.scheduleFieldsChanged(prior, { ...prior, date: '2026-03-11' }),
    true
  );
  assert.equal(
    workSessionScheduleConflictService.scheduleFieldsChanged(prior, { ...prior, startTime: '09:30' }),
    true
  );
});

test('assertNoAssigneeScheduleConflicts skips check when schedule unchanged', async () => {
  const priorEntry = { date: '2026-03-10', startTime: '09:00', endTime: '10:00', status: 'posted' };
  const result = await workSessionScheduleConflictService.assertNoAssigneeScheduleConflicts({
    orgId: 'ORG_1',
    activityId: 'ACT_1',
    entryId: 'ENT_1',
    date: '2026-03-10',
    startTime: '09:00',
    endTime: '10:00',
    assignees: [{ personId: 'P1' }],
    priorEntry,
    status: 'posted',
    reqUser: { id: 'U1', activeOrgId: 'ORG_1' }
  });
  assert.deepEqual(result, { conflicts: [] });
});

test('assertNoAssigneeScheduleConflicts throws SESSION_METADATA_CONFLICTS when overlaps exist', async () => {
  const scheduleControllerPath = require.resolve('../MVC/controllers/school/scheduleController');
  const original = require(scheduleControllerPath);
  const mockBuild = async () => ({
    events: [{
      date: '2026-03-11',
      start: '09:00',
      end: '10:00',
      title: 'Math 101',
      className: 'Math 101'
    }]
  });
  require.cache[scheduleControllerPath].exports = {
    ...original,
    buildEventsForPersonAndRange: mockBuild
  };

  try {
    await assert.rejects(
      () => workSessionScheduleConflictService.assertNoAssigneeScheduleConflicts({
        orgId: 'ORG_1',
        activityId: 'ACT_1',
        entryId: 'ENT_1',
        date: '2026-03-11',
        startTime: '09:00',
        endTime: '10:00',
        assignees: [{ personId: 'P1', startTime: '09:00', endTime: '10:00' }],
        priorEntry: { date: '2026-03-10', startTime: '09:00', endTime: '10:00', status: 'posted' },
        status: 'posted',
        reqUser: { id: 'U1', activeOrgId: 'ORG_1' }
      }),
      (error) => {
        assert.equal(error.code, 'SESSION_METADATA_CONFLICTS');
        assert.ok(Array.isArray(error.data?.conflicts));
        assert.ok(error.data.conflicts.length >= 1);
        return true;
      }
    );
  } finally {
    require.cache[scheduleControllerPath].exports = original;
  }
});

test('schedule checks bound concurrency and share only request-local caches', async (t) => {
  const controller = require('../MVC/controllers/school/scheduleController');
  const persons = require('../MVC/services/school/schoolPersonAccessService');
  const indexes = require('../MVC/services/school/schedulePersonIndexCacheService');
  const statuses = require('../MVC/services/school/sessionStatusPolicyService');
  t.mock.method(persons, 'buildPersonByIdMap', async () => new Map());
  t.mock.method(indexes, 'ensureScheduleIndexCache', async () => ({}));
  t.mock.method(statuses, 'getStatusMap', async () => new Map());
  let active = 0;
  let peak = 0;
  const contexts = new Set();
  const maps = new Set();
  t.mock.method(controller, 'buildEventsForPersonAndRange', async ({ accessContext, statusMap }) => {
    contexts.add(accessContext);
    maps.add(statusMap);
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setImmediate(resolve));
    active -= 1;
    return { events: [] };
  });
  for (let i = 0; i < 2; i += 1) {
    await workSessionScheduleConflictService.detectWorkSessionAssigneeScheduleConflicts({
      orgId: 'A', date: '2026-03-11', startTime: '09:00', endTime: '10:00',
      assignees: Array.from({ length: 8 }, (_, j) => ({ personId: 'P' + j, paidHours: 1 }))
    });
  }
  assert.equal(peak, 3);
  assert.equal(contexts.size, 2);
  assert.equal(maps.size, 2);
});
