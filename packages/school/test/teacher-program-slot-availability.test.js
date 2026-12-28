const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const availability = require('../MVC/services/school/teacherAvailabilityService');
const schoolDataService = require('../MVC/services/school/schoolDataService');
const schoolPersonAccessService = require('../MVC/services/school/schoolPersonAccessService');
const schedulingTimePolicyService = require('../MVC/services/school/schedulingTimePolicyService');
const sessionStatusPolicyService = require('../MVC/services/school/sessionStatusPolicyService');

const root = path.resolve(__dirname, '..');

test('listDatesForWeekdays filters Mon–Fri in a week', () => {
  const dates = availability.listDatesForWeekdays('2026-01-05', '2026-01-11', [1, 2, 3, 4, 5]);
  assert.equal(dates.length, 5);
  assert.equal(dates[0], '2026-01-05');
  assert.equal(dates[4], '2026-01-09');
});

test('computeBusyMinutesInWindow sums overlap in proposed slot', () => {
  const start = schedulingTimePolicyService.timeToMinutes('09:00');
  const end = schedulingTimePolicyService.timeToMinutes('12:00');
  const busy = availability.computeBusyMinutesInWindow(start, end, [
    { startTime: '10:00', endTime: '11:00' },
    { startTime: '11:30', endTime: '13:00' }
  ]);
  assert.equal(busy, 90);
});

test('resolveProposedSlotWindow defaults to 180 minutes', () => {
  const slot = availability.resolveProposedSlotWindow('09:00', undefined);
  assert.equal(slot.durationMinutes, 180);
  assert.equal(slot.endTime, '12:00');
});

test('resolveEvaluationWindow uses slot mode when start time is set', () => {
  const slot = availability.resolveEvaluationWindow({
    startTime: '09:00',
    durationMinutes: 60
  });
  assert.equal(slot.evaluationMode, 'slot');
  assert.equal(slot.startTime, '09:00');
  assert.equal(slot.endTime, '10:00');
  assert.equal(slot.durationMinutes, 60);
});

test('resolveEvaluationWindow uses day window defaults when start time is empty', () => {
  const slot = availability.resolveEvaluationWindow({ startTime: '' });
  assert.equal(slot.evaluationMode, 'dayWindow');
  assert.equal(slot.dayWindowStart, availability.SLOT_DAY_WINDOW_DEFAULT_START);
  assert.equal(slot.dayWindowEnd, availability.SLOT_DAY_WINDOW_DEFAULT_END);
  assert.equal(slot.startTime, '09:00');
  assert.equal(slot.endTime, '18:30');
  assert.equal(slot.durationMinutes, 570);
});

test('listWindowTimeChunks uses 30-minute rows across the day window', () => {
  const winStart = schedulingTimePolicyService.timeToMinutes('09:00');
  const winEnd = schedulingTimePolicyService.timeToMinutes('11:00');
  const chunks = availability.listWindowTimeChunks(winStart, winEnd, availability.SLOT_DAY_WINDOW_CHUNK_MINUTES);
  assert.equal(chunks.length, 4);
  assert.equal(chunks[0].startTime, '09:00');
  assert.equal(chunks[0].endTime, '09:30');
});

test('buildTeacherWindowBusyByDate marks chunks per class day only', () => {
  const teacherDayMap = new Map();
  teacherDayMap.set('P1::2026-01-05', [{
    startTime: '10:00',
    endTime: '10:45',
    departmentName: 'ESL Reading'
  }]);
  teacherDayMap.set('P1::2026-01-07', []);
  const winStart = schedulingTimePolicyService.timeToMinutes('09:00');
  const winEnd = schedulingTimePolicyService.timeToMinutes('11:00');
  const chunks = availability.listWindowTimeChunks(winStart, winEnd, 30);
  const busyByDate = availability.buildTeacherWindowBusyByDate({
    occurrenceDates: ['2026-01-05', '2026-01-07'],
    teacherDayMap,
    personId: 'P1',
    windowTimeChunks: chunks
  });
  assert.deepEqual(busyByDate['2026-01-05'], [
    { busy: false, departments: [] },
    { busy: false, departments: [] },
    { busy: true, departments: ['ESL Reading'] },
    { busy: true, departments: ['ESL Reading'] }
  ]);
  assert.deepEqual(busyByDate['2026-01-07'], [
    { busy: false, departments: [] },
    { busy: false, departments: [] },
    { busy: false, departments: [] },
    { busy: false, departments: [] }
  ]);
});

test('resolveEvaluationWindow rejects invalid day window', () => {
  assert.throws(
    () => availability.resolveEvaluationWindow({
      startTime: '',
      dayWindowStart: '18:00',
      dayWindowEnd: '09:00'
    }),
    /day window/i
  );
});

test('resolveOccurrenceDates count mode skips blocked dates', () => {
  const dates = availability.resolveOccurrenceDates({
    startDate: '2026-01-05',
    limitMode: 'count',
    sessionCount: 2,
    weekdays: [1],
    blockedDates: ['2026-01-05']
  });
  assert.equal(dates.length, 2);
  assert.equal(dates[0], '2026-01-12');
  assert.equal(dates[1], '2026-01-19');
});

