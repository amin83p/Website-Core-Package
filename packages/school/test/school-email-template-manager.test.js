'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const registry = require('../MVC/services/school/schoolEmailTemplateRegistry');
const templateService = require('../MVC/services/school/schoolEmailTemplateService');
const { sanitizeEmailHtml, safeUploadUrl } = require('../MVC/services/school/schoolEmailTemplateHtmlSanitizer');
const seedService = require('../MVC/services/school/postTrainingSurveyEmailTemplateSeedService');
const indexes = require('../config/mongoIndexes');
const { prepareEmailHtmlForInAppPreview, prepareEmailHtmlForDelivery } = require('../../../MVC/utils/brandedEmailLayout');

test('school email registry exposes Post Training Survey student email catalog', () => {
  const catalog = registry.getCatalog();
  const service = catalog.find((row) => row.serviceKey === 'POST_TRAINING_SURVEY');
  const subsection = service?.subsections?.find((row) => row.subsectionKey === 'EMAILS_TO_STUDENTS');
  assert.ok(subsection);
  assert.ok(subsection.placeholders.some((row) => row.token === 'STUDENT_NAME'));
  assert.ok(subsection.placeholders.some((row) => row.token === 'SURVEY_LINK'));
  assert.ok(subsection.placeholders.some((row) => row.token === 'ORG_NAME'));
});

test('school email placeholders normalize friendly casing and reject unknown keys', () => {
  assert.equal(
    registry.normalizePlaceholderTokens('{{Student_name}} {{surveyLink}}'),
    '{{STUDENT_NAME}} {{SURVEY_LINK}}'
  );
  assert.throws(
    () => registry.normalizePlaceholderTokens('Hello {{NOT_REGISTERED}}'),
    /Unknown email template placeholder/i
  );
});

test('school email sanitizer preserves email markup and removes unsafe content', () => {
  const html = sanitizeEmailHtml('<style>@media screen and (max-width:600px){.x{padding:4px!important;}}</style><table style="color:red"><tr><td><a href="https://example.com">Open</a><a href="{{SURVEY_LINK}}">Token link</a><img src="cid:logo" alt="Logo"><img src="/uploads/ORG_900000/school/settings/email_templates/hero.jpg" alt="Hero"></td></tr></table><script>alert(1)</script><iframe src="https://bad.example"></iframe><a href="javascript:alert(1)">bad</a>');
  assert.match(html, /<table/);
  assert.match(html, /<a href="https:\/\/example\.com"/);
  assert.match(html, /<a href="\{\{SURVEY_LINK\}\}"/);
  assert.match(html, /<img src="cid:logo"/);
  assert.match(html, /<img src="\/uploads\/ORG_900000\/school\/settings\/email_templates\/hero\.jpg"/);
  assert.equal(safeUploadUrl('/uploads/ORG_900000/school/settings/email_templates/Screenshot 2026-12-05 133938.png'), '/uploads/ORG_900000/school/settings/email_templates/Screenshot 2026-12-05 133938.png');
  assert.match(sanitizeEmailHtml('<img src="/uploads/ORG_900000/school/settings/email_templates/Screenshot 2026-12-05 133938.png" alt="Screenshot">'), /Screenshot 2026-12-05 133938\.png/);
  assert.match(html, /@media screen/);
  assert.doesNotMatch(html, /script|iframe|javascript:/i);
});

test('school email in-app preview keeps upload images same-origin', () => {
  const html = prepareEmailHtmlForInAppPreview(
    '<img src="/uploads/ORG_900000/school/settings/email_templates/Screenshot 2026-12-05 133938.png"><img src="https://old.example/uploads/GLOBAL/logo/Original/Logo1.png">',
    'http://127.0.0.1:3001'
  );
  assert.match(html, /http:\/\/127\.0\.0\.1:3001\/uploads\/ORG_900000\/school\/settings\/email_templates\/Screenshot%202026-12-05%20133938\.png\?preview=1/);
  assert.match(html, /http:\/\/127\.0\.0\.1:3001\/uploads\/GLOBAL\/logo\/Original\/Logo1\.png\?preview=1/);
  assert.equal(html.split('preview=1').length - 1, 2);
});

test('school email delivery encodes spaces in upload image URLs', () => {
  const html = prepareEmailHtmlForDelivery(
    '<img src="/uploads/ORG_900000/school/settings/email_templates/Screenshot 2026-12-05 133938.png" alt="Hero">',
    'https://school.example'
  );
  assert.match(html, /https:\/\/school\.example\/uploads\/ORG_900000\/school\/settings\/email_templates\/Screenshot%202026-12-05%20133938\.png/);
  assert.doesNotMatch(html, /Screenshot 2026-12-05 133938/);
});

test('school email service validates, sanitizes, and previews scoped template content', () => {
  const normalized = templateService.normalizeInput({
    name: 'Student invite',
    subjectTemplate: 'Hi {{Student_name}}',
    bodyTextTemplate: '{{ORG_NAME}}: Open {{Survey_link}}',
    bodyHtmlTemplate: '<p onclick="alert(1)">{{ORG_NAME}}</p>'
  });
  assert.equal(normalized.subjectTemplate, 'Hi {{STUDENT_NAME}}');
  assert.equal(normalized.bodyTextTemplate, '{{ORG_NAME}}: Open {{SURVEY_LINK}}');
  assert.doesNotMatch(normalized.bodyHtmlTemplate, /onclick/i);
  const preview = templateService.renderPreview({
    serviceKey: 'POST_TRAINING_SURVEY',
    subsectionKey: 'EMAILS_TO_STUDENTS',
    input: normalized,
    reqUser: { activeOrgId: '900000', activeOrgDisplay: { orgId: '900000', name: 'Demo School' } }
  });
  assert.match(preview.subject, /Alex Student/);
  assert.match(preview.plainText, /Demo School/);
  assert.match(preview.plainText, /sample-preview-link/);
  assert.match(preview.html, /<html/i);
});

