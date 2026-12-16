const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { setImmediate: flushEvents } = require('node:timers/promises');

const reviewService = require('../packages/school/MVC/services/school/schoolSemiMonthlyReportReviewService');
const instanceBookService = require('../packages/school/MVC/services/school/schoolSemiMonthlyReportInstanceBookService');
const sessionReportInstanceService = require('../packages/school/MVC/services/school/sessionReportInstanceService');
const reportIntegrityService = require('../packages/school/MVC/services/school/reportIntegrityService');
const reportGenerationEngineService = require('../packages/school/MVC/services/school/reportGenerationEngineService');
const schoolDataService = require('../packages/school/MVC/services/school/schoolDataService');
const reportMatrixService = require('../packages/school/MVC/services/school/reportMatrixService');
const semiMonthlyReportPolicyModel = require('../packages/school/MVC/models/school/semiMonthlyReportPolicyModel');

test('periodOverlaps and targetRowOverlapsDateRange respect inclusive ranges', () => {
  assert.equal(reviewService.periodOverlaps('2026-03-01', '2026-03-15', '2026-03-10', '2026-03-31'), true);
  assert.equal(reviewService.periodOverlaps('2026-03-01', '2026-03-15', '2026-03-16', '2026-03-31'), false);
  assert.equal(reviewService.targetRowOverlapsDateRange({
    reportStartDate: '2026-04-01',
    reportDueDate: '2026-04-30'
  }, '2026-04-10', '2026-04-20'), true);
  assert.equal(reviewService.targetRowOverlapsDateRange({
    sessionDate: '2026-05-01'
  }, '2026-05-01', '2026-05-15'), true);
});

test('sortReviewRowsForTeacherSection orders by class then due date', () => {
  const sorted = reviewService.sortReviewRowsForTeacherSection([
    { className: 'Zeta', templateTitle: 'B', reportDueDate: '2026-03-20' },
    { className: 'Alpha', templateTitle: 'A', reportDueDate: '2026-03-01' },
    { className: 'Alpha', templateTitle: 'B', reportDueDate: '2026-03-15' }
  ]);
  assert.deepEqual(sorted.map((row) => row.className), ['Alpha', 'Alpha', 'Zeta']);
  assert.equal(sorted[1].reportDueDate, '2026-03-15');
});

test('buildRowLifecycleMeta collects lock and unlock targets', () => {
  const meta = reviewService.buildRowLifecycleMeta([
    { status: 'submitted', id: 'INS-1', studentId: 'STU-1' },
    { status: 'submitted', id: 'INS-2' },
    { status: 'locked', id: 'INS-3', studentId: 'STU-3' },
    { status: 'draft', id: 'INS-4', studentId: 'STU-4' }
  ], true);
  assert.equal(meta.canLockSubmitted, true);
  assert.deepEqual(meta.lockStudentIds, ['STU-1']);
  assert.deepEqual(meta.lockInstanceIds, ['INS-2']);
  assert.equal(meta.canUnlockLocked, true);
  assert.deepEqual(meta.unlockInstanceIds, ['INS-3']);
  const noUnlock = reviewService.buildRowLifecycleMeta([
    { status: 'locked', id: 'INS-9', studentId: 'STU-9' }
  ], false);
  assert.equal(noUnlock.canUnlockLocked, false);
  assert.deepEqual(noUnlock.unlockInstanceIds, []);
});

test('tallyInstanceProgress counts pending, draft, submitted, and locked', () => {
  const progress = reviewService.tallyInstanceProgress([
    { isPendingAssignment: true },
    { status: 'draft' },
    { status: 'submitted' },
    { status: 'locked' }
  ]);
  assert.deepEqual(progress, { pending: 1, draft: 1, submitted: 1, locked: 1, total: 4 });
  assert.match(reviewService.buildStatusSummary(progress), /not started/);
  assert.match(reviewService.buildStatusSummary(progress), /locked/);
});

