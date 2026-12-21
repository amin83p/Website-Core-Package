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

test('home routes expose public pay it forward gallery', () => {
  const homeRoutes = fs.readFileSync(path.join(ROOT, 'MVC/routes/homeRoutes.js'), 'utf8');
  assert.match(homeRoutes, /\/pay-it-forward'/);
  assert.match(homeRoutes, /\/pay-it-forward\/api\/gallery'/);
  assert.match(homeRoutes, /payItForwardPublicController/);
  const publicCtrl = require('../MVC/controllers/school/payItForwardPublicController');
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
});