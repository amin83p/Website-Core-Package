'use strict';

const schoolDataService = require('./schoolDataService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { toPublicId } = requireCoreModule('MVC/utils/idAdapter');

function normalizeListingStatusToken(value) {
  return String(value || '').trim().toLowerCase();
}

function isVoidProgramRegistrationListing(row = {}) {
  const status = normalizeListingStatusToken(row?.status);
  const verification = normalizeListingStatusToken(row?.verificationStatus);
  return status === 'void' || verification === 'voided';
}

function isVoidClassEnrollmentListing(row = {}) {
  return normalizeListingStatusToken(row?.status) === 'void';
}

function filterProgramRegistrationsForHubListing(rows = []) {
  return (Array.isArray(rows) ? rows : []).filter((row) => !isVoidProgramRegistrationListing(row));
}

function filterClassEnrollmentsForHubListing(rows = []) {
  return (Array.isArray(rows) ? rows : []).filter((row) => !isVoidClassEnrollmentListing(row));
}

async function filterSurveyEnrollmentsExcludingVoid(enrollments = [], studentId = '', reqUser = null) {
  const rows = Array.isArray(enrollments) ? enrollments : [];
  if (!rows.length) return rows;
  const normalizedStudentId = toPublicId(studentId);
  if (!normalizedStudentId || !reqUser) {
    return rows.filter((row) => {
      const status = normalizeListingStatusToken(row?.status || row?.enrollmentStatus);
      return status !== 'void';
    });
  }
  let voidPeriodIds = new Set();
  try {
    const periods = await schoolDataService.getClassEnrollmentPeriodsByStudentId(normalizedStudentId, reqUser);
    voidPeriodIds = new Set(
      (Array.isArray(periods) ? periods : [])
        .filter(isVoidClassEnrollmentListing)
        .map((period) => toPublicId(period?.id))
        .filter(Boolean)
    );
  } catch (_) {
    voidPeriodIds = new Set();
  }
  return rows.filter((row) => {
    const status = normalizeListingStatusToken(row?.status || row?.enrollmentStatus);
    if (status === 'void') return false;
    const periodId = toPublicId(row?.enrollmentPeriodId);
    if (periodId && voidPeriodIds.has(periodId)) return false;
    return true;
  });
}

module.exports = {
  isVoidProgramRegistrationListing,
  isVoidClassEnrollmentListing,
  filterProgramRegistrationsForHubListing,
  filterClassEnrollmentsForHubListing,
  filterSurveyEnrollmentsExcludingVoid
};