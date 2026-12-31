const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const ejs = require('ejs');

const service = require('../MVC/services/school/masterScheduleSessionCreatorService');
const alignmentService = require('../MVC/services/school/rollingEnrollmentSessionAlignmentService');
const schoolDataService = require('../MVC/services/school/schoolDataService');
const classEnrollmentReadService = require('../MVC/services/school/classEnrollmentReadService');
const sessionConflictDetectionService = require('../MVC/services/school/sessionConflictDetectionService');

const root = path.join(__dirname, '..');
const repoRoot = path.join(root, '..', '..');

function rollingGroupClass(overrides = {}) {
  return {
    id: 'CLASS_GROUP_01',
    orgId: 'ORG_01',
    title: 'PM Group ESL',
    registrationMode: 'rolling',
    enrollment: { maxCapacity: 12 },
    cycleStartDate: '2026-01-01',
    cycleEndDate: '2026-06-30',
    instructors: [{ personId: 'TEACH_01', name: 'Jane Doe', status: 'active' }],
    allowedProgramTerms: [{ programId: 'PROG_01', programName: 'ESL Core' }],
    schedule: {
      current: {
        startTime: '13:00',
        endTime: '15:00',
        daysOfWeek: [1, 3, 5]
      }
    },
    ...overrides
  };
}

test('validateBulkInputs rejects missing dates and class ids', () => {
  assert.throws(() => service.validateBulkInputs({}), /Start date and end date/);
  assert.throws(
    () => service.validateBulkInputs({ startDate: '2026-02-01', endDate: '2026-01-01', daysOfWeek: [1], classIds: ['A'] }),
    /on or before/
  );
  assert.throws(
    () => service.validateBulkInputs({
      startDate: '2026-01-05',
      endDate: '2026-01-12',
      daysOfWeek: [1, 3],
      classIds: ['CLASS_01'],
      skipHolidays: true
    }),
    /start and end time/
  );
  const ok = service.validateBulkInputs({
    startDate: '2026-01-05',
    endDate: '2026-01-12',
    daysOfWeek: [1, 3],
    classIds: ['CLASS_01'],
    skipHolidays: true,
    classTimes: [{ classId: 'CLASS_01', startTime: '10:00', endTime: '11:00' }]
  });
  assert.equal(ok.startDate, '2026-01-05');
  assert.equal(ok.skipHolidays, true);
  assert.equal(ok.classTimeMap.get('CLASS_01').startTime, '10:00');
});

test('cycle extension preflight warns only when cycle end is set and too early', () => {
  assert.equal(service.classNeedsCycleEndExtensionOnBatch('', '2027-06-30'), false);
  assert.equal(service.classNeedsCycleEndExtensionOnBatch('2026-12-31', '2027-06-30'), true);
  assert.equal(service.classNeedsCycleEndExtensionOnBatch('2027-06-30', '2027-06-30'), false);
  assert.equal(service.formatCycleExtensionPreflightWarning('', '2027-06-30'), '');
  const message = service.formatCycleExtensionPreflightWarning('2026-06-30', '2027-06-30');
  assert.match(message, /does not cover all new sessions/);
  assert.match(message, /extended to 2027-06-30/);
  assert.doesNotMatch(message, /not set/i);
});

test('resolveUsualSessionTimes prefers schedule then most common session pair', () => {
  const scheduled = rollingGroupClass();
  const fromSchedule = service.resolveUsualSessionTimes(scheduled, []);
  assert.equal(fromSchedule.timeSource, 'schedule');
  assert.equal(fromSchedule.startTime, '13:00');
  assert.equal(fromSchedule.endTime, '15:00');

  const noSchedule = rollingGroupClass({
    schedule: { current: {} }
  });
  const sessions = [
    { startTime: '09:00', endTime: '10:00' },
    { startTime: '09:00', endTime: '10:00' },
    { startTime: '14:00', endTime: '16:00' }
  ];
  const fromSessions = service.resolveUsualSessionTimes(noSchedule, sessions);
  assert.equal(fromSessions.timeSource, 'sessions');
  assert.equal(fromSessions.startTime, '09:00');
  assert.equal(fromSessions.endTime, '10:00');
  assert.equal(fromSessions.sessionTimeSampleCount, 2);

  const empty = service.resolveUsualSessionTimes(noSchedule, []);
  assert.equal(empty.timeSource, 'none');
  assert.equal(empty.startTime, '');
  assert.equal(empty.endTime, '');
});

