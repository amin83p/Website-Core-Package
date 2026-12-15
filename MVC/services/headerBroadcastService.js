'use strict';

const DEFAULT_HEADER_BROADCAST = Object.freeze({
  enabled: false,
  message: '',
  audience: 'logged_in',
  severity: 'warning',
  useTypewriter: true,
  typewriterMsPerChar: 40
});

const MESSAGE_MAX_LENGTH = 500;
const AUDIENCE_VALUES = new Set(['logged_in', 'all']);
const SEVERITY_VALUES = new Set(['info', 'warning', 'critical']);

function isEnabledFlag(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value || '').trim().toLowerCase());
}

function sanitizePlainMessage(raw) {
  const text = String(raw || '')
    .replace(/<[^>]*>/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => String(line).replace(/[ \t]+/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!text) return '';
  return text.length > MESSAGE_MAX_LENGTH ? text.slice(0, MESSAGE_MAX_LENGTH) : text;
}

function normalizeAudience(raw) {
  const token = String(raw || '').trim().toLowerCase();
  return AUDIENCE_VALUES.has(token) ? token : DEFAULT_HEADER_BROADCAST.audience;
}

function normalizeSeverity(raw) {
  const token = String(raw || '').trim().toLowerCase();
  return SEVERITY_VALUES.has(token) ? token : DEFAULT_HEADER_BROADCAST.severity;
}

function clampTypewriterMs(raw) {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_HEADER_BROADCAST.typewriterMsPerChar;
  return Math.max(25, Math.min(80, parsed));
}

function rawHeaderBroadcastSource(app) {
  const appObj = app && typeof app === 'object' ? app : {};
  return appObj.headerBroadcast && typeof appObj.headerBroadcast === 'object'
    ? appObj.headerBroadcast
    : {};
}

function normalizeFromStored(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: isEnabledFlag(source.enabled) || source.enabled === true,
    message: sanitizePlainMessage(source.message),
    audience: normalizeAudience(source.audience),
    severity: normalizeSeverity(source.severity),
    useTypewriter: source.useTypewriter !== false && source.useTypewriter !== 'false',
    typewriterMsPerChar: clampTypewriterMs(source.typewriterMsPerChar)
  };
}

function normalizeFromForm(body = {}) {
  const source = body && typeof body === 'object' ? body : {};
  const hasPresence = Object.prototype.hasOwnProperty.call(source, 'headerBroadcastEnabled_present');
  const enabled = hasPresence
    ? source.headerBroadcastEnabled === 'true'
    : isEnabledFlag(source.headerBroadcastEnabled);
  const hasTypewriterPresence = Object.prototype.hasOwnProperty.call(source, 'headerBroadcastUseTypewriter_present');
  const useTypewriter = hasTypewriterPresence
    ? source.headerBroadcastUseTypewriter === 'true'
    : source.headerBroadcastUseTypewriter !== 'false';

  return normalizeFromStored({
    enabled,
    message: source.headerBroadcastMessage,
    audience: source.headerBroadcastAudience,
    severity: source.headerBroadcastSeverity,
    useTypewriter,
    typewriterMsPerChar: source.headerBroadcastTypewriterMsPerChar
  });
}

function validatePolicyInput(policy = {}) {
  const normalized = normalizeFromStored(policy);
  if (normalized.enabled && !normalized.message) {
    throw new Error('Header broadcast message is required when the notice is enabled.');
  }
  return normalized;
}

function enrichForDisplay(raw = {}) {
  return normalizeFromStored(raw);
}

function audienceAllowsView(audience, user) {
  if (audience === 'all') return true;
  return Boolean(user && typeof user === 'object');
}

function resolveForClient(appSettings = {}, options = {}) {
  const policy = normalizeFromStored(rawHeaderBroadcastSource(appSettings));
  if (!policy.enabled || !policy.message) return null;
  if (!audienceAllowsView(policy.audience, options.user)) return null;
  return {
    message: policy.message,
    severity: policy.severity,
    useTypewriter: policy.useTypewriter === true,
    typewriterMsPerChar: policy.typewriterMsPerChar
  };
}

module.exports = {
  DEFAULT_HEADER_BROADCAST,
  MESSAGE_MAX_LENGTH,
  normalizeFromStored,
  normalizeFromForm,
  validatePolicyInput,
  enrichForDisplay,
  resolveForClient,
  rawHeaderBroadcastSource,
  sanitizePlainMessage
};