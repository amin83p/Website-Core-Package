// MVC/routes/school/classRoutes.js
const express = require('express');
const router = express.Router();
const classCtrl = require('../controllers/school/classController');
const settingsCtrl = require('../controllers/school/schoolSettingsController');
const rollingCtrl = require('../controllers/school/classRollingEnrollmentController');
const programRegistrationCtrl = require('../controllers/school/programRegistrationController');
const studentProgramPriorSubjectCtrl = require('../controllers/school/studentProgramPriorSubjectController');
const { requireCoreModule } = require('../services/school/schoolCoreContracts');
const accessService = requireCoreModule('MVC/services/security/index');
const { requireAuth } = requireCoreModule('MVC/middleware/authMiddleware');
const { requireAccess } = requireCoreModule('MVC/middleware/accessMiddleware');
const { trackActionState } = requireCoreModule('MVC/middleware/actionStateMiddleware');
const upload = requireCoreModule('MVC/middleware/upload');
const { SECTIONS, OPERATIONS } = require('./schoolRouteDependencies');
const {
  requireCaseSectionOperationAny,
  requireCaseStatusMutationAccess,
  requireStudentCaseOperation
} = require('./sessionStudentCaseRouteGuards');
const { requireBookCoveringOperationAny } = require('./bookCoveringReportRouteGuards');
const {
  requireClassSessionManagePageAccess,
  requireSessionFileUploadRouteAccess
} = require('./sessionFileUploadRouteGuards');

router.use(requireAuth);

const sessionManagerMutationActionState = {
  requireToken: true,
  keepActive: true,
  allowOperationTokenFallback: true,
  allowInactiveTokenFallback: true
};

const sessionReportAssignmentActionState = {
  requireToken: true,
  keepActive: true,
  allowOperationTokenFallback: true,
  allowInactiveTokenFallback: true,
  allowSectionTokenFallback: true
};

const sessionStudentCaseMutationActionState = {
  requireToken: true,
  keepActive: true,
  allowOperationTokenFallback: true,
  allowInactiveTokenFallback: true,
  allowSectionTokenFallback: true
};

const rollingEnrollmentMutationActionState = {
  requireToken: true,
  keepActive: true,
  allowOperationTokenFallback: true,
  allowInactiveTokenFallback: true
};

/** Final grades: teachers (gradebook), dept admins, or class admins — OR access. */
function requireAnyOfAccess(pairs) {
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return res.status(401).json({ status: 'error', message: 'Authentication required before access check.' });
      }
      let granted = null;
      for (const { sectionId, operationId } of pairs) {
        // eslint-disable-next-line no-await-in-loop
        const evaluation = await accessService.evaluateAccess({
          user: req.user,
          sectionId,
          operationId,
          ipAddress: req.ip
        });
        if (evaluation?.allowed) {
          granted = evaluation;
          req.accessGrantSectionId = sectionId;
          req.accessGrantOperationId = operationId;
          break;
        }
      }
      if (!granted) {
        const msg = 'Access Denied: You do not have permission for this final grades workflow.';
        if (req.headers['x-ajax-request'] || req.xhr || req.headers.accept?.includes('json')) {
          return res.status(403).json({ status: 'error', message: msg });
        }
        return res.status(403).render('error', {
          title: 'Access Denied',
          message: msg,
          user: req.user
        });
      }
      req.accessLimits = granted.limits || {};
      req.accessScope = granted.scopeId;
      next();
    } catch (error) {
      console.error('requireAnyOfAccess error:', error);
      return res.status(500).json({ status: 'error', message: 'Internal Security Error' });
    }
  };
}

