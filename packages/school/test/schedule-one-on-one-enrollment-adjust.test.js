const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { setImmediate: flushEvents } = require('node:timers/promises');

const root = path.join(__dirname, '..');
const adjustService = require('../MVC/services/school/scheduleOneOnOneEnrollmentAdjustService');
const moveService = require('../MVC/services/school/scheduleMoveSessionsService');
const statusPolicy = require('../MVC/services/school/sessionStatusPolicyService');
const capacityService = require('../MVC/services/school/classSessionCapacityService');
const managementService = require('../MVC/services/school/sessionManagementService');

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

function period(overrides = {}) {
  return {
    id: 'PER_1',
    studentId: 'STU_1',
    status: 'active',
    startDate: '2026-06-01',
    endDate: '2026-06-30',
    targetSessionCount: 3,
    targetHours: 0,
    ...overrides
  };
}

function testStatusPolicyService(overrides = {}) {
  return {
    getStatusMap: async () => new Map(),
    buildForceNotApplicableAttendanceSessionKeys: () => new Set(),
    ...overrides
  };
}

test('buildEnrollmentScope selects first applicable session through cap', async (t) => {
  const sessions = [
    { sessionId: 'SES_MAY', date: '2026-05-28', startTime: '09:00', endTime: '10:00', roster: [{ personId: 'PER_STU' }] },
    { sessionId: 'SES_JUN1', date: '2026-06-01', startTime: '09:00', endTime: '10:00', roster: [{ personId: 'PER_STU' }] },
    { sessionId: 'SES_JUN8', date: '2026-06-08', startTime: '09:00', endTime: '10:00', roster: [] },
    { sessionId: 'SES_JUN15', date: '2026-06-15', startTime: '09:00', endTime: '10:00', roster: [] }
  ];
  adjustService.__setDependenciesForTest({
    sessionStatusPolicyService: testStatusPolicyService()
  });
  t.after(() => adjustService.__resetDependenciesForTest());
  const scope = await adjustService.buildEnrollmentScope({
    ctx: { activeOrgId: 'ORG_1', studentToPersonMap: new Map([['STU_1', 'PER_STU']]) },
    period: period(),
    studentId: 'STU_1',
    studentPersonId: 'PER_STU',
    sessions
  });
  assert.equal(scope.firstSessionInScope?.sessionId, 'SES_JUN1');
  assert.equal(scope.sessionsInScope.length, 3);
  assert.equal(scope.sessionsInScope[0].sessionId, 'SES_JUN1');
  assert.equal(scope.sessionsInScope[2].sessionId, 'SES_JUN15');
});

test('one-on-one scope returns the full date-based enrollment through the scope endpoint service', async (t) => {
  const input = period({ targetSessionCount: 0, plannedNotApplicableSessionIds: ['EXCLUDED'] });
  const session = (id, date, fields = {}) => ({ id, date, startTime: '09:00', endTime: '10:00', ...fields });
  const enrolled = [
    session('FIRST', '2026-06-01', { roster: [{ personId: 'PER_STU', attendance: 'present' }] }),
    session('LAST', '2026-06-30')
  ];
  const sessions = [
    enrolled[1],
    session('PREVIOUS', '2026-05-31'),
    enrolled[0],
    session('OCCUPIED', '2026-06-03', { roster: [{ personId: 'PER_OTHER', attendance: 'present' }] }),
    session('CANCELLED', '2026-06-04', { status: 'cancelled' }),
    session('EXCLUDED', '2026-06-12'),
    session('NA', '2026-06-19', { roster: [{ personId: 'PER_STU', attendance: 'not_applicable' }] }),
    session('FOLLOWING', '2026-07-01')
  ];
  const classData = { id: 'CLS_1', registrationMode: 'rolling', enrollment: { maxCapacity: 1 } };
  adjustService.__setDependenciesForTest({
    sessionStatusPolicyService: testStatusPolicyService(),
    scheduleSessionContextService: { loadSessionContext: async () => ({
      activeOrgId: 'ORG_1', classData, session: enrolled[0], sessions,
      studentToPersonMap: new Map([['STU_1', 'PER_STU']])
    }) },
    schoolDataService: {
      getClassEnrollmentPeriodsByClassId: async () => [input],
      getDataById: async () => ({ displayName: 'Sample Student' })
    }
  });
  t.after(() => adjustService.__resetDependenciesForTest());

  const scope = await adjustService.buildEnrollmentScopePayload({ classId: classData.id, sessionId: 'FIRST' });
  assert.deepEqual(scope.sessionIdsInScope, ['FIRST', 'LAST']);
  assert.deepEqual(scope.sessionsInScope.map(({ date, startTime, endTime }) => [date, startTime, endTime]), [
    ['2026-06-01', '09:00', '10:00'], ['2026-06-30', '09:00', '10:00']
  ]);
  assert.equal(scope.clickedSessionInScope, true);
  assert.equal(scope.consumedCount, 1);
  assert.equal(scope.mayNeedMoreSessions, false);
  assert.deepEqual(scope.scopeWarnings, []);
});

test('capped one-on-one scope counts eligible sessions beyond an informational end date', async (t) => {
  adjustService.__setDependenciesForTest({ sessionStatusPolicyService: testStatusPolicyService() });
  t.after(() => adjustService.__resetDependenciesForTest());
  const input = period({ endDate: '2026-06-02', targetSessionCount: 2, plannedNotApplicableSessionIds: ['EXCLUDED'] });
  const sessions = [
    { sessionId: 'EXCLUDED', date: '2026-06-01', startTime: '09:00', endTime: '10:00' },
    { sessionId: 'FIRST', date: '2026-06-08', startTime: '09:00', endTime: '10:00' },
    { sessionId: 'LAST', date: '2026-06-15', startTime: '09:00', endTime: '10:00' },
    { sessionId: 'BEYOND_CAP', date: '2026-06-22', startTime: '09:00', endTime: '10:00' }
  ];
  const scope = await adjustService.buildEnrollmentScope({
    ctx: { activeOrgId: 'ORG_1', studentToPersonMap: new Map([['STU_1', 'PER_STU']]) },
    period: input, studentPersonId: 'PER_STU', sessions
  });
  assert.deepEqual(scope.sessionIdsInScope, ['FIRST', 'LAST']);
  assert.equal(scope.mayNeedMoreSessions, false);
});

