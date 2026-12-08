'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');
const adminAuthorityService = requireCoreModule('MVC/services/adminAuthorityService');
const accessService = requireCoreModule('MVC/services/security');
const effectiveAccessResolverService = requireCoreModule('MVC/services/security/effectiveAccessResolverService');
const schoolAdminAccessService = require('./schoolAdminAccessService');
const { SCHOOL_SECTIONS, OPERATIONS } = require('../../../config/accessConstants');

const SECTION_ID = SCHOOL_SECTIONS.SCHOOL_STUDENT_SURVEYS;
const MANAGE_OPERATIONS = [OPERATIONS.CREATE, OPERATIONS.UPDATE];

async function operationAllowsAdminScope(user, operationId, orgId, ipAddress = '') {
  const evaluation = await accessService.evaluateAccess({
    user,
    sectionId: SECTION_ID,
    operationId,
    orgId,
    ipAddress
  });
  if (!evaluation?.allowed) return false;
  if (schoolAdminAccessService.isFamilyABypassAdminAuthority(evaluation.adminContext || {})) {
    return true;
  }
  const scopeId = String(
    evaluation.scopeId || evaluation.effectiveAccess?.operation?.scopeId || ''
  ).trim();
  const scopeMode = scopeId ? await effectiveAccessResolverService.getScopeMode(scopeId) : '';
  return schoolAdminAccessService.isFamilyBReadAllOrgOrAdminScope(scopeMode);
}

async function familyABypassForOperation(user, operationId, orgId) {
  const authority = await adminAuthorityService.resolveAdminAuthorityAsync({
    user,
    sectionId: SECTION_ID,
    operationId,
    orgId,
    section: { id: SECTION_ID, category: 'SCHOOL' }
  });
  return schoolAdminAccessService.isFamilyABypassAdminAuthority(authority);
}

async function evaluateCanManageQuestionnaire(user, ipAddress = '') {
  if (!user) return false;
  const orgId = user?.activeOrgId;
  for (const operationId of MANAGE_OPERATIONS) {
    if (await familyABypassForOperation(user, operationId, orgId)) {
      return true;
    }
    if (await operationAllowsAdminScope(user, operationId, orgId, ipAddress)) {
      return true;
    }
  }
  return false;
}

async function assertCanManageQuestionnaire(user, ipAddress = '') {
  const allowed = await evaluateCanManageQuestionnaire(user, ipAddress);
  if (!allowed) {
    const error = new Error('<b>Access denied</b><br>You cannot manage survey questions.');
    error.statusCode = 403;
    throw error;
  }
  return true;
}

module.exports = {
  evaluateCanManageQuestionnaire,
  assertCanManageQuestionnaire
};