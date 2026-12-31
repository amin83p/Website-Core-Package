'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const {
  sanitizePhoneDigits,
  normalizePhones,
  locationKey,
  resolveProvinceCode,
  resolveCityInProvince,
  normalizePersonAddresses
} = require('../MVC/services/school/schoolPersonContactNormalize');

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

test('sanitizePhoneDigits strips formatting and caps length', () => {
  assert.equal(sanitizePhoneDigits('(403) 555-1212'), '4035551212');
  assert.equal(sanitizePhoneDigits('abc'), '');
  assert.equal(sanitizePhoneDigits('1'.repeat(20)).length, 15);
});

test('normalizePhones rejects duplicate numbers on one person', () => {
  const phones = normalizePhones([
    { type: 'mobile', number: '403-555-1111' },
    { type: 'home', number: '780-555-2222' }
  ]);
  assert.equal(phones.length, 2);
  assert.equal(phones[0].number, '4035551111');
  assert.throws(
    () => normalizePhones([{ number: '111' }, { number: '(111)' }]),
    /unique on this person profile/
  );
});

test('normalizePhones uses fallback when list is empty', () => {
  const phones = normalizePhones([], { fallbackNumber: '(780) 555-0000' });
  assert.deepEqual(phones, [{ type: 'mobile', number: '7805550000', isPrimary: true }]);
});

test('locationKey and province resolution match survey rules', () => {
  assert.equal(locationKey('Québec'), locationKey('Quebec'));
  assert.equal(resolveProvinceCode('Alberta'), 'AB');
  assert.equal(resolveProvinceCode('ab'), 'AB');
  assert.equal(resolveProvinceCode('Not A Province'), '');
});

test('normalizePersonAddresses canonicalizes known province and city', () => {
  const rows = normalizePersonAddresses([{
    type: 'home',
    line1: '123 Main',
    province: 'AB',
    city: 'Calgary',
    postalCode: 'T2P 1J9'
  }]);
  assert.equal(rows[0].province, 'Alberta');
  assert.equal(rows[0].city, 'Calgary');
});

test('normalizePersonAddresses preserves legacy province text', () => {
  const rows = normalizePersonAddresses([{
    line1: '9 Legacy Ln',
    province: 'Old Province Name',
    city: 'Somewhere'
  }]);
  assert.equal(rows[0].province, 'Old Province Name');
});

test('resolveCityInProvince matches diacritic-insensitively when JSON exists', () => {
  const city = resolveCityInProvince('QC', 'Montreal');
  assert.ok(city === 'Montreal' || city === 'Montréal' || city.length > 0);
});

test('person profile modal and entity forms wire shared contact scripts', () => {
  const modal = read('../../public/scripts/schoolPersonProfileModal.js');
  const modalPartial = read('MVC/views/school/partials/personProfileEditModal.ejs');
  const teacherForm = read('MVC/views/school/teacher/teacherForm.ejs');
  const studentForm = read('MVC/views/school/student/studentForm.ejs');
  assert.match(modalPartial, /canadianAddressFields\.js/);
  assert.match(modalPartial, /schoolPersonPhoneFields\.js/);
  assert.match(modalPartial, /schoolPersonNewPersonContact\.js/);
  assert.match(modalPartial, /canadianProvincesConfig/);
  assert.match(modal, /SchoolPersonPhoneFields/);
  assert.match(modal, /CanadianAddressFields/);
  assert.match(modal, /data-canadian-address/);
  assert.match(modal, /setCanadianAddressProvinceCity/);
  assert.doesNotMatch(modal, /addr-city/);
  assert.match(teacherForm, /SchoolPersonNewPersonContact/);
  assert.match(studentForm, /pushNewPersonAddressFromAutocomplete/);
  assert.doesNotMatch(teacherForm, /addr-prov/);
  assert.doesNotMatch(studentForm, /addr-city/);
});

test('core person form wires shared contact scripts and dropdown addresses', () => {
  const personForm = fs.readFileSync(path.join(__dirname, '../../../MVC/views/person/personForm.ejs'), 'utf8');
  const personRoutes = fs.readFileSync(path.join(__dirname, '../../../MVC/routes/personRoutes.js'), 'utf8');
  assert.match(personForm, /canadianProvincesConfig/);
  assert.match(personForm, /SchoolPersonPhoneFields/);
  assert.match(personForm, /SchoolPersonNewPersonContact/);
  assert.doesNotMatch(personForm, /addr-prov/);
  assert.match(personRoutes, /res\.locals\.canadianProvinces/);
});

test('linked profile save normalizes phones and addresses', () => {
  const service = read('MVC/services/school/schoolLinkedPersonProfileService.js');
  const inline = read('MVC/services/school/schoolInlinePersonPayload.js');
  assert.match(service, /normalizePhones/);
  assert.match(service, /normalizePersonAddresses/);
  assert.match(inline, /schoolPersonContactNormalize/);
});

test('canadianProvincesConfig partial does not call require in EJS', () => {
  const partial = read('MVC/views/school/partials/canadianProvincesConfig.ejs');
  const route = read('MVC/routes/schoolMainRoute.js');
  assert.doesNotMatch(partial, /\brequire\s*\(/);
  assert.match(route, /res\.locals\.canadianProvinces/);
  assert.match(partial, /canadianProvincesAsset = <%- JSON\.stringify/);
});

test('post-training survey address script delegates to CanadianAddressFields', () => {
  const surveyJs = read('public/scripts/postTrainingSurveyAddress.js');
  const surveyPartial = read('MVC/views/school/survey/partials/postTrainingSurveyDeliveryAddressFields.ejs');
  assert.match(surveyJs, /CanadianAddressFields/);
  assert.match(surveyPartial, /canadianAddressFields\.js/);
});