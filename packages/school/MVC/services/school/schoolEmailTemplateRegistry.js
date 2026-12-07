'use strict';

const SERVICE_KEY = 'POST_TRAINING_SURVEY';
const SUBSECTION_KEY = 'EMAILS_TO_STUDENTS';

function text(value) {
  return String(value == null ? '' : value).trim();
}

function sampleOrgName(reqUser) {
  const org = reqUser?.activeOrg || reqUser?.org || {};
  const activeDisplay = reqUser?.activeOrgDisplay || {};
  const activeOrgId = text(reqUser?.activeOrgId);
  const allowed = Array.isArray(reqUser?.allowedOrgs) ? reqUser.allowedOrgs : [];
  const allowedOrg = allowed.find((row) => text(row?.orgId || row?.id) === activeOrgId) || {};
  return text(
    org.name
    || org.orgName
    || org.displayName
    || activeDisplay.name
    || allowedOrg.name
    || allowedOrg.orgName
    || allowedOrg.organizationName
    || reqUser?.activeOrgName
  ) || 'Your organization';
}

function sampleAppName() {
  try {
    const { requireCoreModule } = require('./schoolCoreContracts');
    const branding = requireCoreModule('MVC/services/appBrandingService').getBrand?.() || {};
    return text(branding.appName || branding.appShortName) || 'School Portal';
  } catch (_) {
    return 'School Portal';
  }
}

const PLACEHOLDERS = Object.freeze([
  { token: 'STUDENT_NAME', label: 'Student name', description: 'Student full name.', valueType: 'text', sampleValue: 'Alex Student' },
  { token: 'STUDENT_FIRST_NAME', label: 'Student first name', description: 'Student first name.', valueType: 'text', sampleValue: 'Alex' },
  { token: 'SURVEY_LINK', label: 'Survey link', description: 'The secure link the student uses to open the survey.', valueType: 'url', sampleValue: 'https://example.school/school/post-training-surveys/sample-preview-link' },
  { token: 'LINK_EXPIRES_DATE', label: 'Link expiry date', description: 'Survey link expiration date.', valueType: 'date', sampleValue: 'January 15, 2027', sampleInputValue: '2027-01-15' },
  { token: 'LINK_EXPIRES_DAYS', label: 'Link expiry days', description: 'Number of days until the survey link expires.', valueType: 'number', sampleValue: '14' },
  { token: 'ORG_NAME', label: 'Organization name', description: 'Active organization display name.', valueType: 'text', sampleValue: 'Your organization' },
  { token: 'APP_NAME', label: 'Application name', description: 'Application display name from branding.', valueType: 'text', sampleValue: 'School Portal' },
  { token: 'ASSIGNEE_NAME', label: 'Assignee name', description: 'Current survey assignee name.', valueType: 'text', sampleValue: 'Jamie Staff' },
  { token: 'SURVEY_ID', label: 'Survey ID', description: 'Post Training Survey identifier.', valueType: 'text', sampleValue: 'PTS-2026-SAMPLE' }
]);

const SERVICE_REGISTRY = Object.freeze([
  Object.freeze({
    serviceKey: SERVICE_KEY,
    label: 'Post Training Survey',
    description: 'Email templates sent to students for Post Training Survey workflows.',
    subsections: Object.freeze([Object.freeze({
      subsectionKey: SUBSECTION_KEY,
      label: 'Emails to Students',
      description: 'Templates used for student survey invitations and reminders.',
      placeholders: PLACEHOLDERS,
      buildPreviewContext({ reqUser, overrides = {} } = {}) {
        const baseUrl = text(reqUser?.baseUrl || reqUser?.appBaseUrl).replace(/\/$/, '') || 'https://example.school';
        const sampleLink = `${baseUrl}/school/post-training-surveys/sample-preview-link`;
        const context = {
          STUDENT_NAME: 'Alex Student',
          STUDENT_FIRST_NAME: 'Alex',
          SURVEY_LINK: sampleLink,
          LINK_EXPIRES_DATE: 'January 15, 2027',
          LINK_EXPIRES_DAYS: '14',
          ORG_NAME: sampleOrgName(reqUser),
          APP_NAME: sampleAppName(),
          ASSIGNEE_NAME: 'Jamie Staff',
          SURVEY_ID: 'PTS-2026-SAMPLE'
        };
        return { ...context, ...(overrides && typeof overrides === 'object' ? overrides : {}) };
      }
    })])
  })
]);

function normalizeKey(value) {
  return text(value).replace(/[^a-z0-9]/gi, '').toUpperCase();
}

function getService(serviceKey) {
  const key = text(serviceKey).toUpperCase();
  return SERVICE_REGISTRY.find((row) => row.serviceKey === key) || null;
}

function getSubsection(serviceKey, subsectionKey) {
  const service = getService(serviceKey);
  const key = text(subsectionKey).toUpperCase();
  return service?.subsections?.find((row) => row.subsectionKey === key) || null;
}

function getPlaceholder(serviceKey, subsectionKey, token) {
  const subsection = getSubsection(serviceKey, subsectionKey);
  const normalized = normalizeKey(token);
  return subsection?.placeholders?.find((row) => normalizeKey(row.token) === normalized) || null;
}

function normalizePlaceholderTokens(value, { serviceKey = SERVICE_KEY, subsectionKey = SUBSECTION_KEY } = {}) {
  const source = String(value == null ? '' : value);
  const unknown = new Set();
  const normalized = source.replace(/\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g, (match, token) => {
    const definition = getPlaceholder(serviceKey, subsectionKey, token);
    if (!definition) {
      unknown.add(String(token));
      return match;
    }
    return `{{${definition.token}}}`;
  });
  if (unknown.size) {
    const error = new Error(`Unknown email template placeholder(s): ${Array.from(unknown).join(', ')}.`);
    error.statusCode = 400;
    error.unknownPlaceholders = Array.from(unknown);
    throw error;
  }
  return normalized;
}

function getCatalog() {
  return SERVICE_REGISTRY.map((service) => ({
    serviceKey: service.serviceKey,
    label: service.label,
    description: service.description,
    subsections: service.subsections.map((subsection) => ({
      subsectionKey: subsection.subsectionKey,
      label: subsection.label,
      description: subsection.description,
      placeholders: subsection.placeholders.map((placeholder) => ({ ...placeholder }))
    }))
  }));
}

module.exports = {
  SERVICE_KEY,
  SUBSECTION_KEY,
  PLACEHOLDERS,
  SERVICE_REGISTRY,
  getCatalog,
  getService,
  getSubsection,
  getPlaceholder,
  normalizePlaceholderTokens
};
