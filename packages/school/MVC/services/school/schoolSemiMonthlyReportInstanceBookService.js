'use strict';

const schoolDataService = require('./schoolDataService');
const schoolSemiMonthlyReportService = require('./schoolSemiMonthlyReportService');
const semiMonthlyReportPolicyModel = require('../../models/school/semiMonthlyReportPolicyModel');
const semiMonthlyReportPolicyService = require('./semiMonthlyReportPolicyService');
const reportMatrixService = require('./reportMatrixService');
const reportViewService = require('./reportViewService');
const reportIntegrityService = require('./reportIntegrityService');
const reportService = require('./reportService');
const reportRuleEngineService = require('./reportRuleEngineService');
const reportInstanceSaveService = require('./reportInstanceSaveService');
const reportGenerationEngineService = require('./reportGenerationEngineService');
const schoolSemiMonthlyReportReviewService = require('./schoolSemiMonthlyReportReviewService');
const { requireCoreModule } = require('./schoolCoreContracts');
const reportAssignmentSessionUtils = requireCoreModule('MVC/utils/reportAssignmentSessionUtils');
const reportAssignmentModel = require('../../models/school/reportAssignmentModel');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const {
  findMatchingInstance,
  isVisualField,
  isFieldHiddenFromDisplay,
  toFieldDto
} = reportMatrixService;

function normalizeDateOnly(value = '') {
  return schoolSemiMonthlyReportService.normalizeDateOnly(value);
}

function clean(value) {
  return String(value || '').trim();
}

function rowPeriodSortKey(targetRow = {}) {
  return normalizeDateOnly(targetRow.reportDueDate)
    || normalizeDateOnly(targetRow.sessionDate)
    || normalizeDateOnly(targetRow.dueDate)
    || '';
}

function formatPeriodLabel(targetRow = {}) {
  const start = normalizeDateOnly(targetRow.reportStartDate);
  const end = normalizeDateOnly(targetRow.reportDueDate || targetRow.sessionDate || targetRow.dueDate);
  if (start && end) return `${start} → ${end}`;
  return end || start || '';
}

async function loadPolicyForRequest(req) {
  const activeOrgId = String(req.user?.activeOrgId || '').trim();
  return semiMonthlyReportPolicyService.resolvePolicy(activeOrgId
    ? await semiMonthlyReportPolicyModel.getPolicyForOrg(activeOrgId)
    : {});
}

async function assertPolicyTemplate(req, templateId = '') {
  const token = toPublicId(templateId) || clean(templateId);
  if (!token) throw new Error('Report template is required.');
  const policy = await loadPolicyForRequest(req);
  const allowed = (policy.reportTemplateIds || []).some((id) => idsEqual(id, token));
  if (!allowed) {
    throw new Error('This report template is not configured for School Semi-Monthly Report review.');
  }
  return policy;
}

function listPriorTargetRows(assignment = {}, currentRowId = '') {
  const rows = reportAssignmentSessionUtils.getEffectiveTargetRows(assignment)
    .filter((row) => clean(row?.status || 'active').toLowerCase() === 'active')
    .sort((a, b) => rowPeriodSortKey(a).localeCompare(rowPeriodSortKey(b)));
  const currentId = clean(currentRowId);
  const currentIndex = rows.findIndex((row) => clean(row?.rowId) === currentId);
  if (currentIndex <= 0) return [];
  return rows.slice(0, currentIndex).reverse();
}

