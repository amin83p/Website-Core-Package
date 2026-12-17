'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const controllerPath = path.join(__dirname, '../MVC/controllers/school/classController.js');
const sessionManagerPath = path.join(__dirname, '../MVC/views/school/class/sessionManager.ejs');
const controllerSource = fs.readFileSync(controllerPath, 'utf8');
const sessionManagerSource = fs.readFileSync(sessionManagerPath, 'utf8');

function sliceBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `markers for ${startMarker}`);
  return source.slice(start, end);
}

test('manageSession builds report conduct roster via buildSessionReportConductUiPayload', () => {
  const block = sliceBetween(controllerSource, 'async function manageSession(req, res)', 'async function prepareSessionReportAssignment');
  assert.match(block, /buildSessionReportConductUiPayload/);
});

test('manageSession passes session into buildEffectiveConductLockPersonIdSet', () => {
  const block = sliceBetween(controllerSource, 'async function manageSession(req, res)', 'async function prepareSessionReportAssignment');
  assert.match(
    block,
    /buildEffectiveConductLockPersonIdSet\(\{[\s\S]*?\bsession,[\s\S]*?reqUser: req\.user/
  );
});

test('saveSessionConduct passes session into buildEffectiveConductLockPersonIdSet', () => {
  const block = sliceBetween(controllerSource, 'async function saveSessionConduct(req, res)', 'async function setSessionLock');
  assert.match(
    block,
    /buildEffectiveConductLockPersonIdSet\(\{[\s\S]*?\bsession,[\s\S]*?reqUser: req\.user/
  );
});

test('legacy manageSession1 and saveSession1 are not exported or defined', () => {
  assert.doesNotMatch(controllerSource, /async function manageSession1\(/);
  assert.doesNotMatch(controllerSource, /async function saveSession1\(/);
  assert.doesNotMatch(controllerSource, /manageSession1,/);
  assert.doesNotMatch(controllerSource, /saveSession1,/);
});

test('listSessionReportInstances and assignReportToSession expose conduct lock payload', () => {
  const listBlock = sliceBetween(controllerSource, 'async function listSessionReportInstances', 'async function getSessionReportGradebookSkillCoverage');
  assert.match(listBlock, /buildSubmittedConductLockApiPayload/);
  assert.match(listBlock, /\.\.\.conductLockPayload/);

  const assignBlock = sliceBetween(controllerSource, 'async function assignReportToSession', 'async function getBookCoveringSummaryForSession');
  assert.match(assignBlock, /buildSubmittedConductLockApiPayload/);
  assert.match(assignBlock, /\.\.\.conductLockPayload/);
});

test('sessionManager syncs conduct lock from report refresh and assignment', () => {
  assert.match(sessionManagerSource, /function applySubmittedConductLockPersonIds/);
  assert.match(sessionManagerSource, /sessionReportConductLockBanner/);
  assert.match(sessionManagerSource, /result\.submittedConductLockPersonIds/);
  assert.match(sessionManagerSource, /markSessionGradebookPendingSave/);
  assert.match(sessionManagerSource, /function isSessionAutosaveDirty/);
  assert.match(sessionManagerSource, /Save session/);
});

test('sessionManager section auto-save wires conduct and tiered gradebook persist', () => {
  assert.match(sessionManagerSource, /async function persistSessionConduct/);
  assert.match(sessionManagerSource, /function mergeConductRosterPayloads/);
  assert.match(sessionManagerSource, /function onConductRatingChanged/);
  assert.match(sessionManagerSource, /Save and close/);
  assert.match(sessionManagerSource, /function scheduleGradebookPersist/);
  assert.match(sessionManagerSource, /scheduleGradebookPersist\(\)/);
  assert.match(sessionManagerSource, /Ratings save automatically/);
  assert.match(sessionManagerSource, /async function persistSessionGradebooks/);
  assert.match(sessionManagerSource, /async function flushPendingGradebookEdits/);
  assert.match(sessionManagerSource, /gradebooks\/save/);
  assert.match(sessionManagerSource, /persistSessionGradebooks\(\{ refreshReports: true/);
  assert.match(sessionManagerSource, /await flushPendingGradebookEdits\(\)/);
  assert.match(sessionManagerSource, /function isSessionAutosaveDirty/);
  assert.doesNotMatch(sessionManagerSource, /gbPersistDebounceTimer/);
  const autosavePayloadBlock = sliceBetween(sessionManagerSource, 'function buildSessionAutosavePayload()', 'function isSessionFormDirty()');
  assert.doesNotMatch(autosavePayloadBlock, /payload\.gradebooks/);
});