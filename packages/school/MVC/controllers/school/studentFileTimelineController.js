'use strict';

const studentFileTimelineService = require('../../services/school/studentFileTimelineService');

exports.showTimelinePage = async (req, res) => {
  try {
    res.render('school/studentFileTimeline/studentFileTimelinePage', {
      title: 'Student File Timeline',
      bodyClass: 'school-student-timeline-page',
      includeModal: true,
      user: req.user,
      schoolSectionDashboardHref: res.locals?.schoolSectionDashboardHref || '/dashboard/section-nav/SCHOOL'
    });
  } catch (error) {
    res.status(500).render('error', {
      title: 'Student File Timeline',
      error,
      message: error.message,
      user: req.user
    });
  }
};

exports.getTimelineLoadOptions = async (req, res) => {
  try {
    const loadOptions = await studentFileTimelineService.buildStudentFileTimelineLoadOptions(
      req.params.studentId,
      req
    );
    res.json({ status: 'success', loadOptions });
  } catch (error) {
    const statusCode = error.statusCode || 400;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to load timeline options.'
    });
  }
};

exports.getTimeline = async (req, res) => {
  try {
    const queryOpts = studentFileTimelineService.parseTimelineLoadQuery(req.query || {});
    const timeline = await studentFileTimelineService.buildStudentFileTimeline(
      req.params.studentId,
      req,
      queryOpts
    );
    res.json({ status: 'success', timeline });
  } catch (error) {
    const statusCode = error.statusCode || 400;
    res.status(statusCode).json({
      status: 'error',
      message: error.message || 'Unable to load student timeline.'
    });
  }
};