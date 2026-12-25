const assert = require('assert');
const fs = require('fs');
const path = require('path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');

process.env.MAIN_SECRET_KEY ||= '0123456789abcdef0123456789abcdef';
process.env.SESSION_SECRET ||= 'fedcba9876543210fedcba9876543210';
process.env.SESSION_ENCRYPTION_KEY ||= '00112233445566778899aabbccddeeff';
process.env.ACTION_STATE_KEY ||= 'ffeeddccbbaa99887766554433221100';
process.env.DATA_BACKEND = 'json';
process.env.DATA_BACKEND_STRICT = 'false';

function readText(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function readJson(relativePath) {
  return JSON.parse(readText(relativePath));
}

test('School activities manifest declares section, symbol, navigation, data entities, and staff grants', () => {
  const manifest = readJson('packages/school/package.manifest.json');
  const section = (manifest.sections || []).find((row) => row.id === '555012');
  assert.ok(section, 'section 555012 should be declared');
  assert.equal(section.name, 'SCHOOL_ACTIVITIES');
  assert.equal(section.homeURL, '/school/activities');
  assert.equal(section.trackState, true);

  const academia = (manifest.sections || []).find((row) => row.name === 'SCHOOL_ACADEMIA');
  assert.ok((academia.subsections || []).some((row) => row.id === '555012'), 'section should be under SCHOOL_ACADEMIA');
  assert.ok((academia.subsections || []).some((row) => row.id === '445580'), 'teaching outlines should remain under SCHOOL_ACADEMIA');

  const symbol = (manifest.symbols || []).find((row) => row.id === 'SYM_SYSTEM_062');
  assert.ok(symbol, 'symbol SYM_SYSTEM_062 should be declared');
  assert.equal(symbol.name, 'SCHOOL_ACTIVITIES');
  assert.equal(symbol.orgId, 'SYSTEM');
  assert.deepEqual(symbol.tags, ['SCHOOL_ACTIVITIES', '555012']);

  assert.ok((manifest.menuEntries || []).some((row) => row.id === 'school-menu-activities' && row.href === '/school/activities'));
  assert.ok((manifest.dashboardEntries || []).some((row) => row.id === 'school-dashboard-activities' && row.href === '/school/activities'));
  assert.ok((manifest.seeders || []).some((row) => row.id === 'school-activities-section' && row.run === 'seeders/school-activities-section-run.js'));
  assert.ok((manifest.dataEntities || []).some((row) => row.entityType === 'activityCategories' && row.collectionName === 'schoolActivityCategories'));
  assert.ok((manifest.dataEntities || []).some((row) => row.entityType === 'activities' && row.collectionName === 'schoolActivities'));

  const profile = (manifest.accesses || []).find((row) => row.name === 'SCHOOL_STAFF');
  assert.ok(profile, 'SCHOOL_STAFF profile should exist');
  const grant = (profile.sections || []).find((row) => row.sectionId === '555012');
  assert.ok(grant, 'SCHOOL_STAFF should include school activities section');
  assert.equal(grant.adminAccess, false);
  assert.deepEqual((grant.operations || []).map((row) => `${row.operationId}:${row.scopeId}`), [
    'OP1001:SCP_ORG',
    'OP1002:SCP_ORG',
    'OP1003:SCP_ORG',
    'OP1004:SCP_ORG',
    'OP1005:SCP_ORG'
  ]);

  const academiaGrant = (profile.sections || []).find((row) => row.sectionId === '139382');
  assert.ok(academiaGrant, 'SCHOOL_STAFF should include SCHOOL_ACADEMIA navigator section');
  assert.deepEqual(academiaGrant.operations || [], []);

  const sectionIds = new Set();
  for (const row of manifest.sections || []) {
    const id = String(row?.id || '').trim();
    if (!id) continue;
    assert.ok(!sectionIds.has(id), `duplicate school section id ${id} on ${row.name}`);
    sectionIds.add(id);
  }
  const operationIds = new Set();
  for (const row of manifest.operations || []) {
    const id = String(row?.id || '').trim();
    if (!id) continue;
    assert.ok(!operationIds.has(id), `duplicate school operation id ${id} on ${row.name}`);
    operationIds.add(id);
  }
});

test('School activities package route, repository, service, views, and seed script are wired', () => {
  const schoolRoute = readText('packages/school/MVC/routes/schoolMainRoute.js');
  assert.match(schoolRoute, /router\.use\('\/activities', require\('\.\/activityRoutes'\)\)/);

  const activityRoute = readText('packages/school/MVC/routes/activityRoutes.js');
  assert.match(activityRoute, /SECTIONS\.SCHOOL_ACTIVITIES/);
  assert.match(activityRoute, /router\.get\('\/api\/eligible-persons'/);
  assert.match(activityRoute, /router\.get\('\/categories'/);

  const dataService = readText('packages/school/MVC/services/school/schoolDataService.js');
  assert.match(dataService, /activityCategories: \{ repository: schoolRepositories\.activityCategories \}/);
  assert.match(dataService, /activities: \{ repository: schoolRepositories\.activities \}/);

  const repo = readText('packages/school/MVC/repositories/school/index.js');
  assert.match(repo, /collectionName: 'schoolActivityCategories'/);
  assert.match(repo, /collectionName: 'schoolActivities'/);
  assert.match(repo, /assertQueryableCrudRepository\('schoolRepositories\.activities'/);

  const scheduleController = readText('packages/school/MVC/controllers/school/scheduleController.js');
  assert.match(scheduleController, /activityService\.getScheduleEventsForPerson/);

  const timesheetController = readText('packages/school/MVC/controllers/school/timesheetController.js');
  assert.match(timesheetController, /activityService\.getTimesheetEntriesForPerson/);
  assert.match(timesheetController, /activityLiveSessions/);
  assert.match(timesheetController, /mergedLiveSessions/);

  const timesheetEditor = readText('packages/school/MVC/views/school/timesheet/timesheetEditor.ejs');
  assert.match(timesheetEditor, /isSchoolActivity === true/);
  assert.match(timesheetEditor, /startsWith\('act-'\)/);

  const timesheetModel = readText('packages/school/MVC/models/school/timesheetModel.js');
  assert.match(timesheetModel, /isSchoolActivity/);
  assert.match(timesheetModel, /compensationLookup/);

  assert.ok(fs.existsSync(path.join(ROOT, 'packages/school/MVC/views/school/activity/activityList.ejs')));
  assert.ok(fs.existsSync(path.join(ROOT, 'packages/school/MVC/views/school/activity/activityForm.ejs')));
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts/mongo-railway/insert-school-activities-section.mongosh.js')));
  assert.ok(fs.existsSync(path.join(ROOT, 'packages/school/scripts/maintenance/insert-school-activities-section.mongosh.js')));
});

test('School activities are available in Master Hub with filter metadata', () => {
  const masterHubRoute = readText('packages/school/MVC/routes/schoolMasterAcademiaHubRoutes.js');
  assert.match(masterHubRoute, /SECTIONS\.SCHOOL_ACTIVITIES/);
  assert.match(masterHubRoute, /router\.get\('\/api\/workspace\/:sectionKey'/);

  const masterHubService = readText('packages/school/MVC/services/school/schoolMasterAcademiaHubService.js');
  assert.match(masterHubService, /const activityService = require\('\.\/activityService'\)/);
  assert.match(masterHubService, /if \(key === 'activities'\)/);
  assert.match(masterHubService, /sectionId: SECTIONS\.SCHOOL_ACTIVITIES/);
  assert.match(masterHubService, /activityService\.listActivities/);
  assert.match(masterHubService, /activityService\.listActivityCategories/);
  assert.match(masterHubService, /function normalizeActivityRows/);
  assert.match(masterHubService, /function activityMatchesFilters/);
  assert.match(masterHubService, /categoryOptions/);
  assert.match(masterHubService, /departmentOptions/);
  assert.match(masterHubService, /statusOptions/);
  assert.match(masterHubService, /scopeOptions/);
  assert.match(masterHubService, /paidOptions/);
  assert.match(masterHubService, /assigneePersonId/);
  assert.match(masterHubService, /dateFrom/);
  assert.match(masterHubService, /dateTo/);

  const masterHubView = readText('packages/school/MVC/views/school/masterAcademiaHub.ejs');
  assert.match(masterHubView, /data-hub-workspace-section="activities"/);
  assert.match(masterHubView, /endpoint: '\/school\/master-hub\/api\/workspace\/activities'/);
  assert.match(masterHubView, /function renderActivityWorkspace/);
  assert.match(masterHubView, /function renderActivityRows/);
  assert.match(masterHubView, /function appendActivityWorkspaceQuery/);
  assert.match(masterHubView, /hubActivityCategoryId/);
  assert.match(masterHubView, /hubActivityDepartmentId/);
  assert.match(masterHubView, /hubActivityStatus/);
  assert.match(masterHubView, /hubActivityVisibilityScope/);
  assert.match(masterHubView, /hubActivityPaid/);
  assert.match(masterHubView, /hubActivityDateFrom/);
  assert.match(masterHubView, /hubActivityDateTo/);
  assert.match(masterHubView, /hubActivityOpenAssigneePicker/);
  assert.match(masterHubView, /\/school\/activities\/api\/eligible-persons/);
  assert.match(masterHubView, /data-hub-activity-load/);
  assert.match(masterHubView, /workspaceToolbarHtml\('activities'/);
});



test('School activities attendee picker and save path preserve selected attendees and roles', () => {
  const service = readText('packages/school/MVC/services/school/activityService.js');
  assert.match(service, /activityModel\.sanitizeActivityPayload/);
  assert.match(service, /normalizeActivityRecord/);
  assert.match(service, /enrichActivityAttendeeNames/);
  assert.match(service, /parseJsonArray\(activity\.attendees\)/);
  assert.match(service, /isPersonEligibleForActivity/);
  assert.match(service, /isPersonEligibleForEntry/);
  assert.match(service, /allowedPersonIds/);
  assert.match(service, /excludedPersonIds/);
  assert.match(service, /readRoles\('students'/);
  assert.match(service, /add\('student', row\)/);
  assert.match(service, /readRoles\('teachers'/);
  assert.match(service, /readRoles\('staff'/);
  assert.match(service, /normalizeActivityVisibilityScope/);
  assert.match(service, /visibilityScope: activity\.visibilityScope/);

  const model = readText('packages/school/MVC/models/school/activityModel.js');
  assert.match(model, /const rolesSource = Array\.isArray\(input\.roles\)/);
  assert.match(model, /roles: roles\.length \? roles : \[role\]/);
  assert.match(model, /public.*school/);
  assert.match(model, /private.*individual/);

  const form = readText('packages/school/MVC/views/school/activity/activityForm.ejs');
  assert.match(form, /multiselect: true/);
  assert.match(form, /renderRoleSelect/);
  assert.match(form, /pickDefaultRole/);
  assert.match(form, /safeShowMessage/);
  assert.match(form, /buildPersonDisplayName/);
  assert.doesNotMatch(form, /window\.alert|\balert\(/);
  assert.match(form, /activityAttendeesInput/);
  assert.match(form, /activityAllowedPersonIdsInput/);
  assert.match(form, /activityExcludedPersonIdsInput/);
  assert.match(form, /activityAllowedPersonsSelectBtn/);
  assert.match(form, /activityExcludedPersonsSelectBtn/);
  assert.match(form, /excludePersonFromSelectedEntry/);
  assert.match(form, /openEntryExcludedPersonPicker/);
  assert.match(form, /renderScopePersonControls/);
  assert.match(form, /name="allowedPersonIds"/);
  assert.match(form, /name="excludedPersonIds"/);
  assert.match(form, /name="visibilityScope"/);
  assert.match(form, /School \/ Public/);
  assert.match(form, /Individual \/ Assigned people only/);
  assert.match(form, /activityEntriesTable/);
  assert.match(form, /activityEntriesTbody/);
  assert.match(form, /activity-entry-sortable/);
  assert.match(form, /sortActivityEntries/);
  assert.match(form, /compareActivityEntries/);
  assert.match(form, /bindActivityEntrySortHeaders/);
  assert.match(form, /entrySortState/);
  assert.match(form, /data-floating-row-actions="true"/);
  assert.match(form, /btn-row-actions-toggle/);
  assert.match(form, /row-actions-menu/);
  assert.match(form, /bi-three-dots-vertical/);
  assert.match(form, /js-entry-edit/);
  assert.match(form, /js-entry-title-open/);
  assert.match(form, /Edit details/);
  assert.match(form, /activityEntryModal/);
  assert.match(form, /activityEntryModalBody/);
  assert.match(form, /renderEntryModal/);
  assert.match(form, /activityBatchModal/);
  assert.match(form, /activityBatchCount/);
  assert.doesNotMatch(form, /id="activityBatchCount"[^>]*value="1"/);
  assert.match(form, /placeholder="e\.g\. 10"/);
  assert.doesNotMatch(form, /setBatchFieldValue\('activityBatchCount', '1'\)/);
  assert.match(form, /End Date Too Early/);
  assert.match(form, /openWorkSessionAssigneePicker/);
  assert.match(form, /buildWorkSessionAssigneeLocalItems/);
  assert.match(form, /getActivityLevelEffectiveAllowedSet\(\)/);
  assert.match(form, /pickerConfig\.sourceMode = 'local'/);
  assert.match(form, /activityBatchStartDate/);
  assert.match(form, /activityBatchEndDate/);
  assert.match(form, /activity-batch-day/);
  assert.match(form, /activityBatchAddAssignees/);
  assert.match(form, /activityBatchAssignees/);
  assert.match(form, /activityBatchSkipHolidays/);
  assert.match(form, /generateActivityEntries/);
  assert.match(form, /openActivityBatchModal/);
  assert.match(form, /openBatchAssigneePicker/);
  assert.match(form, /generateActivityBatchEntries/);
  assert.match(form, /buildBatchWorkSessionTitle/);
  assert.match(form, /Work session name/);
  assert.match(form, /activityBatchTitlePrefix/);
  assert.match(form, /buildBatchDateTokens/);
  assert.match(form, /\/school\/holidays\/api\/range/);
  assert.match(form, /activityWorkSessionScheduleUtils\.js/);
  assert.match(form, /activityAddAssigneesModal/);
  assert.match(form, /activityAddAssigneesPreviewModal/);
  assert.match(form, /activity-add-assignees-preview-row/);
  assert.match(form, /beginAddAssigneesPreviewLoading/);
  assert.match(form, /openAddAssigneesPreviewModal/);
  assert.match(form, /handleAddAssigneesPreviewKeydown/);
  assert.match(form, /activity-add-assignees-preview-item/);
  assert.match(form, /generateActivityWorkSessions/);
  assert.match(form, /openActivityAddAssigneesModal/);
  assert.match(form, /previewAddAssigneesToSessions/);
  assert.match(form, /applyAddAssigneesPlan/);
  assert.match(form, /planAssigneesToExistingEntries/);
  assert.match(form, /activity-add-assignees-status/);
  assert.match(form, /activityAddAssigneesPreviewBtn/);
  assert.match(form, /activityAddAssigneesApplyBtn/);
  assert.ok(fs.existsSync(path.join(ROOT, 'packages/school/public/scripts/activityWorkSessionScheduleUtils.js')));

  const list = readText('packages/school/MVC/views/school/activity/activityList.ejs');
  assert.match(list, /\/school\/activities\/edit\/<%= encodeURIComponent\(item\.id\) %>/);
  assert.match(list, /title="Edit activity"/);
  assert.match(list, /visibilityScope/);
  assert.match(list, /personControl/);
  assert.match(list, /Session exclusions/);
  assert.match(list, /School \/ Public/);
  assert.match(list, /Individual \/ Assigned only/);

  const controller = readText('packages/school/MVC/controllers/school/activityController.js');
  assert.match(controller, /normalizeActivityVisibilityScope\(rawVisibilityScope\)/);
  assert.match(controller, /personControl/);
  assert.match(controller, /hasPersonControlRules/);

  const timesheetController = readText('packages/school/MVC/controllers/school/timesheetController.js');
  assert.match(timesheetController, /isPersonEligibleForActivity/);

  const calendarService = readText('packages/school/MVC/services/school/schoolCalendarService.js');
  assert.match(calendarService, /normalizeActivityVisibilityScope\(row\.visibilityScope\) === 'school'/);
  assert.match(calendarService, /activityScope === 'school' \? 'purple'/);
  assert.match(calendarService, /function buildActivityDuplicateKey/);
  assert.match(calendarService, /function getActivityDuplicateKeyFromEvent/);
  assert.match(calendarService, /activityId: id/);
  assert.match(calendarService, /activityEntryId: entryId/);
  assert.match(calendarService, /duplicateKey: buildActivityDuplicateKey\(id, entryId\)/);
  assert.match(calendarService, /publicActivityKeys/);
  assert.match(calendarService, /if \(!isPublicActivityEvent\(event\)\) return true/);
  assert.match(calendarService, /!publicActivityKeys\.has\(duplicateKey\)/);

  const calendarView = readText('packages/school/MVC/views/school/calendar/calendar.ejs');
  assert.match(calendarView, /\.tone-purple/);
  assert.match(calendarView, /function humanizeCalendarLabel/);
  assert.match(calendarView, /replace\(\/\[_-\]\+\/g, ' '\)/);
  assert.match(calendarView, /humanizeCalendarLabel\(event\?\.type, 'calendar_event'\)/);
  assert.match(calendarView, /humanizeCalendarLabel\(event\?\.type, 'all_day'\)/);
  assert.match(calendarView, /humanizeCalendarLabel\(event\?\.type, 'event'\)/);
  assert.doesNotMatch(calendarView, /escapeHtml\(event\?\.type \|\| 'event'\)/);
  assert.match(calendarView, /school-calendar-loading/);
  assert.match(calendarView, /Preparing Calendar/);
  assert.match(calendarView, /function showCalendarBusy/);
  assert.match(calendarView, /function hideCalendarBusy/);
  assert.match(calendarView, /window\.showLoading\(\{\s*title: 'Preparing School Calendar'/);
  assert.match(calendarView, /operation: 'Loading calendar layers and schedule events'/);
  assert.match(calendarView, /calendarLoadSequence/);
  assert.match(calendarView, /loadSequence !== calendarLoadSequence/);

  const modalCss = readText('public/styles/modal.css');
  assert.doesNotMatch(modalCss, /\.modal-footer\s+\.btn\s*\{\s*color:\s*var\(--color-white\)\s*!important;\s*\}/);
  assert.match(modalCss, /\.modal-footer\s+\.btn-outline-primary\s*\{/);
  assert.match(modalCss, /\.modal-footer\s+\.btn-outline-warning:hover/);
  assert.match(modalCss, /\.modal-footer\s+\.btn-primary,\s*\n\.modal-footer\s+\.btn-secondary/);
});

test('School activities support multi-session entries with legacy compatibility', () => {
  const activityModel = require('../packages/school/MVC/models/school/activityModel');
  const activityService = require('../packages/school/MVC/services/school/activityService');

  const legacy = activityModel.sanitizeActivityPayload({
    orgId: 'ORG1',
    title: 'Content Preparation',
    categoryId: 'CAT1',
    departmentId: 'DEP1',
    date: '2026-07-01',
    startTime: '09:00',
    endTime: '11:00',
    paid: 'on',
    status: 'posted',
    attendees: JSON.stringify([{ personId: 'P1', personName: 'Teacher One', roles: ['teacher'] }])
  });
  assert.equal(legacy.entries.length, 1);
  assert.equal(legacy.entries[0].entryId, 'ENTRY-1');
  assert.equal(legacy.entries[0].assignees[0].paidHours, 2);
  assert.equal(legacy.visibilityScope, 'school');

  const multi = activityModel.sanitizeActivityPayload({
    orgId: 'ORG1',
    title: 'Website Build',
    categoryId: 'CAT1',
    departmentId: 'DEP1',
    paid: 'on',
    status: 'posted',
    visibilityScope: 'private',
    entries: JSON.stringify([
      {
        entryId: 'ENTRY-A',
        title: 'Wireframe',
        date: '2026-07-01',
        startTime: '09:00',
        endTime: '10:30',
        assignees: [{ personId: 'P1', personName: 'Staff One', roles: ['staff'] }]
      },
      {
        entryId: 'ENTRY-B',
        title: 'Build',
        date: '2026-07-03',
        startTime: '13:00',
        endTime: '16:00',
        assignees: [{ personId: 'P1', personName: 'Staff One', roles: ['staff'], paidHours: 3 }]
      }
    ])
  });

  assert.equal(multi.entries.length, 2);
  assert.equal(multi.date, '2026-07-01');
  assert.equal(multi.durationHours, 1.5);
  assert.equal(multi.totalDurationHours, 4.5);
  assert.equal(multi.visibilityScope, 'individual');
  assert.equal(multi.attendees.length, 1);
  assert.equal(multi.attendees[0].paidHours, 4.5);
  assert.deepEqual(activityService.getActivityEntries(multi).map((entry) => entry.entryId), ['ENTRY-A', 'ENTRY-B']);
  assert.equal(activityService.normalizeActivityVisibilityScope('public'), 'school');
  assert.equal(activityService.normalizeActivityVisibilityScope('assigned-only'), 'individual');
  assert.throws(() => activityService.normalizeActivityVisibilityScope('classroom'), /Invalid activity calendar scope/);

  const calendarService = require('../packages/school/MVC/services/school/schoolCalendarService');
  assert.equal(calendarService.buildActivityDuplicateKey('ACT1', 'ENTRY-A'), 'ACT1:ENTRY-A');
  assert.equal(calendarService.buildActivityDuplicateKey('ACT1', ''), '');
});

test('School activities sanitize and resolve scope-based person controls', () => {
  const activityModel = require('../packages/school/MVC/models/school/activityModel');
  const activityService = require('../packages/school/MVC/services/school/activityService');

  const sanitized = activityModel.sanitizeActivityPayload({
    orgId: 'ORG1',
    title: 'Scope Controls',
    categoryId: 'CAT1',
    departmentId: 'DEP1',
    visibilityScope: 'individual',
    allowedPersonIds: JSON.stringify(['P1', 'P2', 'P2']),
    excludedPersonIds: JSON.stringify(['P2', 'P3']),
    status: 'posted',
    entries: JSON.stringify([{
      entryId: 'ENTRY-1',
      date: '2026-08-01',
      startTime: '09:00',
      endTime: '10:00',
      excludedPersonIds: ['P1', 'P3'],
      assignees: [{ personId: 'P1', personName: 'User 1', roles: ['teacher'] }]
    }])
  });

  assert.deepEqual(sanitized.allowedPersonIds, ['P1']);
  assert.deepEqual(sanitized.excludedPersonIds, ['P2', 'P3']);
  assert.deepEqual(sanitized.entries[0].excludedPersonIds, ['P1']);

  const allowedByScope = activityModel.resolveActivityScopeAllowedSet(sanitized, ['P1', 'P2', 'P3', 'P4']);
  assert.deepEqual(allowedByScope, ['P1']);
  const entryAllowed = activityModel.resolveEntryEligibleSet(sanitized, sanitized.entries[0], ['P1', 'P2', 'P3', 'P4']);
  assert.deepEqual(entryAllowed, []);

  const schoolScope = activityModel.sanitizeActivityPayload({
    orgId: 'ORG1',
    title: 'School Scope',
    categoryId: 'CAT1',
    departmentId: 'DEP1',
    visibilityScope: 'school',
    excludedPersonIds: JSON.stringify(['P9']),
    status: 'posted',
    entries: JSON.stringify([{
      entryId: 'ENTRY-S',
      date: '2026-08-02',
      startTime: '09:00',
      endTime: '11:00',
      assignees: [{ personId: 'P8', personName: 'User 8', roles: ['staff'] }]
    }])
  });
  assert.equal(activityService.isPersonEligibleForActivity(schoolScope, 'P8'), true);
  assert.equal(activityService.isPersonEligibleForActivity(schoolScope, 'P9'), false);
  assert.equal(activityService.isPersonEligibleForEntry(schoolScope, schoolScope.entries[0], 'P8'), true);
});

test('getScheduleEventsForPerson enriches work-session completion scan fields', async (t) => {
  const activityService = require('../packages/school/MVC/services/school/activityService');
  const schoolDataService = require('../packages/school/MVC/services/school/schoolDataService');
  const originalFetchData = schoolDataService.fetchData;

  const baseEntry = {
    entryId: 'ENTRY-1',
    date: '2026-07-10',
    startTime: '09:00',
    endTime: '10:00',
    durationHours: 1,
    status: 'posted',
    assignees: [{ personId: 'P1', status: 'attended', paidHours: 1, role: 'staff' }]
  };
  const baseActivity = {
    orgId: 'ORG-1',
    title: 'Work Session',
    status: 'posted',
    paid: true,
    categoryName: 'Admin',
    departmentId: 'DEP-1',
    departmentName: 'Ops',
    visibilityScope: 'school'
  };
  const activities = [
    {
      ...baseActivity,
      id: 'ACT-COMPLETE',
      evaluationType: 'completion',
      entries: [{
        ...baseEntry,
        assignees: [{ personId: 'P1', status: 'attended', completionStatus: 'completed', paidHours: 1, role: 'staff' }]
      }]
    },
    {
      ...baseActivity,
      id: 'ACT-PENDING',
      evaluationType: 'completion',
      entries: [{
        ...baseEntry,
        assignees: [{ personId: 'P1', status: 'attended', completionStatus: 'pending', paidHours: 1, role: 'staff' }]
      }]
    },
    {
      ...baseActivity,
      id: 'ACT-ATTEND',
      evaluationType: 'attendance',
      entries: [{
        ...baseEntry,
        assignees: [{ personId: 'P1', status: 'attended', paidHours: 1, role: 'staff' }]
      }]
    }
  ];

  try {
    schoolDataService.fetchData = async (entityType) => {
      if (entityType === 'activities') return activities;
      if (entityType === 'activityCategories') return [];
      if (entityType === 'departments') return [];
      return [];
    };

    t.mock.method(require('../packages/school/MVC/repositories/school').activities, 'list', async () => activities);
    const events = await activityService.getScheduleEventsForPerson({
      orgId: 'ORG-1',
      personId: 'P1',
      startDate: '2026-07-10',
      endDate: '2026-07-10',
      reqUser: { activeOrgId: 'ORG-1' }
    });

    assert.equal(events.length, 3);

    const completed = events.find((event) => event.activityId === 'ACT-COMPLETE');
    assert.ok(completed, 'completed activity event should be returned');
    assert.equal(completed.evaluationType, 'completion');
    assert.equal(completed.completionStatus, 'completed');
    assert.equal(completed.statusLabel, 'Completed');
    assert.equal(completed.status, 'completed');
    assert.equal(completed.completionScan.isComplete, true);
    assert.equal(completed.completionScan.state, 'completed');
    assert.equal(completed.completionScan.scanLabel, 'Completed');
    assert.equal(completed.eventType, 'school_activity');

    const pending = events.find((event) => event.activityId === 'ACT-PENDING');
    assert.ok(pending, 'pending activity event should be returned');
    assert.equal(pending.statusLabel, 'Pending completion');
    assert.equal(pending.status, 'pending_completion');
    assert.equal(pending.completionScan.isComplete, false);
    assert.equal(pending.completionScan.state, 'pending');
    assert.equal(pending.completionScan.scanLabel, 'Pending completion');

    const attended = events.find((event) => event.activityId === 'ACT-ATTEND');
    assert.ok(attended, 'attendance activity event should be returned');
    assert.equal(attended.evaluationType, 'attendance');
    assert.equal(attended.status, 'attended');
    assert.equal(attended.statusLabel, 'Attended');
    assert.equal(attended.completionScan.isComplete, true);
    assert.equal(attended.completionScan.scanLabel, 'Attended');
  } finally {
    schoolDataService.fetchData = originalFetchData;
  }
});

test('getScheduleEventsForPerson uses assignee paid hours instead of session duration', async (t) => {
  const activityService = require('../packages/school/MVC/services/school/activityService');
  const schoolDataService = require('../packages/school/MVC/services/school/schoolDataService');
  const originalFetchData = schoolDataService.fetchData;

  const activities = [{
    orgId: 'ORG-1',
    id: 'ACT-PAID-HOURS',
    title: 'Partial paid session',
    status: 'posted',
    paid: true,
    categoryName: 'Admin',
    departmentId: 'DEP-1',
    departmentName: 'Ops',
    visibilityScope: 'school',
    evaluationType: 'attendance',
    entries: [{
      entryId: 'ENTRY-PAID',
      date: '2026-07-11',
      startTime: '09:00',
      endTime: '15:00',
      durationHours: 6,
      status: 'posted',
      assignees: [{ personId: 'P1', status: 'attended', paidHours: 4, role: 'staff' }]
    }]
  }];

  try {
    schoolDataService.fetchData = async (entityType) => {
      if (entityType === 'activities') return activities;
      if (entityType === 'activityCategories') return [];
      if (entityType === 'departments') return [];
      return [];
    };

    t.mock.method(require('../packages/school/MVC/repositories/school').activities, 'list', async () => activities);
    const events = await activityService.getScheduleEventsForPerson({
      orgId: 'ORG-1',
      personId: 'P1',
      startDate: '2026-07-11',
      endDate: '2026-07-11',
      reqUser: { activeOrgId: 'ORG-1' }
    });

    assert.equal(events.length, 1);
    assert.deepEqual([events[0].start, events[0].end], ['09:00', '15:00']);
    assert.equal(events[0].duration, 4);
    assert.equal(events[0].paidHours, 4);
    assert.equal(events[0].eventType, 'school_activity');
    for (const amount of [0, 2.25, 8]) {
      const assignee = activities[0].entries[0].assignees[0];
      Object.assign(assignee, { paidHours: amount, paidHoursMode: 'manual', startTime: '10:00', endTime: '13:00' });
      const params = { orgId: 'ORG-1', personId: 'P1', reqUser: { activeOrgId: 'ORG-1' } };
      const [event] = await activityService.getScheduleEventsForPerson({
        ...params, startDate: '2026-07-11', endDate: '2026-07-11'
      });
      assert.deepEqual([event.start, event.end, event.paidHours], ['10:00', '13:00', amount]);
      const [timesheet] = await activityService.getTimesheetEntriesForPerson({
        ...params, periodStartDate: '2026-07-11', periodEndDate: '2026-07-11'
      });
      assert.deepEqual([timesheet.startTime, timesheet.endTime, timesheet.timesheetHours, timesheet.hours],
        ['10:00', '13:00', amount, amount]);
    }
  } finally {
    schoolDataService.fetchData = originalFetchData;
  }
});

test('buildActivityScheduleCompletionScan maps completion and attendance assignee states', () => {
  const activityService = require('../packages/school/MVC/services/school/activityService');

  const completionDone = activityService.buildActivityScheduleCompletionScan(
    { evaluationType: 'completion' },
    { completionStatus: 'completed' }
  );
  assert.equal(completionDone.isComplete, true);
  assert.equal(completionDone.scanLabel, 'Completed');

  const completionPending = activityService.buildActivityScheduleCompletionScan(
    { evaluationType: 'completion' },
    { completionStatus: 'pending' }
  );
  assert.equal(completionPending.isComplete, false);
  assert.equal(completionPending.scanLabel, 'Pending completion');

  const attendance = activityService.buildActivityScheduleCompletionScan(
    { evaluationType: 'attendance' },
    { status: 'attended' }
  );
  assert.equal(attendance.isComplete, true);
  assert.equal(attendance.scanLabel, 'Attended');
});

test('Schedule completion display script is wired into schedule views', () => {
  const personSchedule = [
    readText('packages/school/MVC/views/school/schedule/personScheduleAdmin.ejs'),
    readText('packages/school/MVC/views/school/schedule/personScheduleSelf.ejs'),
    readText('packages/school/MVC/views/school/schedule/partials/personScheduleScriptsCore.ejs')
  ].join('\n');
  const masterHub = readText('packages/school/MVC/views/school/masterAcademiaHub.ejs');
  const helper = readText('packages/school/public/scripts/scheduleCompletionDisplay.js');

  assert.ok(fs.existsSync(path.join(ROOT, 'packages/school/public/scripts/scheduleCompletionDisplay.js')));
  assert.match(personSchedule, /scheduleCompletionDisplay\.js/);
  assert.match(personSchedule, /masterScheduleViewer\.js/);
  assert.match(readText('packages/school/public/scripts/masterScheduleViewer.js'), /ScheduleCompletionDisplay/);
  assert.match(masterHub, /scheduleCompletionDisplay\.js/);
  assert.match(masterHub, /hubScheduleEventScanBadge/);
  assert.match(helper, /resolveScheduleCompletionScan/);
  assert.match(helper, /attendancePalettes/);
  assert.match(helper, /summarizeDayCompletion/);
  assert.match(helper, /buildCalendarDayBadges/);
});
