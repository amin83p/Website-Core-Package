'use strict';

const assert = require('assert');
const test = require('node:test');

const personGenderConstants = require('../MVC/constants/personGenderConstants');

test('personGenderConstants includes unknown and validates it', () => {
  assert.ok(personGenderConstants.PERSON_GENDER_VALUES.includes('unknown'));
  assert.ok(personGenderConstants.isValidPersonGender('unknown'));
  assert.equal(personGenderConstants.formatPersonGenderLabel('unknown'), 'Unknown');
});

test('personModel validateData accepts unknown gender', () => {
  const personModel = require('../MVC/models/personModel');
  const result = personModel.validateData({
    personProfileType: 'individual',
    name: { first: 'Test', last: 'User' },
    demographics: { gender: 'unknown', dateOfBirth: '2000-01-01' },
    contact: { emails: [{ email: 'test@example.com', isPrimary: true }] },
    organizations: []
  });
  assert.equal(result.isValid, true);
});