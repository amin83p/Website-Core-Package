'use strict';

const assert = require('assert');
const test = require('node:test');

const presentation = require('../MVC/services/school/notificationCenterRulePresentationService');
const taskSync = require('../MVC/services/school/notificationCenterTaskSyncService');

test('resolveNotificationCenterTaskScheduleType maps seven weekdays to daily', () => {
  const daily = presentation.resolveNotificationCenterTaskScheduleType([0, 1, 2, 3, 4, 5, 6]);
  assert.equal(daily.scheduleType, 'daily');
  assert.deepEqual(daily.daysOfWeek, []);

  const weekly = presentation.resolveNotificationCenterTaskScheduleType([1, 3, 5]);
  assert.equal(weekly.scheduleType, 'weekly');
  assert.deepEqual(weekly.daysOfWeek, [1, 3, 5]);
});

test('formatRuleCriteriaSummary distinguishes daily status vs period rollup', () => {
  const dailyRule = {
    ruleType: 'student_poor_attendance',
    criteria: {
      evaluationMode: 'daily_session_status',
      sessionStatuses: { absent: { enabled: true }, late: { enabled: true } }
    }
  };
  assert.match(presentation.formatRuleCriteriaSummary(dailyRule), /run date/);
  assert.match(presentation.formatRuleCriteriaSummary(dailyRule), /Absent/);

  const periodRule = {
    ruleType: 'student_poor_attendance',
    criteria: {
      evaluationMode: 'period_thresholds',
      sessionDateRange: { type: 'this_week' }
    }
  };
  assert.match(presentation.formatRuleCriteriaSummary(periodRule), /rollup through run date/);
  assert.match(presentation.formatRuleCriteriaSummary(periodRule), /this week/i);
});

test('formatRuleRunScheduleSummary includes time and timezone', () => {
  const summary = presentation.formatRuleRunScheduleSummary({
    schedule: { scheduleEnabled: true, runAtTime: '08:15', daysOfWeek: [0, 1, 2, 3, 4, 5, 6] }
  }, 'America/Edmonton');
  assert.match(summary, /Daily/);
  assert.match(summary, /08:15/);
  assert.match(summary, /America\/Edmonton/);
});

test('task sync re-exports schedule type resolver', () => {
  assert.equal(typeof taskSync.resolveNotificationCenterTaskScheduleType, 'function');
});