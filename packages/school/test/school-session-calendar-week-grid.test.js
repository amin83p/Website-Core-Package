const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadSessionCalendarCore() {
  const scriptPath = path.join(__dirname, '../public/scripts/sessionCalendarCore.js');
  const code = fs.readFileSync(scriptPath, 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox);
  return sandbox.window.SessionCalendarCore;
}

test('formatHours is exported for enrollment calendar modal', () => {
  const core = loadSessionCalendarCore();
  assert.equal(typeof core.formatHours, 'function');
  assert.equal(core.formatHours(1), '1 Hr');
  assert.equal(core.formatHours(2), '2 Hrs');
});

test('buildEnrollmentBlockHtml is exported for delete review week blocks', () => {
  const core = loadSessionCalendarCore();
  assert.equal(typeof core.buildEnrollmentBlockHtml, 'function');
  const html = core.buildEnrollmentBlockHtml({
    sessionId: 'SES_1',
    start: '09:00',
    end: '10:00',
    durationHours: 1,
    isSessionDeletePreview: true
  }, new Set());
  assert.match(html, /is-session-delete-preview/);
  assert.match(html, /Will delete/);
});

test('timeToMinutes parses clock and ISO datetime start times', () => {
  const core = loadSessionCalendarCore();
  assert.equal(core.timeToMinutes('09:00'), 9 * 60);
  assert.equal(core.timeToMinutes('2026-11-05T09:00:00'), 9 * 60);
  const pos = core.calculatePosition('2026-11-05T09:00:00', '2026-11-05T10:00:00', {});
  assert.ok(Number.isFinite(pos.left));
  assert.ok(pos.left >= 0 && pos.left < 100);
});

test('buildWeekBlocks pads partial weeks with inRange flags', () => {
  const core = loadSessionCalendarCore();
  const blocks = core.buildWeekBlocks({ startDate: '2026-01-13', endDate: '2026-01-16' });
  assert.equal(blocks.length, 1);
  const week = blocks[0];
  assert.equal(week.days.length, 7);
  assert.equal(week.days[0].inRange, false);
  assert.equal(week.days[1].date, '2026-01-13');
  assert.equal(week.days[1].inRange, true);
  assert.equal(week.days[4].inRange, true);
});

test('resolveFortnightGridSpan covers full padded grid for partial fortnights', () => {
  const core = loadSessionCalendarCore();
  const span = core.resolveFortnightGridSpan('2026-12-01', '2026-12-15');
  assert.equal(span.startDate, '2026-11-30');
  assert.equal(span.endDate, '2026-12-27');
});

test('buildFortnightRangeBlocks uses fixed Monday-aligned 14-day rows', () => {
  const core = loadSessionCalendarCore();
  const blocks = core.buildFortnightRangeBlocks(
    { startDate: '2026-01-10', endDate: '2026-01-24' },
    { filterStartDate: '2026-01-10', filterEndDate: '2026-01-24' }
  );
  assert.equal(blocks.length, 2);
  blocks.forEach((block) => {
    assert.equal(block.days.length, 14);
    assert.equal(block.weekStart, block.days[0].date);
    assert.equal(block.weekEnd, block.days[13].date);
  });
  assert.equal(blocks[0].weekStart, '2026-01-05');
  const single = core.buildFortnightRangeBlocks(
    { startDate: '2026-01-13', endDate: '2026-01-16' },
    { filterStartDate: '2026-01-13', filterEndDate: '2026-01-16' }
  );
  assert.equal(single.length, 1);
  assert.equal(single[0].days.length, 14);
  assert.equal(single[0].days.filter((d) => d.inRange).length, 4);
  assert.equal(single[0].days[0].inRange, false);
});

test('filterWeekDaysForDisplay keeps out-of-range padding when hiding empty days', () => {
  const core = loadSessionCalendarCore();
  const days = [
    { date: '2026-01-12', inRange: false },
    { date: '2026-01-13', inRange: true },
    { date: '2026-01-14', inRange: true },
    { date: '2026-01-15', inRange: true }
  ];
  const eventsByDate = {
    '2026-01-13': [{ sessionId: 'A' }],
    '2026-01-14': [],
    '2026-01-15': [{ sessionId: 'B' }]
  };
  const filtered = core.filterWeekDaysForDisplay(days, eventsByDate, true);
  assert.deepEqual(filtered.map((row) => row.date), ['2026-01-12', '2026-01-13', '2026-01-15']);
});

test('formatWeekLabelHtml includes month week, ISO week, and date range', () => {
  const core = loadSessionCalendarCore();
  const text = core.formatWeekLabel('2026-08-17', '2026-08-23');
  assert.match(text, /August Week Three/);
  assert.match(text, /Year Week 34/);
  assert.match(text, /2026-08-17 – 2026-08-23/);
  const html = core.formatWeekLabelHtml('2026-08-17', '2026-08-23');
  assert.match(html, /session-cal-week-label-primary/);
  assert.match(html, /session-cal-week-label-year/);
  assert.match(html, /session-cal-week-label-dates/);
});

test('computeViewRange fourWeeks spans 28 days from Monday', () => {
  const core = loadSessionCalendarCore();
  const range = core.computeViewRange('fourWeeks', '2026-01-15');
  assert.equal(range.preset, 'fourWeeks');
  assert.equal(range.startDate, '2026-01-12');
  assert.equal(range.endDate, '2026-02-08');
  const blocks = core.buildWeekBlocks(range);
  assert.equal(blocks.length, 4);
});

test('shiftViewRange fourWeeks moves anchor by 28 days', () => {
  const core = loadSessionCalendarCore();
  const base = core.computeViewRange('fourWeeks', '2026-01-15');
  const next = core.shiftViewRange(base, 1);
  assert.equal(next.startDate, '2026-02-09');
  assert.equal(next.endDate, '2026-03-08');
});

