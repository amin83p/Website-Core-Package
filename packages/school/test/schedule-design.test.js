'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');
const service = require('../MVC/services/school/sessionStatusPolicyService');
const model = require('../MVC/models/school/sessionStatusModel');
require('../public/scripts/sessionCalendarCore');
require('../public/scripts/scheduleCompletionDisplay');

const root = path.resolve(__dirname, '..');
const repo = path.resolve(root, '../..');
const views = [path.join(repo, 'MVC/views'), path.join(root, 'MVC/views')];
function render(filename, data) {
  return ejs.render(fs.readFileSync(filename, 'utf8'), data, { filename, views });
}

test('class and work colors share status definitions without borrowing completion rules', () => {
  const bg = '#123456';
  const status = { code: 'scheduled', colorBg: bg, colorText: '#ffffff', colorBorder: '#2468AB',
    workColorFor: ['absent', 'pending_completion'], isFinal: false };
  const resolve = global.ScheduleCompletionDisplay.resolveScheduleCompletionScan;
  const absent = { eventType: 'school_activity', evaluationType: 'attendance', status: 'absent',
    completionScan: { isComplete: true, scanLabel: 'Absent' } };
  const meta = service.buildClientStatusMeta([status]);
  const scan = resolve(absent, meta);
  assert.equal(scan.isComplete, true);
  assert.equal(scan.scanLabel, 'Absent');
  assert.equal(scan.blockStyle, resolve({ status: 'scheduled' }, meta).blockStyle);
  for (const color of [bg, status.colorText, status.colorBorder]) assert.ok(scan.blockStyle.includes(color));
  const exact = service.buildClientStatusMeta([status, { code: 'absent', colorBg: '#112233' }]);
  assert.ok(resolve(absent, exact).badgeStyle.includes('#112233'));
  assert.ok(!resolve(absent, []).badgeStyle.includes(bg));
  assert.deepEqual(model.normalizeWorkColors(['absent', 'bogus', 'absent']), ['absent']);
  const pending = { eventType: 'school_activity', evaluationType: 'completion', status: 'pending_completion' };
  assert.ok(resolve(pending, meta).badgeStyle.includes(bg));
  assert.equal(resolve(pending, meta).isComplete, false);
  const completed = resolve({ ...pending, status: 'completed' }, [{ code: 'completed', colorBg: '#432123' }]);
  assert.ok(completed.blockStyle.includes('#432123'));
  assert.equal(completed.isComplete, true);
});

test('week spans include complete days across DST and year boundaries', () => {
  const core = global.SessionCalendarCore;
  const prior = process.env.TZ;
  try {
    process.env.TZ = 'America/Edmonton';
    const week = core.computeViewRange('week', '2027-03-14');
    assert.equal(core.daysBetweenInclusive(week.startDate, week.endDate), 7);
    const two = core.computeViewRange('twoWeeks', '2026-12-30');
    assert.deepEqual([two.startDate, two.endDate], ['2026-12-28', '2027-01-10']);
    assert.equal(core.daysBetweenInclusive(two.startDate, two.endDate), 14);
  } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
});

test('work color selections are rendered on the status form', () => {
  const html = render(path.join(views[1], 'school/sessionStatus/sessionStatusForm.ejs'), {
    statusItem: { id: 'S', workColorFor: ['excused'] }, workColorLabels: model.WORK_COLOR_LABELS, user: {}
  });
  assert.match(html, /name="workColorFor" value="excused" checked/);
  assert.doesNotMatch(html, /name="workColorFor" value="absent" checked/);
});

for (const admin of [false, true]) {
  test((admin ? 'admin' : 'self') + ' renders the shared styles once in order and only authorized controls', () => {
    const access = { canSelectAnyPerson: admin, availableRoles: [{ key: 'teacher', label: 'Teacher' }],
      lockedPersonId: admin ? '' : 'P1', canAssignSessionReports: admin, canUseGlobalComparison: admin,
      canDragCreateSessions: admin };
    const data = { user: { id: 'U1' }, title: 'Schedule', includeModal: true, includePrintManager: true,
      viewerScheduleAccess: access, scheduleCapabilities: access, canImpersonateUsers: admin,
      includeGenericPicker: admin, prefillDate: '', prefillId: '', prefillName: '',
      masterScheduleViewerClientConfig: {}, initialScheduleViewerPrefs: {},
      attendanceMarkAppearanceResolved: { marks: [] },
      postModalCss: ['/styles/schedule-viewer.css', '/styles/session-calendar.css',
        ...(admin ? ['/styles/schedule-viewer-admin.css'] : [])],
      staticAssetUrl: url => url + '?v=demo' };
    const body = render(path.join(views[1], 'school/schedule/personSchedule' + (admin ? 'Admin' : 'Self') + '.ejs'), data);
    const html = render(path.join(views[0], 'layouts/layout.ejs'), { ...data, body });
    let last = html.indexOf('/styles/modal.css');
    assert.ok(last > 0);
    for (const file of data.postModalCss) {
      const index = html.indexOf(file + '?v=demo');
      assert.ok(index > last && index < html.indexOf('</head>'));
      assert.equal(html.lastIndexOf(file), index);
      last = index;
    }
    assert.equal(html.split('id="genericPickerModal"').length - 1, Number(admin));
    for (const id of ['scheduleDirectoryNames', 'scheduleWeekTools', 'scheduleAdminAssets', 'scheduleAdminWeekRail']) {
      assert.equal(body.includes('id="' + id + '"'), admin);
    }
    assert.doesNotMatch(body, /<script src="\/scripts\/(?:sessionEnrollmentCalendarModal|masterScheduleOneOnOneEnrollmentAdjust|masterScheduleEnrollStudents|sessionReportAssignmentClient)\.js/);
    for (const tag of html.match(/<div [^>]*class="modal fade[^"]*"[^>]*>/g) || []) {
      if (!body.includes(tag) && !tag.includes('genericPickerModal')) continue;
      const name = tag.match(/aria-labelledby="([^"]+)"/);
      assert.ok(name && html.includes('id="' + name[1] + '"'), tag);
    }
  });
}

