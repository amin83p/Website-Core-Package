'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const data = require('../MVC/services/school/schoolDataService');
const management = require('../MVC/services/school/sessionManagementService');

const session = { date: '2026-08-03', sessionId: 'S2', status: 'scheduled' };
const args = {
  classId: 'C', sessionId: 'S2', session,
  classData: { id: 'C', orgId: 'O', sessions: [session] },
  reqUser: { activeOrgId: 'O', id: 'U' }
};
const assignment = {
  id: 'A', orgId: 'O', classId: 'C', status: 'active', sessionId: 'S1',
  targetRows: [
    { sessionId: 'S1' }, { sessionId: 'S2' },
    { targetType: 'date', dueDate: session.date }, { sessionId: 'S3', status: 'inactive' }
  ]
};

test('later and date targets block deletion consistently across batch sizes', async t => {
  t.mock.method(data, 'fetchData', async (entity, query) => {
    if (entity !== 'reportAssignments') return [];
    return [assignment, { ...assignment, status: 'inactive' },
      { ...assignment, targetRows: [], sessionId: '', dueDate: session.date }]
      .filter(row => !query.sessionId__eq || row.sessionId === query.sessionId__eq);
  });
  for (const sessionIds of [['S2'], ['S1', 'S2'], null]) {
    const prefetched = await management.prefetchClassSessionActivityData({ ...args, sessionIds });
    const result = await management.inspectSessionActivity({ ...args, prefetched });
    assert.equal(result.hasReportAssignments, true);
    assert.equal(result.blockers[0].count, 2);
    const other = await management.inspectSessionActivity({
      ...args, sessionId: 'S3', session: { sessionId: 'S3', date: '2026-08-04' }, prefetched
    });
    assert.equal(other.hasReportAssignments, false);
  }
});

test('one complete read per source covers daily reports and empty sessions', async t => {
  const calls = [];
  t.mock.method(data, 'fetchData', async (entity, query) => {
    calls.push(entity);
    assert.equal(query.classId__eq, 'C');
    assert.equal(query.limit, 0);
    if (entity === 'bookCoveringReports') return [
      ...Array.from({ length: 510 }, () => ({ classId: 'C', orgId: 'O', sessionId: 'S0' })),
      { classId: 'C', orgId: 'O', periodType: 'daily', periodStartDate: session.date, periodEndDate: session.date }
    ];
    return entity === 'reportAssignments' ? [] : [{ sessionId: 'S2' }];
  });
  const sessionIds = Array.from({ length: 60 }, (_, i) => 'S' + i);
  const prefetched = await management.prefetchClassSessionActivityData({ ...args, sessionIds });
  const result = await management.inspectSessionActivity({ ...args, prefetched });
  assert.equal(result.blockers.length, 3);
  const other = await management.inspectSessionActivity({
    ...args, sessionId: 'S3', session: { sessionId: 'S3', date: '2026-08-04' }, prefetched
  });
  assert.deepEqual(other.blockers, []);
  assert.equal(calls.length, 4);
});

test('a failed book coverage read cannot certify an empty class', async t => {
  t.mock.method(data, 'fetchData', async entity => {
    if (entity === 'bookCoveringReports') throw new Error('offline');
    return [];
  });
  await assert.rejects(management.prefetchClassSessionActivityData({ ...args, sessionIds: ['S2'] }), /offline/);
});

const controller = require('../MVC/controllers/school/scheduleController');
const repositories = require('../MVC/repositories/school');
const leave = require('../MVC/services/school/leaveRequestService');
const { readScheduleClassSessions } = require('../MVC/services/school/scheduleClassSessions');
const identity = require('../MVC/services/school/schoolIdentityLookupService');
const { requireCoreModule } = require('../MVC/services/school/schoolCoreContracts');

test('embedded ledgers keep ID checks and a projected class falls back to its own scope', async t => {
  const context = { scopeId: 'SCP_ORG' };
  const spy = t.mock.method(data, 'getClassSessions', async (id, user, scope) => {
    assert.equal(scope, context);
    return [session];
  });
  const read = row => readScheduleClassSessions(data, row, 'C', args.reqUser, context);
  assert.deepEqual(await read(args.classData), [session]);
  const ids = require('../MVC/services/school/sessionIdService');
  const check = t.mock.method(ids, 'assertUniqueSessionIds', () => {});
  const duplicate = [session, session];
  await read({ sessions: duplicate });
  assert.deepEqual(check.mock.calls[0].arguments, [duplicate, 'class C']);
  assert.equal(spy.mock.callCount(), 0);
  assert.deepEqual(await read({ id: 'C' }), [session]);
  assert.equal(spy.mock.callCount(), 1);
});

