'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const ejs = require('ejs');
const notificationRule = require('../MVC/models/school/notificationRuleModel');
const attendancePolicyModel = require('../MVC/models/school/attendanceMatrixPolicyModel');
const attendanceController = require('../MVC/controllers/school/attendanceController');
const sendLedger = require('../MVC/models/school/notificationSendLedgerModel');
const monitoring = require('../MVC/services/school/notificationCenterAttendanceMonitoringService');
const reportService = require('../MVC/services/school/studentAttendanceReportService');
const runService = require('../MVC/services/school/notificationCenterRunService');
const ruleService = require('../MVC/services/school/notificationCenterRuleService');
const scope = require('../MVC/services/school/notificationCenterRunScopeService');
const delivery = require('../MVC/services/school/notificationCenterDeliveryService');
const managerSummary = require('../MVC/services/school/notificationCenterManagerSummaryService');
const emailCompose = require('../MVC/services/school/notificationCenterEmailComposeService');
const templatePreview = require('../MVC/services/school/notificationCenterTemplatePreviewService');
const schoolData = require('../MVC/services/school/schoolDataService');
const schoolIdentity = require('../MVC/services/school/schoolIdentityLookupService');
const classEnrollment = require('../MVC/services/school/classEnrollmentReadService');
const schoolPerson = require('../MVC/services/school/schoolPersonAccessService');
const names = require('../MVC/services/school/personDisplayNameService');
const outbox = require('../../../MVC/services/emailOutboxService');

const ruleType = notificationRule.ATTENDANCE_MONITORING_RULE_TYPE;
const period = { fromDate: '2026-11-02', throughDate: '2026-11-06' };
const conditions = [
  { status: 'absent', minOccurrences: 2, combineWithNext: 'or' },
  { status: 'unmarked', minOccurrences: 1, combineWithNext: 'and' },
  { status: 'late', minOccurrences: 1, combineWithNext: 'or' }
];
const students = [
  { studentRecordId: 'S1', name: 'Alex & Co', counts: { present: 1, absent: 2 }, attendancePercent: 33.33, eligibleSessions: 3, attendanceCredit: 1 },
  { studentRecordId: 'S2', name: 'Sam Lee', counts: { present: 5, late: 1, absent: 1, absentExcused: 1, unmarked: 1 }, attendancePercent: 91.67, eligibleSessions: 6, attendanceCredit: 5.5 },
  { studentRecordId: 'S3', name: 'Taylor Hall', counts: { notApplicable: 1 }, attendancePercent: null }
];

function buildRule(criteria = {}, extra = {}) {
  return notificationRule.sanitizeRuleInput({
    id: 'R1', orgId: 'ORG1', ruleType,
    managerSummary: { recipientPersonIds: ['M1', 'M2'] },
    criteria: { studentIds: ['S1', 'S2', 'S3'], statusConditions: conditions, ...criteria },
    ...extra
  });
}

test('monitoring normalizes its own criteria and requires selected students and managers', () => {
  const rule = buildRule({
    studentIds: ['S1', 'S1'], departmentIds: ['OTHER'], thresholds: { maxAttendancePercent: 50 },
    sessionDateRange: { type: 'custom', startDate: period.fromDate, endDate: period.throughDate }
  }, { channels: { email: { enabled: true, sendAtTime: '20:00' }, sms: { enabled: true } } });
  assert.equal(rule.label, 'Attendance Monitoring');
  assert.deepEqual(rule.criteria.studentIds, ['S1']);
  assert.deepEqual(rule.criteria.statusConditions, conditions);
  assert.equal(rule.criteria.departmentIds, undefined);
  assert.equal(rule.criteria.thresholds, undefined);
  assert.equal(rule.channels.email.enabled, false);
  assert.equal(rule.channels.sms.enabled, false);
  assert.equal(rule.channels.email.sendAtTime, '20:00');
  assert.equal(rule.managerSummary.enabled, true);
  assert.throws(() => buildRule({ studentIds: [] }), /select at least one student/i);
  assert.throws(() => buildRule({}, { managerSummary: {} }), /select at least one manager/i);
  assert.throws(() => buildRule({ sessionDateRange: { type: 'custom', startDate: '2026-02-30', endDate: '2026-03-02' } }), /valid reporting date/i);
  assert.throws(() => buildRule({ sessionDateRange: { type: 'custom', startDate: period.throughDate, endDate: period.fromDate } }), /end date/i);
});

