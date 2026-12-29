'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');
const postTrainingSurveyQuestionnaireAccessService = require('./postTrainingSurveyQuestionnaireAccessService');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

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
  return token !== 'draft' && token !== 'closed' && token !== 'swag_sent';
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

  const actorPersonId = getActorPersonId(user);
  const assignee = isActiveAssignee(surveyRow, actorPersonId);

  const canManage = await postTrainingSurveyQuestionnaireAccessService.evaluateSurveySectionAdminAccess(
    user,
    ipAddress
  );
  bag.canAddSurveyUpdate = assignee || canManage;
  bag.canEditSurveyUpdateTimestamp = canManage;
  bag.canManageSurveyUpdateReasons = canManage;
  bag.canManageSurveySwagDelivery = canManage;
  const status = normalizeText(surveyRow.status).toLowerCase();
  const hasSubmittedResponse = Boolean(surveyRow.studentResponse?.submittedAt);
  bag.canAdminEditCompletedSurvey = canManage && (
    status === 'completed' || (status === 'in_progress' && hasSubmittedResponse)
  );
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
