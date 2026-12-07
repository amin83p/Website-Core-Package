'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const conflictService = require('../MVC/services/school/sessionConflictDetectionService');
const schoolDataService = require('../MVC/services/school/schoolDataService');
const sessionStatusPolicyService = require('../MVC/services/school/sessionStatusPolicyService');
const leaveRequestService = require('../MVC/services/school/leaveRequestService');
const schoolPersonAccessService = require('../MVC/services/school/schoolPersonAccessService');

const ORG_ID = 'ORG-1';
const EXISTING_CLASS_ID = 'CLS-EXISTING';

function buildStatusMap() {
  return new Map([
    ['scheduled', {
      code: 'scheduled',
      excludeFromTeacherIndex: false,
      makeUpRequired: false
    }]
  ]);
}

function buildTakenOverSession() {
  return {
    sessionId: 'SES-TAKEN-OVER',
    date: '2026-09-08',
    startTime: '09:00',
    endTime: '10:00',
    status: 'scheduled',
    delivery: {
      deliveredBy: 'TEACHER-NEW',
      coTeachers: [{
        personId: 'TEACHER-OLD',
        roleLabel: 'Previous Teacher',
        paid: false
      }]
    }
  };
}

async function withConflictDependencies(callback) {
  const originals = {
    fetchAllData: schoolDataService.fetchAllData,
    getClassSessions: schoolDataService.getClassSessions,
    getStatusMap: sessionStatusPolicyService.getStatusMap,
    findApprovedLeaveConflicts: leaveRequestService.findApprovedLeaveConflicts,
    buildPersonByIdMap: schoolPersonAccessService.buildPersonByIdMap
  };

  schoolDataService.fetchAllData = async (entityType) => {
    if (entityType === 'classes') {
      return [{
        id: EXISTING_CLASS_ID,
        orgId: ORG_ID,
        title: 'Taken-over class',
        instructors: [
          { personId: 'TEACHER-OLD' },
          { personId: 'TEACHER-NEW' }
        ]
      }];
    }
    if (entityType === 'teachers') return [];
    return [];
  };
  schoolDataService.getClassSessions = async () => [buildTakenOverSession()];
  sessionStatusPolicyService.getStatusMap = async () => buildStatusMap();
  leaveRequestService.findApprovedLeaveConflicts = async () => [];
  schoolPersonAccessService.buildPersonByIdMap = async () => new Map();

  try {
    return await callback();
  } finally {
    Object.entries(originals).forEach(([key, value]) => {
      if (key === 'fetchAllData') schoolDataService.fetchAllData = value;
      else if (key === 'getClassSessions') schoolDataService.getClassSessions = value;
      else if (key === 'getStatusMap') sessionStatusPolicyService.getStatusMap = value;
      else if (key === 'findApprovedLeaveConflicts') leaveRequestService.findApprovedLeaveConflicts = value;
      else if (key === 'buildPersonByIdMap') schoolPersonAccessService.buildPersonByIdMap = value;
    });
  }
}

function buildProposedSession(personId) {
  return {
    sessionId: `SES-PROPOSED-${personId}`,
    date: '2026-09-08',
    startTime: '09:00',
    endTime: '10:00',
    status: 'scheduled',
    delivery: { deliveredBy: personId }
  };
}

test('former teacher may stage over a taken-over session, but the new main teacher may not', async () => {
  await withConflictDependencies(async () => {
    const previousTeacherConflicts = await conflictService.evaluateMasterScheduleStagedSessionConflicts({
      classData: { id: 'CLS-NEW', orgId: ORG_ID },
      proposedSessions: [buildProposedSession('TEACHER-OLD')],
      teacherId: 'TEACHER-OLD',
      reqUser: { activeOrgId: ORG_ID }
    });
    const mainTeacherConflicts = await conflictService.evaluateMasterScheduleStagedSessionConflicts({
      classData: { id: 'CLS-NEW', orgId: ORG_ID },
      proposedSessions: [buildProposedSession('TEACHER-NEW')],
      teacherId: 'TEACHER-NEW',
      reqUser: { activeOrgId: ORG_ID }
    });

    assert.equal(previousTeacherConflicts.hasConflicts, false);
    assert.equal(mainTeacherConflicts.hasConflicts, true);
    assert.equal(mainTeacherConflicts.teacherConflicts[0].conflictType, 'teacher_schedule');
  });
});

test('ordinary co-teacher sessions continue to block schedule conflicts', async () => {
  await withConflictDependencies(async () => {
    const originalGetClassSessions = schoolDataService.getClassSessions;
    schoolDataService.getClassSessions = async () => [{
      ...buildTakenOverSession(),
      delivery: {
        deliveredBy: 'TEACHER-NEW',
        coTeachers: [{ personId: 'TEACHER-OLD', roleLabel: 'Co-Teacher' }]
      }
    }];
    try {
      const result = await conflictService.evaluateMasterScheduleStagedSessionConflicts({
        classData: { id: 'CLS-NEW', orgId: ORG_ID },
        proposedSessions: [buildProposedSession('TEACHER-OLD')],
        teacherId: 'TEACHER-OLD',
        reqUser: { activeOrgId: ORG_ID }
      });
      assert.equal(result.hasConflicts, true);
      assert.equal(result.teacherConflicts[0].conflictType, 'teacher_schedule');
    } finally {
      schoolDataService.getClassSessions = originalGetClassSessions;
    }
  });
});
