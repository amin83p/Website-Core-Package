'use strict';

const path = require('path');
const { loadEnvFileIntoProcessEnv } = require('../../../MVC/utils/envFileUtils');
const {
  IMPLEMENTED_SERVICE_KEYS,
  resolveTargetOrgId,
  syncServiceDefinitionToBackend,
  initializeSchoolDataBackend,
  ROOT
} = require('../scripts/maintenance/schoolAiServiceDefinitionSyncLib');

const SERVICE_KEY = 'school.wisdom_of_day_autofill';

loadEnvFileIntoProcessEnv(path.resolve(__dirname, '../../../.env'));

async function run() {
  if (!IMPLEMENTED_SERVICE_KEYS.includes(SERVICE_KEY)) {
    return {
      status: 'failed',
      message: `${SERVICE_KEY} is not registered as an implemented AI service.`
    };
  }

  const backend = await initializeSchoolDataBackend();
  if (backend.mode !== 'mongo') {
    return {
      status: 'skipped',
      message: 'DATA_BACKEND is not mongo; Wisdom of the Day Autofill definition seed was skipped.'
    };
  }

  const { getMongoCollection, disconnectMongo } = require(path.join(
    ROOT,
    'MVC/infrastructure/mongo/mongoConnection'
  ));
  const schoolAiServiceDefinitionDataService = require(path.join(
    ROOT,
    'packages/school/MVC/services/school/schoolAiServiceDefinitionDataService'
  ));

  const col = getMongoCollection('schoolAiServiceDefinitions');
  const orgId = await resolveTargetOrgId(col, SERVICE_KEY);
  const row = await syncServiceDefinitionToBackend({
    serviceKey: SERVICE_KEY,
    orgId,
    schoolAiServiceDefinitionDataService,
    userId: 'PACKAGE_SEEDER'
  });
  const doc = await col.findOne({ orgId: row.orgId, serviceKey: SERVICE_KEY });
  await disconnectMongo();

  return {
    status: 'success',
    artifacts: {
      serviceKey: SERVICE_KEY,
      orgId: row.orgId,
      id: row.id || doc?.id || '',
      configured: Boolean(String(doc?.prompt?.userPromptTemplate || '').trim())
    },
    ownershipRecords: [{
      entityType: 'schoolAiServiceDefinitions',
      entityId: row.id || doc?.id || '',
      idempotencyKey: `school:ai-service-definition:${SERVICE_KEY}`
    }]
  };
}

module.exports = { run };