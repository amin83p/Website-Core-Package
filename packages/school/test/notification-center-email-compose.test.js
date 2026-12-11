'use strict';

const assert = require('assert');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

process.env.MAIN_SECRET_KEY ||= '0123456789abcdef0123456789abcdef';
process.env.SESSION_SECRET ||= 'fedcba9876543210fedcba9876543210';
process.env.SESSION_ENCRYPTION_KEY ||= '00112233445566778899aabbccddeeff';
process.env.ACTION_STATE_KEY ||= 'ffeeddccbbaa99887766554433221100';
process.env.DATA_BACKEND = 'json';
process.env.DATA_BACKEND_STRICT = 'false';

const notificationRuleModel = require('../MVC/models/school/notificationRuleModel');
const personDisplayNameService = require('../MVC/services/school/personDisplayNameService');
const composeService = require('../MVC/services/school/notificationCenterEmailComposeService');
const registry = require('../MVC/services/school/notificationCenterEvaluatorRegistry');
const { NC_EMAIL_CLASSES } = require('../../../MVC/utils/brandedEmailLayout');

const sampleSessionItem = {
  title: 'Period 1',
  payload: {
    classData: { id: 'C1', title: 'Algebra I' },
    session: { sessionId: 'S1', date: '2026-09-01', startTime: '09:00', endTime: '10:00' }
  }
};

let originalResolveName;

test.before(() => {
  originalResolveName = personDisplayNameService.resolvePersonDisplayName;
  personDisplayNameService.resolvePersonDisplayName = async (id) => `Teacher ${id}`;
});

test.after(() => {
  personDisplayNameService.resolvePersonDisplayName = originalResolveName;
});

test('renderTemplate leaves unknown placeholders literal', () => {
  const out = composeService.renderTemplate('Hi {{TEACHER_NAME}} {{UNKNOWN_TOKEN}}', {
    TEACHER_NAME: 'Ada'
  });
  assert.equal(out, 'Hi Ada {{UNKNOWN_TOKEN}}');
});

test('renderTemplate resolves legacy session-notification camelCase placeholders', () => {
  const out = composeService.renderTemplate(
    'Hi {{teacherName}}, {{sessionCount}} sessions. {{orgName}}',
    {
      TEACHER_NAME: 'Ada',
      SESSION_COUNT: '3',
      ORG_NAME: 'Demo School'
    }
  );
  assert.equal(out, 'Hi Ada, 3 sessions. Demo School');
});