async function findInstanceForStudentPeriod({
  assignment = {},
  priorTargetRow = {},
  studentId = '',
  teacherId = '',
  reqUser,
  cachedInstances = null
} = {}) {
  const assignmentId = toPublicId(assignment?.id);
  const priorRowId = clean(priorTargetRow?.rowId);
  const teacherIds = [...new Set([
    clean(teacherId), clean(priorTargetRow?.teacherId), toPublicId(assignment?.teacherId)
  ].filter(Boolean))];
  if (!assignmentId || !priorRowId || (!studentId && reportService.isStudentTargetedScope(assignment.reportScope))) return null;

  let instances = cachedInstances;
  if (!instances) {
    instances = await schoolDataService.fetchData('reportInstances', {
      assignmentId__eq: assignmentId,
      page: 1,
      limit: 10000
    }, reqUser);
  }
  const rows = Array.isArray(instances) ? instances : [];
  for (const candidateTeacherId of teacherIds) {
    const instance = studentId
      ? findMatchingInstance(rows, {
          assignmentId,
          assignmentRowId: priorRowId,
          teacherId: candidateTeacherId,
          studentId: clean(studentId)
        })
      : rows.find((row) => idsEqual(row?.assignmentId, assignmentId)
          && clean(row?.assignmentRowId) === priorRowId
          && idsEqual(row?.teacherId, candidateTeacherId)
          && (clean(row?.targetKey) || 'class') === 'class'
          && clean(row?.status).toLowerCase() !== 'archived');
    if (instance) return instance;
  }
  return null;
}

function applyFieldValuesToDtoList(fields = [], answers = {}) {
  const source = answers && typeof answers === 'object' ? answers : {};
  return (Array.isArray(fields) ? fields : []).map((field) => ({
    ...field,
    value: Object.prototype.hasOwnProperty.call(source, field.id) ? source[field.id] : field.value
  }));
}

function buildReadOnlyFieldList(template = {}, displayAnswers = {}, calculationAnswers = displayAnswers) {
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  return fields
    .filter((field) => field?.id && !isVisualField(field) && !isFieldHiddenFromDisplay(field))
    .map((field) => {
      const { id, label, type, value, options, calculated, fullPageWidth } = toFieldDto(field, { value: displayAnswers[field.id] });
      const rawValue = calculationAnswers[field.id];
      return {
        id, label, type, value, options, calculated, fullPageWidth, readOnly: true,
        ...(rawValue !== displayAnswers[field.id] && { rawValue })
      };
    });
}

async function resolveMatrixBookContext({
  assignmentId,
  assignmentRowId = '',
  teacherId = '',
  reqUser
} = {}) {
  return reportMatrixService.buildMatrixContext({
    assignmentId,
    assignmentRowId,
    teacherId,
    reqUser,
    windowParams: { applyWindow: false }
  });
}

async function buildBookIndex({
  assignmentId,
  assignmentRowId = '',
  teacherId = '',
  req
} = {}) {
  const aid = toPublicId(assignmentId);
  if (!aid) throw new Error('Assignment is required.');
  const rowId = clean(assignmentRowId);

  const assignment = await reportIntegrityService.assertAssignmentAccessible(aid, req.user);
  await assertPolicyTemplate(req, assignment.templateId);

  let matrix;
  try {
    matrix = await resolveMatrixBookContext({
      assignmentId: aid,
      assignmentRowId: rowId,
      teacherId: clean(teacherId),
      reqUser: req.user
    });
  } catch (error) {
    const message = String(error?.message || '');
    if (!reportService.isStudentTargetedScope(assignment?.reportScope)) {
      return buildBookIndexFromInstances({
        assignment,
        assignmentRowId: rowId,
        teacherId: clean(teacherId),
        req
      });
    }
    throw error;
  }

  const pages = await Promise.all((matrix.rows || []).map(async (row) => {
    const instanceId = clean(row.instanceId);
    let canEdit = false;
    if (instanceId) {
      const instance = await schoolDataService.getDataById('reportInstances', instanceId, req.user).catch(() => null);
      if (instance) {
        canEdit = await reportViewService.canEditReportInstanceAnswers(instance, req.user);
      }
    } else {
      canEdit = true;
    }
    return {
      instanceId: instanceId || '',
      studentId: clean(row.studentId),
      studentName: clean(row.studentName) || clean(row.studentId),
      status: row.isPending ? 'pending' : clean(row.status || 'draft'),
      isPending: Boolean(row.isPending),
      locked: Boolean(row.locked),
      canEdit,
      editHref: clean(row.editHref),
      ...(!instanceId && {
        answers: row.answers,
        calculationAnswers: row.calculationAnswers,
        calculationPrefill: row.calculationPrefill
      })
    };
  }));

  return {
    assignmentId: matrix.assignmentId,
    assignmentRowId: matrix.assignmentRowId,
    teacherId: matrix.teacherId,
    teacherName: matrix.teacherName,
    templateId: matrix.templateId,
    templateTitle: matrix.templateTitle,
    classId: matrix.classId,
    className: matrix.className,
    reportStartDate: matrix.reportStartDate,
    reportDueDate: matrix.reportDueDate,
    sessionDate: matrix.sessionDate,
    periodLabel: formatPeriodLabel({
      reportStartDate: matrix.reportStartDate,
      reportDueDate: matrix.reportDueDate,
      sessionDate: matrix.sessionDate
    }),
    fillReportsUrl: schoolSemiMonthlyReportReviewService.resolveFillReportsUrl(
      assignment,
      reportAssignmentSessionUtils.getEffectiveTargetRows(assignment).find((row) => clean(row.rowId) === rowId) || { rowId },
      [],
      new Map([[aid, assignment]])
    ),
    sharedFieldsEditable: matrix.sharedFieldsEditable,
    sharedFieldsLockReason: matrix.sharedFieldsLockReason || '',
    sharedFields: matrix.sharedFields || [],
    commonFields: matrix.commonFields || [],
    commonFieldsTrailing: matrix.commonFieldsTrailing || [],
    sharedGroups: matrix.sharedGroups || [],
    tableFields: matrix.tableFields || [],
    snapshotComputationFieldIds: matrix.snapshotComputationFieldIds || [],
    pages,
    progress: matrix.progress || { total: pages.length, submitted: 0, drafts: 0, pending: 0 }
  };
}

