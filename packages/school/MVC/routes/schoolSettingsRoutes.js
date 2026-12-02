'use strict';

const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/school/schoolSettingsController');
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

router.get('/',
  requireAccess(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_SETTINGS, OPERATIONS.UPDATE, { keepActive: true }),
  ctrl.showSchoolSettings);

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
