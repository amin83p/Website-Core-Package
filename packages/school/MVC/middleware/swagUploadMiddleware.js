'use strict';

const path = require('path');
const { requireCoreModule } = require('../services/school/schoolCoreContracts');
const { SCHOOL_UPLOAD_FOLDERS } = require('../../config/accessConstants');
const uploadLimitsPolicyService = require('../services/school/uploadLimitsPolicyService');
const uploadFactory = requireCoreModule('MVC/middleware/upload');

const SWAG_IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.bmp', '.svg']);

function swagImageFileFilter(req, file, cb) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = String(file.mimetype || '').toLowerCase();
  if (mime.startsWith('image/') || SWAG_IMAGE_EXT.has(ext)) return cb(null, true);
  return cb(new Error('Swag images must be image files.'));
}

async function uploadSwagImage(req, res, next) {
  try {
    const orgId = String(req.user?.activeOrgId || req.user?.orgId || '').trim();
    let maxMb = 5;
    try {
      maxMb = await uploadLimitsPolicyService.resolveMaxFileSizeMb(orgId, 'swagImage');
    } catch (_) {
      maxMb = 5;
    }
    const uploader = uploadFactory(SCHOOL_UPLOAD_FOLDERS.SWAG_IMAGE, true, false, {
      maxFileSizeMb: maxMb,
      fileFilter: swagImageFileFilter
    });
    return uploader.single('file')(req, res, next);
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  uploadSwagImage
};