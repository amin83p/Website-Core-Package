'use strict';

const schoolSwagService = require('./schoolSwagService');
const schoolDataService = require('./schoolDataService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual } = requireCoreModule('MVC/utils/idAdapter');

function findSwagOption(swag, optionId, listKey) {
  const list = Array.isArray(swag?.[listKey]) ? swag[listKey] : [];
  return list.find((row) => String(row.id) === String(optionId)) || null;
}

async function listTransactions(orgId, reqUser, accessContext) {
  const rows = await schoolSwagService.listInventoryForOrg(orgId, reqUser, accessContext);
  return rows.sort((a, b) => {
    const dateCmp = String(b.transactionDate || '').localeCompare(String(a.transactionDate || ''));
    if (dateCmp !== 0) return dateCmp;
    return String(b.audit?.createDateTime || '').localeCompare(String(a.audit?.createDateTime || ''));
  });
}

async function createTransaction(orgId, body, reqUser) {
  const swagId = String(body?.swagId || '').trim();
  const sizeId = String(body?.sizeId || '').trim();
  const colorId = String(body?.colorId || '').trim();
  if (!swagId || !sizeId || !colorId) {
    throw new Error('Swag, size, and color are required.');
  }
  const swag = await schoolSwagService.getSwagById(swagId, orgId, reqUser);
  const size = findSwagOption(swag, sizeId, 'sizes');
  const color = findSwagOption(swag, colorId, 'colors');
  if (!size) throw new Error('Selected size is not valid for this swag item.');
  if (!color) throw new Error('Selected color is not valid for this swag item.');
  const quantity = Number(body?.quantity);
  if (!Number.isFinite(quantity) || quantity < 1) {
    throw new Error('Quantity must be at least 1.');
  }
  const userId = String(reqUser?.id || 'SYSTEM');
  return schoolDataService.addData('swagInventory', {
    orgId,
    swagId,
    swagName: swag.name,
    sizeId,
    sizeName: size.name,
    colorId,
    colorName: color.name,
    direction: String(body?.direction || 'in').trim().toLowerCase() === 'out' ? 'out' : 'in',
    quantity: Math.round(quantity),
    transactionDate: String(body?.transactionDate || '').trim(),
    notes: String(body?.notes || '').trim(),
    audit: { createUser: userId, lastUpdateUser: userId }
  }, reqUser);
}

async function listSwagPickerOptions(orgId, reqUser) {
  const rows = await schoolSwagService.listOrgSwag(orgId, reqUser);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    available: row.available !== false,
    sizes: row.sizes || [],
    colors: row.colors || []
  }));
}

module.exports = {
  listTransactions,
  createTransaction,
  listSwagPickerOptions
};
