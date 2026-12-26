'use strict';

const payItForwardService = require('../../services/school/payItForwardService');
const payItForwardGallerySettingsModel = require('../../models/school/payItForwardGallerySettingsModel');
const payItForwardGallerySettingsService = require('../../services/school/payItForwardGallerySettingsService');
const payItForwardAccessService = require('../../services/school/payItForwardAccessService');
const uploadLimitsPolicyService = require('../../services/school/uploadLimitsPolicyService');
const mediaLibrary = require('../../services/school/schoolDailyFeatureMediaLibraryService');
const schoolFileService = require('../../services/school/schoolFileService');
const { requireCoreModule } = require('../../services/school/schoolCoreModuleResolver');
const paginate = requireCoreModule('MVC/utils/paginationHelper');
const { stripPaginationFromQuery } = require('../../services/school/schoolPaginationUtils');
const { isAjax, buildDataServiceQuery } = requireCoreModule('MVC/utils/generalTools');
const { applyGenericFilter } = requireCoreModule('MVC/utils/queryEngine');
const settingService = requireCoreModule('MVC/services/settingService');
const { SECTIONS } = require('../../../config/accessConstants');

function wantsJson(req) {
  return isAjax(req) || String(req.headers.accept || '').includes('application/json');
}

function statusCode(error, fallback = 500) {
  return Number(error?.statusCode) || fallback;
}

function sendError(req, res, error, fallback = 500) {
  const code = statusCode(error, fallback);
  const message = error?.message || 'Unexpected error.';
  if (wantsJson(req)) {
    return res.status(code).json({
      status: 'error',
      message,
      code: error?.code || undefined
    });
  }
  return res.status(code).render('error', { title: 'Error', message, user: req.user || null });
}

function parseMediaRef(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(String(raw || ''));
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch (_) {
    return undefined;
  }
}

function buildFormPayload(body = {}) {
  const payload = {
    occurredAt: body.occurredAt,
    title: body.title,
    content: body.content,
    photo: parseMediaRef(body.photo),
    audio: parseMediaRef(body.audio),
    videoUrl: body.videoUrl
  };
  const out = {};
  Object.entries(payload).forEach(([key, value]) => {
    if (value !== undefined) out[key] = value;
  });
  return out;
}

async function getAccess(req) {
  return req._payItForwardAccess || payItForwardAccessService.getPayItForwardAccessForRequest(req);
}

function formatOccurredAtDisplay(iso) {
  const text = String(iso || '').trim();
  if (!text) return '—';
  const parsed = Date.parse(text);
  if (Number.isNaN(parsed)) return text;
  try {
    return new Date(parsed).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  } catch (_) {
    return text;
  }
}

