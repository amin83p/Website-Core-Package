'use strict';

const express = require('express');
const multer = require('multer');
const path = require('path');
const router = express.Router();
const ctrl = require('../controllers/school/schoolSettingsController');
const emailTemplateCtrl = require('../controllers/school/schoolEmailTemplateController');
const { requireCoreModule } = require('../services/school/schoolCoreContracts');
const uploadStorage = requireCoreModule('MVC/services/uploadStorageService');
const { IMAGE_EXTENSIONS } = require('../services/school/schoolSettingsMediaLibraryService');
const {
  requireAuth,
  requireAccess,
  trackActionState,
  SECTIONS,
  OPERATIONS
} = require('./schoolRouteDependencies');

router.use(requireAuth);

const settingsMutationActionState = Object.freeze({
  requireToken: true,
  keepActive: true,
  allowOperationTokenFallback: true,
  allowInactiveTokenFallback: true,
  allowSectionTokenFallback: true
});

const schoolSettingsMediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: uploadStorage.getMaxUploadFileMb() * 1024 * 1024,
    files: 10
  },
  fileFilter: (req, file, callback) => {
    const mimeType = String(file?.mimetype || '').toLowerCase();
    const extension = path.extname(String(file?.originalname || '')).toLowerCase();
    if (mimeType.startsWith('image/') && IMAGE_EXTENSIONS.has(extension)) return callback(null, true);
    return callback(new Error('Only image files can be uploaded from the email template image picker.'));
  }
});

function handleSchoolSettingsMediaUpload(req, res, next) {
  return schoolSettingsMediaUpload.array('files', 10)(req, res, (error) => {
    if (!error) return next();
    return res.status(400).json({ status: 'error', message: error.message || 'Image upload failed.' });
  });
}

router.get('/',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, { keepActive: true }),
  ctrl.showSchoolSettings);

router.get('/email-templates/catalog',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.READ_ALL),
  emailTemplateCtrl.catalog);
router.get('/post-training-survey-email-settings',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.READ_ALL),
  ctrl.getPostTrainingSurveyAccessPolicy);
router.post('/post-training-survey-email-settings',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.savePostTrainingSurveyAccessPolicy);
router.get('/post-training-survey-delivery-defaults',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.READ_ALL),
  ctrl.getPostTrainingSurveyDeliveryDefaultsPolicy);
router.post('/post-training-survey-delivery-defaults',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  express.json(),
  ctrl.savePostTrainingSurveyDeliveryDefaultsPolicy);
router.get('/email-templates',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.READ_ALL),
  emailTemplateCtrl.list);
router.get('/email-templates/media/library',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.READ_ALL),
  emailTemplateCtrl.mediaLibrary);
router.post('/email-templates/media/upload',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  handleSchoolSettingsMediaUpload,
  emailTemplateCtrl.mediaUpload);
router.get('/email-templates/:id',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.READ_ALL),
  emailTemplateCtrl.get);
router.post('/email-templates',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  emailTemplateCtrl.create);
router.post('/email-templates/preview',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.READ_ALL),
  emailTemplateCtrl.preview);
router.post('/email-templates/:id',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  emailTemplateCtrl.update);
router.delete('/email-templates/:id',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  emailTemplateCtrl.remove);

router.post('/conduct-rating-scale',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveConductRatingScale);

router.get('/attendance-rollup',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, { keepActive: true }),
  ctrl.showAttendanceRollupFormula);

router.post('/attendance-rollup',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveAttendanceRollupFormula);

router.post('/attendance-matrix',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveAttendanceMatrix);

router.post('/attendance-marks',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveAttendanceMarkAppearance);

router.post('/autosave',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveAutosavePolicy);

router.post('/upload-limits',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveUploadLimitsPolicy);

router.post('/scheduling-time-policy',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveSchedulingTimePolicy);

router.post('/session-access',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveSessionAccessPolicy);

router.post('/enrollment-finish-alert',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveEnrollmentFinishAlertPolicy);

router.post('/word-of-day',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveWordOfDayPolicy);

router.post('/wisdom-of-day',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveWisdomOfDayPolicy);

router.post('/session-access/test-notification/preview',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.previewSessionAccessTestNotification);

router.post('/session-access/test-notification',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.sendSessionAccessTestNotification);

router.get('/session-access/email-template-check',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, { keepActive: true }),
  ctrl.checkSessionNotificationEmailTemplate);

router.post('/student-attendance-report',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveStudentAttendanceReportSettings);

router.post('/semi-monthly-report',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveSemiMonthlyReportSettings);

router.post('/final-statement',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveFinalStatementSettings);

router.post('/timesheet-parameters',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveTimesheetParametersPolicy);

router.get('/statutory-holiday-day-mapping/preview',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, { keepActive: true }),
  ctrl.previewStatutoryHolidayDayMapping);

router.post('/statutory-holiday-day-mapping/map',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.mapStatutoryHolidayDays);

router.post('/timesheet-import',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveTimesheetImportPolicy);

router.post('/timesheet-display',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, settingsMutationActionState),
  ctrl.saveTimesheetDisplayPolicy);

router.get('/duplicate-student-registrations/scan',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, { keepActive: true }),
  ctrl.scanDuplicateStudentProfilesApi);

module.exports = router;
