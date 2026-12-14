const test = require('node:test');
const assert = require('node:assert/strict');

const schoolRepositories = require('../MVC/repositories/school');
const registrationIntegrityService = require('../MVC/services/school/registrationIntegrityService');
const programRegistrationViewService = require('../MVC/services/school/programRegistrationViewService');
const programRegistrationClassEnrollmentReviewService = require('../MVC/services/school/programRegistrationClassEnrollmentReviewService');

const { isBlockingClassEnrollmentForProgramRollback } = schoolRepositories.__scopeTestHelpers;

const ORG_ID = 'ORG-900000';
const STUDENT_ID = 'STU-50124';
const PROGRAM_ID = 'PRG-232974';
const PROGRAM_REG_ID = 'SPR-845201';

function buildRegistration(overrides = {}) {
  return {
    id: PROGRAM_REG_ID,
    orgId: ORG_ID,
    studentId: STUDENT_ID,
    programId: PROGRAM_ID,
    status: 'registered',
    registrationDate: '2026-01-15',
    transactionSummary: { transactionIds: [], postedCount: 0 },
    academicSummary: { entryIds: [], entryCount: 0 },
    ...overrides
  };
}

test('isBlockingClassEnrollmentForProgramRollback includes active enrollments', () => {
  assert.equal(isBlockingClassEnrollmentForProgramRollback('active'), true);
  assert.equal(isBlockingClassEnrollmentForProgramRollback('planned'), true);
  assert.equal(isBlockingClassEnrollmentForProgramRollback('draft'), true);
  assert.equal(isBlockingClassEnrollmentForProgramRollback('completed'), true);
});

test('isBlockingClassEnrollmentForProgramRollback excludes terminal enrollments', () => {
  assert.equal(isBlockingClassEnrollmentForProgramRollback('withdrawn'), false);
  assert.equal(isBlockingClassEnrollmentForProgramRollback('cancelled'), false);
  assert.equal(isBlockingClassEnrollmentForProgramRollback('archived'), false);
  assert.equal(isBlockingClassEnrollmentForProgramRollback('error'), false);
});

test('assertProgramRollbackAllowed allows rollback without dependents', async () => {
  const originalTermCount = schoolRepositories.studentTermRegistrations.countActiveByProgramRegistrationId;
  const originalClassCount = programRegistrationClassEnrollmentReviewService.countBlockingClassEnrollments;

  schoolRepositories.studentTermRegistrations.countActiveByProgramRegistrationId = async () => 0;
  programRegistrationClassEnrollmentReviewService.countBlockingClassEnrollments = async () => 0;

  try {
    await assert.doesNotReject(() => registrationIntegrityService.assertProgramRollbackAllowed(
      buildRegistration(),
      ORG_ID
    ));
  } finally {
    schoolRepositories.studentTermRegistrations.countActiveByProgramRegistrationId = originalTermCount;
    programRegistrationClassEnrollmentReviewService.countBlockingClassEnrollments = originalClassCount;
  }
});

test('assertProgramRollbackAllowed blocks rollback when term registrations exist', async () => {
  const originalTermCount = schoolRepositories.studentTermRegistrations.countActiveByProgramRegistrationId;
  const originalTermFind = schoolRepositories.studentTermRegistrations.findActiveByProgramRegistrationId;
  const originalClassCount = programRegistrationClassEnrollmentReviewService.countBlockingClassEnrollments;

  schoolRepositories.studentTermRegistrations.countActiveByProgramRegistrationId = async () => 1;
  schoolRepositories.studentTermRegistrations.findActiveByProgramRegistrationId = async () => ([
    { id: 'STR-100', termId: 'TRM-1', status: 'registered' }
  ]);
  programRegistrationClassEnrollmentReviewService.countBlockingClassEnrollments = async () => 0;

  try {
    await assert.rejects(
      () => registrationIntegrityService.assertProgramRollbackAllowed(buildRegistration(), ORG_ID),
      /term registrations exist/
    );
  } finally {
    schoolRepositories.studentTermRegistrations.countActiveByProgramRegistrationId = originalTermCount;
    schoolRepositories.studentTermRegistrations.findActiveByProgramRegistrationId = originalTermFind;
    programRegistrationClassEnrollmentReviewService.countBlockingClassEnrollments = originalClassCount;
  }
});

test('assertProgramRollbackAllowed blocks rollback when class enrollments exist', async () => {
  const originalTermCount = schoolRepositories.studentTermRegistrations.countActiveByProgramRegistrationId;
  const originalClassCount = programRegistrationClassEnrollmentReviewService.countBlockingClassEnrollments;
  const originalClassFind = programRegistrationClassEnrollmentReviewService.findBlockingClassEnrollments;

  schoolRepositories.studentTermRegistrations.countActiveByProgramRegistrationId = async () => 0;
  programRegistrationClassEnrollmentReviewService.countBlockingClassEnrollments = async () => 1;
  programRegistrationClassEnrollmentReviewService.findBlockingClassEnrollments = async () => ([
    { id: 'CEP-100', classId: 'CLS-609077', status: 'active' }
  ]);

  try {
    await assert.rejects(
      () => registrationIntegrityService.assertProgramRollbackAllowed(buildRegistration(), ORG_ID),
      /class enrollments exist under this program/
    );
  } finally {
    schoolRepositories.studentTermRegistrations.countActiveByProgramRegistrationId = originalTermCount;
    programRegistrationClassEnrollmentReviewService.countBlockingClassEnrollments = originalClassCount;
    programRegistrationClassEnrollmentReviewService.findBlockingClassEnrollments = originalClassFind;
  }
});

