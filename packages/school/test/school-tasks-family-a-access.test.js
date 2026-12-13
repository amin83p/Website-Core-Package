'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SECTIONS, OPERATIONS } = require('../config/accessConstants');

const schoolAdminAccessService = require('../MVC/services/school/schoolAdminAccessService');
const taskService = require('../MVC/services/school/taskService');
const accessService = require('../../../MVC/services/security/accessControl');
const adminAuthorityService = require('../../../MVC/services/adminAuthorityService');

const ROOT = path.resolve(__dirname, '..', '..', '..');

test('task list view exposes family A browse controls through canManageAll', () => {
  const listView = fs.readFileSync(
    path.join(ROOT, 'packages/school/MVC/views/school/task/list.ejs'),
    'utf8'
  );
  assert.match(listView, /taskAssignedPersonNameFilter/);
  assert.match(listView, /taskAdminShowAllSwitch/);
  assert.match(listView, /taskOpenPersonFilterPicker/);
});

test('task list view matches list-page shell conventions', () => {
  const listView = fs.readFileSync(
    path.join(ROOT, 'packages/school/MVC/views/school/task/list.ejs'),
    'utf8'
  );
  const controllerSource = fs.readFileSync(
    path.join(ROOT, 'packages/school/MVC/controllers/school/taskController.js'),
    'utf8'
  );
  assert.match(listView, /data-column="title"/);
  assert.match(listView, /partials\/pagination/);
  assert.match(listView, /data-floating-row-actions="true"/);
  assert.match(listView, /manageBtns:\s*taskManageBtns/);
  assert.match(listView, /\/school\/tasks\/routing[\s\S]*Routing Rules/);
  assert.doesNotMatch(listView, /optionalToolbarSecondRow/);
  assert.doesNotMatch(listView, /headerButtons\.push\([\s\S]*\/school\/tasks\/routing/);
  assert.doesNotMatch(listView, /<span id="urlRef" data-id="school\/tasks"/);
  assert.match(controllerSource, /showList[\s\S]*includeModal_Table:\s*true/);
  assert.match(controllerSource, /tableName:\s*'School_Tasks'/);
});

test('isTasksFamilyAViewerAsync returns true for family A evaluation', async () => {
  const originalResolve = adminAuthorityService.resolveAdminAuthorityAsync;
  const originalEvaluate = accessService.evaluateAccess;

  adminAuthorityService.resolveAdminAuthorityAsync = async () => ({
    isSuperAdmin: false,
    isSectionAdmin: false,
    isOperationAdminForRequest: false
  });
  accessService.evaluateAccess = async ({ operationId }) => {
    if (operationId === OPERATIONS.READ) {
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
    const allowed = await schoolAdminAccessService.isTasksFamilyAViewerAsync({
      id: 'USR_A',
      activeOrgId: 'ORG1'
    });
    assert.equal(allowed, true);
  } finally {
    adminAuthorityService.resolveAdminAuthorityAsync = originalResolve;
    accessService.evaluateAccess = originalEvaluate;
  }
});

test('canBrowseAllTasksAsync includes family A when READ_ALL admin viewer is false', async () => {
  const originalAdminViewer = schoolAdminAccessService.isTasksAdminViewer;
  const originalFamilyA = schoolAdminAccessService.isTasksFamilyAViewerAsync;

  schoolAdminAccessService.isTasksAdminViewer = () => false;
  schoolAdminAccessService.isTasksFamilyAViewerAsync = async () => true;

  try {
    assert.equal(await taskService.canBrowseAllTasksAsync({ id: 'USR1' }), true);
  } finally {
    schoolAdminAccessService.isTasksAdminViewer = originalAdminViewer;
    schoolAdminAccessService.isTasksFamilyAViewerAsync = originalFamilyA;
  }
});

test('schoolAdminAccessService exports tasks family A helper', () => {
  assert.equal(typeof schoolAdminAccessService.isTasksFamilyAViewerAsync, 'function');
  assert.equal(typeof taskService.canBrowseAllTasksAsync, 'function');
  assert.match(
    fs.readFileSync(
      path.join(ROOT, 'packages/school/MVC/controllers/school/taskController.js'),
      'utf8'
    ),
    /canBrowseAllTasksAsync/
  );
  assert.match(
    fs.readFileSync(
      path.join(ROOT, 'packages/school/MVC/services/school/schoolAdminAccessService.js'),
      'utf8'
    ),
    /isTasksFamilyAViewerAsync/
  );
});