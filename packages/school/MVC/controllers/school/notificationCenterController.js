const notificationCenterRuleService = require('../../services/school/notificationCenterRuleService');

const notificationCenterRunService = require('../../services/school/notificationCenterRunService');

const notificationCenterAccessService = require('../../services/school/notificationCenterAccessService');
const notificationCenterRunScopeService = require('../../services/school/notificationCenterRunScopeService');

const { syncAllRulesForOrg } = require('../../services/school/notificationCenterTaskSyncService');

const notificationCenterRunPresentationService = require('../../services/school/notificationCenterRunPresentationService');
const sessionStatusPolicyService = require('../../services/school/sessionStatusPolicyService');

const notificationCenterComposeService = require('../../services/school/notificationCenterComposeService');
const notificationCenterEmailComposeService = require('../../services/school/notificationCenterEmailComposeService');
const notificationCenterTemplatePreviewService = require('../../services/school/notificationCenterTemplatePreviewService');
const attendanceMonitoringService = require('../../services/school/notificationCenterAttendanceMonitoringService');
const notificationCenterManagerSummaryService = require('../../services/school/notificationCenterManagerSummaryService');
const notificationCenterRulesViewPreferencesService = require('../../services/school/notificationCenterRulesViewPreferencesService');
const notificationCenterRulePresentationService = require('../../services/school/notificationCenterRulePresentationService');
const personDisplayNameService = require('../../services/school/personDisplayNameService');
const weeklyReportsHubService = require('../../services/school/weeklyReportsHubService');

const notificationRuleModel = require('../../models/school/notificationRuleModel');

const {
  formatNotificationTokenLabel,
  isStudentMetricRuleType,
  ATTENDANCE_MONITORING_RULE_TYPE,
  ATTENDANCE_MONITORING_PERIODS,
  ATTENDANCE_MONITORING_STATUSES,
  LEGACY_MONITORING_EXCUSE_LABEL,
  SESSION_DATE_RANGE_TYPES,
  SESSION_NOTIFICATION_TIMING_MODES
} = notificationRuleModel;

const { OPERATIONS } = require('../../../config/accessConstants');

const notificationCenterOperationPolicyService = require('../../services/school/notificationCenterOperationPolicyService');

const { requireCoreModule } = require('../../services/school/schoolCoreContracts');

