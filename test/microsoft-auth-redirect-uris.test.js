'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseRedirectUrisFromEnv,
  normalizeRedirectUri,
  getMicrosoftAuthConfig,
  validateMicrosoftAuthConfig
} = require('../config/microsoftAuth');
const microsoftAuthService = require('../MVC/services/microsoftAuthService');
const settingService = require('../MVC/services/settingService');

function mockReq({ host = 'app.example.com', proto = 'https' } = {}) {
  return {
    protocol: proto,
    get(name) {
      const key = String(name || '').toLowerCase();
      if (key === 'host') return host;
      if (key === 'x-forwarded-host') return '';
      if (key === 'x-forwarded-proto') return proto;
      return '';
    }
  };
}

test('parseRedirectUrisFromEnv reads comma-separated MICROSOFT_REDIRECT_URIS', () => {
  const uris = parseRedirectUrisFromEnv({
    MICROSOFT_REDIRECT_URIS: 'https://a.example/auth/microsoft/callback, https://b.example/auth/microsoft/callback/'
  });
  assert.deepEqual(uris, [
    'https://a.example/auth/microsoft/callback',
    'https://b.example/auth/microsoft/callback'
  ]);
});

test('parseRedirectUrisFromEnv falls back to MICROSOFT_REDIRECT_URI', () => {
  const uris = parseRedirectUrisFromEnv({
    MICROSOFT_REDIRECT_URI: 'https://legacy.example/auth/microsoft/callback'
  });
  assert.deepEqual(uris, ['https://legacy.example/auth/microsoft/callback']);
});

test('getMicrosoftAuthConfig exposes redirectUris and redirectUri', () => {
  const prevPlural = process.env.MICROSOFT_REDIRECT_URIS;
  const prevSingle = process.env.MICROSOFT_REDIRECT_URI;
  process.env.MICROSOFT_REDIRECT_URIS = 'https://one.example/auth/microsoft/callback,https://two.example/auth/microsoft/callback';
  delete process.env.MICROSOFT_REDIRECT_URI;
  try {
    const config = getMicrosoftAuthConfig();
    assert.equal(config.redirectUri, 'https://one.example/auth/microsoft/callback');
    assert.equal(config.redirectUris.length, 2);
  } finally {
    if (prevPlural === undefined) delete process.env.MICROSOFT_REDIRECT_URIS;
    else process.env.MICROSOFT_REDIRECT_URIS = prevPlural;
    if (prevSingle === undefined) delete process.env.MICROSOFT_REDIRECT_URI;
    else process.env.MICROSOFT_REDIRECT_URI = prevSingle;
  }
});

test('validateMicrosoftAuthConfig requires at least one redirect URI when enabled', () => {
  const validation = validateMicrosoftAuthConfig({
    enabled: true,
    clientId: 'id',
    clientSecret: 'secret',
    redirectUris: [],
    allowedDomain: 'example.com'
  });
  assert.equal(validation.ok, false);
  assert.match(validation.missing.join(' '), /MICROSOFT_REDIRECT_URIS/);
});

test('resolveRedirectUriForRequest picks allowlisted callback for request host', () => {
  const config = {
    redirectUris: [
      'https://equalizer.up.railway.app/auth/microsoft/callback',
      'https://school.example.com/auth/microsoft/callback'
    ]
  };
  const req = mockReq({ host: 'school.example.com' });
  const uri = microsoftAuthService.resolveRedirectUriForRequest(req, config);
  assert.equal(uri, 'https://school.example.com/auth/microsoft/callback');
});

test('resolveRedirectUriForRequest rejects hosts not in allowlist', () => {
  const config = {
    redirectUris: ['https://equalizer.up.railway.app/auth/microsoft/callback']
  };
  const req = mockReq({ host: 'unknown.example.com' });
  assert.throws(
    () => microsoftAuthService.resolveRedirectUriForRequest(req, config),
    (error) => error.code === 'REDIRECT_URI_NOT_ALLOWED'
  );
});

test('normalizeRedirectUri strips trailing slash from path', () => {
  assert.equal(
    normalizeRedirectUri('https://app.example/auth/microsoft/callback/'),
    'https://app.example/auth/microsoft/callback'
  );
});

