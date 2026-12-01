'use strict';

const { getAiServiceByKey, listAiServices } = require('../../config/schoolAiServiceRegistry');
const {
  buildReportUiFromOutputs,
  buildAiAssistDisplayUnits,
  sanitizeDefinitionOutputsForClient,
  validateTemplateOutputBindings
} = require('./schoolAiOutputFieldSyncService');

const BINDING_SOURCES = Object.freeze(['field', 'prefill', 'static', 'empty']);

function cleanText(value) {
  return String(value || '').trim();
}

function parseAiServicesJson(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return null;
}

function normalizeBindingRow(binding = {}) {
  const source = cleanText(binding?.source).toLowerCase();
  const normalizedSource = BINDING_SOURCES.includes(source) ? source : 'empty';
  return {
    source: normalizedSource,
    value: normalizedSource === 'empty' ? '' : cleanText(binding?.value),
    hiddenFromUser: binding?.hiddenFromUser === true
  };
}

function definitionInputById(definition = {}, inputId = '') {
  const token = cleanText(inputId);
  if (!token) return null;
  const inputs = Array.isArray(definition?.inputs) ? definition.inputs : [];
  return inputs.find((field) => cleanText(field?.id) === token) || null;
}

function isInputHiddenFromAssist(binding = {}) {
  return binding?.hiddenFromUser === true;
}

function visibleInputsForAssistUi(definition = {}, bindingRow = {}) {
  const inputs = sanitizeDefinitionInputsForClient(definition);
  const bindings = bindingRow?.inputBindings && typeof bindingRow.inputBindings === 'object'
    ? bindingRow.inputBindings
    : {};
  return inputs.filter((field) => {
    const binding = bindings[field.id] || {};
    if (field.required) return true;
    return !isInputHiddenFromAssist(binding);
  });
}

function normalizeAiServiceRow(row, index = 0) {
  const serviceKey = cleanText(row?.serviceKey);
  if (!serviceKey || !getAiServiceByKey(serviceKey)) return null;
  const inputBindings = {};
  const rawBindings = row?.inputBindings && typeof row.inputBindings === 'object' && !Array.isArray(row.inputBindings)
    ? row.inputBindings
    : {};
  Object.keys(rawBindings).forEach((inputId) => {
    const id = cleanText(inputId);
    if (!id) return;
    inputBindings[id] = normalizeBindingRow(rawBindings[inputId]);
  });
  const outputBindings = {};
  const rawOut = row?.outputBindings && typeof row.outputBindings === 'object' && !Array.isArray(row.outputBindings)
    ? row.outputBindings
    : {};
  Object.keys(rawOut).forEach((resultKey) => {
    const id = cleanText(resultKey);
    if (!id) return;
    outputBindings[id] = normalizeBindingRow(rawOut[resultKey]);
  });
  const id = cleanText(row?.id) || `ai_${index + 1}`;
  return {
    id,
    serviceKey,
    label: cleanText(row?.label),
    isActive: row?.isActive !== false,
    inputBindings,
    outputBindings
  };
}

function normalizeStoredAiServices(raw) {
  const parsed = parseAiServicesJson(raw);
  const rows = parsed === null ? (Array.isArray(raw) ? raw : []) : parsed;
  return rows
    .map((row, index) => normalizeAiServiceRow(row, index))
    .filter(Boolean);
}

function normalizeAiServicesFromBody(body = {}, existingTemplate = null) {
  const parsed = parseAiServicesJson(body?.aiServicesJson);
  if (parsed === null) {
    if (Array.isArray(existingTemplate?.aiServices)) {
      return normalizeStoredAiServices(existingTemplate.aiServices);
    }
    return [];
  }
  return normalizeStoredAiServices(parsed);
}

function collectTemplateFieldIds(schema = {}) {
  const fields = Array.isArray(schema?.fields) ? schema.fields : [];
  return new Set(fields.map((field) => cleanText(field?.id)).filter(Boolean));
}

