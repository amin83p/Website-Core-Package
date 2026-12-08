'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');
const accessService = requireCoreModule('MVC/services/security');
const { resolveOperationAdminAccess } = require('./schoolAdminAccessService');
const { SCHOOL_SECTIONS, OPERATIONS } = require('../../../config/accessConstants');

const SECTION_ID = SCHOOL_SECTIONS.SCHOOL_STUDENT_SURVEYS;
const SURVEY_ADMIN_OPERATION_IDS = Object.freeze([
  OPERATIONS.READ_ALL,
  OPERATIONS.CREATE,
  OPERATIONS.UPDATE
]);

async function evaluateSurveySectionAdminAccess(user, ipAddress = '') {
  if (!user) return false;
  for (const operationId of SURVEY_ADMIN_OPERATION_IDS) {
    const evaluation = await accessService.evaluateAccess({ user, sectionId: SECTION_ID, operationId, ipAddress });
    if (!evaluation?.allowed) continue;
    const { adminFamily, scopeMode } = await resolveOperationAdminAccess(evaluation);
    if (adminFamily || scopeMode === 'organization') return true;
  }
  return false;
}

async function evaluateCanManageQuestionnaire(user, ipAddress = '') {
  return evaluateSurveySectionAdminAccess(user, ipAddress);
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
  SURVEY_ADMIN_OPERATION_IDS,
  evaluateSurveySectionAdminAccess,
  evaluateCanManageQuestionnaire,
  assertCanManageQuestionnaire
};
