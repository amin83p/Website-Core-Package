'use strict';

module.exports = Object.freeze({
  schoolStudents: [
    { key: { id: 1 }, options: { name: 'idx_school_students_id', unique: true } },
    { key: { orgId: 1, status: 1, 'audit.lastUpdateDateTime': -1 }, options: { name: 'idx_school_students_org_status_updated' } },
    { key: { orgId: 1, personId: 1 }, options: { name: 'idx_school_students_org_person', unique: true } },
    { key: { orgId: 1, 'audit.lastUpdateDateTime': -1, id: -1 }, options: { name: 'idx_school_students_org_updated_id' } }
  ],
  schoolTimesheets: [
    { key: { id: 1 }, options: { name: 'idx_school_timesheets_id', unique: true } },
    { key: { orgId: 1, periodId: 1, teacherId: 1 }, options: { name: 'idx_school_timesheets_org_period_teacher', unique: true } },
    { key: { orgId: 1, periodId: 1, status: 1 }, options: { name: 'idx_school_timesheets_org_period_status' } },
    { key: { orgId: 1, teacherId: 1, status: 1, 'audit.lastUpdateDateTime': -1 }, options: { name: 'idx_school_timesheets_org_teacher_status_updated' } },
    { key: { orgId: 1, status: 1, 'audit.lastUpdateDateTime': -1 }, options: { name: 'idx_school_timesheets_org_status_updated' } }
  ],
  schoolReportTemplates: [
    { key: { id: 1 }, options: { name: 'idx_school_report_templates_id', unique: true } },
    { key: { orgId: 1, status: 1, 'audit.lastUpdateDateTime': -1 }, options: { name: 'idx_school_report_templates_org_status_updated' } },
    { key: { orgId: 1, 'audit.lastUpdateDateTime': -1, id: -1 }, options: { name: 'idx_school_report_templates_org_updated_id' } }
  ],
  schoolReportAssignments: [
    { key: { id: 1 }, options: { name: 'idx_school_report_assignments_id', unique: true } },
    { key: { orgId: 1, classId: 1 }, options: { name: 'idx_school_report_assignments_org_class' } },
    { key: { orgId: 1, classId: 1, sessionId: 1 }, options: { name: 'idx_school_report_assignments_org_class_session' } },
    { key: { orgId: 1, classId: 1, status: 1 }, options: { name: 'idx_school_report_assignments_org_class_status' } },
    { key: { orgId: 1, templateId: 1, status: 1 }, options: { name: 'idx_school_report_assignments_org_template_status' } },
    { key: { orgId: 1, 'teacherIds': 1 }, options: { name: 'idx_school_report_assignments_org_teacher_ids' } }
  ],
  schoolReportInstances: [
    { key: { id: 1 }, options: { name: 'idx_school_report_instances_id', unique: true } },
    { key: { orgId: 1, classId: 1 }, options: { name: 'idx_school_report_instances_org_class' } },
    { key: { orgId: 1, classId: 1, sessionId: 1, studentId: 1 }, options: { name: 'idx_school_report_instances_org_class_session_student' } },
    { key: { orgId: 1, assignmentId: 1, studentId: 1 }, options: { name: 'idx_school_report_instances_org_assignment_student' } },
    { key: { orgId: 1, studentId: 1, status: 1 }, options: { name: 'idx_school_report_instances_org_student_status' } },
    { key: { orgId: 1, teacherId: 1, status: 1 }, options: { name: 'idx_school_report_instances_org_teacher_status' } },
    {
      key: { orgId: 1, assignmentId: 1, teacherId: 1, targetKey: 1, assignmentRowId: 1 },
      options: { name: 'idx_school_report_instances_org_assignment_teacher_target' }
    },
    { key: { orgId: 1, status: 1, 'audit.lastUpdateDateTime': -1 }, options: { name: 'idx_school_report_instances_org_status_updated' } }
  ],
  schoolOverallReportTemplates: [
    { key: { id: 1 }, options: { name: 'idx_school_overall_report_templates_id', unique: true } },
    { key: { orgId: 1, status: 1, 'audit.lastUpdateDateTime': -1 }, options: { name: 'idx_school_overall_report_templates_org_status_updated' } },
    { key: { orgId: 1, 'sourceSlots.templateId': 1 }, options: { name: 'idx_school_overall_report_templates_org_source_template' } }
  ],
  schoolOverallReportInstances: [
    { key: { id: 1 }, options: { name: 'idx_school_overall_report_instances_id', unique: true } },
    { key: { orgId: 1, status: 1, 'audit.lastUpdateDateTime': -1 }, options: { name: 'idx_school_overall_report_instances_org_status_updated' } },
    { key: { orgId: 1, overallTemplateId: 1 }, options: { name: 'idx_school_overall_report_instances_org_template' } },
    { key: { orgId: 1, 'sourceSelections.instanceId': 1 }, options: { name: 'idx_school_overall_report_instances_org_source_instance' } }
  ],
  schoolAiProviders: [
    { key: { id: 1 }, options: { name: 'idx_school_ai_providers_id', unique: true } },
    { key: { orgId: 1, isActive: 1, 'audit.lastUpdateDateTime': -1 }, options: { name: 'idx_school_ai_providers_org_active_updated' } },
    { key: { orgId: 1, isDefault: 1 }, options: { name: 'idx_school_ai_providers_org_default' } }
  ],
  schoolAiServiceAssignments: [
    { key: { id: 1 }, options: { name: 'idx_school_ai_service_assignments_id', unique: true } },
    { key: { orgId: 1, serviceKey: 1 }, options: { name: 'idx_school_ai_service_assignments_org_service', unique: true } }
  ],
  schoolAiServiceDefinitions: [
    { key: { id: 1 }, options: { name: 'idx_school_ai_service_definitions_id', unique: true } },
    { key: { orgId: 1, serviceKey: 1 }, options: { name: 'idx_school_ai_service_definitions_org_service', unique: true } }
  ],
  schoolAiTokenUsage: [
    { key: { id: 1 }, options: { name: 'idx_school_ai_token_usage_id', unique: true } },
    { key: { orgId: 1, userId: 1, createdAt: -1 }, options: { name: 'idx_school_ai_token_usage_org_user_created' } },
    { key: { orgId: 1, serviceKey: 1, createdAt: -1 }, options: { name: 'idx_school_ai_token_usage_org_service_created' } },
    { key: { orgId: 1, reportInstanceId: 1, bindingRowId: 1, createdAt: -1 }, options: { name: 'idx_school_ai_token_usage_report_instance' } },
    { key: { orgId: 1, reportAssignmentId: 1, reportAssignmentRowId: 1, reportTeacherId: 1, bindingRowId: 1, createdAt: -1 }, options: { name: 'idx_school_ai_token_usage_report_matrix' } }
  ],
  schoolReferrals: [
    { key: { id: 1 }, options: { name: 'idx_school_referrals_id', unique: true } },
    { key: { orgId: 1, personId: 1 }, options: { name: 'idx_school_referrals_org_person', unique: true } },
    { key: { orgId: 1, status: 1, 'audit.lastUpdateDateTime': -1 }, options: { name: 'idx_school_referrals_org_status_updated' } }
  ],
  schoolAiUserUsageLimits: [
    { key: { id: 1 }, options: { name: 'idx_school_ai_user_usage_limits_id', unique: true } },
    {
      key: { orgId: 1, userId: 1, periodType: 1, appliesTo: 1 },
      options: { name: 'idx_school_ai_user_usage_limits_org_user_period', unique: true }
    }
  ],
  schoolSessionStudentCases: [
    { key: { id: 1 }, options: { name: 'idx_school_session_student_cases_id', unique: true } },
    { key: { orgId: 1, classId: 1 }, options: { name: 'idx_school_session_student_cases_org_class' } },
    { key: { orgId: 1, classId: 1, sessionId: 1 }, options: { name: 'idx_school_session_student_cases_org_class_session' } }
  ],
  schoolBookCoveringReports: [
    { key: { id: 1 }, options: { name: 'idx_school_book_covering_reports_id', unique: true } },
    { key: { orgId: 1 }, options: { name: 'idx_school_book_covering_reports_org' } },
    { key: { orgId: 1, classId: 1 }, options: { name: 'idx_school_book_covering_reports_org_class' } },
    {
      key: { orgId: 1, classId: 1, sessionId: 1 },
      options: {
        name: 'idx_school_book_covering_reports_org_class_session',
        partialFilterExpression: {
          sessionId: { $exists: true, $type: 'string', $gt: '' }
        }
      }
    }
  ],
  schoolEmailTemplates: [
    { key: { id: 1 }, options: { name: 'idx_school_email_templates_id', unique: true } },
    {
      key: { orgId: 1, serviceKey: 1, subsectionKey: 1, nameKey: 1 },
      options: { name: 'idx_school_email_templates_org_scope_name', unique: true }
    },
    {
      key: { orgId: 1, serviceKey: 1, subsectionKey: 1, isActive: 1, updatedAt: -1 },
      options: { name: 'idx_school_email_templates_org_scope_active_updated' }
    },
    { key: { orgId: 1, updatedAt: -1 }, options: { name: 'idx_school_email_templates_org_updated' } }
  ],
  schoolPostTrainingSurveyAccessTokens: [
    { key: { id: 1 }, options: { name: 'idx_school_pts_access_tokens_id', unique: true } },
    { key: { tokenHash: 1 }, options: { name: 'idx_school_pts_access_tokens_hash', unique: true } },
    { key: { orgId: 1, surveyId: 1, createdAt: -1 }, options: { name: 'idx_school_pts_access_tokens_org_survey_created' } },
    { key: { expiresAt: 1 }, options: { name: 'idx_school_pts_access_tokens_expires' } },
    { key: { orgId: 1, surveyId: 1, status: 1, completedAt: 1 }, options: { name: 'idx_school_pts_access_tokens_completion' } }
  ],
  schoolPostTrainingSurveyAccessPolicies: [
    { key: { id: 1 }, options: { name: 'idx_school_pts_access_policies_id', unique: true } },
    { key: { orgId: 1, serviceKey: 1 }, options: { name: 'idx_school_pts_access_policies_org_service', unique: true } },
    { key: { orgId: 1, updatedAt: -1 }, options: { name: 'idx_school_pts_access_policies_org_updated' } }
  ],
  schoolPostTrainingSurveyVerificationAttempts: [
    { key: { id: 1 }, options: { name: 'idx_school_pts_verify_attempts_id', unique: true } },
    { key: { tokenHash: 1, sessionHash: 1 }, options: { name: 'idx_school_pts_verify_attempts_token_session', unique: true } },
    { key: { expiresAt: 1 }, options: { name: 'idx_school_pts_verify_attempts_expiry', expireAfterSeconds: 0 } }
  ],
  schoolPostTrainingSurveyQuestionnaires: [
    { key: { id: 1 }, options: { name: 'idx_school_pts_questionnaires_id', unique: true } },
    { key: { updatedAt: -1 }, options: { name: 'idx_school_pts_questionnaires_updated' } }
  ],
  schoolPostTrainingSurveyUpdateReasonPolicy: [
    { key: { id: 1 }, options: { name: 'idx_school_pts_update_reason_policy_id', unique: true } },
    { key: { updatedAt: -1 }, options: { name: 'idx_school_pts_update_reason_policy_updated' } }
  ]
});
