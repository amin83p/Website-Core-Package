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
const { registerManifestAssets } = require('../../../MVC/services/packageViewAssetService');
const { buildStaticAssetUrl } = require('../../../MVC/utils/staticAssetUrl');
const manifest = require('../package.manifest.json');
const deliveryAddress = {
  line1: '15 Training Avenue',
  line2: '',
  city: 'Edmonton',
  province: 'Alberta',
  postalCode: 'T5J 0N3',
  country: 'Canada'
};

function setup(t, options = {}) {
  const token = { id: 'issued-invitation', surveyId: 'survey', orgId: 'org', status: 'issued', issuedAt: new Date().toISOString() };
  const assigneePersonId = options.assigneeContact ? 'assignee' : '';
  let survey = surveyModel.normalizeStoredSurvey({
    id: token.surveyId,
    orgId: token.orgId,
    studentId: 'student',
    studentNameSnapshot: 'Jordan',
    assigneePersonId,
    assigneeNameSnapshot: assigneePersonId ? 'Staff Assignee' : '',
    status: 'new',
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
    minimumSwagAverageMark: options.minimum === undefined ? 7.5 : options.minimum,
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
    ? { ...token, id: 'other-invitation', status: 'issued' }
    : { ...token });
  t.mock.method(tokens, 'completeByToken', async (_token, { completedAt }) => {
    Object.assign(token, { status: 'completed', completedAt });
    return { ...token };
  });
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
  return { payload, token, policy, shirt, catalog, survey: () => survey };
}

test('SWAG appears at and above the minimum and skips nonqualifying responses', async (t) => {
  for (const [label, options, qualifies] of [
    ['exact minimum', {}, true],
    ['above minimum', { secondMark: 9 }, true],
    ['below minimum', { secondMark: 7 }, false],
    ['blank minimum', { minimum: null }, false],
    ['no ratings', { unrated: true }, false],
    ['disabled offer', { offer: false }, false],
    ['unavailable items', { available: false }, false],
    ['empty catalog', { available: false, emptyCatalog: true }, false]
  ]) {
    await t.test(label, async (t) => {
      const fixture = setup(t, options);
      const result = await delivery.completePublicSurvey('link', {}, fixture.payload);
      assert.equal(result.nextUrl.endsWith('/swag'), qualifies);
      assert.equal(fixture.survey().status, 'completed');
      if (options.unrated) assert.equal(fixture.survey().studentResponse.overallMark, null);
      const context = await delivery.getPublicSwagContext('link', {});
      assert.deepEqual(context?.items.map((item) => item.id) || [], qualifies ? ['pin', 'shirt'] : []);
    });
  }
});

test('SWAG resumes with the original verified invitation and persists just one selection', async (t) => {
  const fixture = setup(t, { verify: true });
  const verifiedRequest = { session: {} };
  const newSession = { session: {} };
  await assert.rejects(delivery.completePublicSurvey('link', newSession, fixture.payload), { statusCode: 403 });
  assert.equal((await delivery.getPublicResponseContext('link', newSession)).questionnaire, null);
  await policyService.markSessionVerified(verifiedRequest, 'link');
  const [first, retry] = await Promise.all([
    delivery.completePublicSurvey('link', verifiedRequest, fixture.payload),
    delivery.completePublicSurvey('link', verifiedRequest, fixture.payload)
  ]);
  assert.equal(first.nextUrl, retry.nextUrl);
  assert.equal(fixture.survey().activityLog.length, 1);
  assert.equal(await delivery.getPublicSwagContext('other', verifiedRequest), null);
  assert.equal(await delivery.getPublicSwagContext('link', newSession), null);
  assert.equal((await delivery.getPublicResponseContext('link', newSession)).pendingSwag, true);
  await assert.rejects(delivery.submitPublicSwag('link', newSession, { skip: true }), { statusCode: 403 });
  await delivery.verifyPublicSurvey({ token: 'link', req: newSession, submittedValues: { FIRST_NAME: 'Jordan' } });
  const { items } = await delivery.getPublicSwagContext('link', newSession);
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
  assert.equal(fixture.survey().studentResponse.swagOffer.status, 'pending');
  await delivery.submitPublicSwag('link', newSession, { itemId: 'shirt', sizeId: 'small', colorId: 'blue', deliveryAddress });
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
  await delivery.submitPublicSwag('link', {}, { itemId: 'pin', deliveryAddress });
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
    await delivery.submitPublicSwag('link', {}, { skip: true });
    assert.equal(fixture.survey().studentResponse.swagOffer.status, 'skipped');
  });
  await t.test('expire', async (t) => {
    const fixture = setup(t);
    await delivery.completePublicSurvey('link', {}, fixture.payload);
    fixture.token.issuedAt = new Date(Date.now() - 20 * 86400000).toISOString();
    assert.equal(await delivery.getPublicSwagContext('link', {}), null);
    await assert.rejects(delivery.submitPublicSwag('link', {}, { skip: true }), { statusCode: 403 });
  });
});

async function startSurveySite(t) {
  t.mock.method(questionnaireAccess, 'assertCanManageQuestionnaire', async () => {});

  const app = express();
  const projectRoot = path.resolve(__dirname, '../../..');
  const session = { csrfToken: 'test-csrf' };
  app.set('view engine', 'ejs');
  app.set('views', [path.join(projectRoot, 'MVC/views'), path.resolve(__dirname, '../MVC/views')]);
  app.set('layout', 'layouts/layout');
  app.use(expressLayouts);
  app.use(express.static(path.join(projectRoot, 'public')));
  await registerManifestAssets({ app, packageId: 'school', manifest });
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

function assertThankYouPage(html) {
  assertPageShell(html);
  assert.match(html, /id="ptsPublicThankYou"/);
  assert.match(html, /class="pts-survey-hero"/);
  assert.match(html, /<h1[^>]*>Thank you for your feedback<\/h1>/);
  assert.doesNotMatch(html, /id="ptsPublicSurveyForm"|id="ptsPublicSwagForm"/);
}

function assertAssigneeContactPage(html) {
  assertPageShell(html);
  assert.match(html, /id="ptsPublicAssigneeContact"/);
  assert.match(html, /Survey already completed/);
  assert.doesNotMatch(html, /<dt>Your assignee<\/dt>/);
  assert.match(html, /please email your assignee at/i);
  assert.match(html, /mailto:assignee@example\.test/);
  assert.doesNotMatch(html, /Staff Assignee/);
  assert.doesNotMatch(html, /class="pts-completion-details"/);
  assert.doesNotMatch(html, /id="ptsPublicSurveyForm"|id="ptsPublicSwagForm"|id="ptsPublicThankYou"/);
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

test('survey completion paths lead to the assignee contact page', async (t) => {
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
        ({ nextUrl } = await post('/swag', swagSubmission));
      }
      assert.equal(nextUrl, surveyPath);
      const response = await fetch(origin + nextUrl);
      assert.equal(response.status, 200);
      const html = await response.text();
      assertAssigneeContactPage(html);
      assert.match(html, /<h2>Your responses have been recorded<\/h2>/);
      assert.match(html, /If you need to change your responses/i);
    });
  }
});
