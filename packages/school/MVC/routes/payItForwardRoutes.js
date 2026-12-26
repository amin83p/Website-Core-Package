const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/school/payItForwardController');
const {
  requireAuth,
  requireAccess,
  trackActionState,
  SECTIONS,
  OPERATIONS
} = require('./schoolRouteDependencies');
const {
  uploadPayItForwardMedia,
  requirePayItForwardMediaUploadAccess
} = require('../middleware/payItForwardUploadMiddleware');
const { attachPayItForwardAccess } = require('./payItForwardRouteGuards');

const SECTION = SECTIONS.SCHOOL_PAY_IT_FORWARD;

router.use(requireAuth);
router.use(attachPayItForwardAccess);

const mutationActionState = Object.freeze({
  requireToken: true,
  keepActive: true,
  allowOperationTokenFallback: true,
  allowSectionTokenFallback: true,
  allowInactiveTokenFallback: true
});

router.get('/',
  requireAccess(SECTION, OPERATIONS.READ_ALL),
  trackActionState(SECTION, OPERATIONS.READ_ALL),
  ctrl.showList);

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

router.post('/api/:id/delete',
  requireAccess(SECTION, OPERATIONS.DELETE),
  trackActionState(SECTION, OPERATIONS.DELETE, { requireToken: false, keepActive: true }),
  ctrl.deleteEntry);

router.get('/api/media/library',
  requirePayItForwardMediaUploadAccess,
  trackActionState(SECTION, OPERATIONS.UPDATE, { requireToken: false, keepActive: true }),
  ctrl.listMediaLibrary);

router.post('/api/media/upload',
  requirePayItForwardMediaUploadAccess,
  uploadPayItForwardMedia,
  trackActionState(SECTION, OPERATIONS.UPDATE, { requireToken: false, keepActive: true }),
  ctrl.uploadMedia);

router.get('/api/gallery-settings',
  requireAccess(SECTION, OPERATIONS.UPDATE),
  trackActionState(SECTION, OPERATIONS.UPDATE, { requireToken: false, keepActive: true }),
  ctrl.getGallerySettings);

router.put('/api/gallery-settings',
  requireAccess(SECTION, OPERATIONS.UPDATE),
  trackActionState(SECTION, OPERATIONS.UPDATE, mutationActionState),
  ctrl.saveGallerySettings);

module.exports = router;