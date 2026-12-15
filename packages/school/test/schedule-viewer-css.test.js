const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const repoRoot = path.join(root, '..', '..');
const {
  readPersonScheduleAdminView,
  readPersonScheduleSelfView,
  readPersonScheduleAdminBundle,
  readPersonScheduleView
} = require('./helpers/scheduleViewerSource');

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

test('personSchedule links external schedule-viewer stylesheet', () => {
  const adminView = readPersonScheduleAdminView();
  const selfView = readPersonScheduleSelfView();
  assert.match(adminView, /href="\/styles\/schedule-viewer\.css"/);
  assert.match(selfView, /href="\/styles\/schedule-viewer\.css"/);
  assert.doesNotMatch(adminView, /^<style>/m);
  assert.doesNotMatch(selfView, /^<style>/m);
});

test('personSchedule loads session-calendar.css at most once', () => {
  const adminView = readPersonScheduleAdminView();
  const selfView = readPersonScheduleSelfView();
  assert.equal((adminView.match(/session-calendar\.css/g) || []).length, 1);
  assert.equal((selfView.match(/session-calendar\.css/g) || []).length, 1);
});

test('schedule-viewer.css includes critical layout selectors', () => {
  const css = read('public/styles/schedule-viewer.css');
  assert.match(css, /\.schedule-shell\b/);
  assert.match(css, /\.schedule-viewbar-sticky\b/);
  assert.match(css, /body\.schedule-stage-overlay-open/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /@media \(hover: hover\)/);
  assert.match(css, /\.conflict-zone,\s*\n\s*\.cal-day\.conflict \{ animation: none; \}/);
  assert.match(css, /\.schedule-workspace-actions\b/);
  assert.match(css, /\.schedule-admin-week-rail-inner\b/);
  assert.match(css, /--schedule-admin-rail-sticky-top/);
  assert.match(css, /\.schedule-event-info-btn/);
  assert.match(css, /@media \(max-width: 767\.98px\)[\s\S]*\.schedule-viewbar-row/);
  assert.match(css, /@media \(max-width: 575\.98px\)/);
  assert.match(css, /@media \(hover: none\)/);
  assert.match(css, /#visualDisplayArea \.vertical-event-block \.schedule-event-title[\s\S]*display: none/);
  assert.match(css, /\.schedule-viewer-page \.page-heading/);
  assert.match(css, /\.schedule-viewer-page\.sections-page[\s\S]*max-width: 100%/);
});

test('admin Master Schedule week rail markup and sync wiring', () => {
  const view = readPersonScheduleAdminBundle();
  const selfView = readPersonScheduleSelfView();
  const core = read('public/scripts/masterScheduleViewer.js');
  assert.match(view, /<aside id="scheduleAdminWeekRail"/);
  assert.match(view, /schedule-on-screen-manage-toggle/);
  assert.doesNotMatch(selfView, /scheduleAdminWeekRail/);
  assert.match(view, /data-schedule-admin-action="enroll-students"/);
  assert.match(view, /data-schedule-admin-action="manage-enrollment"/);
  assert.match(view, /data-schedule-admin-action="move-enrollments"/);
  assert.match(view, /data-schedule-admin-action="claim-numbers"/);
  assert.match(
    view,
    /data-schedule-admin-action="enroll-students"[\s\S]*?data-schedule-admin-action="manage-enrollment"[\s\S]*?data-schedule-admin-action="move-enrollments"/
  );
  assert.match(view, /schedule-view-icon-btn[\s\S]*Enroll Students/);
  assert.match(view, /Manage Enrollment/);
  assert.match(core, /function syncScheduleAdminWeekRailVisibility/);
  assert.match(core, /function syncScheduleAdminWeekRailStickyTop/);
  assert.match(core, /scheduleAdminWeekRailUsesViewportFixedPosition/);
  assert.match(core, /is-rail-viewport-fixed/);
  assert.match(core, /--schedule-admin-rail-sticky-top/);
  assert.match(core, /bindScheduleAdminWeekRail/);
  assert.match(core, /schedule-master-admin-viewer/);
  assert.match(core, /schedule-master-self-viewer/);
  const css = read('public/styles/schedule-viewer.css');
  assert.match(css, /schedule-master-admin-viewer:not\(\.schedule-on-screen-manage-active\)/);
  assert.match(css, /schedule-master-self-viewer #visualDisplayArea .vertical-event-block/);
});

test('personSchedule keeps schedule layout in external assets without inline style or script blocks', () => {
  const view = readPersonScheduleView();
  assert.doesNotMatch(view, /<style[\s>]/i);
  assert.doesNotMatch(view, /<script(?![^>]*\ssrc=)(?![^>]*type="application\/json")[^>]*>/i);
  assert.match(view, /schedule-calendar-card-body/);
  assert.doesNotMatch(view, /schedule-calendar-card-body[^>]*\spx-/);
  assert.doesNotMatch(view, /schedule-viewbar-sticky[^>]*\spx-/);
});

test('schedule-viewer.css defines compact schedule card padding in stylesheet', () => {
  const css = read('public/styles/schedule-viewer.css');
  assert.match(css, /#scheduleContainer > \.card > \.schedule-calendar-card-body/);
  assert.match(css, /#scheduleContainer > \.card > \.schedule-viewbar-sticky\.card-header/);
});

test('session-calendar.css does not duplicate Master Schedule viewbar workspace rules', () => {
  const calendarCss = fs.readFileSync(path.join(repoRoot, 'public/styles/session-calendar.css'), 'utf8');
  assert.doesNotMatch(calendarCss, /\.schedule-viewbar-chips\s*\{/);
  assert.doesNotMatch(calendarCss, /\.schedule-workspace-actions\s*\{/);
  assert.match(calendarCss, /schedule-viewer\.css/);
});

test('package mirror matches served schedule-viewer.css', () => {
  const pkgCss = fs.readFileSync(path.join(root, 'public/styles/schedule-viewer.css'), 'utf8');
  const servedCss = fs.readFileSync(path.join(repoRoot, 'public/styles/schedule-viewer.css'), 'utf8');
  assert.equal(pkgCss, servedCss);
});
