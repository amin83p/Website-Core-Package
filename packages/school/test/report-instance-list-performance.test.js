'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const repositories = require('../MVC/repositories/school');
const service = require('../MVC/services/school/reportViewService');
const school = require('../MVC/services/school/schoolDataService');
const people = require('../MVC/services/school/schoolPersonAccessService');
const hub = require('../MVC/services/school/schoolMasterAcademiaHubService');
const controller = require('../MVC/controllers/school/reportController');
const { requireCoreModule } = require('../MVC/services/school/schoolCoreContracts');

const reqUser = { id: 'USER', activeOrgId: 'ORG', personId: 'TEACHER' };
const assignment = {
  id: 'A', orgId: 'ORG', classId: 'C', templateId: 'T', status: 'active',
  teacherIds: ['TEACHER'], reportScope: 'each_student'
};
const instance = {
  id: 'I', orgId: 'ORG', classId: 'C', templateId: 'T', assignmentId: 'A', assignmentRowId: 'R',
  status: 'submitted', teacherId: 'TR', studentId: 'S1', targetKey: 'student:P1',
  sessionDate: '2026-01-01', answers: { student_name: 'First student', private: 'secret' }
};

function fixture(t) {
  const rows = {
    reportAssignments: [{ ...assignment, targetRows: [{
      rowId: 'R', teacherId: 'TEACHER', sessionDate: '2026-01-01',
      targetStudentIds: ['P1', 'P2', 'P3'], reportOptOutStudentIds: ['S3']
    }] }],
    reportInstances: [instance],
    classes: [{ id: 'C', title: 'Class One', orgId: 'ORG', sessions: [] }],
    reportTemplates: [{
      id: 'T', title: 'Example', orgId: 'ORG', pdfTemplate: { path: '/pdf' },
      schema: { fields: [{ id: 'summary', type: 'text', sharedAcrossStudents: true }] }
    }],
    teachers: [{ id: 'TR', personId: 'TEACHER', orgId: 'ORG' }],
    students: [1, 2, 3].map((n) => ({ id: 'S' + n, personId: 'P' + n, orgId: 'ORG' }))
  };
  const reads = {};
  for (const key of Object.keys(rows)) {
    reads[key] = t.mock.method(repositories[key], 'list', async () => rows[key]);
  }
  const names = t.mock.method(people, 'buildPersonByIdMap', async () => new Map([
    ['P2', { name: { first: 'Second', last: 'Student' } }]
  ]));
  return { rows, reads, names };
}

test('paging combines pending and stored rows, resolves visible names and keeps answers out of AJAX', async (t) => {
  const { rows, names } = fixture(t);
  rows.reportInstances.push({ ...instance, id: 'unrelated', orgId: 'OTHER', targetKey: 'student:P2' });
  const page = await service.buildInstanceListRows({ reqUser, pageQuery: { limit: 1 } });
  assert.equal(page.pagination.totalItems, 2);
  assert.equal(page.data[0].isPendingAssignment, true);
  assert.equal(page.data[0].studentName, 'Second Student');
  assert.equal(page.data[0].studentRecordId, 'S2');
  assert.deepEqual(names.mock.calls[0].arguments[0].personIds, ['TEACHER', 'P2']);
  assert.equal(names.mock.calls[0].arguments[0].namesOnly, true);
  const result = await controller.listInstances({
    query: { limit: '1', page: '2', autoOpenSingle: '1' }, user: reqUser,
    headers: { 'x-requested-with': 'XMLHttpRequest' }, xhr: true
  }, { json: (payload) => payload });
  assert.equal(result.pagination.totalItems, 2);
  assert.equal(result.results[0].studentName, 'First student');
  assert.equal(result.results[0].hasPdfTemplate, true);
  assert.equal(JSON.stringify(result).includes('secret'), false);
  const full = await service.buildInstanceListRows({ reqUser });
  assert.equal(full[1].answers.private, 'secret');
});

test('search and student filters keep warning siblings outside the visible results', async (t) => {
  const { rows } = fixture(t);
  rows.reportInstances.push(
    { ...instance, id: 'I2', studentId: 'S2', targetKey: 'student:P2', status: 'locked' },
    { ...instance, id: 'I3', assignmentRowId: 'other', status: 'archived' }
  );
  const result = await service.buildInstanceListRows({
    reqUser, q: 'second', studentFilter: 'P2', pageQuery: { limit: 1, page: 10 }
  });
  assert.equal(result.pagination.totalItems, 1);
  assert.equal(result.pagination.currentPage, 1);
  assert.equal(result.data[0].id, 'I2');
  assert.equal(result.data[0].sharedFieldsWillBeLockedOnReopen, true);
  assert.match(result.data[0].sharedFieldsReopenWarning, /another student report .* is submitted/);
});

