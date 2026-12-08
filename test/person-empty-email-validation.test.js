const test = require('node:test');
const assert = require('node:assert/strict');
const personModel = require('../MVC/models/personModel');

test('validateData accepts individual with empty contact emails', () => {
  const result = personModel.validateData({
    personProfileType: 'individual',
    name: { first: 'Alex', last: 'River' },
    demographics: { gender: 'female', dateOfBirth: '2000-01-01' },
    contact: { emails: [] },
    organizations: []
  });
  assert.equal(result.isValid, true);
});

test('validateData rejects individual with invalid non-empty email', () => {
  const result = personModel.validateData({
    personProfileType: 'individual',
    name: { first: 'Alex', last: 'River' },
    demographics: { gender: 'female', dateOfBirth: '2000-01-01' },
    contact: { emails: [{ type: 'work', email: 'not-an-email', isPrimary: true }] },
    organizations: []
  });
  assert.equal(result.isValid, false);
  assert.match(result.errors.join(' '), /valid email/i);
});