test('classMatchesProgramFilter requires overlap on allowed program terms', () => {
  const classData = rollingGroupClass();
  assert.equal(service.classMatchesProgramFilter(classData, ['PROG_01']), true);
  assert.equal(service.classMatchesProgramFilter(classData, ['PROG_OTHER']), false);
});

test('resolveHolidayExceptionDates returns dates in range when skip enabled', async (t) => {
  const fetchAll = schoolDataService.fetchAllData;
  t.after(() => {
    schoolDataService.fetchAllData = fetchAll;
  });
  schoolDataService.fetchAllData = async (type) => {
    if (type === 'holidays') {
      return [
        { date: '2026-01-05' },
        { date: '2026-02-01' }
      ];
    }
    return [];
  };
  const dates = await service.resolveHolidayExceptionDates({
    reqUser: {},
    startDate: '2026-01-01',
    endDate: '2026-01-31',
    skipHolidays: true
  });
  assert.deepEqual(dates, ['2026-01-05']);
  const skipped = await service.resolveHolidayExceptionDates({
    reqUser: {},
    startDate: '2026-01-01',
    endDate: '2026-01-31',
    skipHolidays: false
  });
  assert.deepEqual(skipped, []);
});

test('listEligibleClassesForPrograms filters by program and period enrollment', async (t) => {
  const classRow = rollingGroupClass();
  const wrongProgram = rollingGroupClass({
    id: 'CLASS_OTHER_PROG',
    allowedProgramTerms: [{ programId: 'PROG_99' }]
  });
  const oneOnOne = rollingGroupClass({ id: 'CLASS_1ON1', enrollment: { maxCapacity: 1 } });

  const fetchAll = schoolDataService.fetchAllData;
  const getSessions = schoolDataService.getClassSessions;
  const listActive = classEnrollmentReadService.listActiveStudentIdsForClass;
  t.after(() => {
    schoolDataService.fetchAllData = fetchAll;
    schoolDataService.getClassSessions = getSessions;
    classEnrollmentReadService.listActiveStudentIdsForClass = listActive;
  });
  schoolDataService.getClassSessions = async () => [];

  schoolDataService.fetchAllData = async (type) => {
    if (type === 'classes') return [classRow, wrongProgram, oneOnOne];
    if (type === 'teachers') {
      return [{ personId: 'TEACH_01', orgId: 'ORG_01', status: 'active' }];
    }
    return [];
  };
  classEnrollmentReadService.listActiveStudentIdsForClass = async ({ classId }) => {
    const id = String(classId || '');
    if (id === 'CLASS_GROUP_01') return { studentIds: new Set(['STU_1', 'STU_2']) };
    return { studentIds: new Set() };
  };

  const result = await service.listEligibleClassesForPrograms({
    activeOrgId: 'ORG_01',
    reqUser: { activeOrgId: 'ORG_01' },
    startDate: '2026-01-05',
    endDate: '2026-01-12',
    programIds: ['PROG_01'],
    programLabelById: new Map([['PROG_01', 'ESL Core']])
  });
  assert.equal(result.classes.length, 1);
  assert.equal(result.classes[0].classId, 'CLASS_GROUP_01');
  assert.deepEqual(result.classes[0].programLabels, ['ESL Core']);
  assert.equal(result.classes[0].timeSource, 'schedule');
  assert.equal(result.classes[0].startTime, '13:00');
});

