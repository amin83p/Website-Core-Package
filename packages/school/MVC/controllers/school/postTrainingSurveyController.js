'use strict';

const postTrainingSurveyService = require('../../services/school/postTrainingSurveyService');
const postTrainingSurveyPlannerService = require('../../services/school/postTrainingSurveyPlannerService');
const postTrainingSurveyEmailTemplateService = require('../../services/school/postTrainingSurveyEmailTemplateService');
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
    }
    return res.render('school/survey/postTrainingSurveyDetail', {
      title: 'Post Training Survey',
      survey: postTrainingSurveyService.decorateListRow(survey, capabilities, req.user),
      user: req.user,
      includeModal: true,
      includeModal_Table: true,
      actionStateId: req.actionStateId,
      canCreateSurvey: await canCreateSurvey(req.user, req.ip),
      viewerUrl: postTrainingSurveyService.buildViewerUrl(survey)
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
    return res.json({
      status: 'success',
      survey: postTrainingSurveyService.decorateListRow(created, null, req.user)
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.updateSurveyApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const mode = postTrainingSurveyService.resolveSaveMode(req.body || {});
    const updated = await postTrainingSurveyService.updateSurvey(id, orgId, req.body || {}, req.user, { mode });
    return res.json({
      status: 'success',
      survey: postTrainingSurveyService.decorateListRow(updated, null, req.user)
    });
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