'use strict';

const { requireCoreModule, resolveCoreRoot } = require('../../services/school/schoolCoreModuleResolver');
const fs = require('fs').promises;
const fsSync = require('fs');
const path = require('path');
const { queueWrite } = requireCoreModule('MVC/models/fileQueue');
const { runByRepositoryBackend } = requireCoreModule('MVC/repositories/backend/repositoryBackendSelector');
const { getMongoCollection } = requireCoreModule('MVC/infrastructure/mongo/mongoConnection');
const { normalizeMongoDocument } = requireCoreModule('MVC/repositories/backend/mongoRepositoryUtils');
const gallerySettingsService = require('../../services/school/payItForwardGallerySettingsService');

const dataPath = path.join(resolveCoreRoot(), 'data/school/payItForwardGallerySettings.json');
const MONGO_COLLECTION = 'schoolPayItForwardGallerySettings';
const MONGO_DOC_ID = 'pay-it-forward-gallery-settings';

fsSync.mkdirSync(path.dirname(dataPath), { recursive: true });
if (!fsSync.existsSync(dataPath)) {
  fsSync.writeFileSync(dataPath, JSON.stringify({ byOrgId: {} }, null, 2));
}

function orgKey(activeOrgId) {
  const k = String(activeOrgId || '').trim();
  return k || 'SYSTEM';
}

function effectiveFromDoc(doc, activeOrgId) {
  const byOrg = doc.byOrgId && typeof doc.byOrgId === 'object' ? doc.byOrgId : {};
  const row = byOrg[orgKey(activeOrgId)];
  return gallerySettingsService.resolveSettings(row);
}

async function readFileParsed() {
  try {
    const raw = await fs.readFile(dataPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : { byOrgId: {} };
  } catch (err) {
    if (err.code === 'ENOENT') return { byOrgId: {} };
    throw err;
  }
}

async function readMongoDoc() {
  const collection = getMongoCollection(MONGO_COLLECTION);
  const row = normalizeMongoDocument(await collection.findOne({ id: MONGO_DOC_ID }));
  if (!row || typeof row !== 'object') return { byOrgId: {} };
  const byOrg = row.byOrgId && typeof row.byOrgId === 'object' ? row.byOrgId : {};
  return { byOrgId: byOrg };
}

async function getForOrg(activeOrgId) {
  return runByRepositoryBackend({}, {
    json: async () => effectiveFromDoc(await readFileParsed(), activeOrgId),
    mongo: async () => effectiveFromDoc(await readMongoDoc(), activeOrgId)
  }, 'school.payItForwardGallerySettings.getForOrg');
}

async function saveForOrg(activeOrgId, payload, auditUserId) {
  const normalized = gallerySettingsService.normalizeFromStored(payload);
  await runByRepositoryBackend({}, {
    json: async () => {
      await queueWrite(async () => {
        const doc = await readFileParsed();
        if (!doc.byOrgId || typeof doc.byOrgId !== 'object') doc.byOrgId = {};
        doc.byOrgId[orgKey(activeOrgId)] = {
          ...normalized,
          audit: {
            lastUpdateUser: String(auditUserId || 'system'),
            lastUpdateDateTime: new Date().toISOString()
          }
        };
        await fs.writeFile(dataPath, JSON.stringify(doc, null, 2));
      });
      return normalized;
    },
    mongo: async () => {
      const collection = getMongoCollection(MONGO_COLLECTION);
      const existing = normalizeMongoDocument(await collection.findOne({ id: MONGO_DOC_ID }));
      const byOrgId = existing?.byOrgId && typeof existing.byOrgId === 'object' ? { ...existing.byOrgId } : {};
      byOrgId[orgKey(activeOrgId)] = {
        ...normalized,
        audit: {
          lastUpdateUser: String(auditUserId || 'system'),
          lastUpdateDateTime: new Date().toISOString()
        }
      };
      const next = {
        id: MONGO_DOC_ID,
        byOrgId,
        audit: {
          lastUpdateUser: String(auditUserId || 'system'),
          lastUpdateDateTime: new Date().toISOString()
        }
      };
      await collection.updateOne(
        { id: MONGO_DOC_ID },
        { $set: next },
        { upsert: true }
      );
      return normalized;
    }
  }, 'school.payItForwardGallerySettings.saveForOrg');
  return normalized;
}

module.exports = {
  getForOrg,
  saveForOrg
};