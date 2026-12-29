const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const { readMasterScheduleViewerJs, readPersonScheduleView } = require('./helpers/scheduleViewerSource');

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

function loadSessionCalendarCore() {
  const code = read('public/scripts/sessionCalendarCore.js');
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox);
  return sandbox.window.SessionCalendarCore;
}

test('generateRotatingWeekdaySessions skips blocked holiday dates', () => {
  const core = loadSessionCalendarCore();
  const result = core.generateRotatingWeekdaySessions({
    anchorDate: '2026-06-01',
    startTime: '09:00',
    durationHours: 1,
    weekdays: [1, 3, 5],
    count: 4,
    enrollmentStart: '2026-06-01',
    enrollmentEnd: '2026-06-30',
    blockedDates: ['2026-06-01', '2026-06-03']
  });
  const dates = result.sessions.map((row) => row.date);
  assert.ok(dates.length > 0);
  assert.ok(!dates.includes('2026-06-01'));
  assert.ok(!dates.includes('2026-06-03'));
});

test('stage modal includes skip holidays toggle', () => {
  const stageModal = read('MVC/views/school/partials/sessionEnrollmentStageModal.ejs');
  assert.match(stageModal, /sessionEnrollmentStageSkipHolidays/);
  assert.match(stageModal, /Skip Holidays\/Off Days/);
});

test('stage modal supports count and through-date limit modes', () => {
  const stageModal = read('MVC/views/school/partials/sessionEnrollmentStageModal.ejs');
  assert.match(stageModal, /sessionEnrollmentStageLimitModeCount/);
  assert.match(stageModal, /sessionEnrollmentStageLimitModeThroughDate/);
  assert.match(stageModal, /sessionEnrollmentStageThroughDate/);
  assert.match(stageModal, /sessionEnrollmentStageThroughDatePreview/);
  assert.match(stageModal, /sessionEnrollmentStageStartDate/);
  assert.match(stageModal, /sessionEnrollmentStageStartTime/);
  assert.match(stageModal, /sessionEnrollmentStageCountSection/);
});

test('stage modal start date is wired in enrollment and schedule staging scripts', () => {
  const modalSource = read('public/scripts/sessionEnrollmentCalendarModal.js');
  const staging = read('public/scripts/masterScheduleViewerStaging.js');
  assert.match(modalSource, /readStageStartDate/);
  assert.match(modalSource, /sessionEnrollmentStageStartDate/);
  assert.match(staging, /readScheduleStageStartDate/);
  assert.match(staging, /sessionEnrollmentStageStartDate/);
  assert.match(staging, /readScheduleStageStartTime/);
  assert.match(modalSource, /readStageStartTime/);
});

test('staging warns when session time is outside master schedule display hours', () => {
  const staging = read('public/scripts/masterScheduleViewerStaging.js');
  const viewer = read('public/scripts/masterScheduleViewer.js');
  assert.match(staging, /assertScheduleStageWithinDisplayHours/);
  assert.match(staging, /Outside display hours/);
  assert.match(staging, /Selected time: <strong>/);
  assert.match(staging, /Display hours: <strong>/);
  assert.match(viewer, /getScheduleTimelinePresetBounds/);
  assert.match(viewer, /resolveScheduleWeekTimelineBounds:/);
  assert.match(viewer, /formatScheduleTimelinePresetLabel/);
});

test('calendar modal supports partial mode and shared helpers', () => {
  const modalSource = read('public/scripts/sessionEnrollmentCalendarModal.js');
  assert.match(modalSource, /function isPartialMode\(\)/);
  assert.match(modalSource, /buildScheduleReviewData/);
  assert.match(modalSource, /collectHolidayDatesForRange/);
  assert.match(modalSource, /Review staged sessions/);
  assert.match(modalSource, /Apply to schedule/);
  assert.match(modalSource, /isStagedSessionsReview/);
  assert.match(modalSource, /Preview staged sessions only/);
  assert.match(modalSource, /Approve/);
  assert.match(modalSource, /blockedDates/);
});

