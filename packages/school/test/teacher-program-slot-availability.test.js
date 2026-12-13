const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const availability = require('../MVC/services/school/teacherAvailabilityService');
const schedulingTimePolicyService = require('../MVC/services/school/schedulingTimePolicyService');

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
  const modalScript = fs.readFileSync(
    path.join(root, '../../public/scripts/teacherProgramSlotAvailabilityModal.js'),
    'utf8'
  );

  assert.match(adminView, /btn_teacherProgramSlotAvailability/);
  assert.match(adminView, /Teacher availability/);
  assert.match(adminView, /teacherProgramSlotAvailabilityModal/);
  assert.match(scripts, /teacherProgramSlotAvailabilityModal\.js/);
  assert.match(routes, /teacher-program-slot-availability\/bootstrap/);
  assert.match(routes, /teacher-program-slot-availability/);
  assert.match(controller, /getTeacherProgramSlotAvailabilityBootstrap/);
  assert.match(controller, /postTeacherProgramSlotAvailability/);
  assert.match(modalScript, /openTeacherProgramSlotAvailabilityModal/);
  assert.match(modalScript, /tpsaSkipHolidays/);
  assert.match(modalScript, /data-tpsa-duration/);
});