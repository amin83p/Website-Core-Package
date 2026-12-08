'use strict';

const postTrainingSurveyService = require('./postTrainingSurveyService');
const postTrainingSurveyUpdateAccessService = require('./postTrainingSurveyUpdateAccessService');
const postTrainingSurveyQuestionnaireAccessService = require('./postTrainingSurveyQuestionnaireAccessService');
const postTrainingSurveyQuestionnaireService = require('./postTrainingSurveyQuestionnaireService');
const postTrainingSurveyAccessPolicyService = require('./postTrainingSurveyAccessPolicyService');
const postTrainingSurveyActivityService = require('./postTrainingSurveyActivityService');
const { normalizeActivityLogEntry } = require('../../models/school/schoolPostTrainingSurveyModel');
const postTrainingSurveySwagService = require('./postTrainingSurveySwagService');
const schoolPostTrainingSurveyQuestionnaireModel = require('../../models/school/schoolPostTrainingSurveyQuestionnaireModel');
const responseRepository = require('../../repositories/school/postTrainingSurveyResponseRepository');
const { requireDeliveryAddress } = require('../../models/school/postTrainingSurveyDeliveryAddress');

const MODES = Object.freeze({
  COLLECT: 'collect',
  ADMIN_EDIT: 'admin_edit'
});

const ASSISTED_SURVEY_BASE = '/school/post-training-surveys';

function text(value) {
  return String(value == null ? '' : value).trim();
}

function normalizeMode(value) {
  const token = text(value).toLowerCase();
  return token === MODES.ADMIN_EDIT ? MODES.ADMIN_EDIT : MODES.COLLECT;
}

function assistedResponseUrl(surveyId, mode, options = {}) {
  const base = `${ASSISTED_SURVEY_BASE}/${encodeURIComponent(text(surveyId))}/assisted-response`;
  const params = new URLSearchParams();
  if (mode) params.set('mode', normalizeMode(mode));
  const step = text(options.step).toLowerCase();
  if (step) params.set('step', step);
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}

function assistedResponseSwagUrl(surveyId, mode) {
  const base = `${ASSISTED_SURVEY_BASE}/${encodeURIComponent(text(surveyId))}/assisted-response/swag`;
  const query = mode ? `?mode=${encodeURIComponent(normalizeMode(mode))}` : '';
  return `${base}${query}`;
}

function actorId(reqUser) {
  return text(reqUser?.id || reqUser?.userId) || 'SYSTEM';
}

function actorLabel(reqUser) {
  return text(reqUser?.displayName || reqUser?.name || reqUser?.userName) || 'Staff';
}

function canAccessAssistedSwagOffer(survey) {
  return text(survey?.status).toLowerCase() === 'completed'
    && survey.offerSwagAfterCompletion !== false
    && Boolean(survey.studentResponse?.swagOffer);
}

function hasPendingAssistedSwag(survey) {
  return canAccessAssistedSwagOffer(survey)
    && text(survey.studentResponse.swagOffer.status).toLowerCase() === 'pending';
}

async function assertAssistedAccess(reqUser, survey, mode, ipAddress = '') {
  const surveyMode = normalizeMode(mode);
  const status = text(survey?.status).toLowerCase();
  if (status === 'closed') {
    const error = new Error('This survey is closed and cannot be updated.');
    error.statusCode = 403;
    throw error;
  }
  if (surveyMode === MODES.ADMIN_EDIT) {
    const canAdmin = await postTrainingSurveyQuestionnaireAccessService.evaluateSurveySectionAdminAccess(reqUser, ipAddress);
    if (!canAdmin || status !== 'completed') {
      const error = new Error('Only survey administrators can modify a completed survey response.');
      error.statusCode = 403;
      throw error;
    }
    return true;
  }
  await postTrainingSurveyUpdateAccessService.assertCanAddSurveyUpdate(reqUser, survey, ipAddress);
  if (status === 'completed') {
    const error = new Error('This survey is already completed. Use admin edit mode to change responses.');
    error.statusCode = 403;
    throw error;
  }
  return true;
}

async function assertAssistedSurveyRead(reqUser, surveyId, orgId, ipAddress = '') {
  await postTrainingSurveyService.getSurveyById(surveyId, orgId, reqUser, { ipAddress });
  return true;
}

