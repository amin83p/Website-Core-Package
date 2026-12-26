const test = require('node:test');
const assert = require('node:assert/strict');

const schoolDataService = require('../MVC/services/school/schoolDataService');
const classEnrollmentReadService = require('../MVC/services/school/classEnrollmentReadService');
const schoolRepositories = require('../MVC/repositories/school');
const reportIntegrityService = require('../MVC/services/school/reportIntegrityService');
const reportRosterService = require('../MVC/services/school/reportRosterService');
const reportAssignmentStudentEligibilityService = require('../MVC/services/school/reportAssignmentStudentEligibilityService');
const sessionStatusPolicyService = require('../MVC/services/school/sessionStatusPolicyService');
const leaveRequestService = require('../MVC/services/school/leaveRequestService');

const reqUser = { id: 'USR-1', activeOrgId: '900000' };
const classData = { id: 'CLS-1', orgId: '900000', title: 'Class A', registrationMode: 'term_based' };
const template = {
  id: 'TPL-1',
  orgId: '900000',
  version: 1,
  allowedReportScopes: ['class', 'each_student', 'selected_students']
};

function buildSessionTargetRow(overrides = {}) {
  return {
    rowId: 'row-1',
    targetType: 'session',
    sessionId: 'SES-1',
    sessionDate: '2026-09-15',
    dueDate: '',
    reportStartDate: '2026-09-15',
    reportDueDate: '2026-09-15',
    taskStartTime: '09:00',
    taskEndTime: '10:00',
    conflictPermitted: true,
    teacherId: 'TCH-1',
    status: 'active',
    notes: '',
    ...overrides
  };
}

function stubAttendanceEligibleStudentMetrics(t) {
  const originals = {
    getClassEnrollmentPeriodsByClassId: schoolDataService.getClassEnrollmentPeriodsByClassId,
    getStatusMap: sessionStatusPolicyService.getStatusMap,
    findApprovedLeaveConflicts: leaveRequestService.findApprovedLeaveConflicts
  };
  schoolDataService.getClassEnrollmentPeriodsByClassId = async () => ([
    {
      id: 'PER-1',
      orgId: '900000',
      classId: 'CLS-1',
      studentId: 'REG-1',
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2026-12-31'
    },
    {
      id: 'PER-2',
      orgId: '900000',
      classId: 'CLS-1',
      studentId: 'REG-2',
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2026-12-31'
    },
    {
      id: 'PER-3',
      orgId: '900000',
      classId: 'CLS-1',
      studentId: 'REG-3',
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2026-12-31'
    }
  ]);
  sessionStatusPolicyService.getStatusMap = async () => new Map();
  leaveRequestService.findApprovedLeaveConflicts = async () => [];
  t.after(() => {
    schoolDataService.getClassEnrollmentPeriodsByClassId = originals.getClassEnrollmentPeriodsByClassId;
    sessionStatusPolicyService.getStatusMap = originals.getStatusMap;
    leaveRequestService.findApprovedLeaveConflicts = originals.findApprovedLeaveConflicts;
  });
}

test('resolveEachStudentTargetPersonIds prefers stored targetStudentIds over session roster', async () => {
  const personIds = await reportRosterService.resolveEachStudentTargetPersonIds({
    assignment: {
      reportScope: 'each_student',
      sessionId: 'SES-1',
      targetStudentIds: ['STU-1', 'STU-2']
    },
    classData,
    sessions: [{
      sessionId: 'SES-1',
      date: '2026-09-15',
      roster: [{ personId: 'STU-ROSTER-ONLY' }]
    }],
    reqUser,
    resolveEnrollmentPersonIds: async () => ['STU-ENROLLMENT']
  });
  assert.deepEqual(personIds, ['STU-1', 'STU-2']);
});

test('explicitly cleared targets stay empty, missing targets fall back to enrollment', async () => {
  const options = {
    assignment: {
      reportScope: 'each_student',
      sessionId: 'SES-1'
    },
    classData,
    sessions: [{
      sessionId: 'SES-1',
      date: '2026-09-15',
      roster: [{ personId: 'STU-ROSTER-ONLY' }]
    }],
    reqUser,
    resolveEnrollmentPersonIds: async () => ['STU-ENROLLMENT']
  };
  assert.deepEqual(await reportRosterService.resolveEachStudentTargetPersonIds(options), ['STU-ENROLLMENT']);
  assert.deepEqual(await reportRosterService.resolveEachStudentTargetPersonIds({
    ...options, assignment: { ...options.assignment, targetStudentIds: [] }
  }), []);
});

