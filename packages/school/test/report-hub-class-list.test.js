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
  assert.match(reportHubView, /printClassListHub/);
  assert.match(reportHubView, /hub-class-list-print-page/);
  assert.match(reportHubView, /AppPrintManager\.openHtmlPreview/);
  assert.match(reportHubService, /key === 'class-list'/);
  assert.match(reportHubService, /classListHubService\.buildClassListReport/);
});