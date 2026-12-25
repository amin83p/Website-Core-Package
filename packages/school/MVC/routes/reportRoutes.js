const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/school/reportController');
const semiMonthlyCtrl = require('../controllers/school/semiMonthlyReportController');
const overallCtrl = require('../controllers/school/overallReportController');
const overallMgmtCtrl = require('../controllers/school/overallReportManagementController');
const { requireCoreModule } = require('../services/school/schoolCoreContracts');
const upload = requireCoreModule('MVC/middleware/upload');
const { requireAuth } = requireCoreModule('MVC/middleware/authMiddleware');
const { requireAccess } = requireCoreModule('MVC/middleware/accessMiddleware');
const { trackActionState } = requireCoreModule('MVC/middleware/actionStateMiddleware');
const accessService = requireCoreModule('MVC/services/security/index');
const adminAuthorityService = requireCoreModule('MVC/services/adminAuthorityService');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const reportIntegrityService = require('../services/school/reportIntegrityService');
const reportInstanceUpdateScopeService = require('../services/school/reportInstanceUpdateScopeService');
const { attachReportSectionNavLocals } = require('../services/school/reportSectionNavLocals');
const { SECTIONS, OPERATIONS } = require('./schoolRouteDependencies');
const REPORT_NAV_SECTION = SECTIONS.SCHOOL_REPORTS;
const REPORT_TEMPLATE_SECTION = SECTIONS.SCHOOL_REPORTS_TEMPLATE;
const REPORT_ASSIGNMENT_SECTION = SECTIONS.SCHOOL_REPORTS_ASSIGNMENT;
const REPORT_INSTANCE_SECTION = SECTIONS.SCHOOL_REPORTS_INSTANCES;
const OVERALL_REPORT_TEMPLATE_SECTION = SECTIONS.SCHOOL_REPORTS_OVERALL_TEMPLATE;
const OVERALL_REPORT_INSTANCE_SECTION = SECTIONS.SCHOOL_REPORTS_OVERALL_INSTANCES;
const OVERALL_REPORT_MANAGEMENT_SECTION = SECTIONS.SCHOOL_REPORTS_OVERALL_MANAGEMENT;
const SEMI_MONTHLY_REPORT_SECTION = SECTIONS.SCHOOL_SEMI_MONTHLY_REPORT;
const reportAssignmentMutationActionState = {
  requireToken: true,
  allowOperationTokenFallback: true,
  allowInactiveTokenFallback: true
};
const reportTemplateCreateActionState = {
  requireToken: true,
  allowOperationTokenFallback: true
};
const overallTemplateMutationActionState = {
  requireToken: true,
  allowOperationTokenFallback: true,
  allowInactiveTokenFallback: true
};
const reportAssignmentBulkActionState = {
  requireToken: false,
  keepActive: true
};

router.use(requireAuth);

router.use((req, res, next) => {
  attachReportSectionNavLocals(res);
  next();
});

function sendReportInstanceAccessRequired(req, res, reason) {
  const payload = {
    status: 'access_required',
    message: 'You do not have access to this area yet. If you need it for your work, please contact your administrator or support team to request access.',
    reason: reason || 'Report instance access is required.',
    accessRequest: {
      sectionId: REPORT_INSTANCE_SECTION,
      operationId: OPERATIONS.UPDATE,
      path: req.originalUrl || req.url || ''
    }
  };
  if (req.headers['x-ajax-request'] || req.xhr || req.headers.accept?.includes('json')) {
    return res.status(403).json(payload);
  }
  return res.status(403).render('error', {
    title: 'Access Needed',
    statusCode: 403,
    message: payload.message,
    user: req.user,
    accessRequest: payload.accessRequest
  });
}

function attachAccessEvaluation(req, res, evaluation) {
  req.accessLimits = evaluation?.limits || {};
  req.adminContext = evaluation?.adminContext || req.adminContext || null;
  res.locals.adminContext = req.adminContext;
  req.accessScope = evaluation?.scopeId || req.accessScope || '';
}

