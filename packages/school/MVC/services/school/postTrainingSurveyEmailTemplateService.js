'use strict';

const schoolDataService = require('./schoolDataService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual } = requireCoreModule('MVC/utils/idAdapter');
const { buildBrandedEmailLayout } = requireCoreModule('MVC/utils/brandedEmailLayout');
const notificationCenterEmailComposeService = require('./notificationCenterEmailComposeService');
const { renderTemplate } = notificationCenterEmailComposeService;

const PLACEHOLDER_DEFINITIONS = Object.freeze([
  { token: 'STUDENT_NAME', description: 'Student full name as stored on the survey.' },
  { token: 'STUDENT_FIRST_NAME', description: 'First token of the student name (preview approximation).' },
  { token: 'SURVEY_LINK', description: 'Expiring link for the student to open the survey.' },
  { token: 'LINK_EXPIRES_DATE', description: 'Survey link expiration date in organization timezone.' },
  { token: 'LINK_EXPIRES_DAYS', description: 'Number of days until the survey link expires.' },
  { token: 'ORG_NAME', description: 'Active organization display name.' },
  { token: 'APP_NAME', description: 'Application name from branding settings.' },
  { token: 'ASSIGNEE_NAME', description: 'Current survey assignee name.' },
  { token: 'SURVEY_ID', description: 'Post training survey identifier.' }
]);

function normalizeText(value) {
  return String(value || '').trim();
}

function normalizeNameKey(name) {
  return normalizeText(name).toLowerCase();
}

function resolveAppDisplayName() {
  try {
    const appBrandingService = requireCoreModule('MVC/services/appBrandingService');
    const brand = appBrandingService.getBrand?.() || {};
    return normalizeText(brand.appName || brand.appShortName) || 'School Portal';
  } catch (_) {
    return 'School Portal';
  }
}

function resolveOrgDisplayName(reqUser) {
  const org = reqUser?.activeOrg || reqUser?.org || {};
  return normalizeText(org.name || org.orgName || org.displayName) || 'Your organization';
}

function resolveBaseUrl(reqUser) {
  const fromUser = normalizeText(reqUser?.baseUrl || reqUser?.appBaseUrl);
  if (fromUser) return fromUser.replace(/\/$/, '');
  return '';
}

function buildSamplePreviewContext(reqUser, overrides = {}) {
  const sampleLink = `${resolveBaseUrl(reqUser) || 'https://example.school'}/school/post-training-surveys/sample-preview-link`;
  return {
    STUDENT_NAME: 'Alex Student',
    STUDENT_FIRST_NAME: 'Alex',
    student_name: 'Alex Student',
    student_first_name: 'Alex',
    SURVEY_LINK: sampleLink,
    survey_link: sampleLink,
    LINK_EXPIRES_DATE: 'January 15, 2027',
    link_expires_date: 'January 15, 2027',
    LINK_EXPIRES_DAYS: '14',
    link_expires_days: '14',
    ORG_NAME: resolveOrgDisplayName(reqUser),
    org_name: resolveOrgDisplayName(reqUser),
    APP_NAME: resolveAppDisplayName(),
    app_name: resolveAppDisplayName(),
    ASSIGNEE_NAME: 'Jamie Staff',
    assignee_name: 'Jamie Staff',
    SURVEY_ID: 'PTS-2026-SAMPLE',
    survey_id: 'PTS-2026-SAMPLE',
    ...overrides
  };
}

function renderOutboundEmail(templateRow = {}, context = {}) {
  const subjectTemplate = normalizeText(templateRow.subjectTemplate);
  const bodyTextTemplate = normalizeText(templateRow.bodyTextTemplate);
  const bodyHtmlTemplate = normalizeText(templateRow.bodyHtmlTemplate);
  const baseUrl = normalizeText(context.baseUrl || '');
  const plainText = renderTemplate(bodyTextTemplate, context);
  const bodyInner = renderTemplate(bodyHtmlTemplate, context);
  const htmlBody = bodyHtmlTemplate
    ? buildBrandedEmailLayout({
      baseUrl,
      eyebrow: 'Post training survey',
      title: 'Survey invitation',
      preheader: renderTemplate(subjectTemplate, context),
      bodyHtml: bodyInner
    })
    : '';
  return {
    subject: renderTemplate(subjectTemplate, context),
    plainText,
    htmlBody,
    bodyInner
  };
}

function buildTemplatePreview(reqUser, templates = {}) {
  const context = buildSamplePreviewContext(reqUser);
  const baseUrl = resolveBaseUrl(reqUser);
  return renderOutboundEmail(templates, { ...context, baseUrl });
}

async function listTemplatesForOrg(orgId, reqUser) {
  const rows = await schoolDataService.fetchAllData('postTrainingSurveyEmailTemplates', {}, reqUser);
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => idsEqual(row?.orgId, orgId))
    .filter((row) => row?.active !== false)
    .map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description || '',
      audit: row.audit || {}
    }))
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' }));
}

