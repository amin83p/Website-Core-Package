const express = require('express');
const multer = require('multer');
const router = express.Router();
const ctrl = require('../controllers/school/timesheetController');
const {
  requireMyTimesheetLegacyDeleteAccess,
  requireTimesheetDraftDeleteAccess
} = require('./timesheetImportRouteGuards');
const {
  requireAuth,
  requireAccess,
  requireAccessAny,
  trackActionState,
  SECTIONS,
  OPERATIONS
} = require('./schoolRouteDependencies');

router.use(requireAuth);

const timesheetEditorMutationActionState = {
  requireToken: true,
  keepActive: true,
  allowOperationTokenFallback: true,
  allowSectionTokenFallback: true,
  allowInactiveTokenFallback: true
};

const TIMESHEET_IMPORT_MAX_FILES = 20;
const TIMESHEET_IMPORT_MAX_MB = 15;
const timesheetImportUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: TIMESHEET_IMPORT_MAX_MB * 1024 * 1024,
    files: TIMESHEET_IMPORT_MAX_FILES
  },
  fileFilter: (req, file, cb) => {
    const name = String(file?.originalname || '').toLowerCase();
    if (name.endsWith('.xlsx')) return cb(null, true);
    return cb(new Error('Only .xlsx Excel files are supported for timesheet import.'));
  }
});

function handleTimesheetImportUpload(req, res, next) {
  timesheetImportUpload.array('files', TIMESHEET_IMPORT_MAX_FILES)(req, res, (error) => {
    if (!error) return next();
    const message = error.code === 'LIMIT_FILE_SIZE'
      ? `One or more files exceed the ${TIMESHEET_IMPORT_MAX_MB} MB upload limit.`
      : (error.message || 'Timesheet import upload failed.');
    return res.status(400).json({ status: 'error', message });
  });
}

router.get('/manage',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.READ_ALL),
  ctrl.showTimesheetManagement);

router.get('/manage/api/periods',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.READ_ALL),
  ctrl.listTimesheetManagementPeriods);

router.get('/manage/api/roster',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.READ_ALL),
  ctrl.getTimesheetManagementRoster);

router.get('/manage/api/department-summary',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.READ_ALL),
  ctrl.getTimesheetDepartmentSummary);

router.post('/manage/api/import/compile',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.READ_ALL, { keepActive: true }),
  handleTimesheetImportUpload,
  ctrl.compileTimesheetExcelImports);

router.post('/manage/api/import/apply',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE, timesheetEditorMutationActionState),
  ctrl.applyTimesheetLegacyImports);

router.post('/manage/api/import/execution/plan',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE, timesheetEditorMutationActionState),
  ctrl.planTimesheetImportExecution);

router.post('/manage/api/import/execution/perform',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.CONFIGURE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.CONFIGURE, timesheetEditorMutationActionState),
  ctrl.performTimesheetImportExecution);

router.delete('/manage/api/import/legacy',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE, timesheetEditorMutationActionState),
  ctrl.deleteTimesheetLegacyImport);

router.post('/api/import/compile',
  requireAccess(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE, { keepActive: true }),
  handleTimesheetImportUpload,
  ctrl.compileMyTimesheetExcelImports);

router.post('/api/import/apply',
  requireAccess(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE, timesheetEditorMutationActionState),
  ctrl.applyMyTimesheetLegacyImports);

router.delete('/api/import/legacy',
  requireMyTimesheetLegacyDeleteAccess,
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE, timesheetEditorMutationActionState),
  ctrl.deleteMyTimesheetLegacyImport);

router.delete('/api/import/legacy/year',
  requireMyTimesheetLegacyDeleteAccess,
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE, timesheetEditorMutationActionState),
  ctrl.deleteMyTimesheetLegacyImportsForYear);

router.post('/manage/print',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.EXPORT),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.EXPORT),
  ctrl.printManagedTimesheets);

router.get('/my-timesheets',
  requireAccess(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.READ_ALL),
  ctrl.listMyTimesheets);

