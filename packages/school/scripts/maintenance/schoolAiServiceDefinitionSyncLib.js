'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../../..');

const { listAiServices } = require(path.join(ROOT, 'packages/school/MVC/config/schoolAiServiceRegistry'));

const IMPLEMENTED_SERVICE_KEYS = listAiServices({ includePlanned: false })
  .map((row) => String(row.serviceKey || '').trim())
  .filter(Boolean);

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

async function resolveTargetOrgId(col, serviceKey, defaultOrgId = '900000') {
  const key = String(serviceKey || '').trim();
  const existing = await col.find({ serviceKey: key }).toArray();
  if (existing.length && existing[0].orgId) {
    return String(existing[0].orgId);
  }
  const peers = IMPLEMENTED_SERVICE_KEYS.filter((k) => k !== key);
  const peer = await col.findOne({ serviceKey: { $in: peers } });
  if (peer?.orgId) return String(peer.orgId);
  return String(defaultOrgId);
}

function isDefinitionConfigured(doc) {
  return Boolean(String(doc?.prompt?.userPromptTemplate || '').trim())
    && doc?.isActive !== false;
}

async function buildSeedUpsertPayload(serviceKey, notesSuffix = '') {
  const { loadDefinitionSeedFile } = require(path.join(
    ROOT,
    'packages/school/MVC/config/schoolAiServiceDefinitionSeeds'
  ));
  const { outputsFromFormUiAndReportUi } = require(path.join(
    ROOT,
    'packages/school/MVC/services/school/schoolAiOutputFieldSyncService'
  ));

  const preset = loadDefinitionSeedFile(serviceKey);
  if (!preset) throw new Error(`Maintenance seed missing for ${serviceKey}`);

  const outputs = Array.isArray(preset.outputs) && preset.outputs.length
    ? preset.outputs
    : outputsFromFormUiAndReportUi(preset.output?.jsonSchema || {});

  const seedFile = `ai-service-definition-seeds/${serviceKey}.json`;
  const notes = notesSuffix
    || `Synced from maintenance seed (${seedFile}).`;

  return {
    inputs: preset.inputs,
    outputsJson: JSON.stringify(outputs),
    systemPrompt: preset.prompt.systemPrompt,
    userPromptTemplate: preset.prompt.userPromptTemplate,
    outputMode: 'json',
    jsonInstructions: preset.output.jsonInstructions,
    jsonSchema: preset.output.jsonSchema,
    invokeOptions: preset.invokeOptions && typeof preset.invokeOptions === 'object' ? preset.invokeOptions : undefined,
    isActive: true,
    notes
  };
}

async function syncServiceDefinitionToBackend({
  serviceKey,
  orgId,
  schoolAiServiceDefinitionDataService,
  userId = 'CURSOR_AGENT'
}) {
  const payload = await buildSeedUpsertPayload(serviceKey);
  const user = { id: userId, activeOrgId: orgId };
  return schoolAiServiceDefinitionDataService.upsertDefinition(
    serviceKey,
    payload,
    user,
    {}
  );
}

async function initializeSchoolDataBackend() {
  loadLocalEnvFile();
  const dataBackendRuntimeService = require(path.join(ROOT, 'MVC/services/dataBackendRuntimeService'));
  const { registerCoreEntityQueryExecutors } = require(path.join(ROOT, 'MVC/models/queryExecutorBootstrap'));
  const backend = await dataBackendRuntimeService.initializeDataBackend(process.env);
  registerCoreEntityQueryExecutors({ backendMode: backend.mode });
  return backend;
}

module.exports = {
  ROOT,
  IMPLEMENTED_SERVICE_KEYS,
  loadLocalEnvFile,
  resolveTargetOrgId,
  isDefinitionConfigured,
  buildSeedUpsertPayload,
  syncServiceDefinitionToBackend,
  initializeSchoolDataBackend
};