test('schedule directories reject self access before reading identities', async t => {
  const controller = require('../MVC/controllers/school/scheduleController');
  const access = require('../MVC/services/school/scheduleAccessService');
  t.mock.method(access, 'buildScheduleCapabilities', async () => ({ canSelectAnyPerson: false }));
  for (const handler of [controller.pickerSchoolSchedulePersons, controller.listActiveTeacherSchedulePersons]) {
    const res = { status(n) { this.code = n; return this; }, json(body) { this.body = body; } };
    await handler({ user: { activeOrgId: 'ORG' }, query: { view: 'chips' } }, res);
    assert.equal(res.code, 403);
    assert.equal(res.body.items, undefined);
  }
});

test('people chips deduplicate roles and only include users linked to in-scope people', async t => {
  const controller = require('../MVC/controllers/school/scheduleController');
  const data = require('../MVC/services/school/schoolDataService');
  const identities = require('../MVC/services/school/schoolIdentityLookupService');
  t.mock.method(data, 'fetchAllData', async key => key === 'students' ? [] : [{ personId: 'P1', orgId: 'ORG' }]);
  t.mock.method(identities, 'listSchoolPersonRecords', async () => ({ allRows: [{ id: 'P1' }, { id: 'P2' }] }));
  t.mock.method(identities, 'listSchoolUsers', async () => ({ allRows:
    [{ personId: 'P1' }, { personId: 'P2' }, { personId: 'P2' }, { personId: 'OUTSIDE' }] }));
  const rows = await controller.buildSchoolSchedulePersonPickerRows({
    reqUser: { activeOrgId: 'ORG' }, activeOrgId: 'ORG', includeAccounts: true
  });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.find(p => p.personId === 'P1').roles.sort(), ['staff', 'teacher']);
  assert.ok(rows.every(p => p.hasAccount));
});

test('name lookup requires three letters and history rechecks scoped people in selection order', async t => {
  const controller = require('../MVC/controllers/school/scheduleController');
  const access = require('../MVC/services/school/scheduleAccessService');
  const data = require('../MVC/services/school/schoolDataService');
  const identities = require('../MVC/services/school/schoolIdentityLookupService');
  t.mock.method(access, 'buildScheduleCapabilities', async () => ({ canSelectAnyPerson: true }));
  t.mock.method(data, 'buildRouteAccessContext', () => ({}));
  const read = t.mock.method(data, 'fetchAllData', async () => []);
  t.mock.method(identities, 'listSchoolPersonRecords', async () => ({ allRows: [
    { id: 'P1', displayName: 'Alex Chen', name: { first: 'Alex', last: 'Chen' } },
    { id: 'P2', displayName: 'Mary May', name: { first: 'Mary', last: 'May' } }
  ] }));
  t.mock.method(identities, 'listSchoolUsers', async () => ({ allRows: [{ personId: 'P1' }, { personId: 'P2' }] }));
  async function find(query) {
    const res = { set() {}, status(n) { this.code = n; return this; }, json(value) { this.body = value; } };
    await controller.pickerSchoolSchedulePersons({ user: { activeOrgId: 'ORG' }, query }, res);
    assert.equal(res.body.status, 'success', res.body.message);
    return res.body.items.map(r => r.personId);
  }
  assert.deepEqual(await find({ view: 'chips', q: 'Al1' }), []);
  assert.equal(read.mock.callCount(), 0);
  assert.deepEqual(await find({ view: 'chips', q: 'ale' }), ['P1']);
  assert.deepEqual(await find({ view: 'recent', personId: ['P2', 'OTHER', 'P1', 'P2'] }), ['P2', 'P1']);
});