async function getAssistedResponseContext(surveyId, orgId, reqUser, options = {}) {
  const mode = normalizeMode(options.mode);
  const focusQuestions = options.focusQuestions === true;
  const survey = await postTrainingSurveyService.getSurveyById(surveyId, orgId, reqUser, { ipAddress: options.ipAddress });
  const status = text(survey.status).toLowerCase();
  const completed = status === 'completed';
  const expired = status === 'closed';
  const pendingSwag = hasPendingAssistedSwag(survey);
  const reviewDuringSwag = focusQuestions && completed && pendingSwag;
  const completionThankYou = completed && !pendingSwag;
  const useReadOnlyAccess = reviewDuringSwag || (completionThankYou && mode === MODES.COLLECT);
  if (useReadOnlyAccess) {
    await assertAssistedSurveyRead(reqUser, surveyId, orgId, options.ipAddress);
    if (expired) {
      const error = new Error('This survey is closed and cannot be updated.');
      error.statusCode = 403;
      throw error;
    }
  } else {
    await assertAssistedAccess(reqUser, survey, mode, options.ipAddress);
  }
  const existingResponse = survey.studentResponse && typeof survey.studentResponse === 'object'
    ? survey.studentResponse
    : null;
  const allowCompletedQuestionnaire = mode === MODES.ADMIN_EDIT && completed;
  const allowReviewQuestionnaire = reviewDuringSwag;
  const showQuestionnaire = !expired && (
    allowCompletedQuestionnaire
    || allowReviewQuestionnaire
    || (!completed && !pendingSwag)
  );
  let questionnaire = null;
  if (showQuestionnaire) {
    const questionnaireDoc = await schoolPostTrainingSurveyQuestionnaireModel.getQuestionnaireForOrg(orgId);
    questionnaire = postTrainingSurveyQuestionnaireService.buildPublicQuestionnairePayload(questionnaireDoc);
  }
  const swagOffer = completed && canAccessAssistedSwagOffer(survey) ? existingResponse?.swagOffer : null;
  const policy = await postTrainingSurveyAccessPolicyService.getPolicyForOrg(orgId);
  return {
    survey: {
      studentName: text(survey.studentNameSnapshot)
    },
    expired,
    completed,
    authenticationRequired: false,
    verified: true,
    pendingSwag,
    allowCompletedQuestionnaire,
    questionnaire,
    overallMark: completed ? existingResponse?.overallMark ?? null : null,
    swagSelection: swagOffer?.selection ?? null,
    swagDeliveryAddressSaved: Boolean(swagOffer?.deliveryAddress),
    verificationFields: postTrainingSurveyAccessPolicyService.getVerificationFields(policy),
    assistedMode: mode,
    allowReviewQuestionnaire,
    draftAnswers: (() => {
      if (Array.isArray(existingResponse?.answers) && existingResponse.answers.length && (
        allowReviewQuestionnaire || allowCompletedQuestionnaire
      )) {
        return existingResponse.answers;
      }
      return survey.assistedCollectDraft?.answers || [];
    })()
  };
}

function normalizePartialAnswers(body, questionnaire) {
  const byId = new Map((questionnaire?.questions || []).map((question) => [text(question.id), question]));
  const out = [];
  for (const row of Array.isArray(body?.answers) ? body.answers : []) {
    const questionId = text(row?.questionId);
    if (!byId.has(questionId)) continue;
    const value = text(row?.value);
    if (!value) continue;
    out.push({
      questionId,
      value,
      comment: text(row?.comment).slice(0, 4000)
    });
  }
  return out;
}

async function recordPhoneSurveyUpdate(surveyId, orgId, reqUser, { outcome, notes, ipAddress }) {
  const notesText = text(notes) || 'Phone survey update recorded.';
  await postTrainingSurveyService.addSurveyUpdate(surveyId, orgId, reqUser, {
    updateChannel: 'phone',
    outcome: text(outcome).toLowerCase() || 'in_progress',
    notes: notesText
  }, ipAddress);
}

