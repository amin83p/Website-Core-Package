'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../../..');

function loadLocalEnvFile() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  fs.readFileSync(envPath, 'utf8').split(/\r?\n/).forEach((line) => {
    const trimmed = String(line || '').trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) return;
    const key = trimmed.slice(0, eqIdx).trim();
    if (!key || Object.prototype.hasOwnProperty.call(process.env, key)) return;
    let value = trimmed.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  });
}

const SERVICE_KEY = 'school.wisdom_of_day_autofill';

async function main() {
  loadLocalEnvFile();
  const dataBackendRuntimeService = require(path.join(ROOT, 'MVC/services/dataBackendRuntimeService'));
  const { registerCoreEntityQueryExecutors } = require(path.join(ROOT, 'MVC/models/queryExecutorBootstrap'));
  const { getMongoCollection, disconnectMongo } = require(path.join(ROOT, 'MVC/infrastructure/mongo/mongoConnection'));
  const schoolAiServiceDefinitionDataService = require(path.join(
    ROOT,
    'packages/school/MVC/services/school/schoolAiServiceDefinitionDataService'
  ));
  const { loadDefinitionSeedFile } = require(path.join(ROOT, 'packages/school/MVC/config/schoolAiServiceDefinitionSeeds'));
  const { outputsFromFormUiAndReportUi } = require(path.join(
    ROOT,
    'packages/school/MVC/services/school/schoolAiOutputFieldSyncService'
  ));

  const backend = await dataBackendRuntimeService.initializeDataBackend(process.env);
  registerCoreEntityQueryExecutors({ backendMode: backend.mode });
  console.log(`data backend: ${backend.mode}`);

  if (backend.mode !== 'mongo') {
    console.error(
      'This sync script only writes to MongoDB (schoolAiServiceDefinitions). Set DATA_BACKEND=mongo and retry.'
    );
    process.exit(1);
  }

  const preset = loadDefinitionSeedFile(SERVICE_KEY);
  if (!preset) throw new Error(`Seed file missing for ${SERVICE_KEY}`);

  const col = getMongoCollection('schoolAiServiceDefinitions');
  const { resolveTargetOrgId } = require('./schoolAiServiceDefinitionSyncLib');
  const orgId = await resolveTargetOrgId(col, SERVICE_KEY);
  const existing = await col.find({ serviceKey: SERVICE_KEY }).toArray();
  console.log(`existing mongo rows: ${existing.length}; target orgId=${orgId}`);

  const outputs = Array.isArray(preset.outputs) && preset.outputs.length
    ? preset.outputs
    : outputsFromFormUiAndReportUi(preset.output?.jsonSchema || {});
  const user = { id: 'CURSOR_AGENT', activeOrgId: orgId };
  const payload = {
    inputs: preset.inputs,
    outputsJson: JSON.stringify(outputs),
    systemPrompt: preset.prompt.systemPrompt,
    userPromptTemplate: preset.prompt.userPromptTemplate,
    outputMode: 'json',
    jsonInstructions: preset.output.jsonInstructions,
    jsonSchema: preset.output.jsonSchema,
    invokeOptions: preset.invokeOptions && typeof preset.invokeOptions === 'object' ? preset.invokeOptions : undefined,
    isActive: true,
    notes: 'Synced from maintenance seed (ai-service-definition-seeds/school.wisdom_of_day_autofill.json).'
  };

  const row = await schoolAiServiceDefinitionDataService.upsertDefinition(
    SERVICE_KEY,
    payload,
    user,
    {}
  );
  const hasFormUi = Boolean(row?.output?.jsonSchema?.['x-formUi']);
  console.log(`upserted id=${row.id} orgId=${row.orgId} mode=${row.output?.mode} x-formUi=${hasFormUi} outputs=${Array.isArray(row.outputs) ? row.outputs.length : 0}`);

  const doc = await col.findOne({ orgId: row.orgId, serviceKey: SERVICE_KEY });
  const verifyFormUi = Boolean(doc?.output?.jsonSchema?.['x-formUi']);
  console.log(`mongo verify id=${doc?.id} mode=${doc?.output?.mode} x-formUi=${verifyFormUi}`);
  await disconnectMongo();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});