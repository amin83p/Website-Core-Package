'use strict';

const { requireCoreModule, resolveCoreRoot } = require('../../services/school/schoolCoreModuleResolver');
const fs = require('fs').promises;
const path = require('path');
const { queueWrite } = requireCoreModule('MVC/models/fileQueue');
const { runByRepositoryBackend } = requireCoreModule('MVC/repositories/backend/repositoryBackendSelector');
const { getMongoCollection } = requireCoreModule('MVC/infrastructure/mongo/mongoConnection');
const { normalizeMongoDocument } = requireCoreModule('MVC/repositories/backend/mongoRepositoryUtils');
const questionnaireService = require('../../services/school/postTrainingSurveyQuestionnaireService');

const dataPath = path.join(resolveCoreRoot(), 'data/school/postTrainingSurveyQuestionnaires.json');
const MONGO_COLLECTION = 'schoolPostTrainingSurveyQuestionnaires';
const MONGO_DOC_ID = 'post-training-survey-questionnaires';

const { DEFAULT_QUESTIONNAIRE } = questionnaireService;

function orgKey(activeOrgId) {
  const k = String(activeOrgId || '').trim();
  return k || 'SYSTEM';
}

function pickStoredFields(row) {
  if (!row || typeof row !== 'object') return {};
  return {
    version: row.version,
    questions: row.questions
  };
}

async function readFileParsed() {
  try {
    const raw = await fs.readFile(dataPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : { byOrgId: {} };
  } catch (err) {
    if (err.code === 'ENOENT') return { byOrgId: {} };
    throw err;
  }
}

async function readMongoDoc() {
  const collection = getMongoCollection(MONGO_COLLECTION);
  const row = normalizeMongoDocument(await collection.findOne({ id: MONGO_DOC_ID }));
  if (!row || typeof row !== 'object') return { byOrgId: {} };
  const byOrg = row.byOrgId && typeof row.byOrgId === 'object' ? row.byOrgId : {};
  return { byOrgId: byOrg };
}

function effectiveFromDoc(doc, activeOrgId) {
  const byOrg = doc.byOrgId && typeof doc.byOrgId === 'object' ? doc.byOrgId : {};
  const key = orgKey(activeOrgId);
  const row = byOrg[key];
  if (!row || typeof row !== 'object') {
    return questionnaireService.resolveQuestionnaire(DEFAULT_QUESTIONNAIRE);
  }
  return questionnaireService.resolveQuestionnaire(pickStoredFields(row));
}

async function getQuestionnaireForOrg(activeOrgId) {
  return runByRepositoryBackend({}, {
    json: async () => {
      const doc = await readFileParsed();
      return effectiveFromDoc(doc, activeOrgId);
    },
    mongo: async () => {
      const doc = await readMongoDoc();
      return effectiveFromDoc(doc, activeOrgId);
    }
  }, 'school.postTrainingSurveyQuestionnaire.getQuestionnaireForOrg');
}

function questionnaireChangedError() {
  const error = new Error('The survey questions changed. Reload the questionnaire and try again.');
  error.statusCode = 409;
  return error;
}

async function saveQuestionnaireForOrg(activeOrgId, patch, auditUserId) {
  const key = orgKey(activeOrgId);
  function prepareUpdate(doc) {
    const { version } = effectiveFromDoc(doc, activeOrgId);
    if (patch?.expectedVersion !== undefined && patch.expectedVersion !== version) {
      throw questionnaireChangedError();
    }
    const questionnaire = questionnaireService.normalizeQuestionnaireFromForm(patch, { currentVersion: version });
    const updatedAt = new Date().toISOString();
    const currentByOrgId = doc.byOrgId && typeof doc.byOrgId === 'object' ? doc.byOrgId : {};
    const byOrgId = {
      ...currentByOrgId,
      [key]: {
        ...questionnaire,
        audit: {
          lastUpdateUser: String(auditUserId || 'system'),
          lastUpdateDateTime: updatedAt
        }
      }
    };
    return { questionnaire, byOrgId, updatedAt };
  }

  return runByRepositoryBackend({}, {
    json: async () => queueWrite(async () => {
      const doc = await readFileParsed();
      const { questionnaire, byOrgId } = prepareUpdate(doc);
      await fs.mkdir(path.dirname(dataPath), { recursive: true });
      await fs.writeFile(dataPath, JSON.stringify({ ...doc, byOrgId }, null, 2), 'utf8');
      return questionnaire;
    }),
    mongo: async () => {
      const collection = getMongoCollection(MONGO_COLLECTION);
      const selector = { id: MONGO_DOC_ID };
      // Match the stored snapshot so simultaneous writes for different organizations are preserved.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const doc = await collection.findOne(selector);
        const { questionnaire, byOrgId, updatedAt } = prepareUpdate(doc || {});
        const update = { byOrgId, updatedAt };
        if (doc) {
          const original = doc.byOrgId === undefined ? { $exists: false } : { $eq: doc.byOrgId };
          const result = await collection.updateOne({ ...selector, byOrgId: original }, { $set: update });
          if (result.matchedCount) return questionnaire;
        } else {
          try {
            const result = await collection.updateOne(selector, { $setOnInsert: update }, { upsert: true });
            if (result.upsertedCount) return questionnaire;
          } catch (error) {
            if (error.code !== 11000) throw error;
          }
        }
      }
      throw questionnaireChangedError();
    }
  }, 'school.postTrainingSurveyQuestionnaire.saveQuestionnaireForOrg');
}

module.exports = {
  DEFAULT_QUESTIONNAIRE,
  getQuestionnaireForOrg,
  saveQuestionnaireForOrg,
  orgKey
};
