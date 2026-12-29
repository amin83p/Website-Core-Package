'use strict';

const postTrainingSurveyService = require('../../services/school/postTrainingSurveyService');
const postTrainingSurveyTimelineService = require('../../services/school/postTrainingSurveyTimelineService');
const postTrainingSurveyUpdateReasonPolicyModel = require('../../models/school/postTrainingSurveyUpdateReasonPolicyModel');
const postTrainingSurveyUpdateReasonPolicyService = require('../../services/school/postTrainingSurveyUpdateReasonPolicyService');
const postTrainingSurveyUpdateAccessService = require('../../services/school/postTrainingSurveyUpdateAccessService');
const postTrainingSurveyPlannerService = require('../../services/school/postTrainingSurveyPlannerService');
const postTrainingSurveyDeliveryDefaultsPolicyModel = require('../../models/school/postTrainingSurveyDeliveryDefaultsPolicyModel');
const postTrainingSurveyEmailTemplateService = require('../../services/school/postTrainingSurveyEmailTemplateService');
const postTrainingSurveyEmailDeliveryService = require('../../services/school/postTrainingSurveyEmailDeliveryService');
const schoolPostTrainingSurveyQuestionnaireModel = require('../../models/school/schoolPostTrainingSurveyQuestionnaireModel');
const postTrainingSurveyQuestionnaireAccessService = require('../../services/school/postTrainingSurveyQuestionnaireAccessService');
const postTrainingSurveyAccessPolicyService = require('../../services/school/postTrainingSurveyAccessPolicyService');
const postTrainingSurveyQuestionnaireService = require('../../services/school/postTrainingSurveyQuestionnaireService');
const postTrainingSurveySwagService = require('../../services/school/postTrainingSurveySwagService');
const postTrainingSurveySwagDeliveryService = require('../../services/school/postTrainingSurveySwagDeliveryService');
const postTrainingSurveyAssistedResponseService = require('../../services/school/postTrainingSurveyAssistedResponseService');
const { DELIVERY_ADDRESS_FIELDS } = require('../../models/school/postTrainingSurveyDeliveryAddress');
const { requireCoreModule } = require('../../services/school/schoolCoreContracts');
const paginate = requireCoreModule('MVC/utils/paginationHelper');
const { stripPaginationFromQuery } = require('../../services/school/schoolPaginationUtils');
const { isAjax, buildDataServiceQuery } = requireCoreModule('MVC/utils/generalTools');
const { applyGenericFilter } = requireCoreModule('MVC/utils/queryEngine');
const settingService = requireCoreModule('MVC/services/settingService');
const { getActiveOrgIdOrThrow } = requireCoreModule('MVC/utils/orgContextUtils');
const { getPublicShellPageLocals } = requireCoreModule('MVC/utils/publicShellPageLocals');
const accessService = requireCoreModule('MVC/services/security');
const { SCHOOL_SECTIONS, OPERATIONS } = require('../../../config/accessConstants');

function engagementDashboardHref() {
  return `/dashboard/section-nav/${encodeURIComponent(SCHOOL_SECTIONS.SCHOOL_ENGAGEMENT)}`;
}

async function canCreateSurvey(reqUser, ipAddress = '') {
  const evaluation = await accessService.evaluateAccess({
    user: reqUser,
    sectionId: SCHOOL_SECTIONS.SCHOOL_STUDENT_SURVEYS,
    operationId: OPERATIONS.CREATE,
    ipAddress
  });
  return Boolean(evaluation?.allowed);
}

async function canManageEmailTemplates(reqUser, ipAddress = '') {
  return postTrainingSurveyQuestionnaireAccessService.evaluateSurveySectionAdminAccess(reqUser, ipAddress);
}

async function assertSurveySectionAdmin(reqUser, ipAddress = '') {
  const allowed = await postTrainingSurveyQuestionnaireAccessService.evaluateSurveySectionAdminAccess(reqUser, ipAddress);
  if (!allowed) {
    const error = new Error('You do not have access to this area yet. If you need it for your work, please contact your administrator or support team to request access.');
    error.statusCode = 403;
    throw error;
  }
  return true;
}

async function assertCanPerformSurveyEmailOutreach(req, surveyId) {
  const orgId = getActiveOrgIdOrThrow(req.user);
  const id = String(surveyId || '').trim();
  const updateEvaluation = await accessService.evaluateAccess({
    user: req.user,
    sectionId: SCHOOL_SECTIONS.SCHOOL_STUDENT_SURVEYS,
    operationId: OPERATIONS.UPDATE,
    ipAddress: req.ip
  });
  if (updateEvaluation?.allowed) return;
  if (await postTrainingSurveyQuestionnaireAccessService.evaluateSurveySectionAdminAccess(req.user, req.ip)) {
    return;
  }
  const survey = await postTrainingSurveyService.getSurveyById(id, orgId, req.user, { ipAddress: req.ip });
  await postTrainingSurveyUpdateAccessService.assertCanAddSurveyUpdate(req.user, survey, req.ip);
}

