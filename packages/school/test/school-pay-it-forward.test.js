'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '../../..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages/school/package.manifest.json'), 'utf8'));
const { SECTION_ID, HOME_URL } = require('../scripts/maintenance/seedSchoolPayItForwardSection');
const { listUploadLimitSections } = require('../MVC/config/uploadLimitsSectionCatalog');
const payItForwardModel = require('../MVC/models/school/payItForwardModel');
const ctrl = require('../MVC/controllers/school/payItForwardController');
const { SECTIONS, SCHOOL_UPLOAD_FOLDERS } = require('../config/accessConstants');

test('manifest declares SCHOOL_PAY_IT_FORWARD section and data entity', () => {
  const section = (manifest.sections || []).find((row) => row.name === 'SCHOOL_PAY_IT_FORWARD');
  assert.ok(section);
  assert.equal(section.id, SECTION_ID);
  assert.equal(section.homeURL, HOME_URL);
  assert.equal((section.operations || []).length, 5);
  const entity = (manifest.dataEntities || []).find((row) => row.entityType === 'payItForward');
  assert.ok(entity);
  assert.equal(entity.collectionName, 'schoolPayItForward');
});

test('routes and access constants wire pay it forward', () => {
  assert.equal(SECTIONS.SCHOOL_PAY_IT_FORWARD, 'SCHOOL_PAY_IT_FORWARD');
  assert.equal(SCHOOL_UPLOAD_FOLDERS.PAY_IT_FORWARD, 'school.payItForward');
  const routesJs = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/routes/payItForwardRoutes.js'), 'utf8');
  assert.match(routesJs, /SCHOOL_PAY_IT_FORWARD/);
  assert.match(routesJs, /\/api\/media\/upload/);
  assert.match(routesJs, /\/api\/gallery-settings/);
  const mainRoute = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/routes/schoolMainRoute.js'), 'utf8');
  assert.match(mainRoute, /\/pay-it-forward/);
});

test('views and client scripts include list thumbnail and form fields', () => {
  const listEjs = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/views/school/payItForward/list.ejs'), 'utf8');
  assert.match(listEjs, /data-column="photo"/);
  assert.match(listEjs, /Search pay it forward entries/);
  const formEjs = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/views/school/payItForward/form.ejs'), 'utf8');
  assert.match(formEjs, /pifOccurredAt/);
  assert.match(formEjs, /pifOccurredAtSubmit/);
  assert.match(formEjs, /pifViewPhotoBtn/);
  assert.match(formEjs, /modal_ImageViewer/);
  assert.match(listEjs, /data-pif-photo-open/);
  assert.match(listEjs, /modal_ImageViewer/);
  assert.doesNotMatch(formEjs, /id="pifOccurredAt"[^>]*name="occurredAt"/);
  const formJs = fs.readFileSync(path.join(ROOT, 'packages/school/public/scripts/payItForwardForm.js'), 'utf8');
  assert.match(formJs, /pifOccurredAtSubmit/);
  assert.match(formJs, /datetimeLocalNow/);
  assert.match(formJs, /pifViewPhotoBtn/);
  assert.match(formJs, /ImageViewer\.open/);
  assert.match(formJs, /buildSaveRequestBody/);
  assert.match(formJs, /runSave/);
  const listJs = fs.readFileSync(path.join(ROOT, 'packages/school/public/scripts/payItForwardListClient.js'), 'utf8');
  assert.match(listJs, /data-pif-photo-open/);
  assert.match(formJs, /pay-it-forward\/api\/media\/upload/);
  const uploadMw = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/middleware/payItForwardUploadMiddleware.js'), 'utf8');
  assert.match(uploadMw, /SCHOOL_UPLOAD_FOLDERS\.PAY_IT_FORWARD/);
  const uploadCtrl = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/controllers/school/payItForwardController.js'), 'utf8');
  assert.match(uploadCtrl, /schoolFileService\.normalizeUploadedFile/);
  assert.match(formEjs, /max 1 MB/);
  assert.match(formEjs, /max 2 MB/);
});

test('upload limits catalog defines pay it forward photo and audio caps', () => {
  const keys = listUploadLimitSections().map((row) => row.key);
  assert.ok(keys.includes('payItForwardPhoto'));
  assert.ok(keys.includes('payItForwardAudio'));
  const photo = listUploadLimitSections().find((row) => row.key === 'payItForwardPhoto');
  const audio = listUploadLimitSections().find((row) => row.key === 'payItForwardAudio');
  assert.equal(photo.defaultMaxMb, 1);
  assert.equal(audio.defaultMaxMb, 2);
});

