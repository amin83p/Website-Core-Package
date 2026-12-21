'use strict';

const wisdomOfDayService = require('../../services/school/wisdomOfDayService');
const wisdomOfDayAccessService = require('../../services/school/wisdomOfDayAccessService');
const wisdomOfDayModel = require('../../models/school/wisdomOfDayModel');
const wisdomOfDayDisplayService = require('../../services/school/wisdomOfDayDisplayService');
const wisdomOfDayDisplayScheduleService = require('../../services/school/wisdomOfDayDisplayScheduleService');
const wisdomOfDayPageVisitService = require('../../services/school/wisdomOfDayPageVisitService');
const uploadLimitsPolicyService = require('../../services/school/uploadLimitsPolicyService');
const wisdomOfDayPolicyModel = require('../../models/school/wisdomOfDayPolicyModel');
const schoolFileService = require('../../services/school/schoolFileService');
const schoolDailyFeatureMediaLibraryService = require('../../services/school/schoolDailyFeatureMediaLibraryService');
const { requireCoreModule } = require('../../services/school/schoolCoreModuleResolver');
const paginate = requireCoreModule('MVC/utils/paginationHelper');
const { stripPaginationFromQuery } = require('../../services/school/schoolPaginationUtils');
const { isAjax, buildDataServiceQuery } = requireCoreModule('MVC/utils/generalTools');
const { applyGenericFilter } = requireCoreModule('MVC/utils/queryEngine');
const settingService = requireCoreModule('MVC/services/settingService');
const {
  getTodayDateKeyInTimezone,
  resolveOrganizationTimezoneFromRow,
  resolveOrgYearFromRequest,
  resolveOrgTodayFromRequest
} = requireCoreModule('MVC/utils/timezoneUtils');
const schoolDataService = require('../../services/school/schoolDataService');
const wisdomOfDayAiAutofillService = require('../../services/school/wisdomOfDayAiAutofillService');
const wisdomOfDayOccasionSuggestionService = require('../../services/school/wisdomOfDayOccasionSuggestionService');
const holidayCopyYearService = require('../../services/school/holidayCopyYearService');
const schoolAiUsageLimitService = require('../../services/school/schoolAiUsageLimitService');
const { getFormBindingProfile } = require('../../config/schoolAiFormBindingProfiles');
const dailyFeatureContributorUserService = require('../../services/school/dailyFeatureContributorUserService');
const personDisplayNameService = require('../../services/school/personDisplayNameService');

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

function parseDisplaySuggestion(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw || ''));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined;
  } catch (_) {
    return undefined;
  }
}

function buildFormPayload(body = {}) {
  const payload = {
    quoteText: body.quoteText ?? body.word,
    attributionName: body.attributionName,
    sourceTitle: body.sourceTitle,
    sourceUrl: body.sourceUrl,
    sourceCitation: body.sourceCitation,
    contextNote: body.contextNote,
    photo: parseMediaRef(body.photo),
    audio: parseMediaRef(body.audio),
    videoUrl: body.videoUrl,
    authorUserId: body.authorUserId,
    authorName: body.authorName,
    displaySuggestion: parseDisplaySuggestion(body.displaySuggestion)
  };
  const out = {};
  Object.entries(payload).forEach(([key, value]) => {
    if (value !== undefined) out[key] = value;
  });
  if (['1', 'true', true, 'on'].includes(body.clearWorkflowNote)) {
    out.clearWorkflowNote = true;
  }
  return out;
}

function resolveAccessOptions(body = {}) {
  return {
    confirmDisplayRisk: ['1', 'true', true].includes(body.confirmDisplayRisk),
    note: body.note || ''
  };
}

async function getAccess(req) {
  return req._wisdomOfDayAccess || wisdomOfDayAccessService.buildWisdomOfDayAccess(req.user, req.ip);
}

async function assertConfigureDisplay(req) {
  const access = await getAccess(req);
  if (!access.canConfigureDisplay) {
    const error = new Error('You do not have permission to configure Wisdom of Day display.');
    error.statusCode = 403;
    throw error;
  }
  return access;
}