test('report includes all selected students and weights the period rollup by eligible sessions', () => {
  const report = monitoring.buildReport({ period, conditions, students });
  assert.deepEqual(report.rows.map(({ result }) => result), ['✓ No flag', 'Criteria met', 'No attendance data']);
  assert.deepEqual(report.rollup, {
    counts: {
      present: 6, late: 1, lateExcused: 0, leftEarly: 0, leftEarlyExcused: 0,
      absent: 3, absentExcused: 1, acf: 0, acfExcused: 0, notApplicable: 1, unmarked: 1
    },
    flaggedCount: 1, eligibleSessions: 9, attendancePercent: 72.22
  });
  assert.equal(monitoring.describeConditions(conditions), '(Absent ≥ 2 OR Unmarked ≥ 1) AND Late ≥ 1');
  const unfiltered = monitoring.buildReport({ period, students });
  assert.deepEqual(unfiltered.rows.map(({ result }) => result), ['Monitoring only', 'Monitoring only', 'No attendance data']);
  const email = monitoring.buildReportContext(unfiltered);
  assert.match(email.ATTENDANCE_REPORT, /No attendance criteria were configured/);
  assert.doesNotMatch(email.ATTENDANCE_REPORT, /Alex & Co|Sam Lee|Taylor Hall/);
});

test('monitoring uses each attendance excuse flag and distinguishes late arrivals from early-only departures', async (t) => {
  t.mock.method(schoolData, 'fetchAllData', async (entity) => entity === 'students'
    ? [{ id: 'S1', personId: 'P1', orgId: 'ORG1', firstName: 'Alex' }]
    : [{ id: 'C1', orgId: 'ORG1', status: 'active' }]);
  t.mock.method(schoolIdentity, 'listSchoolPersonRecords', async () => ({ rows: [] }));
  t.mock.method(attendancePolicyModel, 'getPolicyCatalogForOrg', async () => ({}));
  t.mock.method(classEnrollment, 'listClassStudentMatchesForReportWindow', async () => ({ matchesByClassId: new Map([['C1', new Set(['S1'])]]) }));
  const records = [
    { status: 'late', expectedForSession: true, lateMinutes: 0, earlyLeaveMinutes: 10, scheduledMinutes: 60 },
    { status: 'late', expectedForSession: true, lateMinutes: 5, lateExcused: true, earlyLeaveMinutes: 8, earlyLeaveExcused: true, scheduledMinutes: 60 },
    { status: 'present', expectedForSession: true, earlyLeaveMinutes: 0, scheduledMinutes: 60 },
    { status: 'absent', expectedForSession: true, earlyLeaveMinutes: 15, scheduledMinutes: 60 },
    { status: 'absent', expectedForSession: true, absenceExcused: true, scheduledMinutes: 60 },
    { status: 'excused', expectedForSession: true, scheduledMinutes: 60 },
    { status: 'acf', expectedForSession: true, absenceExcused: true, scheduledMinutes: 60 },
    { status: 'acf', expectedForSession: true, scheduledMinutes: 60 },
    { status: 'not_applicable', expectedForSession: false, earlyLeaveMinutes: 15, scheduledMinutes: 60 }
  ];
  let showExcuseMarks = true;
  t.mock.method(attendanceController, 'buildAttendanceMatrixPayload', async () => ({
    fieldVisibility: { showExcuseMarks },
    matrix: [{ personId: 'P1', records }]
  }));
  const statusConditions = [
    { status: 'absentExcused', minOccurrences: 2, combineWithNext: 'and' },
    { status: 'acfExcused', minOccurrences: 1, combineWithNext: 'and' },
    { status: 'lateExcused', minOccurrences: 1, combineWithNext: 'and' },
    { status: 'leftEarlyExcused', minOccurrences: 1 }
  ];
  const rule = buildRule({ studentIds: ['S1'], statusConditions });
  const args = { orgId: 'ORG1', rule, asOfDate: period.throughDate, reqUser: { activeOrgId: 'ORG1' } };
  const { attendanceMonitoring: report } = await monitoring.evaluateAttendanceMonitoring(args);
  assert.deepEqual(report.rows[0].counts, {
    present: 1, late: 1, lateExcused: 1, leftEarly: 2, leftEarlyExcused: 1,
    absent: 3, absentExcused: 2, acf: 2, acfExcused: 1, notApplicable: 1, unmarked: 0
  });
  assert.equal(report.rows[0].result, 'Criteria met');
  assert.deepEqual(report.rollup.counts, report.rows[0].counts);
  const context = monitoring.buildReportContext(report);
  assert.equal(context.ATTENDANCE_CRITERIA, '');
  assert.match(context.ATTENDANCE_STUDENT_TABLE_HTML, /Left early<\/span><strong>2<\/strong> <span[^>]*>· 1 excused<\/span>/);
  assert.match(context.ATTENDANCE_STUDENT_TABLE, /Absent \(excused\) 2 recorded \(minimum 2\).*Left early \(excused\) 1 recorded \(minimum 1\)/);
  assert.match(context.ATTENDANCE_PERIOD_ROLLUP, /Absent 3 \(2 excused\) · Absent Camera Off 2 \(1 excused\)/);

  const legacyRule = buildRule({ studentIds: ['S1'], statusConditions: [{ status: 'excused', minOccurrences: 3 }] });
  const { attendanceMonitoring: legacyReport } = await monitoring.evaluateAttendanceMonitoring({ ...args, rule: legacyRule });
  assert.equal(legacyReport.rows[0].result, 'Criteria met');

  showExcuseMarks = false;
  const { attendanceMonitoring: incomplete } = await monitoring.evaluateAttendanceMonitoring(args);
  assert.equal(incomplete.rows[0].result, 'Excuse details unavailable');
  assert.equal(incomplete.rollup.counts.acfExcused, null);
  const incompleteEmail = monitoring.buildReportContext(incomplete);
  assert.match(incompleteEmail.ATTENDANCE_REPORT, /No students had a confirmed match/);
  assert.equal(incompleteEmail.ATTENDANCE_PERIOD_ROLLUP, '');
});

