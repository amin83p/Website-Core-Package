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

function isSurveyCreator(row, actorPersonId) {
  const creatorId = toPublicId(row?.createdByPersonId);
  return Boolean(actorPersonId && creatorId && idsEqual(creatorId, actorPersonId));
}

async function evaluateSurveyDeleteAccess(user, surveyRow, ipAddress = '') {
  const bag = { canDeleteSurvey: false };
  if (!user || !surveyRow) return bag;

  const sectionId = SCHOOL_SECTIONS.SCHOOL_STUDENT_SURVEYS;
  const actorPersonId = getActorPersonId(user);
  const creator = isSurveyCreator(surveyRow, actorPersonId);

  const evaluation = await accessService.evaluateAccess({
    user,
    sectionId,
    operationId: OPERATIONS.DELETE,
    ipAddress
  });
  const { adminFamily, scopeMode } = await resolveOperationAdminAccess(evaluation);
  const canManage = Boolean(adminFamily) || scopeMode === 'organization';
  bag.canDeleteSurvey = creator || canManage;
  return bag;
}

async function assertCanDeleteSurvey(user, surveyRow, ipAddress) {
  const access = await evaluateSurveyDeleteAccess(user, surveyRow, ipAddress);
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