test('schedule routes expose instructor-classes endpoint', () => {
  const routes = read('MVC/routes/scheduleRoutes.js');
  const controller = read('MVC/controllers/school/scheduleController.js');
  assert.match(routes, /\/api\/instructor-classes/);
  assert.match(routes, /listInstructorClassesForSchedule/);
  assert.match(controller, /listInstructorClassesForSchedule/);
  assert.match(controller, /buildRouteAccessContext\(req\)/);
  assert.match(controller, /isUserInstructorOnClass/);
  assert.match(controller, /hasExpectedEnrollment/);
});

test('person schedule wires class picker, partial calendar, and draft events', () => {
  const view = readPersonScheduleView();
  const source = readMasterScheduleViewerJs();
  assert.match(view, /sessionEnrollmentCalendarModal/);
  assert.match(view, /sessionEnrollmentCalendarModal\.js/);
  assert.match(view, /scheduleClassPickerModal/);
  assert.match(source, /openScheduleClassPickerModal/);
  assert.match(source, /SessionEnrollmentCalendarModal\.open/);
  assert.match(source, /mode:\s*'scheduleReview'/);
  assert.match(source, /draftEventsByPersonId/);
  assert.match(source, /is-schedule-draft/);
  assert.match(source, /computeStagedSessionsViewRange/);
  assert.doesNotMatch(source, /Session creation from Master Schedule is not enabled yet/);
});

test('computeStagedSessionsViewRange pads one session with two weeks before and after', () => {
  const core = loadSessionCalendarCore();
  const range = core.computeStagedSessionsViewRange([
    { date: '2026-01-15' }
  ]);
  assert.equal(range.startDate, '2025-12-29');
  assert.equal(range.endDate, '2026-02-01');
  assert.equal(range.preset, 'custom');
  assert.equal(range.anchorDate, '2026-01-15');
  const weeks = core.buildWeekBlocks(range);
  assert.equal(weeks.length, 5);
});

test('computeStagedSessionsViewRange spans padded weeks across multiple session dates', () => {
  const core = loadSessionCalendarCore();
  const range = core.computeStagedSessionsViewRange([
    { date: '2026-01-15' },
    { date: '2026-02-20' }
  ]);
  assert.equal(range.startDate, '2025-12-29');
  assert.equal(range.endDate, '2026-03-08');
  const weeks = core.buildWeekBlocks(range);
  assert.equal(weeks.length, 10);
});

test('computeStagedSessionsViewRange falls back to custom range when no sessions', () => {
  const core = loadSessionCalendarCore();
  const range = core.computeStagedSessionsViewRange([], {
    startDate: '2026-03-01',
    endDate: '2026-03-15'
  });
  assert.equal(range.startDate, '2026-03-01');
  assert.equal(range.endDate, '2026-03-15');
  assert.equal(range.preset, 'custom');
});

test('computeStagedSessionsViewRange supports asymmetric padding weeks', () => {
  const core = loadSessionCalendarCore();
  const range = core.computeStagedSessionsViewRange([
    { date: '2026-01-15' }
  ], {
    paddingWeeksBefore: 1,
    paddingWeeksAfter: 3
  });
  assert.equal(range.startDate, '2026-01-05');
  assert.equal(range.endDate, '2026-02-08');
  const weeks = core.buildWeekBlocks(range);
  assert.equal(weeks.length, 5);
});

test('partial modal recomputes staged session view range from all sessions', () => {
  const modalSource = read('public/scripts/sessionEnrollmentCalendarModal.js');
  assert.match(modalSource, /refreshPartialViewRangeFromStagedSessions/);
  assert.match(modalSource, /computeStagedSessionsViewRange/);
  assert.match(modalSource, /partialModePaddingOptions/);
});

test('commitScheduleStageCreate syncs master schedule before opening partial modal', () => {
  const staging = read('public/scripts/masterScheduleViewerStaging.js');
  const fnMatch = staging.match(/async function commitScheduleStageCreate\(\) \{[\s\S]*?\n        \}/);
  assert.ok(fnMatch, 'commitScheduleStageCreate should exist');
  assert.match(fnMatch[0], /openPartialStagedSessionsReviewModal/);
  assert.match(fnMatch[0], /applyToTimelineFirst:\s*true/);
  assert.match(
    staging,
    /function openPartialStagedSessionsReviewModal[\s\S]*applyToTimelineFirst[\s\S]*applyDraftStagedSessionsToSchedule[\s\S]*SessionEnrollmentCalendarModal\.open/
  );
});

