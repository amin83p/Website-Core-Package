'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  symbolMatchesSearchWait,
  SEARCH_WAIT_SYMBOL_TAGS
} = require('../MVC/services/school/schoolSectionSymbolService');

test('symbolMatchesSearchWait matches name Search and configured tags', () => {
  assert.equal(symbolMatchesSearchWait({ name: 'Search', tags: [] }), true);
  assert.equal(symbolMatchesSearchWait({ name: 'Other', tags: ['searching'] }), true);
  assert.equal(symbolMatchesSearchWait({ name: 'Other', tags: SEARCH_WAIT_SYMBOL_TAGS }), true);
  assert.equal(symbolMatchesSearchWait({ name: 'Other', tags: ['logo'] }), false);
});