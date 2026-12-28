'use strict';

const provinces = require('../../../config/canadianProvinces');

const postalLetter = '[ABCEGHJKLMNPRSTVWXYZabceghjklmnprstvwxyz]';
const postalPattern = '[ABCEGHJKLMNPRSTVXYabceghjklmnprstvxy][0-9]' + postalLetter + ' ?[0-9]' + postalLetter + '[0-9]';
const postalCode = new RegExp('^' + postalPattern + '$');
const DELIVERY_ADDRESS_FIELDS = Object.freeze([
  { key: 'line1', label: 'Street address', autocomplete: 'address-line1', maxLength: 200, required: true },
  { key: 'line2', label: 'Apartment, suite, or unit', autocomplete: 'address-line2', maxLength: 120 },
  { key: 'province', label: 'Province or territory', autocomplete: 'address-level1', maxLength: 120, required: true, options: provinces },
  { key: 'city', label: 'City or community', autocomplete: 'address-level2', maxLength: 120, required: true },
  { key: 'postalCode', label: 'Postal code', autocomplete: 'postal-code', pattern: postalPattern, maxLength: 32, required: true },
  { key: 'country', label: 'Country', autocomplete: 'country-name', maxLength: 120, required: true }
]);

// Preserve existing deliveries when reading historical survey records.
function normalizeDeliveryAddress(value, { partial = false } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const address = {};
  for (const field of DELIVERY_ADDRESS_FIELDS) {
    const input = value[field.key];
    if (input != null && typeof input !== 'string') return null;
    const text = input?.trim() || '';
    if (!partial && !text && ['line1', 'city', 'country'].includes(field.key)) return null;
    if (text.length > field.maxLength || /[\r\n]/.test(text)) return null;
    address[field.key] = text;
  }
  return address;
}

const locationKey = name => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// Apply today's shipping rules only to new writes, including staff corrections.
function requireDeliveryAddress(value, { partial = false } = {}) {
  const address = normalizeDeliveryAddress(value, { partial: true });
  function reject(message) {
    throw Object.assign(new Error(message), { statusCode: 400 });
  }
  if (!address || (!partial && !address.line1)) reject('Enter a street address.');
  if (address.country && !/^(ca|can|canada)$/i.test(address.country)) reject('We only ship within Canada.');
  address.country = 'Canada';

  const code = Object.keys(provinces).find(key => key === address.province.toUpperCase()
    || locationKey(provinces[key]) === locationKey(address.province));
  if (!code && (!partial || address.province || address.city)) reject('Choose a Canadian province or territory.');
  if (code) address.province = provinces[code];
  if (address.city) {
    const { names } = require('../../../public/scripts/canadianCities/' + code + '.json');
    const cityKey = locationKey(address.city);
    const city = names.includes(address.city) ? address.city : names.find(name => locationKey(name) === cityKey);
    if (!city) reject('Choose a city or community in the selected province or territory.');
    address.city = city;
  } else if (!partial) reject('Choose a city or community.');

  if (!partial) {
    if (!postalCode.test(address.postalCode)) {
      reject('Enter a Canadian postal code such as T5J 0N3.');
    }
    const postal = address.postalCode.toUpperCase().replace(' ', '');
    address.postalCode = postal.slice(0, 3) + ' ' + postal.slice(3);
  }
  return address;
}

module.exports = { DELIVERY_ADDRESS_FIELDS, normalizeDeliveryAddress, requireDeliveryAddress };
