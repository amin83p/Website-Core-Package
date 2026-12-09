'use strict';

const schoolDataService = require('./schoolDataService');
const sessionUncompletedNotificationService = require('./sessionUncompletedNotificationService');
const sessionStatusPolicyService = require('./sessionStatusPolicyService');
const attendanceMatrixMetricsService = require('./attendanceMatrixMetricsService');
const attendanceMatrixPolicyModel = require('../../models/school/attendanceMatrixPolicyModel');
const matrixRollupService = require('./matrixRollupService');
const studentPunctualityMetricsService = require('./studentPunctualityMetricsService');
const notificationRuleModel = require('../../models/school/notificationRuleModel');
const weeklyReportsHubService = require('./weeklyReportsHubService');
const { buildAttendanceMatrixPayload } = require('../../controllers/school/attendanceController');
const { requireCoreModule } = require('./schoolCoreContracts');
const { toPublicId } = requireCoreModule('MVC/utils/idAdapter');

function cleanText(value) {
  return String(value || '').trim();
}

function rollupRecordsFromMatrixRow(matrixRow = {}) {
  const fromRollup = Array.isArray(matrixRow?._rollupRecords) ? matrixRow._rollupRecords : [];
  if (fromRollup.length) return fromRollup;
  return (Array.isArray(matrixRow?.records) ? matrixRow.records : [])
    .filter((record) => record?.expectedForSession === true)
    .map((record) => ({ ...record, status: record?.status || record?.attendance }));
}

function appendRollupRecords(target = {}, matrixRow = {}) {
  const next = Array.isArray(target._rollupRecords) ? target._rollupRecords : [];
  const incoming = rollupRecordsFromMatrixRow(matrixRow);
  target._rollupRecords = next.concat(incoming);
  return target;
}

function resolveAttendanceRollupPercent(studentRow = {}, orgPolicyCatalog = {}) {
  const rollupRecords = Array.isArray(studentRow?._rollupRecords) ? studentRow._rollupRecords : [];
  if (!rollupRecords.length) return null;
  const rollups = matrixRollupService.summarizeAttendanceRollupsForStudents(
    [{ personId: 'rollup', _rollupRecords: rollupRecords }],
    { classData: {}, orgPolicyCatalog }
  );
  const summary = rollups.rollup || attendanceMatrixMetricsService.computeStudentMatrixSummary(
    rollupRecords,
    {},
    orgPolicyCatalog
  );
  return summary.performancePercent;
}

function buildStudentAttendanceReportHref(studentId, fromDate, throughDate) {
  const id = cleanText(studentId);
  if (!id || !fromDate || !throughDate) return '/school/attendances/report';
  const params = new URLSearchParams();
  params.set('studentIds', id);
  params.set('startDate', fromDate);
  params.set('endDate', throughDate);
  return `/school/attendances/report?${params.toString()}`;
}

function collectStudentMetricReportPeriod(items = []) {
  const list = Array.isArray(items) ? items : [];
  for (const item of list) {
    const period = item?.payload?.period && typeof item.payload.period === 'object'
      ? item.payload.period
      : {};
    const fromDate = cleanText(period.fromDate);
    const throughDate = cleanText(period.throughDate);
    if (fromDate && throughDate) return { fromDate, throughDate };
  }
  return { fromDate: '', throughDate: '' };
}

function buildStudentAttendanceReportAllHref(items = []) {
  const list = Array.isArray(items) ? items : [];
  const studentIds = [...new Set(list.map((item) => {
    const payload = item?.payload && typeof item.payload === 'object' ? item.payload : {};
    return cleanText(payload.studentId) || cleanText(item?.id);
  }).filter(Boolean))];
  if (!studentIds.length) return '/school/attendances/report';
  const { fromDate, throughDate } = collectStudentMetricReportPeriod(list);
  const params = new URLSearchParams();
  params.set('studentIds', studentIds.join(','));
  if (fromDate) params.set('startDate', fromDate);
  if (throughDate) params.set('endDate', throughDate);
  return `/school/attendances/report?${params.toString()}`;
}

