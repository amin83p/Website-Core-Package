const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function readPersonScheduleViewerSource() {
  return [
    read('packages/school/public/scripts/masterScheduleViewer.js'),
    read('packages/school/public/scripts/masterScheduleViewerStaging.js')
  ].join('\n');
}

function readPersonScheduleAdminMarkup() {
  return [
    read('packages/school/MVC/views/school/schedule/personScheduleAdmin.ejs'),
    read('packages/school/MVC/views/school/schedule/partials/personScheduleAdminStagingModals.ejs')
  ].join('\n');
}

test('person schedule includes draft session context menu and attempt tracking', () => {
  const view = `${readPersonScheduleAdminMarkup()}\n${readPersonScheduleViewerSource()}`;
  const partial = read('packages/school/MVC/views/school/partials/scheduleDraftSessionContextMenu.ejs');
  assert.match(partial, /id="scheduleDraftSessionContextMenu"/);
  assert.match(partial, /id="scheduleDraftAttemptPickerModal"/);
  assert.match(view, /scheduleDraftSessionContextMenu/);
  assert.match(view, /bindScheduleDraftSessionContextMenu/);
  assert.match(view, /draftBatchesByPersonId/);
  assert.match(view, /resolveScheduleDraftEventFromTarget/);
  assert.match(view, /data-event-type="schedule_draft"/);
  assert.match(view, /stagingAttemptId/);
  assert.match(view, /session-enrollment-stage-standalone/);
  assert.match(view, /overlay\.style\.display = 'flex'/);
  assert.match(view, /runScheduleDraftDeleteAll\(event, source\)/);
  assert.match(view, /runScheduleDraftEditAll\(event, source\)/);
});

