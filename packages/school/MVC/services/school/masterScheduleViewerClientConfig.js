'use strict';

const scheduleViewerPreferencesService = require('./scheduleViewerPreferencesService');

/**
 * Whitelisted client bootstrap for Master Schedule Viewer (no secrets / no full user object).
 */
function buildMasterScheduleViewerClientConfig({
  scheduleCapabilities = {},
  viewerScheduleAccess = {},
  initialScheduleViewerPrefs = null,
  canCreateClassFromTemplate = false
} = {}) {
  const caps = scheduleCapabilities && typeof scheduleCapabilities === 'object' ? scheduleCapabilities : {};
  const access = viewerScheduleAccess && typeof viewerScheduleAccess === 'object' ? viewerScheduleAccess : {};

  const canSelectAnyPerson = caps.canSelectAnyPerson === true || access.canSelectAnyPerson === true;
  const canDragCreateSessions = caps.canDragCreateSessions === true || access.canDragCreateSessions === true;
  const canLoadAllSchedules = caps.canLoadAllSchedules === true || access.canLoadAllSchedules === true;
  const canDeleteClassSessions = caps.canDeleteClassSessions === true || access.canDeleteClassSessions === true;
  const canOpenRollingEnrollment = caps.canOpenRollingEnrollment === true || access.canOpenRollingEnrollment === true;
  const canUseGlobalComparison = caps.canUseGlobalComparison === true || access.canUseGlobalComparison === true;
  const canAssignSessionReports = caps.canAssignSessionReports === true || access.canAssignSessionReports === true;
  const canManageActivityAssignees = caps.canManageActivityAssignees === true || access.canManageActivityAssignees === true;

  const scheduleRoles = Array.isArray(access.availableRoles) ? access.availableRoles : [];
  const defaultRole = access.selectedRole || (scheduleRoles.length >= 1 ? scheduleRoles[0].key : '');
  const lockedPersonId = access.lockedPersonId || caps.lockedPersonId || '';
  const lockedPersonName = access.lockedPersonName || caps.lockedPersonName || '';

  const prefs = initialScheduleViewerPrefs
    ? scheduleViewerPreferencesService.extractPreferences(initialScheduleViewerPrefs)
    : scheduleViewerPreferencesService.emptyPreferences();

  return {
    canSelectAnyPerson,
    canDragCreateSessions,
    canLoadAllSchedules,
    canDeleteClassSessions,
    canOpenRollingEnrollment,
    canUseGlobalComparison,
    canAssignSessionReports,
    canManageActivityAssignees,
    canCreateClassFromTemplate: canCreateClassFromTemplate === true,
    initialScheduleRoles: scheduleRoles,
    initialDefaultRole: defaultRole,
    initialLockedPersonId: String(lockedPersonId || ''),
    initialLockedPersonName: String(lockedPersonName || ''),
    initialScheduleViewerPrefs: prefs,
    api: {
      viewerPreferences: '/school/schedules/api/viewer-preferences',
      commitStagedSessions: '/school/schedules/api/commit-staged-sessions',
      commitStagedSessionsPrecheck: '/school/schedules/api/commit-staged-sessions/precheck',
      validatePendingEnrollmentsCommit: '/school/schedules/api/enroll-students/validate-pending-commit',
      executePendingEnrollmentsCommit: '/school/schedules/api/enroll-students/execute-pending-commit',
      updateClassSessionSchedule: '/school/schedules/api/update-class-session-schedule',
      bulkUpdateClassSessionSchedule: '/school/schedules/api/bulk-update-class-session-schedule',
      sessionManagementPolicy: '/school/schedules/api/session-management-policy',
      personScheduleSessionManagement: '/school/schedules/api/person-schedule-session-management',
      updateClassSessionStatus: '/school/schedules/api/update-class-session-status',
      updateWorkSessionSchedule: '/school/schedules/api/update-work-session-schedule',
      relocateWorkSessionAssigneeSchedule: '/school/schedules/api/relocate-work-session-assignee-schedule',
      removeWorkSessionAssigneeSchedule: '/school/schedules/api/remove-work-session-assignee-schedule',
      bulkUpdateWorkSessionAssigneeTiming: '/school/schedules/api/bulk-update-work-session-assignee-timing',
      bulkDeleteSessionsPreview: '/school/schedules/api/bulk-delete-sessions/preview',
      bulkDeleteSessions: '/school/schedules/api/bulk-delete-sessions',
      refreshScheduleSessions: '/school/schedules/api/schedule-viewer/refresh-sessions',
      sessionCreatorBootstrap: '/school/schedules/api/session-creator/bootstrap',
      sessionCreatorClasses: '/school/schedules/api/session-creator/classes',
      sessionCreatorPreflight: '/school/schedules/api/session-creator/preflight',
      sessionCreatorExecute: '/school/schedules/api/session-creator/execute',
      createFromTemplateBootstrap: '/school/schedules/api/create-from-template/bootstrap',
      createFromTemplatePreview: '/school/schedules/api/create-from-template/preview-title',
      createFromTemplate: '/school/schedules/api/create-from-template',
      manageActivitiesPersonSummary: '/school/schedules/api/manage-activities/person-summary',
      manageActivitiesActivityOptions: '/school/schedules/api/manage-activities/activity-options',
      manageActivitiesAddAssigneePreview: '/school/schedules/api/manage-activities/add-assignee/preview',
      manageActivitiesAddAssigneeSaveDraft: '/school/schedules/api/manage-activities/add-assignee/save-draft'
    },
    constants: {
      commitTimeoutMs: 120000,
      draftBackupKey: 'schoolMasterViewer.scheduleDraftBackup',
      draggableBlockSelector: '[data-event-type="schedule_draft"], .is-schedule-draft[data-session-id], [data-event-type="class_session"][data-schedule-editable="1"]'
    }
  };
}

module.exports = {
  buildMasterScheduleViewerClientConfig
};
