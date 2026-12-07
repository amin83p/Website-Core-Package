'use strict';

const schoolEmailTemplateService = require('./schoolEmailTemplateService');
const registry = require('./schoolEmailTemplateRegistry');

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

function buildTemplatePreview(reqUser, templates = {}) {
  return renderOutboundEmail(templates, { ...buildSamplePreviewContext(reqUser), baseUrl: reqUser?.baseUrl || reqUser?.appBaseUrl || '' });
}

async function listTemplatesForOrg(orgId) {
  const rows = await schoolEmailTemplateService.listTemplates({
    orgId,
    serviceKey: registry.SERVICE_KEY,
    subsectionKey: registry.SUBSECTION_KEY,
    includeInactive: false
  });
  return rows.map((row) => ({ ...row, active: row.isActive !== false, audit: row.audit || {} }));
}

async function getTemplateById(templateId, orgId) {
  const row = await schoolEmailTemplateService.getTemplate(templateId, {
    orgId, serviceKey: registry.SERVICE_KEY, subsectionKey: registry.SUBSECTION_KEY
  });
  if (!row) throw new Error('Email template not found.');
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
