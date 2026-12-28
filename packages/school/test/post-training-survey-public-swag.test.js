'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const expressLayouts = require('express-ejs-layouts');
const surveyController = require('../MVC/controllers/school/postTrainingSurveyController');
const publicRoutes = require('../MVC/routes/schoolPostTrainingSurveyPublicRoutes');
const questionnaireAccess = require('../MVC/services/school/postTrainingSurveyQuestionnaireAccessService');
const surveyAccess = require('../MVC/services/school/postTrainingSurveyUpdateAccessService');
const surveyService = require('../MVC/services/school/postTrainingSurveyService');
const assistedService = require('../MVC/services/school/postTrainingSurveyAssistedResponseService');
const surveyEmailTemplates = require('../MVC/services/school/postTrainingSurveyEmailTemplateService');
const schoolEmailTemplates = require('../MVC/services/school/schoolEmailTemplateService');
const schoolSwagService = require('../MVC/services/school/schoolSwagService');
const swagDelivery = require('../MVC/services/school/postTrainingSurveySwagDeliveryService');
const studentProfileLinks = require('../MVC/services/school/schoolStudentProfileLinkService');
const personAccess = require('../MVC/services/school/schoolPersonAccessService');
const delivery = require('../MVC/services/school/postTrainingSurveyEmailDeliveryService');
const schoolRepositories = require('../MVC/repositories/school');
const questionnaireModel = require('../MVC/models/school/schoolPostTrainingSurveyQuestionnaireModel');
const surveyModel = require('../MVC/models/school/schoolPostTrainingSurveyModel');
const tokens = require('../MVC/repositories/school/postTrainingSurveyAccessTokenRepository');
const responses = require('../MVC/repositories/school/postTrainingSurveyResponseRepository');
const policyService = require('../MVC/services/school/postTrainingSurveyAccessPolicyService');
const emailOutbox = require('../../../MVC/services/emailOutboxService');
const { registerManifestAssets } = require('../../../MVC/services/packageViewAssetService');
const { buildStaticAssetUrl } = require('../../../MVC/utils/staticAssetUrl');
const manifest = require('../package.manifest.json');
const { normalizeDeliveryAddress, requireDeliveryAddress } = require('../MVC/models/school/postTrainingSurveyDeliveryAddress');
const deliveryAddress = {
  line1: '15 Training Avenue',
  line2: '',
  city: 'Edmonton',
  province: 'Alberta',
  postalCode: 'T5J 0N3',
  country: 'Canada'
};

test('Canadian deliveries validate province and city together while preserving incomplete drafts and old records', () => {
  assert.deepEqual(requireDeliveryAddress({ ...deliveryAddress, postalCode: 't5j0n3', country: 'CA', province: 'AB' }), deliveryAddress);
  assert.equal(requireDeliveryAddress({ ...deliveryAddress, city: 'Montreal', province: 'QC', postalCode: 'H2Y 1C6' }).city, 'Montr\u00e9al');
  assert.equal(requireDeliveryAddress({ line1: '12 Main' }, { partial: true }).country, 'Canada');
  const foreign = { ...deliveryAddress, country: 'US' };
  assert.deepEqual(normalizeDeliveryAddress(foreign), foreign);
  assert.throws(() => requireDeliveryAddress(foreign, { partial: true }), { statusCode: 400 });
  for (const change of [foreign, { province: '' }, { province: 'Ontario' }, { city: '' }, { province: 'CA' }, { postalCode: '90210' }]) {
    assert.throws(() => requireDeliveryAddress({ ...deliveryAddress, ...change }), { statusCode: 400 });
  }
});

function setup(t, options = {}) {
  const token = { id: 'issued-invitation', surveyId: 'survey', orgId: 'org', status: 'issued', issuedAt: new Date().toISOString() };
  const replacement = { ...token, id: 'replacement-invitation', status: 'queued', issuedAt: '' };
  const deliveryRows = [];
  const assigneePersonId = options.assigneeContact ? 'assignee' : '';
  let survey = surveyModel.normalizeStoredSurvey({
    id: token.surveyId,
    orgId: token.orgId,
    studentId: 'student',
    studentNameSnapshot: 'Jordan',
    assigneePersonId,
    assigneeNameSnapshot: assigneePersonId ? 'Staff Assignee' : '',
    status: 'new',
    activePublicInvitation: options.legacy ? null : { id: token.id, activatedAt: token.issuedAt },
    offerSwagAfterCompletion: options.offer !== false,
    eligibleSwagIds: options.noSwagAssigned ? [] : ['shirt', 'pin', 'hidden', 'external']
  });
  const shirt = {
    id: 'shirt', orgId: 'org', name: 'Training shirt', available: options.available !== false,
    images: [
      { url: '/uploads/test/training-shirt-back.webp', mimeType: 'image/webp', sortOrder: 1 },
      { url: '/uploads/test/training-shirt.png', mimeType: 'image/png', sortOrder: 0 },
      '/uploads/test/training-shirt-tag.jpg'
    ],
    sizes: [{ id: 'small', name: 'Small' }],
    colors: [{ id: 'blue', name: 'Blue' }]
  };
  const policy = policyService.normalizePolicyInput({
    minimumSwagAverageMark: options.minimum === undefined ? 7.4 : options.minimum,
    authentication: { enabled: options.verify === true, fields: ['FIRST_NAME'] }
  });
  const type = options.unrated ? 'text' : 'rating_10';
  const questionnaire = { version: 1, questions: [
    { id: 'q1', prompt: 'First question', answerType: type },
    { id: 'q2', prompt: 'Second question', answerType: type }
  ] };
  const payload = {
    questionnaireVersion: 1,
    answers: [{ questionId: 'q1', value: options.unrated ? 'Good' : '7' }, {
      questionId: 'q2', value: options.unrated ? 'Great' : String(options.secondMark ?? 8)
    }]
  };
  t.mock.method(tokens, 'getByToken', async (value) => value === 'other'
    ? { ...replacement }
    : { ...token });
  t.mock.method(tokens, 'listBySurvey', async () => [replacement, token]);
  t.mock.method(tokens, 'getById', async (id) => id === token.id ? { ...token } : { ...replacement });
  t.mock.method(tokens, 'completeByToken', async (value, { completedAt }) => {
    const row = value === 'other' ? replacement : token;
    Object.assign(row, { status: 'completed', completedAt });
    return { ...row };
  });
  t.mock.method(tokens, 'recordSent', async (id, details) => Object.assign(id === token.id ? token : replacement, details));
  t.mock.method(emailOutbox, 'listEntries', async (query) => deliveryRows
    .filter((row) => row.orgId === query.orgId__eq && row.meta.source === query['meta.source__eq']
      && row.meta.surveyId === query['meta.surveyId__eq'] && (!query.status__eq || row.status === query.status__eq))
    .sort((a, b) => b.sentAt.localeCompare(a.sentAt)).slice(0, query.limit));
  t.mock.method(policyService, 'getPolicyForOrg', async () => policy);
  t.mock.method(policyService, 'getAttemptState', async () => null);
  t.mock.method(policyService, 'clearFailedAttempts', async () => {});
  t.mock.method(questionnaireModel, 'getQuestionnaireForOrg', async () => questionnaire);
  function assertOrganizationScope(scope) {
    assert.equal(scope.activeOrgId, token.orgId);
    assert.equal(scope.denyAll, false);
    assert.equal(scope.canViewAll, false);
  }
  t.mock.method(schoolRepositories.postTrainingSurveys, 'list', async ({ scope }) => {
    assertOrganizationScope(scope);
    return scope.activeOrgId === survey.orgId ? [survey] : [];
  });
  t.mock.method(schoolRepositories.students, 'list', async ({ scope }) => {
    assertOrganizationScope(scope);
    return [{ id: 'student', orgId: 'org', personId: 'person' }];
  });
  if (options.verify || options.assigneeContact) {
    t.mock.method(personAccess, 'getPersonById', async ({ reqUser, personId }) => {
      assert.equal(reqUser.activeOrgId, token.orgId);
      if (personId === 'assignee') {
        return { id: 'assignee', contact: { email: 'assignee@example.test' } };
      }
      if (options.verify) {
        assert.equal(personId, 'person');
        return { id: 'person', name: { first: 'Jordan' } };
      }
      return null;
    });
  }
  const catalog = [
    shirt,
    { id: 'pin', orgId: 'org', name: 'Lapel pin', available: options.available !== false, thumbnailUrl: '/uploads/test/pin.png' },
    { id: 'unlisted', orgId: 'org', name: 'Travel bag', available: !options.emptyCatalog },
    { id: 'hidden', orgId: 'org', name: 'Retired hat', available: false },
    { id: 'external', orgId: 'other-org', name: 'Other organization mug' }
  ];
  t.mock.method(schoolRepositories.swag, 'list', async ({ scope }) => {
    assertOrganizationScope(scope);
    return catalog;
  });
  t.mock.method(responses, 'updateResponse', async (id, orgId, buildPatch) => {
    assert.equal(id, survey.id);
    assert.equal(orgId, survey.orgId);
    const patch = buildPatch(survey);
    if (!patch) return null;
    survey = surveyModel.normalizeStoredSurvey({ ...survey, ...patch });
    return survey;
  });
  return {
    payload, token, replacement, policy, shirt, catalog, questionnaire, deliveryRows, survey: () => survey,
    patchSurvey: (patch) => { survey = surveyModel.normalizeStoredSurvey({ ...survey, ...patch }); }
  };
}