test('older monitoring reports retain their recorded combined excuse count', () => {
  const report = monitoring.buildReport({ period, conditions: [{ status: 'excused', minOccurrences: 2 }], students });
  report.rows = report.rows.map(({ eligibleSessions, attendanceCredit, ...row }) => row);
  report.rows[0].counts = { present: 1, late: 1, absent: 2, excused: 2 };
  const email = monitoring.buildReportContext(report);
  assert.match(email.ATTENDANCE_STUDENT_TABLE, /Excused absence or ACF \(combined\) 2 recorded \(minimum 2\)/);
  assert.match(email.ATTENDANCE_PERIOD_ROLLUP, /Excused absence or ACF \(combined\) 2/);
  assert.match(email.ATTENDANCE_PERIOD_ROLLUP, /33\.33% overall attendance/);
  assert.doesNotMatch(email.ATTENDANCE_PERIOD_ROLLUP, /eligible sessions/);
});

test('monitoring evaluates recurring periods and checks a custom range only through the run date', async (t) => {
  const spy = t.mock.method(reportService, 'buildStudentAttendanceReportPayload', async () => ({ students }));
  const scheduledUser = { activeOrgId: 'ORG1', id: 'scheduled-task' };
  const args = { orgId: 'ORG1', asOfDate: period.throughDate, reqUser: scheduledUser };
  const recurring = await monitoring.evaluateAttendanceMonitoring({ ...args, rule: buildRule() });
  assert.deepEqual(recurring.attendanceMonitoring.period, period);
  const { arguments: [request, options] } = spy.mock.calls[0];
  assert.deepEqual(request.query, { startDate: period.fromDate, endDate: period.throughDate, studentIds: ['S1', 'S2', 'S3'] });
  assert.ok(options.summaryOnly);
  assert.ok(options.buildMatrixRequest(scheduledUser)._attendanceAccess.canViewRosterFields);
  const custom = buildRule({ sessionDateRange: { type: 'custom', startDate: period.fromDate, endDate: '2026-11-10' } });
  const planned = await monitoring.evaluateAttendanceMonitoring({ ...args, rule: custom });
  assert.equal(planned.attendanceMonitoring.period.throughDate, '2026-11-10');
  assert.equal(spy.mock.calls[1].arguments[0].query.endDate, period.throughDate);
  assert.match(monitoring.buildReportContext(planned.attendanceMonitoring, period.throughDate).ATTENDANCE_REPORT_HTML, /checked through 2026-11-06/);
});

