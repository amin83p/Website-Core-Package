'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const enginePath = path.join(__dirname, '../MVC/services/school/rollingEnrollmentEngineService.js');
const routesPath = path.join(__dirname, '../MVC/routes/classRoutes.js');
const rollingViewPath = path.join(__dirname, '../MVC/views/school/class/rollingEnrollment.ejs');
const enrollStudentsPath = path.join(__dirname, '../public/scripts/masterScheduleEnrollStudents.js');
const viewerPath = path.join(__dirname, '../public/scripts/masterScheduleViewer.js');
const calendarPath = path.join(__dirname, '../public/scripts/sessionEnrollmentCalendarModal.js');

test('rolling enrollment engine exposes preflight before commit in execute', () => {
  const source = fs.readFileSync(enginePath, 'utf8');
  assert.match(source, /async function preflightRollingEnrollmentExecute/);
  assert.match(source, /await preflightRollingEnrollmentExecute/);
  const executeStart = source.indexOf('async function execute(');
  const preflightCall = source.indexOf('await preflightRollingEnrollmentExecute', executeStart);
  const commitCall = source.indexOf('await commitSessionsBeforeEnrollment', executeStart);
  assert.ok(preflightCall > executeStart && commitCall > preflightCall);
});

test('class routes register rolling-enrollment preflight endpoint', () => {
  const source = fs.readFileSync(routesPath, 'utf8');
  assert.match(source, /rolling-enrollment\/preflight/);
  assert.match(source, /postRollingEnrollmentPreflight/);
});

test('rolling enrollment UI calls preflight before execute', () => {
  const source = fs.readFileSync(rollingViewPath, 'utf8');
  assert.match(source, /rolling-enrollment\/preflight/);
  assert.match(source, /ensureRollingEnrollmentPreflightAllowsSave/);
});

test('master schedule enroll students calls preflight before execute', () => {
  const source = fs.readFileSync(enrollStudentsPath, 'utf8');
  assert.match(source, /rolling-enrollment\/preflight/);
  assert.match(source, /ensureEnrollmentPreflightAllowsExecute/);
});

test('session calendar modal supports delete review kind', () => {
  const source = fs.readFileSync(calendarPath, 'utf8');
  assert.match(source, /reviewKind === 'delete'/);
  assert.match(source, /isSessionDeleteReview/);
});

test('master schedule bulk delete opens session calendar review when available', () => {
  const source = fs.readFileSync(viewerPath, 'utf8');
  assert.match(source, /openScheduleBulkSessionDeleteCalendarReview/);
  assert.match(source, /reviewKind: 'delete'/);
});

test('staged session delete opens calendar delete review', () => {
  const stagingPath = path.join(__dirname, '../public/scripts/masterScheduleViewerStaging.js');
  const source = fs.readFileSync(stagingPath, 'utf8');
  assert.match(source, /openStagedDeleteCalendarReview/);
  assert.match(source, /reviewKind:\s*'delete'/);
});

test('draft save orchestrator validates enrollments before committing staged sessions', () => {
  const orchestratorPath = path.join(__dirname, '../public/scripts/masterScheduleDraftSaveOrchestrator.js');
  const source = fs.readFileSync(orchestratorPath, 'utf8');
  const validateIdx = source.indexOf('validatePendingEnrollmentsForClassWork');
  const warningIdx = source.indexOf('await confirmDraftSavePreflightWarnings', validateIdx);
  const secondLoop = source.indexOf('for (const classWork of classes)', warningIdx);
  const commitInSecond = source.indexOf('commitSessionsForClass', secondLoop);
  assert.ok(validateIdx > 0 && warningIdx > validateIdx && secondLoop > warningIdx && commitInSecond > secondLoop);
  assert.match(source, /phase:\s*'all'/);
  assert.equal(source.match(/postJson\(deps\.SCHEDULE_VALIDATE_PENDING_ENROLL_API/g)?.length, 1);
});

test('bulk delete calendar review uses compact summary panel html', () => {
  const source = fs.readFileSync(viewerPath, 'utf8');
  assert.match(source, /renderBulkSessionDeleteSummaryHtml/);
  assert.match(source, /deleteReviewPanelHtml: renderBulkSessionDeleteSummaryHtml/);
});

test('schedule enroll service exports pending rolling preflight validator', () => {
  const scheduleServicePath = path.join(__dirname, '../MVC/services/school/scheduleEnrollStudentsService.js');
  const source = fs.readFileSync(scheduleServicePath, 'utf8');
  assert.match(source, /validatePendingEnrollmentsRollingPreflight/);
  assert.match(source, /program_registration_outside_cycle/);
});

test('schedule controller supports validate-pending preflight phase', () => {
  const controllerPath = path.join(__dirname, '../MVC/controllers/school/scheduleController.js');
  const source = fs.readFileSync(controllerPath, 'utf8');
  assert.match(source, /phase === 'preflight'/);
});