test('SWAG appears only above the configured mark and skips nonqualifying responses', async (t) => {
  for (const [label, options, qualifies] of [
    ['exact threshold', { minimum: 7.5 }, false],
    ['above minimum', { secondMark: 9 }, true],
    ['below minimum', { secondMark: 7 }, false],
    ['blank minimum', { minimum: null }, false],
    ['no ratings', { unrated: true }, false],
    ['disabled offer', { offer: false }, false],
    ['no assigned items', { noSwagAssigned: true }, false],
    ['unavailable items', { available: false }, false],
    ['empty catalog', { available: false, emptyCatalog: true }, false]
  ]) {
    await t.test(label, async (t) => {
      const fixture = setup(t, options);
      const result = await delivery.completePublicSurvey('link', {}, fixture.payload);
      assert.equal(result.nextUrl.endsWith('/swag'), qualifies);
      assert.equal(fixture.survey().status, qualifies ? 'in_progress' : 'completed');
      if (options.unrated) assert.equal(fixture.survey().studentResponse.overallMark, null);
      const context = await delivery.getPublicSwagContext('link', {});
      assert.deepEqual(context?.items.map((item) => item.id) || [], qualifies ? ['pin', 'shirt'] : []);
    });
  }
});

test('public invitations hydrate saved scores from studentResponse when no publicInviteDraft exists', async (t) => {
  const fixture = setup(t);
  fixture.patchSurvey({
    status: 'in_progress',
    publicInviteDraft: null,
    studentResponse: {
      questionnaireVersion: 1,
      answers: fixture.payload.answers.map((answer) => ({ ...answer, answerType: 'rating_10' })),
      overallMark: 7.5
    }
  });
  const verified = { session: {} };
  await policyService.markSessionVerified(verified, 'link');
  const ready = await delivery.getPublicResponseContext('link', verified);
  assert.deepEqual(ready.draftAnswers.map(({ value }) => value), ['7', '8']);
  assert.equal(ready.questionnaire?.questions?.length, 2);
});

test('SWAG resumes with the original verified invitation and persists just one selection', async (t) => {
  const fixture = setup(t, { verify: true });
  const verifiedRequest = { session: {} };
  const newSession = { session: {} };
  await assert.rejects(delivery.completePublicSurvey('link', newSession, fixture.payload), { statusCode: 403 });
  assert.equal((await delivery.getPublicResponseContext('link', newSession)).questionnaire, null);
  await policyService.markSessionVerified(verifiedRequest, 'link');
  const first = await delivery.completePublicSurvey('link', verifiedRequest, fixture.payload);
  assert.equal(first.nextUrl.endsWith('/swag'), true);
  const retry = await delivery.completePublicSurvey('link', verifiedRequest, fixture.payload);
  assert.equal(retry.nextUrl.endsWith('/swag'), true);
  const engagementOnly = fixture.survey().activityLog.every((entry) => (
    ['survey_invitation_opened', 'survey_started'].includes(entry.type)
  ));
  assert.equal(engagementOnly, true);
  await assert.rejects(delivery.getPublicSwagContext('other', verifiedRequest), { statusCode: 410 });
  assert.equal(await delivery.getPublicSwagContext('link', newSession), null);
  assert.equal((await delivery.getPublicResponseContext('link', newSession)).pendingSwag, true);
  await assert.rejects(delivery.submitPublicSwag('link', newSession, { skip: true }), { statusCode: 403 });
  await delivery.verifyPublicSurvey({ token: 'link', req: newSession, submittedValues: { FIRST_NAME: 'Jordan' } });
  const { items, draftRevision } = await delivery.getPublicSwagContext('link', newSession);
  assert.deepEqual(items.find(({ id }) => id === 'shirt').images, [
    { url: '/uploads/test/training-shirt.png', mimeType: 'image/png' },
    { url: '/uploads/test/training-shirt-back.webp', mimeType: 'image/webp' },
    { url: '/uploads/test/training-shirt-tag.jpg', mimeType: '' }
  ]);
  await assert.rejects(delivery.submitPublicSwag('link', newSession, { itemId: 'external' }), { statusCode: 409 });
  await assert.rejects(delivery.submitPublicSwag('link', newSession, { itemId: 'shirt', sizeId: 'invalid', colorId: 'blue' }), { statusCode: 409 });
  fixture.shirt.available = false;
  await assert.rejects(delivery.submitPublicSwag('link', newSession, { itemId: 'shirt', sizeId: 'small', colorId: 'blue' }), { statusCode: 409 });
  fixture.shirt.available = true;
  await assert.rejects(delivery.submitPublicSwag('link', newSession, { itemId: 'shirt', sizeId: 'small', colorId: 'blue' }), { statusCode: 400 });
  assert.equal(fixture.survey().studentResponse, null);
  await delivery.submitPublicSwag('link', newSession, { itemId: 'shirt', sizeId: 'small', colorId: 'blue', deliveryAddress, revision: draftRevision });
  await delivery.submitPublicSwag('link', newSession, { skip: true });
  const selection = fixture.survey().studentResponse.swagOffer.selection;
  assert.equal(selection.itemName, 'Training shirt');
  assert.equal(selection.sizeName, 'Small');
  assert.equal(selection.colorName, 'Blue');
  assert.deepEqual(fixture.survey().studentResponse.swagOffer.deliveryAddress, deliveryAddress);
  assert.equal(await delivery.getPublicSwagContext('link', newSession), null);
  assert.deepEqual((await delivery.getPublicResponseContext('link', newSession)).swagSelection, selection);
});

