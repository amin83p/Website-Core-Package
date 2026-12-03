'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.manifest.json'), 'utf8'));
const mainRoute = fs.readFileSync(path.join(ROOT, 'MVC', 'routes', 'schoolMainRoute.js'), 'utf8');
const swagRoutes = fs.readFileSync(path.join(ROOT, 'MVC', 'routes', 'schoolSwagRoutes.js'), 'utf8');
const swagService = require('../MVC/services/school/schoolSwagService');
const { SCHOOL_SECTIONS } = require('../config/accessConstants');

function sectionByName(name) {
  return (manifest.sections || []).find((row) => row.name === name);
}

test('manifest defines School Engagement swag sections and mongo entities', () => {
  const engagement = sectionByName('SCHOOL_ENGAGEMENT');
  const swag = sectionByName('SCHOOL_SWAG');
  const inventory = sectionByName('SCHOOL_SWAG_INVENTORY');
  const surveys = sectionByName('SCHOOL_STUDENT_SURVEYS');

  assert.equal(engagement?.id, '446118');
  assert.equal(swag?.id, '446119');
  assert.equal(inventory?.id, '446120');
  assert.equal(surveys?.id, '446121');
  assert.equal(engagement?.navigatorSection, true);
  assert.equal(swag?.homeURL, '/school/swag');
  assert.equal(inventory?.homeURL, '/school/swag/inventory');
  assert.equal(surveys?.active, true);
  assert.equal(surveys?.homeURL, '/school/post-training-surveys');

  const schoolRoot = sectionByName('SCHOOL');
  const childIds = (schoolRoot?.subsections || []).map((row) => String(row.id || row));
  assert.ok(childIds.includes('446118'));

  const entities = manifest.dataEntities || [];
  const swagEntity = entities.find((row) => row.entityType === 'swag');
  const invEntity = entities.find((row) => row.entityType === 'swagInventory');
  assert.equal(swagEntity?.collectionName, 'schoolSwag');
  assert.equal(invEntity?.collectionName, 'schoolSwagInventory');

  const seedTask = (manifest.seeders || []).find((row) => row.id === 'school-engagement-swag-section');
  assert.ok(seedTask);
  assert.equal(seedTask.version, '0.1.7');
  assert.match(seedTask.run, /school-engagement-swag-section-run/);
  const versions = (manifest.seeders || []).map((row) => row.version);
  for (let i = 1; i < versions.length; i += 1) {
    assert.ok(String(versions[i - 1]).localeCompare(String(versions[i]), undefined, { numeric: true }) <= 0);
  }
});

test('routes mount swag list, form, inventory, and upload API', () => {
  assert.match(mainRoute, /\/swag['"]/);
  assert.match(swagRoutes, /SCHOOL_SWAG/);
  assert.match(swagRoutes, /SCHOOL_SWAG_INVENTORY/);
  assert.match(swagRoutes, /\/inventory/);
  assert.match(swagRoutes, /\/api\/images\/upload/);
  assert.match(swagRoutes, /\/api\/transactions/);
  assert.equal(SCHOOL_SECTIONS.SCHOOL_SWAG, 'SCHOOL_SWAG');
});

test('parseFormPayload normalizes booleans and JSON arrays', () => {
  const parsed = swagService.parseFormPayload({
    name: '  Hoodie  ',
    description: 'Warm',
    available: '1',
    comments: '',
  imagesJson: JSON.stringify([{ url: '/x.jpg', id: 'I1' }]),
    sizesJson: JSON.stringify([{ id: 'SZ1', name: 'L' }]),
    colorsJson: JSON.stringify([{ id: 'CL1', name: 'Blue' }])
  });
  assert.equal(parsed.name, 'Hoodie');
  assert.equal(parsed.available, true);
  assert.equal(parsed.images.length, 1);
  assert.equal(parsed.sizes[0].name, 'L');

  const unavailable = swagService.parseFormPayload({ name: 'Hat', available: '0' });
  assert.equal(unavailable.available, false);
});

test('assertOptionsNotRemoved blocks size and color removal when referenced in inventory', () => {
  const previous = [
    { id: 'SZ1', name: 'L' },
    { id: 'SZ2', name: 'M' }
  ];
  const next = [{ id: 'SZ2', name: 'M' }];
  const used = new Set(['SZ1']);

  assert.throws(
    () => swagService.assertOptionsNotRemoved(previous, next, used, 'Size'),
    (err) => err.message.includes('cannot be removed because inventory records exist')
  );

  assert.doesNotThrow(() => swagService.assertOptionsNotRemoved(previous, previous, used, 'Size'));
});

test('views and client scripts use standard script paths', () => {
  const swagForm = fs.readFileSync(path.join(ROOT, 'MVC', 'views', 'school', 'swag', 'swagForm.ejs'), 'utf8');
  const inventoryList = fs.readFileSync(path.join(ROOT, 'MVC', 'views', 'school', 'swag', 'inventoryList.ejs'), 'utf8');
  const deletionRegistry = fs.readFileSync(
    path.join(ROOT, 'MVC', 'services', 'school', 'schoolDeletionRuleRegistry.js'),
    'utf8'
  );

  assert.match(swagForm, /\/scripts\/schoolSwagForm\.js/);
  assert.match(inventoryList, /\/scripts\/schoolSwagInventoryList\.js/);
  assert.match(inventoryList, /btnSwagRecordTransaction/);
  assert.match(inventoryList, /New Transaction/);
  assert.match(inventoryList, /btn-add/);
  assert.match(deletionRegistry, /scanSwagInventoryTransactions/);
  assert.match(deletionRegistry, /entityKey: 'swag'/);
});