test('historical and visible leave windows share snapshots within the organization and request', async t => {
  const leaveCache = new Map();
  const snapshot = { active: true, requesterPersonId: 'P', startDate: '2026-05-01', endDate: '2026-05-04' };
  const list = t.mock.method(repositories.leaveRequests, 'list', async () => [
    { orgId: 'O', id: 'OK', status: 'pending', lastApprovedSnapshot: snapshot },
    { orgId: 'O', id: 'OLD', lastApprovedSnapshot: { ...snapshot, active: false } },
    { orgId: 'O', id: 'OTHER', lastApprovedSnapshot: { ...snapshot, requesterPersonId: 'Q' } }
  ]);
  const read = (orgId, date, cache = leaveCache) => leave.findApprovedLeaveConflicts({
    orgId, leaveCache: cache, windows: [{ personId: 'P', date }]
  });
  const [past, now] = await Promise.all([read('O', '2026-05-02'), read('O', '2026-08-04')]);
  assert.deepEqual(past.map(row => row.leaveRequestId), ['OK']);
  assert.deepEqual(now, []);
  assert.equal(list.mock.callCount(), 1);
  assert.deepEqual(await read('O2', '2026-05-01'), []);
  await read('O', '2026-05-02', new Map());
  assert.equal(list.mock.callCount(), 3);
});

test('version reads match role-filtered minimal schedules, including locks, leave, activities and reports', async t => {
  const date = session.date;
  const teacher = { id: 'P', name: { first: 'T' }, organizations: [{ orgId: 'O', roles: ['school_teacher'] }] };
  const classRow = {
    id: 'C', orgId: 'O', title: 'Math', instructors: [{ personId: 'P' }], registrationMode: 'rolling',
    sessions: [{ ...session, locked: true, delivery: { deliveredBy: 'P' }, startTime: '09:00', endTime: '10:00' }]
  };
  t.mock.method(data, 'getTeacherIndex', async () => ({ P: { [date]: [{ classId: 'C', sessionId: 'S2' }] } }));
  t.mock.method(data, 'getStudentIndex', async () => ({}));
  t.mock.method(data, 'getDataById', async entity => entity === 'classes' ? classRow : null);
  t.mock.method(data, 'fetchAllData', async entity => entity === 'teachers' ? [{ id: 'T', personId: 'P', orgId: 'O' }] : []);
  t.mock.method(identity, 'listSchoolPersonRecords', async () => ({ allRows: [teacher] }));
  t.mock.method(requireCoreModule('MVC/services/dataService'), 'getDataById', async () => teacher);
  const periods = t.mock.method(data, 'getClassEnrollmentPeriodsByClassId', async () => []);
  const reports = t.mock.method(repositories.reportAssignments, 'list', async ({ query }) => {
    assert.equal(query.limit, 0);
    return [{ ...assignment, templateId: 'TEMP', targetRows: [{ targetType: 'date', dueDate: date, teacherId: 'T', taskStartTime: '12:00', taskEndTime: '13:00' }] }];
  });
  const templates = t.mock.method(repositories.reportTemplates, 'list', async () => [{ id: 'TEMP', title: 'Review' }]);
  t.mock.method(repositories.leaveRequests, 'list', async () => [{
    orgId: 'O', id: 'L', lastApprovedSnapshot: {
      requesterRole: 'teacher', requesterPersonId: 'P', startDate: date, endDate: date
    }
  }]);
  t.mock.method(repositories.activities, 'list', async ({ query }) => {
    assert.equal(query.limit, 0);
    const base = { orgId: 'O', status: 'posted', title: 'Meeting', date, startTime: '11:00', endTime: '12:00' };
    return [
      { ...base, id: 'A', attendees: [{ personId: 'P' }] },
      { ...base, id: 'B', entries: [{ date, assignees: [{ personId: 'P' }] }] },
      { ...base, id: 'C', attendees: [{ personId: 'Q' }] },
      { ...base, id: 'D', date: '2025-11-28', attendees: [{ personId: 'P' }] }
    ];
  });
  const build = versionOnly => controller.buildEventsForPersonAndRange({
    reqUser: args.reqUser, personId: 'P', activeOrgId: 'O', startDate: date, endDate: date,
    accessContext: { scopeId: 'SCP_ORG' }, skipEnrichment: true, versionOnly,
    statusMap: new Map([['scheduled', { key: 'scheduled', teacherVisible: true, studentVisible: true }]])
  });
  const full = await build(false);
  const version = await build(true);
  assert.deepEqual(full.events.map(e => e.targetType).sort(), ['activity', 'activity', 'date', 'leave_request', 'session']);
  assert.equal(periods.mock.callCount(), 1);
  assert.equal(templates.mock.callCount(), 1);
  assert.equal(full.events.find(row => row.eventType === 'report_task').reportTemplateTitle, 'Review');
  assert.equal(reports.mock.callCount(), 2);
  for (const role of ['', 'teacher', 'student', 'staff']) {
    const hash = result => controller.buildScheduleEventsFingerprint(controller.filterScheduleEventsForRole(result.events, role));
    assert.equal(hash(version), hash(full));
  }
  classRow.sessions[0].locked = false;
  assert.notEqual(controller.buildScheduleEventsFingerprint((await build(true)).events),
    controller.buildScheduleEventsFingerprint(version.events));
});