function canUseContributorUserPicker(access = {}) {
  return Boolean(
    access?.canCreateAsOtherUser
    || access?.canChangeAuthorOnEdit
    || access?.canResolveWords
    || access?.adminFlags?.resolve
    || access?.canViewEntries
  );
}

async function baseViewModel(req, res, extra = {}) {
  const access = await getAccess(req);
  const activeAuthorDisplayName = await personDisplayNameService.resolveUserDisplayName(req.user, {
    fallback: wisdomOfDayService.getActorId(req.user) || 'You'
  });
  const stats = await wisdomOfDayService.summarizeAuthorStats(req.user, access);
  const orgId = wisdomOfDayService.getActiveOrgId(req.user);
  const wisdomOfDayPolicy = orgId ? await wisdomOfDayPolicyModel.getPolicyForOrg(orgId) : null;
  const contributionYear = wisdomOfDayService.currentCalendarYear();
  const contributionLimit = Number(wisdomOfDayPolicy?.yearlyContributionLimitPerUser || 0);
  const currentYearContributionCount = orgId
    ? await wisdomOfDayService.countAuthorContributionsForYear(orgId, req.user, contributionYear)
    : 0;
  const contributionQuotaExempt = wisdomOfDayService.isContributionQuotaExempt(access);
  const orgToday = resolveOrgTodayFromRequest(req);
  const orgYear = resolveOrgYearFromRequest(req);
  const scheduleYearAnchor = Number(orgYear)
    || Number(String(orgToday || '').slice(0, 4))
    || new Date().getFullYear();
  let displayScheduleYearOptions = [];
  if (access.canConfigureDisplay) {
    try {
      const allHolidays = await schoolDataService.fetchAllData('holidays', {}, req.user);
      displayScheduleYearOptions = holidayCopyYearService.listDistinctHolidayYears(allHolidays);
    } catch (_) {
      displayScheduleYearOptions = [];
    }
  }
  return {
    user: req.user,
    activeAuthorDisplayName,
    schoolSectionDashboardHref: res.locals.schoolSectionDashboardHref || '/dashboard/section-nav/SCHOOL',
    actionStateId: req.actionStateId || res.locals.actionStateId || '',
    includeModal: true,
    wisdomOfDayAccess: access,
    canManageAll: wisdomOfDayService.canManageAll(access),
    statuses: wisdomOfDayModel.WISDOM_OF_DAY_STATUSES,
    authorStats: stats,
    wisdomOfDayContributionLimit: contributionLimit,
    wisdomOfDayContributionYear: contributionYear,
    wisdomOfDayCurrentYearContributionCount: currentYearContributionCount,
    wisdomOfDayContributionQuotaExempt: contributionQuotaExempt,
    orgToday,
    orgYear,
    displayScheduleYearOptions,
    wotdAiFormOutputBindings: (() => {
      const profile = getFormBindingProfile(
        wisdomOfDayAiAutofillService.FORM_CONSUMER_KEY,
        wisdomOfDayAiAutofillService.SERVICE_KEY
      );
      return Array.isArray(profile?.outputBindings)
        ? profile.outputBindings.map((row) => ({ ...row }))
        : [];
    })(),
    ...extra
  };
}

async function resolveOrgDateKey(reqUser, orgIdOverride = '') {
  const orgId = String(orgIdOverride || '').trim() || wisdomOfDayService.getActiveOrgId(reqUser);
  let timezone = '';
  try {
    const org = orgId ? await schoolDataService.getDataById('organizations', orgId, reqUser) : null;
    timezone = resolveOrganizationTimezoneFromRow(org) || '';
  } catch (_) { /* optional */ }
  if (!timezone) timezone = 'UTC';
  return getTodayDateKeyInTimezone(timezone);
}

function resolveListViewMode(query = {}) {
  const view = String(query?.view || '').toLowerCase();
  if (view === 'archived') return 'archived';
  if (view === 'review') return 'review';
  return 'active';
}