function truncateContent(text, max = 120) {
  const value = String(text || '').trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

async function baseViewModel(req, res, extras = {}) {
  const access = await getAccess(req);
  return {
    user: req.user,
    payItForwardAccess: access,
    schoolSectionDashboardHref: res.locals.schoolSectionDashboardHref,
    contributionNavHref: `/dashboard/section-nav/${encodeURIComponent(SECTIONS.SCHOOL_CONTRIBUTION || 'SCHOOL_CONTRIBUTION')}`,
    actionStateId: req.actionStateId || res.locals.actionStateId || '',
    includeModal: true,
    ...extras
  };
}

async function showList(req, res) {
  try {
    const access = await getAccess(req);
    const query = await buildDataServiceQuery(req.query, { allowedExactKeys: null });
    const searchDefaultKeyword = settingService.getValue('app', 'searchDefaultKeyword') || 'aaa';
    if (query.q === searchDefaultKeyword) query.q = '';

    let rows = await payItForwardService.listEntries(req.user, access);
    const searchableFields = ['title', 'content', 'videoUrl', 'occurredAt'];
    rows = applyGenericFilter(rows, stripPaginationFromQuery(query), { defaultSearchFields: searchableFields });
    rows = rows.sort((a, b) => {
      const aTs = Date.parse(a?.occurredAt || '') || 0;
      const bTs = Date.parse(b?.occurredAt || '') || 0;
      if (aTs !== bTs) return bTs - aTs;
      return String(a?.title || '').localeCompare(String(b?.title || ''), undefined, { sensitivity: 'base' });
    });
    const { data, pagination } = paginate(rows, query.page, query.limit);

    const entries = data.map((row) => ({
      ...row,
      occurredAtDisplay: formatOccurredAtDisplay(row.occurredAt),
      contentPreview: truncateContent(row.content),
      capabilities: payItForwardService.buildEntryCapabilities(row, access)
    }));

    const newLabel = access.canCreate ? 'New entry' : null;

    if (isAjax(req)) {
      return res.json({ status: 'success', results: entries, pagination });
    }

    return res.render('school/payItForward/list', await baseViewModel(req, res, {
      title: 'Pay It Forward Like Dina Would',
      data: entries,
      entries,
      canManageGallerySettings: access.canUpdate,
      newUrl: 'school/pay-it-forward',
      newLabel,
      newHref: access.canCreate ? '/school/pay-it-forward/new' : '',
      searchableFields,
      includeModal_Table: true,
      print: false,
      btn_export: false,
      pagination,
      filters: req.query,
      tableName: 'School_Pay_It_Forward'
    }));
  } catch (error) {
    return sendError(req, res, error);
  }
}

async function showNewForm(req, res) {
  try {
    const access = await getAccess(req);
    if (!access.canCreate && !access.adminFlags?.create) {
      return sendError(req, res, { message: 'You do not have permission to create entries.', statusCode: 403 }, 403);
    }
    return res.render('school/payItForward/form', await baseViewModel(req, res, {
      title: 'New Pay It Forward entry',
      mode: 'create',
      entry: null,
      entryId: '',
      formAction: '/school/pay-it-forward/new',
      canEdit: true
    }));
  } catch (error) {
    return sendError(req, res, error);
  }
}

async function showEditForm(req, res) {
  try {
    const access = await getAccess(req);
    const entry = await payItForwardService.getEntry(req.user, req.params.id, access);
    if (!entry) return sendError(req, res, { message: 'Entry not found.', statusCode: 404 }, 404);
    const entryCapabilities = payItForwardService.buildEntryCapabilities(entry, access);
    if (!entryCapabilities.canEdit) {
      return sendError(req, res, { message: 'You do not have permission to edit this entry.', statusCode: 403 }, 403);
    }
    return res.render('school/payItForward/form', await baseViewModel(req, res, {
      title: 'Edit Pay It Forward entry',
      mode: 'edit',
      entry,
      entryId: entry.id,
      entryCapabilities,
      formAction: `/school/pay-it-forward/edit/${encodeURIComponent(req.params.id)}`,
      canEdit: true
    }));
  } catch (error) {
    return sendError(req, res, error);
  }
}

async function createEntry(req, res) {
  try {
    const access = await getAccess(req);
    const created = await payItForwardService.createEntry(req.user, buildFormPayload(req.body), access);
    if (wantsJson(req)) return res.json({ status: 'success', entry: created });
    return res.redirect('/school/pay-it-forward');
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function updateEntry(req, res) {
  try {
    const access = await getAccess(req);
    const updated = await payItForwardService.updateEntry(req.user, req.params.id, buildFormPayload(req.body), access);
    if (wantsJson(req)) return res.json({ status: 'success', entry: updated });
    return res.redirect('/school/pay-it-forward');
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function deleteEntry(req, res) {
  try {
    const access = await getAccess(req);
    await payItForwardService.deleteEntry(req.user, req.params.id, access);
    if (wantsJson(req)) return res.json({ status: 'success', message: 'Entry deleted.' });
    return res.redirect('/school/pay-it-forward');
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function listMediaLibrary(req, res) {
  try {
    const kind = String(req.query?.kind || '').toLowerCase() === 'audio' ? 'audio' : 'photo';
    const payload = await mediaLibrary.listPayItForwardMediaLibrary(req.user, kind);
    return res.json(payload);
  } catch (error) {
    return sendError(req, res, error, 400);
  }
}

async function getGallerySettings(req, res) {
  try {
    const orgId = payItForwardService.getActiveOrgId(req.user);
    const settings = await payItForwardGallerySettingsModel.getForOrg(orgId);
    let policyAudioMaxFileMb = payItForwardGallerySettingsService.DEFAULT_AUDIO_LIMITS.maxFileMb;
    try {
      policyAudioMaxFileMb = await uploadLimitsPolicyService.resolveMaxFileSizeMb(orgId, 'payItForwardAudio');
    } catch (_) { /* keep default */ }
    return res.json({
      status: 'success',
      settings,
      policyAudioMaxFileMb,
      defaults: {
        presentation: payItForwardGallerySettingsService.DEFAULT_PRESENTATION,
        audioLimits: payItForwardGallerySettingsService.DEFAULT_AUDIO_LIMITS,
        policyAudioMaxFileMb
      }
    });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 500));
  }
}

async function saveGallerySettings(req, res) {
  try {
    const orgId = payItForwardService.getActiveOrgId(req.user);
    const normalized = await payItForwardGallerySettingsService.validateAndNormalizeInput(req.user, req.body);
    const settings = await payItForwardGallerySettingsModel.saveForOrg(
      orgId,
      normalized,
      req.user?.id
    );
    return res.json({ status: 'success', settings });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function uploadMedia(req, res) {
  try {
    const kind = String(req.body?.kind || req.query?.kind || 'photo').toLowerCase() === 'audio' ? 'audio' : 'photo';
    const orgId = payItForwardService.getActiveOrgId(req.user);
    const sectionKey = kind === 'audio' ? 'payItForwardAudio' : 'payItForwardPhoto';
    const maxMb = kind === 'audio'
      ? await payItForwardGallerySettingsService.resolveAudioMaxFileMbForOrg(orgId)
      : await uploadLimitsPolicyService.resolveMaxFileSizeMb(orgId, sectionKey);
    payItForwardService.validateUploadedFile(req.file, kind, maxMb * 1024 * 1024);
    const normalized = schoolFileService.normalizeUploadedFile(req.file, {
      kind: `pay_it_forward_${kind}`,
      uploadedBy: req.user?.id
    });
    const payload = {
      url: normalized.url || normalized.path,
      fileName: normalized.originalName || normalized.name,
      mimeType: normalized.mimeType,
      sizeBytes: normalized.size || normalized.sizeBytes || 0,
      source: 'upload'
    };
    return res.json({ status: 'success', kind, media: payload });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

module.exports = {
  showList,
  showNewForm,
  showEditForm,
  createEntry,
  updateEntry,
  deleteEntry,
  listMediaLibrary,
  uploadMedia,
  getGallerySettings,
  saveGallerySettings
};