test('model sanitization enforces title, video URL, and datetime', () => {
  const row = payItForwardModel.sanitizePayItForwardInput({
    orgId: 'ORG1',
    occurredAt: '2026-01-15T18:30:00.000Z',
    title: 'Kindness',
    content: 'Helped a neighbor.',
    videoUrl: 'javascript:alert(1)'
  }, { isUpdate: false });
  assert.equal(row.videoUrl, '');
  assert.ok(row.occurredAt);
  assert.throws(() => payItForwardModel.sanitizePayItForwardInput({
    orgId: 'ORG1',
    occurredAt: '',
    title: 'x'
  }, { isUpdate: false }), /Date and time is required/);
});

test('controller exports CRUD handlers', () => {
  assert.equal(typeof ctrl.showList, 'function');
  assert.equal(typeof ctrl.createEntry, 'function');
  assert.equal(typeof ctrl.uploadMedia, 'function');
  assert.equal(typeof ctrl.getGallerySettings, 'function');
  assert.equal(typeof ctrl.saveGallerySettings, 'function');
});

test('pay it forward staff and public controllers enable shared message modal', () => {
  const staffCtrlJs = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/controllers/school/payItForwardController.js'), 'utf8');
  assert.match(staffCtrlJs, /includeModal:\s*true/);
  const publicCtrlJs = fs.readFileSync(
    path.join(ROOT, 'packages/school/MVC/controllers/school/payItForwardPublicController.js'),
    'utf8'
  );
  assert.match(publicCtrlJs, /includeModal:\s*true/);
});

test('manifest includes pay it forward seeder', () => {
  const seedTask = (manifest.seeders || []).find((row) => row.id === 'school-pay-it-forward-section');
  assert.ok(seedTask);
  assert.match(seedTask.run, /school-pay-it-forward-section-run/);
});

test('public menu defaults include Pay it Forward after News', () => {
  const { DEFAULT_PUBLIC_MENU_ITEMS } = require('../../../MVC/models/systemSettingsModel');
  const newsIdx = DEFAULT_PUBLIC_MENU_ITEMS.findIndex((row) => row.id === 'news');
  assert.ok(newsIdx >= 0);
  const next = DEFAULT_PUBLIC_MENU_ITEMS[newsIdx + 1];
  assert.equal(next?.href, '/pay-it-forward');
  assert.match(String(next?.label || ''), /Pay it Forward/i);
});

test('injectMissingDefaultPublicMenuItems adds Pay it Forward to legacy menus', () => {
  const {
    injectMissingDefaultPublicMenuItems,
    mergeAppSettings,
    DEFAULTS
  } = require('../../../MVC/models/systemSettingsModel');
  const legacy = [
    { id: 'home', label: 'Home', href: '/', icon: 'bi-house', visibility: 'all', target: '_self', active: true, children: [] },
    { id: 'news', label: 'News', href: '/news', icon: 'bi-newspaper', visibility: 'all', target: '_self', active: true, children: [] },
    { id: 'contact', label: 'Contact', href: '/contact', icon: 'bi-envelope', visibility: 'all', target: '_self', active: true, children: [] }
  ];
  const injected = injectMissingDefaultPublicMenuItems(legacy);
  const newsIdx = injected.findIndex((row) => row.id === 'news');
  assert.equal(injected[newsIdx + 1]?.href, '/pay-it-forward');
  const merged = mergeAppSettings(DEFAULTS.app, { publicMenu: { items: legacy } });
  assert.ok(merged.publicMenu.items.some((row) => row.href === '/pay-it-forward'));
});

