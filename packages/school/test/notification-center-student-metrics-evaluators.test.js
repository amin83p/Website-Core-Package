'use strict';

const assert = require('assert');
const test = require('node:test');

process.env.MAIN_SECRET_KEY ||= '0123456789abcdef0123456789abcdef';
process.env.SESSION_SECRET ||= 'fedcba9876543210fedcba9876543210';
process.env.SESSION_ENCRYPTION_KEY ||= '00112233445566778899aabbccddeeff';
process.env.ACTION_STATE_KEY ||= 'ffeeddccbbaa99887766554433221100';

const notificationRuleModel = require('../MVC/models/school/notificationRuleModel');
const registry = require('../MVC/services/school/notificationCenterEvaluatorRegistry');
const studentMetrics = require('../MVC/services/school/notificationCenterStudentMetricsRuleService');

test('notification rule model exposes student metric rule types and labels', () => {
  assert.ok(notificationRuleModel.NOTIFICATION_RULE_TYPES.includes('student_poor_attendance'));
  assert.ok(notificationRuleModel.NOTIFICATION_RULE_TYPES.includes('student_poor_punctuality'));
  assert.equal(
    notificationRuleModel.formatNotificationTokenLabel('student_poor_attendance'),
    'Students with Poor Attendance'
  );
  assert.ok(notificationRuleModel.isStudentMetricRuleType('student_poor_punctuality'));
});

test('normalizeCriteria coerces student poor attendance thresholds', () => {
  const criteria = notificationRuleModel.normalizeCriteria({
    sessionDateRange: { type: 'two_weeks' },
    thresholds: {
      minAbsenceCount: { enabled: 'true', value: '4' },
      maxAttendancePercent: { enabled: false, value: 70 }
    },
    conditionLogic: 'all'
  }, 'student_poor_attendance');

  assert.equal(criteria.sessionDateRange.type, 'two_weeks');
  assert.equal(criteria.conditionLogic, 'all');
  assert.equal(criteria.thresholds.minAbsenceCount.enabled, true);
  assert.equal(criteria.thresholds.minAbsenceCount.value, 4);
  assert.equal(criteria.thresholds.maxAttendancePercent.enabled, false);
});

test('normalizeCriteria coerces student metric departmentIds from array and strings', () => {
  const fromArray = notificationRuleModel.normalizeCriteria({
    sessionDateRange: { type: 'two_weeks' },
    thresholds: { minAbsenceCount: { enabled: true, value: 2 } },
    departmentIds: ['DEPT/B', 'DEPT/A', 'DEPT/B']
  }, 'student_poor_attendance');
  assert.deepEqual(fromArray.departmentIds, ['DEPT/A', 'DEPT/B']);

  const fromString = notificationRuleModel.normalizeCriteria({
    sessionDateRange: { type: 'two_weeks' },
    thresholds: { maxPunctualityPercent: { enabled: true, value: 50 } },
    departmentIds: 'DEPT/X, DEPT/X'
  }, 'student_poor_punctuality');
  assert.deepEqual(fromString.departmentIds, ['DEPT/X']);
});

test('normalizeCriteria coerces student scope and daily session status fields', () => {
  const criteria = notificationRuleModel.normalizeCriteria({
    sessionDateRange: { type: 'two_weeks' },
    thresholds: { minAbsenceCount: { enabled: true, value: 2 } },
    studentIds: ['STU_B', 'STU_A'],
    evaluationMode: 'daily_session_status',
    sessionStatuses: {
      absent: { enabled: true },
      late: { enabled: false },
      leftEarly: { enabled: 'true' },
      present: false
    }
  }, 'student_poor_attendance');

  assert.deepEqual(criteria.studentIds, ['STU_A', 'STU_B']);
  assert.equal(criteria.evaluationMode, 'daily_session_status');
  assert.equal(criteria.sessionStatuses.absent.enabled, true);
  assert.equal(criteria.sessionStatuses.late.enabled, false);
  assert.equal(criteria.sessionStatuses.leftEarly.enabled, true);
  assert.equal(criteria.sessionStatuses.present.enabled, false);
});

test('sanitizeRuleInput requires session statuses for daily student metric rules', () => {
  assert.throws(() => notificationRuleModel.sanitizeRuleInput({
    orgId: 'ORG1',
    label: 'Daily watch',
    ruleType: 'student_poor_attendance',
    criteria: {
      evaluationMode: 'daily_session_status',
      sessionStatuses: {
        absent: { enabled: false },
        late: { enabled: false },
        leftEarly: { enabled: false },
        present: { enabled: false }
      }
    },
    managerSummary: { recipientPersonIds: ['PERSON/1'] }
  }), /session status/i);
});