test('resolveOccurrenceDates endDate mode respects range', () => {
  const dates = availability.resolveOccurrenceDates({
    startDate: '2026-01-05',
    endDate: '2026-01-11',
    limitMode: 'endDate',
    weekdays: [1, 3, 5]
  });
  assert.deepEqual(dates, ['2026-01-05', '2026-01-07', '2026-01-09']);
});

test('evaluateTeachersProgramSlotAvailability rejects missing weekdays', async () => {
  await assert.rejects(
    () => availability.evaluateTeachersProgramSlotAvailability({
      orgId: 'ORG1',
      programId: 'PROG1',
      startDate: '2026-01-01',
      endDate: '2026-01-07',
      weekdays: [],
      startTime: '09:00',
      durationMinutes: 180,
      reqUser: { activeOrgId: 'ORG1' }
    }),
    /weekday/i
  );
});

test('end-date availability includes the 180th class day and rejects a 181st', async (t) => {
  const request = {
    orgId: 'ORG1',
    programId: 'PROG1',
    startDate: '2026-01-01',
    endDate: '2026-06-30',
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    startTime: '09:00',
    reqUser: { activeOrgId: 'ORG1' }
  };
  const teacher = {
    id: 'T1', orgId: request.orgId, personId: 'P1',
    teachingQualifications: [{ departmentId: 'DEPT1', programId: request.programId }]
  };
  const classRow = { id: 'C1', orgId: request.orgId, instructors: [{ personId: teacher.personId }] };
  const sessions = [{ date: request.endDate, startTime: '10:00', endTime: '11:00', status: 'scheduled' }];
  t.mock.method(schoolDataService, 'fetchData', async () => [{ date: request.startDate }]);
  t.mock.method(schoolDataService, 'fetchAllData', async (entity) => (entity === 'teachers' ? [teacher] : [classRow]));
  t.mock.method(schoolDataService, 'getClassSessions', async () => sessions);
  t.mock.method(sessionStatusPolicyService, 'getStatusMap', async () => new Map());
  t.mock.method(schoolPersonAccessService, 'buildPersonByIdMap', async () => new Map());

  const result = await availability.evaluateTeachersProgramSlotAvailability(request);
  assert.equal(result.occurrenceCount, 180);
  assert.equal(result.occurrenceDates[0], '2026-01-02');
  assert.equal(result.occurrenceDates.at(-1), request.endDate);
  assert.equal(result.teachers[0].daySegments.length, 180);
  assert.equal(result.teachers[0].daySegments.at(-1).conflictMinutes, 60);

  await assert.rejects(
    () => availability.evaluateTeachersProgramSlotAvailability({ ...request, skipHolidays: false }),
    { statusCode: 400, message: 'Date range is too long (max 180 class days).' }
  );
});

