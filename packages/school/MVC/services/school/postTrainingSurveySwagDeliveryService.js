'use strict';

const surveyService = require('./postTrainingSurveyService');
const surveyAccess = require('./postTrainingSurveyUpdateAccessService');
const surveyActivity = require('./postTrainingSurveyActivityService');
const schoolDataService = require('./schoolDataService');
const schoolSwagService = require('./schoolSwagService');
const personAccess = require('./schoolPersonAccessService');
const studentProfileLinks = require('./schoolStudentProfileLinkService');
const { collectLabeledContactAddresses } = require('./studentContactInfoHubService');
const { requireDeliveryAddress } = require('../../models/school/postTrainingSurveyDeliveryAddress');
const responseRepository = require('../../repositories/school/postTrainingSurveyResponseRepository');

function deliveryError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function getSelectedSwagImage(survey, reqUser) {
  const itemId = survey.studentResponse?.swagOffer?.selection?.itemId;
  if (!itemId) return '';
  try {
    const item = await schoolSwagService.getSwagById(itemId, survey.orgId, reqUser);
    return surveyService.listSwagImages(item)[0]?.url || '';
  } catch (_) {
    return '';
  }
}

async function getStudentFile(survey, reqUser, ipAddress) {
  if (!survey.studentId) return null;
  try {
    if (!await studentProfileLinks.evaluateCanOpenStudentProfile(reqUser, ipAddress)) return null;
    const student = await schoolDataService.getDataById('students', survey.studentId, reqUser);
    if (!student || String(student.orgId) !== String(survey.orgId)) return null;
    const person = student.personId ? await personAccess.getPersonById({ reqUser, personId: student.personId }) : null;
    const addresses = collectLabeledContactAddresses(person || student);
    return { href: studentProfileLinks.buildStudentEditUrl(student.id), addresses };
  } catch (_) {
    return null;
  }
}

async function updateDeliveryAddress(surveyId, orgId, reqUser, body, ipAddress) {
  const survey = await surveyService.getSurveyById(surveyId, orgId, reqUser, { ipAddress });
  const access = await surveyAccess.evaluateSurveyUpdateAccess(reqUser, survey, ipAddress);
  if (!access.canManageSurveySwagDelivery) {
    throw deliveryError(403, 'You do not have permission to edit this delivery address.');
  }
  const deliveryAddress = requireDeliveryAddress(body.deliveryAddress);
  const expectedVersion = body.deliveryAddressVersion;
  const saved = await responseRepository.updateResponse(surveyId, orgId, (current) => {
    const offer = current.studentResponse?.swagOffer;
    if (!offer?.selection) return null;
    if (expectedVersion !== (offer.deliveryAddressVersion ?? 0)) {
      throw deliveryError(409, 'The delivery address has changed. Reload the survey before editing it again.');
    }
    const at = new Date().toISOString();
    const actor = surveyActivity.resolveActorFromUser(reqUser);
    return {
      studentResponse: {
        ...current.studentResponse,
        swagOffer: { ...offer, deliveryAddress, deliveryAddressVersion: expectedVersion + 1 }
      },
      activityLog: surveyActivity.appendActivityLog(current.activityLog, {
        ...actor,
        at,
        type: 'survey_swag_address',
        title: 'SWAG delivery address updated'
      }),
      audit: { ...current.audit, lastUpdateUser: actor.actorUserId, lastUpdateDateTime: at }
    };
  });
  if (!saved) throw deliveryError(404, 'This survey has no SWAG selection.');
  return saved.studentResponse.swagOffer.deliveryAddress;
}

module.exports = { getSelectedSwagImage, getStudentFile, updateDeliveryAddress };
