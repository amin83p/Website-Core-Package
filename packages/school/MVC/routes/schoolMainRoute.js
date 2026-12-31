const express = require('express');

const router = express.Router();
const { SECTIONS } = require('./schoolRouteDependencies');
const { registerSchoolUploadCategoryResolvers } = require('../services/school/schoolUploadCategoryRegistration');
const { registerSchoolEmailEvents } = require('../services/school/schoolEmailEventRegistration');
const { registerSchoolScheduledTasks } = require('../services/school/schoolScheduledTaskRegistration');
const { syncAllSessionAccessPolicyTasks } = require('../services/school/sessionAccessPolicyTaskSyncService');
const { migrateAllOrgsSessionNotificationToNc } = require('../services/school/uncompletedSessionNotificationMigrationService');
const schoolStudentProfileLinkService = require('../services/school/schoolStudentProfileLinkService');
const { PERSON_GENDER_OPTIONS } = require('../../../../MVC/constants/personGenderConstants');
const canadianProvinces = require('../../config/canadianProvinces');

const SCHOOL_MOUNT_GUARD_KEY = '__schoolMainRouteMounted';

registerSchoolUploadCategoryResolvers();
registerSchoolEmailEvents();
registerSchoolScheduledTasks();
syncAllSessionAccessPolicyTasks()
  .then(() => migrateAllOrgsSessionNotificationToNc())
  .catch(() => null);

router.use((req, _res, next) => {
  if (req?.[SCHOOL_MOUNT_GUARD_KEY]) return next('router');
  req[SCHOOL_MOUNT_GUARD_KEY] = true;
  next();
});

router.use((req, res, next) => {
  res.locals.schoolSectionDashboardHref = `/dashboard/section-nav/${encodeURIComponent(SECTIONS.SCHOOL || 'SCHOOL')}`;
  res.locals.personGenderOptions = PERSON_GENDER_OPTIONS;
  res.locals.canadianProvinces = canadianProvinces;
  next();
});

router.use(async (req, res, next) => {
  try {
    res.locals.canOpenStudentProfile = await schoolStudentProfileLinkService.evaluateCanOpenStudentProfile(req.user, req.ip);
  } catch (_err) {
    res.locals.canOpenStudentProfile = false;
  }
  next();
});

router.use('/master-hub', require('./schoolMasterAcademiaHubRoutes'));
router.use('/report-hub', require('./schoolReportHubRoutes'));
router.use('/student-management', require('./schoolStudentManagementRoutes'));
router.use('/student-timeline', require('./schoolStudentFileTimelineRoutes'));
router.use('/settings', require('./schoolSettingsRoutes'));
router.use('/entity-picker', require('./schoolEntityPickerRoutes'));
router.use('/identity', require('./schoolIdentityRoutes'));
router.use('/students', require('./studentRoutes'));
router.use('/funders', require('./funderRoutes'));
router.use('/teachers', require('./teacherRoutes'));
router.use('/staff', require('./staffRoutes'));
router.use('/referrals', require('./referralRoutes'));
router.use('/word-of-day', require('./wordOfDayRoutes'));
router.use('/wisdom-of-day', require('./wisdomOfDayRoutes'));
router.use('/pay-it-forward', require('./payItForwardRoutes'));
router.use('/swag', require('./schoolSwagRoutes'));
router.use('/post-training-surveys/public', require('./schoolPostTrainingSurveyPublicRoutes'));
router.use('/post-training-surveys', require('./schoolPostTrainingSurveyRoutes'));
router.use('/programs', require('./programRoutes'));
router.use('/transactionTemplates', require('./transactionTemplateRoutes'));
router.use('/transactionDefinitions', require('./transactionDefinitionRoutes'));
router.use('/feeDefinitions', require('./transactionDefinitionRoutes'));
router.use('/accounts', require('./schoolAccountRoutes'));
router.use('/transactions', require('./transactionsManagerRoutes'));
router.use('/academic-ledger', require('./academicLedgerRoutes'));
router.use('/sample-data', require('./sampleDataRoutes'));
router.use('/data-maintenance', require('./schoolDataMaintenanceRoutes'));
router.use('/departments', require('./departmentRoutes'));
router.use('/activities', require('./activityRoutes'));
router.use('/work-sessions', require('./workSessionRoutes'));
router.use('/subjects', require('./subjectRoutes'));
router.use('/terms', require('./termRoutes'));
router.use('/payRates', require('./payRateRoutes'));
router.use('/session-statuses', require('./sessionStatusRoutes'));
router.use('/skills', require('./skillRoutes'));
router.use('/books', (req, res) => {
  const suffix = String(req.originalUrl || '').split('/books')[1] || '';
  return res.redirect(301, '/school/library/books' + suffix);
});
router.use('/library', require('./libraryMainRoute'));
router.use('/teaching-outlines', require('./teachingOutlineRoutes'));
router.use('/timesheetPeriods', require('./timesheetPeriodRoutes'));
router.use('/timesheets', require('./timesheetRoutes'));
router.use('/rolling-enrollment', require('./rollingEnrollmentRoutes'));
router.use('/class-templates', require('./classTemplateRoutes'));
router.use('/classes', require('./classRoutes'));
router.use('/calendar', require('./calendarRoutes'));
router.use('/schedules', require('./scheduleRoutes'));
router.use('/attendances', require('./attendanceRoutes'));
router.use('/grades-matrix', require('./gradesMatrixRoutes'));
router.use('/conduct-matrix', require('./conductMatrixRoutes'));
router.use('/class-conduct-report', require('./classConductReportRoutes'));
router.use('/enrollment-claims', require('./enrollmentClaimRoutes'));
router.use('/holidays', require('./holidayRoutes'));
router.use('/sessions', require('./sessionRoutes'));
router.use('/session-student-cases', require('./sessionStudentCaseRoutes'));
router.use('/reports', require('./reportRoutes'));
router.use('/exams', require('./examRoutes'));
router.use('/leave-requests', require('./leaveRequestRoutes'));
router.use('/tasks', require('./taskRoutes'));
router.use('/notification-center', require('./notificationCenterRoutes'));
router.use('/ai-assist', require('./schoolAiAssistRoutes'));
router.use('/withdrawal', require('./withdrawalRoutes'));
router.use('/', require('./deletionGuardRoutes'));
router.use('/', require('./schoolRoutes'));

module.exports = router;

