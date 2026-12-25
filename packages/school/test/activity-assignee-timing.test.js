'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const activityAssigneeTimingService = require('../MVC/services/school/activityAssigneeTimingService');
const { backfillActivityDocument } = require('../../../scripts/school/migration/backfillActivityAssigneeTiming');

test('deriveAssigneeEndTime adds paid hours to start time', () => {
  assert.equal(
    activityAssigneeTimingService.deriveAssigneeEndTime('08:00', 6),
    '14:00'
  );
  assert.equal(
    activityAssigneeTimingService.deriveAssigneeEndTime('09:30', 1.5),
    '11:00'
  );
});

test('applyAssigneeTiming derives end from start and paid hours', () => {
  const result = activityAssigneeTimingService.applyAssigneeTiming(
    { personId: 'P1', paidHours: 4 },
    { startTime: '10:00', endTime: '18:00', durationHours: 8 },
    { startTime: '10:00', paidHours: 4 }
  );
  assert.equal(result.startTime, '10:00');
  assert.equal(result.endTime, '14:00');
  assert.equal(result.paidHours, 4);
});

test('applyAssigneeTiming preserves explicit endTime override', () => {
  const result = activityAssigneeTimingService.applyAssigneeTiming(
    { personId: 'P1', paidHours: 4, startTime: '10:00', endTime: '16:00' },
    { startTime: '10:00', endTime: '18:00', durationHours: 8 },
    { startTime: '10:00', endTime: '16:00', paidHours: 4 }
  );
  assert.equal(result.startTime, '10:00');
  assert.equal(result.endTime, '16:00');
  assert.equal(result.paidHours, 4);
});

test('applyAssigneeTiming preserves existing assignee endTime when override omitted', () => {
  const result = activityAssigneeTimingService.applyAssigneeTiming(
    { personId: 'P1', paidHours: 4, startTime: '10:00', endTime: '15:30' },
    { startTime: '10:00', endTime: '18:00', durationHours: 8 },
    { startTime: '10:00', paidHours: 4 }
  );
  assert.equal(result.endTime, '15:30');
});

test('assigneeTimingMatchesRule accepts custom start and end times', () => {
  const matches = activityAssigneeTimingService.assigneeTimingMatchesRule(
    { personId: 'P1', paidHours: 4, startTime: '10:00', endTime: '16:00' },
    { startTime: '10:00', endTime: '18:00', durationHours: 8 }
  );
  assert.equal(matches, true);
});

test('resolveAssigneeTiming falls back to entry times when assignee times missing', () => {
  const timing = activityAssigneeTimingService.resolveAssigneeTiming({
    assignee: { paidHours: 3 },
    entry: { startTime: '08:00', endTime: '17:00', durationHours: 9 }
  });
  assert.equal(timing.startTime, '08:00');
  assert.equal(timing.endTime, '17:00');
});

test('backfillAssigneeTiming uses entry start and paid hours', () => {
  const result = activityAssigneeTimingService.backfillAssigneeTiming(
    { personId: 'P1', paidHours: 5 },
    { startTime: '08:00', durationHours: 12 }
  );
  assert.equal(result.startTime, '08:00');
  assert.equal(result.endTime, '13:00');
});

test('shouldShiftAssigneeStartOnSessionChange only when start matches prior session', () => {
  assert.equal(activityAssigneeTimingService.shouldShiftAssigneeStartOnSessionChange({
    assignee: { startTime: '08:00' },
    priorSessionStartTime: '08:00',
    newSessionStartTime: '09:00'
  }), true);
  assert.equal(activityAssigneeTimingService.shouldShiftAssigneeStartOnSessionChange({
    assignee: { startTime: '10:00' },
    priorSessionStartTime: '08:00',
    newSessionStartTime: '09:00'
  }), false);
});

test('backfillActivityDocument updates assignees without timing', () => {
  const result = backfillActivityDocument({
    id: 'ACT-1',
    entries: [{
      entryId: 'ENTRY-1',
      startTime: '08:00',
      endTime: '19:00',
      durationHours: 11,
      assignees: [{ personId: 'P1', paidHours: 6 }]
    }]
  });
  assert.equal(result.changedAssignees, 1);
  assert.equal(result.activity.entries[0].assignees[0].startTime, '08:00');
  assert.equal(result.activity.entries[0].assignees[0].endTime, '14:00');
});

