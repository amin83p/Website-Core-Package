'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const ejs = require('ejs');
const accessService = require('../../../MVC/services/security');
const { OPERATIONS } = require('../config/accessConstants');
const repositories = require('../MVC/repositories/school');
const swagController = require('../MVC/controllers/school/schoolSwagController');
const inventoryController = require('../MVC/controllers/school/schoolSwagInventoryController');
const surveyController = require('../MVC/controllers/school/postTrainingSurveyController');
const wordController = require('../MVC/controllers/school/wordOfDayController');
const wisdomController = require('../MVC/controllers/school/wisdomOfDayController');
const surveyService = require('../MVC/services/school/postTrainingSurveyService');
const questionnaireAccess = require('../MVC/services/school/postTrainingSurveyQuestionnaireAccessService');
const surveyPolicy = require('../MVC/services/school/postTrainingSurveyAccessPolicyService');
const surveyUpdateAccess = require('../MVC/services/school/postTrainingSurveyUpdateAccessService');
const wordService = require('../MVC/services/school/wordOfDayService');
const wisdomService = require('../MVC/services/school/wisdomOfDayService');
const wordPolicy = require('../MVC/services/school/wordOfDayOperationPolicyService');
const wisdomPolicy = require('../MVC/services/school/wisdomOfDayOperationPolicyService');
const { resolveOperationAdminAccess } = require('../MVC/services/school/schoolAdminAccessService');

const user = { id: 'reader', activeOrgId: 'org' };
const familyA = { allowed: true, scopeId: 'SCP_OWNER', adminContext: { isSectionAdmin: true } };
const familyB = {
  allowed: true, scopeId: 'SCP_ADMIN', adminContext: { isOperationAdminForRequest: true },
  effectiveAccess: { operation: { accessType: 'custom', scopeId: 'SCP_ADMIN' } }
};

async function list(handler, query, { xhr = true } = {}) {
  let status = 200;
  let result;
  const res = {
    status(code) { status = code; return this; },
    json(payload) { result = payload; },
    render(view, locals) { result = { view, locals }; }
  };
  await handler({ user, query, xhr, _wordOfDayAccess: {}, _wisdomOfDayAccess: {} }, res);
  assert.equal(status, 200, JSON.stringify(result));
  return result;
}