test('listEligibleClassesForClassIds hydrates selected ids and marks ineligible rows', async (t) => {
  const classRow = rollingGroupClass();
  const wrongProgram = rollingGroupClass({
    id: 'CLASS_OTHER_PROG',
    allowedProgramTerms: [{ programId: 'PROG_99' }]
  });
  const oneOnOne = rollingGroupClass({ id: 'CLASS_1ON1', enrollment: { maxCapacity: 1 } });

  const fetchAll = schoolDataService.fetchAllData;
  const getSessions = schoolDataService.getClassSessions;
  const listActive = classEnrollmentReadService.listActiveStudentIdsForClass;
  t.after(() => {
    schoolDataService.fetchAllData = fetchAll;
    schoolDataService.getClassSessions = getSessions;
    classEnrollmentReadService.listActiveStudentIdsForClass = listActive;
  });
  schoolDataService.getClassSessions = async () => [];

  schoolDataService.fetchAllData = async (type) => {
    if (type === 'classes') return [classRow, wrongProgram, oneOnOne];
    if (type === 'teachers') {
      return [{ personId: 'TEACH_01', orgId: 'ORG_01', status: 'active' }];
    }
    return [];
  };
  classEnrollmentReadService.listActiveStudentIdsForClass = async ({ classId }) => {
    const id = String(classId || '');
    if (id === 'CLASS_GROUP_01') return { studentIds: new Set(['STU_1']) };
    return { studentIds: new Set() };
  };

  const zeroEnrollResult = await service.listEligibleClassesForClassIds({
    activeOrgId: 'ORG_01',
    reqUser: { activeOrgId: 'ORG_01' },
    startDate: '2026-01-05',
    endDate: '2026-01-12',
    classIds: ['CLASS_OTHER_PROG']
  });
  assert.equal(zeroEnrollResult.classes[0]?.selectable, true);
  assert.equal(zeroEnrollResult.classes[0]?.enrollmentCount, 0);

  const result = await service.listEligibleClassesForClassIds({
    activeOrgId: 'ORG_01',
    reqUser: { activeOrgId: 'ORG_01' },
    startDate: '2026-01-05',
    endDate: '2026-01-12',
    classIds: ['CLASS_GROUP_01', 'CLASS_1ON1', 'CLASS_MISSING']
  });
  assert.equal(result.classes.length, 3);
  const byId = new Map(result.classes.map((row) => [row.classId, row]));
  assert.equal(byId.get('CLASS_GROUP_01')?.selectable, true);
  assert.equal(byId.get('CLASS_1ON1')?.selectable, false);
  assert.match(byId.get('CLASS_1ON1')?.ineligibleReason || '', /rolling group/i);
  assert.equal(byId.get('CLASS_MISSING')?.selectable, false);
});

test('listEligibleClassChoicesForSessionCreator lists rolling group classes with active teachers', async (t) => {
  const classRow = rollingGroupClass();
  const oneOnOne = rollingGroupClass({ id: 'CLASS_1ON1', enrollment: { maxCapacity: 1 } });
  const fetchAll = schoolDataService.fetchAllData;
  t.after(() => { schoolDataService.fetchAllData = fetchAll; });
  schoolDataService.fetchAllData = async (type) => {
    if (type === 'classes') return [classRow, oneOnOne];
    if (type === 'teachers') return [{ personId: 'TEACH_01', orgId: 'ORG_01', status: 'active' }];
    return [];
  };
  const { classChoices } = await service.listEligibleClassChoicesForSessionCreator({
    activeOrgId: 'ORG_01',
    reqUser: { activeOrgId: 'ORG_01' }
  });
  assert.equal(classChoices.length, 1);
  assert.equal(classChoices[0].classId, 'CLASS_GROUP_01');
});

