'use strict';

const postTrainingSurveyService = require('./postTrainingSurveyService');
const postTrainingSurveyUpdateAccessService = require('./postTrainingSurveyUpdateAccessService');
const postTrainingSurveyQuestionnaireAccessService = require('./postTrainingSurveyQuestionnaireAccessService');
const postTrainingSurveyQuestionnaireService = require('./postTrainingSurveyQuestionnaireService');
const postTrainingSurveyAccessPolicyService = require('./postTrainingSurveyAccessPolicyService');
const postTrainingSurveyActivityService = require('./postTrainingSurveyActivityService');
const { normalizeActivityLogEntry } = require('../../models/school/schoolPostTrainingSurveyModel');
const postTrainingSurveySwagService = require('./postTrainingSurveySwagService');
const postTrainingSurveySwagDeliveryService = require('./postTrainingSurveySwagDeliveryService');
const schoolPostTrainingSurveyQuestionnaireModel = require('../../models/school/schoolPostTrainingSurveyQuestionnaireModel');
const responseRepository = require('../../repositories/school/postTrainingSurveyResponseRepository');
const { normalizeDeliveryAddress, requireDeliveryAddress } = require('../../models/school/postTrainingSurveyDeliveryAddress');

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

function publicInviteDraftRow(survey) {
  return survey?.publicInviteDraft && typeof survey.publicInviteDraft === 'object'
    ? survey.publicInviteDraft
    : null;
}

function swagStepResponse(survey) {
  return survey?.studentResponse || publicInviteDraftRow(survey)?.pendingResponse || null;
}

function swagStepOverallMark(survey) {
  const mark = swagStepResponse(survey)?.overallMark;
  return Number.isFinite(mark) ? mark : null;
}

function hasPendingPublicInviteSwag(survey) {
  const draft = publicInviteDraftRow(survey);
  const status = text(survey?.status).toLowerCase();
  if (['closed', 'completed'].includes(status)) return false;
  return Boolean(draft?.pendingResponse && (draft.swagItemIds || []).length);
}

function canAccessAssistedSwagOffer(survey) {
  if (survey?.offerSwagAfterCompletion === false) return false;
  const status = text(survey?.status).toLowerCase();
  if (status === 'closed') return false;
  if (hasPendingPublicInviteSwag(survey)) return true;
  const offer = survey.studentResponse?.swagOffer;
  if (!offer) return false;
  if (text(offer.status).toLowerCase() !== 'pending' || offer.selection?.itemId) return false;
  return status === 'in_progress' || status === 'completed';
}

function hasPendingAssistedSwag(survey) {
  if (hasPendingPublicInviteSwag(survey)) return true;
  return canAccessAssistedSwagOffer(survey)
    && !survey.studentResponse.swagOffer.selection?.itemId
    && text(survey.studentResponse.swagOffer.status).toLowerCase() === 'pending';
}

function resetSwagDraftToItemStep(draft) {
  if (!draft || !text(draft.itemId)) return draft;
  return { ...draft, showAddressPage: false };
}

function preserveSwagDraftsAfterQuestionnaireSave(current, itemIds) {
  const allowed = new Set(itemIds);
  let assistedSwagDraft = current.assistedSwagDraft;
  if (assistedSwagDraft?.itemId) {
    assistedSwagDraft = allowed.has(assistedSwagDraft.itemId)
      ? resetSwagDraftToItemStep(assistedSwagDraft)
      : null;
  }
  let publicInviteDraft = publicInviteDraftRow(current);
  if (publicInviteDraft?.swagDraft?.itemId && allowed.has(publicInviteDraft.swagDraft.itemId)) {
    publicInviteDraft = {
      ...publicInviteDraft,
      swagDraft: resetSwagDraftToItemStep(publicInviteDraft.swagDraft)
    };
  }
  return { assistedSwagDraft, publicInviteDraft };
}

