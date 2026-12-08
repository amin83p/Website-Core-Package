'use strict';

const postTrainingSurveyService = require('../../services/school/postTrainingSurveyService');
const postTrainingSurveyTimelineService = require('../../services/school/postTrainingSurveyTimelineService');
const postTrainingSurveyUpdateReasonPolicyModel = require('../../models/school/postTrainingSurveyUpdateReasonPolicyModel');
const postTrainingSurveyUpdateAccessService = require('../../services/school/postTrainingSurveyUpdateAccessService');
const postTrainingSurveyDeleteAccessService = require('../../services/school/postTrainingSurveyDeleteAccessService');
const postTrainingSurveyPlannerService = require('../../services/school/postTrainingSurveyPlannerService');
const postTrainingSurveyEmailTemplateService = require('../../services/school/postTrainingSurveyEmailTemplateService');
const postTrainingSurveyEmailDeliveryService = require('../../services/school/postTrainingSurveyEmailDeliveryService');
const schoolPostTrainingSurveyQuestionnaireModel = require('../../models/school/schoolPostTrainingSurveyQuestionnaireModel');
const postTrainingSurveyQuestionnaireAccessService = require('../../services/school/postTrainingSurveyQuestionnaireAccessService');
const postTrainingSurveyQuestionnaireService = require('../../services/school/postTrainingSurveyQuestionnaireService');
const { requireCoreModule } = require('../../services/school/schoolCoreContracts');
const paginate = requireCoreModule('MVC/utils/paginationHelper');
const { isAjax, buildDataServiceQuery } = requireCoreModule('MVC/utils/generalTools');
const { applyGenericFilter } = requireCoreModule('MVC/utils/queryEngine');
const settingService = requireCoreModule('MVC/services/settingService');
const { getActiveOrgIdOrThrow } = requireCoreModule('MVC/utils/orgContextUtils');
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
  const evaluation = await accessService.evaluateAccess({
    user: reqUser,
    sectionId: SCHOOL_SECTIONS.SCHOOL_STUDENT_SURVEYS,
    operationId: OPERATIONS.UPDATE,
    ipAddress
  });
  return Boolean(evaluation?.allowed);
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
    let rows = await postTrainingSurveyService.listOrgSurveys(orgId, req.user, query);
    rows = applyGenericFilter(rows, query, {
      defaultSearchFields: ['id', 'studentId', 'studentNameSnapshot', 'assigneeNameSnapshot', 'createdByNameSnapshot']
    });
    const { data, pagination } = paginate(rows, query.page, query.limit);
    if (isAjax(req)) return res.json({ status: 'success', results: data, pagination });
    return res.render('school/survey/postTrainingSurveyList', {
      title: 'Post Training Surveys',
      data,
      pagination,
      filters: req.query,
      user: req.user,
      canCreateSurvey: canCreate,
      canManageEmailTemplates: canManageTemplates,
      canManageQuestionnaire,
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

exports.showDetail = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    let survey = await postTrainingSurveyService.getSurveyById(id, orgId, req.user);
    const readAll = await postTrainingSurveyService.userHasReadAll(req.user);
    const capabilities = postTrainingSurveyService.resolveSurveyListCapabilities(survey, req.user, readAll);
    if (capabilities.canOpen) {
      survey = await postTrainingSurveyService.getSurveyForEdit(id, orgId, req.user);
    } else {
      const updateAccess = await postTrainingSurveyUpdateAccessService.evaluateSurveyUpdateAccess(req.user, survey);
      const deleteAccess = await postTrainingSurveyDeleteAccessService.evaluateSurveyDeleteAccess(req.user, survey);
      survey = postTrainingSurveyService.decorateListRow(survey, capabilities, req.user, updateAccess, deleteAccess);
    }
    const reasonPolicy = await postTrainingSurveyUpdateReasonPolicyModel.getPolicyForOrg(orgId);
    const reasonAccess = await postTrainingSurveyUpdateAccessService.evaluateSurveyUpdateAccess(req.user, survey);
    return res.render('school/survey/postTrainingSurveyDetail', {
      title: 'Post Training Survey',
      survey,
      user: req.user,
      includeModal: true,
      includeModal_Table: true,
      actionStateId: req.actionStateId,
      canCreateSurvey: await canCreateSurvey(req.user, req.ip),
      viewerUrl: postTrainingSurveyService.buildViewerUrl(survey),
      surveyUpdateReasons: Array.isArray(reasonPolicy?.reasons) ? reasonPolicy.reasons : [],
      canManageSurveyUpdateReasons: reasonAccess.canManageSurveyUpdateReasons === true,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    return res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
};

exports.createSurveyApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const mode = postTrainingSurveyService.resolveSaveMode(req.body || {});
    const created = await postTrainingSurveyService.createSurvey(orgId, req.body || {}, req.user, { mode });
    const survey = await postTrainingSurveyService.getSurveyForEdit(created.id, orgId, req.user);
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
    await postTrainingSurveyService.updateSurvey(id, orgId, req.body || {}, req.user, { mode });
    const survey = await postTrainingSurveyService.getSurveyForEdit(id, orgId, req.user);
    return res.json({ status: 'success', survey });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.deleteSurveyApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    await postTrainingSurveyService.deleteSurvey(id, orgId, req.user);
    return res.json({ status: 'success', message: 'Survey deleted.' });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.getSurveyForEditApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const survey = await postTrainingSurveyService.getSurveyForEdit(id, orgId, req.user);
    return res.json({ status: 'success', survey });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.getSurveyUpdateReasonsApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const policy = await postTrainingSurveyUpdateReasonPolicyModel.getPolicyForOrg(orgId);
    const access = await postTrainingSurveyUpdateAccessService.evaluateSurveyUpdateAccess(req.user, {});
    return res.json({
      status: 'success',
      reasons: Array.isArray(policy?.reasons) ? policy.reasons : [],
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
      { questions: Array.isArray(req.body?.questions) ? req.body.questions : [] },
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
    const access = await postTrainingSurveyUpdateAccessService.evaluateSurveyUpdateAccess(req.user, {});
    if (!access.canManageSurveyUpdateReasons) {
      const error = new Error('You do not have permission to manage survey update reasons.');
      error.statusCode = 403;
      throw error;
    }
    const raw = req.body?.reasons;
    const saved = await postTrainingSurveyUpdateReasonPolicyModel.savePolicyForOrg(
      orgId,
      { reasons: Array.isArray(raw) ? raw : [] },
      req.user?.id || req.user?._id || 'system'
    );
    return res.json({
      status: 'success',
      reasons: Array.isArray(saved?.reasons) ? saved.reasons : []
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
    const survey = await postTrainingSurveyService.addSurveyUpdate(id, orgId, req.user, req.body || {});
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
      req.user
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
      queryOpts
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
    const survey = await postTrainingSurveyService.getSurveyById(id, orgId, req.user);
    const deliveryStatus = await postTrainingSurveyEmailDeliveryService.getDeliveryStatus({
      orgId,
      surveyId: id,
      survey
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
    const preview = await postTrainingSurveyEmailDeliveryService.prepareEmail({
      surveyId: id,
      orgId,
      reqUser: req.user,
      req,
      templateId: req.body?.templateId
    });
    return res.json({ status: 'success', preview });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message, deliveryStatus: error.deliveryStatus });
  }
};

exports.sendSurveyEmailApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const result = await postTrainingSurveyEmailDeliveryService.sendPreparedEmail({
      surveyId: id,
      orgId,
      reqUser: req.user,
      req,
      draftId: req.body?.draftId,
      sendNow: req.body?.sendNow !== false,
      sendAtLocal: req.body?.sendAtLocal
    });
    return res.json({ status: 'success', result });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message, deliveryStatus: error.deliveryStatus });
  }
};

exports.showPublicSurveyResponse = async (req, res) => {
  try {
    const responseContext = await postTrainingSurveyEmailDeliveryService.getPublicResponseContext(req.params.token, req);
    return res.render('school/survey/postTrainingSurveyPublicResponse', {
      layout: false,
      title: 'Post Training Survey',
      responseContext,
      completionApiUrl: `/school/post-training-surveys/public/respond/${encodeURIComponent(req.params.token)}/complete`,
      verificationApiUrl: `/school/post-training-surveys/public/respond/${encodeURIComponent(req.params.token)}/verify`,
      csrfToken: req.session?.csrfToken || ''
    });
  } catch (error) {
    const status = error.statusCode || 404;
    return res.status(status).render('error', { title: 'Survey link unavailable', message: error.message });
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
    const surveys = await postTrainingSurveyService.listSurveysForStudent(orgId, studentId, req.user);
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
    const readAll = await postTrainingSurveyService.userHasReadAll(req.user);
    const survey = await postTrainingSurveyService.markSurveyAsRead(id, orgId, req.user);
    const capabilities = postTrainingSurveyService.resolveSurveyListCapabilities(survey, req.user, readAll);
    return res.json({
      status: 'success',
      survey: postTrainingSurveyService.decorateListRow(survey, capabilities, req.user)
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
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