function requireAnyClassMutationAccess() {
  const operations = [OPERATIONS.CREATE, OPERATIONS.UPDATE, OPERATIONS.READ_ALL];
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return res.status(401).json({ status: 'error', message: 'Authentication required before access check.' });
      }

      let granted = null;
      for (const operationId of operations) {
        // eslint-disable-next-line no-await-in-loop
        const evaluation = await accessService.evaluateAccess({
          user: req.user,
          sectionId: SECTIONS.SCHOOL_CLASSES,
          operationId,
          ipAddress: req.ip
        });
        if (evaluation?.allowed) {
          granted = evaluation;
          break;
        }
      }

      if (!granted) {
        if (req.headers['x-ajax-request'] || req.xhr || req.headers.accept?.includes('json')) {
          return res.status(403).json({ status: 'error', message: 'Access Denied: You do not have permission to validate class conflicts.' });
        }
        return res.status(403).render('error', {
          title: 'Access Denied',
          message: 'You do not have permission to validate class conflicts.',
          user: req.user
        });
      }

      req.accessLimits = granted.limits || {};
      req.accessScope = granted.scopeId;
      next();
    } catch (error) {
      console.error('Class conflict access middleware error:', error);
      return res.status(500).json({ status: 'error', message: 'Internal Security Error' });
    }
  };
}

// List Classes
router.get('/',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_CLASSES, OPERATIONS.READ_ALL),
  classCtrl.listClasses);

router.get('/api/template/:id',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.READ_ALL),
  classCtrl.getClassTemplate);

router.get('/new-from-template',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_CLASSES, OPERATIONS.CREATE),
  classCtrl.showCreateClassFromTemplate);

router.get('/api/create-from-template/bootstrap',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_CLASSES, OPERATIONS.CREATE, { requireToken: false, keepActive: true }),
  classCtrl.bootstrapCreateClassFromTemplate);

router.post('/api/create-from-template',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_CLASSES, OPERATIONS.CREATE, { requireToken: true }),
  classCtrl.createClassFromTemplate);

router.post('/api/preview-template-title',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_CLASSES, OPERATIONS.CREATE, { requireToken: false, keepActive: true }),
  classCtrl.previewClassTemplateTitle);

router.get('/new-wizard',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_CLASSES, OPERATIONS.CREATE),
  classCtrl.showAddWizardForm);

router.get('/edit-wizard/:id',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE),
  classCtrl.showEditWizardForm);

router.get('/storage-integrity',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE, { keepActive: true }),
  classCtrl.showClassStorageIntegrityPage);

router.get('/api/storage-integrity/scan',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.READ_ALL),
  classCtrl.getClassStorageIntegrityScanApi);

router.post('/api/storage-integrity/apply',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE, { requireToken: true, keepActive: true }),
  classCtrl.postClassStorageIntegrityApplyApi);

router.get('/:id/rolling-enrollment',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, { keepActive: true }),
  rollingCtrl.showRollingEnrollmentPage);

router.get('/:id/rolling-enrollment/export.xlsx',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL),
  rollingCtrl.exportRollingEnrollmentExcel);

router.get('/:id/cycle-rollover',
  requireAccess(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE, { keepActive: true }),
  rollingCtrl.showCycleRolloverWizard);

router.get('/:id/resolve-cycle-links',
  requireAccess(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE, { keepActive: true }),
  classCtrl.showResolveCycleLinksPage);

router.get('/:id/delete-preparation',
  requireAccess(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE, { keepActive: true }),
  classCtrl.showDeletePreparationPage);

router.get('/api/:id/delete-preparation',
  requireAccess(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.READ_ALL),
  classCtrl.getDeletePreparationApi);

router.post('/api/:id/delete-preparation/enrollments/:periodId/delete',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.DELETE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.DELETE, rollingEnrollmentMutationActionState),
  rollingCtrl.removeOrRollbackClassEnrollmentPeriodFromPreparation);

router.get('/api/:id/cycle-link-blockers',
  requireAccess(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.READ_ALL),
  classCtrl.getCycleLinkBlockersApi);

