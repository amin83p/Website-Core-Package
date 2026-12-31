const test = require('node:test');
const assert = require('node:assert/strict');

const utils = require('../public/scripts/activityWorkSessionScheduleUtils.js');

function baseEntry(overrides) {
  return {
    entryId: 'ENT/1',
    date: '2026-06-02',
    startTime: '09:00',
    endTime: '12:00',
    durationHours: 3,
    status: 'posted',
    title: 'Morning session',
    assignees: [],
    ...overrides
  };
}

function baseOptions(overrides) {
  return {
    startDate: '2026-06-01',
    endDate: '2026-06-30',
    weekdays: [2],
    exceptions: new Set(),
    holidays: new Set(),
    skipHolidays: false,
    allowedStatuses: new Set(['posted']),
    reqStartTime: '08:00',
    reqEndTime: '13:00',
    assignees: [{ personId: 'TEACHER/A', personName: 'Teacher A', paidHours: 5 }],
    isBlankEntry: (entry) => !entry?.date,
    isEntryLocked: () => false,
    canAssignPerson: () => true,
    ...overrides
  };
}

test('planAssigneesToExistingEntries matches date range and status', () => {
  const entries = [
    baseEntry(),
    baseEntry({ entryId: 'ENT/2', date: '2026-07-02', status: 'draft' }),
    baseEntry({ entryId: 'ENT/3', date: '2026-05-02' })
  ];
  const plan = utils.planAssigneesToExistingEntries(entries, baseOptions());
  assert.equal(plan.summary.updated, 1);
  assert.equal(plan.summary.skipped, 2);
  assert.equal(plan.patches.length, 1);
  assert.equal(plan.patches[0].entryIndex, 0);
});

test('extendEntryTimes normalizes HH:MM:SS entry times and moves start earlier for assignee', () => {
  const extended = utils.extendEntryTimes('09:00:00', '12:00:00', '08:00', '10:00');
  assert.equal(extended.valid, true);
  assert.equal(extended.startTime, '08:00');
  assert.equal(extended.endTime, '12:00');
  assert.equal(extended.extended, true);
});

test('planAssigneesToExistingEntries extends session times to fit assignee window', () => {
  const entries = [baseEntry({ startTime: '10:00', endTime: '11:00' })];
  const plan = utils.planAssigneesToExistingEntries(entries, baseOptions());
  assert.equal(plan.summary.updated, 1);
  assert.equal(plan.patches[0].startTime, '08:00');
  assert.equal(plan.patches[0].endTime, '13:00');
  assert.equal(plan.patches[0].durationHours, 5);
  assert.equal(plan.rows[0].timeAfter.start, '08:00');
  assert.equal(plan.rows[0].timeAfter.end, '13:00');
});

function isEntryTimesheetLocked(entry) {
  return Boolean(entry?.locked) && String(entry?.lockReason || '') === 'timesheet_approved';
}

test('planAssigneesToExistingEntries skips duplicate assignees and locked entries', () => {
  const entries = [
    baseEntry({
      assignees: [{ personId: 'TEACHER/A', personName: 'Teacher A' }]
    }),
    baseEntry({
      entryId: 'ENT/LOCKED',
      locked: true,
      lockReason: 'timesheet_approved'
    })
  ];
  const plan = utils.planAssigneesToExistingEntries(entries, baseOptions({
    assignees: [
      { personId: 'TEACHER/A', personName: 'Teacher A' },
      { personId: 'TEACHER/B', personName: 'Teacher B' }
    ],
    isEntryLocked: isEntryTimesheetLocked
  }));
  assert.equal(plan.summary.updated, 1);
  assert.equal(plan.rows[0].outcome, 'updated');
  assert.equal(plan.rows[0].skippedAssignees.length, 1);
  assert.equal(plan.rows[0].addedAssignees[0].personId, 'TEACHER/B');
  assert.equal(plan.rows[1].outcome, 'skipped');
  assert.match(plan.rows[1].skipReason, /Timesheet locked/i);
});

test('applyAssigneePatches mutates entries in memory', () => {
  const entries = [baseEntry()];
  const plan = utils.planAssigneesToExistingEntries(entries, baseOptions());
  utils.applyAssigneePatches(entries, plan.patches);
  assert.equal(entries[0].assignees.length, 1);
  assert.equal(entries[0].assignees[0].personId, 'TEACHER/A');
  assert.equal(entries[0].startTime, '08:00');
  assert.equal(entries[0].endTime, '13:00');
});