function collectPrefillCatalogKeys(catalog = {}) {
  const keys = new Set();
  Object.values(catalog).forEach((group) => {
    (Array.isArray(group) ? group : []).forEach((item) => {
      const key = cleanText(item?.key || item?.id);
      if (key) keys.add(key);
    });
  });
  return keys;
}

function validateAiServicesForTemplate(templatePayload = {}, { strict = false, prefillCatalog = {}, definitionsByKey = {} } = {}) {
  const rows = normalizeStoredAiServices(templatePayload?.aiServices || []);
  if (!strict) {
    return { rows, errors: [] };
  }
  const fieldIds = collectTemplateFieldIds(templatePayload?.schema);
  const prefillKeys = collectPrefillCatalogKeys(prefillCatalog);
  const errors = [];
  rows.forEach((row) => {
    const registry = getAiServiceByKey(row.serviceKey);
    if (!registry) {
      errors.push(`Unknown AI service: ${row.serviceKey}`);
      return;
    }
    const definition = definitionsByKey[row.serviceKey] || {};
    Object.entries(row.inputBindings || {}).forEach(([inputId, binding]) => {
      const source = binding?.source || 'empty';
      const value = cleanText(binding?.value);
      if (source === 'field' && value && !fieldIds.has(value)) {
        errors.push(`${row.serviceKey} input "${inputId}": field "${value}" is not on this template.`);
      }
      if (source === 'prefill' && value && prefillKeys.size && !prefillKeys.has(value)) {
        errors.push(`${row.serviceKey} input "${inputId}": prefill key "${value}" is not in the catalog.`);
      }
      if (source === 'static' && !value) {
        errors.push(`${row.serviceKey} input "${inputId}": static binding requires text.`);
      }
      if (isInputHiddenFromAssist(binding)) {
        const defInput = definitionInputById(definition, inputId);
        if (defInput && defInput.required === true) {
          errors.push(`${row.serviceKey} input "${inputId}": required inputs cannot be hidden from AI Assist.`);
        }
      }
    });
    const outCheck = validateTemplateOutputBindings(row, definition, fieldIds);
    errors.push(...outCheck.errors);
  });
  return { rows, errors };
}

function listActiveBindings(template = {}) {
  return normalizeStoredAiServices(template?.aiServices).filter((row) => row.isActive !== false);
}

const STUDENT_PREFILL_NAME_KEYS = Object.freeze([
  'student_full_name',
  'student_name',
  'student_preferred_name',
  'student_display_name'
]);

function firstNonEmptyPrefillLookup(keys, prefill = {}, merged = {}) {
  const lists = [prefill, merged];
  const keyList = Array.isArray(keys) ? keys : [keys];
  for (const store of lists) {
    if (!store || typeof store !== 'object') continue;
    for (const key of keyList) {
      const token = cleanText(key);
      if (!token) continue;
      if (store[token] === undefined || store[token] === null) continue;
      const text = String(store[token]).trim();
      if (text) return text;
    }
  }
  return '';
}

function resolveBindingValue(binding = {}, mergedData = {}, prefillSnapshot = {}) {
  const source = binding?.source || 'empty';
  const value = cleanText(binding?.value);
  const merged = mergedData && typeof mergedData === 'object' ? mergedData : {};
  const prefill = prefillSnapshot && typeof prefillSnapshot === 'object' ? prefillSnapshot : merged;
  switch (source) {
    case 'field':
      if (!value) return '';
      return merged[value] !== undefined && merged[value] !== null ? String(merged[value]) : '';
    case 'prefill':
      if (!value) return '';
      if (STUDENT_PREFILL_NAME_KEYS.includes(value)) {
        const studentName = firstNonEmptyPrefillLookup(STUDENT_PREFILL_NAME_KEYS, prefill, merged);
        if (studentName) return studentName;
      }
      if (prefill[value] !== undefined && prefill[value] !== null) return String(prefill[value]);
      if (merged[value] !== undefined && merged[value] !== null) return String(merged[value]);
      return '';
    case 'static':
      return value;
    case 'empty':
    default:
      return '';
  }
}