test('manual runs persist one report and owner scope only sees reports addressed to that person', async (t) => {
  const rule = buildRule();
  t.mock.method(ruleService, 'getRule', async () => rule);
  t.mock.method(reportService, 'buildStudentAttendanceReportPayload', async () => ({ students }));
  t.mock.method(schoolData, 'addData', async (_kind, run) => ({ id: 'RUN1', ...run }));
  t.mock.method(schoolData, 'updateData', async (_kind, id, patch) => ({ id, ruleType, ...patch }));
  const dispatch = t.mock.method(delivery, 'dispatchRunBatches', async () => assert.fail('manual previews must not queue email'));
  const run = await runService.executeRun({ orgId: 'ORG1', ruleId: rule.id, user: { id: 'staff', activeOrgId: 'ORG1' }, asOfDate: period.throughDate });
  assert.equal(run.status, 'preview');
  assert.deepEqual(run.batches, []);
  assert.equal(run.findingCount, 1);
  assert.equal(run.attendanceMonitoring.rows.length, 3);
  assert.equal(dispatch.mock.callCount(), 0);
  const owner = { readAllScopeId: 'SCP_OWNER' };
  assert.equal(scope.filterRunsForViewer([run], { personId: 'M1' }, owner).length, 1);
  assert.equal(scope.filterRunsForViewer([run], { personId: 'OTHER' }, owner).length, 0);
  assert.deepEqual(scope.filterRunsForViewer([run], { personId: 'M1' }, { readAllScopeId: 'SCP_DEPT' }), []);
  assert.equal(scope.filterRunsForViewer([run], {}, { readAllScopeId: 'SCP_ORG' }).length, 1);
});

test('a manager-only run queues an empty report to each manager and deduplicates across send dates', async (t) => {
  const rule = buildRule();
  const enqueued = [];
  const ledger = new Set();
  const run = {
    id: 'RUN1', ruleType, ruleLabel: rule.label, asOfDate: period.throughDate,
    attendanceMonitoring: monitoring.buildReport({ period, conditions, recipientPersonIds: ['M1', 'M2'] }),
    batches: [{ recipientPersonId: 'TEACHER1', items: [] }]
  };
  t.mock.method(names, 'resolvePersonDisplayName', async (id) => `Manager ${id}`);
  t.mock.method(schoolPerson, 'getPersonById', async ({ reqUser, personId }) => {
    assert.equal(reqUser.activeOrgId, 'ORG1');
    return { email: `${personId}@example.invalid` };
  });
  t.mock.method(sendLedger, 'hasSentEntry', async (key) => ledger.has(key));
  t.mock.method(sendLedger, 'appendEntry', async (entry) => ledger.add(entry.dedupeKey));
  t.mock.method(outbox, 'enqueue', async (draft) => { enqueued.push(draft); return { id: 'OUTBOX1' }; });
  const [result, repeat] = await Promise.all([
    delivery.dispatchRunBatches({ orgId: 'ORG1', rule, run }),
    managerSummary.queueManagerSummaryForRun({ orgId: 'ORG1', rule, run, sendAtIso: '2026-12-15T23:00:00Z' })
  ]);
  assert.equal(result.queued, 0);
  assert.deepEqual([result.managerSummary.queued, repeat.queued].sort(), [0, 2]);
  assert.deepEqual(enqueued.map(({ to }) => to), ['M1@example.invalid', 'M2@example.invalid']);
  assert.match(enqueued[0].text, /No students had a confirmed match/);
  assert.match(enqueued[0].html, /Criteria met/);
  assert.doesNotMatch(enqueued[0].html, /Matched student totals|Open all students in attendance report/);
  assert.doesNotMatch(enqueued[0].text, /teacher/i);
});

