'use strict';

const path = require('path');
const { requireCoreModule } = require('../services/school/schoolCoreContracts');
const { SCHOOL_UPLOAD_FOLDERS } = require('../../config/accessConstants');
const uploadLimitsPolicyService = require('../services/school/uploadLimitsPolicyService');
const payItForwardService = require('../services/school/payItForwardService');
const payItForwardGallerySettingsService = require('../services/school/payItForwardGallerySettingsService');
const uploadFactory = requireCoreModule('MVC/middleware/upload');
const adminAuthorityService = requireCoreModule('MVC/services/adminAuthorityService');

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.bmp', '.svg']);
const AUDIO_EXT = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.webm', '.aac', '.flac', '.mpeg', '.mpga']);

function payItForwardFileFilter(req, file, cb) {
  if (adminAuthorityService.isSuperAdmin(req.user)) {
    return cb(null, true);
  }
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = String(file.mimetype || '').toLowerCase();
  if (mime.startsWith('image/') || IMAGE_EXT.has(ext)) {
    return cb(null, true);
  }
  if (mime.startsWith('audio/') || AUDIO_EXT.has(ext)) {
    return cb(null, true);
  }
  return cb(new Error('Pay It Forward media must be an image or audio file.'));
}

function createUploader(maxFileSizeMb) {
  return uploadFactory(SCHOOL_UPLOAD_FOLDERS.PAY_IT_FORWARD, true, false, {
    maxFileSizeMb,
    fileFilter: payItForwardFileFilter
  });
}

async function uploadPayItForwardMedia(req, res, next) {
  try {
    const orgId = payItForwardService.getActiveOrgId(req.user);
    const kind = String(req.body?.kind || req.query?.kind || 'photo').toLowerCase() === 'audio' ? 'audio' : 'photo';
    const sectionKey = kind === 'audio' ? 'payItForwardAudio' : 'payItForwardPhoto';
    let maxMb = kind === 'audio' ? 2 : 1;
    try {
      if (kind === 'audio') {
        maxMb = await payItForwardGallerySettingsService.resolveAudioMaxFileMbForOrg(orgId, maxMb);
      } else {
        maxMb = await uploadLimitsPolicyService.resolveMaxFileSizeMb(orgId, sectionKey);
      }
    } catch (_) {
      maxMb = kind === 'audio' ? 2 : 1;
    }
    req.uploadLimitMbForError = maxMb;
    req.uploadKindForError = kind;
    const uploader = createUploader(maxMb);
    return uploader.single('file')(req, res, next);
  } catch (error) {
    return next(error);
  }
}

function canAccessPayItForwardMedia(access) {
  if (!access) return false;
  if (access.adminFlags?.create || access.adminFlags?.update) return true;
  return Boolean(access.canCreate || access.canUpdate);
}

function requirePayItForwardMediaUploadAccess(req, res, next) {
  const access = req._payItForwardAccess;
  if (!access) {
    return res.status(403).json({ status: 'error', message: 'You do not have permission to upload media.' });
  }
  if (!canAccessPayItForwardMedia(access)) {
    return res.status(403).json({ status: 'error', message: 'You do not have permission to upload Pay It Forward media.' });
  }
  return next();
}

module.exports = {
  uploadPayItForwardMedia,
  requirePayItForwardMediaUploadAccess,
  canAccessPayItForwardMedia
};