function viewerFixture() {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname,
    '../public/scripts/masterScheduleViewer.js'), 'utf8');
  const range = { startDate: '2026-12-21', endDate: '2027-01-03' };
  const people = ['A', 'B'].map(id => ({ id, selectedRole: 'teacher' }));
  const scheduleState = {
    persons: people, activePersonId: 'A', loadingPersons: new Set(), managementErrors: new Map(),
    sessionManagementLoadedByPersonId: new Set(), errorByPersonId: {}, eventsByPersonId: {}
  };
  const context = { scheduleState, AbortController, getSchedulePersonFetchRange: () => ({ ...range }) };
  const start = source.indexOf('    const scheduleReads =');
  const end = source.indexOf('    function scheduleHolidayRangeKey', start);
  const patch = source.slice(source.indexOf('    function canPatchScheduleEvents'),
    source.indexOf('    async function applyScheduleSessionChangesInView'));
  require('node:vm').runInNewContext(source.slice(start, end) + patch, context);
  return { ...context, range, people };
}

test('superseded loads, permission checks, polls and closed tabs cannot update another selection', () => {
  const { range, people, beginScheduleRead, cancelScheduleReads } = viewerFixture();
  const [a, b] = people;
  const dec = beginScheduleRead(a, 'load');
  const flags = beginScheduleRead(a, 'flags');
  const version = beginScheduleRead(a, 'version');
  range.startDate = '2027-03-01';
  assert.equal(dec.current(), false);
  const march = beginScheduleRead(a, 'load');
  const independent = beginScheduleRead(b, 'load');
  for (const read of [dec, flags, version]) {
    assert.equal(read.current(), false);
    assert.equal(read.signal.aborted, true);
  }
  assert.equal(march.current(), true);
  a.selectedRole = 'student';
  assert.equal(march.current(), false);
  const next = beginScheduleRead(a, 'flags');
  cancelScheduleReads(a.id, 'flags');
  assert.equal(next.current(), false);
  const latest = beginScheduleRead(a, 'load');
  cancelScheduleReads(a.id);
  assert.equal(latest.current(), false);
  assert.equal(independent.current(), true);
});

test('partial updates require every reference and the same dates for each person', () => {
  const { canPatchScheduleEvents, scheduleState, people: [a, b] } = viewerFixture();
  const events = ['S1', 'S2'].map(sessionId => ({ classId: 'C', sessionId, date: session.date, eventType: 'class_session' }));
  scheduleState.eventsByPersonId.A = events;
  scheduleState.eventsByPersonId.B = events;
  assert.equal(canPatchScheduleEvents(a, events, events), true);
  assert.equal(canPatchScheduleEvents(b, events, []), false);
  assert.equal(canPatchScheduleEvents(b, events, events.slice(1)), false);
  const moved = [{ ...events[0], date: '2026-08-04' }];
  assert.equal(canPatchScheduleEvents(a, moved, moved), false);
});

