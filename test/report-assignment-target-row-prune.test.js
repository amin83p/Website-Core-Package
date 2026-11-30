'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const reportViewService = require('../packages/school/MVC/services/school/reportViewService');
const schoolDataService = require('../packages/school/MVC/services/school/schoolDataService');

function withPatched(target, replacements, callback) {
  const originals = {};
  Object.entries(replacements).forEach(([key, value]) => {
    originals[key] = target[key];
    target[key] = value;
  });
  return Promise.resolve()
    .then(callback)
    .finally(() => {
      Object.entries(originals).forEach(([key, value]) => {
        target[key] = value;
      });
    });
}

test('removeAssignmentTargetRowIfNoInstances skips when row id missing', async () => {
  assert.deepEqual(
    await reportViewService.removeAssignmentTargetRowIfNoInstances('ASN-1', '', {}),
    { removed: false }
  );
});

test('removeAssignmentTargetRowIfNoInstances keeps row when instances remain', async () => {
  let updateCalled = false;
  await withPatched(schoolDataService, {
    fetchData: async () => [{ id: 'INS-1', assignmentRowId: 'ROW-A' }],
    getDataById: async () => ({ id: 'ASN-1', targetRows: [{ rowId: 'ROW-A' }] }),
    updateData: async () => { updateCalled = true; }
  }, async () => {
    const result = await reportViewService.removeAssignmentTargetRowIfNoInstances('ASN-1', 'ROW-A', { id: 'USER-1' });
    assert.deepEqual(result, { removed: false });
    assert.equal(updateCalled, false);
  });
});

test('removeAssignmentTargetRowIfNoInstances removes row when no instances remain', async () => {
  let savedTargetRows = null;
  await withPatched(schoolDataService, {
    fetchData: async () => [],
    getDataById: async () => ({
      id: 'ASN-1',
      targetRows: [{ rowId: 'ROW-A' }, { rowId: 'ROW-B' }],
      audit: {}
    }),
    updateData: async (_type, _id, payload) => {
      savedTargetRows = payload.targetRows;
    }
  }, async () => {
    const result = await reportViewService.removeAssignmentTargetRowIfNoInstances('ASN-1', 'ROW-A', { id: 'USER-1' });
    assert.deepEqual(result, { removed: true });
    assert.equal(savedTargetRows.length, 1);
    assert.equal(savedTargetRows[0].rowId, 'ROW-B');
  });
});