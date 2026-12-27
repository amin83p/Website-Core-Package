'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { requireCoreModule, resolveCoreRoot } = require('../../services/school/schoolCoreModuleResolver');
const { runByRepositoryBackend } = requireCoreModule('MVC/repositories/backend/repositoryBackendSelector');
const { getMongoCollection } = requireCoreModule('MVC/infrastructure/mongo/mongoConnection');

const directory = path.join(resolveCoreRoot(), 'data/school/dailyPublicStyles');
const collection = () => getMongoCollection('schoolDailyPublicStyles');

// One record per page and date, shared across organizations. Only overrides need storage.
function recordKey(page, dateKey) {
  if (!['word', 'wisdom'].includes(page) || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw new Error('Invalid daily style key.');
  }
  return `${page}-${dateKey}`;
}

async function getOverride(page, dateKey) {
  const key = recordKey(page, dateKey);
  return runByRepositoryBackend({}, {
    json: async () => {
      try {
        return JSON.parse(await fs.readFile(path.join(directory, key + '.json'), 'utf8')).style;
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    mongo: async () => (await collection().findOne({ _id: key }))?.style || null
  }, 'school.dailyPublicStyle.getOverride');
}

async function setOverride(page, dateKey, style, userId) {
  const key = recordKey(page, dateKey);
  const row = { page, dateKey, style, updatedBy: userId, updatedAt: new Date().toISOString() };
  await runByRepositoryBackend({}, {
    json: async () => {
      const file = path.join(directory, key + '.json');
      if (!style) return fs.rm(file, { force: true });
      await fs.mkdir(directory, { recursive: true });
      // Publish the complete file in one rename so concurrent readers never see partial JSON.
      const temp = file + '.' + randomUUID() + '.tmp';
      try {
        await fs.writeFile(temp, JSON.stringify(row, null, 2));
        await fs.rename(temp, file);
      } finally {
        await fs.rm(temp, { force: true });
      }
    },
    mongo: async () => style
      ? collection().updateOne({ _id: key }, { $set: row }, { upsert: true })
      : collection().deleteOne({ _id: key })
  }, 'school.dailyPublicStyle.setOverride');
}

module.exports = { getOverride, setOverride };