test('a public invitation cannot open a survey in another organization', async (t) => {
  const fixture = setup(t);
  fixture.token.orgId = 'other-org';
  await assert.rejects(delivery.getPublicResponseContext('link', {}), { statusCode: 404 });
});

test('an authorized admin can compare the student file address and correct the survey address', async (t) => {
  const fixture = setup(t);
  await delivery.completePublicSurvey('link', {}, fixture.payload);
  await delivery.submitPublicSwag('link', {}, { itemId: 'pin', deliveryAddress, revision: fixture.survey().publicInviteDraft.revision });
  const admin = { id: 'admin', activeOrgId: 'org' };
  let canEditDelivery = false;
  t.mock.method(surveyService, 'getSurveyById', async () => fixture.survey());
  t.mock.method(surveyAccess, 'evaluateSurveyUpdateAccess', async () => ({
    canManageSurveySwagDelivery: canEditDelivery
  }));
  const change = { deliveryAddress: { ...deliveryAddress, line2: 'Suite 2' }, deliveryAddressVersion: 0 };
  await assert.rejects(swagDelivery.updateDeliveryAddress('survey', 'org', admin, change), { statusCode: 403 });

  canEditDelivery = true;
  const profileAddress = { ...deliveryAddress, line2: 'Suite 2', type: 'home' };
  const file = { addresses: [profileAddress] };
  let canOpenStudentFile = false;
  t.mock.method(studentProfileLinks, 'evaluateCanOpenStudentProfile', async () => canOpenStudentFile);
  t.mock.method(personAccess, 'getPersonById', async () => file);
  assert.equal(await swagDelivery.getStudentFile(fixture.survey(), admin), null);
  canOpenStudentFile = true;
  assert.deepEqual(await swagDelivery.getStudentFile(fixture.survey(), admin), {
    href: '/school/students/edit/student',
    addresses: [{ label: 'Home', value: '15 Training Avenue, Suite 2, Edmonton, Alberta, T5J 0N3, Canada' }]
  });
  await swagDelivery.updateDeliveryAddress('survey', 'org', admin, change);
  const offer = fixture.survey().studentResponse.swagOffer;
  assert.deepEqual(offer.deliveryAddress, change.deliveryAddress);
  assert.equal(offer.deliveryAddressVersion, 1);
  assert.equal(offer.selection.itemId, 'pin');
  assert.deepEqual(file.addresses, [profileAddress]);
  assert.equal(fixture.survey().activityLog.at(-1).title, 'SWAG delivery address updated');
  await assert.rejects(swagDelivery.updateDeliveryAddress('survey', 'org', admin, change), { statusCode: 409 });
});

test('SWAG can be declined, and expired offers cannot be submitted', async (t) => {
  await t.test('decline', async (t) => {
    const fixture = setup(t);
    await delivery.completePublicSurvey('link', {}, fixture.payload);
    fixture.policy.minimumSwagAverageMark = 10;
    await delivery.submitPublicSwag('link', {}, { skip: true, revision: fixture.survey().publicInviteDraft.revision });
    assert.equal(fixture.survey().studentResponse.swagOffer.status, 'skipped');
  });
  await t.test('expire', async (t) => {
    const fixture = setup(t);
    await delivery.completePublicSurvey('link', {}, fixture.payload);
    fixture.patchSurvey({ activePublicInvitation: { id: fixture.token.id, activatedAt: new Date(Date.now() - 20 * 86400000).toISOString() } });
    await assert.rejects(delivery.getPublicSwagContext('link', {}), { statusCode: 410 });
    await assert.rejects(delivery.submitPublicSwag('link', {}, { skip: true }), { statusCode: 410 });
  });
});

test('a successful replacement reopens the same draft and rejects the previous link', async (t) => {
  const fixture = setup(t);
  await delivery.completePublicSurvey('link', {}, fixture.payload);
  const first = fixture.survey().publicInviteDraft;
  const partialAddress = { line1: deliveryAddress.line1 };
  const { revision } = await delivery.savePublicSwagDraft('link', {}, {
    itemId: 'shirt', revision: first.revision, deliveryAddress: partialAddress, showAddressPage: true
  });
  await assert.rejects(delivery.getPublicResponseContext('other', {}), { statusCode: 410 });
  const sentAt = new Date(Date.parse(fixture.token.issuedAt) + 100).toISOString();
  const row = {
    id: 'email-1', orgId: 'org', to: 'student@example.test', subject: 'Survey invitation', status: 'failed', sentAt,
    meta: { source: delivery.SOURCE, surveyId: 'survey', tokenId: fixture.replacement.id }
  };
  fixture.deliveryRows.push(row);
  await delivery.syncOutboxStatus(row, 'failed');
  assert.equal((await delivery.getPublicResponseContext('link', {})).pendingSwag, true);
  row.status = 'sent';
  await delivery.syncOutboxStatus(row, 'sent');
  await delivery.syncOutboxStatus({
    ...row, id: 'older', sentAt: fixture.token.issuedAt, meta: { ...row.meta, tokenId: fixture.token.id }
  }, 'sent');
  await assert.rejects(delivery.savePublicSwagDraft('link', {}, { itemId: 'shirt', revision }), { statusCode: 410 });
  await assert.rejects(delivery.verifyPublicSurvey({ token: 'link', req: {} }), { statusCode: 410 });
  const resumed = await delivery.getPublicSwagContext('other', {});
  assert.equal(resumed.draftRevision, revision);
  assert.equal(resumed.draftSwag.showAddressPage, true);
  assert.equal(resumed.draftSwag.deliveryAddress.line1, partialAddress.line1);
  assert.equal(resumed.draftSwag.deliveryAddress.city, '');
  assert.deepEqual((await delivery.getPublicResponseContext('other', {})).draftAnswers.map(({ value }) => value), ['7', '8']);

  const edited = { ...fixture.payload, revision, answers: fixture.payload.answers.map((answer) => ({ ...answer, value: '6' })) };
  await assert.rejects(delivery.completePublicSurvey('other', {}, edited), /cannot be changed/);
  await delivery.submitPublicSwag('other', {}, { skip: true, revision });
  assert.equal(fixture.survey().status, 'completed');
  assert.equal(fixture.survey().studentResponse.overallMark, 7.5);
  assert.equal(fixture.survey().studentResponse.swagOffer.status, 'skipped');
  assert.equal(await delivery.canDispatchInvitation(row), false);
  fixture.deliveryRows.length = 0;
  const history = await delivery.getDeliveryStatus({ orgId: 'org', surveyId: 'survey', survey: fixture.survey() });
  assert.equal(history.canSend, false);
  assert.deepEqual(history.sentHistory[0], { id: row.id, recipient: row.to, subject: row.subject, sentAt });
});