test('validateAssignmentCrossEntityContext succeeds for each_student when enrollment exists but session roster is empty', async (t) => {
  stubAttendanceEligibleStudentMetrics(t);
  const originals = {
    getDataById: schoolDataService.getDataById,
    getClassSessions: schoolDataService.getClassSessions,
    fetchAllData: schoolDataService.fetchAllData,
    getTemplateById: schoolRepositories.reportTemplates.getById,
    listActiveStudentIdsForClass: classEnrollmentReadService.listActiveStudentIdsForClass
  };
  try {
    schoolDataService.getDataById = async (entityType, id) => {
      if (entityType === 'classes' && id === 'CLS-1') return classData;
      return null;
    };
    schoolDataService.getClassSessions = async () => ([{
      sessionId: 'SES-1',
      date: '2026-09-15',
      startTime: '09:00',
      endTime: '10:00',
      roster: []
    }]);
    schoolDataService.fetchAllData = async (entityType) => {
      if (entityType === 'students') {
        return [
          { id: 'REG-1', personId: 'STU-1' },
          { id: 'REG-2', personId: 'STU-2' }
        ];
      }
      return [];
    };
    schoolRepositories.reportTemplates.getById = async () => template;
    classEnrollmentReadService.listActiveStudentIdsForClass = async () => ({
      source: 'canonical',
      studentIds: new Set(['REG-1', 'REG-2']),
      usedFallback: false
    });

    const result = await reportIntegrityService.validateAssignmentCrossEntityContext({
      classId: 'CLS-1',
      templateId: 'TPL-1',
      reqUser,
      reportScope: 'each_student',
      hasSessionTargets: true,
      selectedSessionIds: ['SES-1'],
      teacherIds: ['TCH-1'],
      requestedReportStartDate: '2026-09-15',
      requestedReportDueDate: '2026-09-15',
      selectedTargetStudentIds: [],
      targetRows: [buildSessionTargetRow()]
    });

    assert.deepEqual(result.persistedTargetStudentIds.sort(), ['STU-1', 'STU-2']);
  } finally {
    schoolDataService.getDataById = originals.getDataById;
    schoolDataService.getClassSessions = originals.getClassSessions;
    schoolDataService.fetchAllData = originals.fetchAllData;
    schoolRepositories.reportTemplates.getById = originals.getTemplateById;
    classEnrollmentReadService.listActiveStudentIdsForClass = originals.listActiveStudentIdsForClass;
  }
});

test('validateAssignmentCrossEntityContext fails when no students are enrolled for each_student scope', async () => {
  const originals = {
    getDataById: schoolDataService.getDataById,
    getClassSessions: schoolDataService.getClassSessions,
    fetchAllData: schoolDataService.fetchAllData,
    getTemplateById: schoolRepositories.reportTemplates.getById,
    listActiveStudentIdsForClass: classEnrollmentReadService.listActiveStudentIdsForClass
  };
  try {
    schoolDataService.getDataById = async (entityType, id) => {
      if (entityType === 'classes' && id === 'CLS-1') return classData;
      return null;
    };
    schoolDataService.getClassSessions = async () => ([{
      sessionId: 'SES-1',
      date: '2026-09-15',
      startTime: '09:00',
      endTime: '10:00',
      roster: []
    }]);
    schoolDataService.fetchAllData = async () => [];
    schoolRepositories.reportTemplates.getById = async () => template;
    classEnrollmentReadService.listActiveStudentIdsForClass = async () => ({
      source: 'canonical',
      studentIds: new Set(),
      usedFallback: false
    });

    await assert.rejects(
      () => reportIntegrityService.validateAssignmentCrossEntityContext({
        classId: 'CLS-1',
        templateId: 'TPL-1',
        reqUser,
        reportScope: 'each_student',
        hasSessionTargets: true,
        selectedSessionIds: ['SES-1'],
        teacherIds: ['TCH-1'],
        requestedReportStartDate: '2026-09-15',
        requestedReportDueDate: '2026-09-15',
        selectedTargetStudentIds: [],
        targetRows: [buildSessionTargetRow()]
      }),
      /No students with active enrollment for any target row/
    );
  } finally {
    schoolDataService.getDataById = originals.getDataById;
    schoolDataService.getClassSessions = originals.getClassSessions;
    schoolDataService.fetchAllData = originals.fetchAllData;
    schoolRepositories.reportTemplates.getById = originals.getTemplateById;
    classEnrollmentReadService.listActiveStudentIdsForClass = originals.listActiveStudentIdsForClass;
  }
});

test('resolveEachStudentTargetPersonIds prefers targetRow targetStudentIds over assignment ids', async () => {
  const personIds = await reportRosterService.resolveEachStudentTargetPersonIds({
    assignment: {
      reportScope: 'each_student',
      targetStudentIds: ['STU-ASSIGNMENT']
    },
    targetRow: {
      targetStudentIds: ['STU-ROW-1', 'STU-ROW-2']
    },
    reqUser,
    resolveEnrollmentPersonIds: async () => ['STU-ENROLLMENT']
  });
  assert.deepEqual(personIds, ['STU-ROW-1', 'STU-ROW-2']);
});

