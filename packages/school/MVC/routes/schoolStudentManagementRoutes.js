const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/school/schoolStudentManagementController');
const timelineCtrl = require('../controllers/school/studentFileTimelineController');
const {
  requireAuth,
  requireAccess,
  trackActionState,
  SECTIONS,
  OPERATIONS
} = require('./schoolRouteDependencies');

router.use(requireAuth);

router.get('/',
  requireAccess(SECTIONS.SCHOOL_STUDENT_MANAGEMENT, OPERATIONS.READ_ALL),
  // Single tracker only (stacking trackActionState wraps res.send twice and overflows).
  // Same pattern as class rolling-enrollment page: UPDATE token for enrollment APIs.
  trackActionState(SECTIONS.SCHOOL_ROLLING_ENROLLMENT, OPERATIONS.UPDATE, { keepActive: true }),
  ctrl.showStudentManagementPage);

router.get('/api/students/search',
  requireAccess(SECTIONS.SCHOOL_STUDENTS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_STUDENT_MANAGEMENT, OPERATIONS.READ_ALL),
  ctrl.searchHubStudents);

router.get('/api/students/summary',
  requireAccess(SECTIONS.SCHOOL_STUDENTS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_STUDENT_MANAGEMENT, OPERATIONS.READ_ALL),
  ctrl.getHubStudentPopulationSummary);

router.get('/api/students/:studentId/profile',
  requireAccess(SECTIONS.SCHOOL_STUDENTS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_STUDENT_MANAGEMENT, OPERATIONS.READ_ALL),
  ctrl.getHubStudentProfile);

router.get('/api/students/:studentId/timeline/load-options',
  requireAccess(SECTIONS.SCHOOL_STUDENTS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_STUDENT_MANAGEMENT, OPERATIONS.READ_ALL),
  timelineCtrl.getTimelineLoadOptions);

router.get('/api/students/:studentId/timeline',
  requireAccess(SECTIONS.SCHOOL_STUDENTS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_STUDENT_MANAGEMENT, OPERATIONS.READ_ALL),
  timelineCtrl.getTimeline);

router.get('/api/students/:studentId/report-instances',
  requireAccess(SECTIONS.SCHOOL_STUDENTS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_STUDENT_MANAGEMENT, OPERATIONS.READ_ALL),
  ctrl.getHubStudentReportInstances);

router.get('/api/students/:studentId/final-statement/enrollments',
  requireAccess(SECTIONS.SCHOOL_STUDENTS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_STUDENT_MANAGEMENT, OPERATIONS.READ_ALL),
  ctrl.getFinalStatementEnrollments);

router.post('/api/students/:studentId/final-statement/analyze',
  requireAccess(SECTIONS.SCHOOL_STUDENTS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_STUDENT_MANAGEMENT, OPERATIONS.READ_ALL),
  ctrl.analyzeFinalStatement);

router.post('/api/students/:studentId/final-statement/generate',
  requireAccess(SECTIONS.SCHOOL_STUDENTS, OPERATIONS.READ_ALL),
  trackActionState(SECTIONS.SCHOOL_STUDENT_MANAGEMENT, OPERATIONS.READ_ALL),
  ctrl.generateFinalStatement);

module.exports = router;