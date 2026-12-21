const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/school/wisdomOfDayController');
const {
  requireAuth,
  requireAccess,
  trackActionState,
  SECTIONS,
  OPERATIONS
} = require('./schoolRouteDependencies');
const {
  uploadWisdomOfDayMedia,
  requireWisdomOfDayMediaUploadAccess,
  requireWisdomOfDayMediaLibraryAccess
} = require('../middleware/wisdomOfDayUploadMiddleware');
const { attachWisdomOfDayAccess } = require('./wisdomOfDayRouteGuards');
const SECTION = SECTIONS.SCHOOL_WISDOM_OF_THE_DAY;

router.use(requireAuth);
router.use(attachWisdomOfDayAccess);

const mutationActionState = Object.freeze({
  requireToken: true,
  keepActive: true,
  allowOperationTokenFallback: true,
  allowSectionTokenFallback: true,
  allowInactiveTokenFallback: true
});

router.get('/',
  requireAccess(SECTION, OPERATIONS.READ),
  trackActionState(SECTION, OPERATIONS.READ),
  ctrl.showList);

router.get('/review',
  requireAccess(SECTION, OPERATIONS.RESOLVE),
  trackActionState(SECTION, OPERATIONS.RESOLVE),
  ctrl.showReviewList);

router.get('/new',
  requireAccess(SECTION, OPERATIONS.CREATE),
  trackActionState(SECTION, OPERATIONS.CREATE),
  ctrl.showNewForm);

router.post('/new',
  requireAccess(SECTION, OPERATIONS.CREATE),
  trackActionState(SECTION, OPERATIONS.CREATE, mutationActionState),
  ctrl.createEntry);

router.get('/edit/:id',
  requireAccess(SECTION, OPERATIONS.UPDATE),
  trackActionState(SECTION, OPERATIONS.UPDATE),
  ctrl.showEditForm);

router.post('/edit/:id',
  requireAccess(SECTION, OPERATIONS.UPDATE),
  trackActionState(SECTION, OPERATIONS.UPDATE, mutationActionState),
  ctrl.updateEntry);

router.get('/detail/:id',
  requireAccess(SECTION, OPERATIONS.READ),
  (req, res) => {
    const id = encodeURIComponent(String(req.params.id || '').trim());
    return res.redirect(302, `/school/wisdom-of-day?openEntry=${id}`);
  });

router.post('/api/review-search',
  requireAccess(SECTION, OPERATIONS.RESOLVE),
  trackActionState(SECTION, OPERATIONS.RESOLVE, { requireToken: false, keepActive: true }),
  ctrl.postReviewSearch);

router.get('/api/display-schedule',
  requireAccess(SECTION, OPERATIONS.CONFIGURE),
  trackActionState(SECTION, OPERATIONS.CONFIGURE, { requireToken: false, keepActive: true }),
  ctrl.getDisplaySchedule);

router.put('/api/display-schedule',
  requireAccess(SECTION, OPERATIONS.CONFIGURE),
  trackActionState(SECTION, OPERATIONS.CONFIGURE, { requireToken: false, keepActive: true }),
  ctrl.putDisplaySchedule);

router.get('/api/display-schedule/picker',
  requireAccess(SECTION, OPERATIONS.CONFIGURE),
  trackActionState(SECTION, OPERATIONS.CONFIGURE, { requireToken: false, keepActive: true }),
  ctrl.getDisplaySchedulePicker);

router.get('/api/display-schedule/suggested',
  requireAccess(SECTION, OPERATIONS.CONFIGURE),
  trackActionState(SECTION, OPERATIONS.CONFIGURE, { requireToken: false, keepActive: true }),
  ctrl.getDisplayScheduleSuggested);

router.get('/api/display-schedule/assignment-proposal',
  requireAccess(SECTION, OPERATIONS.CONFIGURE),
  trackActionState(SECTION, OPERATIONS.CONFIGURE, { requireToken: false, keepActive: true }),
  ctrl.getDisplayScheduleAssignmentProposal);

router.post('/api/display-schedule/assignment-proposal/apply',
  requireAccess(SECTION, OPERATIONS.CONFIGURE),
  trackActionState(SECTION, OPERATIONS.CONFIGURE, { requireToken: true, keepActive: true }),
  ctrl.postDisplayScheduleAssignmentApply);