test('sanitizeRuleInput requires managers and thresholds for student metric rules', () => {
  assert.throws(() => notificationRuleModel.sanitizeRuleInput({
    orgId: 'ORG1',
    label: 'Test',
    ruleType: 'student_poor_attendance',
    criteria: {
      thresholds: { minAbsenceCount: { enabled: true, value: 2 } }
    },
    managerSummary: { enabled: false, recipientPersonIds: [] }
  }), /manager recipient/i);

  assert.throws(() => notificationRuleModel.sanitizeRuleInput({
    orgId: 'ORG1',
    label: 'Test',
    ruleType: 'student_poor_punctuality',
    criteria: {
      thresholds: {
        minLateSessions: { enabled: false, value: 1 },
        minEarlyLeaveSessions: { enabled: false, value: 1 },
        maxPunctualityPercent: { enabled: false, value: 80 }
      }
    },
    managerSummary: { recipientPersonIds: ['PERSON/1'] }
  }), /threshold/i);
});

test('includeExcusedAbsences counts excused absences toward totals and streaks', () => {
  const records = [
    { date: '2026-09-01', sessionId: 'S1', expectedForSession: true, status: 'absent', absenceExcused: true },
    { date: '2026-09-02', sessionId: 'S2', expectedForSession: true, status: 'absent', absenceExcused: true },
    { date: '2026-09-03', sessionId: 'S3', expectedForSession: true, status: 'present' }
  ];
  assert.equal(studentMetrics.countAbsenceSessions(records, { includeExcusedAbsences: false }).length, 0);
  assert.equal(studentMetrics.countAbsenceSessions(records, { includeExcusedAbsences: true }).length, 2);
  assert.equal(studentMetrics.computeMaxConsecutiveAbsenceSessions(records, { includeExcusedAbsences: true }), 2);

  const criteria = {
    includeExcusedAbsences: true,
    conditionLogic: 'any',
    thresholds: { minAbsenceCount: { enabled: true, value: 2 } }
  };
  const metrics = studentMetrics.resolveAbsenceCountMetrics(records);
  assert.equal(studentMetrics.evaluatePoorAttendanceThresholds(metrics, criteria).matches, true);
});

test('computeMaxConsecutiveUnexcusedAbsenceSessions counts session streaks', () => {
  const records = [
    { date: '2026-09-01', sessionId: 'S1', expectedForSession: true, status: 'absent' },
    { date: '2026-09-02', sessionId: 'S2', expectedForSession: true, status: 'absent' },
    { date: '2026-09-03', sessionId: 'S3', expectedForSession: true, status: 'absent' },
    { date: '2026-09-04', sessionId: 'S4', expectedForSession: true, status: 'present' },
    { date: '2026-09-05', sessionId: 'S5', expectedForSession: true, status: 'absent', absenceExcused: true },
    { date: '2026-09-06', sessionId: 'S6', expectedForSession: true, status: 'absent' },
    { date: '2026-09-07', sessionId: 'S7', expectedForSession: true, status: 'absent' }
  ];
  assert.equal(studentMetrics.computeMaxConsecutiveUnexcusedAbsenceSessions(records), 3);
});

test('evaluatePoorAttendanceThresholds respects consecutive absence criterion', () => {
  const criteria = {
    conditionLogic: 'any',
    thresholds: {
      minConsecutiveAbsenceSessions: { enabled: true, value: 3 }
    }
  };
  assert.equal(studentMetrics.evaluatePoorAttendanceThresholds({
    absenceCount: 2,
    maxConsecutiveAbsenceSessions: 2
  }, criteria).matches, false);
  assert.equal(studentMetrics.evaluatePoorAttendanceThresholds({
    absenceCount: 2,
    maxConsecutiveAbsenceSessions: 3
  }, criteria).matches, true);
});

test('evaluatePoorAttendanceThresholds respects AND/OR logic', () => {
  const criteriaAny = {
    conditionLogic: 'any',
    thresholds: {
      minAbsenceCount: { enabled: true, value: 5 },
      maxAttendancePercent: { enabled: true, value: 80 }
    }
  };
  const metricsHitAbsence = { absenceCount: 6, attendanceRollupPercent: 90 };
  const metricsHitPct = { absenceCount: 1, attendanceRollupPercent: 70 };
  const metricsMiss = { absenceCount: 1, attendanceRollupPercent: 95 };

  assert.equal(studentMetrics.evaluatePoorAttendanceThresholds(metricsHitAbsence, criteriaAny).matches, true);
  assert.equal(studentMetrics.evaluatePoorAttendanceThresholds(metricsHitPct, criteriaAny).matches, true);
  assert.equal(studentMetrics.evaluatePoorAttendanceThresholds(metricsMiss, criteriaAny).matches, false);

  const criteriaAll = { ...criteriaAny, conditionLogic: 'all' };
  assert.equal(studentMetrics.evaluatePoorAttendanceThresholds(metricsHitAbsence, criteriaAll).matches, false);
  assert.equal(studentMetrics.evaluatePoorAttendanceThresholds(
    { absenceCount: 6, attendanceRollupPercent: 70 },
    criteriaAll
  ).matches, true);
});

