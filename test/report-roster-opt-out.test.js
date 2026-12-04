const test = require('node:test');
const assert = require('node:assert/strict');

const reportRosterService = require('../packages/school/MVC/services/school/reportRosterService');
const reportAssignmentModel = require('../packages/school/MVC/models/school/reportAssignmentModel');

const students = [
  { id: 'STU20772', personId: '214271', orgId: '900000' }
];

test('resolveConfiguredTargetStudentIds treats empty row list as explicit zero targets', () => {
  const configured = reportRosterService.resolveConfiguredTargetStudentIds(
    { targetStudentIds: ['STU-OTHER'] },
    { targetStudentIds: [] }
  );
  assert.notEqual(configured, null);
  assert.deepEqual(configured, []);
});

test('filterReportOptOutStudentIds matches person id against student record opt-out', () => {
  const filtered = reportRosterService.filterReportOptOutStudentIds(
    ['214271'],
  {
      reportOptOutStudentIds: ['STU20772']
  },
  null,
  students
  );
  assert.deepEqual(filtered, []);
});

test('sanitizeAssignment preserves reportOptOutStudentIds on assignment and target rows', () => {
  const existing = {
    id: 'ASN-OPT-SAVE',
    orgId: 'org_test',
    classId: 'class_test',
    templateId: 'tpl_test',
    templateVersion: 1,
    reportScope: 'each_student',
    teacherIds: ['teacher_1'],
    status: 'active',
    targetRows: [{
      rowId: 'row_1',
      targetType: 'session',
      sessionId: 'sess_1',
      sessionDate: '2026-12-01',
      reportStartDate: '2026-12-01',
      reportDueDate: '2026-12-01',
      taskStartTime: '09:00',
      taskEndTime: '10:00',
      teacherId: 'teacher_1',
      status: 'active',
      targetStudentIds: [],
      templateId: 'tpl_test',
      templateVersion: 1
    }]
  };
  const sanitized = reportAssignmentModel.sanitizeAssignment({
    ...existing,
    reportOptOutStudentIds: ['214271'],
    targetRows: [{
      ...existing.targetRows[0],
      reportOptOutStudentIds: ['214271', 'STU20772']
    }]
  }, { isUpdate: true, existing });
  assert.deepEqual(sanitized.reportOptOutStudentIds, ['214271']);
  assert.deepEqual(sanitized.targetRows[0].reportOptOutStudentIds, ['214271', 'STU20772']);
});

test('resolveEachStudentTargetPersonIds returns empty when row targetStudentIds is explicit empty', async () => {
  const result = await reportRosterService.resolveEachStudentTargetPersonIds({
    assignment: { reportScope: 'each_student' },
    targetRow: { targetStudentIds: [] },
    resolveEnrollmentPersonIds: async () => ['214271', '999']
  });
  assert.deepEqual(result, []);
});