const studentModel = require('../../models/school/studentModel');
const { toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const paginate = requireCoreModule('MVC/utils/paginationHelper');
const { stripPaginationFromQuery } = require('../../services/school/schoolPaginationUtils');

const { isAjax, buildDataServiceQuery } = requireCoreModule('MVC/utils/generalTools');

const { applyGenericFilter } = requireCoreModule('MVC/utils/queryEngine');

const settingService = requireCoreModule('MVC/services/settingService');

const emailOutboxService = requireCoreModule('MVC/services/emailOutboxService');

const {
  formatInstantInTimezone,
  getTodayDateKeyInTimezone,
  resolveActiveOrgTimezoneFromUser,
  resolveDefaultTimezone
} = requireCoreModule('MVC/utils/timezoneUtils');



function getActiveOrgIdOrThrow(reqUser) {

  const activeOrgId = String(reqUser?.activeOrgId || '').trim();

  if (!activeOrgId) throw new Error('No active organization selected.');

  return activeOrgId;

}



function wantsJson(req) {

  return Boolean(req.xhr || req.headers['x-ajax-request'] || String(req.headers.accept || '').includes('application/json'));

}



async function listNcOutboxRowsForDisplay(orgId, reqUser, { limit = 20 } = {}) {

  const rows = await emailOutboxService.listByMetaSource(

    orgId,

    notificationCenterComposeService.NC_META_SOURCE

  );

  const sorted = (Array.isArray(rows) ? rows : []).slice().sort((a, b) => (

    String(b.sendAt || '').localeCompare(String(a.sendAt || ''))

  ));

  const capped = sorted.slice(0, Math.max(1, Math.min(Number(limit) || 20, 500)));

  const runs = await notificationCenterRunService.listRuns(orgId, { limit: 200 }, reqUser);

  const runById = new Map((Array.isArray(runs) ? runs : []).map((run) => [String(run.id), run]));

  return capped.map((row) => {

    const runId = String(row?.meta?.runId || '').trim();

    const run = runId ? runById.get(runId) : null;

    const runLabel = String(run?.ruleLabel || run?.ruleType || '').trim();

    return {

      ...row,

      runLabel,

      runHref: runId ? `/school/notification-center/runs/${encodeURIComponent(runId)}` : ''

    };

  });

}



async function buildNotificationCenterStudentRecipients(criteriaStudentIds = []) {
  const ids = Array.isArray(criteriaStudentIds)
    ? criteriaStudentIds.map((raw) => toPublicId(String(raw || '').trim())).filter(Boolean)
    : [];
  if (!ids.length) return [];

  let allStudents = [];
  try {
    allStudents = await studentModel.getAllStudents();
  } catch (_error) {
    allStudents = [];
  }
  const byRecordId = new Map();
  const byPersonId = new Map();
  const byCustomId = new Map();
  (Array.isArray(allStudents) ? allStudents : []).forEach((student) => {
    const recordId = toPublicId(student?.id);
    if (recordId) byRecordId.set(recordId.toLowerCase(), student);
    const personId = toPublicId(student?.personId);
    if (personId) byPersonId.set(personId.toLowerCase(), student);
    const customId = String(student?.customStudentId || '').trim();
    if (customId) byCustomId.set(customId.toLowerCase(), student);
  });

  const rows = [];
  for (const token of ids) {
    const key = String(token || '').toLowerCase();
    const student = byRecordId.get(key) || byPersonId.get(key) || byCustomId.get(key) || null;
    const studentId = toPublicId(student?.id || token);
    let displayName = '';
    if (student) {
      const personId = toPublicId(student.personId);
      if (personId) {
        displayName = await personDisplayNameService.resolvePersonDisplayName(personId, { fallback: '' });
      }
      if (!displayName) {
        const parts = [student.firstName, student.lastName].map((p) => String(p || '').trim()).filter(Boolean);
        displayName = parts.join(' ');
      }
    }
    if (!displayName) displayName = studentId;
    const publicIdLabel = String(student?.customStudentId || studentId).trim() || studentId;
    rows.push({
      studentId,
      name: displayName,
      displayName,
      publicIdLabel
    });
  }
  return rows;
}

function parseSelectionKeys(body = {}) {

  const raw = body.selectionKeys ?? body['selectionKeys[]'] ?? body.selectionKey;

  if (Array.isArray(raw)) return raw.map((k) => String(k || '').trim()).filter(Boolean);

  const single = String(raw || '').trim();

  if (!single) return [];

  return single.split(',').map((k) => k.trim()).filter(Boolean);

}



async function baseView(req, res, extra = {}) {

  const access = await notificationCenterAccessService.buildAccessFlags(req.user, req.ip);
  const orgTimeZone = String(
    req.orgTimeZone || req.user?.activeOrgTimeZone || resolveActiveOrgTimezoneFromUser(req.user) || resolveDefaultTimezone()
  ).trim() || resolveDefaultTimezone();
  const formatOrgDateTime = (value, opts = {}) => formatInstantInTimezone(value, orgTimeZone, opts);
  const orgToday = String(req.orgToday || req.user?.orgToday || getTodayDateKeyInTimezone(orgTimeZone)).trim();
  const isRuleOutsideActivityWindow = (rule = {}) => (
    notificationRuleModel.isActivityDateWindowConfigured(rule.activityDateWindow)
    && !notificationRuleModel.isDateWithinActivityWindow(rule.activityDateWindow, orgToday)
  );

  return {

    user: req.user,

    includeModal: true,

    actionStateId: req.actionStateId,

    schoolSectionDashboardHref: res?.locals?.schoolSectionDashboardHref || '/dashboard/section-nav/SCHOOL',

    ruleTypes: notificationRuleModel.NOTIFICATION_RULE_TYPES,

    sessionDateRangeTypes: SESSION_DATE_RANGE_TYPES,

    notificationTimingModes: SESSION_NOTIFICATION_TIMING_MODES,

    formatNotificationTokenLabel,

    isStudentMetricRuleType,

    emailComposePlaceholders: notificationCenterEmailComposeService.PLACEHOLDER_DEFINITIONS,

    orgTimeZone,

    orgToday,

    formatOrgDateTime,

    isRuleOutsideActivityWindow,

    isRuleScheduleConfigured: notificationRuleModel.isRuleScheduleConfigured,

    access,

    isRunViewedByUser: notificationCenterRunService.isRunViewedByUser,

    formatRuleRunScheduleSummary: (rule) => notificationCenterRulePresentationService.formatRuleRunScheduleSummary(rule, orgTimeZone),

    formatRuleCriteriaSummary: (rule) => notificationCenterRulePresentationService.formatRuleCriteriaSummary(rule),

    formatRuleDeliverySummary: (rule) => notificationCenterRulePresentationService.formatRuleDeliverySummary(rule),

    formatRuleAtAGlance: (rule) => notificationCenterRulePresentationService.formatRuleAtAGlance(rule, orgTimeZone),

    ...extra

  };

}



async function getRulesViewMode(req, res) {
  try {
    const userId = String(req.user?.id || '').trim();
    if (!userId) {
      return res.status(401).json({ status: 'error', message: 'Authentication required.' });
    }
    const viewMode = await notificationCenterRulesViewPreferencesService.getRulesViewMode(userId);
    return res.json({ status: 'success', viewMode });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to load view preference.'
    });
  }
}

