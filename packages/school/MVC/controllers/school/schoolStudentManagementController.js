const reportHubStudentDirectoryService = require('../../services/school/reportHubStudentDirectoryService');
const studentReportInstancesService = require('../../services/school/studentReportInstancesService');
const studentFileTimelineController = require('./studentFileTimelineController');
const { requireCoreModule } = require('../../services/school/schoolCoreContracts');
const adminAuthorityService = requireCoreModule('MVC/services/adminAuthorityService');
const { evaluateCanCreateSurvey } = require('./postTrainingSurveyController');
const { SECTIONS, OPERATIONS } = require('../../../config/accessConstants');
const attendanceAccessService = require('../../services/school/attendanceAccessService');
const { getAttendanceAccessForRequest } = require('../../services/school/attendanceMatrixAccessService');
const dataService = require('../../services/school/schoolDataService');
const { resolveOrgTodayFromRequest } = requireCoreModule('MVC/utils/timezoneUtils');
const { getActiveOrgIdOrThrow, canCreateOrgScopedItem } = requireCoreModule('MVC/utils/orgContextUtils');
const { buildHubProgramChoicesFromPrograms } = require('../../services/school/programRegistrationChoiceUtils');
const schoolSectionSymbolService = require('../../services/school/schoolSectionSymbolService');
const enrollmentCloseReasonPolicyModel = require('../../models/school/enrollmentCloseReasonPolicyModel');
const finalStatementAnalyzeService = require('../../services/school/finalStatementAnalyzeService');
const finalStatementGenerateService = require('../../services/school/finalStatementGenerateService');

async function canEditStudentClbForUser(reqUser) {
  return Boolean(await adminAuthorityService.isAdminForRequestAsync(
    reqUser,
    SECTIONS.SCHOOL_STUDENTS,
    OPERATIONS.UPDATE,
    {
      orgId: reqUser?.activeOrgId,
      section: { id: SECTIONS.SCHOOL_STUDENTS, category: 'SCHOOL' }
    }
  ));
}

async function canExportStudentAttendanceExcelForUser(req) {
  const reportAccess = await attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip);
  const attendanceAccess = await getAttendanceAccessForRequest(req.user, req.ip);
  return Boolean(reportAccess.canExportReport || attendanceAccess.canExportExcel);
}

exports.showStudentManagementPage = async (req, res) => {
  try {
    const canEditStudentClb = await canEditStudentClbForUser(req.user);
    const canUsePostTrainingSurveys = await evaluateCanCreateSurvey(req.user, req.ip);
    const canExportStudentAttendanceExcel = await canExportStudentAttendanceExcelForUser(req);
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    const canCreateProgramRegistrations = await canCreateOrgScopedItem(req.user, { scopeLabel: 'program registrations' });
    const programs = await dataService.fetchAllData('programs', {}, req.user);
    const hubProgramChoices = buildHubProgramChoicesFromPrograms(programs, activeOrgId);
    const hubStudentsWaitSymbol = await schoolSectionSymbolService.resolveSearchWaitSymbol(req.user);
    const enrollmentCloseReasonPolicy = await enrollmentCloseReasonPolicyModel.getPolicyForOrg(activeOrgId);
    const enrollmentCloseReasons = Array.isArray(enrollmentCloseReasonPolicy?.reasons)
      ? enrollmentCloseReasonPolicy.reasons
      : [];
    const canManageEnrollmentCloseReasons = Boolean(await adminAuthorityService.isAdminForRequestAsync(
      req.user,
      SECTIONS.SCHOOL_CLASSES,
      OPERATIONS.UPDATE,
      {
        orgId: activeOrgId,
        section: { id: SECTIONS.SCHOOL_CLASSES, category: 'SCHOOL' }
      }
    ));
    const orgToday = String(resolveOrgTodayFromRequest(req) || req.user?.orgToday || '').trim();
    res.render('school/studentManagement', {
      title: 'School Student Management',
      bodyClass: 'school-student-management-page',
      mainClass: 'school-student-management-main p-0 my-0',
      schoolSectionDashboardHref: res.locals?.schoolSectionDashboardHref || '/dashboard/section-nav/SCHOOL',
      includeModal: true,
      canEditStudentClb,
      canUsePostTrainingSurveys,
      canExportStudentAttendanceExcel,
      canCreateProgramRegistrations,
      hubProgramChoices,
      hubStudentsWaitSymbol,
      enrollmentCloseReasons,
      canManageEnrollmentCloseReasons,
      actionStateId: req.actionStateId,
      orgToday,
      cycleStartDate: '',
      cycleEndDate: '',
      user: req.user
    });
  } catch (error) {
    res.status(500).render('error', {
      title: 'School Student Management',
      error,
      message: error.message,
      user: req.user
    });
  }
};