test('validateAssignmentCrossEntityContext allows different student sets per row', async (t) => {
  stubAttendanceEligibleStudentMetrics(t);
  const originals = {
    getDataById: schoolDataService.getDataById,
    getClassSessions: schoolDataService.getClassSessions,
    fetchAllData: schoolDataService.fetchAllData,
    getTemplateById: schoolRepositories.reportTemplates.getById,
    listActiveStudentIdsForClass: classEnrollmentReadService.listActiveStudentIdsForClass
  };
  try {
    schoolDataService.getDataById = async (entityType, id) => {
      if (entityType === 'classes' && id === 'CLS-1') return classData;
      return null;
    };
    schoolDataService.getClassSessions = async () => ([
      {
        sessionId: 'SES-1',
        date: '2026-09-15',
        startTime: '09:00',
        endTime: '10:00',
        roster: []
      },
      {
        sessionId: 'SES-2',
        date: '2026-09-22',
        startTime: '09:00',
        endTime: '10:00',
        roster: []
      }
    ]);
    schoolDataService.fetchAllData = async (entityType) => {
      if (entityType === 'students') {
        return [
          { id: 'REG-1', personId: 'STU-1' },
          { id: 'REG-2', personId: 'STU-2' },
          { id: 'REG-3', personId: 'STU-3' }
        ];
      }
      return [];
    };
    schoolRepositories.reportTemplates.getById = async () => template;
    classEnrollmentReadService.listActiveStudentIdsForClass = async ({ startDate }) => {
      if (startDate === '2026-09-15') {
        return { source: 'canonical', studentIds: new Set(['REG-1', 'REG-2']), usedFallback: false };
      }
      return { source: 'canonical', studentIds: new Set(['REG-2', 'REG-3']), usedFallback: false };
    };

    const result = await reportIntegrityService.validateAssignmentCrossEntityContext({
      classId: 'CLS-1',
      templateId: 'TPL-1',
      reqUser,
      reportScope: 'selected_students',
      hasSessionTargets: true,
      selectedSessionIds: ['SES-1', 'SES-2'],
      teacherIds: ['TCH-1'],
      requestedReportStartDate: '2026-09-15',
      requestedReportDueDate: '2026-09-22',
      selectedTargetStudentIds: [],
      targetRows: [
        buildSessionTargetRow({
          rowId: 'row-1',
          sessionId: 'SES-1',
          sessionDate: '2026-09-15',
          reportStartDate: '2026-09-15',
          reportDueDate: '2026-09-15',
          targetStudentIds: ['STU-1']
        }),
        buildSessionTargetRow({
          rowId: 'row-2',
          sessionId: 'SES-2',
          sessionDate: '2026-09-22',
          reportStartDate: '2026-09-22',
          reportDueDate: '2026-09-22',
          targetStudentIds: ['STU-3']
        })
      ]
    });

    assert.deepEqual(result.effectiveTargetRows[0].targetStudentIds, ['STU-1']);
    assert.deepEqual(result.effectiveTargetRows[1].targetStudentIds, ['STU-3']);
    assert.deepEqual(result.persistedTargetStudentIds.sort(), ['STU-1', 'STU-3']);
  } finally {
    schoolDataService.getDataById = originals.getDataById;
    schoolDataService.getClassSessions = originals.getClassSessions;
    schoolDataService.fetchAllData = originals.fetchAllData;
    schoolRepositories.reportTemplates.getById = originals.getTemplateById;
    classEnrollmentReadService.listActiveStudentIdsForClass = originals.listActiveStudentIdsForClass;
  }
});

test('validateAssignmentCrossEntityContext stores per-row targetStudentIds for each_student', async (t) => {
  stubAttendanceEligibleStudentMetrics(t);
  const originals = {
    getDataById: schoolDataService.getDataById,
    getClassSessions: schoolDataService.getClassSessions,
    fetchAllData: schoolDataService.fetchAllData,
    getTemplateById: schoolRepositories.reportTemplates.getById,
    listActiveStudentIdsForClass: classEnrollmentReadService.listActiveStudentIdsForClass
  };
  try {
    schoolDataService.getDataById = async (entityType, id) => {
      if (entityType === 'classes' && id === 'CLS-1') return classData;
      return null;
    };
    schoolDataService.getClassSessions = async () => ([{
      sessionId: 'SES-1',
      date: '2026-09-15',
      startTime: '09:00',
      endTime: '10:00',
      roster: []
    }]);
    schoolDataService.fetchAllData = async (entityType) => {
      if (entityType === 'students') {
        return [
          { id: 'REG-1', personId: 'STU-1' },
          { id: 'REG-2', personId: 'STU-2' }
        ];
      }
      return [];
    };
    schoolRepositories.reportTemplates.getById = async () => template;
    classEnrollmentReadService.listActiveStudentIdsForClass = async () => ({
      source: 'canonical',
      studentIds: new Set(['REG-1', 'REG-2']),
      usedFallback: false
    });

    const result = await reportIntegrityService.validateAssignmentCrossEntityContext({
      classId: 'CLS-1',
      templateId: 'TPL-1',
      reqUser,
      reportScope: 'each_student',
      hasSessionTargets: true,
      selectedSessionIds: ['SES-1'],
      teacherIds: ['TCH-1'],
      requestedReportStartDate: '2026-09-15',
      requestedReportDueDate: '2026-09-15',
      selectedTargetStudentIds: [],
      targetRows: [buildSessionTargetRow({ targetStudentIds: ['STU-1'] })]
    });

    assert.deepEqual(result.effectiveTargetRows[0].targetStudentIds, ['STU-1']);
    assert.deepEqual(result.persistedTargetStudentIds, ['STU-1']);
  } finally {
    schoolDataService.getDataById = originals.getDataById;
    schoolDataService.getClassSessions = originals.getClassSessions;
    schoolDataService.fetchAllData = originals.fetchAllData;
    schoolRepositories.reportTemplates.getById = originals.getTemplateById;
    classEnrollmentReadService.listActiveStudentIdsForClass = originals.listActiveStudentIdsForClass;
  }
});

