'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');
const { toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { getActiveOrgIdOrThrow } = require('./schoolAiAssistCommon');
const schoolAiUsageLimitService = require('./schoolAiUsageLimitService');

function mapUsageAccessFromGate(gate = {}) {
  return {
    hasAssignedLimit: Boolean(gate.hasAssignedLimit),
    allowed: Boolean(gate.allowed),
    superAdminBypass: Boolean(gate.superAdminBypass),
    message: String(gate.message || '').trim(),
    serviceAssignmentConfigured: gate.serviceAssignmentConfigured !== false,
    serviceAssignmentMessage: String(gate.serviceAssignmentMessage || '').trim()
  };
}

function isCatalogEntryVisible(usageAccess = {}) {
  return Boolean(
    usageAccess.hasAssignedLimit
    || usageAccess.allowed
    || usageAccess.superAdminBypass
  );
}

function canRunCatalogEntry(usageAccess = {}) {
  const assignmentOk = usageAccess.serviceAssignmentConfigured !== false;
  return Boolean(usageAccess.allowed && assignmentOk);
}

async function enrichReportAiAssistCatalogWithUsageAccess(catalog = [], {
  reqUser,
  accessContext = {}
} = {}) {
  const list = Array.isArray(catalog) ? catalog : [];
  if (!list.length || !reqUser) {
    return { catalog: [], showPanel: false, canRunAny: false };
  }

  let orgId;
  try {
    orgId = getActiveOrgIdOrThrow(reqUser);
  } catch (_) {
    return { catalog: [], showPanel: false, canRunAny: false };
  }
  const userId = toPublicId(reqUser?.id || reqUser?.personId);

  const enriched = [];
  for (const entry of list) {
    const serviceKey = String(entry?.serviceKey || '').trim();
    if (!serviceKey) continue;
    // eslint-disable-next-line no-await-in-loop
    const gate = await schoolAiUsageLimitService.evaluateServiceAccess({
      orgId,
      userId,
      serviceKey,
      requestingUser: reqUser,
      accessContext
    });
    const usageAccess = mapUsageAccessFromGate(gate);
    const row = {
      ...entry,
      usageAccess,
      canRunService: canRunCatalogEntry(usageAccess)
    };
    if (isCatalogEntryVisible(usageAccess)) {
      enriched.push(row);
    }
  }

  const canRunAny = enriched.some((row) => row.canRunService === true);
  return {
    catalog: enriched,
    showPanel: enriched.length > 0,
    canRunAny
  };
}

module.exports = {
  mapUsageAccessFromGate,
  isCatalogEntryVisible,
  canRunCatalogEntry,
  enrichReportAiAssistCatalogWithUsageAccess
};