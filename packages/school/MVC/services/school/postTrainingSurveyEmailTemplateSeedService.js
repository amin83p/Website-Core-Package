'use strict';

const schoolEmailTemplateService = require('./schoolEmailTemplateService');

const TEMPLATE_NAME = 'Post Training Survey – Student Invitation';
const TEMPLATE_NAME_KEY = TEMPLATE_NAME.toLocaleLowerCase();

function text(value) {
  return String(value == null ? '' : value).trim();
}

function escapeAttribute(value) {
  return text(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildTemplateInput({ heroUrl = '' } = {}) {
  const imageUrl = escapeAttribute(heroUrl);
  const bodyHtmlTemplate = [
    '<style type="text/css">',
    '.pts-email-card{width:100%;max-width:640px;margin:0 auto;}',
    '.pts-email-padding{padding:32px 36px;}',
    '.pts-email-cta{width:auto;}',
    '.pts-email-cta a{display:inline-block;}',
    '@media screen and (max-width:600px){',
    '.pts-email-padding{padding:24px 18px!important;}',
    '.pts-email-title{font-size:24px!important;line-height:1.25!important;}',
    '.pts-email-copy{font-size:15px!important;line-height:1.6!important;}',
    '.pts-email-cta{width:100%!important;}',
    '.pts-email-cta a{display:block!important;width:100%!important;box-sizing:border-box!important;text-align:center!important;}',
    '}',
    '</style>',
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="pts-email-card" style="width:100%;max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #d7e1e7;border-radius:14px;overflow:hidden;">',
    '<tr>',
    '<td style="padding:0;background:#eef6fb;">',
    `<img src="${imageUrl}" alt="Students learning together" width="640" style="display:block;width:100%;max-width:640px;height:auto;border:0;outline:none;text-decoration:none;">`,
    '</td>',
    '</tr>',
    '<tr>',
    '<td class="pts-email-padding" style="padding:32px 36px;">',
    '<p style="margin:0 0 12px;font-family:Segoe UI,Arial,sans-serif;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#087f8c;">Post Training Survey</p>',
    '<h2 class="pts-email-title" style="margin:0 0 18px;font-family:Segoe UI,Arial,sans-serif;font-size:28px;line-height:1.25;color:#13222c;">Your feedback helps us improve</h2>',
    '<p class="pts-email-copy" style="margin:0 0 18px;font-family:Segoe UI,Arial,sans-serif;font-size:16px;line-height:1.65;color:#13222c;">Hi {{STUDENT_FIRST_NAME}},</p>',
    '<p class="pts-email-copy" style="margin:0 0 18px;font-family:Segoe UI,Arial,sans-serif;font-size:16px;line-height:1.65;color:#53636f;">{{ORG_NAME}} would like to hear about your recent training experience. Please take a few minutes to complete the Post Training Survey so we can make future learning experiences even better.</p>',
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 24px;background:#f4f8fc;border-left:4px solid #1d5fb8;border-radius:8px;">',
    '<tr><td style="padding:16px 18px;font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.6;color:#53636f;">',
    '<strong style="color:#13222c;">Your secure link expires on {{LINK_EXPIRES_DATE}}.</strong><br>',
    'That gives you {{LINK_EXPIRES_DAYS}} days to share your feedback.',
    '</td></tr>',
    '</table>',
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="pts-email-cta" style="margin:0 0 24px;">',
    '<tr><td align="center" bgcolor="#1d5fb8" style="border-radius:8px;background:#1d5fb8;">',
    '<a href="{{SURVEY_LINK}}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 24px;font-family:Segoe UI,Arial,sans-serif;font-size:15px;font-weight:700;line-height:20px;color:#ffffff!important;text-decoration:none;background:#1d5fb8;border-radius:8px;">Start your survey</a>',
    '</td></tr>',
    '</table>',
    '<p class="pts-email-copy" style="margin:0 0 12px;font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.6;color:#53636f;">If the button does not work, copy and paste this secure link into your browser:</p>',
    '<p style="margin:0 0 22px;font-family:Segoe UI,Arial,sans-serif;font-size:13px;line-height:1.6;word-break:break-word;overflow-wrap:anywhere;"><a href="{{SURVEY_LINK}}" target="_blank" rel="noopener noreferrer" style="color:#1d5fb8;text-decoration:underline;">{{SURVEY_LINK}}</a></p>',
    '<p style="margin:0;font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.6;color:#53636f;">Questions? Please contact {{ASSIGNEE_NAME}}.<br><span style="color:#8796a0;">Survey ID: {{SURVEY_ID}}</span></p>',
    '</td>',
    '</tr>',
    '</table>'
  ].join('');

  return {
    serviceKey: 'POST_TRAINING_SURVEY',
    subsectionKey: 'EMAILS_TO_STUDENTS',
    name: TEMPLATE_NAME,
    description: 'A responsive student invitation email with branded survey call-to-action, hero image, and expiry details.',
    subjectTemplate: 'Your Post Training Survey invitation from {{ORG_NAME}}',
    bodyTextTemplate: [
      'Hi {{STUDENT_FIRST_NAME}},',
      '',
      '{{ORG_NAME}} would like to hear about your recent training experience. Please complete the Post Training Survey:',
      '{{SURVEY_LINK}}',
      '',
      'This secure link expires on {{LINK_EXPIRES_DATE}} ({{LINK_EXPIRES_DAYS}} days).',
      'Questions? Contact {{ASSIGNEE_NAME}}.',
      'Survey ID: {{SURVEY_ID}}'
    ].join('\n'),
    bodyHtmlTemplate,
    isActive: true
  };
}

async function provisionTemplate({ orgId, heroUrl, reqUser = {} } = {}) {
  const organizationId = text(orgId);
  if (!organizationId) throw new Error('Organization is required to provision the survey email template.');
  if (!text(heroUrl)) throw new Error('A hero image URL is required to provision the survey email template.');

  const input = buildTemplateInput({ heroUrl });
  const existing = (await schoolEmailTemplateService.listTemplates({
    orgId: organizationId,
    serviceKey: input.serviceKey,
    subsectionKey: input.subsectionKey,
    includeInactive: true
  })).find((row) => String(row?.nameKey || '').trim() === TEMPLATE_NAME_KEY);

  if (existing) {
    const template = await schoolEmailTemplateService.updateTemplate({
      id: existing.id,
      orgId: organizationId,
      input,
      reqUser: { ...reqUser, activeOrgId: organizationId }
    });
    return { action: 'updated', template };
  }

  const template = await schoolEmailTemplateService.createTemplate({
    orgId: organizationId,
    serviceKey: input.serviceKey,
    subsectionKey: input.subsectionKey,
    input,
    reqUser: { ...reqUser, activeOrgId: organizationId }
  });
  return { action: 'created', template };
}

module.exports = {
  TEMPLATE_NAME,
  buildTemplateInput,
  provisionTemplate
};
