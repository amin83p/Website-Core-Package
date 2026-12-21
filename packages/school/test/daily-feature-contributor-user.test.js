'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const contributorService = require('../MVC/services/school/dailyFeatureContributorUserService');

const repoRoot = path.join(__dirname, '..', '..', '..');

test('contributorMatchesQuery matches display name, username, and id only', () => {
  const row = {
    displayName: 'Jamie Rivera',
    name: 'Jamie Rivera',
    username: 'jrivera',
    id: 'USR-42'
  };
  assert.equal(contributorService.contributorMatchesQuery(row, 'jamie'), true);
  assert.equal(contributorService.contributorMatchesQuery(row, 'jrivera'), true);
  assert.equal(contributorService.contributorMatchesQuery(row, 'usr-42'), true);
  assert.equal(contributorService.contributorMatchesQuery(row, '@example.com'), false);
});

test('dailyFeatureContributorPicker searchFields omit email', () => {
  const source = fs.readFileSync(
    path.join(repoRoot, 'packages', 'school', 'public', 'scripts', 'dailyFeatureContributorPicker.js'),
    'utf8'
  );
  assert.match(source, /displayName,name,username,id/);
  assert.doesNotMatch(source, /email/);
});

test('word and wisdom routes register contributor-users API', () => {
  const wodRoutes = fs.readFileSync(
    path.join(repoRoot, 'packages', 'school', 'MVC', 'routes', 'wordOfDayRoutes.js'),
    'utf8'
  );
  const wisdomRoutes = fs.readFileSync(
    path.join(repoRoot, 'packages', 'school', 'MVC', 'routes', 'wisdomOfDayRoutes.js'),
    'utf8'
  );
  assert.match(wodRoutes, /\/api\/contributor-users/);
  assert.match(wisdomRoutes, /\/api\/contributor-users/);
});

test('word form binds blur duplicate check on wodWord', () => {
  const formJs = fs.readFileSync(
    path.join(repoRoot, 'packages', 'school', 'public', 'scripts', 'wordOfDayForm.js'),
    'utf8'
  );
  assert.match(formJs, /bindWordBlurDuplicateCheck/);
  assert.match(formJs, /wodWord.*blur|addEventListener\('blur'/);
  assert.match(formJs, /checkDuplicateWord/);
  assert.match(formJs, /showDuplicateModal/);
});