test('a copied draft activates after confirmation and retains answers saved by an older link', async (t) => {
  const fixture = setup(t, { legacy: true });
  fixture.patchSurvey({ publicInviteDraft: {
    accessTokenId: fixture.token.id, questionnaireVersion: 1, answers: [{ questionId: 'q1', value: '7' }]
  } });
  fixture.replacement.status = 'prepared';
  fixture.replacement.draftExpiresAt = new Date(Date.now() + 60000).toISOString();
  t.mock.method(surveyService, 'getSurveyById', async () => fixture.survey());
  t.mock.method(tokens, 'getById', async () => ({ ...fixture.replacement }));
  t.mock.method(tokens, 'promotePrepared', async (_id, patch, options) => Object.assign(fixture.replacement, patch, { status: options.status }));
  assert.deepEqual((await delivery.getPublicResponseContext('link', {})).draftAnswers.map(({ value }) => value), ['7']);
  const copy = { orgId: 'org', surveyId: 'survey', reqUser: {}, draftId: fixture.replacement.id };
  await delivery.activateCopiedEmail(copy);
  await delivery.activateCopiedEmail(copy);
  await assert.rejects(delivery.getPublicResponseContext('link', {}), { statusCode: 410 });
  assert.deepEqual((await delivery.getPublicResponseContext('other', {})).draftAnswers.map(({ value }) => value), ['7']);
});

test('legacy public completion awaiting SWAG resumes, and changed questions require review', async (t) => {
  const fixture = setup(t, { legacy: true });
  fixture.token.status = 'completed';
  fixture.patchSurvey({
    status: 'completed', completionSource: 'student_submission', completedAt: fixture.token.issuedAt,
    studentResponse: {
      questionnaireVersion: 1, completionTokenId: fixture.token.id, submittedAt: fixture.token.issuedAt, overallMark: 8,
      answers: fixture.payload.answers.map((answer) => ({ ...answer, answerType: 'rating_10' })),
      swagOffer: { status: 'pending', itemIds: ['pin'] }
    }
  });
  assert.equal((await delivery.getPublicResponseContext('link', {})).pendingSwag, true);
  assert.equal(fixture.survey().status, 'in_progress');
  fixture.questionnaire.version = 2;
  assert.deepEqual((await delivery.getPublicSwagContext('link', {})).questionnaireReviewRequired, true);
  await assert.rejects(delivery.submitPublicSwag('link', {}, { skip: true }), /Contact your training team/);
});

test('sent history pages keep each original recipient and scope entries to the survey', async (t) => {
  const fixture = setup(t);
  const meta = { source: delivery.SOURCE, surveyId: 'survey' };
  fixture.deliveryRows.push(...Array.from({ length: 21 }, (_, i) => ({
    id: `email-${i}`, orgId: 'org', status: 'sent', to: `student-${i}@example.test`, subject: `Invitation ${i}`,
    sentAt: new Date(Date.UTC(2026, 10, 8, i)).toISOString(), meta
  })));
  fixture.deliveryRows.push(
    { ...fixture.deliveryRows[0], id: 'other-survey', meta: { ...meta, surveyId: 'another-survey' } },
    { ...fixture.deliveryRows[0], id: 'other-org', orgId: 'other-org' },
    { ...fixture.deliveryRows[0], id: 'not-sent', status: 'queued' }
  );
  const status = await delivery.getDeliveryStatus({ orgId: 'org', surveyId: 'survey', survey: fixture.survey(), historyPage: 2 });
  assert.equal(status.sentCount, 21);
  assert.equal(status.pendingCount, 1);
  assert.deepEqual(status.historyPagination, { currentPage: 2, totalPages: 2 });
  assert.equal(status.sentHistory.length, 1);
  assert.equal(status.sentHistory[0].recipient, 'student-0@example.test');
  assert.equal(status.sentHistory[0].subject, 'Invitation 0');
});

test('history links restore each sent invitation without replacing the current invitation', async (t) => {
  const fixture = setup(t);
  Object.assign(fixture.token, { outboxId: 'first-email', sentAt: fixture.token.issuedAt });
  const newerTimestamp = new Date(Date.parse(fixture.token.issuedAt) + 1000).toISOString();
  fixture.patchSurvey({ activePublicInvitation: { id: fixture.replacement.id, activatedAt: newerTimestamp } });
  t.mock.method(surveyService, 'getSurveyById', async () => fixture.survey());
  t.mock.method(tokens, 'revealToken', async (invite) => invite.id === fixture.token.id ? 'original-link' : 'new-link');
  t.mock.method(emailOutbox, 'getById', async (id) => ({
    id, orgId: 'org', status: id === 'queued' ? 'queued' : 'sent',
    meta: { source: delivery.SOURCE, surveyId: id === 'other-survey' ? 'other' : 'survey', tokenId: fixture.replacement.id }
  }));
  const scope = { orgId: 'org', surveyId: 'survey', reqUser: { activeOrgId: 'org' } };
  assert.match(await delivery.getSentEmailLink({ ...scope, outboxId: 'first-email' }), /\/original-link$/);
  assert.match(await delivery.getSentEmailLink({ ...scope, outboxId: 'second-email' }), /\/new-link$/);
  await assert.rejects(delivery.getSentEmailLink({ ...scope, outboxId: 'other-survey' }), { statusCode: 404 });
  await assert.rejects(delivery.getSentEmailLink({ ...scope, outboxId: 'queued' }), { statusCode: 404 });
  assert.equal(fixture.survey().activePublicInvitation.id, fixture.replacement.id);
});