test('school email preview banner shows only the registered service section', () => {
  const input = templateService.normalizeInput({
    name: 'Post Training Survey – Student Invitation',
    subjectTemplate: 'Survey invitation',
    bodyTextTemplate: 'Please complete the survey.',
    bodyHtmlTemplate: '<p>Please complete the survey.</p>'
  });
  const preview = templateService.renderPreview({
    serviceKey: 'POST_TRAINING_SURVEY',
    subsectionKey: 'EMAILS_TO_STUDENTS',
    input,
    reqUser: { activeOrgId: '900000' }
  });
  assert.match(preview.html, />Post Training Survey<\/p>/);
  assert.doesNotMatch(preview.html, /Post Training Survey – Student Invitation/);
  assert.doesNotMatch(preview.html, />Emails to Students<\/p>/);
});

test('school email starter template is responsive and uses the survey CTA and hero image', () => {
  const input = seedService.buildTemplateInput({
    heroUrl: '/uploads/ORG_900000/school/settings/email_templates/post-training-survey-hero.jpg'
  });
  const normalized = templateService.normalizeInput(input);
  assert.equal(normalized.name, seedService.TEMPLATE_NAME);
  assert.match(normalized.bodyHtmlTemplate, /@media screen/);
  assert.match(normalized.bodyHtmlTemplate, /href="\{\{SURVEY_LINK\}\}"/);
  assert.match(normalized.bodyHtmlTemplate, /post-training-survey-hero\.jpg/);
  assert.match(normalized.bodyTextTemplate, /\{\{LINK_EXPIRES_DATE\}\}/);
});

test('school email indexes and Settings UI are registered', () => {
  assert.ok(Array.isArray(indexes.schoolEmailTemplates));
  assert.ok(indexes.schoolEmailTemplates.some((row) => row.options?.unique && row.key?.id));
  assert.ok(indexes.schoolEmailTemplates.some((row) => row.options?.unique && row.key?.nameKey));
  const view = fs.readFileSync(path.join(__dirname, '..', 'MVC', 'views', 'school', 'settings', 'index.ejs'), 'utf8');
  const panel = fs.readFileSync(path.join(__dirname, '..', 'MVC', 'views', 'school', 'settings', 'partials', 'schoolEmailTemplatesPanel.ejs'), 'utf8');
  const client = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'public', 'scripts', 'schoolEmailTemplates.js'), 'utf8');
  const mediaPicker = fs.readFileSync(path.join(__dirname, '..', 'public', 'scripts', 'schoolSettingsMediaPicker.js'), 'utf8');
  const surveyList = fs.readFileSync(path.join(__dirname, '..', 'MVC', 'views', 'school', 'survey', 'postTrainingSurveyList.ejs'), 'utf8');
  const controller = fs.readFileSync(path.join(__dirname, '..', 'MVC', 'controllers', 'school', 'schoolEmailTemplateController.js'), 'utf8');
  const previewLayout = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'MVC', 'utils', 'brandedEmailLayout.js'), 'utf8');
  const uploadGateway = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'MVC', 'services', 'uploadGatewayStreamService.js'), 'utf8');
  assert.match(panel, /school-email-templates/);
  assert.match(panel, /schoolEmailTemplateTable/);
  assert.match(panel, /schoolEmailTemplateModal/);
  assert.match(client, /bi-three-dots-vertical/);
  assert.match(client, /SchoolSettingsMediaPicker/);
  assert.match(client, /openSchoolSettingsMediaPicker/);
  assert.match(client, /openTemplateModal[\s\S]*renderPlaceholders\(\)/);
  assert.match(client, /collectPreviewTokens/);
  assert.match(client, /schoolEmailTemplatePreviewTokenModal/);
  assert.match(client, /preparePreviewHtml/);
  assert.match(client, /blobToDataUrl/);
  assert.match(panel, /schoolEmailTemplatePreviewTokenModal/);
  assert.match(panel, /sandbox="allow-same-origin"/);
  assert.match(panel, /data-preview-width="1200"/);
  assert.match(panel, /data-preview-width="768"/);
  assert.match(panel, /data-preview-width="390"/);
  assert.match(mediaPicker, /school\/settings\/email_templates/);
  assert.match(mediaPicker, /data\.currentFolder/);
  assert.match(view, /schoolEmailTemplatesPanel/);
  assert.match(view, /schoolSettingsMediaPicker/);
  assert.match(surveyList, /data-pts-email-templates-ui="modal"/);
  assert.match(surveyList, /postTrainingSurveyEmailTemplatesModal/);
  assert.match(controller, /renderPreviewForInApp/);
  assert.match(controller, /const forwardedValue = typeof req\?\.get === 'function'/);
  assert.match(controller, /forwardedValue == null \? '' : String\(forwardedValue\)/);
  assert.match(previewLayout, /preview=1/);
  assert.match(uploadGateway, /forcePreviewStream/);
});
