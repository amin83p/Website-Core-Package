'use strict';

const crypto = require('crypto');

const wisdomOfDayDisplayScheduleModel = require('../../models/school/wisdomOfDayDisplayScheduleModel');
const schoolRepositories = require('../../repositories/school');
const { SCOPE_MODES } = require('./schoolDataScopeBuilder');
const { requireCoreModule } = require('./schoolCoreModuleResolver');
const { toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const personDisplayNameService = require('./personDisplayNameService');

const MAX_RANGE_DAYS = 366;

function normalizeStoredAuthorName(value) {
  const text = personDisplayNameService.normalizeActorDisplayLabel(String(value || '').trim());
  return text || null;
}

function hasActiveDisplaySuggestion(ds) {
  if (!ds || typeof ds !== 'object') return false;
  if (ds.reviewerCleared === true) return false;
  return Boolean(String(ds.startDate || '').trim() && String(ds.endDate || '').trim());
}

function dateInDisplaySuggestionRange(dateKey, ds) {
  if (!hasActiveDisplaySuggestion(ds)) return false;
  const dk = String(dateKey || '').trim();
  const start = String(ds.startDate || '').trim();
  const end = String(ds.endDate || '').trim();
  if (!dk || !start || !end) return false;
  return dk >= start && dk <= end;
}

function parseDateKey(value) {
  const dk = String(value || '').trim();
  if (!wisdomOfDayDisplayScheduleModel.isDateKey(dk)) return null;
  return dk;
}

function enumerateDateKeys(fromKey, toKey) {
  const from = parseDateKey(fromKey);
  const to = parseDateKey(toKey);
  if (!from || !to) {
    const error = new Error('from and to must be valid dates (YYYY-MM-DD).');
    error.statusCode = 400;
    throw error;
  }
  if (from > to) {
    const error = new Error('from must be on or before to.');
    error.statusCode = 400;
    throw error;
  }
  const keys = [];
  const start = new Date(`${from}T12:00:00.000Z`);
  const end = new Date(`${to}T12:00:00.000Z`);
  let cursor = start;
  while (cursor <= end) {
    keys.push(cursor.toISOString().slice(0, 10));
    cursor = new Date(cursor.getTime() + 86400000);
    if (keys.length > MAX_RANGE_DAYS) {
      const error = new Error(`Date range cannot exceed ${MAX_RANGE_DAYS} days.`);
      error.statusCode = 400;
      throw error;
    }
  }
  return keys;
}

async function getApprovedEntryForOrg(orgId, entryId) {
  const activeOrgId = toPublicId(String(orgId || '').trim());
  const id = String(entryId || '').trim();
  if (!activeOrgId || !id) return null;
  const row = await schoolRepositories.wisdomOfDay.getById(id, { orgId: activeOrgId });
  if (!row) return null;
  const rowOrg = toPublicId(String(row.orgId || '').trim());
  if (rowOrg && rowOrg !== activeOrgId) return null;
  if (String(row.status || '').toLowerCase() !== 'approved') return null;
  return row;
}

async function assertAssignableEntry(orgId, entryId) {
  const row = await getApprovedEntryForOrg(orgId, entryId);
  if (!row) {
    const error = new Error('Only approved words from your organization can be scheduled.');
    error.statusCode = 400;
    throw error;
  }
  return row;
}

function summarizeRow(row) {
  if (!row) return null;
  const quoteText = String(row.quoteText || '').trim();
  return {
    entryId: row.id,
    word: quoteText,
    quoteText,
    attributionName: String(row.attributionName || '').trim(),
    sourceTitle: String(row.sourceTitle || '').trim(),
    contextNote: String(row.contextNote || '').trim(),
    authorName: normalizeStoredAuthorName(row.authorName) || '',
    authorUserId: String(row.authorUserId || row.audit?.createdBy || '').trim(),
    status: String(row.status || '').toLowerCase()
  };
}

async function assignScheduledDate({ orgId, dateKey, entryId, auditUserId }) {
  await assertAssignableEntry(orgId, entryId);
  return wisdomOfDayDisplayScheduleModel.assignDate(orgId, dateKey, entryId, auditUserId);
}

async function clearScheduledDate({ orgId, dateKey, auditUserId }) {
  return wisdomOfDayDisplayScheduleModel.clearDate(orgId, dateKey, auditUserId);
}

async function excludeScheduledDate({ orgId, dateKey, auditUserId }) {
  return wisdomOfDayDisplayScheduleModel.excludeDate(orgId, dateKey, auditUserId);
}

async function includeScheduledDate({ orgId, dateKey, auditUserId }) {
  return wisdomOfDayDisplayScheduleModel.includeDate(orgId, dateKey, auditUserId);
}

function collectScheduledEntryIds(byDate) {
  const scheduled = new Set();
  const map = byDate && typeof byDate === 'object' ? byDate : {};
  Object.values(map).forEach((slot) => {
    if (wisdomOfDayDisplayScheduleModel.parseSlotMode(slot) === 'excluded') return;
    const entryId = String(slot?.entryId || '').trim();
    if (entryId) scheduled.add(entryId);
  });
  return scheduled;
}

async function listScheduleRange({ orgId, from, to }) {
  const dateKeys = enumerateDateKeys(from, to);
  const { byDate } = await wisdomOfDayDisplayScheduleModel.getScheduleForOrg(orgId);
  const approved = await listApprovedWords(orgId);
  const entryCache = new Map();

  async function resolveSlot(dateKey) {
    const slot = byDate[dateKey];
    if (!slot || typeof slot !== 'object') {
      return {
        dateKey,
        mode: 'automatic',
        entryId: null,
        word: null,
        authorName: null,
        invalid: false,
        assignDisabled: false
      };
    }
    const slotMode = wisdomOfDayDisplayScheduleModel.parseSlotMode(slot);
    if (slotMode === 'excluded') {
      return {
        dateKey,
        mode: 'excluded',
        entryId: null,
        word: null,
        authorName: null,
        invalid: false,
        assignDisabled: true
      };
    }
    const entryId = String(slot.entryId || '').trim();
    if (!entryId) {
      return {
        dateKey,
        mode: 'automatic',
        entryId: null,
        word: null,
        authorName: null,
        invalid: true,
        invalidReason: 'missing_entry_id',
        assignDisabled: false
      };
    }
    let row = entryCache.get(entryId);
    if (row === undefined) {
      row = await schoolRepositories.wisdomOfDay.getById(entryId, { orgId: String(orgId || '').trim() });
      entryCache.set(entryId, row || null);
    }
    if (!row || String(row.status || '').toLowerCase() !== 'approved') {
      const autoLocked = wisdomOfDayDisplayScheduleModel.isAutoLockedSlot(slot);
      return {
        dateKey,
        mode: autoLocked ? 'automatic' : 'scheduled',
        autoLocked,
        entryId,
        word: row?.quoteText || null,
        authorName: normalizeStoredAuthorName(row?.authorName),
        invalid: true,
        invalidReason: 'not_approved_or_missing',
        assignDisabled: false
      };
    }
    const autoLocked = wisdomOfDayDisplayScheduleModel.isAutoLockedSlot(slot);
    return {
      dateKey,
      mode: autoLocked ? 'automatic' : 'scheduled',
      autoLocked,
      entryId,
      word: row.quoteText,
      authorName: normalizeStoredAuthorName(row.authorName),
      invalid: false,
      assignDisabled: false
    };
  }

  const days = [];
  for (const dateKey of dateKeys) {
    const day = await resolveSlot(dateKey);
    day.hasSuggestions = approved.some((row) => dateInDisplaySuggestionRange(dateKey, row.displaySuggestion));
    days.push(day);
  }
  return { from: dateKeys[0], to: dateKeys[dateKeys.length - 1], days };
}

async function listSuggestedWordsForDate({ orgId, dateKey }) {
  const dk = parseDateKey(dateKey);
  if (!dk) {
    const error = new Error('dateKey must be a valid date (YYYY-MM-DD).');
    error.statusCode = 400;
    throw error;
  }
  const { byDate } = await wisdomOfDayDisplayScheduleModel.getScheduleForOrg(orgId);
  const scheduledEntryIds = collectScheduledEntryIds(byDate);
  const approved = await listApprovedWords(orgId);
  const suggestions = approved
    .filter((row) => dateInDisplaySuggestionRange(dk, row.displaySuggestion))
    .map((row) => {
      const ds = row.displaySuggestion || {};
      const summary = summarizeRow(row);
      if (!summary) return null;
      return {
        ...summary,
        matchedTitle: String(ds.matchedTitle || '').trim(),
        suggestionStart: String(ds.startDate || '').trim(),
        suggestionEnd: String(ds.endDate || '').trim(),
        source: String(ds.source || '').trim(),
        alreadySelected: scheduledEntryIds.has(summary.entryId)
      };
    })
    .filter(Boolean)
    .sort((a, b) => String(a.quoteText || a.word || '').localeCompare(String(b.quoteText || b.word || '')));
  return { dateKey: dk, suggestions };
}

async function listApprovedWords(orgId) {
  const activeOrgId = toPublicId(String(orgId || '').trim());
  const rows = await schoolRepositories.wisdomOfDay.list({
    query: { status__eq: 'approved' },
    scope: activeOrgId
      ? {
        denyAll: false,
        canViewAll: false,
        activeOrgId,
        scopeMode: SCOPE_MODES.ORG_WIDE
      }
      : { denyAll: true }
  });
  const list = Array.isArray(rows) ? rows : (rows?.items || []);
  return list.filter((row) => String(row?.status || '').toLowerCase() === 'approved');
}

async function searchApprovedForPicker({ orgId, q = '', limit = 20 }) {
  const text = String(q || '').trim().toLowerCase();
  const cap = Math.min(50, Math.max(1, Number(limit) || 20));
  let filtered = await listApprovedWords(orgId);
  if (text) {
    filtered = filtered.filter((row) => {
      const word = String(row?.quoteText || '').toLowerCase();
      const meaning = String(row?.contextNote || '').toLowerCase();
      const author = String(row?.authorName || '').toLowerCase();
      const attribution = String(row?.attributionName || '').toLowerCase();
      const sourceTitle = String(row?.sourceTitle || '').toLowerCase();
      return word.includes(text) || meaning.includes(text) || author.includes(text)
        || attribution.includes(text) || sourceTitle.includes(text);
    });
  }
  filtered.sort((a, b) => String(a?.quoteText || a?.word || '').localeCompare(String(b?.quoteText || b?.word || '')));
  return filtered.slice(0, cap).map((row) => summarizeRow(row)).filter(Boolean);
}

async function resolveScheduledEntryId(orgId, dateKey) {
  const entryId = await wisdomOfDayDisplayScheduleModel.getScheduledEntryId(orgId, dateKey);
  if (!entryId) return null;
  const row = await getApprovedEntryForOrg(orgId, entryId);
  return row || null;
}

async function lockAutomaticPickIfEmpty(orgId, dateKey, entryId) {
  return wisdomOfDayDisplayScheduleModel.assignDateIfEmpty(
    orgId,
    dateKey,
    entryId,
    wisdomOfDayDisplayScheduleModel.AUTO_ASSIGN_AUDIT_USER
  );
}

const MAX_BULK_ASSIGNMENTS = 366;

async function resolveSlotForProposal({ orgId, dateKey, byDate, entryCache }) {
  const slot = byDate[dateKey];
  if (!slot || typeof slot !== 'object') {
    return { eligible: true, skipReason: null };
  }
  const slotMode = wisdomOfDayDisplayScheduleModel.parseSlotMode(slot);
  if (slotMode === 'excluded') {
    return { eligible: false, skipReason: 'excluded' };
  }
  if (wisdomOfDayDisplayScheduleModel.isAutoLockedSlot(slot)) {
    return { eligible: false, skipReason: 'auto_locked' };
  }
  const entryId = String(slot.entryId || '').trim();
  if (!entryId) {
    return { eligible: true, skipReason: null };
  }
  let row = entryCache.get(entryId);
  if (row === undefined) {
    row = await schoolRepositories.wisdomOfDay.getById(entryId, { orgId: String(orgId || '').trim() });
    entryCache.set(entryId, row || null);
  }
  const approved = row && String(row.status || '').toLowerCase() === 'approved';
  if (approved) {
    return { eligible: false, skipReason: 'already_scheduled' };
  }
  return { eligible: true, skipReason: null };
}

function displayCountOf(row) {
  return Number(row?.display?.displayCount || 0);
}

function sortApprovedByDisplayCount(rows) {
  return [...(rows || [])].sort((a, b) => {
    const ac = displayCountOf(a);
    const bc = displayCountOf(b);
    if (ac !== bc) return ac - bc;
    return String(a?.audit?.createDateTime || '').localeCompare(String(b?.audit?.createDateTime || ''));
  });
}

function buildScheduleEntryUseByYear(byDate) {
  const map = new Map();
  const dates = byDate && typeof byDate === 'object' ? byDate : {};
  Object.entries(dates).forEach(([dateKey, slot]) => {
    if (!wisdomOfDayDisplayScheduleModel.isDateKey(dateKey)) return;
    if (wisdomOfDayDisplayScheduleModel.parseSlotMode(slot) === 'excluded') return;
    const entryId = String(slot?.entryId || '').trim();
    if (!entryId) return;
    const year = dateKey.slice(0, 4);
    if (!map.has(year)) map.set(year, new Set());
    map.get(year).add(entryId);
  });
  return map;
}

function randomPickFromRows(rows) {
  if (!rows.length) return null;
  const idx = crypto.randomInt(0, rows.length);
  return rows[idx];
}

function pickMinDisplayRandom(rows) {
  if (!rows.length) return null;
  const sorted = sortApprovedByDisplayCount(rows);
  const min = displayCountOf(sorted[0]);
  const ties = sorted.filter((row) => displayCountOf(row) === min);
  return randomPickFromRows(ties);
}

function filterPoolForYear(remainingPool, dateKey, scheduleUseByYear, batchYearUsed) {
  const year = String(dateKey || '').slice(0, 4);
  const scheduledThisYear = scheduleUseByYear.get(year) || new Set();
  const batchThisYear = batchYearUsed.get(year) || new Set();
  return remainingPool.filter((row) => {
    const id = String(row?.id || '').trim();
    if (!id) return false;
    if (scheduledThisYear.has(id)) return false;
    if (batchThisYear.has(id)) return false;
    return true;
  });
}

function pickFromPoolForDate({ remainingPool, dateKey, scheduleUseByYear, batchYearUsed }) {
  const available = filterPoolForYear(remainingPool, dateKey, scheduleUseByYear, batchYearUsed);
  if (!available.length) return null;
  const dk = String(dateKey || '').trim();
  const occasionRows = available.filter((row) => dateInDisplaySuggestionRange(dk, row.displaySuggestion));
  let picked = null;
  let source = 'balanced';
  if (occasionRows.length) {
    picked = pickMinDisplayRandom(occasionRows);
    source = 'occasion';
  } else {
    picked = pickMinDisplayRandom(available);
  }
  if (!picked?.id) return null;
  return { picked, source };
}

function removeFromPool(remainingPool, entryId) {
  const id = String(entryId || '').trim();
  const idx = remainingPool.findIndex((row) => String(row?.id || '').trim() === id);
  if (idx >= 0) remainingPool.splice(idx, 1);
}

function markBatchYearUsed(batchYearUsed, dateKey, entryId) {
  const year = String(dateKey || '').slice(0, 4);
  const id = String(entryId || '').trim();
  if (!year || !id) return;
  if (!batchYearUsed.has(year)) batchYearUsed.set(year, new Set());
  batchYearUsed.get(year).add(id);
}

function buildProposalResponse({ from, to, proposals, skipped }) {
  const poolExhausted = skipped.filter((row) => row.reason === 'pool_exhausted').length;
  const uniqueEntryIds = new Set(proposals.map((row) => row.entryId));
  const incompleteCoverage = poolExhausted > 0;
  return {
    from,
    to,
    proposals,
    skipped,
    message: incompleteCoverage
      ? 'Not enough unique approved words for all automatic days in this range. Assign remaining days manually.'
      : '',
    stats: {
      proposed: proposals.length,
      skipped: skipped.length,
      poolExhausted,
      uniqueWords: uniqueEntryIds.size,
      incompleteCoverage
    }
  };
}

async function proposeAssignmentsForRange({ orgId, from, to }) {
  const dateKeys = enumerateDateKeys(from, to);
  const activeOrgId = String(orgId || '').trim();
  const { byDate } = await wisdomOfDayDisplayScheduleModel.getScheduleForOrg(activeOrgId);
  const approved = sortApprovedByDisplayCount(await listApprovedWords(activeOrgId));
  const scheduleUseByYear = buildScheduleEntryUseByYear(byDate);
  const remainingPool = approved.map((row) => ({ ...row }));
  const batchYearUsed = new Map();
  const entryCache = new Map();
  const proposals = [];
  const skipped = [];

  if (!approved.length) {
    dateKeys.forEach((dateKey) => skipped.push({ dateKey, reason: 'no_pool' }));
    return buildProposalResponse({
      from: dateKeys[0],
      to: dateKeys[dateKeys.length - 1],
      proposals,
      skipped
    });
  }

  for (const dateKey of dateKeys) {
    const { eligible, skipReason } = await resolveSlotForProposal({
      orgId: activeOrgId,
      dateKey,
      byDate,
      entryCache
    });
    if (!eligible) {
      skipped.push({ dateKey, reason: skipReason || 'ineligible' });
      continue;
    }
    const pick = pickFromPoolForDate({
      remainingPool,
      dateKey,
      scheduleUseByYear,
      batchYearUsed
    });
    if (!pick?.picked?.id) {
      skipped.push({ dateKey, reason: 'pool_exhausted' });
      continue;
    }
    const summary = summarizeRow(pick.picked);
    if (!summary) {
      skipped.push({ dateKey, reason: 'pool_exhausted' });
      continue;
    }
    proposals.push({
      dateKey,
      entryId: summary.entryId,
      word: summary.word,
      authorName: summary.authorName,
      source: pick.source
    });
    removeFromPool(remainingPool, summary.entryId);
    markBatchYearUsed(batchYearUsed, dateKey, summary.entryId);
  }

  return buildProposalResponse({
    from: dateKeys[0],
    to: dateKeys[dateKeys.length - 1],
    proposals,
    skipped
  });
}

async function applyAssignmentProposals({ orgId, assignments, auditUserId }) {
  const list = Array.isArray(assignments) ? assignments : [];
  if (list.length > MAX_BULK_ASSIGNMENTS) {
    const error = new Error(`At most ${MAX_BULK_ASSIGNMENTS} assignments may be applied at once.`);
    error.statusCode = 400;
    throw error;
  }
  const activeOrgId = String(orgId || '').trim();
  const seen = new Set();
  const applied = [];
  const failed = [];

  for (const row of list) {
    const dateKey = String(row?.dateKey || '').trim();
    const entryId = String(row?.entryId || '').trim();
    if (!dateKey || !entryId) {
      failed.push({ dateKey: dateKey || null, entryId: entryId || null, message: 'dateKey and entryId are required.' });
      continue;
    }
    if (!parseDateKey(dateKey)) {
      failed.push({ dateKey, entryId, message: 'Invalid dateKey.' });
      continue;
    }
    if (seen.has(dateKey)) continue;
    seen.add(dateKey);
    try {
      await assignScheduledDate({ orgId: activeOrgId, dateKey, entryId, auditUserId });
      applied.push({ dateKey, entryId });
    } catch (err) {
      failed.push({
        dateKey,
        entryId,
        message: err?.message || String(err)
      });
    }
  }

  return { applied, failed, stats: { applied: applied.length, failed: failed.length } };
}

module.exports = {
  assignScheduledDate,
  clearScheduledDate,
  excludeScheduledDate,
  includeScheduledDate,
  lockAutomaticPickIfEmpty,
  listScheduleRange,
  listSuggestedWordsForDate,
  searchApprovedForPicker,
  resolveScheduledEntryId,
  proposeAssignmentsForRange,
  applyAssignmentProposals,
  sortApprovedByDisplayCount,
  buildScheduleEntryUseByYear,
  pickFromPoolForDate,
  filterPoolForYear,
  removeFromPool,
  enumerateDateKeys,
  dateInDisplaySuggestionRange,
  hasActiveDisplaySuggestion
};