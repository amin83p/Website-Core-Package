const multer = require('multer');
const path = require('path');
const coreFilesService = require('../services/coreFilesService');
const uploadStorageService = require('../services/uploadStorageService');
const adminAuthorityService = require('../services/adminAuthorityService');

// Define a strict allowlist of safe extensions and MIME types
const ALLOWED_EXTENSIONS = new Set([
  // Images
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic',
  // Documents
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.csv', '.rtf', '.md',
  // Archives (if needed, though often risky, keeping common ones)
  '.zip', '.rar', '.7z', '.tar', '.gz'
]);

const ALLOWED_MIME_TYPES = new Set([
  // Images
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic',
  // Documents
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/csv',
  'text/markdown',
  'text/x-markdown',
  'application/rtf',
  // Archives
  'application/zip',
  'application/x-rar-compressed',
  'application/x-7z-compressed',
  'application/x-tar',
  'application/gzip'
]);

function formatUploadMiddlewareError(error, req) {
  if (!error) return 'Upload failed.';
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      const routeLimitMb = Number(req?.uploadLimitMbForError);
      if (Number.isFinite(routeLimitMb) && routeLimitMb > 0) {
        const kind = String(req?.uploadKindForError || '').toLowerCase();
        const label = kind === 'audio' ? 'Audio' : kind === 'photo' ? 'Photo' : 'File';
        return `${label} must be ${routeLimitMb} MB or smaller.`;
      }
      const limitMb = Number.isFinite(Number(error.limit)) && Number(error.limit) > 0
        ? Math.round(Number(error.limit) / (1024 * 1024))
        : coreFilesService.getMaxUploadFileMb();
      return `One or more files exceed the upload limit of ${limitMb} MB per file.`;
    }
    if (error.code === 'LIMIT_FILE_COUNT') return 'Too many files were selected for upload.';
    if (error.code === 'LIMIT_UNEXPECTED_FILE') return 'Unexpected upload field. Please select files again.';
    return error.message || `Upload failed (${error.code}).`;
  }
  return error.message || String(error) || 'Upload failed.';
}

// Upload factory (compatibility adapter signature preserved)
function upload(fixedCategory = 'misc', isDynamic = false, forceGlobal = false, uploadOptions = {}) {
  const options = uploadOptions && typeof uploadOptions === 'object' ? uploadOptions : {};
  const parsedMaxMb = Number.parseInt(String(options.maxFileSizeMb ?? '').trim(), 10);
  const maxFileMb = Number.isFinite(parsedMaxMb) && parsedMaxMb > 0
    ? parsedMaxMb
    : coreFilesService.getMaxUploadFileMb();
  const storage = multer.diskStorage({
    destination: (req, file, cb) => {
      try {
        const destination = coreFilesService.resolveUploadDestination({
          fixedCategory,
          isDynamic,
          forceGlobal,
          req
        });
        cb(null, destination.fullPath);
      } catch (error) {
        cb(error);
      }
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname);
      const base = path.basename(file.originalname, ext);
      const cleanBase = base.replace(/[^a-zA-Z0-9_-]/g, '_');
      const unique = Date.now();
      cb(null, `${cleanBase}_${unique}${ext}`);
    }
  });

  const defaultFileFilter = (req, file, cb) => {
    const isSuperAdmin = adminAuthorityService.isSuperAdmin(req.user);

    if (isSuperAdmin) {
      return cb(null, true);
    }

    const ext = path.extname(file.originalname).toLowerCase();
    const mimeType = file.mimetype;

    if (ext === '.pdf') {
      return cb(null, true);
    }

    if (ALLOWED_EXTENSIONS.has(ext) && ALLOWED_MIME_TYPES.has(mimeType)) {
      return cb(null, true);
    }

    return cb(new Error(`File type not allowed. Allowed types: Images, Documents, Archives. Attempted to upload: ${ext} (${mimeType})`));
  };

  const fileFilter = typeof options.fileFilter === 'function' ? options.fileFilter : defaultFileFilter;

  const uploader = multer({
    storage,
    limits: { fileSize: maxFileMb * 1024 * 1024 },
    fileFilter
  });

  const originalUploadMethods = {
    single: uploader.single.bind(uploader),
    array: uploader.array.bind(uploader),
    fields: uploader.fields.bind(uploader),
    any: uploader.any.bind(uploader),
    none: uploader.none.bind(uploader)
  };

  function wrapUploadMethod(methodName) {
    return (...args) => {
      const originalMethod = originalUploadMethods[methodName];
      if (typeof originalMethod !== 'function') {
        throw new Error(`Unsupported multer method: ${methodName}`);
      }
      const baseMiddleware = originalMethod(...args);
      return (req, res, next) => {
        baseMiddleware(req, res, async (error) => {
          if (error) {
            const wantsJson = Boolean(req.headers['x-ajax-request'])
              || String(req.originalUrl || req.url || '').toLowerCase().includes('/files/upload');
            if (wantsJson && !res.headersSent) {
              return res.status(400).json({
                status: 'error',
                message: formatUploadMiddlewareError(error, req)
              });
            }
            return next(error);
          }
          try {
            await uploadStorageService.persistMulterUploads({
              category: fixedCategory,
              req
            });
            return next();
          } catch (mirrorError) {
            await coreFilesService.deleteUploadedFiles(req).catch(() => {});
            const wantsJson = Boolean(req.headers['x-ajax-request'])
              || String(req.headers['x-requested-with'] || '').toLowerCase() === 'xmlhttprequest';
            if (wantsJson && !res.headersSent) {
              const statusCode = Number(mirrorError?.statusCode);
              const status = Number.isFinite(statusCode) && statusCode >= 400 ? statusCode : 500;
              return res.status(status).json({
                status: 'error',
                message: mirrorError?.message || 'Upload mirroring failed.'
              });
            }
            return next(mirrorError);
          }
        });
      };
    };
  }

  uploader.single = wrapUploadMethod('single');
  uploader.array = wrapUploadMethod('array');
  uploader.fields = wrapUploadMethod('fields');
  uploader.any = wrapUploadMethod('any');
  uploader.none = wrapUploadMethod('none');

  return uploader;
}

async function deleteUploadedFiles(req) {
  return coreFilesService.deleteUploadedFiles(req);
}

function cleanupUploadedFileOnFail(req, res, next) {
  const runCleanup = async () => {
    if (res.statusCode >= 400) {
      await coreFilesService.deleteUploadedFiles(req).catch(() => {});
    }
  };
  res.on('finish', runCleanup);
  res.on('close', runCleanup);
  next();
}

upload.getUploadedFilePaths = (req) => coreFilesService.getUploadedFilePaths(req);
upload.deleteFilePaths = (filePaths) => coreFilesService.deleteFilePaths(filePaths);
upload.deleteUploadedFiles = deleteUploadedFiles;
upload.cleanupUploadedFileOnFail = cleanupUploadedFileOnFail;
upload.getStoredFilePath = (file) => coreFilesService.getStoredFilePath(file);
upload.getStoredFileUrl = (file) => coreFilesService.getStoredFileUrl(file);

module.exports = upload;
