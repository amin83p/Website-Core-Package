'use strict';

const schoolDataService = require('./schoolDataService');
const holidayModel = require('../../models/school/holidayModel');
const { requireCoreModule } = require('./schoolCoreModuleResolver');
const { idsEqual } = requireCoreModule('MVC/utils/idAdapter');

const MIN_SCORE = 0.55;
const MAX_GROUPS = 15;
const YEAR_SPAN = 1;

function normalizeTitle(value) {
  return holidayModel.normalizeHolidayTitle(value);
}

function levenshteinDistance(a, b) {
  const left = String(a || '');
  const right = String(b || '');
  if (left === right) return 0;
  const rows = left.length + 1;
  const cols = right.length + 1;
  const matrix = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = 0; i < rows; i += 1) matrix[i][0] = i;
  for (let j = 0; j < cols; j += 1) matrix[0][j] = j;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
    }
  }
  return matrix[rows - 1][cols - 1];
}

function tokenize(value) {
  return normalizeTitle(value)
    .split(/[^a-z0-9]+/g)
    .map((row) => row.trim())
    .filter(Boolean);
}

function scoreTitleMatch(query, title) {
  const qNorm = normalizeTitle(query);
  const tNorm = normalizeTitle(title);
  if (!qNorm || !tNorm) return 0;
  if (qNorm === tNorm) return 1;

  if (tNorm.includes(qNorm) || qNorm.includes(tNorm)) {
    const shorter = Math.min(qNorm.length, tNorm.length);
    const longer = Math.max(qNorm.length, tNorm.length);
    return Math.max(0.75, shorter / longer);
  }

  const qTokens = tokenize(query);
  const tTokens = tokenize(title);
  if (qTokens.length && tTokens.length) {
    let bestToken = 0;
    qTokens.forEach((qt) => {
      tTokens.forEach((tt) => {
        if (qt === tt) bestToken = Math.max(bestToken, 1);
        else if (tt.includes(qt) || qt.includes(tt)) {
          bestToken = Math.max(bestToken, 0.8);
        } else {
          const maxLen = Math.max(qt.length, tt.length);
          if (maxLen <= 24) {
            const dist = levenshteinDistance(qt, tt);
            const ratio = 1 - dist / maxLen;
            if (ratio >= 0.65) bestToken = Math.max(bestToken, ratio);
          }
        }
      });
    });
    if (bestToken >= MIN_SCORE) return Math.min(0.98, bestToken);
  }

  const maxLen = Math.max(qNorm.length, tNorm.length);
  if (maxLen <= 48) {
    const dist = levenshteinDistance(qNorm, tNorm);
    const ratio = 1 - dist / maxLen;
    if (ratio >= 0.65) return ratio;
  }
  return 0;
}

function rowBelongsToOrg(row, orgId) {
  if (!orgId) return true;
  const normalizeId = (value) => String(value || '').trim();
  const candidates = [
    row?.orgId,
    row?.organizationId,
    row?.activeOrgId,
    row?.scope?.orgId,
    row?.metadata?.orgId
  ].map(normalizeId).filter(Boolean);
  return candidates.length === 0 || candidates.some((candidate) => idsEqual(candidate, orgId));
}

function parseYear(value) {
  const year = Number(value);
  if (!Number.isFinite(year) || year < 1970 || year > 2200) {
    return new Date().getFullYear();
  }
  return Math.floor(year);
}

function holidayInYearWindow(dateText, centerYear) {
  const date = String(dateText || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const year = Number(date.slice(0, 4));
  return year >= centerYear - YEAR_SPAN && year <= centerYear + YEAR_SPAN;
}

function listOrgHolidays(holidays, orgId, centerYear) {
  return (Array.isArray(holidays) ? holidays : [])
    .filter((row) => rowBelongsToOrg(row, orgId))
    .filter((row) => holidayInYearWindow(row?.date, centerYear))
    .map((row) => ({
      id: String(row?.id || '').trim(),
      date: String(row?.date || '').slice(0, 10),
      title: String(row?.title || '').trim(),
      type: String(row?.type || '').trim()
    }))
    .filter((row) => row.id && row.date && row.title);
}

function buildOccasionGroups(holidays, query) {
  const byTitle = new Map();
  holidays.forEach((row) => {
    const score = scoreTitleMatch(query, row.title);
    if (score < MIN_SCORE) return;
    const key = normalizeTitle(row.title);
    const existing = byTitle.get(key);
    if (!existing) {
      byTitle.set(key, {
        title: row.title,
        matchExact: score >= 0.999,
        score,
        dates: [{ date: row.date, holidayId: row.id, type: row.type }]
      });
      return;
    }
    existing.score = Math.max(existing.score, score);
    if (score >= 0.999) existing.matchExact = true;
    existing.dates.push({ date: row.date, holidayId: row.id, type: row.type });
  });

  return [...byTitle.values()]
    .map((group) => {
      const sortedDates = group.dates
        .slice()
        .sort((a, b) => String(a.date).localeCompare(String(b.date)));
      return {
        title: group.title,
        matchExact: group.matchExact,
        score: Math.round(group.score * 1000) / 1000,
        dates: sortedDates,
        suggestedStart: sortedDates[0]?.date || '',
        suggestedEnd: sortedDates[sortedDates.length - 1]?.date || ''
      };
    })
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, MAX_GROUPS);
}

function searchOccasionSuggestionsFromRows(holidays, { query = '', year } = {}) {
  const q = String(query || '').trim();
  if (!q) return { year: parseYear(year), groups: [] };
  const centerYear = parseYear(year);
  const scoped = listOrgHolidays(holidays, '', centerYear);
  const groups = buildOccasionGroups(scoped, q);
  return { year: centerYear, query: q, groups };
}

async function searchOccasionSuggestions(reqUser, { query = '', year, orgId } = {}) {
  const centerYear = parseYear(year);
  const holidays = await schoolDataService.fetchAllData('holidays', {}, reqUser);
  const scoped = listOrgHolidays(holidays, orgId, centerYear);
  const groups = buildOccasionGroups(scoped, query);
  return {
    year: centerYear,
    yearSpan: YEAR_SPAN,
    query: String(query || '').trim(),
    groups
  };
}

async function listHolidayYearRows(reqUser, orgId, year) {
  const centerYear = parseYear(year);
  const holidays = await schoolDataService.fetchAllData('holidays', {}, reqUser);
  const rows = listOrgHolidays(holidays, orgId, centerYear)
    .filter((row) => String(row.date).startsWith(String(centerYear)));
  return { year: centerYear, holidays: rows };
}

module.exports = {
  MIN_SCORE,
  normalizeTitle,
  levenshteinDistance,
  scoreTitleMatch,
  buildOccasionGroups,
  listOrgHolidays,
  searchOccasionSuggestions,
  searchOccasionSuggestionsFromRows,
  listHolidayYearRows
};