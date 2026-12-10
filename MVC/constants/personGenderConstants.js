'use strict';

const PERSON_GENDER_VALUES = Object.freeze([
  'male',
  'female',
  'nonbinary',
  'other',
  'unknown'
]);

const PERSON_GENDER_OPTIONS = Object.freeze(
  PERSON_GENDER_VALUES.map((value) => ({
    value,
    label: formatPersonGenderLabel(value)
  }))
);

function normalizePersonGender(value = '') {
  return String(value || '').trim().toLowerCase();
}

function isValidPersonGender(value = '') {
  const token = normalizePersonGender(value);
  return Boolean(token && PERSON_GENDER_VALUES.includes(token));
}

function formatPersonGenderLabel(value = '') {
  const token = normalizePersonGender(value);
  const labels = {
    male: 'Male',
    female: 'Female',
    nonbinary: 'Non-binary',
    other: 'Other',
    unknown: 'Unknown'
  };
  if (labels[token]) return labels[token];
  if (!token) return '';
  return token.charAt(0).toUpperCase() + token.slice(1);
}

module.exports = {
  PERSON_GENDER_VALUES,
  PERSON_GENDER_OPTIONS,
  normalizePersonGender,
  isValidPersonGender,
  formatPersonGenderLabel
};