'use strict';

const settingService = require('./settingService');

function cleanText(value) {
  return String(value || '').trim();
}

/**
 * Normalize public site URL to origin only (scheme + host), or empty string.
 * @returns {{ url: string, error: string|null }}
 */
function normalizePublicSiteUrl(raw) {
  const token = cleanText(raw);
  if (!token) return { url: '', error: null };

  let parsed;
  try {
    parsed = new URL(token.includes('://') ? token : `https://${token}`);
  } catch (_) {
    return { url: '', error: 'Public website URL must be a valid http or https URL (for example, https://school.example.com).' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { url: '', error: 'Public website URL must use http or https.' };
  }

  const origin = `${parsed.protocol}//${parsed.host}`;
  return { url: origin.replace(/\/$/, ''), error: null };
}

function getConfiguredPublicSiteUrl() {
  const raw = settingService.getValue('app', 'publicSiteUrl');
  const { url } = normalizePublicSiteUrl(raw);
  return url;
}

function firstForwardedToken(value = '') {
  return cleanText(String(value || '').split(',')[0]);
}

function resolveRequestOrigin(req) {
  if (!req || typeof req !== 'object') return '';
  const proto = firstForwardedToken(req.get?.('x-forwarded-proto') || req.protocol || 'http');
  const host = firstForwardedToken(req.get?.('x-forwarded-host') || req.get?.('host') || '');
  if (!host) return '';
  return `${proto}://${host}`.replace(/\/$/, '');
}

const ENV_PUBLIC_SITE_KEYS = [
  'PUBLIC_SITE_URL',
  'PUBLIC_APP_URL',
  'WEBSITE_BASE_URL',
  'APP_URL',
  'BASE_URL'
];

function resolvePublicSiteUrlFromEnv() {
  for (const key of ENV_PUBLIC_SITE_KEYS) {
    const { url } = normalizePublicSiteUrl(process.env[key]);
    if (url) return url;
  }
  return '';
}

function resolvePublicSiteUrl({ req } = {}) {
  const configured = getConfiguredPublicSiteUrl();
  if (configured) return configured;
  const fromEnv = resolvePublicSiteUrlFromEnv();
  if (fromEnv) return fromEnv;
  return resolveRequestOrigin(req);
}

module.exports = {
  normalizePublicSiteUrl,
  getConfiguredPublicSiteUrl,
  resolvePublicSiteUrlFromEnv,
  resolveRequestOrigin,
  resolvePublicSiteUrl
};
