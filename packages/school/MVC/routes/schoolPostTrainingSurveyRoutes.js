'use strict';

const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/school/postTrainingSurveyController');
const {
  requireAuth,
  requireAccess,
  trackActionState,
  SECTIONS,
  OPERATIONS
} = require('./schoolRouteDependencies');

router.use(requireAuth);

const SURVEYS = SECTIONS.SCHOOL_STUDENT_SURVEYS;
const mutation = { requireToken: true, keepActive: true };

router.get('/',
  requireAccess(SURVEYS, OPERATIONS.READ_ALL),
  trackActionState(SURVEYS, OPERATIONS.READ_ALL),
  ctrl.listSurveys);

router.get('/api/staff-assignees',
  requireAccess(SURVEYS, OPERATIONS.CREATE),
  trackActionState(SURVEYS, OPERATIONS.CREATE, { requireToken: false, keepActive: true }),
  ctrl.listStaffAssignees);

router.get('/api/planner/:studentId',
  requireAccess(SURVEYS, OPERATIONS.CREATE),
  trackActionState(SURVEYS, OPERATIONS.CREATE, { requireToken: false, keepActive: true }),
  ctrl.getPlannerPayload);

router.get('/api/by-student/:studentId',
  requireAccess(SURVEYS, OPERATIONS.READ_ALL),
  trackActionState(SURVEYS, OPERATIONS.READ_ALL, { requireToken: false, keepActive: true }),
  ctrl.listByStudent);

router.post('/api',
  requireAccess(SURVEYS, OPERATIONS.CREATE),
  trackActionState(SURVEYS, OPERATIONS.CREATE, mutation),
  ctrl.createSurveyApi);

router.post('/api/:id/mark-read',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, mutation),
  ctrl.markReadApi);

router.get('/:id',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ),
  ctrl.showDetail);

module.exports = router;