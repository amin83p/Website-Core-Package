'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');
const accessService = requireCoreModule('MVC/services/security');
const { resolveOperationAdminAccess } = require('./schoolAdminAccessService');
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

async function evaluateSurveyUpdateAccess(user, surveyRow, ipAddress = '') {
  const bag = {
    canAddSurveyUpdate: false,
    canEditSurveyUpdateTimestamp: false,
    canManageSurveyUpdateReasons: false,
    canManageSurveySwagDelivery: false
  };
  if (!user || !surveyRow) return bag;
  if (!surveyAllowsUpdates(surveyRow.status)) return bag;

  const sectionId = SCHOOL_SECTIONS.SCHOOL_STUDENT_SURVEYS;
  const actorPersonId = getActorPersonId(user);
  const assignee = isActiveAssignee(surveyRow, actorPersonId);

  const evaluation = await accessService.evaluateAccess({
    user,
    sectionId,
    operationId: OPERATIONS.UPDATE,
    ipAddress
  });
  const { adminFamily, scopeMode } = await resolveOperationAdminAccess(evaluation);
  const canManage = Boolean(adminFamily) || scopeMode === 'organization';
  bag.canAddSurveyUpdate = assignee || canManage;
  bag.canEditSurveyUpdateTimestamp = canManage;
  bag.canManageSurveyUpdateReasons = canManage;
  bag.canManageSurveySwagDelivery = canManage;
  return bag;
}

async function assertCanAddSurveyUpdate(user, surveyRow, ipAddress) {
  const access = await evaluateSurveyUpdateAccess(user, surveyRow, ipAddress);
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