router.post('/api/:id/cycle-link-blockers/unlink',
  requireAccess(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  classCtrl.unlinkCycleLinkApi);

router.post('/api/:id/cycle-link-blockers/unlink-all',
  requireAccess(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  classCtrl.unlinkAllCycleLinksApi);

router.get('/:id/final-grades',
  requireAnyOfAccess([
    { sectionId: SECTIONS.SCHOOL_GRADEBOOK, operationId: OPERATIONS.READ_ALL },
    { sectionId: SECTIONS.SCHOOL_DEPARTMENTS, operationId: OPERATIONS.READ_ALL },
    { sectionId: SECTIONS.SCHOOL_CLASSES, operationId: OPERATIONS.READ_ALL }
  ]),
  trackActionState(SECTIONS.SCHOOL_GRADEBOOK, OPERATIONS.READ_ALL),
  classCtrl.showFinalGradesPage);

router.post('/api/:id/official-final-grades',
  requireAnyOfAccess([
    { sectionId: SECTIONS.SCHOOL_GRADEBOOK, operationId: OPERATIONS.UPDATE },
    { sectionId: SECTIONS.SCHOOL_DEPARTMENTS, operationId: OPERATIONS.UPDATE },
    { sectionId: SECTIONS.SCHOOL_CLASSES, operationId: OPERATIONS.UPDATE }
  ]),
  trackActionState(SECTIONS.SCHOOL_GRADEBOOK, OPERATIONS.UPDATE, { requireToken: true }),
  classCtrl.postOfficialFinalGradesWorkflow);

router.get('/:id/enrollment-outcomes',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, { keepActive: true }),
  rollingCtrl.showEnrollmentOutcomesPage);

router.post('/api/enrollment-periods/:periodId/completion-decision',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, { requireToken: true, keepActive: true }),
  rollingCtrl.saveEnrollmentCompletionDecision);

// Add Class
router.get('/new',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_CLASSES, OPERATIONS.CREATE),
  classCtrl.showAddForm);
router.post('/new',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_CLASSES, OPERATIONS.CREATE, { requireToken: true }),
  classCtrl.addClass);

// Edit Class
router.get('/edit/:id',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE),
  classCtrl.showEditForm);
router.post('/edit/:id',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE, { requireToken: true }),
  classCtrl.editClass);

// Delete Class (Support both GET and DELETE for compatibility)
router.get('/delete/:id',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.DELETE),
  trackActionState(SECTIONS.SCHOOL_CLASSES, OPERATIONS.DELETE),
  classCtrl.deleteClass);
router.delete('/delete/:id',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.DELETE),
  trackActionState(SECTIONS.SCHOOL_CLASSES, OPERATIONS.DELETE, { requireToken: true }),
  classCtrl.deleteClass);

// --- Validation Routes ---
router.post('/api/check-conflicts',
  requireAnyClassMutationAccess(),
  classCtrl.checkConflicts);

router.post('/api/:classId/teacher-assignment-impact',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE),
  classCtrl.previewTeacherAssignmentImpact);

// --- Class Enrollment Periods & Rolling Cycle API ---
router.get('/api/enrollment-close-reasons',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL, { keepActive: true }),
  rollingCtrl.getEnrollmentCloseReasons);

router.put('/api/enrollment-close-reasons',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.saveEnrollmentCloseReasons);

router.get('/api/:classId/enrollment-periods',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL, { keepActive: true }),
  rollingCtrl.listClassEnrollmentPeriods);

router.get('/api/:classId/rolling-eligibility',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL, { keepActive: true }),
  rollingCtrl.previewRollingEnrollmentEligibility);

router.get('/api/:classId/rolling-enrollment-program-options',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL, { keepActive: true }),
  rollingCtrl.getRollingEnrollmentProgramOptions);

router.post('/api/:classId/enrollment-session-alignment',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL, { keepActive: true }),
  rollingCtrl.postEnrollmentSessionAlignment);

router.post('/api/:classId/rolling-enrollment-workspace',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL, { keepActive: true }),
  rollingCtrl.postRollingEnrollmentWorkspace);

router.post('/api/:classId/rolling-enrollment-prerequisites',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL, { keepActive: true }),
  rollingCtrl.postRollingEnrollmentPrerequisites);

router.post('/api/:classId/rolling-enrollment-conflicts',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL, { keepActive: true }),
  rollingCtrl.postRollingEnrollmentConflicts);

router.post('/api/:classId/enrollment-session-picker',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL, { keepActive: true }),
  rollingCtrl.postEnrollmentSessionPicker);

router.post('/api/:classId/rolling-enrollment/preflight',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL, { keepActive: true }),
  rollingCtrl.postRollingEnrollmentPreflight);

