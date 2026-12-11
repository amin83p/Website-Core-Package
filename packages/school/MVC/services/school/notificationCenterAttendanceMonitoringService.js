'use strict';

const { ATTENDANCE_MONITORING_STATUSES, LEGACY_MONITORING_EXCUSE_LABEL } = require('../../models/school/notificationRuleModel');
const { resolveSessionDateRangeBounds } = require('./sessionUncompletedNotificationService');
const { buildAttendanceMatrixRequest } = require('./notificationCenterEvaluationContextService');
const {
  buildStudentAttendanceReportHref,
  buildStudentAttendanceReportAllHref
} = require('./notificationCenterStudentMetricsRuleService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { normalizePublicSiteUrl } = requireCoreModule('MVC/services/appPublicUrlService');
const { buildEmailButton, escapeHtml, NEWS_BLUE, NEWS_INK, NEWS_MUTED, NEWS_LINE } = requireCoreModule('MVC/utils/brandedEmailLayout');

const STATUS_KEYS = Object.keys(ATTENDANCE_MONITORING_STATUSES);
const REPORT_STATUS_KEYS = STATUS_KEYS.filter((key) => !key.endsWith('Excused'));
const STATUS_LEGEND = 'Excused counts shown beside a status are included in its total. A session can count as both Late and Left early. N/A means the session was not applicable. Attendance percentages follow the school attendance policy.';
const RESULT_LABELS = {
  flagged: 'Criteria met',
  clear: '✓ No flag',
  monitoring: 'Monitoring only',
  noData: 'No attendance data',
  excuseDetailsUnavailable: 'Excuse details unavailable'
};

const DEFAULT_TEMPLATES = {
  subject: 'Attendance Monitoring · {{PERIOD_LABEL}}',
  bodyText: '{{ATTENDANCE_REPORT}}',
  bodyHtml: '{{ATTENDANCE_REPORT_HTML}}'
};

// The editor could save a copy of the original defaults in the rule.
const LEGACY_DEFAULT_BODIES = {
  bodyText: [
    'Hi {{MANAGER_NAME}},',
    '',
    'Attendance Monitoring for {{PERIOD_LABEL}}',
    'Criteria',
    '{{ATTENDANCE_CRITERIA}}',
    '',
    'Student attendance',
    '{{ATTENDANCE_STUDENT_TABLE}}',
    '',
    'Period rollup',
    '{{ATTENDANCE_PERIOD_ROLLUP}}',
    '',
    STATUS_LEGEND,
    '',
    '{{ORG_NAME}}'
  ].join('\n'),
  bodyHtml: [
    `<p style="margin:0 0 12px;font-size:16px;color:${NEWS_INK};">Hi {{MANAGER_NAME}},</p>`,
    `<p style="margin:0 0 20px;color:${NEWS_MUTED};">Attendance for <strong style="color:${NEWS_INK};">{{PERIOD_LABEL}}</strong>.</p>`,
    '<h2 style="margin:0 0 8px;font-size:17px;">Criteria</h2>',
    '{{ATTENDANCE_CRITERIA_HTML}}',
    '<h2 style="margin:24px 0 8px;font-size:17px;">Student attendance</h2>',
    '{{ATTENDANCE_STUDENT_TABLE_HTML}}',
    '<h2 style="margin:24px 0 8px;font-size:17px;">Period rollup</h2>',
    '{{ATTENDANCE_PERIOD_ROLLUP_HTML}}',
    `<p style="margin:16px 0 0;font-size:12px;color:${NEWS_MUTED};">${STATUS_LEGEND}</p>`,
    `<p style="margin:20px 0 0;color:${NEWS_INK};"><strong>{{ORG_NAME}}</strong></p>`
  ].join('\n')
};

function resolveBodyTemplate(value, format) {
  const template = String(value || '').trim();
  return !template || template.replace(/\r\n/g, '\n') === LEGACY_DEFAULT_BODIES[format]
    ? DEFAULT_TEMPLATES[format] : template;
}

function buildStatusCounts(counts = {}) {
  return Object.fromEntries(STATUS_KEYS.map((key) => [key, counts[key] === null ? null : Number(counts[key]) || 0]));
}

function evaluateConditions(counts, conditions) {
  let matched = false;
  const matchedConditions = [];
  for (const [index, { status, minOccurrences }] of conditions.entries()) {
    const count = status === 'excused' && !Object.hasOwn(counts, status)
      ? sumKnownCounts(counts.absentExcused ?? null, counts.acfExcused ?? null)
      : counts[status];
    const meetsCount = count == null ? null : count >= minOccurrences;
    if (conditions[index - 1]?.combineWithNext === 'and') {
      if (matched === false || meetsCount === false) matched = false;
      else if (meetsCount === null) matched = null;
    } else if (meetsCount === true || matched === false) {
      matched = meetsCount;
    }
    // Discard evidence from a branch that failed before a later OR matched.
    if (matched !== true) matchedConditions.length = 0;
    else if (meetsCount === true) matchedConditions.push({ status, minOccurrences, count });
  }
  return { matched, matchedConditions };
}

function sumKnownCounts(first, second) {
  return first === null || second === null ? null : first + second;
}

function getConditionLabel(status) {
  return status === 'excused' ? LEGACY_MONITORING_EXCUSE_LABEL : ATTENDANCE_MONITORING_STATUSES[status];
}

function describeConditions(conditions = []) {
  return conditions.reduce((description, condition, index) => {
    const clause = `${getConditionLabel(condition.status)} ≥ ${condition.minOccurrences}`;
    if (!index) return clause;
    const left = index > 1 ? `(${description})` : description;
    return `${left} ${conditions[index - 1].combineWithNext === 'and' ? 'AND' : 'OR'} ${clause}`;
  }, '') || 'Monitor attendance without applying a flagging threshold.';
}

function summarizeRows(rows) {
  const counts = buildStatusCounts();
  let combinedExcuses = 0;
  for (const row of rows) {
    for (const key of STATUS_KEYS) {
      const count = Object.hasOwn(row.counts, key) ? row.counts[key] : key.endsWith('Excused') ? null : 0;
      counts[key] = sumKnownCounts(counts[key], count);
    }
    combinedExcuses += row.counts.excused || 0;
  }
  if (combinedExcuses) counts.excused = combinedExcuses;
  const hasSessionCounts = rows.every(({ eligibleSessions }) => Number.isFinite(eligibleSessions));
  const eligibleSessions = hasSessionCounts ? rows.reduce((sum, row) => sum + row.eligibleSessions, 0) : null;
  const hasCredit = rows.every(({ attendanceCredit }) => Number.isFinite(attendanceCredit));
  const credit = hasCredit ? rows.reduce((sum, row) => sum + row.attendanceCredit, 0) : null;
  let attendancePercent = null;
  if (eligibleSessions > 0 && credit !== null) {
    attendancePercent = Math.round(credit / eligibleSessions * 10000) / 100;
  } else if ((eligibleSessions === null || credit === null) && rows.length === 1) {
    attendancePercent = rows[0].attendancePercent;
  }
  return { counts, eligibleSessions, attendancePercent };
}

function buildReport({ period, conditions = [], students = [], recipientPersonIds = [] }) {
  const rows = students.map((student) => {
    const studentCounts = buildStatusCounts(student.counts);
    const hasData = REPORT_STATUS_KEYS.some((key) => !['notApplicable', 'unmarked'].includes(key) && studentCounts[key] > 0);
    const { matched } = evaluateConditions(studentCounts, conditions);
    const result = matched ? 'flagged' : matched === null ? 'excuseDetailsUnavailable' : !hasData ? 'noData' : conditions.length ? 'clear' : 'monitoring';
    return {
      studentRecordId: student.studentRecordId,
      name: student.name,
      counts: studentCounts,
      attendancePercent: student.attendancePercent ?? null,
      eligibleSessions: student.eligibleSessions || 0,
      attendanceCredit: student.attendanceCredit || 0,
      result: RESULT_LABELS[result]
    };
  }).sort((a, b) => a.name.localeCompare(b.name) || a.studentRecordId.localeCompare(b.studentRecordId));

  return {
    period,
    conditions,
    recipientPersonIds,
    rows,
    rollup: {
      ...summarizeRows(rows),
      flaggedCount: rows.filter((row) => row.result === RESULT_LABELS.flagged).length
    }
  };
}

async function evaluateAttendanceMonitoring({ orgId, rule, asOfDate, reqUser }) {
  const { studentIds, sessionDateRange, statusConditions } = rule.criteria;
  const attendanceReport = require('./studentAttendanceReportService');
  const custom = sessionDateRange.type === 'custom';
  const period = custom
    ? { fromDate: sessionDateRange.startDate, throughDate: sessionDateRange.endDate }
    : await resolveSessionDateRangeBounds({
      orgId,
      throughDate: asOfDate,
      rangeType: sessionDateRange.type,
      daysBeforeToday: sessionDateRange.daysBeforeToday
    });
  const reportEnd = period.throughDate > asOfDate ? asOfDate : period.throughDate;
  const request = { user: reqUser, query: { startDate: period.fromDate, endDate: reportEnd, studentIds } };
  const { students } = reportEnd >= period.fromDate
    ? await attendanceReport.buildStudentAttendanceReportPayload(request, { summaryOnly: true, buildMatrixRequest: buildAttendanceMatrixRequest })
    : { students: await attendanceReport.resolveSelectedStudents(request, studentIds, { orgStudentRecordsOnly: true }) };

  const attendanceMonitoring = buildReport({
    period,
    conditions: statusConditions,
    students,
    recipientPersonIds: rule.managerSummary.recipientPersonIds
  });
  return { attendanceMonitoring };
}

function formatPercent(value) {
  return value == null ? 'N/A' : `${value}%`;
}

function formatStatusCount(counts, key) {
  const value = String(counts[key] ?? '—');
  const excusedKey = `${key}Excused`;
  return Object.hasOwn(counts, excusedKey) ? `${value} (${counts[excusedKey] ?? '—'} excused)` : value;
}

function formatStatusCounts(counts) {
  const values = REPORT_STATUS_KEYS.map((key) => `${ATTENDANCE_MONITORING_STATUSES[key]} ${formatStatusCount(counts, key)}`);
  if (counts.excused > 0) values.push(`${LEGACY_MONITORING_EXCUSE_LABEL} ${counts.excused}`);
  return values.join(' · ');
}

function selectMatchedStudents(report) {
  return report.rows.flatMap((row) => {
    const { matched, matchedConditions } = evaluateConditions(row.counts, report.conditions || []);
    return matched ? [{ ...row, matchedConditions }] : [];
  });
}

function formatMatchedCondition({ status, count, minOccurrences }) {
  return `${getConditionLabel(status)} ${count} recorded (minimum ${minOccurrences})`;
}

function buildStatusCountsHtml(counts) {
  const statuses = REPORT_STATUS_KEYS.map((key) => [
    key, key === 'acf' ? 'ACF' : ATTENDANCE_MONITORING_STATUSES[key]
  ]);
  if (counts.excused > 0) statuses.push(['excused', LEGACY_MONITORING_EXCUSE_LABEL]);
  return statuses.map(([key, label]) => {
    const excusedKey = `${key}Excused`;
    const excused = Object.hasOwn(counts, excusedKey)
      ? ` <span style="color:${NEWS_MUTED};">· ${escapeHtml(String(counts[excusedKey] ?? '—'))} excused</span>` : '';
    return `<span style="display:inline-block;vertical-align:top;margin:0 4px 5px 0;padding:3px 6px;border:1px solid #dae5ef;border-radius:5px;background:#f2f7fc;line-height:1.4;font-size:12px;">`
      + `<span style="display:block;color:${NEWS_MUTED};">${escapeHtml(label)}</span>`
      + `<strong>${escapeHtml(String(counts[key] ?? '—'))}</strong>${excused}</span>`;
  }).join(' ');
}

function buildStudentTableHtml({ rows, rollup, periodLabel, coverage, buttonHtml, empty }) {
  const cellStyle = `padding:10px 8px;border-bottom:1px solid ${NEWS_LINE};`;
  const nameStyle = `${cellStyle}text-align:left;`;
  const attendanceLabel = (value) => `<div style="color:${NEWS_MUTED};font-size:12px;font-weight:400;">${escapeHtml(formatPercent(value))} attendance</div>`;
  const rowHtml = rows.map((row) => {
    const link = row.href
      ? `<div style="margin-top:6px;"><a href="${escapeHtml(row.href)}" title="${escapeHtml(`Open attendance report for ${row.name}`)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:5px 8px;border-radius:5px;background:${NEWS_BLUE};color:#ffffff;font-size:12px;line-height:1.35;font-weight:700;text-decoration:none;">Open report</a></div>`
      : '';
    const matchingConditions = row.matchedConditions.map(({ status, count, minOccurrences }) => (
      `<div style="margin:0 0 6px;padding:4px 6px;border-left:2px solid #368265;background:#edf7f2;color:#215943;font-size:12px;line-height:1.4;">`
      + `<strong>${escapeHtml(getConditionLabel(status))}</strong><br>${escapeHtml(String(count))} recorded<br>Minimum ${escapeHtml(String(minOccurrences))}</div>`
    )).join('');
    return `<tr><th scope="row" valign="top" style="${nameStyle}overflow-wrap:anywhere;">`
      + `<strong>${escapeHtml(row.name)}</strong>${attendanceLabel(row.attendancePercent)}${link}</th>`
      + `<td valign="top" style="${cellStyle}">${buildStatusCountsHtml(row.counts)}</td>`
      + `<td valign="top" style="${cellStyle}">${matchingConditions}</td></tr>`;
  }).join('');
  const periodHeader = periodLabel
    ? `<tr><th colspan="3" style="padding:10px 8px;text-align:left;background:#e1edf8;">${escapeHtml(periodLabel)}`
      + `${coverage ? `<br><small style="color:${NEWS_MUTED};">${escapeHtml(coverage)}</small>` : ''}</th></tr>` : '';
  const totalRow = rollup
    ? `<tr style="background:#edf4fb;"><th scope="row" valign="top" style="${nameStyle}">Matched student totals`
      + (rollup.attendancePercent == null ? '' : attendanceLabel(rollup.attendancePercent))
      + (rollup.eligibleSessions == null ? '' : `<div style="font-size:12px;font-weight:400;color:${NEWS_MUTED};">${rollup.eligibleSessions} eligible sessions</div>`)
      + `</th><td valign="top" style="${cellStyle}">${buildStatusCountsHtml(rollup.counts)}</td>`
      + `<td valign="top" style="${cellStyle}">${rows.length} matched</td></tr>` : '';
  return `<table width="100%" cellpadding="0" cellspacing="0" style="width:100%;border:1px solid ${NEWS_LINE};border-collapse:collapse;font-size:13px;color:${NEWS_INK};">`
    + `<thead>${periodHeader}<tr style="background:#edf4fb;">`
    + '<th scope="col" width="25%" style="padding:8px;text-align:left;">Student</th>'
    + '<th scope="col" style="padding:8px;text-align:left;">Status counts</th>'
    + '<th scope="col" width="31%" style="padding:8px;text-align:left;">Criteria met</th></tr></thead>'
    + `<tbody>${rowHtml || `<tr><td colspan="3" style="${cellStyle}">${empty}</td></tr>`}</tbody>`
    + (rows.length ? `<tfoot>${totalRow}<tr><td colspan="3" style="padding:8px;color:${NEWS_MUTED};font-size:12px;">${STATUS_LEGEND} ACF means Absent Camera Off.</td></tr></tfoot>` : '')
    + '</table>'
    + buttonHtml;
}

function buildReportContext(report, asOfDate = '', baseUrl = '', matchedStudents = selectMatchedStudents(report)) {
  const { period } = report;
  const periodLabel = period.fromDate === period.throughDate ? period.fromDate : `${period.fromDate} to ${period.throughDate}`;
  const coverage = asOfDate && asOfDate < period.throughDate ? `Attendance checked through ${asOfDate}.` : '';
  const empty = report.conditions?.length
    ? 'No students had a confirmed match for this period.'
    : 'No attendance criteria were configured for this run.';
  const { url: origin } = normalizePublicSiteUrl(baseUrl);
  const canLink = origin && period.fromDate && period.throughDate;
  const rows = matchedStudents.map((row) => ({
    ...row,
    href: canLink && row.studentRecordId ? origin + buildStudentAttendanceReportHref(row.studentRecordId, period.fromDate, period.throughDate) : ''
  }));
  const linkedStudents = rows.filter(({ href }) => href).map(({ studentRecordId }) => ({ payload: { studentId: studentRecordId, period } }));
  const allHref = linkedStudents.length ? origin + buildStudentAttendanceReportAllHref(linkedStudents) : '';
  const allLabel = linkedStudents.length === 1 ? 'Open student in attendance report' : 'Open all students in attendance report';
  const buttonHtml = buildEmailButton(allHref, allLabel);
  const studentText = rows.length
    ? rows.map((row) => [
      `${row.name} | ${formatStatusCounts(row.counts)} | ${formatPercent(row.attendancePercent)}`,
      `Criteria met — ${row.matchedConditions.map(formatMatchedCondition).join('; ')}`,
      row.href
    ].filter(Boolean).join('\n')).join('\n\n') : empty;
  const reportLinkText = allHref ? `${allLabel}\n${allHref}` : '';
  const rollup = rows.length === report.rows.length ? report.rollup : summarizeRows(rows);
  const overview = [
    `${rows.length} matched ${rows.length === 1 ? 'student' : 'students'}`,
    rollup.eligibleSessions == null ? '' : `${rollup.eligibleSessions} eligible sessions`,
    rollup.attendancePercent == null ? '' : `${formatPercent(rollup.attendancePercent)} overall attendance`
  ].filter(Boolean).join(' · ');
  const totals = rows.length ? `${overview}\n${formatStatusCounts(rollup.counts)}` : '';
  return {
    PERIOD_LABEL: periodLabel,
    PERIOD_START_DATE: period.fromDate,
    PERIOD_END_DATE: period.throughDate,
    STUDENT_COUNT: report.rows.length,
    FLAGGED_STUDENT_COUNT: rows.length,
    // Saved custom templates may still reference these retired tokens.
    ATTENDANCE_CRITERIA: '',
    ATTENDANCE_CRITERIA_HTML: '',
    ATTENDANCE_REPORT: [[periodLabel, coverage].filter(Boolean).join('\n'), studentText, totals && `Matched student totals\n${totals}`, rows.length ? STATUS_LEGEND : '', reportLinkText].filter(Boolean).join('\n\n'),
    ATTENDANCE_REPORT_HTML: buildStudentTableHtml({ rows, rollup: rows.length ? rollup : null, periodLabel, coverage, buttonHtml, empty }),
    ATTENDANCE_STUDENT_TABLE: [studentText, reportLinkText].filter(Boolean).join('\n\n'),
    ATTENDANCE_STUDENT_TABLE_HTML: buildStudentTableHtml({ rows, buttonHtml, empty }),
    ATTENDANCE_PERIOD_ROLLUP: totals,
    ATTENDANCE_PERIOD_ROLLUP_HTML: rows.length
      ? `<div style="padding:12px 14px;background:#f2f7fc;"><p style="margin:0 0 8px;"><strong>${escapeHtml(overview)}</strong></p>${buildStatusCountsHtml(rollup.counts)}</div>` : ''
  };
}

module.exports = { evaluateAttendanceMonitoring, buildReport, buildReportContext, selectMatchedStudents, describeConditions, formatStatusCount, resolveBodyTemplate, DEFAULT_TEMPLATES };