exports.listSurveys = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const canCreate = await canCreateSurvey(req.user, req.ip);
    const canManageTemplates = await canManageEmailTemplates(req.user, req.ip);
    const canManageQuestionnaire = await postTrainingSurveyQuestionnaireAccessService.evaluateCanManageQuestionnaire(req.user, req.ip);
    const query = await buildDataServiceQuery(req.query, { allowedExactKeys: ['status', 'studentId', 'assigneePersonId'] });
    const searchDefaultKeyword = settingService.getValue('app', 'searchDefaultKeyword') || 'aaa';
    if (query.q === searchDefaultKeyword) query.q = '';
    let rows = await postTrainingSurveyService.listOrgSurveys(orgId, req.user, query, req.ip);
    rows = applyGenericFilter(rows, stripPaginationFromQuery(query), {
      defaultSearchFields: ['id', 'studentId', 'studentNameSnapshot', 'assigneeNameSnapshot', 'createdByNameSnapshot']
    });
    const { data, pagination } = paginate(rows, query.page, query.limit);
    if (isAjax(req)) return res.json({ status: 'success', results: data, pagination });
    const postTrainingSurveyAccessPolicy = canManageTemplates
      ? await postTrainingSurveyAccessPolicyService.getPolicyForOrg(orgId)
      : null;
    return res.render('school/survey/postTrainingSurveyList', {
      title: 'Post Training Surveys',
      data,
      pagination,
      filters: req.query,
      user: req.user,
      canCreateSurvey: canCreate,
      canManageEmailTemplates: canManageTemplates,
      canManageQuestionnaire,
      postTrainingSurveyAccessPolicy,
      postTrainingSurveyAccessFieldCatalog: canManageTemplates
        ? postTrainingSurveyAccessPolicyService.getFieldCatalog()
        : [],
      emailTemplatePlaceholders: postTrainingSurveyEmailTemplateService.PLACEHOLDER_DEFINITIONS,
      includeModal: true,
      includeModal_Table: true,
      actionStateId: req.actionStateId || '',
      schoolSectionDashboardHref: engagementDashboardHref(),
      schoolEngagementDashboardHref: engagementDashboardHref()
    });
  } catch (error) {
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    return res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
};

function buildNewSurveyComposerShell(plannerPayload) {
  const payload = plannerPayload && typeof plannerPayload === 'object' ? plannerPayload : {};
  return {
    id: '',
    studentId: payload.studentId,
    studentNameSnapshot: payload.studentName,
    enrollments: Array.isArray(payload.enrollments) ? payload.enrollments : [],
    deliveryMethods: Array.isArray(payload.deliveryMethods) ? payload.deliveryMethods : [],
    status: 'draft',
    statusLabel: 'Draft',
    statusChipClass: 'pts-status-chip--draft',
    statusIconClass: 'bi-pencil-square',
    canOpen: true,
    canDelete: false,
    canMarkRead: false,
    canAddSurveyUpdate: false,
    notes: '',
    offerSwagAfterCompletion: false,
    eligibleSwagIds: [],
    assigneePersonId: String(payload.defaultAssigneePersonId || '').trim(),
    assigneeNameSnapshot: String(payload.defaultAssigneeNameSnapshot || '').trim()
  };
}

exports.showNewForm = async (req, res) => {
  try {
    const canCreate = await canCreateSurvey(req.user, req.ip);
    if (!canCreate) {
      const error = new Error('You do not have permission to create post training surveys.');
      error.statusCode = 403;
      throw error;
    }
    const orgId = getActiveOrgIdOrThrow(req.user);
    const studentId = String(req.query.studentId || '').trim();
    const reasonPolicy = await postTrainingSurveyUpdateReasonPolicyModel.getPolicyForOrg(orgId);
    const normalizedReasonPolicy = postTrainingSurveyUpdateReasonPolicyService.normalizePolicyFromStored(reasonPolicy);
    let showComposerForm = false;
    let survey = null;
    if (studentId) {
      const plannerPayload = await postTrainingSurveyPlannerService.buildComposerPayload(studentId, req.user);
      const deliveryMethods = await postTrainingSurveyDeliveryDefaultsPolicyModel.getDeliveryMethodsForOrg(orgId);
      survey = buildNewSurveyComposerShell({
        ...plannerPayload,
        deliveryMethods: plannerPayload?.deliveryMethods || deliveryMethods
      });
      showComposerForm = true;
    }
    return res.render('school/survey/postTrainingSurveyNew', {
      title: 'New Post Training Survey',
      survey,
      showComposerForm,
      user: req.user,
      includeModal: true,
      actionStateId: req.actionStateId,
      surveyUpdateReasons: normalizedReasonPolicy.reasons,
      notesByOutcome: normalizedReasonPolicy.notesByOutcome,
      canManageSurveyUpdateReasons: false
    });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).render('error', { title: 'Error', message: error.message, user: req.user });
  }
};