router.post('/api/:classId/rolling-enrollment/execute',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, {
    requireToken: false,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  rollingCtrl.postExecuteRollingEnrollment);

router.post('/api/:classId/sessions/preview-batch',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.postPreviewBatchSessions);

router.post('/api/:classId/sessions/enrollment-gap-conflict-review',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.postEnrollmentGapConflictReview);

router.post('/api/:classId/sessions/append-batch',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.postAppendBatchSessions);

router.post('/api/:classId/rolling-program-registration/preview',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  requireAccess(SECTIONS.SCHOOL_PROGRAM_REGISTRATIONS, OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.assertRollingProgramRegistrationShortcutContext,
  programRegistrationCtrl.previewBatchRegistration);

router.post('/api/:classId/rolling-program-registration/apply',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  requireAccess(SECTIONS.SCHOOL_PROGRAM_REGISTRATIONS, OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.assertRollingProgramRegistrationShortcutContext,
  programRegistrationCtrl.applyBatchRegistration);

router.post('/api/:classId/rolling-program-registration/approve/:registrationId',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  requireAccess(SECTIONS.SCHOOL_PROGRAM_REGISTRATIONS, OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.assertRollingProgramRegistrationShortcutContext,
  programRegistrationCtrl.approveRegistration);

router.post('/api/:classId/rolling-prior-subject-credits/batch',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  requireAccess(SECTIONS.SCHOOL_PRIOR_SUBJECT_CREDITS, OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.assertRollingProgramRegistrationShortcutContext,
  studentProgramPriorSubjectCtrl.createBatch);

router.post('/api/:classId/rolling-prior-subject-credits/apply-placement',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  requireAccess(SECTIONS.SCHOOL_PRIOR_SUBJECT_CREDITS, OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.assertRollingProgramRegistrationShortcutContext,
  rollingCtrl.applyRollingClbPlacementCredits);

router.post('/api/enrollment-periods/preview-create',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.previewClassEnrollmentWithTransactions);

router.post('/api/enrollment-periods/create-with-transactions',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.createClassEnrollmentWithTransactions);

router.post('/api/enrollment-periods/:periodId/draft',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.saveClassEnrollmentDraft);

router.post('/api/enrollment-periods/:periodId/approve',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.approveClassEnrollmentDraft);

router.post('/api/enrollment-periods/:periodId/approve-planning',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.approvePlanningEnrollmentPeriod);

router.post('/api/enrollment-periods/:periodId/sync-academic-ledger',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.syncAcademicLedgerForEnrollmentPeriod);

router.post('/api/enrollment-periods/:periodId/notes',
  rollingCtrl.updateEnrollmentPeriodNotes);

router.post('/api/enrollment-periods/:periodId/edit',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.editClassEnrollmentPeriod);

router.post('/api/enrollment-periods/:periodId/remove',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.DELETE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.DELETE, rollingEnrollmentMutationActionState),
  rollingCtrl.removeOrRollbackClassEnrollmentPeriod);

router.post('/api/enrollment-periods/:periodId/purge-void',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.DELETE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.DELETE, rollingEnrollmentMutationActionState),
  rollingCtrl.purgeVoidClassEnrollmentPeriod);

router.post('/api/enrollment-periods/create',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.createClassEnrollmentPeriod);

router.post('/api/enrollment-periods/:periodId/close',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.closeClassEnrollmentPeriod);

router.post('/api/enrollment-periods/:periodId/status/preview',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, {
    ...rollingEnrollmentMutationActionState,
    requireToken: false
  }),
  rollingCtrl.previewClassEnrollmentStatusTransition);

router.post('/api/enrollment-periods/:periodId/status/apply',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, {
    requireToken: true,
    keepActive: true,
    allowOperationTokenFallback: true
  }),
  rollingCtrl.applyClassEnrollmentStatusTransition);

router.post('/api/enrollment-periods/:periodId/undo-close/preview',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, {
    ...rollingEnrollmentMutationActionState,
    requireToken: false
  }),
  rollingCtrl.previewUndoCloseClassEnrollmentPeriod);

router.post('/api/enrollment-periods/:periodId/undo-close',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.undoCloseClassEnrollmentPeriod);

router.post('/api/enrollment-periods/:periodId/reopen',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.reopenClassEnrollmentPeriod);

router.post('/api/enrollment-periods/check-overlap',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.checkClassEnrollmentPeriodOverlap);

router.post('/api/enrollment-periods/evaluate-reentry',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.evaluateClassEnrollmentReentry);

router.get('/api/enrollment-periods/:periodId/session-window',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  rollingCtrl.getEnrollmentPeriodSessionWindow);

router.get('/api/enrollment-periods/:periodId/attendance-report',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.READ_ALL, { keepActive: true }),
  rollingCtrl.getEnrollmentPeriodAttendanceReport);