function shiftFixture(t, options = {}) {
  const classData = {
    id: 'CLS_1', orgId: 'ORG_1', registrationMode: 'rolling', cycleStartDate: '2026-05-01',
    cycleEndDate: '2026-08-31', enrollment: { maxCapacity: 1 }
  };
  const oldPeriod = period({ orgId: classData.orgId, classId: classData.id, targetSessionCount: 0 });
  const original = ['completed', 'scheduled', 'completed', 'scheduled'].map((status, index) => ({
    sessionId: `SES-CLS_1-000${index + 1}`, date: `2026-06-${String(1 + index * 7).padStart(2, '0')}`,
    startTime: '09:00', endTime: '10:00', durationHours: 1, status, ...options.sessions?.[index]
  }));
  let sessions = structuredClone(original);
  let activePeriod = structuredClone(oldPeriod);
  const writes = [];
  const related = options.related || {};
  adjustService.__setDependenciesForTest({
    scheduleSessionContextService: {
      loadSessionContext: async (_classId, sessionId) => ({
        classData, activeOrgId: classData.orgId, sessions: structuredClone(sessions),
        session: structuredClone(sessions.find((session) => session.sessionId === sessionId)),
        studentToPersonMap: new Map([['STU_1', 'PERSON_1']]),
        personById: new Map([['PERSON_1', { displayName: 'Student Full Name' }]]),
        studentRows: [{ id: 'STU_1', personId: 'PERSON_1' }]
      })
    },
    classSessionCapacityService: {
      ...capacityService,
      resolveSessionOneOnOneContext: async () => ({ singleStudentId: 'STU_1', singleStudentPersonId: 'PERSON_1' })
    },
    sessionStatusPolicyService: {
      ...statusPolicy,
      getStatusMap: async () => new Map([
        ['needs_makeup', { code: 'needs_makeup', makeUpRequired: true }]
      ])
    },
    schoolDataService: {
      fetchAllData: async (type) => structuredClone(related[type] || []),
      getClassSessions: async () => structuredClone(sessions),
      getClassEnrollmentPeriodsByClassId: async () => [structuredClone(activePeriod)],
      saveClassSessions: async (_id, next, _reqUser, _accessContext, writeOptions) => {
        assert.equal(writeOptions.preserveSessionIds, true);
        assert.deepEqual(writeOptions.expectedCurrentFields.sessions, sessions);
        writes.push('sessions');
        sessions = structuredClone(next);
        if (options.failSessionAfterWrite && writes.length === 1) throw new Error('Session write acknowledgement failed.');
        return structuredClone(sessions);
      }
    },
    sessionManagementService: {
      ...managementService,
      assertSessionScheduleUpdateAllowed: async ({ source }) => assert.equal(source, 'session_manager'),
      assertSessionCanDeleteOrThrow: async ({ source }) => assert.equal(source, 'session_manager')
    },
    sessionConflictDetectionService: { evaluateEnrollmentGapBatchConflicts: async () => ({ allConflicts: [] }) },
    classEnrollmentPeriodService: {
      updatePeriod: async (id, patch, _reqUser, writeOptions) => {
        writes.push('period');
        assert.equal(id, oldPeriod.id);
        assert.equal(writeOptions.expectedCurrentFields.startDate, activePeriod.startDate);
        if (options.failPeriod) throw new Error('Enrollment write failed.');
        activePeriod = { ...activePeriod, ...patch };
        if (options.failPeriodAfterWrite && writes.filter((entry) => entry === 'period').length === 1) {
          throw new Error('Enrollment write acknowledgement failed.');
        }
        return structuredClone(activePeriod);
      }
    },
    schoolIndexService: { rebuildIndexesForClass: async () => {} }
  });
  t.after(() => adjustService.__resetDependenciesForTest());

  return {
    original, oldPeriod, writes, related,
    get sessions() { return sessions; },
    get period() { return activePeriod; },
    input: {
      classId: classData.id, periodId: oldPeriod.id, anchorSessionId: original[0].sessionId,
      newStartDate: '2026-07-01', startTime: '13:30', durationMinutes: 90, weekdays: [3],
      cap: { type: 'sessions', value: 2 }, canDeleteSessions: true
    }
  };
}

test('adjustment pairs sessions in chronological order and applies both records after one approval', async (t) => {
  const fixture = shiftFixture(t);
  const scope = await adjustService.buildEnrollmentScopePayload({ classId: fixture.input.classId, sessionId: fixture.input.anchorSessionId });
  assert.equal(scope.studentLabel, 'Student Full Name');
  const preview = await adjustService.buildShiftStartPreview(fixture.input);
  assert.equal(preview.canContinue, true);
  assert.deepEqual(preview.actions.map((row) => [row.action, row.before.status]), [
    ['reschedule', 'completed'], ['reschedule', 'scheduled'], ['delete', 'completed'], ['delete', 'scheduled']
  ]);
  assert.deepEqual(fixture.writes, []);
  await assert.rejects(adjustService.applyShiftStart({ ...fixture.input, previewHash: preview.previewHash }), /approve the complete session list/);
  assert.deepEqual(fixture.writes, []);

  const result = await adjustService.applyShiftStart({ ...fixture.input, previewHash: preview.previewHash, confirmed: true });
  assert.equal(result.periodId, fixture.oldPeriod.id);
  assert.equal(result.scope.studentLabel, 'Student Full Name');
  assert.equal(fixture.period.startDate, '2026-07-01');
  assert.equal(fixture.period.targetSessionCount, 2);
  assert.deepEqual(fixture.writes, ['sessions', 'period']);
  assert.deepEqual(fixture.sessions.map(({ sessionId, date, startTime, endTime, status }) => [sessionId, date, startTime, endTime, status]), [
    ['SES-CLS_1-0001', '2026-07-01', '13:30', '15:00', 'completed'],
    ['SES-CLS_1-0002', '2026-07-08', '13:30', '15:00', 'scheduled']
  ]);
});

test('buildEnrollmentDeletePreview blocks non-scheduled enrollment sessions', async (t) => {
  const fixture = shiftFixture(t);
  adjustService.__setDependenciesForTest({
    sessionManagementService: {
      ...managementService,
      buildBulkSessionDeletePlan: async ({ targets = [] }) => ({
        deletable: targets.map((row) => ({ sessionId: row.sessionId, date: row.sessionDate, label: row.sessionId })),
        blocked: [],
        summary: { selected: targets.length, deletable: targets.length, blocked: 0 }
      }),
      assertSessionScheduleUpdateAllowed: async () => {},
      assertSessionCanDeleteOrThrow: async () => {}
    }
  });
  const preview = await adjustService.buildEnrollmentDeletePreview({
    ...fixture.input,
    canDeleteSessions: true,
    reqUser: {}
  });
  assert.equal(preview.canDelete, false);
  const statusBlocked = preview.sessions.some((row) => (row.blockers || []).some((blocker) => blocker.code === 'SESSION_STATUS'));
  assert.equal(statusBlocked, true);
});

