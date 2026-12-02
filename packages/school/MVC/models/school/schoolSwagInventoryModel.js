'use strict';

const { requireCoreModule, resolveCoreRoot } = require('../../services/school/schoolCoreModuleResolver');
const fs = require('fs').promises;
const fsSync = require('fs');
const path = require('path');
const { queueWrite } = requireCoreModule('MVC/models/fileQueue');
const schoolCatalogEntityIdService = require('../../services/school/schoolCatalogEntityIdService');
const { resolveJsonEntityCreateId } = require('../../services/school/schoolJsonEntityCreateIdService');
const {
  cleanString,
  cleanId,
  cleanInt,
  buildAudit
} = require('./libraryEntityCommon');

const dataPath = path.join(resolveCoreRoot(), 'data/school/schoolSwagInventory.json');

const DIRECTIONS = new Set(['in', 'out']);

function normalizeDirection(value) {
  const token = cleanString(value, { max: 10, allowEmpty: true }).toLowerCase();
  return DIRECTIONS.has(token) ? token : 'in';
}

function normalizeDateOnly(value) {
  const raw = cleanString(value, { max: 40, allowEmpty: true });
  if (!raw) return new Date().toISOString().slice(0, 10);
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : raw.slice(0, 10);
}

function normalizeStoredTransaction(row = {}) {
  const now = new Date().toISOString();
  return {
    id: cleanId(row.id, { max: 80, allowEmpty: false }),
    orgId: cleanId(row.orgId, { max: 64, allowEmpty: false }),
    swagId: cleanId(row.swagId, { max: 80, allowEmpty: false }),
    swagName: cleanString(row.swagName, { max: 200, allowEmpty: true }),
    sizeId: cleanId(row.sizeId, { max: 80, allowEmpty: false }),
    sizeName: cleanString(row.sizeName, { max: 80, allowEmpty: true }),
    colorId: cleanId(row.colorId, { max: 80, allowEmpty: false }),
    colorName: cleanString(row.colorName, { max: 80, allowEmpty: true }),
    direction: normalizeDirection(row.direction),
    quantity: cleanInt(row.quantity, { min: 1, max: 99999, fallback: 1 }),
    transactionDate: normalizeDateOnly(row.transactionDate),
    notes: cleanString(row.notes, { max: 4000, allowEmpty: true }),
    audit: {
      createUser: cleanString(row?.audit?.createUser, { max: 80, allowEmpty: true }) || 'SYSTEM',
      createDateTime: cleanString(row?.audit?.createDateTime, { max: 40, allowEmpty: true }) || now,
      lastUpdateUser: cleanString(row?.audit?.lastUpdateUser, { max: 80, allowEmpty: true }) || 'SYSTEM',
      lastUpdateDateTime: cleanString(row?.audit?.lastUpdateDateTime, { max: 40, allowEmpty: true }) || now
    }
  };
}

function sanitizeInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Invalid swag inventory payload.');
  }
  const orgId = cleanId(input.orgId, { max: 64, allowEmpty: false });
  const swagId = cleanId(input.swagId, { max: 80, allowEmpty: false });
  const sizeId = cleanId(input.sizeId, { max: 80, allowEmpty: false });
  const colorId = cleanId(input.colorId, { max: 80, allowEmpty: false });
  if (!orgId || !swagId || !sizeId || !colorId) {
    throw new Error('Swag, size, and color are required.');
  }
  return {
    orgId,
    swagId,
    swagName: cleanString(input.swagName, { max: 200, allowEmpty: true }),
    sizeId,
    sizeName: cleanString(input.sizeName, { max: 80, allowEmpty: true }),
    colorId,
    colorName: cleanString(input.colorName, { max: 80, allowEmpty: true }),
    direction: normalizeDirection(input.direction),
    quantity: cleanInt(input.quantity, { min: 1, max: 99999, fallback: 1 }),
    transactionDate: normalizeDateOnly(input.transactionDate),
    notes: cleanString(input.notes, { max: 4000, allowEmpty: true })
  };
}

async function ensureDataFile() {
  fsSync.mkdirSync(path.dirname(dataPath), { recursive: true });
  if (!fsSync.existsSync(dataPath)) fsSync.writeFileSync(dataPath, '[]');
}

async function getAllSwagInventoryTransactions() {
  await ensureDataFile();
  const content = await fs.readFile(dataPath, 'utf8');
  let parsed = [];
  try {
    parsed = JSON.parse(String(content || '[]').replace(/^\uFEFF/, '') || '[]');
  } catch (_) {
    parsed = [];
  }
  return Array.isArray(parsed) ? parsed.map(normalizeStoredTransaction) : [];
}

async function getSwagInventoryById(id) {
  const rows = await getAllSwagInventoryTransactions();
  return rows.find((row) => String(row.id) === String(id)) || null;
}

async function addSwagInventoryTransaction(payload) {
  return queueWrite(async () => {
    const rows = await getAllSwagInventoryTransactions();
    const sanitized = sanitizeInput(payload);
    const existingIds = rows.map((row) => String(row.id || '')).filter(Boolean);
    const userId = String(payload?.audit?.createUser || 'SYSTEM');
    const created = {
      id: await resolveJsonEntityCreateId({
        requestedId: payload?.id,
        existingIds,
        allocate: (opts) => schoolCatalogEntityIdService.allocateUniqueSwagInventoryId(opts)
      }),
      ...sanitized,
      audit: buildAudit(payload?.audit, userId)
    };
    rows.push(created);
    await fs.writeFile(dataPath, JSON.stringify(rows, null, 2));
    return created;
  });
}

module.exports = {
  getAllSwagInventoryTransactions,
  getSwagInventoryById,
  addSwagInventoryTransaction,
  normalizeStoredTransaction,
  sanitizeInput,
  normalizeDirection
};