async function buildBookIndexFromInstances({
  assignment,
  assignmentRowId = '',
  teacherId = '',
  req
} = {}) {
  const aid = toPublicId(assignment?.id);
  const rowId = clean(assignmentRowId);
  const instances = await schoolDataService.fetchData('reportInstances', {
    assignmentId__eq: aid,
    page: 1,
    limit: 10000
  }, req.user);
  const targetRow = reportAssignmentSessionUtils.getEffectiveTargetRows(assignment)
    .find((row) => clean(row.rowId) === rowId) || { rowId };
  const related = schoolSemiMonthlyReportReviewService.filterRelatedInstanceRows(instances, assignment, targetRow);

  const template = await schoolDataService.getDataById('reportTemplates', assignment.templateId, req.user);
  if (!template) throw new Error('Template not found.');

  const pages = await Promise.all(related.map(async (row) => {
    const instanceId = toPublicId(row?.id);
    const canEdit = instanceId
      ? await reportViewService.canEditReportInstanceAnswers(row, req.user)
      : false;
    const studentId = clean(row?.studentId);
    return {
      instanceId: instanceId || '',
      studentId,
      studentName: studentId || 'Report',
      status: clean(row?.status || 'draft'),
      isPending: !instanceId,
      locked: clean(row?.status).toLowerCase() === 'locked',
      canEdit,
      editHref: instanceId ? `/school/reports/instances/edit-v2/${encodeURIComponent(instanceId)}` : ''
    };
  }));

  return {
    assignmentId: aid,
    assignmentRowId: rowId,
    teacherId: clean(teacherId) || schoolSemiMonthlyReportReviewService.resolveSessionDelivererTeacherId(assignment, targetRow),
    teacherName: '',
    templateId: toPublicId(assignment.templateId),
    templateTitle: semiMonthlyReportPolicyService.formatTemplateLabel(template, assignment.templateId),
    classId: toPublicId(assignment.classId),
    className: '',
    reportStartDate: normalizeDateOnly(targetRow.reportStartDate),
    reportDueDate: normalizeDateOnly(targetRow.reportDueDate || targetRow.sessionDate),
    sessionDate: normalizeDateOnly(targetRow.sessionDate),
    periodLabel: formatPeriodLabel(targetRow),
    fillReportsUrl: schoolSemiMonthlyReportReviewService.resolveFillReportsUrl(
      assignment,
      targetRow,
      related,
      new Map([[aid, assignment]])
    ),
    sharedFieldsEditable: false,
    sharedFieldsLockReason: 'Open Fill Reports for shared fields on this assignment scope.',
    sharedFields: [],
    commonFields: [],
    commonFieldsTrailing: [],
    sharedGroups: [],
    tableFields: [],
    pages,
    progress: { total: pages.length, submitted: 0, drafts: 0, pending: 0 },
    limitedScope: true
  };
}