test('bindCalendarDragCreate requires drag before completing', () => {
  const core = read('packages/school/public/scripts/sessionCalendarCore.js');
  const dragCreateBlock = core.slice(core.indexOf('function bindCalendarDragCreate'), core.indexOf('function bindCalendarDragMove'));
  assert.match(dragCreateBlock, /if \(!state\.dragged\) \{/);
  assert.doesNotMatch(dragCreateBlock, /anchorSnappedOffset \+ 60/);
  assert.match(dragCreateBlock, /onDragCancelled/);
});

function verticalGrid() {
  const cells = ['2026-12-21', '2026-12-22'].map((date, i) => ({
    classList: { contains: () => false },
    getAttribute: key => key === 'data-cal-date' ? date : null,
    getBoundingClientRect: () => ({ left: i * 100, right: (i + 1) * 100 })
  }));
  return {
    querySelector: () => ({ getBoundingClientRect: () => ({ top: 0, height: 480 }) }),
    querySelectorAll: () => cells,
    closest: () => ({ getAttribute: key => key === 'data-timeline-start-hour' ? '9' : '17' })
  };
}

function calendarCore() {
  const context = { window: {} };
  require('node:vm').runInNewContext(read('packages/school/public/scripts/sessionCalendarCore.js'), context);
  return context.window.SessionCalendarCore;
}

test('vertical drag preserves duration at the end of a custom timeline', () => {
  const move = calendarCore().resolveVerticalMoveContext(verticalGrid(), 50, 480, 90);
  assert.equal(move.endOffsetMinutes, 480);
  assert.equal(move.snappedOffsetMinutes, 390);
  assert.equal(move.durationMinutes, 90);
});

test('partial calendar modal guards staged draft menu to partial mode', () => {
  const modal = read('packages/school/public/scripts/sessionEnrollmentCalendarModal.js');
  assert.match(modal, /isPartialMode\(\) && eventRow\?\.isStaged === true/);
  assert.match(modal, /ScheduleDraftSessionMenu/);
  assert.match(modal, /stagingAttempts/);
  assert.match(modal, /syncFromParentDrafts/);
  assert.match(modal, /deleteStagedSession/);
  assert.match(modal, /editStagedAttempt/);
});

test('session calendar core exports draft move and conflict helpers', () => {
  const core = read('packages/school/public/scripts/sessionCalendarCore.js');
  assert.match(core, /function checkScheduleTimeConflict/);
  assert.match(core, /function bindCalendarDragMove/);
  assert.match(core, /checkScheduleTimeConflict,/);
  assert.match(core, /bindCalendarDragMove,/);
});

test('session-calendar.css includes draft context-menu cursor styles', () => {
  const css = read('public/styles/session-calendar.css');
  assert.match(css, /\.is-schedule-draft/);
  assert.match(css, /data-event-type="schedule_draft"/);
  assert.match(css, /cursor:\s*context-menu/);
  assert.match(css, /is-schedule-draft-moving/);
});

test('person schedule filters blocking events for conflict checks', () => {
  const view = `${readPersonScheduleAdminMarkup()}\n${readPersonScheduleViewerSource()}`;
  assert.match(view, /function doesScheduleEventBlockConflicts/);
  assert.match(view, /scheduleDisplayOnly !== true && event\?\.blocksConflicts !== false/);
  assert.match(view, /\.filter\(\(ev\) => doesScheduleEventBlockConflicts\(ev\)\)/);
});

test('commitScheduleStageCreate passes full schedule as existingSessions', () => {
  const view = `${readPersonScheduleAdminMarkup()}\n${readPersonScheduleViewerSource()}`;
  const start = view.indexOf('async function commitScheduleStageCreate');
  const block = view.slice(start, view.indexOf('function openScheduleStageModal(', start));
  const review = view.slice(view.indexOf('async function openPartialStagedSessionsReviewModal'), start);
  assert.match(block, /existingSessions:\s*collectScheduleConflictSessionsForPerson/);
  assert.match(block, /openPartialStagedSessionsReviewModal\(/);
  assert.match(review, /conflictScheduleEvents\s*=\s*collectScheduleConflictSessionsForPerson/);
});

test('applyDraftStagedSessionsToSchedule merges batches by attemptId', () => {
  const view = `${readPersonScheduleAdminMarkup()}\n${readPersonScheduleViewerSource()}`;
  const block = view.slice(view.indexOf('function applyDraftStagedSessionsToSchedule'), view.indexOf('async function commitScheduleStageCreate'));
  assert.match(block, /payloadAttemptIds/);
  assert.match(block, /!payloadAttemptIds\.has\(attemptId\)/);
  assert.match(block, /payloadBatchById/);
  assert.match(block, /keptBatches/);
  assert.match(block, /keptDrafts/);
});

test('bindCalendarDragMove uses X-based day column resolution', () => {
  const core = read('packages/school/public/scripts/sessionCalendarCore.js');
  assert.match(core, /function resolveDayCellFromDaysRowX/);
  const dragMoveBlock = core.slice(core.indexOf('function bindCalendarDragMove'), core.indexOf('function clearVerticalTimeHover'));
  assert.match(dragMoveBlock, /resolveVerticalMoveContext/);
  const coreApi = calendarCore();
  assert.equal(coreApi.resolveVerticalMoveContext(verticalGrid(), 150, 90, 60).date, '2026-12-22');
  assert.equal(coreApi.resolveVerticalMoveContext(verticalGrid(), 210, 90, 60), null);
  assert.match(dragMoveBlock, /is-schedule-draft-moving/);
});

test('partial modal merges conflictScheduleEvents into conflict checks', () => {
  const modal = read('packages/school/public/scripts/sessionEnrollmentCalendarModal.js');
  assert.match(modal, /conflictScheduleEvents/);
  assert.match(modal, /getPartialBlockingScheduleEvents/);
  assert.match(modal, /existingSessions:\s*getPartialBlockingScheduleEvents\(\)/);
});

test('uiConfirm accepts only the affirmative button and supports custom labels', async () => {
  const view = readPersonScheduleViewerSource();
  const start = view.indexOf('const uiConfirm = async');
  const end = view.indexOf('\n    };', start);
  assert.ok(start >= 0 && end > start);
  let reply;
  let buttons;
  const window = { showMessageModal: async options => {
    buttons = options.buttons;
    return reply;
  } };
  const confirm = require('node:vm').runInNewContext(view.slice(start, end) + '\n    }; uiConfirm;', {
    window, escapeHtml: text => text
  });
  reply = 'No';
  assert.equal(await confirm('Proceed?'), false);
  assert.deepEqual(Array.from(buttons, button => button.text), ['No', 'Yes']);
  reply = 'Yes';
  assert.equal(await confirm('Proceed?'), true);
  assert.equal(await confirm('Save?', 'Save', { confirmText: 'Save' }), false);
  reply = 'Save';
  assert.equal(await confirm('Save?', 'Save', { confirmText: 'Save' }), true);
});

test('delete all staged routes through promptDeleteDraftAttempt', () => {
  const view = `${readPersonScheduleAdminMarkup()}\n${readPersonScheduleViewerSource()}`;
  assert.match(view, /async function promptDeleteDraftAttempt/);
  assert.match(view, /void promptDeleteDraftAttempt\(attempts\[0\]\.attemptId, source\)/);
  assert.match(view, /void promptDeleteDraftAttempt\(attemptId, pickerSource\)/);
});

test('bindCalendarDragResize is exported for draft duration resize', () => {
  const core = read('packages/school/public/scripts/sessionCalendarCore.js');
  assert.match(core, /function bindCalendarDragResize/);
  assert.match(core, /bindCalendarDragResize,/);
  assert.match(core, /session-cal-draft-resize-handle/);
});

test('draft blocks include resize handle markup', () => {
  const view = `${readPersonScheduleAdminMarkup()}\n${readPersonScheduleViewerSource()}`;
  assert.match(view, /buildScheduleDraftResizeHandlesHtml/);
  assert.match(view, /session-cal-draft-resize-handle-top/);
});

test('schedule loaded chip includes auto-detect toggle', () => {
  const view = `${readPersonScheduleAdminMarkup()}\n${readPersonScheduleViewerSource()}`;
  assert.match(view, /initialScheduleViewerPrefs/);
  assert.match(view, /persistScheduleViewerPreferencesPartial/);
  assert.match(view, /data-schedule-auto-detect-toggle/);
  assert.match(view, /schedule-loaded-at-wrap/);
  assert.match(view, /schedule-loaded-at-chip-shell/);
  assert.match(view, /function isScheduleDraftWorkActive/);
});

test('draft context menu includes move session modal and omits adjust start time', () => {
  const partial = read('packages/school/MVC/views/school/partials/scheduleDraftSessionContextMenu.ejs');
  assert.doesNotMatch(partial, /btn_scheduleDraftContextAdjustStart/);
  assert.doesNotMatch(partial, /Adjust start time/);
  assert.match(partial, /btn_scheduleDraftContextMoveSession/);
  assert.match(partial, /Move session/);
  assert.match(partial, /id="scheduleDraftMoveOverlay"/);
  const view = `${readPersonScheduleAdminMarkup()}\n${readPersonScheduleViewerSource()}`;
  assert.match(view, /openScheduleDraftMoveOverlay/);
  assert.match(view, /moveStagedSession/);
});

test('double-click on staged sessions opens edit overlay in master schedule and partial modal', () => {
  const view = `${readPersonScheduleAdminMarkup()}\n${readPersonScheduleViewerSource()}`;
  const modal = read('packages/school/public/scripts/sessionEnrollmentCalendarModal.js');
  assert.match(view, /visualArea\.addEventListener\('dblclick'/);
  assert.match(view, /openScheduleDraftEditFromTarget/);
  assert.match(view, /openScheduleDraftEditOverlay\(draftEvent, source\)/);
  assert.match(modal, /handleHostDblClick/);
  assert.match(modal, /addEventListener\('dblclick', handleHostDblClick\)/);
  assert.match(modal, /ScheduleDraftSessionMenu\.openEditOverlay\(eventRow, 'partialModal'\)/);
});

test('staged session multi-select state, controls, and bulk actions', () => {
  const view = `${readPersonScheduleAdminMarkup()}\n${readPersonScheduleViewerSource()}`;
  const partial = read('packages/school/MVC/views/school/partials/scheduleDraftSessionContextMenu.ejs');
  const modal = read('packages/school/public/scripts/sessionEnrollmentCalendarModal.js');
  assert.match(view, /selectedDraftSessionIdsByPersonId/);
  assert.match(view, /scheduleDraftSelectHtml/);
  assert.match(view, /data-schedule-draft-select/);
  assert.match(view, /Clear staged session selections before selecting saved sessions/);
  assert.match(view, /Clear saved session selections before selecting staged sessions/);
  assert.match(view, /data-schedule-save-workspace/);
  assert.match(view, /saveScheduleWorkspace/);
  assert.match(view, /data-schedule-clear-all-selected/);
  assert.match(view, /clearAllScheduleSelections/);
  assert.match(view, /Staged sessions and other unsaved grid changes are not saved/);
  assert.match(view, /openBulkEditOverlay/);
  assert.match(view, /applyBulkDraftSessionTimes/);
  assert.match(view, /promptDeleteSelectedDraftSessions/);
  assert.match(partial, /scheduleDraftSessionContextMenuBulk/);
  assert.match(partial, /btn_scheduleDraftContextEditAllSelected/);
  assert.match(partial, /btn_scheduleDraftContextDeleteAllSelected/);
  assert.match(partial, /scheduleDraftBulkEditOverlay/);
  assert.match(partial, /scheduleDraftBulkEditStartTime/);
  assert.match(partial, /scheduleDraftBulkEditEndTime/);
  assert.match(modal, /buildScheduleReviewCardHtml/);
  assert.match(view, /function buildScheduleReviewSessionCardHtml/);
  assert.match(modal, /deleteSelectedStagedSessions/);
  assert.match(modal, /applyBulkStagedSessionTimes/);
});

test('session-calendar.css includes draft multi-select toolbar styles', () => {
  const css = read('packages/school/public/styles/session-calendar.css');
  assert.match(css, /\.schedule-draft-select/);
  assert.match(css, /\.schedule-save-drafts-btn/);
});

test('saved session schedule editing styles and context menu wiring', () => {
  const css = read('packages/school/public/styles/session-calendar.css');
  const view = `${readPersonScheduleAdminMarkup()}\n${readPersonScheduleViewerSource()}`;
  assert.match(css, /\.schedule-session-context-status-picker-item:hover/);
  assert.match(css, /\.schedule-session-context-status-picker-item:focus-visible/);
  assert.match(view, /isScheduleSessionContextStatusItemActionable\(event, item\)/);
  assert.match(css, /\[data-event-type="class_session"\]\[data-schedule-editable="1"\]/);
  assert.match(view, /data-schedule-session-status/);
  assert.match(view, /data-requires-manage-session/);
  assert.match(view, /buildWorkSessionStatusMenuItems/);
  assert.match(view, /shouldOpenSessionOnClick/);
  assert.match(view, /buildScheduleSessionBlockClickHandler/);
  assert.match(view, /btn_scheduleSessionContextOpenSession/);
  assert.match(view, /rerenderScheduleSessionBlockFromState/);
});
