'use strict';

const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/school/postTrainingSurveyController');

router.use('/respond/:token', ctrl.setStudentSurveyHeaders);
router.get('/respond/:token', ctrl.showPublicSurveyResponse);
router.get('/respond/:token/questionnaire', ctrl.getPublicQuestionnaireApi);
router.post('/respond/:token/verify', express.json(), ctrl.verifyPublicSurveyApi);
router.post('/respond/:token/complete', express.json(), ctrl.completePublicSurveyApi);
router.post('/respond/:token/save-progress', express.json(), ctrl.savePublicSurveyProgressApi);
router.post('/respond/:token/save-swag-draft', express.json(), ctrl.savePublicSwagDraftApi);
router.get('/respond/:token/swag', ctrl.showPublicSurveySwag);
router.post('/respond/:token/swag', express.json(), ctrl.submitPublicSurveySwagApi);

module.exports = router;
