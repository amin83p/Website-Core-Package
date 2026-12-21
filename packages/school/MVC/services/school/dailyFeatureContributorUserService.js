'use strict';

const personDisplayNameService = require('./personDisplayNameService');
const { requireCoreModule } = require('./schoolCoreModuleResolver');
const { toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { buildDataServiceQuery } = requireCoreModule('MVC/utils/generalTools');
const dataService = requireCoreModule('MVC/services/dataService');
const { SEARCH_DEFAULT_KEYWORD } = requireCoreModule('config/constants');

const CONTRIBUTOR_USER_QUERY_OPTIONS = Object.freeze({
  allowedExactKeys: ['id', 'username', 'status', 'active', 'primaryOrgId', 'personId'],
  allowedSearchFields: ['id', 'username', 'status', 'primaryOrgId', 'personId'],
  defaultSearchFields: ['id', 'username'],
  allowMetaKeys: true
});

const MAX_SEARCH_POOL = 750;

function cleanString(value, max = 160) {
  const text = String(value ?? '').replace(/\0/g, '').trim();
  return text.length > max ? text.slice(0, max) : text;
}

async function resolveContributorDisplayName(userId) {
  const id = toPublicId(userId);
  if (!id) return '';
  return personDisplayNameService.resolveUserIdDisplayName(id, { fallback: '' });
}

function contributorMatchesQuery(row, qLower) {
  const term = String(qLower || '').trim().toLowerCase();
  if (!term) return true;
  const bits = [
    row?.displayName,
    row?.name,
    row?.username,
    row?.id,
    row?.userId
  ].map((value) => String(value || '').trim().toLowerCase()).filter(Boolean);
  return bits.some((bit) => bit.includes(term));
}

async function toContributorPickerRow(userRow, nameCache = null) {
  const source = userRow && typeof userRow === 'object' ? userRow : {};
  const id = toPublicId(source.id || source.userId || '');
  if (!id) return null;
  let displayName = nameCache && nameCache.has(id) ? nameCache.get(id) : '';
  if (!displayName) {
    displayName = await resolveContributorDisplayName(id);
    if (nameCache) nameCache.set(id, displayName);
  }
  const username = cleanString(source.username, 120);
  const label = cleanString(displayName || username || id, 160);
  return {
    id,
    userId: id,
    username,
    displayName: label,
    name: label,
    status: cleanString(source.status, 40),
    active: typeof source.active === 'boolean' ? source.active : undefined,
    primaryOrgId: toPublicId(source.primaryOrgId || source.orgId || '')
  };
}

async function enrichEntryAuthorFields(row, nameCache = null) {
  if (!row || typeof row !== 'object') return row;
  const authorUserId = toPublicId(row.authorUserId || row.audit?.createdBy || '');
  let authorName = '';
  if (authorUserId) {
    if (nameCache && nameCache.has(authorUserId)) {
      authorName = nameCache.get(authorUserId);
    } else {
      authorName = await resolveContributorDisplayName(authorUserId);
      if (nameCache) nameCache.set(authorUserId, authorName);
    }
  }
  if (!authorName) {
    authorName = personDisplayNameService.normalizeActorDisplayLabel(
      String(row.authorName || '').trim()
    );
  }
  return {
    ...row,
    authorName: authorName || '—'
  };
}

async function enrichEntryAuthorFieldsList(rows) {
  const cache = new Map();
  const list = Array.isArray(rows) ? rows : [];
  return Promise.all(list.map((row) => enrichEntryAuthorFields(row, cache)));
}

async function listContributorPickerUsers(reqUser, rawQuery = {}) {
  const q = String(rawQuery.q || '').trim();
  const qLower = q.toLowerCase();
  const page = Math.max(1, Number.parseInt(String(rawQuery.page || '1'), 10) || 1);
  const limit = Math.min(50, Math.max(1, Number.parseInt(String(rawQuery.limit || '20'), 10) || 20));
  const forceShowAll = !q || q === SEARCH_DEFAULT_KEYWORD || q === '**';

  if (q.length > 0 && q.length < 2 && !forceShowAll) {
    return {
      results: [],
      pagination: {
        currentPage: 1,
        totalPages: 1,
        totalItems: 0,
        limit
      }
    };
  }

  const nameCache = new Map();

  if (forceShowAll) {
    const built = await buildDataServiceQuery({
      page,
      limit,
      q: SEARCH_DEFAULT_KEYWORD
    }, CONTRIBUTOR_USER_QUERY_OPTIONS);
    const paged = await dataService.fetchDataPaged('users', built, reqUser);
    const rows = Array.isArray(paged?.rows) ? paged.rows : [];
    const results = (await Promise.all(rows.map((row) => toContributorPickerRow(row, nameCache))))
      .filter(Boolean);
    return {
      results,
      pagination: paged?.pagination || {
        currentPage: page,
        totalPages: 1,
        totalItems: results.length,
        limit
      }
    };
  }

  const built = await buildDataServiceQuery({
    page: 1,
    limit: MAX_SEARCH_POOL,
    q
  }, CONTRIBUTOR_USER_QUERY_OPTIONS);
  const paged = await dataService.fetchDataPaged('users', built, reqUser);
  const rows = Array.isArray(paged?.rows) ? paged.rows : [];
  const enriched = (await Promise.all(rows.map((row) => toContributorPickerRow(row, nameCache))))
    .filter(Boolean);
  let filtered = enriched.filter((row) => contributorMatchesQuery(row, qLower));

  if (filtered.length < limit && qLower.length >= 2) {
    const broadBuilt = await buildDataServiceQuery({
      page: 1,
      limit: MAX_SEARCH_POOL,
      q: SEARCH_DEFAULT_KEYWORD
    }, CONTRIBUTOR_USER_QUERY_OPTIONS);
    const broadPaged = await dataService.fetchDataPaged('users', broadBuilt, reqUser);
    const broadRows = Array.isArray(broadPaged?.rows) ? broadPaged.rows : [];
    const broadEnriched = (await Promise.all(broadRows.map((row) => toContributorPickerRow(row, nameCache))))
      .filter(Boolean);
    const seen = new Set(filtered.map((row) => row.id));
    broadEnriched.forEach((row) => {
      if (seen.has(row.id)) return;
      if (!contributorMatchesQuery(row, qLower)) return;
      seen.add(row.id);
      filtered.push(row);
    });
  }

  const totalItems = filtered.length;
  const start = (page - 1) * limit;
  const results = filtered.slice(start, start + limit);
  const totalPages = Math.max(1, Math.ceil(totalItems / limit) || 1);

  return {
    results,
    pagination: {
      currentPage: page,
      totalPages,
      totalItems,
      limit
    }
  };
}

module.exports = {
  resolveContributorDisplayName,
  enrichEntryAuthorFields,
  enrichEntryAuthorFieldsList,
  listContributorPickerUsers,
  contributorMatchesQuery,
  toContributorPickerRow
};