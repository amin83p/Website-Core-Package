'use strict';

const assert = require('assert');
const test = require('node:test');

const sessionUncompletedNotificationService = require('../packages/school/MVC/services/school/sessionUncompletedNotificationService');

test('formatNotificationEmailPeriodLabel uses clear today wording with date', () => {
  const label = sessionUncompletedNotificationService.formatNotificationEmailPeriodLabel(
    { type: 'today' },
    '2026-12-10'
  );
  assert.equal(label, 'today (2026-12-10)');
  assert.doesNotMatch(label, /organization calendar/i);
});

test('describeSessionDateRange today label is short for UI', () => {
  const label = sessionUncompletedNotificationService.describeSessionDateRange({ type: 'today' });
  assert.equal(label, 'today');
});