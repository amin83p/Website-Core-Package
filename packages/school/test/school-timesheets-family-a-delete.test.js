'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const schoolAdminAccessService = require('../MVC/services/school/schoolAdminAccessService');
const accessService = require('../../../MVC/services/security/accessControl');
const adminAuthorityService = require('../../../MVC/services/adminAuthorityService');
const { SECTIONS, OPERATIONS } = require('../config/accessConstants');

const ROOT = path.resolve(__dirname, '..', '..', '..');

test('timesheet routes wire draft delete with family A guard', () => {
  const routes = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/routes/timesheetRoutes.js'), 'utf8');
  assert.match(routes, /requireTimesheetDraftDeleteAccess/);
  assert.match(routes, /ctrl\.deleteDraftTimesheet/);
  assert.match(routes, /ctrl\.getDraftTimesheetDeletePreview/);
});

test('my timesheets and management views expose draft delete actions', () => {
  const listView = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/views/school/timesheet/timesheetList.ejs'), 'utf8');
  const manageView = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/views/school/timesheet/timesheetManage.ejs'), 'utf8');
  assert.match(listView, /canDeleteDraftTimesheet/);
  assert.match(listView, /data-my-delete-draft-period/);
  assert.match(manageView, /CAN_DELETE_DRAFT_TIMESHEET/);
  assert.match(manageView, /data-delete-draft-person/);
  assert.match(listView, /timesheetDraftDeletePreview\.js/);
  assert.match(manageView, /timesheetDraftDeletePreview\.js/);
});

test('draft delete preview script renders manual row table markup', () => {
  const script = fs.readFileSync(
    path.join(ROOT, 'packages/school/public/scripts/timesheetDraftDeletePreview.js'),
    'utf8'
  );
  assert.match(script, /Manual rows to remove/);
  assert.match(script, /confirmDraftTimesheetDelete/);
});

test('canFamilyAAdminDeleteDraftTimesheetAsync is true for family A timesheets access', async () => {
  const originalResolve = adminAuthorityService.resolveAdminAuthorityAsync;
  const originalEvaluate = accessService.evaluateAccess;

  adminAuthorityService.resolveAdminAuthorityAsync = async () => ({
    isSuperAdmin: false,
    isSectionAdmin: false,
    isOperationAdminForRequest: false
  });
  accessService.evaluateAccess = async ({ sectionId, operationId }) => {
    if (sectionId === SECTIONS.SCHOOL_TIMESHEETS && operationId === OPERATIONS.DELETE) {
      return {
        allowed: true,
        scopeId: 'SCP_OWNER',
        adminContext: { isSectionAdmin: true },
        effectiveAccess: { operation: { accessType: 'full_access' } }
      };
    }
    return { allowed: false };
  };

  try {
    assert.equal(await schoolAdminAccessService.canFamilyAAdminDeleteDraftTimesheetAsync({
      id: 'USR_A',
      activeOrgId: 'ORG1'
    }), true);
  } finally {
    adminAuthorityService.resolveAdminAuthorityAsync = originalResolve;
    accessService.evaluateAccess = originalEvaluate;
  }
});

test('assertDraftTimesheetDeletable blocks submitted and manager-approved rows', () => {
  const controllerSource = fs.readFileSync(
    path.join(ROOT, 'packages/school/MVC/controllers/school/timesheetController.js'),
    'utf8'
  );
  assert.match(controllerSource, /function assertDraftTimesheetDeletable/);
  assert.match(controllerSource, /status === 'submitted'/);
  assert.match(controllerSource, /isManagerApproved\(normalized\)/);
  assert.match(controllerSource, /purgeImportedTimesheetRecord/);
  assert.match(controllerSource, /buildDraftTimesheetDeletePreview/);
  assert.match(controllerSource, /exports\.getDraftTimesheetDeletePreview/);
});