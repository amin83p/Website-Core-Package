const { requireCoreModule, resolveCoreRoot } = require('../../services/school/schoolCoreModuleResolver');
const fs = require('fs').promises;
const fsSync = require('fs');
const path = require('path');
const { queueWrite } = requireCoreModule('MVC/models/fileQueue');
const { idsEqual } = requireCoreModule('MVC/utils/idAdapter');
const schoolCatalogEntityIdService = require('../../services/school/schoolCatalogEntityIdService');
const { resolveJsonEntityCreateId } = require('../../services/school/schoolJsonEntityCreateIdService');

const dataPath = path.join(resolveCoreRoot(), 'data/school/payItForward.json');

fsSync.mkdirSync(path.dirname(dataPath), { recursive: true });
if (!fsSync.existsSync(dataPath)) {
  fsSync.writeFileSync(dataPath, '[]');
}

function cleanString(value, { max = 8000, allowEmpty = true } = {}) {
  if (value === undefined || value === null) return allowEmpty ? '' : null;
  const text = String(value).replace(/\0/g, '').trim();
  if (!text && !allowEmpty) return null;
  return text.length > max ? text.slice(0, max) : text;
}

function cleanId(value, { max = 100, allowEmpty = true } = {}) {
  const text = cleanString(value, { max, allowEmpty });
  return text || '';
}

function sanitizeMediaRef(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const sourceRaw = cleanString(src.source, { max: 32, allowEmpty: true }).toLowerCase();
  const source = sourceRaw === 'library' ? 'library' : (sourceRaw === 'upload' ? 'upload' : '');
  const out = {
    url: cleanString(src.url || src.href || src.path || src.storagePath, { max: 2000, allowEmpty: true }),
    fileName: cleanString(src.fileName || src.name, { max: 260, allowEmpty: true }),
    mimeType: cleanString(src.mimeType || src.type, { max: 120, allowEmpty: true }),
    sizeBytes: Number.isFinite(Number(src.sizeBytes)) ? Math.max(0, Math.floor(Number(src.sizeBytes))) : 0
  };
  if (source) out.source = source;
  return out;
}

function sanitizeVideoUrl(raw) {
  const text = cleanString(raw, { max: 2000, allowEmpty: true });
  if (!text) return '';
  try {
    const url = new URL(text);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return url.toString().slice(0, 2000);
  } catch (_) {
    return '';
  }
}

function normalizeOccurredAt(value, { allowEmpty = false } = {}) {
  const text = cleanString(value, { max: 40, allowEmpty });
  if (!text) return allowEmpty ? '' : null;
  const parsed = Date.parse(text);
  if (Number.isNaN(parsed)) return allowEmpty ? '' : null;
  return new Date(parsed).toISOString();
}

function sanitizePayItForwardInput(input = {}, { isUpdate = false } = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const out = {
    orgId: cleanId(src.orgId, { allowEmpty: isUpdate }),
    occurredAt: normalizeOccurredAt(src.occurredAt, { allowEmpty: isUpdate }),
    title: cleanString(src.title, { max: 240, allowEmpty: isUpdate }),
    content: cleanString(src.content, { max: 12000, allowEmpty: true }),
    photo: sanitizeMediaRef(src.photo),
    audio: sanitizeMediaRef(src.audio),
    videoUrl: sanitizeVideoUrl(src.videoUrl),
    audit: src.audit && typeof src.audit === 'object' ? { ...src.audit } : undefined
  };

  if (!isUpdate) {
    if (!out.orgId) throw new Error('Organization is required.');
    if (!out.occurredAt) throw new Error('Date and time is required.');
    if (!out.title) throw new Error('Title is required.');
  }

  if (!isUpdate && input.id) {
    out.id = cleanId(input.id, { allowEmpty: false });
  }

  return out;
}

async function getAllPayItForwardEntries() {
  try {
    const data = await fs.readFile(dataPath, 'utf8');
    const trimmed = String(data || '').trim();
    if (!trimmed) return [];
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    if (error instanceof SyntaxError) {
      console.error('Pay It Forward JSON parse error:', error.message);
      return [];
    }
    throw new Error('Failed to retrieve Pay It Forward entries.');
  }
}

async function saveAll(rows) {
  const payload = JSON.stringify(Array.isArray(rows) ? rows : [], null, 2);
  await queueWrite(async () => fs.writeFile(dataPath, payload));
}

async function getPayItForwardById(id) {
  const all = await getAllPayItForwardEntries();
  return all.find((row) => idsEqual(row?.id, id)) || null;
}

async function getPayItForwardEntriesByOrg(orgId) {
  const all = await getAllPayItForwardEntries();
  const targetOrgId = String(orgId || '').trim();
  return all.filter((row) => !targetOrgId || idsEqual(row?.orgId, targetOrgId));
}

async function addPayItForwardEntry(input) {
  const all = await getAllPayItForwardEntries();
  const existingIds = new Set(all.map((row) => String(row?.id || '').trim()).filter(Boolean));
  const sanitized = sanitizePayItForwardInput(input, { isUpdate: false });
  const now = new Date().toISOString();
  const id = await resolveJsonEntityCreateId({
    requestedId: sanitized.id,
    existingIds,
    allocate: (opts) => schoolCatalogEntityIdService.allocateUniquePayItForwardId(opts)
  });
  const row = {
    ...sanitized,
    id,
    audit: {
      createDateTime: now,
      lastUpdateDateTime: now,
      createdBy: cleanId(input?.audit?.createdBy || input?.createdBy, { allowEmpty: true }),
      updatedBy: cleanId(input?.audit?.updatedBy || input?.updatedBy, { allowEmpty: true })
    }
  };
  all.push(row);
  await saveAll(all);
  return row;
}

async function updatePayItForwardEntry(id, input) {
  const all = await getAllPayItForwardEntries();
  const idx = all.findIndex((row) => idsEqual(row?.id, id));
  if (idx === -1) return null;
  const existing = all[idx];
  const sanitized = sanitizePayItForwardInput({ ...existing, ...input }, { isUpdate: true });
  const merged = {
    ...existing,
    ...sanitized,
    id: existing.id,
    occurredAt: input?.occurredAt !== undefined ? sanitized.occurredAt : existing.occurredAt,
    title: input?.title !== undefined ? sanitized.title : existing.title,
    content: input?.content !== undefined ? sanitized.content : existing.content,
    photo: input?.photo !== undefined ? sanitized.photo : existing.photo,
    audio: input?.audio !== undefined ? sanitized.audio : existing.audio,
    videoUrl: input?.videoUrl !== undefined ? sanitized.videoUrl : existing.videoUrl,
    audit: {
      ...(existing.audit || {}),
      lastUpdateDateTime: new Date().toISOString(),
      updatedBy: cleanId(input?.audit?.updatedBy || input?.updatedBy, { allowEmpty: true }) || existing.audit?.updatedBy || ''
    }
  };
  all[idx] = merged;
  await saveAll(all);
  return merged;
}

async function deletePayItForwardEntry(id) {
  const all = await getAllPayItForwardEntries();
  const before = all.length;
  const kept = all.filter((row) => !idsEqual(row?.id, id));
  if (kept.length === before) return false;
  await saveAll(kept);
  return true;
}

module.exports = {
  sanitizePayItForwardInput,
  sanitizeMediaRef,
  sanitizeVideoUrl,
  normalizeOccurredAt,
  getAllPayItForwardEntries,
  getPayItForwardById,
  getPayItForwardEntriesByOrg,
  addPayItForwardEntry,
  updatePayItForwardEntry,
  deletePayItForwardEntry
};