async function buildBookPage({ instanceId, req } = {}) {
  const id = toPublicId(instanceId);
  if (!id) throw new Error('Report instance is required.');

  const instance = await reportIntegrityService.getAccessibleInstanceOrThrow(id, req.user);
  await assertPolicyTemplate(req, instance.templateId);

  const [assignment, template] = await Promise.all([
    schoolDataService.getDataById('reportAssignments', instance.assignmentId, req.user),
    schoolDataService.getDataById('reportTemplates', instance.templateId, req.user)
  ]);
  if (!assignment || !template) throw new Error('Assignment or template not found.');

  const assignmentRowId = clean(instance.assignmentRowId);
  const teacherId = clean(instance.teacherId);

  let matrix;
  let row;
  try {
    matrix = await resolveMatrixBookContext({
      assignmentId: assignment.id,
      assignmentRowId,
      teacherId,
      reqUser: req.user
    });
    row = (matrix.rows || []).find((entry) => idsEqual(entry.instanceId, id))
      || (matrix.rows || []).find((entry) => idsEqual(entry.studentId, instance.studentId));
  } catch (error) {
    if (!reportService.isStudentTargetedScope(assignment?.reportScope)) {
      const effectiveAssignment = reportViewService.applyAssignmentRow(
        assignment,
        reportViewService.findAssignmentRow(assignment, assignmentRowId)
      );
      const prefill = instance.prefillSnapshot || {};
      const mergedState = reportService.resolveInstanceMergedStateForUI({ template, instance, assignment: effectiveAssignment });
      const prepared = reportRuleEngineService.prepareReportAnswersForUI({ template, prefill, ...mergedState });
      const canEdit = await reportViewService.canEditReportInstanceAnswers(instance, req.user);
      return {
        instanceId: id,
        studentId: clean(instance.studentId),
        studentName: clean(instance.studentId) || 'Report',
        status: clean(instance.status || 'draft'),
        isPending: false,
        locked: clean(instance.status).toLowerCase() === 'locked',
        canEdit,
        editHref: `/school/reports/instances/edit-v2/${encodeURIComponent(id)}`,
        answers: prepared.displayAnswers,
        calculationAnswers: prepared.calculationAnswers,
        calculationPrefill: reportMatrixService.buildCalculationPrefill(template, prefill),
        snapshotComputationFieldIds: reportService.resolveSnapshotComputationFieldIds(template),
        tableFields: (template.schema?.fields || []).filter((field) => field?.id && !isVisualField(field) && !isFieldHiddenFromDisplay(field))
          .map((field) => toFieldDto(field, { value: prepared.displayAnswers[field.id] })),
        sharedFields: [],
        commonFields: [],
        commonFieldsTrailing: [],
        sharedGroups: [],
        assignmentId: toPublicId(assignment.id),
        assignmentRowId,
        teacherId,
        templateTitle: semiMonthlyReportPolicyService.formatTemplateLabel(template, template.id),
        limitedScope: true
      };
    }
    throw error;
  }

  if (!row) throw new Error('This instance is not part of the selected assignment row.');

  const canEdit = row.instanceId
    ? await reportViewService.canEditReportInstanceAnswers(instance, req.user)
  : true;

  const answers = row.answers && typeof row.answers === 'object' ? row.answers : {};
  const tableFields = applyFieldValuesToDtoList(matrix.tableFields, answers);

  return {
    instanceId: clean(row.instanceId) || id,
    studentId: clean(row.studentId),
    studentName: clean(row.studentName),
    status: row.isPending ? 'pending' : clean(row.status || 'draft'),
    isPending: Boolean(row.isPending),
    locked: Boolean(row.locked),
    canEdit: row.isPending ? true : canEdit,
    editHref: clean(row.editHref) || `/school/reports/instances/edit-v2/${encodeURIComponent(id)}`,
    answers,
    calculationAnswers: row.calculationAnswers || {},
    calculationPrefill: row.calculationPrefill || {},
    snapshotComputationFieldIds: matrix.snapshotComputationFieldIds || [],
    tableFields,
    sharedFields: matrix.sharedFields || [],
    commonFields: matrix.commonFields || [],
    commonFieldsTrailing: matrix.commonFieldsTrailing || [],
    sharedGroups: matrix.sharedGroups || [],
    sharedFieldsEditable: matrix.sharedFieldsEditable,
    sharedFieldsLockReason: matrix.sharedFieldsLockReason || '',
    assignmentId: matrix.assignmentId,
    assignmentRowId: matrix.assignmentRowId,
    teacherId: matrix.teacherId,
    templateTitle: matrix.templateTitle,
    className: matrix.className,
    periodLabel: formatPeriodLabel({
      reportStartDate: matrix.reportStartDate,
      reportDueDate: matrix.reportDueDate,
      sessionDate: matrix.sessionDate
    })
  };
}

