'use strict';

const semiMonthlyReportPolicyModel = require('../../models/school/semiMonthlyReportPolicyModel');
const semiMonthlyReportPolicyService = require('../../services/school/semiMonthlyReportPolicyService');
const schoolSemiMonthlyReportService = require('../../services/school/schoolSemiMonthlyReportService');
const schoolSemiMonthlyReportByFunderService = require('../../services/school/schoolSemiMonthlyReportByFunderService');
const schoolSemiMonthlyReportReviewService = require('../../services/school/schoolSemiMonthlyReportReviewService');
const schoolSemiMonthlyReportInstanceBookService = require('../../services/school/schoolSemiMonthlyReportInstanceBookService');
const reviewInstanceBookFieldPreferencesService = require('../../services/school/reviewInstanceBookFieldPreferencesService');
const schoolSemiMonthlyReportExportService = require('../../services/school/schoolSemiMonthlyReportExportService');
const schoolSemiMonthlyLowMarkReviewService = require('../../services/school/schoolSemiMonthlyLowMarkReviewService');
const schoolDataService = require('../../services/school/schoolDataService');
const studentAttendanceReportService = require('../../services/school/studentAttendanceReportService');
const reportViewService = require('../../services/school/reportViewService');
const reportFunderDocxService = require('../../services/school/reportFunderDocxService');
const enrollmentClaimDisplayService = require('../../services/school/enrollmentClaimDisplayService');
const schoolRollingEnrollmentAccessService = require('../../services/school/schoolRollingEnrollmentAccessService');
const { SECTIONS, OPERATIONS } = require('../../../config/accessConstants');

function parseIdListParam(value = '') {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || '').trim()).filter(Boolean);
  }
  return String(value || '')
    .split(/[,|]/)
    .map((item) => String(item || '').trim())
    .filter(Boolean);
}

async function showSemiMonthlyReportPage(req, res) {
  try {
    const q = req.query || {};
    const initialStartDate = String(q.startDate || '').trim();
    const initialEndDate = String(q.endDate || '').trim();
    const initialStudentIds = parseIdListParam(q.studentIds || q.personIds || '');
    let initialStudents = [];
    if (initialStudentIds.length) {
      initialStudents = await studentAttendanceReportService.resolveSelectedStudents(req, initialStudentIds);
    }
    const activeOrgId = String(req.user?.activeOrgId || '').trim();
    const policy = semiMonthlyReportPolicyService.resolvePolicy(activeOrgId
      ? await semiMonthlyReportPolicyModel.getPolicyForOrg(activeOrgId)
      : {});
    const canExportReport = await reportViewService.canExportReportInstance(req.user);
    const canShowEnrollmentClaims = await enrollmentClaimDisplayService.canShowOnSectionPage(
      req.user,
      SECTIONS.SCHOOL_SEMI_MONTHLY_REPORT,
      { operationId: OPERATIONS.READ, ipAddress: req.ip }
    );
    const configuredOverallCount = semiMonthlyReportPolicyService.normalizeIdList(
      policy.overallReportTemplateIds
    ).length;
    const activeFunders = activeOrgId
      ? await reportFunderDocxService.loadActiveFunderOptions(req.user, activeOrgId).catch(() => [])
      : [];
    const funderPickerOptions = reportFunderDocxService.buildFunderPickerOptions(activeFunders);
    const canOpenRollingEnrollment = await schoolRollingEnrollmentAccessService.canAccessRollingEnrollment(req.user);
    const reportTemplateOptions = [];
    for (const templateId of policy.reportTemplateIds || []) {
      const token = String(templateId || '').trim();
      if (!token) continue;
      // eslint-disable-next-line no-await-in-loop
      const template = await schoolDataService.getDataById('reportTemplates', token, req.user);
      reportTemplateOptions.push({
        id: token,
        label: semiMonthlyReportPolicyService.formatTemplateLabel(template, token)
      });
    }
    res.render('school/report/semiMonthlyReportViewer', {
      title: 'School Semi-Monthly Report',
      includeModal: true,
      user: req.user,
      actionStateId: req.actionStateId,
      tableName: 'School_Semi_Monthly_Report',
      initialStartDate,
      initialEndDate,
      initialStudentIds,
      initialStudents,
      configuredTemplateCount: (policy.reportTemplateIds || []).length,
      configuredOverallCount,
      canExportReport,
      canShowEnrollmentClaims,
      funderPickerOptions,
      canOpenRollingEnrollment,
      reportTemplateOptions,
      reviewInstancePreviousCount: semiMonthlyReportPolicyService.parseReviewInstancePreviousCount(
        policy.reviewInstancePreviousCount
      )
    });
  } catch (error) {
    res.status(500).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function getSemiMonthlyReportData(req, res) {
  try {
    const payload = await buildSemiMonthlyReportResponsePayload(req);
    res.json(payload);
  } catch (error) {
    res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not load semi-monthly report.'
    });
  }
}

