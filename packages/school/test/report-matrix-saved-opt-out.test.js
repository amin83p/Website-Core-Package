'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const repos = require('../MVC/repositories/school');
const data = require('../MVC/services/school/schoolDataService');
const integrity = require('../MVC/services/school/reportIntegrityService');
const matrix = require('../MVC/services/school/reportMatrixService');
const book = require('../MVC/services/school/schoolSemiMonthlyReportInstanceBookService');
const policy = require('../MVC/models/school/semiMonthlyReportPolicyModel');
const view = require('../MVC/services/school/reportViewService');
const report = require('../MVC/services/school/reportService');

const reqUser = { id: 'user', activeOrgId: 'org', personId: 'teacher' };
const params = { assignmentId: 'assignment', assignmentRowId: 'session:S1:2026-11-16', teacherId: 'teacher' };

function fixture(t) {
  const row = {
    rowId: params.assignmentRowId, teacherId: 'teacher', targetType: 'session', sessionId: 'S1',
    sessionDate: '2026-11-30', reportStartDate: '2026-11-16', reportDueDate: '2026-11-30',
    targetStudentIds: ['person'], reportOptOutStudentIds: ['person', 'record'], status: 'active'
  };
  const common = { orgId: 'org', classId: 'class', templateId: 'template', templateVersion: 1 };
  const assignment = {
    ...common, id: params.assignmentId, reportScope: 'each_student', status: 'active',
    teacherIds: ['teacher'], targetRows: [row]
  };
  const instance = {
    ...common, ...params, id: 'saved', sessionId: 'S1', targetKey: 'student:person', studentId: 'person',
    status: 'submitted', prefillSnapshot: { student_full_name: 'Example Student' }, answers: { note: 'Saved note' }
  };
  const template = { id: 'template', orgId: 'org', schema: { fields: [{ id: 'note', type: 'text' }] } };
  const session = { sessionId: 'S1', date: row.sessionDate, conductReadyForReports: true, roster: [{ personId: 'person' }] };
  const classes = { id: 'class', orgId: 'org', registrationMode: 'rolling', sessions: [session] };
  const instances = [instance];
  t.mock.method(repos.reportAssignments, 'getById', async () => assignment);
  t.mock.method(repos.reportTemplates, 'getById', async () => template);
  t.mock.method(policy, 'getPolicyForOrg', async () => ({ reportTemplateIds: ['template'] }));
  t.mock.method(data, 'getDataById', async (key) => ({
    reportAssignments: assignment, reportTemplates: template, classes, reportInstances: instance
  })[key]);
  t.mock.method(data, 'getClassSessions', async () => classes.sessions);
  t.mock.method(data, 'getClassEnrollmentPeriodsByClassId', async () => []);
  const reads = t.mock.method(data, 'fetchData', async (key) => key === 'reportInstances' ? instances : []);
  t.mock.method(data, 'addData', async () => assert.fail('Must never recreate an opted-out target'));
  t.mock.method(data, 'updateData', async () => assert.fail('Must not modify the submitted report'));
  t.mock.method(view, 'isReportInstanceAdminEditor', async () => false);
  t.mock.method(view, 'canEditReportInstanceAnswers', async () => false);
  t.mock.method(report, 'buildPrefillSnapshot', async () => ({}));
  return { row, assignment, instance, instances, reads, session };
}

test('Fill Reports and both semi-monthly review requests open the same saved, read-only report', async (t) => {
  const { row, reads } = fixture(t);
  const { matrix: result } = await matrix.buildMatrixPageContext({ ...params, reqUser });
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].instanceId, 'saved');
  assert.equal(result.rows[0].locked, true);
  assert.equal(result.rows[0].answers.note, 'Saved note');
  assert.equal(reads.mock.calls.filter((c) => c.arguments[0] === 'reportInstances').length, 1);
  const req = { user: reqUser };
  const index = await book.buildBookIndex({ ...params, req });
  assert.equal(index.pages[0].instanceId, 'saved');
  assert.equal(index.pages[0].canEdit, false);
  const page = await book.buildBookPage({ instanceId: 'saved', req });
  assert.equal(page.isPending, false);
  assert.equal(page.status, 'submitted');
  assert.equal(page.canEdit, false);
  assert.equal(page.answers.note, 'Saved note');
  assert.deepEqual(row.reportOptOutStudentIds, ['person', 'record']);
  await assert.rejects(matrix.saveMatrixRow({ ...params, studentId: 'person', reqUser }), /Submitted report instances/);
  await assert.rejects(integrity.resolveStartInstanceContext({ ...params, reqUser }), /No students found/);
});

test('an opt-out still prevents pending rows and creation for missing, archived or unrelated reports', async (t) => {
  const { instances, instance } = fixture(t);
  instances.length = 0;
  for (const mismatch of [
    { status: 'archived' }, { assignmentRowId: 'other' }, { teacherId: 'other' }, { classId: 'other' },
    { orgId: 'other' }, { templateId: 'other' }, { sessionId: 'other' }, { studentId: 'other' },
    { assignmentId: 'other' }, { targetKey: 'student:other' }, { id: '' }
  ]) instances.push({ ...instance, ...mismatch });
  await assert.rejects(matrix.buildMatrixContext({ ...params, reqUser }), /No students found/);
  instances.length = 0;
  await assert.rejects(matrix.saveMatrixRow({ ...params, studentId: 'person', reqUser }), /No students found/);
});

test('a mixed row keeps normal pending targets and saved reports without restoring other opt-outs', async (t) => {
  const { row, session, instances, instance } = fixture(t);
  instances.unshift({ ...instance, id: 'wrong', studentId: 'different-person' });
  row.targetStudentIds.push('pending', 'removed');
  row.reportOptOutStudentIds.push('removed');
  const result = await matrix.buildMatrixContext({ ...params, reqUser });
  assert.deepEqual(result.rows.map((item) => item.studentId).sort(), ['pending', 'person']);
  assert.equal(result.rows.find((item) => item.studentId === 'pending').isPending, true);
  assert.equal(result.rows.find((item) => item.studentId === 'person').instanceId, 'saved');
  await assert.rejects(matrix.saveMatrixRow({ ...params, reqUser, studentId: 'removed' }), /not part of this assignment/);
  session.conductReadyForReports = false;
  await assert.rejects(matrix.buildMatrixContext({ ...params, reqUser }), /Class conduct must be completed/);
});