exports.showDetail = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const [survey, reasonPolicy, canCreate] = await Promise.all([
      postTrainingSurveyService.getSurveyForEdit(id, orgId, req.user, req.ip),
      postTrainingSurveyUpdateReasonPolicyModel.getPolicyForOrg(orgId),
      canCreateSurvey(req.user, req.ip)
    ]);
    const normalizedReasonPolicy = postTrainingSurveyUpdateReasonPolicyService.normalizePolicyFromStored(reasonPolicy);
    const displayStudentResponse = await postTrainingSurveyAssistedResponseService.buildStaffDisplayStudentResponse(survey);
    const surveyForSwagImage = displayStudentResponse
      ? { ...survey, studentResponse: displayStudentResponse }
      : survey;
    const canManageSwagDelivery = survey.canManageSurveySwagDelivery
      && Boolean(displayStudentResponse?.swagOffer?.selection?.itemId);
    const [studentFile, selectedSwagImage] = await Promise.all([
      canManageSwagDelivery ? postTrainingSurveySwagDeliveryService.getStudentFile(survey, req.user, req.ip) : null,
      postTrainingSurveySwagDeliveryService.getSelectedSwagImage(surveyForSwagImage, req.user)
    ]);
    return res.render('school/survey/postTrainingSurveyDetail', {
      title: 'Post Training Survey',
      survey,
      displayStudentResponse,
      user: req.user,
      includeModal: true,
      includeModal_Table: true,
      actionStateId: req.actionStateId,
      canCreateSurvey: canCreate,
      viewerUrl: postTrainingSurveyService.buildViewerUrl(survey),
      surveyUpdateReasons: normalizedReasonPolicy.reasons,
      notesByOutcome: normalizedReasonPolicy.notesByOutcome,
      canManageSurveyUpdateReasons: survey.canManageSurveyUpdateReasons,
      canManageSwagDelivery,
      studentFile,
      selectedSwagImage,
      deliveryAddressFields: DELIVERY_ADDRESS_FIELDS,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    return res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
};

exports.updateSwagDeliveryAddressApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    await postTrainingSurveySwagDeliveryService.updateDeliveryAddress(req.params.id, orgId, req.user, req.body || {}, req.ip);
    return res.json({ status: 'success', message: 'Delivery address saved.' });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ status: 'error', message: error.message });
  }
};

exports.createSurveyApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const mode = postTrainingSurveyService.resolveSaveMode(req.body || {});
    const created = await postTrainingSurveyService.createSurvey(orgId, req.body || {}, req.user, { mode });
    const survey = await postTrainingSurveyService.getSurveyForEdit(created.id, orgId, req.user, req.ip);
    return res.json({ status: 'success', survey });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.updateSurveyApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const mode = postTrainingSurveyService.resolveSaveMode(req.body || {});
    await postTrainingSurveyService.updateSurvey(id, orgId, req.body || {}, req.user, { mode, ipAddress: req.ip });
    const survey = await postTrainingSurveyService.getSurveyForEdit(id, orgId, req.user, req.ip);
    return res.json({ status: 'success', survey });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.deleteSurveyApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    await postTrainingSurveyService.deleteSurvey(id, orgId, req.user, req.ip);
    return res.json({ status: 'success', message: 'Survey deleted.' });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.getSurveyForEditApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const survey = await postTrainingSurveyService.getSurveyForEdit(id, orgId, req.user, req.ip);
    return res.json({ status: 'success', survey });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.getSurveyUpdateReasonsApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const policy = await postTrainingSurveyUpdateReasonPolicyModel.getPolicyForOrg(orgId);
    const access = await postTrainingSurveyUpdateAccessService.evaluateSurveyUpdateAccess(req.user, {}, req.ip);
    const notesByOutcome = policy?.notesByOutcome && typeof policy.notesByOutcome === 'object'
      ? policy.notesByOutcome
      : postTrainingSurveyUpdateReasonPolicyService.defaultNotesByOutcome();
    return res.json({
      status: 'success',
      reasons: Array.isArray(policy?.reasons) ? policy.reasons : [],
      notesByOutcome,
      canManage: access.canManageSurveyUpdateReasons === true
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.getQuestionnaireApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const questionnaire = await schoolPostTrainingSurveyQuestionnaireModel.getQuestionnaireForOrg(orgId);
    const canManage = await postTrainingSurveyQuestionnaireAccessService.evaluateCanManageQuestionnaire(req.user, req.ip);
    return res.json({
      status: 'success',
      questionnaire: postTrainingSurveyQuestionnaireService.buildPublicQuestionnairePayload(questionnaire),
      canManage
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.saveQuestionnaireApi = async (req, res) => {
  try {
    await postTrainingSurveyQuestionnaireAccessService.assertCanManageQuestionnaire(req.user, req.ip);
    const orgId = getActiveOrgIdOrThrow(req.user);
    const saved = await schoolPostTrainingSurveyQuestionnaireModel.saveQuestionnaireForOrg(
      orgId,
      {
        questions: Array.isArray(req.body?.questions) ? req.body.questions : [],
        expectedVersion: req.body?.expectedVersion
      },
      req.user?.id || req.user?._id || 'system'
    );
    return res.json({
      status: 'success',
      questionnaire: postTrainingSurveyQuestionnaireService.buildPublicQuestionnairePayload(saved)
    });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message });
  }
};

exports.saveSurveyUpdateReasonsApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const access = await postTrainingSurveyUpdateAccessService.evaluateSurveyUpdateAccess(req.user, {}, req.ip);
    if (!access.canManageSurveyUpdateReasons) {
      const error = new Error('You do not have permission to manage survey update reasons.');
      error.statusCode = 403;
      throw error;
    }
    const raw = req.body?.reasons;
    const patch = req.body && typeof req.body === 'object' ? req.body : {};
    const savePayload = patch.notesByOutcome && typeof patch.notesByOutcome === 'object'
      ? { notesByOutcome: patch.notesByOutcome }
      : { reasons: Array.isArray(raw) ? raw : [] };
    const saved = await postTrainingSurveyUpdateReasonPolicyModel.savePolicyForOrg(
      orgId,
      savePayload,
      req.user?.id || req.user?._id || 'system'
    );
    const normalized = postTrainingSurveyUpdateReasonPolicyService.normalizePolicyFromStored(saved);
    return res.json({
      status: 'success',
      reasons: normalized.reasons,
      notesByOutcome: normalized.notesByOutcome
    });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message });
  }
};