test('home routes expose public pay it forward gallery', () => {
  const homeRoutes = fs.readFileSync(path.join(ROOT, 'MVC/routes/homeRoutes.js'), 'utf8');
  assert.match(homeRoutes, /\/pay-it-forward'/);
  assert.match(homeRoutes, /\/pay-it-forward\/api\/gallery'/);
  assert.match(homeRoutes, /payItForwardPublicController/);
  const publicCtrl = require('../MVC/controllers/school/payItForwardPublicController');
  const publicCtrlSrc = fs.readFileSync(
    path.join(ROOT, 'packages/school/MVC/controllers/school/payItForwardPublicController.js'),
    'utf8'
  );
  assert.match(publicCtrlSrc, /payItForwardGallerySettingsModel/);
  assert.equal(typeof publicCtrl.showGallery, 'function');
  assert.equal(typeof publicCtrl.getGalleryPage, 'function');
});

test('pay it forward list uses repository org scope', async () => {
  const schoolRepositories = require('../MVC/repositories/school');
  const payItForwardService = require('../MVC/services/school/payItForwardService');
  const originalList = schoolRepositories.payItForward.list;
  let capturedOptions = null;
  schoolRepositories.payItForward.list = async (opts) => {
    capturedOptions = opts;
    return [{ id: 'PIF1', orgId: 'ORG1', title: 'T', occurredAt: '2026-01-01T00:00:00.000Z', photo: { url: '/a.jpg' } }];
  };
  try {
    const rows = await payItForwardService.listPayItForwardRepositoryRows('ORG1');
    assert.equal(rows.length, 1);
    assert.equal(capturedOptions?.scope?.activeOrgId, 'ORG1');
    assert.equal(capturedOptions?.scope?.scopeMode, 'orgWide');
    assert.equal(capturedOptions?.orgId, undefined);
  } finally {
    schoolRepositories.payItForward.list = originalList;
  }
});

test('public gallery service filters photos and sorts by occurredAt asc', async () => {
  const schoolRepositories = require('../MVC/repositories/school');
  const publicSvc = require('../MVC/services/school/payItForwardPublicService');
  const originalList = schoolRepositories.payItForward.list;
  schoolRepositories.payItForward.list = async (opts) => {
    assert.ok(opts?.scope?.activeOrgId, 'expected scoped list');
    return ([
    {
      id: 'entry-old',
      orgId: 'ORG1',
      title: 'Older',
      occurredAt: '2025-06-01T10:00:00.000Z',
      photo: { url: '/files/old.jpg' }
    },
    {
      id: 'entry-text',
      orgId: 'ORG1',
      title: 'No photo',
      occurredAt: '2026-01-01T10:00:00.000Z',
      content: 'Story only'
    },
    {
      id: 'entry-new',
      orgId: 'ORG1',
      title: 'Newer',
      occurredAt: '2026-12-01T10:00:00.000Z',
      photo: { url: '/files/new.jpg' }
    }
    ]);
  };
  try {
    const page = await publicSvc.listGalleryPage('ORG1', { page: 1, limit: 24 });
    assert.equal(page.items.length, 2);
    assert.equal(page.items[0].id, 'entry-old');
    assert.equal(page.items[1].id, 'entry-new');
    assert.ok(['sm', 'md', 'lg'].includes(page.items[0].layoutVariant));
    assert.throws(() => publicSvc.assertGalleryAvailable(''), /not available/i);
  } finally {
    schoolRepositories.payItForward.list = originalList;
  }
});

test('public gallery view, assets, and client autoplay hooks', () => {
  const galleryView = fs.readFileSync(path.join(ROOT, 'MVC/views/payItForwardGallery.ejs'), 'utf8');
  assert.match(galleryView, /id="pifMosaicGrid"/);
  assert.match(galleryView, /Auto Play/);
  assert.match(galleryView, /pifStoryModal/);
  assert.match(galleryView, /Pay It Forward Like Dina Would/);
  assert.match(galleryView, /pif-public-title/);
  assert.match(galleryView, /bi-heart-fill/);
  assert.doesNotMatch(galleryView, /oldest moments first/);
  const pkgCss = path.join(ROOT, 'packages/school/public/styles/payItForwardPublicGallery.css');
  const servedCss = path.join(ROOT, 'public/styles/payItForwardPublicGallery.css');
  assert.ok(fs.existsSync(pkgCss));
  assert.ok(fs.existsSync(servedCss));
  const galleryJs = fs.readFileSync(path.join(ROOT, 'packages/school/public/scripts/payItForwardPublicGallery.js'), 'utf8');
  assert.match(galleryJs, /PRE_SHOW_MS = 2000/);
  assert.match(galleryJs, /MODAL_MS = 10000/);
  assert.match(galleryJs, /POST_CLOSE_MS = 2000/);
  assert.match(galleryJs, /IDLE_RESUME_MS = 5000/);
  assert.match(galleryJs, /pifAutoPlayToggle/);
  assert.match(galleryJs, /navigateAfterFullCycle/);
  assert.match(galleryJs, /galleryPageUrl/);
  assert.match(galleryJs, /closeModalForAutoplay/);
  assert.match(galleryJs, /pifStoryModalMute/);
  assert.match(galleryJs, /playInGestureStack/);
  assert.match(galleryJs, /playModalAudio/);
  assert.doesNotMatch(galleryView, /pifStoryModalAudioWrap/);
  assert.match(galleryJs, /runTypewriter/);
  assert.match(galleryJs, /waitForModalAudioEnd/);
  assert.match(galleryJs, /runTileTransitionParade/);
  assert.match(galleryJs, /runNextItemSpotlight/);
  assert.match(galleryJs, /SPOTLIGHT_MS/);
  assert.match(fs.readFileSync(pkgCss, 'utf8'), /pif-tile--spotlight/);
  assert.match(galleryJs, /TILE_FX_CLASSES/);
  assert.match(galleryJs, /pif-tile-fx-shine-mirror/);
  assert.match(galleryJs, /pif-tile-fx-paint-down/);
  assert.match(galleryJs, /TILE_FRAME_CLASSES/);
  assert.match(galleryJs, /createParadePicker/);
  assert.doesNotMatch(galleryView, /pifStoryModalDate/);
  assert.match(galleryView, /gallerySettings/);
  assert.match(galleryView, /id="pifPlaylistAudio"/);
  assert.match(galleryJs, /applyGallerySettings/);
  assert.match(galleryJs, /isPlaylistActive/);
  assert.match(galleryJs, /pifPlaylistAudio/);
  assert.match(galleryJs, /state\.presentation\.modalDisplayMs/);
});

test('gallery settings service clamps presentation and normalizes playlist', async () => {
  const settingsSvc = require('../MVC/services/school/payItForwardGallerySettingsService');
  const model = require('../MVC/models/school/payItForwardGallerySettingsModel');
  const resolved = settingsSvc.resolveSettings({
    presentation: { preShowMs: 999999, modalDisplayMs: -5 },
    audioPlaylist: [{ url: '/a.mp3', fileName: 'A' }]
  });
  assert.equal(resolved.presentation.preShowMs, 120000);
  assert.equal(resolved.presentation.modalDisplayMs, 0);
  assert.equal(resolved.audioPlaylist.length, 1);
  assert.equal(resolved.audioPlaylist[0].fileName, 'A');
  const empty = await settingsSvc.validateAndNormalizeInput(
    { activeOrgId: 'ORG1', id: 'u1' },
    { audioPlaylist: [], presentation: { postCloseMs: 1500 } }
  );
  assert.deepEqual(empty.audioPlaylist, []);
  assert.equal(empty.presentation.postCloseMs, 1500);
  const fromModel = await model.getForOrg('ORG_UNKNOWN');
  assert.equal(fromModel.presentation.preShowMs, settingsSvc.DEFAULT_PRESENTATION.preShowMs);
  assert.equal(resolved.audioLimits.maxFileMb, 2);
  const withLimits = settingsSvc.resolveSettings({
    audioLimits: { maxFileMb: 8, maxPlaylistTotalMb: 40 }
  });
  assert.equal(withLimits.audioLimits.maxFileMb, 8);
  assert.equal(withLimits.audioLimits.maxPlaylistTotalMb, 40);
  const limitsNorm = settingsSvc.normalizeAudioLimits({ maxFileMb: 99, maxPlaylistTotalMb: 1000 });
  assert.equal(limitsNorm.maxFileMb, 50);
  assert.equal(limitsNorm.maxPlaylistTotalMb, 500);
});

test('gallery settings modal exposes audio limit fields on settings tab', () => {
  const modalEjs = fs.readFileSync(
    path.join(ROOT, 'packages/school/MVC/views/school/payItForward/partials/gallerySettingsModal.ejs'),
    'utf8'
  );
  assert.match(modalEjs, /pifAudioMaxFileMb/);
  assert.match(modalEjs, /pifAudioMaxPlaylistMb/);
  const modalJs = fs.readFileSync(path.join(ROOT, 'packages/school/public/scripts/payItForwardGallerySettingsModal.js'), 'utf8');
  assert.match(modalJs, /audioLimits/);
  assert.match(modalJs, /validateTrackAgainstLimits/);
});

test('staff list wires gallery settings modal on second toolbar row', () => {
  const listEjs = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/views/school/payItForward/list.ejs'), 'utf8');
  assert.match(listEjs, /manageBtns: pifGallerySettingsManageBtns/);
  assert.match(listEjs, /btnPifGallerySettings/);
  assert.match(listEjs, /gallerySettingsModal/);
  assert.match(listEjs, /modal_MediaManager/);
  assert.match(listEjs, /payItForwardGallerySettingsModal\.js/);
  const modalJs = fs.readFileSync(path.join(ROOT, 'packages/school/public/scripts/payItForwardGallerySettingsModal.js'), 'utf8');
  assert.match(modalJs, /api\/gallery-settings/);
});

test('public story layouts rotate through shuffled sets without repeating at a boundary', () => {
  const scriptPath = 'public/scripts/payItForwardPublicGallery.js';
  const stylePath = 'public/styles/payItForwardPublicGallery.css';
  const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
  const script = read(scriptPath);
  const css = read(stylePath);
  assert.equal(script, read('packages/school/' + scriptPath));
  assert.equal(css, read('packages/school/' + stylePath));

  // Exercise the actual picker without booting the DOM. Force the second shuffle
  // to start with the last layout of the first shuffle.
  const sandbox = { Math: Object.create(Math) };
  sandbox.Math.random = () => 0;
  require('node:vm').runInNewContext(script.replace(
    "document.addEventListener('DOMContentLoaded', boot);",
    'global.pick = pickStoryLayout;'
  ), sandbox);
  const layouts = ['album', 'cinema', 'letter'];
  for (const layout of layouts) assert.ok(css.includes('[data-layout="' + layout + '"]'));
  let previous;
  const draw = () => {
    const next = sandbox.pick(previous);
    assert.notEqual(next, previous);
    previous = next;
    return next;
  };
  const first = layouts.map(draw);
  sandbox.Math.random = () => 0.99;
  const second = layouts.map(draw);
  assert.notDeepEqual(first, second);
  assert.deepEqual([...first].sort(), layouts);
  assert.deepEqual([...second].sort(), layouts);
});

test('Pay It Forward library uses the shared picker and restricts access to media editors', async () => {
  const { canAccessPayItForwardMedia } = require('../MVC/middleware/payItForwardUploadMiddleware');
  assert.equal(canAccessPayItForwardMedia({ canViewEntries: true }), false);
  assert.equal(canAccessPayItForwardMedia({ canCreate: true }), true);
  assert.equal(canAccessPayItForwardMedia({ canUpdate: true }), true);
  const routes = fs.readFileSync(path.join(__dirname, '../MVC/routes/payItForwardRoutes.js'), 'utf8');
  assert.match(routes, /router.get\('\/api\/media\/library',\s*requirePayItForwardMediaUploadAccess,/);

  const script = fs.readFileSync(path.join(__dirname, '../public/scripts/schoolDailyFeatureMediaPicker.js'), 'utf8');
  let options;
  const window = { MediaManagerModal: { open: (config) => { options = config; } } };
  let url;
  const fetch = async (path, request) => {
    assert.equal(request.method, 'GET');
    url = new URL(path, 'https://example.test');
    return { ok: true, json: async () => ({ results: [{ name: 'voice.mp3', url: '/voice.mp3' }] }) };
  };
  require('node:vm').runInNewContext(script, { window, fetch, URLSearchParams });
  let selected;
  await window.SchoolDailyFeatureMediaPicker.openDailyMediaPicker({
    feature: 'payItForward', kind: 'audio', onSelected: (media) => { selected = media; }
  });
  const { rows } = await options.onRefresh({ folder: options.defaultFolder });
  assert.equal(url.pathname, '/school/pay-it-forward/api/media/library');
  assert.equal(url.searchParams.get('folder'), SCHOOL_UPLOAD_FOLDERS.PAY_IT_FORWARD);
  assert.equal(url.searchParams.get('kind'), 'audio');
  await options.onApply(rows);
  assert.equal(selected.source, 'library');
  assert.equal(selected.url, '/voice.mp3');
});

test('Pay It Forward library lists only this organization and kind, and reuses both files on edit', async (t) => {
  const storage = require('../../../MVC/services/uploadStorageService');
  const service = require('../MVC/services/school/payItForwardService');
  const repo = require('../MVC/repositories/school').payItForward;
  const user = { activeOrgId: '42', id: '7' };
  const root = '/uploads/ORG_42/school.payItForward/';
  const access = { canUpdate: true, canViewEntries: true };
  const directory = t.mock.method(storage, 'listDirectory', async (opts) => {
    assert.deepEqual(opts, { scopeKey: '42', relativeDir: SCHOOL_UPLOAD_FOLDERS.PAY_IT_FORWARD });
    return [
      { name: 'voice.mp3', size: 100 },
      { name: 'image.jpg', size: 200 },
      { name: 'folder.jpg', isDir: true },
      { name: 'other.txt', size: 50 }
    ];
  });
  const list = (kind) => ctrl.listMediaLibrary({ user, query: { kind, folder: '../unrelated' } }, { json: (data) => data });
  const library = require('../MVC/services/school/schoolDailyFeatureMediaLibraryService');
  for (const activeOrgId of ['', 'SYSTEM', 'GLOBAL']) {
    await assert.rejects(library.listPayItForwardMediaLibrary({ activeOrgId }, 'photo'), { statusCode: 403 });
  }
  const photos = await list('photo');
  const audio = await list('audio');
  assert.deepEqual(photos.results.map((f) => f.url), [root + 'image.jpg']);
  assert.deepEqual(audio.results.map((f) => f.url), [root + 'voice.mp3']);
  assert.deepEqual(photos.folders, []);
  const existing = { id: 'p1', orgId: '42', title: 'Story', occurredAt: '2026-01-01T00:00:00Z' };
  t.mock.method(repo, 'getById', async () => existing);
  t.mock.method(repo, 'update', async (id, entry) => ({ ...entry, id }));
  const refs = {
    photo: { url: photos.results[0].url, source: 'library', sizeBytes: 1 },
    audio: { url: audio.results[0].url, source: 'library' }
  };
  const saved = await service.updateEntry(user, 'p1', refs, access);
  assert.equal(saved.photo.sizeBytes, 200);
  assert.equal(saved.audio.sizeBytes, 100);
  assert.equal(saved.photo.source, 'library');
  assert.equal(saved.audio.url, refs.audio.url);
  assert.equal(directory.mock.callCount(), 3);
  Object.assign(existing, saved);
  await service.updateEntry(user, 'p1', { title: 'Updated story' }, access);
  assert.equal(directory.mock.callCount(), 3);
});

test('Pay It Forward rejects invalid, stale and oversized library selections before saving', async (t) => {
  const storage = require('../../../MVC/services/uploadStorageService');
  const service = require('../MVC/services/school/payItForwardService');
  const repo = require('../MVC/repositories/school').payItForward;
  const root = '/uploads/ORG_42/school.payItForward/';
  const create = t.mock.method(repo, 'create', async () => {});
  t.mock.method(storage, 'listDirectory', async () => [
    { name: 'voice.mp3', size: 20 }, { name: 'big.jpg', size: 1048577 }
  ]);
  const save = (url) => service.createEntry({ activeOrgId: '42' }, {
    title: 'Story', occurredAt: '2026-01-01T00:00:00Z',
    photo: { url, source: 'library', mimeType: 'image/jpeg', sizeBytes: 1 }
  }, { canCreate: true });
  for (const path of [root + 'voice.mp3', root + 'gone.jpg', '/uploads/ORG_43/school.payItForward/big.jpg',
    '/uploads/ORG_42/school/word-of-day/example.jpg', root + '../example.jpg']) {
    await assert.rejects(save(path), /Choose a valid photo/);
  }
  await assert.rejects(save(root + 'big.jpg'), /1 MB/);
  assert.equal(create.mock.callCount(), 0);
});

test('clearing one story keeps the file when a second story in the active repository uses it', async (t) => {
  const repo = require('../MVC/repositories/school').payItForward;
  const service = require('../MVC/services/school/payItForwardService');
  const files = require('../MVC/services/school/schoolFileService');
  const photo = { url: '/uploads/ORG_42/school.payItForward/keep.jpg', source: 'upload' };
  const one = { id: 'p1', orgId: '42', title: 'A', photo };
  const two = { id: 'p2', orgId: '42', title: 'B', photo: { ...photo, source: 'library' } };
  t.mock.method(repo, 'getById', async () => one);
  t.mock.method(repo, 'update', async (id, row) => ({ ...row, id }));
  let scope;
  t.mock.method(repo, 'list', async (opts) => {
    scope = opts.scope;
    return [one, two];
  });
  const remove = t.mock.method(files, 'deleteAttachmentFile', async () => {});
  const updated = await service.updateEntry({ activeOrgId: '42' }, 'p1', { photo: {} }, {
    canUpdate: true, canViewEntries: true
  });
  assert.deepEqual(updated.photo, {});
  assert.equal(scope.activeOrgId, '42');
  assert.equal(remove.mock.callCount(), 0);
});
