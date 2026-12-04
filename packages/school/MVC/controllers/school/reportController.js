const { requireCoreModule } = require('../../services/school/schoolCoreContracts');
const paginate = requireCoreModule('MVC/utils/paginationHelper');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const accessService = requireCoreModule('MVC/services/security');
const { SECTIONS, OPERATIONS } = require('../../../config/accessConstants');

const { isAjax } = requireCoreModule('MVC/utils/generalTools');
const schoolDataService = require('../../services/school/schoolDataService');
const idempotencyGuardService = require('../../services/school/idempotencyGuardService');
const reportService = require('../../services/school/reportService');
const reportDocxRenderService = require('../../services/school/reportDocxRenderService');
const reportPdfRenderService = require('../../services/school/reportPdfRenderService');
const reportIntegrityService = require('../../services/school/reportIntegrityService');
const reportViewService = require('../../services/school/reportViewService');
const schoolStudentMgmtEmbedService = require('../../services/school/schoolStudentMgmtEmbedService');
const gradebookSkillCatalogService = require('../../services/school/gradebookSkillCatalogService');
const skillCatalogService = require('../../services/school/skillCatalogService');
const reportAssignmentBulkRowService = require('../../services/school/reportAssignmentBulkRowService');
const reportAssignmentStudentEligibilityService = require('../../services/school/reportAssignmentStudentEligibilityService');
const semiMonthlyReportAssignmentWizardService = require('../../services/school/semiMonthlyReportAssignmentWizardService');
const reportRuleEngineService = require('../../services/school/reportRuleEngineService');
const reportInstanceSaveService = require('../../services/school/reportInstanceSaveService');
const reportPrefillRefreshPreviewService = require('../../services/school/reportPrefillRefreshPreviewService');
const schoolAiAssistController = require('./schoolAiAssistController');
const reportTemplateAiBindingService = require('../../services/school/reportTemplateAiBindingService');
const schoolAdminAccessService = require('../../services/school/schoolAdminAccessService');
const personDisplayNameService = require('../../services/school/personDisplayNameService');
const reportAiAssistService = require('../../services/school/reportAiAssistService');
const schoolAiServiceDefinitionDataService = require('../../services/school/schoolAiServiceDefinitionDataService');
const schoolAiServiceExecutionService = require('../../services/school/schoolAiServiceExecutionService');
const schoolAiTokenUsageDataService = require('../../services/school/schoolAiTokenUsageDataService');
const reportMatrixService = require('../../services/school/reportMatrixService');
const { listAiServices, getAiServiceByKey } = require('../../config/schoolAiServiceRegistry');
const { expandKeysForApply } = require('../../services/school/reportPrefillMirrorKeys');
const reportInstanceLivePrefillResetService = require('../../services/school/reportInstanceLivePrefillResetService');
const classAttendanceRosterOrderService = require('../../services/school/classAttendanceRosterOrderService');
const reportGenerationEngineService = require('../../services/school/reportGenerationEngineService');
const matrixWindowService = require('../../services/school/matrixWindowService');
const reportFunderDocxService = require('../../services/school/reportFunderDocxService');
const reportFunderPdfService = require('../../services/school/reportFunderPdfService');
const reportScopePolicy = require('../../services/school/reportScopePolicy');
const reportPeriodBasePolicy = require('../../services/school/reportPeriodBasePolicy');
const reportPeriodBaseService = require('../../services/school/reportPeriodBaseService');
const reportTargetDepartmentPolicy = require('../../services/school/reportTargetDepartmentPolicy');
const sessionConductService = require('../../services/school/sessionConductService');
const sessionConductReportLockService = require('../../services/school/sessionConductReportLockService');
const schoolPersonAccessService = require('../../services/school/schoolPersonAccessService');
const attendanceAccessService = require('../../services/school/attendanceAccessService');
const schoolRollingEnrollmentAccessService = require('../../services/school/schoolRollingEnrollmentAccessService');
const schoolDeletionGuardService = require('../../services/school/schoolDeletionGuardService');
const classReferenceSyncService = require('../../services/school/classReferenceSyncService');
const adminAuthorityService = requireCoreModule('MVC/services/adminAuthorityService');
const reportTemplateModel = require('../../models/school/reportTemplateModel');
const reportAssignmentModel = require('../../models/school/reportAssignmentModel');
const reportAssignmentConsolidationService = require('../../services/school/reportAssignmentConsolidationService');
const sessionReportAssignmentService = require('../../services/school/sessionReportAssignmentService');
const reportInstanceModel = require('../../models/school/reportInstanceModel');
const {
  getActiveOrgIdOrThrow: getActiveOrgIdOrThrowShared,
  assertCreateOrgContextOrThrow: assertCreateOrgContextOrThrowShared
} = requireCoreModule('MVC/utils/orgContextUtils');

const HOME_CARD_VISIBLE_OPERATION_IDS = Object.freeze([
  OPERATIONS.READ_ALL,
  OPERATIONS.READ,
  OPERATIONS.CREATE,
  OPERATIONS.UPDATE,
  OPERATIONS.DELETE,
  OPERATIONS.EXPORT,
  OPERATIONS.IMPORT,
  OPERATIONS.START,
  OPERATIONS.SAVE,
  OPERATIONS.CONFIGURE
]);

function formatPersonDisplayName(person) {
  if (!person || typeof person !== 'object') return '';
  const preferred = String(person?.name?.preferred || '').trim();
  if (preferred) return preferred;
  const first = String(person?.name?.first || '').trim();
  const last = String(person?.name?.last || '').trim();
  const combined = `${first} ${last}`.trim();
  if (combined) return combined;
  return String(person?.displayName || person?.fullName || person?.id || '').trim();
}

async function buildReportAiRunActorCache(rows) {
  const cache = new Map();
  const unique = [...new Set((Array.isArray(rows) ? rows : [])
    .map((row) => String(row?.userId || '').trim())
    .filter(Boolean))];
  await Promise.all(unique.map(async (uid) => {
    if (cache.has(uid)) return;
    const actorId = toPublicId(uid);
    let label = await personDisplayNameService.resolveUserIdDisplayName(actorId, { fallback: '' });
    if (!label || idsEqual(label, actorId)) {
      const personLabel = await personDisplayNameService.resolvePersonDisplayName(actorId, { fallback: '' });
      if (personLabel && !idsEqual(personLabel, actorId)) {
        label = personLabel;
      }
    }
    const resolvedLabel = personDisplayNameService.normalizeActorDisplayLabel(label || actorId) || actorId;
    cache.set(uid, resolvedLabel);
  }));
  return cache;
}

function buildReportInstanceDetailsForView(inst, {
  assignment,
  classData,
  classSessions,
  teacherPerson,
  studentRegistry,
  studentPerson
}) {
  const sessionRow = Array.isArray(classSessions)
    ? classSessions.find((s) => idsEqual(s.sessionId, inst.sessionId))
    : null;
  let sessionSummary = '';
  if (sessionRow) {
    const timePart = [sessionRow.startTime, sessionRow.endTime].filter(Boolean).join(' - ');
    sessionSummary = [sessionRow.date, timePart].filter(Boolean).join(' | ');
  } else if (inst.sessionDate) {
    sessionSummary = `Session date ${inst.sessionDate}`;
  }

  const teacherName = formatPersonDisplayName(teacherPerson);
  let studentName = formatPersonDisplayName(studentPerson);
  const studentPersonId = toPublicId(
    studentPerson?.id
    || studentRegistry?.personId
    || ''
  );
  const rosterNicknames = classAttendanceRosterOrderService.normalizeAttendanceRosterNicknames(
    classData?.attendanceRosterNicknames
  );
  const rosterNickname = studentPersonId ? String(rosterNicknames[studentPersonId] || '').trim() : '';
  if (rosterNickname) {
    const legalName = classAttendanceRosterOrderService.readPersonLegalName(studentPerson) || studentName;
    studentName = classAttendanceRosterOrderService.formatRosterNameWithNickname({
      legalName,
      nickname: rosterNickname
    });
  }

  const targetKeyRaw = String(inst.targetKey || '').trim();
  let targetLabel = '';
  if (!targetKeyRaw || targetKeyRaw === 'class') {
    targetLabel = 'Whole class';
  } else {
    const m = /^student:(.+)$/i.exec(targetKeyRaw);
    if (m) {
      targetLabel = studentName ? studentName : `Student record ${m[1].trim()}`;
    } else {
      targetLabel = targetKeyRaw;
    }
  }

  const assignmentParts = [];
  if (assignment && String(assignment.sessionDate || '').trim()) {
    assignmentParts.push(`Session date ${String(assignment.sessionDate).trim()}`);
  }
  if (assignment && String(assignment.reportScope || '').trim()) {
    assignmentParts.push(`Scope: ${String(assignment.reportScope).replace(/_/g, ' ')}`);
  }
  const assignmentSummary = assignmentParts.join(' | ');

  const studentExtra = studentRegistry && String(studentRegistry.localId || '').trim()
    ? String(studentRegistry.localId).trim()
    : '';

  return {
    teacherName,
    className: String(classData?.title || '').trim(),
    sessionSummary,
    assignmentSummary,
    studentName,
    studentRecordId: toPublicId(studentRegistry?.id),
    studentPersonId,
    studentLocalId: studentExtra,
    targetLabel
  };
}

async function evaluateSchoolSectionReadAllowed(user, sectionId, ipAddress) {
  if (!user || !sectionId) return false;
  try {
    const evaluation = await accessService.evaluateAccess({
      user,
      sectionId,
      operationId: OPERATIONS.READ,
      ipAddress
    });
    return Boolean(evaluation?.allowed);
  } catch (_) {
    return false;
  }
}

function getActiveOrgIdOrThrow(reqUser) {
  return getActiveOrgIdOrThrowShared(reqUser);
}

async function assertCreateOrgContextOrThrow(reqUser) {
  return assertCreateOrgContextOrThrowShared(reqUser, { scopeLabel: 'reports' });
}

async function canAccessHomeCardSection(user, sectionId, ipAddress) {
  if (!user || !sectionId) return false;
  if (await adminAuthorityService.isAdminForRequestAsync(user, sectionId, OPERATIONS.READ_ALL, { section: { id: sectionId } })) return true;
  for (const operationId of HOME_CARD_VISIBLE_OPERATION_IDS) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const evaluation = await accessService.evaluateAccess({
        user,
        sectionId,
        operationId,
        ipAddress
      });
      if (evaluation?.allowed) return true;
      if (String(evaluation?.reason || '').includes('does not exist')) return false;
    } catch (_) {
      return false;
    }
  }
  return false;
}

async function filterAccessibleHomeCards(user, cards, ipAddress) {
  const rows = Array.isArray(cards) ? cards : [];
  const out = [];
  const cache = new Map();
  for (const row of rows) {
    const sectionId = String(row?.sectionId || '').trim();
    if (!sectionId) continue;
    if (!cache.has(sectionId)) {
      // eslint-disable-next-line no-await-in-loop
      cache.set(sectionId, await canAccessHomeCardSection(user, sectionId, ipAddress));
    }
    if (cache.get(sectionId)) out.push(row);
  }
  return out;
}

/** Same-origin HTTP(S) referrer only; avoids open redirects. Omits self-referrals (refresh on editor). */
function resolveSafeSameOriginReturnUrl(req, instanceId) {
  const raw = String(req.get('Referrer') || req.get('Referer') || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    const expectedHost = String(req.get('host') || '').trim().toLowerCase();
    if (!expectedHost || String(parsed.host || '').toLowerCase() !== expectedHost) return '';
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const id = String(instanceId || '').trim();
    if (id) {
      const selfPath = `/school/reports/instances/edit/${encodeURIComponent(id)}`;
      if (String(parsed.pathname || '') === selfPath) return '';
    }
    return raw;
  } catch (e) {
    return '';
  }
}

function sendGuardedResponse(res, guardResult, duplicateMessage, duplicateStatus = 409) {
  if (!guardResult || guardResult.status === 'acquired') return false;
  if (guardResult.status === 'busy') {
    res.status(duplicateStatus).json({
      status: 'warning',
      message: duplicateMessage,
      idempotency: {
        state: 'busy',
        retryAfterMs: Number(guardResult.retryAfterMs || 0)
      }
    });
    return true;
  }
  if (guardResult.status === 'replay') {
    const payload = guardResult.payload && typeof guardResult.payload === 'object'
      ? { ...guardResult.payload }
      : { status: 'success' };
    payload.idempotency = { state: 'replayed' };
    res.json(payload);
    return true;
  }
  return false;
}

function hydrateInitialAnswersFromPrefill(template, instance, options = {}) {
  return reportGenerationEngineService.hydrateAnswersFromPrefill(template, instance, options);
}