test('attendance and enrollment dialogs resolve only roster and enrolled identities', async t => {
  const context = require('../MVC/services/school/scheduleSessionContextService');
  const enrollment = require('../MVC/services/school/classEnrollmentReadService');
  const status = require('../MVC/services/school/sessionStatusPolicyService');
  t.mock.method(data, 'getDataById', async () => args.classData);
  t.mock.method(data, 'getClassSessions', async () => assert.fail('duplicate read'));
  t.mock.method(status, 'getStatusMap', async () => new Map());
  t.mock.method(enrollment, 'listActiveStudentIdsForClass', async () => ({ studentIds: new Set(['S']) }));
  t.mock.method(data, 'fetchAllData', async (entity, query) => {
    assert.equal(entity, 'students');
    assert.equal(query.id__in, 'S');
    return [{ id: 'S', personId: 'P', orgId: 'O' }];
  });
  t.mock.method(identity, 'listSchoolPersonRecords', async ({ personIds }) => {
    assert.deepEqual(personIds, ['P']);
    return { allRows: [{ id: 'P', name: { first: 'Mina', last: 'Lee' } }] };
  });
  for (const read of [context.buildSessionAttendanceList, context.buildSessionEnrollmentList]) {
    const result = await read(args);
    assert.deepEqual(result.students.map(row => row.personId), ['P']);
    assert.equal(result.students[0].studentRecordId, 'S');
    assert.match(result.students[0].name, /Mina/);
  }
});

test('JSON and Mongo filter builders select the same class and session IDs without a row cap', async t => {
  const { applyGenericFilter } = requireCoreModule('MVC/utils/queryEngine');
  const mongo = requireCoreModule('MVC/repositories/backend/mongoRepositoryUtils');
  const rows = [
    ...Array.from({ length: 10001 }, () => ({ sessionId: 'S1', classId: 'C' })),
    { sessionId: 'S2', classId: 'C' },
    { sessionId: 'S3', classId: 'C' },
    { sessionId: 'S2', classId: 'other' }
  ];
  t.mock.method(data, 'fetchData', async (entity, query) => {
    if (entity !== 'reportInstances') return [];
    const filter = mongo.buildMongoFilterFromQuery(query);
    const clauses = Object.assign({}, ...(filter.$and || [filter]));
    assert.deepEqual(clauses.sessionId, { $in: ['S1', 'S2'] });
    assert.ok(clauses.classId === 'C' || clauses.classId.$regex.test('C'));
    assert.equal(mongo.resolveMongoPagination(query).limit, 0);
    return applyGenericFilter(rows, query);
  });
  const batch = await management.prefetchClassSessionActivityData({ ...args, sessionIds: ['S1', 'S2'] });
  assert.equal(batch.instances.length, 10002);
  assert.equal(batch.instances.at(-1).sessionId, 'S2');
});

test('combined staged validation checks every step in order, stops on errors and returns warnings', async t => {
  const access = require('../MVC/services/school/scheduleStagedCommitService');
  const enrollment = require('../MVC/services/school/scheduleEnrollStudentsService');
  const rolling = require('../MVC/controllers/school/classRollingEnrollmentController');
  t.mock.method(rolling, 'buildRollingEnrollmentEngineHooks', () => ({}));
  t.mock.method(data, 'getDataById', async () => assert.fail('validation already loaded this class'));
  t.mock.method(access, 'assertMasterScheduleStagedCommitAccess', async () => ({
    classData: args.classData, accessContext: { scopeId: 'SCP_ORG' }
  }));
  t.mock.method(enrollment, 'parsePendingEnrollmentsFromBody', () => [{ studentId: 'S' }]);
  const steps = ['programRegistration', 'classEnrollment', 'preflight'];
  const calls = [];
  let failure;
  for (const [i, method] of ['ProgramRegistration', 'ClassEnrollment', 'RollingPreflight'].entries()) {
    t.mock.method(enrollment, 'validatePendingEnrollments' + method, async options => {
      calls.push(steps[i]);
      assert.equal(options.classData, args.classData);
      if (i) assert.deepEqual(options.pendingStagedSessions, [session]);
      return { ok: failure !== steps[i], warnings: ['check dates'] };
    });
  }
  const req = { user: args.reqUser, body: { classId: 'C', personId: 'P', phase: 'all', pendingStagedSessions: [session] } };
  const res = { status() { return this; }, json(value) { return value; } };
  for (failure of [...steps, null]) {
    calls.length = 0;
    const result = await controller.postValidatePendingEnrollmentsCommit(req, res);
    assert.deepEqual(calls, failure ? steps.slice(0, steps.indexOf(failure) + 1) : steps);
    if (failure) assert.equal(result.step, failure);
    else assert.deepEqual(result.data.warnings, ['check dates']);
  }
});