exports.addSurveyUpdateApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    await assertCanPerformSurveyEmailOutreach(req, id);
    const survey = await postTrainingSurveyService.addSurveyUpdate(id, orgId, req.user, req.body || {}, req.ip);
    return res.json({ status: 'success', survey });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message });
  }
};

exports.getSurveyTimelineLoadOptionsApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const loadOptions = await postTrainingSurveyTimelineService.buildSurveyTimelineLoadOptions(
      id,
      orgId,
      req.user,
      req.ip
    );
    return res.json({ status: 'success', loadOptions });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.getSurveyTimelineApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const queryOpts = postTrainingSurveyTimelineService.parseTimelineLoadQuery(req.query || {});
    const timeline = await postTrainingSurveyTimelineService.buildSurveyTimeline(
      id,
      orgId,
      req.user,
      { ...queryOpts, ipAddress: req.ip }
    );
    return res.json({ status: 'success', timeline });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.getSurveyEmailStatusApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const survey = await postTrainingSurveyService.getSurveyById(id, orgId, req.user, { ipAddress: req.ip });
    const deliveryStatus = await postTrainingSurveyEmailDeliveryService.getDeliveryStatus({
      orgId,
      surveyId: id,
      survey,
      historyPage: req.query?.historyPage
    });
    const templates = await postTrainingSurveyEmailTemplateService.listTemplatesForOrg(orgId, req.user);
    return res.json({ status: 'success', deliveryStatus, templates });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message });
  }
};

exports.previewSurveyEmailApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    await assertCanPerformSurveyEmailOutreach(req, id);
    const survey = await postTrainingSurveyService.getSurveyById(id, orgId, req.user, { ipAddress: req.ip });
    const deliveryStatus = await postTrainingSurveyEmailDeliveryService.getDeliveryStatus({
      orgId,
      surveyId: id,
      survey
    });
    const prepare = deliveryStatus.completed
      ? postTrainingSurveyEmailDeliveryService.prepareEmailPreview.bind(postTrainingSurveyEmailDeliveryService)
      : postTrainingSurveyEmailDeliveryService.prepareEmail.bind(postTrainingSurveyEmailDeliveryService);
    const preview = await prepare({
      surveyId: id,
      orgId,
      reqUser: req.user,
      req,
      templateId: req.body?.templateId
    });
    if (!deliveryStatus.completed) {
      const delivery = requireCoreModule('MVC/services/emailDeliveryService');
      preview.senderOptions = await delivery.surveySenderOptions(req, orgId);
    }
    return res.json({ status: 'success', preview });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message, deliveryStatus: error.deliveryStatus });
  }
};

exports.getSentSurveyEmailLinkApi = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const surveyId = text(req.params.id);
    await assertCanPerformSurveyEmailOutreach(req, surveyId);
    const link = await postTrainingSurveyEmailDeliveryService.getSentEmailLink({
      orgId, surveyId, outboxId: text(req.params.outboxId), reqUser: req.user, req
    });
    return res.json({ status: 'success', link });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ status: 'error', message: error.message });
  }
};

exports.sendSurveyEmailApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    await assertCanPerformSurveyEmailOutreach(req, id);
    const result = await postTrainingSurveyEmailDeliveryService.sendPreparedEmail({
      surveyId: id,
      orgId,
      reqUser: req.user,
      req,
      draftId: req.body?.draftId,
      sendNow: req.body?.sendNow !== false,
      personalProfileId: text(req.body?.personalProfileId),
      sendAtLocal: req.body?.sendAtLocal,
      notes: req.body?.notes,
      recipientEmails: req.body?.recipientEmails
    });
    return res.json({ status: 'success', result });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message, deliveryStatus: error.deliveryStatus });
  }
};

exports.activateCopiedSurveyEmailApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const surveyId = String(req.params.id || '').trim();
    await assertCanPerformSurveyEmailOutreach(req, surveyId);
    const result = await postTrainingSurveyEmailDeliveryService.activateCopiedEmail({
      orgId, surveyId, reqUser: req.user, req, draftId: req.body?.draftId
    });
    return res.json({ status: 'success', result });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ status: 'error', message: error.message });
  }
};

const PREVIEW_PATH = '/school/post-training-surveys/questionnaire/preview';

function renderStudentSurvey(req, res, responseContext, options = {}) {
  const {
    preview = false,
    swagItems = [],
    usesSampleItems = false,
    assistedSurveyId = ''
  } = options;
  const token = req.params.token;
  const assistedId = String(assistedSurveyId || '').trim();
  let surveyUrl = '';
  let completionApiUrl = '';
  let verificationApiUrl = '';
  let swagApiUrl = '';
  let assistedMode = '';
  if (assistedId) {
    const base = `/school/post-training-surveys/${encodeURIComponent(assistedId)}/assisted-response`;
    surveyUrl = base;
    completionApiUrl = `/school/post-training-surveys/api/${encodeURIComponent(assistedId)}/assisted-response/complete`;
    swagApiUrl = `/school/post-training-surveys/api/${encodeURIComponent(assistedId)}/assisted-response/swag`;
    verificationApiUrl = '';
    assistedMode = text(responseContext.assistedMode || req.query?.mode || 'collect');
  } else {
    surveyUrl = token ? `${postTrainingSurveyEmailDeliveryService.PUBLIC_RESPONSE_PATH}${encodeURIComponent(token)}` : '';
    completionApiUrl = surveyUrl ? `${surveyUrl}/complete` : '';
    verificationApiUrl = surveyUrl ? `${surveyUrl}/verify` : '';
    swagApiUrl = surveyUrl ? `${surveyUrl}/swag` : '';
  }
  const verify = !assistedId && !responseContext.expired && responseContext.authenticationRequired && !responseContext.verified
    && (!responseContext.completed || responseContext.pendingSwag);
  const showThankYou = responseContext.completed
    && responseContext.allowCompletedQuestionnaire !== true
    && !verify
    && !swagItems.length;
  const shell = getPublicShellPageLocals();
  const surveyUser = req.user || undefined;
  return res.render('school/survey/postTrainingSurveyPublicResponse', {
    ...shell,
    title: `${preview ? 'Preview | ' : ''}${showThankYou ? 'Thank you | ' : ''}Post Training Survey`,
    user: surveyUser,
    bodyClass: `${shell.bodyClass} pts-public`,
    mainClass: `${shell.mainClass} pts-public-main`,
    pageCss: [shell.pageCss, 'siteTheme.css', 'postTrainingSurveyPublicPage.css'],
    pageScript: 'postTrainingSurveyPublicForm.js',
    includeModal: true,
    verify,
    responseContext,
    preview,
    swagItems,
    usesSampleItems,
    deliveryAddressFields: DELIVERY_ADDRESS_FIELDS,
    previewSwagUrl: preview ? `${PREVIEW_PATH}/swag` : '',
    previewThankYouUrl: preview ? `${PREVIEW_PATH}/thank-you` : '',
    completionApiUrl,
    verificationApiUrl,
    swagApiUrl,
    assistedMode,
    assistedSurveyId: assistedId,
    assistedQuestionsUrl: assistedId
      ? postTrainingSurveyAssistedResponseService.assistedResponseUrl(assistedId, assistedMode, { step: 'questions' })
      : '',
    assistedSwagPageUrl: assistedId
      ? postTrainingSurveyAssistedResponseService.assistedResponseSwagUrl(assistedId, assistedMode)
      : '',
    publicQuestionsUrl: token && !responseContext.studentQuestionnaireLocked ? `${surveyUrl}?step=questions` : '',
    progressSaveApiUrl: assistedId
      ? `/school/post-training-surveys/api/${encodeURIComponent(assistedId)}/assisted-response/save-progress`
      : (token && !responseContext.studentQuestionnaireLocked ? `${surveyUrl}/save-progress` : ''),
    swagMeetsMinimum: responseContext.swagMeetsMinimum !== false,
    minimumSwagAverageMark: responseContext.minimumSwagAverageMark ?? null,
    isStaffAssisted: Boolean(assistedId),
    swagDraftSaveApiUrl: assistedId
      ? `/school/post-training-surveys/api/${encodeURIComponent(assistedId)}/assisted-response/save-swag-draft`
      : (token ? `${surveyUrl}/save-swag-draft` : ''),
    draftRevision: responseContext.draftRevision || '',
    draftAnswers: Array.isArray(responseContext.draftAnswers) ? responseContext.draftAnswers : [],
    draftSwag: responseContext.assistedSwagDraft && typeof responseContext.assistedSwagDraft === 'object'
      ? responseContext.assistedSwagDraft
      : responseContext.publicSwagDraft || null,
    csrfToken: req.session?.csrfToken || ''
  });
}

function text(value) {
  return String(value == null ? '' : value).trim();
}

exports.setStudentSurveyHeaders = (_req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  next();
};