test('entryMatchesSchedule respects holidays and exception dates', () => {
  const entry = baseEntry({ date: '2026-06-09' });
  const holidayMatch = utils.entryMatchesSchedule(entry, baseOptions({
    holidays: new Set(['2026-06-09']),
    skipHolidays: true
  }));
  assert.equal(holidayMatch.matches, false);
  const exceptionMatch = utils.entryMatchesSchedule(entry, baseOptions({
    exceptions: new Set(['2026-06-09'])
  }));
  assert.equal(exceptionMatch.matches, false);
});
test('planPersonAssigneeToActivitySchedule updates existing entry and creates missing dates', () => {
  const entries = [
    baseEntry({ entryId: 'ENT/1', date: '2026-06-02' }),
    baseEntry({ entryId: 'ENT/2', date: '2026-06-09', startTime: '10:00', endTime: '11:00' })
  ];
  const plan = utils.planPersonAssigneeToActivitySchedule(entries, {
    personId: 'TEACHER/A',
    personName: 'Teacher A',
    startDate: '2026-06-02',
    throughDate: '2026-06-16',
    limitMode: 'throughDate',
    weekdays: [2],
    startTime: '09:00',
    durationHours: 1,
    reqStartTime: '09:00',
    reqEndTime: '10:00',
    allowedStatuses: new Set(['posted', 'draft']),
    assigneePaid: true
  });
  assert.ok(plan.summary.updated >= 1);
  assert.ok(plan.summary.created >= 1);
  assert.equal(plan.rows.find((row) => row.changeType === 'updated')?.entryId, 'ENT/1');
  assert.equal(plan.rows.find((row) => row.changeType === 'created')?.date, '2026-06-16');
});

test('listTargetDatesFromStageSchedule weeks mode spans calendar weeks from start date', () => {
  const dates = utils.listTargetDatesFromStageSchedule({
    startDate: '2026-06-02',
    limitMode: 'weeks',
    weekCount: 2,
    weekdays: [2],
    startTime: '09:00',
    durationHours: 1,
    skipHolidays: false
  });
  const dateTokens = dates.map((row) => row.date);
  assert.deepEqual(dateTokens, ['2026-06-02', '2026-06-09']);
});

test('planPersonAssigneeToActivitySchedule creates a second session when person is already on another entry that day', () => {
  const entries = [
    baseEntry({
      assignees: [{ personId: 'TEACHER/A', personName: 'Teacher A' }]
    })
  ];
  const plan = utils.planPersonAssigneeToActivitySchedule(entries, {
    personId: 'TEACHER/A',
    personName: 'Teacher A',
    startDate: '2026-06-02',
    count: 1,
    limitMode: 'count',
    weekdays: [2],
    startTime: '09:00',
    durationHours: 1,
    reqStartTime: '09:00',
    reqEndTime: '10:00',
    allowedStatuses: new Set(['posted', 'draft'])
  });
  assert.equal(plan.summary.created, 1);
  assert.equal(plan.summary.updated, 0);
  assert.equal(plan.creates[0].date, '2026-06-02');
});

test('planPersonAssigneeToActivitySchedule reuses empty posted entry and extends session times', () => {
  const entries = [
    baseEntry({
      entryId: 'ENT/OPEN',
      startTime: '10:00',
      endTime: '11:00',
      assignees: []
    })
  ];
  const plan = utils.planPersonAssigneeToActivitySchedule(entries, {
    personId: 'TEACHER/B',
    personName: 'Teacher B',
    targetDates: [{ date: '2026-06-02', startTime: '09:00', endTime: '12:00' }],
    reqStartTime: '09:00',
    reqEndTime: '12:00',
    allowedStatuses: new Set(['posted', 'draft']),
    isEntryLocked: () => false,
    canAssignPerson: () => true
  });
  assert.equal(plan.summary.updated, 1);
  assert.equal(plan.patches[0].entryId, 'ENT/OPEN');
  assert.equal(plan.patches[0].startTime, '09:00');
  assert.equal(plan.patches[0].endTime, '12:00');
});

test('new assignees use their own requested hours inside a longer session', () => {
  const plan = utils.planAssigneesToExistingEntries([baseEntry()], baseOptions({
    reqStartTime: '09:15', reqEndTime: '10:45',
    assignees: [{ personId: 'A' }, { personId: 'B', paidHoursMode: 'manual', paidHours: 4 }]
  }));
  const [patch] = plan.patches;
  assert.equal(patch.durationHours, 3);
  assert.deepEqual(patch.assigneesToAdd.map((a) => [a.startTime, a.endTime, a.paidHours, a.paidHoursMode]), [
    ['09:15', '10:45', 1.5, 'auto'], ['09:15', '10:45', 4, 'manual']
  ]);
});