test('evaluatePoorPunctualityThresholds respects AND/OR logic', () => {
  const criteria = {
    conditionLogic: 'any',
    thresholds: {
      minLateSessions: { enabled: true, value: 2 },
      minEarlyLeaveSessions: { enabled: true, value: 2 },
      maxPunctualityPercent: { enabled: true, value: 85 }
    }
  };
  const base = {
    punctuality: {
      lateSessions: 0,
      leftEarlySessions: 0,
      punctualityPercent: 90
    }
  };
  assert.equal(studentMetrics.evaluatePoorPunctualityThresholds({
    ...base,
    punctuality: { ...base.punctuality, lateSessions: 3 }
  }, criteria).matches, true);
  assert.equal(studentMetrics.evaluatePoorPunctualityThresholds({
    ...base,
    punctuality: { ...base.punctuality, punctualityPercent: 70 }
  }, criteria).matches, true);
  assert.equal(studentMetrics.evaluatePoorPunctualityThresholds(base, criteria).matches, false);
});

test('registry exposes student metric evaluators', () => {
  assert.ok(registry.getEvaluator('student_poor_attendance'));
  assert.ok(registry.getEvaluator('student_poor_punctuality'));
});

test('classifySessionRecordStatuses detects absent late and on-time present', () => {
  const absent = { expectedForSession: true, status: 'absent', date: '2026-09-10' };
  assert.ok(studentMetrics.classifySessionRecordStatuses(absent).has('absent'));

  const late = {
    expectedForSession: true,
    status: 'present',
    lateMinutes: 12,
    earlyLeaveMinutes: 0
  };
  const classifiedLate = studentMetrics.classifySessionRecordStatuses(late);
  assert.ok(classifiedLate.has('late'));
  assert.ok(!classifiedLate.has('present'));

  const onTime = {
    expectedForSession: true,
    status: 'present',
    lateMinutes: 0,
    earlyLeaveMinutes: 0
  };
  assert.ok(studentMetrics.classifySessionRecordStatuses(onTime).has('present'));
});

test('evaluatePoorAttendanceThresholds matches metric session status conditions in period', () => {
  const metrics = {
    _rollupRecords: [
      { expectedForSession: true, status: 'absent', date: '2026-09-10', sessionId: 'A1' },
      { expectedForSession: true, status: 'absent', date: '2026-09-11', sessionId: 'A2' },
      {
        expectedForSession: true,
        status: 'present',
        lateMinutes: 10,
        earlyLeaveMinutes: 0,
        date: '2026-09-12',
        sessionId: 'L1'
      }
    ]
  };
  const criteria = {
    metricConditions: [{ status: 'absent', minOccurrences: 2, enabled: true }],
    conditionLogic: 'any',
    thresholds: {
      minAbsenceCount: { enabled: false, value: 1 },
      minConsecutiveAbsenceSessions: { enabled: false, value: 1 },
      maxAttendancePercent: { enabled: false, value: 80 }
    }
  };
  const hit = studentMetrics.evaluatePoorAttendanceThresholds(metrics, criteria);
  assert.equal(hit.matches, true);

  const criteriaLate = {
    metricConditions: [{ status: 'late', minOccurrences: 1, enabled: true }],
    conditionLogic: 'all',
    thresholds: {
      minAbsenceCount: { enabled: true, value: 99 },
      minConsecutiveAbsenceSessions: { enabled: false, value: 1 },
      maxAttendancePercent: { enabled: false, value: 80 }
    }
  };
  const lateHit = studentMetrics.evaluatePoorAttendanceThresholds(metrics, criteriaLate);
  assert.equal(lateHit.matches, false);

  const lateOnly = studentMetrics.evaluatePoorAttendanceThresholds(metrics, {
    ...criteriaLate,
    conditionLogic: 'any'
  });
  assert.equal(lateOnly.matches, true);
});