async function buildSemiMonthlyReportResponsePayload(req, options = {}) {
  const payload = await schoolSemiMonthlyReportService.buildSemiMonthlyReportPayload(req, options);
  let exportPreview = null;
  const canExportReport = await reportViewService.canExportReportInstance(req.user);
  if (canExportReport) {
    try {
      exportPreview = await schoolSemiMonthlyReportExportService.buildSemiMonthlyReportExportPreview(req, {
        existingPayload: payload
      });
    } catch (_previewError) {
      exportPreview = null;
    }
  }
  return {
    status: 'success',
    ...payload,
    exportPreview
  };
}

async function startSemiMonthlyReportDataJob(req, res) {
  try {
    const sarExportJobService = require('../../services/school/sarExportJobService');
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const fauxReq = {
      user: req.user,
      query: {
        startDate: body.startDate || req.query?.startDate,
        endDate: body.endDate || req.query?.endDate,
        studentIds: body.studentIds || req.query?.studentIds
      }
    };
    const job = sarExportJobService.createJob({
      userId: req.user?.id || req.user?.userId,
      activeOrgId: req.user?.activeOrgId,
      jobType: 'report',
      totalItems: 0
    });
    sarExportJobService.startJob(job.id, async (runningJob) => {
      const reportPayload = await buildSemiMonthlyReportResponsePayload(fauxReq, {
        onProgress: ({ processed, total, phase }) => {
          sarExportJobService.updateJobProgress(runningJob.id, {
            processedItems: processed,
            totalItems: total,
            phase: phase || 'classes'
          });
        }
      });
      return { reportPayload };
    });
    return res.status(202).json({
      status: 'accepted',
      async: true,
      job: sarExportJobService.toPublicJob(job),
      pollUrl: `/school/reports/semi-monthly/api/report-jobs/${job.id}`
    });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not start report load.'
    });
  }
}

async function getSemiMonthlyReportJob(req, res) {
  try {
    const sarExportJobService = require('../../services/school/sarExportJobService');
    const jobId = String(req.params?.jobId || '').trim();
    const job = sarExportJobService.getJobForUser(jobId, req.user);
    if (job.jobType !== 'report') {
      return res.status(404).json({
        status: 'error',
        message: 'Report job was not found or has expired.'
      });
    }
    const reportPayload = job.status === 'complete'
      ? sarExportJobService.getJobResultPayload(job)
      : null;
    return res.json({
      status: 'success',
      job: sarExportJobService.toPublicJob(job),
      reportPayload: reportPayload ? { status: 'success', ...reportPayload } : null
    });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not load report job status.'
    });
  }
}

async function getExportPlan(req, res) {
  try {
    const canExportReport = await reportViewService.canExportReportInstance(req.user);
    if (!canExportReport) {
      return res.status(403).json({
        status: 'error',
        message: 'You do not have permission to export report instances.'
      });
    }
    const plan = await schoolSemiMonthlyReportExportService.buildSemiMonthlyReportExportPreview(req);
    return res.json({ status: 'success', plan });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not build semi-monthly export plan.'
    });
  }
}

async function getFunderStudentSelection(req, res) {
  try {
    const payload = await schoolSemiMonthlyReportByFunderService.buildFunderStudentSelectionPayload(req);
    return res.json({
      status: 'success',
      ...payload
    });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not load students for funder.'
    });
  }
}

