'use strict';

const DELIVERY_ADDRESS_FIELDS = Object.freeze([
  { key: 'line1', label: 'Street address', autocomplete: 'address-line1', maxLength: 200, required: true },
  { key: 'line2', label: 'Apartment, suite, or unit', autocomplete: 'address-line2', maxLength: 120 },
  { key: 'city', label: 'City or locality', autocomplete: 'address-level2', maxLength: 120, required: true },
  { key: 'province', label: 'Province, state, or region', autocomplete: 'address-level1', maxLength: 120 },
  { key: 'postalCode', label: 'Postal or ZIP code', autocomplete: 'postal-code', maxLength: 32 },
  { key: 'country', label: 'Country', autocomplete: 'country-name', maxLength: 120, required: true }
]);

function normalizeDeliveryAddress(value, { partial = false } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const address = {};
  for (const field of DELIVERY_ADDRESS_FIELDS) {
    const input = value[field.key];
    if (input != null && typeof input !== 'string') return null;
    const text = input?.trim() || '';
    if ((!partial && field.required && !text) || text.length > field.maxLength || /[\r\n]/.test(text)) return null;
    address[field.key] = text;
  }
  return address;
}

function requireDeliveryAddress(value) {
  const address = normalizeDeliveryAddress(value);
  if (address) return address;
  const error = new Error('Enter a valid delivery address with a street address, city, and country.');
  error.statusCode = 400;
  throw error;
}

module.exports = { DELIVERY_ADDRESS_FIELDS, normalizeDeliveryAddress, requireDeliveryAddress };