async function saveRulesViewMode(req, res) {
  try {
    const userId = String(req.user?.id || '').trim();
    if (!userId) {
      return res.status(401).json({ status: 'error', message: 'Authentication required.' });
    }
    const payload = (req.body && typeof req.body === 'object') ? req.body : {};
    const viewMode = await notificationCenterRulesViewPreferencesService.saveRulesViewMode(
      userId,
      payload.viewMode,
      req.user || userId
    );
    return res.json({ status: 'success', viewMode });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to save view preference.'
    });
  }
}

async function showHome(req, res) {

  try {

    const orgId = getActiveOrgIdOrThrow(req.user);

    const access = await notificationCenterAccessService.buildAccessFlags(req.user, req.ip);

    const rulesViewMode = await notificationCenterRulesViewPreferencesService.getRulesViewMode(req.user?.id);



    const query = await buildDataServiceQuery(req.query, { allowedExactKeys: null });

    const searchDefaultKeyword = settingService.getValue('app', 'searchDefaultKeyword') || 'aaa';

    if (query.q === searchDefaultKeyword) query.q = '';



    let rows = await notificationCenterRuleService.listRulesForOrg(orgId, req.user);

    rows = (Array.isArray(rows) ? rows : []).slice().sort((a, b) => {

      const labelA = String(a?.label || a?.ruleType || '');

      const labelB = String(b?.label || b?.ruleType || '');

      return labelA.localeCompare(labelB);

    });



    const searchableFields = ['label', 'ruleType', 'legacyKey'];

    rows = applyGenericFilter(rows, stripPaginationFromQuery(query), { defaultSearchFields: searchableFields });

    const { data, pagination } = paginate(rows, query.page, query.limit);



    const runs = access.canViewRuns

      ? notificationCenterRunScopeService.filterRunsForViewer(
        await notificationCenterRunService.listRuns(orgId, { limit: 20 }, req.user),
        req.user,
        access
      )

      : [];

    const deleteEvaluation = await notificationCenterAccessService.evaluateOperation(
      req.user,
      OPERATIONS.DELETE,
      req.ip
    );

    const deletePolicy = await notificationCenterOperationPolicyService.applyOperationPolicy({
      user: req.user,
      operationId: OPERATIONS.DELETE,
      evaluation: deleteEvaluation
    });

    const canRemoveRunResults = deletePolicy.allowed === true;

    if (isAjax(req)) {

      return res.json({ status: 'success', results: data, pagination, runs, canRemoveRunResults });

    }



    return res.render('school/notificationCenter/list', await baseView(req, res, {

      title: 'Notification Centre',

      tableName: 'School_NotificationCenter_Rules',

      newUrl: 'school/notification-center',

      data,

      runs,

      canRemoveRunResultsFlag: canRemoveRunResults,

      searchableFields,

      includeModal_Table: true,

      print: true,

      pagination,

      filters: req.query,

      rulesViewMode

    }));

  } catch (error) {

    if (isAjax(req)) return res.status(500).json({ status: 'error', message: error.message });

    return res.status(500).render('error', { title: 'Error', message: error.message, error, user: req.user });

  }

}



