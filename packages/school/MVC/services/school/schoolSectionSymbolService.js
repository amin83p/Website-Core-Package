'use strict';

const { requireCoreModule } = require('./schoolCoreModuleResolver');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const SEARCH_WAIT_SYMBOL_TAGS = Object.freeze(['search', 'searching', 'lookingfor']);

const SECTION_SYMBOL_DEFAULTS = Object.freeze({
  SCHOOL_CONTRIBUTION: { type: 'class', value: 'bi bi-easel' },
  SCHOOL_WORD_OF_DAY: { type: 'class', value: 'bi bi-book-half' },
  SCHOOL_WISDOM_OF_THE_DAY: { type: 'class', value: 'bi bi-quote' },
  SCHOOL_PAY_IT_FORWARD: { type: 'class', value: 'bi bi-heart' }
});

function normalizeSectionSymbolRow(row) {
  if (!row || typeof row !== 'object') return null;
  const type = String(row.type || '').trim().toLowerCase();
  const value = String(row.value || '').trim();
  if (!type || !value) return null;
  return { type, value };
}

async function resolveForSectionName(sectionName) {
  const searchKey = String(sectionName || '').trim().toUpperCase();
  if (!searchKey) return null;
  const fallback = SECTION_SYMBOL_DEFAULTS[searchKey] || { type: 'class', value: 'bi bi-grid-fill' };

  try {
    const symbolRepository = requireCoreModule('MVC/repositories/symbolRepository');
    const symbols = await symbolRepository.list({
      query: {},
      scope: { canViewAll: true }
    });
    const candidates = (Array.isArray(symbols) ? symbols : []).filter((symbol) => {
      const symName = String(symbol?.name || '').trim().toUpperCase();
      const tagMatch = Array.isArray(symbol?.tags) && symbol.tags.some(
        (tag) => String(tag || '').trim().toUpperCase() === searchKey
      );
      return symName === searchKey || tagMatch;
    });
    if (!candidates.length) return { ...fallback };

    const systemMatch = candidates.find(
      (symbol) => String(symbol?.orgId || '').trim().toUpperCase() === 'SYSTEM'
    );
    const picked = normalizeSectionSymbolRow(systemMatch || candidates[0]);
    return picked || { ...fallback };
  } catch (_err) {
    return { ...fallback };
  }
}

function resolveWordOfDaySectionSymbol() {
  return resolveForSectionName('SCHOOL_WORD_OF_DAY');
}

function resolveWisdomOfDaySectionSymbol() {
  return resolveForSectionName('SCHOOL_WISDOM_OF_THE_DAY');
}

function isGlobalSymbolOrg(orgId) {
  const value = String(orgId || '').trim().toUpperCase();
  return !value || value === 'SYSTEM' || value === 'GLOBAL';
}

function symbolMatchesSearchWait(symbol) {
  if (!symbol || typeof symbol !== 'object') return false;
  const name = String(symbol.name || '').trim().toLowerCase();
  if (name === 'search') return true;
  const tags = Array.isArray(symbol.tags)
    ? symbol.tags.map((tag) => String(tag || '').trim().toLowerCase())
    : [];
  return SEARCH_WAIT_SYMBOL_TAGS.some((tag) => tags.includes(tag));
}

async function resolveSearchWaitSymbol(reqUser) {
  try {
    const symbolRepository = requireCoreModule('MVC/repositories/symbolRepository');
    const activeOrgId = toPublicId(reqUser?.activeOrgId);
    const symbols = await symbolRepository.list({
      query: {},
      scope: {
        canViewAll: false,
        includeGlobal: true,
        orgId: activeOrgId
      }
    });
    const candidates = (Array.isArray(symbols) ? symbols : []).filter(symbolMatchesSearchWait);
    if (!candidates.length) return null;

    const orgMatch = activeOrgId
      ? candidates.find((symbol) => idsEqual(symbol?.orgId, activeOrgId))
      : null;
    const globalMatch = candidates.find((symbol) => isGlobalSymbolOrg(symbol?.orgId));
    const picked = normalizeSectionSymbolRow(orgMatch || globalMatch || candidates[0]);
    return picked || null;
  } catch (_err) {
    return null;
  }
}

module.exports = {
  SECTION_SYMBOL_DEFAULTS,
  SEARCH_WAIT_SYMBOL_TAGS,
  resolveForSectionName,
  resolveWordOfDaySectionSymbol,
  resolveWisdomOfDaySectionSymbol,
  symbolMatchesSearchWait,
  resolveSearchWaitSymbol
};