async function getTemplateById(templateId, orgId, reqUser) {
  const row = await schoolDataService.getDataById('postTrainingSurveyEmailTemplates', templateId, reqUser);
  if (!row || !idsEqual(row.orgId, orgId)) {
    throw new Error('Email template not found.');
  }
  return row;
}

async function assertUniqueTemplateName(orgId, name, excludeId, reqUser) {
  const key = normalizeNameKey(name);
  if (!key) throw new Error('Template name is required.');
  const rows = await schoolDataService.fetchAllData('postTrainingSurveyEmailTemplates', {}, reqUser);
  const clash = (Array.isArray(rows) ? rows : []).find((row) => (
    idsEqual(row?.orgId, orgId)
    && normalizeNameKey(row?.name) === key
    && String(row?.id || '') !== String(excludeId || '')
  ));
  if (clash) throw new Error('An email template with this name already exists.');
}

async function createTemplate(orgId, body, reqUser) {
  const name = normalizeText(body?.name);
  await assertUniqueTemplateName(orgId, name, null, reqUser);
  const userId = String(reqUser?.id || 'SYSTEM');
  return schoolDataService.addData('postTrainingSurveyEmailTemplates', {
    orgId,
    name,
    subjectTemplate: normalizeText(body?.subjectTemplate),
    bodyTextTemplate: normalizeText(body?.bodyTextTemplate),
    bodyHtmlTemplate: normalizeText(body?.bodyHtmlTemplate),
    description: normalizeText(body?.description),
    active: body?.active !== false,
    audit: { createUser: userId, lastUpdateUser: userId }
  }, reqUser);
}

async function updateTemplate(templateId, orgId, body, reqUser) {
  const current = await getTemplateById(templateId, orgId, reqUser);
  const name = normalizeText(body?.name) || current.name;
  await assertUniqueTemplateName(orgId, name, templateId, reqUser);
  const userId = String(reqUser?.id || 'SYSTEM');
  return schoolDataService.updateData('postTrainingSurveyEmailTemplates', templateId, {
    orgId,
    name,
    subjectTemplate: normalizeText(body?.subjectTemplate ?? current.subjectTemplate),
    bodyTextTemplate: normalizeText(body?.bodyTextTemplate ?? current.bodyTextTemplate),
    bodyHtmlTemplate: normalizeText(body?.bodyHtmlTemplate ?? current.bodyHtmlTemplate),
    description: normalizeText(body?.description ?? current.description),
    active: body?.active !== undefined ? body.active !== false : current.active !== false,
    audit: { ...current.audit, lastUpdateUser: userId }
  }, reqUser);
}

async function deleteTemplate(templateId, orgId, reqUser) {
  await getTemplateById(templateId, orgId, reqUser);
  await schoolDataService.deleteData('postTrainingSurveyEmailTemplates', templateId, reqUser);
  return true;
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