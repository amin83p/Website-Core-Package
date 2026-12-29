'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const attendanceService = require('../MVC/services/school/finalStatementAttendanceService');

test('listMonthKeysInRange includes first and last month', () => {
  const keys = attendanceService.listMonthKeysInRange('2026-01-15', '2026-03-02');
  assert.deepEqual(keys, ['2026-01', '2026-02', '2026-03']);
});

test('buildMonthlyAttendanceForBand reads roster attendance field', () => {
  const rows = attendanceService.buildMonthlyAttendanceForBand({
    personId: 'p1',
    startDate: '2026-07-01',
    endDate: '2026-12-31',
    classIds: ['c1'],
    classes: [{
      id: 'c1',
      title: 'CLASS AM',
      sessions: [{ sessionDate: '2026-08-15', roster: [{ personId: 'p1', attendance: 'absent' }] }]
    }]
  });
  assert.equal(rows[0].unexcusedAbsent, 1);
});

test('buildAttendancePreview merges per-band monthly counts', () => {
  const preview = attendanceService.buildAttendancePreview({
    dateSpan: { startDate: '2026-01-01', endDate: '2026-02-28' },
    bands: [
      {
        band: 'morning',
        enrollmentCount: 2,
        attendanceMonths: [
          {
            monthKey: '2026-01',
            unexcusedAbsent: 1,
            acfMorning: 0,
            acfAfternoon: 0,
            leftEarly: 0,
            excusedAbsent: 0,
            unexcusedLate: 2,
            excusedLate: 0
          }
        ]
      },
      {
        band: 'afternoon',
        enrollmentCount: 1,
        attendanceMonths: [
          {
            monthKey: '2026-01',
            unexcusedAbsent: 0,
            acfMorning: 0,
            acfAfternoon: 3,
            leftEarly: 0,
            excusedAbsent: 1,
            unexcusedLate: 0,
            excusedLate: 0
          }
        ]
      },
      {
        band: 'evening',
        enrollmentCount: 0,
        attendanceMonths: []
      }
    ]
  });

  assert.deepEqual(preview.activeBands, ['morning', 'afternoon']);
  assert.equal(preview.months.length, 2);
  assert.equal(preview.cells['2026-01'].morning.unexcusedAbsent, 1);
  assert.equal(preview.cells['2026-01'].afternoon.acfAfternoon, 3);
  assert.equal(preview.cells['2026-02'].morning.unexcusedAbsent, 0);
});