function resolveInputsForService(bindingRow, definition = {}, mergedData = {}, prefillSnapshot = {}) {
  const inputs = Array.isArray(definition?.inputs) ? definition.inputs : [];
  const bindings = bindingRow?.inputBindings && typeof bindingRow.inputBindings === 'object'
    ? bindingRow.inputBindings
    : {};
  const resolved = {};
  inputs.forEach((field) => {
    const id = cleanText(field?.id);
    if (!id) return;
    const binding = bindings[id] || { source: 'empty', value: '' };
    resolved[id] = resolveBindingValue(binding, mergedData, prefillSnapshot);
  });
  return resolved;
}

function resolveInputsForInstance(template = {}, definitionsByKey = {}, mergedData = {}, prefillSnapshot = {}) {
  const bindings = listActiveBindings(template);
  const out = new Map();
  bindings.forEach((row) => {
    const definition = definitionsByKey[row.serviceKey] || {};
    out.set(row.id, {
      bindingRow: row,
      inputs: resolveInputsForService(row, definition, mergedData, prefillSnapshot)
    });
  });
  return out;
}

function buildFieldMetaById(template = {}) {
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  const map = new Map();
  fields.forEach((field) => {
    const id = cleanText(field?.id);
    if (!id) return;
    map.set(id, {
      id,
      sharedAcrossStudents: field?.sharedAcrossStudents === true,
      readOnly: field?.readOnly === true
    });
  });
  return map;
}

function bindingRowUsesPrivateField(bindingRow = {}, fieldMetaById = new Map()) {
  const bindings = bindingRow?.inputBindings && typeof bindingRow.inputBindings === 'object'
    ? bindingRow.inputBindings
    : {};
  return Object.values(bindings).some((binding) => {
    if (cleanText(binding?.source).toLowerCase() !== 'field') return false;
    const fieldId = cleanText(binding?.value);
    if (!fieldId) return false;
    const meta = fieldMetaById.get(fieldId);
    if (!meta) return true;
    if (meta.sharedAcrossStudents === true) return false;
    // Read-only fields surface as matrix-wide/common values on Fill Reports, not per-student columns.
    if (meta.readOnly === true) return false;
    return true;
  });
}

function analyzeAiAssistContexts(template = {}) {
  const bindings = listActiveBindings(template);
  const fieldMetaById = buildFieldMetaById(template);
  const hasPrivateFieldBinding = bindings.some((row) => bindingRowUsesPrivateField(row, fieldMetaById));
  return {
    instanceAllowed: bindings.length > 0,
    matrixAllowed: bindings.length > 0 && !hasPrivateFieldBinding,
    matrixBlockedReason: hasPrivateFieldBinding
      ? 'AI Assist on Fill Reports is unavailable when a service input is bound to a private (per-student) field. Use Report Instance (V2) for that student.'
      : '',
    bindings,
    fieldMetaById
  };
}

function collectMatrixFieldValuesFromRenderedGroups(fieldLists = []) {
  const out = {};
  (Array.isArray(fieldLists) ? fieldLists : []).flat().forEach((field) => {
    const id = cleanText(field?.id);
    if (!id) return;
    if (field.value === undefined || field.value === null) return;
    out[id] = field.value;
  });
  return out;
}

function augmentPrefillFromTemplateFieldAnswers(prefill = {}, template = {}, answers = {}) {
  const out = { ...(prefill && typeof prefill === 'object' ? prefill : {}) };
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  fields.forEach((field) => {
    const prefillKey = cleanText(field?.prefillKey);
    const fieldId = cleanText(field?.id);
    if (!prefillKey || !fieldId) return;
    if (out[prefillKey] !== undefined && out[prefillKey] !== null && String(out[prefillKey]).trim() !== '') {
      return;
    }
    if (answers[fieldId] === undefined || answers[fieldId] === null) return;
    const text = String(answers[fieldId]).trim();
    if (text) out[prefillKey] = answers[fieldId];
  });
  return out;
}

