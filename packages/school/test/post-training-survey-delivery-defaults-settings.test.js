'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const deliveryService = require('../MVC/services/school/postTrainingSurveyDeliveryDefaultsPolicyService');
const deliveryModel = require('../MVC/models/school/postTrainingSurveyDeliveryDefaultsPolicyModel');
const surveyModel = require('../MVC/models/school/schoolPostTrainingSurveyModel');

test('delivery defaults policy normalizes channels and attempts', () => {
  const normalized = deliveryService.normalizePolicyInput({
    deliveryMethods: [
      { channel: 'email', enabled: true, maxAttempts: 5, sortOrder: 0 },
      { channel: 'phone', enabled: false, maxAttempts: 1, sortOrder: 1 },
      { channel: 'in_person', enabled: true, maxAttempts: 0, sortOrder: 2 }
    ]
  });
  assert.equal(normalized.usesCustomDefaults, true);
  assert.equal(normalized.deliveryMethods.find((row) => row.channel === 'email').maxAttempts, 5);
  assert.throws(
    () => deliveryService.normalizePolicyInput({ deliveryMethods: [] }),
    /required/i
  );
  assert.throws(
    () => deliveryService.normalizePolicyInput({
      deliveryMethods: [
        { channel: 'email', enabled: false, maxAttempts: 1, sortOrder: 0 },
        { channel: 'phone', enabled: false, maxAttempts: 1, sortOrder: 1 },
        { channel: 'in_person', enabled: false, maxAttempts: 1, sortOrder: 2 }
      ]
    }),
    /at least one delivery method/i
  );
});

test('delivery defaults policy resolves default assignee fields', () => {
  const resolved = deliveryService.resolvePolicy({
    usesCustomDefaults: true,
    deliveryMethods: deliveryService.defaultDeliveryMethods(),
    defaultAssigneePersonId: 'staff-1',
    defaultAssigneeNameSnapshot: 'Alex Staff'
  });
  assert.equal(resolved.defaultAssigneePersonId, 'staff-1');
  assert.equal(resolved.defaultAssigneeNameSnapshot, 'Alex Staff');
  const empty = deliveryService.resolvePolicy({});
  assert.equal(empty.defaultAssigneePersonId, '');
});

test('resolveDefaultAssigneeFieldsForSave rejects unknown staff', async (t) => {
  const plannerService = require('../MVC/services/school/postTrainingSurveyPlannerService');
  t.mock.method(plannerService, 'listStaffAssigneeOptions', async () => [
    { personId: 'staff-2', name: 'Valid' }
  ]);
  const reqUser = { activeOrgId: 'org' };
  await assert.rejects(
    () => deliveryService.resolveDefaultAssigneeFieldsForSave('staff-9', reqUser),
    /staff member/i
  );
  const ok = await deliveryService.resolveDefaultAssigneeFieldsForSave('staff-2', reqUser);
  assert.deepEqual(ok, { defaultAssigneePersonId: 'staff-2', defaultAssigneeNameSnapshot: 'Valid' });
});

test('delivery defaults model saves and reloads per organization', async () => {
  const orgId = `ORG_TEST_DELIVERY_${Date.now()}`;
  const patch = deliveryService.normalizePolicyInput({
    deliveryMethods: [
      { channel: 'email', enabled: true, maxAttempts: 4, sortOrder: 0 },
      { channel: 'phone', enabled: true, maxAttempts: 2, sortOrder: 1 },
      { channel: 'in_person', enabled: false, maxAttempts: 1, sortOrder: 2 }
    ]
  });
  await deliveryModel.savePolicyForOrg(orgId, {
    ...patch,
    defaultAssigneePersonId: 'staff-a',
    defaultAssigneeNameSnapshot: 'Staff A'
  }, 'TESTER');
  const loaded = await deliveryModel.getPolicyForOrg(orgId);
  assert.equal(loaded.usesCustomDefaults, true);
  assert.equal(loaded.defaultAssigneePersonId, 'staff-a');
  assert.equal(loaded.defaultAssigneeNameSnapshot, 'Staff A');
  assert.equal(loaded.deliveryMethods.find((row) => row.channel === 'email').maxAttempts, 4);
  assert.equal(loaded.deliveryMethods.find((row) => row.channel === 'in_person').enabled, false);
});

