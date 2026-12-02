'use strict';

const path = require('path');
const { requireCoreModule } = require('../services/school/schoolCoreContracts');
const { SCHOOL_UPLOAD_FOLDERS } = require('../../config/accessConstants');
const uploadLimitsPolicyService = require('../services/school/uploadLimitsPolicyService');
const wisdomOfDayService = require('../services/school/wisdomOfDayService');
const uploadFactory = requireCoreModule('MVC/middleware/upload');
const adminAuthorityService = requireCoreModule('MVC/services/adminAuthorityService');

const WOTD_IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.bmp', '.svg']);
const WOTD_AUDIO_EXT = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.webm', '.aac', '.flac', '.mpeg', '.mpga']);

function wisdomOfDayFileFilter(req, file, cb) {
  if (adminAuthorityService.isSuperAdmin(req.user)) {
    return cb(null, true);
  }
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = String(file.mimetype || '').toLowerCase();
  if (mime.startsWith('image/') || WOTD_IMAGE_EXT.has(ext)) {
    return cb(null, true);
  }
  if (mime.startsWith('audio/') || WOTD_AUDIO_EXT.has(ext)) {
    return cb(null, true);
  }
  return cb(new Error('Wisdom of Day media must be an image or audio file.'));
}

function createUploader(maxFileSizeMb) {
  return uploadFactory(SCHOOL_UPLOAD_FOLDERS.WISDOM_OF_DAY, true, false, {
    maxFileSizeMb,
    fileFilter: wisdomOfDayFileFilter
  });
}

async function uploadWisdomOfDayMedia(req, res, next) {
  try {
    const orgId = wisdomOfDayService.getActiveOrgId(req.user);
    const kind = String(req.body?.kind || req.query?.kind || 'photo').toLowerCase() === 'audio' ? 'audio' : 'photo';
    const sectionKey = kind === 'audio' ? 'wisdomOfDayAudio' : 'wisdomOfDayPhoto';
    let maxMb = 3;
    try {
      maxMb = await uploadLimitsPolicyService.resolveMaxFileSizeMb(orgId, sectionKey);
    } catch (_) {
      maxMb = kind === 'audio' ? 3 : 2;
    }
    const uploader = createUploader(maxMb);
    return uploader.single('file')(req, res, next);
  } catch (error) {
    return next(error);
  }
}

function canAccessWisdomOfDayMedia(access) {
  if (!access) return false;
  if (access.adminFlags?.create || access.adminFlags?.update) return true;
  return Boolean(access.canCreateWords || access.canUpdateWords);
}

function requireWisdomOfDayMediaUploadAccess(req, res, next) {
  const access = req._wisdomOfDayAccess;
  if (!access) {
    return res.status(403).json({ status: 'error', message: 'You do not have permission to upload media.' });
  }
  const can = canAccessWisdomOfDayMedia(access);
  if (!can) {
    return res.status(403).json({ status: 'error', message: 'You do not have permission to upload Wisdom of Day media.' });
  }
  return next();
}

function requireWisdomOfDayMediaLibraryAccess(req, res, next) {
  return requireWisdomOfDayMediaUploadAccess(req, res, next);
}

module.exports = {
  uploadWisdomOfDayMedia,
  requireWisdomOfDayMediaUploadAccess,
  requireWisdomOfDayMediaLibraryAccess,
  canAccessWisdomOfDayMedia,
  wisdomOfDayFileFilter,
  createUploader
};