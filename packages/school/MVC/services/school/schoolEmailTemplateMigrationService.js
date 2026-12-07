'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');
const { getMongoCollection } = requireCoreModule('MVC/infrastructure/mongo/mongoConnection');
const registry = require('./schoolEmailTemplateRegistry');
const templateService = require('./schoolEmailTemplateService');

const LEGACY_COLLECTION = 'schoolPostTrainingSurveyEmailTemplates';

async function migratePostTrainingSurveyTemplates({ apply = false, logger = () => {} } = {}) {
  const source = getMongoCollection(LEGACY_COLLECTION);
  const target = getMongoCollection('schoolEmailTemplates');
  const legacyRows = await source.find({}).toArray();
  const result = { scanned: legacyRows.length, migrated: 0, skipped: 0, errors: [] };
  for (const legacy of legacyRows) {
    const legacyId = String(legacy?.id || legacy?._id || '').trim();
    const orgId = String(legacy?.orgId || '').trim();
    if (!legacyId || !orgId) { result.skipped += 1; continue; }
    const existing = await target.findOne({
      orgId,
      serviceKey: registry.SERVICE_KEY,
      subsectionKey: registry.SUBSECTION_KEY,
      legacySource: LEGACY_COLLECTION,
      legacySourceId: legacyId
    });
    if (existing) { result.skipped += 1; continue; }
    const input = {
      id: legacyId,
      name: legacy.name || `Post Training Survey ${legacyId}`,
      description: legacy.description || '',
      subjectTemplate: legacy.subjectTemplate || '',
      bodyTextTemplate: legacy.bodyTextTemplate || '',
      bodyHtmlTemplate: legacy.bodyHtmlTemplate || '',
      isActive: legacy.isActive !== undefined ? legacy.isActive !== false : legacy.active !== false
    };
    if (!apply) { result.migrated += 1; logger(`Would migrate ${legacyId}`); continue; }
    try {
      const created = await templateService.createTemplate({
        orgId,
        serviceKey: registry.SERVICE_KEY,
        subsectionKey: registry.SUBSECTION_KEY,
        input,
        reqUser: { id: 'SYSTEM' }
      });
      await target.updateOne({ id: created.id }, { $set: { legacySource: LEGACY_COLLECTION, legacySourceId: legacyId } });
      result.migrated += 1;
      logger(`Migrated ${legacyId}`);
    } catch (error) {
      result.errors.push({ id: legacyId, message: error.message });
    }
  }
  return result;
}

module.exports = { LEGACY_COLLECTION, migratePostTrainingSurveyTemplates };
