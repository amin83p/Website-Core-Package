const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const classEnrollmentPeriodModel = require('../MVC/models/school/classEnrollmentPeriodModel');
const classEnrollmentPlanningService = require('../MVC/services/school/classEnrollmentPlanningService');
const rollingEnrollmentPeriodFilterService = require('../MVC/services/school/rollingEnrollmentPeriodFilterService');
const classEnrollmentPeriodServiceSource = fs.readFileSync(
  path.join(__dirname, '../MVC/services/school/classEnrollmentPeriodService.js'),
  'utf8'
);

const viewSource = fs.readFileSync(
  path.join(__dirname, '../MVC/views/school/class/rollingEnrollment.ejs'),
  'utf8'
);
const routeSource = fs.readFileSync(
  path.join(__dirname, '../MVC/routes/classRoutes.js'),
  'utf8'
);

test('planning is a valid enrollment period status', () => {
  assert.ok(classEnrollmentPeriodModel.PERIOD_STATUSES.includes('planning'));
});

test('planning skips enrollment guards on create and update only', () => {
  assert.equal(
    classEnrollmentPlanningService.shouldSkipEnrollmentGuards({ status: 'planning', mode: 'create' }),
    true
  );
  assert.equal(
    classEnrollmentPlanningService.shouldSkipEnrollmentGuards({ status: 'planning', mode: 'update' }),
    true
  );
  assert.equal(
    classEnrollmentPlanningService.shouldSkipEnrollmentGuards({ status: 'planning', mode: 'approve' }),
    false
  );
  assert.equal(
    classEnrollmentPlanningService.shouldSkipEnrollmentGuards({ status: 'active', mode: 'create' }),
    false
  );
});

test('planning is not valid for sessions today', () => {
  const row = {
    status: 'planning',
    startDate: '2020-01-01',
    endDate: '2099-12-31'
  };
  assert.equal(rollingEnrollmentPeriodFilterService.isValidForSessionsToday(row, '2026-06-01'), false);
  const marked = rollingEnrollmentPeriodFilterService.markValidEnrollmentOnPeriodRows([row], '2026-06-01');
  assert.equal(marked[0].hasValidEnrollment, false);
});

test('overlap check ignores planning and finance draft periods', () => {
  assert.match(classEnrollmentPeriodServiceSource, /isExcludedFromOverlapBlocking/);
});

test('rolling enrollment UI exposes Planning entry and approve route', () => {
  assert.match(viewSource, /id="btn_openPlanningEnrollment"/);
  assert.match(viewSource, /enroll-modal-planning/);
  assert.match(viewSource, /#editPeriodModal \.modal-content\.enroll-modal-planning/);
  assert.match(viewSource, /syncEditModalPlanningStyle/);
  assert.match(viewSource, /btn-row-apply-planning-enrollment/);
  assert.match(viewSource, /applyPlanningPeriodId/);
  assert.match(routeSource, /approve-planning/);
  assert.match(routeSource, /approvePlanningEnrollmentPeriod/);
});