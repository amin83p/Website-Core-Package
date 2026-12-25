'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');

// Node runs this file in a separate process. Keep every database operation in memory.
const runtime = require('../../../MVC/infrastructure/runtime/dataBackendRuntime');
const backend = require('../../../MVC/services/dataBackendRuntimeService');
const mongo = require('../../../MVC/infrastructure/mongo/mongoConnection');
runtime.setActiveDataBackendConfig({ mode: 'mongo' });
backend.syncActiveDataBackendForRepositoryAccess = async () => {};
let activity, sheets, calls, updates, conflictingWrite, scope;
mongo.getMongoCollection = (name) => ({
  find(filter, options) {
    calls.push({ name, filter, options });
    const rows = {
      schoolActivities: [activity],
      schoolTimesheets: sheets,
      schoolTimesheetPeriods: [{ id: 'T', orgId: 'A', name: 'December' }]
    }[name] || [];
    return {
      sort() { return this; }, skip() { return this; }, limit() { return this; },
      toArray: async () => structuredClone(rows)
    };
  },
  async findOne() {
    assert.equal(name, 'schoolActivities');
    return structuredClone(activity);
  },
  async updateOne(filter, operation) {
    assert.equal(name, 'schoolActivities');
    assert.deepEqual(filter.entries.$eq, activity.entries);
    assert.equal(filter.orgId.$eq, 'A');
    if (conflictingWrite) return { matchedCount: 0 };
    updates.push(operation);
    Object.assign(activity, structuredClone(operation.$set));
    return { matchedCount: 1 };
  }
});
const access = require('../MVC/services/school/workSessionAccessService');
const sessions = require('../MVC/services/school/activityWorkSessionService');
const repo = require('../MVC/repositories/school').activities;
const data = require('../MVC/services/school/schoolDataService');
const user = { id: 'U', personId: 'P', activeOrgId: 'A', orgId: 'A' };
const context = { scopeId: 'SCP_ORG' };
const entryId = 'ENT-705736-0001';
const editor = () => sessions.getWorkSessionContext(activity.id, entryId, user, context);
const overview = () => sessions.getWorkSessionsOverview(activity.id, user, context);
function fixture(count) {
  return {
    _id: 'document', id: '705736', orgId: 'A', status: 'posted', title: 'Training', evaluationType: 'completion',
    entries: Array.from({ length: count }, (_, i) => ({
      entryId: 'ENT-705736-' + String(i + 1).padStart(4, '0'),
      status: 'posted', date: '2026-12-01', startTime: '09:00', endTime: '11:00',
      customField: 1, assignees: ['P', 'Q'].map((personId) => ({ personId, role: 'staff', paidHours: 2 }))
    }))
  };
}

test.beforeEach((t) => {
  activity = fixture(3);
  sheets = [];
  calls = [];
  updates = [];
  conflictingWrite = false;
  scope = 'ORGANIZATION';
  t.mock.method(access, 'resolveWorkSessionAccessBundle', async () => ({
    read: access.buildReadCapabilitiesForScope(scope),
    readAll: access.buildReadAllCapabilitiesForScope(scope),
    create: access.buildCreateCapabilitiesForScope(scope),
    delete: access.buildDeleteCapabilitiesForScope(scope),
    update: access.buildCapabilitiesForScope(scope)
  }));
  t.mock.method(access, 'resolveUpdateCapabilities', async () => access.buildCapabilitiesForScope(scope));
  t.mock.method(data, 'updateData', async (type, id, payload, reqUser, options) => {
    assert.equal(type, 'activities');
    assert.equal(options.backendMode, 'mongo');
    return repo.update(id, payload, { ...options, requestingUser: reqUser });
  });
});

