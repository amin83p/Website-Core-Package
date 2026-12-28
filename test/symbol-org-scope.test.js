'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { orgIdsEquivalent, normalizeOrgToken, SYSTEM_ORG_ID } = require('../MVC/utils/orgScope');

test('orgIdsEquivalent matches numeric and prefixed org ids', () => {
  assert.ok(orgIdsEquivalent(900000, '900000'));
  assert.ok(orgIdsEquivalent('ORG_900000', 900000));
  assert.ok(orgIdsEquivalent('ORG-900000', '900000'));
  assert.equal(normalizeOrgToken('SYSTEM'), SYSTEM_ORG_ID);
  assert.ok(!orgIdsEquivalent('900000', '920100'));
});

test('symbol controller uses org-aware mutation guard', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../MVC/controllers/symbolController.js'),
    'utf8'
  );
  assert.match(source, /assertSymbolMutationAllowed/);
  assert.match(source, /orgIdsEquivalent/);
  assert.doesNotMatch(source, /idsEqual\(existing\.orgId, req\.user\.activeOrgId\)/);
});