test('validateAssignmentCrossEntityContext validates only per-row students when target rows are provided', async (t) => {
  stubAttendanceEligibleStudentMetrics(t);
  const originals = {
    getDataById: schoolDataService.getDataById,
    getClassSessions: schoolDataService.getClassSessions,
    fetchAllData: schoolDataService.fetchAllData,
    getTemplateById: schoolRepositories.reportTemplates.getById,
    listActiveStudentIdsForClass: classEnrollmentReadService.listActiveStudentIdsForClass
  };
  try {
    schoolDataService.getDataById = async (entityType, id) => {
      if (entityType === 'classes' && id === 'CLS-1') return classData;
      return null;
    };
    schoolDataService.getClassSessions = async () => ([
      {
        sessionId: 'SES-1',
        date: '2026-09-08',
        startTime: '09:00',
        endTime: '10:00',
        roster: []
      },
      {
        sessionId: 'SES-2',
        date: '2026-09-15',
        startTime: '09:00',
        endTime: '10:00',
        roster: []
      }
    ]);
    schoolDataService.fetchAllData = async (entityType) => {
      if (entityType === 'students') {
        return [
          { id: 'REG-1', personId: 'STU-1', displayName: 'Row One Student' },
          { id: 'REG-2', personId: 'STU-2', displayName: 'Row Two Student' }
        ];
      }
      return [];
    };
    schoolRepositories.reportTemplates.getById = async () => template;
    classEnrollmentReadService.listActiveStudentIdsForClass = async () => ({
      source: 'canonical',
      studentIds: new Set(['REG-1']),
      usedFallback: false
    });

    await assert.rejects(
      () => reportIntegrityService.validateAssignmentCrossEntityContext({
        classId: 'CLS-1',
        templateId: 'TPL-1',
        reqUser,
        reportScope: 'selected_students',
        hasSessionTargets: true,
        selectedSessionIds: ['SES-1', 'SES-2'],
        teacherIds: ['TCH-1'],
        requestedReportStartDate: '2026-09-01',
        requestedReportDueDate: '2026-09-15',
        selectedTargetStudentIds: ['STU-1', 'STU-2'],
        targetRows: [
          buildSessionTargetRow({
            rowId: 'row-1',
            sessionId: 'SES-1',
            sessionDate: '2026-09-08',
            reportStartDate: '2026-09-08',
            reportDueDate: '2026-09-15',
            targetStudentIds: ['STU-1']
          }),
          buildSessionTargetRow({
            rowId: 'row-2',
            sessionId: 'SES-2',
            sessionDate: '2026-09-15',
            reportStartDate: '2026-09-08',
            reportDueDate: '2026-09-15',
            targetStudentIds: ['STU-2']
          })
        ]
      }),
      (error) => {
        const message = String(error?.message || error);
        assert.match(message, /Row Two Student/);
        assert.doesNotMatch(message, /Row One Student/);
        return true;
      }
    );
  } finally {
    schoolDataService.getDataById = originals.getDataById;
    schoolDataService.getClassSessions = originals.getClassSessions;
    schoolDataService.fetchAllData = originals.fetchAllData;
    schoolRepositories.reportTemplates.getById = originals.getTemplateById;
    classEnrollmentReadService.listActiveStudentIdsForClass = originals.listActiveStudentIdsForClass;
  }
});

test('validateAssignmentCrossEntityContext lists students not enrolled for target row', async () => {
  const originals = {
    getDataById: schoolDataService.getDataById,
    getClassSessions: schoolDataService.getClassSessions,
    fetchAllData: schoolDataService.fetchAllData,
    getTemplateById: schoolRepositories.reportTemplates.getById,
    listActiveStudentIdsForClass: classEnrollmentReadService.listActiveStudentIdsForClass
  };
  try {
    schoolDataService.getDataById = async (entityType, id) => {
      if (entityType === 'classes' && id === 'CLS-1') return classData;
      return null;
    };
    schoolDataService.getClassSessions = async () => ([{
      sessionId: 'SES-1',
      date: '2026-09-15',
      startTime: '09:00',
      endTime: '10:00',
      roster: []
    }]);
    schoolDataService.fetchAllData = async (entityType) => {
      if (entityType === 'students') {
        return [
          { id: 'REG-1', personId: 'STU-1', displayName: 'Ada Active' },
          { id: 'REG-2', personId: 'STU-2', displayName: 'Ben Inactive' }
        ];
      }
      return [];
    };
    schoolRepositories.reportTemplates.getById = async () => template;
    classEnrollmentReadService.listActiveStudentIdsForClass = async () => ({
      source: 'canonical',
      studentIds: new Set(['REG-1']),
      usedFallback: false
    });

    await assert.rejects(
      () => reportIntegrityService.validateAssignmentCrossEntityContext({
        classId: 'CLS-1',
        templateId: 'TPL-1',
        reqUser,
        reportScope: 'selected_students',
        hasSessionTargets: true,
        selectedSessionIds: ['SES-1'],
        teacherIds: ['TCH-1'],
        requestedReportStartDate: '2026-09-01',
        requestedReportDueDate: '2026-09-15',
        selectedTargetStudentIds: [],
        targetRows: [buildSessionTargetRow({
          sessionDate: '2026-09-15',
          reportStartDate: '2026-09-15',
          reportDueDate: '2026-09-15',
          targetStudentIds: ['STU-1', 'STU-2']
        })]
      }),
      (error) => {
        const message = String(error?.message || error);
        assert.ok(message.startsWith('INACTIVE_ENROLLMENT_ROW|'));
        assert.match(message, /Ben Inactive/);
        assert.doesNotMatch(message, /student REG-2/);
        assert.match(message, /2026-09-15 through 2026-09-15/);
        return true;
      }
    );
  } finally {
    schoolDataService.getDataById = originals.getDataById;
    schoolDataService.getClassSessions = originals.getClassSessions;
    schoolDataService.fetchAllData = originals.fetchAllData;
    schoolRepositories.reportTemplates.getById = originals.getTemplateById;
    classEnrollmentReadService.listActiveStudentIdsForClass = originals.listActiveStudentIdsForClass;
  }
});

