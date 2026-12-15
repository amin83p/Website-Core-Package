'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const classListHubService = require('../MVC/services/school/classListHubService');
const enrollmentCompletionsHubService = require('../MVC/services/school/enrollmentCompletionsHubService');
const { getApplicabilityState } = require('../MVC/services/school/classEnrollmentSessionApplicabilityService');

const reportHubView = fs.readFileSync(
  path.join(__dirname, '..', 'MVC', 'views', 'school', 'reportHub.ejs'),
  'utf8'
);
const reportHubService = fs.readFileSync(
  path.join(__dirname, '..', 'MVC', 'services', 'school', 'schoolReportHubService.js'),
  'utf8'
);

test('normalizeEnrollmentScope defaults to valid_in_month', () => {
  assert.equal(classListHubService.normalizeEnrollmentScope(''), classListHubService.VALID_IN_MONTH_SCOPE);
  assert.equal(classListHubService.normalizeEnrollmentScope('all'), classListHubService.ALL_ENROLLMENTS_SCOPE);
  assert.equal(classListHubService.normalizeEnrollmentScope('ALL'), classListHubService.ALL_ENROLLMENTS_SCOPE);
  assert.equal(
    classListHubService.normalizeEnrollmentScope('valid_on_date'),
    classListHubService.VALID_ON_DATE_SCOPE
  );
});

test('isPlanningIncludedOnDate checks planning window only', () => {
  const planning = { status: 'planning', startDate: '2026-06-01', endDate: '2026-06-30' };
  assert.equal(classListHubService.isPlanningIncludedOnDate(planning, '2026-06-15'), true);
  assert.equal(classListHubService.isPlanningIncludedOnDate(planning, '2026-07-01'), false);
  assert.equal(classListHubService.isPlanningIncludedOnDate({ status: 'active', startDate: '2026-06-01' }, '2026-06-15'), false);
});

test('hasApplicableSessionOnDate respects applicability on sessions that day', () => {
  const daySessions = [{ id: 'SES/1', date: '2026-06-15' }];
  const stateByKey = new Map();
  const personId = 'PERSON/1';
  const periodId = 'PER/1';
  stateByKey.set(`${personId}::SES/1`, { expected: true, periodId });

  assert.equal(
    classListHubService.hasApplicableSessionOnDate({
      stateByKey,
      daySessions,
      studentPersonId: personId,
      periodId
    }),
    true
  );

  stateByKey.set(`${personId}::SES/1`, { expected: false, periodId });
  assert.equal(
    classListHubService.hasApplicableSessionOnDate({
      stateByKey,
      daySessions,
      studentPersonId: personId,
      periodId
    }),
    false
  );
});

test('isValidEnrollmentOnAsOfDate uses enrollment window when no session that day', () => {
  const period = {
    id: 'PER/1',
    status: 'active',
    startDate: '2026-06-01',
    endDate: '2026-12-31',
    studentId: 'STU/1'
  };
  const enrichedPeriods = [period];
  const studentToPersonMap = new Map([['STU/1', 'PERSON/1']]);
  const args = {
    period,
    asOfDate: '2026-06-15',
    daySessions: [],
    stateByKey: new Map(),
    studentPersonId: 'PERSON/1',
    enrichedPeriods,
    studentToPersonMap,
    activeOrgId: ''
  };
  assert.equal(classListHubService.isValidEnrollmentOnAsOfDate(args), true);
  assert.equal(classListHubService.isValidEnrollmentOnAsOfDate({ ...args, asOfDate: '2025-12-31' }), false);
});

test('isValidEnrollmentOnAsOfDate requires applicability when a session exists that day', () => {
  const period = {
    id: 'PER/1',
    status: 'active',
    startDate: '2026-06-01',
    endDate: '2026-12-31',
    studentId: 'STU/1'
  };
  const daySessions = [{ id: 'SES/1', date: '2026-06-15' }];
  const stateByKey = new Map();
  const args = {
    period,
    asOfDate: '2026-06-15',
    daySessions,
    stateByKey,
    studentPersonId: 'PERSON/1',
    enrichedPeriods: [period],
    studentToPersonMap: new Map([['STU/1', 'PERSON/1']]),
    activeOrgId: ''
  };
  assert.equal(classListHubService.isValidEnrollmentOnAsOfDate(args), false);

  stateByKey.set('PERSON/1::SES/1', { expected: true, periodId: 'PER/1' });
  assert.equal(classListHubService.isValidEnrollmentOnAsOfDate({ ...args, stateByKey }), true);
});

