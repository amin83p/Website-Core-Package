'use strict';

const schoolRepositories = require('../../repositories/school');
const wordOfDayModel = require('../../models/school/wordOfDayModel');
const wordOfDayPolicyModel = require('../../models/school/wordOfDayPolicyModel');
const wordOfDayAccessService = require('./wordOfDayAccessService');
const wordOfDayRejectionChatService = require('./wordOfDayRejectionChatService');
const wordOfDayReviewFilter = require('./wordOfDayReviewFilter');
const personDisplayNameService = require('./personDisplayNameService');
const dailyFeatureContributorUserService = require('./dailyFeatureContributorUserService');
const schoolFileService = require('./schoolFileService');
const schoolDailyFeatureMediaRefService = require('./schoolDailyFeatureMediaRefService');
const schoolDailyFeatureMediaLibraryService = require('./schoolDailyFeatureMediaLibraryService');
const { SCOPE_MODES } = require('./schoolDataScopeBuilder');
const { requireCoreModule } = require('./schoolCoreModuleResolver');
const { toPublicId, idsEqual } = requireCoreModule('MVC/utils/idAdapter');

const MEDIA_LIMIT_BYTES = Object.freeze({
  photo: 2 * 1024 * 1024,
  audio: 3 * 1024 * 1024
});

const MEDIA_KINDS = Object.freeze(['photo', 'audio']);

function enrichMediaRef(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const normalized = schoolFileService.normalizeExistingAttachment(raw);
  if (!normalized?.url) return {};
  const out = {
    url: normalized.url,
    fileName: cleanString(raw.fileName || normalized.originalName || normalized.name, 260),
    mimeType: cleanString(raw.mimeType || normalized.mimeType, 120),
    sizeBytes: Number.isFinite(Number(raw.sizeBytes))
      ? Math.max(0, Math.floor(Number(raw.sizeBytes)))
      : (Number.isFinite(Number(normalized.size)) ? Math.max(0, Math.floor(Number(normalized.size))) : 0)
  };
  const source = cleanString(raw.source, 32).toLowerCase();
  if (source === 'library' || source === 'upload') out.source = source;
  return out;
}

