'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const service = require('../MVC/services/school/postTrainingSurveyAccessPolicyService');

test('Post Training Survey access policy exposes the configured identity fields', () => {
  assert.equal(service.DEFAULT_POLICY.validityDays, 14);
  assert.deepEqual(
    service.getFieldCatalog().map((field) => field.key),
    ['PHONE', 'POSTAL_CODE', 'FIRST_NAME', 'FAMILY_NAME', 'EMAIL']
  );
});

test('access policy validates validity days and authentication selections', () => {
  assert.deepEqual(
    service.normalizePolicyInput({ validityDays: '30', authentication: { enabled: false, fields: ['EMAIL'] } }),
    {
      serviceKey: 'POST_TRAINING_SURVEY',
      validityDays: 30,
      minimumSwagAverageMark: null,
      authentication: { enabled: false, fields: [] },
      schemaVersion: 1
    }
  );
  assert.deepEqual(
    service.normalizePolicyInput({ validityDays: 7, authentication: { enabled: true, fields: ['email', 'FIRST_NAME', 'UNKNOWN'] } }),
    {
      serviceKey: 'POST_TRAINING_SURVEY',
      validityDays: 7,
      minimumSwagAverageMark: null,
      authentication: { enabled: true, fields: ['EMAIL', 'FIRST_NAME'] },
      schemaVersion: 1
    }
  );
  assert.throws(
    () => service.normalizePolicyInput({ validityDays: 0, authentication: { enabled: false, fields: [] } }),
    /between 1 and 365/i
  );
  assert.throws(
    () => service.normalizePolicyInput({ validityDays: 14, authentication: { enabled: true, fields: [] } }),
    /at least one identity field/i
  );
});

test('SWAG minimum is optional and accepts marks from 1 through 10 in tenths', () => {
  const readMinimum = (value) => service.normalizePolicyInput({ minimumSwagAverageMark: value }).minimumSwagAverageMark;
  assert.equal(readMinimum(''), null);
  assert.equal(readMinimum(1), 1);
  assert.equal(readMinimum('7.5'), 7.5);
  assert.equal(readMinimum(10), 10);
  for (const invalid of [false, 0.9, 7.55, 10.1, 'invalid']) {
    assert.throws(() => readMinimum(invalid), { statusCode: 400 });
  }
});

test('identity values normalize and compare all selected fields', () => {
  const policy = service.normalizePolicyInput({
    validityDays: 14,
    authentication: { enabled: true, fields: ['PHONE', 'POSTAL_CODE', 'FIRST_NAME', 'FAMILY_NAME', 'EMAIL'] }
  });
  const stored = service.buildIdentityValues({
    person: {
      name: { first: 'Alex', last: 'Student' },
      contact: {
        phone: '(780) 555-0101',
        email: 'Alex.Student@example.com'
      },
      addresses: [{ postalCode: 'T5J 1A1' }]
    }
  });
  assert.equal(service.compareIdentity(policy, stored, {
    PHONE: '+1 (780) 555-0101',
    POSTAL_CODE: 't5j-1a1',
    FIRST_NAME: ' alex ',
    FAMILY_NAME: 'STUDENT',
    EMAIL: 'alex.student@EXAMPLE.com'
  }).ok, true);
  assert.equal(service.compareIdentity(policy, stored, {
    PHONE: '7805550101',
    POSTAL_CODE: 'T5J1A1',
    FIRST_NAME: 'Alex',
    FAMILY_NAME: 'Other',
    EMAIL: 'alex.student@example.com'
  }).ok, false);
});

test('settings UI and Mongo index declarations are registered', () => {
  const catalog = fs.readFileSync(path.join(__dirname, '..', 'MVC', 'config', 'schoolSettingsCatalog.js'), 'utf8');
  const wrapper = fs.readFileSync(path.join(__dirname, '..', 'MVC', 'views', 'school', 'settings', 'partials', 'postTrainingSurveySettingsPanel.ejs'), 'utf8');
  const panel = fs.readFileSync(path.join(__dirname, '..', 'MVC', 'views', 'school', 'settings', 'partials', 'postTrainingSurveyEmailSettingsPanel.ejs'), 'utf8');
  const script = fs.readFileSync(path.join(__dirname, '..', 'public', 'scripts', 'postTrainingSurveyEmailSettings.js'), 'utf8');
  const indexes = require('../config/mongoIndexes');
  assert.match(catalog, /post-training-survey-settings/);
  assert.match(wrapper, /post-training-survey-settings/);
  assert.match(panel, /postTrainingSurveyValidityDays/);
  assert.match(panel, /postTrainingSurveyAuthenticationEnabled/);
  assert.match(panel, /postTrainingSurveyMinimumSwagAverageMark/);
  assert.match(script, /post-training-survey-email-settings/);
  assert.ok(indexes.schoolPostTrainingSurveyAccessPolicies.some((row) => row.options?.unique && row.key?.orgId));
  assert.ok(indexes.schoolPostTrainingSurveyVerificationAttempts.some((row) => row.options?.expireAfterSeconds === 0));
});
