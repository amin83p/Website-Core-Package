'use strict';

const schoolDataService = require('./schoolDataService');
const schoolSemiMonthlyReportService = require('./schoolSemiMonthlyReportService');
const semiMonthlyReportPolicyModel = require('../../models/school/semiMonthlyReportPolicyModel');
const semiMonthlyReportPolicyService = require('./semiMonthlyReportPolicyService');
const reportMatrixService = require('./reportMatrixService');
const reportViewService = require('./reportViewService');
const reportIntegrityService = require('./reportIntegrityService');
const reportService = require('./reportService');
const reportGenerationEngineService = require('./reportGenerationEngineService');
const schoolSemiMonthlyReportReviewService = require('./schoolSemiMonthlyReportReviewService');
const { requireCoreModule } = require('./schoolCoreContracts');
const reportAssignmentSessionUtils = requireCoreModule('MVC/utils/reportAssignmentSessionUtils');
const reportAssignmentModel = require('../../models/school/reportAssignmentModel');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const { findMatchingInstance, isVisualField, isCalculatedField } = reportMatrixService;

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
  const resolvedTeacherId = clean(teacherId)
    || clean(priorTargetRow?.teacherId)
    || toPublicId(assignment?.teacherId);
  if (!assignmentId || !priorRowId || !studentId) return null;

  let instances = cachedInstances;
  if (!instances) {
    instances = await schoolDataService.fetchData('reportInstances', {
      assignmentId__eq: assignmentId,
      page: 1,
      limit: 10000
    }, reqUser);
  }
  return findMatchingInstance(instances, {
    assignmentId,
    assignmentRowId: priorRowId,
    teacherId: resolvedTeacherId,
    studentId: clean(studentId)
  });
}

function applyFieldValuesToDtoList(fields = [], answers = {}) {
  const source = answers && typeof answers === 'object' ? answers : {};
  return (Array.isArray(fields) ? fields : []).map((field) => ({
    ...field,
    value: Object.prototype.hasOwnProperty.call(source, field.id) ? source[field.id] : field.value
  }));
}

function buildReadOnlyFieldList(template = {}, mergedAnswers = {}) {
  const answers = mergedAnswers && typeof mergedAnswers === 'object' ? mergedAnswers : {};
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  return fields
    .filter((field) => field?.id && !isVisualField(field))
    .map((field) => ({
      id: clean(field.id),
      label: clean(field.label || field.id),
      type: clean(field.type || 'text').toLowerCase() || 'text',
      calculated: isCalculatedField(field),
      fullPageWidth: field.fullPageWidth === true || String(field.fullPageWidth || '').toLowerCase() === 'true',
      readOnly: true,
      value: answers[field.id]
    }));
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
      editHref: clean(row.editHref)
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
      const mergedAnswers = reportService.mergeTemplateData(template, instance, effectiveAssignment);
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
        answers: mergedAnswers,
        tableFields: buildReadOnlyFieldList(template, mergedAnswers).map((field) => ({
          ...field,
          readOnly: !canEdit || field.calculated
        })),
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

async function buildPreviousSnapshot({ instanceId, offset = 1, req } = {}) {
  const id = toPublicId(instanceId);
  const index = Math.max(1, Number.parseInt(String(offset || '1'), 10) || 1);
  if (!id) throw new Error('Report instance is required.');

  const instance = await reportIntegrityService.getAccessibleInstanceOrThrow(id, req.user);
  await assertPolicyTemplate(req, instance.templateId);

  const [assignment, template] = await Promise.all([
    schoolDataService.getDataById('reportAssignments', instance.assignmentId, req.user),
    schoolDataService.getDataById('reportTemplates', instance.templateId, req.user)
  ]);
  if (!assignment || !template) throw new Error('Assignment or template not found.');

  const priorRows = listPriorTargetRows(assignment, instance.assignmentRowId);
  const priorTargetRow = priorRows[index - 1];
  if (!priorTargetRow) {
    return {
      found: false,
      offset: index,
      message: index === 1
        ? 'No earlier reporting period exists for this assignment.'
        : 'No additional earlier periods are available.'
    };
  }

  const priorInstance = await findInstanceForStudentPeriod({
    assignment,
    priorTargetRow,
    studentId: instance.studentId,
    teacherId: instance.teacherId,
    reqUser: req.user
  });

  if (!priorInstance) {
    return {
      found: false,
      offset: index,
      periodLabel: formatPeriodLabel(priorTargetRow),
      reportStartDate: normalizeDateOnly(priorTargetRow.reportStartDate),
      reportDueDate: normalizeDateOnly(priorTargetRow.reportDueDate || priorTargetRow.sessionDate),
      message: 'No saved report exists for this student in the earlier period.'
    };
  }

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

  return {
    found: true,
    offset: index,
    instanceId: toPublicId(priorInstance.id),
    status: clean(priorInstance.status || 'draft'),
    periodLabel: formatPeriodLabel(priorTargetRow),
    reportStartDate: normalizeDateOnly(priorTargetRow.reportStartDate),
    reportDueDate: normalizeDateOnly(priorTargetRow.reportDueDate || priorTargetRow.sessionDate),
    readOnlyFields: buildReadOnlyFieldList(template, mergedAnswers)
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
  buildReadOnlyFieldList
};