async function saveAssistedProgress(surveyId, orgId, reqUser, body = {}, options = {}) {
  const mode = normalizeMode(options.mode);
  if (mode !== MODES.COLLECT) {
    const error = new Error('Progress saves are only available while collecting a phone survey.');
    error.statusCode = 403;
    throw error;
  }
  const ipAddress = options.ipAddress || '';
  const survey = await postTrainingSurveyService.getSurveyById(surveyId, orgId, reqUser, { ipAddress });
  await assertAssistedAccess(reqUser, survey, mode, ipAddress);
  const questionnaireDoc = await schoolPostTrainingSurveyQuestionnaireModel.getQuestionnaireForOrg(orgId);
  const questionnaire = postTrainingSurveyQuestionnaireService.buildPublicQuestionnairePayload(questionnaireDoc);
  const answers = normalizePartialAnswers(body, questionnaire);
  if (!answers.length) {
    const error = new Error('Answer at least one question before saving progress.');
    error.statusCode = 400;
    throw error;
  }
  const total = (questionnaire.questions || []).length;
  const savedAt = new Date().toISOString();
  await responseRepository.updateResponse(survey.id, orgId, (current) => {
    if (text(current.status).toLowerCase() === 'closed') return null;
    if (text(current.status).toLowerCase() === 'completed' && current.studentResponse?.submittedAt) return null;
    const status = ['new', 'read'].includes(text(current.status).toLowerCase())
      ? 'in_progress'
      : current.status;
    return {
      status,
      assistedCollectDraft: {
        questionnaireVersion: questionnaire.version,
        answers,
        savedAt
      },
      audit: { ...current.audit, lastUpdateUser: actorId(reqUser), lastUpdateDateTime: savedAt }
    };
  });
  await recordPhoneSurveyUpdate(surveyId, orgId, reqUser, {
    outcome: 'in_progress',
    notes: `Phone survey progress saved (${answers.length} of ${total} questions answered).`,
    ipAddress
  });
  return { answered: answers.length, total };
}

async function getAssistedResponsePageContext(surveyId, orgId, reqUser, options = {}) {
  const mode = normalizeMode(options.mode);
  const survey = await postTrainingSurveyService.getSurveyById(surveyId, orgId, reqUser, { ipAddress: options.ipAddress });
  await assertAssistedAccess(reqUser, survey, mode, options.ipAddress);
  const questionnaireDoc = await schoolPostTrainingSurveyQuestionnaireModel.getQuestionnaireForOrg(orgId);
  const questionnaire = postTrainingSurveyQuestionnaireService.buildPublicQuestionnairePayload(questionnaireDoc);
  const status = text(survey.status).toLowerCase();
  return {
    surveyId: text(survey.id),
    surveyLabel: text(survey.studentNameSnapshot) || survey.id,
    studentName: text(survey.studentNameSnapshot),
    mode,
    status,
    completed: status === 'completed',
    questionnaire,
    studentResponse: survey.studentResponse || null,
    offerSwagAfterCompletion: survey.offerSwagAfterCompletion !== false,
    pageTitle: mode === MODES.ADMIN_EDIT
      ? 'Modify survey response'
      : 'Complete survey (staff-assisted)'
  };
}

function buildStaffCompletionActivityEntry(survey, at, reqUser, studentResponse) {
  const from = text(survey?.status).toLowerCase() || 'new';
  const mark = studentResponse && Number.isFinite(studentResponse.overallMark)
    ? studentResponse.overallMark
    : null;
  const detail = mark == null
    ? 'Staff recorded the survey response.'
    : `Staff recorded the survey response. Overall mark: ${mark}/10.`;
  return {
    at,
    type: 'survey_response',
    actorUserId: actorId(reqUser),
    actorName: actorLabel(reqUser),
    title: 'Survey completed',
    detail,
    changes: [{ path: 'status', label: 'Status', type: 'changed', from, to: 'Completed' }]
  };
}

function buildCompletionNextUrl(surveyId, survey, mode) {
  if (hasPendingAssistedSwag(survey)) {
    return assistedResponseSwagUrl(surveyId, mode);
  }
  return assistedResponseUrl(surveyId, mode);
}

