'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const ejs = require('ejs');
const resolver = require('../MVC/services/school/schoolCoreModuleResolver');

const today = '2026-12-26';
const familyA = { adminFlags: { configure: true } };
const familyB = { adminFlags: { configure: false }, configureScopeId: 'SCP_ADMIN', canConfigureDisplay: true };

test('daily styles use a shared date and only Family A can override the automatic pick', async t => {
  // Load the style store against an isolated JSON directory, never the school's data.
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'daily-styles-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const rootMock = t.mock.method(resolver, 'resolveCoreRoot', () => root);
  const backend = require('../../../MVC/repositories/backend/repositoryBackendSelector');
  const backendMock = t.mock.method(backend, 'runByRepositoryBackend', (_, handlers) => handlers.json());
  const service = require('../MVC/services/school/dailyPublicStyleService');
  rootMock.mock.restore();
  backendMock.mock.restore();

  for (const page of ['word', 'wisdom']) {
    await t.test(page + ' shuffles every week, including across year and leap day boundaries', () => {
      const catalog = Object.keys(service.catalogs[page]);
      assert.equal(catalog.length, 7);
      const weeks = new Set();
      let previous;
      for (let week = 0; week < 60; week++) {
        const picks = [];
        for (let day = 0; day < 7; day++) {
          const key = new Date(Date.UTC(2023, 11, 25 + week * 7 + day)).toISOString().slice(0, 10);
          const pick = service.automaticStyle(page, key);
          assert.notEqual(pick, previous);
          assert.equal(service.automaticStyle(page, key), pick);
          previous = pick;
          picks.push(pick);
        }
        assert.deepEqual(new Set(picks), new Set(catalog));
        weeks.add(picks.join(','));
      }
      assert.ok(weeks.size > 1);
    });

    await t.test(page + ' renders and saves a single date for all viewers', async tt => {
      const name = page + 'OfDay';
      const title = name[0].toUpperCase() + name.slice(1);
      const controller = require('../MVC/controllers/school/' + name + 'PublicController');
      const policy = require('../MVC/models/school/' + name + 'PolicyModel');
      const display = require('../MVC/services/school/' + name + 'DisplayService');
      const symbols = require('../MVC/services/school/schoolSectionSymbolService');
      tt.mock.method(symbols, 'resolve' + title + 'SectionSymbol', async () => null);
      tt.mock.method(policy, 'getGlobalPublicPolicy', async () => ({ publicHomeEnabled: true, publicSourceOrgId: '123' }));
      tt.mock.method(policy, 'getPolicyForOrg', async () => ({}));
      tt.mock.method(require('../MVC/controllers/school/' + name + 'Controller'), 'resolveOrgDateKey', async () => today);
      tt.mock.method(display, 'resolveDailyPublicDetail', async ({ dateKey, orgId }) => ({
        orgId, dateKey, entry: { word: 'Sample', quoteText: 'A short quote.' }
      }));

      function request(access, key) {
        return { user: access ? { id: 'editor' } : null, ['_' + name + 'Access']: access,
          query: {}, params: { dateKey: key }, accepts: () => false };
      }
      async function render(access, key = today) {
        return controller.showByDate(request(access, key), {
          setHeader: (key, value) => assert.equal(value, 'private, no-store'),
          render: (view, locals) => {
            assert.ok(locals.pageCss.includes('dailyPublicStyles.css'));
            assert.equal(locals.extraPageScripts.includes('dailyPublicStyles.js'), access === familyA);
            return ejs.renderFile(path.join(__dirname, '../../../MVC/views', view + '.ejs'), locals);
          },
          status: () => ({ json: error => assert.fail(error.message) })
        });
      }
      async function post(access, style, dateKey = today) {
        return controller.postStyle({ ...request(access), body: { style, dateKey } }, {
          status: code => ({ json: () => code }), json: () => 200
        });
      }

      const automatic = service.automaticStyle(page, today);
      const otherPage = page === 'word' ? 'wisdom' : 'word';
      const alternative = Object.keys(service.catalogs[page]).find(style => style !== automatic && style !== 'classic');
      const guest = await render(null, 'today');
      assert.match(guest, new RegExp('data-daily-style="' + automatic + '"'));
      assert.doesNotMatch(guest, /data-style-editor/);
      assert.doesNotMatch(await render(familyB), /data-style-editor/);
      const admin = await render(familyA);
      assert.match(admin, /data-style-editor/);
      assert.equal((admin.match(/<option value=/g) || []).length, 7);
      assert.match(admin, new RegExp('/' + page + '-of-the-day/api/style'));
      assert.equal(await post(null, alternative), 403);
      assert.equal(await post(familyB, alternative), 403);
      assert.equal(await post(familyA, 'constructor'), 400);
      assert.equal(await post(familyA, Object.keys(service.catalogs[otherPage])[1]), 400);
      assert.equal(await post(familyA, alternative, '2026-02-30'), 400);
      assert.equal(await post(familyA, alternative, '2026-12-27'), 400);
      assert.equal(await post(familyA, alternative), 200);
      for (const access of [null, familyA, familyB]) {
        assert.match(await render(access), new RegExp('data-daily-style="' + alternative + '"'));
      }
      assert.equal((await service.forDisplay(otherPage, today)).current, service.automaticStyle(otherPage, today));
      const previous = '2026-12-25';
      assert.equal((await service.forDisplay(page, previous)).current, service.automaticStyle(page, previous));
      assert.equal(await post(familyA, automatic), 200);
      assert.equal(await render(null), guest);
    });
  }
});