router.post('/api/enrollment-periods/:periodId/session-marks',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.applyEnrollmentPeriodSessionMarks);

router.post('/api/enrollment-periods/:periodId/on-hold/preview',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, {
    ...rollingEnrollmentMutationActionState,
    requireToken: false
  }),
  rollingCtrl.previewEnrollmentHoldPeriod);

router.post('/api/enrollment-periods/:periodId/on-hold/apply',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.applyEnrollmentHoldPeriod);

router.post('/api/enrollment-periods/:periodId/on-hold/:holdId/update',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.updateEnrollmentHoldPeriod);

router.post('/api/enrollment-periods/:periodId/on-hold/:holdId/revoke',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.revokeEnrollmentHoldPeriod);

router.post('/api/enrollment-periods/:periodId/extension',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.createExtensionEnrollmentPeriod);

router.get('/api/:classId/enrollment-move-target-classes',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, { keepActive: true }),
  rollingCtrl.listEnrollmentMoveTargetClasses);

router.post('/api/enrollment-periods/:periodId/move/preview',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, {
    ...rollingEnrollmentMutationActionState,
    requireToken: false
  }),
  rollingCtrl.previewEnrollmentMove);

router.post('/api/enrollment-periods/:periodId/move/apply',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.applyEnrollmentMove);

router.post('/api/:classId/class-move/candidates',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, { keepActive: true }),
  rollingCtrl.listClassMoveCandidates);

router.post('/api/:classId/class-move/preview',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, {
    ...rollingEnrollmentMutationActionState,
    requireToken: false
  }),
  rollingCtrl.previewClassMoveBatch);

router.post('/api/:classId/class-move/preview-seal',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, {
    ...rollingEnrollmentMutationActionState,
    requireToken: false
  }),
  rollingCtrl.sealClassMovePreviewBatch);

router.post('/api/:classId/class-move/apply',
  requireAccess(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.applyClassMoveBatch);

router.post('/api/:classId/cycles/close',
  requireAccess(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.closeClassCycle);

router.post('/api/:classId/cycles/create-next',
  requireAccess(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.createNextClassCycleFromTemplate);

router.post('/api/:classId/cycles/preview-rollover',
  requireAccess(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.previewCycleRollover);

router.post('/api/cycles/carry-forward',
  requireAccess(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.carryForwardClassCycleStudents);

router.post('/api/cycles/split-boundary',
  requireAccess(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_CLASS_CYCLES, OPERATIONS.UPDATE, rollingEnrollmentMutationActionState),
  rollingCtrl.splitClassEnrollmentPeriodsForCycleBoundary);

router.get('/conduct-rating-scale/settings',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.READ_ALL),
  settingsCtrl.redirectLegacyConductSettings);

router.post('/conduct-rating-scale/settings',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, {
    requireToken: true,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true,
    allowSectionTokenFallback: true
  }),
  settingsCtrl.saveConductRatingScale);

router.get('/:id/attendance-roster-order',
  requireClassSessionManagePageAccess(),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE, { keepActive: true }),
  classCtrl.showAttendanceRosterOrderEditor);

router.post('/:id/attendance-roster-order',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE, sessionManagerMutationActionState),
  classCtrl.saveAttendanceRosterOrder);

router.post('/:id/attendance-roster-order/reset',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE, sessionManagerMutationActionState),
  classCtrl.resetAttendanceRosterOrder);

// --- Session Execution Routes ---
router.get('/:id/sessions/:sessionId',
  requireClassSessionManagePageAccess(),
  // Session manager posts to session UPDATE; mint the matching token on page load.
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE),
  classCtrl.manageSession);
router.get('/:id/sessions/:sessionId/cases',
  requireCaseSectionOperationAny([OPERATIONS.READ_ALL, OPERATIONS.READ]),
  classCtrl.listSessionStudentCases);
