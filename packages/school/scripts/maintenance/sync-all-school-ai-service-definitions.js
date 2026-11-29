'use strict';

const path = require('path');
const {
  IMPLEMENTED_SERVICE_KEYS,
  resolveTargetOrgId,
  isDefinitionConfigured,
  syncServiceDefinitionToBackend,
  initializeSchoolDataBackend,
  ROOT
} = require('./schoolAiServiceDefinitionSyncLib');

async function main() {
  const backend = await initializeSchoolDataBackend();
  console.log(`data backend: ${backend.mode}`);

  if (backend.mode !== 'mongo') {
    console.error(
      'Sync-all only writes to MongoDB (schoolAiServiceDefinitions). Set DATA_BACKEND=mongo and retry.'
    );
    process.exit(1);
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
  const summary = [];

  for (const serviceKey of IMPLEMENTED_SERVICE_KEYS) {
    const orgId = await resolveTargetOrgId(col, serviceKey);
    const row = await syncServiceDefinitionToBackend({
      serviceKey,
      orgId,
      schoolAiServiceDefinitionDataService
    });
    const doc = await col.findOne({ orgId: row.orgId, serviceKey });
    summary.push({
      serviceKey,
      orgId: row.orgId,
      id: row.id || doc?.id || '',
      configured: isDefinitionConfigured(doc || row) ? 'yes' : 'no'
    });
    console.log(
      `upserted ${serviceKey} id=${row.id} orgId=${row.orgId} outputs=${Array.isArray(row.outputs) ? row.outputs.length : 0}`
    );
  }

  console.log('\nSummary:');
  console.table(summary);
  await disconnectMongo();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});