const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const adjustService = require('../MVC/services/school/scheduleOneOnOneEnrollmentAdjustService');
const moveService = require('../MVC/services/school/scheduleMoveSessionsService');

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

test('buildEnrollmentScope selects first applicable session through cap', async () => {
  const sessions = [
    { sessionId: 'SES_MAY', date: '2026-05-28', startTime: '09:00', endTime: '10:00', roster: [{ personId: 'PER_STU' }] },
    { sessionId: 'SES_JUN1', date: '2026-06-01', startTime: '09:00', endTime: '10:00', roster: [{ personId: 'PER_STU' }] },
    { sessionId: 'SES_JUN8', date: '2026-06-08', startTime: '09:00', endTime: '10:00', roster: [] },
    { sessionId: 'SES_JUN15', date: '2026-06-15', startTime: '09:00', endTime: '10:00', roster: [] }
  ];
  adjustService.__setDependenciesForTest({
    sessionStatusPolicyService: {
      getStatusMap: async () => new Map()
    }
  });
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

test('admin schedule bundle includes one-on-one adjust assets', () => {
  const routes = read('MVC/routes/scheduleRoutes.js');
  assert.match(routes, /\/api\/one-on-one-enrollment\/scope/);
  assert.match(routes, /\/api\/one-on-one-enrollment\/shift-start\/preview/);
  const view = read('MVC/views/school/schedule/partials/personScheduleSessionContextMenuAdmin.ejs');
  const adminView = read('MVC/views/school/schedule/personScheduleAdmin.ejs');
  const scripts = read('MVC/views/school/schedule/partials/personScheduleScriptsAdmin.ejs');
  const viewer = read('public/scripts/masterScheduleViewer.js');
  assert.match(view, /btn_scheduleSessionContextOneOnOneAdjust/);
  assert.match(adminView, /scheduleOneOnOneEnrollmentAdjustModal/);
  assert.match(scripts, /masterScheduleOneOnOneEnrollmentAdjust\.js/);
  assert.match(viewer, /installMasterScheduleOneOnOneEnrollmentAdjust/);
  assert.match(viewer, /scheduleEventIsRollingOneOnOneClassSession/);
});