'use strict';

const schoolDataService = require('./schoolDataService');
const schoolRepositories = require('../../repositories/school');
const { SCOPE_MODES } = require('./schoolDataScopeBuilder');
const { listAiServices, getAiServiceByKey } = require('../../config/schoolAiServiceRegistry');
const {
  defaultDefinitionShape,
  normalizeDefinitionRecord,
  normalizeInputsList,
  normalizeOutputsList
} = require('../../models/school/schoolAiServiceDefinitionModel');
const {
  outputsFromFormUiAndReportUi
} = require('./schoolAiOutputFieldSyncService');
const {
  getActiveOrgIdOrThrow,
  cleanString,
  assertOrgRow,
  toPublicId,
  idsEqual
} = require('./schoolAiAssistCommon');

const ENTITY = 'schoolAiServiceDefinitions';

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const TEMPLATE_TOKEN = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g;

function extractTemplateInputIds(template = '') {
  const ids = new Set();
  const text = String(template || '');
  let match;
  const re = new RegExp(TEMPLATE_TOKEN.source, 'g');
  while ((match = re.exec(text)) !== null) {
    if (match[1]) ids.add(match[1]);
  }
  return ids;
}

function validatePromptTemplateReferences(prompt, inputIds) {
  const idSet = new Set(inputIds);
  const refs = [
    ...extractTemplateInputIds(prompt?.systemPrompt),
    ...extractTemplateInputIds(prompt?.userPromptTemplate)
  ];
  const unknown = refs.filter((id) => !idSet.has(id));
  if (unknown.length) {
    throw new Error(`Prompt template references unknown input(s): ${unknown.join(', ')}.`);
  }
}

function parseInputsPayload(payload = {}) {
  if (Array.isArray(payload.inputs)) return normalizeInputsList(payload.inputs);
  const rawJson = payload.inputsJson ?? payload.inputs_json;
  if (typeof rawJson === 'string' && rawJson.trim()) {
    let parsed;
    try {
      parsed = JSON.parse(rawJson);
    } catch (_) {
      throw new Error('Inputs JSON is invalid.');
    }
    if (!Array.isArray(parsed)) throw new Error('Inputs JSON must be an array.');
    return normalizeInputsList(parsed);
  }
  return [];
}

function parseOutputsPayload(payload = {}, jsonSchema = null) {
  if (Array.isArray(payload.outputs)) return normalizeOutputsList(payload.outputs);
  const rawJson = payload.outputsJson ?? payload.outputs_json;
  if (typeof rawJson === 'string' && rawJson.trim()) {
    let parsed;
    try {
      parsed = JSON.parse(rawJson);
    } catch (_) {
      throw new Error('Outputs JSON is invalid.');
    }
    if (!Array.isArray(parsed)) throw new Error('Outputs JSON must be an array.');
    return normalizeOutputsList(parsed);
  }
  return [];
}

function normalizeFormPayload(serviceKey, payload = {}, requestingUser) {
  const inputs = parseInputsPayload(payload);
  let jsonSchema = null;
  const schemaRaw = payload.jsonSchema ?? payload.outputJsonSchema;
  if (schemaRaw !== undefined && schemaRaw !== null && String(schemaRaw).trim() !== '') {
    if (isPlainObject(schemaRaw)) {
      jsonSchema = schemaRaw;
    } else {
      try {
        jsonSchema = JSON.parse(String(schemaRaw));
      } catch (_) {
        throw new Error('Output JSON schema must be valid JSON.');
      }
      if (!jsonSchema || typeof jsonSchema !== 'object' || Array.isArray(jsonSchema)) {
        throw new Error('Output JSON schema must be a JSON object.');
      }
    }
  }
  const prompt = {
    systemPrompt: cleanString(payload.systemPrompt, { max: 32000, allowEmpty: true }) || '',
    userPromptTemplate: cleanString(payload.userPromptTemplate, { max: 32000, allowEmpty: true }) || ''
  };
  const output = {
    mode: cleanString(payload.outputMode, { max: 40, allowEmpty: true }).toLowerCase() || 'markdown',
    jsonSchema,
    jsonInstructions: cleanString(payload.jsonInstructions, { max: 8000, allowEmpty: true }) || ''
  };
  let outputs = parseOutputsPayload(payload, jsonSchema);
  if (!outputs.length && jsonSchema && output.mode === 'json') {
    outputs = outputsFromFormUiAndReportUi(jsonSchema);
  }
  validatePromptTemplateReferences(prompt, inputs.map((row) => row.id));
  const invokeOptions = isPlainObject(payload.invokeOptions) ? { ...payload.invokeOptions } : undefined;
  return {
    serviceKey,
    inputs,
    outputs,
    prompt,
    output,
    invokeOptions,
    isActive: payload.isActive !== false && String(payload.isActive || '').toLowerCase() !== 'false',
    notes: cleanString(payload.notes, { max: 4000, allowEmpty: true }) || '',
    lastUpdateUser: String(requestingUser?.id || 'SYSTEM')
  };
}

