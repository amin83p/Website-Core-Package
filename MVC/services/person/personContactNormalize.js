'use strict';

const path = require('node:path');

const provinces = require('../../../packages/school/config/canadianProvinces');
const CANADIAN_CITIES_DIR = path.join(__dirname, '../../../packages/school/public/scripts/canadianCities');

const MAX_PHONE_DIGITS = 15;

function locationKey(name) {
  return String(name || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function sanitizePhoneDigits(value) {
  return String(value || '').replace(/\D/g, '').slice(0, MAX_PHONE_DIGITS);
}

function normalizePhones(phones = [], { fallbackNumber = '' } = {}) {
  const list = Array.isArray(phones) ? phones : [];
  const normalized = list
    .map((row) => ({
      ...(row && typeof row === 'object' ? row : {}),
      type: String(row?.type || 'mobile').trim().toLowerCase() || 'mobile',
      number: sanitizePhoneDigits(row?.number)
    }))
    .filter((row) => !!row.number);

  const fallback = sanitizePhoneDigits(fallbackNumber);
  if (!normalized.length && fallback) {
    normalized.push({ type: 'mobile', number: fallback, isPrimary: true });
  }

  const seen = new Set();
  normalized.forEach((row) => {
    if (seen.has(row.number)) {
      const error = new Error('Each phone number must be unique on this person profile.');
      error.statusCode = 400;
      throw error;
    }
    seen.add(row.number);
  });

  return normalized;
}

function resolveProvinceCode(value) {
  const token = String(value || '').trim();
  if (!token) return '';
  const upper = token.toUpperCase();
  if (Object.prototype.hasOwnProperty.call(provinces, upper)) return upper;
  return Object.keys(provinces).find((code) => locationKey(provinces[code]) === locationKey(token)) || '';
}

function resolveCityInProvince(provinceCode, cityValue) {
  const code = String(provinceCode || '').trim().toUpperCase();
  const city = String(cityValue || '').trim();
  if (!code || !city) return city;
  try {
    const filePath = path.join(CANADIAN_CITIES_DIR, `${code}.json`);
    const { names } = require(filePath);
    if (!Array.isArray(names) || !names.length) return city;
    if (names.includes(city)) return city;
    const match = names.find((name) => locationKey(name) === locationKey(city));
    return match || city;
  } catch (_) {
    return city;
  }
}

function normalizePersonAddressRow(row = {}) {
  const next = {
    type: String(row?.type || 'home').trim().toLowerCase() || 'home',
    line1: String(row?.line1 || row?.street || '').trim(),
    line2: String(row?.line2 || '').trim(),
    city: String(row?.city || '').trim(),
    province: String(row?.province || '').trim(),
    postalCode: String(row?.postalCode || row?.postal || '').trim(),
    country: String(row?.country || 'Canada').trim() || 'Canada'
  };
  const provinceCode = resolveProvinceCode(next.province);
  if (provinceCode) {
    next.province = provinces[provinceCode];
    if (next.city) next.city = resolveCityInProvince(provinceCode, next.city);
  }
  return next;
}

function normalizePersonAddresses(addresses = []) {
  return (Array.isArray(addresses) ? addresses : [])
    .map((row) => normalizePersonAddressRow(row))
    .filter((row) => !!(row.line1 || row.city || row.province || row.postalCode));
}

module.exports = {
  MAX_PHONE_DIGITS,
  locationKey,
  sanitizePhoneDigits,
  normalizePhones,
  resolveProvinceCode,
  resolveCityInProvince,
  normalizePersonAddressRow,
  normalizePersonAddresses
};