test('buildEnrollmentDeletePreview allows delete when sessions are scheduled and eligible', async (t) => {
  const classData = {
    id: 'CLS_DEL', orgId: 'ORG_1', registrationMode: 'rolling', cycleStartDate: '2026-05-01',
    cycleEndDate: '2026-08-31', enrollment: { maxCapacity: 1 }
  };
  const oldPeriod = period({ orgId: classData.orgId, classId: classData.id, targetSessionCount: 2 });
  const sessions = [
    {
      sessionId: 'SES_A', date: '2026-06-01', startTime: '09:00', endTime: '10:00', status: 'scheduled',
      roster: [{ personId: 'PERSON_1', attendance: 'present' }]
    },
    {
      sessionId: 'SES_B', date: '2026-06-08', startTime: '09:00', endTime: '10:00', status: 'scheduled',
      roster: [{ personId: 'PERSON_1', attendance: 'present' }]
    }
  ];
  adjustService.__setDependenciesForTest({
    scheduleSessionContextService: {
      loadSessionContext: async (_classId, sessionId) => ({
        classData,
        activeOrgId: classData.orgId,
        sessions: structuredClone(sessions),
        session: structuredClone(sessions.find((row) => row.sessionId === sessionId) || sessions[0]),
        studentToPersonMap: new Map([['STU_1', 'PERSON_1']]),
        personById: new Map([['PERSON_1', { displayName: 'Student Full Name' }]]),
        studentRows: [{ id: 'STU_1', personId: 'PERSON_1' }]
      })
    },
    classSessionCapacityService: {
      ...capacityService,
      resolveSessionOneOnOneContext: async () => ({ singleStudentId: 'STU_1', singleStudentPersonId: 'PERSON_1' })
    },
    sessionStatusPolicyService: { ...statusPolicy, getStatusMap: async () => new Map() },
    schoolDataService: {
      fetchAllData: async () => [],
      getClassEnrollmentPeriodsByClassId: async () => [structuredClone(oldPeriod)],
      getClassSessions: async () => structuredClone(sessions)
    },
    classEnrollmentDeleteService: {
      assessEnrollmentDeleteEligibility: async () => ({ canDelete: true, blockReason: '' })
    },
    sessionManagementService: {
      ...managementService,
      buildBulkSessionDeletePlan: async () => ({
        classId: classData.id,
        deletable: sessions.map((row) => ({ sessionId: row.sessionId, date: row.date, label: row.sessionId })),
        blocked: [],
        summary: { selected: 2, deletable: 2, blocked: 0 }
      })
    },
    schoolDependencyService: {
      getSessionActivitySummary: async () => ({ reports: [], caseFiles: [], conductEntries: [], bookCovering: [] })
    },
    bookCoveringReportService: { listSessionBookCoveringReports: async () => [] }
  });
  t.after(() => adjustService.__resetDependenciesForTest());

  const preview = await adjustService.buildEnrollmentDeletePreview({
    classId: classData.id,
    periodId: oldPeriod.id,
    sessionId: 'SES_A',
    canDeleteSessions: true,
    reqUser: {}
  });
  assert.equal(preview.canDelete, true);
  assert.ok(preview.previewHash);
  assert.equal(preview.sessions.length, 2);
});

test('shift preview honors skipHolidays toggle and alternate holiday date fields', async (t) => {
  const fixture = shiftFixture(t, { related: { holidays: [{ holidayDate: '2026-07-01' }] } });
  const skipped = await adjustService.buildShiftStartPreview({ ...fixture.input, skipHolidays: true });
  const included = await adjustService.buildShiftStartPreview({ ...fixture.input, skipHolidays: false });
  assert.equal(skipped.actions[0].after.date, '2026-07-08');
  assert.equal(included.actions[0].after.date, '2026-07-01');
});

test('date caps support earlier start dates, holidays, and reject hour caps on shift-start', async (t) => {
  const fixture = shiftFixture(t, { related: { holidays: [{ date: '2026-05-06' }] } });
  await assert.rejects(
    adjustService.buildShiftStartPreview({ ...fixture.input, newStartDate: '2026-05-06', cap: { type: 'hours', value: 7 } }),
    /Hour-based enrollment caps/
  );
  const sessionsCap = { ...fixture.input, newStartDate: '2026-05-06', cap: { type: 'sessions', value: 5 } };
  const preview = await adjustService.buildShiftStartPreview(sessionsCap);
  assert.equal(preview.canContinue, true);
  assert.equal(preview.actions[0].after.date, '2026-05-13');
  const dates = await adjustService.buildShiftStartPreview({ ...sessionsCap, cap: { type: 'date', value: '2026-05-20' } });
  assert.equal(dates.canContinue, true);
  assert.equal(dates.proposedEndDate, '2026-05-20');
  assert.equal(dates.plannedCount, 2);
});

test('reports, book reports, saved activities, make-up dependencies, and timesheet locks block the entire enrollment', async (t) => {
  const fixture = shiftFixture(t, {
    sessions: [
      { gradebooks: [{ id: 'GB_1' }] },
      { locked: true, lockReason: 'timesheet_approved', lockedTimesheetId: 'TS_1' },
      { status: 'needs_makeup' },
      { makeup: { isMakeup: true, originalClassId: 'CLS_1', originalSessionId: 'SES-CLS_1-0003' } }
    ],
    related: {
      reportAssignments: [{ classId: 'CLS_1', status: 'active', targetRows: [{ targetType: 'session', sessionId: 'SES-CLS_1-0001' }] }],
      reportInstances: [{ classId: 'CLS_1', sessionId: 'SES-CLS_1-0002', status: 'draft' }],
      bookCoveringReports: [{ classId: 'CLS_1', sessionId: 'SES-CLS_1-0002', status: 'draft' }]
    }
  });
  const input = { ...fixture.input, newStartDate: '2026-06-01', startTime: '09:00', durationMinutes: 60, weekdays: [1] };
  const preview = await adjustService.buildShiftStartPreview(input);
  assert.equal(preview.canContinue, false);
  assert.equal(preview.actions[0].action, 'keep');
  assert.deepEqual(new Set(preview.blockers.map(({ code }) => code)), new Set([
    'REPORT_ASSIGNMENT', 'REPORT_INSTANCE', 'BOOK_COVERING_REPORT', 'GRADEBOOK_ACTIVITY', 'MAKEUP_DEPENDENCY', 'TIMESHEET_APPROVED_LOCK'
  ]));
  assert.equal(preview.blockers.filter(({ code }) => code === 'MAKEUP_DEPENDENCY').length, 2);
  await assert.rejects(adjustService.applyShiftStart({ ...input, confirmed: true, previewHash: 'old' }), /Resolve the listed blockers/);
  assert.deepEqual(fixture.writes, []);
});