test('validateAssignmentCrossEntityContext uses picker roster statuses so withdrawn overlap can save', async () => {
  const originals = {
    getDataById: schoolDataService.getDataById,
    getClassSessions: schoolDataService.getClassSessions,
    fetchAllData: schoolDataService.fetchAllData,
    getTemplateById: schoolRepositories.reportTemplates.getById,
    listActiveStudentIdsForClass: classEnrollmentReadService.listActiveStudentIdsForClass,
    resolveSelectablePersonIdsForTargetRow: reportAssignmentStudentEligibilityService.resolveSelectablePersonIdsForTargetRow
  };
  const receivedCanonicalStatuses = [];
  try {
    schoolDataService.getDataById = async (entityType, id) => {
      if (entityType === 'classes' && id === 'CLS-1') return classData;
      return null;
    };
    schoolDataService.getClassSessions = async () => ([{
      sessionId: 'SES-0',
      date: '2026-10-01',
      startTime: '09:00',
      endTime: '10:00',
      roster: []
    }, {
      sessionId: 'SES-1',
      date: '2026-10-15',
      startTime: '09:00',
      endTime: '10:00',
      roster: []
    }]);
    schoolDataService.fetchAllData = async (entityType) => {
      if (entityType === 'students') {
        return [
          { id: 'REG-1', personId: 'STU-1', displayName: 'Ada Active' },
          { id: 'REG-2', personId: 'STU-2', displayName: 'Guy Withdrawn' }
        ];
      }
      return [];
    };
    schoolRepositories.reportTemplates.getById = async () => template;
    classEnrollmentReadService.listActiveStudentIdsForClass = async (opts = {}) => {
      receivedCanonicalStatuses.push(opts.canonicalStatuses);
      return { source: 'canonical', studentIds: new Set(['REG-1', 'REG-2']), usedFallback: false };
    };
    reportAssignmentStudentEligibilityService.resolveSelectablePersonIdsForTargetRow = async () => ['STU-1', 'STU-2'];

    await reportIntegrityService.validateAssignmentCrossEntityContext({
      classId: 'CLS-1',
      templateId: 'TPL-1',
      reqUser,
      reportScope: 'selected_students',
      hasSessionTargets: true,
      selectedSessionIds: ['SES-1'],
      teacherIds: ['TCH-1'],
      requestedReportStartDate: '2026-10-01',
      requestedReportDueDate: '2026-10-15',
      selectedTargetStudentIds: [],
      targetRows: [buildSessionTargetRow({
        sessionId: 'SES-1',
        sessionDate: '2026-10-15',
        reportStartDate: '2026-10-01',
        reportDueDate: '2026-10-15',
        targetStudentIds: ['STU-1', 'STU-2']
      })]
    });

    assert.ok(receivedCanonicalStatuses.length >= 1);
    assert.ok(
      receivedCanonicalStatuses[0].includes('withdrawn'),
      'expected assignment save to use picker roster statuses including withdrawn'
    );
  } finally {
    schoolDataService.getDataById = originals.getDataById;
    schoolDataService.getClassSessions = originals.getClassSessions;
    schoolDataService.fetchAllData = originals.fetchAllData;
    schoolRepositories.reportTemplates.getById = originals.getTemplateById;
    classEnrollmentReadService.listActiveStudentIdsForClass = originals.listActiveStudentIdsForClass;
    reportAssignmentStudentEligibilityService.resolveSelectablePersonIdsForTargetRow = originals.resolveSelectablePersonIdsForTargetRow;
  }
});

test('validateAssignmentCrossEntityContext skips enrollment on unchanged rows when validateOnlyRowIds is set', async (t) => {
  stubAttendanceEligibleStudentMetrics(t);
  const originals = {
    getDataById: schoolDataService.getDataById,
    getClassSessions: schoolDataService.getClassSessions,
    fetchAllData: schoolDataService.fetchAllData,
    getTemplateById: schoolRepositories.reportTemplates.getById,
    listActiveStudentIdsForClass: classEnrollmentReadService.listActiveStudentIdsForClass
  };
  try {
    schoolDataService.getDataById = async (entityType, id) => {
      if (entityType === 'classes' && id === 'CLS-1') return classData;
      return null;
    };
    schoolDataService.getClassSessions = async () => ([{
      sessionId: 'SES-1',
      date: '2026-10-29',
      startTime: '09:00',
      endTime: '10:00',
      roster: []
    }, {
      sessionId: 'SES-2',
      date: '2026-09-15',
      startTime: '09:00',
      endTime: '10:00',
      roster: []
    }]);
    schoolDataService.fetchAllData = async (entityType) => {
      if (entityType === 'students') {
        return [
          { id: 'REG-1', personId: 'STU-1', displayName: 'Ada Active' },
          { id: 'REG-2', personId: 'STU-2', displayName: 'Ben Inactive' }
        ];
      }
      return [];
    };
    schoolRepositories.reportTemplates.getById = async () => template;
    classEnrollmentReadService.listActiveStudentIdsForClass = async ({ startDate, endDate } = {}) => {
      const start = String(startDate || '').trim();
      const end = String(endDate || '').trim();
      if (start === '2026-09-15' && end === '2026-09-15') {
        return { source: 'canonical', studentIds: new Set(['REG-1']), usedFallback: false };
      }
      if (start === '2026-10-16' && end === '2026-10-29') {
        return { source: 'canonical', studentIds: new Set(['REG-1']), usedFallback: false };
      }
      return { source: 'canonical', studentIds: new Set(['REG-1']), usedFallback: false };
    };

    const result = await reportIntegrityService.validateAssignmentCrossEntityContext({
      classId: 'CLS-1',
      templateId: 'TPL-1',
      reqUser,
      reportScope: 'each_student',
      hasSessionTargets: true,
      selectedSessionIds: ['SES-1'],
      teacherIds: ['TCH-1'],
      requestedReportStartDate: '2026-10-16',
      requestedReportDueDate: '2026-10-29',
      selectedTargetStudentIds: [],
      validateOnlyRowIds: ['session:SES-1:2026-10-16'],
      targetRows: [
        buildSessionTargetRow({
          rowId: 'row-stale-sep',
          sessionId: 'SES-2',
          sessionDate: '2026-09-15',
          reportStartDate: '2026-09-15',
          reportDueDate: '2026-09-15',
          targetStudentIds: ['STU-1', 'STU-2']
        }),
        buildSessionTargetRow({
          rowId: 'session:SES-1:2026-10-16',
          sessionId: 'SES-1',
          sessionDate: '2026-10-29',
          reportStartDate: '2026-10-16',
          reportDueDate: '2026-10-29',
          targetStudentIds: ['STU-1']
        })
      ]
    });

    assert.deepEqual(result.effectiveTargetRows[0].targetStudentIds, ['STU-1', 'STU-2']);
    assert.deepEqual(result.effectiveTargetRows[1].targetStudentIds, ['STU-1']);
    assert.deepEqual(result.persistedTargetStudentIds.sort(), ['STU-1', 'STU-2']);
  } finally {
    schoolDataService.getDataById = originals.getDataById;
    schoolDataService.getClassSessions = originals.getClassSessions;
    schoolDataService.fetchAllData = originals.fetchAllData;
    schoolRepositories.reportTemplates.getById = originals.getTemplateById;
    classEnrollmentReadService.listActiveStudentIdsForClass = originals.listActiveStudentIdsForClass;
  }
});

