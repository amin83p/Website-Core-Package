'use strict';

const postTrainingSurveyService = require('../../services/school/postTrainingSurveyService');
const postTrainingSurveyPlannerService = require('../../services/school/postTrainingSurveyPlannerService');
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

exports.listSurveys = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const canCreate = await canCreateSurvey(req.user, req.ip);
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
      includeModal: true,
      includeModal_Table: true,
      actionStateId: req.actionStateId,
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
    survey = await postTrainingSurveyService.markReadIfAssignee(id, orgId, req.user);
    return res.render('school/survey/postTrainingSurveyDetail', {
      title: 'Post Training Survey',
      survey: postTrainingSurveyService.decorateListRow(survey),
      user: req.user,
      includeModal: true,
      schoolSectionDashboardHref: engagementDashboardHref(),
      schoolEngagementDashboardHref: engagementDashboardHref(),
      viewerUrl: postTrainingSurveyService.buildViewerUrl(survey)
    });
  } catch (error) {
    return res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
};

exports.createSurveyApi = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const created = await postTrainingSurveyService.createSurvey(orgId, req.body || {}, req.user);
    return res.json({
      status: 'success',
      survey: postTrainingSurveyService.decorateListRow(created)
    });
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
    const survey = await postTrainingSurveyService.markReadIfAssignee(id, orgId, req.user);
    return res.json({
      status: 'success',
      survey: postTrainingSurveyService.decorateListRow(survey)
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.evaluateCanCreateSurvey = canCreateSurvey;