router.get('/api/:id/detail',
  requireAccess(SECTION, OPERATIONS.READ),
  trackActionState(SECTION, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.getEntryDetail);

router.get('/api/:id/public-feedback',
  requireAccess(SECTION, OPERATIONS.READ),
  trackActionState(SECTION, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.getEntryPublicFeedback);

router.get('/api/:id/review-detail',
  requireAccess(SECTION, OPERATIONS.RESOLVE),
  trackActionState(SECTION, OPERATIONS.RESOLVE, { requireToken: false, keepActive: true }),
  ctrl.getReviewDetail);

router.post('/api/:id/submit',
  requireAccess(SECTION, OPERATIONS.UPDATE),
  trackActionState(SECTION, OPERATIONS.UPDATE, { requireToken: false, keepActive: true }),
  ctrl.submitEntry);

router.post('/api/:id/approve',
  requireAccess(SECTION, OPERATIONS.RESOLVE),
  trackActionState(SECTION, OPERATIONS.RESOLVE, { requireToken: false, keepActive: true }),
  ctrl.approveEntry);

router.post('/api/:id/reject',
  requireAccess(SECTION, OPERATIONS.RESOLVE),
  trackActionState(SECTION, OPERATIONS.RESOLVE, { requireToken: false, keepActive: true }),
  ctrl.rejectEntry);

router.post('/api/:id/reopen',
  requireAccess(SECTION, OPERATIONS.RESOLVE),
  trackActionState(SECTION, OPERATIONS.RESOLVE, { requireToken: false, keepActive: true }),
  ctrl.reopenEntry);

router.post('/api/:id/hold',
  requireAccess(SECTION, OPERATIONS.RESOLVE),
  trackActionState(SECTION, OPERATIONS.RESOLVE, { requireToken: false, keepActive: true }),
  ctrl.holdEntry);

router.post('/api/:id/archive',
  requireAccess(SECTION, OPERATIONS.RESOLVE),
  trackActionState(SECTION, OPERATIONS.RESOLVE, { requireToken: false, keepActive: true }),
  ctrl.archiveEntry);

router.post('/api/:id/delete',
  requireAccess(SECTION, OPERATIONS.DELETE),
  trackActionState(SECTION, OPERATIONS.DELETE, { requireToken: false, keepActive: true }),
  ctrl.deleteEntry);

router.get('/api/media/library',
  requireWisdomOfDayMediaLibraryAccess,
  trackActionState(SECTION, OPERATIONS.UPDATE, { requireToken: false, keepActive: true }),
  ctrl.listMediaLibrary);

router.post('/api/media/upload',
  requireWisdomOfDayMediaUploadAccess,
  uploadWisdomOfDayMedia,
  trackActionState(SECTION, OPERATIONS.UPDATE, { requireToken: false, keepActive: true }),
  ctrl.uploadMedia);

router.get('/api/daily',
  requireAccess(SECTION, OPERATIONS.READ),
  trackActionState(SECTION, OPERATIONS.READ, { keepActive: true }),
  ctrl.getDailyWidgetPayload);

router.post('/api/occasion-suggestions',
  requireAccess(SECTION, OPERATIONS.READ),
  trackActionState(SECTION, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.postOccasionSuggestions);

router.get('/api/holiday-year/:year',
  requireAccess(SECTION, OPERATIONS.READ),
  trackActionState(SECTION, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.getHolidayYearForPicker);

router.post('/api/:id/clear-display-suggestion',
  requireAccess(SECTION, OPERATIONS.RESOLVE),
  trackActionState(SECTION, OPERATIONS.RESOLVE, { requireToken: false, keepActive: true }),
  ctrl.clearDisplaySuggestionAction);

router.get('/api/contributor-users',
  requireAccess(SECTION, OPERATIONS.READ),
  trackActionState(SECTION, OPERATIONS.READ, { requireToken: false, keepActive: true }),
  ctrl.listContributorUsers);

router.post('/api/check-duplicate',
  requireAccess(SECTION, OPERATIONS.CREATE),
  trackActionState(SECTION, OPERATIONS.CREATE, { requireToken: false, keepActive: true }),
  ctrl.checkDuplicateQuote);

router.post('/api/ai-autofill',
  trackActionState(SECTION, OPERATIONS.UPDATE, { requireToken: false, keepActive: true }),
  ctrl.postAiAutofill);

module.exports = router;