test('Apply detects a new report after preview and rolls sessions back if the enrollment write fails', async (t) => {
  const fixture = shiftFixture(t, { failPeriod: true });
  const preview = await adjustService.buildShiftStartPreview(fixture.input);
  fixture.related.reportInstances = [{ classId: 'CLS_1', sessionId: fixture.original[0].sessionId }];
  await assert.rejects(adjustService.applyShiftStart({
    ...fixture.input, previewHash: preview.previewHash, confirmed: true
  }), (error) => error.preview.blockers[0].code === 'REPORT_INSTANCE');
  assert.deepEqual(fixture.writes, []);
  delete fixture.related.reportInstances;
  await assert.rejects(adjustService.applyShiftStart({
    ...fixture.input, newStartDate: '2026-07-08', previewHash: preview.previewHash, confirmed: true
  }), /review the latest preview/i);
  assert.deepEqual(fixture.writes, []);
  await assert.rejects(adjustService.applyShiftStart({
    ...fixture.input, previewHash: preview.previewHash, confirmed: true
  }), /Enrollment write failed/);
  assert.deepEqual(fixture.sessions, fixture.original);
  assert.deepEqual(fixture.period, fixture.oldPeriod);
  assert.deepEqual(fixture.writes, ['sessions', 'period', 'sessions']);
});

test('a session write acknowledgement failure restores the ledger without changing the period', async (t) => {
  const fixture = shiftFixture(t, { failSessionAfterWrite: true, sessions: [{ sessionId: 'legacy-existing-session' }] });
  const preview = await adjustService.buildShiftStartPreview(fixture.input);
  assert.equal(preview.actions[0].after.sessionId, 'legacy-existing-session');
  await assert.rejects(adjustService.applyShiftStart({
    ...fixture.input, previewHash: preview.previewHash, confirmed: true
  }), /Session write acknowledgement failed/);
  assert.deepEqual(fixture.sessions, fixture.original);
  assert.deepEqual(fixture.period, fixture.oldPeriod);
  assert.deepEqual(fixture.writes, ['sessions', 'sessions']);
});

test('an enrollment write acknowledgement failure restores the old cap and session schedule', async (t) => {
  const fixture = shiftFixture(t, { failPeriodAfterWrite: true });
  const preview = await adjustService.buildShiftStartPreview(fixture.input);
  await assert.rejects(adjustService.applyShiftStart({
    ...fixture.input, previewHash: preview.previewHash, confirmed: true
  }), /Enrollment write acknowledgement failed/);
  assert.deepEqual(fixture.sessions, fixture.original);
  assert.equal(fixture.period.startDate, fixture.oldPeriod.startDate);
  assert.equal(fixture.period.endDate, fixture.oldPeriod.endDate);
  assert.equal(fixture.period.targetSessionCount, fixture.oldPeriod.targetSessionCount);
  assert.deepEqual(fixture.writes, ['sessions', 'period', 'sessions', 'period']);
});

test('buildTransferPreview scopes enrollment move preview to one period', async (t) => {
  const sourceSessions = [
    { sessionId: 'SES_JUN1', date: '2026-06-01', startTime: '09:00', endTime: '10:00', roster: [] },
    { sessionId: 'SES_JUN8', date: '2026-06-08', startTime: '09:00', endTime: '10:00', roster: [] }
  ];
  const sourcePeriods = [
    period({ id: 'PER_1', studentId: 'STU_1', startDate: '2026-06-01' }),
    period({ id: 'PER_2', studentId: 'STU_2', startDate: '2026-06-01' })
  ];
  let previewMoveCalls = 0;
  let studentFetches = 0;
  moveService.__setDependenciesForTest({
    schoolDataService: {
      getDataById: async (collection, id) => {
        if (collection === 'classes' && id === 'CLS_SOURCE') {
          return { id: 'CLS_SOURCE', orgId: 'ORG_1', title: 'Source', maxCapacity: 1, registrationMode: 'rolling' };
        }
        if (collection === 'classes' && id === 'CLS_TARGET') {
          return { id: 'CLS_TARGET', orgId: 'ORG_1', title: 'Target', maxCapacity: 1, registrationMode: 'rolling', cycleStartDate: '2026-01-01', cycleEndDate: '2026-12-31', primaryTeacherId: 'TCH_1' };
        }
        if (collection === 'students') {
          studentFetches += 1;
          return { displayName: `Student ${id}` };
        }
        if (collection === 'persons') return { displayName: 'Teacher' };
        return null;
      },
      getClassSessions: async (classId) => (classId === 'CLS_SOURCE' ? sourceSessions : []),
      getClassEnrollmentPeriodsByClassId: async (classId) => (classId === 'CLS_SOURCE' ? sourcePeriods : [])
    },
    sessionConflictDetectionService: {
      detectSessionConflicts: async () => []
    },
    enrollmentMoveService: {
      previewMoveEnrollment: async () => {
        previewMoveCalls += 1;
        return {
          canApply: true,
          blockers: [],
          warnings: [],
          previewHash: 'ok',
          summary: 'ok'
        };
      }
    }
  });
  t.after(() => moveService.__resetDependenciesForTest());

  const preview = await adjustService.buildTransferPreview({
    classId: 'CLS_SOURCE',
    targetClassId: 'CLS_TARGET',
    periodId: 'PER_1',
    targetEnrollmentStartDate: '2026-06-08',
    startTime: '10:00',
    studentLabel: 'Known Student',
    sessions: [{ sessionId: 'SES_JUN8', date: '2026-06-08' }],
    reqUser: { id: 'USER_1' }
  });

  assert.equal(previewMoveCalls, 1);
  assert.equal(studentFetches, 0);
  assert.equal(preview.transferSessionCount, 1);
  assert.deepEqual(preview.transferSessionIds, ['SES_JUN8']);
});

test('buildTransferPreview requires class start time and forwards it to move preview', async (t) => {
  let captured = null;
  adjustService.__setDependenciesForTest({
    scheduleMoveSessionsService: {
      parseSelectedSessionIds: () => ['SES_JUN8'],
      buildMovePreview: async (input) => {
        captured = input;
        return {
          canContinue: true,
          transferSessionCount: 1,
          transferSessionIds: ['SES_JUN8']
        };
      }
    }
  });
  t.after(() => adjustService.__resetDependenciesForTest());

  const base = {
    classId: 'CLS_SOURCE',
    targetClassId: 'CLS_TARGET',
    periodId: 'PER_1',
    targetEnrollmentStartDate: '2026-06-08',
    sessions: [{ sessionId: 'SES_JUN8', date: '2026-06-08' }],
    reqUser: { id: 'USER_1' }
  };

  await assert.rejects(
    adjustService.buildTransferPreview(base),
    (error) => error.message.includes('Class start time is required')
  );

  await adjustService.buildTransferPreview({ ...base, startTime: '10:30' });
  assert.equal(captured?.startTime, '10:30');
});

