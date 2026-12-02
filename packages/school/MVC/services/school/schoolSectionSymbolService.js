'use strict';

const { requireCoreModule } = require('./schoolCoreModuleResolver');

const SECTION_SYMBOL_DEFAULTS = Object.freeze({
  SCHOOL_WORD_OF_DAY: { type: 'class', value: 'bi bi-book-half' },
  SCHOOL_WISDOM_OF_THE_DAY: { type: 'class', value: 'bi bi-quote' }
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

module.exports = {
  SECTION_SYMBOL_DEFAULTS,
  resolveForSectionName,
  resolveWordOfDaySectionSymbol,
  resolveWisdomOfDaySectionSymbol
};