test('validateAssigneeWithinSessionWindow rejects assignee outside session bounds', () => {
  const ok = activityAssigneeTimingService.validateAssigneeWithinSessionWindow(
    '09:00',
    '17:00',
    '08:00',
    '18:00'
  );
  assert.equal(ok.valid, true);

  const earlyStart = activityAssigneeTimingService.validateAssigneeWithinSessionWindow(
    '07:00',
    '12:00',
    '08:00',
    '18:00'
  );
  assert.equal(earlyStart.valid, false);

  const lateEnd = activityAssigneeTimingService.validateAssigneeWithinSessionWindow(
    '09:00',
    '19:00',
    '08:00',
    '18:00'
  );
  assert.equal(lateEnd.valid, false);
});

test('validateAssigneePaidHours accepts adjustments above the scheduled duration', () => {
  const ok = activityAssigneeTimingService.validateAssigneePaidHours(
    4,
    '09:00',
    '13:00',
    true
  );
  assert.equal(ok.valid, true);

  const over = activityAssigneeTimingService.validateAssigneePaidHours(
    5,
    '09:00',
    '13:00',
    true
  );
  assert.equal(over.valid, true);

  const notPaid = activityAssigneeTimingService.validateAssigneePaidHours(0, '09:00', '13:00', false);
  assert.equal(notPaid.valid, true);
});

test('validateAssigneeTimingRules composes clock, window, and paid hours checks', () => {
  const valid = activityAssigneeTimingService.validateAssigneeTimingRules({
    assignee: { paid: true, paidHours: 3, startTime: '10:00', endTime: '14:00' },
    entry: { startTime: '08:00', endTime: '18:00', durationHours: 10 }
  });
  assert.equal(valid.valid, true);

  const extraPay = activityAssigneeTimingService.validateAssigneeTimingRules({
    assignee: { paid: true, paidHours: 6, startTime: '10:00', endTime: '14:00' },
    entry: { startTime: '08:00', endTime: '18:00', durationHours: 10 }
  });
  assert.equal(extraPay.valid, true);
});

test('backfillActivityDocument is idempotent for matching timing', () => {
  const activity = {
    id: 'ACT-1',
    entries: [{
      entryId: 'ENTRY-1',
      startTime: '08:00',
      endTime: '19:00',
      durationHours: 11,
      assignees: [{ personId: 'P1', paidHours: 6, startTime: '08:00', endTime: '14:00' }]
    }]
  };
  const result = backfillActivityDocument(activity);
  assert.equal(result.changedAssignees, 0);
  assert.equal(result.changed, false);
});

test('activity form and JSON saves retain overrides and calculate duration from the clock', () => {
  const model = require('../MVC/models/school/activityModel');
  const payload = {
    orgId: 'ORG', categoryId: 'CAT', departmentId: 'D', title: 'Training', paid: true,
    entries: [{ date: '2026-09-08', startTime: '08:00', endTime: '16:00', durationHours: 7,
      assignees: [
        { personId: 'A', paidHours: 9.75 },
        { personId: 'B', startTime: '10:00', endTime: '12:30' },
        { personId: 'C', paidHours: 0 },
        { personId: 'D', paidHours: 8, paidHoursMode: 'manual' },
        { personId: 'E', paidHours: 8 },
        { personId: 'F', paidHours: 0, paid: false }
      ] }]
  };
  const saved = model.sanitizeActivityPayload(payload);
  const [entry] = saved.entries;
  assert.equal(entry.durationHours, 8);
  assert.deepEqual(entry.assignees.map((row) => [row.paidHours, row.paidHoursMode]), [
    [9.75, 'manual'], [2.5, 'auto'], [0, 'manual'], [8, 'manual'], [8, 'auto'], [0, 'auto']
  ]);
  assert.deepEqual([entry.assignees[0].startTime, entry.assignees[0].endTime], ['08:00', '16:00']);
  entry.assignees[3].startTime = '10:00';
  entry.assignees[4].startTime = '10:00';
  const reloaded = model.sanitizeActivityPayload(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(reloaded.entries[0].assignees.map((row) => row.paidHours), [9.75, 2.5, 0, 8, 6, 0]);
  entry.assignees[0].paidHoursMode = 'unsupported';
  assert.throws(() => model.sanitizeActivityPayload(saved), /Invalid paid hours mode/);
});

test('timesheet locks protect manual pay and its mode when editing an activity', () => {
  const service = require('../MVC/services/school/activityService');
  const current = { entries: [{ entryId: 'ENTRY-1', startTime: '09:00', endTime: '11:00', assignees: [
    { personId: 'P', locked: true, lockReason: 'timesheet_approved', paidHours: 2, paidHoursMode: 'manual' }
  ] }] };
  for (const change of [{ paidHours: 3 }, { paidHoursMode: 'auto' }, { manualPaidHours: 3 }]) {
    const next = structuredClone(current);
    Object.assign(next.entries[0].assignees[0], change);
    assert.throws(() => service.enforceActivityLockRules(current, next), /locked/);
  }
});