test('transfer preview calendar uses enrollment validity and sessions being moved only', () => {
  const js = read('public/scripts/masterScheduleOneOnOneEnrollmentAdjust.js');
  assert.match(js, /existingEvents:\s*\[\]/);
  assert.match(js, /enrollmentValidityStartDate/);
  assert.match(js, /partialAllClassesReview:\s*false/);
  assert.match(js, /one-on-one-enrollment\/transfer\/preview/);
  assert.match(js, /one-on-one-enrollment\/transfer\/apply/);
  assert.match(js, /startTime:\s*transferStartTimeInputValue\(\)/);
  const calendarJs = read('public/scripts/sessionEnrollmentCalendarModal.js');
  assert.match(calendarJs, /enrollmentTransferPreview/);
  assert.match(calendarJs, /transferValidityStart/);
});

test('classifyMoveEnrollments honors targetEnrollmentStartDate override', () => {
  const rows = moveService.classifyMoveEnrollments({
    periods: [period({ startDate: '2026-06-01' })],
    selectedDates: ['2026-06-08'],
    sourceSessions: [],
    targetEnrollmentStartDate: '2026-06-15'
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].action, 'close_and_open');
  assert.equal(rows[0].newStartDate, '2026-06-15');
  assert.equal(rows[0].closeDate, '2026-06-14');
});

test('scope resolves student when two one-on-one enrollments share class dates', async (t) => {
  const sessions = [
    {
      sessionId: 'SES_A',
      date: '2026-06-01',
      startTime: '09:00',
      endTime: '10:00',
      roster: [{ personId: 'PER_A', attendance: 'present' }]
    },
    {
      sessionId: 'SES_B',
      date: '2026-06-08',
      startTime: '09:00',
      endTime: '10:00',
      roster: [{ personId: 'PER_B', attendance: 'present' }]
    }
  ];
  const classData = { id: 'CLS_MULTI', registrationMode: 'rolling', enrollment: { maxCapacity: 1 }, orgId: 'ORG_1' };
  const periodRows = [
    period({
      id: 'PER_A',
      studentId: 'STU_A',
      personId: 'PER_A',
      startDate: '2026-06-01',
      endDate: '2026-06-30',
      targetSessionCount: 1,
      plannedNotApplicableSessionIds: ['SES_B']
    }),
    period({
      id: 'PER_B',
      studentId: 'STU_B',
      personId: 'PER_B',
      startDate: '2026-06-01',
      endDate: '2026-06-30',
      targetSessionCount: 1,
      plannedNotApplicableSessionIds: ['SES_A']
    })
  ];
  const ctxFactory = (anchorSession) => ({
    activeOrgId: 'ORG_1',
    classData,
    session: anchorSession,
    sessions,
    studentToPersonMap: new Map([['STU_A', 'PER_A'], ['STU_B', 'PER_B']])
  });
  adjustService.__setDependenciesForTest({
    sessionStatusPolicyService: testStatusPolicyService(),
    scheduleSessionContextService: {
      loadSessionContext: async (_classId, sessionId) => {
        const session = sessions.find((row) => row.sessionId === sessionId) || sessions[0];
        return ctxFactory(session);
      }
    },
    schoolDataService: {
      getClassEnrollmentPeriodsByClassId: async () => periodRows,
      getDataById: async () => ({ displayName: 'Student' })
    }
  });
  t.after(() => adjustService.__resetDependenciesForTest());

  const scopeA = await adjustService.buildEnrollmentScopePayload({
    classId: classData.id,
    sessionId: 'SES_A'
  });
  assert.equal(scopeA.studentId, 'STU_A');
  assert.equal(scopeA.periodId, 'PER_A');
  assert.equal(scopeA.clickedSessionInScope, true);

  const scopeB = await adjustService.buildEnrollmentScopePayload({
    classId: classData.id,
    sessionId: 'SES_B'
  });
  assert.equal(scopeB.studentId, 'STU_B');
  assert.equal(scopeB.periodId, 'PER_B');
});

test('adjust enrollment scope panel includes delete action', () => {
  const view = read('MVC/views/school/schedule/partials/scheduleOneOnOneEnrollmentAdjustModal.ejs');
  assert.match(view, /scheduleOneOnOneAdjustTransferStartTime/);
  assert.match(view, /Manage sessions/);
  const calendar = read('MVC/views/school/partials/sessionEnrollmentCalendarModal.ejs');
  assert.match(view, /btn_scheduleOneOnOneAdjustDeleteEnrollment/);
  assert.match(calendar, /btn_sessionEnrollmentDeleteReviewConfirm/);
  assert.match(calendar, /btn_sessionEnrollmentDeleteReviewDetails/);
  assert.match(calendar, /sessionEnrollmentDeleteReviewDetailsModal/);
});

test('adjust enrollment shift panel uses shared stage modal entry points', () => {
  const view = read('MVC/views/school/schedule/partials/scheduleOneOnOneEnrollmentAdjustModal.ejs');
  const scripts = read('MVC/views/school/schedule/partials/personScheduleScriptsAdmin.ejs');
  assert.match(view, /scheduleOneOnOneAdjustShiftSavedPanel/);
  assert.match(view, /scheduleOneOnOneAdjustShiftProposedPanel/);
  assert.doesNotMatch(view, /scheduleOneOnOneAdjustShiftComparison/);
  assert.match(view, /btn_scheduleOneOnOneAdjustEditShiftSettings/);
  assert.doesNotMatch(view, /scheduleOneOnOneAdjustShiftFields/);
  assert.doesNotMatch(view, /scheduleOneOnOneAdjustLimitModeHours/);
  assert.doesNotMatch(view, /btn_scheduleOneOnOneAdjustViewShiftPreview/);
  assert.doesNotMatch(view, /scheduleOneOnOneAdjustShiftPreviewTableWrap/);
  assert.match(scripts, /sessionEnrollmentStageModal\.js/);
});