test('work session read counts stay constant for 1, 10, 147 and 500 entries', async () => {
  for (const count of [1, 10, 147, 500]) {
    activity = fixture(count);
    calls = [];
    const result = await editor();
    assert.equal(result.siblingSessions.length, count);
    assert.equal(result.activity.entries, undefined);
    assert.equal(result.eligibleAssigneePersons, undefined);
    assert.deepEqual(calls.map((c) => c.name).sort(),
      ['persons', 'schoolActivities', 'schoolStaff', 'schoolStudents', 'schoolTeachers', 'schoolTimesheets']);
    assert.deepEqual(calls.find((c) => c.name === 'persons').filter.$or[0].id.$in, ['P', 'Q']);
    calls = [];
    const list = await overview();
    assert.equal(list.sessions.length, count);
    assert.equal(list.sessions[0].assignees, undefined);
    assert.deepEqual(calls.map((c) => c.name).sort(), ['persons', 'schoolActivities', 'schoolTimesheets']);
  }
  assert.equal(updates.length, 0);
});

function submitted() {
  return {
    id: 'S', periodId: 'T', teacherId: 'P', status: 'submitted',
    entries: [
      { activityId: activity.id, activityEntryId: entryId, hours: 2 },
      { activityId: activity.id, activityEntryId: entryId, personId: 'Q', isDeleted: true },
      { activityId: activity.id, activityEntryId: entryId, personId: 'Q', reconciliationRequired: true }
    ],
    submissionSnapshot: { entries: [{ sessionId: 'act-705736-ENTRY-2-P' }] }
  };
}

test('repair is a single guarded write, including legacy snapshot refs and selected stale locks', async () => {
  sheets = [submitted(), { ...submitted(), id: 'X', orgId: 'another', teacherId: 'Q' }];
  for (const row of activity.entries) {
    Object.assign(row.assignees[1], { locked: true, lockReason: 'timesheet_approved', lockedTimesheetId: 'gone' });
  }
  const result = await editor();
  assert.equal(calls.filter((c) => c.name === 'schoolTimesheetPeriods').length, 1);
  assert.equal(updates.length, 1);
  assert.equal(result.entry.assignees[0].lockDisplay.periodLabel, 'December');
  assert.equal(result.entry.assignees[0].lockDisplay.hours, 2);
  assert.equal(result.entry.assignees[0].editable, false);
  assert.equal(activity.entries[0].assignees[1].locked, false);
  assert.equal(activity.entries[1].assignees[0].lockedTimesheetId, 'S');
  assert.equal(activity.entries[2].assignees[1].locked, true);
  assert.equal(activity.entries[0].customField, 1);
  await editor();
  await overview();
  assert.equal(updates.length, 1);
});

test('a competing change blocks repair and a failed lookup never unlocks rows', async (t) => {
  sheets = [submitted()];
  conflictingWrite = true;
  await assert.rejects(editor, { code: 'SCHOOL_WRITE_CONFLICT' });
  t.mock.method(repo, 'readWorkSessionLocks', async () => { throw new Error('lookup failed'); });
  await assert.rejects(editor, /lookup failed/);
  assert.equal(updates.length, 0);
});

test('limited readers receive only their own sessions, rows and lookup IDs', async () => {
  scope = 'DEPARTMENT';
  activity.entries[1].assignees.shift();
  const result = await editor();
  assert.deepEqual(result.entry.assignees.map((row) => row.personId), ['P']);
  assert.equal(result.siblingSessions.length, 2);
  assert.equal((await overview()).sessions[0].assigneeCount, 1);
  for (const query of calls.filter((c) => c.name === 'persons')) assert.deepEqual(query.filter.$or[0].id.$in, ['P']);
  await assert.rejects(() => sessions.getEligibleAssignees(activity.id, entryId, user, context), /cannot add/);
  activity.orgId = 'B';
  await assert.rejects(editor, /not found/);
});

