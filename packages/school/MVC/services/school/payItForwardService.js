'use strict';

const schoolRepositories = require('../../repositories/school');
const payItForwardModel = require('../../models/school/payItForwardModel');
const payItForwardAccessService = require('./payItForwardAccessService');
const schoolFileService = require('./schoolFileService');
const mediaLibrary = require('./schoolDailyFeatureMediaLibraryService');
const schoolDailyFeatureMediaRefService = require('./schoolDailyFeatureMediaRefService');
const { requireCoreModule } = require('./schoolCoreModuleResolver');
const { toPublicId, idsEqual } = requireCoreModule('MVC/utils/idAdapter');
const { getActiveOrgIdOrThrow } = requireCoreModule('MVC/utils/orgContextUtils');
const { SCOPE_MODES } = require('./schoolDataScopeBuilder');

function buildPayItForwardRepositoryListScope(orgId) {
  const activeOrgId = toPublicId(orgId);
  if (!activeOrgId) {
    return {
      denyAll: true,
      canViewAll: false,
      activeOrgId: null,
      scopeMode: SCOPE_MODES.USER
    };
  }
  return {
    denyAll: false,
    canViewAll: false,
    activeOrgId,
    scopeMode: SCOPE_MODES.ORG_WIDE
  };
}

async function listPayItForwardRepositoryRows(orgId) {
  const scope = buildPayItForwardRepositoryListScope(orgId);
  return schoolRepositories.payItForward.list({ scope });
}

const MEDIA_LIMIT_BYTES = Object.freeze({
  photo: 1 * 1024 * 1024,
  audio: 2 * 1024 * 1024
});

const MEDIA_KINDS = Object.freeze(['photo', 'audio']);

function cleanString(value, max = 8000) {
  const text = String(value ?? '').replace(/\0/g, '').trim();
  return text.length > max ? text.slice(0, max) : text;
}

function getActiveOrgId(user) {
  try {
    return getActiveOrgIdOrThrow(user);
  } catch (_) {
    return '';
  }
}

function getActorId(user) {
  return toPublicId(user?.id || user?.userId || '');
}

function resolveMediaOpenUrl(raw) {
  if (!raw || typeof raw !== 'object') return '';
  const normalized = schoolFileService.normalizeExistingAttachment(raw);
  const fromNormalized = String(normalized?.url || '').trim();
  if (fromNormalized) return fromNormalized;
  return String(schoolFileService.getAttachmentOpenRef(raw) || '').trim();
}

function enrichMediaRef(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const openUrl = resolveMediaOpenUrl(raw);
  if (!openUrl) return {};
  const normalized = schoolFileService.normalizeExistingAttachment(raw) || raw;
  return {
    url: openUrl,
    fileName: cleanString(raw.fileName || normalized.originalName || normalized.name, 260),
    mimeType: cleanString(raw.mimeType || normalized.mimeType, 120),
    sizeBytes: Number.isFinite(Number(raw.sizeBytes))
      ? Math.max(0, Math.floor(Number(raw.sizeBytes)))
      : (Number.isFinite(Number(normalized.size)) ? Math.max(0, Math.floor(Number(normalized.size))) : 0),
    ...(raw.source ? { source: cleanString(raw.source, 32) } : {})
  };
}

function enrichEntry(row) {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    photo: enrichMediaRef(row.photo),
    audio: enrichMediaRef(row.audio)
  };
}

function mediaRefStorageKey(ref) {
  if (!ref || typeof ref !== 'object') return '';
  const normalized = schoolFileService.normalizeAttachmentDownloadRef(ref);
  if (normalized) return normalized;
  return cleanString(ref.url || ref.storagePath || ref.path, 2000);
}

function shouldDeleteSupersededMedia(existingRef, nextRef) {
  const prevKey = mediaRefStorageKey(existingRef);
  if (!prevKey) return false;
  return prevKey !== mediaRefStorageKey(nextRef);
}

async function deleteEntryMediaFiles(entry) {
  if (!entry || typeof entry !== 'object') return;
  const orgId = cleanString(entry.orgId, 120);
  await Promise.all(MEDIA_KINDS.map(async (kind) => {
    const ref = entry[kind];
    if (mediaRefStorageKey(ref)) {
      await schoolDailyFeatureMediaRefService.deleteAttachmentFileIfUnreferenced(ref, {
        orgId,
        excludeEntryId: entry.id
      }).catch(() => {});
    }
  }));
}

async function deleteSupersededMediaKinds(existing, body, patch) {
  const orgId = cleanString(existing?.orgId, 120);
  await Promise.all(MEDIA_KINDS.map(async (kind) => {
    if (body?.[kind] === undefined) return;
    if (!shouldDeleteSupersededMedia(existing?.[kind], patch?.[kind])) return;
    await schoolDailyFeatureMediaRefService.deleteAttachmentFileIfUnreferenced(existing?.[kind], {
      orgId,
      excludeEntryId: existing?.id
    }).catch(() => {});
  }));
}