async function buildStaffDisplayStudentResponse(survey) {
  const base = survey?.studentResponse || publicInviteDraftRow(survey)?.pendingResponse;
  if (!base || typeof base !== 'object') return null;
  let studentResponse = base === survey?.studentResponse
    ? base
    : {
      ...base,
      submittedAt: text(base.submittedAt) || text(survey.studentResponse?.submittedAt),
      swagOffer: survey.studentResponse?.swagOffer || base.swagOffer || null
    };
  if (studentResponse.swagOffer?.selection?.itemId) return studentResponse;
  const draft = resolveAssistedSwagDraft(survey);
  if (!draft?.itemId) return studentResponse;
  const assigned = Array.isArray(survey.eligibleSwagIds) ? survey.eligibleSwagIds : [];
  const offerIds = studentResponse.swagOffer?.itemIds || publicInviteDraftRow(survey)?.swagItemIds || assigned;
  const itemIds = offerIds.filter((id) => assigned.includes(id));
  const items = await postTrainingSurveySwagService.listAvailableItems(survey.orgId, itemIds);
  let selection = null;
  try {
    selection = postTrainingSurveySwagService.buildSelection(items, {
      itemId: draft.itemId,
      sizeId: draft.sizeId,
      colorId: draft.colorId
    });
  } catch (_) {
    const item = items.find((row) => row.id === draft.itemId);
    if (item) {
      selection = {
        itemId: item.id,
        itemName: item.name,
        sizeId: text(draft.sizeId),
        sizeName: item.sizes.find((row) => row.id === draft.sizeId)?.name || '',
        colorId: text(draft.colorId),
        colorName: item.colors.find((row) => row.id === draft.colorId)?.name || ''
      };
    }
  }
  if (!selection) return studentResponse;
  const offer = studentResponse.swagOffer || { status: 'pending', itemIds };
  return {
    ...studentResponse,
    swagOffer: {
      ...offer,
      selection,
      deliveryAddress: draft.deliveryAddress || offer.deliveryAddress || null,
      resolvedAt: text(draft.savedAt) || text(offer.resolvedAt)
    }
  };
}

function resolveAssistedSwagDraft(survey) {
  const assisted = survey?.assistedSwagDraft;
  const publicSwag = publicInviteDraftRow(survey)?.swagDraft;
  let draft = null;
  if (assisted && publicSwag) {
    const assistedAt = Date.parse(text(assisted.savedAt)) || 0;
    const publicAt = Date.parse(text(publicSwag.savedAt)) || 0;
    draft = publicAt >= assistedAt ? publicSwag : assisted;
  } else {
    draft = assisted || publicSwag || null;
  }
  if (draft) return draft;
  const offer = survey.studentResponse?.swagOffer;
  if (offer?.selection?.itemId) {
    return {
      itemId: offer.selection.itemId,
      sizeId: text(offer.selection.sizeId),
      colorId: text(offer.selection.colorId),
      deliveryAddress: offer.deliveryAddress,
      showAddressPage: false,
      savedAt: text(offer.resolvedAt)
    };
  }
  return null;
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
    const adminEditable = status === 'completed'
      || (status === 'in_progress' && hasPendingAssistedSwag(survey) && survey.studentResponse?.submittedAt);
    if (!canAdmin || !adminEditable) {
      const error = new Error('Only survey administrators can modify a completed survey response.');
      error.statusCode = 403;
      throw error;
    }
    return true;
  }
  await postTrainingSurveyUpdateAccessService.assertCanAddSurveyUpdate(reqUser, survey, ipAddress);
  if (status === 'completed' && !hasPendingAssistedSwag(survey)) {
    const error = new Error('This survey is already completed. Use admin edit mode to change responses.');
    error.statusCode = 403;
    throw error;
  }
  return true;
}

