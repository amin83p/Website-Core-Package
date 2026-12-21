'use strict';

const schoolRepositories = require('../../repositories/school');
const payItForwardService = require('./payItForwardService');
const wordOfDayPolicyModel = require('../../models/school/wordOfDayPolicyModel');
const { resolveDailyFeaturePublicOrgId } = require('./dailyFeaturePublicOrgResolver');
const { requireCoreModule } = require('./schoolCoreModuleResolver');
const paginate = requireCoreModule('MVC/utils/paginationHelper');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const GALLERY_PAGE_SIZE = 24;

function layoutVariantForId(id) {
  const text = String(id || '');
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) - hash) + text.charCodeAt(i);
    hash |= 0;
  }
  const bucket = Math.abs(hash) % 3;
  if (bucket === 0) return 'lg';
  if (bucket === 1) return 'md';
  return 'sm';
}

function formatOccurredAtLabel(iso) {
  const text = String(iso || '').trim();
  if (!text) return '';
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

function enrichPublicMedia(entry) {
  return payItForwardService.enrichEntry(entry);
}

function toPublicGalleryItem(entry) {
  const enriched = enrichPublicMedia(entry);
  const photoUrl = String(enriched?.photo?.url || '').trim();
  if (!photoUrl) return null;
  const id = String(entry?.id || '').trim();
  const audioUrl = String(enriched?.audio?.url || '').trim();
  const audio = audioUrl
    ? {
      url: audioUrl,
      fileName: String(enriched?.audio?.fileName || '').trim(),
      mimeType: String(enriched?.audio?.mimeType || 'audio/mpeg').trim() || 'audio/mpeg'
    }
    : null;
  return {
    id,
    title: String(entry?.title || '').trim() || 'Pay It Forward',
    content: String(entry?.content || '').trim(),
    occurredAt: String(entry?.occurredAt || '').trim(),
    occurredAtLabel: formatOccurredAtLabel(entry?.occurredAt),
    photo: { url: photoUrl },
    audio,
    layoutVariant: layoutVariantForId(id)
  };
}

async function resolvePublicOrgId(req) {
  return resolveDailyFeaturePublicOrgId(req, wordOfDayPolicyModel, payItForwardService.getActiveOrgId);
}

function assertGalleryAvailable(orgId) {
  const org = String(orgId || '').trim();
  if (!org) {
    const error = new Error('Pay It Forward gallery is not available for this organization.');
    error.statusCode = 404;
    throw error;
  }
  return org;
}

async function listPhotoEntriesForOrg(orgId) {
  const targetOrg = String(orgId || '').trim();
  const rows = await payItForwardService.listPayItForwardRepositoryRows(targetOrg);
  const list = Array.isArray(rows) ? rows : (rows?.items || []);
  return list
    .map((row) => toPublicGalleryItem(row))
    .filter(Boolean)
    .sort((a, b) => {
      const aTs = Date.parse(a.occurredAt || '') || 0;
      const bTs = Date.parse(b.occurredAt || '') || 0;
      if (aTs !== bTs) return aTs - bTs;
      return String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' });
    });
}

function normalizePage(value) {
  const page = Math.max(1, Math.floor(Number(value) || 1));
  return Number.isFinite(page) ? page : 1;
}

function normalizeLimit(value) {
  const limit = Math.floor(Number(value) || GALLERY_PAGE_SIZE);
  if (!Number.isFinite(limit) || limit < 1) return GALLERY_PAGE_SIZE;
  return Math.min(48, Math.max(1, limit));
}

async function listGalleryPage(orgId, options = {}) {
  assertGalleryAvailable(orgId);
  const page = normalizePage(options.page);
  const limit = normalizeLimit(options.limit);
  const all = await listPhotoEntriesForOrg(orgId);
  const { data, pagination } = paginate(all, page, limit);
  return {
    items: data,
    pagination: {
      ...pagination,
      page: pagination.currentPage,
      hasMore: pagination.currentPage < pagination.totalPages
    }
  };
}

function buildOrgQuerySuffix(orgId, globalPolicy) {
  const org = String(orgId || '').trim();
  const publicSource = String(globalPolicy?.publicSourceOrgId || '').trim();
  if (!org || (publicSource && idsEqual(org, publicSource))) return '';
  return `?org=${encodeURIComponent(toPublicId(org))}`;
}

module.exports = {
  GALLERY_PAGE_SIZE,
  resolvePublicOrgId,
  assertGalleryAvailable,
  listGalleryPage,
  listPhotoEntriesForOrg,
  buildOrgQuerySuffix,
  toPublicGalleryItem,
  layoutVariantForId
};