router.get('/:id/sessions/:sessionId/teaching-outline-context',
  requireClassSessionManagePageAccess(),
  classCtrl.getSessionTeachingOutlineContext);
router.get('/:id/sessions/:sessionId/report-instances',
  requireClassSessionManagePageAccess(),
  classCtrl.listSessionReportInstances);
router.post('/:id/sessions/:sessionId/report-instances/:instanceId/delete',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE, sessionManagerMutationActionState),
  classCtrl.deleteSessionReportInstance);
router.get('/:id/sessions/:sessionId/report-gradebook-skill-coverage',
  requireClassSessionManagePageAccess(),
  classCtrl.getSessionReportGradebookSkillCoverage);
router.get('/:id/sessions/:sessionId/conduct-prefill',
  requireClassSessionManagePageAccess(),
  classCtrl.getSessionConductPrefill);
router.get('/:id/sessions/:sessionId/report-assignments/prepare',
  requireAccess(SECTIONS.SCHOOL_REPORTS_ASSIGNMENT, OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_REPORTS_ASSIGNMENT, OPERATIONS.CREATE, {
    requireToken: false,
    keepActive: true
  }),
  classCtrl.prepareSessionReportAssignment);
router.post('/:id/sessions/:sessionId/report-assignments',
  requireAccess(SECTIONS.SCHOOL_REPORTS_ASSIGNMENT, OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_REPORTS_ASSIGNMENT, OPERATIONS.CREATE, sessionReportAssignmentActionState),
  classCtrl.assignReportToSession);
router.get('/:id/sessions/:sessionId/book-covering-reports/summary',
  requireBookCoveringOperationAny([OPERATIONS.READ, OPERATIONS.READ_ALL]),
  classCtrl.getBookCoveringSummaryForSession);
router.get('/:id/sessions/:sessionId/book-covering-reports/assigned-books',
  requireBookCoveringOperationAny([OPERATIONS.READ, OPERATIONS.READ_ALL]),
  classCtrl.listSessionBookCoveringAssignedBooks);
router.get('/:id/sessions/:sessionId/book-covering-reports/assigned-books/:bookId',
  requireBookCoveringOperationAny([OPERATIONS.READ, OPERATIONS.READ_ALL]),
  classCtrl.getSessionBookCoveringAssignedBookDetail);
router.post('/:id/sessions/:sessionId/book-covering-reports/entries',
  requireBookCoveringOperationAny([OPERATIONS.CREATE, OPERATIONS.UPDATE]),
  trackActionState(SECTIONS.SCHOOL_LIBRARY_BOOK_COVERING, OPERATIONS.UPDATE, sessionReportAssignmentActionState),
  classCtrl.upsertSessionBookCoveringEntry);
router.delete('/:id/sessions/:sessionId/book-covering-reports/entries/:bookId',
  requireAccess(SECTIONS.SCHOOL_LIBRARY_BOOK_COVERING, OPERATIONS.DELETE),
  trackActionState(SECTIONS.SCHOOL_LIBRARY_BOOK_COVERING, OPERATIONS.DELETE, sessionReportAssignmentActionState),
  classCtrl.deleteSessionBookCoveringEntry);
router.post('/:id/sessions/:sessionId/book-covering-reports',
  requireAccess(SECTIONS.SCHOOL_LIBRARY_BOOK_COVERING, OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_LIBRARY_BOOK_COVERING, OPERATIONS.CREATE, sessionReportAssignmentActionState),
  classCtrl.createBookCoveringForSession);
router.delete('/:id/sessions/:sessionId/book-covering-reports/:reportId',
  requireAccess(SECTIONS.SCHOOL_LIBRARY_BOOK_COVERING, OPERATIONS.DELETE),
  trackActionState(SECTIONS.SCHOOL_LIBRARY_BOOK_COVERING, OPERATIONS.DELETE, sessionReportAssignmentActionState),
  classCtrl.deleteBookCoveringForSession);
router.post('/:id/sessions/:sessionId/files/upload',
  requireSessionFileUploadRouteAccess(),
  upload('school-class-workspace', true).single('file'),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE, sessionManagerMutationActionState),
  classCtrl.uploadSessionFile);