test('evaluateDailySessionStatus matches enabled statuses on run date only', () => {
  const metrics = {
    _rollupRecords: [
      { expectedForSession: true, status: 'absent', date: '2026-09-10', sessionId: 'S1' },
      { expectedForSession: true, status: 'absent', date: '2026-09-09', sessionId: 'S0' }
    ]
  };
  const criteria = {
    sessionStatuses: { absent: { enabled: true }, late: { enabled: false }, leftEarly: { enabled: false }, present: { enabled: false } }
  };
  const hit = studentMetrics.evaluateDailySessionStatus(metrics, criteria, '2026-09-10');
  assert.equal(hit.matches, true);
  assert.deepEqual(hit.matchedStatuses, ['absent']);
  assert.equal(hit.dailyMatches.length, 1);

  const miss = studentMetrics.evaluateDailySessionStatus(metrics, criteria, '2026-09-11');
  assert.equal(miss.matches, false);
});

test('filterAggregatesByStudentIds limits evaluation rows', () => {
  const aggregates = [
    { studentId: 'STU_A', name: 'A' },
    { studentId: 'STU_B', name: 'B' }
  ];
  const filtered = studentMetrics.filterAggregatesByStudentIds(aggregates, ['STU_B']);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].studentId, 'STU_B');
});

test('resolveStudentMetricTableRow maps daily status payload to table columns', () => {
  const row = studentMetrics.resolveStudentMetricTableRow({
    payload: {
      evaluationMode: 'daily_session_status',
      studentId: 'S1',
      period: { fromDate: '2026-09-10', throughDate: '2026-09-10' },
      name: 'Daily Student',
      matchedStatuses: ['absent', 'late'],
      dailyMatches: [{ sessionId: 'S1' }, { sessionId: 'S2' }],
      metrics: { classNames: ['Homeroom'] }
    }
  }, 'student_poor_attendance', {});
  assert.equal(row.kind, 'daily_status');
  assert.match(row.missedLabel, /Absent/);
  assert.match(row.missedLabel, /Late/);
  assert.equal(row.percentLabel, '2 session(s)');
});

test('resolveStudentMetricTableRow maps attendance payload to table columns', () => {
  const row = studentMetrics.resolveStudentMetricTableRow({
    title: 'Ignored',
    href: '/school/attendances/report?studentId=S1',
    payload: {
      studentId: 'S1',
      period: { fromDate: '2026-01-01', throughDate: '2026-01-31' },
      name: 'Alex Student',
      metrics: {
        absenceCount: 4,
        absenceCountUnexcused: 4,
        attendanceRollupPercent: 72,
        classNames: ['Math 10', 'Science 10']
      }
    }
  }, 'student_poor_attendance', { includeExcusedAbsences: false });
  assert.equal(row.name, 'Alex Student');
  assert.equal(row.missedLabel, '4');
  assert.equal(row.percentLabel, '72%');
  assert.equal(row.classNameLabel, 'Math 10, Science 10');
  assert.match(row.href, /studentIds=S1/);
});

test('buildStudentAttendanceReportHref uses studentIds query param', () => {
  const href = studentMetrics.buildStudentAttendanceReportHref('STU_1', '2026-01-01', '2026-01-31');
  assert.match(href, /studentIds=STU_1/);
  assert.doesNotMatch(href, /studentId=STU_1(?:&|$)/);
});

test('buildStudentAttendanceReportAllHref joins student ids for one report load', () => {
  const href = studentMetrics.buildStudentAttendanceReportAllHref([
    { id: 'A', payload: { studentId: 'STU_A', period: { fromDate: '2026-02-01', throughDate: '2026-02-28' } } },
    { id: 'B', payload: { studentId: 'STU_B', period: { fromDate: '2026-02-01', throughDate: '2026-02-28' } } }
  ]);
  assert.match(href, /studentIds=STU_A%2CSTU_B|studentIds=STU_B%2CSTU_A/);
  assert.match(href, /startDate=2026-02-01/);
  assert.match(href, /endDate=2026-02-28/);
});

test('evaluateStudentPoorAttendance returns no findings without managers', async () => {
  const result = await studentMetrics.evaluateStudentPoorAttendance({
    orgId: 'ORG_NONEXISTENT',
    rule: {
      criteria: {
        sessionDateRange: { type: 'this_week' },
        thresholds: { minAbsenceCount: { enabled: true, value: 1 } },
        conditionLogic: 'any'
      },
      managerSummary: { recipientPersonIds: [] }
    },
    asOfDate: '2026-09-15',
    reqUser: { activeOrgId: 'ORG_NONEXISTENT' }
  });
  assert.deepEqual(result.findings, []);
  assert.equal(result.metadata?.skipped, 'no_managers');
});