test('legacy uncompleted rule html template renders without leftover placeholders', async () => {
  const bodyHtmlTemplate = '<p>Hi {{teacherName}},</p><p>{{sessionCount}} items</p>{{sessionListHtml}}<p>{{orgName}}</p>';
  const preview = await composeService.buildEmailPreview({
    rule: {
      ruleType: 'session_not_final',
      label: 'Uncompleted sessions',
      channels: {
        email: {
          subjectTemplate: 'Reminder: {{sessionCount}} uncompleted session(s) need attention',
          bodyHtmlTemplate
        }
      }
    },
    recipientPersonId: 'T1',
    items: [sampleSessionItem],
    orgName: 'Demo School',
    baseUrl: 'https://school.example'
  });
  assert.equal(composeService.countUnrenderedTemplateTokens(preview.subject), 0);
  assert.equal(composeService.countUnrenderedTemplateTokens(preview.htmlBody), 0);
  assert.match(preview.subject, /Reminder: 1 uncompleted/);
  assert.match(preview.htmlBody, /Hi Teacher T1/);
  assert.match(preview.htmlBody, /need review and completion/i);
  assert.match(preview.htmlBody, /https:\/\/school\.example\/uploads\//);
  assert.doesNotMatch(preview.htmlBody, /font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#212529/);
});

test('custom subject only still uses uncompleted builder for session_not_final', async () => {
  const preview = await composeService.buildEmailPreview({
    rule: {
      ruleType: 'session_not_final',
      label: 'Complete sessions',
      channels: {
        email: {
          subjectTemplate: 'Custom subject {{sessionCount}}'
        }
      }
    },
    recipientPersonId: 'T1',
    items: [sampleSessionItem],
    orgName: 'Demo School',
    baseUrl: 'https://school.example'
  });
  assert.match(preview.plainText, /require review and completion/i);
  assert.equal(composeService.countUnrenderedTemplateTokens(preview.htmlBody), 0);
});

test('HTML source uses the pasted layout even with the session list token', async () => {
  const preview = await composeService.buildEmailPreview({
    rule: {
      ruleType: 'session_not_final',
      channels: { email: { useHtmlSource: true, bodyHtmlTemplate: '<h2>My reminder</h2>{{SESSION_LIST_HTML}}' } }
    },
    items: [sampleSessionItem],
    recipientPersonId: 'T1',
    orgName: 'Demo School',
    baseUrl: 'https://school.example'
  });
  assert.match(preview.htmlBody, /<h2>My reminder<\/h2>/);
  assert.match(preview.htmlBody, /Open session/);
  assert.match(preview.plainText, /Hi Teacher T1/);
});

test('session_without_book_report default mentions book coverage not session completion', async () => {
  const preview = await composeService.buildEmailPreview({
    rule: { ruleType: 'session_without_book_report', label: 'Book reports' },
    recipientPersonId: 'T1',
    items: [sampleSessionItem],
    orgName: 'Demo School',
    baseUrl: 'https://school.example'
  });
  assert.match(preview.plainText, /book coverage/i);
  assert.match(preview.plainText, /Add Book Report/i);
  assert.doesNotMatch(preview.plainText, /require review and completion/i);
  assert.match(preview.htmlBody, /Book coverage reminder/);
  assert.match(preview.htmlBody, /@media screen and \(max-width:600px\)/);
  assert.ok(preview.htmlBody.includes(NC_EMAIL_CLASSES.sessionCard));
  assert.match(preview.htmlBody, /Open session/);
  assert.ok(preview.htmlBody.includes(NC_EMAIL_CLASSES.prose));
});

test('session_not_final default uses uncompleted session completion copy', async () => {
  const preview = await composeService.buildEmailPreview({
    rule: { ruleType: 'session_not_final', label: 'Complete sessions' },
    recipientPersonId: 'T1',
    items: [sampleSessionItem],
    orgName: 'Demo School',
    baseUrl: 'https://school.example'
  });
  assert.match(preview.plainText, /require review and completion/i);
  assert.match(preview.htmlBody, /Session completion reminder/);
  assert.match(preview.htmlBody, /max-width:720px/);
  assert.ok(preview.htmlBody.includes(NC_EMAIL_CLASSES.sessionCard));
  assert.ok(preview.htmlBody.includes(NC_EMAIL_CLASSES.container));
});

test('custom bodyTextTemplate renders teacher and session list placeholders', async () => {
  const preview = await composeService.buildEmailPreview({
    rule: {
      ruleType: 'session_without_notes',
      label: 'Notes',
      channels: {
        email: {
          bodyTextTemplate: 'Hello {{TEACHER_NAME}}:\n{{SESSION_LIST}}\n— {{ORG_NAME}}'
        }
      }
    },
    recipientPersonId: 'T9',
    items: [sampleSessionItem],
    orgName: 'Demo School',
    baseUrl: 'https://school.example'
  });
  assert.match(preview.plainText, /^Hello Teacher T9:/);
  assert.match(preview.plainText, /Algebra I/);
  assert.match(preview.plainText, /— Demo School/);
});

test('sanitizeRuleInput persists email template fields on channels.email', () => {
  const sanitized = notificationRuleModel.sanitizeRuleInput({
    orgId: 'ORG1',
    label: 'Test',
    ruleType: 'session_without_book_report',
    channels: {
      email: {
        enabled: true,
        subjectTemplate: '{{RULE_LABEL}}',
        bodyTextTemplate: 'Plain {{ITEM_COUNT}}',
        bodyHtmlTemplate: '<p>{{ITEM_COUNT}}</p>'
      }
    }
  });
  assert.equal(sanitized.channels.email.subjectTemplate, '{{RULE_LABEL}}');
  assert.equal(sanitized.channels.email.bodyTextTemplate, 'Plain {{ITEM_COUNT}}');
  assert.equal(sanitized.channels.email.bodyHtmlTemplate, '<p>{{ITEM_COUNT}}</p>');
});

test('buildBatchPreview delegates to compose service for book report rules', async () => {
  const preview = await registry.buildBatchPreview({
    recipientPersonId: 'T1',
    items: [sampleSessionItem],
    rule: { ruleType: 'session_without_book_report', label: 'Book' },
    orgName: 'Demo School',
    baseUrl: 'https://school.example'
  });
  assert.match(preview.plainText, /submitted book coverage report/i);
});

test('session_assigned_reports_not_submitted default mentions report submission', async () => {
  const preview = await composeService.buildEmailPreview({
    rule: { ruleType: 'session_assigned_reports_not_submitted', label: 'Assigned reports' },
    recipientPersonId: 'T1',
    items: [sampleSessionItem],
    orgName: 'Demo School',
    baseUrl: 'https://school.example'
  });
  assert.match(preview.plainText, /assigned report/i);
  assert.match(preview.plainText, /submit/i);
  assert.match(preview.htmlBody, /Assigned reports reminder/);
});

test('session_class_conduct_not_completed default mentions save class conduct', async () => {
  const preview = await composeService.buildEmailPreview({
    rule: { ruleType: 'session_class_conduct_not_completed', label: 'Class conduct' },
    recipientPersonId: 'T1',
    items: [sampleSessionItem],
    orgName: 'Demo School',
    baseUrl: 'https://school.example'
  });
  assert.match(preview.plainText, /class conduct/i);
  assert.match(preview.plainText, /Save class conduct/i);
  assert.match(preview.htmlBody, /Class conduct reminder/);
});

test('rule form includes email template fields', () => {
  const ruleFormPath = path.join(__dirname, '../MVC/views/school/notificationCenter/ruleForm.ejs');
  const html = fs.readFileSync(ruleFormPath, 'utf8');
  const editor = fs.readFileSync(path.join(path.dirname(ruleFormPath), 'partials/ruleEmailEditor.ejs'), 'utf8');
  assert.match(html, /emailTokenCatalog/);
  assert.match(html, /partials\/ruleEmailEditor/);
  assert.match(editor, /subjectTemplate/);
  assert.match(editor, /bodyTextTemplate/);
  assert.match(editor, /bodyHtmlTemplate/);
  assert.match(editor, /iframe[^>]*sandbox/);
});