test('engagement lists count matches before applying the requested page', async (t) => {
  let readEvaluation = familyA;
  t.mock.method(accessService, 'evaluateAccess', async ({ operationId }) => (
    operationId === OPERATIONS.READ_ALL ? readEvaluation : { allowed: false }
  ));
  t.mock.method(questionnaireAccess, 'evaluateCanManageQuestionnaire', async () => false);
  t.mock.method(surveyPolicy, 'getPolicyForOrg', async () => surveyPolicy.normalizePolicyInput({}));

  const rows = Array.from({ length: 13 }, (_, index) => {
    const id = String(index + 1).padStart(2, '0');
    const title = index < 12 ? `Training ${id}` : 'Other';
    return { id, orgId: 'org', name: title, swagName: title, studentNameSnapshot: title, word: title, wisdom: title };
  });
  for (const repository of [repositories.swag, repositories.swagInventory]) {
    t.mock.method(repository, 'list', async ({ scope }) => {
      assert.equal(scope.activeOrgId, 'org');
      assert.equal(scope.scopeName, 'ORGANIZATION');
      assert.equal(scope.canViewAll, false);
      return rows;
    });
  }
  t.mock.method(surveyService, 'listOrgSurveys', async () => rows);
  for (const service of [wordService, wisdomService]) {
    t.mock.method(service, 'listEntries', async (_user, query) => {
      assert.equal(query.view, 'review');
      return rows;
    });
    t.mock.method(service, 'buildEntryCapabilities', () => ({}));
  }

  for (const [handler, filters] of [
    [swagController.listSwag, {}],
    [inventoryController.listInventory, {}],
    [surveyController.listSurveys, {}],
    [wordController.showList, { view: 'review', openEntry: '06' }],
    [wisdomController.showList, { view: 'review', openReview: '1' }]
  ]) {
    for (const evaluation of [familyA, familyB]) {
      readEvaluation = evaluation;
      const query = { ...filters, q: 'Training', searchFields: 'id,name,swagName,studentNameSnapshot,word,wisdom', limit: '5' };
      const first = await list(handler, query);
      const second = await list(handler, { ...query, page: '2' });
      assert.deepEqual(first.results.map(({ id }) => id), ['01', '02', '03', '04', '05']);
      assert.deepEqual(second.results.map(({ id }) => id), ['06', '07', '08', '09', '10']);
      assert.deepEqual(second.pagination, {
        currentPage: 2, totalPages: 3, totalItems: 12, limit: 5, startItem: 6, endItem: 10
      });
    }
  }

  const { view, locals } = await list(surveyController.listSurveys, { limit: '5' }, { xhr: false });
  const views = [path.resolve(__dirname, '../../../MVC/views'), path.resolve(__dirname, '../MVC/views')];
  const html = await ejs.renderFile(path.join(views[1], `${view}.ejs`), locals, { views });
  assert.match(html, /aria-current="page"/);
  assert.match(html, /href="\?limit=5&amp;page=2"/);
  assert.match(html, /<a href="\/dashboard\/section-nav\/SCHOOL_ENGAGEMENT"[^>]*>.*School Engagement<\/a>/);

  for (const handler of [swagController.listSwag, inventoryController.listInventory]) {
    const page = await list(handler, { limit: '5' }, { xhr: false });
    const rendered = await ejs.renderFile(path.join(views[1], `${page.view}.ejs`), page.locals, { views });
    assert.match(rendered, /href="\?limit=5&amp;page=2"/);
    assert.doesNotMatch(rendered, /href="\/school\/swag\/(?:new|edit\/)|class="[^"]*delete-swag-btn|id="btnSwagRecordTransaction"/);
  }
});

test('Word and Wisdom distinguish ADMIN scope from bypass for each operation', async () => {
  for (const policy of [wordPolicy, wisdomPolicy]) {
    const context = { user, operationId: OPERATIONS.UPDATE };
    const bypass = await policy.applyOperationPolicy({ ...context, evaluation: familyA });
    assert.equal(bypass.adminBypass, true);
    const scoped = await policy.applyOperationPolicy({ ...context, evaluation: familyB });
    assert.equal(scoped.adminBypass, false);
    assert.equal(scoped.scopeId, 'SCP_ADMIN');
    assert.equal(policy.deriveAccessFlags({ update: scoped }).canChangeAuthorOnEdit, true);
    const denied = await policy.applyOperationPolicy({ ...context, evaluation: { ...familyA, allowed: false } });
    assert.equal(denied.allowed, false);
  }
  assert.deepEqual(await resolveOperationAdminAccess({ allowed: true, scopeId: 'SCP_ORG' }), {
    adminFamily: null, scopeMode: 'organization'
  });
  assert.equal((await resolveOperationAdminAccess({
    ...familyB, effectiveAccess: { operation: { accessType: 'full_access', scopeId: 'SCP_ADMIN' } }
  })).adminFamily, 'A');
});

test('survey management distinguishes scoped admin operations from denied access', async (t) => {
  let evaluation = familyA;
  t.mock.method(accessService, 'evaluateAccess', async () => evaluation);
  const survey = { status: 'completed', assigneePersonId: 'other' };

  for (const admin of [familyA, familyB]) {
    evaluation = admin;
    assert.equal(await surveyService.userHasReadAll(user), true);
    assert.equal(await questionnaireAccess.evaluateCanManageQuestionnaire(user), true);
    assert.equal((await surveyUpdateAccess.evaluateSurveyUpdateAccess(user, survey)).canManageSurveySwagDelivery, true);
  }

  evaluation = { ...familyA, allowed: false };
  assert.equal(await surveyService.userHasReadAll(user), false);
  assert.equal(await questionnaireAccess.evaluateCanManageQuestionnaire(user), false);
  assert.equal((await surveyUpdateAccess.evaluateSurveyUpdateAccess(user, survey)).canManageSurveySwagDelivery, false);

  evaluation = { allowed: true, scopeId: 'SCP_ORG' };
  assert.equal(await surveyService.userHasReadAll(user), true);
  assert.equal(await questionnaireAccess.evaluateCanManageQuestionnaire(user), true);
});

test('userHasReadAll honors Family A UPDATE when READ_ALL is denied', async (t) => {
  t.mock.method(accessService, 'evaluateAccess', async ({ operationId }) => {
    if (operationId === OPERATIONS.READ_ALL) return { allowed: false };
    if (operationId === OPERATIONS.UPDATE) return familyA;
    return { allowed: false };
  });
  assert.equal(await surveyService.userHasReadAll(user), true);
});

test('survey update and template admin access honors Family A READ_ALL when UPDATE is owner-scoped', async (t) => {
  t.mock.method(accessService, 'evaluateAccess', async ({ operationId }) => {
    if (operationId === OPERATIONS.READ_ALL) return familyA;
    if (operationId === OPERATIONS.UPDATE) {
      return { allowed: true, scopeId: 'SCP_OWNER', adminContext: {} };
    }
    return { allowed: false };
  });
  const survey = { status: 'completed', assigneePersonId: 'other' };
  assert.equal(await surveyController.evaluateCanManageEmailTemplates(user), true);
  assert.equal(await questionnaireAccess.evaluateCanManageQuestionnaire(user), true);
  assert.equal((await surveyUpdateAccess.evaluateSurveyUpdateAccess(user, survey)).canAddSurveyUpdate, true);
});