async function buildPreviousSnapshot({ instanceId, assignmentId, assignmentRowId, teacherId, studentId, offset = 1, req } = {}) {
  const id = toPublicId(instanceId);
  const index = Math.max(1, Number.parseInt(String(offset || '1'), 10) || 1);
  let assignment;
  let template;
  if (id) {
    const instance = await reportIntegrityService.getAccessibleInstanceOrThrow(id, req.user);
    await assertPolicyTemplate(req, instance.templateId);
    [assignment, template] = await Promise.all([
      schoolDataService.getDataById('reportAssignments', instance.assignmentId, req.user),
      schoolDataService.getDataById('reportTemplates', instance.templateId, req.user)
    ]);
    ({ assignmentRowId, teacherId, studentId } = instance);
  } else {
    const resolved = await reportIntegrityService.resolveStartInstanceContext({
      assignmentId,
      assignmentRowId,
      requestedTeacherId: teacherId,
      fallbackTeacherId: req.user?.personId || '',
      requestedStudentId: studentId,
      reqUser: req.user
    });
    const allowedStudentId = resolved.targetStudentIds.find((targetId) => idsEqual(targetId, studentId));
    if (!allowedStudentId || !reportService.isStudentTargetedScope(resolved.assignment?.reportScope)) {
      throw new Error('The student is not part of the selected assignment row.');
    }
    assignment = resolved.assignment;
    template = resolved.template;
    await assertPolicyTemplate(req, template.id);
    assignmentRowId = resolved.assignment.assignmentRowId || resolved.assignmentRow?.rowId;
    teacherId = resolved.teacherId;
    studentId = allowedStudentId;
  }
  if (!assignment || !template) throw new Error('Assignment or template not found.');

  const priorRows = listPriorTargetRows(assignment, assignmentRowId);
  const priorTargetRow = priorRows[index - 1];
  if (!priorTargetRow) {
    return {
      found: false,
      hasPeriod: false,
      offset: index,
      message: index === 1
        ? 'No earlier reporting period exists for this assignment.'
        : 'No additional earlier periods are available.'
    };
  }

  const matchingInstance = await findInstanceForStudentPeriod({
    assignment,
    priorTargetRow,
    studentId,
    teacherId,
    reqUser: req.user
  });

  if (!matchingInstance) {
    return {
      found: false,
      hasPeriod: true,
      offset: index,
      periodLabel: formatPeriodLabel(priorTargetRow),
      reportStartDate: normalizeDateOnly(priorTargetRow.reportStartDate),
      reportDueDate: normalizeDateOnly(priorTargetRow.reportDueDate || priorTargetRow.sessionDate),
      message: 'No saved report exists for this student in the earlier period.'
    };
  }

  const priorInstance = await reportIntegrityService.getAccessibleInstanceOrThrow(matchingInstance.id, req.user);
  const effectiveAssignment = reportAssignmentModel.applyTargetRowToAssignment(assignment, priorTargetRow);
  const payload = await reportGenerationEngineService.buildStudentPayload({
    template,
    assignment: effectiveAssignment,
    instance: priorInstance,
    reqUser: req.user,
    options: { format: 'json' }
  });
  const mergedAnswers = payload?.mergedAnswers && typeof payload.mergedAnswers === 'object'
    ? payload.mergedAnswers
    : reportService.mergeTemplateData(template, priorInstance, effectiveAssignment);
  const prepared = reportRuleEngineService.prepareReportAnswersForUI({
    template,
    mergedAnswers,
    prefill: payload?.prefillSnapshot || priorInstance.prefillSnapshot || {},
    skipRecalculation: true
  });

  return {
    found: true,
    hasPeriod: true,
    offset: index,
    instanceId: toPublicId(priorInstance.id),
    status: clean(priorInstance.status || 'draft'),
    periodLabel: formatPeriodLabel(priorTargetRow),
    reportStartDate: normalizeDateOnly(priorTargetRow.reportStartDate),
    reportDueDate: normalizeDateOnly(priorTargetRow.reportDueDate || priorTargetRow.sessionDate),
    readOnlyFields: buildReadOnlyFieldList(template, prepared.displayAnswers, prepared.calculationAnswers)
  };
}

