'use strict';

const MAX_REASON_LENGTH = 200;

const DEFAULT_REASONS = Object.freeze([
  'Email sent.',
  'Email bounced.',
  'No response to email.',
  'Phone call — no answer.',
  'Left voicemail.',
  'Wrong number.',
  'Phone conversation completed.',
  'Meeting scheduled.',
  'Student attended meeting.',
  'No-show — in person meeting.',
  'Student requested callback.',
  'Student unavailable.',
  'Survey link resent.'
]);

const DEFAULT_POLICY = Object.freeze({
  reasons: DEFAULT_REASONS.map((row) => String(row)),
  usesCustomList: false
});

function cleanText(value) {
  return String(value || '').trim();
}

function normalizeReasons(raw) {
  const rows = Array.isArray(raw) ? raw : [];
  const seen = new Set();
  const out = [];
  rows.forEach((row) => {
    const text = cleanText(row).slice(0, MAX_REASON_LENGTH);
    if (!text) return;
    const key = text.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(text);
  });
  return out;
}

function sortReasonsForDisplay(reasons) {
  const rows = Array.isArray(reasons) ? reasons : [];
  return [...rows].sort((a, b) => String(a).localeCompare(String(b), undefined, { sensitivity: 'base' }));
}

function normalizePolicyFromStored(stored) {
  const custom = normalizeReasons(stored?.reasons);
  if (!custom.length) {
    return {
      reasons: sortReasonsForDisplay([...DEFAULT_REASONS]),
      usesCustomList: false
    };
  }
  return {
    reasons: sortReasonsForDisplay(custom),
    usesCustomList: true
  };
}

function normalizePolicyFromForm(patch) {
  const reasons = normalizeReasons(patch?.reasons);
  if (!reasons.length) {
    throw new Error('At least one update reason is required.');
  }
  return {
    reasons: sortReasonsForDisplay(reasons),
    usesCustomList: true
  };
}

function resolvePolicy(stored) {
  if (!stored || typeof stored !== 'object') {
    return {
      reasons: sortReasonsForDisplay([...DEFAULT_REASONS]),
      usesCustomList: false
    };
  }
  return normalizePolicyFromStored(stored);
}

module.exports = {
  DEFAULT_REASONS,
  DEFAULT_POLICY,
  MAX_REASON_LENGTH,
  normalizeReasons,
  sortReasonsForDisplay,
  normalizePolicyFromStored,
  normalizePolicyFromForm,
  resolvePolicy
};