async function exportSelections(req, res) {
  try {
    const canExportReport = await reportViewService.canExportReportInstance(req.user);
    if (!canExportReport) {
      return res.status(403).json({
        status: 'error',
        message: 'You do not have permission to export report instances.'
      });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const fauxReq = {
      user: req.user,
      body,
      query: {
        startDate: body.startDate || req.query?.startDate,
        endDate: body.endDate || req.query?.endDate,
        studentIds: body.studentIds || req.query?.studentIds
      }
    };
    const result = await schoolSemiMonthlyReportExportService.exportSemiMonthlyReportSelections(fauxReq);
    const buffer = Buffer.isBuffer(result.buffer)
      ? result.buffer
      : Buffer.from(result.buffer || []);
    if (!buffer.length) {
      throw new Error('Export completed but no file data was produced.');
    }
    res.setHeader('Content-Type', result.contentType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${String(result.fileName || 'semi_monthly_export').replace(/"/g, '')}"`);
    return res.send(buffer);
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not export semi-monthly reports.',
      code: error.code || '',
      exportFailureReport: error.exportFailureReport || null
    });
  }
}

async function getReviewAssignments(req, res) {
  try {
    const payload = await schoolSemiMonthlyReportReviewService.buildReviewAssignmentsPayload(req);
    return res.json({ status: 'success', ...payload });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not load review assignments.'
    });
  }
}

async function lockReviewAssignmentRow(req, res) {
  try {
    const payload = await schoolSemiMonthlyReportReviewService.lockReviewAssignmentRow({
      req,
      body: req.body && typeof req.body === 'object' ? req.body : {}
    });
    const summary = payload.summary || {};
    const status = summary.failed > 0 && !summary.succeeded ? 'error' : (summary.failed > 0 ? 'partial' : 'success');
    return res.json({ status, ...payload });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not lock reports.'
    });
  }
}

async function startLowMarkReviewJob(req, res) {
  try {
    const sarExportJobService = require('../../services/school/sarExportJobService');
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const input = schoolSemiMonthlyLowMarkReviewService.parseReviewInput(body);
    const job = sarExportJobService.createJob({
      userId: req.user?.id || req.user?.userId,
      activeOrgId: req.user?.activeOrgId,
      jobType: 'low_mark_review',
      totalItems: 0
    });
    const fauxReq = { user: req.user };
    sarExportJobService.startJob(job.id, async (runningJob) => {
      const reviewPayload = await schoolSemiMonthlyLowMarkReviewService.buildLowMarkReviewPayload(
        fauxReq,
        input,
        {
          jobId: runningJob.id,
          onProgress: ({ processedItems, totalItems, phase }) => {
            sarExportJobService.updateJobProgress(runningJob.id, {
              processedItems,
              totalItems,
              phase
            });
          }
        }
      );
      return reviewPayload;
    });
    return res.status(202).json({
      status: 'accepted',
      async: true,
      job: sarExportJobService.toPublicJob(job),
      pollUrl: `/school/reports/semi-monthly/api/low-mark-review-jobs/${job.id}`
    });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not start low mark review scan.'
    });
  }
}

async function getLowMarkReviewJob(req, res) {
  try {
    const sarExportJobService = require('../../services/school/sarExportJobService');
    const jobId = String(req.params?.jobId || '').trim();
    const job = sarExportJobService.getJobForUser(jobId, req.user);
    if (job.jobType !== 'low_mark_review') {
      return res.status(404).json({
        status: 'error',
        message: 'Low mark review job was not found or has expired.'
      });
    }
    const reviewPayload = job.status === 'complete'
      ? sarExportJobService.getJobResultPayload(job)
      : null;
    return res.json({
      status: 'success',
      job: sarExportJobService.toPublicJob(job),
      reviewPayload
    });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not load low mark review job status.'
    });
  }
}

async function cancelLowMarkReviewJob(req, res) {
  try {
    const sarExportJobService = require('../../services/school/sarExportJobService');
    const jobId = String(req.params?.jobId || '').trim();
    const job = sarExportJobService.requestJobCancel(jobId, req.user);
    if (job.jobType !== 'low_mark_review') {
      return res.status(404).json({
        status: 'error',
        message: 'Low mark review job was not found or has expired.'
      });
    }
    return res.json({
      status: 'success',
      job: sarExportJobService.toPublicJob(job)
    });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not cancel low mark review scan.'
    });
  }
}

async function unlockReviewAssignmentRow(req, res) {
  try {
    const payload = await schoolSemiMonthlyReportReviewService.unlockReviewAssignmentRow({
      req,
      body: req.body && typeof req.body === 'object' ? req.body : {}
    });
    const summary = payload.summary || {};
    const status = summary.failed > 0 && !summary.succeeded ? 'error' : (summary.failed > 0 ? 'partial' : 'success');
    return res.json({ status, ...payload });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 403).json({
      status: 'error',
      message: error.message || 'Could not unlock reports.'
    });
  }
}

async function getReviewInstanceBookFieldPreferences(req, res) {
  try {
    const userId = String(req.user?.id || '').trim();
    if (!userId) {
      return res.status(401).json({ status: 'error', message: 'Authentication required.' });
    }
    const query = req.query && typeof req.query === 'object' ? req.query : {};
    const templateId = query.templateId || '';
    const hiddenFieldIds = await reviewInstanceBookFieldPreferencesService.getHiddenFieldIds(userId, templateId, {
      reqUser: req.user
    });
    return res.json({ status: 'success', templateId, hiddenFieldIds });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: error.message || 'Could not load field preferences.'
    });
  }
}

async function saveReviewInstanceBookFieldPreferences(req, res) {
  try {
    const userId = String(req.user?.id || '').trim();
    if (!userId) {
      return res.status(401).json({ status: 'error', message: 'Authentication required.' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const templateId = body.templateId || '';
    const hiddenFieldIds = await reviewInstanceBookFieldPreferencesService.saveHiddenFieldIds(
      userId,
      templateId,
      body.hiddenFieldIds,
      req.user || userId,
      { reqUser: req.user }
    );
    return res.json({
      status: 'success',
      message: 'Field preferences saved.',
      templateId,
      hiddenFieldIds
    });
  } catch (error) {
    return res.status(400).json({
      status: 'error',
      message: error.message || 'Could not save field preferences.'
    });
  }
}

async function saveReviewInstanceBookPage(req, res) {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const payload = await schoolSemiMonthlyReportInstanceBookService.saveReviewInstanceBookPage({
      req,
      body
    });
    return res.json({
      status: 'success',
      ...payload,
      actionStateId: req.actionStateId || ''
    });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not save report.',
      validation: error.validationSummary || null
    });
  }
}

async function getReviewInstanceBookIndex(req, res) {
  try {
    const query = req.query && typeof req.query === 'object' ? req.query : {};
    const payload = await schoolSemiMonthlyReportInstanceBookService.buildBookIndex({
      assignmentId: query.assignmentId,
      assignmentRowId: query.assignmentRowId || query.rowId || '',
      teacherId: query.teacherId || '',
      req
    });
    return res.json({ status: 'success', book: payload });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not load instance review book.'
    });
  }
}

async function getReviewInstanceBookPage(req, res) {
  try {
    const payload = await schoolSemiMonthlyReportInstanceBookService.buildBookPage({
      instanceId: req.params.instanceId,
      req
    });
    return res.json({ status: 'success', page: payload });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not load instance review page.'
    });
  }
}

async function getReviewInstanceBookPrevious(req, res) {
  try {
    const query = req.query && typeof req.query === 'object' ? req.query : {};
    const offset = semiMonthlyReportPolicyService.parseReviewInstancePreviousCount(query.offset, 1);
    const payload = await schoolSemiMonthlyReportInstanceBookService.buildPreviousSnapshot({
      instanceId: req.params.instanceId,
      assignmentId: query.assignmentId,
      assignmentRowId: query.assignmentRowId,
      teacherId: query.teacherId,
      studentId: query.studentId,
      offset,
      req
    });
    return res.json({ status: 'success', previous: payload });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not load previous instance snapshot.'
    });
  }
}

module.exports = {
  showSemiMonthlyReportPage,
  getSemiMonthlyReportData,
  startSemiMonthlyReportDataJob,
  getSemiMonthlyReportJob,
  getFunderStudentSelection,
  getExportPlan,
  exportSelections,
  getReviewAssignments,
  lockReviewAssignmentRow,
  unlockReviewAssignmentRow,
  getReviewInstanceBookFieldPreferences,
  saveReviewInstanceBookFieldPreferences,
  saveReviewInstanceBookPage,
  getReviewInstanceBookIndex,
  getReviewInstanceBookPage,
  getReviewInstanceBookPrevious,
  startLowMarkReviewJob,
  getLowMarkReviewJob,
  cancelLowMarkReviewJob
};