async function requireReportInstanceStartAccess(req, res, next) {
  try {
    if (!req.user) return res.status(401).json({ status: 'error', message: 'Authentication required before access check.' });
    if (adminAuthorityService.isSuperAdmin(req.user) || req.adminContext?.isSuperAdmin) {
      req.accessLimits = {};
      return next();
    }

    const createEvaluation = await accessService.evaluateAccess({
      user: req.user,
      sectionId: REPORT_INSTANCE_SECTION,
      operationId: OPERATIONS.CREATE,
      ipAddress: req.ip
    });
    if (createEvaluation?.allowed) {
      attachAccessEvaluation(req, res, createEvaluation);
      return next();
    }

    const updateEvaluation = await accessService.evaluateAccess({
      user: req.user,
      sectionId: REPORT_INSTANCE_SECTION,
      operationId: OPERATIONS.UPDATE,
      ipAddress: req.ip
    });
    const assignmentRowId = String(req.query.rowId || req.query.assignmentRowId || '').trim();
    const requestedTeacherId = String(req.query.teacherId || req.user?.personId || '').trim();
    const canStartAsAssignee = updateEvaluation?.allowed
      ? await reportIntegrityService.canViewerStartAssignmentReport({
        assignmentId: req.params.assignmentId,
        assignmentRowId,
        reqUser: req.user,
        requestedTeacherId
      })
      : false;

    if (canStartAsAssignee) {
      attachAccessEvaluation(req, res, updateEvaluation);
      req.reportInstanceParticipantAccess = true;
      return next();
    }

    return sendReportInstanceAccessRequired(
      req,
      res,
      createEvaluation?.reason || updateEvaluation?.reason || 'Report instance access is required.'
    );
  } catch (error) {
    return sendReportInstanceAccessRequired(req, res, error?.message || 'Report instance access is required.');
  }
}

async function requireReportInstanceEditorAccess(req, res, next) {
  try {
    if (!req.user) return res.status(401).json({ status: 'error', message: 'Authentication required before access check.' });
    if (adminAuthorityService.isSuperAdmin(req.user) || req.adminContext?.isSuperAdmin) {
      req.accessLimits = {};
      req.adminContext = req.adminContext || adminAuthorityService.resolveAdminAuthority({
        user: req.user,
        sectionId: REPORT_INSTANCE_SECTION,
        operationId: OPERATIONS.UPDATE
      });
      res.locals.adminContext = req.adminContext;
      req.accessScope = req.accessScope || '';
      return next();
    }

    const updateEvaluation = await accessService.evaluateAccess({
      user: req.user,
      sectionId: REPORT_INSTANCE_SECTION,
      operationId: OPERATIONS.UPDATE,
      ipAddress: req.ip
    });
    if (updateEvaluation?.allowed) {
      const updateScopeId = String(updateEvaluation?.scopeId || '').trim();
      let instanceForUpdate = null;
      try {
        instanceForUpdate = await reportIntegrityService.getAccessibleInstanceOrThrow(
          req.params.id,
          req.user
        );
      } catch (loadError) {
        return sendReportInstanceAccessRequired(req, res, loadError?.message || 'Report instance access is required.');
      }
      const visibleForUpdate = await reportInstanceUpdateScopeService.isReportInstanceVisibleForUpdate(
        instanceForUpdate,
        req.user,
        updateScopeId
      );
      if (!visibleForUpdate) {
        return sendReportInstanceAccessRequired(
          req,
          res,
          'Only the assigned teacher/student or a report instance editor can edit this report instance.'
        );
      }
      attachAccessEvaluation(req, res, updateEvaluation);
      return next();
    }

    const createEvaluation = await accessService.evaluateAccess({
      user: req.user,
      sectionId: REPORT_INSTANCE_SECTION,
      operationId: OPERATIONS.CREATE,
      ipAddress: req.ip
    });
    if (!createEvaluation?.allowed) {
      return sendReportInstanceAccessRequired(req, res, updateEvaluation?.reason || createEvaluation?.reason);
    }

    const instance = await reportIntegrityService.getAccessibleInstanceOrThrow(req.params.id, req.user);
    const isParticipant = await reportInstanceUpdateScopeService.isViewerAssignedReportInstanceParticipant(
      instance,
      req.user
    );
    if (!isParticipant) {
      return sendReportInstanceAccessRequired(req, res, 'Only the assigned teacher/student or a report instance editor can edit this report instance.');
    }

    attachAccessEvaluation(req, res, createEvaluation);
    req.reportInstanceParticipantAccess = true;
    return next();
  } catch (error) {
    return sendReportInstanceAccessRequired(req, res, error?.message || 'Report instance access is required.');
  }
}