async function showRuleForm(req, res) {

  try {

    const orgId = getActiveOrgIdOrThrow(req.user);

    const access = await notificationCenterAccessService.buildAccessFlags(req.user, req.ip);

    if (!access.canConfigure) throw new Error('Not authorized to configure notification rules.');

    const ruleId = String(req.params.id || '').trim();

    const rule = ruleId === 'new'

      ? {
        id: '',
        orgId,
        enabled: true,
        ruleType: 'session_not_final',
        label: '',
        criteria: {},
        channels: {
          email: { enabled: true, emailBodyMode: 'html', sendAtTime: '18:00' },
          sms: { enabled: false, sendAtTime: '18:00' }
        },
        schedule: { autoQueueOnSchedule: false },
        managerSummary: { enabled: false, recipientPersonIds: [] }
      }

      : await notificationCenterRuleService.getRule(orgId, ruleId, req.user);

    if (!rule) throw new Error('Notification rule not found.');

    const isEdit = ruleId !== 'new';
    const managerIds = Array.isArray(rule?.managerSummary?.recipientPersonIds)
      ? rule.managerSummary.recipientPersonIds
      : [];
    const managerRecipients = await Promise.all(managerIds.map(async (personId) => {
      const id = String(personId || '').trim();
      const name = id
        ? await personDisplayNameService.resolvePersonDisplayName(id, { fallback: id })
        : '';
      return { personId: id, name: name || id };
    }));

    const departmentOptions = await weeklyReportsHubService.resolveWeeklyReportsDepartmentOptions(req.user);

    const criteriaStudentIds = Array.isArray(rule?.criteria?.studentIds) ? rule.criteria.studentIds : [];
    const ruleAtAGlance = notificationCenterRulePresentationService.formatRuleAtAGlance(
      rule,
      String(req.orgTimeZone || req.user?.activeOrgTimeZone || resolveActiveOrgTimezoneFromUser(req.user) || resolveDefaultTimezone()).trim()
    );

    const studentRecipients = rule.ruleType === ATTENDANCE_MONITORING_RULE_TYPE
      ? (await require('../../services/school/studentAttendanceReportService').resolveSelectedStudents(req, criteriaStudentIds, { orgStudentRecordsOnly: true }))
        .map(({ studentRecordId, name, publicIdLabel }) => ({ studentId: studentRecordId, name, publicIdLabel }))
      : await buildNotificationCenterStudentRecipients(criteriaStudentIds);
    const emailTokenCatalog = Object.fromEntries(notificationRuleModel.NOTIFICATION_RULE_TYPES.map((type) => [type,
      Object.fromEntries(['recipient', 'manager'].map((audience) => [audience, notificationCenterEmailComposeService.getTemplatePlaceholders(type, audience)]))
    ]));

    return res.render('school/notificationCenter/ruleForm', await baseView(req, res, {

      title: isEdit ? 'Edit Notification Rule' : 'New Notification Rule',

      isEdit,

      rule,

      managerRecipients,

      studentRecipients,

      ruleAtAGlance,

      departmentOptions,
      emailTokenCatalog,
      monitoringPeriods: ATTENDANCE_MONITORING_PERIODS,
      monitoringStatuses: ATTENDANCE_MONITORING_STATUSES,
      legacyMonitoringExcuseLabel: LEGACY_MONITORING_EXCUSE_LABEL,
      monitoringTemplates: attendanceMonitoringService.DEFAULT_TEMPLATES

    }));

  } catch (error) {

    return res.status(403).render('error', { title: 'Error', message: error.message, error, user: req.user });

  }

}


