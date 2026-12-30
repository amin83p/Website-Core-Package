'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

test('schedule routes expose manage activities APIs', () => {
  const routeSource = read('MVC/routes/scheduleRoutes.js');
  assert.match(routeSource, /\/api\/manage-activities\/person-summary/);
  assert.match(routeSource, /\/api\/manage-activities\/activity-options/);
  assert.match(routeSource, /\/api\/manage-activities\/add-assignee\/preview/);
  assert.match(routeSource, /\/api\/manage-activities\/add-assignee\/save-draft/);
  assert.match(routeSource, /getManageActivitiesPersonSummary/);
  assert.match(routeSource, /postManageActivitiesAddAssigneeSaveDraft/);
});

test('admin schedule bundle includes manage activities UI and scripts', () => {
  const adminView = read('MVC/views/school/schedule/personScheduleAdmin.ejs');
  const shell = read('MVC/views/school/schedule/partials/personScheduleCalendarShell.ejs');
  const scripts = read('MVC/views/school/schedule/partials/personScheduleScriptsAdmin.ejs');
  assert.match(adminView, /scheduleManageActivitiesModal/);
  assert.match(shell, /data-schedule-admin-action="manage-activities"/);
  assert.match(scripts, /masterScheduleManageActivities\.js/);
});

test('master schedule viewer wires manage activities module', () => {
  const viewer = read('public/scripts/masterScheduleViewer.js');
  assert.match(viewer, /installMasterScheduleManageActivities/);
  assert.match(viewer, /bindManageActivitiesRail/);
  assert.match(viewer, /manage-activities/);
  assert.match(viewer, /school_activity_draft/);
});

test('client config exposes manage activities API URLs', () => {
  const configSource = read('MVC/services/school/masterScheduleViewerClientConfig.js');
  assert.match(configSource, /canManageActivityAssignees/);
  assert.match(configSource, /manageActivitiesPersonSummary/);
  assert.match(configSource, /manageActivitiesAddAssigneeSaveDraft/);
});