async function requireReportMatrixEditorAccess(req, res, next) {
  try {
    if (!req.user) return res.status(401).json({ status: 'error', message: 'Authentication required before access check.' });
    if (adminAuthorityService.isSuperAdmin(req.user) || req.adminContext?.isSuperAdmin) {
      req.accessLimits = {};
      req.adminContext = req.adminContext || adminAuthorityService.resolveAdminAuthority({
        user: req.user,
        sectionId: REPORT_INSTANCE_SECTION,
        operationId: OPERATIONS.UPDATE
      });
      res.locals.adminContext = req.adminContext;
      return next();
    }

    const updateEvaluation = await accessService.evaluateAccess({
      user: req.user,
      sectionId: REPORT_INSTANCE_SECTION,
      operationId: OPERATIONS.UPDATE,
      ipAddress: req.ip
    });
    if (updateEvaluation?.allowed) {
      attachAccessEvaluation(req, res, updateEvaluation);
      return next();
    }

    const createEvaluation = await accessService.evaluateAccess({
      user: req.user,
      sectionId: REPORT_INSTANCE_SECTION,
      operationId: OPERATIONS.CREATE,
      ipAddress: req.ip
    });
    if (!createEvaluation?.allowed) {
      return sendReportInstanceAccessRequired(req, res, updateEvaluation?.reason || createEvaluation?.reason);
    }

    const input = req.method === 'GET' ? (req.query || {}) : (req.body || {});
    const resolved = await reportIntegrityService.resolveStartInstanceContext({
      includeSavedMatrixTargets: true,
      assignmentId: req.params.assignmentId,
      assignmentRowId: input.assignmentRowId || input.rowId || '',
      reqUser: req.user,
      requestedTeacherId: input.teacherId || '',
      fallbackTeacherId: req.user?.personId || req.user?.id || '',
      requestedStudentId: input.studentId || ''
    });
    const viewerPersonId = toPublicId(req.user?.personId || req.user?.id || '');
    if (!viewerPersonId || !idsEqual(resolved.teacherId, viewerPersonId)) {
      return sendReportInstanceAccessRequired(req, res, 'Only the assigned teacher or a report instance editor can use this report matrix.');
    }

    attachAccessEvaluation(req, res, createEvaluation);
    req.reportInstanceParticipantAccess = true;
    return next();
  } catch (error) {
    return sendReportInstanceAccessRequired(req, res, error?.message || 'Report matrix access is required.');
  }
}

router.get('/',
  requireAccess(REPORT_NAV_SECTION, OPERATIONS.READ_ALL),
  trackActionState(REPORT_NAV_SECTION, OPERATIONS.READ_ALL),
  ctrl.showHome);

router.use('/conduct-matrix', (req, res) => {
  const suffix = req.url && req.url !== '/' ? req.url : '';
  res.redirect(301, `/school/conduct-matrix${suffix}`);
});

router.get('/semi-monthly',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.showSemiMonthlyReportPage);

router.get('/semi-monthly/api/data',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.getSemiMonthlyReportData);

router.post('/semi-monthly/api/data-async',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.startSemiMonthlyReportDataJob);

router.get('/semi-monthly/api/report-jobs/:jobId',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.getSemiMonthlyReportJob);

router.get('/semi-monthly/api/funder-students',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.getFunderStudentSelection);

router.get('/semi-monthly/api/review-assignments',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.getReviewAssignments);

router.post('/semi-monthly/api/review-assignments/lock',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.lockReviewAssignmentRow);

router.post('/semi-monthly/api/review-assignments/unlock',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.unlockReviewAssignmentRow);

router.get('/semi-monthly/api/review-instance-book/field-preferences',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.getReviewInstanceBookFieldPreferences);

router.put('/semi-monthly/api/review-instance-book/field-preferences',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  semiMonthlyCtrl.saveReviewInstanceBookFieldPreferences);

router.post('/semi-monthly/api/review-instance-book/save',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, {
    requireToken: true,
    keepActive: true
  }),
  semiMonthlyCtrl.saveReviewInstanceBookPage);

router.get('/semi-monthly/api/review-instance-book',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.getReviewInstanceBookIndex);

router.get('/semi-monthly/api/review-instance-book/pages/:instanceId',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.getReviewInstanceBookPage);

router.get('/semi-monthly/api/review-instance-book/pages/:instanceId/previous',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.getReviewInstanceBookPrevious);

router.get('/semi-monthly/api/review-instance-book/previous',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.getReviewInstanceBookPrevious);

router.get('/semi-monthly/api/report-plan',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.getExportPlan);

router.post('/semi-monthly/api/export',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.exportSelections);

router.post('/semi-monthly/api/low-mark-review/start',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.startLowMarkReviewJob);