test('email preview and sending use the current Person addresses and one invitation for all selected recipients', async (t) => {
  const fixture = setup(t);
  const primary = 'primary@example.test';
  const alternate = 'alternate@example.test';
  let emails = [{ email: primary, isPrimary: true }, { email: alternate }, { email: primary.toUpperCase() }];
  const prepared = { ...fixture.replacement, status: 'prepared', templateId: 'template' };
  t.mock.method(personAccess, 'getPersonById', async ({ personId }) => {
    assert.equal(personId, 'person');
    return { id: personId, contact: { email: 'old@example.test', emails } };
  });
  t.mock.method(surveyService, 'getSurveyById', async () => fixture.survey());
  t.mock.method(surveyService, 'recordEmailOutreachFromPlatform', async () => {});
  t.mock.method(surveyEmailTemplates, 'getTemplateById', async () => ({ id: 'template', name: 'Invitation' }));
  const renderEmail = ({ overrides }) => ({
    subject: 'Survey',
    plainText: overrides.SURVEY_LINK,
    html: overrides.SURVEY_LINK,
    bodyInner: overrides.SURVEY_LINK
  });
  t.mock.method(schoolEmailTemplates, 'renderPreviewForInApp', async (options) => renderEmail(options));
  t.mock.method(schoolEmailTemplates, 'renderPreview', renderEmail);
  t.mock.method(tokens, 'create', async () => prepared);
  t.mock.method(tokens, 'updateById', async () => {});
  t.mock.method(tokens, 'getById', async () => prepared);
  t.mock.method(tokens, 'revealToken', async () => 'one-invitation');
  const promote = t.mock.method(tokens, 'promotePrepared', async () => {});
  const enqueue = t.mock.method(emailOutbox, 'enqueue', async (row) => ({ ...row, id: 'email' }));
  const scope = { orgId: 'org', surveyId: 'survey', reqUser: { activeOrgId: 'org' }, templateId: 'template' };
  const preview = await delivery.prepareEmail(scope);
  assert.deepEqual(preview.recipientOptions, [primary, alternate]);
  assert.deepEqual(preview.recipientEmails, [primary]);
  const send = { ...scope, draftId: prepared.id, sendNow: true };
  await assert.rejects(delivery.sendPreparedEmail({ ...send, recipientEmails: ['not-an-email'] }), { statusCode: 400 });
  await assert.rejects(delivery.sendPreparedEmail({ ...send, recipientEmails: [] }), { statusCode: 400 });
  emails = [{ email: alternate }, { email: primary, isPrimary: true }];
  const sent = await delivery.sendPreparedEmail({ ...send, recipientEmails: [primary, alternate] });
  assert.equal(sent.to, [primary, alternate].join(', '));
  assert.equal(promote.mock.callCount(), 1);
  assert.equal(enqueue.mock.callCount(), 1);
  const [row] = enqueue.mock.calls[0].arguments;
  assert.equal(row.to, primary);
  assert.deepEqual(row.meta.recipients, [primary, alternate]);
  assert.equal(row.meta.tokenId, prepared.id);
  assert.match(row.text, /\/one-invitation$/);
});

async function startSurveySite(t, { registerAssets = true } = {}) {
  t.mock.method(questionnaireAccess, 'assertCanManageQuestionnaire', async () => {});

  const app = express();
  const projectRoot = path.resolve(__dirname, '../../..');
  const session = { csrfToken: 'test-csrf' };
  app.set('view engine', 'ejs');
  app.set('views', [path.join(projectRoot, 'MVC/views'), path.resolve(__dirname, '../MVC/views')]);
  app.set('layout', 'layouts/layout');
  app.use(expressLayouts);
  app.use(express.static(path.join(projectRoot, 'public')));
  if (registerAssets) await registerManifestAssets({ app, packageId: 'school', manifest });
  app.use((req, res, next) => {
    req.session = session;
    res.locals.staticAssetUrl = (assetPath) => buildStaticAssetUrl(assetPath, 'abcdef');
    next();
  });
  app.use('/school/post-training-surveys/public', publicRoutes);
  app.get('/school/post-training-surveys/questionnaire/preview', (req, res) => {
    req.user = { activeOrgId: 'org' };
    return surveyController.showQuestionnairePreview(req, res);
  });
  app.get('/school/post-training-surveys/questionnaire/preview/swag', (req, res) => {
    req.user = { activeOrgId: 'org' };
    return surveyController.showQuestionnaireSwagPreview(req, res);
  });
  app.get('/school/post-training-surveys/questionnaire/preview/thank-you', (req, res) => {
    req.user = { activeOrgId: 'org' };
    return surveyController.showQuestionnaireThankYouPreview(req, res);
  });
  app.get('/school/post-training-surveys/:id/assisted-response', (req, res) => {
    req.user = { id: req.query.admin ? 'admin' : 'assignee', activeOrgId: 'org' };
    return surveyController.showAssistedResponse(req, res);
  });
  app.get('/school/post-training-surveys/:id/assisted-response/swag', (req, res) => {
    req.user = { id: req.query.admin ? 'admin' : 'assignee', activeOrgId: 'org' };
    return surveyController.showAssistedSwag(req, res);
  });
  app.post('/school/post-training-surveys/api/:id/swag-address', express.json(), (req, res) => {
    req.user = { id: req.query.admin ? 'admin' : 'assignee', activeOrgId: 'org' };
    return surveyController.updateSwagDeliveryAddressApi(req, res);
  });

  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { origin: `http://127.0.0.1:${server.address().port}`, session };
}

function assertPageShell(html) {
  assert.match(html, /<header id="main-header">/);
  assert.match(html, /<footer class="site-footer-collapsible/);
  assert.match(html, /<body class="[^"]*\bpts-public\b/);
  assert.match(html, /<body class="[^"]*\bhome-public-body\b/);
  assert.match(html, /<main class="[^"]*\bpts-public-main\b/);
  assert.match(html, /<main class="[^"]*\bhome-public-main\b/);
  assert.match(html, /href="\/styles\/pages\/login\.css/);
  assert.equal((html.match(/id="messageModal"/g) || []).length, 1);
  assert.match(html, /postTrainingSurveyPublicForm\.js\?v=abcdef/);
}