function enrichEntryMedia(row) {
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
  const nextKey = mediaRefStorageKey(nextRef);
  return prevKey !== nextKey;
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

function validateEntryMediaRefs(input = {}, orgId = '', existing = null) {
  MEDIA_KINDS.forEach((kind) => {
    const ref = input[kind];
    if (!ref || typeof ref !== 'object' || !mediaRefStorageKey(ref)) return;
    const existingRef = existing?.[kind];
    if (existingRef && mediaRefStorageKey(existingRef) === mediaRefStorageKey(ref)) return;
    const source = String(ref.source || '').trim().toLowerCase();
    if (source === 'upload') return;
    if (source !== 'library') return;
    schoolDailyFeatureMediaLibraryService.assertLibraryMediaRefAllowed(ref, { kind, orgId });
  });
}

function cleanString(value, max = 5000) {
  if (value === undefined || value === null) return '';
  const text = String(value).replace(/\0/g, '').trim();
  return text.length > max ? text.slice(0, max) : text;
}

function getActiveOrgId(user) {
  return toPublicId(user?.activeOrgId || user?.activeOrganization?.id || user?.primaryOrgId || '');
}

function getActorId(user) {
  return toPublicId(user?.id || user?._id || user?.userId || user?.username || '');
}

/** Org-wide repository scope; row visibility is enforced in wordOfDayAccessService. */
function buildWordOfDayRepositoryListScope(orgId) {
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

async function listWordOfDayRepositoryRows({ orgId, query = {} } = {}) {
  return schoolRepositories.wordOfDay.list({
    query,
    scope: buildWordOfDayRepositoryListScope(orgId)
  });
}

async function getActorName(user) {
  return personDisplayNameService.resolveUserDisplayName(user, {
    fallback: getActorId(user) || 'System'
  });
}

async function enrichAuthorFields(row, nameCache = null) {
  const next = enrichEntryMedia(row);
  if (!next || typeof next !== 'object') return next;
  return dailyFeatureContributorUserService.enrichEntryAuthorFields(next, nameCache);
}

async function enrichAuthorFieldsList(rows) {
  return dailyFeatureContributorUserService.enrichEntryAuthorFieldsList(rows);
}

function currentCalendarYear() {
  return String(new Date().getFullYear());
}

function canManageAll(access) {
  return Boolean(access?.isWordOfDayAdminViewer || access?.adminFlags?.resolve);
}

function assertCreateAllowed(access) {
  if (!access?.canCreateWords) {
    const error = new Error('You do not have permission to create Word of Day entries.');
    error.statusCode = 403;
    throw error;
  }
}

function assertUpdateAllowed(row, access, reqUser) {
  const year = currentCalendarYear();
  if (!wordOfDayAccessService.canUpdateEntry(row, access, getActorId(reqUser), year, reqUser)) {
    const error = new Error('You cannot edit this entry in its current status.');
    error.statusCode = 403;
    throw error;
  }
}

async function listEntries(reqUser, query = {}, access = null) {
  const orgId = getActiveOrgId(reqUser);
  if (!access || !access.canViewEntries) return [];
  const statusFilter = String(query?.status || '').trim().toLowerCase();
  const repositoryQuery = statusFilter ? { status__eq: statusFilter } : {};
  const rows = await listWordOfDayRepositoryRows({ orgId, query: repositoryQuery });
  const list = Array.isArray(rows) ? rows : (rows?.items || []);
  const viewRaw = String(query?.view || '').toLowerCase();
  const view = viewRaw === 'archived' ? 'archived' : (viewRaw === 'review' ? 'review' : 'active');
  const actorId = getActorId(reqUser);
  const year = currentCalendarYear();
  const visibilityView = view === 'archived' ? 'archived' : 'active';
  const filtered = list.filter((row) => {
    if (!wordOfDayAccessService.rowVisibleInList(row, access, actorId, year, visibilityView, reqUser)) return false;
    if (view === 'review') return String(row?.status || '').toLowerCase() === 'submitted';
    if (statusFilter && String(row?.status || '').toLowerCase() !== statusFilter) return false;
    return true;
  });
  return enrichAuthorFieldsList(filtered);
}

async function getEntry(reqUser, id, access = null) {
  const orgId = getActiveOrgId(reqUser);
  const row = await schoolRepositories.wordOfDay.getById(id, { orgId });
  if (!row) return null;
  if (access) {
    wordOfDayAccessService.assertRowVisible(row, access, getActorId(reqUser), currentCalendarYear(), reqUser);
  }
  return enrichAuthorFields(row);
}

async function buildAuthorPayload(reqUser, body = {}, access = {}) {
  let authorUserId = getActorId(reqUser);
  const requestedAuthor = toPublicId(body?.authorUserId || body?.createdBy);
  const canAssignOtherAuthor = Boolean(
    access?.canCreateAsOtherUser || access?.canChangeAuthorOnEdit
  );
  if (requestedAuthor && canAssignOtherAuthor) {
    authorUserId = requestedAuthor;
  }
  const authorName = await personDisplayNameService.resolveUserIdDisplayName(authorUserId, {
    fallback: authorUserId || 'System'
  });
  return {
    authorUserId,
    authorName: personDisplayNameService.normalizeActorDisplayLabel(authorName) || authorName
  };
}

function formatTypeLabels(row) {
  const types = Array.isArray(row?.wordTypes) && row.wordTypes.length
    ? row.wordTypes
    : (row?.wordType ? [row.wordType] : []);
  return wordOfDayModel.primaryWordTypeLabel(types);
}

function duplicateAccessFlags(row, context = {}) {
  const { access, actorId, currentYear } = context;
  if (!row || !access) {
    return { canViewDetails: true, canOpen: Boolean(row?.id) };
  }
  if (access.adminFlags?.readAll) {
    return { canViewDetails: true, canOpen: Boolean(row.id) };
  }
  const status = String(row?.status || '').toLowerCase();
  const view = status === 'archived' ? 'archived' : 'active';
  const visible = wordOfDayAccessService.rowVisibleInList(row, access, actorId, currentYear, view);
  return { canViewDetails: visible, canOpen: visible && Boolean(row.id) };
}

async function formatDuplicateSummary(row, context = {}) {
  if (!row) return null;
  const status = String(row.status || '').toLowerCase();
  const { canViewDetails, canOpen } = duplicateAccessFlags(row, context);

  if (!canViewDetails) {
    const isAvailableInOrg = status === 'approved' || status === 'on_hold';
    return {
      word: row.word,
      limited: true,
      canOpen: false,
      notice: isAvailableInOrg
        ? 'This word is already available in your organization. Please choose a different word.'
        : 'This word is already saved in your organization. Please choose a different word.'
    };
  }

  const enriched = await enrichAuthorFields(row);
  return {
    id: enriched.id,
    word: enriched.word,
    limited: false,
    canOpen,
    wordTypes: Array.isArray(enriched.wordTypes) ? enriched.wordTypes : [],
    typeLabels: formatTypeLabels(enriched),
    difficulty: enriched.difficulty,
    difficultyLabel: wordOfDayModel.DIFFICULTY_LABELS[enriched.difficulty] || enriched.difficulty,
    meaning: enriched.meaning || '',
    pronunciation: enriched.pronunciation || '',
    examples: Array.isArray(enriched.examples) ? enriched.examples.slice(0, 10) : [],
    status: enriched.status,
    authorName: enriched.authorName || '—',
    createdBy: enriched.audit?.createdBy || enriched.authorUserId || '',
    createDateTime: enriched.audit?.createDateTime || '',
    detailUrl: canOpen && enriched.id
      ? `/school/word-of-day?openEntry=${encodeURIComponent(enriched.id)}`
      : ''
  };
}

async function findDuplicateWord(orgId, word, excludeId = '') {
  const key = wordOfDayModel.normalizeWordKey(word);
  if (!key || !orgId) return null;
  const rows = await listWordOfDayRepositoryRows({ orgId: String(orgId).trim() });
  const list = Array.isArray(rows) ? rows : (rows?.items || []);
  return list.find((row) => {
    if (excludeId && idsEqual(row?.id, excludeId)) return false;
    return wordOfDayModel.normalizeWordKey(row?.word) === key;
  }) || null;
}

async function assertNoDuplicateWord(orgId, word, excludeId = '', context = {}) {
  const duplicate = await findDuplicateWord(orgId, word, excludeId);
  if (!duplicate) return null;
  const limited = duplicateAccessFlags(duplicate, context);
  const message = limited.canViewDetails
    ? 'This word is already saved in your organization.'
    : (String(duplicate.status || '').toLowerCase() === 'approved' || String(duplicate.status || '').toLowerCase() === 'on_hold'
      ? 'This word is already available in your organization.'
      : 'This word is already saved in your organization.');
  const error = new Error(message);
  error.code = 'WORD_OF_DAY_DUPLICATE';
  error.statusCode = 409;
  error.duplicate = await formatDuplicateSummary(duplicate, context);
  throw error;
}

function isContributionQuotaExempt(access) {
  return Boolean(access?.adminFlags?.create);
}

async function countAuthorContributionsForYear(orgId, userOrAuthorId, year) {
  const user = userOrAuthorId && typeof userOrAuthorId === 'object' ? userOrAuthorId : null;
  const targetAuthor = user ? getActorId(user) : toPublicId(userOrAuthorId);
  const targetYear = String(year || '').trim();
  if (!targetAuthor || !targetYear) return 0;
  const rows = await listWordOfDayRepositoryRows({ orgId: String(orgId || '').trim() });
  const list = Array.isArray(rows) ? rows : (rows?.items || []);
  const owned = list.filter((row) => wordOfDayAccessService.isOwnerRow(row, targetAuthor, user));
  return owned.filter((row) => resolveEntryContributionYear(row, targetYear) === targetYear).length;
}

async function assertContributionQuota(reqUser, body, access) {
  if (isContributionQuotaExempt(access)) return;
  const orgId = getActiveOrgId(reqUser);
  if (!orgId) return;
  const policy = await wordOfDayPolicyModel.getPolicyForOrg(orgId);
  const limit = Number(policy?.yearlyContributionLimitPerUser || 0);
  if (!limit) return;
  const authorPayload = await buildAuthorPayload(reqUser, body, access);
  const year = currentCalendarYear();
  const count = await countAuthorContributionsForYear(orgId, reqUser, year);
  if (count >= limit) {
    const error = new Error(`You have reached the yearly contribution limit (${limit} entries in ${year}).`);
    error.code = 'WORD_OF_DAY_QUOTA_EXCEEDED';
    error.statusCode = 403;
    error.limit = limit;
    error.count = count;
    error.year = year;
    throw error;
  }
}

async function createEntry(reqUser, body, { saveAs = 'saved', access = null } = {}) {
  assertCreateAllowed(access);
  const orgId = getActiveOrgId(reqUser);
  if (!orgId) {
    const error = new Error('Select an active organization before creating a Word of Day entry.');
    error.statusCode = 400;
    throw error;
  }
  await assertNoDuplicateWord(orgId, body?.word, '', {
    access,
    actorId: getActorId(reqUser),
    currentYear: currentCalendarYear()
  });
  await assertContributionQuota(reqUser, body, access);
  const authorName = await getActorName(reqUser);
  const status = saveAs === 'submitted' ? 'submitted' : 'saved';
  const now = new Date().toISOString();
  const workflow = status === 'submitted'
    ? {
      submittedAt: now,
      submittedBy: getActorId(reqUser),
      submittedByName: authorName
    }
    : {};
  const authorPayload = await buildAuthorPayload(reqUser, body, access);
  const payload = wordOfDayModel.sanitizeWordOfDayInput({
    ...body,
    orgId,
    status,
    workflow,
    ...authorPayload,
    audit: {
      createdBy: authorPayload.authorUserId,
      updatedBy: getActorId(reqUser)
    }
  }, { isUpdate: false });
  validateEntryMediaRefs(payload, orgId);
  const created = await schoolRepositories.wordOfDay.create(payload, { orgId });
  return enrichAuthorFields(created);
}

async function updateEntry(reqUser, id, body, { saveAs, access = null } = {}) {
  const existing = await getEntry(reqUser, id, access);
  if (!existing) {
    const error = new Error('Word of Day entry was not found.');
    error.statusCode = 404;
    throw error;
  }
  assertUpdateAllowed(existing, access, reqUser);

  if (body?.word !== undefined) {
    await assertNoDuplicateWord(getActiveOrgId(reqUser), body.word, existing.id, {
      access,
      actorId: getActorId(reqUser),
      currentYear: currentCalendarYear()
    });
  }

  if (!body || typeof body !== 'object' || !Object.keys(body).length) {
    const error = new Error('No form fields were received. Save was not applied.');
    error.statusCode = 400;
    throw error;
  }
  const patch = wordOfDayModel.sanitizeWordOfDayInput({ ...existing, ...body }, { isUpdate: true });
  validateEntryMediaRefs(patch, getActiveOrgId(reqUser), existing);
  if (access?.canChangeAuthorOnEdit && (body?.authorUserId !== undefined || body?.authorName !== undefined)) {
    const authorPayload = await buildAuthorPayload(reqUser, body, access);
    Object.assign(patch, authorPayload);
    const existingAudit = existing.audit && typeof existing.audit === 'object' ? existing.audit : {};
    const nextAuthorId = toPublicId(authorPayload.authorUserId);
    if (nextAuthorId && !idsEqual(nextAuthorId, existingAudit.createdBy)) {
      patch.audit = {
        ...existingAudit,
        ...(patch.audit && typeof patch.audit === 'object' ? patch.audit : {}),
        createdBy: nextAuthorId
      };
    }
  }
  const actorId = getActorId(reqUser);
  const year = currentCalendarYear();
  let nextStatus = existing.status;
  if (saveAs === 'submitted') {
    if (!wordOfDayAccessService.canSubmitEntryViaSave(existing, access, actorId, year, reqUser)) {
      const error = new Error('You cannot submit this entry from its current status.');
      error.statusCode = 409;
      throw error;
    }
    nextStatus = 'submitted';
  } else if (saveAs === 'saved') {
    nextStatus = String(existing.status || 'saved').toLowerCase();
  }

  const now = new Date().toISOString();
  const workflow = { ...(existing.workflow || {}) };
  if (body?.clearWorkflowNote === true) {
    if (!access?.canClearWorkflowNote) {
      const error = new Error('You do not have permission to remove the workflow note.');
      error.statusCode = 403;
      throw error;
    }
    workflow.reviewerNote = '';
  }
  if (saveAs === 'submitted') {
    Object.assign(workflow, {
      submittedAt: now,
      submittedBy: getActorId(reqUser),
      submittedByName: await getActorName(reqUser)
    });
  }
  const existingAudit = existing.audit && typeof existing.audit === 'object' ? existing.audit : {};
  const patchAudit = patch.audit && typeof patch.audit === 'object' ? patch.audit : {};
  const updated = await schoolRepositories.wordOfDay.update(id, {
    ...patch,
    status: nextStatus,
    workflow,
    audit: {
      ...existingAudit,
      ...patchAudit,
      updatedBy: getActorId(reqUser)
    }
  }, { orgId: getActiveOrgId(reqUser) });
  await deleteSupersededMediaKinds(existing, body, patch);
  return enrichAuthorFields(updated);
}

async function transitionEntry(reqUser, id, targetStatus, access, options = {}) {
  const orgId = getActiveOrgId(reqUser);
  const existing = await schoolRepositories.wordOfDay.getById(id, { orgId });
  if (!existing) {
    const error = new Error('Word of Day entry was not found.');
    error.statusCode = 404;
    throw error;
  }
  const actorId = getActorId(reqUser);
  const year = currentCalendarYear();
  const to = String(targetStatus || '').toLowerCase();
  if (!wordOfDayAccessService.canResolveTransition(existing, to, access, actorId, year, reqUser)) {
    const error = new Error('You cannot perform this status change on this entry.');
    error.statusCode = 403;
    throw error;
  }
  wordOfDayAccessService.assertDisplayRiskAcknowledged(existing, to, {
    confirmDisplayRisk: options.confirmDisplayRisk === true
  });
  const now = new Date().toISOString();
  const reviewerName = await getActorName(reqUser);
  const workflow = { ...(existing.workflow || {}), reviewerNote: cleanString(options.note, 2000) };
  if (to === 'approved') {
    Object.assign(workflow, {
      approvedAt: now,
      approvedBy: actorId,
      approvedByName: reviewerName
    });
  }
  if (to === 'rejected') {
    Object.assign(workflow, {
      rejectedAt: now,
      rejectedBy: actorId,
      rejectedByName: reviewerName
    });
  }
  if (to === 'submitted') {
    Object.assign(workflow, {
      submittedAt: now,
      submittedBy: actorId,
      submittedByName: reviewerName
    });
  }
  const updated = await schoolRepositories.wordOfDay.update(id, {
    status: to,
    workflow,
    audit: { updatedBy: actorId }
  }, { orgId });
  if (to === 'rejected') {
    try {
      await wordOfDayRejectionChatService.notifyAuthorWordRejected(updated, {
        note: workflow.reviewerNote
      });
    } catch (chatErr) {
      console.error('Word of Day rejection chat notification failed:', chatErr?.message || chatErr);
    }
  }
  return updated;
}

async function submitEntry(reqUser, id, access, options = {}) {
  const existing = await getEntry(reqUser, id, access);
  const from = String(existing?.status || '').toLowerCase();
  if (['saved', 'reopened'].includes(from)) {
    return updateEntry(reqUser, id, {}, { saveAs: 'submitted', access });
  }
  return transitionEntry(reqUser, id, 'submitted', access, options);
}

async function approveEntry(reqUser, id, note, access, options = {}) {
  return transitionEntry(reqUser, id, 'approved', access, { ...options, note });
}

async function rejectEntry(reqUser, id, note, access, options = {}) {
  return transitionEntry(reqUser, id, 'rejected', access, { ...options, note });
}

async function reopenEntry(reqUser, id, note, access, options = {}) {
  return transitionEntry(reqUser, id, 'reopened', access, { ...options, note });
}

async function holdEntry(reqUser, id, note, access, options = {}) {
  return transitionEntry(reqUser, id, 'on_hold', access, { ...options, note });
}

async function archiveEntry(reqUser, id, note, access, options = {}) {
  return transitionEntry(reqUser, id, 'archived', access, { ...options, note });
}

async function deleteEntry(reqUser, id, access = null, options = {}) {
  const existing = await getEntry(reqUser, id, access);
  if (!existing) {
    const error = new Error('Word of Day entry was not found.');
    error.statusCode = 404;
    throw error;
  }
  const year = currentCalendarYear();
  if (!wordOfDayAccessService.canDeleteEntry(existing, access, getActorId(reqUser), year, reqUser)) {
    const error = new Error('You cannot delete this entry.');
    error.statusCode = 403;
    throw error;
  }
  wordOfDayAccessService.assertDisplayRiskAcknowledged(existing, 'deleted', {
    forDelete: true,
    confirmDisplayRisk: options.confirmDisplayRisk === true
  });
  const orgId = getActiveOrgId(reqUser);
  await schoolRepositories.wordOfDay.remove(id, { orgId });
  await deleteEntryMediaFiles(existing);
  return true;
}

function firstYearFromTimestamps(row) {
  const candidates = [
    row?.audit?.createDateTime,
    row?.workflow?.submittedAt,
    row?.audit?.lastUpdateDateTime,
    row?.workflow?.approvedAt
  ];
  for (const raw of candidates) {
    const ts = String(raw || '').trim();
    if (ts.length >= 4) return ts.slice(0, 4);
  }
  return '';
}

function yearFromAudit(row) {
  const year = firstYearFromTimestamps(row);
  return year || 'Unknown';
}

function resolveEntryContributionYear(row, quotaYear = '') {
  const year = firstYearFromTimestamps(row);
  if (year) return year;
  const fallback = String(quotaYear || currentCalendarYear()).trim();
  return fallback || currentCalendarYear();
}

async function summarizeAuthorStats(reqUser, access = null) {
  const rows = await listEntries(reqUser, {}, access);
  const authorId = getActorId(reqUser);
  const mine = rows.filter((row) => wordOfDayAccessService.isOwnerRow(row, authorId, reqUser));
  const byYear = {};
  const quotaYear = currentCalendarYear();
  for (const row of mine) {
    const year = resolveEntryContributionYear(row, quotaYear);
    if (!byYear[year]) {
      byYear[year] = { saved: 0, submitted: 0, approved: 0, rejected: 0, reopened: 0, on_hold: 0, archived: 0, total: 0 };
    }
    const status = String(row.status || 'saved').toLowerCase();
    if (byYear[year][status] !== undefined) byYear[year][status] += 1;
    byYear[year].total += 1;
  }
  return { authorUserId: authorId, byYear };
}

async function searchForReview(reqUser, filters = {}, access = null) {
  if (!access?.canResolveWords && !access?.adminFlags?.resolve) {
    const error = new Error('You do not have permission to review words.');
    error.statusCode = 403;
    throw error;
  }
  if (!access?.canViewEntries && !access?.adminFlags?.readAll) {
    return [];
  }
  const orgId = getActiveOrgId(reqUser);
  const rows = await listWordOfDayRepositoryRows({ orgId });
  const list = Array.isArray(rows) ? rows : (rows?.items || []);
  const actorId = getActorId(reqUser);
  const year = currentCalendarYear();

  const visible = list.filter((row) => {
    const status = String(row?.status || '').toLowerCase();
    const visibilityView = status === 'archived' ? 'archived' : 'active';
    return wordOfDayAccessService.rowVisibleInList(row, access, actorId, year, visibilityView);
  });

  const filtered = wordOfDayReviewFilter.applyReviewFilters(visible, filters);

  const sorted = [...filtered].sort((a, b) => {
    const aMs = Date.parse(String(a?.audit?.lastUpdateDateTime || a?.audit?.createDateTime || '')) || 0;
    const bMs = Date.parse(String(b?.audit?.lastUpdateDateTime || b?.audit?.createDateTime || '')) || 0;
    return bMs - aMs;
  });

  const enrichedRows = await enrichAuthorFieldsList(sorted);
  return enrichedRows.map((row) => ({
    ...row,
    capabilities: buildEntryCapabilities(row, access, reqUser)
  }));
}

function hasActiveDisplaySuggestion(entry) {
  const ds = entry?.displaySuggestion;
  if (!ds || typeof ds !== 'object') return false;
  if (ds.reviewerCleared === true) return false;
  return Boolean(String(ds.startDate || '').trim() && String(ds.endDate || '').trim());
}

function buildEntryCapabilities(entry, access, reqUser) {
  const actorId = getActorId(reqUser);
  const year = currentCalendarYear();
  const status = String(entry?.status || '').toLowerCase();
  return {
    canEdit: wordOfDayAccessService.canUpdateEntry(entry, access, actorId, year, reqUser),
    canSubmit: wordOfDayAccessService.canSubmitEntryViaSave(entry, access, actorId, year, reqUser),
    canApprove: wordOfDayAccessService.canResolveTransition(entry, 'approved', access, actorId, year, reqUser),
    canReject: wordOfDayAccessService.canResolveTransition(entry, 'rejected', access, actorId, year, reqUser),
    canReopen: wordOfDayAccessService.canResolveTransition(entry, 'reopened', access, actorId, year, reqUser),
    canHold: wordOfDayAccessService.canResolveTransition(entry, 'on_hold', access, actorId, year, reqUser),
    canArchive: wordOfDayAccessService.canResolveTransition(entry, 'archived', access, actorId, year, reqUser),
    canDelete: wordOfDayAccessService.canDeleteEntry(entry, access, actorId, year, reqUser),
    hasDisplayHistory: wordOfDayAccessService.hasDisplayHistory(entry),
    canClearWorkflowNote: Boolean(access?.canClearWorkflowNote),
    hasWorkflowNote: Boolean(String(entry?.workflow?.reviewerNote || '').trim()),
    canClearDisplaySuggestion: Boolean(access?.canResolveWords) && hasActiveDisplaySuggestion(entry),
    hasDisplaySuggestion: hasActiveDisplaySuggestion(entry)
  };
}

async function clearDisplaySuggestion(reqUser, id, access) {
  if (!access?.canResolveWords) {
    const error = new Error('You do not have permission to clear display suggestions.');
    error.statusCode = 403;
    throw error;
  }
  const orgId = getActiveOrgId(reqUser);
  const existing = await schoolRepositories.wordOfDay.getById(id, { orgId });
  if (!existing) {
    const error = new Error('Word of Day entry was not found.');
    error.statusCode = 404;
    throw error;
  }
  if (!hasActiveDisplaySuggestion(existing)) {
    const error = new Error('This entry has no active display date suggestion to clear.');
    error.statusCode = 409;
    throw error;
  }
  const now = new Date().toISOString();
  const reviewerName = await getActorName(reqUser);
  const prev = existing.displaySuggestion && typeof existing.displaySuggestion === 'object'
    ? existing.displaySuggestion
    : {};
  const displaySuggestion = wordOfDayModel.sanitizeDisplaySuggestion({
    occasionInput: prev.occasionInput || '',
    matchedTitle: prev.matchedTitle || '',
    matchExact: prev.matchExact === true,
    matchScore: prev.matchScore,
    startDate: '',
    endDate: '',
    source: '',
    linkedHolidayIds: [],
    reviewerCleared: true,
    reviewerClearedAt: now,
    reviewerClearedBy: getActorId(reqUser),
    reviewerClearedByName: reviewerName
  }, {});
  const updated = await schoolRepositories.wordOfDay.update(id, {
    displaySuggestion,
    audit: {
      ...(existing.audit || {}),
      updatedBy: getActorId(reqUser)
    }
  }, { orgId });
  return enrichAuthorFields(updated);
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

module.exports = {
  MEDIA_LIMIT_BYTES,
  MEDIA_KINDS,
  enrichMediaRef,
  enrichEntryMedia,
  enrichAuthorFields,
  enrichAuthorFieldsList,
  mediaRefStorageKey,
  shouldDeleteSupersededMedia,
  canManageAll,
  formatTypeLabels,
  formatDuplicateSummary,
  findDuplicateWord,
  assertNoDuplicateWord,
  listEntries,
  searchForReview,
  getEntry,
  createEntry,
  updateEntry,
  submitEntry,
  approveEntry,
  rejectEntry,
  reopenEntry,
  holdEntry,
  archiveEntry,
  deleteEntry,
  summarizeAuthorStats,
  countAuthorContributionsForYear,
  isContributionQuotaExempt,
  buildEntryCapabilities,
  hasActiveDisplaySuggestion,
  clearDisplaySuggestion,
  validateUploadedFile,
  getActiveOrgId,
  getActorId,
  currentCalendarYear,
  resolveEntryContributionYear,
  yearFromAudit
};