router.get('/semi-monthly/api/low-mark-review-jobs/:jobId',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.getLowMarkReviewJob);

router.post('/semi-monthly/api/low-mark-review-jobs/:jobId/cancel',
  requireAccess(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ),
  trackActionState(SEMI_MONTHLY_REPORT_SECTION, OPERATIONS.READ, { keepActive: true }),
  semiMonthlyCtrl.cancelLowMarkReviewJob);

// Template Designer
router.get('/templates',
  requireAccess(REPORT_TEMPLATE_SECTION, OPERATIONS.READ_ALL),
  trackActionState(REPORT_TEMPLATE_SECTION, OPERATIONS.READ_ALL),
  ctrl.listTemplates);

router.get('/templates/new',
  requireAccess(REPORT_TEMPLATE_SECTION, OPERATIONS.CREATE),
  trackActionState(REPORT_TEMPLATE_SECTION, OPERATIONS.CREATE),
  ctrl.showTemplateForm);

router.post('/templates/new',
  requireAccess(REPORT_TEMPLATE_SECTION, OPERATIONS.CREATE),
  upload('school-reports').any(),
  trackActionState(REPORT_TEMPLATE_SECTION, OPERATIONS.CREATE, reportTemplateCreateActionState),
  ctrl.saveTemplate);
router.get('/templates/copy/:id',
  requireAccess(REPORT_TEMPLATE_SECTION, OPERATIONS.CREATE),
  trackActionState(REPORT_TEMPLATE_SECTION, OPERATIONS.CREATE),
  ctrl.showTemplateCopyForm);

router.post('/templates/snapshot-compliance',
  requireAccess(REPORT_TEMPLATE_SECTION, OPERATIONS.READ),
  upload('school-reports').any(),
  trackActionState(REPORT_TEMPLATE_SECTION, OPERATIONS.READ),
  ctrl.checkTemplateSnapshotCompliance);

async function requireReportTemplateDesignerAccess(req, res, next) {
  try {
  for (const operationId of [OPERATIONS.UPDATE, OPERATIONS.CREATE, OPERATIONS.READ]) {
      // eslint-disable-next-line no-await-in-loop
      const evaluation = await accessService.evaluateAccess({
        user: req.user,
        sectionId: REPORT_TEMPLATE_SECTION,
        operationId,
        ipAddress: req.ip
      });
      if (evaluation?.allowed) return next();
    }
    if (await adminAuthorityService.isAdminForRequestAsync(
      req.user,
      REPORT_TEMPLATE_SECTION,
      OPERATIONS.READ_ALL,
      { ipAddress: req.ip }
    )) {
      return next();
    }
    return res.status(403).json({ status: 'error', message: 'Template designer access required.' });
  } catch (error) {
    return next(error);
  }
}

router.get('/templates/ai-service-definitions/:serviceKey',
  requireReportTemplateDesignerAccess,
  trackActionState(REPORT_TEMPLATE_SECTION, OPERATIONS.READ),
  ctrl.getTemplateAiServiceDefinition);

router.get('/templates/:id/pdf-fields',
  requireAccess(REPORT_TEMPLATE_SECTION, OPERATIONS.READ),
  trackActionState(REPORT_TEMPLATE_SECTION, OPERATIONS.READ),
  ctrl.inspectTemplatePdfFields);

router.post('/templates/:id/snapshot-compliance',
  requireAccess(REPORT_TEMPLATE_SECTION, OPERATIONS.READ),
  upload('school-reports').any(),
  trackActionState(REPORT_TEMPLATE_SECTION, OPERATIONS.READ),
  ctrl.checkTemplateSnapshotCompliance);

router.get('/templates/edit/:id',
  requireAccess(REPORT_TEMPLATE_SECTION, OPERATIONS.UPDATE),
  trackActionState(REPORT_TEMPLATE_SECTION, OPERATIONS.UPDATE),
  ctrl.showTemplateForm);

router.post('/templates/edit/:id',
  requireAccess(REPORT_TEMPLATE_SECTION, OPERATIONS.UPDATE),
  upload('school-reports').any(),
  trackActionState(REPORT_TEMPLATE_SECTION, OPERATIONS.UPDATE, reportTemplateCreateActionState),
  ctrl.saveTemplate);

router.get('/templates/delete/:id',
  requireAccess(REPORT_TEMPLATE_SECTION, OPERATIONS.DELETE),
  trackActionState(REPORT_TEMPLATE_SECTION, OPERATIONS.DELETE),
  ctrl.deleteTemplate);

