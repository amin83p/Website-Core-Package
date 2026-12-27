'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const ejs = require('ejs');
const settings = require('../MVC/services/publicPageContentSettingsDataService');
const settingsRepo = require('../MVC/repositories/publicPageContentSettingRepository');
const news = require('../MVC/services/newsStoryService');
const newsRepo = require('../MVC/repositories/newsRepository');
const visibility = require('../MVC/services/newsVisibilityService');
const { applyGenericFilter } = require('../MVC/utils/queryEngine');
const home = require('../MVC/controllers/homeController');
const newsController = require('../MVC/controllers/newsController');

function row(id, date, extra = {}) {
  return {
    id, status: 'published', visibility: 'public',
    meta: { title: 'Article ' + id, publishDate: date },
    content: { body: '<p>Full article</p>', summary: 'News summary' },
    ...extra
  };
}

test('homepage settings survive public page save and reload, with bounded defaults', async t => {
  let record = {};
  t.mock.method(settingsRepo, 'getSettings', async () => record);
  t.mock.method(settingsRepo, 'updateSettings', async value => (record = value));
  const initial = (await settings.getSettingsForManagement()).content;
  assert.deepEqual(initial.home.news, { enabled: true, count: 3 });
  initial.home.news = { enabled: 'false', count: '7' };
  await settings.saveSettings({ contentJson: JSON.stringify(initial) });
  const saved = await settings.getPublicPageContentModel();
  assert.deepEqual(saved.home.news, { enabled: false, count: 7 });
  assert.equal(saved.home.hero.title, initial.home.hero.title);
  for (const count of [0, -5, 13, 1.5, 'abc']) {
    assert.equal(settings.normalizeContent({ home: { news: { count } } }).home.news.count, 3);
  }
});

test('latest news uses reader scope before ordering and limiting, even for administrators', async t => {
  t.mock.method(require('../MVC/services/adminChekersService'), 'isSuperAdmin', user => !!user?.admin);
  const rows = [
    row('older', '2020-01-01'), row('newer', '2020-01-04'),
    row('draft', '2020-01-09', { status: 'draft' }),
    row('archived', '2020-01-10', { status: 'archived' }),
    row('members', '2020-01-05', { visibility: 'users' }),
    row('school', '2020-01-06', { visibility: 'org', targetOrgIds: ['42'] }),
    row('other', '2020-01-07', { visibility: 'org', targetOrgId: '99' }),
    row('undated', null),
    ...Array.from({ length: 13 }, (_, i) => row('scheduled-' + i, '2999-02-01'))
  ];
  t.mock.method(newsRepo, 'list', async ({ scope, query }) => {
    assert.equal(scope.canViewAll, false);
    return applyGenericFilter(visibility.filterVisibleNews(rows, scope), query);
  });
  const guests = await news.latestForHome(null, 3);
  assert.deepEqual(guests.map(item => item.hrefToken), ['newer', 'older']);
  assert.equal(guests[0].content, undefined);
  const staff = await news.latestForHome({ activeOrgId: '42', admin: true }, 2);
  assert.deepEqual(staff.map(item => item.hrefToken), ['school', 'members']);
});

test('the editor preserves publish times and date-only headlines keep their calendar date', async () => {
  const item = news.normalizeNewsItem(row('edit', '2026-01-01T06:30'));
  const form = await ejs.renderFile(path.join(__dirname, '../MVC/views/news/form.ejs'), {
    item, user: { id: 'editor' }, title: 'Edit News'
  });
  assert.match(form, /name="publishDate"[^>]*value="2026-01-01T06:30"/);
  assert.match(news.toStory(row('date', '2026-01-01')).longDateLabel, /January 1, 2026/);
});

test('homepage omits disabled or empty news and renders escaped links and titles when enabled', async t => {
  t.mock.method(require('../MVC/services/appBrandingService'), 'getPublicDefaultHomePath', () => '/');
  t.mock.method(require('../MVC/services/coreFilesService'), 'getUploadRootAbsolute', () => __dirname);
  t.mock.method(require('../MVC/services/dataService'), 'getSymbolByLabel', async () => ({ type: 'image', value: '/qr.png' }));
  for (const name of ['word', 'wisdom']) {
    const controller = require('../packages/school/MVC/controllers/school/' + name + 'OfDayController');
    t.mock.method(controller, 'getPublicDailyPayload', async () => ({ enabled: false }));
  }
  const content = settings.normalizeContent({ home: { news: { enabled: false, count: 1 } } });
  t.mock.method(settings, 'getPublicPageContentModel', async () => content);
  const latest = t.mock.method(news, 'latestForHome', async () => []);
  async function render() {
    let model;
    await home.getHome({ query: {} }, { render: (_, locals) => { model = locals; } });
    return ejs.renderFile(path.join(__dirname, '../MVC/views/index.ejs'), model);
  }
  assert.doesNotMatch(await render(), /homeNewsTitle/);
  assert.equal(latest.mock.callCount(), 0);
  content.home.news.enabled = true;
  assert.doesNotMatch(await render(), /homeNewsTitle/);
  latest.mock.mockImplementation(async (_, count) => {
    assert.equal(count, 1);
    return [news.toStory({ id: '1', meta: { title: 'New <update>', slug: 'our news' } })];
  });
  const html = await render();
  assert.match(html, /href="\/news\/article\/our%20news"/);
  assert.match(html, /New &lt;update&gt;/);
  assert.match(html, /View all news/);
  assert.match(html, /homeFeaturesTitle/);
});

test('News Center shows the homepage settings shortcut only with system settings update access', async t => {
  const security = require('../MVC/services/security');
  const { SECTIONS, OPERATIONS } = require('../config/accessConstants');
  t.mock.method(security, 'evaluateAccess', async ({ user, sectionId, operationId }) => ({
    allowed: user.canEdit && sectionId === SECTIONS.SYSTEM_SETTINGS && operationId === OPERATIONS.UPDATE
  }));
  for (const canEdit of [true, false]) {
    let sections;
    await newsController.showCenter({ user: { canEdit } }, {
      render: (_, model) => { sections = model.dashboardSections; }
    });
    assert.equal(sections.some(item => item.href === '/systemSettings/public-pages#home-news'), canEdit);
  }
});
