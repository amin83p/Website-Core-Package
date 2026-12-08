'use strict';

const MAX_REASON_LENGTH = 200;

const OUTCOME_KEYS = Object.freeze(['in_progress', 'completed', 'closed']);

const DEFAULT_NOTES_BY_OUTCOME = Object.freeze({
  in_progress: [
    'Email sent.',
    'Email bounced.',
    'No response to email.',
    'Phone call — no answer.',
    'Left voicemail.',
    'Wrong number.',
    'Meeting scheduled.',
    'Student requested callback.',
    'Student unavailable.',
    'Survey link resent.'
  ],
  completed: [
    'Phone conversation completed.',
    'Student attended meeting.',
    'Survey completed over the phone.',
    'Student completed the survey.'
  ],
  closed: [
    'Case closed — no further outreach.',
    'Student declined to participate.',
    'Unable to reach student after multiple attempts.',
    'No-show — in person meeting.'
  ]
});

/** @deprecated Legacy flat list — use DEFAULT_NOTES_BY_OUTCOME */
const DEFAULT_REASONS = Object.freeze([
  ...DEFAULT_NOTES_BY_OUTCOME.in_progress,
  ...DEFAULT_NOTES_BY_OUTCOME.completed,
  ...DEFAULT_NOTES_BY_OUTCOME.closed
]);

const DEFAULT_POLICY = Object.freeze({
  notesByOutcome: {
    in_progress: [...DEFAULT_NOTES_BY_OUTCOME.in_progress],
    completed: [...DEFAULT_NOTES_BY_OUTCOME.completed],
    closed: [...DEFAULT_NOTES_BY_OUTCOME.closed]
  },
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

function emptyNotesByOutcome() {
  return OUTCOME_KEYS.reduce((bag, key) => {
    bag[key] = [];
    return bag;
  }, {});
}

function sortNotesByOutcome(notesByOutcome = {}) {
  const source = notesByOutcome && typeof notesByOutcome === 'object' ? notesByOutcome : {};
  return OUTCOME_KEYS.reduce((bag, key) => {
    bag[key] = sortReasonsForDisplay(source[key]);
    return bag;
  }, {});
}

function defaultNotesByOutcome() {
  return sortNotesByOutcome(DEFAULT_NOTES_BY_OUTCOME);
}

function migrateFlatReasonsToNotes(flatReasons) {
  const notes = emptyNotesByOutcome();
  notes.in_progress = sortReasonsForDisplay(flatReasons);
  return notes;
}

function normalizeNotesByOutcomeFromStored(stored) {
  const raw = stored?.notesByOutcome;
  if (raw && typeof raw === 'object') {
    const merged = emptyNotesByOutcome();
    OUTCOME_KEYS.forEach((key) => {
      merged[key] = normalizeReasons(raw[key]);
    });
    const total = OUTCOME_KEYS.reduce((count, key) => count + merged[key].length, 0);
    if (total > 0) {
      return {
        notesByOutcome: sortNotesByOutcome(merged),
        usesCustomList: stored?.usesCustomList === true || Boolean(stored?.reasons?.length)
      };
    }
  }
  const legacy = normalizeReasons(stored?.reasons);
  if (legacy.length) {
    return {
      notesByOutcome: migrateFlatReasonsToNotes(legacy),
      usesCustomList: true
    };
  }
  return {
    notesByOutcome: defaultNotesByOutcome(),
    usesCustomList: false
  };
}

function flattenReasonsFromPolicy(policy = {}) {
  const notes = policy.notesByOutcome && typeof policy.notesByOutcome === 'object'
    ? policy.notesByOutcome
    : defaultNotesByOutcome();
  const seen = new Set();
  const out = [];
  OUTCOME_KEYS.forEach((key) => {
    (notes[key] || []).forEach((row) => {
      const text = cleanText(row);
      const token = text.toLowerCase();
      if (!text || seen.has(token)) return;
      seen.add(token);
      out.push(text);
    });
  });
  return sortReasonsForDisplay(out);
}

function normalizePolicyFromStored(stored) {
  const resolved = normalizeNotesByOutcomeFromStored(stored);
  const reasons = flattenReasonsFromPolicy(resolved);
  return {
    notesByOutcome: resolved.notesByOutcome,
    reasons,
    usesCustomList: resolved.usesCustomList
  };
}

function normalizeNotesByOutcomeFromForm(patch = {}) {
  const raw = patch?.notesByOutcome;
  if (raw && typeof raw === 'object') {
    const merged = emptyNotesByOutcome();
    OUTCOME_KEYS.forEach((key) => {
      merged[key] = normalizeReasons(raw[key]);
    });
    const total = OUTCOME_KEYS.reduce((count, key) => count + merged[key].length, 0);
    if (!total) {
      throw new Error('At least one update note is required across the outcome lists.');
    }
    return {
      notesByOutcome: sortNotesByOutcome(merged),
      usesCustomList: true
    };
  }
  const reasons = normalizeReasons(patch?.reasons);
  if (!reasons.length) {
    throw new Error('At least one update note is required.');
  }
  return {
    notesByOutcome: migrateFlatReasonsToNotes(reasons),
    usesCustomList: true
  };
}

function normalizePolicyFromForm(patch) {
  const resolved = normalizeNotesByOutcomeFromForm(patch);
  return {
    ...resolved,
    reasons: flattenReasonsFromPolicy(resolved)
  };
}

function resolvePolicy(stored) {
  if (!stored || typeof stored !== 'object') {
    return normalizePolicyFromStored({});
  }
  return normalizePolicyFromStored(stored);
}

function notesForOutcome(policy, outcomeId) {
  const key = cleanText(outcomeId).toLowerCase();
  const token = OUTCOME_KEYS.includes(key) ? key : 'in_progress';
  const notes = policy?.notesByOutcome && typeof policy.notesByOutcome === 'object'
    ? policy.notesByOutcome
    : defaultNotesByOutcome();
  return sortReasonsForDisplay(notes[token]);
}

module.exports = {
  OUTCOME_KEYS,
  DEFAULT_REASONS,
  DEFAULT_NOTES_BY_OUTCOME,
  DEFAULT_POLICY,
  MAX_REASON_LENGTH,
  normalizeReasons,
  sortReasonsForDisplay,
  normalizePolicyFromStored,
  normalizePolicyFromForm,
  resolvePolicy,
  notesForOutcome,
  defaultNotesByOutcome
};