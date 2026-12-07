'use strict';

const path = require('path');
const crypto = require('crypto');
const { requireCoreModule } = require('./schoolCoreContracts');

const coreFilesService = requireCoreModule('MVC/services/coreFilesService');
const uploadStorage = requireCoreModule('MVC/services/uploadStorageService');

const IMAGE_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.bmp', '.svg', '.ico'
]);
const DEFAULT_FOLDER = 'school/settings/email_templates';

function cleanText(value = '', max = 260) {
  const text = String(value ?? '').replace(/\0/g, '').trim();
  if (!text) return '';
  return text.length > max ? text.slice(0, max) : text;
}

function normalizeFolder(value = '') {
  const raw = String(value ?? '').replace(/\\/g, '/').trim();
  if (!raw || raw === '/') return '';
  const parts = raw.split('/').filter(Boolean);
  if (parts.some((part) => part === '..')) {
    const error = new Error('Invalid media folder.');
    error.statusCode = 400;
    throw error;
  }
  return parts
    .filter((part) => part !== '.')
    .map((part) => cleanText(part, 200))
    .filter(Boolean)
    .join('/');
}

function resolveScopeKey(user = null) {
  const activeOrgId = cleanText(user?.activeOrgId, 120).replace(/^ORG_/i, '');
  return activeOrgId && activeOrgId.toUpperCase() !== 'SYSTEM' ? activeOrgId : 'GLOBAL';
}

function scopeFolder(scopeKey = '') {
  const token = cleanText(scopeKey, 120).toUpperCase();
  return token === 'GLOBAL' ? 'GLOBAL' : `ORG_${token.replace(/^ORG_/, '')}`;
}

function inferMimeType(fileName = '') {
  const ext = path.extname(cleanText(fileName, 260)).toLowerCase();
  const map = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.heic': 'image/heic',
    '.bmp': 'image/bmp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
  };
  return map[ext] || '';
}

function isImageEntry(entry = {}) {
  const fileName = cleanText(entry.name, 260);
  const mimeType = cleanText(entry.mimeType || entry.mimetype, 120).toLowerCase();
  return mimeType.startsWith('image/') || IMAGE_EXTENSIONS.has(path.extname(fileName).toLowerCase());
}

function buildMediaRow(entry = {}, scopeKey = '', currentFolder = '') {
  const fileName = cleanText(entry.name, 260);
  const relativePath = [currentFolder, fileName].filter(Boolean).join('/');
  const digest = crypto.createHash('md5').update(`${scopeKey}/${relativePath}`).digest('hex');
  const url = uploadStorage.uploadsUrlForParts(scopeKey, currentFolder, fileName);
  return {
    id: `SETTINGS_LIB_${digest}`,
    name: fileName,
    originalName: fileName,
    filename: fileName,
    path: url,
    url,
    mimeType: cleanText(entry.mimeType || entry.mimetype, 120) || inferMimeType(fileName),
    size: Number(entry.size || 0) || 0,
    uploadDate: entry.modified ? new Date(entry.modified).toISOString() : '',
    source: 'school_settings_library'
  };
}

function buildParentFolder(currentFolder = '') {
  const parts = normalizeFolder(currentFolder).split('/').filter(Boolean);
  return parts.length > 1 ? parts.slice(0, -1).join('/') : '';
}

async function listMediaLibrary({ user, folder = DEFAULT_FOLDER } = {}) {
  const scopeKey = resolveScopeKey(user);
  const currentFolder = normalizeFolder(folder);
  const entries = await coreFilesService.listDirectoryByScope({
    scopeKey,
    relativeDir: currentFolder
  });
  const folders = [];
  const results = [];

  (Array.isArray(entries) ? entries : []).forEach((entry) => {
    const name = cleanText(entry?.name, 260);
    if (!name) return;
    if (entry.isDir) {
      folders.push({
        name,
        path: [currentFolder, name].filter(Boolean).join('/')
      });
      return;
    }
    if (isImageEntry(entry)) results.push(buildMediaRow(entry, scopeKey, currentFolder));
  });

  folders.sort((left, right) => left.name.localeCompare(right.name));
  results.sort((left, right) => String(right.uploadDate || '').localeCompare(String(left.uploadDate || '')));

  return {
    status: 'success',
    message: results.length ? `Loaded ${results.length} image file(s).` : 'No image files found in this folder.',
    results,
    folders,
    scopeFolder: scopeFolder(scopeKey),
    currentFolder,
    parentFolder: buildParentFolder(currentFolder),
    defaultFolder: DEFAULT_FOLDER,
    defaults: { pageSize: 30 }
  };
}

async function uploadMedia({ user, folder = DEFAULT_FOLDER, files = [] } = {}) {
  const scopeKey = resolveScopeKey(user);
  const currentFolder = normalizeFolder(folder);
  const inputFiles = Array.isArray(files) ? files.filter(Boolean) : [];
  const results = [];

  for (const file of inputFiles) {
    const originalName = cleanText(file.originalname || file.filename, 260);
    if (!originalName || !isImageEntry({ name: originalName, mimeType: file.mimetype })) {
      const error = new Error('Only image files can be uploaded from the email template image picker.');
      error.statusCode = 400;
      throw error;
    }
    const saved = await uploadStorage.saveBuffer({
      scopeKey,
      relativeDir: currentFolder,
      fileName: originalName,
      originalName,
      mimeType: cleanText(file.mimetype, 120) || inferMimeType(originalName) || 'application/octet-stream',
      buffer: file.buffer
    });
    results.push({
      id: `SETTINGS_UPLOAD_${crypto.randomBytes(8).toString('hex')}`,
      name: saved.fileName || originalName,
      originalName: saved.originalName || originalName,
      filename: saved.fileName || originalName,
      url: saved.url || saved.path,
      path: saved.path || saved.url,
      mimeType: saved.mimeType || file.mimetype || inferMimeType(originalName),
      size: Number(saved.size || file.size || 0) || 0,
      uploadDate: new Date().toISOString(),
      source: 'school_settings_upload'
    });
  }

  return {
    status: 'success',
    message: results.length ? `Uploaded ${results.length} image file(s).` : 'No files were uploaded.',
    results,
    currentFolder,
    scopeFolder: scopeFolder(scopeKey)
  };
}

module.exports = {
  IMAGE_EXTENSIONS,
  DEFAULT_FOLDER,
  normalizeFolder,
  resolveScopeKey,
  listMediaLibrary,
  uploadMedia
};
