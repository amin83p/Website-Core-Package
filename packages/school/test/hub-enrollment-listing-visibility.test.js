'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const visibility = require('../MVC/services/school/hubEnrollmentListingVisibilityService');
const schoolDataService = require('../MVC/services/school/schoolDataService');

test('hub listing filters void program registrations by status or verification', () => {
  const rows = [
    { id: 'pr-1', status: 'active', verificationStatus: 'verified' },
    { id: 'pr-2', status: 'void', verificationStatus: 'verified' },
    { id: 'pr-3', status: 'active', verificationStatus: 'voided' }
  ];
  const filtered = visibility.filterProgramRegistrationsForHubListing(rows);
  assert.deepEqual(filtered.map((r) => r.id), ['pr-1']);
});

test('hub listing filters void class enrollments by status', () => {
  const rows = [
    { id: 'enr-1', status: 'enrolled' },
    { id: 'enr-2', status: 'void' },
    { id: 'enr-3', status: 'completed' }
  ];
  const filtered = visibility.filterClassEnrollmentsForHubListing(rows);
  assert.deepEqual(filtered.map((r) => r.id), ['enr-1', 'enr-3']);
});

test('survey edit payload drops void enrollments from snapshot and live period lookup', async (t) => {
  const reqUser = { id: 'admin', activeOrgId: 'org' };
  t.mock.method(schoolDataService, 'getClassEnrollmentPeriodsByStudentId', async () => ([
    { id: 'enr-live', status: 'void' },
    { id: 'enr-active', status: 'enrolled' }
  ]));
  const enrollments = [
    { enrollmentPeriodId: 'enr-live', classTitle: 'Void class' },
    { enrollmentPeriodId: 'enr-active', classTitle: 'Active class' },
    { enrollmentPeriodId: 'enr-flagged', classTitle: 'Flagged void', status: 'void' }
  ];
  const filtered = await visibility.filterSurveyEnrollmentsExcludingVoid(enrollments, 'student-1', reqUser);
  assert.deepEqual(filtered.map((r) => r.enrollmentPeriodId), ['enr-active']);
});