const schoolAiServiceDefinitionDataService = {
  async listForOrg(requestingUser, accessContext = {}) {
    const orgId = getActiveOrgIdOrThrow(requestingUser);
    const services = listAiServices();
    const rows = await schoolDataService.fetchAllData(
      ENTITY,
      { orgId__eq: orgId },
      requestingUser,
      accessContext
    );
    const byKey = new Map(
      (Array.isArray(rows) ? rows : []).map((row) => [String(row.serviceKey), row])
    );
    return {
      orgId,
      services: services.map((svc) => {
        const saved = byKey.get(String(svc.serviceKey)) || null;
        const configured = Boolean(saved?.prompt?.userPromptTemplate?.trim());
        return {
          ...svc,
          definition: saved,
          configured,
          isActive: saved?.isActive !== false
        };
      })
    };
  },

  async getActiveDefinition(orgId, serviceKey, requestingUser, accessContext = {}) {
    const orgToken = toPublicId(orgId);
    const key = cleanString(serviceKey, { max: 120, allowEmpty: false });
    if (!orgToken || !key) return null;

    // Org-wide fetch so teachers can run AI without School AI admin data scope.
    const orgScope = {
      denyAll: false,
      canViewAll: false,
      activeOrgId: orgToken,
      allowSystemFallback: false,
      scopeName: 'ORGANIZATION',
      scopeMode: SCOPE_MODES.ORG_WIDE,
      userId: toPublicId(requestingUser?.id) || null,
      personId: toPublicId(requestingUser?.personId) || null,
      ownerScoped: false
    };
    const rows = await schoolRepositories.schoolAiServiceDefinitions.list({
      query: { orgId__eq: orgToken, serviceKey__eq: key, isActive__eq: true, page: 1, limit: 5 },
      scope: orgScope
    });
    const row = (Array.isArray(rows) ? rows : []).find((item) => (
      idsEqual(item?.orgId, orgToken)
      && String(item?.serviceKey) === key
      && item?.isActive !== false
    )) || null;
    return row || null;
  },

  /**
   * Saved active org row from MongoDB only (no JSON preset fallback).
   */
  async getDefinitionForRun(serviceKey, requestingUser, accessContext = {}) {
    const orgId = getActiveOrgIdOrThrow(requestingUser);
    const key = cleanString(serviceKey, { max: 120, allowEmpty: false });
    return this.getActiveDefinition(orgId, key, requestingUser, accessContext);
  },

  async getByServiceKey(serviceKey, requestingUser, accessContext = {}) {
    const orgId = getActiveOrgIdOrThrow(requestingUser);
    const key = cleanString(serviceKey, { max: 120, allowEmpty: false });
    if (!getAiServiceByKey(key)) return null;
    const rows = await schoolDataService.fetchAllData(
      ENTITY,
      { orgId__eq: orgId, serviceKey__eq: key },
      requestingUser,
      accessContext
    );
    const saved = Array.isArray(rows) && rows.length ? rows[0] : null;
    if (saved) {
      assertOrgRow(saved, orgId);
      return saved;
    }
    const base = defaultDefinitionShape(key);
    return { ...base, orgId, serviceKey: key, id: '' };
  },

  /**
   * Read-only org definition for Fill Reports / instance AI Assist (teachers lack School AI admin data scope).
   */
  async getByServiceKeyForReportAssist(serviceKey, requestingUser) {
    const orgId = getActiveOrgIdOrThrow(requestingUser);
    const key = cleanString(serviceKey, { max: 120, allowEmpty: false });
    if (!getAiServiceByKey(key)) return null;
    const orgToken = toPublicId(orgId);
    const orgScope = {
      denyAll: false,
      canViewAll: false,
      activeOrgId: orgToken,
      allowSystemFallback: false,
      scopeName: 'ORGANIZATION',
      scopeMode: SCOPE_MODES.ORG_WIDE,
      userId: toPublicId(requestingUser?.id || requestingUser?.personId) || null,
      personId: toPublicId(requestingUser?.personId) || null,
      ownerScoped: false
    };
    const rows = await schoolRepositories.schoolAiServiceDefinitions.list({
      query: { orgId__eq: orgToken, serviceKey__eq: key, page: 1, limit: 5 },
      scope: orgScope
    });
    const saved = (Array.isArray(rows) ? rows : []).find((row) => (
      idsEqual(row?.orgId, orgToken)
      && String(row?.serviceKey || '').trim() === key
    )) || null;
    if (saved) {
      assertOrgRow(saved, orgToken);
      return saved;
    }
    const base = defaultDefinitionShape(key);
    return { ...base, orgId: orgToken, serviceKey: key, id: '' };
  },

  async upsertDefinition(serviceKey, payload, requestingUser, accessContext = {}) {
    const orgId = getActiveOrgIdOrThrow(requestingUser);
    const key = cleanString(serviceKey, { max: 120, allowEmpty: false });
    if (!getAiServiceByKey(key)) throw new Error('Unknown AI service key.');
    const partial = normalizeFormPayload(key, payload, requestingUser);
    const body = normalizeDefinitionRecord({
      ...partial,
      orgId,
      serviceKey: key
    }, null, true);
    const existingRows = await schoolDataService.fetchAllData(
      ENTITY,
      { orgId__eq: orgId, serviceKey__eq: key },
      requestingUser,
      accessContext
    );
    const existing = Array.isArray(existingRows) && existingRows.length ? existingRows[0] : null;
    if (existing?.id) {
      return schoolDataService.updateData(ENTITY, existing.id, body, requestingUser, { accessContext });
    }
    return schoolDataService.addData(ENTITY, body, requestingUser, { accessContext });
  }
};

module.exports = schoolAiServiceDefinitionDataService;