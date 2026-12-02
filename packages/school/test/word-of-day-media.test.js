'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { requireCoreModule } = require('../MVC/services/school/schoolCoreContracts');
const { registerSchoolUploadCategoryResolvers } = require('../MVC/services/school/schoolUploadCategoryRegistration');
const uploadCategoryResolverService = requireCoreModule('MVC/services/uploadCategoryResolverService');
const wordOfDayService = require('../MVC/services/school/wordOfDayService');
const wisdomOfDayService = require('../MVC/services/school/wisdomOfDayService');
const schoolDailyFeatureMediaLibraryService = require('../MVC/services/school/schoolDailyFeatureMediaLibraryService');
const schoolDailyFeatureMediaRefService = require('../MVC/services/school/schoolDailyFeatureMediaRefService');
const wordOfDayModel = require('../MVC/models/school/wordOfDayModel');

const ROOT = path.resolve(__dirname, '../../..');
const WOD_ROUTES = path.join(ROOT, 'packages/school/MVC/routes/wordOfDayRoutes.js');
const WOD_SERVICE = path.join(ROOT, 'packages/school/MVC/services/school/wordOfDayService.js');
const WISDOM_ROUTES = path.join(ROOT, 'packages/school/MVC/routes/wisdomOfDayRoutes.js');
const LIB_SERVICE = path.join(ROOT, 'packages/school/MVC/services/school/schoolDailyFeatureMediaLibraryService.js');

test('school.wordOfDay upload category resolver is registered', () => {
  uploadCategoryResolverService.resetUploadCategoryResolvers();
  registerSchoolUploadCategoryResolvers();
  assert.equal(uploadCategoryResolverService.hasUploadCategoryResolver('school.wordofday'), true);
  assert.equal(uploadCategoryResolverService.hasUploadCategoryResolver('school.wisdomofday'), true);
});

