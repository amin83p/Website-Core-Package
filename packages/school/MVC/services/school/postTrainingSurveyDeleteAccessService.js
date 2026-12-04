'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');
const adminAuthorityService = requireCoreModule('MVC/services/adminAuthorityService');
const accessService = requireCoreModule('MVC/services/security');
const effectiveAccessResolverService = requireCoreModule('MVC/services/security/effectiveAccessResolverService');
const schoolAdminAccessService = require('./schoolAdminAccessService');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { SCHOOL_SECTIONS, OPERATIONS } = require('../../../config/accessConstants');

function normalizeText(value) {
  return String(value || '').trim();
}

function getActorPersonId(user) {
  return toPublicId(user?.personId || user?.person?.id || '');
}

function isSurveyCreator(row, actorPersonId) {
  const creatorId = toPublicId(row?.createdByPersonId);
  return Boolean(actorPersonId && creatorId && idsEqual(creatorId, actorPersonId));
}

async function evaluateSurveyDeleteAccess(user, surveyRow) {
  const bag = { canDeleteSurvey: false };
  if (!user || !surveyRow) return bag;

  const orgId = user?.activeOrgId;
  const sectionId = SCHOOL_SECTIONS.SCHOOL_STUDENT_SURVEYS;
  const actorPersonId = getActorPersonId(user);
  const creator = isSurveyCreator(surveyRow, actorPersonId);

  const authority = await adminAuthorityService.resolveAdminAuthorityAsync({
    user,
    sectionId,
    operationId: OPERATIONS.DELETE,
    orgId,
    section: { id: sectionId, category: 'SCHOOL' }
  });
  const familyA = schoolAdminAccessService.isFamilyABypassAdminAuthority(authority);

  let adminScopeDelete = false;
  const evaluation = await accessService.evaluateAccess({
    user,
    sectionId,
    operationId: OPERATIONS.DELETE,
    orgId,
    ipAddress: ''
  });
  if (evaluation?.allowed) {
    if (schoolAdminAccessService.isFamilyABypassAdminAuthority(evaluation.adminContext || {})) {
      adminScopeDelete = true;
    } else {
      const scopeId = String(
        evaluation.scopeId || evaluation.effectiveAccess?.operation?.scopeId || ''
      ).trim();
      const scopeMode = scopeId ? await effectiveAccessResolverService.getScopeMode(scopeId) : '';
      adminScopeDelete = schoolAdminAccessService.isFamilyBReadAllOrgOrAdminScope(scopeMode);
    }
  }

  bag.canDeleteSurvey = creator || familyA || adminScopeDelete;
  return bag;
}

async function assertCanDeleteSurvey(user, surveyRow) {
  const access = await evaluateSurveyDeleteAccess(user, surveyRow);
  if (!access.canDeleteSurvey) {
    const error = new Error('<b>Access denied</b><br>You cannot delete this survey.');
    error.statusCode = 403;
    throw error;
  }
  return access;
}

module.exports = {
  evaluateSurveyDeleteAccess,
  assertCanDeleteSurvey,
  isSurveyCreator
};