exports.showQuestionnairePreview = async (req, res) => {
  try {
    await postTrainingSurveyQuestionnaireAccessService.assertCanManageQuestionnaire(req.user, req.ip);
    const orgId = getActiveOrgIdOrThrow(req.user);
    const [questionnaire, policy] = await Promise.all([
      schoolPostTrainingSurveyQuestionnaireModel.getQuestionnaireForOrg(orgId),
      postTrainingSurveyAccessPolicyService.getPolicyForOrg(orgId)
    ]);
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    return renderStudentSurvey(req, res, {
      questionnaire: postTrainingSurveyQuestionnaireService.buildPublicQuestionnairePayload(questionnaire),
      authenticationRequired: policy.authentication.enabled,
      verificationFields: postTrainingSurveyAccessPolicyService.getVerificationFields(policy)
    }, { preview: true });
  } catch (error) {
    return res.status(error.statusCode || 500).render('error', { title: 'Survey preview unavailable', message: error.message });
  }
};

exports.showQuestionnaireSwagPreview = async (req, res) => {
  try {
    await postTrainingSurveyQuestionnaireAccessService.assertCanManageQuestionnaire(req.user, req.ip);
    const orgId = getActiveOrgIdOrThrow(req.user);
    const { items: swagItems, usesSampleItems } = await postTrainingSurveySwagService.listPreviewItems(orgId);
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    return renderStudentSurvey(req, res, { completed: true }, { preview: true, swagItems, usesSampleItems });
  } catch (error) {
    return res.status(error.statusCode || 500).render('error', { title: 'SWAG preview unavailable', message: error.message });
  }
};

exports.showQuestionnaireThankYouPreview = async (req, res) => {
  try {
    await postTrainingSurveyQuestionnaireAccessService.assertCanManageQuestionnaire(req.user, req.ip);
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    return renderStudentSurvey(req, res, { completed: true }, { preview: true });
  } catch (error) {
    return res.status(error.statusCode || 500).render('error', { title: 'Survey preview unavailable', message: error.message });
  }
};

function renderSurveyLinkError(req, res, error) {
  const status = error.statusCode || 500;
  res.status(status);
  return renderStudentSurvey(req, res, { expired: true });
}

exports.showPublicSurveyResponse = async (req, res) => {
  try {
    const responseContext = await postTrainingSurveyEmailDeliveryService.getPublicResponseContext(req.params.token, req);
    const tokenPath = `${postTrainingSurveyEmailDeliveryService.PUBLIC_RESPONSE_PATH}${encodeURIComponent(req.params.token)}`;
    if (responseContext.pendingSwag && responseContext.verified && req.query?.step !== 'questions') {
      return res.redirect(`${tokenPath}/swag`);
    }
    return renderStudentSurvey(req, res, responseContext);
  } catch (error) {
    return renderSurveyLinkError(req, res, error);
  }
};

exports.showPublicSurveySwag = async (req, res) => {
  try {
    const swag = await postTrainingSurveyEmailDeliveryService.getPublicSwagContext(req.params.token, req);
    const surveyUrl = `${postTrainingSurveyEmailDeliveryService.PUBLIC_RESPONSE_PATH}${encodeURIComponent(req.params.token)}`;
    if (!swag) return res.redirect(surveyUrl);
    if (swag.questionnaireReviewRequired) {
      return renderStudentSurvey(req, res, {
        completed: false,
        verified: true,
        questionnaireReviewRequired: true,
        assigneeContact: swag.assigneeContact || null
      });
    }
    const responseContext = await postTrainingSurveyEmailDeliveryService.getPublicResponseContext(
      req.params.token,
      req
    );
    return renderStudentSurvey(req, res, {
      ...responseContext,
      completed: false,
      verified: true,
      studentQuestionnaireLocked: true,
      overallMark: swag.overallMark,
      draftRevision: swag.draftRevision,
      publicSwagDraft: swag.draftSwag,
      swagUnavailable: !swag.items.length,
      swagMeetsMinimum: true,
      isStaffAssisted: false
    }, { swagItems: swag.items });
  } catch (error) {
    return renderSurveyLinkError(req, res, error);
  }
};

exports.savePublicSwagDraftApi = async (req, res) => {
  try {
    const result = await postTrainingSurveyEmailDeliveryService.savePublicSwagDraft(req.params.token, req, req.body || {});
    return res.json({ status: 'success', result });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ status: 'error', message: error.message });
  }
};

exports.submitPublicSurveySwagApi = async (req, res) => {
  try {
    const result = await postTrainingSurveyEmailDeliveryService.submitPublicSwag(req.params.token, req, req.body || {});
    return res.json({ status: 'success', result });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ status: 'error', message: error.message });
  }
};

exports.verifyPublicSurveyApi = async (req, res) => {
  try {
    const result = await postTrainingSurveyEmailDeliveryService.verifyPublicSurvey({
      token: req.params.token,
      submittedValues: req.body?.values || req.body || {},
      req
    });
    return res.json({ status: 'success', result });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({
      status: 'error',
      message: error.message,
      retryAt: error.retryAt || ''
    });
  }
};

