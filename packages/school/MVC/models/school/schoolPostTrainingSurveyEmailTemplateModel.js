'use strict';

const { requireCoreModule, resolveCoreRoot } = require('../../services/school/schoolCoreModuleResolver');
const fs = require('fs').promises;
const fsSync = require('fs');
const path = require('path');
const { queueWrite } = requireCoreModule('MVC/models/fileQueue');
const schoolCatalogEntityIdService = require('../../services/school/schoolCatalogEntityIdService');
const { resolveJsonEntityCreateId } = require('../../services/school/schoolJsonEntityCreateIdService');
const {
  cleanString,
  cleanBoolean,
  buildAudit
} = require('./libraryEntityCommon');

const dataPath = path.join(resolveCoreRoot(), 'data/school/postTrainingSurveyEmailTemplates.json');

const MAX_NAME = 200;
const MAX_SUBJECT = 500;
const MAX_BODY = 20000;
const MAX_DESCRIPTION = 2000;

function normalizeStoredTemplate(row = {}) {
  return {
    id: cleanString(row.id, { max: 80, allowEmpty: false }),
    orgId: cleanString(row.orgId, { max: 80, allowEmpty: false }),
    name: cleanString(row.name, { max: MAX_NAME, allowEmpty: false }),
    subjectTemplate: cleanString(row.subjectTemplate, { max: MAX_SUBJECT, allowEmpty: true }),
    bodyTextTemplate: cleanString(row.bodyTextTemplate, { max: MAX_BODY, allowEmpty: true }),
    bodyHtmlTemplate: cleanString(row.bodyHtmlTemplate, { max: MAX_BODY, allowEmpty: true }),
    description: cleanString(row.description, { max: MAX_DESCRIPTION, allowEmpty: true }),
    active: cleanBoolean(row.active, true),
    audit: row.audit && typeof row.audit === 'object' ? row.audit : {}
  };
}

function sanitizeInput(input = {}) {
  const orgId = cleanString(input.orgId, { max: 80, allowEmpty: false });
  const name = cleanString(input.name, { max: MAX_NAME, allowEmpty: false });
  if (!orgId) throw new Error('Organization is required.');
  if (!name) throw new Error('Template name is required.');
  return {
    orgId,
    name,
    subjectTemplate: cleanString(input.subjectTemplate, { max: MAX_SUBJECT, allowEmpty: true }),
    bodyTextTemplate: cleanString(input.bodyTextTemplate, { max: MAX_BODY, allowEmpty: true }),
    bodyHtmlTemplate: cleanString(input.bodyHtmlTemplate, { max: MAX_BODY, allowEmpty: true }),
    description: cleanString(input.description, { max: MAX_DESCRIPTION, allowEmpty: true }),
    active: cleanBoolean(input.active, true)
  };
}

async function ensureDataFile() {
  fsSync.mkdirSync(path.dirname(dataPath), { recursive: true });
  if (!fsSync.existsSync(dataPath)) fsSync.writeFileSync(dataPath, '[]');
}

async function getAllPostTrainingSurveyEmailTemplates() {
  await ensureDataFile();
  const content = await fs.readFile(dataPath, 'utf8');
  let parsed = [];
  try {
    parsed = JSON.parse(String(content || '[]').replace(/^\uFEFF/, '') || '[]');
  } catch (_) {
    parsed = [];
  }
  return Array.isArray(parsed) ? parsed.map(normalizeStoredTemplate) : [];
}

async function getPostTrainingSurveyEmailTemplateById(id) {
  const rows = await getAllPostTrainingSurveyEmailTemplates();
  return rows.find((row) => String(row.id) === String(id)) || null;
}

async function addPostTrainingSurveyEmailTemplate(payload) {
  return queueWrite(async () => {
    const rows = await getAllPostTrainingSurveyEmailTemplates();
    const sanitized = sanitizeInput(payload);
    const existingIds = rows.map((row) => String(row.id || '')).filter(Boolean);
    const userId = String(payload?.audit?.createUser || 'SYSTEM');
    const created = {
      id: await resolveJsonEntityCreateId({
        requestedId: payload?.id,
        existingIds,
        allocate: (opts) => schoolCatalogEntityIdService.allocateUniquePostTrainingSurveyEmailTemplateId(opts)
      }),
      ...sanitized,
      audit: buildAudit(payload?.audit, userId)
    };
    rows.push(created);
    await fs.writeFile(dataPath, JSON.stringify(rows, null, 2));
    return created;
  });
}

async function updatePostTrainingSurveyEmailTemplate(id, payload) {
  return queueWrite(async () => {
    const rows = await getAllPostTrainingSurveyEmailTemplates();
    const index = rows.findIndex((row) => String(row.id) === String(id));
    if (index < 0) throw new Error('Email template not found.');
    const sanitized = sanitizeInput({ ...rows[index], ...payload });
    const userId = String(payload?.audit?.lastUpdateUser || 'SYSTEM');
    const updated = {
      ...rows[index],
      ...sanitized,
      id: rows[index].id,
      audit: {
        ...rows[index].audit,
        ...buildAudit(payload?.audit, userId),
        createUser: rows[index].audit?.createUser,
        createDateTime: rows[index].audit?.createDateTime
      }
    };
    rows[index] = updated;
    await fs.writeFile(dataPath, JSON.stringify(rows, null, 2));
    return updated;
  });
}

async function deletePostTrainingSurveyEmailTemplate(id) {
  return queueWrite(async () => {
    const rows = await getAllPostTrainingSurveyEmailTemplates();
    const index = rows.findIndex((row) => String(row.id) === String(id));
    if (index < 0) throw new Error('Email template not found.');
    const removed = rows[index];
    rows.splice(index, 1);
    await fs.writeFile(dataPath, JSON.stringify(rows, null, 2));
    return removed;
  });
}

module.exports = {
  MAX_NAME,
  MAX_SUBJECT,
  MAX_BODY,
  getAllPostTrainingSurveyEmailTemplates,
  getPostTrainingSurveyEmailTemplateById,
  addPostTrainingSurveyEmailTemplate,
  updatePostTrainingSurveyEmailTemplate,
  deletePostTrainingSurveyEmailTemplate,
  normalizeStoredTemplate,
  sanitizeInput
};