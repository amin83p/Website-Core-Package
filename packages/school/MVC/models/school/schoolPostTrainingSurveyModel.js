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
  cleanId,
  buildAudit
} = require('./libraryEntityCommon');

const POST_TRAINING_SURVEY_STATUSES = Object.freeze(['new', 'read']);

const dataPath = path.join(resolveCoreRoot(), 'data/school/postTrainingSurveys.json');

function normalizeEnum(value, allowed, fallback) {
  const token = cleanString(value, { max: 40, allowEmpty: true }).toLowerCase();
  return allowed.includes(token) ? token : fallback;
}

function normalizeInstructorRow(row = {}) {
  const personId = cleanId(row?.personId, { max: 120, allowEmpty: true });
  const name = cleanString(row?.name, { max: 200, allowEmpty: true });
  const classId = cleanId(row?.classId, { max: 120, allowEmpty: true });
  const enrollmentPeriodId = cleanId(row?.enrollmentPeriodId, { max: 120, allowEmpty: true });
  const key = cleanString(row?.key, { max: 200, allowEmpty: true })
    || (personId ? `pid:${personId}` : `name:${name}|class:${classId}`);
  return {
    key,
    personId,
    name,
    classId,
    enrollmentPeriodId,
    included: row?.included !== false
  };
}

function normalizeProgramRow(row = {}) {
  const programId = cleanId(row?.programId, { max: 120, allowEmpty: true });
  const programLabel = cleanString(row?.programLabel, { max: 300, allowEmpty: true });
  const instructors = (Array.isArray(row?.instructors) ? row.instructors : []).map(normalizeInstructorRow);
  return { programId, programLabel, instructors };
}

function normalizeStoredSurvey(row = {}) {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    id: cleanString(row.id, { max: 80, allowEmpty: false }),
    orgId: cleanString(row.orgId, { max: 80, allowEmpty: false }),
    studentId: cleanString(row.studentId, { max: 120, allowEmpty: false }),
    studentNameSnapshot: cleanString(row.studentNameSnapshot, { max: 300, allowEmpty: true }),
    status: normalizeEnum(row.status, POST_TRAINING_SURVEY_STATUSES, 'new'),
    assigneePersonId: cleanId(row.assigneePersonId, { max: 120, allowEmpty: true }),
    assigneeNameSnapshot: cleanString(row.assigneeNameSnapshot, { max: 300, allowEmpty: true }),
    createdByPersonId: cleanId(row.createdByPersonId, { max: 120, allowEmpty: true }),
    createdByNameSnapshot: cleanString(row.createdByNameSnapshot, { max: 300, allowEmpty: true }),
    readAt: cleanString(row.readAt, { max: 40, allowEmpty: true }),
    readByPersonId: cleanId(row.readByPersonId, { max: 120, allowEmpty: true }),
    programs: (Array.isArray(row.programs) ? row.programs : []).map(normalizeProgramRow),
    audit: row.audit && typeof row.audit === 'object' ? row.audit : {}
  };
}

function sanitizeInput(input = {}) {
  const programs = (Array.isArray(input.programs) ? input.programs : []).map(normalizeProgramRow);
  return {
    orgId: cleanString(input.orgId, { max: 80, allowEmpty: false }),
    studentId: cleanString(input.studentId, { max: 120, allowEmpty: false }),
    studentNameSnapshot: cleanString(input.studentNameSnapshot, { max: 300, allowEmpty: true }),
    status: normalizeEnum(input.status, POST_TRAINING_SURVEY_STATUSES, 'new'),
    assigneePersonId: cleanId(input.assigneePersonId, { max: 120, allowEmpty: false }),
    assigneeNameSnapshot: cleanString(input.assigneeNameSnapshot, { max: 300, allowEmpty: true }),
    createdByPersonId: cleanId(input.createdByPersonId, { max: 120, allowEmpty: true }),
    createdByNameSnapshot: cleanString(input.createdByNameSnapshot, { max: 300, allowEmpty: true }),
    readAt: cleanString(input.readAt, { max: 40, allowEmpty: true }),
    readByPersonId: cleanId(input.readByPersonId, { max: 120, allowEmpty: true }),
    programs
  };
}

async function ensureDataFile() {
  fsSync.mkdirSync(path.dirname(dataPath), { recursive: true });
  if (!fsSync.existsSync(dataPath)) fsSync.writeFileSync(dataPath, '[]');
}

async function getAllPostTrainingSurveys() {
  await ensureDataFile();
  const content = await fs.readFile(dataPath, 'utf8');
  let parsed = [];
  try {
    parsed = JSON.parse(String(content || '[]').replace(/^\uFEFF/, '') || '[]');
  } catch (_) {
    parsed = [];
  }
  return Array.isArray(parsed) ? parsed.map(normalizeStoredSurvey) : [];
}

async function getPostTrainingSurveyById(id) {
  const rows = await getAllPostTrainingSurveys();
  return rows.find((row) => String(row.id) === String(id)) || null;
}

async function addPostTrainingSurvey(payload) {
  return queueWrite(async () => {
    const rows = await getAllPostTrainingSurveys();
    const sanitized = sanitizeInput(payload);
    if (!sanitized.assigneePersonId) throw new Error('Assignee is required.');
    const existingIds = rows.map((row) => String(row.id || '')).filter(Boolean);
    const userId = String(payload?.audit?.createUser || 'SYSTEM');
    const created = {
      id: await resolveJsonEntityCreateId({
        requestedId: payload?.id,
        existingIds,
        allocate: (opts) => schoolCatalogEntityIdService.allocateUniquePostTrainingSurveyId(opts)
      }),
      ...sanitized,
      audit: buildAudit(payload?.audit, userId)
    };
    rows.push(created);
    await fs.writeFile(dataPath, JSON.stringify(rows, null, 2));
    return created;
  });
}

async function updatePostTrainingSurvey(id, payload) {
  return queueWrite(async () => {
    const rows = await getAllPostTrainingSurveys();
    const index = rows.findIndex((row) => String(row.id) === String(id));
    if (index < 0) throw new Error('Post training survey not found.');
    const current = rows[index];
    const sanitized = sanitizeInput({ ...current, ...payload, orgId: current.orgId });
    const userId = String(payload?.audit?.lastUpdateUser || 'SYSTEM');
    rows[index] = {
      ...current,
      ...sanitized,
      orgId: current.orgId,
      audit: buildAudit({ ...current.audit, lastUpdateUser: userId }, userId)
    };
    await fs.writeFile(dataPath, JSON.stringify(rows, null, 2));
    return rows[index];
  });
}

module.exports = {
  POST_TRAINING_SURVEY_STATUSES,
  getAllPostTrainingSurveys,
  getPostTrainingSurveyById,
  addPostTrainingSurvey,
  updatePostTrainingSurvey,
  normalizeStoredSurvey,
  sanitizeInput,
  normalizeProgramRow,
  normalizeInstructorRow
};