function isAbsentLikeSessionRecord(record = {}) {
  if (record?.expectedForSession !== true) return false;
  const ST = attendanceMatrixMetricsService.ATTENDANCE_STATUS;
  const status = attendanceMatrixMetricsService.normalizeStatus(record?.status, '');
  if (status === ST.NOT_APPLICABLE) return false;
  if (status === ST.ACF) return true;
  if (status === ST.ABSENT || attendanceMatrixMetricsService.isAbsentLikeStatus(status)) return true;
  if (status === ST.EXCUSED) return true;
  return attendanceMatrixMetricsService.isAbsenceExcused(record);
}

function isUnexcusedAbsenceSessionRecord(record = {}) {
  if (!isAbsentLikeSessionRecord(record)) return false;
  const ST = attendanceMatrixMetricsService.ATTENDANCE_STATUS;
  const status = attendanceMatrixMetricsService.normalizeStatus(record?.status, '');
  const absenceExcused = attendanceMatrixMetricsService.isAbsenceExcused(record)
    || status === ST.EXCUSED;
  return !absenceExcused;
}

function isAbsenceSessionRecord(record = {}, { includeExcusedAbsences = false } = {}) {
  return includeExcusedAbsences
    ? isAbsentLikeSessionRecord(record)
    : isUnexcusedAbsenceSessionRecord(record);
}

function countAbsenceSessions(rollupRecords = [], { includeExcusedAbsences = false } = {}) {
  return sortRollupRecordsChronologically(rollupRecords)
    .filter((record) => isAbsenceSessionRecord(record, { includeExcusedAbsences }));
}

function sortRollupRecordsChronologically(records = []) {
  return [...(Array.isArray(records) ? records : [])].sort((a, b) => {
    const dateCmp = String(a?.date || '').localeCompare(String(b?.date || ''));
    if (dateCmp !== 0) return dateCmp;
    const sessionA = String(a?.sessionId || '').trim();
    const sessionB = String(b?.sessionId || '').trim();
    return sessionA.localeCompare(sessionB);
  });
}

function computeMaxConsecutiveAbsenceSessions(rollupRecords = [], { includeExcusedAbsences = false } = {}) {
  const ordered = sortRollupRecordsChronologically(rollupRecords).filter((record) => record?.expectedForSession === true);
  let current = 0;
  let max = 0;
  for (const record of ordered) {
    if (isAbsenceSessionRecord(record, { includeExcusedAbsences })) {
      current += 1;
      if (current > max) max = current;
    } else {
      current = 0;
    }
  }
  return max;
}

function computeMaxConsecutiveUnexcusedAbsenceSessions(rollupRecords = []) {
  return computeMaxConsecutiveAbsenceSessions(rollupRecords, { includeExcusedAbsences: false });
}

function resolveAbsenceCountMetrics(rollupRecords = []) {
  const records = Array.isArray(rollupRecords) ? rollupRecords : [];
  return {
    absenceCountUnexcused: countAbsenceSessions(records, { includeExcusedAbsences: false }).length,
    absenceCountIncludingExcused: countAbsenceSessions(records, { includeExcusedAbsences: true }).length,
    maxConsecutiveUnexcusedAbsenceSessions: computeMaxConsecutiveAbsenceSessions(records, { includeExcusedAbsences: false }),
    maxConsecutiveAbsenceSessionsIncludingExcused: computeMaxConsecutiveAbsenceSessions(records, { includeExcusedAbsences: true })
  };
}

function resolveAbsenceMetricsForCriteria(metrics = {}, criteria = {}) {
  const includeExcused = criteria?.includeExcusedAbsences === true;
  return {
    absenceCount: includeExcused
      ? Number(metrics?.absenceCountIncludingExcused) || 0
      : Number(metrics?.absenceCountUnexcused ?? metrics?.absenceCount) || 0,
    maxConsecutiveAbsenceSessions: includeExcused
      ? Number(metrics?.maxConsecutiveAbsenceSessionsIncludingExcused) || 0
      : Number(metrics?.maxConsecutiveUnexcusedAbsenceSessions ?? metrics?.maxConsecutiveAbsenceSessions) || 0,
    includeExcusedAbsences: includeExcused
  };
}