router.get('/api/eligible-persons',
  requireAccess(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.READ_ALL, { requireToken: false, keepActive: true }),
  ctrl.listEligibleTimesheetPersons);

router.get('/api/manual-entry-classes',
  requireAccess(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.READ_ALL, { requireToken: false, keepActive: true }),
  ctrl.listManualEntryClasses);

router.get('/api/manual-entry-work-sessions',
  requireAccess(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.READ_ALL, { requireToken: false, keepActive: true }),
  ctrl.listManualEntryWorkSessions);

router.post('/editor/:periodId/api/validate-manual-row',
  requireAccess(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE, { requireToken: false, keepActive: true }),
  ctrl.validateManualTimesheetRow);

router.post('/editor/:periodId/api/validate-manual-row-batch',
  requireAccess(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE, { requireToken: false, keepActive: true }),
  ctrl.validateManualTimesheetRowsBatch);

router.get('/editor/:periodId',
  requireAccessAny([SECTIONS.SCHOOL_TIMESHEETS, SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT], OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE),
  ctrl.viewTimesheet);

router.post('/editor/:periodId/print',
  requireAccess(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.EXPORT),
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.EXPORT),
  ctrl.printOwnTimesheet);

router.get('/editor/:periodId/prior-adjustments',
  requireAccess(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.READ_ALL, { requireToken: false }),
  ctrl.getPriorAdjustments);

router.post('/editor/:periodId/apply-prior-adjustments',
  requireAccess(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE, timesheetEditorMutationActionState),
  ctrl.applyPriorAdjustments);

router.post('/editor/:periodId/reset',
  requireAccessAny([SECTIONS.SCHOOL_TIMESHEETS, SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT], OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE, timesheetEditorMutationActionState),
  ctrl.resetTimesheet);

router.get('/editor/:periodId/delete-preview',
  requireAccessAny([SECTIONS.SCHOOL_TIMESHEETS, SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT], OPERATIONS.UPDATE),
  requireTimesheetDraftDeleteAccess,
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE, { requireToken: false, keepActive: true }),
  ctrl.getDraftTimesheetDeletePreview);

router.delete('/editor/:periodId',
  requireAccessAny([SECTIONS.SCHOOL_TIMESHEETS, SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT], OPERATIONS.UPDATE),
  requireTimesheetDraftDeleteAccess,
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE, timesheetEditorMutationActionState),
  ctrl.deleteDraftTimesheet);

router.post('/editor/:periodId/save',
  requireAccessAny([SECTIONS.SCHOOL_TIMESHEETS, SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT], OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEETS, OPERATIONS.UPDATE, {
    requireToken: true,
    allowOperationTokenFallback: true,
    allowInactiveTokenFallback: true
  }),
  ctrl.saveTimesheet);


router.post('/editor/:periodId/approve',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE, timesheetEditorMutationActionState),
  ctrl.approveTimesheet);

router.post('/editor/:periodId/manual-entries/:entryId/decision',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE, timesheetEditorMutationActionState),
  ctrl.decideManualTimesheetRow);

router.post('/editor/:periodId/process',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.CONFIGURE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.CONFIGURE, timesheetEditorMutationActionState),
  ctrl.processTimesheet);

router.post('/editor/:periodId/unprocess',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.CONFIGURE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.CONFIGURE, timesheetEditorMutationActionState),
  ctrl.unprocessTimesheet);

router.post('/editor/:periodId/return',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE, timesheetEditorMutationActionState),
  ctrl.returnTimesheet);

router.post('/editor/:periodId/reopen',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE, timesheetEditorMutationActionState),
  ctrl.returnTimesheet);

router.post('/editor/:periodId/allow-late-submission',
  requireAccess(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_TIMESHEET_MANAGEMENT, OPERATIONS.UPDATE, timesheetEditorMutationActionState),
  ctrl.allowLateSubmission);

module.exports = router;