function listTitleForView(listView) {
  if (listView === 'archived') return 'Wisdom of the Day — Archived';
  if (listView === 'review') return 'Wisdom of the Day — Review queue';
  return 'Wisdom of the Day';
}

async function showList(req, res) {
  try {
    const access = await getAccess(req);
    const listView = resolveListViewMode(req.query || {});
    const query = await buildDataServiceQuery(req.query, {
      allowedExactKeys: ['view', 'status', 'openReview', 'openEntry']
    });
    const searchDefaultKeyword = settingService.getValue('app', 'searchDefaultKeyword') || 'aaa';
    if (query.q === searchDefaultKeyword) query.q = '';

    let rows = await wisdomOfDayService.listEntries(req.user, {
      status: String(req.query?.status || '').trim() || undefined,
      view: listView
    }, access);
    const searchableFields = ['word', 'meaning', 'pronunciation', 'status', 'authorName', 'difficulty'];
    const rowQuery = stripPaginationFromQuery(query);
    delete rowQuery.view;
    delete rowQuery.openReview;
    delete rowQuery.openEntry;
    rows = applyGenericFilter(rows, rowQuery, { defaultSearchFields: searchableFields });
    rows = rows.sort((a, b) => String(a?.quoteText || '').localeCompare(String(b?.quoteText || ''), undefined, { sensitivity: 'base' }));
    const { data, pagination } = paginate(rows, query.page, query.limit);

    const entries = data.map((row) => ({
      ...row,
      capabilities: wisdomOfDayService.buildEntryCapabilities(row, access, req.user)
    }));

    const openReview = ['1', 'true', true].includes(req.query?.openReview);
    const openEntryId = String(req.query?.openEntry || '').trim();
    const newLabel = access.canCreateWords && listView !== 'archived' ? 'New quote' : null;

    if (isAjax(req)) {
      return res.json({ status: 'success', results: entries, pagination });
    }

    return res.render('school/wisdomOfDay/list', await baseViewModel(req, res, {
      title: listTitleForView(listView),
      data: entries,
      entries,
      listView,
      openReview,
      openReviewModal: openReview,
      openEntryId,
      newUrl: 'school/wisdom-of-day',
      newLabel,
      searchableFields,
      includeModal_Table: true,
      print: false,
      btn_export: false,
      pagination,
      filters: req.query,
      actionStateId: req.actionStateId || res.locals.actionStateId || ''
    }));
  } catch (error) {
    return sendError(req, res, error);
  }
}

async function showReviewList(req, res) {
  try {
    const access = await getAccess(req);
    if (!access.canResolveWords) {
      return sendError(req, res, {
        message: 'You do not have permission to review words.',
        statusCode: 403
      }, 403);
    }
    return res.redirect('/school/wisdom-of-day?openReview=1');
  } catch (error) {
    return sendError(req, res, error);
  }
}

function parseReviewSearchPayload(body = {}) {
  const authorUserIds = Array.isArray(body.authorUserIds)
    ? body.authorUserIds
    : (body.authorUserIds ? [body.authorUserIds] : []);
  const statuses = Array.isArray(body.statuses)
    ? body.statuses
    : (body.statuses ? String(body.statuses).split(',') : []);
  return {
    dateFrom: String(body.dateFrom || '').trim(),
    dateTo: String(body.dateTo || '').trim(),
    authorUserIds: authorUserIds.map((id) => String(id || '').trim()).filter(Boolean),
    statuses: statuses.map((s) => String(s || '').trim()).filter(Boolean),
    text: String(body.text || '').trim()
  };
}