test('assertProgramRollbackAllowed allows rollback when only withdrawn class enrollments remain', async () => {
  const originalTermCount = schoolRepositories.studentTermRegistrations.countActiveByProgramRegistrationId;
  const originalClassCount = programRegistrationClassEnrollmentReviewService.countBlockingClassEnrollments;

  schoolRepositories.studentTermRegistrations.countActiveByProgramRegistrationId = async () => 0;
  programRegistrationClassEnrollmentReviewService.countBlockingClassEnrollments = async () => 0;

  try {
    await assert.doesNotReject(() => registrationIntegrityService.assertProgramRollbackAllowed(
      buildRegistration(),
      ORG_ID
    ));
  } finally {
    schoolRepositories.studentTermRegistrations.countActiveByProgramRegistrationId = originalTermCount;
    programRegistrationClassEnrollmentReviewService.countBlockingClassEnrollments = originalClassCount;
  }
});

test('buildRegistrationSummaries sets canRollback false when class enrollments exist', async () => {
  const originalProgramList = schoolRepositories.studentProgramRegistrations.list;
  const originalTermList = schoolRepositories.studentTermRegistrations.list;
  const originalClassList = schoolRepositories.classEnrollmentPeriods.list;
  const originalTxnList = schoolRepositories.globalTransactions.list;
  const originalLedgerList = schoolRepositories.academicLedger.list;
  const dataService = require('../MVC/services/school/schoolDataService');
  const originalFetch = dataService.fetchAllData;
  const schoolPersonAccessService = require('../MVC/services/school/schoolPersonAccessService');
  const originalPersonMap = schoolPersonAccessService.buildPersonByIdMap;

  schoolRepositories.studentProgramRegistrations.list = async () => ([buildRegistration()]);
  schoolRepositories.studentTermRegistrations.list = async () => ([]);
  schoolRepositories.classEnrollmentPeriods.list = async () => ([{
    id: 'CEP-100',
    orgId: ORG_ID,
    studentId: STUDENT_ID,
    programId: PROGRAM_ID,
    classId: 'CLS-609077',
    status: 'active'
  }]);
  schoolRepositories.globalTransactions.list = async () => ([]);
  schoolRepositories.academicLedger.list = async () => ([]);
  dataService.fetchAllData = async (type) => {
    if (type === 'students') {
      return [{ id: STUDENT_ID, personId: 'PER-1', orgId: ORG_ID }];
    }
    if (type === 'programs') {
      return [{ id: PROGRAM_ID, code: 'LINC', name: 'LINC Program', orgId: ORG_ID }];
    }
    if (type === 'classes') {
      return [{
        id: 'CLS-609077',
        title: 'Class A',
        orgId: ORG_ID,
        allowedProgramTerms: [{ programId: PROGRAM_ID, programCode: 'LINC', programName: 'LINC Program' }]
      }];
    }
    return [];
  };
  schoolPersonAccessService.buildPersonByIdMap = async () => new Map();

  try {
    const rows = await programRegistrationViewService.buildRegistrationSummaries(
      { id: 'USR-1', activeOrgId: ORG_ID },
      ORG_ID,
      { registrationId: PROGRAM_REG_ID, limit: 1 }
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].classEnrollmentsCount, 1);
    assert.equal(rows[0].termRegistrationsCount, 0);
    assert.equal(rows[0].canRollback, false);
  } finally {
    schoolRepositories.studentProgramRegistrations.list = originalProgramList;
    schoolRepositories.studentTermRegistrations.list = originalTermList;
    schoolRepositories.classEnrollmentPeriods.list = originalClassList;
    schoolRepositories.globalTransactions.list = originalTxnList;
    schoolRepositories.academicLedger.list = originalLedgerList;
    dataService.fetchAllData = originalFetch;
    schoolPersonAccessService.buildPersonByIdMap = originalPersonMap;
  }
});

test('classifyEnrollmentPeriodForProgramRollback treats completed enrollment as stale when class program changed', () => {
  const { classifyEnrollmentPeriodForProgramRollback } = programRegistrationClassEnrollmentReviewService;
  const classById = new Map([[
    'CLS-609077',
    {
      title: 'Class A',
      allowedProgramTerms: [{ programId: 'PRG-OTHER', programCode: 'ESL', programName: 'ESL' }]
    }
  ]]);
  const row = classifyEnrollmentPeriodForProgramRollback(
    {
      id: 'CEP-100',
      classId: 'CLS-609077',
      programId: PROGRAM_ID,
      status: 'completed'
    },
    PROGRAM_ID,
    classById
  );
  assert.equal(row.rollbackImpact, 'stale');
  assert.equal(row.blocksProgramRollback, false);
});

