'use strict';

const express = require('express');
const router = express.Router();
const swagCtrl = require('../controllers/school/schoolSwagController');
const inventoryCtrl = require('../controllers/school/schoolSwagInventoryController');
const { uploadSwagImage } = require('../middleware/swagUploadMiddleware');
const {
  requireAuth,
  requireAccess,
  trackActionState,
  SECTIONS,
  OPERATIONS
} = require('./schoolRouteDependencies');

router.use(requireAuth);

const SWAG = SECTIONS.SCHOOL_SWAG;
const INVENTORY = SECTIONS.SCHOOL_SWAG_INVENTORY;

const mutation = { requireToken: true, keepActive: true };

router.get('/',
  requireAccess(SWAG, OPERATIONS.READ_ALL),
  trackActionState(SWAG, OPERATIONS.READ_ALL),
  swagCtrl.listSwag);

router.get('/new',
  requireAccess(SWAG, OPERATIONS.CREATE),
  trackActionState(SWAG, OPERATIONS.CREATE),
  swagCtrl.showCreateForm);

router.post('/new',
  requireAccess(SWAG, OPERATIONS.CREATE),
  trackActionState(SWAG, OPERATIONS.CREATE, mutation),
  swagCtrl.saveSwag);

router.get('/edit/:id',
  requireAccess(SWAG, OPERATIONS.UPDATE),
  trackActionState(SWAG, OPERATIONS.UPDATE),
  swagCtrl.showEditForm);

router.post('/edit/:id',
  requireAccess(SWAG, OPERATIONS.UPDATE),
  trackActionState(SWAG, OPERATIONS.UPDATE, mutation),
  swagCtrl.saveSwag);

router.delete('/delete/:id',
  requireAccess(SWAG, OPERATIONS.DELETE),
  trackActionState(SWAG, OPERATIONS.DELETE, mutation),
  swagCtrl.deleteSwag);

router.get('/delete/:id',
  requireAccess(SWAG, OPERATIONS.DELETE),
  trackActionState(SWAG, OPERATIONS.DELETE),
  swagCtrl.deleteSwag);

router.get('/api/:id/option-usage',
  requireAccess(SWAG, OPERATIONS.READ),
  swagCtrl.getOptionUsage);

router.post('/api/images/upload',
  requireAccess(SWAG, OPERATIONS.CREATE),
  trackActionState(SWAG, OPERATIONS.CREATE, { requireToken: false, keepActive: true }),
  uploadSwagImage,
  swagCtrl.uploadImage);

router.get('/inventory',
  requireAccess(INVENTORY, OPERATIONS.READ_ALL),
  trackActionState(INVENTORY, OPERATIONS.READ_ALL),
  inventoryCtrl.listInventory);

router.get('/inventory/api/swag-options',
  requireAccess(INVENTORY, OPERATIONS.READ),
  inventoryCtrl.listSwagPicker);

router.post('/inventory/api/transactions',
  requireAccess(INVENTORY, OPERATIONS.CREATE),
  trackActionState(INVENTORY, OPERATIONS.CREATE, mutation),
  inventoryCtrl.createTransaction);

module.exports = router;