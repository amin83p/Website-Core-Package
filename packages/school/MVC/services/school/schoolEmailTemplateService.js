'use strict';

const path = require('path');
const registry = require('./schoolEmailTemplateRegistry');
const repository = require('../../repositories/school/schoolEmailTemplateRepository');
const { sanitizeEmailHtml } = require('./schoolEmailTemplateHtmlSanitizer');
const { requireCoreModule } = require('./schoolCoreContracts');
const {
  buildBrandedEmailLayout,
  prepareEmailHtmlForInAppPreview
} = requireCoreModule('MVC/utils/brandedEmailLayout');
const uploadStorage = requireCoreModule('MVC/services/uploadStorageService');
const { renderTemplate } = require('./notificationCenterEmailComposeService');

const LIMITS = Object.freeze({ name: 200, description: 2000, subject: 1000, body: 50000 });
const PREVIEW_IMAGE_LIMIT_BYTES = 5 * 1024 * 1024;

function text(value) { return String(value == null ? '' : value).trim(); }
function nameKey(value) { return text(value).toLocaleLowerCase(); }
function userId(reqUser) { return text(reqUser?.id || reqUser?.userId) || 'SYSTEM'; }
function orgIdFrom(reqUser, value) { return text(value || reqUser?.activeOrgId); }
function escapeHtmlValue(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function uploadRefFromPreviewSrc(value) {
  const raw = text(value);
  if (/^\/uploads\//i.test(raw)) return raw.split(/[?#]/)[0];
  const match = raw.match(/^https?:\/\/[^/]+(\/uploads\/[^?#"']+)/i);
  return match?.[1] || '';
}

function previewMimeType(ref, fallback = '') {
  const extension = path.extname(String(ref || '').split(/[?#]/)[0].toLowerCase());
  const known = {
    '.avif': 'image/avif',
    '.bmp': 'image/bmp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp'
  }[extension];
  return known || (String(fallback || '').toLowerCase().startsWith('image/') ? fallback : '');
}

async function inlinePreviewUploadImages(html = '') {
  let output = String(html || '');
  if (!output) return output;
  const sourceMatches = [...output.matchAll(/\bsrc=(['"])([^'"]+)\1/gi)];
  const refs = [...new Set(sourceMatches.map((match) => uploadRefFromPreviewSrc(match[2])).filter(Boolean))];
  for (const ref of refs) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const payload = await uploadStorage.readBuffer(ref);
      const buffer = Buffer.isBuffer(payload?.buffer) ? payload.buffer : Buffer.from(payload?.buffer || '');
      if (!buffer.length || buffer.length > PREVIEW_IMAGE_LIMIT_BYTES) continue;
      const mimeType = previewMimeType(ref, payload?.mimeType);
      if (!mimeType) continue;
      const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`;
      sourceMatches
        .map((match) => match[2])
        .filter((source) => uploadRefFromPreviewSrc(source) === ref)
        .forEach((source) => {
          output = output.split(`src="${source}"`).join(`src="${dataUrl}"`);
          output = output.split(`src='${source}'`).join(`src='${dataUrl}'`);
        });
    } catch (_) {
      // Keep the URL when an optional preview asset cannot be read. The preview
      // remains useful for the rest of the template and does not block saving.
    }
  }
  return output;
}

function assertScope(serviceKey, subsectionKey) {
  const subsection = registry.getSubsection(serviceKey, subsectionKey);
  if (!subsection) {
    const error = new Error('The selected email template service or subsection is not registered.');
    error.statusCode = 400;
    throw error;
  }
  return subsection;
}

function bounded(value, limit, label) {
  const result = text(value);
  if (result.length > limit) {
    const error = new Error(`${label} must be ${limit} characters or fewer.`);
    error.statusCode = 400;
    throw error;
  }
  return result;
}

function normalizeInput(body = {}, {
  serviceKey = registry.SERVICE_KEY,
  subsectionKey = registry.SUBSECTION_KEY,
  current = null
} = {}) {
  const nextServiceKey = text(serviceKey || body.serviceKey || current?.serviceKey).toUpperCase();
  const nextSubsectionKey = text(subsectionKey || body.subsectionKey || current?.subsectionKey).toUpperCase();
  assertScope(nextServiceKey, nextSubsectionKey);
  const name = bounded(body.name ?? current?.name, LIMITS.name, 'Template name');
  if (!name) { const error = new Error('Template name is required.'); error.statusCode = 400; throw error; }
  const subjectTemplate = bounded(body.subjectTemplate ?? current?.subjectTemplate, LIMITS.subject, 'Subject template');
  const bodyTextTemplate = bounded(body.bodyTextTemplate ?? current?.bodyTextTemplate, LIMITS.body, 'Plain-text body');
  const bodyHtmlTemplate = sanitizeEmailHtml(bounded(body.bodyHtmlTemplate ?? current?.bodyHtmlTemplate, LIMITS.body, 'HTML body'));
  const normalized = {
    serviceKey: nextServiceKey,
    subsectionKey: nextSubsectionKey,
    name,
    nameKey: nameKey(name),
    description: bounded(body.description ?? current?.description, LIMITS.description, 'Description'),
    subjectTemplate: registry.normalizePlaceholderTokens(subjectTemplate, { serviceKey: nextServiceKey, subsectionKey: nextSubsectionKey }),
    bodyTextTemplate: registry.normalizePlaceholderTokens(bodyTextTemplate, { serviceKey: nextServiceKey, subsectionKey: nextSubsectionKey }),
    bodyHtmlTemplate: registry.normalizePlaceholderTokens(bodyHtmlTemplate, { serviceKey: nextServiceKey, subsectionKey: nextSubsectionKey }),
    isActive: body.isActive !== undefined ? body.isActive !== false : (current?.isActive !== false),
    schemaVersion: 1
  };
  return normalized;
}

function auditPayload(input, reqUser, current = null) {
  const uid = userId(reqUser);
  const timestamp = new Date().toISOString();
  return {
    ...input,
    audit: {
      ...(current?.audit || {}),
      ...(current ? {} : { createUser: uid, createDateTime: timestamp }),
      lastUpdateUser: uid,
      lastUpdateDateTime: timestamp
    },
    createdAt: current?.createdAt || timestamp,
    updatedAt: timestamp
  };
}

function getCatalog() { return registry.getCatalog(); }

async function listTemplates({
  orgId,
  serviceKey = registry.SERVICE_KEY,
  subsectionKey = registry.SUBSECTION_KEY,
  includeInactive = false
} = {}) {
  const scope = { orgId: text(orgId), serviceKey, subsectionKey, includeInactive: includeInactive === true };
  if (!scope.orgId) return [];
  assertScope(scope.serviceKey, scope.subsectionKey);
  return repository.list(scope);
}

async function getTemplate(id, { orgId, serviceKey, subsectionKey } = {}) {
  if (!text(orgId)) return null;
  return repository.getById(id, { orgId, serviceKey, subsectionKey });
}

async function createTemplate({ orgId, serviceKey, subsectionKey, input, reqUser }) {
  if (!text(orgId)) { const error = new Error('Organization is required.'); error.statusCode = 400; throw error; }
  const normalized = normalizeInput(input, { serviceKey, subsectionKey });
  return repository.create(auditPayload({ ...normalized, orgId: text(orgId) }, reqUser));
}

async function updateTemplate({ id, orgId, input, reqUser }) {
  const current = await getTemplate(id, { orgId });
  if (!current) { const error = new Error('Email template not found.'); error.statusCode = 404; throw error; }
  const normalized = normalizeInput(input, {
    serviceKey: current.serviceKey,
    subsectionKey: current.subsectionKey,
    current
  });
  return repository.update(id, auditPayload(normalized, reqUser, current), { orgId });
}

async function deleteTemplate({ id, orgId }) { return repository.remove(id, { orgId }); }

function renderPreview({ serviceKey, subsectionKey, input = {}, reqUser, overrides = {}, previewOrigin = '' } = {}) {
  const subsection = assertScope(serviceKey, subsectionKey);
  const normalized = normalizeInput({ name: 'Preview', ...input }, { serviceKey, subsectionKey });
  const context = subsection.buildPreviewContext({ reqUser, overrides });
  const subject = renderTemplate(normalized.subjectTemplate, context);
  const plainText = renderTemplate(normalized.bodyTextTemplate, context);
  const htmlContext = Object.keys(context).reduce((result, key) => {
    const definition = registry.getPlaceholder(serviceKey, subsectionKey, key);
    result[key] = definition?.valueType === 'html' ? context[key] : escapeHtmlValue(context[key]);
    return result;
  }, {});
  const bodyInner = sanitizeEmailHtml(renderTemplate(normalized.bodyHtmlTemplate, htmlContext));
  const rawHtml = bodyInner
    ? buildBrandedEmailLayout({
      baseUrl: text(reqUser?.baseUrl || reqUser?.appBaseUrl),
      eyebrow: registry.getService(serviceKey)?.label || subsection.label,
      title: '',
      preheader: subject,
      bodyHtml: bodyInner
    })
    : '';
  const html = rawHtml ? prepareEmailHtmlForInAppPreview(rawHtml, previewOrigin) : '';
  return { subject, plainText, bodyInner, html, context };
}

async function renderPreviewForInApp(options = {}) {
  const preview = renderPreview(options);
  preview.html = await inlinePreviewUploadImages(preview.html);
  return preview;
}

async function resolveTemplateForConsumer({ orgId, serviceKey, subsectionKey, templateId } = {}) {
  return getTemplate(templateId, { orgId, serviceKey, subsectionKey });
}

module.exports = {
  LIMITS,
  getCatalog,
  normalizeInput,
  listTemplates,
  getTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  renderPreview,
  renderPreviewForInApp,
  inlinePreviewUploadImages,
  resolveTemplateForConsumer
};
