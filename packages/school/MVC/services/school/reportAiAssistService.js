'use strict';

const reportTemplateAiBindingService = require('./reportTemplateAiBindingService');
const schoolAiServiceDefinitionDataService = require('./schoolAiServiceDefinitionDataService');
const reportAiAssistUsageAccessService = require('./reportAiAssistUsageAccessService');

async function loadDefinitionsForBindings(bindings = [], reqUser) {
  const byKey = new Map();
  await Promise.all(bindings.map(async (row) => {
    const key = String(row?.serviceKey || '').trim();
    if (!key || byKey.has(key)) return;
    try {
      const definition = await schoolAiServiceDefinitionDataService.getByServiceKeyForReportAssist(key, reqUser);
      byKey.set(key, definition || {});
    } catch (_) {
      byKey.set(key, {});
    }
  }));
  return byKey;
}

async function buildReportAiAssistCatalog(template = {}, {
  context = 'instance',
  mergedData = {},
  prefillSnapshot = {},
  reqUser,
  accessContext = {}
} = {}) {
  const analysis = reportTemplateAiBindingService.analyzeAiAssistContexts(template);
  if (context === 'matrix' && !analysis.matrixAllowed) {
    return {
      catalog: [],
      analysis,
      canRun: false,
      matrixAllowed: false,
      matrixBlockedReason: analysis.matrixBlockedReason || ''
    };
  }
  if (context === 'instance' && !analysis.instanceAllowed) {
    return {
      catalog: [],
      analysis,
      canRun: false,
      matrixAllowed: analysis.matrixAllowed,
      matrixBlockedReason: analysis.matrixBlockedReason || ''
    };
  }
  const bindings = context === 'matrix'
    ? analysis.bindings
    : analysis.bindings;
  const definitionsByKey = await loadDefinitionsForBindings(bindings, reqUser);
  const prefill = prefillSnapshot && typeof prefillSnapshot === 'object' ? prefillSnapshot : {};
  const merged = mergedData && typeof mergedData === 'object' ? mergedData : {};
  const catalog = [];
  bindings.forEach((bindingRow) => {
    const definition = definitionsByKey.get(bindingRow.serviceKey) || {};
    const resolvedInputs = reportTemplateAiBindingService.resolveInputsForService(
      bindingRow,
      definition,
      merged,
      prefill
    );
    const entry = reportTemplateAiBindingService.buildCatalogEntryFromBinding(
      bindingRow,
      definition,
      null,
      resolvedInputs
    );
    if (entry) catalog.push(entry);
  });

  const usage = await reportAiAssistUsageAccessService.enrichReportAiAssistCatalogWithUsageAccess(catalog, {
    reqUser,
    accessContext
  });

  return {
    catalog: usage.catalog,
    analysis,
    canRun: usage.canRunAny,
    showPanel: usage.showPanel,
    canRunAny: usage.canRunAny,
    matrixAllowed: analysis.matrixAllowed,
    matrixBlockedReason: analysis.matrixBlockedReason || ''
  };
}

module.exports = {
  buildReportAiAssistCatalog,
  loadDefinitionsForBindings
};