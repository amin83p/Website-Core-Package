'use strict';

const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/school/postTrainingSurveyController');
const {
  requireAuth,
  requireAccess,
  trackActionState,
  SECTIONS,
  OPERATIONS
} = require('./schoolRouteDependencies');

router.use(requireAuth);

const SURVEYS = SECTIONS.SCHOOL_STUDENT_SURVEYS;
const mutation = { requireToken: false, keepActive: true };

router.get('/',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ),
  ctrl.listSurveys);

router.get('/api/staff-assignees',
  requireAccess(SURVEYS, OPERATIONS.CREATE),
  trackActionState(SURVEYS, OPERATIONS.CREATE, { requireToken: false, keepActive: true }),
  ctrl.listStaffAssignees);

router.get('/api/planner/:studentId',
  requireAccess(SURVEYS, OPERATIONS.CREATE),
  trackActionState(SURVEYS, OPERATIONS.CREATE, { requireToken: false, keepActive: true }),
  ctrl.getPlannerPayload);

router.get('/api/swag-options',
  requireAccess(SURVEYS, OPERATIONS.CREATE),
  trackActionState(SURVEYS, OPERATIONS.CREATE, { requireToken: false, keepActive: true }),
  ctrl.listSwagOptionsApi);

router.get('/api/by-student/:studentId',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.listByStudent);

router.get('/api/email-settings',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.getPostTrainingSurveyEmailSettingsApi);

router.post('/api/email-settings',
  requireAccess(SURVEYS, OPERATIONS.UPDATE),
  trackActionState(SURVEYS, OPERATIONS.UPDATE, mutation),
  express.json(),
  ctrl.savePostTrainingSurveyEmailSettingsApi);

router.get('/api/email-templates',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.listEmailTemplatesApi);

router.post('/api/email-templates/preview',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.previewEmailTemplateApi);

router.get('/api/email-templates/:templateId',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.getEmailTemplateApi);

router.post('/api/email-templates',
  requireAccess(SURVEYS, OPERATIONS.UPDATE),
  trackActionState(SURVEYS, OPERATIONS.UPDATE, mutation),
  ctrl.createEmailTemplateApi);

router.post('/api/email-templates/:templateId',
  requireAccess(SURVEYS, OPERATIONS.UPDATE),
  trackActionState(SURVEYS, OPERATIONS.UPDATE, mutation),
  ctrl.updateEmailTemplateApi);

router.delete('/api/email-templates/:templateId',
  requireAccess(SURVEYS, OPERATIONS.UPDATE),
  trackActionState(SURVEYS, OPERATIONS.UPDATE, mutation),
  ctrl.deleteEmailTemplateApi);

router.post('/api',
  requireAccess(SURVEYS, OPERATIONS.CREATE),
  trackActionState(SURVEYS, OPERATIONS.CREATE, mutation),
  ctrl.createSurveyApi);

router.get('/api/update-reasons',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.getSurveyUpdateReasonsApi);

router.post('/api/update-reasons',
  requireAccess(SURVEYS, OPERATIONS.UPDATE),
  trackActionState(SURVEYS, OPERATIONS.UPDATE, mutation),
  ctrl.saveSurveyUpdateReasonsApi);

router.get('/api/questionnaire',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.getQuestionnaireApi);

router.get('/questionnaire/preview',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.showQuestionnairePreview);

router.get('/questionnaire/preview/swag',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.showQuestionnaireSwagPreview);

router.get('/questionnaire/preview/thank-you',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.showQuestionnaireThankYouPreview);

router.put('/api/questionnaire',
  requireAccess(SURVEYS, OPERATIONS.CREATE),
  trackActionState(SURVEYS, OPERATIONS.CREATE, mutation),
  express.json(),
  ctrl.saveQuestionnaireApi);

router.post('/api/:id/updates',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.UPDATE, mutation),
  express.json(),
  ctrl.addSurveyUpdateApi);

router.post('/api/:id/swag-address',
  requireAccess(SURVEYS, OPERATIONS.UPDATE),
  trackActionState(SURVEYS, OPERATIONS.UPDATE, mutation),
  express.json(),
  ctrl.updateSwagDeliveryAddressApi);

router.get('/api/:id/timeline/load-options',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.getSurveyTimelineLoadOptionsApi);

router.get('/api/:id/timeline',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.getSurveyTimelineApi);

router.get('/api/:id/email/status',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.getSurveyEmailStatusApi);

router.get('/api/:id/email/history/:outboxId/link',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.getSentSurveyEmailLinkApi);

router.post('/api/:id/email/preview',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  express.json(),
  ctrl.previewSurveyEmailApi);

router.post('/api/:id/email/send',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.UPDATE, mutation),
  express.json(),
  ctrl.sendSurveyEmailApi);

router.post('/api/:id/email/activate-copy',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.UPDATE, mutation),
  express.json(),
  ctrl.activateCopiedSurveyEmailApi);

router.post('/api/:id/assisted-response/save-progress',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.UPDATE, mutation),
  express.json(),
  ctrl.saveAssistedProgressApi);

router.post('/api/:id/assisted-response/save-swag-draft',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.UPDATE, mutation),
  express.json(),
  ctrl.saveAssistedSwagDraftApi);

router.post('/api/:id/assisted-response/complete',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.UPDATE, mutation),
  express.json(),
  ctrl.completeAssistedResponseApi);

router.post('/api/:id/assisted-response/swag',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.UPDATE, mutation),
  express.json(),
  ctrl.submitAssistedSwagApi);

router.get('/api/:id',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.getSurveyForEditApi);

router.post('/api/:id',
  requireAccess(SURVEYS, OPERATIONS.UPDATE),
  trackActionState(SURVEYS, OPERATIONS.UPDATE, mutation),
  ctrl.updateSurveyApi);

router.delete('/api/:id',
  requireAccess(SURVEYS, OPERATIONS.DELETE),
  trackActionState(SURVEYS, OPERATIONS.DELETE, mutation),
  ctrl.deleteSurveyApi);

router.post('/api/:id/mark-read',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, mutation),
  ctrl.markReadApi);

router.post('/api/:id/mark-swag-sent',
  requireAccess(SURVEYS, OPERATIONS.UPDATE),
  trackActionState(SURVEYS, OPERATIONS.UPDATE, mutation),
  ctrl.markSwagSentApi);

router.get('/new',
  requireAccess(SURVEYS, OPERATIONS.CREATE),
  trackActionState(SURVEYS, OPERATIONS.CREATE, { requireToken: false, keepActive: true }),
  ctrl.showNewForm);

router.get('/:id/assisted-response/swag',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ),
  ctrl.showAssistedSwag);

router.get('/:id/assisted-response',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ),
  ctrl.showAssistedResponse);

router.get('/:id/print-address',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.printSurveyAddress);

router.get('/:id/print',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.printSurvey);

router.get('/:id',
  requireAccess(SURVEYS, OPERATIONS.READ),
  trackActionState(SURVEYS, OPERATIONS.READ),
  ctrl.showDetail);

module.exports = router;