test('compact completion validates all targets and saves once without reloading the directory', async () => {
  const complete = (ids) => sessions.completeAssignee({
    activityId: activity.id, entryId, reqUser: user, accessContext: context, compact: true,
    input: { rows: JSON.stringify(ids.map((personId) => ({ personId }))) }
  });
  await assert.rejects(() => complete(['P', 'missing']), /Assignee not found/);
  await assert.rejects(() => complete(['P', 'P']), /duplicate/);
  assert.equal(updates.length, 0);
  calls = [];
  const result = await complete(['P', 'Q']);
  assert.equal(updates.length, 1);
  assert.deepEqual(calls.map((c) => c.name), ['schoolActivities', 'schoolTimesheets']);
  assert.equal(result.context.entry, undefined);
  assert.ok(activity.entries[0].assignees.every((row) => row.completionStatus === 'completed'));
  assert.equal(activity.entries[1].assignees[0].completionStatus, undefined);
});

test('all three work session templates render with the reduced payload and valid inline scripts', async () => {
  const pages = {
    activityWorkSessionManager: await editor(),
    activityWorkSessionsOverview: await overview(),
    workSessionExplorerList: { searchableFields: [] }
  };
  for (const [file, payload] of Object.entries(pages)) {
    const source = fs.readFileSync(path.join(__dirname, '../MVC/views/school/activity', file + '.ejs'), 'utf8');
    const html = ejs.render(source, {
      ...payload, user, title: 'Work sessions', tableName: 'Work_Session_Explorer',
      actionStateId: 'token', include: () => ''
    });
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.ok(scripts.length);
    scripts.forEach(([, script]) => new Function(script));
  }
});

test('row batches reject cross-person completion even with organization-wide read access', async (t) => {
  t.mock.method(access, 'resolveWorkSessionAccessBundle', async () => ({
    read: access.buildReadCapabilitiesForScope('ORGANIZATION'),
    readAll: access.buildReadAllCapabilitiesForScope('ORGANIZATION'),
    create: access.buildCreateCapabilitiesForScope('USER'),
    delete: access.buildDeleteCapabilitiesForScope('USER'),
    update: access.buildCapabilitiesForScope('OWNER')
  }));
  await assert.rejects(() => sessions.completeAssignee({
    activityId: activity.id, entryId, reqUser: user, accessContext: context, compact: true,
    input: { rows: [{ personId: 'P' }, { personId: 'Q' }] }
  }), /cannot complete/);
  assert.equal(updates.length, 0);
});

test('all rows in an attendance batch validate before writing and a normal save returns modal data', async () => {
  activity.evaluationType = 'attendance';
  const save = (rows) => sessions.saveAssigneeRow({
    activityId: activity.id, entryId, reqUser: user, accessContext: context, input: { rows }
  });
  await assert.rejects(() => save([{ personId: 'P', notes: 'Changed' }, { personId: 'Q', status: 'bad' }]),
    /Invalid attendance status/);
  assert.equal(updates.length, 0);
  const result = await save([{ personId: 'P', notes: 'Changed' }, { personId: 'Q', status: 'attended' }]);
  assert.equal(updates.length, 1);
  assert.equal(result.context.entry.assignees[0].notes, 'Changed');
  assert.equal(result.sessionSummary.assigneeCount, 2);
});

test('personal time changes are denied on row, completion, and metadata saves', async () => {
  const common = { activityId: activity.id, entryId, reqUser: user, accessContext: context, compact: true };
  const ctx = await editor();
  assert.deepEqual(ctx.entry.assignees.map((row) => row.canEditTiming), [false, true]);
  const own = { personId: 'P', startTime: '09:30', endTime: '10:30' };
  for (const save of [sessions.saveAssigneeRow, sessions.completeAssignee, sessions.resetAssigneeCompletion]) {
    await assert.rejects(() => save({ ...common, input: { rows: [{ personId: 'Q' }, own] } }), { statusCode: 403 });
  }
  await assert.rejects(() => sessions.saveWorkSessionMetadata({
    ...common, input: { assignees: [own, { personId: 'Q' }] }
  }), { statusCode: 403 });
  assert.equal(updates.length, 0);
  await sessions.saveAssigneeRow({ ...common, input: { rows: [
    { personId: 'P', notes: 'Checked' }, { ...own, personId: 'Q', paidHours: 1 }
  ] } });
  const [self, other] = activity.entries[0].assignees;
  assert.deepEqual([self.startTime, self.endTime, self.notes], ['09:00', '11:00', 'Checked']);
  assert.deepEqual([other.startTime, other.endTime], ['09:30', '10:30']);
});

