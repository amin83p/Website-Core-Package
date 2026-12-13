const reportHubService = require('../../services/school/schoolReportHubService');
const taskService = require('../../services/school/taskService');
const { userCanOpenAttendanceMatrix } = require('../../services/school/attendanceMatrixAccessService');

exports.showReportHubPage = async (req, res) => {
  try {
    const modules = await reportHubService.resolveAccessibleModules(req);
    const defaultModule = modules[0] || null;
    const canOpenAttendanceMatrix = await userCanOpenAttendanceMatrix(req.user, req.ip);

    res.render('school/reportHub', {
      title: 'Report Hub',
      bodyClass: 'school-report-hub-page',
      mainClass: 'school-report-hub-main p-0 my-0',
      includePrintManager: true,
      modules,
      defaultType: defaultModule ? defaultModule.type : '',
      canManageAllTasks: await taskService.canBrowseAllTasksAsync(req.user),
      canOpenAttendanceMatrix,
      orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || '',
      orgToday: req.orgToday || req.user?.orgToday || '',
      user: req.user
    });
  } catch (error) {
    res.status(500).render('error', {
      title: 'Report Hub',
      error,
      message: error.message,
      user: req.user
    });
  }
};

exports.listPeoplePanel = async (req, res) => {
  try {
    const type = String(req.query.type || '').trim().toLowerCase();
    const result = await reportHubService.getPeoplePanelRows(type, req.query, req);
    res.json({ status: 'success', ...result });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to load Report Hub list.'
    });
  }
};

exports.getTaskCount = async (req, res) => {
  try {
    const result = await reportHubService.getTaskSummary(req);
    res.json({ status: 'success', ...result });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to load task count.'
    });
  }
};

exports.getWorkspaceSection = async (req, res) => {
  try {
    const sectionKey = String(req.params.sectionKey || '').trim().toLowerCase();
    const result = await reportHubService.getWorkspaceSection(sectionKey, req.query, req);
    res.json({ status: 'success', ...result });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to load this Report Hub section.'
    });
  }
};

exports.getWeeklyReportsDrilldown = async (req, res) => {
  try {
    const result = await reportHubService.getWeeklyReportsDrilldown(req.query, req);
    res.json({ status: 'success', ...result });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to load weekly reports drill-down.'
    });
  }
};

exports.getWeeklyReportsEngagement = async (req, res) => {
  try {
    const result = await reportHubService.getWeeklyReportsEngagement(req.query, req);
    res.json({ status: 'success', ...result });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to load weekly reports engagement.'
    });
  }
};

exports.lockWorkspaceSessions = async (req, res) => {
  try {
    const result = await reportHubService.lockWorkspaceSessions(req.body || {}, req);
    res.json({
      status: 'success',
      message: `${result.locked} session(s) locked.${result.alreadyLocked ? ` ${result.alreadyLocked} already locked.` : ''}`,
      result
    });
  } catch (error) {
    const statusCode = error.statusCode || 400;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to lock selected sessions.'
    });
  }
};

exports.updateWorkspaceSession = async (req, res) => {
  try {
    const result = await reportHubService.updateWorkspaceSession(req.body || {}, req);
    res.json({
      status: 'success',
      message: 'Session updated.',
      result
    });
  } catch (error) {
    const statusCode = error.statusCode || 400;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to update session.'
    });
  }
};