test('shift-start preview does not block on sibling enrollment date overlap for in-scope sessions', async (t) => {
  const classData = {
    id: 'CLS_1',
    orgId: 'ORG_1',
    registrationMode: 'rolling',
    cycleStartDate: '2027-01-01',
    cycleEndDate: '2027-12-31',
    enrollment: { maxCapacity: 1 }
  };
  const periodA = period({
    id: 'PER_A',
    studentId: 'STU_A',
    orgId: 'ORG_1',
    classId: 'CLS_1',
    startDate: '2027-01-01',
    endDate: '2027-03-31',
    targetSessionCount: 4
  });
  const periodB = period({
    id: 'PER_B',
    studentId: 'STU_B',
    orgId: 'ORG_1',
    classId: 'CLS_1',
    startDate: '2027-01-01',
    endDate: '2027-03-31',
    targetSessionCount: 4
  });
  const sessions = [
    {
      sessionId: 'SES_A1',
      date: '2027-01-04',
      startTime: '11:00',
      endTime: '14:00',
      status: 'scheduled',
      roster: [{ personId: 'PER_A' }]
    },
    {
      sessionId: 'SES_A2',
      date: '2027-01-06',
      startTime: '11:00',
      endTime: '14:00',
      status: 'scheduled',
      roster: [{ personId: 'PER_A' }]
    },
    {
      sessionId: 'SES_B1',
      date: '2027-01-04',
      startTime: '15:00',
      endTime: '16:00',
      status: 'scheduled',
      roster: [{ personId: 'PER_B' }]
    }
  ];
  adjustService.__setDependenciesForTest({
    scheduleSessionContextService: {
      loadSessionContext: async (_classId, sessionId) => ({
        classData,
        activeOrgId: classData.orgId,
        sessions: structuredClone(sessions),
        session: structuredClone(sessions.find((row) => row.sessionId === sessionId)),
        studentToPersonMap: new Map([['STU_A', 'PER_A'], ['STU_B', 'PER_B']]),
        personById: new Map(),
        studentRows: [
          { id: 'STU_A', personId: 'PER_A' },
          { id: 'STU_B', personId: 'PER_B' }
        ]
      })
    },
    classSessionCapacityService: capacityService,
    sessionStatusPolicyService: {
      ...statusPolicy,
      getStatusMap: async () => new Map()
    },
    schoolDataService: {
      fetchAllData: async () => [],
      getClassSessions: async () => structuredClone(sessions),
      getClassEnrollmentPeriodsByClassId: async () => [structuredClone(periodA), structuredClone(periodB)]
    },
    sessionManagementService: {
      ...managementService,
      assertSessionScheduleUpdateAllowed: async () => {},
      assertSessionCanDeleteOrThrow: async () => {}
    },
    sessionConflictDetectionService: { evaluateEnrollmentGapBatchConflicts: async () => ({ allConflicts: [] }) },
    classEnrollmentPeriodService: { updatePeriod: async () => structuredClone(periodA) },
    schoolIndexService: { rebuildIndexesForClass: async () => {} }
  });
  t.after(() => adjustService.__resetDependenciesForTest());

  const preview = await adjustService.buildShiftStartPreview({
    classId: classData.id,
    periodId: periodA.id,
    anchorSessionId: 'SES_A1',
    newStartDate: '2027-01-01',
    startTime: '10:00',
    durationMinutes: 180,
    weekdays: [1, 3],
    cap: { type: 'sessions', value: 4 },
    canDeleteSessions: true
  });

  const ownership = (preview.blockers || []).filter((row) => row.code === 'OWNERSHIP_CONFLICT');
  const overlap = (preview.blockers || []).filter((row) => row.code === 'OVERLAPPING_ENROLLMENT');
  assert.equal(ownership.length, 0, JSON.stringify(preview.blockers));
  assert.equal(overlap.length, 0, JSON.stringify(preview.blockers));
});

test('mapOneOnOneShiftFormToApi builds shift-start payload', () => {
  const window = {};
  const ctx = vm.createContext({ window, global: window, document: { getElementById: () => null, addEventListener() {} } });
  vm.runInContext(read('public/scripts/masterScheduleOneOnOneEnrollmentAdjust.js'), ctx);
  vm.runInContext('global.installMasterScheduleOneOnOneEnrollmentAdjust({});', ctx);
  const payload = vm.runInContext(`global.mapOneOnOneShiftFormToApi({
      classId: 'CLS_1', periodId: 'PER_1', sessionId: 'SES_1'
    }, {
      startDate: '2026-06-01',
      startTime24: '09:00',
      durationHours: 1.5,
      weekdays: [1, 3],
      limitMode: 'count',
      count: 4,
      skipHolidays: true
    });`, ctx);
  assert.equal(payload.classId, 'CLS_1');
  assert.equal(payload.durationMinutes, 90);
  assert.equal(JSON.stringify(payload.weekdays), '[1,3]');
  assert.equal(payload.cap.type, 'sessions');
  assert.equal(payload.cap.value, '4');
});

test('admin schedule bundle includes one-on-one adjust assets', () => {
  const routes = read('MVC/routes/scheduleRoutes.js');
  assert.match(routes, /\/api\/one-on-one-enrollment\/scope/);
  assert.match(routes, /\/api\/one-on-one-enrollment\/shift-start\/preview/);
  assert.match(routes, /\/api\/one-on-one-enrollment\/transfer\/preview/);
  assert.match(routes, /\/api\/one-on-one-enrollment\/transfer\/apply/);
  assert.match(routes, /\/api\/one-on-one-enrollment\/delete\/preview/);
  assert.match(routes, /\/api\/one-on-one-enrollment\/delete\/apply/);
  const view = read('MVC/views/school/schedule/partials/personScheduleSessionContextMenuAdmin.ejs');
  const adminView = read('MVC/views/school/schedule/personScheduleAdmin.ejs');
  const scripts = read('MVC/views/school/schedule/partials/personScheduleScriptsAdmin.ejs');
  const viewer = read('public/scripts/masterScheduleViewer.js');
  assert.match(view, /btn_scheduleSessionContextOneOnOneAdjust/);
  assert.match(view, /<span>Adjust Enrollment<\/span>/);
  assert.match(adminView, /scheduleOneOnOneEnrollmentAdjustModal/);
  assert.match(scripts, /masterScheduleOneOnOneEnrollmentAdjust\.js/);
  assert.match(viewer, /installMasterScheduleOneOnOneEnrollmentAdjust/);
  assert.match(viewer, /scheduleEventIsRollingOneOnOneClassSession/);
  assert.match(view, /btn_scheduleSessionContextEnrollStudent/);
  assert.match(view, /<span>Enroll Student<\/span>/);
  assert.match(viewer, /scheduleEventIsRollingGroupClassSession/);
});