exports.searchHubStudents = async (req, res) => {
  try {
    const result = await reportHubStudentDirectoryService.searchStudents(req.query || {}, req);
    res.json({ status: 'success', ...result });
  } catch (error) {
    const statusCode = error.statusCode || 400;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to search students.'
    });
  }
};

exports.getHubStudentProfile = async (req, res) => {
  try {
    const profile = await reportHubStudentDirectoryService.buildPersonalProfile(req.params.studentId, req);
    res.json({ status: 'success', profile });
  } catch (error) {
    const statusCode = error.statusCode || 400;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to load student profile.'
    });
  }
};

exports.getHubStudentPopulationSummary = async (req, res) => {
  try {
    const summary = await reportHubStudentDirectoryService.getStudentPopulationSummary(req);
    res.json({ status: 'success', summary });
  } catch (error) {
    const statusCode = error.statusCode || 400;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to load student population summary.'
    });
  }
};

exports.getHubStudentTimelineLoadOptions = studentFileTimelineController.getTimelineLoadOptions;
exports.getHubStudentTimeline = studentFileTimelineController.getTimeline;

exports.getFinalStatementEnrollments = async (req, res) => {
  try {
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    const rows = await finalStatementAnalyzeService.loadEligibleEnrollmentRows({
      reqUser: req.user,
      activeOrgId,
      studentId: req.params.studentId
    });
    res.json({ status: 'success', rows });
  } catch (error) {
    const statusCode = error.statusCode || 400;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to load Final Statement enrollments.'
    });
  }
};

exports.analyzeFinalStatement = async (req, res) => {
  try {
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    const enrollmentPeriodIds = finalStatementAnalyzeService.parseEnrollmentPeriodIds(req.body || {});
    const analysis = await finalStatementAnalyzeService.analyzeFinalStatement({
      req,
      activeOrgId,
      studentId: req.params.studentId,
      enrollmentPeriodIds,
      includeDocxPayload: false
    });
    res.json({ status: 'success', analysis });
  } catch (error) {
    const statusCode = error.statusCode || 400;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to analyze Final Statement selections.'
    });
  }
};

exports.generateFinalStatement = async (req, res) => {
  try {
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    const enrollmentPeriodIds = finalStatementAnalyzeService.parseEnrollmentPeriodIds(req.body || {});
    const generated = await finalStatementGenerateService.generateFinalStatementDocx({
      req,
      activeOrgId,
      studentId: req.params.studentId,
      enrollmentPeriodIds
    });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${generated.fileName}"`);
    res.send(generated.buffer);
  } catch (error) {
    const statusCode = error.statusCode || 400;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to generate Final Statement.'
    });
  }
};

exports.getHubStudentReportInstances = async (req, res) => {
  try {
    const profile = await reportHubStudentDirectoryService.buildPersonalProfile(req.params.studentId, req);
    const personId = String(profile?.personId || '').trim();
    const payload = await studentReportInstancesService.listStudentReportInstancesForForm({
      reqUser: req.user,
      personId
    });
    res.json({
      status: 'success',
      studentId: profile?.id || req.params.studentId,
      personId,
      rows: payload.rows || [],
      accessNote: payload.accessNote || '',
      fullListUrl: payload.fullListUrl || studentReportInstancesService.buildPersonReportsFullListUrl(personId)
    });
  } catch (error) {
    const statusCode = error.statusCode || 400;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to load report instances.'
    });
  }
};