async function previewRuleTemplate(req, res) {
  try {
    getActiveOrgIdOrThrow(req.user);
    const access = await notificationCenterAccessService.buildAccessFlags(req.user, req.ip);
    if (!access.canConfigure) return res.status(403).json({ status: 'error', message: 'Not authorized to configure notification rules.' });
    const { ruleType, audience, label, templates, useHtmlSource } = req.body || {};
    const { preview, warnings } = await notificationCenterTemplatePreviewService.previewTemplate({
      ruleType, audience, label, templates: templates || {}, useHtmlSource,
      baseUrl: notificationCenterComposeService.resolveRequestBaseUrl(req)
    });
    const { subject, plainText, htmlBody } = await notificationCenterComposeService.applyInAppPreviewHtml(
      preview, notificationCenterComposeService.resolveInAppPreviewOrigin(req)
    );
    return res.json({ status: 'ok', subject, plainText, htmlBody, warnings });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}


async function saveRule(req, res) {

  try {

    const orgId = getActiveOrgIdOrThrow(req.user);

    const access = await notificationCenterAccessService.buildAccessFlags(req.user, req.ip);

    if (!access.canConfigure) throw new Error('Not authorized to configure notification rules.');

    const payload = req.body?.rule && typeof req.body.rule === 'object' ? { ...req.body.rule } : { ...req.body };

    payload.enabled = payload.enabled === 'true' || payload.enabled === true;

    payload.channels = payload.channels && typeof payload.channels === 'object' ? payload.channels : {};

    const emailChannel = payload.channels.email && typeof payload.channels.email === 'object'

      ? payload.channels.email

      : {};

    emailChannel.enabled = emailChannel.enabled === 'true' || emailChannel.enabled === true;

    payload.channels.email = emailChannel;

    const smsChannel = payload.channels.sms && typeof payload.channels.sms === 'object'
      ? payload.channels.sms
      : {};
    smsChannel.enabled = smsChannel.enabled === 'true' || smsChannel.enabled === true;
    payload.channels.sms = smsChannel;

    payload.schedule = payload.schedule && typeof payload.schedule === 'object' ? payload.schedule : {};

    payload.schedule.autoQueueOnSchedule = payload.schedule.autoQueueOnSchedule === 'true'
      || payload.schedule.autoQueueOnSchedule === true;
    payload.schedule.scheduleEnabled = payload.schedule.scheduleEnabled === 'true' || payload.schedule.scheduleEnabled === true;
    payload.schedule.runAtTime = String(payload.schedule.runAtTime || '').trim().slice(0, 5);
    const rawDays = payload.schedule.daysOfWeek;
    if (rawDays !== undefined && rawDays !== null) {
      payload.schedule.daysOfWeek = Array.isArray(rawDays) ? rawDays : [rawDays];
    } else if (payload.schedule.scheduleEnabled) {
      payload.schedule.daysOfWeek = [];
    }

    payload.activityDateWindow = payload.activityDateWindow && typeof payload.activityDateWindow === 'object'
      ? payload.activityDateWindow
      : {};
    payload.activityDateWindow.enabled = payload.activityDateWindow.enabled === 'true'
      || payload.activityDateWindow.enabled === true;
    payload.activityDateWindow.startDate = String(payload.activityDateWindow.startDate || '').trim().slice(0, 10);
    payload.activityDateWindow.endDate = String(payload.activityDateWindow.endDate || '').trim().slice(0, 10);

    payload.managerSummary = payload.managerSummary && typeof payload.managerSummary === 'object'
      ? payload.managerSummary
      : {};
    payload.managerSummary.enabled = payload.managerSummary.enabled === 'true'
      || payload.managerSummary.enabled === true;
    const rawManagerIds = payload.managerSummary.recipientPersonIds;
    if (rawManagerIds !== undefined && rawManagerIds !== null) {
      payload.managerSummary.recipientPersonIds = Array.isArray(rawManagerIds)
        ? rawManagerIds
        : [rawManagerIds];
    } else {
      payload.managerSummary.recipientPersonIds = [];
    }

    const saved = await notificationCenterRuleService.saveRule(orgId, payload, req.user);

    const actor = {
      actor: {
        userId: String(req.user?.id || req.user?.userId || '').trim(),
        displayName: String(req.user?.displayName || req.user?.name || req.user?.email || 'Notification Centre').trim()
      }
    };
    await syncAllRulesForOrg(orgId, req.user, {
      ...actor,
      schedulingTimezone: String(req.orgTimeZone || req.user?.activeOrgTimeZone || '').trim()
    });

    if (wantsJson(req)) return res.json({ status: 'ok', rule: saved });

    return res.redirect(`/school/notification-center/rules/${encodeURIComponent(saved.id)}`);

  } catch (error) {

    if (wantsJson(req)) return res.status(400).json({ status: 'error', message: error.message });

    return res.status(400).render('error', { title: 'Error', message: error.message, error, user: req.user });

  }

}



async function deleteRule(req, res) {

  try {

    const orgId = getActiveOrgIdOrThrow(req.user);

    const access = await notificationCenterAccessService.buildAccessFlags(req.user, req.ip);

    if (!access.canConfigure) throw new Error('Not authorized to configure notification rules.');

    const ruleId = String(req.params.id || '').trim();

    await notificationCenterRuleService.deleteRule(orgId, ruleId, req.user);

    const actor = {
      actor: {
        userId: String(req.user?.id || req.user?.userId || '').trim(),
        displayName: String(req.user?.displayName || req.user?.name || req.user?.email || 'Notification Centre').trim()
      }
    };
    await syncAllRulesForOrg(orgId, req.user, {
      ...actor,
      schedulingTimezone: String(req.orgTimeZone || req.user?.activeOrgTimeZone || '').trim()
    });

    if (wantsJson(req)) return res.json({ status: 'ok' });

    return res.redirect('/school/notification-center?ruleDeleted=1');

  } catch (error) {

    if (wantsJson(req)) return res.status(400).json({ status: 'error', message: error.message });

    return res.status(400).render('error', { title: 'Error', message: error.message, error, user: req.user });

  }

}



async function runRuleNow(req, res) {

  try {

    const orgId = getActiveOrgIdOrThrow(req.user);

    const access = await notificationCenterAccessService.buildAccessFlags(req.user, req.ip);

    if (!access.canRunNow) throw new Error('Not authorized to run notification evaluations.');

    const ruleId = String(req.params.id || '').trim();

    const run = await notificationCenterRunService.executeRun({

      orgId,

      ruleId,

      user: req.user,

      trigger: 'manual',

      queueDelivery: false

    });

    if (wantsJson(req)) return res.json({ status: 'ok', run });

    return res.redirect(`/school/notification-center/runs/${encodeURIComponent(run.id)}`);

  } catch (error) {

    if (wantsJson(req)) return res.status(400).json({ status: 'error', message: error.message });

    return res.status(400).render('error', { title: 'Error', message: error.message, error, user: req.user });

  }

}



async function showRun(req, res) {

  try {

    const orgId = getActiveOrgIdOrThrow(req.user);

    const access = await notificationCenterAccessService.buildAccessFlags(req.user, req.ip);

    if (!access.canViewRuns) throw new Error('Not authorized to view notification runs.');

    const runRaw = await notificationCenterRunService.getRun(orgId, req.params.id, req.user);

    if (!runRaw) throw new Error('Notification run not found.');

    const run = notificationCenterRunScopeService.filterRunForViewer(runRaw, req.user, access);

    if (!notificationCenterRunScopeService.canViewFilteredRun(run, access)) {
      throw new Error('Not authorized to view this notification run.');
    }

    const rule = await notificationCenterRuleService.getRule(orgId, run.ruleId, req.user);

    await notificationCenterRunService.markRunViewed(orgId, run.id, req.user);

    const statusMap = await sessionStatusPolicyService.getStatusMap(orgId, { includeInactive: true });

    const presentationTree = notificationCenterRunPresentationService.buildRunPresentationTree(run, {

      asOfDate: run.asOfDate,

      statusMap,

      ruleType: rule?.ruleType,

      ruleCriteria: rule?.criteria

    });

    const isMonitoringRun = run.ruleType === ATTENDANCE_MONITORING_RULE_TYPE;
    const managerSummaryRows = isMonitoringRun ? [] : notificationCenterManagerSummaryService.buildManagerSummaryRows(run);
    const canScheduleMonitoringReport = isMonitoringRun && Boolean(run.attendanceMonitoring)
      && rule?.ruleType === ATTENDANCE_MONITORING_RULE_TYPE && rule?.managerSummary?.enabled === true;
    const previewRule = isMonitoringRun && !canScheduleMonitoringReport ? {} : rule;
    let managerSummaryPreview = (isMonitoringRun ? run.attendanceMonitoring : rule?.managerSummary?.enabled)
      ? await notificationCenterManagerSummaryService.buildManagerSummaryPreview({
        run,
        rule: previewRule,
        orgId,
        baseUrl: notificationCenterComposeService.resolveRequestBaseUrl(req)
      })
      : null;
    if (managerSummaryPreview) {
      managerSummaryPreview = await notificationCenterComposeService.applyInAppPreviewHtml(
        managerSummaryPreview,
        notificationCenterComposeService.resolveInAppPreviewOrigin(req)
      );
    }
    const managerTimeZone = await notificationCenterComposeService.resolveOrgTimeZone(orgId);
    const defaultManagerSendAtLocal = notificationCenterComposeService.resolveDefaultSendAtLocal({
      rule,
      timeZone: managerTimeZone,
      cycleDate: isMonitoringRun ? getTodayDateKeyInTimezone(managerTimeZone) : run.asOfDate
    });

    const ruleAtAGlance = rule
      ? notificationCenterRulePresentationService.formatRuleAtAGlance(rule, managerTimeZone)
      : null;

    return res.render('school/notificationCenter/runDetail', await baseView(req, res, {

      title: `Run review: ${run.ruleLabel || run.id}`,

      run,

      rule,

      ruleAtAGlance,

      presentationTree,

      access,

      managerSummaryRows,

      managerSummaryPreview,
      canScheduleMonitoringReport,
      monitoringStatuses: ATTENDANCE_MONITORING_STATUSES,
      legacyMonitoringExcuseLabel: LEGACY_MONITORING_EXCUSE_LABEL,
      formatMonitoringStatusCount: attendanceMonitoringService.formatStatusCount,
      monitoringCriteriaLabel: run.attendanceMonitoring
        ? attendanceMonitoringService.describeConditions(run.attendanceMonitoring.conditions) : '',

      defaultManagerSendAtLocal,

      managerTimeZone

    }));

  } catch (error) {

    return res.status(403).render('error', { title: 'Error', message: error.message, error, user: req.user });

  }

}



async function showComposeEmail(req, res) {

  try {

    const orgId = getActiveOrgIdOrThrow(req.user);

    const access = await notificationCenterAccessService.buildAccessFlags(req.user, req.ip);

    if (!access.canDispatch) throw new Error('Not authorized to schedule notification emails.');

    const runRaw = await notificationCenterRunService.getRun(orgId, req.params.id, req.user);

    if (!runRaw) throw new Error('Notification run not found.');

    const run = notificationCenterRunScopeService.filterRunForViewer(runRaw, req.user, access);

    if (run.ruleType === ATTENDANCE_MONITORING_RULE_TYPE) throw new Error('Schedule Attendance Monitoring from its manager report.');

    if (!access.isAdminViewer && !(Array.isArray(run.batches) && run.batches.length)) {
      throw new Error('Not authorized to view this notification run.');
    }

    const rule = await notificationCenterRuleService.getRule(orgId, run.ruleId, req.user);

    if (!rule) throw new Error('Notification rule not found.');

    const selectionKeys = parseSelectionKeys(req.query);

    const recipientPersonId = String(req.query.recipientPersonId || '').trim();

    const previewOrigin = notificationCenterComposeService.resolveInAppPreviewOrigin(req);
    const baseUrl = previewOrigin || notificationCenterComposeService.resolveRequestBaseUrl(req);

    const { preview, recipientPersonId: teacherId } = await notificationCenterComposeService.buildPreviewFromSelection({

      run,

      rule,

      recipientPersonId,

      selectionKeys,

      orgId,

      baseUrl

    });

    const previewForModal = await notificationCenterComposeService.applyInAppPreviewHtml(preview, previewOrigin);

    const timeZone = await notificationCenterComposeService.resolveOrgTimeZone(orgId);

    const defaultSendAtLocal = notificationCenterComposeService.resolveDefaultSendAtLocal({
      rule,
      timeZone,
      cycleDate: run.asOfDate
    });

    const composePayload = {

      preview: previewForModal,

      selectionKeys,

      recipientPersonId: teacherId,

      timeZone,

      defaultSendAtLocal,

      runId: run.id

    };

    if (wantsJson(req)) return res.json({ status: 'ok', ...composePayload });

    return res.render('school/notificationCenter/composeEmail', await baseView(req, res, {

      title: 'Schedule email',

      run,

      rule,

      ...composePayload

    }));

  } catch (error) {

    if (wantsJson(req)) return res.status(400).json({ status: 'error', message: error.message });

    return res.status(400).render('error', { title: 'Error', message: error.message, error, user: req.user });

  }

}



async function scheduleEmail(req, res) {

  try {

    const orgId = getActiveOrgIdOrThrow(req.user);

    const access = await notificationCenterAccessService.buildAccessFlags(req.user, req.ip);

    if (!access.canDispatch) throw new Error('Not authorized to schedule notification emails.');

    const run = await notificationCenterRunService.getRun(orgId, req.params.id, req.user);

    if (!run) throw new Error('Notification run not found.');

    if (run.ruleType === ATTENDANCE_MONITORING_RULE_TYPE) throw new Error('Schedule Attendance Monitoring from its manager report.');

    const rule = await notificationCenterRuleService.getRule(orgId, run.ruleId, req.user);

    if (!rule) throw new Error('Notification rule not found.');

    const selectionKeys = parseSelectionKeys(req.body);

    const body = req.body && typeof req.body === 'object' ? req.body : {};

    const result = await notificationCenterComposeService.scheduleEmail({

      orgId,

      user: req.user,

      run,

      rule,

      recipientPersonId: String(body.recipientPersonId || '').trim(),

      selectionKeys,

      subject: body.subject,

      bodyText: body.bodyText,

      bodyHtml: body.bodyHtml,

      sendAtLocal: body.sendAtLocal,

      baseUrl: notificationCenterComposeService.resolveRequestBaseUrl(req),

      sendNow: body.sendNow,

      req

    });

    if (wantsJson(req)) return res.json({ status: 'ok', result });

    return res.redirect(`/school/notification-center/outbox?scheduled=1&outboxId=${encodeURIComponent(result.outboxId)}`);

  } catch (error) {

    if (wantsJson(req)) return res.status(400).json({ status: 'error', message: error.message });

    return res.status(400).render('error', { title: 'Error', message: error.message, error, user: req.user });

  }

}



async function scheduleManagerSummary(req, res) {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const access = await notificationCenterAccessService.buildAccessFlags(req.user, req.ip);
    if (!access.canDispatch) throw new Error('Not authorized to schedule notification emails.');
    const runRaw = await notificationCenterRunService.getRun(orgId, req.params.id, req.user);
    if (!runRaw) throw new Error('Notification run not found.');
    const run = notificationCenterRunScopeService.filterRunForViewer(runRaw, req.user, access);
    if (!notificationCenterRunScopeService.canViewFilteredRun(run, access)) {
      throw new Error('Not authorized to view this notification run.');
    }
    const rule = await notificationCenterRuleService.getRule(orgId, run.ruleId, req.user);
    if (!rule) throw new Error('Notification rule not found.');
    if (rule?.managerSummary?.enabled !== true) {
      throw new Error('Manager summary is not enabled for this rule.');
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const timeZone = await notificationCenterComposeService.resolveOrgTimeZone(orgId);
    let sendAtIso = '';
    if (notificationCenterComposeService.isTruthySendNow(body.sendNow)) {
      sendAtIso = notificationCenterComposeService.buildImmediateSendAtIso();
    } else if (body.sendAtLocal) {
      sendAtIso = notificationCenterComposeService.parseSendAtLocalInput(body.sendAtLocal, timeZone);
    }
    const result = await notificationCenterManagerSummaryService.queueManagerSummaryForRun({
      orgId,
      rule,
      run,
      user: req.user,
      sendAtIso,
      sendNow: body.sendNow,
      baseUrl: notificationCenterComposeService.resolveRequestBaseUrl(req)
    });
    if (!result.queued) {
      throw new Error('Manager summary was not queued (disabled, already sent, or managers missing email).');
    }
    const sendAtLabel = sendAtIso
      ? notificationCenterComposeService.formatScheduledSendAtLabel(sendAtIso, timeZone)
      : '';
    const enrichedResult = {
      ...result,
      sendAt: sendAtIso,
      sendAtLabel,
      sendNow: notificationCenterComposeService.isTruthySendNow(body.sendNow)
    };
    if (wantsJson(req)) return res.json({ status: 'ok', result: enrichedResult });
    const outboxQuery = result.outboxId
      ? `scheduled=1&outboxId=${encodeURIComponent(result.outboxId)}`
      : 'scheduled=1';
    return res.redirect(`/school/notification-center/outbox?${outboxQuery}`);
  } catch (error) {
    if (wantsJson(req)) return res.status(400).json({ status: 'error', message: error.message });
    return res.status(400).render('error', { title: 'Error', message: error.message, error, user: req.user });
  }
}

async function deleteRun(req, res) {

  try {

    const orgId = getActiveOrgIdOrThrow(req.user);

    const access = await notificationCenterAccessService.buildAccessFlags(req.user, req.ip);

    if (!access.canDeleteRuns) throw new Error('Not authorized to delete notification runs.');

    await notificationCenterRunService.deleteRun(orgId, req.params.id, req.user);

    if (wantsJson(req)) return res.json({ status: 'ok' });

    return res.redirect('/school/notification-center?runDeleted=1');

  } catch (error) {

    if (wantsJson(req)) return res.status(400).json({ status: 'error', message: error.message });

    return res.status(400).render('error', { title: 'Error', message: error.message, error, user: req.user });

  }

}



async function showOutbox(req, res) {

  try {

    const orgId = getActiveOrgIdOrThrow(req.user);

    const access = await notificationCenterAccessService.buildAccessFlags(req.user, req.ip);

    if (!access.canViewRuns) {

      throw new Error('Not authorized to view notification outbox.');

    }

    const rows = await listNcOutboxRowsForDisplay(orgId, req.user, { limit: 500 });

    return res.render('school/notificationCenter/outboxList', await baseView(req, res, {

      title: 'Scheduled emails',

      tableName: 'School_NotificationCenter_Outbox',

      data: rows,

      canCancelOutbox: access.canDispatch,

      canDeleteOutbox: access.canDeleteOutbox,

      scheduledFlash: String(req.query.scheduled || '') === '1'

    }));

  } catch (error) {

    return res.status(403).render('error', { title: 'Error', message: error.message, error, user: req.user });

  }

}



async function cancelOutboxEntry(req, res) {

  try {

    const orgId = getActiveOrgIdOrThrow(req.user);

    const access = await notificationCenterAccessService.buildAccessFlags(req.user, req.ip);

    if (!access.canDispatch) throw new Error('Not authorized to cancel scheduled emails.');

    const row = await emailOutboxService.getById(req.params.id);

    if (!row || String(row.orgId || '').trim() !== orgId) throw new Error('Outbox entry not found.');

    if (String(row?.meta?.source || '') !== notificationCenterComposeService.NC_META_SOURCE) {

      throw new Error('Outbox entry is not from Notification Centre.');

    }

    await emailOutboxService.cancelById(row.id);

    if (wantsJson(req)) return res.json({ status: 'ok' });

    return res.redirect('/school/notification-center/outbox?cancelled=1');

  } catch (error) {

    if (wantsJson(req)) return res.status(400).json({ status: 'error', message: error.message });

    return res.status(400).render('error', { title: 'Error', message: error.message, error, user: req.user });

  }

}



async function deleteOutboxEntry(req, res) {

  try {

    const orgId = getActiveOrgIdOrThrow(req.user);

    const access = await notificationCenterAccessService.buildAccessFlags(req.user, req.ip);

    if (!access.canDeleteOutbox) throw new Error('Not authorized to delete outbox entries.');

    const row = await emailOutboxService.getById(req.params.id);

    if (!row || String(row.orgId || '').trim() !== orgId) throw new Error('Outbox entry not found.');

    if (String(row?.meta?.source || '') !== notificationCenterComposeService.NC_META_SOURCE) {

      throw new Error('Outbox entry is not from Notification Centre.');

    }

    await emailOutboxService.deleteById(row.id);

    if (wantsJson(req)) return res.json({ status: 'ok' });

    return res.redirect('/school/notification-center/outbox?deleted=1');

  } catch (error) {

    if (wantsJson(req)) return res.status(400).json({ status: 'error', message: error.message });

    return res.status(400).render('error', { title: 'Error', message: error.message, error, user: req.user });

  }

}



module.exports = {
  previewRuleTemplate,

  showHome,

  getRulesViewMode,

  saveRulesViewMode,

  showRuleForm,

  saveRule,

  deleteRule,

  runRuleNow,

  showRun,

  showComposeEmail,

  scheduleEmail,

  scheduleManagerSummary,

  showOutbox,

  cancelOutboxEntry,

  deleteOutboxEntry,

  deleteRun

};