test('the monitoring email explains confirmed matches and links only those students for the selected dates', async () => {
  const rule = buildRule();
  const selectedPeriod = { ...period, throughDate: '2026-11-10' };
  const reportStudents = [
    { ...students[0], counts: { present: 3, absent: 2, leftEarly: 3 }, eligibleSessions: 5, attendanceCredit: 3, attendancePercent: 60 },
    ...students.slice(1)
  ];
  const reportConditions = [
    { status: 'absent', minOccurrences: 2, combineWithNext: 'and' },
    { status: 'late', minOccurrences: 2, combineWithNext: 'or' },
    { status: 'leftEarly', minOccurrences: 2, combineWithNext: 'or' },
    { status: 'late', minOccurrences: 1 }
  ];
  const run = {
    asOfDate: period.throughDate,
    attendanceMonitoring: monitoring.buildReport({ period: selectedPeriod, conditions: reportConditions, students: reportStudents })
  };
  const origin = 'https://school.example.invalid';
  const { htmlBody, plainText, rows } = await managerSummary.buildManagerSummaryPreview({ run, rule, baseUrl: origin });
  const links = [...htmlBody.matchAll(/<a href="([^"]+)"[^>]*>(Open (?:report|all students in attendance report))<\/a>/g)];
  assert.deepEqual(links.map(([, href, label]) => {
    const url = new URL(href.replaceAll('&amp;', '&'));
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, '/school/attendances/report');
    assert.equal(url.searchParams.get('startDate'), selectedPeriod.fromDate);
    assert.equal(url.searchParams.get('endDate'), selectedPeriod.throughDate);
    assert.ok(plainText.includes(url.href));
    return [url.searchParams.get('studentIds'), label];
  }), [
    ['S1', 'Open report'], ['S2', 'Open report'],
    ['S1,S2', 'Open all students in attendance report']
  ]);
  assert.deepEqual(rows.map(({ matchedConditions }) => matchedConditions), [
    [{ status: 'leftEarly', count: 3, minOccurrences: 2 }],
    [{ status: 'late', count: 1, minOccurrences: 1 }]
  ]);
  assert.match(htmlBody, /Alex &amp; Co/);
  assert.match(htmlBody, /<th scope="col"[^>]*>Criteria met<\/th>/);
  assert.match(htmlBody, /<strong>Left early<\/strong><br \/>3 recorded<br \/>Minimum 2/);
  assert.match(htmlBody, /<tfoot><tr[^>]*><th[^>]*>Matched student totals/);
  assert.ok(htmlBody.indexOf('Matched student totals') < htmlBody.indexOf('Open all students in attendance report'));
  assert.match(plainText, /Attendance checked through 2026-11-06/);
  assert.match(plainText, /Criteria met — Late 1 recorded \(minimum 1\)/);
  assert.match(plainText, /2 matched students · 11 eligible sessions · 77\.27% overall attendance/);
  assert.doesNotMatch(htmlBody + plainText, /Taylor Hall|Absent 2 recorded|Absent ≥ 2/);
});

test('draft previews use rule-specific tokens, render pasted HTML, and report unsuitable tokens', async () => {
  const managerTokens = emailCompose.getTemplatePlaceholders(ruleType, 'manager').map(({ token }) => token);
  assert.ok(managerTokens.includes('ATTENDANCE_REPORT_HTML'));
  assert.ok(managerTokens.includes('ATTENDANCE_STUDENT_TABLE_HTML'));
  assert.ok(!managerTokens.includes('ATTENDANCE_CRITERIA_HTML'));
  assert.ok(!managerTokens.includes('TEACHER_NAME'));
  assert.ok(emailCompose.getTemplatePlaceholders('session_not_final', 'recipient').some(({ token }) => token === 'SESSION_LIST_HTML'));
  const { preview, warnings } = await templatePreview.previewTemplate({
    ruleType, audience: 'manager', label: 'School <attendance>',
    templates: {
      subjectTemplate: '{{TEACHER_NAME}} {{FLAGGED_STUDENT_COUNT}}',
      bodyTextTemplate: 'Criteria {{ATTENDANCE_STUDENT_TABLE_HTML}}',
      bodyHtmlTemplate: '<html><head><style>p{color:blue}</style></head><body><p>{{RULE_LABEL}}</p><a title="A > B" href="https://example.invalid/?a=1&amp;b=2" onclick="noop()">Details</a><script>noop()</script>{{ATTENDANCE_STUDENT_TABLE_HTML}}</body></html>'
    }
  });
  assert.equal(warnings.length, 2);
  assert.match(preview.htmlBody, /School &lt;attendance&gt;/);
  assert.match(preview.htmlBody, /Alex Morgan/);
  assert.match(preview.htmlBody, /title="A &gt; B" href="https:\/\/example.invalid\/\?a=1&amp;b=2"/);
  assert.doesNotMatch(preview.htmlBody, /onclick|<script|amp;amp/);
});