test('formatAsOfDateLabel formats UTC calendar dates', () => {
  assert.match(classListHubService.formatAsOfDateLabel('2026-06-15'), /June 15, 2026/);
});

test('periodOverlapsMonth checks enrollment window against calendar month', () => {
  const month = enrollmentCompletionsHubService.parseMonthKey('2026-06');
  assert.ok(month);
  assert.equal(
    classListHubService.periodOverlapsMonth('2026-06-01', '2026-06-30', month.monthStart, month.monthEnd),
    true
  );
  assert.equal(
    classListHubService.periodOverlapsMonth('2026-07-01', '2026-07-15', month.monthStart, month.monthEnd),
    false
  );
  assert.equal(
    classListHubService.periodOverlapsMonth('2026-05-20', '2026-06-10', month.monthStart, month.monthEnd),
    true
  );
});

test('hasApplicableSessionInMonth respects applicability state in month sessions', () => {
  const monthSessions = [{ id: 'SES/1', date: '2026-06-15' }];
  const stateByKey = new Map();
  const personId = 'PERSON/1';
  const periodId = 'PER/1';
  const key = `${personId}::SES/1`;
  stateByKey.set(key, { expected: true, periodId });

  assert.equal(
    classListHubService.hasApplicableSessionInMonth({
      stateByKey,
      monthSessions,
      studentPersonId: personId,
      periodId
    }),
    true
  );

  stateByKey.set(key, { expected: false, periodId });
  assert.equal(
    classListHubService.hasApplicableSessionInMonth({
      stateByKey,
      monthSessions,
      studentPersonId: personId,
      periodId
    }),
    false
  );

  assert.equal(getApplicabilityState instanceof Function, true);
});

test('isPeriodIncludedForClassList excludes planning and supports all scope completed', () => {
  assert.equal(
    classListHubService.isPeriodIncludedForClassList({ status: 'planning' }, classListHubService.VALID_IN_MONTH_SCOPE),
    false
  );
  assert.equal(
    classListHubService.isPeriodIncludedForClassList({ status: 'planning' }, classListHubService.ALL_ENROLLMENTS_SCOPE),
    false
  );
  assert.equal(
    classListHubService.isPeriodIncludedForClassList({ status: 'completed' }, classListHubService.ALL_ENROLLMENTS_SCOPE),
    true
  );
  assert.equal(
    classListHubService.isPeriodIncludedForClassList({ status: 'planned' }, classListHubService.ALL_ENROLLMENTS_SCOPE),
    true
  );
  assert.equal(
    classListHubService.isPeriodIncludedForClassList({ status: 'draft' }, classListHubService.ALL_ENROLLMENTS_SCOPE),
    false
  );
});

test('formatConsumedLabel mirrors rolling consumed display', () => {
  assert.equal(classListHubService.formatConsumedLabel({ consumedSessionCount: 3, targetHours: 0 }), '3');
  assert.equal(
    classListHubService.formatConsumedLabel({
      consumedSessionCount: 3,
      consumedHours: 12,
      targetHours: 40
    }),
    '3 (12.0 hr)'
  );
  assert.equal(classListHubService.formatConsumedLabel({}), '—');
});

test('report hub wires Class List workspace', () => {
  assert.match(reportHubView, /data-hub-workspace-section="class-list"/);
  assert.match(reportHubView, /renderClassListWorkspace/);
  assert.match(reportHubView, /hubClassListAsOfDate/);
  assert.match(reportHubView, /valid_on_date/);
  assert.match(reportHubView, /printClassListHub/);
  assert.match(reportHubView, /hub-class-list-print-page/);
  assert.match(reportHubView, /AppPrintManager\.openHtmlPreview/);
  assert.match(reportHubService, /key === 'class-list'/);
  assert.match(reportHubService, /classListHubService\.buildClassListReport/);
  assert.match(reportHubService, /asOfDate/);
});