'use strict';

const schoolEmailTemplateService = require('./schoolEmailTemplateService');
const registry = require('./schoolEmailTemplateRegistry');
const schoolDataService = require('./schoolDataService');
const { requireCoreModule } = require('./schoolCoreContracts');

const PLACEHOLDER_DEFINITIONS = Object.freeze(
  registry.PLACEHOLDERS.map(({ token, description }) => ({ token, description }))
);

function buildSamplePreviewContext(reqUser, overrides = {}) {
  const context = registry.getSubsection(registry.SERVICE_KEY, registry.SUBSECTION_KEY)
    .buildPreviewContext({ reqUser, overrides });
  return Object.keys(context).reduce((result, key) => {
    result[key] = context[key];
    result[key.toLowerCase()] = context[key];
    return result;
  }, {});
}

function renderOutboundEmail(templateRow = {}, context = {}) {
  const preview = schoolEmailTemplateService.renderPreview({
    serviceKey: registry.SERVICE_KEY,
    subsectionKey: registry.SUBSECTION_KEY,
    input: { name: 'Preview', ...templateRow },
    reqUser: { baseUrl: context.baseUrl },
    overrides: context
  });
  return {
    subject: preview.subject,
    plainText: preview.plainText,
    htmlBody: preview.html,
    bodyInner: preview.bodyInner
  };
}

function normalizeLegacyTemplate(row = {}) {
  const active = row.isActive !== undefined ? row.isActive !== false : row.active !== false;
  const audit = row.audit && typeof row.audit === 'object' ? row.audit : {};
  return {
    ...row,
    serviceKey: registry.SERVICE_KEY,
    subsectionKey: registry.SUBSECTION_KEY,
    nameKey: String(row.nameKey || row.name || '').trim().toLocaleLowerCase(),
    isActive: active,
    active,
    createdAt: row.createdAt || audit.createDateTime || '',
    updatedAt: row.updatedAt || audit.lastUpdateDateTime || '',
    audit
  };
}

async function listLegacyTemplatesForOrg(orgId, reqUser) {
  if (!reqUser) return [];
  try {
    const rows = await schoolDataService.fetchAllData('postTrainingSurveyEmailTemplates', {}, reqUser);
    return (Array.isArray(rows) ? rows : [])
      .filter((row) => String(row?.orgId || '').trim() === String(orgId || '').trim())
      .filter((row) => row?.isActive !== false && row?.active !== false)
      .map(normalizeLegacyTemplate);
  } catch (_) {
    return [];
  }
}

function defaultHeroUrl() {
  try {
    const branding = requireCoreModule('MVC/services/appBrandingService');
    return String(branding.getBrand?.()?.logoUrl || '/uploads/GLOBAL/logo/Logo1.png').trim();
  } catch (_) {
    return '/uploads/GLOBAL/logo/Logo1.png';
  }
}

async function provisionDefaultTemplateForOrg(orgId, reqUser) {
  // The migration/seed script remains the preferred provisioning path. This
  // lazy fallback keeps the survey workflow usable for organizations created
  // before that script was run, without changing the legacy collection.
  try {
    const { provisionTemplate } = require('./postTrainingSurveyEmailTemplateSeedService');
    const result = await provisionTemplate({
      orgId,
      heroUrl: defaultHeroUrl(),
      reqUser: { ...(reqUser || {}), activeOrgId: orgId }
    });
    return result?.template ? [{ ...result.template, active: result.template.isActive !== false }] : [];
  } catch (error) {
    // A concurrent request may win the unique-name race. Re-read below and
    // let the caller use the winner; other failures should not hide the empty
    // state from the user.
    if (Number(error?.statusCode) !== 409) return [];
    return schoolEmailTemplateService.listTemplates({
      orgId,
      serviceKey: registry.SERVICE_KEY,
      subsectionKey: registry.SUBSECTION_KEY,
      includeInactive: false
    });
  }
}

function buildTemplatePreview(reqUser, templates = {}) {
  return renderOutboundEmail(templates, { ...buildSamplePreviewContext(reqUser), baseUrl: reqUser?.baseUrl || reqUser?.appBaseUrl || '' });
}

async function listTemplatesForOrg(orgId, reqUser) {
  const rows = await schoolEmailTemplateService.listTemplates({
    orgId,
    serviceKey: registry.SERVICE_KEY,
    subsectionKey: registry.SUBSECTION_KEY,
    includeInactive: false
  });
  if (rows.length) return rows.map((row) => ({ ...row, active: row.isActive !== false, audit: row.audit || {} }));
  const legacy = await listLegacyTemplatesForOrg(orgId, reqUser);
  if (legacy.length) return legacy;
  return provisionDefaultTemplateForOrg(orgId, reqUser);
}

async function getTemplateById(templateId, orgId, reqUser) {
  const row = await schoolEmailTemplateService.getTemplate(templateId, {
    orgId, serviceKey: registry.SERVICE_KEY, subsectionKey: registry.SUBSECTION_KEY
  });
  if (!row) {
    const legacy = (await listLegacyTemplatesForOrg(orgId, reqUser))
      .find((item) => String(item.id || '') === String(templateId || ''));
    if (legacy) return legacy;
    throw new Error('Email template not found.');
  }
  return { ...row, active: row.isActive !== false };
}

async function createTemplate(orgId, body, reqUser) {
  const template = await schoolEmailTemplateService.createTemplate({
    orgId, serviceKey: registry.SERVICE_KEY, subsectionKey: registry.SUBSECTION_KEY,
    input: { ...body, isActive: body?.isActive ?? body?.active }, reqUser
  });
  return { ...template, active: template.isActive !== false };
}

async function updateTemplate(templateId, orgId, body, reqUser) {
  const template = await schoolEmailTemplateService.updateTemplate({
    id: templateId, orgId,
    input: { ...body, isActive: body?.isActive ?? body?.active }, reqUser
  });
  return { ...template, active: template.isActive !== false };
}

async function deleteTemplate(templateId, orgId) {
  return schoolEmailTemplateService.deleteTemplate({ id: templateId, orgId });
}

module.exports = {
  PLACEHOLDER_DEFINITIONS,
  buildSamplePreviewContext,
  buildTemplatePreview,
  renderOutboundEmail,
  listTemplatesForOrg,
  getTemplateById,
  createTemplate,
  updateTemplate,
  deleteTemplate
};