async function saveReviewInstanceBookPage({ req, body = {} } = {}) {
  const limitedScope = body.limitedScope === true
    || String(body.limitedScope || '').trim().toLowerCase() === 'true';
  const instanceId = toPublicId(body.instanceId);
  const submitAction = clean(body.submitAction) || 'save';
  const answers = body.answers && typeof body.answers === 'object' ? body.answers : {};
  const sharedAnswers = body.sharedAnswers && typeof body.sharedAnswers === 'object' ? body.sharedAnswers : {};

  if (limitedScope && instanceId) {
    const instance = await reportIntegrityService.getEditableInstanceOrThrow(instanceId, req.user);
    await assertPolicyTemplate(req, instance.templateId);
    const [template, assignment] = await Promise.all([
      schoolDataService.getDataById('reportTemplates', instance.templateId, req.user),
      schoolDataService.getDataById('reportAssignments', instance.assignmentId, req.user)
    ]);
    if (!template) throw new Error('Template not found.');
    const effectiveAssignment = reportViewService.applyAssignmentRow(
      assignment,
      reportViewService.findAssignmentRow(assignment, instance.assignmentRowId || '')
    );
    const saveBody = { submitAction };
    Object.entries({ ...answers, ...sharedAnswers }).forEach(([id, value]) => {
      saveBody[`field__${id}`] = value;
    });
    const saveResult = await reportInstanceSaveService.persistInstanceAnswers({
      instance,
      template,
      assignment: effectiveAssignment,
      body: saveBody,
      submitAction,
      reqUser: req.user
    });
    const validationSummary = saveResult.validationSummary || { errors: [], warnings: [] };
    const savedAsSubmitted = String(saveResult?.nextStatus || '').toLowerCase() === 'submitted';
    return {
      instanceId: instance.id,
      reportStatus: saveResult.nextStatus,
      message: savedAsSubmitted ? 'Report submitted successfully.' : 'Report saved successfully.',
      validation: {
        errorCount: validationSummary.errors?.length || 0,
        warningCount: validationSummary.warnings?.length || 0
      }
    };
  }

  const assignmentId = toPublicId(body.assignmentId);
  if (!assignmentId) throw new Error('Assignment is required.');
  const assignment = await schoolDataService.getDataById('reportAssignments', assignmentId, req.user);
  if (!assignment) throw new Error('Assignment not found.');
  await assertPolicyTemplate(req, assignment.templateId);

  const result = await reportMatrixService.saveMatrixRow({
    assignmentId,
    assignmentRowId: body.assignmentRowId || '',
    teacherId: body.teacherId || '',
    studentId: body.studentId || '',
    submitAction,
    answers,
    sharedAnswers,
    reqUser: req.user
  });
  return {
    instanceId: result.instanceId,
    reportStatus: result.status,
    message: result.status === 'submitted' ? 'Report submitted successfully.' : 'Report draft saved successfully.',
    validation: result.validation || null
  };
}

module.exports = {
  normalizeDateOnly,
  rowPeriodSortKey,
  formatPeriodLabel,
  assertPolicyTemplate,
  listPriorTargetRows,
  findInstanceForStudentPeriod,
  buildBookIndex,
  buildBookPage,
  buildPreviousSnapshot,
  buildReadOnlyFieldList,
  saveReviewInstanceBookPage
};