test('admin answer edits use the normal questionnaire, SWAG, delivery address, and thank-you pages', async (t) => {
  const fixture = setup(t);
  await delivery.completePublicSurvey('link', {}, fixture.payload);
  const { draftRevision } = await delivery.getPublicSwagContext('link', {});
  await delivery.submitPublicSwag('link', {}, {
    itemId: 'shirt', sizeId: 'small', colorId: 'blue', deliveryAddress, revision: draftRevision
  });
  const original = fixture.survey().studentResponse;
  t.mock.method(surveyService, 'getSurveyById', async () => fixture.survey());
  t.mock.method(surveyService, 'getSurveyForEdit', async () => fixture.survey());
  t.mock.method(surveyAccess, 'assertCanAddSurveyUpdate', async () => ({}));
  t.mock.method(questionnaireAccess, 'evaluateSurveySectionAdminAccess', async (user) => user.id === 'admin');
  t.mock.method(surveyAccess, 'evaluateSurveyUpdateAccess', async (user) => ({
    canManageSurveySwagDelivery: user.id === 'admin'
  }));
  t.mock.method(schoolSwagService, 'getSwagById', async (id) => fixture.catalog.find((item) => item.id === id));
  const { origin } = await startSurveySite(t, { registerAssets: false });
  const url = origin + '/school/post-training-surveys/survey/assisted-response';
  const thankYouHtml = await (await fetch(url)).text();
  assertThankYouPage(thankYouHtml);
  assert.match(thankYouHtml, /Training shirt/);
  assert.match(thankYouHtml, /src="\/uploads\/test\/training-shirt\.png"/);
  assert.match(thankYouHtml, /15 Training Avenue/);
  assert.doesNotMatch(thankYouHtml, /Review survey response|id="ptsPublicSwagForm"|Choose your SWAG|awaiting a selection/);
  const addressUrl = origin + '/school/post-training-surveys/api/survey/swag-address';
  const addressEdit = {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deliveryAddress: { ...deliveryAddress, line2: 'Suite 2' }, deliveryAddressVersion: 0 })
  };
  assert.equal((await fetch(addressUrl, addressEdit)).status, 403);
  assert.equal((await fetch(addressUrl + '?admin=1', addressEdit)).status, 200);
  const updatedOffer = fixture.survey().studentResponse.swagOffer;
  assert.equal(updatedOffer.deliveryAddress.line2, 'Suite 2');
  assert.deepEqual(updatedOffer.selection, original.swagOffer.selection);
  const adminPage = await fetch(url + '?admin=1&mode=admin_edit');
  assert.equal(adminPage.status, 200);
  const adminHtml = await adminPage.text();
  assert.match(adminHtml, /Tell us about your training/);
  assert.match(adminHtml, /First question/);
  assert.match(adminHtml, /id="ptsPublicSurveyForm"/);
  assert.doesNotMatch(adminHtml, /Student survey response|15 Training Avenue|id="ptsAdminSwagAddress"/);
  assert.doesNotMatch(adminHtml, /Review survey response|id="ptsPublicSwagForm"|Choose your SWAG|awaiting a selection/);
  fixture.patchSurvey({
    status: 'in_progress',
    completedAt: '',
    studentResponse: {
      ...fixture.survey().studentResponse,
      swagOffer: {
        status: 'pending',
        itemIds: updatedOffer.itemIds,
        selection: null,
        deliveryAddress: null
      }
    }
  });
  const admin = { id: 'admin', activeOrgId: 'org' };
  const adminEdit = { mode: 'admin_edit' };
  const edit = await assistedService.completeAssistedResponse('survey', 'org', admin, {
    ...fixture.payload, answers: [{ questionId: 'q1', value: '10' }, { questionId: 'q2', value: '10' }]
  }, adminEdit);
  assert.match(edit.nextUrl, /\/assisted-response\/swag\?mode=admin_edit$/);
  assert.equal(edit.overallMark, 10);
  assert.equal(fixture.survey().studentResponse.submittedAt, original.submittedAt);
  assert.equal(fixture.survey().studentResponse.swagOffer.status, 'pending');
  const swagUrl = origin + edit.nextUrl;
  const unauthorized = await fetch(swagUrl);
  assert.equal(unauthorized.status, 403);
  const swagPage = await fetch(swagUrl + '&admin=1');
  assert.equal(swagPage.status, 200);
  const swagHtml = await swagPage.text();
  assert.match(swagHtml, /id="ptsPublicSwagForm"/);
  const choice = { itemId: 'shirt', sizeId: 'small', colorId: 'blue' };
  await assistedService.saveAssistedSwagDraft('survey', 'org', admin, {
    ...choice, deliveryAddress: { line1: deliveryAddress.line1 }, showAddressPage: false
  }, adminEdit);
  const draft = await assistedService.getAssistedSwagContext('survey', 'org', admin, adminEdit);
  assert.equal(draft.assistedSwagDraft.deliveryAddress.line1, deliveryAddress.line1);
  assert.equal(draft.assistedSwagDraft.deliveryAddress.city, '');
  const submitted = await assistedService.submitAssistedSwag('survey', 'org', admin, {
    ...choice, deliveryAddress: { ...deliveryAddress, line2: 'Suite 3' }
  }, adminEdit);
  assertThankYouPage(await (await fetch(origin + submitted.nextUrl)).text());
  assert.equal(fixture.survey().studentResponse.swagOffer.deliveryAddress.line2, 'Suite 3');
  const belowLimit = await assistedService.completeAssistedResponse('survey', 'org', admin, {
    ...fixture.payload, answers: [{ questionId: 'q1', value: '6' }, { questionId: 'q2', value: '7' }]
  }, adminEdit);
  assertThankYouPage(await (await fetch(origin + belowLimit.nextUrl)).text());
  assert.equal(fixture.survey().studentResponse.swagOffer.deliveryAddress.line2, 'Suite 3');
});

test('admin edit saves questionnaire changes while SWAG is still pending', async (t) => {
  const fixture = setup(t);
  fixture.patchSurvey({
    status: 'in_progress',
    completionSource: 'staff_assisted',
    studentResponse: {
      questionnaireVersion: 1,
      submittedAt: fixture.token.issuedAt,
      overallMark: 7.5,
      answers: fixture.payload.answers.map((answer) => ({ ...answer, answerType: 'rating_10' })),
      swagOffer: { status: 'pending', itemIds: ['shirt'] }
    }
  });
  const admin = { id: 'admin', activeOrgId: 'org' };
  t.mock.method(questionnaireAccess, 'evaluateSurveySectionAdminAccess', async () => true);
  const edit = await assistedService.completeAssistedResponse('survey', 'org', admin, {
    ...fixture.payload,
    answers: [{ questionId: 'q1', value: '10' }, { questionId: 'q2', value: '10' }],
    mode: 'admin_edit'
  }, { mode: 'admin_edit' });
  assert.equal(fixture.survey().studentResponse.overallMark, 10);
  assert.match(edit.nextUrl, /mode=admin_edit$/);
});

test('staff resume the shared SWAG page and can use Back to questions', async (t) => {
  const fixture = setup(t);
  t.mock.method(surveyAccess, 'assertCanAddSurveyUpdate', async () => ({}));
  fixture.patchSurvey({
    status: 'completed',
    completionSource: 'staff_assisted',
    studentResponse: {
      questionnaireVersion: 1, submittedAt: fixture.token.issuedAt, overallMark: 8,
      answers: fixture.payload.answers.map((answer) => ({ ...answer, answerType: 'rating_10' })),
      swagOffer: { status: 'pending', itemIds: ['shirt'] }
    }
  });
  t.mock.method(surveyService, 'getSurveyById', async () => fixture.survey());
  t.mock.method(questionnaireAccess, 'evaluateSurveySectionAdminAccess', async () => false);
  const { origin } = await startSurveySite(t, { registerAssets: false });
  const url = origin + '/school/post-training-surveys/survey/assisted-response';
  const swag = await fetch(url);
  assert.equal(swag.status, 200);
  assert.match(swag.url, /\/assisted-response\/swag\?mode=collect$/);
  const html = await swag.text();
  assert.match(html, /id="ptsPublicSwagForm"/);
  assert.match(html, /step=questions[^>]*data-pts-save-swag-draft[^>]*>[^\n]*Back to questions/);
  const questions = await fetch(url + '?step=questions');
  assert.equal(questions.status, 200);
  assert.match(await questions.text(), /id="ptsPublicSurveyForm"/);
});