async function showHome(req, res) {
  try {
    const [allTemplates, allAssignments, allInstances] = await Promise.all([
      schoolDataService.fetchAllData('reportTemplates', {}, req.user),
      schoolDataService.fetchAllData('reportAssignments', {}, req.user),
      schoolDataService.fetchAllData('reportInstances', {}, req.user)
    ]);
    const summary = reportViewService.buildHomeSummary(allTemplates, allAssignments, allInstances, req.user);
    const dashboardSections = [
      {
        title: 'Report Templates',
        description: `Design fields and DOCX mappings. Total templates: ${Number(summary?.templateCount || 0)}.`,
        href: '/school/reports/templates',
        sectionId: SECTIONS.SCHOOL_REPORTS_TEMPLATE,
        icon: 'bi-file-earmark-richtext',
        subtleClass: 'bg-primary-subtle text-primary',
        buttonClass: 'btn btn-primary',
        buttonLabel: 'Open Templates'
      },
      {
        title: 'Overall Report Templates',
        description: 'Extract or consolidate reports from one or more completed report templates.',
        href: '/school/reports/overall-templates',
        sectionId: SECTIONS.SCHOOL_REPORTS_OVERALL_TEMPLATE,
        icon: 'bi-files',
        subtleClass: 'bg-info-subtle text-info',
        buttonClass: 'btn btn-info text-dark',
        buttonLabel: 'Open Overall Templates'
      },
      {
        title: 'Overall Reports',
        description: 'Create, review, submit, lock, and export snapshot-based consolidated reports.',
        href: '/school/reports/overall-reports',
        sectionId: SECTIONS.SCHOOL_REPORTS_OVERALL_INSTANCES,
        icon: 'bi-file-earmark-check',
        subtleClass: 'bg-danger-subtle text-danger',
        buttonClass: 'btn btn-danger',
        buttonLabel: 'Open Overall Reports'
      },
      {
        title: 'Overall Report Management',
        description: 'Batch overall report workflows across multiple templates, students, and saved sessions.',
        href: '/school/reports/overall-management',
        sectionId: SECTIONS.SCHOOL_REPORTS_OVERALL_MANAGEMENT,
        icon: 'bi-table',
        subtleClass: 'bg-secondary-subtle text-secondary',
        buttonClass: 'btn btn-secondary',
        buttonLabel: 'Open Management'
      },
      {
        title: 'Assignments',
        description: `Assign reports to classes/sessions. Total assignments: ${Number(summary?.assignmentCount || 0)}.`,
        href: '/school/reports/assignments',
        sectionId: SECTIONS.SCHOOL_REPORTS_ASSIGNMENT,
        icon: 'bi-calendar2-check',
        subtleClass: 'bg-warning-subtle text-warning',
        buttonClass: 'btn btn-warning text-dark',
        buttonLabel: 'Open Assignments'
      },
      {
        title: 'Report Instances',
        description: `Continue and submit report drafts. Drafts: ${Number(summary?.draftCount || 0)}, Submitted: ${Number(summary?.submittedCount || 0)}.`,
        href: '/school/reports/instances',
        sectionId: SECTIONS.SCHOOL_REPORTS_INSTANCES,
        icon: 'bi-journal-check',
        subtleClass: 'bg-success-subtle text-success',
        buttonClass: 'btn btn-success',
        buttonLabel: 'Open Instances'
      },
      {
        title: 'Assigned Reports',
        description: 'View reports assigned to teacher, staff, or student profiles.',
        href: '/school/reports/person-reports',
        sectionId: SECTIONS.SCHOOL_REPORTS_INSTANCES,
        icon: 'bi-people',
        subtleClass: 'bg-info-subtle text-info',
        buttonClass: 'btn btn-info text-dark',
        buttonLabel: 'Open Assigned Reports'
      }
    ];
    const accessibleDashboardSections = await filterAccessibleHomeCards(req.user, dashboardSections, req.ip);

    res.render('school/report/reportHome', {
      title: 'School Reports',
      summary,
      dashboardSections: accessibleDashboardSections,
      includeModal: true,
      user: req.user,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    res.status(500).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function resolveTemplateListDeliveryDepartmentId(req) {
  const classId = toPublicId(req.query?.classId);
  if (classId) {
    const classData = await schoolDataService.getDataById('classes', classId, req.user);
    return reportTargetDepartmentPolicy.resolveClassDeliveryDepartmentId(classData);
  }
  const deliveryDepartmentId = toPublicId(req.query?.deliveryDepartmentId);
  return deliveryDepartmentId || '';
}

async function buildInitialTargetDepartments(template, reqUser) {
  const ids = reportTargetDepartmentPolicy.resolveTargetDepartmentFields(template).targetDepartmentIds;
  if (!ids.length) return [];
  const rows = [];
  for (const departmentId of ids) {
    const dept = await schoolDataService.getDataById('departments', departmentId, reqUser);
    rows.push({
      id: departmentId,
      name: String(dept?.name || dept?.identity?.displayName || departmentId).trim(),
      code: String(dept?.code || '').trim()
    });
  }
  return rows;
}

async function listTemplates(req, res) {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const templateRows = await schoolDataService.fetchAllData('reportTemplates', {}, req.user);
    const allTemplates = (Array.isArray(templateRows) ? templateRows : [])
      .map((row) => reportViewService.withResolvedReportTemplateFields(row));

    const classIdFilter = toPublicId(req.query?.classId);
    const deliveryDepartmentFilter = toPublicId(req.query?.deliveryDepartmentId);
    const shouldFilterByDepartment = isAjax(req) && (classIdFilter || deliveryDepartmentFilter);
    const deliveryDepartmentId = shouldFilterByDepartment
      ? await resolveTemplateListDeliveryDepartmentId(req)
      : '';
    const alwaysIncludeTemplateId = toPublicId(req.query?.includeTemplateId);

    let scopedTemplates = allTemplates;
    if (shouldFilterByDepartment) {
      scopedTemplates = reportTargetDepartmentPolicy.filterTemplatesForDeliveryDepartment(
        allTemplates,
        deliveryDepartmentId,
        { alwaysIncludeTemplateId }
      );
    }

    const filtered = scopedTemplates
      .filter((row) => {
        if (!q) return true;
        return [row.id, row.title, row.type, row.status]
          .map((v) => String(v || '').toLowerCase())
          .some((v) => v.includes(q));
      })
      .sort((a, b) => String(b.audit?.createDateTime || '').localeCompare(String(a.audit?.createDateTime || '')));

    const { data, pagination } = paginate(filtered, req.query);

    if (isAjax(req)) return res.json({ status: 'success', results: data, pagination });

    res.render('school/report/templateList', {
      title: 'Report Templates',
      tableName: 'Report_Templates',
      data,
      reportScopeDefinitions: reportScopePolicy.REPORT_SCOPE_DEFINITIONS,
      newUrl: 'school/reports/templates',
      newLabel: 'Add Template',
      pagination,
      filters: req.query,
      includeModal: true,
      includeModal_Table: true,
      includeModal_FileImport: true,
      print: true,
      user: req.user,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    if (isAjax(req)) return res.status(500).json({ status: 'error', message: error.message });
    res.status(500).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

function clonePlainValue(value, fallback) {
  if (value === undefined) return fallback;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch (_) {
    return fallback;
  }
}

function resolveNextTemplateVersion(templates = [], sourceTemplate = {}, orgId = '') {
  const sourceType = String(sourceTemplate?.type || '').trim().toLowerCase();
  const targetOrgId = String(orgId || sourceTemplate?.orgId || '').trim();
  const versions = (Array.isArray(templates) ? templates : [])
    .filter((row) => idsEqual(row?.orgId, targetOrgId))
    .filter((row) => String(row?.type || '').trim().toLowerCase() === sourceType)
    .map((row) => Number(row?.version || 0))
    .filter((value) => Number.isFinite(value) && value > 0);
  const maxVersion = versions.length ? Math.max(...versions) : Number(sourceTemplate?.version || 0);
  return Math.min(1000, Math.max(1, maxVersion + 1));
}

function buildCopiedTemplateDraft(sourceTemplate = {}, templates = [], activeOrgId = '') {
  const originalTitle = String(sourceTemplate?.title || 'Report Template').trim() || 'Report Template';
  return {
    orgId: activeOrgId || sourceTemplate.orgId,
    type: String(sourceTemplate?.type || 'progress_report_v1').trim().toLowerCase() || 'progress_report_v1',
    version: resolveNextTemplateVersion(templates, sourceTemplate, activeOrgId || sourceTemplate.orgId),
    title: `Copy of ${originalTitle}`.slice(0, 180),
    status: 'draft',
    description: String(sourceTemplate?.description || '').trim(),
    schema: clonePlainValue(sourceTemplate?.schema, { version: 1, fields: [] }),
    placeholderMap: clonePlainValue(sourceTemplate?.placeholderMap, {}),
    docxTemplate: clonePlainValue(sourceTemplate?.docxTemplate, null),
    docxTemplatesByFunder: clonePlainValue(sourceTemplate?.docxTemplatesByFunder, []),
    pdfTemplate: clonePlainValue(sourceTemplate?.pdfTemplate, null),
    pdfTemplatesByFunder: clonePlainValue(sourceTemplate?.pdfTemplatesByFunder, []),
    pdfFieldMap: clonePlainValue(sourceTemplate?.pdfFieldMap, {}),
    snapshotKeys: clonePlainValue(sourceTemplate?.snapshotKeys, []),
    snapshotKeyLabels: clonePlainValue(sourceTemplate?.snapshotKeyLabels, {}),
    snapshotKeyDocxAliases: clonePlainValue(sourceTemplate?.snapshotKeyDocxAliases, {}),
    snapshotKeyRefreshOnOpen: clonePlainValue(sourceTemplate?.snapshotKeyRefreshOnOpen, {}),
    allowedReportScopes: reportScopePolicy.resolveAllowedReportScopes(sourceTemplate),
    reportPeriodBase: reportPeriodBasePolicy.resolveReportPeriodFields(sourceTemplate).reportPeriodBase,
    reportPeriodOffset: reportPeriodBasePolicy.resolveReportPeriodFields(sourceTemplate).reportPeriodOffset,
    targetDepartmentIds: reportTargetDepartmentPolicy.resolveTargetDepartmentFields(sourceTemplate).targetDepartmentIds,
    aiServices: clonePlainValue(sourceTemplate?.aiServices, [])
  };
}

async function loadReportTemplateGradebookSkills(orgId, reqUser) {
  const cleanOrgId = String(orgId || '').trim();
  if (!cleanOrgId) {
    return gradebookSkillCatalogService.listGradebookSkills();
  }
  try {
    const orgRows = await skillCatalogService.loadOrgSkillCatalog(cleanOrgId, reqUser?.id || 'SYSTEM', {
      includeInactive: false,
      allowFallback: true
    });
    const catalog = skillCatalogService.toGradebookSkillCatalog(orgRows);
    if (catalog.length) {
      return catalog
        .filter((row) => row.active !== false)
        .map((row) => ({ id: row.id, label: row.label || row.id }));
    }
  } catch (_) {
    // Use built-in defaults when org catalog is unavailable.
  }
  return gradebookSkillCatalogService.listGradebookSkills();
}

async function showTemplateForm(req, res) {
  try {
    const id = String(req.params.id || '').trim();
    const isEdit = Boolean(id);
    let template = null;
    let activeOrgId = '';

    if (isEdit) {
      template = await reportIntegrityService.assertTemplateAccessible(id, req.user);
      activeOrgId = String(template?.orgId || getActiveOrgIdOrThrow(req.user) || '').trim();
    } else {
      activeOrgId = await assertCreateOrgContextOrThrow(req.user);
    }

    const activeFunders = await reportFunderDocxService.loadActiveFunderOptions(req.user, activeOrgId);
    const funderPickerOptions = reportFunderDocxService.buildFunderPickerOptions(activeFunders);
    const initialTargetDepartments = template
      ? await buildInitialTargetDepartments(template, req.user)
      : [];
    const gradebookSkills = await loadReportTemplateGradebookSkills(activeOrgId, req.user);
    const aiServiceCatalog = listAiServices();
    const aiServices = reportTemplateAiBindingService.normalizeStoredAiServices(template?.aiServices);
    const aiDefinitionsByKey = {};
    const accessContext = { scopeId: req.accessScope };
    await Promise.all(aiServices.map(async (row) => {
      if (aiDefinitionsByKey[row.serviceKey]) return;
      try {
        const definition = await schoolAiServiceDefinitionDataService.getByServiceKey(
          row.serviceKey,
          req.user,
          accessContext
        );
        aiDefinitionsByKey[row.serviceKey] = reportTemplateAiBindingService.sanitizeDefinitionInputsForClient(definition);
      } catch (_) {
        aiDefinitionsByKey[row.serviceKey] = [];
      }
    }));

    res.render('school/report/templateForm', {
      title: isEdit ? 'Edit Report Template' : 'New Report Template',
      template: template ? { ...template, aiServices } : template,
      gradebookSkills,
      funderPickerOptions,
      initialTargetDepartments,
      fieldTypes: reportTemplateModel.FIELD_TYPES,
      templateStatuses: reportTemplateModel.TEMPLATE_STATUSES,
      reportScopeDefinitions: reportScopePolicy.REPORT_SCOPE_DEFINITIONS,
      reportPeriodBaseDefinitions: reportPeriodBasePolicy.REPORT_PERIOD_BASE_DEFINITIONS,
      prefillCatalog: reportService.getPrefillCatalog(),
      aiServiceCatalog,
      aiDefinitionsByKey,
      includeModal: true,
      user: req.user,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    res.status(500).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function showTemplateCopyForm(req, res) {
  try {
    const activeOrgId = await assertCreateOrgContextOrThrow(req.user);
    const sourceTemplate = await reportIntegrityService.assertTemplateAccessible(req.params.id, req.user);
    if (sourceTemplate?.orgId && !idsEqual(sourceTemplate.orgId, activeOrgId)) {
      throw new Error('Activate the source template organization before copying this report template.');
    }
    const allTemplates = await schoolDataService.fetchAllData('reportTemplates', {}, req.user);
    const template = buildCopiedTemplateDraft(sourceTemplate, allTemplates, activeOrgId);
    const activeFunders = await reportFunderDocxService.loadActiveFunderOptions(req.user, activeOrgId);
    const funderPickerOptions = reportFunderDocxService.buildFunderPickerOptions(activeFunders);
    const initialTargetDepartments = await buildInitialTargetDepartments(template, req.user);
    const gradebookSkills = await loadReportTemplateGradebookSkills(activeOrgId, req.user);
    const aiServiceCatalog = listAiServices();
    const aiServices = reportTemplateAiBindingService.normalizeStoredAiServices(template?.aiServices);
    const aiDefinitionsByKey = {};
    const accessContext = { scopeId: req.accessScope };
    await Promise.all(aiServices.map(async (row) => {
      if (aiDefinitionsByKey[row.serviceKey]) return;
      try {
        const definition = await schoolAiServiceDefinitionDataService.getByServiceKey(
          row.serviceKey,
          req.user,
          accessContext
        );
        aiDefinitionsByKey[row.serviceKey] = reportTemplateAiBindingService.sanitizeDefinitionInputsForClient(definition);
      } catch (_) {
        aiDefinitionsByKey[row.serviceKey] = [];
      }
    }));

    res.render('school/report/templateForm', {
      title: 'Copy Report Template',
      template: { ...template, aiServices },
      gradebookSkills,
      copySourceTemplate: sourceTemplate,
      funderPickerOptions,
      initialTargetDepartments,
      fieldTypes: reportTemplateModel.FIELD_TYPES,
      templateStatuses: reportTemplateModel.TEMPLATE_STATUSES,
      reportScopeDefinitions: reportScopePolicy.REPORT_SCOPE_DEFINITIONS,
      reportPeriodBaseDefinitions: reportPeriodBasePolicy.REPORT_PERIOD_BASE_DEFINITIONS,
      prefillCatalog: reportService.getPrefillCatalog(),
      aiServiceCatalog,
      aiDefinitionsByKey,
      includeModal: true,
      user: req.user,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    res.status(500).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}
async function saveTemplate(req, res) {
  try {
    const id = String(req.params.id || '').trim();
    const isEdit = Boolean(id);
    const activeOrgId = isEdit ? getActiveOrgIdOrThrow(req.user) : await assertCreateOrgContextOrThrow(req.user);
    let existing = null;

    if (isEdit) {
      existing = await reportIntegrityService.assertTemplateAccessible(id, req.user);
    }

    
    let copySourceTemplate = null;
    const copySourceTemplateId = String(req.body.copySourceTemplateId || '').trim();
    if (!isEdit && copySourceTemplateId) {
      copySourceTemplate = await reportIntegrityService.assertTemplateAccessible(copySourceTemplateId, req.user);
      if (copySourceTemplate?.orgId && !idsEqual(copySourceTemplate.orgId, activeOrgId)) {
        throw new Error('Activate the source template organization before saving this copied report template.');
      }
    }

    const uploadedFiles = Array.isArray(req.files) ? req.files : [];
    const defaultFile = req.file
      || uploadedFiles.find((file) => String(file?.fieldname || '') === 'docxTemplate')
      || null;
    const payload = reportViewService.buildTemplateSavePayload({
      body: req.body,
      existingTemplate: existing,
      activeOrgId,
      reqUser: req.user,
      uploadedFile: defaultFile,
      uploadedFiles
    });
    payload.targetDepartmentIds = await reportViewService.validateTargetDepartmentIdsForSave(
      payload.targetDepartmentIds,
      req.user
    );
    if (isEdit && existing) {
      reportRuleEngineService.preserveStableFieldDocxAliases(payload, existing);
    }
    reportRuleEngineService.ensureTemplateDocxAliases(payload);
    reportRuleEngineService.validateCalculatedFieldExpressions(payload, { strict: true });
    reportRuleEngineService.validateTemplateExportTextCases(payload);
    // Validate prefill keys against catalog whitelist before saving template
    // This prevents templates from referencing undefined/non-existent prefill values
    // Audit test (school.report.shared-fields.test.js) ensures all catalog keys are produced by buildPrefillSnapshot
    if (!isEdit && copySourceTemplate && !defaultFile && copySourceTemplate.docxTemplate) {
      payload.docxTemplate = clonePlainValue(copySourceTemplate.docxTemplate, null);
    }
    if (!isEdit && copySourceTemplate && !(Array.isArray(payload.docxTemplatesByFunder) && payload.docxTemplatesByFunder.length)
      && Array.isArray(copySourceTemplate.docxTemplatesByFunder) && copySourceTemplate.docxTemplatesByFunder.length) {
      payload.docxTemplatesByFunder = clonePlainValue(copySourceTemplate.docxTemplatesByFunder, []);
    }
    if (!isEdit && copySourceTemplate && !uploadedFiles.some((file) => String(file?.fieldname || '') === 'pdfTemplate')
      && copySourceTemplate.pdfTemplate) {
      payload.pdfTemplate = clonePlainValue(copySourceTemplate.pdfTemplate, null);
    }
    if (!isEdit && copySourceTemplate && !(Array.isArray(payload.pdfTemplatesByFunder) && payload.pdfTemplatesByFunder.length)
      && Array.isArray(copySourceTemplate.pdfTemplatesByFunder) && copySourceTemplate.pdfTemplatesByFunder.length) {
      payload.pdfTemplatesByFunder = clonePlainValue(copySourceTemplate.pdfTemplatesByFunder, []);
    }

    const definitionsByKey = {};
    const aiServiceKeys = [...new Set((payload.aiServices || []).map((row) => String(row?.serviceKey || '').trim()).filter(Boolean))];
    for (const key of aiServiceKeys) {
      definitionsByKey[key] = await schoolAiServiceDefinitionDataService.getByServiceKey(
        key,
        req.user,
        { scopeId: req.accessScope }
      ) || {};
    }
    const aiServiceValidation = reportTemplateAiBindingService.validateAiServicesForTemplate(payload, {
      strict: true,
      prefillCatalog: reportService.getPrefillCatalog(),
      definitionsByKey
    });
    if (aiServiceValidation.errors.length) {
      throw new Error(aiServiceValidation.errors.slice(0, 3).join(' '));
    }
    payload.aiServices = aiServiceValidation.rows;

    const invalidPrefillKeys = reportService.validateTemplatePrefillKeys(payload.schema);
    if (invalidPrefillKeys.length) {
      const details = invalidPrefillKeys
        .slice(0, 5)
        .map((item) => `${item.label || item.fieldId}: ${item.prefillKey}`)
        .join('; ');
      throw new Error(`Invalid report prefill key${invalidPrefillKeys.length === 1 ? '' : 's'}: ${details}. Choose a key from the prefill catalog or leave the field blank.`);
    }

    const snapshotReconcile = reportService.reconcileTemplateSnapshotKeys(payload);
    if (snapshotReconcile.addedKeys.length) {
      payload.snapshotKeys = snapshotReconcile.snapshotKeys;
    }
    reportService.pruneTemplateSnapshotKeyRefreshOnOpen(payload);

    const invalidSnapshotKeys = reportService.validateTemplateSnapshotKeys(payload);
    if (invalidSnapshotKeys.length) {
      const details = invalidSnapshotKeys
        .slice(0, 8)
        .map((item) => item.key)
        .join(', ');
      throw new Error(`Invalid lock snapshot key${invalidSnapshotKeys.length === 1 ? '' : 's'}: ${details}. Choose keys from the prefill catalog, template fields, or placeholder map.`);
    }

    reportService.ensureSnapshotDocxShortcuts(payload);
    await reportService.validateTemplateDocxSnapshotTokens(payload);

    if (isEdit) {
      await reportIntegrityService.assertTemplateScopeChangeCompatible({
        templateId: id,
        nextAllowedReportScopes: payload.allowedReportScopes,
        reqUser: req.user
      });
      await schoolDataService.updateData('reportTemplates', id, payload, req.user);
    } else {
      await schoolDataService.addData('reportTemplates', payload, req.user);
    }

    if (isAjax(req)) {
      let message = 'Template saved successfully.';
      if (snapshotReconcile.addedKeys.length) {
        const listed = snapshotReconcile.addedKeys.slice(0, 12).join(', ');
        const suffix = snapshotReconcile.addedKeys.length > 12 ? '…' : '';
        message = `Saved template. Added ${snapshotReconcile.addedKeys.length} lock snapshot key${snapshotReconcile.addedKeys.length === 1 ? '' : 's'}: ${listed}${suffix}`;
      }
      return res.json({
        status: 'success',
        message,
        snapshotKeysAdded: snapshotReconcile.addedKeys
      });
    }
    res.redirect('/school/reports/templates');
  } catch (error) {
    if (isAjax(req)) {
      if (error?.code === 'SNAPSHOT_DOCX_COMPLIANCE' && error.compliance) {
        return res.status(400).json({
          status: 'error',
          errorCode: error.code,
          message: error.message,
          compliance: error.compliance
        });
      }
      return res.status(400).json({ status: 'error', message: error.message });
    }
    res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function checkTemplateSnapshotCompliance(req, res) {
  try {
    const id = String(req.params.id || '').trim();
    const existing = id
      ? await reportIntegrityService.assertTemplateAccessible(id, req.user)
      : null;
    const activeOrgId = existing?.orgId || getActiveOrgIdOrThrow(req.user);
    const uploadedFiles = Array.isArray(req.files) ? req.files : [];
    const draft = reportViewService.buildTemplateComplianceDraft({
      body: req.body,
      existingTemplate: existing,
      activeOrgId,
      reqUser: req.user,
      uploadedFiles
    });
    try {
      reportService.ensureSnapshotDocxShortcuts(draft);
    } catch (shortcutError) {
      return res.json({
        status: 'success',
        ok: false,
        snapshotConfigured: Array.isArray(draft.snapshotKeys) && draft.snapshotKeys.length > 0,
        results: [{
          kind: 'info',
          ok: false,
          label: 'Lock Snapshot Keys',
          issues: [{ type: 'shortcut', message: shortcutError.message }],
          allowedSample: []
        }]
      });
    }
    const checkTarget = String(req.body.checkTarget || 'all-docx').trim();
    const payload = await reportService.runTemplateSnapshotComplianceChecks(draft, checkTarget);
    return res.json({
      status: 'success',
      ok: payload.ok,
      snapshotConfigured: payload.snapshotConfigured,
      results: payload.results
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function inspectTemplatePdfFields(req, res) {
  try {
    const template = await reportIntegrityService.assertTemplateAccessible(req.params.id, req.user);
    const selectedPdfKey = String(req.query.pdfKey || req.body?.pdfKey || 'default').trim();
    const resolved = reportFunderPdfService.resolvePdfTemplateForFunder({
      template,
      funderKey: selectedPdfKey || 'default'
    });
    if (!resolved.pdfTemplate) {
      throw new Error('This report template has no PDF file configured. Upload a PDF template first.');
    }
    const inspected = await reportPdfRenderService.inspectPdfTemplateFields(resolved.pdfTemplate);
    return res.json({
      status: 'success',
      templateId: template.id,
      pdfKey: resolved.pdfKey,
      label: resolved.label,
      fields: inspected.fields,
      filePath: inspected.filePath
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function deleteTemplate(req, res) {
  try {
    await reportIntegrityService.assertTemplateAccessible(req.params.id, req.user);

    await schoolDataService.deleteData('reportTemplates', req.params.id, req.user);
    if (isAjax(req)) return res.json({ status: 'success', message: 'Template deleted.' });
    res.redirect('/school/reports/templates');
  } catch (error) {
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function listAssignments(req, res) {
  try {
    const parseIdList = (raw) => {
      if (Array.isArray(raw)) {
        return [...new Set(raw.map((item) => String(item || '').trim()).filter(Boolean))];
      }
      const text = String(raw || '').trim();
      if (!text) return [];
      return [...new Set(text.split(',').map((item) => String(item || '').trim()).filter(Boolean))];
    };
    const classIds = parseIdList(req.query.classIds);
    if (!classIds.length) classIds.push(...parseIdList(req.query.classId));
    const teacherPersonId = String(req.query.teacherPersonId || '').trim();
    const reportScope = String(req.query.reportScope || '').trim().toLowerCase();
    const qRaw = String(req.query.q || '').trim();
    const q = qRaw.toLowerCase();

    const {
      rows: assignments,
      selectedClassTitle,
      selectedClassIds,
      selectedClasses,
      selectedTeacherPersonId,
      selectedTeacherName,
      selectedReportScope
    } = await reportViewService.buildAssignmentListContext({
      reqUser: req.user,
      classFilter: classIds[0] || '',
      classIds,
      teacherPersonId,
      reportScope,
      q
    });
    const filters = {
      ...req.query,
      q: qRaw,
      classIds: selectedClassIds.join(','),
      classId: selectedClassIds[0] || '',
      teacherPersonId: selectedTeacherPersonId || '',
      reportScope: selectedReportScope || ''
    };

    const { data, pagination } = paginate(assignments, req.query);
    if (isAjax(req)) return res.json({ status: 'success', results: data, pagination });

    res.render('school/report/assignmentList', {
      title: 'Report Assignments',
      tableName: 'Report_Assignments',
      data,
      newUrl: 'school/reports/assignments',
      newLabel: 'Add Assignment',
      pagination,
      filters,
      selectedClassId: selectedClassIds[0] || '',
      selectedClassIds,
      selectedClasses,
      selectedClassTitle,
      selectedTeacherId: selectedTeacherPersonId,
      selectedTeacherName,
      selectedReportScope,
      includeModal: true,
      includeModal_Table: true,
      includeModal_FileImport: true,
      print: true,
      user: req.user,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    if (isAjax(req)) return res.status(500).json({ status: 'error', message: error.message });
    res.status(500).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function showAssignmentForm(req, res) {
  try {
    const id = String(req.params.id || '').trim();
    const isEdit = Boolean(id);
    let assignment = null;

    if (isEdit) {
      assignment = await reportIntegrityService.assertAssignmentAccessible(id, req.user);
    } else {
      await assertCreateOrgContextOrThrow(req.user);
    }

    const formContext = await reportViewService.buildAssignmentFormContext({
      assignment,
      requestedClassId: req.query.classId,
      reqUser: req.user
    });

    res.render('school/report/assignmentForm', {
      title: isEdit ? 'Edit Report Assignment' : 'New Report Assignment',
      assignment,
      ...formContext,
      assignmentReportScopes: reportScopePolicy.REPORT_SCOPES,
      reportScopeDefinitions: reportScopePolicy.REPORT_SCOPE_DEFINITIONS,
      assignmentStatuses: reportAssignmentModel.ASSIGNMENT_STATUSES,
      includeModal: true,
      user: req.user,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    res.status(500).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function generateAssignmentTargetRows(req, res) {
  try {
    const classId = String(req.body?.classId || '').trim();
    if (!classId) throw new Error('Class is required.');

    const sessions = await schoolDataService.getClassSessions(classId, req.user);
    const rows = reportAssignmentBulkRowService.generateBulkTargetRows({
      preset: req.body?.preset,
      startDate: req.body?.startDate,
      endDate: req.body?.endDate,
      sessions,
      customStepDays: req.body?.customStepDays,
      linkSessions: req.body?.linkSessions !== false,
      defaults: req.body?.defaults || {}
    });

    const anchorCount = reportAssignmentBulkRowService.buildScheduleAnchors({
      preset: req.body?.preset,
      startDate: req.body?.startDate,
      endDate: req.body?.endDate,
      sessions,
      customStepDays: req.body?.customStepDays
    }).length;

    return res.json({
      status: 'success',
      anchorCount,
      rows
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function previewAssignmentTargetRows(req, res) {
  try {
    const classId = String(req.body?.classId || '').trim();
    const targetRows = reportViewService.parseTargetRowsField(req.body?.targetRowsJson || req.body?.targetRows);
    const excludeAssignmentId = String(req.params?.id || req.body?.assignmentId || '').trim();
    const payload = await reportIntegrityService.previewAssignmentTargetRows({
      classId,
      targetRows,
      reqUser: req.user,
      excludeAssignmentId
    });
    return res.json({ status: 'success', ...payload });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function showSemiMonthlyAssignmentWizard(req, res) {
  try {
    await assertCreateOrgContextOrThrow(req.user);
    res.render('school/report/semiMonthlyAssignmentWizard', {
      title: 'Semi-Monthly Report Assignment Wizard',
      reportScopeDefinitions: reportScopePolicy.REPORT_SCOPE_DEFINITIONS,
      user: req.user,
      actionStateId: req.actionStateId,
      includeModal: true
    });
  } catch (error) {
    res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function postSemiMonthlyProgramCount(req, res) {
  try {
    const data = await semiMonthlyReportAssignmentWizardService.countProgramClasses({
      reportScope: req.body?.reportScope,
      programId: req.body?.programId,
      classCapacityTarget: req.body?.classCapacityTarget,
      reqUser: req.user
    });
    return res.json({ status: 'success', data });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message || 'Unable to count classes.' });
  }
}

async function postSemiMonthlyResolveDates(req, res) {
  try {
    const data = await semiMonthlyReportAssignmentWizardService.resolveDates({
      reportScope: req.body?.reportScope,
      programIds: req.body?.programIds,
      classCapacityTarget: req.body?.classCapacityTarget,
      startDate: req.body?.startDate,
      endDate: req.body?.endDate,
      reqUser: req.user
    });
    return res.json({ status: 'success', data });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message || 'Unable to resolve the assignment date.' });
  }
}

async function postSemiMonthlyPreview(req, res) {
  try {
    const data = await semiMonthlyReportAssignmentWizardService.previewTiles({
      reportScope: req.body?.reportScope,
      programIds: req.body?.programIds,
      classCapacityTarget: req.body?.classCapacityTarget,
      startDate: req.body?.startDate,
      endDate: req.body?.endDate || req.body?.verifiedEndDate,
      verifiedEndDate: req.body?.verifiedEndDate,
      reqUser: req.user
    });
    return res.json({ status: 'success', data });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message || 'Unable to preview class sessions.' });
  }
}

async function postSemiMonthlyAssignmentStatus(req, res) {
  try {
    const data = await semiMonthlyReportAssignmentWizardService.summarizeAssignmentAvailability({
      classIds: req.body?.classIds,
      reportScope: req.body?.reportScope,
      reqUser: req.user
    });
    return res.json({ status: 'success', data });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message || 'Unable to check report assignments.' });
  }
}

async function postSemiMonthlyApply(req, res) {
  try {
    const data = await semiMonthlyReportAssignmentWizardService.applyClassTemplate({
      classId: req.body?.classId,
      templateId: req.body?.templateId,
      reportScope: req.body?.reportScope,
      reportStartDate: req.body?.reportStartDate,
      verifiedEndDate: req.body?.verifiedEndDate,
      conflictPermitted: req.body?.conflictPermitted,
      timesheetReflection: req.body?.timesheetReflection,
      conductRequiredBeforeFill: req.body?.conductRequiredBeforeFill,
      allocatedHours: req.body?.allocatedHours,
      reopenCompletedSession: req.body?.reopenCompletedSession !== false,
      targetStudentIds: req.body?.targetStudentIds,
      reqUser: req.user
    });
    return res.json({ status: 'success', data });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message || 'Unable to assign the report.' });
  }
}

async function getSuggestedReportStartDate(req, res) {
  try {
    const classId = toPublicId(req.body?.classId);
    const templateId = String(req.body?.templateId || '').trim();
    const sessionDate = reportViewService.parseDateOnlyValue(req.body?.sessionDate);
    const reportScope = String(req.body?.reportScope || 'class').trim().toLowerCase();
    if (!classId) throw new Error('Class is required.');
    if (!templateId) throw new Error('Template is required.');
    if (!sessionDate) throw new Error('Session date is required.');

    const classData = await schoolDataService.getDataById('classes', classId, req.user);
    if (!classData) throw new Error('Class not found or inaccessible.');
    const template = await reportIntegrityService.assertTemplateAccessible(templateId, req.user);

    const rawStudentIds = req.body?.targetStudentIds;
    const targetStudentIds = (Array.isArray(rawStudentIds) ? rawStudentIds : String(rawStudentIds || '').split(','))
      .map((id) => toPublicId(id))
      .filter(Boolean);

    const suggestedStartDate = await reportPeriodBaseService.resolveSuggestedReportStartDate({
      template,
      sessionDate,
      classData,
      reqUser: req.user,
      reportScope,
      targetStudentIds
    });

    return res.json({
      status: 'success',
      suggestedStartDate,
      hint: reportPeriodBasePolicy.buildSuggestionHint(template)
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function consolidateRonReportAssignments(req, res) {
  try {
    const dryRun = !['0', 'false', 'no'].includes(String(req.body?.dryRun ?? req.query?.dryRun ?? 'true').trim().toLowerCase());
    let classId = String(req.body?.classId || req.query?.classId || '').trim();
    if (!classId) {
      classId = await reportAssignmentConsolidationService.resolveClassIdByRepairTitle(req.user);
    }
    if (!classId) {
      throw new Error(`Class not found for title "${reportAssignmentConsolidationService.REPAIR_CLASS_TITLE}".`);
    }
    const reportScope = String(req.body?.reportScope || req.query?.reportScope || 'each_student').trim();
    const result = await reportAssignmentConsolidationService.consolidateReportAssignmentsForClass({
      classId,
      reportScope,
      reqUser: req.user,
      dryRun
    });
    return res.json({ status: 'success', ...result });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function getAssignmentEligibleStudents(req, res) {
  try {
    const classId = String(req.body?.classId || '').trim();
    if (!classId) throw new Error('Class is required.');

    const classData = await schoolDataService.getDataById('classes', classId, req.user);
    if (!classData) throw new Error('Class not found or inaccessible.');

    const sessions = await schoolDataService.getClassSessions(classId, req.user);
    const targetRows = reportViewService.parseTargetRowsField(req.body?.targetRowsJson || req.body?.targetRows);
    const targetSessionIds = [...new Set(
      (Array.isArray(targetRows) ? targetRows : [])
        .map((row) => toPublicId(row?.sessionId))
        .filter(Boolean)
    )];
    const duration = reportAssignmentStudentEligibilityService.resolveAssignmentDurationFromTargetRows(targetRows);
    const startDate = reportViewService.parseDateOnlyValue(req.body?.startDate) || duration.startDate;
    const endDate = reportViewService.parseDateOnlyValue(req.body?.endDate) || duration.endDate;
    const personMap = await reportViewService.buildPersonNameMap(req.user);

    const eligibleStudents = await reportAssignmentStudentEligibilityService.resolveEligibleStudentsForAssignment({
      classData,
      sessions,
      reqUser: req.user,
      startDate,
      endDate,
      targetSessionIds,
      targetRows,
      personMap
    });
    const students = await reportAssignmentStudentEligibilityService.appendOffRosterPersistedStudents({
      students: eligibleStudents,
      targetRows,
      reqUser: req.user,
      personMap
    });
    return res.json({ status: 'success', students });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function prepareAssignmentMutationContext(req, { assignmentId = '' } = {}) {
  const id = String(assignmentId || req.params?.id || '').trim();
  const isEdit = Boolean(id);
  const activeOrgId = isEdit ? getActiveOrgIdOrThrow(req.user) : await assertCreateOrgContextOrThrow(req.user);
  let existing = null;

  if (isEdit) {
    existing = await reportIntegrityService.assertAssignmentAccessible(id, req.user);
  }

  const requestPayload = reportViewService.parseAssignmentSaveRequest(req.body);
  const rawBodyReportScope = String(req.body?.reportScope ?? '').trim();
  const {
    classId,
    templateId,
    selectedSessionIds,
    selectedDateTargets,
    requestedReportStartDate,
    requestedReportDueDate,
    requestedTaskStartTime,
    requestedTaskEndTime,
    conflictPermitted,
    selectedTargetStudentIds,
    reportScope: parsedReportScope,
    status,
    notes,
    targetRows
  } = requestPayload;
  const reportScope = (!rawBodyReportScope && existing?.reportScope)
    ? String(existing.reportScope).trim().toLowerCase()
    : parsedReportScope;
  const hasSessionTargets = selectedSessionIds.length > 0;
  const effectiveConflictPermitted = hasSessionTargets ? true : Boolean(conflictPermitted);

  let rowsForValidate = targetRows;
  let rowDiff = null;
  let rowValidationMode = 'all';
  let upsertExistingId = '';

  if (!isEdit) {
    const allAssignments = await schoolDataService.fetchAllData('reportAssignments', {}, req.user);
    const scopeMatch = sessionReportAssignmentService.findReportAssignmentForClass(
      allAssignments,
      classId,
      reportScope
    );
    if (scopeMatch?.id) {
      upsertExistingId = String(scopeMatch.id).trim();
      existing = await reportIntegrityService.assertAssignmentAccessible(upsertExistingId, req.user);
      rowDiff = reportAssignmentModel.diffTargetRows(existing, targetRows);
      rowsForValidate = rowDiff.mergedRows;
      rowValidationMode = reportAssignmentModel.resolveSaveRowValidationMode({
        hasExistingAssignment: true,
        validateRowIds: rowDiff.validateRowIds
      });
    }
  }

  if (isEdit && existing) {
    const existingRows = reportAssignmentModel.getEffectiveTargetRows(existing);
    if (existingRows.length > 0) {
      if (!idsEqual(classId, existing.classId)) {
        throw new Error('Class cannot be changed while target rows exist on this report assignment.');
      }
      const existingScope = String(existing.reportScope || '').trim().toLowerCase();
      const incomingScope = String(reportScope || '').trim().toLowerCase();
      if (incomingScope && existingScope && incomingScope !== existingScope) {
        throw new Error('Report scope cannot be changed while target rows exist on this report assignment.');
      }
    }
    rowDiff = reportAssignmentModel.diffTargetRows(existing, targetRows);
    rowsForValidate = rowDiff.mergedRows;
    rowValidationMode = reportAssignmentModel.resolveSaveRowValidationMode({
      hasExistingAssignment: true,
      validateRowIds: rowDiff.validateRowIds
    });
  }

  const persistedAssignmentId = isEdit ? id : upsertExistingId;
  const excludeAssignmentId = isEdit ? id : upsertExistingId;

  return {
    id,
    isEdit,
    existing,
    upsertExistingId,
    persistedAssignmentId,
    excludeAssignmentId,
    activeOrgId,
    requestPayload,
    classId,
    templateId,
    selectedSessionIds,
    selectedDateTargets,
    requestedReportStartDate,
    requestedReportDueDate,
    requestedTaskStartTime,
    requestedTaskEndTime,
    conflictPermitted,
    selectedTargetStudentIds,
    reportScope,
    status,
    notes,
    targetRows,
    hasSessionTargets,
    effectiveConflictPermitted,
    rowsForValidate,
    rowDiff,
    rowValidationMode
  };
}

async function listInstancesPendingDeletionForAssignmentSave({
  assignmentId,
  previousAssignment,
  nextAssignment,
  reqUser
} = {}) {
  const normalizedAssignmentId = String(assignmentId || '').trim();
  if (!normalizedAssignmentId || !previousAssignment || !nextAssignment) {
    return [];
  }
  const removed = await classReferenceSyncService.listReportInstancesForRemovedTargetStudents({
    assignmentId: normalizedAssignmentId,
    previousAssignment,
    nextAssignment,
    reqUser
  });
  const stale = await classReferenceSyncService.listStaleReportInstancesForAssignmentTargetRows({
    assignmentId: normalizedAssignmentId,
    assignment: nextAssignment,
    reqUser
  });
  const unique = new Map();
  [...removed, ...stale].forEach((row) => {
    const instanceId = String(row?.instanceId || '').trim();
    if (instanceId) unique.set(instanceId, row);
  });
  return [...unique.values()];
}

async function deleteConfirmedAssignmentReportInstances({
  assignmentId,
  previousAssignment,
  nextAssignment,
  reqUser,
  instanceRows = []
} = {}) {
  const normalizedAssignmentId = String(assignmentId || '').trim();
  const instanceIds = [...new Set(
    (Array.isArray(instanceRows) ? instanceRows : [])
      .map((row) => String(row?.instanceId || '').trim())
      .filter(Boolean)
  )];
  if (!normalizedAssignmentId || !instanceIds.length) {
    return { deletedCount: 0, errors: [] };
  }
  for (const instanceId of instanceIds) {
    // eslint-disable-next-line no-await-in-loop
    await reportIntegrityService.assertInstanceDeletable(instanceId, reqUser);
  }
  return classReferenceSyncService.deleteReportInstancesByIds({
    instanceIds,
    reqUser,
    orgId: nextAssignment?.orgId || previousAssignment?.orgId || reqUser?.activeOrgId,
    classId: nextAssignment?.classId || previousAssignment?.classId,
    reason: `report_assignment_save_confirmed:${normalizedAssignmentId}`
  });
}

async function saveAssignment(req, res) {
  try {
    const ctx = await prepareAssignmentMutationContext(req, { assignmentId: req.params?.id });
    const {
      id,
      isEdit,
      existing,
      upsertExistingId,
      persistedAssignmentId,
      excludeAssignmentId,
      activeOrgId,
      requestPayload,
      classId,
      templateId,
      selectedSessionIds,
      selectedDateTargets,
      requestedReportStartDate,
      requestedReportDueDate,
      requestedTaskStartTime,
      requestedTaskEndTime,
      selectedTargetStudentIds,
      reportScope,
      status,
      notes,
      hasSessionTargets,
      effectiveConflictPermitted,
      rowsForValidate,
      rowDiff,
      targetRows
    } = ctx;

    const validateRowIds = [...new Set([
      ...(rowDiff?.validateRowIds || []),
      ...(requestPayload.clientDirtyRowIds || [])
    ])];
    const hasExistingAssignment = Boolean((isEdit && existing) || upsertExistingId);
    const rowValidationModeEffective = reportAssignmentModel.resolveSaveRowValidationMode({
      hasExistingAssignment,
      validateRowIds
    });

    const saveValidationNote = (() => {
      if (!validateRowIds.length) return '';
      if (rowValidationModeEffective === 'all') {
        return ` Validated all ${validateRowIds.length} target row${validateRowIds.length === 1 ? '' : 's'}.`;
      }
      return ` Re-validated ${validateRowIds.length} updated target row${validateRowIds.length === 1 ? '' : 's'}.`;
    })();

    const rowsForValidateEffective = reportAssignmentModel.mergeIncomingTargetRowsForRowIds(
      rowsForValidate,
      targetRows,
      validateRowIds
    );

    const rowsForValidation = (rowsForValidateEffective || []).map((row) => ({ ...row, targetStudentIds: [...(row?.targetStudentIds || [])] }));

    const {
      template,
      effectiveTargetRows,
      persistedTargetStudentIds
    } = await reportIntegrityService.validateAssignmentCrossEntityContext({
      classId,
      templateId,
      reqUser: req.user,
      reportScope,
      hasSessionTargets,
      selectedDateTargets,
      selectedSessionIds,
      teacherIds: rowsForValidation.length
        ? rowsForValidation.map((row) => row.teacherId).filter(Boolean)
        : requestPayload.teacherIds,
      requestedTaskStartTime,
      requestedTaskEndTime,
      conflictPermitted: effectiveConflictPermitted,
      requestedReportStartDate,
      requestedReportDueDate,
      selectedTargetStudentIds,
      targetRows: rowsForValidation,
      excludeAssignmentId,
      rowValidationMode: rowValidationModeEffective,
      validateOnlyRowIds: validateRowIds
    });

    const firstActiveRow = effectiveTargetRows.find((row) => String(row?.status || '').toLowerCase() === 'active') || effectiveTargetRows[0];
    const rowTeacherIds = [...new Set(effectiveTargetRows
      .map((row) => String(row?.teacherId || '').trim())
      .filter(Boolean))];

    const basePayload = {
      orgId: existing?.orgId || activeOrgId,
      classId,
      reportScope,
      targetStudentIds: persistedTargetStudentIds,
      templateId: template.id,
      templateVersion: Number(template.version || 1),
      teacherIds: rowTeacherIds,
      targetRows: effectiveTargetRows,
      targetType: firstActiveRow.targetType,
      sessionId: firstActiveRow.sessionId,
      sessionDate: firstActiveRow.sessionDate,
      dueDate: firstActiveRow.dueDate,
      conflictPermitted: firstActiveRow.conflictPermitted,
      taskStartTime: firstActiveRow.taskStartTime,
      taskEndTime: firstActiveRow.taskEndTime,
      reportStartDate: firstActiveRow.reportStartDate,
      reportDueDate: firstActiveRow.reportDueDate,
      status,
      notes,
      timesheetReflection: firstActiveRow.timesheetReflection,
      allocatedHours: firstActiveRow.timesheetReflection ? Number(firstActiveRow.allocatedHours) : 0,
      conductRequiredBeforeFill: firstActiveRow.conductRequiredBeforeFill !== undefined
        ? Boolean(firstActiveRow.conductRequiredBeforeFill)
        : requestPayload.conductRequiredBeforeFill,
      audit: {
        createUser: existing?.audit?.createUser || req.user?.id || '',
        createDateTime: existing?.audit?.createDateTime || new Date().toISOString(),
        lastUpdateUser: req.user?.id || '',
        lastUpdateDateTime: new Date().toISOString()
      }
    };

    const nextAssignmentPreview = persistedAssignmentId && existing
      ? { ...existing, ...basePayload, id: persistedAssignmentId }
      : null;
    let removedStudentInstances = nextAssignmentPreview
      ? await listInstancesPendingDeletionForAssignmentSave({
        assignmentId: persistedAssignmentId,
        previousAssignment: existing,
        nextAssignment: nextAssignmentPreview,
        reqUser: req.user
      })
      : [];
    const confirmRemovedStudentInstances = reportViewService.parseBooleanFlag(
      req.body?.confirmRemovedStudentInstances,
      false
    );
    if (removedStudentInstances.length && !confirmRemovedStudentInstances) {
      return res.status(409).json({
        status: 'confirm_required',
        message: `${removedStudentInstances.length} report instance(s) must be removed for the validated assignment.`,
        removedStudentInstances
      });
    }

    if (isEdit) {
      await schoolDataService.updateData('reportAssignments', id, basePayload, req.user);
      await classReferenceSyncService.cleanupReportInstancesForRemovedTargetRows({
        assignmentId: id,
        previousAssignment: existing,
        nextAssignment: { ...existing, ...basePayload, id },
        reqUser: req.user
      });
      const templateSyncEdit = await classReferenceSyncService.syncReportInstanceTemplatesForAssignmentSave({
        assignmentId: id,
        previousAssignment: existing,
        nextAssignment: { ...existing, ...basePayload, id },
        reqUser: req.user
      });
      if (templateSyncEdit.errors.length) {
        throw new Error(templateSyncEdit.errors.join('; '));
      }
      await classReferenceSyncService.notifyClassReferencesChanged({
        classId,
        reason: `report_assignment_saved:${id}`,
        reqUser: req.user
      });
    } else if (upsertExistingId) {
      await schoolDataService.updateData('reportAssignments', upsertExistingId, basePayload, req.user);
      await classReferenceSyncService.cleanupReportInstancesForRemovedTargetRows({
        assignmentId: upsertExistingId,
        previousAssignment: existing,
        nextAssignment: { ...existing, ...basePayload, id: upsertExistingId },
        reqUser: req.user
      });
      const templateSyncUpsert = await classReferenceSyncService.syncReportInstanceTemplatesForAssignmentSave({
        assignmentId: upsertExistingId,
        previousAssignment: existing,
        nextAssignment: { ...existing, ...basePayload, id: upsertExistingId },
        reqUser: req.user
      });
      if (templateSyncUpsert.errors.length) {
        throw new Error(templateSyncUpsert.errors.join('; '));
      }
      await classReferenceSyncService.notifyClassReferencesChanged({
        classId,
        reason: `report_assignment_saved:${upsertExistingId}`,
        reqUser: req.user
      });
    } else {
      await schoolDataService.addData('reportAssignments', basePayload, req.user);

      if (isAjax(req)) {
        return res.json({
          status: 'success',
          validatedRowCount: validateRowIds.length,
          message: `Assignment saved with ${effectiveTargetRows.length} target row${effectiveTargetRows.length === 1 ? '' : 's'}.${saveValidationNote}`
        });
      }
      return res.redirect('/school/reports/assignments');
    }

    let removedStudentInstanceCleanup = { deletedCount: 0, errors: [] };
    const savedAssignmentSnapshot = { ...existing, ...basePayload, id: persistedAssignmentId };
    if (confirmRemovedStudentInstances && removedStudentInstances.length) {
      removedStudentInstanceCleanup = await deleteConfirmedAssignmentReportInstances({
        assignmentId: persistedAssignmentId,
        previousAssignment: existing,
        nextAssignment: savedAssignmentSnapshot,
        reqUser: req.user,
        instanceRows: removedStudentInstances
      });
      if (removedStudentInstanceCleanup.errors.length) {
        throw new Error(removedStudentInstanceCleanup.errors.join('; '));
      }
    }

    if (isAjax(req)) {
      if (isEdit) {
        const cleanupNote = removedStudentInstanceCleanup.deletedCount
          ? ` Removed ${removedStudentInstanceCleanup.deletedCount} report instance(s) for unassigned students.`
          : '';
        return res.json({ status: 'success', validatedRowCount: validateRowIds.length, message: `Assignment saved successfully.${saveValidationNote}${cleanupNote}` });
      }
      const upsertMessage = upsertExistingId
        ? `Existing assignment updated with ${effectiveTargetRows.length} target row${effectiveTargetRows.length === 1 ? '' : 's'}.`
        : `Assignment saved with ${effectiveTargetRows.length} target row${effectiveTargetRows.length === 1 ? '' : 's'}.`;
      const cleanupNote = removedStudentInstanceCleanup.deletedCount
        ? ` Removed ${removedStudentInstanceCleanup.deletedCount} report instance(s) for unassigned students.`
        : '';
      return res.json({
        status: 'success',
        validatedRowCount: validateRowIds.length,
        assignmentId: upsertExistingId || undefined,
        message: `${upsertMessage}${saveValidationNote}${cleanupNote}`
      });
    }
    return res.redirect('/school/reports/assignments');
  } catch (error) {
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function runVerifyAssignmentRowsRequest(req, { assignmentId = '' } = {}) {
  const ctx = await prepareAssignmentMutationContext(req, { assignmentId: assignmentId || req.params?.id });
  const {
    existing,
    persistedAssignmentId,
    excludeAssignmentId,
    classId,
    templateId,
    selectedSessionIds,
    selectedDateTargets,
    requestedReportStartDate,
    requestedReportDueDate,
    requestedTaskStartTime,
    requestedTaskEndTime,
    selectedTargetStudentIds,
    reportScope,
    hasSessionTargets,
    effectiveConflictPermitted,
    rowsForValidate,
    requestPayload,
    targetRows
  } = ctx;

  const rowsForValidation = (targetRows || []).map((row) => ({
    ...row,
    targetStudentIds: [...(row?.targetStudentIds || [])]
  }));

  const result = await reportIntegrityService.verifyReportAssignmentContext({
    assignmentId: persistedAssignmentId,
    previousAssignment: existing,
    nextAssignmentPreview: existing ? {
      ...existing,
      classId,
      reportScope,
      templateId
    } : null,
    validationInput: {
      classId,
      templateId,
      reqUser: req.user,
      reportScope,
      hasSessionTargets,
      selectedDateTargets,
      selectedSessionIds,
      teacherIds: rowsForValidation.length
        ? rowsForValidation.map((row) => row.teacherId).filter(Boolean)
        : requestPayload.teacherIds,
      requestedTaskStartTime,
      requestedTaskEndTime,
      conflictPermitted: effectiveConflictPermitted,
      requestedReportStartDate,
      requestedReportDueDate,
      selectedTargetStudentIds,
      targetRows: rowsForValidation,
      excludeAssignmentId
    }
  });

  return { ctx, result };
}

async function verifyAssignmentRows(req, res) {
  try {
    const { result } = await runVerifyAssignmentRowsRequest(req, { assignmentId: req.params?.id });

    if (String(result?.status || '').toLowerCase() === 'error') {
      return res.status(400).json(result);
    }
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ status: 'error', ok: false, message: error.message });
  }
}

async function deleteVerifyAssignmentInstances(req, res) {
  try {
    const { ctx, result } = await runVerifyAssignmentRowsRequest(req, { assignmentId: req.params?.id });
    const { existing, persistedAssignmentId, classId } = ctx;

    if (String(result?.status || '').toLowerCase() === 'error') {
      return res.status(400).json(result);
    }
    if (!persistedAssignmentId) {
      return res.status(400).json({
        status: 'error',
        message: 'Save the assignment first before deleting report instances.'
      });
    }

    const instanceIds = [...new Set(
      (Array.isArray(result?.deletableInstanceIds) ? result.deletableInstanceIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )];
    if (!instanceIds.length) {
      return res.json({
        status: 'success',
        deletedCount: 0,
        message: 'No report instances need to be deleted.'
      });
    }

    for (const instanceId of instanceIds) {
      // eslint-disable-next-line no-await-in-loop
      await reportIntegrityService.assertInstanceDeletable(instanceId, req.user);
    }

    const cleanup = await classReferenceSyncService.deleteReportInstancesByIds({
      instanceIds,
      reqUser: req.user,
      orgId: existing?.orgId || req.user?.activeOrgId,
      classId,
      reason: `report_assignment_verify_delete:${persistedAssignmentId}`
    });
    if (cleanup.errors.length) {
      throw new Error(cleanup.errors.join('; '));
    }

    return res.json({
      status: 'success',
      deletedCount: cleanup.deletedCount,
      message: cleanup.deletedCount
        ? `Removed ${cleanup.deletedCount} report instance(s). Save the assignment to persist any target row changes.`
        : 'No report instances were deleted.'
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function deleteAssignment(req, res) {
  try {
    await reportIntegrityService.assertAssignmentAccessible(req.params.id, req.user);
    const assignment = await schoolDataService.getDataById('reportAssignments', req.params.id, req.user);
    if (!assignment) throw new Error('Assignment not found.');
    const instances = await schoolDataService.fetchData('reportInstances', {
      assignmentId__eq: assignment.id,
      page: 1,
      limit: 10000
    }, req.user);
    for (const instance of (Array.isArray(instances) ? instances : [])) {
      // Preserve existing lock/approval protection before removing owned instances.
      // eslint-disable-next-line no-await-in-loop
      await reportIntegrityService.assertInstanceDeletable(instance.id, req.user);
    }
    for (const instance of (Array.isArray(instances) ? instances : [])) {
      // eslint-disable-next-line no-await-in-loop
      await schoolDataService.deleteData('reportInstances', instance.id, req.user, { skipDeletionGuard: true });
    }
    await schoolDataService.deleteData('reportAssignments', req.params.id, req.user, { skipDeletionGuard: true });
    await classReferenceSyncService.notifyAfterReportDelete({ record: assignment, reqUser: req.user });
    if (isAjax(req)) return res.json({
      status: 'success',
      operation: 'physical-delete',
      deletedCounts: { reportAssignments: 1, reportInstances: instances.length },
      message: `Assignment and ${instances.length} owned report instance(s) deleted.`
    });
    res.redirect('/school/reports/assignments');
  } catch (error) {
    return schoolDeletionGuardService.handleDeleteError(req, res, error);
  }
}

async function getAssignmentDeletePreview(req, res) {
  try {
    const activeOrgId = getActiveOrgIdOrThrowShared(req.user);
    const preview = await reportViewService.buildAssignmentDeletePreview({
      reqUser: req.user,
      activeOrgId,
      assignmentId: req.params.id
    });
    return res.json({
      status: 'success',
      ...preview
    });
  } catch (error) {
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    return res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function deleteInstance(req, res) {
  try {
    await reportIntegrityService.assertInstanceDeletable(req.params.id, req.user);
    const instance = await schoolDataService.getDataById('reportInstances', req.params.id, req.user);
    if (!instance) throw new Error('Report instance not found.');
    await schoolDataService.deleteData('reportInstances', req.params.id, req.user);
    await classReferenceSyncService.notifyAfterReportDelete({ record: instance, reqUser: req.user });
    if (isAjax(req)) return res.json({ status: 'success', message: 'Report instance deleted.' });
    res.redirect('/school/reports/instances');
  } catch (error) {
    return schoolDeletionGuardService.handleDeleteError(req, res, error);
  }
}

async function listInstances(req, res) {
  try {
    const assignmentFilter = String(req.query.assignmentId || '').trim();
    const assignmentRowFilter = String(req.query.assignmentRowId || req.query.rowId || '').trim();
    const sessionFilter = String(req.query.sessionId || '').trim();
    const sessionDateFilter = String(req.query.sessionDate || '').trim();
    const teacherFilter = String(req.query.teacherId || '').trim();
    const studentFilter = String(req.query.studentId || '').trim();
    const autoOpenSingle = ['1', 'true', 'yes'].includes(String(req.query.autoOpenSingle || '').trim().toLowerCase());
    const q = String(req.query.q || '').trim().toLowerCase();
    const instances = await reportViewService.buildInstanceListRows({
      reqUser: req.user,
      assignmentFilter,
      assignmentRowFilter,
      sessionFilter,
      sessionDateFilter,
      teacherFilter,
      studentFilter,
      q
    });

    if (!isAjax(req) && autoOpenSingle && instances.length === 1) {
      const row = instances[0];
      if (row.isPendingAssignment) {
        const params = new URLSearchParams();
        if (row.teacherId) params.set('teacherId', row.teacherId);
        if (row.assignmentRowId) params.set('rowId', row.assignmentRowId);
        if (row.studentId) params.set('studentId', row.studentId);
        params.set('editor', 'v2');
        return res.redirect(`/school/reports/instances/start/${encodeURIComponent(row.assignmentId)}?${params.toString()}`);
      }
      return res.redirect(`/school/reports/instances/edit-v2/${encodeURIComponent(row.id)}`);
    }

    const { data, pagination } = paginate(instances, req.query);
    if (isAjax(req)) return res.json({ status: 'success', results: data, pagination });

  const canUnlockReportInstance = await reportViewService.canUnlockReportInstance(req.user);
  const canReopenReportInstanceToDraft = await reportViewService.canReopenReportInstanceToDraft(req.user);
  const canLockReportInstance = await reportViewService.canLockReportInstance(req.user);
  const canExportReportInstance = await reportViewService.canExportReportInstance(req.user);

  res.render('school/report/instanceList', {
    title: 'Report Instances',
    tableName: 'Report_Instances',
    data,
    newUrl: 'school/reports/instances',
    newLabel: null,
    pagination,
    filters: req.query,
    canUnlockReportInstance,
    canReopenReportInstanceToDraft,
    canLockReportInstance,
    canExportReportInstance,
      includeModal: true,
      includeModal_Table: true,
      print: true,
      user: req.user,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    if (isAjax(req)) return res.status(500).json({ status: 'error', message: error.message });
    res.status(500).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function listPersonReports(req, res) {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const requestedScope = String(req.query.scope || '').trim().toLowerCase();
    const requestedPersonId = String(req.query.personId || '').trim();
    const personReportContext = await reportViewService.buildPersonReportListContext({
      reqUser: req.user,
      requestedScope,
      requestedPersonId,
      q
    });
    const instances = personReportContext.rows;

    const { data, pagination } = paginate(instances, req.query);
    if (isAjax(req)) return res.json({ status: 'success', results: data, pagination });

    const personReportsRenderLocals = {
      title: 'Assigned Reports by Person',
      tableName: 'Report_Assigned_ByPerson',
      data,
      newUrl: 'school/reports/person-reports',
      newLabel: null,
      pagination,
      filters: req.query,
      isAdminViewer: personReportContext.isAdminViewer,
      viewerRoles: personReportContext.viewerRoles,
      selectedScope: personReportContext.selectedScope,
      selectedPersonId: personReportContext.selectedPersonId,
      selectedPersonLabel: personReportContext.selectedPersonLabel,
      includeModal: true,
      includeModal_Table: true,
      print: true,
      user: req.user,
      actionStateId: req.actionStateId
    };
    res.render('school/report/personReportList', {
      ...personReportsRenderLocals,
      ...schoolStudentMgmtEmbedService.embedRenderLocals(req, personReportsRenderLocals)
    });
  } catch (error) {
    if (isAjax(req)) return res.status(500).json({ status: 'error', message: error.message });
    res.status(500).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function startInstance(req, res) {
  try {
    const preferV2Editor = String(req.query.editor || '').trim().toLowerCase() === 'v2';
    const {
      assignment,
      assignmentRow,
      teacherId,
      targetStudentIds
    } = await reportIntegrityService.resolveStartInstanceContext({
      assignmentId: req.params.assignmentId,
      assignmentRowId: req.query.rowId || req.query.assignmentRowId || '',
      reqUser: req.user,
      requestedTeacherId: req.query.teacherId,
      fallbackTeacherId: req.user?.personId || '',
      requestedStudentId: req.query.studentId
    });

    await sessionConductService.assertAssignmentSessionConductReadyOrThrow({
      assignment,
      reqUser: req.user,
      schoolDataService
    });

    const template = await schoolDataService.getDataById('reportTemplates', assignment.templateId, req.user);
    if (!template) throw new Error('Report template not found for this assignment.');

    const createdOrResolved = [];
    for (const studentId of targetStudentIds) {
      const targetKey = studentId ? `student:${studentId}` : 'class';
      const existingInstances = await schoolDataService.fetchData('reportInstances', {
        assignmentId__eq: assignment.id,
        assignmentRowId__eq: assignment.assignmentRowId || '',
        teacherId__eq: teacherId,
        targetKey__eq: targetKey,
        page: 1,
        limit: 1
      }, req.user);
      let instance = Array.isArray(existingInstances) && existingInstances.length ? existingInstances[0] : null;
      if (!instance) {
        const prefillSnapshot = await reportService.buildPrefillSnapshot({
          assignment,
          teacherId,
          studentId,
          reqUser: req.user,
          requiredKeys: reportService.resolveTemplateFillKeys(template)
        });
        instance = await schoolDataService.addData('reportInstances', {
          orgId: assignment.orgId,
          assignmentId: assignment.id,
          assignmentRowId: assignment.assignmentRowId || assignmentRow?.rowId || '',
          classId: assignment.classId,
          sessionId: assignment.sessionId,
          sessionDate: assignment.sessionDate,
          templateId: assignment.templateId,
          templateVersion: assignment.templateVersion,
          teacherId,
          studentId,
          targetKey,
          status: 'draft',
          answers: {},
          prefillSnapshot,
          generatedDocs: [],
          audit: {
            createUser: req.user?.id || '',
            createDateTime: new Date().toISOString(),
            lastUpdateUser: req.user?.id || '',
            lastUpdateDateTime: new Date().toISOString()
          }
        }, req.user);
      }
      createdOrResolved.push(instance);
    }

    if (createdOrResolved.length === 1) {
      const editorPath = preferV2Editor ? 'edit-v2' : 'edit';
      return res.redirect(`/school/reports/instances/${editorPath}/${createdOrResolved[0].id}`);
    }

    const params = new URLSearchParams();
    params.set('assignmentId', assignment.id);
    if (assignment.assignmentRowId) params.set('assignmentRowId', assignment.assignmentRowId);
    return res.redirect(`/school/reports/instances?${params.toString()}`);
  } catch (error) {
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function buildInstanceEditorRenderContext(req) {
  const instance = await reportIntegrityService.getAccessibleInstanceOrThrow(req.params.id, req.user);

  const [template, assignment, classData] = await Promise.all([
    schoolDataService.getDataById('reportTemplates', instance.templateId, req.user),
    schoolDataService.getDataById('reportAssignments', instance.assignmentId, req.user),
    schoolDataService.getDataById('classes', instance.classId, req.user)
  ]);
  if (!template) throw new Error('Template not found for this report instance.');
  const effectiveAssignment = reportViewService.applyAssignmentRow(
    assignment,
    reportViewService.findAssignmentRow(assignment, instance.assignmentRowId || '')
  );

  await sessionConductService.assertAssignmentSessionConductReadyOrThrow({
    assignment: effectiveAssignment || assignment,
    instance,
    reqUser: req.user,
    schoolDataService
  });

  let latestInstance = await schoolDataService.getDataById('reportInstances', req.params.id, req.user);
  const canEditAnswers = await reportViewService.canEditReportInstanceAnswers(latestInstance, req.user);
  const isAdminEditor = await reportViewService.isReportInstanceAdminEditor(req.user);
  const lockSnapshotForUi = reportService.resolveExportLockSnapshot(latestInstance);
  const instLocked = Boolean(
    lockSnapshotForUi?.mergedAnswers && typeof lockSnapshotForUi.mergedAnswers === 'object'
  );
  const freezeOnOpen = reportService.shouldFreezeReportInstanceOnOpen(template, latestInstance);
  const renderCacheValid = reportService.isInstanceRenderCacheValid(template, latestInstance);
  const hasLiveOnOpenKeys = reportService.instanceHasLiveOnOpenKeys(template);
  const shouldRefreshPrefillOnOpen = !instLocked && canEditAnswers && (!freezeOnOpen || (renderCacheValid && hasLiveOnOpenKeys));

  if (shouldRefreshPrefillOnOpen) {
    // Refresh prefill so Step 1 conduct saved after instance create still flows into rating fields.
    const freshPrefill = await reportService.buildPrefillSnapshot({
      assignment: effectiveAssignment || assignment,
      teacherId: latestInstance.teacherId,
      studentId: latestInstance.studentId,
      reqUser: req.user,
      requiredKeys: reportService.resolveTemplateFillKeys(template)
    });
    const prevPrefill = latestInstance.prefillSnapshot && typeof latestInstance.prefillSnapshot === 'object'
      ? latestInstance.prefillSnapshot
      : {};
    const templatePrefillChanged = reportService.templateScopedPrefillValuesChanged(
      prevPrefill,
      freshPrefill,
      template
    );
    latestInstance = {
      ...latestInstance,
      prefillSnapshot: freshPrefill
    };
    const liveOnOpenFieldIds = hasLiveOnOpenKeys && freezeOnOpen
      ? reportService.resolveLiveOnOpenFieldIds(template)
      : null;
    const hydrated = hydrateInitialAnswersFromPrefill(template, latestInstance, {
      ...(Array.isArray(liveOnOpenFieldIds) && liveOnOpenFieldIds.length
        ? { onlyFieldIds: new Set(liveOnOpenFieldIds) }
        : {})
    });
    if (hydrated.changed || templatePrefillChanged) {
      latestInstance = await schoolDataService.updateData('reportInstances', latestInstance.id, {
        ...(hydrated.changed ? { answers: hydrated.answers } : {}),
        prefillSnapshot: freshPrefill,
        audit: {
          lastUpdateUser: req.user?.id || '',
          lastUpdateDateTime: new Date().toISOString(),
          ...(hydrated.changed
            ? { prefillHydratedAt: new Date().toISOString() }
            : { prefillRefreshedAt: new Date().toISOString() })
        }
      }, req.user);
    }
  }
  const editorMergeOptions = reportService.templateUsesSnapshotScope(template)
    ? { respectSnapshotKeys: true }
    : {};
  let mergedBeforeCalculation;
  let skipRecalculation = false;
  let usedPartialRenderCache = false;
  if (instLocked) {
    const uiState = reportService.resolveInstanceMergedStateForUI({
      template,
      instance: latestInstance,
      assignment: effectiveAssignment,
      options: { scopeOptions: editorMergeOptions }
    });
    mergedBeforeCalculation = uiState.mergedAnswers;
    skipRecalculation = true;
    usedPartialRenderCache = false;
  } else if (freezeOnOpen && renderCacheValid) {
    const blended = reportService.mergeMergedAnswersWithRenderCache({
      template,
      instance: latestInstance,
      assignment: effectiveAssignment,
      cachedMerged: latestInstance.renderCache.mergedAnswers,
      options: { scopeOptions: editorMergeOptions }
    });
    mergedBeforeCalculation = blended.mergedAnswers;
    skipRecalculation = blended.skipRecalculation;
    usedPartialRenderCache = blended.usedPartialCache;
  } else {
    mergedBeforeCalculation = reportService.mergeTemplateData(
      template,
      latestInstance,
      effectiveAssignment,
      editorMergeOptions
    );
  }
  const liveOnOpenFieldIdsForClient = instLocked
    ? []
    : reportService.resolveLiveOnOpenFieldIds(template);
  const preparedForRender = reportRuleEngineService.prepareReportAnswersForUI({
    template,
    mergedAnswers: mergedBeforeCalculation,
    prefill: latestInstance?.prefillSnapshot || {},
    skipRecalculation
  });
  const mergedDataForValidation = preparedForRender.calculationAnswers;
  const validationSummary = reportRuleEngineService.evaluateTemplateValidations({
    template,
    mergedAnswers: mergedDataForValidation,
    prefill: latestInstance?.prefillSnapshot || {},
    skipRecalculation
  });
  const mergedData = preparedForRender.displayAnswers;

  function formatConversionOriginalForTooltip(value) {
    if (value === undefined) return '(not set)';
    if (value === null || value === '') return '(empty)';
    if (typeof value === 'object') {
      try {
        return JSON.stringify(value);
      } catch (_) {
        return String(value);
      }
    }
    return String(value);
  }
  const conversionDisplayHints = {};
  const editorFields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  editorFields.forEach((field) => {
    if (!field?.id || !reportRuleEngineService.shouldApplyReadOnlyDisplayConversion(field)) return;
    conversionDisplayHints[String(field.id)] = {
      originalFormatted: formatConversionOriginalForTooltip(mergedDataForValidation[field.id])
    };
  });

  const studentPersonId = String(latestInstance.studentId || '').trim();
  const [classSessions, teacherPerson, studentRowsByPerson, studentPersonDirect] = await Promise.all([
    schoolDataService.getClassSessions(latestInstance.classId, req.user),
    latestInstance.teacherId
      ? schoolPersonAccessService.getPersonById({ reqUser: req.user, personId: latestInstance.teacherId })
      : Promise.resolve(null),
    studentPersonId
      ? schoolDataService.fetchData('students', { personId__eq: studentPersonId, page: 1, limit: 1 }, req.user)
      : Promise.resolve([]),
    studentPersonId
      ? schoolPersonAccessService.getPersonById({ reqUser: req.user, personId: studentPersonId })
      : Promise.resolve(null)
  ]);
  let studentRegistry = Array.isArray(studentRowsByPerson) && studentRowsByPerson.length ? studentRowsByPerson[0] : null;
  if (!studentRegistry && studentPersonId) {
    studentRegistry = await schoolDataService.getDataById('students', studentPersonId, req.user);
  }
  const studentPerson = studentPersonDirect || (studentRegistry && studentRegistry.personId
    ? await schoolPersonAccessService.getPersonById({ reqUser: req.user, personId: studentRegistry.personId })
    : null);
  const instanceDetails = buildReportInstanceDetailsForView(latestInstance, {
    assignment: effectiveAssignment,
    classData,
    classSessions,
    teacherPerson,
    studentRegistry,
    studentPerson
  });
  const reportReviewNavigator = await reportViewService.buildReportReviewNavigator({
    currentInstance: latestInstance,
    reqUser: req.user,
    participantOnly: req.reportInstanceParticipantAccess === true
  });
  const canUnlockReportInstance = await reportViewService.canUnlockReportInstance(req.user);
  const canReopenReportInstanceToDraft = await reportViewService.canReopenReportInstanceToDraft(req.user);
  const canLockReportInstance = await reportViewService.canLockReportInstance(req.user);
  const assignmentRowIdForGate = latestInstance?.assignmentRowId || '';
  const assignmentInstances = latestInstance?.assignmentId
    ? await reportViewService.loadAssignmentInstancesForSharedGate(latestInstance.assignmentId, req.user, {
      assignmentRowId: assignmentRowIdForGate
    })
    : [];
  const sharedFieldsGate = reportViewService.evaluateSharedFieldsEditability({
    assignment: effectiveAssignment || assignment,
    template,
    instances: assignmentInstances,
    currentInstanceId: latestInstance?.id || '',
    assignmentRowId: assignmentRowIdForGate,
    allowAdminOverride: isAdminEditor
  });
  const sharedFieldsLockAfterReopen = reportViewService.evaluateSharedFieldsLockAfterReopen({
    assignment: effectiveAssignment || assignment,
    template,
    instances: assignmentInstances,
    reopeningInstanceId: latestInstance?.id || '',
    assignmentRowId: assignmentRowIdForGate
  });

  const instStatusLower = String(latestInstance?.status || '').toLowerCase();
  const renderCacheStaleVersusTemplate = instStatusLower !== 'locked'
    && freezeOnOpen
    && reportService.isTemplateVersionAheadOfRenderCache(template, latestInstance);

  const reportPeriodStart = String(effectiveAssignment?.reportStartDate || assignment?.reportStartDate || '').trim();
  const reportPeriodEnd = String(effectiveAssignment?.reportDueDate || assignment?.reportDueDate || '').trim();
  const [
    attendanceAccess,
    attendanceReportAccess,
    canOpenGradesMatrix,
    canOpenConductMatrix,
    canOpenClassConductReport,
    canOpenRollingEnrollment
  ] = await Promise.all([
    attendanceAccessService.buildAttendanceAccess(req.user, req.ip).catch(() => ({ canOpenMatrix: false })),
    attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip).catch(() => ({ canOpenReport: false })),
    evaluateSchoolSectionReadAllowed(req.user, SECTIONS.SCHOOL_GRADEBOOK, req.ip),
    evaluateSchoolSectionReadAllowed(req.user, SECTIONS.SCHOOL_CLASS_CONDUCT_MATRIX, req.ip),
    evaluateSchoolSectionReadAllowed(req.user, SECTIONS.SCHOOL_CLASS_CONDUCT_REPORT, req.ip),
    schoolRollingEnrollmentAccessService.canAccessRollingEnrollment(req.user).catch(() => false)
  ]);

  const renderContext = {
    title: `Report Editor: ${template.title}`,
    instance: latestInstance,
    template,
    assignment: effectiveAssignment,
    classData,
    instanceDetails,
    mergedData,
    mergedDataForClient: mergedDataForValidation,
    conversionDisplayHints,
    validationSummary,
    snapshotComputationFieldIds: reportService.resolveSnapshotComputationFieldIds(template),
    reportReviewNavigator,
    canUnlockReportInstance,
    canReopenReportInstanceToDraft,
    canLockReportInstance,
    canEditReportInstanceAnswers: canEditAnswers,
    sharedFieldsEditable: sharedFieldsGate.sharedFieldsEditable,
    sharedFieldsLockReason: sharedFieldsGate.reason || '',
    sharedFieldsWillBeLockedOnReopen: sharedFieldsLockAfterReopen.sharedFieldsWillBeLocked,
    sharedFieldsReopenWarning: sharedFieldsLockAfterReopen.sharedFieldsWillBeLocked
      ? sharedFieldsLockAfterReopen.reason
      : '',
    sharedFieldsBlockingSiblingCount: sharedFieldsGate.blockingSiblingCount || 0,
    safeReturnUrl: resolveSafeSameOriginReturnUrl(req, latestInstance?.id),
    includeModal: true,
    user: req.user,
    actionStateId: req.actionStateId,
    useFrozenRenderCache: instLocked || (freezeOnOpen && !usedPartialRenderCache),
    liveOnOpenFieldIds: liveOnOpenFieldIdsForClient,
    renderCacheStaleVersusTemplate,
    reportPeriodStart,
    reportPeriodEnd,
    canOpenAttendanceMatrix: Boolean(attendanceAccess?.canOpenMatrix),
    canOpenStudentAttendanceReport: Boolean(attendanceReportAccess?.canOpenReport),
    canOpenGradesMatrix,
    canOpenConductMatrix,
    canOpenClassConductReport,
    canOpenRollingEnrollment: Boolean(canOpenRollingEnrollment),
    reportAiServices: [],
    reportAiAssist: { context: 'instance', catalog: [], canRun: false, showPanel: false, canRunAny: false, matrixAllowed: false, matrixBlockedReason: '' }
  };
  const isV2Editor = String(req.path || '').includes('edit-v2');
  if (isV2Editor) {
    await attachReportAiAssistPanelContext(
      renderContext,
      req,
      template,
      mergedDataForValidation || mergedData,
      latestInstance?.prefillSnapshot,
      'instance'
    );
    const classIdForSession = toPublicId(latestInstance?.classId);
    const sessionIdForLink = toPublicId(latestInstance?.sessionId);
    const sessionDateForLink = String(latestInstance?.sessionDate || '').trim();
    let linkedSessionHref = '';
    if (classIdForSession && sessionIdForLink) {
      linkedSessionHref = `/school/classes/${encodeURIComponent(classIdForSession)}/sessions/${encodeURIComponent(sessionIdForLink)}`;
      if (sessionDateForLink) {
        linkedSessionHref += `?sessionDate=${encodeURIComponent(sessionDateForLink)}`;
      }
    }
    const [canOpenLinkedSession, canRemoveReportInstance] = await Promise.all([
      linkedSessionHref ? reportViewService.canOpenClassSessionManager(req.user, req.ip) : Promise.resolve(false),
      reportViewService.canRemoveReportInstancesFromMatrix(req.user, {
        classId: classIdForSession,
        sessionId: sessionIdForLink
      })
    ]);
    renderContext.linkedSessionHref = linkedSessionHref;
    renderContext.canOpenLinkedSession = Boolean(canOpenLinkedSession && linkedSessionHref);
    renderContext.canRemoveReportInstance = Boolean(canRemoveReportInstance);
  } else {
    await attachReportAiServicesContext(renderContext, req, template, mergedDataForValidation || mergedData);
  }
  return {
    ...renderContext,
    ...schoolStudentMgmtEmbedService.embedRenderLocals(req, renderContext)
  };
}

async function reportAiAssistPrepare(req, res) {
  try {
    const scope = await resolveReportAiAssistScope(req, req.body || {});
    const definition = await schoolAiServiceDefinitionDataService.getByServiceKeyForReportAssist(
      scope.bindingRow.serviceKey,
      req.user
    );
    const inputs = reportTemplateAiBindingService.resolveInputsForService(
      scope.bindingRow,
      definition,
      scope.merged,
      scope.prefill
    );
    const clientOverrides = parseReportAiAssistObject(req.body?.inputs);
    const mergedInputs = { ...inputs, ...clientOverrides };
    const entry = reportTemplateAiBindingService.buildCatalogEntryFromBinding(
      scope.bindingRow,
      definition,
      getAiServiceByKey(scope.bindingRow.serviceKey),
      mergedInputs
    );
    return res.json({
      status: 'success',
      context: scope.context,
      bindingRowId: scope.bindingRow.id,
      service: entry,
      inputs: mergedInputs
    });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not prepare AI Assist inputs.'
    });
  }
}

function buildReportUsageMeta(scope = {}, body = {}) {
  const bindingRowId = String(scope.bindingRow?.id || body.bindingRowId || '').trim();
  const templateId = String(scope.template?.id || '').trim();
  const base = {
    usageSource: schoolAiTokenUsageDataService.REPORT_AI_SOURCE,
    reportContext: String(scope.context || 'instance').toLowerCase(),
    reportTemplateId: templateId,
    bindingRowId
  };
  if (base.reportContext === 'matrix') {
    return {
      ...base,
      reportAssignmentId: String(scope.assignmentId || body.assignmentId || scope.assignment?.id || '').trim(),
      reportAssignmentRowId: String(scope.assignmentRowId || body.assignmentRowId || body.rowId || '').trim(),
      reportTeacherId: String(scope.teacherId || body.teacherId || '').trim()
    };
  }
  return {
    ...base,
    reportInstanceId: String(scope.instance?.id || body.instanceId || '').trim()
  };
}

async function enrichReportAiUsageRecord(usageRecordId, scope, inputs, result, requestingUser, accessContext) {
  const id = String(usageRecordId || '').trim();
  if (!id) return null;
  const usageMeta = buildReportUsageMeta(scope);
  const outputPayload = schoolAiTokenUsageDataService.buildOutputPayloadSnapshot(result);
  const inputPayload = result?.inputPayloadSnapshot
    || schoolAiTokenUsageDataService.buildReportInputPayloadSnapshot(inputs);
  return schoolAiTokenUsageDataService.enrichUsageRecord(id, {
    ...usageMeta,
    inputPayload,
    outputPayload,
    status: result?.ok === false ? 'failed' : 'success',
    errorMessage: result?.error ? String(result.error).slice(0, 2000) : '',
    responseSummary: String(result?.displayText || result?.rawText || '').slice(0, 500)
  }, requestingUser, accessContext);
}

async function reportAiAssistRun(req, res) {
  const accessContext = { scopeId: req.accessScope };
  let scope = null;
  let inputs = {};
  try {
    scope = await resolveReportAiAssistScope(req, req.body || {});
    const bodyInputs = parseReportAiAssistObject(req.body?.inputs);
    const definition = await schoolAiServiceDefinitionDataService.getByServiceKeyForReportAssist(
      scope.bindingRow.serviceKey,
      req.user
    );
    const defaults = reportTemplateAiBindingService.resolveInputsForService(
      scope.bindingRow,
      definition,
      scope.merged,
      scope.prefill
    );
    inputs = { ...defaults, ...bodyInputs };
    const usageMeta = buildReportUsageMeta(scope, req.body || {});
    const result = await schoolAiServiceExecutionService.run({
      serviceKey: scope.bindingRow.serviceKey,
      inputs,
      requestingUser: req.user,
      accessContext,
      usageMeta,
      inputPayload: inputs
    });
    await enrichReportAiUsageRecord(result.usageRecordId, scope, inputs, result, req.user, accessContext);
    return res.json({
      status: 'success',
      result,
      bindingRowId: scope.bindingRow.id,
      usageRecordId: result.usageRecordId || null
    });
  } catch (error) {
    if (error?.usageRecordId && scope) {
      try {
        await schoolAiTokenUsageDataService.enrichUsageRecord(error.usageRecordId, {
          ...buildReportUsageMeta(scope, req.body || {}),
          inputPayload: schoolAiTokenUsageDataService.buildReportInputPayloadSnapshot(inputs),
          status: 'failed',
          errorMessage: error?.message || 'AI Assist run failed.'
        }, req.user, accessContext);
      } catch (_) { /* ignore secondary enrich failure */ }
    } else if (scope?.bindingRow?.serviceKey) {
      try {
        const orgId = getActiveOrgIdOrThrow(req.user);
        const attemptedInputs = Object.keys(inputs || {}).length
          ? inputs
          : { ...parseReportAiAssistObject(req.body?.inputs) };
        await schoolAiTokenUsageDataService.recordCall({
          orgId,
          userId: String(req.user?.id || req.user?.personId || '').trim(),
          serviceKey: scope.bindingRow.serviceKey,
          status: 'failed',
          errorMessage: String(error?.message || 'AI Assist run failed.').slice(0, 2000),
          ...buildReportUsageMeta(scope, req.body || {}),
          inputPayload: schoolAiTokenUsageDataService.buildReportInputPayloadSnapshot(attemptedInputs)
        }, req.user, accessContext);
      } catch (_) { /* ignore secondary usage write failure */ }
    }
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'AI Assist run failed.',
      validationErrors: error.validationErrors || undefined,
      usageRecordId: error?.usageRecordId || null
    });
  }
}

async function reportAiAssistHistory(req, res) {
  try {
    const accessContext = { scopeId: req.accessScope };
    const scope = await resolveReportAiAssistHistoryScope(req, req.body || {});
    const usageMeta = buildReportUsageMeta(scope, req.body || {});
    const bindingFilter = String(req.body?.bindingRowId || '').trim();
    const rows = await schoolAiTokenUsageDataService.listReportAiAssistHistory({
      reportContext: usageMeta.reportContext,
      reportInstanceId: usageMeta.reportInstanceId,
      reportAssignmentId: usageMeta.reportAssignmentId,
      reportAssignmentRowId: usageMeta.reportAssignmentRowId,
      reportTeacherId: usageMeta.reportTeacherId,
      bindingRowId: bindingFilter || '',
      limit: req.body?.limit
    }, req.user, accessContext);

    const actorCache = await buildReportAiRunActorCache(rows);
    const runs = await Promise.all(rows.map(async (row) => {
      const bindingRowId = String(row?.bindingRowId || '').trim();
      const bindingRow = bindingRowId
        ? reportTemplateAiBindingService.findBindingById(scope.template, bindingRowId)
        : null;
      const serviceKey = String(row?.serviceKey || bindingRow?.serviceKey || '').trim();
      const registry = serviceKey ? getAiServiceByKey(serviceKey) : null;
      let reportUi = null;
      if (bindingRow && serviceKey) {
        const definition = await schoolAiServiceDefinitionDataService.getByServiceKeyForReportAssist(
          serviceKey,
          req.user
        );
        const entry = reportTemplateAiBindingService.buildCatalogEntryFromBinding(
          bindingRow,
          definition,
          registry,
          schoolAiTokenUsageDataService.resolveReportInputPayload(row?.inputPayload)
        );
        reportUi = entry?.reportUi || (definition?.output?.jsonSchema?.['x-reportUi'] || null);
      }
      const ranByUserId = String(row?.userId || '').trim();
      return {
        usageRecordId: row.id,
        bindingRowId,
        serviceKey,
        label: registry?.label || bindingRow?.label || serviceKey,
        at: row.createdAt,
        traceId: row.traceId,
        status: row.status,
        ranByUserId,
        ranByLabel: actorCache.get(ranByUserId) || ranByUserId || '',
        inputPayload: row.inputPayload || {},
        outputPayload: row.outputPayload || {},
        reportUi
      };
    }));

    return res.json({ status: 'success', runs });
  } catch (error) {
    return res.status(Number(error?.statusCode) || 400).json({
      status: 'error',
      message: error.message || 'Could not load AI Assist history.'
    });
  }
}

async function userCanRunSchoolAiAssist(req) {
  const aiAssistSections = [
    SECTIONS.SCHOOL_AI_SERVICE_DEFINITIONS,
    SECTIONS.SCHOOL_AI_PROVIDER_KEYS,
    SECTIONS.SCHOOL_AI_SERVICE_ASSIGNMENTS
  ];
  for (const sectionId of aiAssistSections) {
    // eslint-disable-next-line no-await-in-loop
    if (await adminAuthorityService.isAdminForRequestAsync(req.user, sectionId, OPERATIONS.READ_ALL, { ipAddress: req.ip })) {
      return true;
    }
    // eslint-disable-next-line no-await-in-loop
    const evaluation = await accessService.evaluateAccess({
      user: req.user,
      sectionId,
      operationId: OPERATIONS.READ_ALL,
      ipAddress: req.ip
    }).catch(() => null);
    if (evaluation?.allowed) return true;
  }
  return false;
}

function parseReportAiAssistObject(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw;
}

async function assertReportMatrixEditorForRequest(req, body = {}) {
  const assignmentId = String(body.assignmentId || req.params?.assignmentId || '').trim();
  if (!assignmentId) throw new Error('assignmentId is required.');
  const resolved = await reportIntegrityService.resolveStartInstanceContext({
    assignmentId,
    assignmentRowId: body.assignmentRowId || body.rowId || '',
    reqUser: req.user,
    requestedTeacherId: body.teacherId || '',
    fallbackTeacherId: req.user?.personId || req.user?.id || '',
    requestedStudentId: ''
  });
  if (adminAuthorityService.isSuperAdmin(req.user) || req.adminContext?.isSuperAdmin) {
    return resolved;
  }
  const updateEvaluation = await accessService.evaluateAccess({
    user: req.user,
    sectionId: SECTIONS.SCHOOL_REPORTS_INSTANCES,
    operationId: OPERATIONS.UPDATE,
    ipAddress: req.ip
  });
  if (updateEvaluation?.allowed) {
    return resolved;
  }
  const viewerPersonId = toPublicId(req.user?.personId || req.user?.id || '');
  if (!viewerPersonId || !idsEqual(resolved.teacherId, viewerPersonId)) {
    const err = new Error('Only the assigned teacher or a report instance editor can use AI Assist on Fill Reports.');
    err.statusCode = 403;
    throw err;
  }
  return resolved;
}

async function resolveReportAiAssistHistoryScope(req, body = {}) {
  const context = String(body.context || 'instance').toLowerCase();
  const bindingRowId = String(body.bindingRowId || '').trim();

  if (context === 'matrix') {
    const resolved = await assertReportMatrixEditorForRequest(req, body);
    const analysis = reportTemplateAiBindingService.analyzeAiAssistContexts(resolved.template || {});
    if (!analysis.matrixAllowed) {
      throw new Error(analysis.matrixBlockedReason || 'AI Assist is not available on Fill Reports for this template.');
    }
    const bindingRow = bindingRowId
      ? reportTemplateAiBindingService.findBindingById(resolved.template, bindingRowId)
      : null;
    if (bindingRowId && !bindingRow) throw new Error('AI service binding not found on this template.');
    return {
      context,
      bindingRow,
      template: resolved.template,
      assignment: resolved.assignment,
      assignmentId: resolved.assignment?.id || String(body.assignmentId || '').trim(),
      assignmentRowId: String(resolved.assignmentRowId || body.assignmentRowId || body.rowId || '').trim(),
      teacherId: String(resolved.teacherId || body.teacherId || '').trim(),
      merged: {},
      prefill: {}
    };
  }

  const instanceId = String(body.instanceId || req.params?.id || '').trim();
  if (!instanceId) throw new Error('instanceId is required.');
  const instance = await reportIntegrityService.getAccessibleInstanceOrThrow(instanceId, req.user);
  const canEdit = await reportViewService.canEditReportInstanceAnswers(instance, req.user);
  if (!canEdit) {
    const err = new Error('This report instance cannot be edited.');
    err.statusCode = 403;
    throw err;
  }
  const template = await schoolDataService.getDataById('reportTemplates', instance.templateId, req.user);
  if (!template) throw new Error('Template not found for this report instance.');
  const bindingRow = bindingRowId
    ? reportTemplateAiBindingService.findBindingById(template, bindingRowId)
    : null;
  if (bindingRowId && !bindingRow) throw new Error('AI service binding not found on this template.');
  return {
    context: 'instance',
    bindingRow,
    template,
    instance,
    assignment: null,
    merged: {},
    prefill: {}
  };
}

async function resolveReportAiAssistScope(req, body = {}) {
  const context = String(body.context || 'instance').toLowerCase();
  const bindingRowId = String(body.bindingRowId || '').trim();
  if (!bindingRowId) throw new Error('bindingRowId is required.');

  if (context === 'matrix') {
    const resolved = await assertReportMatrixEditorForRequest(req, body);
    const analysis = reportTemplateAiBindingService.analyzeAiAssistContexts(resolved.template || {});
    if (!analysis.matrixAllowed) {
      throw new Error(analysis.matrixBlockedReason || 'AI Assist is not available on Fill Reports for this template.');
    }
    const bindingRow = reportTemplateAiBindingService.findBindingById(resolved.template, bindingRowId);
    if (!bindingRow) throw new Error('AI service binding not found on this template.');
    const sharedAnswersOverride = parseReportAiAssistObject(body.sharedAnswersOverride);
    const commonAnswersOverride = parseReportAiAssistObject(body.commonAnswersOverride);
    const sharedFromAssignment = reportAssignmentModel.resolveSharedAnswersForRow(
      resolved.assignment,
      resolved.assignment?.assignmentRowId || ''
    );
    const merged = reportTemplateAiBindingService.resolveMatrixMergedData({
      template: resolved.template,
      sharedAnswers: { ...sharedFromAssignment, ...sharedAnswersOverride },
      commonFieldAnswers: commonAnswersOverride,
      prefillSnapshot: parseReportAiAssistObject(body.prefillSnapshot)
    });
    return {
      context,
      bindingRow,
      template: resolved.template,
      assignment: resolved.assignment,
      assignmentId: resolved.assignment?.id || String(body.assignmentId || '').trim(),
      assignmentRowId: String(resolved.assignmentRowId || body.assignmentRowId || body.rowId || '').trim(),
      teacherId: String(resolved.teacherId || body.teacherId || '').trim(),
      merged,
      prefill: parseReportAiAssistObject(body.prefillSnapshot)
    };
  }

  const instanceId = String(body.instanceId || req.params?.id || '').trim();
  if (!instanceId) throw new Error('instanceId is required.');
  const instance = await reportIntegrityService.getAccessibleInstanceOrThrow(instanceId, req.user);
  const canEdit = await reportViewService.canEditReportInstanceAnswers(instance, req.user);
  if (!canEdit) {
    const err = new Error('This report instance cannot be edited.');
    err.statusCode = 403;
    throw err;
  }
  const template = await schoolDataService.getDataById('reportTemplates', instance.templateId, req.user);
  if (!template) throw new Error('Template not found for this report instance.');
  const assignment = await schoolDataService.getDataById('reportAssignments', instance.assignmentId, req.user);
  const effectiveAssignment = reportViewService.applyAssignmentRow(
    assignment,
    reportViewService.findAssignmentRow(assignment, instance.assignmentRowId || '')
  );
  const bindingRow = reportTemplateAiBindingService.findBindingById(template, bindingRowId);
  if (!bindingRow) throw new Error('AI service binding not found on this template.');
  const answersOverride = parseReportAiAssistObject(body.answersOverride);
  const prefill = instance.prefillSnapshot && typeof instance.prefillSnapshot === 'object'
    ? instance.prefillSnapshot
    : {};
  const mergedPack = buildInstanceMergedForAiAssist(
    template,
    instance,
    effectiveAssignment || assignment,
    answersOverride
  );
  return {
    context: 'instance',
    bindingRow,
    template,
    instance,
    assignment: effectiveAssignment || assignment,
    merged: mergedPack.merged,
    prefill
  };
}

function buildInstanceMergedForAiAssist(template, instance, assignment, answersOverride = {}) {
  const editorMergeOptions = reportService.templateUsesSnapshotScope(template)
    ? { respectSnapshotKeys: true }
    : {};
  const instLocked = String(instance?.status || '').toLowerCase() === 'locked';
  const renderCacheValid = reportService.isInstanceRenderCacheValid(template, instance);
  const freezeOnOpen = reportService.shouldFreezeReportInstanceOnOpen(template, instance);
  let mergedBeforeCalculation;
  let skipRecalculation = false;
  if (instLocked) {
    const uiState = reportService.resolveInstanceMergedStateForUI({
      template,
      instance,
      assignment,
      options: { scopeOptions: editorMergeOptions }
    });
    mergedBeforeCalculation = uiState.mergedAnswers;
    skipRecalculation = true;
  } else if (freezeOnOpen && renderCacheValid) {
    const blended = reportService.mergeMergedAnswersWithRenderCache({
      template,
      instance,
      assignment,
      cachedMerged: instance.renderCache.mergedAnswers,
      options: { scopeOptions: editorMergeOptions }
    });
    mergedBeforeCalculation = blended.mergedAnswers;
    skipRecalculation = blended.skipRecalculation;
  } else {
    mergedBeforeCalculation = reportService.mergeTemplateData(
      template,
      instance,
      assignment,
      editorMergeOptions
    );
  }
  if (answersOverride && typeof answersOverride === 'object' && Object.keys(answersOverride).length) {
    mergedBeforeCalculation = { ...mergedBeforeCalculation, ...answersOverride };
  }
  const prepared = reportRuleEngineService.prepareReportAnswersForUI({
    template,
    mergedAnswers: mergedBeforeCalculation,
    prefill: instance.prefillSnapshot || {},
    skipRecalculation
  });
  return {
    merged: prepared.calculationAnswers || prepared.displayAnswers || mergedBeforeCalculation
  };
}

async function attachReportAiAssistPanelContext(renderContext, req, template, mergedDataSource, prefillSnapshot, context = 'instance') {
  const canEdit = renderContext.canEditReportInstanceAnswers !== false;
  const canClearTray = await schoolAdminAccessService.canClearReportAiAssistTrayAsync(req.user);
  try {
    const panel = await reportAiAssistService.buildReportAiAssistCatalog(template || {}, {
      context,
      mergedData: mergedDataSource || {},
      prefillSnapshot: prefillSnapshot || {},
      reqUser: req.user,
      accessContext: { scopeId: req.accessScope }
    });
    const usageVisible = Boolean(panel.showPanel);
    renderContext.reportAiAssist = {
      context,
      catalog: panel.catalog,
      showPanel: Boolean(usageVisible && (context !== 'instance' || canEdit)),
      canRunAny: Boolean(panel.canRunAny),
      canRun: Boolean(panel.canRunAny && (context !== 'instance' || canEdit)),
      matrixAllowed: panel.matrixAllowed,
      matrixBlockedReason: panel.matrixBlockedReason || '',
      canClearTray
    };
  } catch (_) {
    renderContext.reportAiAssist = {
      context,
      catalog: [],
      showPanel: false,
      canRunAny: false,
      canRun: false,
      matrixAllowed: false,
      matrixBlockedReason: '',
      canClearTray
    };
  }
}

async function attachReportAiServicesContext(renderContext, req, template, mergedDataSource) {
  renderContext.reportAiServices = [];
  try {
    if (!(await userCanRunSchoolAiAssist(req))) return;
    const bindings = reportTemplateAiBindingService.listActiveBindings(template || {});
    if (!bindings.length) return;
    const accessContext = { scopeId: req.accessScope };
    const merged = mergedDataSource && typeof mergedDataSource === 'object' ? mergedDataSource : {};
    const runners = [];
    for (const row of bindings) {
      // eslint-disable-next-line no-await-in-loop
      const definition = await schoolAiServiceDefinitionDataService.getByServiceKey(
        row.serviceKey,
        req.user,
        accessContext
      );
      const inputDefaults = reportTemplateAiBindingService.resolveInputsForService(
        row,
        definition,
        merged,
        merged
      );
      // eslint-disable-next-line no-await-in-loop
      const runner = await schoolAiAssistController.prepareServiceRunnerContext(row.serviceKey, req, {
        inputSource: inputDefaults
      });
      if (runner && runner.configured && runner.active !== false) {
        runners.push({
          ...runner,
          label: row.label || runner.label,
          submitLabel: 'Run',
          formId: `reportInstanceAi_${String(row.id || row.serviceKey).replace(/\W/g, '_')}`,
          startCollapsed: true
        });
      }
    }
    renderContext.reportAiServices = runners;
  } catch (_) {
    renderContext.reportAiServices = [];
  }
}

async function getTemplateAiServiceDefinition(req, res) {
  try {
    const serviceKey = String(req.params.serviceKey || '').trim();
    const registry = getAiServiceByKey(serviceKey);
    if (!registry) {
      return res.status(404).json({ status: 'error', message: 'Unknown AI service.' });
    }
    const definition = await schoolAiServiceDefinitionDataService.getByServiceKey(
      serviceKey,
      req.user,
      { scopeId: req.accessScope }
    );
    const {
      sanitizeDefinitionOutputsForClient
    } = require('../../services/school/schoolAiOutputFieldSyncService');
    const outputs = sanitizeDefinitionOutputsForClient(definition);
    return res.json({
      status: 'success',
      serviceKey,
      label: registry.label || serviceKey,
      description: registry.description || '',
      inputs: reportTemplateAiBindingService.sanitizeDefinitionInputsForClient(definition),
      outputs
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message || 'Could not load AI service definition.' });
  }
}

async function showInstanceEditor(req, res) {
  try {
    const renderContext = await buildInstanceEditorRenderContext(req);
    res.render('school/report/instanceEditor', renderContext);
  } catch (error) {
    const status = Number(error?.statusCode) || 500;
    res.status(status).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function showInstanceEditorV2(req, res) {
  try {
    const renderContext = await buildInstanceEditorRenderContext(req);
    res.render('school/report/instanceEditorV2', renderContext);
  } catch (error) {
    const status = Number(error?.statusCode) || 500;
    res.status(status).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function saveInstance(req, res) {
  let guardKey = '';
  try {
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    guardKey = idempotencyGuardService.createGuardKey([
      'report_instance_save',
      activeOrgId,
      String(req.params.id || '').trim(),
      String(req.body?.submitAction || '').trim(),
      req.body || {}
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 120000,
      replayTtlMs: 15000
    });
    if (sendGuardedResponse(res, guardResult, 'Report save is already in progress. Please wait.')) return;

    const instance = await reportIntegrityService.getEditableInstanceOrThrow(req.params.id, req.user);

    const [template, assignment] = await Promise.all([
      schoolDataService.getDataById('reportTemplates', instance.templateId, req.user),
      schoolDataService.getDataById('reportAssignments', instance.assignmentId, req.user)
    ]);
    if (!template) throw new Error('Template not found.');
    const effectiveAssignment = reportViewService.applyAssignmentRow(
      assignment,
      reportViewService.findAssignmentRow(assignment, instance.assignmentRowId || '')
    );

    const saveResult = await reportInstanceSaveService.persistInstanceAnswers({
      instance,
      template,
      assignment: effectiveAssignment,
      body: req.body,
      submitAction: req.body?.submitAction,
      reqUser: req.user
    });
    const validationSummary = saveResult.validationSummary;

    const savedAsSubmitted = String(saveResult?.nextStatus || '').toLowerCase() === 'submitted';
    const payloadOut = {
      status: 'success',
      message: savedAsSubmitted ? 'Report submitted successfully.' : 'Report saved successfully.',
      validation: {
        errorCount: validationSummary.errors.length,
        warningCount: validationSummary.warnings.length
      },
      sharedAnswersSkipped: saveResult.sharedAnswersSkipped === true,
      sharedAnswersSkipReason: saveResult.sharedAnswersSkipReason || ''
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    if (isAjax(req)) return res.json(payloadOut);
    const editorSegment = String(req.body?.editorVariant || '').trim().toLowerCase() === 'v2'
      ? 'edit-v2'
      : 'edit';
    const redirectQs = new URLSearchParams();
    if (savedAsSubmitted) redirectQs.set('submitted', '1');
    else redirectQs.set('saved', '1');
    if (saveResult.sharedAnswersSkipped) redirectQs.set('sharedSkipped', '1');
    const query = redirectQs.toString();
    res.redirect(`/school/reports/instances/${editorSegment}/${instance.id}${query ? `?${query}` : ''}`);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function showReportMatrix(req, res) {
  try {
    const matrix = await reportMatrixService.buildMatrixContext({
      assignmentId: req.params.assignmentId,
      assignmentRowId: req.query.assignmentRowId || req.query.rowId || '',
      teacherId: req.query.teacherId || '',
      reqUser: req.user
    });
    const canExportReportInstance = await reportViewService.canExportReportInstance(req.user);
    const canUnlockReportInstance = await reportViewService.canUnlockReportInstance(req.user);
    const canReopenReportInstanceToDraft = await reportViewService.canReopenReportInstanceToDraft(req.user);
    const canLockReportInstance = await reportViewService.canLockReportInstance(req.user);
    const isMatrixAdminViewer = reportViewService.isSchoolReportAdminViewer(req.user);
    const resolved = await reportIntegrityService.resolveStartInstanceContext({
      assignmentId: req.params.assignmentId,
      assignmentRowId: req.query.assignmentRowId || req.query.rowId || '',
      reqUser: req.user,
      requestedTeacherId: req.query.teacherId || '',
      fallbackTeacherId: req.user?.personId || req.user?.id || '',
      requestedStudentId: ''
    });
    const sharedFromAssignment = reportAssignmentModel.resolveSharedAnswersForRow(
      resolved.assignment,
      resolved.assignment?.assignmentRowId || ''
    );
    const matrixAiSources = reportTemplateAiBindingService.buildMatrixAiAssistDataSources(
      matrix,
      resolved.template || {},
      sharedFromAssignment
    );
    const matrixMerged = matrixAiSources.merged;
    const matrixPrefill = matrixAiSources.prefill;
    const canClearReportAiAssistTray = await schoolAdminAccessService.canClearReportAiAssistTrayAsync(req.user);
    const reportAiAssistRender = {
      context: 'matrix',
      catalog: [],
      showPanel: false,
      canRunAny: false,
      canRun: false,
      matrixAllowed: false,
      matrixBlockedReason: '',
      canClearTray: canClearReportAiAssistTray
    };
    try {
      const panel = await reportAiAssistService.buildReportAiAssistCatalog(resolved.template || {}, {
        context: 'matrix',
        mergedData: matrixMerged,
        prefillSnapshot: matrixPrefill,
        reqUser: req.user,
        accessContext: { scopeId: req.accessScope }
      });
      reportAiAssistRender.catalog = panel.catalog;
      reportAiAssistRender.canRunAny = Boolean(panel.canRunAny);
      reportAiAssistRender.canRun = Boolean(panel.canRunAny);
      reportAiAssistRender.showPanel = Boolean(panel.matrixAllowed && panel.showPanel);
      reportAiAssistRender.matrixAllowed = panel.matrixAllowed;
      reportAiAssistRender.matrixBlockedReason = panel.matrixBlockedReason || '';
    } catch (_) {
      // leave defaults
    }
    const canRemoveReportInstances = await reportViewService.canRemoveReportInstancesFromMatrix(req.user, {
      classId: matrix.classId,
      sessionId: matrix.sessionId
    });
    return res.render('school/report/instanceMatrix', {
      title: `Fill Reports: ${matrix.templateTitle}`,
      matrix,
      canExportReportInstance,
      canUnlockReportInstance,
      canReopenReportInstanceToDraft,
      canLockReportInstance,
      canRemoveReportInstances,
      isMatrixAdminViewer,
      reportAiAssist: reportAiAssistRender,
      includeModal: true,
      user: req.user,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    return res.status(400).render('error', {
      title: 'Unable to Open Report Matrix',
      message: error.message,
      user: req.user
    });
  }
}

async function deleteInstanceFromV2Editor(req, res) {
  try {
    const instance = await reportIntegrityService.assertInstanceDeletable(req.params.id, req.user);
    await reportViewService.assertCanRemoveReportInstancesFromMatrix(req.user, {
      classId: instance.classId,
      sessionId: instance.sessionId
    });

    if (toPublicId(instance.assignmentId)) {
      await reportMatrixService.deleteMatrixReportInstance({
        assignmentId: instance.assignmentId,
        instanceId: instance.id,
        assignmentRowId: instance.assignmentRowId || '',
        studentId: instance.studentId || '',
        sessionDate: instance.sessionDate || '',
        reqUser: req.user,
        req
      });
    } else {
      await schoolDataService.deleteData('reportInstances', instance.id, req.user);
      await classReferenceSyncService.notifyAfterReportDelete({ record: instance, reqUser: req.user });
    }

    const targetCleanup = await reportViewService.removeStudentFromAssignmentTargetAfterInstanceDelete(
      instance.assignmentId,
      instance.assignmentRowId,
      instance.studentId,
      req.user
    );
    const prune = await reportViewService.removeAssignmentTargetRowIfNoInstances(
      instance.assignmentId,
      instance.assignmentRowId,
      req.user
    );

    let message = 'Report instance deleted successfully.';
    if (prune?.removed) {
      message = 'Report instance deleted. The assignment row was removed because no instances remain on it.';
    } else if (targetCleanup?.removedStudentFromTarget) {
      message = 'Report instance deleted. The student was removed from the report assignment.';
    }

    return res.json({
      status: 'success',
      removedAssignmentRow: Boolean(prune?.removed),
      removedStudentFromTarget: Boolean(targetCleanup?.removedStudentFromTarget),
      message
    });
  } catch (error) {
    return schoolDeletionGuardService.handleDeleteError(req, res, error);
  }
}

async function dismissReportInstanceSlot(req, res) {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const assignmentId = toPublicId(body.assignmentId);
    const assignmentRowId = String(body.assignmentRowId || body.rowId || '').trim();
    const studentId = toPublicId(body.studentId);
    const teacherId = toPublicId(body.teacherId);
    const sessionDate = String(body.sessionDate || '').trim();
    if (!assignmentId) throw new Error('Report assignment is required.');

    const baseAssignment = await reportIntegrityService.assertAssignmentAccessible(assignmentId, req.user);
    const targetRow = reportAssignmentModel.findEffectiveTargetRow(baseAssignment, assignmentRowId);
    if (!targetRow) throw new Error('Report assignment target row not found.');
    const assignment = reportAssignmentModel.applyTargetRowToAssignment(baseAssignment, targetRow);
    const effectiveRowId = String(assignmentRowId || assignment.assignmentRowId || targetRow.rowId || '').trim();

    await reportViewService.assertCanRemoveReportInstancesFromMatrix(req.user, {
      classId: assignment.classId,
      sessionId: assignment.sessionId
    });

    const instances = await schoolDataService.fetchData(
      'reportInstances',
      { page: 1, limit: 10000, assignmentId__eq: assignmentId },
      req.user
    );
    const reportRosterService = require('../../services/school/reportRosterService');
    const students = await schoolDataService.fetchAllData('students', {}, req.user);
    const studentTokens = studentId
      ? reportRosterService.expandStudentIdentityTokens(studentId, students)
      : [];

    const matchingInstance = (Array.isArray(instances) ? instances : []).find((row) => {
      if (!idsEqual(row?.assignmentId, assignmentId)) return false;
      if (teacherId && !idsEqual(row?.teacherId, teacherId)) return false;
      if (effectiveRowId) {
        const instRowId = String(row?.assignmentRowId || '').trim();
        if (instRowId && instRowId !== effectiveRowId && !idsEqual(instRowId, effectiveRowId)) return false;
      }
      if (studentId && studentTokens.length) {
        const instStudentId = toPublicId(row?.studentId);
        return studentTokens.some((token) => idsEqual(instStudentId, token));
      }
      const targetKey = String(row?.targetKey || 'class').trim() || 'class';
      return targetKey === 'class';
    });

    let hadConcreteInstance = false;
    if (matchingInstance) {
      hadConcreteInstance = true;
      await reportMatrixService.deleteMatrixReportInstance({
        assignmentId,
        instanceId: matchingInstance.id,
        assignmentRowId: effectiveRowId,
        studentId: matchingInstance.studentId || studentId,
        sessionDate: sessionDate || matchingInstance.sessionDate || assignment.sessionDate || '',
        reqUser: req.user,
        req
      });
    } else if (studentId) {
      const classId = toPublicId(assignment.classId);
      const sessionId = String(assignment.sessionId || '').trim();
      if (classId && sessionId) {
        const sessionDeliveryEscalatedAccessService = require('../../services/school/sessionDeliveryEscalatedAccessService');
        const schoolRecordAccessService = require('../../services/school/schoolRecordAccessService');
        const ctx = await sessionDeliveryEscalatedAccessService.loadSessionManageContext(req, {
          classId,
          sessionId,
          sessionDate: sessionDate || assignment.sessionDate
        });
        const { session } = sessionDeliveryEscalatedAccessService.findSessionInList(
          ctx.sessions,
          sessionId,
          sessionDate || assignment.sessionDate
        );
        if (session) {
          schoolRecordAccessService.assertSessionAccessible({
            classRow: ctx.classData,
            session,
            access: schoolRecordAccessService.resolveAccessFromRequest(req),
            context: 'manageSession'
          });
          await sessionReportAssignmentService.removeStudentFromSessionReportAssignment({
            assignmentId,
            assignmentRowId: effectiveRowId,
            studentId,
            classData: ctx.classData,
            session,
            sessions: ctx.sessions,
            sessionRoster: Array.isArray(session?.roster) ? session.roster.map((row) => ({ ...row })) : [],
            reqUser: req.user,
            relaxAssignmentCheck: true
          });
        }
      }
    }

    const targetCleanup = await reportViewService.removeStudentFromAssignmentTargetAfterInstanceDelete(
      assignmentId,
      effectiveRowId,
      studentId,
      req.user
    );
    const prune = await reportViewService.removeAssignmentTargetRowIfNoInstances(
      assignmentId,
      effectiveRowId,
      req.user
    );

    let message = hadConcreteInstance
      ? 'Report instance deleted successfully.'
      : 'Pending report slot removed from this assignment.';
    if (prune?.removed) {
      message = 'Report removed. The assignment row was removed because no instances remain on it.';
    } else if (targetCleanup?.removedStudentFromTarget) {
      message = hadConcreteInstance
        ? 'Report instance deleted. The student was removed from the report assignment.'
        : 'Pending report slot removed. The student was removed from the report assignment.';
    }

    return res.json({
      status: 'success',
      removedAssignmentRow: Boolean(prune?.removed),
      removedStudentFromTarget: Boolean(targetCleanup?.removedStudentFromTarget),
      message
    });
  } catch (error) {
    return schoolDeletionGuardService.handleDeleteError(req, res, error);
  }
}

async function deleteReportMatrixInstance(req, res) {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = await reportMatrixService.deleteMatrixReportInstance({
      assignmentId: req.params.assignmentId,
      instanceId: req.params.instanceId,
      assignmentRowId: body.assignmentRowId || '',
      studentId: body.studentId || '',
      sessionDate: body.sessionDate || '',
      reqUser: req.user,
      req
    });
    const assignmentId = toPublicId(req.params.assignmentId);
    const assignmentRowId = String(body.assignmentRowId || result?.assignmentRowId || '').trim();
    const studentId = toPublicId(body.studentId || result?.studentId || '');
    const targetCleanup = await reportViewService.removeStudentFromAssignmentTargetAfterInstanceDelete(
      assignmentId,
      assignmentRowId,
      studentId,
      req.user
    );
    const prune = await reportViewService.removeAssignmentTargetRowIfNoInstances(
      assignmentId,
      assignmentRowId,
      req.user
    );
    let message = 'Report instance removed successfully.';
    if (prune?.removed) {
      message = 'Report instance deleted. The assignment row was removed because no instances remain on it.';
    } else if (targetCleanup?.removedStudentFromTarget) {
      message = 'Report instance deleted. The student was removed from the report assignment.';
    }
    return res.json({
      status: 'success',
      message,
      removedAssignmentRow: Boolean(prune?.removed),
      removedStudentFromTarget: Boolean(targetCleanup?.removedStudentFromTarget),
      actionStateId: req.actionStateId || ''
    });
  } catch (error) {
    return schoolDeletionGuardService.handleDeleteError(req, res, error);
  }
}

async function getReportMatrixData(req, res) {
  try {
    const matrix = await reportMatrixService.buildMatrixContext({
      assignmentId: req.params.assignmentId,
      assignmentRowId: req.query.assignmentRowId || req.query.rowId || '',
      teacherId: req.query.teacherId || '',
      reqUser: req.user,
      windowParams: matrixWindowService.parseMatrixWindowQuery(req.query)
    });
    return res.json({ status: 'success', ...matrix });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function saveReportMatrixRow(req, res) {
  let guardKey = '';
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    guardKey = idempotencyGuardService.createGuardKey([
      'report_matrix_row_save',
      activeOrgId,
      String(req.params.assignmentId || '').trim(),
      String(body.assignmentRowId || '').trim(),
      String(body.teacherId || '').trim(),
      String(body.studentId || '').trim(),
      String(body.submitAction || 'save').trim(),
      body.answers || {},
      body.sharedAnswers || {}
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 120000,
      replayTtlMs: 15000
    });
    if (sendGuardedResponse(res, guardResult, 'This report row save is already in progress. Please wait.')) return;

    const result = await reportMatrixService.saveMatrixRow({
      assignmentId: req.params.assignmentId,
      assignmentRowId: body.assignmentRowId || '',
      teacherId: body.teacherId || '',
      studentId: body.studentId || '',
      submitAction: body.submitAction || 'save',
      answers: body.answers && typeof body.answers === 'object' ? body.answers : {},
      sharedAnswers: body.sharedAnswers && typeof body.sharedAnswers === 'object' ? body.sharedAnswers : {},
      reqUser: req.user
    });
    const payloadOut = {
      status: 'success',
      message: result.status === 'submitted' ? 'Report submitted successfully.' : 'Report draft saved successfully.',
      instanceId: result.instanceId,
      reportStatus: result.status,
      validation: result.validation,
      matrix: result.matrix
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({
      status: 'error',
      message: error.message,
      validation: error.validationSummary || null
    });
  }
}

async function saveReportMatrixRows(req, res) {
  let guardKey = '';
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    guardKey = idempotencyGuardService.createGuardKey([
      'report_matrix_bulk_save',
      activeOrgId,
      String(req.params.assignmentId || '').trim(),
      String(body.assignmentRowId || '').trim(),
      String(body.teacherId || '').trim(),
      String(body.submitAction || 'save').trim(),
      Array.isArray(body.rows) ? body.rows : [],
      body.sharedAnswers || {}
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 120000,
      replayTtlMs: 15000
    });
    if (sendGuardedResponse(res, guardResult, 'This report bulk save is already in progress. Please wait.')) return;

    const requestedAction = String(body.submitAction || 'save').trim().toLowerCase();
    const matrixAction = requestedAction === 'submit' ? 'submit' : (requestedAction === 'lock' ? 'lock' : 'save');
    if (matrixAction === 'lock') {
      const canLock = await reportViewService.canLockReportInstance(req.user);
      if (!canLock) {
        return res.status(403).json({
          status: 'error',
          message: 'Only administrators can lock report instances.'
        });
      }
    }
    const operation = matrixAction === 'lock'
      ? reportMatrixService.lockMatrixRows({
          assignmentId: req.params.assignmentId,
          assignmentRowId: body.assignmentRowId || '',
          teacherId: body.teacherId || '',
          rows: Array.isArray(body.rows) ? body.rows : [],
          reqUser: req.user
        })
      : reportMatrixService.saveMatrixRows({
          assignmentId: req.params.assignmentId,
          assignmentRowId: body.assignmentRowId || '',
          teacherId: body.teacherId || '',
          rows: Array.isArray(body.rows) ? body.rows : [],
          submitAction: matrixAction,
          sharedAnswers: body.sharedAnswers && typeof body.sharedAnswers === 'object' ? body.sharedAnswers : {},
          reqUser: req.user
        });
    const result = await operation;
    const summary = result.summary || { total: 0, succeeded: 0, failed: 0, skipped: 0 };
    const actionLabel = matrixAction === 'submit' ? 'submitted' : (matrixAction === 'lock' ? 'locked' : 'saved');
    const payloadOut = {
      status: summary.failed > 0 || summary.skipped > 0 ? 'partial' : 'success',
      message: String(summary.succeeded) + ' report(s) ' + actionLabel + '.\n'
        + String(summary.skipped) + ' row(s) skipped.\n'
        + String(summary.failed) + ' row(s) failed.',
      summary,
      results: result.results,
      matrix: result.matrix
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({
      status: 'error',
      message: error.message,
      validation: error.validationSummary || null
    });
  }
}

async function previewInstancePrefillRefresh(req, res) {
  try {
    const instance = await reportIntegrityService.getAccessibleInstanceOrThrow(req.params.id, req.user);
    const [template, assignment] = await Promise.all([
      schoolDataService.getDataById('reportTemplates', instance.templateId, req.user),
      schoolDataService.getDataById('reportAssignments', instance.assignmentId, req.user)
    ]);
    if (!template) throw new Error('Template not found.');

    if (String(instance.status || '').toLowerCase() === 'locked') {
      return res.status(400).json({
        status: 'error',
        message: 'Locked report instances cannot refresh prefill values.'
      });
    }

    const statusLower = String(instance.status || '').toLowerCase();
    if (statusLower === 'submitted') {
      const isAdminEditor = await reportViewService.isReportInstanceAdminEditor(req.user);
      if (!isAdminEditor) {
        return res.status(403).json({
          status: 'error',
          message: 'Only an administrator can preview prefill updates on a submitted report.'
        });
      }
    }

    const effectiveAssignment = reportViewService.applyAssignmentRow(
      assignment,
      reportViewService.findAssignmentRow(assignment, instance.assignmentRowId || '')
    );
    const preview = await reportPrefillRefreshPreviewService.buildPrefillRefreshPreview({
      instance,
      template,
      assignment: effectiveAssignment,
      reqUser: req.user
    });
    return res.json({
      status: 'success',
      message: preview.changes.length
        ? `${preview.changes.length} prefill key update${preview.changes.length === 1 ? '' : 's'} found.`
        : 'No prefill value changes were found.',
      changes: preview.changes,
      changedCount: preview.changes.length
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function applyInstancePrefillRefresh(req, res) {
  try {
    const instance = await reportIntegrityService.getEditableInstanceOrThrow(req.params.id, req.user);
    const statusLower = String(instance.status || '').toLowerCase();
    if (statusLower === 'submitted') {
      const isAdminEditor = await reportViewService.isReportInstanceAdminEditor(req.user);
      if (!isAdminEditor) {
        return res.status(403).json({
          status: 'error',
          message: 'Only an administrator can apply prefill updates on a submitted report.'
        });
      }
    }
    const [template, assignment] = await Promise.all([
      schoolDataService.getDataById('reportTemplates', instance.templateId, req.user),
      schoolDataService.getDataById('reportAssignments', instance.assignmentId, req.user)
    ]);
    if (!template) throw new Error('Template not found.');
    const effectiveAssignment = reportViewService.applyAssignmentRow(
      assignment,
      reportViewService.findAssignmentRow(assignment, instance.assignmentRowId || '')
    );

    const rawSelected = Array.isArray(req.body?.selectedKeys)
      ? req.body.selectedKeys
      : String(req.body?.selectedKeys || '').split(',');
    const normalizedSelected = rawSelected
      .map((key) => reportService.normalizePrefillKey(key))
      .filter(Boolean);
    if (!normalizedSelected.length) {
      throw new Error('Select at least one prefill key to replace.');
    }
    const expandedSelected = new Set(expandKeysForApply(effectiveAssignment?.reportScope, normalizedSelected));

    const preview = await reportPrefillRefreshPreviewService.buildPrefillRefreshPreview({
      instance,
      template,
      assignment: effectiveAssignment,
      reqUser: req.user
    });
    const selectedChanges = preview.changes.filter((change) => {
      const primary = reportService.normalizePrefillKey(change?.prefillKey || '');
      if (expandedSelected.has(primary)) return true;
      return (Array.isArray(change?.mirrorKeys) ? change.mirrorKeys : [])
        .map((key) => reportService.normalizePrefillKey(key))
        .some((key) => expandedSelected.has(key));
    });
    if (!selectedChanges.length) {
      throw new Error('The selected prefill keys no longer have changes to apply.');
    }

    const nextPrefill = {
      ...((instance.prefillSnapshot && typeof instance.prefillSnapshot === 'object') ? instance.prefillSnapshot : {})
    };
    const nextAnswers = {
      ...((instance.answers && typeof instance.answers === 'object') ? instance.answers : {})
    };
    const nextDerivedOverrides = {
      ...((instance.derivedOverrides && typeof instance.derivedOverrides === 'object') ? instance.derivedOverrides : {})
    };
    selectedChanges.forEach((change) => {
      if (!change?.expressionDriven) {
        const raw = change.newRawValue;
        nextPrefill[change.prefillKey] = raw;
        (Array.isArray(change.mirrorKeys) ? change.mirrorKeys : []).forEach((mirrorKey) => {
          const normalized = reportService.normalizePrefillKey(mirrorKey);
          if (normalized) nextPrefill[normalized] = raw;
        });
      }
      (change.fields || []).forEach((fieldChange) => {
        if (!fieldChange?.fieldId) return;
        nextAnswers[fieldChange.fieldId] = fieldChange.newValue;
        nextDerivedOverrides[fieldChange.fieldId] = false;
      });
    });

    const mergedAfterPrefillRefresh = reportService.mergeTemplateData(
      template,
      {
        ...(instance || {}),
        prefillSnapshot: nextPrefill,
        answers: nextAnswers
      },
      effectiveAssignment
    );
    const recomputedAfterPrefillRefresh = reportService.recomputeCalculatedAnswers({
      template,
      mergedAnswers: mergedAfterPrefillRefresh,
      prefill: nextPrefill
    });
    const scopeCtx = reportService.resolveSnapshotScopeContext(template);
    const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
    fields.forEach((field) => {
      const type = String(field?.type || '').trim().toLowerCase();
      if (!field?.id || type === 'section' || type === 'subheader' || type === 'row_break') return;
      if (scopeCtx.active
        && !reportService.fieldIsInSnapshotScope(field, scopeCtx.baseLowerSet, scopeCtx.placeholderMap)) {
        return;
      }
      if (reportRuleEngineService.normalizeValueMode(field?.valueMode) !== 'calculated') return;
      nextAnswers[field.id] = recomputedAfterPrefillRefresh.answers[field.id];
    });

    const mergedForRenderCache = reportService.mergeTemplateData(
      template,
      {
        ...(instance || {}),
        prefillSnapshot: nextPrefill,
        answers: nextAnswers,
        derivedOverrides: nextDerivedOverrides
      },
      effectiveAssignment
    );
    const templateVersionForCache = Number(template?.version || instance.templateVersion || 1) || 1;
    const renderCacheUpdatedAt = new Date().toISOString();
    const renderCache = {
      templateId: String(template?.id || instance.templateId || '').trim(),
      templateVersion: templateVersionForCache,
      capturedAt: renderCacheUpdatedAt,
      mergedAnswers: { ...mergedForRenderCache }
    };

    await schoolDataService.updateData('reportInstances', instance.id, {
      prefillSnapshot: nextPrefill,
      answers: nextAnswers,
      derivedOverrides: nextDerivedOverrides,
      renderCache,
      audit: {
        lastUpdateUser: req.user?.id || '',
        lastUpdateDateTime: renderCacheUpdatedAt,
        prefillRefreshedAt: renderCacheUpdatedAt
      }
    }, req.user);

    return res.json({
      status: 'success',
      message: `Applied ${selectedChanges.length} selected prefill update${selectedChanges.length === 1 ? '' : 's'}.`,
      appliedCount: selectedChanges.length
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function lockInstance(req, res) {
  let guardKey = '';
  try {
    const canLock = await reportViewService.canLockReportInstance(req.user);
    if (!canLock) {
      const message = 'Only administrators can lock report instances.';
      if (isAjax(req)) return res.status(403).json({ status: 'error', message });
      return res.status(403).render('error', { title: 'Access Needed', message, user: req.user });
    }

    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    guardKey = idempotencyGuardService.createGuardKey([
      'report_instance_lock',
      activeOrgId,
      String(req.params.id || '').trim()
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 90000,
      replayTtlMs: 10000
    });
    if (sendGuardedResponse(res, guardResult, 'Report lock is already in progress. Please wait.')) return;

    const instance = await reportIntegrityService.getAccessibleInstanceOrThrow(req.params.id, req.user);

    const [template, assignment] = await Promise.all([
      schoolDataService.getDataById('reportTemplates', instance.templateId, req.user),
      schoolDataService.getDataById('reportAssignments', instance.assignmentId, req.user)
    ]);
    if (!template) throw new Error('Template not found for this report instance.');
    const effectiveAssignment = reportViewService.applyAssignmentRow(
      assignment,
      reportViewService.findAssignmentRow(assignment, instance.assignmentRowId || '')
    );
    const lockSnapshot = await reportService.buildLockSnapshot({
      template,
      instance,
      assignment: effectiveAssignment,
      reqUser: req.user
    });

    await schoolDataService.updateData('reportInstances', instance.id, {
      status: 'locked',
      lockSnapshot,
      audit: {
        lastUpdateUser: req.user?.id || '',
        lastUpdateDateTime: new Date().toISOString(),
        lockedAt: instance.audit?.lockedAt || new Date().toISOString()
      }
    }, req.user);

    const payloadOut = { status: 'success', message: 'Report locked successfully.' };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    if (isAjax(req)) return res.json(payloadOut);
    res.redirect(`/school/reports/instances/edit/${instance.id}`);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function unlockInstance(req, res) {
  let guardKey = '';
  try {
    const canUnlock = await reportViewService.canUnlockReportInstance(req.user);
    if (!canUnlock) {
      const message = 'Only a super user can unlock a locked report.';
      if (isAjax(req)) return res.status(403).json({ status: 'error', message });
      return res.status(403).render('error', { title: 'Error', message, user: req.user });
    }

    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    guardKey = idempotencyGuardService.createGuardKey([
      'report_instance_unlock',
      activeOrgId,
      String(req.params.id || '').trim()
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 90000,
      replayTtlMs: 10000
    });
    if (sendGuardedResponse(res, guardResult, 'Report unlock is already in progress. Please wait.')) return;

    const instance = await reportIntegrityService.assertInstanceUnlockable(req.params.id, req.user);
    const nextStatus = reportIntegrityService.resolveInstanceUnlockTargetStatus(instance);
    const now = new Date().toISOString();

    await schoolDataService.updateData('reportInstances', instance.id, {
      status: nextStatus,
      lockSnapshot: null,
      audit: {
        lastUpdateUser: req.user?.id || '',
        lastUpdateDateTime: now,
        unlockedAt: now,
        unlockedBy: toPublicId(req.user?.id || '')
      }
    }, req.user);

    const payloadOut = {
      status: 'success',
      message: `Report unlocked successfully. Status is now ${nextStatus}.`,
      nextStatus
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    if (isAjax(req)) return res.json(payloadOut);
    res.redirect(`/school/reports/instances/edit/${instance.id}`);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function reopenInstance(req, res) {
  let guardKey = '';
  try {
    const canReopen = await reportViewService.canReopenReportInstanceToDraft(req.user);
    if (!canReopen) {
      const message = 'Only an administrator can reopen a submitted report to draft.';
      if (isAjax(req)) return res.status(403).json({ status: 'error', message });
      return res.status(403).render('error', { title: 'Error', message, user: req.user });
    }

    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    guardKey = idempotencyGuardService.createGuardKey([
      'report_instance_reopen',
      activeOrgId,
      String(req.params.id || '').trim()
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 90000,
      replayTtlMs: 10000
    });
    if (sendGuardedResponse(res, guardResult, 'Report reopen is already in progress. Please wait.')) return;

    const instance = await reportIntegrityService.assertInstanceReopenable(req.params.id, req.user);
    const now = new Date().toISOString();

    const [template, assignment, siblingInstances] = await Promise.all([
      schoolDataService.getDataById('reportTemplates', instance.templateId, req.user),
      schoolDataService.getDataById('reportAssignments', instance.assignmentId, req.user),
      reportViewService.loadAssignmentInstancesForSharedGate(instance.assignmentId, req.user, {
        assignmentRowId: instance.assignmentRowId || ''
      })
    ]);
    const effectiveAssignment = reportViewService.applyAssignmentRow(
      assignment,
      reportViewService.findAssignmentRow(assignment, instance.assignmentRowId || '')
    );
    const sharedLockPreview = reportViewService.evaluateSharedFieldsLockAfterReopen({
      assignment: effectiveAssignment || assignment,
      template,
      instances: siblingInstances,
      reopeningInstanceId: instance.id,
      assignmentRowId: instance.assignmentRowId || ''
    });

    await schoolDataService.updateData('reportInstances', instance.id, {
      status: 'draft',
      renderCache: null,
      audit: {
        ...(instance.audit && typeof instance.audit === 'object' ? instance.audit : {}),
        lastUpdateUser: req.user?.id || '',
        lastUpdateDateTime: now,
        reopenedAt: now,
        reopenedBy: toPublicId(req.user?.id || ''),
        prefillPreviewBaselineCache: instance.renderCache && typeof instance.renderCache === 'object'
          ? instance.renderCache
          : (instance.audit?.prefillPreviewBaselineCache || null)
      }
    }, req.user);

    try {
      await sessionConductReportLockService.unlockConductForReopenedReport({
        instance,
        assignment: effectiveAssignment || assignment,
        reqUser: req.user
      });
    } catch (_) {
      // Reopen should succeed even if conduct unlock fails.
    }

    let message = 'Report reopened to draft for the teacher.';
    if (sharedLockPreview.sharedFieldsWillBeLocked) {
      message += ' Shared fields remain read-only until other student reports on this assignment are also draft.';
    }

    const payloadOut = {
      status: 'success',
      message,
      nextStatus: 'draft',
      sharedFieldsWillBeLocked: Boolean(sharedLockPreview.sharedFieldsWillBeLocked),
      sharedFieldsLockReason: sharedLockPreview.sharedFieldsWillBeLocked
        ? (sharedLockPreview.reason || '')
        : '',
      blockingSiblingCount: sharedLockPreview.blockingSiblingCount || 0
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    if (isAjax(req)) return res.json(payloadOut);
    res.redirect(`/school/reports/instances/edit-v2/${instance.id}`);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

async function exportInstance(req, res) {
  try {
    const instance = await reportIntegrityService.getAccessibleInstanceOrThrow(req.params.id, req.user);

    const [template, assignment] = await Promise.all([
      schoolDataService.getDataById('reportTemplates', instance.templateId, req.user),
      schoolDataService.getDataById('reportAssignments', instance.assignmentId, req.user)
    ]);
    if (!template) throw new Error('Template not found.');

    const effectiveAssignment = reportViewService.applyAssignmentRow(
      assignment,
      reportViewService.findAssignmentRow(assignment, instance.assignmentRowId || '')
    );
    const format = String(req.query.format || req.body?.format || 'json').trim().toLowerCase();
    const payload = await reportService.buildReportInstanceExportPayload({
      template,
      instance,
      assignment: effectiveAssignment,
      format,
      reqUser: req.user
    });
    const placeholders = payload.placeholders;
    const collections = payload.collections;
    const mergedAnswers = payload.mergedAnswers;

    if (format === 'docx') {
      if (!reportFunderDocxService.templateHasAnyDocx(template)) {
        throw new Error('This report template has no DOCX file configured. Upload a DOCX template first.');
      }
      const selectedDocxKey = String(
        req.body?.docxKey
        || req.body?.selections?.[0]?.docxKey
        || req.query.docxKey
        || ''
      ).trim();
      const resolved = reportFunderDocxService.resolveDocxTemplateForFunder({
        template,
        funderKey: selectedDocxKey || 'default'
      });
      if (!resolved.docxTemplate) {
        throw new Error('This report template has no DOCX file configured. Upload a DOCX template first.');
      }
      const rendered = await reportDocxRenderService.renderReportInstanceDocx({
        template,
        instance,
        placeholders,
        collections,
        docxTemplateOverride: resolved.docxTemplate
      });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${rendered.fileName}"`);
      return res.send(rendered.buffer);
    }

    if (format === 'pdf') {
      if (!reportFunderPdfService.templateHasAnyPdf(template)) {
        throw new Error('This report template has no PDF file configured. Upload a PDF template first.');
      }
      const selectedPdfKey = String(
        req.body?.pdfKey
        || req.body?.selections?.[0]?.pdfKey
        || req.query.pdfKey
        || ''
      ).trim();
      const resolved = reportFunderPdfService.resolvePdfTemplateForFunder({
        template,
        funderKey: selectedPdfKey || 'default'
      });
      if (!resolved.pdfTemplate) {
        throw new Error('This report template has no PDF file configured. Upload a PDF template first.');
      }
      const rendered = await reportPdfRenderService.renderReportInstancePdf({
        template,
        instance,
        placeholders,
        mergedAnswers,
        pdfTemplateOverride: resolved.pdfTemplate
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${rendered.fileName}"`);
      return res.send(rendered.buffer);
    }

    if (String(req.query.download || '') === '1') {
      const fileName = `report-${instance.id}-payload.json`;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      return res.send(JSON.stringify(payload, null, 2));
    }

    res.json({ status: 'success', payload });
  } catch (error) {
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    res.status(400).render('error', { title: 'DOCX Export Error', message: error.message, user: req.user });
  }
}

async function previewInstanceDocxExport(req, res) {
  try {
    const instance = await reportIntegrityService.getAccessibleInstanceOrThrow(req.params.id, req.user);
    const [template, assignment] = await Promise.all([
      schoolDataService.getDataById('reportTemplates', instance.templateId, req.user),
      schoolDataService.getDataById('reportAssignments', instance.assignmentId, req.user)
    ]);
    if (!template) throw new Error('Template not found.');
    const effectiveAssignment = reportViewService.applyAssignmentRow(
      assignment,
      reportViewService.findAssignmentRow(assignment, instance.assignmentRowId || '')
    );
    const studentName = String(
      instance?.prefillSnapshot?.student_full_name
      || instance?.studentName
      || instance?.studentId
      || ''
    ).trim();
    const suggestions = await reportFunderDocxService.buildExportDocxSuggestions({
      template,
      assignment: effectiveAssignment,
      reqUser: req.user,
      students: [{
        studentId: instance.studentId,
        personId: instance.personId || '',
        instanceId: instance.id,
        studentName
      }]
    });
    return res.json({ status: 'success', ...suggestions });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function previewInstancePdfExport(req, res) {
  try {
    const instance = await reportIntegrityService.getAccessibleInstanceOrThrow(req.params.id, req.user);
    const [template, assignment] = await Promise.all([
      schoolDataService.getDataById('reportTemplates', instance.templateId, req.user),
      schoolDataService.getDataById('reportAssignments', instance.assignmentId, req.user)
    ]);
    if (!template) throw new Error('Template not found.');
    const effectiveAssignment = reportViewService.applyAssignmentRow(
      assignment,
      reportViewService.findAssignmentRow(assignment, instance.assignmentRowId || '')
    );
    const studentName = String(
      instance?.prefillSnapshot?.student_full_name
      || instance?.studentName
      || instance?.studentId
      || ''
    ).trim();
    const suggestions = await reportFunderPdfService.buildExportPdfSuggestions({
      template,
      assignment: effectiveAssignment,
      reqUser: req.user,
      students: [{
        studentId: instance.studentId,
        personId: instance.personId || '',
        instanceId: instance.id,
        studentName
      }]
    });
    return res.json({ status: 'success', ...suggestions });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function previewReportMatrixPrefill(req, res) {
  try {
    const preview = await reportMatrixService.buildMatrixPrefillPreview({
      assignmentId: req.params.assignmentId,
      assignmentRowId: req.query.assignmentRowId || req.query.rowId || '',
      teacherId: req.query.teacherId || '',
      studentId: req.query.studentId || '',
      reqUser: req.user
    });
    return res.json(preview);
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function applyReportMatrixPrefill(req, res) {
  let guardKey = '';
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    guardKey = idempotencyGuardService.createGuardKey([
      'report_matrix_prefill_apply',
      activeOrgId,
      req.params.assignmentId,
      body.assignmentRowId || '',
      body.teacherId || '',
      body.updates || []
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 120000,
      replayTtlMs: 15000
    });
    if (sendGuardedResponse(res, guardResult, 'This prefill update is already in progress. Please wait.')) return;
    const result = await reportMatrixService.applyMatrixPrefill({
      assignmentId: req.params.assignmentId,
      assignmentRowId: body.assignmentRowId || '',
      teacherId: body.teacherId || '',
      updates: Array.isArray(body.updates) ? body.updates : [],
      reqUser: req.user
    });
    const payload = {
      status: result.summary.failed ? 'partial' : 'success',
      message: String(result.summary.succeeded) + ' student report(s) updated; ' + String(result.summary.skipped) + ' skipped.',
      summary: result.summary,
      results: result.results,
      matrix: result.matrix
    };
    idempotencyGuardService.completeGuard(guardKey, payload);
    return res.json(payload);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function resetReportMatrixFromLive(req, res) {
  let guardKey = '';
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    guardKey = idempotencyGuardService.createGuardKey([
      'report_matrix_reset_from_live',
      activeOrgId,
      req.params.assignmentId,
      body.assignmentRowId || '',
      body.teacherId || ''
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 120000,
      replayTtlMs: 15000
    });
    if (sendGuardedResponse(res, guardResult, 'A reset from live data is already in progress. Please wait.')) return;
    const result = await reportMatrixService.resetMatrixFromLivePrefill({
      assignmentId: req.params.assignmentId,
      assignmentRowId: body.assignmentRowId || '',
      teacherId: body.teacherId || '',
      reqUser: req.user
    });
    const payload = {
      status: result.summary.failed ? 'partial' : 'success',
      message: String(result.summary.succeeded) + ' student report(s) had private fields reset from live data; '
        + String(result.summary.skipped) + ' skipped. Shared fields were not changed.',
      summary: result.summary,
      results: result.results,
      matrix: result.matrix
    };
    idempotencyGuardService.completeGuard(guardKey, payload);
    return res.json(payload);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function resetInstanceFromLive(req, res) {
  try {
    const result = await reportInstanceLivePrefillResetService.resetInstanceFromLivePrefill({
      instanceId: req.params.id,
      reqUser: req.user
    });
    return res.json(result);
  } catch (error) {
    const status = Number(error?.statusCode) || 400;
    return res.status(status).json({ status: 'error', message: error.message });
  }
}

async function previewReportMatrixDocxExport(req, res) {
  try {
    const payload = await reportMatrixService.buildMatrixExportPayload({
      assignmentId: req.params.assignmentId,
      assignmentRowId: req.query.assignmentRowId || req.query.rowId || req.body?.assignmentRowId || '',
      teacherId: req.query.teacherId || req.body?.teacherId || '',
      reqUser: req.user
    });
    const [template, assignment] = await Promise.all([
      schoolDataService.getDataById('reportTemplates', payload.templateId, req.user),
      schoolDataService.getDataById('reportAssignments', payload.assignmentId, req.user)
    ]);
    if (!template) throw new Error('Template not found.');
    const effectiveAssignment = reportViewService.applyAssignmentRow(
      assignment,
      reportViewService.findAssignmentRow(assignment, payload.assignmentRowId)
    );
    const suggestions = await reportFunderDocxService.buildExportDocxSuggestions({
      template,
      assignment: {
        ...effectiveAssignment,
        reportStartDate: payload.reportStartDate || effectiveAssignment?.reportStartDate,
        reportDueDate: payload.reportDueDate || effectiveAssignment?.reportDueDate,
        classId: payload.classId || effectiveAssignment?.classId
      },
      reqUser: req.user,
      students: (payload.rows || []).map((row) => ({
        studentId: row.studentId,
        personId: row.personId || '',
        instanceId: row.instanceId || '',
        studentName: row.studentName || row.name || row.studentId
      }))
    });
    return res.json({
      status: 'success',
      assignmentId: payload.assignmentId,
      assignmentRowId: payload.assignmentRowId || '',
      teacherId: payload.teacherId || '',
      ...suggestions
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function previewReportMatrixPdfExport(req, res) {
  try {
    const payload = await reportMatrixService.buildMatrixExportPayload({
      assignmentId: req.params.assignmentId,
      assignmentRowId: req.query.assignmentRowId || req.query.rowId || req.body?.assignmentRowId || '',
      teacherId: req.query.teacherId || req.body?.teacherId || '',
      reqUser: req.user
    });
    const [template, assignment] = await Promise.all([
      schoolDataService.getDataById('reportTemplates', payload.templateId, req.user),
      schoolDataService.getDataById('reportAssignments', payload.assignmentId, req.user)
    ]);
    if (!template) throw new Error('Template not found.');
    const effectiveAssignment = reportViewService.applyAssignmentRow(
      assignment,
      reportViewService.findAssignmentRow(assignment, payload.assignmentRowId)
    );
    const suggestions = await reportFunderPdfService.buildExportPdfSuggestions({
      template,
      assignment: {
        ...effectiveAssignment,
        reportStartDate: payload.reportStartDate || effectiveAssignment?.reportStartDate,
        reportDueDate: payload.reportDueDate || effectiveAssignment?.reportDueDate,
        classId: payload.classId || effectiveAssignment?.classId
      },
      reqUser: req.user,
      students: (payload.rows || []).map((row) => ({
        studentId: row.studentId,
        personId: row.personId || '',
        instanceId: row.instanceId || '',
        studentName: row.studentName || row.name || row.studentId
      }))
    });
    return res.json({
      status: 'success',
      assignmentId: payload.assignmentId,
      assignmentRowId: payload.assignmentRowId || '',
      teacherId: payload.teacherId || '',
      ...suggestions
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function exportReportMatrix(req, res) {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const payload = await reportMatrixService.buildMatrixExportPayload({
      assignmentId: req.params.assignmentId,
      assignmentRowId: req.query.assignmentRowId || req.query.rowId || body.assignmentRowId || '',
      teacherId: req.query.teacherId || body.teacherId || '',
      reqUser: req.user
    });
    const format = String(req.query.format || body.format || 'json').trim().toLowerCase();
    if (format !== 'docx' && format !== 'pdf') {
      const output = JSON.stringify({ status: 'success', payload }, null, 2);
      if (String(req.query.download || '') === '1') {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', 'attachment; filename="report-matrix-' + payload.assignmentId + '-payload.json"');
        return res.send(output);
      }
      return res.json({ status: 'success', payload });
    }
    const [template, assignment] = await Promise.all([
      schoolDataService.getDataById('reportTemplates', payload.templateId, req.user),
      schoolDataService.getDataById('reportAssignments', payload.assignmentId, req.user)
    ]);
    if (!template) throw new Error('Template not found.');
    if (format === 'pdf') {
      if (!reportFunderPdfService.templateHasAnyPdf(template)) {
        throw new Error('This report template has no PDF file configured. Upload a PDF template first.');
      }
      const effectiveAssignment = reportViewService.applyAssignmentRow(
        assignment,
        reportViewService.findAssignmentRow(assignment, payload.assignmentRowId)
      );
      const selectionByStudent = new Map(
        (Array.isArray(body.selections) ? body.selections : [])
          .map((row) => [String(row?.studentId || '').trim(), String(row?.pdfKey || '').trim()])
          .filter(([studentId]) => studentId)
      );
      const suggestions = await reportFunderPdfService.buildExportPdfSuggestions({
        template,
        assignment: {
          ...effectiveAssignment,
          reportStartDate: payload.reportStartDate || effectiveAssignment?.reportStartDate,
          reportDueDate: payload.reportDueDate || effectiveAssignment?.reportDueDate,
          classId: payload.classId || effectiveAssignment?.classId
        },
        reqUser: req.user,
        students: (payload.rows || []).map((row) => ({
          studentId: row.studentId,
          personId: row.personId || '',
          instanceId: row.instanceId || '',
          studentName: row.studentName || row.name || row.studentId
        }))
      });
      const suggestedByStudent = new Map(
        suggestions.rows.map((row) => [String(row.studentId), row.suggestedPdfKey])
      );

      const rendered = [];
      for (const row of payload.rows) {
        const instance = {
          id: row.instanceId || ('pending-' + row.studentId),
          assignmentId: payload.assignmentId,
          assignmentRowId: payload.assignmentRowId,
          templateId: payload.templateId,
          teacherId: payload.teacherId,
          studentId: row.studentId,
          status: row.status,
          answers: row.answers,
          prefillSnapshot: row.prefillSnapshot,
          renderCache: row.renderCache || null,
          audit: row.audit || {}
        };
        const pdfKey = selectionByStudent.get(String(row.studentId))
          || suggestedByStudent.get(String(row.studentId))
          || 'default';
        const resolved = reportFunderPdfService.resolvePdfTemplateForFunder({ template, funderKey: pdfKey });
        if (!resolved.pdfTemplate) {
          throw new Error(`No PDF template available for student ${row.studentName || row.studentId}.`);
        }
        const placeholderBundle = reportService.buildPdfPlaceholderPayloadDetailed(template, instance, effectiveAssignment);
        const editorMergeOpts = reportService.templateUsesSnapshotScope(template)
          ? { respectSnapshotKeys: true }
          : {};
        const mergedAnswers = reportService.resolveInstanceMergedAnswersForDisplay({
          template,
          instance,
          assignment: effectiveAssignment,
          options: { scopeOptions: editorMergeOpts },
          lockSnapshot: null
        });
        const file = await reportPdfRenderService.renderReportInstancePdf({
          template,
          instance,
          placeholders: placeholderBundle.placeholders,
          mergedAnswers,
          pdfTemplateOverride: resolved.pdfTemplate
        });
        const safeName = String(row.studentName || row.studentId || file.fileName)
          .trim()
          .replace(/[^A-Za-z0-9_-]+/g, '_')
          .slice(0, 60);
        rendered.push({
          ...file,
          fileName: `${safeName || 'student'}_report.pdf`
        });
      }
      const zipBuffer = await reportPdfRenderService.zipReportInstancePdfFiles(rendered);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="report-matrix-' + payload.assignmentId + '-pdf.zip"');
      return res.send(zipBuffer);
    }

    if (!reportFunderDocxService.templateHasAnyDocx(template)) {
      throw new Error('This report template has no DOCX file configured. Upload a DOCX template first.');
    }
    const effectiveAssignment = reportViewService.applyAssignmentRow(
      assignment,
      reportViewService.findAssignmentRow(assignment, payload.assignmentRowId)
    );
    const mode = String(body.mode || req.query.mode || 'consolidated').trim().toLowerCase() === 'zip'
      ? 'zip'
      : 'consolidated';
    const selectionByStudent = new Map(
      (Array.isArray(body.selections) ? body.selections : [])
        .map((row) => [String(row?.studentId || '').trim(), String(row?.docxKey || '').trim()])
        .filter(([studentId]) => studentId)
    );

    const suggestions = await reportFunderDocxService.buildExportDocxSuggestions({
      template,
      assignment: {
        ...effectiveAssignment,
        reportStartDate: payload.reportStartDate || effectiveAssignment?.reportStartDate,
        reportDueDate: payload.reportDueDate || effectiveAssignment?.reportDueDate,
        classId: payload.classId || effectiveAssignment?.classId
      },
      reqUser: req.user,
      students: (payload.rows || []).map((row) => ({
        studentId: row.studentId,
        personId: row.personId || '',
        instanceId: row.instanceId || '',
        studentName: row.studentName || row.name || row.studentId
      }))
    });
    const suggestedByStudent = new Map(
      suggestions.rows.map((row) => [String(row.studentId), row.suggestedDocxKey])
    );

    const rendered = [];
    for (const row of payload.rows) {
      const instance = {
        id: row.instanceId || ('pending-' + row.studentId),
        assignmentId: payload.assignmentId,
        assignmentRowId: payload.assignmentRowId,
        templateId: payload.templateId,
        teacherId: payload.teacherId,
        studentId: row.studentId,
        status: row.status,
        answers: row.answers,
        prefillSnapshot: row.prefillSnapshot,
        renderCache: row.renderCache || null,
        audit: row.audit || {}
      };
      const docxKey = selectionByStudent.get(String(row.studentId))
        || suggestedByStudent.get(String(row.studentId))
        || 'default';
      const resolved = reportFunderDocxService.resolveDocxTemplateForFunder({ template, funderKey: docxKey });
      if (!resolved.docxTemplate) {
        throw new Error(`No Word template available for student ${row.studentName || row.studentId}.`);
      }
      const placeholderBundle = reportService.buildDocxPlaceholderPayloadDetailed(template, instance, effectiveAssignment);
      const collections = await reportService.buildReportDocxCollections({
        template,
        instance,
        assignment: effectiveAssignment,
        reqUser: req.user
      });
      const file = await reportDocxRenderService.renderReportInstanceDocx({
        template,
        instance,
        placeholders: placeholderBundle.placeholders,
        collections,
        docxTemplateOverride: resolved.docxTemplate
      });
      const safeName = String(row.studentName || row.studentId || file.fileName)
        .trim()
        .replace(/[^A-Za-z0-9_-]+/g, '_')
        .slice(0, 60);
      rendered.push({
        ...file,
        fileName: `${safeName || 'student'}_report.docx`
      });
    }

    if (mode === 'zip') {
      const zipBuffer = await reportDocxRenderService.zipReportInstanceDocxFiles(rendered);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="report-matrix-' + payload.assignmentId + '.zip"');
      return res.send(zipBuffer);
    }

    const buffer = reportDocxRenderService.mergeReportInstanceDocxBuffers(rendered.map((item) => item.buffer));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', 'attachment; filename="report-matrix-' + payload.assignmentId + '.docx"');
    return res.send(buffer);
  } catch (error) {
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    return res.status(400).render('error', { title: 'Report Matrix Export Error', message: error.message, user: req.user });
  }
}

module.exports = {
  showHome,
  listTemplates,
  showTemplateForm,
  showTemplateCopyForm,
  saveTemplate,
  inspectTemplatePdfFields,
  checkTemplateSnapshotCompliance,
  getTemplateAiServiceDefinition,
  reportAiAssistPrepare,
  reportAiAssistRun,
  reportAiAssistHistory,
  deleteTemplate,
  listAssignments,
  showAssignmentForm,
  generateAssignmentTargetRows,
  previewAssignmentTargetRows,
  getAssignmentEligibleStudents,
  consolidateRonReportAssignments,
  getSuggestedReportStartDate,
  showSemiMonthlyAssignmentWizard,
  postSemiMonthlyProgramCount,
  postSemiMonthlyResolveDates,
  postSemiMonthlyPreview,
  postSemiMonthlyAssignmentStatus,
  postSemiMonthlyApply,
  saveAssignment,
  verifyAssignmentRows,
  deleteVerifyAssignmentInstances,
  deleteAssignment,
  getAssignmentDeletePreview,
  listInstances,
  listPersonReports,
  startInstance,
  showInstanceEditor,
  showInstanceEditorV2,
  deleteInstanceFromV2Editor,
  dismissReportInstanceSlot,
  showReportMatrix,
  getReportMatrixData,
  deleteReportMatrixInstance,
  saveReportMatrixRow,
  saveReportMatrixRows,
  previewReportMatrixPrefill,
  applyReportMatrixPrefill,
  resetReportMatrixFromLive,
  previewReportMatrixDocxExport,
  previewReportMatrixPdfExport,
  exportReportMatrix,
  saveInstance,
  previewInstancePrefillRefresh,
  applyInstancePrefillRefresh,
  resetInstanceFromLive,
  lockInstance,
  unlockInstance,
  reopenInstance,
  deleteInstance,
  previewInstanceDocxExport,
  previewInstancePdfExport,
  exportInstance,
  hydrateInitialAnswersFromPrefill
};

