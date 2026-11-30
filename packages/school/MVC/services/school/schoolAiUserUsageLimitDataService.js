'use strict';

const schoolDataService = require('./schoolDataService');
const schoolRepositories = require('../../repositories/school');
const schoolIdentityLookupService = require('./schoolIdentityLookupService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { applyGenericFilter } = requireCoreModule('MVC/utils/queryEngine');
const { toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { SCOPE_MODES } = require('./schoolDataScopeBuilder');
const {
  getActiveOrgIdOrThrow,
  idsEqual,
  normalizePagination,
  cleanString,
  assertOrgRow
} = require('./schoolAiAssistCommon');
const { getAiServiceByKey } = require('../../config/schoolAiServiceRegistry');
const { USAGE_PERIOD_TYPES } = require('./schoolAiModelUtils');

const ENTITY = 'schoolAiUserUsageLimits';

function normalizePeriodType(value) {
  const token = cleanString(value, { max: 20, allowEmpty: true }).toLowerCase() || 'monthly';
  return USAGE_PERIOD_TYPES.includes(token) ? token : 'monthly';
}

function normalizeAppliesToForLine(appliesTo) {
  const token = cleanString(appliesTo, { max: 120, allowEmpty: true }) || 'all_services';
  if (token === 'all_services') return 'all_services';
  if (!getAiServiceByKey(token)) throw new Error(`Unknown AI service key: ${token}`);
  return token;
}

function parseLimitLinePayload(line = {}, { defaultPeriodType = 'monthly' } = {}) {
  const appliesTo = normalizeAppliesToForLine(line.appliesTo);
  const periodType = normalizePeriodType(line.periodType || defaultPeriodType);
  const maxTotalTokens = Math.max(0, Number.parseInt(String(line.maxTotalTokens ?? 0), 10) || 0);
  const maxRequestCount = Math.max(0, Number.parseInt(String(line.maxRequestCount ?? 0), 10) || 0);
  const isActive = line.isActive !== false && String(line.isActive) !== 'false';
  if (!maxTotalTokens && !maxRequestCount) {
    const label = appliesTo === 'all_services' ? 'All services' : appliesTo;
    throw new Error(`Set at least one cap (tokens or requests) for ${label} (${periodType}).`);
  }
  return { appliesTo, periodType, maxTotalTokens, maxRequestCount, isActive };
}

function normalizeBatchLines(lines = [], { defaultPeriodType = 'monthly' } = {}) {
  const list = Array.isArray(lines) ? lines : [];
  const parsed = list.map((row, index) => {
    try {
      return parseLimitLinePayload(row, { defaultPeriodType });
    } catch (err) {
      throw new Error(`Service line ${index + 1}: ${err.message}`);
    }
  });
  if (!parsed.length) throw new Error('Add at least one service limit.');
  const byPeriod = new Map();
  parsed.forEach((row) => {
    const period = row.periodType;
    if (!byPeriod.has(period)) byPeriod.set(period, []);
    byPeriod.get(period).push(row);
  });
  const result = [];
  byPeriod.forEach((periodLines) => {
    const hasAll = periodLines.some((row) => row.appliesTo === 'all_services');
    if (hasAll) {
      const allRows = periodLines.filter((row) => row.appliesTo === 'all_services');
      result.push(allRows[allRows.length - 1]);
      return;
    }
    const byKey = new Map();
    periodLines.forEach((row) => byKey.set(row.appliesTo, row));
    byKey.forEach((row) => result.push(row));
  });
  return result;
}

function parseLimitsJson(raw) {
  if (Array.isArray(raw)) return raw;
  const text = String(raw || '').trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    throw new Error('Invalid service limits payload.');
  }
}

const schoolAiUserUsageLimitDataService = {
  async listLimits(requestingUser, query = {}, accessContext = {}) {
    const orgId = getActiveOrgIdOrThrow(requestingUser);
    const { page, limit } = normalizePagination(query);
    let rows = await schoolDataService.fetchAllData(ENTITY, { orgId__eq: orgId }, requestingUser, accessContext);
    rows = applyGenericFilter(rows, query, {
      defaultSearchFields: ['id', 'userId', 'periodType', 'appliesTo', 'notes']
    });
    const start = (page - 1) * limit;
    const data = rows.slice(start, start + limit);
    const nameMap = await schoolIdentityLookupService.mapUserDisplayNames(
      requestingUser,
      data.map((row) => row.userId)
    );
    const enriched = data.map((row) => {
      const userId = String(row.userId || '').trim();
      return {
        ...row,
        userDisplayName: nameMap.get(userId) || userId
      };
    });
    return {
      rows: enriched,
      pagination: {
        currentPage: page,
        totalPages: Math.max(1, Math.ceil(rows.length / limit)),
        totalItems: rows.length,
        limit,
        startItem: rows.length ? start + 1 : 0,
        endItem: Math.min(start + limit, rows.length)
      }
    };
  },

  buildLimitBody(payload, requestingUser) {
    const orgId = getActiveOrgIdOrThrow(requestingUser);
    return {
      orgId,
      userId: cleanString(payload?.userId, { max: 120, allowEmpty: false }),
      periodType: cleanString(payload?.periodType, { max: 20, allowEmpty: true }) || 'monthly',
      appliesTo: cleanString(payload?.appliesTo, { max: 120, allowEmpty: true }) || 'all_services',
      maxTotalTokens: Number.parseInt(String(payload?.maxTotalTokens ?? 0), 10) || 0,
      maxRequestCount: Number.parseInt(String(payload?.maxRequestCount ?? 0), 10) || 0,
      isActive: payload?.isActive !== false && String(payload?.isActive) !== 'false',
      notes: cleanString(payload?.notes, { max: 4000, allowEmpty: true }) || '',
      lastUpdateUser: String(requestingUser?.id || 'SYSTEM')
    };
  },

  async getLimitById(id, requestingUser, accessContext = {}) {
    const orgId = getActiveOrgIdOrThrow(requestingUser);
    const row = await schoolDataService.getDataById(ENTITY, id, requestingUser, accessContext);
    if (!row || !idsEqual(row.orgId, orgId)) return null;
    return row;
  },

  async createLimit(payload, requestingUser, accessContext = {}) {
    const body = this.buildLimitBody(payload, requestingUser);
    return schoolDataService.addData(ENTITY, body, requestingUser, { accessContext });
  },

  async updateLimit(id, payload, requestingUser, accessContext = {}) {
    const orgId = getActiveOrgIdOrThrow(requestingUser);
    const existing = await schoolDataService.getDataById(ENTITY, id, requestingUser, accessContext);
    if (!existing) throw new Error('Usage limit not found.');
    assertOrgRow(existing, orgId);
    const body = this.buildLimitBody(payload, requestingUser);
    return schoolDataService.updateData(ENTITY, id, body, requestingUser, { accessContext });
  },

  async deleteLimit(id, requestingUser, accessContext = {}) {
    const orgId = getActiveOrgIdOrThrow(requestingUser);
    const row = await schoolDataService.getDataById(ENTITY, id, requestingUser, accessContext);
    if (!row) throw new Error('Usage limit not found.');
    assertOrgRow(row, orgId);
    return schoolDataService.deleteData(ENTITY, id, requestingUser, { accessContext });
  },

  async listLimitsForUser(userId, requestingUser, accessContext = {}) {
    const orgId = getActiveOrgIdOrThrow(requestingUser);
    const userToken = cleanString(userId, { max: 120, allowEmpty: false });
    if (!userToken) return [];
    const rows = await schoolDataService.fetchAllData(ENTITY, { orgId__eq: orgId }, requestingUser, accessContext);
    return (Array.isArray(rows) ? rows : []).filter((row) => idsEqual(row?.userId, userToken));
  },

  async saveUserLimitsBatch({
    userId,
    periodType = '',
    notes = '',
    lines = [],
    replaceAllUserLimits = false
  }, requestingUser, accessContext = {}) {
    const orgId = getActiveOrgIdOrThrow(requestingUser);
    const userToken = cleanString(userId, { max: 120, allowEmpty: false });
    if (!userToken) throw new Error('User is required.');
    const defaultPeriodType = normalizePeriodType(periodType);
    const normalizedLines = normalizeBatchLines(lines, { defaultPeriodType });
    const notesText = cleanString(notes, { max: 4000, allowEmpty: true }) || '';

    const existingUserRows = await this.listLimitsForUser(userToken, requestingUser, accessContext);

    if (replaceAllUserLimits) {
      const keepKeys = new Set(normalizedLines.map((row) => `${row.periodType}\0${row.appliesTo}`));
      for (const row of existingUserRows) {
        const key = `${String(row.periodType || '')}\0${String(row.appliesTo || '')}`;
        if (!keepKeys.has(key) && row.id) {
          // eslint-disable-next-line no-await-in-loop
          await this.deleteLimit(row.id, requestingUser, accessContext);
        }
      }
    } else {
      const periodsTouched = [...new Set(normalizedLines.map((row) => row.periodType))];
      for (const period of periodsTouched) {
        const periodLines = normalizedLines.filter((row) => row.periodType === period);
        const keepApplies = new Set(periodLines.map((row) => row.appliesTo));
        const existingForPeriod = existingUserRows.filter((row) => String(row.periodType) === period);
        for (const row of existingForPeriod) {
          const applies = String(row.appliesTo || '');
          if (!keepApplies.has(applies) && row.id) {
            // eslint-disable-next-line no-await-in-loop
            await this.deleteLimit(row.id, requestingUser, accessContext);
          }
        }
      }
    }

    const saved = [];
    for (const line of normalizedLines) {
      const payload = {
        userId: userToken,
        periodType: line.periodType,
        appliesTo: line.appliesTo,
        maxTotalTokens: line.maxTotalTokens,
        maxRequestCount: line.maxRequestCount,
        isActive: line.isActive,
        notes: notesText
      };
      const existing = existingUserRows.find((row) => (
        String(row.periodType) === line.periodType
        && String(row.appliesTo) === line.appliesTo
      ));
      // eslint-disable-next-line no-await-in-loop
      const row = existing?.id
        ? await this.updateLimit(existing.id, payload, requestingUser, accessContext)
        : await this.createLimit(payload, requestingUser, accessContext);
      if (row) saved.push(row);
    }
    return { userId: userToken, rows: saved };
  },

  async listActiveLimitsForUser(orgId, userId, requestingUser, accessContext = {}) {
    const orgToken = toPublicId(orgId);
    const userToken = toPublicId(userId);
    if (!orgToken || !userToken) return [];

    // Org-wide fetch + in-memory user match so teachers can read their own limit row
    // without School AI admin data scope (USER scope would return zero rows).
    const orgScope = {
      denyAll: false,
      canViewAll: false,
      activeOrgId: orgToken,
      allowSystemFallback: false,
      scopeName: 'ORGANIZATION',
      scopeMode: SCOPE_MODES.ORG_WIDE,
      userId: userToken,
      personId: toPublicId(requestingUser?.personId) || null,
      ownerScoped: false
    };
    const rows = await schoolRepositories.schoolAiUserUsageLimits.list({
      query: { orgId__eq: orgToken, page: 1, limit: 200 },
      scope: orgScope
    });
    return (Array.isArray(rows) ? rows : []).filter((row) => (
      idsEqual(row?.orgId, orgToken)
      && idsEqual(row?.userId, userToken)
      && row?.isActive !== false
    ));
  }
};

module.exports = {
  ...schoolAiUserUsageLimitDataService,
  parseLimitLinePayload,
  normalizeBatchLines,
  parseLimitsJson,
  normalizePeriodType
};