async function completeAssistedResponse(surveyId, orgId, reqUser, body = {}, options = {}) {
  const mode = normalizeMode(options.mode);
  const ipAddress = options.ipAddress || '';
  const survey = await postTrainingSurveyService.getSurveyById(surveyId, orgId, reqUser, { ipAddress });
  await assertAssistedAccess(reqUser, survey, mode, ipAddress);
  const questionnaireDoc = await schoolPostTrainingSurveyQuestionnaireModel.getQuestionnaireForOrg(orgId);
  const questionnaire = postTrainingSurveyQuestionnaireService.buildPublicQuestionnairePayload(questionnaireDoc);
  const studentResponse = postTrainingSurveyQuestionnaireService.validateSubmissionPayload(questionnaire, body);
  const policy = await postTrainingSurveyAccessPolicyService.getPolicyForOrg(orgId);
  const swagService = postTrainingSurveySwagService;
  const completedAt = studentResponse.submittedAt;
  const candidates = swagService.surveyMeetsSwagMinimum(policy, studentResponse) && survey.offerSwagAfterCompletion
    ? await swagService.listAvailableItems(orgId, survey.eligibleSwagIds)
    : [];
  const completionSource = mode === MODES.ADMIN_EDIT ? 'admin_edit' : 'staff_assisted';
  const saved = await responseRepository.updateResponse(survey.id, orgId, (current) => {
    const currentStatus = text(current.status).toLowerCase();
    if (text(current.status).toLowerCase() === 'closed') return null;
    if (mode === MODES.COLLECT && (currentStatus === 'completed' || current.studentResponse?.submittedAt)) {
      return null;
    }
    if (mode === MODES.ADMIN_EDIT && currentStatus !== 'completed') {
      return null;
    }
    const itemIds = current.offerSwagAfterCompletion
      ? candidates.map((item) => item.id).filter((id) => (current.eligibleSwagIds || []).includes(id))
      : [];
    const response = {
      ...studentResponse,
      completionTokenId: text(current.studentResponse?.completionTokenId),
      swagOffer: itemIds.length ? { status: 'pending', itemIds } : null
    };
    const activityEntry = mode === MODES.ADMIN_EDIT && currentStatus === 'completed'
      ? normalizeActivityLogEntry({
        at: completedAt,
        type: 'updated',
        actorUserId: actorId(reqUser),
        actorName: actorLabel(reqUser),
        title: 'Survey response updated',
        detail: 'Administrator updated the stored survey response.',
        changes: []
      })
      : buildStaffCompletionActivityEntry(current, completedAt, reqUser, studentResponse);
    return {
      status: 'completed',
      completedAt,
      completionSource,
      studentResponse: response,
      assistedCollectDraft: null,
      activityLog: postTrainingSurveyActivityService.appendActivityLog(
        current.activityLog,
        activityEntry
      ),
      audit: { ...current.audit, lastUpdateUser: actorId(reqUser), lastUpdateDateTime: completedAt }
    };
  });
  if (!saved) {
    const error = new Error('This survey is no longer accepting responses.');
    error.statusCode = 409;
    throw error;
  }
  const updated = await postTrainingSurveyService.getSurveyForEdit(surveyId, orgId, reqUser, ipAddress);
  if (mode === MODES.COLLECT) {
    const total = (questionnaire.questions || []).length;
    await recordPhoneSurveyUpdate(surveyId, orgId, reqUser, {
      outcome: 'completed',
      notes: `Phone survey completed with student (${studentResponse.answers?.length || total} of ${total} questions).`,
      ipAddress
    });
  }
  return {
    survey: updated,
    surveyId: text(updated.id),
    alreadyCompleted: false,
    completedAt: updated.completedAt || completedAt,
    overallMark: updated.studentResponse?.overallMark ?? null,
    nextUrl: buildCompletionNextUrl(surveyId, updated, mode)
  };
}

async function getAssistedSwagContext(surveyId, orgId, reqUser, options = {}) {
  const mode = normalizeMode(options.mode);
  const survey = await postTrainingSurveyService.getSurveyById(surveyId, orgId, reqUser, { ipAddress: options.ipAddress });
  await assertAssistedSurveyRead(reqUser, surveyId, orgId, options.ipAddress);
  if (!hasPendingAssistedSwag(survey)) return null;
  const items = await postTrainingSurveySwagService.listAvailableItems(
    orgId,
    survey.studentResponse.swagOffer.itemIds
  );
  return {
    items,
    overallMark: survey.studentResponse.overallMark,
    assistedSwagDraft: survey.assistedSwagDraft || null
  };
}