test('schedule reviews share Week and List cards and preserve each entry point’s actions', async () => {
  const view = read('MVC/views/school/schedule/partials/scheduleOneOnOneEnrollmentAdjustModal.ejs')
    + read('MVC/views/school/partials/sessionEnrollmentCalendarModal.ejs');
  let activeElement;
  function makeElement(id) {
    const classes = new Set();
    const listeners = new Map();
    const attributes = new Map();
    return {
      id,
      innerHTML: '',
      dataset: {},
      value: '',
      checked: false,
      style: { setProperty() {} },
      classList: {
        add: (...names) => names.forEach((name) => classes.add(name)),
        remove: (...names) => names.forEach((name) => classes.delete(name)),
        toggle: (name, force) => (force !== undefined ? (force ? classes.add(name) : classes.delete(name)) : (classes.has(name) ? classes.delete(name) : classes.add(name))),
        contains: (name) => classes.has(name)
      },
      addEventListener(type, listener, options = {}) {
        if (!listeners.has(type)) listeners.set(type, new Map());
        listeners.get(type).set(listener, options.once === true);
      },
      removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
      dispatch(type, event = {}) {
        for (const [listener, once] of [...(listeners.get(type) || [])]) {
          if (once) listeners.get(type).delete(listener);
          listener(event);
        }
      },
      click() { this.dispatch('click'); },
      focus: () => { activeElement = id; },
      setAttribute: (key, value) => attributes.set(key, value),
      getAttribute: (key) => attributes.get(key),
      contains: () => false,
      querySelector: () => null,
      querySelectorAll: () => [],
      matches: () => false,
      closest: () => null
    };
  }
  const elements = Object.fromEntries([...view.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, makeElement(id)]));
  const scheduleModal = elements.scheduleOneOnOneEnrollmentAdjustModal;
  const sharedModal = elements.sessionEnrollmentCalendarModal;
  const calendarDialog = makeElement('calendarDialog');
  const listView = makeElement('listView');
  const weekView = makeElement('weekView');
  const timelineView = makeElement('timelineView');
  const viewModeGroup = makeElement('viewModeGroup');
  sharedModal.querySelector = (selector) => selector === '.modal-dialog' ? calendarDialog : null;
  listView.setAttribute('data-session-picker-view', 'singleDay');
  weekView.setAttribute('data-session-picker-view', 'vertical');
  timelineView.setAttribute('data-session-picker-view', 'timeline');
  viewModeGroup.querySelector = (selector) => selector === '[data-session-picker-view="timeline"]' ? timelineView : null;
  const modalFor = (el) => ({
    _config: {},
    show() { el.classList.add('show'); el.dispatch('shown.bs.modal'); },
    hide() { el.classList.remove('show'); el.dispatch('hidden.bs.modal'); }
  });
  const rows = [
    { sessionId: 'SES_1', date: '2026-06-01', startTime: '09:00', endTime: '10:00' },
    { sessionId: 'SES_2', date: '2026-06-03', startTime: '10:30', endTime: '11:00' },
    { sessionId: 'SES_3', date: '2026-06-15', startTime: '23:30', endTime: '23:55' }
  ];
  const requests = [];
  const alerts = [];
  const window = { bootstrap: { Modal: { getOrCreateInstance: modalFor } } };
  const context = vm.createContext({
    window,
    document: {
      getElementById: (id) => elements[id], body: makeElement('body'), addEventListener() {},
      querySelector: (selector) => (selector.endsWith(' .session-enrollment-viewmode-group') ? viewModeGroup : null),
      querySelectorAll: (selector) => selector === '[data-session-picker-view]' ? [listView, weekView, timelineView] : []
    },
    ResizeObserver: class { observe() {} },
    requestAnimationFrame: (callback) => callback(),
    setTimeout: (callback) => callback(),
    fetch: async (url, options) => {
      if (url.startsWith('/school/holidays/api/range')) return { ok: true, json: async () => ({ holidays: [] }) };
      if (String(url).includes('/session-window')) {
        return {
          ok: true,
          json: async () => ({
            status: 'success',
            data: {
              startDate: '2026-06-01',
              endDate: '2026-06-30',
              targetSessionCount: 3,
              targetHours: 0,
              sessions: rows.map((row) => ({
                sessionId: row.sessionId,
                date: row.date,
                startTime: row.startTime,
                endTime: row.endTime,
                attendance: 'present',
                marked: false
              }))
            }
          })
        };
      }
      const body = JSON.parse(options.body);
      requests.push({ url, body });
      if (body.sessionId === 'FAIL') {
        return { ok: false, json: async () => ({ status: 'error', message: 'Could not resolve the student for this one-on-one session.' }) };
      }
      const sessions = body.sessionId === 'EMPTY' ? [] : rows;
      return { ok: true, json: async () => ({ status: 'success', data: {
        studentLabel: 'Sample Student', classTitle: 'One-on-one English', classId: body.classId,
        periodId: body.sessionId === 'EMPTY' ? '' : 'PER_1',
        studentId: 'STU_1',
        sessionId: body.sessionId,
        sessionDate: '2026-06-01',
        enrollmentStartDate: '2026-06-01', enrollmentEndDate: '2026-06-30',
        cycleEndDate: '2026-06-30',
        targetSessionCount: 3,
        targetHours: 0,
        sessionsInScope: sessions,
        firstSessionInScope: sessions[0], lastSessionInScope: sessions.at(-1),
        clickedSessionInScope: true
      } }) };
    }
  });
  vm.runInContext(read('public/scripts/sessionCalendarCore.js'), context);
  const viewer = read('public/scripts/masterScheduleViewer.js');
  const rendererStart = viewer.indexOf('    function buildSchedulePartialClassReviewTimeHtml(');
  const rendererEnd = viewer.indexOf('    function buildSchedulePositionedBlockHtml(', rendererStart);
  assert.ok(rendererStart >= 0 && rendererEnd > rendererStart);
  vm.runInContext(`
    const global = window;
    const { escapeHtml, formatClockTime, formatClockTimeRange } = window.SessionCalendarCore;
    const formatScheduleCompactClock = (time) => formatClockTime(time, { alwaysShowMinutes: true, omitPeriod: true });
    const formatScheduleClockRange = formatClockTimeRange;
    const sessionStatusMetaMap = new Map();
    const scheduleEventRoleClass = () => 'role-teacher';
    const scheduleEventShowsOneOnOneStudentName = (event) => event.isOneOnOneClass;
    const resolveScheduleSoloStudentDisplayName = (event) => event.soloStudentName;
    const buildScheduleEventTooltip = (event) => event.title;
    const scheduleStatusTipStyle = () => ({ bg: '', fg: '', border: '' });
    const mergeScheduleBlockLayoutStyle = (style) => style;
    const buildScheduleSessionSelectedClass = () => '';
    const buildScheduleSessionUnselectableClass = () => '';
    const buildScheduleClassFilterMutedClass = () => '';
    const buildScheduleSelectionControlHtml = () => '<input data-schedule-session-select>';
    const buildScheduleSessionContextDataAttrs = (event) => 'data-schedule-session-key="saved" data-session-id="' + event.sessionId + '"';
    const buildScheduleDraftResizeHandlesHtml = () => '<span data-resize-edge="top"></span>';
    window.ScheduleDraftSessionMenu = { buildDraftSelectHtml: () => '<input data-schedule-draft-select>' };
    ${viewer.slice(rendererStart, rendererEnd)}
    window.MasterScheduleViewerSessionContext = { buildReviewSessionCardHtml: buildScheduleReviewSessionCardHtml };
  `, context);
  vm.runInContext(read('public/scripts/sessionEnrollmentCalendarModal.js'), context);
  vm.runInContext(read('public/scripts/masterScheduleOneOnOneEnrollmentAdjust.js'), context);
  window.installMasterScheduleOneOnOneEnrollmentAdjust({
    escapeHtml: window.SessionCalendarCore.escapeHtml,
    uiAlert: (message) => alerts.push(message),
    showBootstrapModal: (el) => modalFor(el).show(),
    hideBootstrapModal: (el) => modalFor(el).hide(),
    sessionEnrollmentStageModal: { open() {}, hide() {} }
  });
  window.openOneOnOneEnrollmentAdjustForSession({ classId: 'CLASS1', sessionId: 'SES_1' });
  await flushEvents();

  const viewButton = elements.btn_scheduleOneOnOneAdjustViewSessions;
  const calendar = elements.sessionEnrollmentCalendarHost;
  const summary = elements.sessionEnrollmentCalendarSummary;
  const save = elements.btn_sessionEnrollmentCalendarSave;
  const clear = elements.btn_sessionEnrollmentCalendarClear;
  assert.match(elements.scheduleOneOnOneAdjustScopeSummary.innerHTML, /Sample Student.*One-on-one English.*Sessions in plan<\/dt><dd[^>]*>3/s);
  assert.equal(sharedModal.classList.contains('show'), false);
  assert.equal(viewButton.disabled, false);

  viewButton.click();
  await flushEvents();
  assert.equal(scheduleModal.classList.contains('show'), false);
  assert.equal(sharedModal.classList.contains('show'), true);
  assert.equal(elements.sessionEnrollmentCalendarModalTitle.textContent, 'Manage enrollment sessions');
  assert.equal(save.classList.contains('d-none'), true);
  assert.equal(clear.classList.contains('d-none'), true);
  modalFor(sharedModal).hide();
  await flushEvents();
  assert.equal(scheduleModal.classList.contains('show'), true);
  assert.equal(activeElement, 'btn_scheduleOneOnOneAdjustViewSessions');
  assert.ok(requests.length >= 1);
  assert.deepEqual(requests[0], {
    url: '/school/schedules/api/one-on-one-enrollment/scope', body: { classId: 'CLASS1', sessionId: 'SES_1' }
  });

  window.openOneOnOneEnrollmentAdjustForSession({ classId: 'CLASS2', sessionId: 'EMPTY' });
  await flushEvents();
  assert.equal(viewButton.disabled, true);
  assert.match(elements.scheduleOneOnOneAdjustScopeSummary.innerHTML, /Sessions in plan<\/dt><dd[^>]*>0/);
  assert.deepEqual(alerts, []);

  window.openOneOnOneEnrollmentAdjustForSession({ classId: 'CLASS3', sessionId: 'FAIL' });
  await flushEvents();
  assert.equal(scheduleModal.classList.contains('show'), false);
  assert.match(alerts.at(-1), /Could not resolve the student/);
  assert.doesNotMatch(elements.scheduleOneOnOneAdjustScopeSummary.innerHTML, /Sample Student/);
  assert.equal(elements.scheduleOneOnOneAdjustScopePanel.classList.contains('d-none'), true);

  modalFor(scheduleModal).hide();
  window.SessionEnrollmentCalendarModal.open({
    mode: 'scheduleReview', reviewKind: 'staged', classId: 'CLASS1', startDate: '2026-06-01', endDate: '2026-06-15',
    sessionsToCreate: [rows[0]]
  });
  await flushEvents();
  assert.equal(elements.sessionEnrollmentCalendarModalTitle.textContent, 'Review staged sessions');
  assert.equal(elements.btn_sessionEnrollmentCalendarDismiss.textContent, 'Cancel');
  assert.equal(save.classList.contains('d-none'), false);
  assert.equal(save.textContent, 'Approve');
  assert.equal(weekView.getAttribute('aria-pressed'), 'true');
  assert.match(calendar.innerHTML, /is-partial-class-review-compact.*is-staged/);
  assert.match(calendar.innerHTML, /session-cal-day-badge-staged|is-staged/);
  assert.doesNotMatch(calendar.innerHTML, /data-resize-edge="top"/);
  listView.click();
  assert.match(calendar.innerHTML, /session-cal-class-review-list-card.*is-staged/);
  assert.doesNotMatch(calendar.innerHTML, /data-schedule-draft-select|data-resize-edge|data-schedule-session-key/);
  save.click();
  assert.equal(sharedModal.classList.contains('show'), false);
  const extendGroup = elements.sessionEnrollmentClassReviewWeekExtendGroup;
  const existing = [
    { ...rows[0], classId: 'CLASS1', hasExpectedEnrollment: true },
    { ...rows[1], classId: 'CLASS2', hasExpectedEnrollment: false }
  ];
  window.SessionEnrollmentCalendarModal.open({
    mode: 'scheduleReview', reviewKind: 'class', classId: 'ALL_CLASSES', startDate: '2026-06-01', endDate: '2026-06-07',
    existingEvents: existing, partialAllClassesReview: true, filterNoEnrollmentOnly: true,
    resolveExistingEventsForReview: () => existing,
    onExtendLoadedWeek: async ({ direction, startDate }) => {
      assert.equal(direction, 'after');
      existing.push({ ...rows[2], classId: 'CLASS2', hasExpectedEnrollment: false });
      return { startDate, endDate: '2026-06-15' };
    }
  });
  await flushEvents();
  assert.equal(elements.sessionEnrollmentCalendarModalTitle.textContent, 'Review schedule (all classes) (no enrollment)');
  assert.equal(extendGroup.classList.contains('d-none'), false);
  assert.equal(save.classList.contains('d-none'), true);
  assert.equal(weekView.getAttribute('aria-pressed'), 'true');
  assert.match(calendar.innerHTML, /is-partial-class-review-compact/);
  assert.match(calendar.innerHTML, /data-schedule-session-select/);
  assert.doesNotMatch(calendar.innerHTML, /data-session-id="SES_1"/);
  listView.click();
  elements.btn_sessionEnrollmentClassReviewWeekAfter.click();
  await flushEvents();
  assert.equal(listView.getAttribute('aria-pressed'), 'true');
  assert.equal((calendar.innerHTML.match(/session-cal-class-review-list-card/g) || []).length, 2);
  assert.match(calendar.innerHTML, /data-session-id="SES_3"/);
});
