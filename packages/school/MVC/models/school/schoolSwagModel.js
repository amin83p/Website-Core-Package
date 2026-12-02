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
  cleanBoolean,
  buildAudit
} = require('./libraryEntityCommon');
const { candidateSwagOptionId } = require('../../services/school/schoolCatalogIdGenerators');

const dataPath = path.join(resolveCoreRoot(), 'data/school/schoolSwag.json');

function normalizeOptionRows(rows, prefix) {
  const list = Array.isArray(rows) ? rows : [];
  const out = [];
  const seenNames = new Set();
  list.forEach((row) => {
    const name = cleanString(row?.name, { max: 80, allowEmpty: false });
    if (!name) return;
    const key = name.toLowerCase();
    if (seenNames.has(key)) return;
    seenNames.add(key);
    const id = cleanId(row?.id, { max: 80, allowEmpty: true }) || candidateSwagOptionId(prefix);
    out.push({ id, name });
  });
  return out;
}

function normalizeImages(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const out = [];
  list.forEach((row, index) => {
    const url = cleanString(row?.url, { max: 2000, allowEmpty: false });
    if (!url) return;
    const id = cleanId(row?.id, { max: 80, allowEmpty: true }) || `IMG-${index + 1}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    out.push({
      id,
      url,
      fileName: cleanString(row?.fileName, { max: 255, allowEmpty: true }),
      mimeType: cleanString(row?.mimeType, { max: 120, allowEmpty: true }),
      sortOrder: Number.isFinite(Number(row?.sortOrder)) ? Math.round(Number(row.sortOrder)) : index
    });
  });
  out.sort((a, b) => a.sortOrder - b.sortOrder);
  return out;
}

function normalizeStoredSwag(row = {}) {
  const now = new Date().toISOString();
  return {
    id: cleanId(row.id, { max: 80, allowEmpty: false }),
    orgId: cleanId(row.orgId, { max: 64, allowEmpty: false }),
    name: cleanString(row.name, { max: 200, allowEmpty: true }) || '—',
    description: cleanString(row.description, { max: 8000, allowEmpty: true }),
    images: normalizeImages(row.images),
    sizes: normalizeOptionRows(row.sizes, 'SZ'),
    colors: normalizeOptionRows(row.colors, 'CLR'),
    available: cleanBoolean(row.available, true),
    comments: cleanString(row.comments, { max: 4000, allowEmpty: true }),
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
    throw new Error('Invalid swag payload.');
  }
  const orgId = cleanId(input.orgId, { max: 64, allowEmpty: false });
  const name = cleanString(input.name, { max: 200, allowEmpty: false });
  if (!orgId) throw new Error('Organization is required.');
  if (!name) throw new Error('Swag name is required.');
  return {
    orgId,
    name,
    description: cleanString(input.description, { max: 8000, allowEmpty: true }),
    images: normalizeImages(input.images),
    sizes: normalizeOptionRows(input.sizes, 'SZ'),
    colors: normalizeOptionRows(input.colors, 'CLR'),
    available: cleanBoolean(input.available, true),
    comments: cleanString(input.comments, { max: 4000, allowEmpty: true })
  };
}

async function ensureDataFile() {
  fsSync.mkdirSync(path.dirname(dataPath), { recursive: true });
  if (!fsSync.existsSync(dataPath)) fsSync.writeFileSync(dataPath, '[]');
}

async function getAllSwagItems() {
  await ensureDataFile();
  const content = await fs.readFile(dataPath, 'utf8');
  let parsed = [];
  try {
    parsed = JSON.parse(String(content || '[]').replace(/^\uFEFF/, '') || '[]');
  } catch (_) {
    parsed = [];
  }
  return Array.isArray(parsed) ? parsed.map(normalizeStoredSwag) : [];
}

async function getSwagById(id) {
  const rows = await getAllSwagItems();
  return rows.find((row) => String(row.id) === String(id)) || null;
}

async function addSwag(payload) {
  return queueWrite(async () => {
    const rows = await getAllSwagItems();
    const sanitized = sanitizeInput(payload);
    const existingIds = rows.map((row) => String(row.id || '')).filter(Boolean);
    const userId = String(payload?.audit?.createUser || 'SYSTEM');
    const created = {
      id: await resolveJsonEntityCreateId({
        requestedId: payload?.id,
        existingIds,
        allocate: (opts) => schoolCatalogEntityIdService.allocateUniqueSwagId(opts)
      }),
      ...sanitized,
      audit: buildAudit(payload?.audit, userId)
    };
    rows.push(created);
    await fs.writeFile(dataPath, JSON.stringify(rows, null, 2));
    return created;
  });
}

async function updateSwag(id, payload) {
  return queueWrite(async () => {
    const rows = await getAllSwagItems();
    const index = rows.findIndex((row) => String(row.id) === String(id));
    if (index < 0) throw new Error('Swag item not found.');
    const current = rows[index];
    const sanitized = sanitizeInput({ ...current, ...payload, orgId: current.orgId });
    const userId = String(payload?.audit?.lastUpdateUser || 'SYSTEM');
    rows[index] = {
      ...current,
      ...sanitized,
      orgId: current.orgId,
      audit: buildAudit({ ...current.audit, lastUpdateUser: userId }, userId)
    };
    await fs.writeFile(dataPath, JSON.stringify(rows, null, 2));
    return rows[index];
  });
}

async function deleteSwag(id) {
  return queueWrite(async () => {
    const rows = await getAllSwagItems();
    const index = rows.findIndex((row) => String(row.id) === String(id));
    if (index < 0) return false;
    rows.splice(index, 1);
    await fs.writeFile(dataPath, JSON.stringify(rows, null, 2));
    return true;
  });
}

module.exports = {
  getAllSwagItems,
  getSwagById,
  addSwag,
  updateSwag,
  deleteSwag,
  normalizeStoredSwag,
  sanitizeInput,
  normalizeOptionRows
};