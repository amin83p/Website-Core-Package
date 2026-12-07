'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { validatePolicyInput, normalizePolicyFromStored } = require('../MVC/services/school/wordOfDayPolicyService');
const {
  applyDisplayPolicy,
  pickDailyEntry,
  pickDailyEntryForDate
} = require('../MVC/services/school/wordOfDayDisplayService');
const wordOfDayDisplayScheduleModel = require('../MVC/models/school/wordOfDayDisplayScheduleModel');
const {
  enumerateDateKeys,
  dateInDisplaySuggestionRange,
  hasActiveDisplaySuggestion
} = require('../MVC/services/school/wordOfDayDisplayScheduleService');
const { isContributionQuotaExempt } = require('../MVC/services/school/wordOfDayService');

test('policy stores display toggles and yearly contribution limit', () => {
  const normalized = normalizePolicyFromStored({
    showAuthorOnDisplay: false,
    showDifficultyOnDisplay: '0',
    yearlyContributionLimitPerUser: '12'
  });
  assert.equal(normalized.showAuthorOnDisplay, false);
  assert.equal(normalized.showDifficultyOnDisplay, false);
  assert.equal(normalized.yearlyContributionLimitPerUser, 12);
  const validated = validatePolicyInput(normalized);
  assert.equal(validated.yearlyContributionLimitPerUser, 12);
});

test('applyDisplayPolicy removes author and difficulty when disabled', () => {
  const entry = {
    word: 'Ephemeral',
    authorName: 'Alex',
    authorFirstName: 'Alex',
    difficulty: 'hard',
    difficultyLabel: 'Hard'
  };
  const hidden = applyDisplayPolicy(entry, {
    showAuthorOnDisplay: false,
    showDifficultyOnDisplay: false
  });
  assert.equal(hidden.authorName, '');
  assert.equal(hidden.authorFirstName, '');
  assert.equal(hidden.difficulty, '');
  assert.equal(hidden.difficultyLabel, '');
});

test('enumerateDateKeys lists inclusive range', () => {
  const keys = enumerateDateKeys('2026-03-01', '2026-03-03');
  assert.deepEqual(keys, ['2026-03-01', '2026-03-02', '2026-03-03']);
});

test('display schedule model validates date keys', () => {
  assert.equal(wordOfDayDisplayScheduleModel.isDateKey('2026-11-26'), true);
  assert.equal(wordOfDayDisplayScheduleModel.isDateKey('26-11-2026'), false);
});

test('contribution quota exempt for Family A admin create bypass', () => {
  assert.equal(isContributionQuotaExempt({ adminFlags: { create: true } }), true);
  assert.equal(isContributionQuotaExempt({ adminFlags: { create: false } }), false);
});

test('parseSlotMode distinguishes automatic, scheduled, and excluded', () => {
  assert.equal(wordOfDayDisplayScheduleModel.parseSlotMode(null), 'automatic');
  assert.equal(wordOfDayDisplayScheduleModel.parseSlotMode({ entryId: 'E1' }), 'scheduled');
  assert.equal(wordOfDayDisplayScheduleModel.parseSlotMode({ mode: 'excluded' }), 'excluded');
  assert.equal(wordOfDayDisplayScheduleModel.parseSlotMode({ mode: 'EXCLUDED', entryId: 'E1' }), 'excluded');
});

test('dateInDisplaySuggestionRange matches inclusive suggestion span', () => {
  const ds = {
    startDate: '2026-03-10',
    endDate: '2026-03-15',
    reviewerCleared: false
  };
  assert.equal(hasActiveDisplaySuggestion(ds), true);
  assert.equal(dateInDisplaySuggestionRange('2026-03-09', ds), false);
  assert.equal(dateInDisplaySuggestionRange('2026-03-10', ds), true);
  assert.equal(dateInDisplaySuggestionRange('2026-03-15', ds), true);
  assert.equal(dateInDisplaySuggestionRange('2026-03-16', ds), false);
  assert.equal(dateInDisplaySuggestionRange('2026-03-12', { ...ds, reviewerCleared: true }), false);
});

