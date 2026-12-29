'use strict';

/**
 * DOCX placeholder / collection reference (org template):
 * placeholders: student_name, claim_number, program_title, date_span_start, date_span_end
 * collections.bands[]: band, band_label, start_date, end_date, enrollment_count, class_lines
 * collections.bands[].mark_rows[]: class_title, evaluation_date, mark_display
 * collections.bands[].attendance_months[]: month_label, unexcused_absent, acf_morning, acf_afternoon,
 *   left_early, excused_absent, unexcused_late, excused_late
 * collections.bands[].instances[]: class_title, session_date, template_title, status, open_url
 * placeholders: clb_listening, clb_speaking, clb_reading, clb_writing, clb_recorded_at
 */

const finalStatementPolicyModel = require('../../models/school/finalStatementPolicyModel');
const finalStatementAnalyzeService = require('./finalStatementAnalyzeService');
const reportDocxRenderCore = require('./reportDocxRenderCore');
const reportDocxRenderService = require('./reportDocxRenderService');
const schoolDataService = require('./schoolDataService');

function sanitizeFileNamePart(value = '') {
  return String(value || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 120) || 'final-statement';
}

function formatClassLines(enrollments = []) {
  return (Array.isArray(enrollments) ? enrollments : [])
    .map((row) => {
      const title = String(row?.classTitle || row?.classId || '').trim();
      const start = String(row?.startDate || '').trim();
      const end = String(row?.endDate || '').trim();
      const dates = start && end && start !== end ? `${start} – ${end}` : start || end;
      return dates ? `${title} (${dates})` : title;
    })
    .filter(Boolean)
    .join('\n');
}

function computeOverallDateSpan(bands = []) {
  const starts = [];
  const ends = [];
  (Array.isArray(bands) ? bands : []).forEach((band) => {
    if (band?.startDate) starts.push(band.startDate);
    if (band?.endDate) ends.push(band.endDate);
  });
  return {
    startDate: starts.length ? starts.reduce((min, value) => (value < min ? value : min)) : '',
    endDate: ends.length ? ends.reduce((max, value) => (value > max ? value : max)) : ''
  };
}

function buildDocxRenderPayload(analysis = {}) {
  const bands = Array.isArray(analysis?.bands) ? analysis.bands : [];
  const dateSpan = computeOverallDateSpan(bands);
  const placeholders = {
    student_name: String(analysis.studentName || '').trim(),
    claim_number: String(analysis.claimNumber || '').trim(),
    program_title: String(analysis.programLabel || '').trim(),
    date_span_start: dateSpan.startDate,
    date_span_end: dateSpan.endDate,
    clb_listening: String(analysis?.clb?.listening || '—'),
    clb_speaking: String(analysis?.clb?.speaking || '—'),
    clb_reading: String(analysis?.clb?.reading || '—'),
    clb_writing: String(analysis?.clb?.writing || '—'),
    clb_recorded_at: String(analysis?.clb?.resultRecordedAt || analysis?.clb?.recordedAt || '').trim()
  };
  const collections = {
    bands: bands.map((band) => ({
      band: band.band,
      band_label: band.bandLabel,
      start_date: band.startDate,
      end_date: band.endDate,
      enrollment_count: band.enrollmentCount,
      class_lines: formatClassLines(band.enrollments),
      mark_rows: (band.markRows || []).map((row) => ({
        class_title: row.classTitle,
        evaluation_date: row.evaluationDate,
        mark_display: row.markDisplay
      })),
      attendance_months: (band.attendanceMonths || []).map((row) => ({
        month_label: row.monthLabel,
        unexcused_absent: row.unexcusedAbsent,
        acf_morning: row.acfMorning,
        acf_afternoon: row.acfAfternoon,
        left_early: row.leftEarly,
        excused_absent: row.excusedAbsent,
        unexcused_late: row.unexcusedLate,
        excused_late: row.excusedLate
      })),
      instances: (band.instances || []).map((row) => ({
        class_title: row.classTitle,
        session_date: row.sessionDate,
        template_title: row.templateTitle,
        status: row.status,
        open_url: row.openUrl
      }))
    }))
  };
  return { placeholders, collections };
}

async function generateFinalStatementDocx({
  req,
  reqUser,
  activeOrgId,
  studentId,
  enrollmentPeriodIds = []
} = {}) {
  const analysis = await finalStatementAnalyzeService.analyzeFinalStatement({
    req: req || reqUser,
    reqUser,
    activeOrgId,
    studentId,
    enrollmentPeriodIds,
    includeDocxPayload: true
  });

  const policy = await finalStatementPolicyModel.getPolicyForOrg(activeOrgId);
  const templateId = String(policy?.docxTemplateId || '').trim();
  if (!templateId) {
    const error = new Error('Upload a Final Statement DOCX template in School Settings before generating.');
    error.statusCode = 400;
    throw error;
  }
  const template = await schoolDataService.getDataById('reportTemplates', templateId, reqUser);
  if (!template) {
    const error = new Error('The configured Final Statement template was not found.');
    error.statusCode = 400;
    throw error;
  }

  const { placeholders, collections } = buildDocxRenderPayload(analysis);
  const { binary } = await reportDocxRenderService.readDocxTemplateBuffer(template.docxTemplate || {});
  const dateSpan = computeOverallDateSpan(analysis.bands);
  const fileName = [
    sanitizeFileNamePart(analysis.programLabel),
    sanitizeFileNamePart(analysis.studentName),
    sanitizeFileNamePart(dateSpan.startDate),
    sanitizeFileNamePart(dateSpan.endDate)
  ].filter(Boolean).join('_') + '.docx';

  const rendered = reportDocxRenderCore.renderDocxFromTemplateBuffer(binary, {
    placeholders,
    collections,
    fileName
  });

  return {
    buffer: rendered.buffer,
    fileName: rendered.fileName || fileName,
    analysis
  };
}

module.exports = {
  buildDocxRenderPayload,
  generateFinalStatementDocx,
  sanitizeFileNamePart
};