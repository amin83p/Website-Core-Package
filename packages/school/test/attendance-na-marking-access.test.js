'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const sessionAccessPolicyService = require('../MVC/services/school/sessionAccessPolicyService');
const attendanceNaMarkingAccessService = require('../MVC/services/school/attendanceNaMarkingAccessService');

const ROOT = path.join(__dirname, '..');

test('naMarkingAccess defaults require admin for voluntary N/A', () => {
  const defaults = sessionAccessPolicyService.DEFAULT_POLICY.naMarkingAccess;
  assert.equal(defaults.restrictManualNaMarking, true);
  assert.equal(defaults.allowAdminFamilyA, true);
  assert.equal(defaults.allowAdminFamilyB, true);
});

test('normalizeNaMarkingAccess coerces flags and fills defaults', () => {
  const normalized = sessionAccessPolicyService.normalizeNaMarkingAccess({
    restrictManualNaMarking: false,
    allowAdminFamilyA: 0,
    allowAdminFamilyB: 'yes'
  });
  assert.equal(normalized.restrictManualNaMarking, false);
  assert.equal(normalized.allowAdminFamilyA, false);
  assert.equal(normalized.allowAdminFamilyB, true);
});

test('normalizePolicyFromStored includes naMarkingAccess', () => {
  const policy = sessionAccessPolicyService.normalizePolicyFromStored({
    naMarkingAccess: { restrictManualNaMarking: false }
  });
  assert.equal(policy.naMarkingAccess.restrictManualNaMarking, false);
  assert.equal(policy.naMarkingAccess.allowAdminFamilyA, true);
});

test('isManualNaStatusChange detects crossings involving not_applicable', () => {
  const { isManualNaStatusChange } = attendanceNaMarkingAccessService;
  assert.equal(isManualNaStatusChange({ priorStatus: 'present', nextStatus: 'present' }), false);
  assert.equal(isManualNaStatusChange({ priorStatus: 'present', nextStatus: 'not_applicable' }), true);
  assert.equal(isManualNaStatusChange({ priorStatus: 'not_applicable', nextStatus: 'absent' }), true);
  assert.equal(isManualNaStatusChange({ priorStatus: 'n/a', nextStatus: 'late' }), true);
  assert.equal(isManualNaStatusChange({ priorStatus: 'late', nextStatus: 'N/A' }), true);
});

test('canMarkManualNa skips admin check when restriction is disabled', async () => {
  const allowed = await attendanceNaMarkingAccessService.canMarkManualNa({
    reqUser: { id: 'teacher-1' },
    policy: { restrictManualNaMarking: false },
    ipAddress: ''
  });
  assert.equal(allowed, true);
});

test('canMarkManualNa denies without a user when restriction is enabled', async () => {
  const allowed = await attendanceNaMarkingAccessService.canMarkManualNa({
    policy: sessionAccessPolicyService.DEFAULT_POLICY.naMarkingAccess,
    ipAddress: ''
  });
  assert.equal(allowed, false);
});

test('assertCanMarkManualNa throws the shared denial message', async () => {
  await assert.rejects(
    () => attendanceNaMarkingAccessService.assertCanMarkManualNa({
      policy: sessionAccessPolicyService.DEFAULT_POLICY.naMarkingAccess
    }),
    (error) => {
      assert.equal(error.statusCode, 403);
      assert.equal(error.message, attendanceNaMarkingAccessService.MANUAL_NA_DENIED_MESSAGE);
      return true;
    }
  );
});

test('attendance surfaces expose CAN_MARK_MANUAL_NA or canMarkManualNa', () => {
  const sessionManager = fs.readFileSync(path.join(ROOT, 'MVC/views/school/class/sessionManager.ejs'), 'utf8');
  const matrixViewer = fs.readFileSync(path.join(ROOT, 'MVC/views/school/attendance/attendanceViewer.ejs'), 'utf8');
  const sarViewer = fs.readFileSync(path.join(ROOT, 'MVC/views/school/attendance/studentAttendanceReportViewer.ejs'), 'utf8');
  const settings = fs.readFileSync(path.join(ROOT, 'MVC/views/school/settings/index.ejs'), 'utf8');
  assert.match(sessionManager, /window\.canMarkManualNa/);
  assert.match(matrixViewer, /window\.CAN_MARK_MANUAL_NA/);
  assert.match(sarViewer, /window\.CAN_MARK_MANUAL_NA/);
  assert.match(settings, /naMarkingAccess/);
});

test('controllers enforce manual N/A on save paths', () => {
  const classController = fs.readFileSync(path.join(ROOT, 'MVC/controllers/school/classController.js'), 'utf8');
  const attendanceController = fs.readFileSync(path.join(ROOT, 'MVC/controllers/school/attendanceController.js'), 'utf8');
  assert.match(classController, /attendanceNaMarkingAccessService\.assertCanMarkManualNa/);
  assert.match(classController, /isManualNaStatusChange/);
  assert.match(attendanceController, /attendanceNaMarkingAccessService\.assertCanMarkManualNa/);
});