test('preflightBulk reports skipped existing dates and merges holiday exceptions', async (t) => {
  const classData = rollingGroupClass();
  const preview = alignmentService.previewGapBatchSessions;
  const conflicts = sessionConflictDetectionService.evaluateEnrollmentGapBatchConflicts;
  const getSessions = schoolDataService.getClassSessions;
  const fetchAll = schoolDataService.fetchAllData;

  t.after(() => {
    alignmentService.previewGapBatchSessions = preview;
    sessionConflictDetectionService.evaluateEnrollmentGapBatchConflicts = conflicts;
    schoolDataService.getClassSessions = getSessions;
    schoolDataService.fetchAllData = fetchAll;
  });

  schoolDataService.fetchAllData = async (type) => {
    if (type === 'classes') return [classData];
    if (type === 'teachers') return [{ personId: 'TEACH_01', orgId: 'ORG_01', status: 'active' }];
    if (type === 'holidays') return [{ date: '2026-01-07' }];
    return [];
  };
  schoolDataService.getClassSessions = async () => [
    { sessionId: 'SES_1', date: '2026-01-05', startTime: '13:00', endTime: '15:00' }
  ];
  alignmentService.previewGapBatchSessions = async ({ batchSpec }) => {
    const proposed = alignmentService.generateBatchSessionRows({
      classData,
      existingSessions: [{ sessionId: 'SES_1', date: '2026-01-05', startTime: '13:00', endTime: '15:00' }],
      batchSpec
    });
    return {
      proposedSessions: proposed,
      existingSessions: [{ sessionId: 'SES_1', date: '2026-01-05', startTime: '13:00', endTime: '15:00' }]
    };
  };
  sessionConflictDetectionService.evaluateEnrollmentGapBatchConflicts = async () => ({
    hasConflicts: false,
    allConflicts: [],
    teacherConflicts: [],
    rosterStudentConflicts: [],
    enrollingStudentConflicts: []
  });

  const result = await service.preflightBulk({
    activeOrgId: 'ORG_01',
    reqUser: { activeOrgId: 'ORG_01' },
    startDate: '2026-01-05',
    endDate: '2026-01-12',
    daysOfWeek: [1, 3],
    classIds: ['CLASS_GROUP_01'],
    programIds: ['PROG_01'],
    skipHolidays: true,
    classTimes: [{ classId: 'CLASS_GROUP_01', startTime: '13:00', endTime: '15:00' }]
  });

  assert.equal(result.holidayDatesSkippedCount, 1);
  const row = result.perClass[0];
  assert.ok(row.skippedExistingCount >= 1);
});

