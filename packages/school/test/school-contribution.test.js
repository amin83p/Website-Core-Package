'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '../../..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages/school/package.manifest.json'), 'utf8'));
const {
  PARENT_SECTION_ID,
  PARENT_SECTION_NAME,
  CHILD_WORD_ID,
  CHILD_WISDOM_ID,
  CHILD_PAY_IT_FORWARD_ID
} = require('../scripts/maintenance/seedSchoolContributionSections');
const { PARENT_SECTION_ID: WORD_PARENT_ID } = require('../scripts/maintenance/seedSchoolWordOfDaySection');
const { PARENT_SECTION_ID: WISDOM_PARENT_ID } = require('../scripts/maintenance/seedSchoolWisdomOfDaySection');

test('manifest declares SCHOOL_CONTRIBUTION navigator with contribution children', () => {
  const parent = (manifest.sections || []).find((row) => row.name === 'SCHOOL_CONTRIBUTION');
  assert.ok(parent);
  assert.equal(parent.id, PARENT_SECTION_ID);
  assert.equal(parent.navigatorSection, true);
  assert.equal(parent.homeURL, '/dashboard/section-nav/SCHOOL_CONTRIBUTION');
  const childIds = (parent.subsections || []).map((row) => row.id);
  assert.ok(childIds.includes(CHILD_WORD_ID));
  assert.ok(childIds.includes(CHILD_WISDOM_ID));
  assert.ok(childIds.includes(CHILD_PAY_IT_FORWARD_ID));
});

test('school root lists contribution folder instead of word and wisdom directly', () => {
  const school = (manifest.sections || []).find((row) => row.name === 'SCHOOL');
  const ids = (school?.subsections || []).map((row) => row.id);
  assert.ok(ids.includes(PARENT_SECTION_ID));
  assert.ok(!ids.includes(CHILD_WORD_ID));
  assert.ok(!ids.includes(CHILD_WISDOM_ID));
});

test('word and wisdom maintenance seeds link under school contribution', () => {
  assert.equal(PARENT_SECTION_NAME, 'SCHOOL_CONTRIBUTION');
  assert.equal(WORD_PARENT_ID, PARENT_SECTION_ID);
  assert.equal(WISDOM_PARENT_ID, PARENT_SECTION_ID);
});

test('manifest includes school contribution seeder', () => {
  const seedTask = (manifest.seeders || []).find((row) => row.id === 'school-contribution-section');
  assert.ok(seedTask);
  assert.match(seedTask.run, /school-contribution-section-run/);
});