router.delete('/templates/delete/:id',
  requireAccess(REPORT_TEMPLATE_SECTION, OPERATIONS.DELETE),
  trackActionState(REPORT_TEMPLATE_SECTION, OPERATIONS.DELETE, { requireToken: true }),
  ctrl.deleteTemplate);

// Overall Report Templates
router.get('/overall-templates',
  requireAccess(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.READ_ALL),
  trackActionState(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.READ_ALL),
  overallCtrl.listTemplates);

router.get('/overall-templates/source-templates',
  requireAccess(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.READ),
  trackActionState(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.READ),
  overallCtrl.sourceTemplates);

router.post('/overall-templates/ensure-source-docx/:templateId',
  requireAccess(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.UPDATE),
  trackActionState(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.UPDATE, {
    requireToken: true,
    keepActive: true,
    allowOperationTokenFallback: true
  }),
  overallCtrl.ensureSourceTemplateDocx);

router.get('/overall-templates/new',
  requireAccess(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.CREATE),
  trackActionState(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.CREATE),
  overallCtrl.showTemplateForm);

router.post('/overall-templates/new',
  requireAccess(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.CREATE),
  upload('school-reports').any(),
  trackActionState(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.CREATE, overallTemplateMutationActionState),
  overallCtrl.saveTemplate);

router.post('/overall-templates/file-compliance',
  requireAccess(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.READ),
  upload('school-reports').any(),
  trackActionState(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.READ),
  overallCtrl.checkOverallTemplateFileCompliance);

router.post('/overall-templates/copy/:id',
  requireAccess(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.CREATE),
  trackActionState(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.CREATE, overallTemplateMutationActionState),
  overallCtrl.copyTemplate);

router.get('/overall-templates/edit/:id',
  requireAccess(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.UPDATE),
  trackActionState(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.UPDATE),
  overallCtrl.showTemplateForm);

router.post('/overall-templates/edit/:id',
  requireAccess(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.UPDATE),
  upload('school-reports').any(),
  trackActionState(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.UPDATE, overallTemplateMutationActionState),
  overallCtrl.saveTemplate);

router.get('/overall-templates/:id/pdf-fields',
  requireAccess(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.READ),
  trackActionState(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.READ),
  overallCtrl.inspectTemplatePdfFields);

router.post('/overall-templates/:id/file-compliance',
  requireAccess(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.READ),
  upload('school-reports').any(),
  trackActionState(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.READ),
  overallCtrl.checkOverallTemplateFileCompliance);

router.get('/overall-templates/delete/:id',
  requireAccess(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.DELETE),
  trackActionState(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.DELETE),
  overallCtrl.deleteTemplate);

router.delete('/overall-templates/delete/:id',
  requireAccess(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.DELETE),
  trackActionState(OVERALL_REPORT_TEMPLATE_SECTION, OPERATIONS.DELETE, { requireToken: true }),
  overallCtrl.deleteTemplate);

// Snapshot-based Overall Reports
router.get('/overall-reports',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.READ_ALL),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.READ_ALL),
  overallCtrl.listOverallReports);

router.get('/overall-reports/new',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.CREATE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.CREATE),
  overallCtrl.showCreateOverallReport);

router.get('/overall-reports/new/:templateId',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.CREATE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.CREATE),
  overallCtrl.showCreateOverallReport);

router.get('/overall-reports/api/template/:id',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.CREATE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.CREATE, { keepActive: true }),
  overallCtrl.getTemplateApi);

router.post('/overall-reports/api/load-candidates',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.CREATE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.CREATE, {
    requireToken: true,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallCtrl.loadCandidatesApi);

router.post('/overall-reports/new',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.CREATE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.CREATE, { requireToken: true }),
  overallCtrl.createOverallReport);

router.post('/overall-reports/new/:templateId',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.CREATE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.CREATE, { requireToken: true }),
  overallCtrl.createOverallReport);

router.get('/overall-reports/edit/:id',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  overallCtrl.showOverallReportEditor);

router.post('/overall-reports/edit/:id',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, { requireToken: true }),
  overallCtrl.saveOverallReport);

router.post('/overall-reports/:id/save',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, {
    requireToken: true,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallCtrl.saveOverallWorkspace);

router.get('/overall-reports/:id/student/:studentId/preview',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, { keepActive: true }),
  overallCtrl.studentPreview);

