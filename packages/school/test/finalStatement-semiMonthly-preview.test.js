'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const preview = require('../MVC/services/school/finalStatementSemiMonthlyPreviewService');

test('listSemiMonthlyAnchorDates returns 15th and month end within range', () => {
  const anchors = preview.listSemiMonthlyAnchorDates('2026-01-10', '2026-02-20');
  assert.deepEqual(anchors, ['2026-01-15', '2026-01-31', '2026-02-15']);
});

test('snapSessionDateToAnchor picks nearest semi-monthly anchor in month', () => {
  assert.equal(preview.snapSessionDateToAnchor('2026-01-10'), '2026-01-15');
  assert.equal(preview.snapSessionDateToAnchor('2026-01-25'), '2026-01-31');
  assert.equal(preview.snapSessionDateToAnchor('2026-01-22'), '2026-01-15');
});

test('buildSemiMonthlyMarkGrid averages marks per anchor and template', () => {
  const grid = preview.buildSemiMonthlyMarkGrid({
    startDate: '2026-01-01',
    endDate: '2026-01-31',
    semiMonthlyTemplateIds: ['t1', 't2'],
    markRows: [
      { templateId: 't1', templateTitle: 'Template A', sessionDate: '2026-01-08', markPercent: 80 },
      { templateId: 't1', templateTitle: 'Template A', sessionDate: '2026-01-12', markPercent: 90 },
      { templateId: 't2', templateTitle: 'Template B', sessionDate: '2026-01-28', markPercent: 75 }
    ]
  });
  assert.deepEqual(grid.anchorDates, ['2026-01-15', '2026-01-31']);
  assert.equal(grid.templates.length, 2);
  assert.equal(grid.cells['2026-01-15'].t1.averagePercent, 85);
  assert.equal(grid.cells['2026-01-15'].t1.instanceCount, 2);
  assert.equal(grid.cells['2026-01-31'].t2.displayPercent, '75%');
});