test('validateAssignmentCrossEntityContext fails selected_students when a row has no students', async () => {
  const originals = {
    getDataById: schoolDataService.getDataById,
    getClassSessions: schoolDataService.getClassSessions,
    fetchAllData: schoolDataService.fetchAllData,
    getTemplateById: schoolRepositories.reportTemplates.getById,
    listActiveStudentIdsForClass: classEnrollmentReadService.listActiveStudentIdsForClass
  };
  try {
    schoolDataService.getDataById = async (entityType, id) => {
      if (entityType === 'classes' && id === 'CLS-1') return classData;
      return null;
    };
    schoolDataService.getClassSessions = async () => ([{
      sessionId: 'SES-1',
      date: '2026-09-15',
      startTime: '09:00',
      endTime: '10:00',
      roster: []
    }]);
    schoolDataService.fetchAllData = async (entityType) => {
      if (entityType === 'students') {
        return [{ id: 'REG-1', personId: 'STU-1' }];
      }
      return [];
    };
    schoolRepositories.reportTemplates.getById = async () => template;
    classEnrollmentReadService.listActiveStudentIdsForClass = async () => ({
      source: 'canonical',
      studentIds: new Set(['REG-1']),
      usedFallback: false
    });

    await assert.rejects(
      () => reportIntegrityService.validateAssignmentCrossEntityContext({
        classId: 'CLS-1',
        templateId: 'TPL-1',
        reqUser,
        reportScope: 'selected_students',
        hasSessionTargets: true,
        selectedSessionIds: ['SES-1'],
        teacherIds: ['TCH-1'],
        requestedReportStartDate: '2026-09-15',
        requestedReportDueDate: '2026-09-15',
        selectedTargetStudentIds: [],
        targetRows: [buildSessionTargetRow({ targetStudentIds: [] })]
      }),
      /Select at least one student for target row/
    );
  } finally {
    schoolDataService.getDataById = originals.getDataById;
    schoolDataService.getClassSessions = originals.getClassSessions;
    schoolDataService.fetchAllData = originals.fetchAllData;
    schoolRepositories.reportTemplates.getById = originals.getTemplateById;
    classEnrollmentReadService.listActiveStudentIdsForClass = originals.listActiveStudentIdsForClass;
  }
});

test('resolveStartInstanceContext uses targetRow targetStudentIds for each_student', async () => {
  const originals = {
    getDataById: schoolDataService.getDataById,
    getClassSessions: schoolDataService.getClassSessions,
    getTemplateById: schoolRepositories.reportTemplates.getById,
    getAssignmentById: schoolRepositories.reportAssignments.getById
  };
  try {
    const assignment = {
      id: 'ASN-1',
      orgId: '900000',
      classId: 'CLS-1',
      templateId: 'TPL-1',
      reportScope: 'each_student',
      teacherIds: ['TCH-1'],
      targetRows: [buildSessionTargetRow({ rowId: 'row-1', targetStudentIds: ['STU-ROW'] })]
    };
    schoolRepositories.reportAssignments.getById = async () => assignment;
    schoolDataService.getDataById = async (entityType, id) => {
      if (entityType === 'classes' && id === 'CLS-1') return classData;
      return null;
    };
    schoolDataService.getClassSessions = async () => ([{
      sessionId: 'SES-1',
      date: '2026-09-15',
      startTime: '09:00',
      endTime: '10:00',
      roster: []
    }]);
    schoolRepositories.reportTemplates.getById = async () => template;
    schoolDataService.fetchAllData = async () => [];

    const result = await reportIntegrityService.resolveStartInstanceContext({
      assignmentId: 'ASN-1',
      assignmentRowId: 'row-1',
      reqUser: { id: 'USR-1', activeOrgId: '900000', personId: 'TCH-1' },
      requestedTeacherId: 'TCH-1'
    });

    assert.deepEqual(result.targetStudentIds, ['STU-ROW']);
  } finally {
    schoolDataService.getDataById = originals.getDataById;
    schoolDataService.getClassSessions = originals.getClassSessions;
    schoolRepositories.reportTemplates.getById = originals.getTemplateById;
    schoolRepositories.reportAssignments.getById = originals.getAssignmentById;
  }
});

