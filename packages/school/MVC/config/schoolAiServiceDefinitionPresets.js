'use strict';

/**
 * Placeholder preset files (storage: mongodb) — runtime definitions come from MongoDB.
 * Sync scripts and tests use schoolAiServiceDefinitionSeeds.js instead.
 */

const fs = require('fs');
const path = require('path');

const PRESET_DIR = path.join(__dirname, 'schoolAiServiceDefinitionPresets');
const presetCache = new Map();

function isStubPreset(preset) {
  if (!preset || typeof preset !== 'object') return true;
  if (String(preset.storage || '').toLowerCase() === 'mongodb') return true;
  return !String(preset.prompt?.userPromptTemplate || '').trim()
    && !String(preset.prompt?.systemPrompt || '').trim();
}

function listPresetServiceKeys() {
  if (!fs.existsSync(PRESET_DIR)) return [];
  return fs.readdirSync(PRESET_DIR)
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -5));
}

function loadPresetFile(serviceKey = '') {
  const key = String(serviceKey || '').trim();
  if (!key) return null;
  if (presetCache.has(key)) return presetCache.get(key);
  const filePath = path.join(PRESET_DIR, `${key}.json`);
  if (!fs.existsSync(filePath)) {
    presetCache.set(key, null);
    return null;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    presetCache.set(key, parsed);
    return parsed;
  } catch (_) {
    presetCache.set(key, null);
    return null;
  }
}

function getDefinitionPreset(serviceKey = '') {
  const preset = loadPresetFile(serviceKey);
  if (isStubPreset(preset)) return null;
  const output = preset.output && typeof preset.output === 'object'
    ? JSON.parse(JSON.stringify(preset.output))
    : {};
  const outputs = Array.isArray(preset.outputs)
    ? preset.outputs.map((row) => ({
      ...row,
      options: Array.isArray(row.options) ? [...row.options] : [],
      actions: Array.isArray(row.actions) ? [...row.actions] : []
    }))
    : [];
  return {
    inputs: Array.isArray(preset.inputs)
      ? preset.inputs.map((row) => ({ ...row, options: Array.isArray(row.options) ? [...row.options] : [] }))
      : [],
    outputs,
    prompt: preset.prompt && typeof preset.prompt === 'object' ? { ...preset.prompt } : {},
    output
  };
}

function getPresetJsonSchema(serviceKey = '') {
  const preset = loadPresetFile(serviceKey);
  if (isStubPreset(preset)) return null;
  const schema = preset?.output?.jsonSchema;
  return schema && typeof schema === 'object' ? schema : null;
}

module.exports = {
  PRESET_DIR,
  listPresetServiceKeys,
  loadPresetFile,
  getDefinitionPreset,
  getPresetJsonSchema,
  isStubPreset
};