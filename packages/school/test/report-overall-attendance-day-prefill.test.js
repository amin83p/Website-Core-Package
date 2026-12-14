const test = require('node:test');
const assert = require('node:assert/strict');

const reportService = require('../MVC/services/school/reportService');

test('buildOverallAttendanceDayPrefill treats outside-enrollment sessions as No Class', () => {
  const sessions = [{
    sessionId: 'SES-NOV30',
    id: 'SES-NOV30',
    date: '2026-11-30',
    roster: [{ personId: 'P1', attendance: '' }]
  }];
  const expectedSessionIds = new Set();
  const notApplicableSessionIds = new Set(['SES-NOV30']);
  const prefill = reportService.buildOverallAttendanceDayPrefill({
    sessions,
    studentPersonId: 'P1',
    statusMap: new Map(),
    applicability: { expectedSessionIds, notApplicableSessionIds },
    reportPeriod: { startDate: '2026-11-01', dueDate: '2026-11-30' }
  });

  assert.equal(prefill.attendance_presence_30, 'X');
  assert.equal(prefill.attendance_note_30, 'No Class');
});

test('buildOverallAttendanceDayPrefill ignores non-applicable sessions when another exists same day', () => {
  const sessions = [
    {
      sessionId: 'SES-AM',
      date: '2026-11-30',
      roster: [{ personId: 'P1', attendance: '' }]
    },
    {
      sessionId: 'SES-PM',
      date: '2026-11-30',
      roster: [{ personId: 'P1', attendance: 'present' }]
    }
  ];
  const expectedSessionIds = new Set(['SES-PM']);
  const notApplicableSessionIds = new Set(['SES-AM']);
  const prefill = reportService.buildOverallAttendanceDayPrefill({
    sessions,
    studentPersonId: 'P1',
    statusMap: new Map(),
    applicability: { expectedSessionIds, notApplicableSessionIds },
    reportPeriod: { startDate: '2026-11-01', dueDate: '2026-11-30' }
  });

  assert.equal(prefill.attendance_presence_30, 'Y');
  assert.match(String(prefill.attendance_note_30 || ''), /Present/i);
});

test('buildOverallAttendanceDayPrefill marks enrolled unmarked sessions as Not Marked', () => {
  const sessions = [{
    sessionId: 'SES-NOV30',
    date: '2026-11-30',
    roster: [{ personId: 'P1', attendance: '' }]
  }];
  const expectedSessionIds = new Set(['SES-NOV30']);
  const notApplicableSessionIds = new Set();
  const prefill = reportService.buildOverallAttendanceDayPrefill({
    sessions,
    studentPersonId: 'P1',
    statusMap: new Map(),
    applicability: { expectedSessionIds, notApplicableSessionIds },
    reportPeriod: { startDate: '2026-11-01', dueDate: '2026-11-30' }
  });

  assert.equal(prefill.attendance_presence_30, '*');
  assert.equal(prefill.attendance_note_30, 'Not Marked');
});