function buildMatrixRowPrefillForAssist(row = {}, template = {}) {
  const rowAnswers = row?.answers && typeof row.answers === 'object' ? row.answers : {};
  const basePrefill = row?.prefillSnapshot && typeof row.prefillSnapshot === 'object'
    ? { ...row.prefillSnapshot }
  : {};
  const calcPrefill = row?.calculationPrefill && typeof row.calculationPrefill === 'object'
    ? row.calculationPrefill
    : {};
  let prefill = { ...basePrefill, ...calcPrefill };
  prefill = augmentPrefillFromTemplateFieldAnswers(prefill, template, rowAnswers);
  const studentName = cleanText(row?.studentName);
  if (studentName && !firstNonEmptyPrefillLookup(STUDENT_PREFILL_NAME_KEYS, prefill, rowAnswers)) {
    prefill.student_full_name = studentName;
  }
  return prefill;
}

function buildMatrixAiAssistDataSources(matrix = {}, template = {}, sharedAnswers = {}) {
  const shared = sharedAnswers && typeof sharedAnswers === 'object' ? sharedAnswers : {};
  const commonFieldAnswers = collectMatrixFieldValuesFromRenderedGroups([
    matrix?.commonFields,
    matrix?.commonFieldsTrailing
  ]);
  const sharedFieldAnswers = collectMatrixFieldValuesFromRenderedGroups([matrix?.sharedFields]);
  const rows = Array.isArray(matrix?.rows) ? matrix.rows : [];
  const row = rows.find((item) => (
    (item?.prefillSnapshot && Object.keys(item.prefillSnapshot).length > 0)
    || (item?.calculationPrefill && Object.keys(item.calculationPrefill).length > 0)
    || item?.studentName
  )) || rows[0] || null;
  const prefill = buildMatrixRowPrefillForAssist(row || {}, template);
  const rowAnswers = row?.answers && typeof row.answers === 'object' ? row.answers : {};
  const merged = resolveMatrixMergedData({
    template,
    sharedAnswers: { ...shared, ...sharedFieldAnswers, ...rowAnswers },
    commonFieldAnswers,
    prefillSnapshot: prefill
  });
  return { merged, prefill, matrixRowStudentId: cleanText(row?.studentId) };
}

function resolveMatrixMergedData({
  template = {},
  sharedAnswers = {},
  commonFieldAnswers = {},
  prefillSnapshot = {}
} = {}) {
  const merged = {};
  const shared = sharedAnswers && typeof sharedAnswers === 'object' ? sharedAnswers : {};
  const common = commonFieldAnswers && typeof commonFieldAnswers === 'object' ? commonFieldAnswers : {};
  const prefill = prefillSnapshot && typeof prefillSnapshot === 'object' ? prefillSnapshot : {};
  const fieldMeta = buildFieldMetaById(template);
  fieldMeta.forEach((meta, fieldId) => {
    if (meta.sharedAcrossStudents && Object.prototype.hasOwnProperty.call(shared, fieldId)) {
      merged[fieldId] = shared[fieldId];
    }
  });
  Object.assign(merged, common);
  Object.keys(prefill).forEach((key) => {
    if (merged[key] === undefined) merged[key] = prefill[key];
  });
  return merged;
}

function findBindingById(template = {}, bindingRowId = '') {
  const token = cleanText(bindingRowId);
  if (!token) return null;
  return listActiveBindings(template).find((row) => cleanText(row.id) === token) || null;
}