function evaluateThresholdFlags(results = [], logic = 'any') {
  const enabled = results.filter((row) => row.enabled);
  if (!enabled.length) return false;
  if (logic === 'all') return enabled.every((row) => row.matched);
  return enabled.some((row) => row.matched);
}

function evaluatePoorAttendanceThresholds(metrics = {}, criteria = {}) {
  const thresholds = criteria?.thresholds && typeof criteria.thresholds === 'object' ? criteria.thresholds : {};
  const logic = cleanText(criteria?.conditionLogic).toLowerCase() || 'any';
  const resolved = resolveAbsenceMetricsForCriteria(metrics, criteria);
  const absenceCount = resolved.absenceCount;
  const maxConsecutiveAbsences = resolved.maxConsecutiveAbsenceSessions;
  const rollupPercent = metrics?.attendanceRollupPercent;
  const rollupFinite = Number.isFinite(Number(rollupPercent));

  const checks = [
    {
      key: 'minAbsenceCount',
      enabled: thresholds.minAbsenceCount?.enabled === true,
      matched: absenceCount >= Number(thresholds.minAbsenceCount?.value || 0)
    },
    {
      key: 'minConsecutiveAbsenceSessions',
      enabled: thresholds.minConsecutiveAbsenceSessions?.enabled === true,
      matched: maxConsecutiveAbsences >= Number(thresholds.minConsecutiveAbsenceSessions?.value || 0)
    },
    {
      key: 'maxAttendancePercent',
      enabled: thresholds.maxAttendancePercent?.enabled === true,
      matched: rollupFinite && Number(rollupPercent) <= Number(thresholds.maxAttendancePercent?.value ?? 100)
    }
  ];

  return {
    matches: evaluateThresholdFlags(checks, logic),
    checks,
    logic
  };
}

function evaluatePoorPunctualityThresholds(metrics = {}, criteria = {}) {
  const thresholds = criteria?.thresholds && typeof criteria.thresholds === 'object' ? criteria.thresholds : {};
  const logic = cleanText(criteria?.conditionLogic).toLowerCase() || 'any';
  const punctuality = metrics?.punctuality && typeof metrics.punctuality === 'object'
    ? metrics.punctuality
    : studentPunctualityMetricsService.emptyStudentPunctualitySummary();
  const lateSessions = Number(punctuality.lateSessions) || 0;
  const earlySessions = Number(punctuality.leftEarlySessions) || 0;
  const punctualityPercent = punctuality.punctualityPercent;
  const pctFinite = Number.isFinite(Number(punctualityPercent));

  const checks = [
    {
      key: 'minLateSessions',
      enabled: thresholds.minLateSessions?.enabled === true,
      matched: lateSessions >= Number(thresholds.minLateSessions?.value || 0)
    },
    {
      key: 'minEarlyLeaveSessions',
      enabled: thresholds.minEarlyLeaveSessions?.enabled === true,
      matched: earlySessions >= Number(thresholds.minEarlyLeaveSessions?.value || 0)
    },
    {
      key: 'maxPunctualityPercent',
      enabled: thresholds.maxPunctualityPercent?.enabled === true,
      matched: pctFinite && Number(punctualityPercent) <= Number(thresholds.maxPunctualityPercent?.value ?? 100)
    }
  ];

  return {
    matches: evaluateThresholdFlags(checks, logic),
    checks,
    logic
  };
}

function listManagerRecipientIds(rule = {}) {
  const summary = rule?.managerSummary && typeof rule.managerSummary === 'object' ? rule.managerSummary : {};
  return notificationRuleModel.normalizeRecipientPersonIds(summary.recipientPersonIds);
}

function formatAttendanceFindingTitle(name, metrics = {}, criteria = {}) {
  const resolved = resolveAbsenceMetricsForCriteria(metrics, criteria);
  const absenceCount = resolved.absenceCount;
  const consecutive = resolved.maxConsecutiveAbsenceSessions;
  const pct = metrics.attendanceRollupPercent;
  const pctLabel = Number.isFinite(Number(pct)) ? `${Number(pct)}%` : 'N/A';
  const streakLabel = consecutive > 0 ? `, max ${consecutive} in a row` : '';
  const absenceQualifier = resolved.includeExcusedAbsences ? 'absence(s), incl. excused' : 'unexcused absence(s)';
  return `${name} — ${absenceCount} ${absenceQualifier}${streakLabel}, ${pctLabel} attendance`;
}