test('Master Schedule wires teacher program slot availability', () => {
  const adminView = fs.readFileSync(
    path.join(root, 'MVC/views/school/schedule/personScheduleAdmin.ejs'),
    'utf8'
  );
  const scripts = fs.readFileSync(
    path.join(root, 'MVC/views/school/schedule/partials/personScheduleScriptsAdmin.ejs'),
    'utf8'
  );
  const routes = fs.readFileSync(path.join(root, 'MVC/routes/scheduleRoutes.js'), 'utf8');
  const controller = fs.readFileSync(
    path.join(root, 'MVC/controllers/school/scheduleController.js'),
    'utf8'
  );
  const modalView = fs.readFileSync(
    path.join(root, 'MVC/views/school/schedule/partials/teacherProgramSlotAvailabilityModal.ejs'),
    'utf8'
  );
  const modalScript = fs.readFileSync(
    path.join(root, '../../public/scripts/teacherProgramSlotAvailabilityModal.js'),
    'utf8'
  );
  const masterViewerScript = fs.readFileSync(
    path.join(root, 'public/scripts/masterScheduleViewer.js'),
    'utf8'
  );

  assert.match(adminView, /btn_teacherProgramSlotAvailability/);
  assert.match(adminView, /Teacher availability/);
  assert.match(adminView, /teacherProgramSlotAvailabilityModal/);
  assert.match(adminView, /schoolProgramPickerAssets/);
  assert.match(scripts, /schoolModalStack\.js/);
  assert.match(scripts, /schoolProgramPickerScripts/);
  assert.match(scripts, /teacherProgramSlotAvailabilityModal\.js/);
  assert.doesNotMatch(modalView, /tpsaStepPicker/);
  assert.match(modalView, /tpsaDayWindowModal/);
  assert.match(modalView, /tpsaDayWindowBtn/);
  assert.match(modalView, /tpsaDayWindowStart/);
  assert.match(modalScript, /ProgramRegistrationProgramPicker/);
  assert.match(modalScript, /renderDayWindowScheduleGrid/);
  assert.match(modalScript, /formatScheduleGridCellTooltip/);
  assert.match(modalScript, /formatWeekdayColumnHeader/);
  assert.match(modalScript, /WEEKDAY_COLUMN_HEADERS/);
  assert.match(modalScript, /windowBusyByDate/);
  assert.match(modalScript, /selectionMode:\s*'single'/);
  assert.match(modalScript, /layout:\s*'columns'/);
  assert.match(modalScript, /dayWindowStart/);
  assert.match(routes, /teacher-program-slot-availability\/bootstrap/);
  assert.match(routes, /teacher-program-slot-availability/);
  assert.match(routes, /program-qualified-teachers/);
  assert.match(controller, /getTeacherProgramSlotAvailabilityBootstrap/);
  assert.match(controller, /canManageProgramQualifiedTeachers/);
  assert.match(controller, /getTeacherProgramQualifiedTeachers/);
  assert.match(controller, /putTeacherProgramQualifiedTeachers/);
  assert.match(controller, /defaultDayWindowStart/);
  assert.match(controller, /postTeacherProgramSlotAvailability/);
  assert.match(controller, /dayWindowStart/);
  assert.match(modalView, /tpsaManageQualifiedTeachersBtn/);
  assert.match(modalView, /tpsaManageQualifiedTeachersFormBtn/);
  assert.match(modalScript, /handleManageQualifiedTeachersClick/);
  assert.match(modalScript, /tpsaManageQualifiedTeachersFormBtn/);
  assert.match(modalView, /tpsaProgramQualifiedTeachersModal/);
  assert.match(modalScript, /openTeacherProgramSlotAvailabilityModal/);
  assert.match(modalScript, /program-qualified-teachers/);
  assert.match(modalScript, /openQualifiedTeachersManageModal/);
  assert.match(modalScript, /canEdit && !row\.teacherId/);
  assert.match(modalScript, /canManageProgramQualifiedTeachers/);
  assert.match(modalScript, /tpsaSkipHolidays/);
  assert.match(modalScript, /data-tpsa-duration/);
  assert.match(modalScript, /tpsa-enroll-teacher-students/);
  assert.match(modalScript, /startTeacherAvailabilityEnroll/);
  assert.match(modalScript, /hideTeacherProgramSlotAvailabilityPreservingResults/);
  assert.match(modalScript, /lastResultsPayload/);
  assert.match(modalScript, /buildTeacherAvailabilityEnrollContext/);
  assert.match(modalScript, /checkContext/);
  assert.match(modalScript, /MasterScheduleEnrollStudents/);
  assert.match(modalScript, /tpsa-view-teacher-schedule/);
  assert.match(modalScript, /openTeacherScheduleSessionView/);
  assert.match(modalScript, /SessionEnrollmentCalendarModal/);
  assert.match(modalScript, /person-schedule/);
  assert.match(modalScript, /partialAllClassesReview:\s*true/);
  assert.match(modalScript, /__schedule_review_all_classes__/);
  const modalStyles = fs.readFileSync(path.join(root, 'public/styles/teacher-availability.css'), 'utf8');
  assert.match(scripts, /data-availability-css=.*teacher-availability\.css/);
  assert.match(modalStyles, /tpsa-teacher-head-text/);
  assert.match(modalScript, /readProgramAvailabilityViewRange/);
  assert.match(modalScript, /syncDayWindowFromDisplayHours/);
  assert.match(modalScript, /MasterScheduleViewerUi/);
  assert.match(masterViewerScript, /getDisplayHourClockRange/);
  assert.match(modalScript, /weekMondayKey/);
  assert.match(modalScript, /tpsa-schedule-grid-week-start/);
  assert.match(modalScript, /tpsa-schedule-grid-layout/);
  assert.match(modalScript, /tpsa-schedule-grid-col/);
  assert.match(modalScript, /tpsa-schedule-grid-cell-holiday/);
  assert.match(modalScript, /buildBarSegmentsForDisplay/);
  assert.match(modalScript, /displayDates/);
  assert.match(modalScript, /holidayDates/);
  assert.match(modalStyles, /tpsa-schedule-grid-cell-holiday/);
  assert.match(modalScript, /tpsa-avail-segment-week-start/);
  assert.doesNotMatch(modalScript, /readMasterSchedulePageRange/);
  assert.doesNotMatch(
    modalScript,
    /No class sessions, work sessions, or approved leave were found[\s\S]*return;/
  );
  assert.match(modalScript, /isTeacherAvailabilityScheduleEvent/);
  assert.match(modalScript, /work_session/);
  assert.match(modalScript, /showLoading/);
  assert.match(modalScript, /teacherAvailabilityScheduleReview:\s*true/);
  assert.match(modalScript, /onTeacherAvailabilityEnrollStudents/);

  const calendarView = fs.readFileSync(
    path.join(root, 'MVC/views/school/partials/sessionEnrollmentCalendarModal.ejs'),
    'utf8'
  );
  const calendarScript = fs.readFileSync(
    path.join(root, 'public/scripts/sessionEnrollmentCalendarModal.js'),
    'utf8'
  );

  assert.match(calendarView, /btn_sessionEnrollmentTeacherAvailabilityEnroll/);
  assert.match(calendarScript, /isTeacherAvailabilityScheduleReview/);
  assert.match(calendarScript, /teacherAvailabilityScheduleReview/);
});