async function postReviewSearch(req, res) {
  try {
    const access = await getAccess(req);
    const entries = await wisdomOfDayService.searchForReview(
      req.user,
      parseReviewSearchPayload(req.body),
      access
    );
    return res.json({
      status: 'success',
      entries
    });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function getReviewDetail(req, res) {
  try {
    const access = await getAccess(req);
    if (!access.canResolveWords) {
      return sendError(req, res, { message: 'Not authorized.', statusCode: 403 }, 403);
    }
    const entry = await wisdomOfDayService.getEntry(req.user, req.params.id, access);
    if (!entry) return sendError(req, res, { message: 'Entry not found.', statusCode: 404 }, 404);
    const base = await baseViewModel(req, res, {});
    return res.json({
      status: 'success',
      entry,
      capabilities: wisdomOfDayService.buildEntryCapabilities(entry, access, req.user),
      wordTypeLabels: base.wordTypeLabels,
      difficultyLabels: base.difficultyLabels
    });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function getEntryDetail(req, res) {
  try {
    const access = await getAccess(req);
    const entry = await wisdomOfDayService.getEntry(req.user, req.params.id, access);
    if (!entry) return sendError(req, res, { message: 'Entry not found.', statusCode: 404 }, 404);
    const base = await baseViewModel(req, res, {});
    return res.json({
      status: 'success',
      entry,
      capabilities: wisdomOfDayService.buildEntryCapabilities(entry, access, req.user),
      wordTypeLabels: base.wordTypeLabels,
      difficultyLabels: base.difficultyLabels
    });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function getEntryPublicFeedback(req, res) {
  try {
    const access = await getAccess(req);
    const entry = await wisdomOfDayService.getEntry(req.user, req.params.id, access);
    if (!entry) return sendError(req, res, { message: 'Entry not found.', statusCode: 404 }, 404);
    const report = await wisdomOfDayPageVisitService.getStaffEngagementReport(entry.id);
    return res.json({
      status: 'success',
      entryId: entry.id,
      word: entry.quoteText,
      publicFeedback: report.publicFeedback,
      reactionVoters: report.reactionVoters,
      pageVisits: report.pageVisits
    });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function resolveWisdomOfDayAiAssistAccess(req) {
  const accessContext = schoolDataService.buildRouteAccessContext(req);
  const orgId = wisdomOfDayService.getActiveOrgId(req.user);
  const userId = wisdomOfDayService.getActorId(req.user);
  const gate = await schoolAiUsageLimitService.evaluateServiceAccess({
    orgId,
    userId,
    serviceKey: wisdomOfDayAiAutofillService.SERVICE_KEY,
    requestingUser: req.user,
    accessContext,
    noLimitMessage: `Wisdom of the Day AI autofill requires an active usage limit for your account (user ID ${userId || 'unknown'}) under AI Assist → Usage Limits, with Applies to set to Wisdom of the Day Autofill or All services.`
  });
  return gate;
}

async function showNewForm(req, res) {
  try {
    const access = await getAccess(req);
    if (!access.canCreateWords) {
      return sendError(req, res, { message: 'You do not have permission to create words.', statusCode: 403 }, 403);
    }
    const wisdomOfDayAiAssistAccess = await resolveWisdomOfDayAiAssistAccess(req);
    return res.render('school/wisdomOfDay/form', await baseViewModel(req, res, {
      title: 'New Wisdom of the Day',
      mode: 'create',
      entry: null,
      entryId: '',
      formAction: '/school/wisdom-of-day/new',
      wisdomOfDayAiAssistAccess
    }));
  } catch (error) {
    return sendError(req, res, error);
  }
}

async function showEditForm(req, res) {
  try {
    const access = await getAccess(req);
    const entry = await wisdomOfDayService.getEntry(req.user, req.params.id, access);
    if (!entry) return sendError(req, res, { message: 'Entry not found.', statusCode: 404 }, 404);
    const entryCapabilities = wisdomOfDayService.buildEntryCapabilities(entry, access, req.user);
    const wisdomOfDayAiAssistAccess = await resolveWisdomOfDayAiAssistAccess(req);
    return res.render('school/wisdomOfDay/form', await baseViewModel(req, res, {
      title: 'Edit Wisdom of the Day',
      mode: 'edit',
      entry,
      entryId: entry.id,
      entryCapabilities,
      formAction: `/school/wisdom-of-day/edit/${encodeURIComponent(req.params.id)}`,
      wisdomOfDayAiAssistAccess
    }));
  } catch (error) {
    return sendError(req, res, error);
  }
}

async function createEntry(req, res) {
  try {
    const access = await getAccess(req);
    const saveAs = req.body?.saveAction === 'submit' ? 'submitted' : 'saved';
    const created = await wisdomOfDayService.createEntry(req.user, buildFormPayload(req.body), { saveAs, access });
    if (wantsJson(req)) return res.json({ status: 'success', entry: created });
    return res.redirect('/school/wisdom-of-day');
  } catch (error) {
    if (error?.code === 'WISDOM_OF_DAY_DUPLICATE' && wantsJson(req)) {
      return res.status(409).json({
        status: 'error',
        code: error.code,
        message: error.message,
        duplicate: error.duplicate
      });
    }
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function assertAutofillAccess(req) {
  const access = await getAccess(req);
  if (access.canCreateWords || access.canUpdateWords || access.adminFlags?.create || access.adminFlags?.update) {
    return access;
  }
  const error = new Error('You do not have permission to use Wisdom of the Day AI autofill.');
  error.statusCode = 403;
  throw error;
}

async function postAiAutofill(req, res) {
  try {
    await assertAutofillAccess(req);
    const usageGate = await resolveWisdomOfDayAiAssistAccess(req);
    if (!usageGate.allowed) {
      const error = new Error(usageGate.message || 'AI autofill is not available for your account.');
      error.statusCode = usageGate.statusCode || 403;
      error.code = usageGate.code;
      throw error;
    }
    const idea = String(req.body?.idea ?? req.body?.word ?? req.query?.idea ?? req.query?.word ?? '').trim();
    const accessContext = schoolDataService.buildRouteAccessContext(req);
    const result = await wisdomOfDayAiAutofillService.autofill({
      idea,
      requestingUser: req.user,
      accessContext
    });
    return res.json({
      status: 'success',
      fields: result.fields,
      traceId: result.traceId,
      usageRecordId: result.usageRecordId,
      modelId: result.modelId
    });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function checkDuplicateQuote(req, res) {
  try {
    const access = await getAccess(req);
    const orgId = wisdomOfDayService.getActiveOrgId(req.user);
    const quoteText = String(req.body?.quoteText ?? req.body?.word ?? req.query?.quoteText ?? req.query?.word ?? '').trim();
    const excludeId = String(req.body?.excludeId ?? req.query?.excludeId ?? '').trim();
    if (!quoteText) {
      return res.json({ status: 'success', duplicate: null });
    }
    const duplicate = await wisdomOfDayService.findDuplicateQuote(orgId, quoteText, excludeId);
    const actorId = wisdomOfDayService.getActorId(req.user);
    return res.json({
      status: 'success',
      duplicate: duplicate
        ? await wisdomOfDayService.formatDuplicateSummary(duplicate, {
          access,
          actorId,
          currentYear: wisdomOfDayService.currentCalendarYear()
        })
        : null
    });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function listContributorUsers(req, res) {
  try {
    const access = await getAccess(req);
    if (!canUseContributorUserPicker(access)) {
      return res.status(403).json({ status: 'error', message: 'You do not have permission to browse contributor users.' });
    }
    const payload = await dailyFeatureContributorUserService.listContributorPickerUsers(req.user, req.query || {});
    return res.json({
      status: 'success',
      results: payload.results,
      pagination: payload.pagination
    });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function updateEntry(req, res) {
  try {
    const access = await getAccess(req);
    const saveAs = req.body?.saveAction === 'submit' ? 'submitted' : (req.body?.saveAction === 'saved' ? 'saved' : undefined);
    const updated = await wisdomOfDayService.updateEntry(req.user, req.params.id, buildFormPayload(req.body), { saveAs, access });
    if (wantsJson(req)) return res.json({ status: 'success', entry: updated });
    return res.redirect('/school/wisdom-of-day');
  } catch (error) {
    if (error?.code === 'WISDOM_OF_DAY_DUPLICATE' && wantsJson(req)) {
      return res.status(409).json({
        status: 'error',
        code: error.code,
        message: error.message,
        duplicate: error.duplicate
      });
    }
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function submitEntry(req, res) {
  try {
    const access = await getAccess(req);
    const row = await wisdomOfDayService.submitEntry(req.user, req.params.id, access, resolveAccessOptions(req.body));
    return res.json({ status: 'success', message: 'Submitted for review.', entry: row });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function approveEntry(req, res) {
  try {
    const access = await getAccess(req);
    const row = await wisdomOfDayService.approveEntry(req.user, req.params.id, req.body?.note || '', access, resolveAccessOptions(req.body));
    return res.json({ status: 'success', message: 'Entry approved.', entry: row });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function rejectEntry(req, res) {
  try {
    const access = await getAccess(req);
    const row = await wisdomOfDayService.rejectEntry(req.user, req.params.id, req.body?.note || '', access, resolveAccessOptions(req.body));
    return res.json({ status: 'success', message: 'Entry rejected.', entry: row });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function reopenEntry(req, res) {
  try {
    const access = await getAccess(req);
    const row = await wisdomOfDayService.reopenEntry(req.user, req.params.id, req.body?.note || '', access, resolveAccessOptions(req.body));
    return res.json({ status: 'success', message: 'Entry reopened for editing.', entry: row });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function holdEntry(req, res) {
  try {
    const access = await getAccess(req);
    const row = await wisdomOfDayService.holdEntry(req.user, req.params.id, req.body?.note || '', access, resolveAccessOptions(req.body));
    return res.json({ status: 'success', message: 'Entry placed on hold.', entry: row });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function archiveEntry(req, res) {
  try {
    const access = await getAccess(req);
    const row = await wisdomOfDayService.archiveEntry(req.user, req.params.id, req.body?.note || '', access, resolveAccessOptions(req.body));
    return res.json({ status: 'success', message: 'Entry archived.', entry: row });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function deleteEntry(req, res) {
  try {
    const access = await getAccess(req);
    await wisdomOfDayService.deleteEntry(req.user, req.params.id, access, resolveAccessOptions(req.body));
    if (wantsJson(req)) return res.json({ status: 'success', message: 'Entry deleted.' });
    return res.redirect('/school/wisdom-of-day');
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function uploadMedia(req, res) {
  try {
    const kind = String(req.body?.kind || req.query?.kind || 'photo').toLowerCase() === 'audio' ? 'audio' : 'photo';
    const orgId = wisdomOfDayService.getActiveOrgId(req.user);
    const sectionKey = kind === 'audio' ? 'wisdomOfDayAudio' : 'wisdomOfDayPhoto';
    const maxMb = await uploadLimitsPolicyService.resolveMaxFileSizeMb(orgId, sectionKey);
    wisdomOfDayService.validateUploadedFile(req.file, kind, maxMb * 1024 * 1024);
    const normalized = schoolFileService.normalizeUploadedFile(req.file, {
      kind: `wisdom_of_day_${kind}`,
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

async function listMediaLibrary(req, res) {
  try {
    const kind = String(req.query?.kind || 'photo').toLowerCase();
    const mediaKind = kind === 'audio' ? 'audio' : 'image';
    const folder = req.query?.folder;
    const payload = await schoolDailyFeatureMediaLibraryService.listDailyFeatureMediaLibrary({
      user: req.user,
      folder,
      mediaKind
    });
    return res.json(payload);
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function getDailyWidgetPayload(req, res) {
  try {
    const orgId = wisdomOfDayService.getActiveOrgId(req.user);
    const policy = await wisdomOfDayPolicyModel.getPolicyForOrg(orgId);
    if (policy.schoolDashboardEnabled === false) {
      return res.json({ status: 'success', enabled: false, entry: null });
    }
    const dateKey = await resolveOrgDateKey(req.user);
    const result = await wisdomOfDayDisplayService.resolveDailyDisplay({
      orgId,
      dateKey,
      recordAnalytics: req.query?.preview !== '1',
      policy
    });
    return res.json({ status: 'success', enabled: true, ...result });
  } catch (error) {
    return sendError(req, res, error);
  }
}

async function getPublicDailyPayload(orgId, dateKey) {
  const policy = await wisdomOfDayPolicyModel.getGlobalPublicPolicy();
  if (!policy.publicHomeEnabled) return { enabled: false, entry: null, dateKey };
  const sourceOrg = String(policy.publicSourceOrgId || orgId || '').trim();
  if (!sourceOrg) return { enabled: false, entry: null, dateKey };
  const orgPolicy = await wisdomOfDayPolicyModel.getPolicyForOrg(sourceOrg);
  const result = await wisdomOfDayDisplayService.resolveDailyDisplay({
    orgId: sourceOrg,
    dateKey,
    recordAnalytics: true,
    policy: orgPolicy
  });
  return { enabled: true, ...result };
}

async function getDisplaySchedule(req, res) {
  try {
    await assertConfigureDisplay(req);
    const orgId = wisdomOfDayService.getActiveOrgId(req.user);
    const from = String(req.query?.from || '').trim();
    const to = String(req.query?.to || '').trim();
    const payload = await wisdomOfDayDisplayScheduleService.listScheduleRange({ orgId, from, to });
    return res.json({ status: 'success', ...payload });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function putDisplaySchedule(req, res) {
  try {
    await assertConfigureDisplay(req);
    const orgId = wisdomOfDayService.getActiveOrgId(req.user);
    const dateKey = String(req.body?.dateKey || '').trim();
    const mode = String(req.body?.mode || '').trim().toLowerCase();
    const auditUserId = req.user?.id;

    if (mode === 'exclude') {
      await wisdomOfDayDisplayScheduleService.excludeScheduledDate({ orgId, dateKey, auditUserId });
      return res.json({ status: 'success', message: 'Day excluded from display.', dateKey, mode: 'excluded' });
    }
    if (mode === 'automatic') {
      await wisdomOfDayDisplayScheduleService.includeScheduledDate({ orgId, dateKey, auditUserId });
      return res.json({ status: 'success', message: 'Day included for display.', dateKey, mode: 'automatic' });
    }

    const entryIdRaw = req.body?.entryId;
    const entryId = entryIdRaw === null || entryIdRaw === '' || entryIdRaw === undefined
      ? ''
      : String(entryIdRaw).trim();
    if (!entryId) {
      await wisdomOfDayDisplayScheduleService.clearScheduledDate({
        orgId,
        dateKey,
        auditUserId
      });
      return res.json({ status: 'success', message: 'Schedule cleared for date.', dateKey });
    }
    await wisdomOfDayDisplayScheduleService.assignScheduledDate({
      orgId,
      dateKey,
      entryId,
      auditUserId
    });
    return res.json({ status: 'success', message: 'Word scheduled for date.', dateKey, entryId });
  } catch (error) {
    return sendError(req, res, error, 400);
  }
}

async function postOccasionSuggestions(req, res) {
  try {
    const access = await getAccess(req);
    if (!access.canCreateWords && !access.canUpdateWords) {
      return sendError(req, res, { message: 'You do not have permission to search occasion suggestions.', statusCode: 403 }, 403);
    }
    const orgId = wisdomOfDayService.getActiveOrgId(req.user);
    const payload = await wisdomOfDayOccasionSuggestionService.searchOccasionSuggestions(req.user, {
      query: req.body?.query,
      year: req.body?.year,
      orgId
    });
    return res.json({ status: 'success', ...payload });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function getHolidayYearForPicker(req, res) {
  try {
    const access = await getAccess(req);
    if (!access.canCreateWords && !access.canUpdateWords) {
      return sendError(req, res, { message: 'You do not have permission to load the holiday calendar.', statusCode: 403 }, 403);
    }
    const orgId = wisdomOfDayService.getActiveOrgId(req.user);
    const payload = await wisdomOfDayOccasionSuggestionService.listHolidayYearRows(
      req.user,
      orgId,
      req.params?.year
    );
    return res.json({ status: 'success', ...payload });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function clearDisplaySuggestionAction(req, res) {
  try {
    const access = await getAccess(req);
    const row = await wisdomOfDayService.clearDisplaySuggestion(req.user, req.params.id, access);
    return res.json({
      status: 'success',
      message: 'Display date suggestion cleared.',
      entry: row,
      capabilities: wisdomOfDayService.buildEntryCapabilities(row, access, req.user)
    });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function getDisplayScheduleSuggested(req, res) {
  try {
    await assertConfigureDisplay(req);
    const orgId = wisdomOfDayService.getActiveOrgId(req.user);
    const dateKey = String(req.query?.dateKey || '').trim();
    const payload = await wisdomOfDayDisplayScheduleService.listSuggestedWordsForDate({ orgId, dateKey });
    return res.json({ status: 'success', ...payload });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function getDisplayScheduleAssignmentProposal(req, res) {
  try {
    await assertConfigureDisplay(req);
    const orgId = wisdomOfDayService.getActiveOrgId(req.user);
    const from = String(req.query?.from || '').trim();
    const to = String(req.query?.to || '').trim();
    const payload = await wisdomOfDayDisplayScheduleService.proposeAssignmentsForRange({ orgId, from, to });
    return res.json({ status: 'success', ...payload });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function postDisplayScheduleAssignmentApply(req, res) {
  try {
    await assertConfigureDisplay(req);
    const orgId = wisdomOfDayService.getActiveOrgId(req.user);
    const auditUserId = req.user?.id;
    const assignments = Array.isArray(req.body?.assignments) ? req.body.assignments : [];
    const payload = await wisdomOfDayDisplayScheduleService.applyAssignmentProposals({
      orgId,
      assignments,
      auditUserId
    });
    return res.json({
      status: 'success',
      message: `Scheduled ${payload.stats.applied} day(s).${payload.stats.failed ? ` ${payload.stats.failed} failed.` : ''}`,
      ...payload
    });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

async function getDisplaySchedulePicker(req, res) {
  try {
    await assertConfigureDisplay(req);
    const orgId = wisdomOfDayService.getActiveOrgId(req.user);
    const q = String(req.query?.q || '').trim();
    const limit = Number(req.query?.limit) || 20;
    const items = await wisdomOfDayDisplayScheduleService.searchApprovedForPicker({ orgId, q, limit });
    const data = items.map((row) => {
      const quote = String(row.word || row.quoteText || '').trim();
      const attributionName = String(row.attributionName || '').trim();
      const sourceTitle = String(row.sourceTitle || '').trim();
      const authorName = String(row.authorName || '').trim();
      const descParts = [];
      if (attributionName) descParts.push(attributionName);
      if (sourceTitle) descParts.push(sourceTitle);
      if (authorName) descParts.push(`Added by ${authorName}`);
      return {
        id: row.entryId,
        entryId: row.entryId,
        word: quote,
        quoteText: quote,
        title: quote,
        displayName: quote,
        attributionName,
        sourceTitle,
        authorName,
        description: descParts.join(' · ')
      };
    });
    const totalItems = data.length;
    return res.json({
      status: 'success',
      items,
      data,
      pagination: {
        currentPage: 1,
        totalPages: 1,
        totalItems,
        limit: Math.max(1, Math.min(50, Number(limit) || 20))
      }
    });
  } catch (error) {
    return sendError(req, res, error, statusCode(error, 400));
  }
}

module.exports = {
  showList,
  showReviewList,
  postReviewSearch,
  getReviewDetail,
  getEntryDetail,
  getEntryPublicFeedback,
  showNewForm,
  showEditForm,
  checkDuplicateQuote,
  listContributorUsers,
  postAiAutofill,
  createEntry,
  updateEntry,
  submitEntry,
  approveEntry,
  rejectEntry,
  reopenEntry,
  holdEntry,
  archiveEntry,
  deleteEntry,
  uploadMedia,
  listMediaLibrary,
  getDailyWidgetPayload,
  getPublicDailyPayload,
  getDisplaySchedule,
  putDisplaySchedule,
  getDisplayScheduleSuggested,
  getDisplayScheduleAssignmentProposal,
  postDisplayScheduleAssignmentApply,
  getDisplaySchedulePicker,
  postOccasionSuggestions,
  getHolidayYearForPicker,
  clearDisplaySuggestionAction,
  resolveOrgDateKey
};
