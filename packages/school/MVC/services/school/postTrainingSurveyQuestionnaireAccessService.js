'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');
const accessService = requireCoreModule('MVC/services/security');
const { resolveOperationAdminAccess } = require('./schoolAdminAccessService');
const { SCHOOL_SECTIONS, OPERATIONS } = require('../../../config/accessConstants');

const SECTION_ID = SCHOOL_SECTIONS.SCHOOL_STUDENT_SURVEYS;
const MANAGE_OPERATIONS = [OPERATIONS.CREATE, OPERATIONS.UPDATE];

async function evaluateCanManageQuestionnaire(user, ipAddress = '') {
  if (!user) return false;
  for (const operationId of MANAGE_OPERATIONS) {
    const evaluation = await accessService.evaluateAccess({ user, sectionId: SECTION_ID, operationId, ipAddress });
    const { adminFamily, scopeMode } = await resolveOperationAdminAccess(evaluation);
    if (adminFamily || scopeMode === 'organization') return true;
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
