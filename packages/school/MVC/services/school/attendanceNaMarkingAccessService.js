'use strict';

const sessionAccessPolicyModel = require('../../models/school/sessionAccessPolicyModel');
const sessionAccessPolicyService = require('./sessionAccessPolicyService');
const schoolAdminAccessService = require('./schoolAdminAccessService');
const attendanceMatrixMetricsService = require('./attendanceMatrixMetricsService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { SECTIONS, OPERATIONS } = require('../../../config/accessConstants');

const accessService = requireCoreModule('MVC/services/security/index');

const MANUAL_NA_DENIED_MESSAGE = 'Only attendance administrators can mark or clear voluntary N/A on attendance.';

function normalizeStatusForNaGate(status) {
  return attendanceMatrixMetricsService.normalizeAttendanceStatusForSave(status, '');
}

function isManualNaStatusChange({ priorStatus, nextStatus }) {
  const prior = normalizeStatusForNaGate(priorStatus);
  const next = normalizeStatusForNaGate(nextStatus);
  if (prior === next) return false;
  const priorNa = prior === 'not_applicable';
  const nextNa = next === 'not_applicable';
  return priorNa !== nextNa;
}

async function loadNaMarkingPolicyForOrg(orgId) {
  const scopedOrgId = String(orgId || '').trim();
  if (!scopedOrgId) {
    return sessionAccessPolicyService.resolveNaMarkingAccess();
  }
  const policy = await sessionAccessPolicyModel.getPolicyForOrg(scopedOrgId);
  return sessionAccessPolicyService.resolveNaMarkingAccess(policy?.naMarkingAccess);
}

async function canMarkManualNa({ reqUser, ipAddress, policy }) {
  const resolved = sessionAccessPolicyService.resolveNaMarkingAccess(policy);
  if (!resolved.restrictManualNaMarking) return true;
  if (!reqUser) return false;

  const evaluation = await accessService.evaluateAccess({
    user: reqUser,
    sectionId: SECTIONS.SCHOOL_ATTENDANCES,
    operationId: OPERATIONS.UPDATE,
    ipAddress: ipAddress || ''
  });
  if (!evaluation?.allowed) return false;

  const { adminFamily, scopeMode } = await schoolAdminAccessService.resolveOperationAdminAccess(evaluation);

  if (resolved.allowAdminFamilyA && adminFamily === 'A') return true;
  if (resolved.allowAdminFamilyB && schoolAdminAccessService.isFamilyBReadAllOrgOrAdminScope(scopeMode)) {
    return true;
  }
  return false;
}

async function assertCanMarkManualNa(params = {}) {
  const allowed = await canMarkManualNa(params);
  if (!allowed) {
    const error = new Error(MANUAL_NA_DENIED_MESSAGE);
    error.statusCode = 403;
    throw error;
  }
}

module.exports = {
  MANUAL_NA_DENIED_MESSAGE,
  isManualNaStatusChange,
  loadNaMarkingPolicyForOrg,
  canMarkManualNa,
  assertCanMarkManualNa
};