test('settings catalog, routes, panel, and dirty-save script are wired', () => {
  const catalog = fs.readFileSync(path.join(ROOT, 'MVC', 'config', 'schoolSettingsCatalog.js'), 'utf8');
  const routes = fs.readFileSync(path.join(ROOT, 'MVC', 'routes', 'schoolSettingsRoutes.js'), 'utf8');
  const panel = fs.readFileSync(path.join(ROOT, 'MVC', 'views', 'school', 'settings', 'partials', 'postTrainingSurveyDeliveryDefaultsSettingsPanel.ejs'), 'utf8');
  const script = fs.readFileSync(path.join(ROOT, 'public', 'scripts', 'postTrainingSurveyDeliveryDefaultsSettings.js'), 'utf8');
  const plannerSrc = fs.readFileSync(path.join(ROOT, 'MVC', 'services', 'school', 'postTrainingSurveyPlannerService.js'), 'utf8');
  const wrapper = fs.readFileSync(path.join(ROOT, 'MVC', 'views', 'school', 'settings', 'partials', 'postTrainingSurveySettingsPanel.ejs'), 'utf8');
  assert.match(catalog, /post-training-survey-settings/);
  assert.match(wrapper, /post-training-survey-settings/);
  assert.match(routes, /post-training-survey-delivery-defaults/);
  assert.match(panel, /btnSavePostTrainingSurveyDeliveryDefaults/);
  assert.match(panel, /ptsDeliveryDefault_<%= channel %>_attempts/);
  assert.match(script, /post-training-survey-delivery-defaults/);
  assert.match(script, /saveButton\.disabled/);
  assert.match(script, /defaultAssigneePersonId/);
  assert.match(panel, /ptsDeliveryDefaultAssignee/);
  assert.match(plannerSrc, /defaultAssigneePersonId/);
  assert.match(plannerSrc, /postTrainingSurveyDeliveryDefaultsPolicyModel/);
  assert.equal(surveyModel.defaultDeliveryMethods().length, 3);
});

test('delivery defaults settings script enables save after edits', () => {
  const script = fs.readFileSync(path.join(ROOT, 'public', 'scripts', 'postTrainingSurveyDeliveryDefaultsSettings.js'), 'utf8');
  const form = {
    querySelector() { return null; },
    querySelectorAll(selector) {
      if (String(selector).includes('pts-delivery-default')) {
        return [
          { addEventListener() {} },
          { addEventListener() {} }
        ];
      }
      return [];
    },
    addEventListener() {}
  };
  const channels = ['email', 'phone', 'in_person'];
  const inputs = {
    ptsDeliveryDefault_email_enabled: { checked: true },
    ptsDeliveryDefault_phone_enabled: { checked: true },
    ptsDeliveryDefault_in_person_enabled: { checked: true },
    ptsDeliveryDefault_email_attempts: { value: '2' },
    ptsDeliveryDefault_phone_attempts: { value: '3' },
    ptsDeliveryDefault_in_person_attempts: { value: '1' }
  };
  const saveButton = { disabled: true, focus() {} };
  const document = {
    getElementById(id) {
      if (id === 'postTrainingSurveyDeliveryDefaultsForm') return form;
      if (id === 'btnSavePostTrainingSurveyDeliveryDefaults') return saveButton;
      if (id === 'postTrainingSurveyDeliveryDefaultsJson') return { value: '' };
      if (id === 'ptsDeliveryDefaultAssignee') return { value: '', addEventListener() {} };
      return inputs[id] || null;
    },
    querySelector() { return null; }
  };
  const window = {};
  vm.runInNewContext(script, { window, document });
  assert.equal(saveButton.disabled, true);
  inputs.ptsDeliveryDefault_email_attempts.value = '6';
  window.PostTrainingSurveyDeliveryDefaultsSettings.syncDirtyState();
  assert.equal(saveButton.disabled, false);
});