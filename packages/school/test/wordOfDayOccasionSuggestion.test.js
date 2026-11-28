'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const wordOfDayModel = require('../MVC/models/school/wordOfDayModel');
const {
  scoreTitleMatch,
  buildOccasionGroups,
  MIN_SCORE
} = require('../MVC/services/school/wordOfDayOccasionSuggestionService');

const repoRoot = path.resolve(__dirname, '..', '..', '..');

test('scoreTitleMatch handles exact and typo matches', () => {
  assert.equal(scoreTitleMatch('Ramadan', 'Ramadan'), 1);
  assert.ok(scoreTitleMatch('Ramadon', 'Ramadan') >= MIN_SCORE);
  assert.ok(scoreTitleMatch('christmas', 'Christmas Day') >= 0.75);
  assert.equal(scoreTitleMatch('unrelated', 'Thanksgiving'), 0);
});

test('buildOccasionGroups returns min and max dates per title', () => {
  const holidays = [
    { id: 'H1', date: '2026-03-01', title: 'Ramadan', type: 'Observance' },
    { id: 'H2', date: '2026-03-15', title: 'Ramadan', type: 'Observance' },
    { id: 'H3', date: '2026-03-30', title: 'Ramadan', type: 'Observance' }
  ];
  const groups = buildOccasionGroups(holidays, 'Ramadon');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].matchExact, false);
  assert.equal(groups[0].suggestedStart, '2026-03-01');
  assert.equal(groups[0].suggestedEnd, '2026-03-30');
  assert.equal(groups[0].dates.length, 3);
});

test('sanitizeDisplaySuggestion validates date order', () => {
  assert.throws(() => {
    wordOfDayModel.sanitizeDisplaySuggestion({
      startDate: '2026-05-01',
      endDate: '2026-04-01'
    }, {});
  }, /end date/);
});

test('sanitizeDisplaySuggestion stores reviewer clear metadata', () => {
  const row = wordOfDayModel.sanitizeDisplaySuggestion({
    occasionInput: 'Eid',
    reviewerCleared: true,
    reviewerClearedAt: '2026-01-01T00:00:00.000Z',
    reviewerClearedByName: 'Reviewer'
  }, {});
  assert.equal(row.reviewerCleared, true);
  assert.equal(row.startDate, '');
  assert.equal(row.reviewerClearedByName, 'Reviewer');
});

test('static: form and routes expose occasion suggestion UI and APIs', () => {
  const form = fs.readFileSync(path.join(__dirname, '..', 'MVC', 'views', 'school', 'wordOfDay', 'form.ejs'), 'utf8');
  const routes = fs.readFileSync(path.join(__dirname, '..', 'MVC', 'routes', 'wordOfDayRoutes.js'), 'utf8');
  assert.match(form, /wodOccasionInput/);
  assert.match(form, /wodPickOccasionSuggestionsBtn/);
  const wordOfDayFormJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'scripts', 'wordOfDayForm.js'), 'utf8');
  assert.match(wordOfDayFormJs, /openOccasionCalendar\(\{ fromSuggestions: true \}\)/);
  assert.match(wordOfDayFormJs, /data-wod-pick-suggestion/);
  assert.match(wordOfDayFormJs, /suggestionMode/);
  assert.match(form, /wodDisplaySuggestionInput/);
  assert.match(form, /include\('school\/wordOfDay\/partials\/wodOccasionCalendarModal'\)/);
  const calendarPartial = path.join(
    __dirname,
    '..',
    'MVC',
    'views',
    'school',
    'wordOfDay',
    'partials',
    'wodOccasionCalendarModal.ejs'
  );
  assert.ok(fs.existsSync(calendarPartial), 'wodOccasionCalendarModal partial must exist on disk');
  const calendarPartialSrc = fs.readFileSync(calendarPartial, 'utf8');
  assert.match(calendarPartialSrc, /attendance-hover-tip\.css/);
  assert.match(calendarPartialSrc, /wodOccasionCalendarYear/);
  assert.match(calendarPartialSrc, /wod-occasion-suggestion-rings/);
  assert.match(calendarPartialSrc, /school-autosave-broadcast/);
  assert.doesNotMatch(calendarPartialSrc, /<select[^>]+wodOccasionCalendarYear/);
  const pickerJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'scripts', 'holidayYearCalendarPicker.js'), 'utf8');
  assert.match(pickerJs, /sch-event-tip/);
  assert.match(pickerJs, /data-tip-bg/);
  assert.match(routes, /occasion-suggestions/);
  assert.match(routes, /holiday-year\/:year/);
  assert.match(routes, /clear-display-suggestion/);
});