router.post('/overall-reports/:id/student/:studentId/preview',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, {
    requireToken: true,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallCtrl.studentPreview);

router.post('/overall-reports/:id/student/:studentId/generate',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT, {
    requireToken: true,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallCtrl.generateStudentDocx);

router.post('/overall-reports/:id/student/:studentId/generate-pdf',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT, {
    requireToken: true,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallCtrl.generateStudentPdf);

router.post('/overall-reports/:id/export-zip',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT, {
    requireToken: true,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallCtrl.exportZip);

router.post('/overall-reports/:id/export-pdf-zip',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT, {
    requireToken: true,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallCtrl.exportPdfZip);

router.get('/overall-reports/:id/source-update-preview',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, { keepActive: true }),
  overallCtrl.sourceUpdatePreview);

router.post('/overall-reports/:id/source-update-apply',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, {
    requireToken: true,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallCtrl.sourceUpdateApply);

router.post('/overall-reports/:id/reset-override',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, {
    requireToken: true,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallCtrl.resetDerivedOverride);

['submit', 'lock', 'reopen', 'unlock', 'archive'].forEach((action) => {
  router.post(`/overall-reports/:id/${action}`,
    requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
    trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, {
      requireToken: true,
      keepActive: true,
      allowOperationTokenFallback: true,
      allowInactiveTokenFallback: true
    }),
    (req, res, next) => {
      req.params.action = action;
      return overallCtrl.lifecycle(req, res, next);
    });
});

router.get('/overall-reports/:id/export-preview',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT, { keepActive: true }),
  overallCtrl.exportPreview);

router.post('/overall-reports/:id/export',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT, {
    requireToken: true,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallCtrl.exportDocx);

router.post('/overall-reports/:id/export-pdf',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT, {
    requireToken: true,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallCtrl.exportPdf);

router.get('/overall-reports/delete/:id',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.DELETE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.DELETE),
  overallCtrl.deleteOverallReport);

router.delete('/overall-reports/delete/:id',
  requireAccess(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.DELETE),
  trackActionState(OVERALL_REPORT_INSTANCE_SECTION, OPERATIONS.DELETE, { requireToken: true }),
  overallCtrl.deleteOverallReport);

// Overall Report Management
router.get('/overall-management',
  requireAccess(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.READ_ALL),
  trackActionState(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.READ_ALL),
  overallMgmtCtrl.listManagementSessions);

router.get('/overall-management/new',
  requireAccess(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.CREATE),
  overallMgmtCtrl.showNewWorkspace);

router.get('/overall-management/edit/:id',
  requireAccess(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.UPDATE),
  trackActionState(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.UPDATE),
  overallMgmtCtrl.showEditWorkspace);

router.post('/overall-management/api/load-matrix',
  requireAccess(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.READ),
  trackActionState(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.READ),
  overallMgmtCtrl.loadMatrixApi);

router.post('/overall-management/api/save',
  requireAccess(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.CREATE, {
    requireToken: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallMgmtCtrl.saveSessionApi);

router.post('/overall-management/edit/:id/add-students',
  requireAccess(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.UPDATE),
  trackActionState(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.UPDATE, {
    requireToken: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallMgmtCtrl.addStudents);

router.post('/overall-management/edit/:id/row/:studentId/create',
  requireAccess(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.CREATE, {
    requireToken: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallMgmtCtrl.createRowInstance);

router.get('/overall-management/edit/:id/row/:studentId/preview',
  requireAccess(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.READ),
  trackActionState(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.READ),
  overallMgmtCtrl.rowPreview);

router.post('/overall-management/edit/:id/row/:studentId/preview',
  requireAccess(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.UPDATE),
  trackActionState(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.UPDATE, {
    requireToken: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallMgmtCtrl.rowPreview);

router.post('/overall-management/edit/:id/row/:studentId/export-docx',
  requireAccess(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.EXPORT),
  trackActionState(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.EXPORT, {
    requireToken: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallMgmtCtrl.rowExportDocx);

router.post('/overall-management/edit/:id/row/:studentId/export-pdf',
  requireAccess(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.EXPORT),
  trackActionState(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.EXPORT, {
    requireToken: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  overallMgmtCtrl.rowExportPdf);

router.get('/overall-management/edit/:id/row/:studentId/export-payload',
  requireAccess(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.EXPORT),
  trackActionState(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.EXPORT),
  overallMgmtCtrl.rowExportPayload);

router.get('/overall-management/delete/:id',
  requireAccess(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.DELETE),
  trackActionState(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.DELETE),
  overallMgmtCtrl.deleteManagementSession);

router.delete('/overall-management/delete/:id',
  requireAccess(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.DELETE),
  trackActionState(OVERALL_REPORT_MANAGEMENT_SECTION, OPERATIONS.DELETE, { requireToken: true }),
  overallMgmtCtrl.deleteManagementSession);

// Assignments
router.get('/assignments',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.READ_ALL),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.READ_ALL),
  ctrl.listAssignments);

router.get('/assignments/semi-monthly-wizard',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  ctrl.showSemiMonthlyAssignmentWizard);
router.post('/assignments/semi-monthly-wizard/program-count',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE, reportAssignmentBulkActionState),
  ctrl.postSemiMonthlyProgramCount);
router.post('/assignments/semi-monthly-wizard/resolve-dates',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE, reportAssignmentBulkActionState),
  ctrl.postSemiMonthlyResolveDates);
router.post('/assignments/semi-monthly-wizard/preview',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE, reportAssignmentBulkActionState),
  ctrl.postSemiMonthlyPreview);
router.post('/assignments/semi-monthly-wizard/assignment-status',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE, reportAssignmentBulkActionState),
  ctrl.postSemiMonthlyAssignmentStatus);
router.post('/assignments/semi-monthly-wizard/apply',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE, reportAssignmentMutationActionState),
  ctrl.postSemiMonthlyApply);

router.get('/assignments/new',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  ctrl.showAssignmentForm);

router.post('/assignments/new',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE, reportAssignmentMutationActionState),
  ctrl.saveAssignment);

router.post('/assignments/new/verify-all-rows',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE, reportAssignmentBulkActionState),
  ctrl.verifyAssignmentRows);

router.post('/assignments/new/verify-all-rows/delete-instances',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE, reportAssignmentMutationActionState),
  ctrl.deleteVerifyAssignmentInstances);

router.post('/assignments/generate-target-rows',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE, reportAssignmentBulkActionState),
  ctrl.generateAssignmentTargetRows);

router.post('/assignments/preview-target-rows',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE, reportAssignmentBulkActionState),
  ctrl.previewAssignmentTargetRows);

router.post('/assignments/eligible-students',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE, reportAssignmentBulkActionState),
  ctrl.getAssignmentEligibleStudents);

router.post('/assignments/consolidate-ron-duplicates',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE, reportAssignmentMutationActionState),
  ctrl.consolidateRonReportAssignments);

router.post('/assignments/suggested-report-start',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.CREATE),
  ctrl.getSuggestedReportStartDate);

router.get('/assignments/edit/:id',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE),
  ctrl.showAssignmentForm);

router.post('/assignments/edit/:id',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE, reportAssignmentMutationActionState),
  ctrl.saveAssignment);

