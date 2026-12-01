'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const personDisplayNameService = require('../MVC/services/school/personDisplayNameService');
const wordOfDayDisplayService = require('../MVC/services/school/wordOfDayDisplayService');

test('NO_PERSONID maps to System Admin for display labels', () => {
  assert.equal(personDisplayNameService.normalizeActorDisplayLabel('NO_PERSONID'), 'System Admin');
  assert.equal(personDisplayNameService.normalizeActorDisplayLabel('NO_PERSON_ID'), 'System Admin');
  assert.equal(personDisplayNameService.normalizeActorDisplayLabel('Ana Fullerton'), 'Ana Fullerton');
});

test('resolveUserDisplayName treats virtual system person as System Admin', async () => {
  const name = await personDisplayNameService.resolveUserDisplayName({
    id: 'ROOT_001',
    personId: 'NO_PERSONID'
  }, { fallback: 'ROOT_001' });
  assert.equal(name, 'System Admin');
});

test('word of day redactForDisplay normalizes stored NO_PERSONID author', () => {
  const entry = wordOfDayDisplayService.redactForDisplay({
    id: 'WOD-1',
    word: 'ephemeral',
    wordTypes: ['adjective'],
    authorName: 'NO_PERSONID',
    status: 'approved',
    display: { displayCount: 0 }
  }, { showAuthorOnDisplay: true });
  assert.equal(entry.authorName, 'System Admin');
  assert.equal(entry.authorFirstName, 'System');
});