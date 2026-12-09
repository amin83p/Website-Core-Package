'use strict';

const { requireCoreModule } = require('../../services/school/schoolCoreContracts');
const surveyModel = require('../../models/school/schoolPostTrainingSurveyModel');
const { clearSchoolCountCache } = require('../../services/school/schoolPaginationUtils');
const { runByRepositoryBackend } = requireCoreModule('MVC/repositories/backend/repositoryBackendSelector');
const { getMongoCollection } = requireCoreModule('MVC/infrastructure/mongo/mongoConnection');
const { resolveMongoIdFilter, normalizeMongoDocument } = requireCoreModule('MVC/repositories/backend/mongoRepositoryUtils');

const COLLECTION_NAME = 'schoolPostTrainingSurveys';
const RESPONSE_FIELDS = [
  'status',
  'completedAt',
  'completionSource',
  'studentResponse',
  'assistedCollectDraft',
  'assistedSwagDraft',
  'publicInviteDraft',
  'activePublicInvitation',
  'activityLog',
  'audit',
  'offerSwagAfterCompletion',
  'eligibleSwagIds'
];

async function updateResponse(surveyId, orgId, buildPatch) {
  function patchForOrg(survey) {
    return survey?.orgId === String(orgId) ? buildPatch(survey) : null;
  }

  const updated = await runByRepositoryBackend({}, {
    json: () => surveyModel.updatePostTrainingSurvey(surveyId, null, { buildPatch: patchForOrg }),
    mongo: async () => {
      const collection = getMongoCollection(COLLECTION_NAME);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const raw = await collection.findOne(resolveMongoIdFilter(surveyId));
        if (!raw) return null;
        const patch = patchForOrg(surveyModel.normalizeStoredSurvey(normalizeMongoDocument(raw)));
        if (!patch) return null;

        const filter = { _id: raw._id, orgId: raw.orgId };
        for (const field of RESPONSE_FIELDS) {
          filter[field] = Object.hasOwn(raw, field) ? { $eq: raw[field] } : { $exists: false };
        }
        const updated = await collection.findOneAndUpdate(filter, { $set: patch }, { returnDocument: 'after' });
        if (updated) return surveyModel.normalizeStoredSurvey(normalizeMongoDocument(updated));
      }
      const error = new Error('The survey changed while saving. Please try again.');
      error.statusCode = 409;
      throw error;
    }
  }, 'school.postTrainingSurvey.updateResponse');
  if (updated) clearSchoolCountCache();
  return updated;
}

module.exports = { updateResponse };
