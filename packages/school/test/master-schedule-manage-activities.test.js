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
  const manageModal = read('MVC/views/school/schedule/partials/scheduleManageActivitiesModal.ejs');
  assert.match(adminView, /scheduleManageActivitiesModal/);
  assert.match(shell, /data-schedule-admin-action="manage-activities"/);
  assert.match(scripts, /masterScheduleManageActivities\.js/);
  assert.match(manageModal, /modal-dialog-centered/);
});

test('work session schedule tooltips use department name not work session title', () => {
  const viewer = read('public/scripts/masterScheduleViewer.js');
  const activityService = read('MVC/services/school/activityService.js');
  assert.match(viewer, /resolveScheduleWorkSessionDepartmentName/);
  assert.match(viewer, /isWorkSessionScheduleEvent\(event\)[\s\S]*resolveScheduleWorkSessionDepartmentName/);
  assert.match(viewer, /detailParts\.push\(deptHeadline\)/);
  assert.match(viewer, /resolveScheduleWorkSessionAssigneeClockRange/);
  assert.match(activityService, /assigneeStartTime/);
  assert.match(activityService, /entryStartTime/);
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

test('manage activities preview uses assignee clock times on calendar rows', () => {
  const serviceSource = read('MVC/services/school/masterScheduleManageActivitiesService.js');
  assert.match(serviceSource, /resolveAssigneePreviewTimesForPlanRow/);
  assert.match(serviceSource, /assigneesToAdd\[0\][\s\S]*startTime/);
  assert.match(serviceSource, /buildPreviewSessionsFromPlan[\s\S]*resolveAssigneePreviewTimesForPlanRow/);
});

test('manage activities flow force-hides stage overlay after save', () => {
  const clientSource = read('public/scripts/masterScheduleManageActivities.js');
  assert.match(clientSource, /sessionEnrollmentStageModal/);
  assert.match(clientSource, /schedule-stage-overlay-open/);
});

test('manage activities save path resolves holidays on the server and aligns skip flag', () => {
  const serviceSource = read('MVC/services/school/masterScheduleManageActivitiesService.js');
  const clientSource = read('public/scripts/masterScheduleManageActivities.js');
  const utilsSource = read('public/scripts/activityWorkSessionScheduleUtils.js');
  assert.match(serviceSource, /attachHolidayBlockedDates/);
  assert.match(serviceSource, /saveAddAssigneeDraft[\s\S]*attachHolidayBlockedDates/);
  assert.match(clientSource, /enrichScheduleWithHolidays/);
  assert.match(utilsSource, /skipHolidays = options\.skipHolidays !== false/);
});

test('calendar save payload keeps preview slot index zero', () => {
  const clientSource = read('public/scripts/masterScheduleManageActivities.js');
  assert.match(clientSource, /previewSlotIndex\)\s*\n\s*\.filter\(\(slotIndex\)/);
  assert.doesNotMatch(clientSource, /previewSlotIndex\)\s*\n\s*\.filter\(Boolean\)/);
  assert.match(clientSource, /String\(key\)\.trim\(\)/);
  assert.match(clientSource, /dismissManageActivitiesFlowModals/);
});

test('manage activities planner creates posted entries by default', () => {
  const serviceSource = read('MVC/services/school/masterScheduleManageActivitiesService.js');
  assert.match(serviceSource, /newEntryStatus: 'posted'/);
  assert.match(serviceSource, /status: create\.status \|\| 'posted'/);
});

test('first session after Sunday anchor uses next selected weekday', () => {
  const scheduleUtils = require('../public/scripts/activityWorkSessionScheduleUtils.js');
  const dates = scheduleUtils.listTargetDatesFromStageSchedule({
    startDate: '2027-01-03',
    limitMode: 'count',
    count: 1,
    weekdays: [1, 2, 3, 4, 5],
    startTime: '09:00',
    durationHours: 1
  });
  assert.equal(dates[0]?.date, '2027-01-04');
});

test('activity stage list skips blocked holiday dates when skipHolidays is enabled', () => {
  const scheduleUtils = require('../public/scripts/activityWorkSessionScheduleUtils.js');
  const dates = scheduleUtils.listTargetDatesFromStageSchedule({
    startDate: '2026-01-05',
    limitMode: 'count',
    count: 4,
    weekdays: [1, 2, 3, 4, 5],
    startTime: '09:00',
    durationHours: 1,
    skipHolidays: true,
    holidays: new Set(['2026-01-06', '2026-01-07'])
  });
  const tokens = dates.map((row) => row.date);
  assert.ok(tokens.includes('2026-01-05'));
  assert.ok(!tokens.includes('2026-01-06'));
  assert.ok(!tokens.includes('2026-01-07'));
});