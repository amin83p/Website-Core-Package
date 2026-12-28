'use strict';

const {
  defaultDeliveryMethods,
  normalizeDeliveryMethods,
  DELIVERY_CHANNELS
} = require('../../models/school/schoolPostTrainingSurveyModel');

const DELIVERY_CHANNEL_LABELS = Object.freeze({
  email: 'Email',
  phone: 'Phone',
  in_person: 'In Person'
});

const DEFAULT_POLICY = Object.freeze({
  deliveryMethods: defaultDeliveryMethods(),
  usesCustomDefaults: false
});

function cleanText(value) {
  return String(value || '').trim();
}

function channelCatalog() {
  return DELIVERY_CHANNELS.map((channel) => Object.freeze({
    channel,
    label: DELIVERY_CHANNEL_LABELS[channel] || channel
  }));
}

function resolvePolicy(stored) {
  if (!stored || typeof stored !== 'object') {
    return {
      deliveryMethods: defaultDeliveryMethods(),
      usesCustomDefaults: false
    };
  }
  const usesCustomDefaults = stored.usesCustomDefaults === true;
  const methods = Array.isArray(stored.deliveryMethods) && stored.deliveryMethods.length
    ? normalizeDeliveryMethods(stored.deliveryMethods)
    : defaultDeliveryMethods();
  return {
    deliveryMethods: methods,
    usesCustomDefaults
  };
}

function normalizePolicyInput(patch) {
  const raw = patch && typeof patch === 'object' ? patch : {};
  let source = null;
  if (Array.isArray(raw.deliveryMethods)) {
    source = raw.deliveryMethods;
  } else if (typeof raw.deliveryMethodsJson === 'string' && raw.deliveryMethodsJson.trim()) {
    try {
      source = JSON.parse(raw.deliveryMethodsJson);
    } catch (_) {
      throw Object.assign(new Error('Delivery methods must be valid JSON.'), { statusCode: 400 });
    }
  } else {
    throw Object.assign(new Error('Delivery methods are required.'), { statusCode: 400 });
  }
  if (!Array.isArray(source) || !source.length) {
    throw Object.assign(new Error('Delivery methods are required.'), { statusCode: 400 });
  }
  const methods = normalizeDeliveryMethods(source);
  const channels = new Set(methods.map((row) => row.channel));
  for (const channel of DELIVERY_CHANNELS) {
    if (!channels.has(channel)) {
      throw Object.assign(new Error(`Missing delivery method: ${DELIVERY_CHANNEL_LABELS[channel] || channel}.`), { statusCode: 400 });
    }
  }
  if (!methods.some((row) => row.enabled)) {
    throw Object.assign(new Error('Enable at least one delivery method.'), { statusCode: 400 });
  }
  return {
    deliveryMethods: methods,
    usesCustomDefaults: true
  };
}

function normalizePolicyFromForm(patch) {
  return normalizePolicyInput(patch);
}

module.exports = {
  DEFAULT_POLICY,
  DELIVERY_CHANNEL_LABELS,
  channelCatalog,
  resolvePolicy,
  normalizePolicyInput,
  normalizePolicyFromForm,
  defaultDeliveryMethods
};