function resolveStudentMetricTableRow(item = {}, ruleType = '', criteria = {}) {
  const payload = item?.payload && typeof item.payload === 'object' ? item.payload : {};
  const metrics = payload.metrics && typeof payload.metrics === 'object' ? payload.metrics : {};
  const name = cleanText(payload.name) || cleanText(item?.title) || 'Student';
  const classNames = Array.isArray(metrics.classNames)
    ? metrics.classNames.map(cleanText).filter(Boolean).sort((a, b) => a.localeCompare(b))
    : [];
  const classNameLabel = classNames.length ? classNames.join(', ') : '—';
  const period = payload.period && typeof payload.period === 'object' ? payload.period : {};
  const href = buildStudentAttendanceReportHref(
    cleanText(payload.studentId),
    cleanText(period.fromDate),
    cleanText(period.throughDate)
  ) || cleanText(item?.href);
  const type = cleanText(ruleType).toLowerCase();
  if (type === 'student_poor_punctuality') {
    const punctuality = metrics.punctuality || {};
    const late = Number(punctuality.lateSessions) || 0;
    const early = Number(punctuality.leftEarlySessions) || 0;
    const missed = late + early;
    const pct = punctuality.punctualityPercent;
    const percentLabel = Number.isFinite(Number(pct)) ? `${Number(pct)}%` : 'N/A';
    return {
      name,
      missedLabel: String(missed),
      percentLabel,
      classNameLabel,
      href,
      kind: 'punctuality'
    };
  }
  const resolved = resolveAbsenceMetricsForCriteria(metrics, criteria);
  const pct = metrics.attendanceRollupPercent;
  const percentLabel = Number.isFinite(Number(pct)) ? `${Number(pct)}%` : 'N/A';
  return {
    name,
    missedLabel: String(resolved.absenceCount),
    percentLabel,
    classNameLabel,
    href,
    kind: 'attendance'
  };
}

function formatPunctualityFindingTitle(name, metrics = {}) {
  const punctuality = metrics.punctuality || {};
  const late = Number(punctuality.lateSessions) || 0;
  const early = Number(punctuality.leftEarlySessions) || 0;
  const pct = punctuality.punctualityPercent;
  const pctLabel = Number.isFinite(Number(pct)) ? `${Number(pct)}%` : 'N/A';
  return `${name} — ${late} late, ${early} early leave, ${pctLabel} punctuality`;
}

async function resolveEvaluationDateWindow({ orgId, rule, asOfDate }) {
  const criteria = rule?.criteria || {};
  const range = criteria.sessionDateRange || {};
  const throughDate = cleanText(asOfDate) || cleanText(new Date().toISOString().slice(0, 10));
  return sessionUncompletedNotificationService.resolveSessionDateRangeBounds({
    orgId,
    throughDate,
    rangeType: range.type || 'this_week',
    daysBeforeToday: range.daysBeforeToday
  });
}

