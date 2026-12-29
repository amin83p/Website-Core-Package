'use strict';

const finalStatementPolicyModel = require('../../models/school/finalStatementPolicyModel');
const finalStatementPolicyService = require('./finalStatementPolicyService');
const finalStatementTimeBandService = require('./finalStatementTimeBandService');
const finalStatementMarksService = require('./finalStatementMarksService');
const finalStatementAttendanceService = require('./finalStatementAttendanceService');
const studentAcademicOverviewService = require('./studentAcademicOverviewService');
const hubEnrollmentListingVisibilityService = require('./hubEnrollmentListingVisibilityService');
const reportHubStudentDirectoryService = require('./reportHubStudentDirectoryService');
const studentReportInstancesService = require('./studentReportInstancesService');
const reportService = require('./reportService');
const schoolDataService = require('./schoolDataService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { toPublicId } = requireCoreModule('MVC/utils/idAdapter');

function parseEnrollmentPeriodIds(body = {}) {
  let source = body.enrollmentPeriodIds;
  if (source === undefined || source === null) source = body.enrollmentPeriodIdsJson;
  if (typeof source === 'string') {
    const text = source.trim();
    if (!text) source = [];
    else {
      try {
        const parsed = JSON.parse(text);
        source = Array.isArray(parsed) ? parsed : text.split(',');
      } catch {
        source = text.split(',');
      }
    }
  }
  return [...new Set((Array.isArray(source) ? source : [source])
    .map((id) => toPublicId(id))
    .filter(Boolean))];
}

function formatClbSkill(value) {
  const token = String(value ?? '').trim();
  return token || '—';
}

function pickLatestClbResultBlock(studentRecord = {}) {
  const sorted = reportService.getSortedClbLevelHistory(studentRecord);
  const entry = sorted.find((row) => {
    const result = row?.result && typeof row.result === 'object' ? row.result : {};
    return ['listening', 'speaking', 'reading', 'writing'].some((key) => String(result[key] ?? '').trim());
  }) || null;
  if (!entry) {
    return {
      hasResult: false,
      recordedAt: '',
      resultRecordedAt: '',
      listening: '—',
      speaking: '—',
      reading: '—',
      writing: '—'
    };
  }
  const result = entry.result || {};
  return {
    hasResult: true,
    recordedAt: String(entry.recordedAt || '').trim(),
    resultRecordedAt: String(entry.resultRecordedAt || entry.recordedAt || '').trim(),
    listening: formatClbSkill(result.listening),
    speaking: formatClbSkill(result.speaking),
    reading: formatClbSkill(result.reading),
    writing: formatClbSkill(result.writing),
    evaluationType: String(entry.evaluationType || '').trim(),
    note: String(entry.note || '').trim()
  };
}

async function loadEligibleEnrollmentRows({ reqUser, activeOrgId, studentId } = {}) {
  const policy = await finalStatementPolicyModel.getPolicyForOrg(activeOrgId);
  await finalStatementPolicyService.assertPolicyConfiguredForStudentHub(policy);
  const approvedIds = finalStatementPolicyService.approvedProgramIdSet(policy);

  const [programs, terms, classes, subjects] = await Promise.all([
    schoolDataService.fetchAllData('programs', {}, reqUser),
    schoolDataService.fetchAllData('terms', {}, reqUser),
    schoolDataService.fetchAllData('classes', {}, reqUser),
    schoolDataService.fetchAllData('subjects', {}, reqUser)
  ]);

  const rows = await studentAcademicOverviewService.buildClassEnrollmentRows({
    reqUser,
    activeOrgId,
    studentId,
    programs,
    terms,
    classes,
    subjects
  });
  const visible = hubEnrollmentListingVisibilityService.filterClassEnrollmentsForHubListing(rows);
  return visible
    .filter((row) => approvedIds.has(toPublicId(row?.programId)))
    .map((row) => {
      const timeBand = finalStatementTimeBandService.classifyTimeBand(row?.classTitle);
      return {
        ...row,
        enrollmentPeriodId: toPublicId(row?.id),
        timeBand,
        timeBandLabel: finalStatementTimeBandService.BAND_LABELS[timeBand] || timeBand
      };
    });
}

async function resolveSelectedEnrollmentPeriods({
  reqUser,
  activeOrgId,
  studentId,
  enrollmentPeriodIds = []
} = {}) {
  const ids = (Array.isArray(enrollmentPeriodIds) ? enrollmentPeriodIds : [])
    .map((id) => toPublicId(id))
    .filter(Boolean);
  if (!ids.length) {
    const error = new Error('Select at least one enrollment period.');
    error.statusCode = 400;
    throw error;
  }
  const eligible = await loadEligibleEnrollmentRows({ reqUser, activeOrgId, studentId });
  const eligibleById = new Map(eligible.map((row) => [toPublicId(row.id), row]));
  const selected = ids.map((id) => {
    const row = eligibleById.get(id);
    if (!row) {
      const error = new Error('One or more selected enrollments are not available for Final Statement.');
      error.statusCode = 400;
      throw error;
    }
    return row;
  });

  const programIds = [...new Set(selected.map((row) => toPublicId(row.programId)).filter(Boolean))];
  if (programIds.length !== 1) {
    const error = new Error('All selected enrollments must belong to the same program.');
    error.statusCode = 400;
    throw error;
  }

  return {
    selected,
    programId: programIds[0],
    programLabel: String(selected[0]?.programLabel || programIds[0]).trim()
  };
}

function filterInstancesForBand(summaryRows = [], bandSummary = {}, templateIdSet = new Set()) {
  const classIdSet = new Set((bandSummary.classIds || []).map((id) => toPublicId(id)).filter(Boolean));
  const start = finalStatementTimeBandService.normalizeDateOnly(bandSummary.startDate);
  const end = finalStatementTimeBandService.normalizeDateOnly(bandSummary.endDate);
  return (Array.isArray(summaryRows) ? summaryRows : [])
    .filter((row) => classIdSet.has(toPublicId(row?.classId)))
    .filter((row) => {
      const sessionDate = finalStatementTimeBandService.normalizeDateOnly(row?.sessionDate);
      return sessionDate && sessionDate >= start && sessionDate <= end;
    })
    .filter((row) => !templateIdSet.size || templateIdSet.has(toPublicId(row?.templateId)))
    .map((row) => studentReportInstancesService.mapStudentReportInstanceRow(row));
}

async function analyzeFinalStatement({
  req,
  reqUser,
  activeOrgId,
  studentId,
  enrollmentPeriodIds = [],
  includeDocxPayload = false
} = {}) {
  const normalizedStudentId = toPublicId(studentId);
  const effectiveReq = req || reqUser;
  const effectiveUser = reqUser || req?.user;
  const profile = await reportHubStudentDirectoryService.buildPersonalProfile(normalizedStudentId, effectiveReq);
  const studentRecord = await schoolDataService.getDataById('students', normalizedStudentId, effectiveUser);
  const personId = toPublicId(profile?.personId);

  const policy = await finalStatementPolicyModel.getPolicyForOrg(activeOrgId);
  await finalStatementPolicyService.assertPolicyConfiguredForStudentHub(policy);
  const semiMonthlyTemplateIds = await finalStatementPolicyService.resolveSemiMonthlyTemplateIds(
    policy,
    activeOrgId,
    effectiveUser
  );
  const templateIdSet = new Set(semiMonthlyTemplateIds.map((id) => toPublicId(id)).filter(Boolean));

  const { selected, programId, programLabel } = await resolveSelectedEnrollmentPeriods({
    reqUser: effectiveUser,
    activeOrgId,
    studentId: normalizedStudentId,
    enrollmentPeriodIds
  });

  const buckets = finalStatementTimeBandService.groupPeriodsByBand(selected);
  const bands = [];
  const warnings = [];
  const htmlErrors = [];

  for (const bandKey of finalStatementTimeBandService.ORDERED_BANDS) {
    const bandPeriods = buckets.get(bandKey) || [];
    if (!bandPeriods.length) continue;
    try {
      finalStatementTimeBandService.assertNonOverlappingPeriods(bandPeriods);
    } catch (error) {
      error.statusCode = 400;
      htmlErrors.push(String(error.message || 'Enrollment periods overlap within a time band.'));
      throw error;
    }
    const summary = finalStatementTimeBandService.summarizeBand(bandKey, bandPeriods);
    warnings.push(...summary.warnings);
    const listed = personId
      ? await studentReportInstancesService.listStudentReportInstancesForForm({ reqUser: effectiveUser, personId })
      : { rows: [] };
    const instances = filterInstancesForBand(listed.rows, summary, templateIdSet);
    if (!instances.length) {
      warnings.push(`No report instances were found for ${summary.bandLabel} (${summary.startDate} – ${summary.endDate}).`);
    }
    const bandPayload = {
      ...summary,
      instances
    };
    if (includeDocxPayload) {
      bandPayload.markRows = await finalStatementMarksService.loadMarkRowsForBand({
        reqUser: effectiveUser,
        personId,
        classIds: summary.classIds,
        startDate: summary.startDate,
        endDate: summary.endDate,
        semiMonthlyTemplateIds
      });
      bandPayload.attendanceMonths = await finalStatementAttendanceService.loadAttendanceMonthsForBand({
        reqUser: effectiveUser,
        activeOrgId,
        personId,
        classIds: summary.classIds,
        startDate: summary.startDate,
        endDate: summary.endDate
      });
    }
    bands.push(bandPayload);
  }

  const unknownPeriods = buckets.get(finalStatementTimeBandService.TIME_BAND.UNKNOWN) || [];
  if (unknownPeriods.length) {
    warnings.push('Some selected classes have unknown Morning/Afternoon/Evening classification.');
  }

  const claimLine = (Array.isArray(profile?.claimNumbers) ? profile.claimNumbers : [])
    .map((row) => {
      const label = String(row?.label || '').trim();
      const number = String(row?.number || '').trim();
      return label && number ? `${label} ${number}` : number || label;
    })
    .filter(Boolean)
    .join(', ');

  return {
    studentId: normalizedStudentId,
    studentName: String(profile?.name || normalizedStudentId).trim(),
    personId,
    claimNumber: claimLine,
    programId,
    programLabel,
    bands,
    warnings: [...new Set(warnings)],
    htmlErrors,
    clb: pickLatestClbResultBlock(studentRecord || {}),
    semiMonthlyTemplateIds
  };
}

module.exports = {
  parseEnrollmentPeriodIds,
  loadEligibleEnrollmentRows,
  resolveSelectedEnrollmentPeriods,
  analyzeFinalStatement,
  pickLatestClbResultBlock
};