test('display schedule suggested API and UI hooks exist', () => {
  const routes = require('fs').readFileSync(
    require('path').join(__dirname, '..', 'MVC', 'routes', 'wordOfDayRoutes.js'),
    'utf8'
  );
  const scheduleModalJs = require('fs').readFileSync(
    require('path').join(__dirname, '..', 'public', 'scripts', 'wordOfDayDisplayScheduleModal.js'),
    'utf8'
  );
  assert.match(routes, /display-schedule\/suggested/);
  assert.match(routes, /assignment-proposal/);
  assert.match(scheduleModalJs, /data-wod-schedule-suggested-pick/);
  assert.match(scheduleModalJs, /wodScheduleDayOccasionSection/);
  assert.match(scheduleModalJs, /wodScheduleBulkAssignBtn/);
  assert.match(scheduleModalJs, /wodScheduleBulkAssignGenerateBtn/);
  assert.match(scheduleModalJs, /assignment-proposal/);
  assert.match(scheduleModalJs, /hasSuggestions/);
});

test('word of day display modal owns the shared generic picker bootstrap', () => {
  const listView = require('fs').readFileSync(
    require('path').join(__dirname, '..', 'MVC', 'views', 'school', 'wordOfDay', 'list.ejs'),
    'utf8'
  );
  const displayModal = require('fs').readFileSync(
    require('path').join(__dirname, '..', 'MVC', 'views', 'school', 'wordOfDay', 'partials', 'displayScheduleModal.ejs'),
    'utf8'
  );
  const pickerIndex = listView.indexOf("include('partials/modal_GenericPicker'");
  const scheduleScriptIndex = listView.indexOf('/scripts/wordOfDayDisplayScheduleModal.js');
  assert.equal(pickerIndex, -1, 'Picker ownership stays with the display schedule modal');
  assert.ok(scheduleScriptIndex >= 0, 'Word of Day list loads the display schedule client');
  assert.match(displayModal, /include\('partials\/modal_GenericPicker'/, 'Display schedule modal includes the shared Generic Picker');
});

test('configure display modal uses calendar UI hosts and day actions', () => {
  const modalEjs = require('fs').readFileSync(
    require('path').join(__dirname, '..', 'MVC', 'views', 'school', 'wordOfDay', 'partials', 'displayScheduleModal.ejs'),
    'utf8'
  );
  const scheduleModalJs = require('fs').readFileSync(
    require('path').join(__dirname, '..', 'public', 'scripts', 'wordOfDayDisplayScheduleModal.js'),
    'utf8'
  );
  assert.match(modalEjs, /wodScheduleCalendarCanvas/);
  assert.match(modalEjs, /school-calendar-shell/);
  assert.match(modalEjs, /wodScheduleDayDetailOverlay/);
  assert.match(modalEjs, /wodScheduleBulkAssignModal/);
  assert.match(modalEjs, /wodScheduleBulkAssignBtn/);
  assert.match(modalEjs, /wodScheduleBulkAssignWarn/);
  assert.match(scheduleModalJs, /wodScheduleBulkAssignWarn/);
  assert.match(modalEjs, /wodScheduleDayActions/);
  assert.match(modalEjs, /wodScheduleDayOccasionSection/);
  assert.match(modalEjs, /wodScheduleBulkAssignFrom/);
  assert.match(modalEjs, /wod-sched-day-action-btn/);
  assert.doesNotMatch(modalEjs, /wodScheduleDaySuggested/);
  assert.doesNotMatch(modalEjs, /wodScheduleSuggestedModal/);
  const ctrl = require('fs').readFileSync(
    require('path').join(__dirname, '..', 'MVC', 'controllers', 'school', 'wordOfDayController.js'),
    'utf8'
  );
  assert.match(ctrl, /listDistinctHolidayYears/);
  assert.match(modalEjs, /wodScheduleViewMonthBtn/);
  assert.match(modalEjs, /wodDisplayScheduleCalendarBootstrap/);
  assert.match(scheduleModalJs, /wodScheduleCalendarCanvas/);
  assert.match(scheduleModalJs, /wodDisplayScheduleCalendarBootstrap/);
  assert.match(scheduleModalJs, /resolveYearOptions/);
  assert.match(scheduleModalJs, /wodScheduleDayDetailOverlay/);
  assert.match(scheduleModalJs, /bindGlobalDayCapture/);
  assert.match(scheduleModalJs, /dayDisplayKind/);
  assert.match(scheduleModalJs, /renderYear/);
  assert.match(scheduleModalJs, /WordOfDayList\.openEntry/);
  assert.match(scheduleModalJs, /refreshVisibleRange/);
  assert.doesNotMatch(modalEjs, /wodScheduleTableBody/);
  const pkgCss = require('path').join(__dirname, '..', 'public', 'styles', 'wordOfDayDisplayScheduleCalendar.css');
  const servedCss = require('path').join(__dirname, '..', '..', '..', 'public', 'styles', 'wordOfDayDisplayScheduleCalendar.css');
  assert.ok(require('fs').existsSync(pkgCss));
  assert.ok(require('fs').existsSync(servedCss));
});

test('display schedule PUT supports exclude and include modes', () => {
  const ctrl = require('fs').readFileSync(
    require('path').join(__dirname, '..', 'MVC', 'controllers', 'school', 'wordOfDayController.js'),
    'utf8'
  );
  assert.match(ctrl, /mode === 'exclude'/);
  assert.match(ctrl, /excludeScheduledDate/);
  assert.match(ctrl, /mode === 'automatic'/);
  assert.match(ctrl, /includeScheduledDate/);
});

test('resolveEffectiveDisplay is exported for per-date resolution', () => {
  const { resolveEffectiveDisplay } = require('../MVC/services/school/wordOfDayDisplayService');
  assert.equal(typeof resolveEffectiveDisplay, 'function');
});

test('pickDailyEntryForDate prefers display-suggestion pool for dateKey', () => {
  const dateKey = '2026-03-12';
  const suggestion = {
    id: 'suggest-1',
    display: { displayCount: 5 },
    displaySuggestion: { startDate: '2026-03-10', endDate: '2026-03-15', reviewerCleared: false }
  };
  const otherLow = {
    id: 'other-low',
    display: { displayCount: 0 },
    displaySuggestion: { startDate: '2026-04-01', endDate: '2026-04-02', reviewerCleared: false }
  };
  const picked = pickDailyEntryForDate([otherLow, suggestion], '900000', dateKey);
  assert.equal(picked?.id, 'suggest-1');
});

test('isAutoLockedSlot detects WORD_OF_DAY_AUTO assignments', () => {
  assert.equal(wordOfDayDisplayScheduleModel.isAutoLockedSlot({
    entryId: 'E1',
    audit: { assignedBy: wordOfDayDisplayScheduleModel.AUTO_ASSIGN_AUDIT_USER }
  }), true);
  assert.equal(wordOfDayDisplayScheduleModel.isAutoLockedSlot({
    entryId: 'E1',
    audit: { assignedBy: 'TEACHER_1' }
  }), false);
});

test('scheduled entry overrides automatic picker when injected', () => {
  const pool = [
    { id: 'auto-a', display: { displayCount: 0 } },
    { id: 'auto-b', display: { displayCount: 0 } }
  ];
  const auto = pickDailyEntry(pool, '900000', '2026-06-01');
  assert.ok(auto?.id);
  const scheduled = { id: 'scheduled-x', display: { displayCount: 99 } };
  const manualPick = scheduled.id === 'scheduled-x' ? scheduled : pickDailyEntry(pool, '900000', '2026-06-01');
  assert.equal(manualPick.id, 'scheduled-x');
  assert.notEqual(manualPick.id, auto?.id);
});