test('editing the parent activity cannot override personal work session times', () => {
  const service = require('../MVC/services/school/activityService');
  const next = structuredClone(activity);
  next.entries[0].assignees[1].startTime = '09:30';
  assert.doesNotThrow(() => service.enforceActivityLockRules(activity, next, user.personId));
  next.entries[0].assignees[0].endTime = '10:30';
  assert.throws(() => service.enforceActivityLockRules(activity, next, user.personId), { statusCode: 403 });
});

test('manual pay survives completion, reopening, clock edits and returning to automatic pay', async () => {
  activity.paid = true;
  const call = (fn, input) => fn({
    activityId: activity.id, entryId, reqUser: user, accessContext: context, compact: true,
    input: { personId: 'Q', ...input }
  });
  const check = (start, end, amount, mode) => {
    const row = activity.entries[0].assignees[1];
    assert.deepEqual([row.startTime, row.endTime, row.paidHours, row.paidHoursMode], [start, end, amount, mode]);
  };
  await call(sessions.saveAssigneeRow, { paidHours: 2.75, paidHoursMode: 'manual' });
  check('09:00', '11:00', 2.75, 'manual');
  await call(sessions.completeAssignee, { notes: 'Done' });
  await call(sessions.resetAssigneeCompletion, {});
  check('09:00', '11:00', 2.75, 'manual');
  await call(sessions.saveAssigneeRow, { startTime: '09:30' });
  check('09:30', '11:00', 2.75, 'manual');
  await call(sessions.saveAssigneeRow, { paidHoursMode: 'auto', paidHours: 22 });
  check('09:30', '11:00', 1.5, 'auto');
  await call(sessions.saveAssigneeRow, { startTime: '09:00', endTime: '10:10' });
  check('09:00', '10:10', 1.17, 'auto');
  await call(sessions.saveAssigneeRow, { paidHoursMode: 'manual', paidHours: 0 });
  await call(sessions.completeAssignee, {});
  check('09:00', '10:10', 0, 'manual');
});

test('unpaid and absent assignments pay zero while retaining a manual adjustment', async () => {
  activity.paid = true;
  activity.evaluationType = 'attendance';
  const save = async (input) => {
    await sessions.saveAssigneeRow({
      activityId: activity.id, entryId, reqUser: user, accessContext: context, compact: true,
      input: { personId: 'P', ...input }
    });
    return activity.entries[0].assignees[0].paidHours;
  };
  assert.equal(await save({ paidHours: 4 }), 4);
  assert.equal(await save({ status: 'absent' }), 0);
  assert.equal(await save({ status: 'attended' }), 4);
  assert.equal(await save({ paid: false }), 0);
  assert.equal(await save({ paid: true }), 4);
});

test('hours and mode are protected on row, complete and reset requests, including batches', async () => {
  scope = 'OWNER';
  const args = { activityId: activity.id, entryId, reqUser: user, accessContext: context, compact: true };
  for (const save of [sessions.saveAssigneeRow, sessions.completeAssignee, sessions.resetAssigneeCompletion]) {
    for (const input of [{ paidHours: 6 }, { paidHoursMode: 'manual' }, { manualPaidHours: 7 }]) {
      await assert.rejects(() => save({ ...args, input: { rows: [{ personId: 'P', ...input }] } }), { statusCode: 403 });
    }
  }
  scope = 'ORGANIZATION';
  for (const paidHours of [-1, 24.01, 'oops', '', null, false]) {
    await assert.rejects(() => sessions.saveAssigneeRow({ ...args, input: {
      rows: [{ personId: 'P', paidHours: 2.5 }, { personId: 'Q', paidHours }]
    } }), /Paid hours/);
  }
  assert.equal(updates.length, 0);
});
