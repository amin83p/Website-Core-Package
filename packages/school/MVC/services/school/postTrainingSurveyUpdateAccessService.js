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

function isActiveAssignee(row, actorPersonId) {
  const assigneeId = toPublicId(row?.assigneePersonId);
  return Boolean(actorPersonId && assigneeId && idsEqual(assigneeId, actorPersonId));
}

function surveyAllowsUpdates(status) {
  const token = normalizeText(status).toLowerCase();
  return token !== 'draft';
}

async function evaluateSurveyUpdateAccess(user, surveyRow) {
  const bag = {
    canAddSurveyUpdate: false,
    canEditSurveyUpdateTimestamp: false,
    canManageSurveyUpdateReasons: false
  };
  if (!user || !surveyRow) return bag;
  if (!surveyAllowsUpdates(surveyRow.status)) return bag;

  const orgId = user?.activeOrgId;
  const sectionId = SCHOOL_SECTIONS.SCHOOL_STUDENT_SURVEYS;
  const actorPersonId = getActorPersonId(user);
  const assignee = isActiveAssignee(surveyRow, actorPersonId);

  const authority = await adminAuthorityService.resolveAdminAuthorityAsync({
    user,
    sectionId,
    operationId: OPERATIONS.UPDATE,
    orgId,
    section: { id: sectionId, category: 'SCHOOL' }
  });
  const familyA = schoolAdminAccessService.isFamilyABypassAdminAuthority(authority);

  let adminScopeUpdate = false;
  const evaluation = await accessService.evaluateAccess({
    user,
    sectionId,
    operationId: OPERATIONS.UPDATE,
    orgId,
    ipAddress: ''
  });
  if (evaluation?.allowed) {
    if (schoolAdminAccessService.isFamilyABypassAdminAuthority(evaluation.adminContext || {})) {
      adminScopeUpdate = true;
    } else {
      const scopeId = String(
        evaluation.scopeId || evaluation.effectiveAccess?.operation?.scopeId || ''
      ).trim();
      const scopeMode = scopeId ? await effectiveAccessResolverService.getScopeMode(scopeId) : '';
      adminScopeUpdate = schoolAdminAccessService.isFamilyBReadAllOrgOrAdminScope(scopeMode);
    }
  }

  bag.canAddSurveyUpdate = assignee || familyA || adminScopeUpdate;
  bag.canEditSurveyUpdateTimestamp = familyA || adminScopeUpdate;
  bag.canManageSurveyUpdateReasons = familyA || adminScopeUpdate;
  return bag;
}

async function assertCanAddSurveyUpdate(user, surveyRow) {
  const access = await evaluateSurveyUpdateAccess(user, surveyRow);
  if (!access.canAddSurveyUpdate) {
    const error = new Error('<b>Access denied</b><br>You cannot add updates to this survey.');
    error.statusCode = 403;
    throw error;
  }
  return access;
}

module.exports = {
  evaluateSurveyUpdateAccess,
  assertCanAddSurveyUpdate,
  surveyAllowsUpdates,
  isActiveAssignee
};