'use strict';

/**
 * Maintenance-only service definition seeds (Mongo sync scripts and tests).
 * Runtime must use MongoDB schoolAiServiceDefinitions — not these files.
 */

const fs = require('fs');
const path = require('path');

const SEED_DIR = path.join(__dirname, '../../scripts/maintenance/ai-service-definition-seeds');
const seedCache = new Map();

function listSeedServiceKeys() {
  if (!fs.existsSync(SEED_DIR)) return [];
  return fs.readdirSync(SEED_DIR)
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -5));
}

function loadDefinitionSeedFile(serviceKey = '') {
  const key = String(serviceKey || '').trim();
  if (!key) return null;
  if (seedCache.has(key)) return seedCache.get(key);
  const filePath = path.join(SEED_DIR, `${key}.json`);
  if (!fs.existsSync(filePath)) {
    seedCache.set(key, null);
    return null;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    seedCache.set(key, parsed);
    return parsed;
  } catch (_) {
    seedCache.set(key, null);
    return null;
  }
}

function getDefinitionSeed(serviceKey = '') {
  const preset = loadDefinitionSeedFile(serviceKey);
  if (!preset || typeof preset !== 'object') return null;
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
    output,
    invokeOptions: preset.invokeOptions && typeof preset.invokeOptions === 'object'
      ? { ...preset.invokeOptions }
      : undefined
  };
}

module.exports = {
  SEED_DIR,
  listSeedServiceKeys,
  loadDefinitionSeedFile,
  getDefinitionSeed
};