test('selected students share one enrollment read per class but retain date-specific eligibility', async (t) => {
  const { rows } = fixture(t);
  rows.reportInstances = [];
  rows.reportAssignments[0].reportScope = 'selected_students';
  rows.reportAssignments[0].targetRows = Array.from({ length: 50 }, (_, i) => ({
    rowId: 'row' + i, teacherId: 'TEACHER', sessionDate: i % 2 ? '2026-03-01' : '2026-01-01',
    targetStudentIds: ['P1', 'P2']
  }));
  const periods = t.mock.method(school, 'getClassEnrollmentPeriodsByClassId', async () => [
    { orgId: 'ORG', studentId: 'S1', status: 'active', startDate: '2025-01-01', endDate: '2026-01-31' },
    { orgId: 'ORG', studentId: 'S2', status: 'active', startDate: '2026-02-01' }
  ]);
  const sessions = t.mock.method(school, 'getClassSessions', async () => []);
  const empty = await service.buildInstanceListRows({ reqUser, teacherFilter: 'OTHER' });
  assert.equal(empty.length, 0);
  assert.equal(periods.mock.callCount(), 0);
  const result = await service.buildInstanceListRows({ reqUser });
  assert.equal(periods.mock.callCount(), 1);
  assert.equal(sessions.mock.callCount(), 0);
  assert.equal(result.length, 50);
  assert.equal(result[0].studentId, 'P2');
  assert.equal(result[49].studentId, 'P1');
});

test('Hub reads classes and templates once and pages across all selected classes', async (t) => {
  const { rows, reads } = fixture(t);
  t.mock.method(requireCoreModule('MVC/services/adminAuthorityService'), 'isAdminForRequestAsync', async () => true);
  rows.classes.push({ id: 'C2', title: 'Class Two', orgId: 'ORG' });
  rows.reportTemplates.push({ id: 'T2', title: 'Other' });
  rows.reportAssignments.push({ ...assignment, classId: 'C2', id: 'A2', reportScope: 'class', sessionDate: '2025-01-01' });
  const result = await hub.getWorkspaceSection('report-instances', {
    classId: 'C,C2', page: '3', limit: '1'
  }, { user: reqUser });
  assert.equal(result.total, 3);
  assert.equal(result.pagination.currentPage, 3);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].classTitle, 'Class Two');
  assert.equal(result.templateOptions.length, 2);
  assert.equal(result.selectedClasses.length, 2);
  assert.equal(reads.classes.mock.callCount(), 1);
  assert.equal(reads.reportTemplates.mock.callCount(), 1);
  const options = reads.reportInstances.mock.calls[0].arguments[0];
  assert.equal(options.query.classId__in, 'C,C2');
  assert.equal(options.projection['answers.teacher_name'], 1);
  assert.equal(options.projection.answers, undefined);
  assert.ok(options.scope);
});

test('assignment reads are unbounded and preserve legacy session-date matches beyond 10,000 rows', async (t) => {
  const { rows, reads } = fixture(t);
  rows.reportInstances = Array.from({ length: 10001 }, (_, i) => ({
    ...instance, id: 'I' + i, status: 'draft', sessionId: 'old'
  }));
  const page = await service.buildInstanceListRows({
    reqUser, assignmentFilter: 'A', sessionFilter: 'new', sessionDateFilter: '2026-01-01',
    status: 'draft', pageQuery: { page: 501, limit: 20 }
  });
  const query = reads.reportInstances.mock.calls[0].arguments[0].query;
  assert.equal(query.assignmentId__eq, 'A');
  assert.equal(query.sessionId__eq, undefined);
  assert.equal(query.limit, 0);
  assert.equal(reads.reportAssignments.mock.calls[0].arguments[0].query.id__eq, 'A');
  assert.equal(page.pagination.totalItems, 10001);
  assert.equal(page.data[0].id, 'I10000');
});

test('list renders one page without auto-opening when more rows match, and checks lock access once', async (t) => {
  fixture(t);
  const lock = t.mock.method(service, 'canLockReportInstance', async () => true);
  const reopen = t.mock.method(service, 'canReopenReportInstanceToDraft', async () => true);
  t.mock.method(service, 'canUnlockReportInstance', async () => false);
  t.mock.method(service, 'canExportReportInstance', async () => true);
  let locals;
  await controller.listInstances({
    user: reqUser, headers: {}, query: { limit: '1', autoOpenSingle: 'true' }
  }, {
    render(view, data) {
      assert.equal(view, 'school/report/instanceList');
      locals = data;
    }
  });
  assert.equal(locals.pagination.totalItems, 2);
  assert.equal(locals.data.length, 1);
  assert.equal(locals.canLockReportInstance, true);
  assert.equal(locals.canReopenReportInstanceToDraft, true);
  assert.equal(locals.canUnlockReportInstance, false);
  assert.equal(lock.mock.callCount(), 1);
  assert.equal(reopen.mock.callCount(), 0);
});