router.post('/assignments/edit/:id/verify-all-rows',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE, reportAssignmentBulkActionState),
  ctrl.verifyAssignmentRows);

router.post('/assignments/edit/:id/verify-all-rows/delete-instances',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE, reportAssignmentMutationActionState),
  ctrl.deleteVerifyAssignmentInstances);

router.post('/assignments/edit/:id/preview-target-rows',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE, reportAssignmentBulkActionState),
  ctrl.previewAssignmentTargetRows);

router.post('/assignments/edit/:id/eligible-students',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE, reportAssignmentBulkActionState),
  ctrl.getAssignmentEligibleStudents);

router.post('/assignments/edit/:id/generate-target-rows',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.UPDATE, reportAssignmentBulkActionState),
  ctrl.generateAssignmentTargetRows);

router.get('/assignments/delete/:id',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.DELETE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.DELETE),
  ctrl.deleteAssignment);

router.delete('/assignments/delete/:id',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.DELETE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.DELETE, { requireToken: true }),
  ctrl.deleteAssignment);

router.get('/assignments/:id/delete-preview',
  requireAccess(REPORT_ASSIGNMENT_SECTION, OPERATIONS.DELETE),
  trackActionState(REPORT_ASSIGNMENT_SECTION, OPERATIONS.DELETE, { keepActive: true }),
  ctrl.getAssignmentDeletePreview);

// Instances
router.post('/ai-assist/prepare',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, { requireToken: false }),
  ctrl.reportAiAssistPrepare);

router.post('/ai-assist/run',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, { requireToken: false }),
  ctrl.reportAiAssistRun);

