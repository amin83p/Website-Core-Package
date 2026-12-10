'use strict';

const assert = require('assert');
const test = require('node:test');

const evaluationContext = require('../MVC/services/school/notificationCenterEvaluationContextService');

test('scheduled-task user receives org-wide attendance access on matrix request', () => {
  const req = evaluationContext.buildAttendanceMatrixRequest({
    activeOrgId: 'ORG1',
    id: 'scheduled-task',
    notificationCenterInternalEvaluation: true
  }, { classId: 'CLS1', startDate: '2026-09-15', endDate: '2026-09-15' });

  assert.equal(req.user.id, 'scheduled-task');
  assert.equal(req._attendanceAccess?.canViewRosterFields, true);
  assert.equal(req._attendanceAccess?.adminFlags?.readAll, true);
});

test('normal user matrix request does not inject attendance access', () => {
  const req = evaluationContext.buildAttendanceMatrixRequest({
    activeOrgId: 'ORG1',
    id: 'teacher-42'
  }, { classId: 'CLS1' });

  assert.equal(req._attendanceAccess, undefined);
});