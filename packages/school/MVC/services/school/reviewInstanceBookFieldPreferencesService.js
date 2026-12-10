'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');
const userSettingsService = requireCoreModule('MVC/services/userSettingsService');
const { toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const SETTING_KEY = 'school.reviewInstanceBook.hiddenFieldsByTemplate';
const MAX_TEMPLATE_KEYS = 200;
const MAX_HIDDEN_FIELDS_PER_TEMPLATE = 500;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeUserId(userId) {
  return toPublicId(userId);
}

function normalizeTemplateId(templateId) {
  return toPublicId(templateId) || String(templateId || '').trim();
}

function normalizeHiddenFieldIds(value) {
  const list = Array.isArray(value) ? value : [];
  const seen = new Set();
  const next = [];
  list.forEach((entry) => {
    const id = String(entry || '').trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    next.push(id);
  });
  return next.slice(0, MAX_HIDDEN_FIELDS_PER_TEMPLATE);
}

function normalizeHiddenFieldsByTemplate(value) {
  if (!isPlainObject(value)) return {};
  const next = {};
  const keys = Object.keys(value).slice(0, MAX_TEMPLATE_KEYS);
  keys.forEach((key) => {
    const templateId = normalizeTemplateId(key);
    if (!templateId) return;
    const hiddenFieldIds = normalizeHiddenFieldIds(value[key]);
    if (hiddenFieldIds.length) next[templateId] = hiddenFieldIds;
  });
  return next;
}

function createService(deps = {}) {
  const settingsService = deps.userSettingsService || userSettingsService;

  async function getHiddenFieldsByTemplate(userId, options = {}) {
    const normalizedUserId = normalizeUserId(userId);
    if (!normalizedUserId) return {};
    const stored = await settingsService.getSetting(
      normalizedUserId,
      SETTING_KEY,
      {},
      options
    );
    return normalizeHiddenFieldsByTemplate(stored);
  }

  async function getHiddenFieldIds(userId, templateId, options = {}) {
    const normalizedTemplateId = normalizeTemplateId(templateId);
    if (!normalizedTemplateId) return [];
    const map = await getHiddenFieldsByTemplate(userId, options);
    return normalizeHiddenFieldIds(map[normalizedTemplateId]);
  }

  async function saveHiddenFieldIds(userId, templateId, hiddenFieldIds, actor = null, options = {}) {
    const normalizedUserId = normalizeUserId(userId);
    if (!normalizedUserId) {
      throw new Error('User ID is required for review instance field preferences.');
    }
    const normalizedTemplateId = normalizeTemplateId(templateId);
    if (!normalizedTemplateId) {
      throw new Error('Template ID is required for review instance field preferences.');
    }
    const nextHidden = normalizeHiddenFieldIds(hiddenFieldIds);
    const currentMap = await getHiddenFieldsByTemplate(normalizedUserId, options);
    const nextMap = { ...currentMap };
    if (nextHidden.length) nextMap[normalizedTemplateId] = nextHidden;
    else delete nextMap[normalizedTemplateId];
    await settingsService.setSetting(
      normalizedUserId,
      SETTING_KEY,
      normalizeHiddenFieldsByTemplate(nextMap),
      actor || normalizedUserId,
      options
    );
    return nextHidden;
  }

  return {
    SETTING_KEY,
    normalizeHiddenFieldIds,
    normalizeHiddenFieldsByTemplate,
    getHiddenFieldsByTemplate,
    getHiddenFieldIds,
    saveHiddenFieldIds
  };
}

const service = createService();

module.exports = {
  ...service,
  createService
};