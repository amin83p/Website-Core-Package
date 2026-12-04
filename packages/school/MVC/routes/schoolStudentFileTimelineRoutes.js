'use strict';

const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/school/studentFileTimelineController');
const {
  requireAuth,
  requireAccess,
  trackActionState,
  SECTIONS,
  OPERATIONS
} = require('./schoolRouteDependencies');

router.use(requireAuth);

const STUDENTS = SECTIONS.SCHOOL_STUDENTS;

router.get('/',
  requireAccess(STUDENTS, OPERATIONS.READ_ALL),
  trackActionState(STUDENTS, OPERATIONS.READ_ALL),
  ctrl.showTimelinePage);

router.get('/api/students/:studentId/timeline/load-options',
  requireAccess(STUDENTS, OPERATIONS.READ_ALL),
  trackActionState(STUDENTS, OPERATIONS.READ_ALL),
  ctrl.getTimelineLoadOptions);

router.get('/api/students/:studentId/timeline',
  requireAccess(STUDENTS, OPERATIONS.READ_ALL),
  trackActionState(STUDENTS, OPERATIONS.READ_ALL),
  ctrl.getTimeline);

module.exports = router;