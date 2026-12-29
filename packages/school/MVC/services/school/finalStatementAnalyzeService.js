'use strict';

const finalStatementPolicyModel = require('../../models/school/finalStatementPolicyModel');
const finalStatementPolicyService = require('./finalStatementPolicyService');
const finalStatementTimeBandService = require('./finalStatementTimeBandService');
const finalStatementMarksService = require('./finalStatementMarksService');
const finalStatementSemiMonthlyPreviewService = require('./finalStatementSemiMonthlyPreviewService');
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

const CLB_RESULT_SKILL_KEYS = ['listening', 'speaking', 'reading', 'writing'];

function clbResultSkillHasValue(value) {
  const token = String(value ?? '').trim();
  if (!token) return false;
  if (token === '—' || token === '\u2014') return false;
  const compact = token.replace(/\u2013/g, '-').replace(/\u2014/g, '-').replace(/\s+/g, '');
  return compact !== '-' && compact.toLowerCase() !== 'n/a' && compact.toLowerCase() !== 'na';
}

function clbEntryResultObject(entry = {}) {
  return entry?.result && typeof entry.result === 'object' ? entry.result : {};
}

function clbEntryHasAnyResult(entry = {}) {
  const result = clbEntryResultObject(entry);
  return CLB_RESULT_SKILL_KEYS.some((key) => clbResultSkillHasValue(result[key]));
}

function clbEntryHasCompleteResult(entry = {}) {
  const result = clbEntryResultObject(entry);
  return CLB_RESULT_SKILL_KEYS.every((key) => clbResultSkillHasValue(result[key]));
}

function resolveClbResultSkillsFromHistory(history = []) {
  const resolved = {};
  const dateKeys = [];
  CLB_RESULT_SKILL_KEYS.forEach((key) => {
    const rows = Array.isArray(history) ? history : [];
    for (let i = 0; i < rows.length; i += 1) {
      const raw = clbEntryResultObject(rows[i])[key];
      if (!clbResultSkillHasValue(raw)) continue;
      resolved[key] = formatClbSkill(raw);
      const dateKey = clbEntryResultDateKey(rows[i]);
      if (dateKey) dateKeys.push(dateKey);
      break;
    }
  });
  dateKeys.sort();
  const resultRecordedAt = dateKeys.length ? dateKeys[dateKeys.length - 1] : '';
  return { resolved, resultRecordedAt };
}

function clbEntryResultDateKey(entry = {}) {
  return String(entry?.resultRecordedAt || entry?.recordedAt || '').trim();
}

function pickLatestClbResultBlock(studentRecord = {}) {
  const history = reportService.getSortedClbLevelHistory(studentRecord);
  const { resolved, resultRecordedAt } = resolveClbResultSkillsFromHistory(history);
  const hasAny = CLB_RESULT_SKILL_KEYS.some((key) => clbResultSkillHasValue(resolved[key]));
  if (!hasAny) {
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

  let metadataEntry = null;
  let bestDateKey = '';
  history.forEach((row) => {
    if (!clbEntryHasCompleteResult(row)) return;
    const dateKey = clbEntryResultDateKey(row);
    if (!dateKey) return;
    if (!metadataEntry || dateKey.localeCompare(bestDateKey) > 0
      || (dateKey === bestDateKey && String(row?.id || '').localeCompare(String(metadataEntry?.id || '')) > 0)) {
      metadataEntry = row;
      bestDateKey = dateKey;
    }
  });
  if (!metadataEntry) {
    history.forEach((row) => {
      if (!clbEntryHasAnyResult(row)) return;
      const dateKey = clbEntryResultDateKey(row);
      if (!dateKey) return;
      if (!metadataEntry || dateKey.localeCompare(bestDateKey) > 0) {
        metadataEntry = row;
        bestDateKey = dateKey;
      }
    });
  }

  return {
    hasResult: true,
    recordedAt: String(metadataEntry?.recordedAt || '').trim(),
    resultRecordedAt: resultRecordedAt || String(metadataEntry?.resultRecordedAt || metadataEntry?.recordedAt || '').trim(),
    listening: resolved.listening || '—',
    speaking: resolved.speaking || '—',
    reading: resolved.reading || '—',
    writing: resolved.writing || '—',
    evaluationType: String(metadataEntry?.evaluationType || '').trim(),
    note: String(metadataEntry?.note || '').trim()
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

  const listed = personId
    ? await studentReportInstancesService.listStudentReportInstancesForForm({ reqUser: effectiveUser, personId })
    : { rows: [] };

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
    const instances = filterInstancesForBand(listed.rows, summary, templateIdSet);
    if (!instances.length) {
      warnings.push(`No report instances were found for ${summary.bandLabel} (${summary.startDate} – ${summary.endDate}).`);
    }
    bands.push({ ...summary, instances });
  }

  const dateSpan = finalStatementTimeBandService.computeOverallDateSpan(bands);
  const semiMonthlyAnchorDates = finalStatementSemiMonthlyPreviewService.listSemiMonthlyAnchorDates(
    dateSpan.startDate,
    dateSpan.endDate
  );

  for (const bandPayload of bands) {
    const summary = bandPayload;
    if (!personId) continue;
    const markRows = await finalStatementMarksService.loadMarkRowsForBand({
      reqUser: effectiveUser,
      personId,
      classIds: summary.classIds,
      startDate: summary.startDate,
      endDate: summary.endDate,
      semiMonthlyTemplateIds
    });
    const semiMonthlyPreview = finalStatementSemiMonthlyPreviewService.buildSemiMonthlyMarkGrid({
      markRows,
      startDate: dateSpan.startDate,
      endDate: dateSpan.endDate,
      semiMonthlyTemplateIds
    });
    bandPayload.semiMonthlyPreview = {
      ...semiMonthlyPreview,
      anchorDates: semiMonthlyAnchorDates
    };
    if (includeDocxPayload) {
      bandPayload.markRows = markRows;
    }
    bandPayload.attendanceMonths = await finalStatementAttendanceService.loadAttendanceMonthsForBand({
      reqUser: effectiveUser,
      activeOrgId,
      personId,
      classIds: summary.classIds,
      startDate: summary.startDate,
      endDate: summary.endDate
    });
  }

  const attendancePreview = finalStatementAttendanceService.buildAttendancePreview({ bands, dateSpan });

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
    dateSpan,
    semiMonthlyAnchorDates,
    attendancePreview,
    warnings: [...new Set(warnings)],
    htmlErrors,
    clb: pickLatestClbResultBlock({
      clbLevelHistory: Array.isArray(studentRecord?.clbLevelHistory) && studentRecord.clbLevelHistory.length
        ? studentRecord.clbLevelHistory
        : (Array.isArray(profile?.clbLevelHistory) ? profile.clbLevelHistory : [])
    }),
    semiMonthlyTemplateIds
  };
}

module.exports = {
  parseEnrollmentPeriodIds,
  loadEligibleEnrollmentRows,
  resolveSelectedEnrollmentPeriods,
  analyzeFinalStatement,
  pickLatestClbResultBlock,
  clbEntryHasAnyResult,
  clbEntryHasCompleteResult,
  clbResultSkillHasValue,
  clbEntryResultDateKey,
  resolveClbResultSkillsFromHistory
};