exports.getPublicQuestionnaireApi = async (req, res) => {
  try {
    const result = await postTrainingSurveyEmailDeliveryService.getPublicQuestionnairePayload(req.params.token, req);
    return res.json({ status: 'success', ...result });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message });
  }
};

exports.completePublicSurveyApi = async (req, res) => {
  try {
    const result = await postTrainingSurveyEmailDeliveryService.completePublicSurvey(req.params.token, req, req.body || {});
    return res.json({ status: 'success', result });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message });
  }
};

exports.savePublicSurveyProgressApi = async (req, res) => {
  try {
    const result = await postTrainingSurveyEmailDeliveryService.savePublicSurveyProgress(
      req.params.token,
      req,
      req.body || {}
    );
    return res.json({ status: 'success', result });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({
      status: 'error',
      message: error.message,
      assigneeContact: error.assigneeContact || null
    });
  }
};

exports.listSwagOptionsApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const options = await postTrainingSurveyService.listSwagOptionsForComposer(orgId, req.user);
    return res.json({ status: 'success', options });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.getPlannerPayload = async (req, res) => {
  try {
    const studentId = String(req.params.studentId || '').trim();
    const payload = await postTrainingSurveyPlannerService.buildComposerPayload(studentId, req.user);
    return res.json({ status: 'success', payload });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.listByStudent = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const studentId = String(req.params.studentId || '').trim();
    const surveys = await postTrainingSurveyService.listSurveysForStudent(orgId, studentId, req.user, req.ip);
    return res.json({ status: 'success', surveys, count: surveys.length });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.listStaffAssignees = async (req, res) => {
  try {
    const options = await postTrainingSurveyPlannerService.listStaffAssigneeOptions(req.user);
    return res.json({ status: 'success', options });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.markReadApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const readAll = await postTrainingSurveyService.userHasReadAll(req.user, req.ip);
    const survey = await postTrainingSurveyService.markSurveyAsRead(id, orgId, req.user, req.ip);
    const capabilities = postTrainingSurveyService.resolveSurveyListCapabilities(survey, req.user, readAll);
    return res.json({
      status: 'success',
      survey: postTrainingSurveyService.decorateListRow(survey, capabilities, req.user)
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.markSwagSentApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const survey = await postTrainingSurveyService.markSurveyAsSwagSent(id, orgId, req.user, req.ip);
    return res.json({ status: 'success', survey });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ status: 'error', message: error.message });
  }
};

exports.printSurvey = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const printContext = await postTrainingSurveyService.buildSurveyPrintContext(
      id,
      orgId,
      req.user,
      req.ip,
      { mode: 'survey' }
    );
    return res.render('school/survey/postTrainingSurveyPrint', {
      title: 'Post Training Survey — Print',
      user: req.user,
      printContext,
      layout: false
    });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).render('error', { title: 'Error', message: error.message, user: req.user });
  }
};

exports.printSurveyAddress = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const printContext = await postTrainingSurveyService.buildSurveyPrintContext(
      id,
      orgId,
      req.user,
      req.ip,
      { mode: 'address' }
    );
    return res.render('school/survey/postTrainingSurveyPrintAddress', {
      title: 'SWAG delivery address — Print',
      user: req.user,
      printContext,
      layout: false
    });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).render('error', { title: 'Error', message: error.message, user: req.user });
  }
};

exports.listEmailTemplatesApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const templates = await postTrainingSurveyEmailTemplateService.listTemplatesForOrg(orgId, req.user);
    return res.json({ status: 'success', templates });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.getPostTrainingSurveyEmailSettingsApi = async (req, res) => {
  try {
    await assertSurveySectionAdmin(req.user, req.ip);
    const orgId = getActiveOrgIdOrThrow(req.user);
    const policy = await postTrainingSurveyAccessPolicyService.getPolicyForOrg(orgId);
    return res.json({
      status: 'success',
      policy,
      fields: postTrainingSurveyAccessPolicyService.getFieldCatalog()
    });
  } catch (error) {
    const status = Number(error?.statusCode) || 500;
    return res.status(status).json({ status: 'error', message: error.message });
  }
};

exports.savePostTrainingSurveyEmailSettingsApi = async (req, res) => {
  try {
    await assertSurveySectionAdmin(req.user, req.ip);
    const orgId = getActiveOrgIdOrThrow(req.user);
    const policy = await postTrainingSurveyAccessPolicyService.savePolicyForOrg(
      orgId,
      req.body || {},
      req.user?.id || req.user?.userId || 'system'
    );
    return res.json({
      status: 'success',
      message: 'Post Training Survey email settings were updated.',
      policy
    });
  } catch (error) {
    const status = Number(error?.statusCode) || 400;
    return res.status(status).json({ status: 'error', message: error.message });
  }
};

