'use strict';

const schoolDataService = require('./schoolDataService');
const { resolveOperationAdminAccess } = require('./schoolAdminAccessService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual } = requireCoreModule('MVC/utils/idAdapter');
const accessService = requireCoreModule('MVC/services/security');
const { OPERATIONS } = require('../../../config/accessConstants');

async function getListAccessContext(req, sectionId) {
  const evaluation = await accessService.evaluateAccess({
    user: req.user, sectionId, operationId: OPERATIONS.READ_ALL, ipAddress: req.ip
  });
  if (!evaluation.allowed) {
    const error = new Error(evaluation.reason || 'Access denied.');
    error.statusCode = 403;
    throw error;
  }
  const { adminFamily, scopeMode } = await resolveOperationAdminAccess(evaluation);
  return { scopeId: adminFamily ? 'SCP_ORG' : scopeMode || evaluation.scopeId };
}

function assertOrgRow(row, orgId) {
  if (!row || !idsEqual(row.orgId, orgId)) {
    throw new Error('<b>Security Violation</b><br>Unauthorized organization access.');
  }
}

function assertOptionsNotRemoved(previous, next, usedIds, label) {
  const nextIdSet = new Set((Array.isArray(next) ? next : []).map((row) => String(row?.id || '').trim()).filter(Boolean));
  (Array.isArray(previous) ? previous : []).forEach((row) => {
    const id = String(row?.id || '').trim();
    if (!id || !usedIds.has(id)) return;
    if (!nextIdSet.has(id)) {
      throw new Error(`${label} "${row.name || id}" cannot be removed because inventory records exist.`);
    }
  });
}

async function listInventoryForOrg(orgId, reqUser, accessContext = {}) {
  const rows = await schoolDataService.fetchAllData(
    'swagInventory',
    {},
    reqUser,
    accessContext
  );
  return (Array.isArray(rows) ? rows : []).filter((row) => idsEqual(row.orgId, orgId));
}

async function getOptionUsageForSwag(swagId, orgId, reqUser) {
  const transactions = await listInventoryForOrg(orgId, reqUser);
  const sizeIds = new Set();
  const colorIds = new Set();
  transactions
    .filter((row) => String(row.swagId) === String(swagId))
    .forEach((row) => {
      if (row.sizeId) sizeIds.add(String(row.sizeId));
      if (row.colorId) colorIds.add(String(row.colorId));
    });
  return { sizeIds, colorIds };
}

async function listOrgSwag(orgId, reqUser, accessContext = {}) {
  const rows = await schoolDataService.fetchAllData(
    'swag',
    {},
    reqUser,
    accessContext
  );
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => idsEqual(row.orgId, orgId))
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' }));
}

async function getSwagById(id, orgId, reqUser) {
  const row = await schoolDataService.getDataById('swag', id, reqUser);
  assertOrgRow(row, orgId);
  return row;
}

async function createSwag(orgId, payload, reqUser) {
  const userId = String(reqUser?.id || 'SYSTEM');
  return schoolDataService.addData('swag', {
    ...payload,
    orgId,
    audit: { createUser: userId, lastUpdateUser: userId }
  }, reqUser);
}

async function updateSwag(id, orgId, payload, reqUser) {
  const existing = await getSwagById(id, orgId, reqUser);
  const { sizeIds, colorIds } = await getOptionUsageForSwag(id, orgId, reqUser);
  assertOptionsNotRemoved(existing.sizes, payload.sizes, sizeIds, 'Size');
  assertOptionsNotRemoved(existing.colors, payload.colors, colorIds, 'Color');
  const userId = String(reqUser?.id || 'SYSTEM');
  return schoolDataService.updateData('swag', id, {
    ...payload,
    orgId: existing.orgId,
    audit: { ...existing.audit, lastUpdateUser: userId }
  }, reqUser);
}

async function deleteSwag(id, orgId, reqUser) {
  const existing = await getSwagById(id, orgId, reqUser);
  const transactions = await listInventoryForOrg(orgId, reqUser);
  if (transactions.some((row) => String(row.swagId) === String(existing.id))) {
    throw new Error('This swag item cannot be deleted because inventory transactions exist.');
  }
  await schoolDataService.deleteData('swag', id, reqUser);
}

function parseFormPayload(body = {}) {
  let images = [];
  let sizes = [];
  let colors = [];
  try {
    if (body.imagesJson) images = JSON.parse(String(body.imagesJson));
  } catch (_) { images = []; }
  try {
    if (body.sizesJson) sizes = JSON.parse(String(body.sizesJson));
  } catch (_) { sizes = []; }
  try {
    if (body.colorsJson) colors = JSON.parse(String(body.colorsJson));
  } catch (_) { colors = []; }
  const availableRaw = String(body.available || '').trim().toLowerCase();
  const available = ['1', 'true', 'yes', 'on'].includes(availableRaw);
  return {
    name: String(body.name || '').trim(),
    description: String(body.description || '').trim(),
    comments: String(body.comments || '').trim(),
    available,
    images: Array.isArray(images) ? images : [],
    sizes: Array.isArray(sizes) ? sizes : [],
    colors: Array.isArray(colors) ? colors : []
  };
}

module.exports = {
  getListAccessContext,
  listOrgSwag,
  getSwagById,
  createSwag,
  updateSwag,
  deleteSwag,
  getOptionUsageForSwag,
  listInventoryForOrg,
  parseFormPayload,
  assertOptionsNotRemoved
};
