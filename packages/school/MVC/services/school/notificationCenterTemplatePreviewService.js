'use strict';

const notificationRuleModel = require('../../models/school/notificationRuleModel');
const emailCompose = require('./notificationCenterEmailComposeService');
const managerSummary = require('./notificationCenterManagerSummaryService');
const attendanceMonitoring = require('./notificationCenterAttendanceMonitoringService');

async function previewTemplate({ ruleType, audience, label, templates = {}, baseUrl, useHtmlSource } = {}) {
  if (!notificationRuleModel.NOTIFICATION_RULE_TYPES.includes(ruleType) || !['manager', 'recipient'].includes(audience)) {
    throw new Error('Select a rule type and an email audience.');
  }
  const isMonitoring = ruleType === notificationRuleModel.ATTENDANCE_MONITORING_RULE_TYPE;
  if (isMonitoring && audience !== 'manager') throw new Error('Select the manager report template.');
  const draft = {
    subjectTemplate: String(templates.subjectTemplate || '').slice(0, 500),
    bodyTextTemplate: String(templates.bodyTextTemplate || '').slice(0, 20000),
    bodyHtmlTemplate: String(templates.bodyHtmlTemplate || '').slice(0, 20000)
  };
  const rule = { ruleType, label: String(label || '').trim().slice(0, 160) || notificationRuleModel.formatNotificationTokenLabel(ruleType) };
  const orgName = 'Example School';
  const period = { fromDate: '2026-11-02', throughDate: '2026-11-06' };
  let preview;
  if (audience === 'manager') {
    rule.managerSummary = draft;
    const run = { asOfDate: period.throughDate, ruleLabel: rule.label };
    if (isMonitoring) {
      run.attendanceMonitoring = attendanceMonitoring.buildReport({
        period,
        conditions: [{ status: 'absent', minOccurrences: 2 }],
        students: [
          { studentRecordId: 'sample-1', name: 'Alex Morgan', counts: { present: 2, late: 1, leftEarly: 1, leftEarlyExcused: 1, absent: 2 }, attendancePercent: 58, eligibleSessions: 5, attendanceCredit: 2.9 },
          { studentRecordId: 'sample-2', name: 'Sam Taylor', counts: { present: 4, absent: 1, absentExcused: 1 }, attendancePercent: 100, eligibleSessions: 4, attendanceCredit: 4 }
        ]
      });
    } else {
      run.batches = [{ recipientPersonId: 'sample-recipient', recipientName: 'Sam Taylor', itemCount: 2 }];
    }
    preview = await managerSummary.buildManagerSummaryPreview({ run, rule, managerName: 'Casey Rivera', baseUrl, orgName });
  } else {
    rule.channels = { email: { ...draft, useHtmlSource: useHtmlSource === true } };
    const isStudent = notificationRuleModel.isStudentMetricRuleType(ruleType);
    const items = isStudent
      ? [{ payload: { studentId: 'sample-1', name: 'Alex Morgan', period, metrics: { absenceCount: 2, attendanceRollupPercent: 60, punctuality: { lateSessions: 2, punctualityPercent: 60 }, classNames: ['Example class'] } } }]
      : [{ title: 'Example class', ...(ruleType.startsWith('session_') ? { id: 'sample-session', sessionDate: period.throughDate } : {}) }];
    preview = await emailCompose.buildEmailPreview({ rule, items, recipientName: 'Casey Rivera', baseUrl, orgName });
  }
  return { preview, warnings: emailCompose.getTemplateWarnings({ templates: draft, ruleType, audience }) };
}

module.exports = { previewTemplate };