test('staff-assisted submissions route by the same SWAG eligibility rules as emailed invitations', async (t) => {
  for (const [label, options, eligible] of [
    ['above threshold', {}, true],
    ['at threshold', { minimum: 7.5 }, true],
    ['no assigned SWAG', { noSwagAssigned: true }, false]
  ]) {
    await t.test(label, async (t) => {
      const fixture = setup(t, options);
      const assignee = { id: 'assignee', activeOrgId: 'org' };
      t.mock.method(surveyService, 'getSurveyById', async () => fixture.survey());
      t.mock.method(surveyService, 'getSurveyForEdit', async () => fixture.survey());
      t.mock.method(surveyService, 'addSurveyUpdate', async () => fixture.survey());
      t.mock.method(surveyAccess, 'assertCanAddSurveyUpdate', async () => ({}));
      const result = await assistedService.completeAssistedResponse('survey', 'org', assignee, fixture.payload);
      assert.equal(result.nextUrl.includes('/swag?'), eligible);
      if (eligible) {
        const declined = await assistedService.submitAssistedSwag('survey', 'org', assignee, { skip: true });
        assert.match(declined.nextUrl, /\/assisted-response\?mode=collect$/);
        assert.equal(fixture.survey().studentResponse.swagOffer.status, 'skipped');
        assert.equal(fixture.survey().studentResponse.swagOffer.deliveryAddress, null);
      } else {
        assert.equal(fixture.survey().studentResponse.swagOffer, null);
      }
    });
  }
});

test('after the student submits answers, questionnaire edits are locked but SWAG can still finish', async (t) => {
  const fixture = setup(t, { verify: true });
  const { origin, session } = await startSurveySite(t, { registerAssets: false });
  const url = origin + '/school/post-training-surveys/public/respond/link';
  await policyService.markSessionVerified({ session }, 'link');
  const post = async (step, payload, expectOk = true) => {
    const response = await fetch(url + '/' + step, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    if (expectOk) assert.ok(response.ok, await response.clone().text());
    return response;
  };
  const boot = (html) => JSON.parse(html.match(/id="ptsPublicSurveyBoot">([^<]+)<\/script>/)[1]);
  await post('complete', fixture.payload);
  const swagHtml = await (await fetch(url + '/swag')).text();
  assert.doesNotMatch(swagHtml, /Back to questions/);
  assert.match(swagHtml, /ptsSavedAnswersModal/);
  assert.match(swagHtml, /Your saved responses/);
  assert.doesNotMatch(swagHtml, /pts-survey-page pts-saved-answers-review/);
  const reviewPage = await fetch(url + '?step=questions');
  assert.equal(reviewPage.status, 200);
  assert.match(await reviewPage.text(), /data-pts-readonly/);
  const lockedSave = await post('save-progress', fixture.payload, false);
  assert.equal(lockedSave.status, 403);
  const changedAnswers = [{ questionId: 'q1', value: '9' }, { questionId: 'q2', value: '8' }];
  const lockedComplete = await post('complete', { ...fixture.payload, answers: changedAnswers }, false);
  assert.equal(lockedComplete.status, 403);
  const choice = { itemId: 'shirt', sizeId: 'small', colorId: 'blue', deliveryAddress };
  for (const step of ['save-swag-draft', 'swag']) {
    const rejected = await fetch(url + '/' + step, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...choice, revision: boot(swagHtml).draftRevision, deliveryAddress: { ...deliveryAddress, country: 'US' } })
    });
    assert.equal(rejected.status, 400);
  }
  const draftRes = await post('save-swag-draft', { ...choice, revision: boot(swagHtml).draftRevision, showAddressPage: true });
  const draft = (await draftRes.json()).result;
  const resumedPage = await (await fetch(url + '/swag')).text();
  assert.match(resumedPage, /<option value="Alberta"[^>]*selected/);
  const reopened = boot(resumedPage);
  assert.equal(reopened.draftSwag.itemId, choice.itemId);
  assert.equal(fixture.survey().publicInviteDraft.pendingResponse.overallMark, 7.5);
  await post('swag', { ...choice, revision: draft.revision });
  assert.equal(fixture.survey().status, 'completed');
  assert.equal(fixture.survey().studentResponse.overallMark, 7.5);
  assertThankYouPage(await (await fetch(url + '?step=questions')).text());
});

test('staff-assisted SWAG below the minimum still lists items with a warning', async (t) => {
  const fixture = setup(t, { minimum: 7.5 });
  t.mock.method(surveyAccess, 'assertCanAddSurveyUpdate', async () => ({}));
  t.mock.method(surveyService, 'getSurveyById', async () => fixture.survey());
  t.mock.method(surveyService, 'getSurveyForEdit', async () => fixture.survey());
  t.mock.method(surveyService, 'addSurveyUpdate', async () => fixture.survey());
  const assignee = { id: 'assignee', activeOrgId: 'org' };
  const result = await assistedService.completeAssistedResponse('survey', 'org', assignee, {
    ...fixture.payload,
    answers: [{ questionId: 'q1', value: '6' }, { questionId: 'q2', value: '7' }]
  });
  assert.match(result.nextUrl, /\/swag\?/);
  const { origin } = await startSurveySite(t, { registerAssets: false });
  const swagHtml = await (await fetch(origin + result.nextUrl)).text();
  assert.match(swagHtml, /ptsSwagBelowMinimumAlert/);
  assert.match(swagHtml, /id="ptsPublicSwagForm"/);
});

function assertThankYouPage(html) {
  assertPageShell(html);
  assert.match(html, /id="ptsPublicThankYou"/);
  assert.match(html, /class="pts-survey-hero pts-thank-you-hero"/);
  assert.match(html, /<h1[^>]*>Thank you for your feedback<\/h1>/);
  assert.doesNotMatch(html, /id="ptsPublicSurveyForm"|id="ptsPublicSwagForm"/);
}