test('the manager-only form and run review render against the normal view partials', async () => {
  const schoolViews = path.resolve(__dirname, '../MVC/views');
  const views = [schoolViews, path.resolve(__dirname, '../../../MVC/views')];
  const filename = (view) => path.join(schoolViews, 'school/notificationCenter', `${view}.ejs`);
  const rule = buildRule();
  const report = monitoring.buildReport({ period, conditions, students });
  const templateConfig = {
    monitoringStatuses: notificationRule.ATTENDANCE_MONITORING_STATUSES,
    legacyMonitoringExcuseLabel: notificationRule.LEGACY_MONITORING_EXCUSE_LABEL,
    formatMonitoringStatusCount: monitoring.formatStatusCount
  };
  const form = await ejs.renderFile(filename('ruleForm'), {
    ...templateConfig, rule, user: {}, access: {}, managerRecipients: [], studentRecipients: [], departmentOptions: [],
    ruleTypes: notificationRule.NOTIFICATION_RULE_TYPES,
    sessionDateRangeTypes: notificationRule.SESSION_DATE_RANGE_TYPES,
    notificationTimingModes: notificationRule.SESSION_NOTIFICATION_TIMING_MODES,
    monitoringPeriods: notificationRule.ATTENDANCE_MONITORING_PERIODS,
    formatNotificationTokenLabel: notificationRule.formatNotificationTokenLabel
  }, { views });
  assert.match(form, /selected>Attendance Monitoring/);
  assert.match(form, /name="rule\[managerSummary\]\[bodyHtmlTemplate\]"/);
  assert.match(form, /Absent Camera Off/);
  assert.match(form, /<option value="leftEarly"\s*>Left early<\/option>/);
  assert.match(form, />Late<\/option>\s*<option value="lateExcused"\s*>Late \(excused\)<\/option>/);
  assert.match(form, />Left early<\/option>\s*<option value="leftEarlyExcused"\s*>Left early \(excused\)<\/option>/);
  assert.match(form, />Absent<\/option>\s*<option value="absentExcused"\s*>Absent \(excused\)<\/option>/);
  assert.match(form, />Absent Camera Off<\/option>\s*<option value="acfExcused"\s*>Absent Camera Off \(excused\)<\/option>/);
  assert.doesNotMatch(form, /<option value="excused"/);
  const run = { id: 'RUN1', ruleType, attendanceMonitoring: report, asOfDate: period.throughDate };
  const html = await ejs.renderFile(filename('runDetail'), {
    ...templateConfig, title: 'Run review', run, rule, access: { canDispatch: true }, canScheduleMonitoringReport: true,
    presentationTree: { teachers: [] }, actionStateId: '', ruleAtAGlance: null, managerTimeZone: 'UTC',
    defaultManagerSendAtLocal: '', monitoringCriteriaLabel: monitoring.describeConditions(conditions),
    managerSummaryRows: [], managerSummaryPreview: { subject: 'Report', plainText: '', htmlBody: '<p>Report</p>' }
  }, { views });
  assert.match(html, /72\.22%/);
  assert.match(html, /<th scope="col" class="text-end">Left early<\/th>/);
  assert.match(html, /<td class="text-end fw-semibold">3 \(1 excused\)<\/td>/);
  assert.match(html, /Preview and schedule report/);
  assert.match(html, /&lt;p&gt;Report&lt;\/p&gt;/);
  assert.doesNotMatch(html, /id="ncScheduleEmailModal"/);
});