test('applyDraftStagedSessionsToSchedule clears preset range chip for padded dates', () => {
  const staging = read('public/scripts/masterScheduleViewerStaging.js');
  const fnMatch = staging.match(/function applyDraftStagedSessionsToSchedule\(payload = \{\}\) \{[\s\S]*?\n        \}/);
  assert.ok(fnMatch, 'applyDraftStagedSessionsToSchedule should exist');
  const body = fnMatch[0];
  assert.match(body, /setDateRangeFromIso\(/);
  assert.match(body, /setActiveRangeChip\(''\)/);
});

test('shared review data excludes synced draft events from existingEvents', () => {
  const modalSource = read('public/scripts/sessionEnrollmentCalendarModal.js');
  const fnMatch = modalSource.match(/function buildScheduleReviewData\(options = \{\}\) \{[\s\S]*?\n  \}/);
  assert.ok(fnMatch, 'buildScheduleReviewData should exist');
  assert.match(fnMatch[0], /stagedSessionIds/);
  assert.match(fnMatch[0], /ev\?\.isDraft !== true/);
});

test('openPartialStagedSessionsReviewModal passes non-draft existing events to partial modal', () => {
  const staging = read('public/scripts/masterScheduleViewerStaging.js');
  assert.match(
    staging,
    /function openPartialStagedSessionsReviewModal[\s\S]*resolveExistingEvents = \(\) => collectSavedClassReviewEvents[\s\S]*existingEvents: resolveExistingEvents\(\)/
  );
  assert.match(staging, /function collectSavedClassReviewEvents[\s\S]*\.filter\(isSavedClassSessionEvent\)/);
});

test('master schedule keeps stacked multi-week height for padded staged ranges', () => {
  const source = readMasterScheduleViewerJs();
  const fnMatch = source.match(/function computeScheduleGridViewportHeight\(container, weekCount = 1,[^\n]+ \{[\s\S]*?\n    \}/);
  assert.ok(fnMatch, 'computeScheduleGridViewportHeight should exist');
  assert.match(fnMatch[0], /weeks \* SCHEDULE_GRID_PER_WEEK_HEIGHT/);
  assert.match(fnMatch[0], /Math\.max\(stackedHeight, singleWeekHeight\)/);
  assert.doesNotMatch(source, /schedule-week-grid-multi-week/);
});

test('partial modal scrolls to first staged session week on open and prompts master schedule week navigation on close', () => {
  const modalSource = read('public/scripts/sessionEnrollmentCalendarModal.js');
  assert.match(modalSource, /function scrollPartialToFirstStagedSession\(/);
  assert.match(modalSource, /scrollPartialToFirstStagedSession\(\)/);
  assert.match(modalSource, /onClose: options\.onClose/);
  assert.match(modalSource, /onClose\(closeInfo\)/);
  assert.match(modalSource, /anchorDate/);
  assert.match(modalSource, /calendarOptions\.buildPositionedBlockHtml = buildScheduleReviewCardHtml/);
  assert.match(modalSource, /calendarOptions\.buildListDayCardHtml = \(event\) => buildScheduleReviewCardHtml/);
  assert.match(modalSource, /filterNoEnrollmentOnly/);
  assert.match(modalSource, /hasExpectedEnrollment === false/);
  assert.match(modalSource, /hasExpectedEnrollment: ev\?\.hasExpectedEnrollment !== false/);
  const source = readMasterScheduleViewerJs();
  const staging = read('public/scripts/masterScheduleViewerStaging.js');
  assert.match(source, /function promptNavigateToPartialModalWeek/);
  assert.match(source, /focusScheduleTimelineOnFirstStagedSession/);
  assert.match(source, /focusStagedSessionOnNextLayout/);
  assert.match(source, /scrollSchedulePageToWeekRow/);
  assert.match(staging, /promptNavigateToPartialModalWeek/);
  assert.match(staging, /function openReviewStagedSessionsModal/);
  assert.match(staging, /function openPartialStagedSessionsReviewModal/);
  assert.match(staging, /collectClassIdsWithNoEnrollmentSavedSessions/);
  assert.match(staging, /filterNoEnrollmentOnly/);
});