test('assertProgramRollbackAllowed allows rollback when only stale completed class enrollments remain', async () => {
  const originalTermCount = schoolRepositories.studentTermRegistrations.countActiveByProgramRegistrationId;
  const originalClassCount = programRegistrationClassEnrollmentReviewService.countBlockingClassEnrollments;

  schoolRepositories.studentTermRegistrations.countActiveByProgramRegistrationId = async () => 0;
  programRegistrationClassEnrollmentReviewService.countBlockingClassEnrollments = async () => 0;

  try {
    await assert.doesNotReject(() => registrationIntegrityService.assertProgramRollbackAllowed(
      buildRegistration(),
      ORG_ID,
      { reqUser: { id: 'USR-1', activeOrgId: ORG_ID } }
    ));
  } finally {
    schoolRepositories.studentTermRegistrations.countActiveByProgramRegistrationId = originalTermCount;
    programRegistrationClassEnrollmentReviewService.countBlockingClassEnrollments = originalClassCount;
  }
});

test('buildRegistrationSummaries ignores stale class enrollments when class program changed', async () => {
  const originalProgramList = schoolRepositories.studentProgramRegistrations.list;
  const originalTermList = schoolRepositories.studentTermRegistrations.list;
  const originalClassList = schoolRepositories.classEnrollmentPeriods.list;
  const originalTxnList = schoolRepositories.globalTransactions.list;
  const originalLedgerList = schoolRepositories.academicLedger.list;
  const dataService = require('../MVC/services/school/schoolDataService');
  const originalFetch = dataService.fetchAllData;
  const originalGetById = dataService.getDataById;
  const schoolPersonAccessService = require('../MVC/services/school/schoolPersonAccessService');
  const originalPersonMap = schoolPersonAccessService.buildPersonByIdMap;
  const OTHER_PROGRAM = 'PRG-OTHER';
  const classRow = {
    id: 'CLS-609077',
    title: 'Class A',
    orgId: ORG_ID,
    allowedProgramTerms: [{ programId: OTHER_PROGRAM, programCode: 'ESL', programName: 'ESL Program' }]
  };

  schoolRepositories.studentProgramRegistrations.list = async () => ([buildRegistration()]);
  schoolRepositories.studentTermRegistrations.list = async () => ([]);
  schoolRepositories.classEnrollmentPeriods.list = async () => ([{
    id: 'CEP-100',
    orgId: ORG_ID,
    studentId: STUDENT_ID,
    programId: PROGRAM_ID,
    classId: 'CLS-609077',
    status: 'completed'
  }]);
  schoolRepositories.globalTransactions.list = async () => ([]);
  schoolRepositories.academicLedger.list = async () => ([]);
  dataService.fetchAllData = async (type) => {
    if (type === 'students') {
      return [{ id: STUDENT_ID, personId: 'PER-1', orgId: ORG_ID }];
    }
    if (type === 'programs') {
      return [
        { id: PROGRAM_ID, code: 'LINC', name: 'LINC Program', orgId: ORG_ID },
        { id: OTHER_PROGRAM, code: 'ESL', name: 'ESL Program', orgId: ORG_ID }
      ];
    }
    if (type === 'classes') {
      return [classRow];
    }
    return [];
  };
  dataService.getDataById = async (type, id) => {
    if (type === 'classes' && String(id).includes('609077')) return classRow;
    return null;
  };
  schoolPersonAccessService.buildPersonByIdMap = async () => new Map();

  try {
    const rows = await programRegistrationViewService.buildRegistrationSummaries(
      { id: 'USR-1', activeOrgId: ORG_ID },
      ORG_ID,
      { registrationId: PROGRAM_REG_ID, limit: 1 }
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].classEnrollmentsCount, 0);
    assert.equal(rows[0].canRollback, true);
    await assert.doesNotReject(() => registrationIntegrityService.assertProgramRollbackAllowed(
      buildRegistration(),
      ORG_ID,
      { reqUser: { id: 'USR-1', activeOrgId: ORG_ID } }
    ));
  } finally {
    schoolRepositories.studentProgramRegistrations.list = originalProgramList;
    schoolRepositories.studentTermRegistrations.list = originalTermList;
    schoolRepositories.classEnrollmentPeriods.list = originalClassList;
    schoolRepositories.globalTransactions.list = originalTxnList;
    schoolRepositories.academicLedger.list = originalLedgerList;
    dataService.fetchAllData = originalFetch;
    if (originalGetById) dataService.getDataById = originalGetById;
    schoolPersonAccessService.buildPersonByIdMap = originalPersonMap;
  }
});
