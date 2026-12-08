'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const assistedService = require('../MVC/services/school/postTrainingSurveyAssistedResponseService');
const surveyModel = require('../MVC/models/school/schoolPostTrainingSurveyModel');

test('assisted SWAG helpers detect pending offers', () => {
  const eligible = {
    status: 'completed',
    offerSwagAfterCompletion: true,
    studentResponse: { swagOffer: { status: 'pending', itemIds: ['shirt'] } }
  };
  assert.equal(assistedService.hasPendingAssistedSwag(eligible), true);
  assert.equal(assistedService.canAccessAssistedSwagOffer(eligible), true);
  const resolved = {
    ...eligible,
    studentResponse: { swagOffer: { status: 'selected', itemIds: ['shirt'], selection: {} } }
  };
  assert.equal(assistedService.hasPendingAssistedSwag(resolved), false);
});

test('assisted swag draft normalizes item selection', () => {
  const draft = surveyModel.normalizeAssistedSwagDraft({
    itemId: 'shirt-1',
    sizeId: 'sz-m',
    showAddressPage: true,
    savedAt: '2026-01-01T00:00:00.000Z'
  });
  assert.equal(draft.itemId, 'shirt-1');
  assert.equal(draft.sizeId, 'sz-m');
  assert.equal(draft.showAddressPage, true);
});

test('assisted response URLs preserve mode query', () => {
  assert.match(assistedService.assistedResponseSwagUrl('survey-1', 'collect'), /\/assisted-response\/swag\?mode=collect/);
  assert.match(assistedService.assistedResponseUrl('survey-1', 'admin_edit'), /\/assisted-response\?mode=admin_edit/);
  assert.match(
    assistedService.assistedResponseUrl('survey-1', 'collect', { step: 'questions' }),
    /\/assisted-response\?mode=collect&step=questions/
  );
});