async function saveAssistedSwagDraft(surveyId, orgId, reqUser, body = {}, options = {}) {
  const ipAddress = options.ipAddress || '';
  const survey = await postTrainingSurveyService.getSurveyById(surveyId, orgId, reqUser, { ipAddress });
  await assertAssistedSurveyRead(reqUser, surveyId, orgId, ipAddress);
  if (!hasPendingAssistedSwag(survey)) {
    const error = new Error('This SWAG offer is unavailable.');
    error.statusCode = 409;
    throw error;
  }
  const itemId = text(body.itemId);
  if (!itemId) {
    const error = new Error('Choose an item before saving your SWAG progress.');
    error.statusCode = 400;
    throw error;
  }
  const items = await postTrainingSurveySwagService.listAvailableItems(
    orgId,
    survey.studentResponse.swagOffer.itemIds
  );
  const item = items.find((row) => text(row.id) === itemId);
  if (!item) {
    const error = new Error('The selected item is not available for this survey.');
    error.statusCode = 400;
    throw error;
  }
  const sizeId = text(body.sizeId);
  const colorId = text(body.colorId);
  const requireOptionChoices = body.showAddressPage === true;
  if (requireOptionChoices && item.sizes.length > 1 && !sizeId) {
    const error = new Error('Choose a size for your item.');
    error.statusCode = 400;
    throw error;
  }
  if (requireOptionChoices && item.colors.length > 1 && !colorId) {
    const error = new Error('Choose a color for your item.');
    error.statusCode = 400;
    throw error;
  }
  let deliveryAddress = null;
  if (body.deliveryAddress && typeof body.deliveryAddress === 'object') {
    try {
      deliveryAddress = requireDeliveryAddress(body.deliveryAddress);
    } catch (_) {
      deliveryAddress = null;
    }
  }
  const savedAt = new Date().toISOString();
  await responseRepository.updateResponse(survey.id, orgId, (current) => {
    if (!hasPendingAssistedSwag(current)) return null;
    return {
      assistedSwagDraft: {
        itemId,
        sizeId: sizeId || text(item.sizes[0]?.id),
        colorId: colorId || text(item.colors[0]?.id),
        deliveryAddress,
        showAddressPage: body.showAddressPage === true,
        savedAt
      },
      audit: { ...current.audit, lastUpdateUser: actorId(reqUser), lastUpdateDateTime: savedAt }
    };
  });
  return { savedAt, itemId };
}

async function submitAssistedSwag(surveyId, orgId, reqUser, body = {}, options = {}) {
  const mode = normalizeMode(options.mode);
  const ipAddress = options.ipAddress || '';
  const survey = await postTrainingSurveyService.getSurveyById(surveyId, orgId, reqUser, { ipAddress });
  await assertAssistedSurveyRead(reqUser, surveyId, orgId, ipAddress);
  if (!canAccessAssistedSwagOffer(survey)) {
    const error = new Error('This SWAG offer is unavailable. Reopen the survey to continue.');
    error.statusCode = 403;
    throw error;
  }
  const nextUrl = assistedResponseUrl(surveyId, mode);
  if (!hasPendingAssistedSwag(survey)) return { nextUrl };

  const selection = body.skip === true
    ? null
    : postTrainingSurveySwagService.buildSelection(
      await postTrainingSurveySwagService.listAvailableItems(orgId, survey.studentResponse.swagOffer.itemIds),
      body
    );
  const deliveryAddress = selection ? requireDeliveryAddress(body.deliveryAddress) : null;
  await responseRepository.updateResponse(survey.id, orgId, (current) => {
    if (!hasPendingAssistedSwag(current)) return null;
    const resolvedAt = new Date().toISOString();
    return {
      studentResponse: {
        ...current.studentResponse,
        swagOffer: {
          ...current.studentResponse.swagOffer,
          status: selection ? 'selected' : 'skipped',
          selection,
          deliveryAddress,
          deliveryAddressVersion: 0,
          resolvedAt
        }
      },
      assistedSwagDraft: null,
      audit: { ...current.audit, lastUpdateUser: actorId(reqUser), lastUpdateDateTime: resolvedAt }
    };
  });
  return { nextUrl };
}

module.exports = {
  MODES,
  normalizeMode,
  assistedResponseUrl,
  assistedResponseSwagUrl,
  canAccessAssistedSwagOffer,
  hasPendingAssistedSwag,
  assertAssistedAccess,
  getAssistedResponseContext,
  getAssistedResponsePageContext,
  completeAssistedResponse,
  saveAssistedProgress,
  saveAssistedSwagDraft,
  getAssistedSwagContext,
  submitAssistedSwag
};