test('shiftViewRange fourWeeks keeps preset when preset only on state', () => {
  const core = loadSessionCalendarCore();
  const base = core.computeViewRange('fourWeeks', '2026-08-24');
  const shifted = core.shiftViewRange({ startDate: base.startDate, endDate: base.endDate, preset: 'fourWeeks' }, 1);
  assert.equal(shifted.preset, 'fourWeeks');
  assert.equal(core.viewRangeDayCount(shifted), 28);
});

test('clampViewRangeToBounds expands collapsed fourWeeks window at enrollment end', () => {
  const core = loadSessionCalendarCore();
  const squashed = {
    preset: 'fourWeeks',
    startDate: '2026-12-15',
    endDate: '2026-12-15',
    anchorDate: '2026-12-15'
  };
  const clamped = core.clampViewRangeToBounds(squashed, { minDate: '2026-08-24', maxDate: '2026-12-17' });
  assert.equal(clamped.preset, 'fourWeeks');
  assert.equal(clamped.endDate, '2026-12-17');
  assert.equal(clamped.startDate, '2026-11-20');
  assert.equal(core.viewRangeDayCount(clamped), 28);
});

test('formatClockTimeRange uses compact same-period range labels', () => {
  const core = loadSessionCalendarCore();
  assert.equal(core.formatClockTimeRange('09:00', '10:30'), '9 – 10:30 AM');
  assert.equal(core.formatClockTimeRange('11:30', '13:00'), '11:30 AM – 1 PM');
  assert.match(core.formatDayHeaderHtml('2026-08-17', 'vertical'), /session-cal-day-header-weekday/);
});

test('renderVerticalWeekGrid gives solo sessions full width when other overlaps exist same day', () => {
  const core = loadSessionCalendarCore();
  const container = {
    style: { setProperty() {} },
    dataset: {},
    innerHTML: ''
  };
  const eventsByDate = {
    '2026-09-08': [
      { sessionId: 'OVERLAP_A', date: '2026-09-08', start: '09:00', end: '10:00' },
      { sessionId: 'OVERLAP_B', date: '2026-09-08', start: '09:00', end: '12:00' },
      { sessionId: 'SOLO_C', date: '2026-09-08', start: '12:30', end: '15:30' }
    ]
  };
  const ok = core.renderVerticalWeekGrid(eventsByDate, container, null, {
    viewRange: { startDate: '2026-09-08', endDate: '2026-09-08' },
    dayWidth: 200,
    enableTimeHover: false,
    buildPositionedBlockHtml: (ev) => `<span data-test-session="${ev.sessionId}"></span>`
  });
  assert.equal(ok, true);
  const positionedChunks = container.innerHTML.split('session-cal-positioned-vertical').slice(1);
  const overlapA = positionedChunks.find((chunk) => chunk.includes('data-test-session="OVERLAP_A"'));
  const overlapB = positionedChunks.find((chunk) => chunk.includes('data-test-session="OVERLAP_B"'));
  const soloC = positionedChunks.find((chunk) => chunk.includes('data-test-session="SOLO_C"'));
  assert.ok(overlapA);
  assert.ok(overlapB);
  assert.ok(soloC);
  assert.match(overlapA, /width:calc\(50% - 4px\)/);
  assert.match(overlapB, /width:calc\(50% - 4px\)/);
  assert.match(soloC, /width:calc\(100% - 4px\)/);
  assert.match(overlapA, /data-track-count="2"/);
  assert.match(overlapA, /is-overlap-lane/);
});

test('renderHorizontalWeekGrid uses fortnight blocks when fortnightRangeBlocks is set', () => {
  const core = loadSessionCalendarCore();
  const container = {
    style: { setProperty() {} },
    classList: { toggle() {} },
    dataset: {},
    innerHTML: ''
  };
  const eventsByDate = {
    '2026-01-13': [{ sessionId: 'A', date: '2026-01-13', start: '09:00', end: '10:00' }],
    '2026-01-20': [{ sessionId: 'B', date: '2026-01-20', start: '10:00', end: '11:00' }]
  };
  const ok = core.renderHorizontalWeekGrid(eventsByDate, container, null, {
    viewRange: { startDate: '2026-01-05', endDate: '2026-01-25' },
    filterStartDate: '2026-01-13',
    filterEndDate: '2026-01-20',
    fortnightRangeBlocks: true,
    enableTimeHover: false,
    buildPositionedBlockHtml: (ev) => `<span data-test-session="${ev.sessionId}"></span>`
  });
  assert.equal(ok, true);
  assert.match(container.innerHTML, /session-cal-week-row-continuous/);
  assert.equal(container.dataset.sessionVisibleDayCount, '14');
});

test('renderVerticalWeekGrid uses custom block builder callback', () => {
  const core = loadSessionCalendarCore();
  const container = {
    style: { setProperty() {} },
    dataset: {},
    innerHTML: ''
  };
  const eventsByDate = {
    '2026-01-15': [{ sessionId: 'SES_1', date: '2026-01-15', start: '09:00', end: '10:00' }]
  };
  let builderCalled = false;
  const ok = core.renderVerticalWeekGrid(eventsByDate, container, null, {
    viewRange: { startDate: '2026-01-15', endDate: '2026-01-15' },
    dayWidth: 200,
    enableTimeHover: false,
    buildPositionedBlockHtml: (ev) => {
      builderCalled = true;
      return `<span data-test-session="${ev.sessionId}">custom</span>`;
    }
  });
  assert.equal(ok, true);
  assert.equal(builderCalled, true);
  assert.match(container.innerHTML, /data-test-session="SES_1"/);
  assert.match(container.innerHTML, /session-cal-time-gutter/);
});