exports.getEmailTemplateApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const templateId = String(req.params.templateId || '').trim();
    const template = await postTrainingSurveyEmailTemplateService.getTemplateById(templateId, orgId, req.user);
    return res.json({ status: 'success', template });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.createEmailTemplateApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const template = await postTrainingSurveyEmailTemplateService.createTemplate(orgId, req.body || {}, req.user);
    return res.json({ status: 'success', template });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.updateEmailTemplateApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const templateId = String(req.params.templateId || '').trim();
    const template = await postTrainingSurveyEmailTemplateService.updateTemplate(
      templateId,
      orgId,
      req.body || {},
      req.user
    );
    return res.json({ status: 'success', template });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.deleteEmailTemplateApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const templateId = String(req.params.templateId || '').trim();
    await postTrainingSurveyEmailTemplateService.deleteTemplate(templateId, orgId, req.user);
    return res.json({ status: 'success', message: 'Email template deleted.' });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.previewEmailTemplateApi = async (req, res) => {
  try {
    const preview = postTrainingSurveyEmailTemplateService.buildTemplatePreview(req.user, req.body || {});
    return res.json({ status: 'success', preview });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.evaluateCanCreateSurvey = canCreateSurvey;
exports.evaluateCanManageEmailTemplates = canManageEmailTemplates;

exports.showAssistedResponse = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const mode = postTrainingSurveyAssistedResponseService.normalizeMode(req.query?.mode);
    const focusQuestions = text(req.query?.step).toLowerCase() === 'questions';
    const responseContext = await postTrainingSurveyAssistedResponseService.getAssistedResponseContext(
      id,
      orgId,
      req.user,
      { mode, ipAddress: req.ip, focusQuestions }
    );
    if (responseContext.pendingSwag && !focusQuestions && mode !== postTrainingSurveyAssistedResponseService.MODES.ADMIN_EDIT) {
      return res.redirect(postTrainingSurveyAssistedResponseService.assistedResponseSwagUrl(id, mode));
    }
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    return renderStudentSurvey(req, res, responseContext, { assistedSurveyId: id });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).render('error', { title: 'Survey unavailable', message: error.message, user: req.user });
  }
};

exports.showAssistedSwag = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const mode = postTrainingSurveyAssistedResponseService.normalizeMode(req.query?.mode);
    const swag = await postTrainingSurveyAssistedResponseService.getAssistedSwagContext(
      id,
      orgId,
      req.user,
      { mode, ipAddress: req.ip }
    );
    const collectMode = postTrainingSurveyAssistedResponseService.MODES.COLLECT;
    if (!swag) {
      return res.redirect(postTrainingSurveyAssistedResponseService.assistedResponseUrl(id, collectMode));
    }
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    if (!swag.items.length) {
      const context = await postTrainingSurveyAssistedResponseService.getAssistedResponseContext(
        id, orgId, req.user, { mode: collectMode, ipAddress: req.ip }
      );
      return renderStudentSurvey(req, res, context, { assistedSurveyId: id });
    }
    return renderStudentSurvey(
      req,
      res,
      {
        completed: true,
        verified: true,
        authenticationRequired: false,
        expired: false,
        overallMark: swag.overallMark,
        assistedMode: mode,
        assistedSwagDraft: swag.assistedSwagDraft || null,
        publicSwagDraft: swag.publicSwagDraft || swag.assistedSwagDraft || null,
        swagMeetsMinimum: swag.swagMeetsMinimum !== false,
        minimumSwagAverageMark: swag.minimumSwagAverageMark ?? null,
        isStaffAssisted: true
      },
      { swagItems: swag.items, assistedSurveyId: id }
    );
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).render('error', { title: 'Survey unavailable', message: error.message, user: req.user });
  }
};

exports.completeAssistedResponseApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const mode = postTrainingSurveyAssistedResponseService.normalizeMode(req.body?.mode || req.query?.mode);
    const result = await postTrainingSurveyAssistedResponseService.completeAssistedResponse(
      id,
      orgId,
      req.user,
      req.body || {},
      { mode, ipAddress: req.ip }
    );
    return res.json({ status: 'success', result });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message });
  }
};

exports.saveAssistedSwagDraftApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const mode = postTrainingSurveyAssistedResponseService.normalizeMode(req.body?.mode || req.query?.mode);
    const result = await postTrainingSurveyAssistedResponseService.saveAssistedSwagDraft(
      id,
      orgId,
      req.user,
      req.body || {},
      { mode, ipAddress: req.ip }
    );
    return res.json({ status: 'success', result });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message });
  }
};

exports.saveAssistedProgressApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const mode = postTrainingSurveyAssistedResponseService.normalizeMode(req.body?.mode || req.query?.mode);
    const result = await postTrainingSurveyAssistedResponseService.saveAssistedProgress(
      id,
      orgId,
      req.user,
      req.body || {},
      { mode, ipAddress: req.ip }
    );
    return res.json({ status: 'success', result });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message });
  }
};

exports.submitAssistedSwagApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const mode = postTrainingSurveyAssistedResponseService.normalizeMode(req.body?.mode || req.query?.mode);
    const result = await postTrainingSurveyAssistedResponseService.submitAssistedSwag(
      id,
      orgId,
      req.user,
      req.body || {},
      { mode, ipAddress: req.ip }
    );
    return res.json({ status: 'success', result });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message });
  }
};