async function getAssistedResponseContext(surveyId, orgId, reqUser, options = {}) {
  const mode = normalizeMode(options.mode);
  const focusQuestions = options.focusQuestions === true;
  const survey = await postTrainingSurveyService.getSurveyById(surveyId, orgId, reqUser, { ipAddress: options.ipAddress });
  const status = text(survey.status).toLowerCase();
  const expired = status === 'closed';
  const pendingSwag = hasPendingAssistedSwag(survey);
  const completed = status === 'completed' && !pendingSwag;
  if (!completed || mode === MODES.ADMIN_EDIT) {
    await assertAssistedAccess(reqUser, survey, mode, options.ipAddress);
  }
  const existingResponse = survey.studentResponse && typeof survey.studentResponse === 'object'
    ? survey.studentResponse
    : null;
  const reviewDuringSwag = focusQuestions && pendingSwag && Boolean(existingResponse?.submittedAt);
  const allowCompletedQuestionnaire = mode === MODES.ADMIN_EDIT && Boolean(existingResponse?.submittedAt) && !expired;
  const allowReviewQuestionnaire = reviewDuringSwag;
  const showQuestionnaire = !expired && (
    allowCompletedQuestionnaire
    || allowReviewQuestionnaire
    || (focusQuestions && pendingSwag)
    || (!completed && !pendingSwag)
  );
  let questionnaire = null;
  if (showQuestionnaire) {
    const questionnaireDoc = await schoolPostTrainingSurveyQuestionnaireModel.getQuestionnaireForOrg(orgId);
    questionnaire = postTrainingSurveyQuestionnaireService.buildPublicQuestionnairePayload(questionnaireDoc);
  }
  const swagOffer = completed ? existingResponse?.swagOffer : null;
  const policy = await postTrainingSurveyAccessPolicyService.getPolicyForOrg(orgId);
  const draftAnswers = (() => {
    if (Array.isArray(existingResponse?.answers) && existingResponse.answers.length && (
      allowReviewQuestionnaire || allowCompletedQuestionnaire
    )) {
      return existingResponse.answers;
    }
    return resolveCollectDraftAnswers(survey, questionnaire);
  })();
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
    savedSwagAddress: swagOffer?.selection ? swagOffer.deliveryAddress : null,
    selectedSwagImage: !showQuestionnaire && swagOffer?.selection
      ? await postTrainingSurveySwagDeliveryService.getSelectedSwagImage(survey, reqUser)
      : '',
    verificationFields: postTrainingSurveyAccessPolicyService.getVerificationFields(policy),
    assistedMode: mode,
    allowReviewQuestionnaire,
    draftAnswers
  };
}