test('resolveEligibleStudentsForAssignment returns eligible session counts for term-based classes', async () => {
  const originals = {
    fetchAllData: schoolDataService.fetchAllData,
    getClassEnrollmentPeriodsByClassId: schoolDataService.getClassEnrollmentPeriodsByClassId,
    listActiveStudentIdsForClass: classEnrollmentReadService.listActiveStudentIdsForClass,
    getStatusMap: sessionStatusPolicyService.getStatusMap,
    findApprovedLeaveConflicts: leaveRequestService.findApprovedLeaveConflicts
  };
  try {
    schoolDataService.fetchAllData = async (entityType) => {
      if (entityType === 'students') {
        return [{ id: 'REG-1', personId: 'STU-1', name: 'Student One' }];
      }
      return [];
    };
    schoolDataService.getClassEnrollmentPeriodsByClassId = async () => ([{
      id: 'PER-1',
      orgId: '900000',
      classId: 'CLS-1',
      studentId: 'REG-1',
      status: 'active',
      startDate: '2026-09-01',
      endDate: '2026-12-31'
    }]);
    classEnrollmentReadService.listActiveStudentIdsForClass = async () => ({
      source: 'canonical',
      studentIds: new Set(['REG-1']),
      usedFallback: false
    });
    sessionStatusPolicyService.getStatusMap = async () => new Map();
    leaveRequestService.findApprovedLeaveConflicts = async () => [];

    const students = await reportAssignmentStudentEligibilityService.resolveEligibleStudentsForAssignment({
      classData,
      sessions: [
        { sessionId: 'SES-1', date: '2026-09-15', startTime: '09:00', endTime: '10:00' },
        { sessionId: 'SES-2', date: '2026-10-01', startTime: '09:00', endTime: '10:00' }
      ],
      reqUser,
      startDate: '2026-09-01',
      endDate: '2026-10-31',
      targetSessionIds: ['SES-1'],
      targetRows: [buildSessionTargetRow()],
      personMap: new Map([['STU-1', 'Student One']])
    });

    assert.equal(students.length, 1);
    assert.equal(students[0].personId, 'STU-1');
    assert.equal(students[0].eligibleSessionCount, 2);
    assert.equal(students[0].selectable, true);
    assert.equal(students[0].ineligibleNote, '');
  } finally {
    schoolDataService.fetchAllData = originals.fetchAllData;
    schoolDataService.getClassEnrollmentPeriodsByClassId = originals.getClassEnrollmentPeriodsByClassId;
    classEnrollmentReadService.listActiveStudentIdsForClass = originals.listActiveStudentIdsForClass;
    sessionStatusPolicyService.getStatusMap = originals.getStatusMap;
    leaveRequestService.findApprovedLeaveConflicts = originals.findApprovedLeaveConflicts;
  }
});

test('resolveEligibleStudentsForAssignment marks students without eligible sessions as not selectable', async () => {
  const originals = {
    fetchAllData: schoolDataService.fetchAllData,
    getClassEnrollmentPeriodsByClassId: schoolDataService.getClassEnrollmentPeriodsByClassId,
    listActiveStudentIdsForClass: classEnrollmentReadService.listActiveStudentIdsForClass,
    getStatusMap: sessionStatusPolicyService.getStatusMap,
    findApprovedLeaveConflicts: leaveRequestService.findApprovedLeaveConflicts
  };
  try {
    schoolDataService.fetchAllData = async (entityType) => {
      if (entityType === 'students') {
        return [{ id: 'REG-1', personId: 'STU-1', name: 'Student One' }];
      }
      return [];
    };
    schoolDataService.getClassEnrollmentPeriodsByClassId = async () => ([{
      id: 'PER-1',
      orgId: '900000',
      classId: 'CLS-1',
      studentId: 'REG-1',
      status: 'active',
      startDate: '2026-11-01',
      endDate: '2026-12-31'
    }]);
    classEnrollmentReadService.listActiveStudentIdsForClass = async () => ({
      source: 'canonical',
      studentIds: new Set(['REG-1']),
      usedFallback: false
    });
    sessionStatusPolicyService.getStatusMap = async () => new Map();
    leaveRequestService.findApprovedLeaveConflicts = async () => [];

    const students = await reportAssignmentStudentEligibilityService.resolveEligibleStudentsForAssignment({
      classData,
      sessions: [{ sessionId: 'SES-1', date: '2026-09-15', startTime: '09:00', endTime: '10:00' }],
      reqUser,
      startDate: '2026-09-15',
      endDate: '2026-09-15',
      targetRows: [buildSessionTargetRow()],
      personMap: new Map([['STU-1', 'Student One']])
    });

    assert.equal(students.length, 1);
    assert.equal(students[0].eligibleSessionCount, 0);
    assert.equal(students[0].selectable, false);
    assert.match(students[0].ineligibleNote, /No attendance status during this report period/i);
  } finally {
    schoolDataService.fetchAllData = originals.fetchAllData;
    schoolDataService.getClassEnrollmentPeriodsByClassId = originals.getClassEnrollmentPeriodsByClassId;
    classEnrollmentReadService.listActiveStudentIdsForClass = originals.listActiveStudentIdsForClass;
    sessionStatusPolicyService.getStatusMap = originals.getStatusMap;
    leaveRequestService.findApprovedLeaveConflicts = originals.findApprovedLeaveConflicts;
  }
});

