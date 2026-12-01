'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolveSessionFillReportsOpenHref,
  attachSessionFillReportsOpenMeta
} = require('../MVC/services/school/sessionReportInstanceService');

test('resolveSessionFillReportsOpenHref uses V2 when group has one instance', () => {
  const rows = [{
    matrixHref: '/school/reports/instances/matrix/A-1?teacherId=T1',
    matrixGroupKey: 'g1',
    href: '/school/reports/instances/edit-v2/INST-9'
  }];
  const open = resolveSessionFillReportsOpenHref(rows);
  assert.equal(open.openMode, 'instance');
  assert.equal(open.href, '/school/reports/instances/edit-v2/INST-9');
});

test('resolveSessionFillReportsOpenHref keeps matrix when multiple instances share group', () => {
  const matrixHref = '/school/reports/instances/matrix/A-1?teacherId=T1';
  const open = resolveSessionFillReportsOpenHref([
    { matrixHref, matrixGroupKey: 'g1', href: '/school/reports/instances/edit-v2/I1' },
    { matrixHref, matrixGroupKey: 'g1', href: '/school/reports/instances/edit-v2/I2' }
  ]);
  assert.equal(open.openMode, 'matrix');
  assert.equal(open.href, matrixHref);
});

test('attachSessionFillReportsOpenMeta stamps rows in the same group', () => {
  const matrixHref = '/school/reports/instances/matrix/A-1?teacherId=T1';
  const enriched = attachSessionFillReportsOpenMeta([
    {
      matrixHref,
      matrixGroupKey: 'g1',
      href: '/school/reports/instances/edit-v2/ONLY'
    }
  ]);
  assert.equal(enriched[0].fillReportsOpenMode, 'instance');
  assert.equal(enriched[0].fillReportsOpenHref, '/school/reports/instances/edit-v2/ONLY');
});