test('word of day routes use dedicated media upload middleware', () => {
  const source = fs.readFileSync(WOD_ROUTES, 'utf8');
  assert.match(source, /uploadWordOfDayMedia/);
  assert.match(source, /requireWordOfDayMediaUploadAccess/);
  assert.match(source, /\/api\/media\/library/);
  assert.match(source, /requireWordOfDayMediaLibraryAccess/);
  assert.doesNotMatch(source, /requireAccess\(SECTION, OPERATIONS\.UPDATE\),\s*\n\s*upload\(SCHOOL_UPLOAD_FOLDERS\.WORD_OF_DAY/);
});

test('wisdom of day routes expose media library', () => {
  const source = fs.readFileSync(WISDOM_ROUTES, 'utf8');
  assert.match(source, /\/api\/media\/library/);
  assert.match(source, /requireWisdomOfDayMediaLibraryAccess/);
});

test('wordOfDay service deletes superseded media on update', () => {
  const source = fs.readFileSync(WOD_SERVICE, 'utf8');
  assert.match(source, /deleteSupersededMediaKinds/);
  assert.match(source, /deleteEntryMediaFiles/);
  assert.match(source, /deleteAttachmentFileIfUnreferenced/);
  assert.match(source, /validateEntryMediaRefs/);
});

test('daily feature media library service defines daily upload roots', () => {
  const source = fs.readFileSync(LIB_SERVICE, 'utf8');
  assert.match(source, /school\/word-of-day/);
  assert.match(source, /school\/wisdom-of-day/);
  assert.match(source, /assertLibraryMediaRefAllowed/);
});

test('assertLibraryMediaRefAllowed accepts org word-of-day path', () => {
  const ref = {
    url: '/uploads/ORG_DEMO/school/word-of-day/entry_1/photo/a.jpg',
    fileName: 'a.jpg',
    mimeType: 'image/jpeg'
  };
  assert.doesNotThrow(() => {
    schoolDailyFeatureMediaLibraryService.assertLibraryMediaRefAllowed(ref, {
      kind: 'photo',
      orgId: 'DEMO'
    });
  });
});

test('assertLibraryMediaRefAllowed rejects paths outside daily folders', () => {
  const ref = {
    url: '/uploads/ORG_DEMO/school/exams/audio/a.mp3',
    fileName: 'a.mp3',
    mimeType: 'audio/mpeg'
  };
  assert.throws(() => {
    schoolDailyFeatureMediaLibraryService.assertLibraryMediaRefAllowed(ref, {
      kind: 'audio',
      orgId: 'DEMO'
    });
  }, /school\/word-of-day|school\/wisdom-of-day/);
});

test('sanitizeMediaRef preserves library source', () => {
  const ref = wordOfDayModel.sanitizeMediaRef({
    url: '/uploads/x.jpg',
    source: 'library'
  });
  assert.equal(ref.source, 'library');
});

test('validateEntryMediaRefs only enforces library paths for library source', () => {
  const wisdomSource = fs.readFileSync(
    path.join(ROOT, 'packages/school/MVC/services/school/wisdomOfDayService.js'),
    'utf8'
  );
  assert.match(wisdomSource, /source !== 'library'/) ;
  assert.match(wisdomSource, /mediaRefStorageKey\(existingRef\) === mediaRefStorageKey\(ref\)/);
});

test('resolveEntryContributionYear uses submittedAt and legacy fallback', () => {
  assert.equal(
    wordOfDayService.resolveEntryContributionYear({
      workflow: { submittedAt: '2026-05-01T12:00:00.000Z' }
    }, '2026'),
    '2026'
  );
  assert.equal(
    wordOfDayService.resolveEntryContributionYear({ status: 'saved' }, '2026'),
    '2026'
  );
  assert.equal(
    wordOfDayService.yearFromAudit({ audit: { createDateTime: '2025-12-01T00:00:00.000Z' } }),
    '2025'
  );
  assert.equal(
    wisdomOfDayService.resolveEntryContributionYear({ status: 'saved' }, '2026'),
    '2026'
  );
});

test('countMediaRefUsage finds shared photo url across entries', async () => {
  const url = '/uploads/ORG_T/count-test.jpg';
  const key = wordOfDayService.mediaRefStorageKey({ url });
  const orgId = 'ORG_T';
  const originalGet = wordOfDayModel.getWordOfDayEntriesByOrg;
  const originalWisdom = require('../MVC/models/school/wisdomOfDayModel').getWisdomOfDayEntriesByOrg;
  wordOfDayModel.getWordOfDayEntriesByOrg = async () => ([
    { id: 'A1', orgId, photo: { url } },
    { id: 'A2', orgId, audio: { url } }
  ]);
  require('../MVC/models/school/wisdomOfDayModel').getWisdomOfDayEntriesByOrg = async () => ([]);
  try {
    const count = await schoolDailyFeatureMediaRefService.countMediaRefUsage(orgId, key);
    assert.equal(count, 2);
    const excluded = await schoolDailyFeatureMediaRefService.countMediaRefUsage(orgId, key, { excludeEntryId: 'A1' });
    assert.equal(excluded, 1);
  } finally {
    wordOfDayModel.getWordOfDayEntriesByOrg = originalGet;
    require('../MVC/models/school/wisdomOfDayModel').getWisdomOfDayEntriesByOrg = originalWisdom;
  }
});

test('enrichMediaRef maps storagePath to url', () => {
  const enriched = wordOfDayService.enrichMediaRef({
    storagePath: '/uploads/ORG_1/school/word-of-day/WOD_1/photo/sample.jpg',
    fileName: 'sample.jpg',
    mimeType: 'image/jpeg'
  });
  assert.equal(enriched.url, '/uploads/ORG_1/school/word-of-day/WOD_1/photo/sample.jpg');
  assert.equal(enriched.fileName, 'sample.jpg');
});

test('shouldDeleteSupersededMedia when url changes or clears', () => {
  const prev = { url: '/uploads/ORG_1/a.jpg' };
  const next = { url: '/uploads/ORG_1/b.jpg' };
  const cleared = {};
  assert.equal(wordOfDayService.shouldDeleteSupersededMedia(prev, next), true);
  assert.equal(wordOfDayService.shouldDeleteSupersededMedia(prev, prev), false);
  assert.equal(wordOfDayService.shouldDeleteSupersededMedia(prev, cleared), true);
  assert.equal(wordOfDayService.shouldDeleteSupersededMedia(cleared, prev), false);
});