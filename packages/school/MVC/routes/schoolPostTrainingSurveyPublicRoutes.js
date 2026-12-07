'use strict';

const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/school/postTrainingSurveyController');

router.get('/respond/:token', ctrl.showPublicSurveyResponse);
router.post('/respond/:token/verify', express.json(), ctrl.verifyPublicSurveyApi);
router.post('/respond/:token/complete', express.json(), ctrl.completePublicSurveyApi);

module.exports = router;