async function buildOrgStudentMetricAggregates({
  orgId,
  reqUser,
  fromDate,
  throughDate,
  departmentIds = []
} = {}) {
  const activeOrgId = cleanText(orgId);
  const scopedUser = reqUser || { activeOrgId };
  const classes = await weeklyReportsHubService.resolveWeeklyReportsClasses({
    reqUser: scopedUser,
    classIds: [],
    departmentIds: Array.isArray(departmentIds) ? departmentIds : [],
    departmentId: '',
    programId: '',
    teacherPersonId: '',
    activeOrgId
  });

  const studentMap = new Map();
  const classTitleById = new Map();
  const orgPolicyCatalog = await attendanceMatrixPolicyModel.getPolicyCatalogForOrg(activeOrgId);
  const statusMapByOrg = new Map();

  for (const classRow of classes) {
    const classTitleKey = toPublicId(classRow?.id);
    if (classTitleKey) {
      const label = cleanText(classRow?.title || classRow?.name || classRow?.className) || classTitleKey;
      classTitleById.set(classTitleKey, label);
    }
  }

  for (const classRow of classes) {
    const classId = toPublicId(classRow?.id);
    if (!classId) continue;

    try {
      const orgKey = String(toPublicId(classRow?.orgId) || activeOrgId || '').trim();
      let statusMap = statusMapByOrg.get(orgKey);
      if (!statusMap) {
        statusMap = await sessionStatusPolicyService.getStatusMap(orgKey || activeOrgId, { includeInactive: true });
        statusMapByOrg.set(orgKey, statusMap);
      }

      const allSessions = await schoolDataService.getClassSessions(classId, scopedUser);
      const filteredSessions = weeklyReportsHubService.filterSessionsForWeeklyReport({
        sessions: allSessions,
        statusMap,
        startDate: fromDate,
        endDate: throughDate
      });
      if (!filteredSessions.length) continue;

      const attendancePayload = await buildAttendanceMatrixPayload({
        user: scopedUser,
        query: {
          classId,
          startDate: fromDate,
          endDate: throughDate
        }
      }, { applyWindow: false });

      const sessionIdSet = new Set(
        (Array.isArray(attendancePayload?.sessions) ? attendancePayload.sessions : [])
          .map((sessionRow) => toPublicId(sessionRow?.id || sessionRow?.sessionId))
          .filter(Boolean)
      );
      const sessionsById = new Map(
        filteredSessions.map((sessionRow) => [toPublicId(sessionRow?.sessionId || sessionRow?.id), sessionRow])
      );
      const classPolicyCatalog = await attendanceMatrixPolicyModel.getPolicyCatalogForOrg(
        classRow?.orgId || activeOrgId
      );

      (Array.isArray(attendancePayload?.matrix) ? attendancePayload.matrix : []).forEach((matrixRow) => {
        if (!weeklyReportsHubService.countExpectedSessionsFromMatrixRow(matrixRow)) return;
        const detailRow = weeklyReportsHubService.buildStudentDetailRowFromClass({
          matrixRow,
          sessions: attendancePayload?.sessions || [],
          gradesPayload: {},
          sessionsById,
          caseRows: [],
          sessionIdSet,
          classData: classRow,
          orgPolicyLayer: classPolicyCatalog,
          statusMap
        });
        weeklyReportsHubService.mergeStudentDetailIntoMap(studentMap, classId, detailRow);

        const studentId = toPublicId(matrixRow?.studentRecordId);
        if (!studentId) return;
        const merged = studentMap.get(studentId);
        if (merged) appendRollupRecords(merged, matrixRow);
      });
    } catch (error) {
      console.warn(`[notificationCenterStudentMetrics] Skipping class ${classId}: ${error.message}`);
    }
  }

  const aggregates = [];
  for (const row of studentMap.values()) {
    const studentId = toPublicId(row?.studentId);
    if (!studentId) continue;
    if (!weeklyReportsHubService.studentHasScheduledSessionsInWeeklyReport(row)) continue;

    const attendanceRollupPercent = resolveAttendanceRollupPercent(row, orgPolicyCatalog);
    const absenceMetrics = resolveAbsenceCountMetrics(
      Array.isArray(row?._rollupRecords) ? row._rollupRecords : []
    );
    const absenceCount = absenceMetrics.absenceCountUnexcused;
    const classIdList = row.classIds instanceof Set
      ? Array.from(row.classIds)
      : (Array.isArray(row.classIds) ? row.classIds : []);
    const classNames = [...new Set(classIdList.map((id) => {
      const key = toPublicId(id);
      return key ? (classTitleById.get(key) || key) : '';
    }).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    aggregates.push({
      studentId,
      personId: toPublicId(row?.personId),
      name: cleanText(row?.name) || studentId,
      absenceCount,
      ...absenceMetrics,
      maxConsecutiveAbsenceSessions: absenceMetrics.maxConsecutiveUnexcusedAbsenceSessions,
      attendanceRollupPercent,
      punctuality: row?.punctuality || studentPunctualityMetricsService.emptyStudentPunctualitySummary(),
      sessionCount: Number(row?.sessionCount) || 0,
      classNames
    });
  }

  aggregates.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return { aggregates, orgPolicyCatalog };
}

async function evaluateStudentMetricsRule({
  orgId,
  rule,
  asOfDate,
  reqUser,
  evaluateThresholds
} = {}) {
  const managerIds = listManagerRecipientIds(rule);
  if (!managerIds.length) {
    return { findings: [], metadata: { skipped: 'no_managers' } };
  }

  const { fromDate, throughDate: resolvedThrough } = await resolveEvaluationDateWindow({ orgId, rule, asOfDate });
  if (!fromDate || !resolvedThrough) {
    return { findings: [], metadata: { skipped: 'invalid_date_window' } };
  }

  const criteria = rule?.criteria && typeof rule.criteria === 'object' ? rule.criteria : {};
  const departmentIds = Array.isArray(criteria.departmentIds) ? criteria.departmentIds : [];
  const { aggregates } = await buildOrgStudentMetricAggregates({
    orgId,
    reqUser,
    fromDate,
    throughDate: resolvedThrough,
    departmentIds
  });

  const findings = [];
  for (const metrics of aggregates) {
    const evaluation = evaluateThresholds(metrics, rule?.criteria || {});
    if (!evaluation.matches) continue;

    const studentId = metrics.studentId;
    const name = metrics.name || studentId;
    const isAttendance = evaluateThresholds === evaluatePoorAttendanceThresholds;
    findings.push({
      id: studentId,
      recipientPersonIds: [...managerIds],
      title: isAttendance
        ? formatAttendanceFindingTitle(name, metrics, rule?.criteria || {})
        : formatPunctualityFindingTitle(name, metrics),
      classTitle: 'Students',
      sessionDate: '',
      href: buildStudentAttendanceReportHref(studentId, fromDate, resolvedThrough),
      payload: {
        studentId,
        personId: metrics.personId,
        name,
        metrics: {
          ...resolveAbsenceMetricsForCriteria(metrics, rule?.criteria || {}),
          absenceCountUnexcused: metrics.absenceCountUnexcused,
          absenceCountIncludingExcused: metrics.absenceCountIncludingExcused,
          maxConsecutiveUnexcusedAbsenceSessions: metrics.maxConsecutiveUnexcusedAbsenceSessions,
          maxConsecutiveAbsenceSessionsIncludingExcused: metrics.maxConsecutiveAbsenceSessionsIncludingExcused,
          attendanceRollupPercent: metrics.attendanceRollupPercent,
          punctuality: metrics.punctuality,
          sessionCount: metrics.sessionCount,
          classNames: Array.isArray(metrics.classNames) ? metrics.classNames : []
        },
        period: { fromDate, throughDate: resolvedThrough },
        matchedThresholds: evaluation.checks.filter((row) => row.enabled && row.matched).map((row) => row.key)
      }
    });
  }

  return {
    findings,
    metadata: {
      fromDate,
      throughDate: resolvedThrough,
      studentCount: aggregates.length,
      matchCount: findings.length,
      departmentIds: [...departmentIds]
    }
  };
}

async function evaluateStudentPoorAttendance(context = {}) {
  return evaluateStudentMetricsRule({
    ...context,
    evaluateThresholds: evaluatePoorAttendanceThresholds
  });
}

async function evaluateStudentPoorPunctuality(context = {}) {
  return evaluateStudentMetricsRule({
    ...context,
    evaluateThresholds: evaluatePoorPunctualityThresholds
  });
}

module.exports = {
  isAbsentLikeSessionRecord,
  isAbsenceSessionRecord,
  countAbsenceSessions,
  computeMaxConsecutiveAbsenceSessions,
  computeMaxConsecutiveUnexcusedAbsenceSessions,
  resolveAbsenceCountMetrics,
  resolveAbsenceMetricsForCriteria,
  resolveStudentMetricTableRow,
  isUnexcusedAbsenceSessionRecord,
  evaluateThresholdFlags,
  evaluatePoorAttendanceThresholds,
  evaluatePoorPunctualityThresholds,
  evaluateStudentPoorAttendance,
  evaluateStudentPoorPunctuality,
  listManagerRecipientIds,
  buildStudentAttendanceReportHref,
  buildStudentAttendanceReportAllHref,
  collectStudentMetricReportPeriod,
  buildOrgStudentMetricAggregates
};