test('validateAssignmentCrossEntityContext rejects students without attendance status in report period', async (t) => {
  stubAttendanceEligibleStudentMetrics(t);
  const originals = {
    getDataById: schoolDataService.getDataById,
    getClassSessions: schoolDataService.getClassSessions,
    fetchAllData: schoolDataService.fetchAllData,
    getTemplateById: schoolRepositories.reportTemplates.getById,
    listActiveStudentIdsForClass: classEnrollmentReadService.listActiveStudentIdsForClass
  };
  try {
    schoolDataService.getDataById = async (entityType, id) => {
      if (entityType === 'classes' && id === 'CLS-1') return classData;
      return null;
    };
    schoolDataService.getClassSessions = async () => ([{
      sessionId: 'SES-1',
      date: '2026-09-15',
      startTime: '09:00',
      endTime: '10:00',
      roster: []
    }]);
    schoolDataService.fetchAllData = async (entityType) => {
      if (entityType === 'students') {
        return [
          { id: 'REG-1', personId: 'STU-1', displayName: 'Ada Active' },
          { id: 'REG-2', personId: 'STU-2', displayName: 'Ben N/A' }
        ];
      }
      return [];
    };
    schoolRepositories.reportTemplates.getById = async () => template;
    classEnrollmentReadService.listActiveStudentIdsForClass = async () => ({
      source: 'canonical',
      studentIds: new Set(['REG-1', 'REG-2']),
      usedFallback: false
    });
    schoolDataService.getClassEnrollmentPeriodsByClassId = async () => ([
      {
        id: 'PER-1',
        orgId: '900000',
        classId: 'CLS-1',
        studentId: 'REG-1',
        status: 'active',
        startDate: '2026-01-01',
        endDate: '2026-12-31'
      },
      {
        id: 'PER-2',
        orgId: '900000',
        classId: 'CLS-1',
        studentId: 'REG-2',
        status: 'active',
        startDate: '2026-11-01',
        endDate: '2026-12-31'
      }
    ]);

    await assert.rejects(
      () => reportIntegrityService.validateAssignmentCrossEntityContext({
        classId: 'CLS-1',
        templateId: 'TPL-1',
        reqUser,
        reportScope: 'selected_students',
        hasSessionTargets: true,
        selectedSessionIds: ['SES-1'],
        teacherIds: ['TCH-1'],
        requestedReportStartDate: '2026-09-15',
        requestedReportDueDate: '2026-09-15',
        selectedTargetStudentIds: [],
        targetRows: [buildSessionTargetRow({ targetStudentIds: ['STU-2'] })]
      }),
      /ATTENDANCE_ELIGIBILITY_ROW\|/
    );
  } finally {
    schoolDataService.getDataById = originals.getDataById;
    schoolDataService.getClassSessions = originals.getClassSessions;
    schoolDataService.fetchAllData = originals.fetchAllData;
    schoolRepositories.reportTemplates.getById = originals.getTemplateById;
    classEnrollmentReadService.listActiveStudentIdsForClass = originals.listActiveStudentIdsForClass;
  }
});

test('validateAssignmentCrossEntityContext strips ineligible students for each_student rows on save', async (t) => {
  stubAttendanceEligibleStudentMetrics(t);
  const originals = {
    getDataById: schoolDataService.getDataById,
    getClassSessions: schoolDataService.getClassSessions,
    fetchAllData: schoolDataService.fetchAllData,
    getTemplateById: schoolRepositories.reportTemplates.getById,
    listActiveStudentIdsForClass: classEnrollmentReadService.listActiveStudentIdsForClass
  };
  try {
    schoolDataService.getDataById = async (entityType, id) => {
      if (entityType === 'classes' && id === 'CLS-1') return classData;
      return null;
    };
    schoolDataService.getClassSessions = async () => ([{
      sessionId: 'SES-1',
      date: '2026-09-15',
      startTime: '09:00',
      endTime: '10:00',
      roster: []
    }]);
    schoolDataService.fetchAllData = async (entityType) => {
      if (entityType === 'students') {
        return [
          { id: 'REG-1', personId: 'STU-1', displayName: 'Ada Active' },
          { id: 'REG-2', personId: 'STU-2', displayName: 'Ben N/A' }
        ];
      }
      return [];
    };
    schoolRepositories.reportTemplates.getById = async () => template;
    classEnrollmentReadService.listActiveStudentIdsForClass = async () => ({
      source: 'canonical',
      studentIds: new Set(['REG-1', 'REG-2']),
      usedFallback: false
    });
    schoolDataService.getClassEnrollmentPeriodsByClassId = async () => ([
      {
        id: 'PER-1',
        orgId: '900000',
        classId: 'CLS-1',
        studentId: 'REG-1',
        status: 'active',
        startDate: '2026-01-01',
        endDate: '2026-12-31'
      },
      {
        id: 'PER-2',
        orgId: '900000',
        classId: 'CLS-1',
        studentId: 'REG-2',
        status: 'active',
        startDate: '2026-11-01',
        endDate: '2026-12-31'
      }
    ]);

    const result = await reportIntegrityService.validateAssignmentCrossEntityContext({
      classId: 'CLS-1',
      templateId: 'TPL-1',
      reqUser,
      reportScope: 'each_student',
      hasSessionTargets: true,
      selectedSessionIds: ['SES-1'],
      teacherIds: ['TCH-1'],
      requestedReportStartDate: '2026-09-15',
      requestedReportDueDate: '2026-09-15',
      selectedTargetStudentIds: [],
      targetRows: [buildSessionTargetRow({ targetStudentIds: ['STU-1', 'STU-2'] })]
    });
    const rowIds = result.effectiveTargetRows[0]?.targetStudentIds || [];
    assert.deepEqual(rowIds, ['STU-1']);
  } finally {
    schoolDataService.getDataById = originals.getDataById;
    schoolDataService.getClassSessions = originals.getClassSessions;
    schoolDataService.fetchAllData = originals.fetchAllData;
    schoolRepositories.reportTemplates.getById = originals.getTemplateById;
    classEnrollmentReadService.listActiveStudentIdsForClass = originals.listActiveStudentIdsForClass;
  }
});
