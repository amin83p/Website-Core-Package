const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8');
}

const voidPurgeService = require('../MVC/services/school/classEnrollmentVoidPurgeService');
const classEnrollmentDeleteService = require('../MVC/services/school/classEnrollmentDeleteService');

const PERIOD_ID = 'CEP-VOID-1';
const CLASS_ID = 'CLS-1';
const ORG_ID = 'ORG-1';
const REQ_SUPER = { id: 'SUPER-1', activeOrgId: ORG_ID };
const REQ_USER = { id: 'USER-1', activeOrgId: ORG_ID };

const VOID_PERIOD = {
  id: PERIOD_ID,
  orgId: ORG_ID,
  classId: CLASS_ID,
  studentId: 'STU-1',
  personId: 'PER-1',
  status: 'void',
  startDate: '2026-01-01',
  endDate: '2026-01-31',
  transactionSummary: { postedTransactionIds: [] }
};

test('class routes register enrollment period purge-void endpoint', () => {
  const routes = read('MVC/routes/classRoutes.js');
  assert.match(routes, /enrollment-periods\/:periodId\/purge-void/);
  assert.match(routes, /purgeVoidClassEnrollmentPeriod/);
});

test('rolling enrollment page exposes purge void UI for super admins', () => {
  const view = read('MVC/views/school/class/rollingEnrollment.ejs');
  assert.match(view, /canPurgeVoidEnrollments/);
  assert.match(view, /btn-row-purge-void/);
  assert.match(view, /purge-void/);
});

test('controller exports purgeVoidClassEnrollmentPeriod', () => {
  const ctrl = read('MVC/controllers/school/classRollingEnrollmentController.js');
  assert.match(ctrl, /async function purgeVoidClassEnrollmentPeriod/);
  assert.match(ctrl, /canPurgeVoidEnrollments:\s*adminAuthorityService\.isSuperAdmin/);
});

test('classEnrollmentDeleteService lists related enrollment rows in window', async () => {
  const originalFetch = require('../MVC/services/school/schoolDataService').fetchData;
  const schoolDataService = require('../MVC/services/school/schoolDataService');
  schoolDataService.fetchData = async (entityType) => {
    if (entityType === 'examAssignments') {
      return [
        { id: 'EA-1', sessionDate: '2026-01-10' },
        { id: 'EA-2', sessionDate: '2026-02-01' }
      ];
    }
    if (entityType === 'examAllocations') return [];
    if (entityType === 'reportInstances') return [{ id: 'RI-1', date: '2026-01-15' }];
    if (entityType === 'sessionStudentCases') return [];
    return [];
  };
  try {
    const listed = await classEnrollmentDeleteService.listRelatedEnrollmentRecordsInWindow(
      VOID_PERIOD,
      { id: CLASS_ID },
      REQ_USER
    );
    assert.equal(listed.examAssignments.length, 1);
    assert.equal(listed.examAssignments[0].id, 'EA-1');
    assert.equal(listed.reportInstances.length, 1);
  } finally {
    schoolDataService.fetchData = originalFetch;
  }
});

test('purgeVoidEnrollmentPeriod rejects non-superadmin users', async () => {
  voidPurgeService.__setDependenciesForTest({
    adminAuthorityService: { isSuperAdmin: () => false }
  });
  try {
    await assert.rejects(
      () => voidPurgeService.purgeVoidEnrollmentPeriod({ periodId: PERIOD_ID, reqUser: REQ_USER }),
      (error) => error.statusCode === 403
    );
  } finally {
    voidPurgeService.__resetDependenciesForTest();
  }
});

test('purgeVoidEnrollmentPeriod rejects non-void enrollment periods', async () => {
  voidPurgeService.__setDependenciesForTest({
    adminAuthorityService: { isSuperAdmin: () => true },
    schoolDataService: {
      getDataById: async () => ({ ...VOID_PERIOD, status: 'active' })
    }
  });
  try {
    await assert.rejects(
      () => voidPurgeService.purgeVoidEnrollmentPeriod({ periodId: PERIOD_ID, reqUser: REQ_SUPER }),
      (error) => error.statusCode === 400 && /void/i.test(error.message)
    );
  } finally {
    voidPurgeService.__resetDependenciesForTest();
  }
});

test('purgeVoidEnrollmentPeriod rejects posted transaction references', async () => {
  voidPurgeService.__setDependenciesForTest({
    adminAuthorityService: { isSuperAdmin: () => true },
    schoolDataService: {
      getDataById: async (entityType) => {
        if (entityType === 'classEnrollmentPeriods') {
          return {
            ...VOID_PERIOD,
            transactionSummary: { postedTransactionIds: ['TX-1'] }
          };
        }
        return { id: CLASS_ID, orgId: ORG_ID };
      }
    }
  });
  try {
    await assert.rejects(
      () => voidPurgeService.purgeVoidEnrollmentPeriod({ periodId: PERIOD_ID, reqUser: REQ_SUPER }),
      (error) => error.code === 'ENROLLMENT_POSTED'
    );
  } finally {
    voidPurgeService.__resetDependenciesForTest();
  }
});

test('purgeVoidEnrollmentPeriod removes void period and returns physical-delete payload', async () => {
  let removedId = '';
  voidPurgeService.__setDependenciesForTest({
    adminAuthorityService: { isSuperAdmin: () => true },
    schoolDataService: {
      getDataById: async (entityType) => {
        if (entityType === 'classEnrollmentPeriods') return { ...VOID_PERIOD };
        if (entityType === 'classes') return { id: CLASS_ID, orgId: ORG_ID };
        return null;
      },
      fetchData: async () => [],
      deleteData: async () => null,
      purgeData: async () => null
    },
    classEnrollmentDeleteService: {
      findLockedSessionsForEnrollment: async () => [],
      listRelatedEnrollmentRecordsInWindow: async () => ({
        examAssignments: [],
        examAllocations: [],
        reportInstances: [],
        sessionStudentCases: []
      })
    },
    registrationIntegrityService: {
      discoverRollingClassEnrollmentLedgerEntryIds: async () => []
    },
    rollingEnrollmentSessionAlignmentService: {
      purgePersonFromEnrollmentWindowRosters: async () => ({ updatedCount: 0, sessionIds: [] })
    },
    schoolRepositories: {
      classEnrollmentPeriods: {
        remove: async (id) => { removedId = id; }
      }
    }
  });
  try {
    const result = await voidPurgeService.purgeVoidEnrollmentPeriod({
      periodId: PERIOD_ID,
      periodRow: VOID_PERIOD,
      classRow: { id: CLASS_ID, orgId: ORG_ID },
      reqUser: REQ_SUPER
    });
    assert.equal(removedId, PERIOD_ID);
    assert.equal(result.operation, 'physical-delete');
    assert.equal(result.entityType, 'classEnrollmentPeriod');
    assert.equal(result.deletedCounts.classEnrollmentPeriods, 1);
  } finally {
    voidPurgeService.__resetDependenciesForTest();
  }
});

test('surveyReferencesEnrollmentPeriod matches instructor and enrollment rows', () => {
  assert.equal(voidPurgeService.surveyReferencesEnrollmentPeriod({
    enrollments: [{ enrollmentPeriodId: PERIOD_ID }]
  }, PERIOD_ID), true);
  assert.equal(voidPurgeService.surveyReferencesEnrollmentPeriod({
    programs: [{ instructors: [{ enrollmentPeriodId: 'OTHER' }] }]
  }, PERIOD_ID), false);
});