test('getMicrosoftAuthConfig reads from explicit env object (integration snapshot)', () => {
  const config = getMicrosoftAuthConfig({
    MICROSOFT_AUTH_ENABLED: 'true',
    MICROSOFT_CLIENT_ID: 'client-id',
    MICROSOFT_CLIENT_SECRET: 'secret',
    MICROSOFT_REDIRECT_URIS: 'https://equportal.app/auth/microsoft/callback',
    MICROSOFT_ALLOWED_DOMAIN: 'example.com'
  });
  assert.equal(config.clientId, 'client-id');
  assert.ok(config.redirectUris.includes('https://equportal.app/auth/microsoft/callback'));
});

test('getConfig merges localhost redirect from process.env when integration lists production only (non-production)', () => {
  const originalGet = settingService.get;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevPlural = process.env.MICROSOFT_REDIRECT_URIS;
  const prevSingle = process.env.MICROSOFT_REDIRECT_URI;
  process.env.NODE_ENV = 'development';
  process.env.MICROSOFT_REDIRECT_URI = 'http://localhost:3000/auth/microsoft/callback';
  delete process.env.MICROSOFT_REDIRECT_URIS;
  settingService.get = () => ({
    app: {
      integrationVariables: [{
        key: 'MICROSOFT_REDIRECT_URIS',
        isSecret: false,
        value: 'https://equportal.app/auth/microsoft/callback'
      }]
    }
  });
  try {
    const config = microsoftAuthService.getConfig();
    assert.ok(config.redirectUris.includes('https://equportal.app/auth/microsoft/callback'));
    assert.ok(config.redirectUris.includes('http://localhost:3000/auth/microsoft/callback'));
    const req = mockReq({ host: 'localhost:3000', proto: 'http' });
    const uri = microsoftAuthService.resolveRedirectUriForRequest(req, config);
    assert.equal(uri, 'http://localhost:3000/auth/microsoft/callback');
  } finally {
    settingService.get = originalGet;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevPlural === undefined) delete process.env.MICROSOFT_REDIRECT_URIS;
    else process.env.MICROSOFT_REDIRECT_URIS = prevPlural;
    if (prevSingle === undefined) delete process.env.MICROSOFT_REDIRECT_URI;
    else process.env.MICROSOFT_REDIRECT_URI = prevSingle;
  }
});

test('sanitizeMicrosoftAuthUserMessage maps expired client secret without Azure diagnostics', () => {
  const raw = "invalid_client: Error(s): 7000222 - Timestamp: 2026-12-01T17:07:41Z - Description: AADSTS7000222: The provided client secret keys for app 'd709274c-3f5c-4139-a74c-ef0e3a8c877c' are expired. Trace ID: b3f14b8b-61dd-4346-947b-b32b46dafc00 Correlation ID: 1bde87f4-5e1d-4fab-b128-63dfe8bdd0d5";
  const safe = microsoftAuthService.sanitizeMicrosoftAuthUserMessage(raw);
  assert.match(safe, /client secret has expired/i);
  assert.doesNotMatch(safe, /Trace ID/i);
  assert.doesNotMatch(safe, /d709274c/i);
  assert.doesNotMatch(safe, /AADSTS7000222/);
});

test('sanitizeMicrosoftAuthUserMessage maps redirect URI mismatch', () => {
  const safe = microsoftAuthService.sanitizeMicrosoftAuthUserMessage('AADSTS50011: reply url does not match');
  assert.match(safe, /redirect URI/i);
});

test('parseRedirectUrisFromEnv adds callback from PUBLIC_APP_URL when not listed explicitly', () => {
  const uris = parseRedirectUrisFromEnv({
    MICROSOFT_REDIRECT_URI: 'https://equalizer.up.railway.app/auth/microsoft/callback',
    PUBLIC_APP_URL: 'https://equportal.app'
  });
  assert.ok(uris.includes('https://equalizer.up.railway.app/auth/microsoft/callback'));
  assert.ok(uris.includes('https://equportal.app/auth/microsoft/callback'));
});

test('resolveRedirectUriForRequest matches allowlisted https when request builds http callback', () => {
  const config = {
    redirectUris: [
      'https://equalizer.up.railway.app/auth/microsoft/callback',
      'https://equportal.app/auth/microsoft/callback'
    ]
  };
  const req = mockReq({ host: 'equportal.app', proto: '' });
  req.protocol = 'http';
  const uri = microsoftAuthService.resolveRedirectUriForRequest(req, config);
  assert.equal(uri, 'https://equportal.app/auth/microsoft/callback');
});