test('admin schedule view wires Session Creator wizard and routes', () => {
  const adminView = fs.readFileSync(
    path.join(root, 'MVC/views/school/schedule/personScheduleAdmin.ejs'),
    'utf8'
  );
  const modalView = fs.readFileSync(
    path.join(root, 'MVC/views/school/schedule/partials/masterScheduleSessionCreatorModal.ejs'),
    'utf8'
  );
  const scripts = fs.readFileSync(
    path.join(root, 'MVC/views/school/schedule/partials/personScheduleScriptsAdmin.ejs'),
    'utf8'
  );
  const clientJs = fs.readFileSync(
    path.join(root, 'public/scripts/masterScheduleSessionCreatorModal.js'),
    'utf8'
  );
  const routes = fs.readFileSync(path.join(root, 'MVC/routes/scheduleRoutes.js'), 'utf8');

  assert.match(adminView, /btn_masterScheduleSessionCreator/);
  assert.match(modalView, /data-bs-backdrop="static"/);
  assert.match(modalView, /data-bs-keyboard="false"/);
  assert.match(modalView, /msscSkipHolidays/);
  assert.match(modalView, /schedule-one-on-one-adjust-shell/);
  assert.match(modalView, /msscStepTargets/);
  assert.match(modalView, /msscTargetModePrograms/);
  assert.match(modalView, /msscPickClassesBtn/);
  assert.match(modalView, /Add classes/);
  assert.doesNotMatch(modalView, /msscStepClasses[\s\S]*Programs/);
  assert.match(modalView, /mssc-col-enroll/);
  assert.match(modalView, /mssc-preflight-table/);
  assert.match(clientJs, /renderPreflightCount/);
  assert.match(modalView, /mssc-col-time/);
  assert.match(clientJs, /data-mssc-start/);
  assert.match(clientJs, /collectClassTimesForIds/);
  assert.match(clientJs, /ProgramRegistrationProgramPicker/);
  assert.match(clientJs, /targetMode/);
  assert.match(clientJs, /openClassPicker/);
  assert.match(clientJs, /loadClassesForTargets/);
  assert.match(clientJs, /runKnownClassPreflightFromSetup/);
  assert.match(clientJs, /knownClassLaunch/);
  assert.match(modalView, /msscKnownClassBanner/);
  assert.match(clientJs, /classChoices/);
  assert.match(clientJs, /GenericPickerPresets\.class/);
  assert.match(clientJs, /multiselect:\s*true/);
  assert.match(scripts, /masterScheduleSessionCreatorModal\.js/);
  const controller = fs.readFileSync(path.join(root, 'MVC/controllers/school/scheduleController.js'), 'utf8');
  assert.match(controller, /classChoices/);
  assert.match(controller, /listEligibleClassesForClassIds/);
  assert.match(routes, /session-creator\/classes/);
  const pkgAdminCss = fs.readFileSync(path.join(root, 'public/styles/schedule-viewer-admin.css'), 'utf8');
  const servedAdminCss = fs.readFileSync(path.join(repoRoot, 'public/styles/schedule-viewer-admin.css'), 'utf8');
  assert.match(servedAdminCss, /mssc-enroll-badge/);
  assert.match(servedAdminCss, /mssc-time-input/);
  assert.equal(pkgAdminCss, servedAdminCss);
});

test('Session Creator renders the schedule steps and shares Adjust Enrollment dialog styling', () => {
  const template = fs.readFileSync(path.join(root, 'MVC/views/school/schedule/partials/masterScheduleSessionCreatorModal.ejs'), 'utf8');
  const html = ejs.render(template, {}, {
    filename: path.join(root, 'MVC/views/school/schedule/partials/masterScheduleSessionCreatorModal.ejs'),
    views: [path.join(root, 'MVC/views')]
  });
  const steps = html.match(/<ol class="mssc-steps"[^>]*>([\s\S]*?)<\/ol>/)[1];
  assert.equal((steps.match(/<li\b/g) || []).length, 4);
  assert.equal((steps.match(/aria-current="step"/g) || []).length, 1);
  assert.match(steps, /Schedule[\s\S]*Targets[\s\S]*Classes[\s\S]*Review/);
  assert.equal((html.match(/name="msscWeekday"/g) || []).length, 7);
  assert.match(html, /class="d-flex flex-wrap gap-2 mb-2" id="msscWeekdayToggles"/);
  assert.equal((html.match(/<label class="btn btn-outline-primary btn-sm" for="msscWeekday\d">\w{3}<\/label>/g) || []).length, 7);
  for (const [, id] of html.matchAll(/<label\b[^>]* for="([^"]+)"/g)) {
    assert.equal(html.split('id="' + id + '"').length, 2);
  }
  const cssPath = 'public/styles/session-calendar.css';
  const css = fs.readFileSync(path.join(root, cssPath), 'utf8');
  assert.equal(css, fs.readFileSync(path.join(repoRoot, cssPath), 'utf8'));
  for (const part of ['shell', 'header', 'hero', 'step', 'footer', 'back']) {
    const className = 'schedule-one-on-one-adjust-' + part;
    assert.ok(html.includes(className));
    assert.ok(css.includes(':is(#scheduleOneOnOneEnrollmentAdjustModal, #masterScheduleSessionCreatorModal) .' + className + ' {'));
  }
});