function resolveCollectDraftAnswers(survey, questionnaire) {
  const assisted = survey?.assistedCollectDraft;
  const invite = survey?.publicInviteDraft;
  const assistedAnswers = Array.isArray(assisted?.answers) ? assisted.answers : [];
  const inviteAnswers = Array.isArray(invite?.answers) && invite.answers.length
    ? invite.answers
    : (Array.isArray(invite?.pendingResponse?.answers) ? invite.pendingResponse.answers : []);
  if (!assistedAnswers.length && !inviteAnswers.length) return [];
  if (!assistedAnswers.length) return normalizePartialAnswers({ answers: inviteAnswers }, questionnaire);
  if (!inviteAnswers.length) return assistedAnswers;
  const assistedAt = Date.parse(text(assisted?.savedAt)) || 0;
  const inviteAt = Date.parse(text(invite?.savedAt)) || 0;
  const chosen = inviteAt >= assistedAt ? inviteAnswers : assistedAnswers;
  return normalizePartialAnswers({ answers: chosen }, questionnaire);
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
      const pendingSwagEdit = currentStatus === 'in_progress'
        && hasPendingAssistedSwag(current)
        && current.studentResponse?.submittedAt;
      if (!pendingSwagEdit) return null;
    }
    const itemIds = current.offerSwagAfterCompletion
      ? candidates.map((item) => item.id).filter((id) => (current.eligibleSwagIds || []).includes(id))
      : [];
    const previousOffer = current.studentResponse?.swagOffer;
    const savedOffer = mode === MODES.ADMIN_EDIT && ['selected', 'skipped'].includes(previousOffer?.status)
      ? previousOffer
      : null;
    const response = {
      ...studentResponse,
      submittedAt: current.studentResponse?.submittedAt || completedAt,
      completionTokenId: text(current.studentResponse?.completionTokenId),
      swagOffer: savedOffer || (itemIds.length ? { status: 'pending', itemIds } : null)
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
    const preservedSwag = preserveSwagDraftsAfterQuestionnaireSave(current, itemIds);
    const swagStillPending = Boolean(response.swagOffer && text(response.swagOffer.status) === 'pending'
      && (response.swagOffer.itemIds || []).length);
    const nextStatus = swagStillPending ? 'in_progress' : 'completed';
    const nextCompletedAt = swagStillPending
      ? ''
      : (mode === MODES.ADMIN_EDIT ? (current.completedAt || completedAt) : completedAt);
    return {
      status: nextStatus,
      completedAt: nextCompletedAt,
      completionSource,
      studentResponse: response,
      assistedCollectDraft: null,
      assistedSwagDraft: preservedSwag.assistedSwagDraft,
      publicInviteDraft: preservedSwag.publicInviteDraft ?? current.publicInviteDraft,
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
  const swagEligible = saved.offerSwagAfterCompletion
    && candidates.some((item) => saved.eligibleSwagIds.includes(item.id));
  const continueToSwag = mode === MODES.ADMIN_EDIT
    ? swagEligible
    : hasPendingAssistedSwag(saved);
  if (mode === MODES.COLLECT) {
    const total = (questionnaire.questions || []).length;
    const swagPending = hasPendingAssistedSwag(saved);
    await recordPhoneSurveyUpdate(surveyId, orgId, reqUser, {
      outcome: swagPending ? 'in_progress' : 'completed',
      notes: swagPending
        ? `Phone survey answers recorded; SWAG step still pending (${studentResponse.answers?.length || total} of ${total} questions).`
        : `Phone survey completed with student (${studentResponse.answers?.length || total} of ${total} questions).`,
      ipAddress
    });
  }
  return {
    survey: updated,
    surveyId: text(updated.id),
    alreadyCompleted: false,
    completedAt: updated.completedAt || completedAt,
    overallMark: updated.studentResponse?.overallMark ?? null,
    nextUrl: continueToSwag ? assistedResponseSwagUrl(surveyId, mode) : assistedResponseUrl(surveyId, MODES.COLLECT)
  };
}

function hasAssistedSwagStep(survey, mode) {
  if (mode === MODES.ADMIN_EDIT) {
    const status = text(survey?.status).toLowerCase();
    if (!(status === 'completed' || status === 'in_progress')) return false;
    if (!survey.studentResponse?.submittedAt) return false;
    if (hasPendingAssistedSwag(survey)) return true;
  } else if (!hasPendingAssistedSwag(survey)) {
    return false;
  }
  if (mode === MODES.ADMIN_EDIT) {
    const offer = survey.studentResponse?.swagOffer;
    return survey.offerSwagAfterCompletion !== false && Boolean(offer);
  }
  return true;
}

async function listAssistedSwagItems(survey, mode) {
  const policy = await postTrainingSurveyAccessPolicyService.getPolicyForOrg(survey.orgId);
  const responseForMinimum = swagStepResponse(survey);
  if (!survey.offerSwagAfterCompletion || !postTrainingSurveySwagService.surveyMeetsSwagMinimum(policy, responseForMinimum)) {
    return [];
  }
  const assigned = survey.eligibleSwagIds || [];
  let itemIds = assigned;
  if (mode !== MODES.ADMIN_EDIT) {
    if (survey.studentResponse?.swagOffer?.itemIds?.length) {
      itemIds = survey.studentResponse.swagOffer.itemIds.filter((id) => assigned.includes(id));
    } else {
      const draftIds = publicInviteDraftRow(survey)?.swagItemIds || [];
      itemIds = draftIds.filter((id) => assigned.includes(id));
    }
  }
  return postTrainingSurveySwagService.listAvailableItems(survey.orgId, itemIds);
}

async function getAssistedSwagContext(surveyId, orgId, reqUser, options = {}) {
  const mode = normalizeMode(options.mode);
  const survey = await postTrainingSurveyService.getSurveyById(surveyId, orgId, reqUser, { ipAddress: options.ipAddress });
  if (mode === MODES.ADMIN_EDIT) await assertAssistedAccess(reqUser, survey, mode, options.ipAddress);
  if (!hasAssistedSwagStep(survey, mode)) return null;
  const items = await listAssistedSwagItems(survey, mode);
  const draft = resolveAssistedSwagDraft(survey);
  const assistedSwagDraft = items.some((item) => item.id === draft?.itemId) ? draft : null;
  const overallMark = swagStepOverallMark(survey);
  return {
    items,
    overallMark,
    assistedSwagDraft,
    publicSwagDraft: assistedSwagDraft
  };
}

async function saveAssistedSwagDraft(surveyId, orgId, reqUser, body = {}, options = {}) {
  const mode = normalizeMode(options.mode);
  const ipAddress = options.ipAddress || '';
  const survey = await postTrainingSurveyService.getSurveyById(surveyId, orgId, reqUser, { ipAddress });
  if (mode === MODES.ADMIN_EDIT) await assertAssistedAccess(reqUser, survey, mode, ipAddress);
  if (!hasAssistedSwagStep(survey, mode)) {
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
  const items = await listAssistedSwagItems(survey, mode);
  const item = items.find((row) => text(row.id) === itemId);
  if (!item) {
    const error = new Error('The selected item is not available for this survey.');
    error.statusCode = 400;
    throw error;
  }
  const sizeId = text(body.sizeId) || (item.sizes.length === 1 ? item.sizes[0].id : '');
  const colorId = text(body.colorId) || (item.colors.length === 1 ? item.colors[0].id : '');
  if ((sizeId && !item.sizes.some((size) => size.id === sizeId))
    || (colorId && !item.colors.some((color) => color.id === colorId))) {
    throw Object.assign(new Error('Choose an available size and color.'), { statusCode: 400 });
  }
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
  const deliveryAddress = body.deliveryAddress === undefined
    ? undefined
    : normalizeDeliveryAddress(body.deliveryAddress, { partial: true });
  if (deliveryAddress === null) throw Object.assign(new Error('Enter a valid delivery address.'), { statusCode: 400 });
  const savedAt = new Date().toISOString();
  const baselineMark = swagStepOverallMark(survey);
  const saved = await responseRepository.updateResponse(survey.id, orgId, (current) => {
    if (!hasAssistedSwagStep(current, mode) || !current.offerSwagAfterCompletion || !current.eligibleSwagIds.includes(itemId)
      || swagStepOverallMark(current) !== baselineMark) return null;
    return {
      assistedSwagDraft: {
        itemId,
        sizeId,
        colorId,
        deliveryAddress: deliveryAddress ?? current.assistedSwagDraft?.deliveryAddress ?? current.studentResponse.swagOffer?.deliveryAddress,
        showAddressPage: body.showAddressPage === true,
        savedAt
      },
      audit: { ...current.audit, lastUpdateUser: actorId(reqUser), lastUpdateDateTime: savedAt }
    };
  });
  if (!saved) throw Object.assign(new Error('This SWAG offer is no longer available. Reload the survey.'), { statusCode: 409 });
  return { savedAt, itemId };
}

async function submitAssistedSwag(surveyId, orgId, reqUser, body = {}, options = {}) {
  const mode = normalizeMode(options.mode);
  const ipAddress = options.ipAddress || '';
  const survey = await postTrainingSurveyService.getSurveyById(surveyId, orgId, reqUser, { ipAddress });
  if (mode === MODES.ADMIN_EDIT) await assertAssistedAccess(reqUser, survey, mode, ipAddress);
  const nextUrl = assistedResponseUrl(surveyId, MODES.COLLECT);
  if (!hasAssistedSwagStep(survey, mode)) return { nextUrl };
  const items = await listAssistedSwagItems(survey, mode);
  const selection = body.skip === true || !items.length ? null : postTrainingSurveySwagService.buildSelection(items, body);
  const deliveryAddress = selection ? requireDeliveryAddress(body.deliveryAddress) : null;
  await responseRepository.updateResponse(survey.id, orgId, (current) => {
    if (!hasAssistedSwagStep(current, mode)) return null;
    if (selection && (!current.offerSwagAfterCompletion || !current.eligibleSwagIds.includes(selection.itemId)
      || swagStepOverallMark(current) !== swagStepOverallMark(survey))) {
      throw Object.assign(new Error('The selected item is no longer available for this survey.'), { statusCode: 409 });
    }
    const previousOffer = current.studentResponse.swagOffer;
    const resolvedAt = new Date().toISOString();
    return {
      status: 'completed',
      completedAt: text(current.completedAt) || resolvedAt,
      studentResponse: {
        ...current.studentResponse,
        swagOffer: !selection && previousOffer?.selection ? previousOffer : {
          itemIds: items.map((item) => item.id),
          status: selection ? 'selected' : 'skipped',
          selection,
          deliveryAddress,
          deliveryAddressVersion: (previousOffer?.selection ? previousOffer.deliveryAddressVersion ?? 0 : -1) + 1,
          resolvedAt
        }
      },
      assistedSwagDraft: null,
      publicInviteDraft: null,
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
  resolveCollectDraftAnswers,
  resolveAssistedSwagDraft,
  preserveSwagDraftsAfterQuestionnaireSave,
  buildStaffDisplayStudentResponse,
  getAssistedResponseContext,
  getAssistedResponsePageContext,
  completeAssistedResponse,
  saveAssistedProgress,
  saveAssistedSwagDraft,
  getAssistedSwagContext,
  submitAssistedSwag
};