router.post('/ai-assist/history',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, { requireToken: false }),
  ctrl.reportAiAssistHistory);

router.get('/instances',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.READ_ALL),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.READ_ALL),
  ctrl.listInstances);

router.get('/person-reports',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.READ_ALL),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.READ_ALL),
  ctrl.listPersonReports);

router.get('/instances/matrix/:assignmentId',
  requireReportMatrixEditorAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  ctrl.showReportMatrix);

router.get('/instances/matrix/:assignmentId/api/data',
  requireReportMatrixEditorAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, { keepActive: true }),
  ctrl.getReportMatrixData);

router.post('/instances/matrix/:assignmentId/save-row',
  requireReportMatrixEditorAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, {
    requireToken: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  ctrl.saveReportMatrixRow);

router.post('/instances/matrix/:assignmentId/delete-instance/:instanceId',
  requireReportMatrixEditorAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, {
    requireToken: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  ctrl.deleteReportMatrixInstance);

router.post('/instances/matrix/:assignmentId/save-all',
  requireReportMatrixEditorAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, {
    requireToken: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  ctrl.saveReportMatrixRows);

router.get('/instances/matrix/:assignmentId/prefill-preview',
  requireReportMatrixEditorAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, { keepActive: true }),
  ctrl.previewReportMatrixPrefill);

router.post('/instances/matrix/:assignmentId/prefill-apply',
  requireReportMatrixEditorAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, { requireToken: true, allowOperationTokenFallback: true, allowInactiveTokenFallback: true }),
  ctrl.applyReportMatrixPrefill);

router.post('/instances/matrix/:assignmentId/reset-from-live',
  requireReportMatrixEditorAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, {
    requireToken: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  ctrl.resetReportMatrixFromLive);

router.get('/instances/matrix/:assignmentId/export-docx-preview',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  ctrl.previewReportMatrixDocxExport);

router.get('/instances/matrix/:assignmentId/export-pdf-preview',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  ctrl.previewReportMatrixPdfExport);

router.get('/instances/matrix/:assignmentId/export',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  ctrl.exportReportMatrix);

router.post('/instances/matrix/:assignmentId/export',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  ctrl.exportReportMatrix);

router.get('/instances/start/:assignmentId',
  requireReportInstanceStartAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.CREATE),
  ctrl.startInstance);

router.get('/instances/edit/:id',
  requireReportInstanceEditorAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  ctrl.showInstanceEditor);

router.get('/instances/edit-v2/:id',
  requireReportInstanceEditorAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  ctrl.showInstanceEditorV2);

router.post('/instances/edit-v2/:id/delete',
  requireReportInstanceEditorAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, {
    requireToken: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  ctrl.deleteInstanceFromV2Editor);

router.post('/instances/dismiss-slot',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.DELETE),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.DELETE, {
    requireToken: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  ctrl.dismissReportInstanceSlot);

router.post('/instances/edit/:id',
  requireReportInstanceEditorAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, {
    requireToken: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  ctrl.saveInstance);

router.get('/instances/edit/:id/prefill-preview',
  requireReportInstanceEditorAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, { keepActive: true }),
  ctrl.previewInstancePrefillRefresh);

router.post('/instances/edit/:id/prefill-apply',
  requireReportInstanceEditorAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, {
    requireToken: true,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  ctrl.applyInstancePrefillRefresh);

router.post('/instances/edit/:id/reset-from-live',
  requireReportInstanceEditorAccess,
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, {
    requireToken: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  ctrl.resetInstanceFromLive);

router.post('/instances/lock/:id',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, { requireToken: true }),
  ctrl.lockInstance);

router.post('/instances/reopen/:id',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, {
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  ctrl.reopenInstance);

router.post('/instances/unlock/:id',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.UPDATE, {
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  ctrl.unlockInstance);

router.get('/instances/delete/:id',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.DELETE),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.DELETE),
  ctrl.deleteInstance);

router.delete('/instances/delete/:id',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.DELETE),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.DELETE, { requireToken: true }),
  ctrl.deleteInstance);

router.get('/instances/export/:id/docx-preview',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  ctrl.previewInstanceDocxExport);

router.get('/instances/export/:id/pdf-preview',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  ctrl.previewInstancePdfExport);

router.get('/instances/export/:id',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  ctrl.exportInstance);

router.post('/instances/export/:id',
  requireAccess(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  trackActionState(REPORT_INSTANCE_SECTION, OPERATIONS.EXPORT),
  ctrl.exportInstance);

module.exports = router;