router.post('/:id/sessions/:sessionId/makeup',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE, {
    requireToken: false,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  classCtrl.createMakeupSession);
router.delete('/:id/sessions/:sessionId/makeup/:makeupSessionId',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.DELETE),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.DELETE, {
    requireToken: false,
    keepActive: true
  }),
  classCtrl.deleteLinkedMakeupSession);
router.post('/:id/sessions/:sessionId/merge/preview',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE, {
    requireToken: false,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  classCtrl.previewSessionMerge);
router.get('/:id/sessions/:sessionId/merge/eligible-teachers',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE, {
    requireToken: false,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  classCtrl.listMergeEligibleTeachers);
router.post('/:id/sessions/:sessionId/merge',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE, {
    requireToken: false,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  classCtrl.executeSessionMerge);
router.post('/:id/sessions/:sessionId/merge/unmerge',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE, {
    requireToken: false,
    keepActive: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  classCtrl.unmergeSession);
router.post('/:id/sessions/:sessionId/cases',
  requireStudentCaseOperation(OPERATIONS.CREATE),
  trackActionState(SECTIONS.SCHOOL_SESSION_STUDENT_CASES, OPERATIONS.CREATE, sessionStudentCaseMutationActionState),
  classCtrl.saveSessionStudentCase);
router.post('/:id/sessions/:sessionId/cases/:caseId',
  requireStudentCaseOperation(OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SESSION_STUDENT_CASES, OPERATIONS.UPDATE, sessionStudentCaseMutationActionState),
  classCtrl.saveSessionStudentCase);
router.post('/:id/sessions/:sessionId/cases/:caseId/status',
  requireCaseStatusMutationAccess,
  trackActionState(SECTIONS.SCHOOL_SESSION_STUDENT_CASES, OPERATIONS.UPDATE, sessionStudentCaseMutationActionState),
  classCtrl.updateSessionStudentCaseStatus);
router.delete('/:id/sessions/:sessionId/cases/:caseId',
  requireStudentCaseOperation(OPERATIONS.DELETE),
  trackActionState(SECTIONS.SCHOOL_SESSION_STUDENT_CASES, OPERATIONS.DELETE, sessionStudentCaseMutationActionState),
  classCtrl.deleteSessionStudentCase);
router.get('/:id/sessions/:sessionId/delete-preview',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.DELETE),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.DELETE, { requireToken: false, keepActive: true }),
  classCtrl.previewClassSessionDelete);
router.delete('/:id/sessions/:sessionId',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.DELETE),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.DELETE, { requireToken: true, keepActive: true }),
  classCtrl.deleteClassSession);
router.get('/:id/sessions/:sessionId/gradebooks/makeup-sources',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE),
  classCtrl.getGradebookMakeupSources);
router.get('/:id/sessions/:sessionId/gradebooks/makeup-activities',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.READ),
  classCtrl.getGradebookMakeupActivities);
router.post('/:id/sessions/:sessionId/gradebooks/makeup-from',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE, sessionManagerMutationActionState),
  classCtrl.postGradebookMakeupFrom);
router.post('/:id/sessions/:sessionId/gradebooks/save',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE, sessionManagerMutationActionState),
  classCtrl.saveSessionGradebooks);
router.post('/:id/sessions/:sessionId/lock',
  requireAccess(SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE, sessionManagerMutationActionState),
  classCtrl.setSessionLock);
router.post('/:id/sessions/:sessionId/save',
  requireAccess(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SESSIONS, OPERATIONS.UPDATE, sessionManagerMutationActionState),
  classCtrl.saveSession);
router.post('/:id/sessions/:sessionId/conduct',
  requireAnyOfAccess([
    { sectionId: SECTIONS.SCHOOL_SESSIONS, operationId: OPERATIONS.UPDATE },
    { sectionId: SECTIONS.SCHOOL_CLASS_CONDUCT_MATRIX, operationId: OPERATIONS.UPDATE }
  ]),
  (req, res, next) => trackActionState(
    req.accessGrantSectionId || SECTIONS.SCHOOL_SESSIONS,
    req.accessGrantOperationId || OPERATIONS.UPDATE,
    sessionManagerMutationActionState
  )(req, res, next),
  classCtrl.saveSessionConduct);

module.exports = router;

