'use strict';

const path = require('path');
const crypto = require('crypto');
const { requireCoreModule } = require('./schoolCoreContracts');

const coreFilesService = requireCoreModule('MVC/services/coreFilesService');
const uploadStorage = requireCoreModule('MVC/services/uploadStorageService');
const settingService = requireCoreModule('MVC/services/settingService');

const { SCHOOL_UPLOAD_FOLDERS } = require('../../../config/accessConstants');
const ROOT_PAY_IT_FORWARD = SCHOOL_UPLOAD_FOLDERS.PAY_IT_FORWARD;
const ROOT_WORD_OF_DAY = 'school/word-of-day';
const ROOT_WISDOM_OF_DAY = 'school/wisdom-of-day';

const DAILY_MEDIA_ROOTS = Object.freeze([ROOT_WORD_OF_DAY, ROOT_WISDOM_OF_DAY]);

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.bmp', '.svg']);
const AUDIO_EXT = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.webm', '.aac', '.flac', '.mpeg', '.mpga']);

function cleanText(value = '', max = 260) {
  const text = String(value ?? '').replace(/\0/g, '').trim();
  if (!text) return '';
  return text.length > max ? text.slice(0, max) : text;
}

function normalizeRelativeFolder(raw = '') {
  return String(raw || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((part) => cleanText(part, 200))
    .filter(Boolean)
    .join('/');
}

function resolveOrgScopeKey(user = null) {
  const token = String(user?.activeOrgId || '').trim();
  if (!token || token.toUpperCase() === 'SYSTEM') return '';
  return token;
}

function buildScopeUploadPrefix(scopeKey = '') {
  const token = String(scopeKey || '').trim().toUpperCase();
  if (!token) return '';
  return `/uploads/ORG_${token.replace(/^ORG_/, '')}`;
}

function encodeUploadWebPath(uploadPath = '') {
  const normalized = String(uploadPath || '').replace(/\\/g, '/').replace(/\/+/g, '/').trim();
  if (!normalized) return '';
  return normalized
    .split('/')
    .map((part, index) => (index === 0 ? part : encodeURIComponent(part)))
    .join('/');
}

function resolveDefaultPageSize() {
  const raw = Number.parseInt(String(settingService.getValue('app', 'defaultPageSize') || ''), 10);
  if (!Number.isFinite(raw) || raw <= 0) return 30;
  return Math.max(5, Math.min(500, raw));
}

function isFolderUnderAllowedRoots(folder = '') {
  const normalized = normalizeRelativeFolder(folder);
  if (!normalized) return true;
  return DAILY_MEDIA_ROOTS.some((root) => normalized === root || normalized.startsWith(`${root}/`));
}

function resolveLibraryFolder(rawFolder = '') {
  const normalized = normalizeRelativeFolder(rawFolder);
  if (!normalized) return ROOT_WORD_OF_DAY;
  if (isFolderUnderAllowedRoots(normalized)) return normalized;
  if (normalized.startsWith('school/')) {
    return normalized;
  }
  return `${ROOT_WORD_OF_DAY}/${normalized}`.replace(/\/+/g, '/');
}

function getParentFolder(currentFolder = '') {
  const folder = normalizeRelativeFolder(currentFolder);
  if (!folder || !folder.includes('/')) return '';
  return folder.split('/').slice(0, -1).join('/');
}

function fileMatchesMediaKind(entry = {}, mediaKind = '') {
  const kind = String(mediaKind || '').toLowerCase();
  if (!kind || kind === 'any') return true;
  const mime = cleanText(entry.mimeType || entry.mimetype, 120).toLowerCase();
  const ext = path.extname(cleanText(entry.name, 260)).toLowerCase();
  if (kind === 'image' || kind === 'photo') {
    return mime.startsWith('image/') || IMAGE_EXT.has(ext);
  }
  if (kind === 'audio') {
    return mime.startsWith('audio/') || AUDIO_EXT.has(ext);
  }
  return true;
}

function buildLibraryRow(entry = {}, scopeKey = '', currentFolder = '') {
  const fileName = cleanText(entry.name);
  const folder = normalizeRelativeFolder(currentFolder);
  const uploadPath = `${buildScopeUploadPrefix(scopeKey)}/${[folder, fileName].filter(Boolean).join('/')}`.replace(/\/+/g, '/');
  const digest = crypto.createHash('md5').update(uploadPath).digest('hex');
  const webUrl = cleanText(entry.url) || encodeUploadWebPath(uploadPath);
  return {
    id: `LIB_${digest}`,
    name: fileName,
    originalName: cleanText(entry.originalName) || fileName,
    filename: fileName,
    path: uploadPath,
    url: webUrl,
    mimeType: cleanText(entry.mimeType || entry.mimetype),
    size: Number(entry.size || 0) || 0,
    uploadDate: entry.modified ? new Date(entry.modified).toISOString() : '',
    source: 'daily_feature_library'
  };
}

// Pay It Forward uploads use one flat folder, separate from the two daily features.
// Never let the picker folder parameter choose the directory or organization.
function payItForwardScope(user) {
  const scopeKey = resolveOrgScopeKey(user);
  if (!scopeKey || scopeKey.toUpperCase() === 'GLOBAL') {
    throw Object.assign(new Error('Select an organization to browse Pay It Forward media.'), { statusCode: 403 });
  }
  return scopeKey;
}

async function listPayItForwardFiles(scopeKey) {
  const files = await coreFilesService.listDirectoryByScope({ scopeKey, relativeDir: ROOT_PAY_IT_FORWARD });
  return files.filter((file) => file && !file.isDir && file.name && !/[\\/]/.test(file.name))
    .map((file) => buildLibraryRow({ ...file, url: '' }, scopeKey, ROOT_PAY_IT_FORWARD));
}

async function listPayItForwardMediaLibrary(user, kind) {
  const files = await listPayItForwardFiles(payItForwardScope(user));
  const results = files.filter((file) => fileMatchesMediaKind(file, kind))
    .sort((a, b) => b.uploadDate.localeCompare(a.uploadDate));
  return {
    status: 'success',
    results,
    folders: [],
    currentFolder: ROOT_PAY_IT_FORWARD,
    parentFolder: '',
    defaultFolder: ROOT_PAY_IT_FORWARD,
    defaults: { pageSize: resolveDefaultPageSize() },
    message: results.length ? '' : 'No matching Pay It Forward files found.'
  };
}

async function validatePayItForwardMedia(user, changes) {
  // Only recheck storage when adding a library reference. Unchanged media on a
  // text-only edit and files just returned by the uploader need no directory scan.
  const scopeKey = payItForwardScope(user);
  const files = changes.some(([, ref]) => ref.source === 'library')
    ? await listPayItForwardFiles(scopeKey) : [];
  const prefix = `${buildScopeUploadPrefix(scopeKey)}/${ROOT_PAY_IT_FORWARD}/`;
  for (const [kind, ref] of changes) {
    const name = ref.url.slice(prefix.length);
    const scoped = ref.url.startsWith(prefix) && name && !/^[.]+$|[\\/?#]|%2f|%5c|%2e/i.test(name);
    const library = ref.source === 'library';
    const file = library ? files.find((row) => row.url === ref.url) : { name, mimeType: ref.mimeType };
    if (!scoped || !file || !fileMatchesMediaKind(file, kind)) {
      throw Object.assign(new Error(`Choose a valid ${kind} from this organization's Pay It Forward uploads.`), { statusCode: 400 });
    }
    if (library) ref.sizeBytes = file.size;
  }
}

async function listDailyFeatureMediaLibrary({ user, folder = '', mediaKind = 'any' } = {}) {
  const scopeKey = resolveOrgScopeKey(user);
  const defaultPageSize = resolveDefaultPageSize();
  const defaultFolder = ROOT_WORD_OF_DAY;

  if (!scopeKey) {
    return {
      status: 'success',
      message: 'Media library is available for organization scope only.',
      results: [],
      folders: [],
      currentFolder: '',
      parentFolder: '',
      defaultFolder,
      defaults: { pageSize: defaultPageSize }
    };
  }

  const hasRequestedFolder = folder !== undefined && folder !== null && String(folder).trim() !== '';
  const requestedFolder = hasRequestedFolder ? resolveLibraryFolder(folder) : '';
  const candidateFolders = hasRequestedFolder
    ? [requestedFolder, defaultFolder]
    : [defaultFolder];

  let currentFolder = '';
  let entries = [];
  for (const folderToken of candidateFolders) {
    if (!isFolderUnderAllowedRoots(folderToken)) continue;
    // eslint-disable-next-line no-await-in-loop
    const listed = await coreFilesService.listDirectoryByScope({
      scopeKey,
      relativeDir: normalizeRelativeFolder(folderToken)
    }).catch(() => null);
    if (Array.isArray(listed)) {
      currentFolder = normalizeRelativeFolder(folderToken) || defaultFolder;
      entries = listed;
      break;
    }
  }

  const folders = [];
  const rows = [];
  const parent = getParentFolder(currentFolder);
  if (parent === '' || isFolderUnderAllowedRoots(parent)) {
    if (currentFolder === ROOT_WORD_OF_DAY) {
      folders.push({
        name: 'wisdom-of-day',
        path: ROOT_WISDOM_OF_DAY
      });
    } else if (currentFolder === '' || currentFolder === 'school') {
      folders.push({ name: 'word-of-day', path: ROOT_WORD_OF_DAY });
      folders.push({ name: 'wisdom-of-day', path: ROOT_WISDOM_OF_DAY });
    }
  }

  for (const entry of entries) {
    if (!entry) continue;
    const name = cleanText(entry.name);
    if (!name) continue;
    if (entry.isDir) {
      const childPath = normalizeRelativeFolder([currentFolder, name].filter(Boolean).join('/'));
      if (isFolderUnderAllowedRoots(childPath)) {
        folders.push({ name, path: childPath });
      }
      continue;
    }
    if (!fileMatchesMediaKind(entry, mediaKind)) continue;
    rows.push(buildLibraryRow(entry, scopeKey, currentFolder));
  }

  folders.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  rows.sort((a, b) => String(b.uploadDate || '').localeCompare(String(a.uploadDate || '')));

  return {
    status: 'success',
    message: rows.length ? `Loaded ${rows.length} file(s).` : 'No media files found in this folder.',
    results: rows,
    folders,
    currentFolder,
    parentFolder: getParentFolder(currentFolder),
    defaultFolder,
    defaults: { pageSize: defaultPageSize }
  };
}

function mediaRefFromLibraryRow(row = {}) {
  const url = cleanText(row.url || row.path, 2000);
  if (!url) return null;
  return {
    url,
    fileName: cleanText(row.originalName || row.name || row.filename, 260),
    mimeType: cleanText(row.mimeType, 120),
    sizeBytes: Number.isFinite(Number(row.size)) ? Math.max(0, Math.floor(Number(row.size))) : 0,
    source: 'library'
  };
}

function normalizedOrgUploadPrefix(orgId = '') {
  const token = String(orgId || '').trim().toUpperCase().replace(/^ORG_/, '');
  if (!token) return '';
  return `/uploads/ORG_${token}/`.toLowerCase();
}

function assertLibraryMediaRefAllowed(ref = {}, { kind = 'photo', orgId = '' } = {}) {
  const rawUrl = cleanText(ref.url || ref.storagePath || ref.path, 2000);
  if (!rawUrl) return;
  let normalized = rawUrl;
  try {
    normalized = uploadStorage.normalizeReference(rawUrl);
  } catch (_) {
    normalized = rawUrl;
  }
  const lower = String(normalized).toLowerCase();
  const orgPrefix = normalizedOrgUploadPrefix(orgId);
  if (orgPrefix && !lower.startsWith(orgPrefix)) {
    throw new Error('Media file must belong to the active organization.');
  }
  const underDailyRoot = DAILY_MEDIA_ROOTS.some((root) => {
    const segment = `${root}/`.toLowerCase();
    return lower.includes(`/${segment}`) || lower.includes(segment);
  });
  if (!underDailyRoot) {
    throw new Error('Media file must be under school/word-of-day or school/wisdom-of-day.');
  }
  const mime = cleanText(ref.mimeType, 120).toLowerCase();
  const ext = path.extname(cleanText(ref.fileName || rawUrl, 260)).toLowerCase();
  const mediaKind = kind === 'audio' ? 'audio' : 'photo';
  if (mediaKind === 'audio') {
    if (mime && !mime.startsWith('audio/') && !AUDIO_EXT.has(ext)) {
      throw new Error('Library audio must be an audio file.');
    }
  } else if (mime && !mime.startsWith('image/') && !IMAGE_EXT.has(ext)) {
    throw new Error('Library photo must be an image file.');
  }
}

module.exports = {
  ROOT_WORD_OF_DAY,
  ROOT_WISDOM_OF_DAY,
  DAILY_MEDIA_ROOTS,
  listDailyFeatureMediaLibrary,
  listPayItForwardMediaLibrary,
  validatePayItForwardMedia,
  mediaRefFromLibraryRow,
  assertLibraryMediaRefAllowed,
  resolveLibraryFolder,
  buildLibraryRow
};