function extractReportOutputUi(output = {}) {
  const out = output && typeof output === 'object' ? output : {};
  const mode = cleanText(out.mode).toLowerCase() || 'markdown';
  const jsonSchema = out.jsonSchema && typeof out.jsonSchema === 'object' ? out.jsonSchema : null;
  const rawUi = jsonSchema && jsonSchema['x-reportUi'] && typeof jsonSchema['x-reportUi'] === 'object'
    ? jsonSchema['x-reportUi']
    : null;
  let reportUi = null;
  if (rawUi && Array.isArray(rawUi.sections)) {
    const sections = rawUi.sections.map((row) => {
      if (!row || typeof row !== 'object') return null;
      const resultKey = cleanText(row.resultKey);
      if (!resultKey) return null;
      const actions = Array.isArray(row.actions)
        ? row.actions.map((a) => cleanText(a).toLowerCase()).filter(Boolean)
        : [];
      return {
        resultKey,
        title: cleanText(row.title) || resultKey,
        actions,
        inputId: cleanText(row.inputId) || resultKey,
        valueField: cleanText(row.valueField) || '',
        changeTypeField: cleanText(row.changeTypeField) || 'changeType',
        changeSummaryField: cleanText(row.changeSummaryField) || 'changeSummary'
      };
    }).filter(Boolean);
    if (sections.length) {
      reportUi = {
        layout: cleanText(rawUi.layout) || 'sections',
        sections
      };
    }
  }
  return { outputMode: mode, reportUi };
}

function buildCatalogEntryFromBinding(bindingRow, definition = {}, registry = null, resolvedInputs = {}) {
  const reg = registry || getAiServiceByKey(bindingRow.serviceKey);
  if (!reg) return null;
  const configured = Boolean(definition?.prompt?.userPromptTemplate?.trim());
  const active = definition?.isActive !== false;
  if (!configured || !active) return null;
  const inputBindings = bindingRow?.inputBindings && typeof bindingRow.inputBindings === 'object'
    ? bindingRow.inputBindings
    : {};
  const outputPack = extractReportOutputUi(definition?.output);
  const outputs = sanitizeDefinitionOutputsForClient(definition);
  const reportUiFromOutputs = buildReportUiFromOutputs(outputs, definition?.output?.jsonSchema);
  const resolvedReportUi = reportUiFromOutputs || outputPack.reportUi;
  const displayUnits = buildAiAssistDisplayUnits(definition, resolvedReportUi);
  const outputBindings = bindingRow?.outputBindings && typeof bindingRow.outputBindings === 'object'
    ? bindingRow.outputBindings
    : {};
  return {
    bindingRowId: bindingRow.id,
    serviceKey: bindingRow.serviceKey,
    label: cleanText(bindingRow.label) || reg.label || bindingRow.serviceKey,
    description: reg.description || '',
    inputs: visibleInputsForAssistUi(definition, bindingRow),
    outputs,
    inputDefaults: resolvedInputs,
    inputBindings,
    outputBindings,
    outputMode: outputPack.outputMode,
    reportUi: resolvedReportUi,
    displayUnits,
    configured,
    active
  };
}

function sanitizeDefinitionInputsForClient(definition = {}) {
  const inputs = Array.isArray(definition?.inputs) ? definition.inputs : [];
  return inputs.map((field) => ({
    id: cleanText(field?.id),
    label: cleanText(field?.label) || cleanText(field?.id),
    type: cleanText(field?.type) || 'text',
    required: Boolean(field?.required),
    helpText: cleanText(field?.helpText),
    options: Array.isArray(field?.options) ? field.options : []
  })).filter((row) => row.id);
}

module.exports = {
  BINDING_SOURCES,
  normalizeAiServicesFromBody,
  normalizeStoredAiServices,
  validateAiServicesForTemplate,
  listActiveBindings,
  resolveBindingValue,
  resolveInputsForService,
  resolveInputsForInstance,
  sanitizeDefinitionInputsForClient,
  collectTemplateFieldIds,
  collectPrefillCatalogKeys,
  buildFieldMetaById,
  bindingRowUsesPrivateField,
  analyzeAiAssistContexts,
  buildMatrixRowPrefillForAssist,
  buildMatrixAiAssistDataSources,
  resolveMatrixMergedData,
  findBindingById,
  extractReportOutputUi,
  buildCatalogEntryFromBinding,
  visibleInputsForAssistUi,
  isInputHiddenFromAssist,
  definitionInputById
};