async function validateEntryMediaRefs(user, input, existing = null) {
  const changes = MEDIA_KINDS.filter((kind) => input[kind]?.url
    && input[kind].url !== existing?.[kind]?.url).map((kind) => [kind, input[kind]]);
  if (!changes.length) return;
  await mediaLibrary.validatePayItForwardMedia(user, changes);
  changes.forEach(([kind, ref]) => {
    const limit = MEDIA_LIMIT_BYTES[kind];
    const size = Number(ref.sizeBytes || 0);
    if (limit && size > limit) {
      const limitMb = Math.max(1, Math.round(limit / (1024 * 1024)));
      const error = new Error(`${kind === 'photo' ? 'Photo' : 'Audio'} must be ${limitMb} MB or smaller.`);
      error.statusCode = 400;
      throw error;
    }
  });
}

function validateUploadedFile(file, kind, maxBytes) {
  if (!file) {
    const error = new Error('No file was uploaded.');
    error.statusCode = 400;
    throw error;
  }
  const fallback = MEDIA_LIMIT_BYTES[kind];
  const limit = Number.isFinite(Number(maxBytes)) && Number(maxBytes) > 0
    ? Number(maxBytes)
    : fallback;
  const size = Number(file.size || 0);
  if (limit && size > limit) {
    const limitMb = Math.max(1, Math.round(limit / (1024 * 1024)));
    const error = new Error(`${kind === 'photo' ? 'Photo' : 'Audio'} must be ${limitMb} MB or smaller.`);
    error.statusCode = 400;
    throw error;
  }
  const mime = String(file.mimetype || '').toLowerCase();
  if (kind === 'photo' && !mime.startsWith('image/')) {
    const error = new Error('Photo must be an image file.');
    error.statusCode = 400;
    throw error;
  }
  if (kind === 'audio' && !mime.startsWith('audio/')) {
    const error = new Error('Audio must be an audio file.');
    error.statusCode = 400;
    throw error;
  }
}

async function listEntries(reqUser, access = null) {
  payItForwardAccessService.assertListVisible(access);
  const orgId = getActiveOrgId(reqUser);
  if (!orgId) return [];
  const rows = await listPayItForwardRepositoryRows(orgId);
  const list = Array.isArray(rows) ? rows : (rows?.items || []);
  return list.map(enrichEntry);
}

async function getEntry(reqUser, id, access = null) {
  const orgId = getActiveOrgId(reqUser);
  const row = await schoolRepositories.payItForward.getById(id, { orgId });
  if (!row) return null;
  if (access) payItForwardAccessService.assertListVisible(access);
  return enrichEntry(row);
}

async function createEntry(reqUser, body, access = null) {
  payItForwardAccessService.assertCreateAllowed(access);
  const orgId = getActiveOrgId(reqUser);
  if (!orgId) {
    const error = new Error('Select an active organization before creating a Pay It Forward entry.');
    error.statusCode = 400;
    throw error;
  }
  const payload = payItForwardModel.sanitizePayItForwardInput({
    ...body,
    orgId,
    audit: {
      createdBy: getActorId(reqUser),
      updatedBy: getActorId(reqUser)
    }
  }, { isUpdate: false });
  await validateEntryMediaRefs(reqUser, payload);
  const created = await schoolRepositories.payItForward.create(payload, { orgId });
  return enrichEntry(created);
}

async function updateEntry(reqUser, id, body, access = null) {
  payItForwardAccessService.assertUpdateAllowed(access);
  const existing = await getEntry(reqUser, id, access);
  if (!existing) {
    const error = new Error('Pay It Forward entry was not found.');
    error.statusCode = 404;
    throw error;
  }
  if (!body || typeof body !== 'object' || !Object.keys(body).length) {
    const error = new Error('No form fields were received. Save was not applied.');
    error.statusCode = 400;
    throw error;
  }
  const patch = payItForwardModel.sanitizePayItForwardInput({ ...existing, ...body }, { isUpdate: true });
  await validateEntryMediaRefs(reqUser, patch, existing);
  const updated = await schoolRepositories.payItForward.update(id, {
    ...patch,
    audit: {
      ...(existing.audit || {}),
      updatedBy: getActorId(reqUser)
    }
  }, { orgId: getActiveOrgId(reqUser) });
  await deleteSupersededMediaKinds(existing, body, patch);
  return enrichEntry(updated);
}

async function deleteEntry(reqUser, id, access = null) {
  payItForwardAccessService.assertDeleteAllowed(access);
  const existing = await getEntry(reqUser, id, access);
  if (!existing) {
    const error = new Error('Pay It Forward entry was not found.');
    error.statusCode = 404;
    throw error;
  }
  const orgId = getActiveOrgId(reqUser);
  await deleteEntryMediaFiles(existing);
  const removed = await schoolRepositories.payItForward.remove(id, { orgId });
  if (!removed) {
    const error = new Error('Pay It Forward entry was not found.');
    error.statusCode = 404;
    throw error;
  }
  return true;
}

function buildEntryCapabilities(row, access) {
  return payItForwardAccessService.buildEntryCapabilities(row, access);
}

module.exports = {
  listEntries,
  listPayItForwardRepositoryRows,
  buildPayItForwardRepositoryListScope,
  getEntry,
  createEntry,
  updateEntry,
  deleteEntry,
  buildEntryCapabilities,
  validateUploadedFile,
  getActiveOrgId,
  getActorId,
  enrichEntry,
  MEDIA_LIMIT_BYTES
};