test('Review Reports totals each teacher’s reports and refreshes the affected counts after lock and unlock', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../packages/school/public/scripts/reviewReportsModal.js'), 'utf8');
  const handlers = {};
  const startDate = { value: '2026-05-01' };
  const endDate = { value: '2026-05-15' };
  const loadButton = { addEventListener: (_, handler) => { handlers.load = handler; } };
  const results = { addEventListener: (_, handler) => { handlers.action = handler; }, classList: { toggle() {} } };
  const counts = { innerHTML: '' };
  const card = { querySelector: () => counts };
  const rowAttributes = { 'data-review-assignment-id': 'A1', 'data-review-assignment-row-id': 'R1' };
  const tableRow = {
    isConnected: true,
    closest: () => card,
    getAttribute: (key) => rowAttributes[key],
    querySelector: () => ({ textContent: 'Progress report' }),
    replaceWith: (next) => { tableRow.html = next.html; }
  };
  const elements = {
    reviewReportsStartDate: startDate,
    reviewReportsEndDate: endDate,
    btn_reviewReportsLoad: loadButton,
    reviewReportsResults: results
  };
  const window = { confirm: () => true, ReportAssignmentDelete: { confirmUnlock: async () => true } };
  const requestedRanges = [];
  let locked = 0;
  const fetch = async (url, options) => {
    if (options?.method === 'POST') {
      locked = url.endsWith('/unlock') ? 0 : 1;
      return {
        ok: true,
        json: async () => ({ status: locked ? 'partial' : 'success', summary: { succeeded: 1, failed: locked } })
      };
    }
    const query = new URLSearchParams(url.split('?')[1]);
    requestedRanges.push(query.get('startDate'));
    const teachers = query.get('startDate') === '2026-05-01' ? [
      { teacherName: 'First Teacher', rows: [
        { assignmentId: 'A1', assignmentRowId: 'R1', progress: { pending: 3, draft: 1, submitted: 2 - locked, locked } },
        { assignmentId: 'A1', assignmentRowId: 'R2', progress: { pending: 2, draft: 4, submitted: 1, locked: 0 } }
      ] },
      { teacherName: 'Second Teacher', rows: [{ progress: { pending: 1 } }] }
    ] : [
      { teacherName: 'First Teacher', rows: [{ progress: { submitted: 4 } }] },
      { teacherName: 'Teacher With No Reports', rows: [{ progress: {} }] }
    ];
    return {
      ok: true,
      json: async () => ({
        status: 'success', startDate: query.get('startDate'), endDate: query.get('endDate'),
        canUnlockReportInstance: true, teachers
      })
    };
  };
  const document = {
    getElementById: (id) => elements[id],
    createElement: () => ({ querySelector() { return { html: this.innerHTML }; } })
  };
  vm.runInNewContext(source, { window, document, fetch, URLSearchParams });
  window.ReviewReportsModal.init();
  handlers.load();
  await flushEvents();

  const headers = [...results.innerHTML.matchAll(/<div class="card-header[\s\S]+?(?=<div class="collapse")/g)];
  assert.equal(headers.length, 2);
  const expectedBadges = [
    ['bi-circle', '5 Not started'], ['bi-pencil-square', '5 Drafted'],
    ['bi-check-circle-fill', '3 Submitted']
  ];
  for (const [icon, label] of expectedBadges) {
    assert.ok(headers[0][0].includes(`${icon}" aria-hidden="true"></i>${label}</span>`));
  }
  assert.doesNotMatch(headers[0][0], /Locked/);
  assert.match(headers[1][0], /1 Not started/);
  assert.doesNotMatch(headers[1][0], /Drafted|Submitted|Locked/);

  const action = (className, attributes) => {
    const button = { closest: () => tableRow, getAttribute: (key) => attributes[key] };
    handlers.action({ target: { closest: (selector) => selector === className ? button : null }, preventDefault() {} });
    return flushEvents();
  };
  const initialMarkup = results.innerHTML;
  startDate.value = '2026-06-01';
  endDate.value = '2026-06-15';
  await action('.js-review-lock-submitted', { 'data-assignment-id': 'A1', 'data-lock-instance-ids': 'I1,I2' });
  assert.match(counts.innerHTML, /5 Not started.*5 Drafted.*2 Submitted.*bi-lock-fill[^>]*><\/i>1 Locked/);
  assert.match(tableRow.html, />Locked<\/span>/);
  assert.equal(results.innerHTML, initialMarkup);

  await action('.js-review-unlock-locked', { 'data-unlock-instance-ids': 'I1' });
  assert.match(counts.innerHTML, /5 Not started.*5 Drafted.*3 Submitted/);
  assert.doesNotMatch(counts.innerHTML, /Locked/);
  assert.match(tableRow.html, />Submitted<\/span>/);
  assert.equal(results.innerHTML, initialMarkup);
  assert.deepEqual(requestedRanges, ['2026-05-01', '2026-05-01', '2026-05-01']);

  handlers.load();
  await flushEvents();
  assert.match(results.innerHTML, /(?:<span aria-hidden="true"><\/span>){2}<span class="badge[^>]*>.*4 Submitted/);
  assert.doesNotMatch(results.innerHTML, /Not started|Drafted|Locked/);
  assert.match(results.innerHTML, /Teacher With No Reports<\/button><div class="review-reports-status-counts"[^>]*><\/div>/);
  assert.doesNotMatch(results.innerHTML, /Second Teacher/);
});

test('buildAssignmentEditUrl targets assignment edit with rowId query', () => {
  const url = reviewService.buildAssignmentEditUrl('ASN-1', 'ROW-9');
  assert.match(url, /\/school\/reports\/assignments\/edit\/ASN-1/);
  assert.match(url, /[?&]rowId=ROW-9/);
});

test('buildSessionManageUrl and resolveSessionManageUrl link session-targeted assignments', () => {
  const manageUrl = reviewService.buildSessionManageUrl('CLS-1', 'SES-42');
  assert.equal(manageUrl, '/school/classes/CLS-1/sessions/SES-42');
  const resolved = reviewService.resolveSessionManageUrl(
    { classId: 'CLS-1', targetType: 'session', sessionId: 'SES-42' },
    { rowId: 'ROW-1', sessionId: 'SES-42', targetType: 'session' },
    'CLS-1'
  );
  assert.equal(resolved, manageUrl);
  assert.equal(reviewService.resolveSessionManageUrl(
    { classId: 'CLS-1', targetType: 'date', dueDate: '2026-03-01' },
    { rowId: 'ROW-1', sessionDate: '2026-03-01' },
    'CLS-1'
  ), '');
});

test('resolvePrimaryInstructorForClass prefers primary role over co-teachers', () => {
  const primary = reviewService.resolvePrimaryInstructorForClass({
    instructors: [
      { personId: 'SUB-1', name: 'Substitute Teacher', role: 'Co-teacher' },
      { personId: 'PRI-1', name: 'Taylor R.', role: 'Primary', primary: true }
    ]
  });
  assert.equal(primary.teacherId, 'PRI-1');
  assert.equal(primary.teacherName, 'Taylor R.');
});

test('filterRelatedInstanceRows keeps instances when session deliverer differs from instances', () => {
  const assignment = { id: 'ASN-1' };
  const targetRow = { rowId: 'ROW-1', teacherId: 'COVER-1' };
  const rows = reviewService.filterRelatedInstanceRows([
    { assignmentId: 'ASN-1', assignmentRowId: 'ROW-1', teacherId: 'PRI-1', status: 'draft' },
    { assignmentId: 'ASN-1', assignmentRowId: 'ROW-1', teacherId: 'COVER-1', status: 'submitted' },
    { assignmentId: 'ASN-1', assignmentRowId: 'ROW-OTHER', teacherId: 'PRI-1', status: 'draft' }
  ], assignment, targetRow);
  assert.equal(rows.length, 2);
  assert.ok(rows.some((row) => row.teacherId === 'PRI-1'));
  assert.ok(rows.some((row) => row.teacherId === 'COVER-1'));
});

test('review service links Fill Reports matrix for student-scoped assignments', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../packages/school/MVC/services/school/schoolSemiMonthlyReportReviewService.js'),
    'utf8'
  );
  assert.match(source, /\/school\/reports\/instances\/matrix\//);
  assert.match(source, /fillReportsUrl/);
  assert.match(source, /studentInstanceNav/);
  assert.match(source, /buildStudentInstanceNavigation/);
});

test('buildStudentInstanceNavigation groups students and sorts slots', () => {
  const nav = reviewService.buildStudentInstanceNavigation([
    {
      studentId: 'STU/2',
      studentName: 'Zara',
      assignmentId: 'ASN/2',
      assignmentRowId: 'ROW/2',
      teacherId: 'T/1',
      templateTitle: 'Monthly',
      className: 'Class B',
      reportDueDate: '2026-03-15'
    },
    {
      studentId: 'STU/1',
      studentName: 'Amy',
      assignmentId: 'ASN/1',
      assignmentRowId: 'ROW/1',
      teacherId: 'T/1',
      templateTitle: 'Progress',
      className: 'Class A',
      reportDueDate: '2026-03-01'
    },
    {
      studentId: 'STU/1',
      studentName: 'Amy',
      assignmentId: 'ASN/2',
      assignmentRowId: 'ROW/2',
      teacherId: 'T/1',
      templateTitle: 'Monthly',
      className: 'Class B',
      reportDueDate: '2026-03-15'
    }
  ]);
  assert.equal(nav.students.length, 2);
  assert.equal(nav.students[0].studentName, 'Amy');
  assert.equal(nav.students[1].studentName, 'Zara');
  assert.equal(nav.students[0].slots.length, 2);
  assert.equal(nav.students[0].slots[0].templateTitle, 'Monthly');
  assert.ok(nav.students[0].slots[0].slotKey);
  assert.doesNotMatch(nav.students[0].slots[0].templateTitle, /Fall|Spring/);
});

test('listPriorTargetRows returns earlier periods in reverse chronological order', () => {
  const assignment = {
    targetRows: [
      { rowId: 'R1', status: 'active', reportDueDate: '2026-01-15' },
      { rowId: 'R2', status: 'active', reportDueDate: '2026-01-31' },
      { rowId: 'R3', status: 'active', reportDueDate: '2026-02-15' }
    ]
  };
  const priors = instanceBookService.listPriorTargetRows(assignment, 'R3');
  assert.deepEqual(priors.map((row) => row.rowId), ['R2', 'R1']);
  assert.deepEqual(instanceBookService.listPriorTargetRows(assignment, 'R1').map((row) => row.rowId), []);
});

test('class report history uses earlier rows on the same assignment', async (t) => {
  const assignment = {
    id: 'ASN-1', orgId: 'ORG-1', classId: 'CLS-1', templateId: 'TPL-1', reportScope: 'class',
    targetRows: [
      { rowId: 'R1', reportDueDate: '2026-01-15', teacherId: 'TEA-1' },
      { rowId: 'R2', reportDueDate: '2026-01-31', teacherId: 'TEA-2' }
    ]
  };
  const prior = {
    id: 'CLASS-PRIOR', assignmentId: assignment.id, assignmentRowId: 'R1', templateId: 'TPL-1',
    teacherId: 'TEA-1', studentId: '', targetKey: 'class', status: 'submitted'
  };
  const current = { ...prior, id: 'CLASS-CURRENT', assignmentRowId: 'R2', teacherId: 'TEA-2' };
  t.mock.method(semiMonthlyReportPolicyModel, 'getPolicyForOrg', async () => ({ reportTemplateIds: ['TPL-1'] }));
  t.mock.method(reportIntegrityService, 'getAccessibleInstanceOrThrow', async (id) => (
    id === current.id ? current : prior
  ));
  t.mock.method(schoolDataService, 'getDataById', async (entity) => (
    entity === 'reportAssignments' ? assignment : { id: 'TPL-1', schema: { fields: [] } }
  ));
  t.mock.method(schoolDataService, 'fetchData', async (entity, query) => {
    assert.equal(entity, 'reportInstances');
    assert.equal(query.assignmentId__eq, assignment.id);
    return [
      { ...prior, id: 'STUDENT-PRIOR', studentId: 'STU-1', targetKey: 'student:STU-1' },
      { ...prior, id: 'OTHER-CLASS', assignmentId: 'ASN-OTHER' },
      prior
    ];
  });
  t.mock.method(reportGenerationEngineService, 'buildStudentPayload', async () => ({ mergedAnswers: {} }));

  const result = await instanceBookService.buildPreviousSnapshot({
    instanceId: current.id, req: { user: { activeOrgId: 'ORG-1' } }
  });
  assert.equal(result.instanceId, prior.id);
  assert.equal(result.reportDueDate, '2026-01-15');
});

test('a pending instance compares earlier reports across classes using the prior assignment', async (t) => {
  const assignment = {
    id: 'ASN-1', orgId: 'ORG-1', classId: 'CLS-1', templateId: 'TPL-1',
    reportScope: 'each_student', assignmentRowId: 'CURRENT'
  };
  const priorAssignment = {
    ...assignment, id: 'ASN-2', classId: 'CLS-2', templateId: 'TPL-BASE',
    targetRows: [{
      rowId: 'PRIOR', templateId: 'TPL-1', reportStartDate: '2026-01-01', reportDueDate: '2026-01-15',
      teacherId: 'EARLIER-TEACHER'
    }]
  };
  const template = {
    id: 'TPL-1', schema: { fields: [
      { id: 'score', type: 'number', label: 'Score' },
      { id: 'progress', type: 'select', options: [{ value: 'steady', label: 'Steady progress' }] },
      { id: 'effort', type: 'text', readOnly: true, conversionRule: {
        enabled: true, applyOnReadOnlyDisplay: true, expression: "ifelse(value >= prefill.threshold, 'S', 'G')"
      } }
    ] }
  };
  const priorInstance = {
    id: 'INS-1', assignmentId: priorAssignment.id, assignmentRowId: 'PRIOR', teacherId: 'EARLIER-TEACHER',
    orgId: 'ORG-1', classId: 'CLS-2', templateId: 'TPL-1', studentId: 'STU-1',
    targetKey: 'student:STU-1', status: 'submitted'
  };
  t.mock.method(semiMonthlyReportPolicyModel, 'getPolicyForOrg', async () => ({ reportTemplateIds: [template.id] }));
  t.mock.method(reportIntegrityService, 'resolveStartInstanceContext', async () => ({
    assignment, template, teacherId: 'CURRENT-TEACHER', targetStudentIds: ['STU-1'],
    assignmentRow: { rowId: 'CURRENT', reportDueDate: '2026-01-31' }
  }));
  const checkPrior = t.mock.method(reportIntegrityService, 'getAccessibleInstanceOrThrow', async () => {
    throw new Error('Opening historical reports must not trigger template relinking.');
  });
  const req = { user: { activeOrgId: 'ORG-1' }, accessScope: 'SCP_ORG' };
  t.mock.method(schoolDataService, 'fetchAllData', async (entity, query, reqUser, accessContext) => {
    assert.equal(reqUser, req.user);
    assert.deepEqual(accessContext, { scopeId: 'SCP_ORG' });
    if (entity === 'reportInstances') {
      assert.deepEqual(query, { orgId__eq: 'ORG-1', studentId__eq: 'STU-1', templateId__eq: 'TPL-1' });
      return [priorInstance];
    }
    assert.equal(entity, 'reportAssignments');
    assert.deepEqual(query, { orgId__eq: 'ORG-1', id__in: 'ASN-2' });
    return [priorAssignment];
  });
  t.mock.method(reportGenerationEngineService, 'buildStudentPayload', async (input) => {
    assert.equal(input.instance, priorInstance);
    assert.equal(input.assignment.id, 'ASN-2');
    assert.equal(input.assignment.assignmentRowId, 'PRIOR');
    assert.equal(input.assignment.classId, 'CLS-2');
    assert.equal(input.assignment.templateId, 'TPL-1');
    assert.equal(input.assignment.teacherId, 'EARLIER-TEACHER');
    return {
      mergedAnswers: { score: 0, progress: 'steady', effort: 94 },
      prefillSnapshot: { threshold: 90 }
    };
  });

  const options = { assignmentId: assignment.id, studentId: 'STU-1', req };
  const snapshot = await instanceBookService.buildPreviousSnapshot(options);
  assert.equal(snapshot.found, true);
  assert.equal(snapshot.instanceId, priorInstance.id);
  assert.equal(snapshot.reportStartDate, '2026-01-01');
  assert.equal(snapshot.reportDueDate, '2026-01-15');
  assert.equal(snapshot.readOnlyFields[0].value, 0);
  assert.deepEqual(snapshot.readOnlyFields[1].options, [{ value: 'steady', label: 'Steady progress' }]);
  assert.equal(snapshot.readOnlyFields[2].value, 'S');
  assert.equal(snapshot.readOnlyFields[2].rawValue, 94);
  assert.deepEqual(reportMatrixService.buildCalculationPrefill(template, { threshold: 90, other: 10 }), { threshold: 90 });
  assert.equal(checkPrior.mock.callCount(), 0);
  await assert.rejects(instanceBookService.buildPreviousSnapshot({ ...options, studentId: 'STU-2' }), /not part of the selected/);
});

test('a saved report compares earlier same-template instances in date order across classes', async (t) => {
  const baseAssignment = { orgId: 'ORG-1', templateId: 'TPL-1', reportScope: 'each_student' };
  const currentAssignment = {
    ...baseAssignment, id: 'ASN-CURRENT', classId: 'CLS-1',
    targetRows: [{ rowId: 'CURRENT', sessionDate: '2026-05-12', reportDueDate: '2026-05-31' }]
  };
  const previousAssignment = {
    ...baseAssignment, id: 'ASN-PRIOR', classId: 'CLS-2',
    targetRows: [
      { rowId: 'PRIOR', sessionDate: '2026-05-14', reportDueDate: '2026-05-15' },
      { rowId: 'SAME-DATE', sessionDate: '2026-05-28', reportDueDate: '2026-05-31' },
      { rowId: 'FUTURE', sessionDate: '2026-05-29', reportDueDate: '2026-06-15' },
      { rowId: 'DIFFERENT-TEMPLATE', templateId: 'TPL-OTHER', reportDueDate: '2026-05-29' }
    ]
  };
  const legacyAssignment = {
    ...baseAssignment, id: 'ASN-OLD', classId: 'CLS-3', dueDate: '2026-04-30'
  };
  const current = {
    id: 'INS-CURRENT', orgId: 'ORG-1', assignmentId: currentAssignment.id, assignmentRowId: 'CURRENT', classId: 'CLS-1',
    templateId: 'TPL-1', studentId: 'STU-1', targetKey: 'student:STU-1', sessionDate: '2026-05-12'
  };
  const prior = {
    ...current, id: 'INS-A', assignmentId: previousAssignment.id, assignmentRowId: 'PRIOR', classId: 'CLS-2',
    status: 'draft', sessionDate: '2026-05-14', audit: { createDateTime: '2026-05-16T00:00:00.000Z' }
  };
  const newerPrior = { ...prior, id: 'INS-Z', status: 'locked' };
  const legacy = {
    ...prior, id: 'INS-OLD', assignmentId: legacyAssignment.id, assignmentRowId: '', classId: 'CLS-3',
    status: 'submitted', templateVersion: 1, sessionDate: '2026-04-29'
  };
  const candidates = [
    current, prior, legacy, newerPrior,
    { ...prior, id: 'SAME', assignmentRowId: 'SAME-DATE' },
    { ...prior, id: 'FUTURE', assignmentRowId: 'FUTURE' },
    { ...prior, id: 'WRONG-ROW-TEMPLATE', assignmentRowId: 'DIFFERENT-TEMPLATE' },
    { ...prior, id: 'OTHER-TEMPLATE', templateId: 'TPL-OTHER' },
    { ...prior, id: 'OTHER-STUDENT', studentId: 'STU-2', targetKey: 'student:STU-2' },
    { ...prior, id: 'OTHER-ORG', orgId: 'ORG-2' },
    { ...prior, id: 'ARCHIVED', status: 'archived' },
    { ...prior, id: 'HIDDEN-ASSIGNMENT', assignmentId: 'ASN-HIDDEN' },
    { ...prior, id: 'MISMATCHED-CLASS', classId: 'CLS-OTHER' },
    { ...prior, id: 'MISSING-ROW', assignmentRowId: 'MISSING' }
  ];
  const assignments = [currentAssignment, previousAssignment, legacyAssignment];
  const template = { id: 'TPL-1', version: 2, schema: { fields: [] } };
  t.mock.method(semiMonthlyReportPolicyModel, 'getPolicyForOrg', async () => ({ reportTemplateIds: [template.id] }));
  t.mock.method(reportIntegrityService, 'getAccessibleInstanceOrThrow', async (id) => {
    assert.ok([current.id, legacy.id].includes(id), 'Only the current report is opened through the instance editor resolver.');
    return id === current.id ? current : legacy;
  });
  t.mock.method(schoolDataService, 'getDataById', async (entity, id) => (
    entity === 'reportAssignments' ? assignments.find((assignment) => assignment.id === id) : template
  ));
  t.mock.method(schoolDataService, 'fetchAllData', async (entity, query) => (
    entity === 'reportInstances' ? candidates : assignments.filter((assignment) => query.id__in.split(',').includes(assignment.id))
  ));
  const generate = t.mock.method(reportGenerationEngineService, 'buildStudentPayload', async () => ({ mergedAnswers: {} }));

  const req = { user: { activeOrgId: 'ORG-1' }, accessScope: 'SCP_ORG' };
  const previous = await Promise.all([1, 2, 3, 4].map((offset) => (
    instanceBookService.buildPreviousSnapshot({ instanceId: current.id, studentId: 'STU-2', offset, req })
  )));
  assert.deepEqual(previous.slice(0, 3).map((entry) => [entry.instanceId, entry.reportDueDate, entry.status]), [
    ['INS-Z', '2026-05-15', 'locked'],
    ['INS-A', '2026-05-15', 'draft'],
    ['INS-OLD', '2026-04-30', 'submitted']
  ]);
  assert.ok(previous.slice(0, 3).every((entry) => entry.found && entry.hasPeriod));
  assert.deepEqual(previous[3], { found: false, hasPeriod: false, offset: 4, message: 'No additional earlier reports are available.' });

  const generateLegacy = generate.mock.calls.find((call) => call.arguments[0].instance === legacy).arguments[0];
  assert.equal(generateLegacy.assignment.id, legacyAssignment.id);
  assert.equal(generateLegacy.instance.templateVersion, 1);
  const empty = await instanceBookService.buildPreviousSnapshot({ instanceId: legacy.id, req });
  assert.equal(empty.found, false);
  assert.equal(empty.hasPeriod, false);
  assert.match(empty.message, /No earlier saved reports/);
});

test('mapRowToDto builds matrix href for each-student assignments', () => {
  const assignment = {
    id: 'ASN-REVIEW',
    templateId: 'TPL-1',
    classId: 'CLS-1',
    reportScope: 'each_student',
    status: 'active'
  };
  const assignmentMap = new Map([[ 'ASN-REVIEW', assignment ]]);
  const dto = sessionReportInstanceService.mapRowToDto({
    assignmentId: 'ASN-REVIEW',
    assignmentRowId: 'ROW-1',
    teacherId: 'TEA-1',
    studentId: 'STU-1',
    status: 'draft'
  }, assignmentMap);
  assert.match(dto.matrixHref, /\/school\/reports\/instances\/matrix\/ASN-REVIEW/);
  assert.match(dto.matrixHref, /assignmentRowId=ROW-1/);
  assert.match(dto.matrixHref, /teacherId=TEA-1/);
});