test('survey and verification pages load the site shell and served School assets', async (t) => {
  const fixture = setup(t, { verify: true });
  const { origin, session } = await startSurveySite(t);

  const surveyUrl = origin + '/school/post-training-surveys/public/respond/link';
  const response = await fetch(surveyUrl);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  const verificationPage = await response.text();
  assertPageShell(verificationPage);
  assert.match(verificationPage, /id="postTrainingSurveyVerificationForm"/);
  assert.match(verificationPage, /class="login-card"/);
  assert.match(verificationPage, /class="btn btn-primary login-submit-btn"/);
  assert.match(verificationPage, /href="\/styles\/pages\/login\.css\?v=abcdef"/);
  assert.doesNotMatch(verificationPage, /id="ptsPublicSurveyForm"/);

  const styleUrl = verificationPage.match(/href="([^"]+\/postTrainingSurveyPublicPage\.css\?v=abcdef)"/)[1];
  const stylesheet = await fetch(origin + styleUrl);
  assert.equal(stylesheet.status, 200);
  assert.match(stylesheet.headers.get('content-type'), /^text\/css/);
  assert.match(await stylesheet.text(), /main\.pts-public-main/);
  const script = await fetch(origin + '/scripts/postTrainingSurveyPublicForm.js?v=abcdef');
  assert.equal(script.status, 200);
  assert.match(await script.text(), /function initVerification/);

  await policyService.markSessionVerified({ session }, 'link');
  const surveyPage = await (await fetch(surveyUrl)).text();
  assertPageShell(surveyPage);
  assert.match(surveyPage, /id="ptsPublicSurveyForm"/);
  assert.match(surveyPage, /class="pts-survey-hero"/);
  assert.match(surveyPage, /class="pts-public-progress"/);
  assert.doesNotMatch(surveyPage, /id="postTrainingSurveyVerificationForm"/);

  const preview = await fetch(origin + '/school/post-training-surveys/questionnaire/preview');
  assert.equal(preview.status, 200);
  const previewPage = await preview.text();
  assertPageShell(previewPage);
  assert.match(previewPage, /id="postTrainingSurveyVerificationForm"/);
  assert.match(previewPage, /id="ptsPublicQuestions"[^>]*hidden/);
  assert.match(previewPage, /"previewSwagUrl":"\/school\/post-training-surveys\/questionnaire\/preview\/swag"/);

  const previewSwagUrl = origin + '/school/post-training-surveys/questionnaire/preview/swag';
  const previewSwag = await fetch(previewSwagUrl);
  assert.equal(previewSwag.status, 200);
  const previewSwagPage = await previewSwag.text();
  assertPageShell(previewSwagPage);
  assert.match(previewSwagPage, /class="pts-survey-hero"/);
  assert.match(previewSwagPage, /"previewThankYouUrl":"\/school\/post-training-surveys\/questionnaire\/preview\/thank-you"/);
  assert.match(previewSwagPage, /class="pts-delivery-panel"/);
  assert.match(previewSwagPage, /siteTheme\.css\?v=abcdef/);
  assert.match(previewSwagPage, /<select[^>]*name="province"[^>]*required/);
  assert.match(previewSwagPage, /<select[^>]*name="city"[^>]*required disabled/);
  assert.match(previewSwagPage, /name="country" value="Canada" readonly/);
  assert.match(previewSwagPage, /postTrainingSurveyAddress\.js\?v=abcdef/);
  assert.equal((await fetch(origin + '/scripts/postTrainingSurveyAddress.js?v=abcdef')).status, 200);
  const cityLists = [...previewSwagPage.matchAll(/data-cities="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(cityLists).size, 13);
  for (const url of cityLists) {
    const { names, largest } = await (await fetch(origin + url)).json();
    assert.ok(names.length && largest.length && largest.every(city => names.includes(city)));
  }
  assert.match(previewSwagPage, /id="ptsPublicSwagAddressForm"/);
  assert.equal((previewSwagPage.match(/id="imageViewerModal"/g) || []).length, 1);
  assert.match(previewSwagPage, /<button[^>]*data-swag-preview[^>]*aria-label="Preview image of Training shirt"/);
  assert.match(previewSwagPage, /<img src="\/uploads\/test\/training-shirt\.png"/);
  assert.match(previewSwagPage, /<img src="\/uploads\/test\/pin\.png"/);
  assert.match(previewSwagPage, /data-swag-gallery="[^"]*training-shirt\.png[^"]*training-shirt-back\.webp[^"]*training-shirt-tag\.jpg/);
  assert.match(previewSwagPage, /data-swag-direction="-1"[^>]*aria-label="Previous photo of Training shirt"/);
  assert.match(previewSwagPage, /data-swag-direction="1"[^>]*aria-label="Next photo of Training shirt"/);
  assert.equal((previewSwagPage.match(/data-swag-direction=/g) || []).length, 2);
  assert.match(previewSwagPage, /name="itemId" value="shirt"/);
  assert.match(previewSwagPage, /name="itemId" value="pin"/);
  assert.match(previewSwagPage, /name="itemId" value="unlisted"/);
  assert.match(previewSwagPage, /<dt>Size<\/dt><dd>Small<\/dd>/);
  assert.match(previewSwagPage, /<dt>Color<\/dt><dd>Blue<\/dd>/);
  assert.match(previewSwagPage, /type="hidden" name="sizeId" value="small"/);
  assert.match(previewSwagPage, /type="hidden" name="colorId" value="blue"/);
  assert.doesNotMatch(previewSwagPage, /<select[^>]*name="(?:sizeId|colorId)"/);
  assert.doesNotMatch(previewSwagPage, /name="itemId" value="(?:external|hidden|preview-shirt)"/);

  fixture.catalog.filter((item) => item.orgId === fixture.token.orgId).forEach((item) => { item.available = false; });
  const emptyCatalogPreview = await fetch(previewSwagUrl);
  assert.equal(emptyCatalogPreview.status, 200);
  const sampleSwagPage = await emptyCatalogPreview.text();
  assertPageShell(sampleSwagPage);
  assert.match(sampleSwagPage, /The catalog has no active items/);
  assert.match(sampleSwagPage, /name="itemId" value="preview-shirt"/);
  assert.match(sampleSwagPage, /name="itemId" value="preview-bottle"/);
  assert.match(sampleSwagPage, /<select[^>]*name="sizeId"/);
  assert.match(sampleSwagPage, /<select[^>]*name="colorId"/);
  assert.match(sampleSwagPage, /id="ptsPublicSwagAddressForm"/);
  assert.match(sampleSwagPage, /Finish preview/);
  assert.doesNotMatch(sampleSwagPage, /name="itemId" value="(?:shirt|pin|unlisted|external|hidden)"/);

  const thankYouPreview = await fetch(origin + '/school/post-training-surveys/questionnaire/preview/thank-you');
  assert.equal(thankYouPreview.status, 200);
  const thankYouPreviewPage = await thankYouPreview.text();
  assertThankYouPage(thankYouPreviewPage);
  assert.match(thankYouPreviewPage, /class="pts-public-preview">Preview<\//);
  assert.match(thankYouPreviewPage, /<h2>Survey complete<\/h2>/);
  assert.equal(fixture.survey().status, 'new');
});

test('survey completion paths lead to the thank-you page with assignee contact', async (t) => {
  for (const [label, options, swagSubmission] of [
    ['delivery address submitted', {}, { itemId: 'shirt', sizeId: 'small', colorId: 'blue', deliveryAddress }],
    ['SWAG skipped', {}, { skip: true }],
    ['no SWAG assigned', { noSwagAssigned: true }],
    ['average below the configured minimum', { secondMark: 7 }]
  ]) {
    await t.test(label, async (t) => {
      const fixture = setup(t, { ...options, assigneeContact: true });
      const { origin } = await startSurveySite(t);
      const surveyPath = '/school/post-training-surveys/public/respond/link';

      async function post(suffix, body) {
        const response = await fetch(origin + surveyPath + suffix, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
        });
        assert.equal(response.status, 200);
        return (await response.json()).result;
      }

      let { nextUrl } = await post('/complete', fixture.payload);
      if (swagSubmission) {
        assert.equal(nextUrl, `${surveyPath}/swag`);
        ({ nextUrl } = await post('/swag', { ...swagSubmission, revision: fixture.survey().publicInviteDraft.revision }));
      }
      assert.equal(nextUrl, surveyPath);
      const response = await fetch(origin + nextUrl);
      assert.equal(response.status, 200);
      const html = await response.text();
      assertThankYouPage(html);
      assert.match(html, /<h2>Your responses have been recorded<\/h2>/);
      assert.match(html, /mailto:assignee@example\.test/);
      assert.doesNotMatch(html, /15 Training Avenue/);
    });
  }
});
