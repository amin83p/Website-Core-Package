'use strict';

const path = require('path');
const {
  IMPLEMENTED_SERVICE_KEYS,
  isDefinitionConfigured,
  initializeSchoolDataBackend,
  ROOT
} = require('./schoolAiServiceDefinitionSyncLib');

async function main() {
  const backend = await initializeSchoolDataBackend();
  const orgFilter = String(process.env.SCHOOL_AI_VERIFY_ORG_ID || '').trim();

  if (backend.mode !== 'mongo') {
    const schoolAiServiceDefinitionDataService = require(path.join(
      ROOT,
      'packages/school/MVC/services/school/schoolAiServiceDefinitionDataService'
    ));
    const user = { id: 'VERIFY', activeOrgId: orgFilter || '900000' };
    const rows = [];
    let failed = false;
    for (const serviceKey of IMPLEMENTED_SERVICE_KEYS) {
      const def = await schoolAiServiceDefinitionDataService.getActiveDefinition(
        user.activeOrgId,
        serviceKey,
        user,
        {}
      );
      const ok = isDefinitionConfigured(def);
      rows.push({ serviceKey, orgId: user.activeOrgId, configured: ok ? 'yes' : 'no', backend: backend.mode });
      if (!ok) failed = true;
    }
    console.table(rows);
    if (failed) {
      console.error('One or more service definitions are missing or inactive for this org (JSON backend).');
      process.exit(1);
    }
    return;
  }

  const { getMongoCollection, disconnectMongo } = require(path.join(
    ROOT,
    'MVC/infrastructure/mongo/mongoConnection'
  ));
  const col = getMongoCollection('schoolAiServiceDefinitions');

  const orgIds = orgFilter
    ? [orgFilter]
  : await col.distinct('orgId');
  if (!orgIds.length) orgIds.push('900000');

  let failed = false;
  const report = [];

  for (const orgId of orgIds) {
    for (const serviceKey of IMPLEMENTED_SERVICE_KEYS) {
      const doc = await col.findOne({
        orgId: String(orgId),
        serviceKey,
        isActive: { $ne: false }
      });
      const ok = isDefinitionConfigured(doc);
      report.push({
        orgId: String(orgId),
        serviceKey,
        id: doc?.id || '',
        configured: ok ? 'yes' : 'no'
      });
      if (!ok) failed = true;
    }
  }

  console.table(report);
  await disconnectMongo();

  if (failed) {
    console.error(
      'One or more implemented AI services lack an active Mongo definition with a user prompt. Run sync-all-school-ai-service-definitions.js.'
    );
    process.exit(1);
  }
  console.log('All implemented AI service definitions are configured.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});