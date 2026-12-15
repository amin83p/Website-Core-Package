'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs').promises;
const path = require('node:path');

const settingsModel = require('../MVC/models/systemSettingsModel');
const dataBackendRuntime = require('../MVC/infrastructure/runtime/dataBackendRuntime');

const settingsPath = path.join(__dirname, '..', 'data', 'systemSettings.json');

test('updateSettings skips JSON write when MongoDB backend is active', async () => {
  const before = await fs.readFile(settingsPath, 'utf8');
  const originalMode = dataBackendRuntime.getActiveDataBackendMode();
  dataBackendRuntime.setActiveDataBackendConfig({ mode: 'mongo' });
  try {
    await settingsModel.updateSettings({
      app: {
        headerBroadcast: {
          enabled: true,
          message: 'mongo-only-write-test-token'
        }
      }
    }, { id: 'test-user' });
    const after = await fs.readFile(settingsPath, 'utf8');
    assert.equal(after, before);
    assert.equal(after.includes('mongo-only-write-test-token'), false);
  } finally {
    dataBackendRuntime.setActiveDataBackendConfig({ mode: originalMode });
  }
});