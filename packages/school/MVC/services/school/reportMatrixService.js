const schoolDataService = require('./schoolDataService');
const reportService = require('./reportService');
const reportIntegrityService = require('./reportIntegrityService');
const reportInstanceSaveService = require('./reportInstanceSaveService');
const sessionConductService = require('./sessionConductService');
const reportViewService = require('./reportViewService');
const reportGenerationEngineService = require('./reportGenerationEngineService');
const reportRuleEngineService = require('./reportRuleEngineService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { getPrefillValue } = require('./reportPrefillKeyUtils');
const matrixWindowService = require('./matrixWindowService');
const reportAssignmentModel = require('../../models/school/reportAssignmentModel');
const classAttendanceRosterOrderService = require('./classAttendanceRosterOrderService');
const reportInstanceLivePrefillResetService = require('./reportInstanceLivePrefillResetService');
const reportPrefillRefreshPreviewService = require('./reportPrefillRefreshPreviewService');
const sessionReportAssignmentService = require('./sessionReportAssignmentService');
const sessionDeliveryEscalatedAccessService = require('./sessionDeliveryEscalatedAccessService');
const schoolRecordAccessService = require('./schoolRecordAccessService');

const VISUAL_TYPES = new Set(['section', 'subheader', 'row_break']);
const STUDENT_NAME_KEYS = new Set([
  'student_name',
  'student_full_name',
  'student_preferred_name'
]);
const COMMON_CONTEXT_PREFILL_KEYS = new Set(
  (reportService.getPrefillCatalog()?.common || [])
    .map((entry) => clean(entry?.key).toLowerCase())
    .filter(Boolean)
);

function clean(value) {
  return String(value || '').trim();
}

function isVisualField(field = {}) {
  return VISUAL_TYPES.has(clean(field?.type).toLowerCase());
}

function isFieldHiddenFromDisplay(field = {}) {
  if (!field || isVisualField(field)) return false;
  return field.hiddenFromDisplay === true || String(field.hiddenFromDisplay || '').trim().toLowerCase() === 'true';
}

function isCalculatedField(field = {}) {
  return clean(field?.valueMode || 'manual').toLowerCase() === 'calculated';
}

function isReadOnlyField(field = {}) {
  return field?.readOnly === true || isCalculatedField(field);
}

function isStudentNameField(field = {}) {
  const prefillKey = clean(field?.prefillKey).toLowerCase();
  const fieldId = clean(field?.id).toLowerCase();
  return STUDENT_NAME_KEYS.has(prefillKey) || STUDENT_NAME_KEYS.has(fieldId);
}

function isOverallAttendanceDayField(field = {}) {
  const fieldId = clean(field?.id).toLowerCase();
  const prefillKey = clean(field?.prefillKey).toLowerCase();
  return /^attendance_(day|presence|note)_\d{2}$/.test(fieldId)
    || /^attendance_(day|presence|note)_\d{2}$/.test(prefillKey);
}

const PER_STUDENT_SESSION_RATING_FIELD_IDS = new Set([
  'classeffort',
  'class_participation',
  'respects_the_teachers',
  'treats_other_students',
  'respectsteachers',
  'respectsstudents'
]);

function isPerStudentSessionRatingField(field = {}) {
  const prefillKey = clean(field?.prefillKey).toLowerCase();
  if (prefillKey.startsWith('student_session_rating_span_')) return true;
  const fieldId = clean(field?.id).toLowerCase();
  return PER_STUDENT_SESSION_RATING_FIELD_IDS.has(fieldId);
}

function fieldPrefillTokens(field = {}) {
  const tokens = new Set(
    [clean(field.prefillKey).toLowerCase(), clean(field.id).toLowerCase()].filter(Boolean)
  );
  const expression = String(field?.calculationRule?.expression || '');
  const refPattern = /\bprefill\.([A-Za-z_][A-Za-z0-9_]*)/g;
  let match = refPattern.exec(expression);
  while (match) {
    tokens.add(String(match[1] || '').toLowerCase());
    match = refPattern.exec(expression);
  }
  return [...tokens];
}

function resolveCommonCalculatedFieldValue(field, rows = [], template) {
  const fieldId = clean(field.id);
  if (!fieldId || !Array.isArray(rows) || !rows.length || !template) return null;
  const row = rows.find((item) => item?.calculationPrefill || item?.calculationAnswers || item?.answers) || rows[0];
  const merged = row?.calculationAnswers && typeof row.calculationAnswers === 'object'
    ? { ...row.calculationAnswers }
    : (row?.answers && typeof row.answers === 'object' ? { ...row.answers } : {});
  const prefill = row?.calculationPrefill && typeof row.calculationPrefill === 'object'
    ? row.calculationPrefill
    : {};
  const prepared = reportRuleEngineService.prepareReportAnswersForUI({
    template,
    mergedAnswers: merged,
    prefill,
    skipRecalculation: false
  });
  const value = prepared.displayAnswers?.[fieldId];
  if (value === undefined || value === null || value === '') return null;
  return value;
}

function isCommonContextPrefillField(field = {}) {
  if (
    !isReadOnlyField(field)
    || isCalculatedField(field)
    || isStudentNameField(field)
    || isOverallAttendanceDayField(field)
  ) return false;
  return fieldPrefillTokens(field).some((token) => COMMON_CONTEXT_PREFILL_KEYS.has(token));
}

function fieldHasCalculationExpression(field = {}) {
  const rule = field?.calculationRule || {};
  if (rule.enabled === false) return false;
  return Boolean(String(rule.expression || '').trim());
}

function resolveCommonFieldValue(field, rows = [], sharedAnswers = {}, contextHints = {}, template = null) {
  const fieldId = clean(field.id);
  if (template && isCalculatedField(field) && fieldHasCalculationExpression(field)) {
    let computed = null;
    try {
      computed = resolveCommonCalculatedFieldValue(field, rows, template);
    } catch (_) {
      computed = null;
    }
    if (computed !== null) return computed;
  }
  if (Object.prototype.hasOwnProperty.call(sharedAnswers, fieldId)) {
    return sharedAnswers[fieldId];
  }
  for (const row of rows) {
    const value = row?.answers?.[fieldId];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  const contextMap = {
    class_name: contextHints.className,
    teacher_name: contextHints.teacherName,
    report_date: contextHints.reportDate,
    report_period_start_date: contextHints.reportStartDate,
    report_period_due_date: contextHints.reportDueDate,
    session_date: contextHints.sessionDate
  };
  for (const token of fieldPrefillTokens(field)) {
    if (Object.prototype.hasOwnProperty.call(contextMap, token) && contextMap[token]) {
      return contextMap[token];
    }
  }
  return rows[0]?.answers?.[fieldId] ?? '';
}

function stableValueToken(value) {
  if (value === undefined) return '__undefined__';
  try {
    return JSON.stringify(value);
  } catch (_) {
    return String(value);
  }
}

function valuesAreIdentical(values = []) {
  if (!values.length) return false;
  const first = stableValueToken(values[0]);
  return values.every((value) => stableValueToken(value) === first);
}

function buildFieldHelpText(field = {}) {
  const parts = [];
  const helpText = clean(field?.helpText);
  const placeholder = clean(field?.placeholder);
  if (helpText) parts.push(helpText);
  if (placeholder && placeholder !== helpText) parts.push(`Expected: ${placeholder}`);
  (Array.isArray(field?.validationRules) ? field.validationRules : [])
    .filter((rule) => rule?.enabled !== false && clean(rule?.message))
    .forEach((rule) => parts.push(clean(rule.message)));
  return [...new Set(parts)].join(' ');
}

function coerceMatrixFieldValue(field, value) {
  if (clean(field?.type).toLowerCase() !== 'date') return value;
  const coerced = reportGenerationEngineService.coerceDateFieldValue(value);
  return coerced || value;
}

function toFieldDto(field = {}, extra = {}) {
  const patchedExtra = { ...extra };
  if (Object.prototype.hasOwnProperty.call(patchedExtra, 'value')) {
    patchedExtra.value = coerceMatrixFieldValue(field, patchedExtra.value);
  }
  return {
    id: clean(field.id),
    label: clean(field.label || field.id || 'Field'),
    type: clean(field.type || 'text').toLowerCase() || 'text',
    required: field.required === true,
    readOnly: isReadOnlyField(field),
    calculated: isCalculatedField(field),
    valueMode: isCalculatedField(field) ? 'calculated' : 'manual',
    calculationRule: field?.calculationRule && typeof field.calculationRule === 'object'
      ? {
          enabled: field.calculationRule.enabled === true || String(field.calculationRule.enabled || '').toLowerCase() === 'true',
          expression: clean(field.calculationRule.expression),
          onError: clean(field.calculationRule.onError || 'keep_last').toLowerCase() === 'empty' ? 'empty' : 'keep_last'
        }
      : { enabled: false, expression: '', onError: 'keep_last' },
    calculationDependencies: Array.isArray(field?.calculationDependencies)
      ? field.calculationDependencies.map(clean).filter(Boolean)
      : [],
    sharedAcrossStudents: field.sharedAcrossStudents === true,
    fullPageWidth: field.fullPageWidth === true || String(field.fullPageWidth || '').toLowerCase() === 'true',
    prefillKey: clean(field.prefillKey),
    placeholder: clean(field.placeholder),
    helpText: buildFieldHelpText(field),
    options: Array.isArray(field.options)
      ? field.options.map((option) => ({
          value: String(option?.value ?? ''),
          label: clean(option?.label || option?.value)
        }))
      : [],
    conversionRule: field?.conversionRule && typeof field.conversionRule === 'object'
      ? {
          enabled: field.conversionRule.enabled === true || String(field.conversionRule.enabled || '').toLowerCase() === 'true',
          expression: clean(field.conversionRule.expression),
          onError: clean(field.conversionRule.onError || 'use_raw').toLowerCase() === 'empty' ? 'empty' : 'use_raw',
          applyOnReadOnlyDisplay: field.conversionRule.applyOnReadOnlyDisplay === true
            || String(field.conversionRule.applyOnReadOnlyDisplay || '').toLowerCase() === 'true'
        }
      : { enabled: false, expression: '', onError: 'use_raw', applyOnReadOnlyDisplay: false },
    ...patchedExtra
  };
}

function buildCalculationPrefill(template, prefill = {}) {
  const source = prefill && typeof prefill === 'object' ? prefill : {};
  const keys = new Set();
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  const scopeCtx = reportService.resolveSnapshotScopeContext(template);
  fields.forEach((field) => {
    if (scopeCtx.active
      && !reportService.fieldIsInSnapshotScope(field, scopeCtx.baseLowerSet, scopeCtx.placeholderMap)) {
      return;
    }
    const expressions = [];
    if (isCalculatedField(field)) expressions.push(clean(field?.calculationRule?.expression));
    if (reportRuleEngineService.shouldApplyReadOnlyDisplayConversion(field)) expressions.push(clean(field.conversionRule.expression));
    for (const expression of expressions) {
      for (const match of expression.matchAll(/\bprefill\.([A-Za-z_][A-Za-z0-9_]*)\b/g)) keys.add(match[1]);
    }
  });
  const out = {};
  keys.forEach((key) => {
    if (Object.prototype.hasOwnProperty.call(source, key)) out[key] = source[key];
  });
  return out;
}

function buildFieldSectionMap(template) {
  const sectionMap = new Map();
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  let current = { id: 'shared-default', label: 'Shared fields' };
  fields.forEach((field, index) => {
    const type = clean(field?.type).toLowerCase();
    if (type === 'section') {
      current = {
        id: clean(field.id) || `section-${index + 1}`,
        label: clean(field.label) || 'Shared fields'
      };
      return;
    }
    if (type === 'subheader') {
      const subheaderId = clean(field.id) || `subheader-${index + 1}`;
      current = {
        id: `${current.id}--${subheaderId}`,
        label: [current.label, clean(field.label)].filter(Boolean).join(' / ') || 'Shared fields'
      };
      return;
    }
    if (field?.id && !isVisualField(field)) sectionMap.set(clean(field.id), current);
  });
  return sectionMap;
}

/** Fill Reports shared accordion: one group per template section (subheaders stay in the same section). */
function buildMatrixSharedSectionMap(template) {
  const sectionMap = new Map();
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  let current = { id: 'shared-default', label: 'Shared fields' };
  fields.forEach((field, index) => {
    const type = clean(field?.type).toLowerCase();
    if (type === 'section') {
      current = {
        id: clean(field.id) || `section-${index + 1}`,
        label: clean(field.label) || 'Shared fields'
      };
      return;
    }
    if (field?.id && !isVisualField(field)) sectionMap.set(clean(field.id), { ...current });
  });
  return sectionMap;
}

function findMatchingInstance(instances = [], { assignmentId, assignmentRowId, teacherId, studentId } = {}) {
  const targetKey = `student:${clean(studentId)}`;
  return (Array.isArray(instances) ? instances : []).find((row) => (
    idsEqual(row?.assignmentId, assignmentId)
    && clean(row?.assignmentRowId) === clean(assignmentRowId)
    && idsEqual(row?.teacherId, teacherId)
    && clean(row?.targetKey) === targetKey
    && clean(row?.status).toLowerCase() !== 'archived'
  )) || null;
}

async function resolveMatrixBase({ assignmentId, assignmentRowId = '', teacherId = '', studentId = '', reqUser } = {}) {
  const resolved = await reportIntegrityService.resolveStartInstanceContext({
    assignmentId,
    assignmentRowId,
    reqUser,
    requestedTeacherId: teacherId,
    fallbackTeacherId: reqUser?.personId || '',
    requestedStudentId: studentId
  });
  if (!reportService.isStudentTargetedScope(resolved.assignment?.reportScope)) {
    throw new Error('The report matrix is available only for student-targeted assignments.');
  }
  return resolved;
}

async function buildStudentMatrixRow({
  assignment,
  template,
  teacherId,
  studentId,
  instance,
  reqUser,
  treatSubmittedAsLocked = false,
  freshMerge = false
} = {}) {
  let effectiveInstance = instance;
  const editorMergeOptions = reportService.templateUsesSnapshotScope(template)
    ? { respectSnapshotKeys: true }
    : {};
  if (!effectiveInstance) {
    const prefillSnapshot = await reportService.buildPrefillSnapshot({
      assignment,
      teacherId,
      studentId,
      reqUser,
      requiredKeys: reportService.resolveTemplateFillKeys(template)
    });
    effectiveInstance = {
      assignmentId: assignment.id,
      assignmentRowId: assignment.assignmentRowId || '',
      classId: assignment.classId,
      sessionId: assignment.sessionId,
      sessionDate: assignment.sessionDate,
      templateId: assignment.templateId,
      teacherId,
      studentId,
      targetKey: `student:${studentId}`,
      status: 'pending',
      answers: {},
      prefillSnapshot
    };
  } else {
    const lockSnapshotForUi = reportService.resolveExportLockSnapshot(instance);
    const instLocked = Boolean(
      lockSnapshotForUi?.mergedAnswers && typeof lockSnapshotForUi.mergedAnswers === 'object'
    );
    const freezeOnOpen = reportService.shouldFreezeReportInstanceOnOpen(template, instance);
    const partialLiveRefresh = freezeOnOpen && reportService.instanceHasLiveOnOpenKeys(template);
    if (!instLocked && (!freezeOnOpen || partialLiveRefresh)) {
      const freshPrefill = await reportService.buildPrefillSnapshot({
        assignment,
        teacherId,
        studentId,
        reqUser,
        requiredKeys: reportService.resolveTemplateFillKeys(template)
      });
      const canEditAnswers = await reportViewService.canEditReportInstanceAnswers(instance, reqUser);
      if (canEditAnswers) {
        effectiveInstance = { ...instance, prefillSnapshot: freshPrefill };
      }
    }
  }
  const lockSnapshotForMerge = instance ? reportService.resolveExportLockSnapshot(instance) : null;
  const instLockedForMerge = Boolean(
    lockSnapshotForMerge?.mergedAnswers && typeof lockSnapshotForMerge.mergedAnswers === 'object'
  );
  const useRenderCache = !freshMerge && !instLockedForMerge && Boolean(
    instance
      && reportService.shouldFreezeReportInstanceOnOpen(template, effectiveInstance)
      && reportService.isInstanceRenderCacheValid(template, effectiveInstance)
  );
  let skipRecalculation = useRenderCache;
  let mergedAnswers;
  if (instLockedForMerge) {
    const uiState = reportService.resolveInstanceMergedStateForUI({
      template,
      instance: effectiveInstance,
      assignment,
      options: { scopeOptions: editorMergeOptions }
    });
    mergedAnswers = uiState.mergedAnswers;
    skipRecalculation = true;
  } else if (useRenderCache) {
    const blended = reportService.mergeMergedAnswersWithRenderCache({
      template,
      instance: effectiveInstance,
      assignment,
      cachedMerged: effectiveInstance.renderCache.mergedAnswers,
      options: { scopeOptions: editorMergeOptions }
    });
    mergedAnswers = blended.mergedAnswers;
    skipRecalculation = blended.skipRecalculation;
  } else {
    mergedAnswers = reportService.mergeTemplateData(template, effectiveInstance, assignment, editorMergeOptions);
  }
  const prefill = effectiveInstance.prefillSnapshot || {};
  const prepared = reportRuleEngineService.prepareReportAnswersForUI({
    template,
    mergedAnswers,
    prefill,
    skipRecalculation
  });
  const renderedAnswersRaw = prepared.calculationAnswers;
  const renderedAnswers = prepared.displayAnswers;
  const studentName = clean(
    renderedAnswers.student_full_name
    || prefill.student_full_name
    || prefill.student_preferred_name
    || prefill.student_name
    || studentId
  );
  const status = instance ? clean(instance.status || 'draft').toLowerCase() : 'pending';
  const instanceId = toPublicId(instance?.id);

  return {
    studentId: clean(studentId),
    studentName,
    instanceId: instanceId || '',
    isPending: !instanceId,
    status,
    locked: status === 'locked' || (status === 'submitted' && treatSubmittedAsLocked),
    answers: renderedAnswers,
    calculationAnswers: renderedAnswersRaw,
    calculationPrefill: buildCalculationPrefill(template, prefill),
    prefillSnapshot: prefill,
    editHref: instanceId ? `/school/reports/instances/edit-v2/${encodeURIComponent(instanceId)}` : ''
  };
}

function classifyMatrixFields(template, rows, assignment, contextHints = {}) {
  const fields = (Array.isArray(template?.schema?.fields) ? template.schema.fields : [])
    .filter((field) => field?.id && !isVisualField(field) && !isFieldHiddenFromDisplay(field));
  const sectionMap = buildMatrixSharedSectionMap(template);
  const dtoExtras = (field) => {
    const section = sectionMap.get(clean(field.id)) || { id: 'shared-default', label: 'Shared fields' };
    return { sectionId: section.id, sectionLabel: section.label };
  };
  const studentNameFields = fields.filter(isStudentNameField);
  const sharedFields = fields.filter((field) => (
    field.sharedAcrossStudents === true
    && !isReadOnlyField(field)
    && !isCalculatedField(field)
  ));
  const sharedReadOnlyFields = fields.filter((field) => (
    field.sharedAcrossStudents === true
    && isReadOnlyField(field)
    && !isCalculatedField(field)
  ));
  const sharedCommonCalculatedFields = fields.filter((field) => (
    field.sharedAcrossStudents === true
    && isCalculatedField(field)
    && fieldPrefillTokens(field).some((token) => COMMON_CONTEXT_PREFILL_KEYS.has(token))
  ));
  const fieldIndexById = new Map(fields.map((field, index) => [clean(field.id), index]));
  const commonFieldIdSet = new Set();
  const markCommonField = (field) => {
    commonFieldIdSet.add(clean(field.id));
  };
  sharedReadOnlyFields.forEach(markCommonField);
  sharedCommonCalculatedFields.forEach(markCommonField);
  const consumed = new Set([
    ...studentNameFields,
    ...sharedFields,
    ...sharedReadOnlyFields,
    ...sharedCommonCalculatedFields
  ].map((field) => clean(field.id)));

  fields.forEach((field) => {
    if (
      consumed.has(clean(field.id))
      || !isReadOnlyField(field)
      || isCalculatedField(field)
      || isOverallAttendanceDayField(field)
      || isPerStudentSessionRatingField(field)
    ) return;
    if (isCommonContextPrefillField(field)) {
      markCommonField(field);
      consumed.add(clean(field.id));
      return;
    }
    const values = rows.map((row) => row.answers?.[field.id]);
    if (valuesAreIdentical(values)) {
      markCommonField(field);
      consumed.add(clean(field.id));
    }
  });

  const commonReadOnlyFields = fields.filter((field) => commonFieldIdSet.has(clean(field.id)));
  let lastSharedEditableIndex = -1;
  sharedFields.forEach((field) => {
    const index = fieldIndexById.get(clean(field.id));
    if (typeof index === 'number' && index > lastSharedEditableIndex) lastSharedEditableIndex = index;
  });
  const commonFieldsLeading = [];
  const commonFieldsTrailing = [];
  commonReadOnlyFields.forEach((field) => {
    const index = fieldIndexById.get(clean(field.id));
    if (lastSharedEditableIndex >= 0 && typeof index === 'number' && index > lastSharedEditableIndex) {
      commonFieldsTrailing.push(field);
    } else {
      commonFieldsLeading.push(field);
    }
  });

  const sharedAnswers = reportAssignmentModel.resolveSharedAnswersForRow(
    assignment,
    contextHints?.assignmentRowId || assignment?.assignmentRowId || assignment?.rowId || ''
  );
  const sharedFieldDtos = sharedFields.map((field) => {
    const hasSavedValue = Object.prototype.hasOwnProperty.call(sharedAnswers, field.id);
    const rowValues = rows.map((row) => row.answers?.[field.id]);
    const identicalInitialValues = valuesAreIdentical(rowValues);
    return toFieldDto(field, {
      ...dtoExtras(field),
      value: hasSavedValue ? sharedAnswers[field.id] : (identicalInitialValues ? rowValues[0] : ''),
      hasConflictingInitialValues: !hasSavedValue && !identicalInitialValues
    });
  });

  const toCommonFieldDto = (field) => toFieldDto(field, {
    ...dtoExtras(field),
    value: resolveCommonFieldValue(field, rows, sharedAnswers, contextHints, template)
  });
  const commonFieldDtos = commonFieldsLeading.map(toCommonFieldDto);
  const commonFieldsTrailingDtos = commonFieldsTrailing.map(toCommonFieldDto);
  const tableFields = fields
    .filter((field) => !consumed.has(clean(field.id)))
    .map((field) => toFieldDto(field, dtoExtras(field)));

  const fieldDtosById = new Map([
    ...sharedFieldDtos,
    ...commonFieldsTrailingDtos.map((field) => ({ ...field, renderInSharedSection: true }))
  ].map((field) => [field.id, field]));
  const sharedGroups = [];
  const groupsById = new Map();
  fields.forEach((field) => {
    const dto = fieldDtosById.get(clean(field.id));
    if (!dto) return;
    const groupId = dto.sectionId || 'shared-default';
    let group = groupsById.get(groupId);
    if (!group) {
      group = { id: groupId, label: dto.sectionLabel || 'Shared fields', fields: [] };
      groupsById.set(groupId, group);
      sharedGroups.push(group);
    }
    group.fields.push(dto);
  });

  return {
    sharedFields: sharedFieldDtos,
    commonFields: commonFieldDtos,
    commonFieldsTrailing: commonFieldsTrailingDtos,
    sharedGroups,
    tableFields,
    studentNameFieldIds: studentNameFields.map((field) => clean(field.id))
  };
}

function buildProgress(rows = []) {
  const total = rows.length;
  const submitted = rows.filter((row) => row.status === 'submitted' || row.status === 'locked').length;
  const drafts = rows.filter((row) => row.status === 'draft').length;
  return {
    total,
    submitted,
    drafts,
    pending: Math.max(0, total - submitted - drafts)
  };
}

async function loadStudentIdToPersonIdMap(studentIds = [], reqUser = null) {
  const ids = [...new Set((Array.isArray(studentIds) ? studentIds : []).map((id) => clean(id)).filter(Boolean))];
  if (!ids.length || !reqUser) return new Map();
  const studentRows = await schoolDataService.fetchData('students', {
    id__in: ids,
    page: 1,
    limit: Math.max(ids.length, 1)
  }, reqUser);
  return new Map(
    (Array.isArray(studentRows) ? studentRows : [])
      .map((row) => [clean(row?.id), toPublicId(row?.personId)])
      .filter(([studentId, personId]) => Boolean(studentId && personId))
  );
}

function applyRosterNicknamesToReportMatrixRows(rows = [], rosterNicknames = {}, studentIdToPersonId = new Map()) {
  const nicknameMap = classAttendanceRosterOrderService.normalizeAttendanceRosterNicknames(rosterNicknames);
  if (!Object.keys(nicknameMap).length) return;
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const personId = studentIdToPersonId.get(clean(row?.studentId)) || clean(row?.studentId);
    const nickname = String(nicknameMap[personId] || '').trim();
    if (!nickname) return;
    const legalName = clean(row?.studentName);
    row.studentName = classAttendanceRosterOrderService.formatRosterNameWithNickname({ legalName, nickname });
  });
}

async function buildMatrixContext({
  assignmentId,
  assignmentRowId = '',
  teacherId = '',
  reqUser,
  windowParams = null,
  freshMerge = false
} = {}) {
  const resolved = await resolveMatrixBase({ assignmentId, assignmentRowId, teacherId, reqUser });
  const { assignment, assignmentRow, template, classData, teacherId: resolvedTeacherId, targetStudentIds } = resolved;
  await sessionConductService.assertAssignmentSessionConductReadyOrThrow({
    assignment,
    reqUser,
    schoolDataService
  });
  const isAdminEditor = await reportViewService.isReportInstanceAdminEditor(reqUser);
  const treatSubmittedAsLocked = !isAdminEditor;
  const instances = await schoolDataService.fetchData('reportInstances', {
    assignmentId__eq: assignment.id,
    page: 1,
    limit: 10000
  }, reqUser);
  const assignmentRowKey = assignment.assignmentRowId || assignmentRow?.rowId || '';
  const attendanceRosterPersonOrder = classAttendanceRosterOrderService.normalizeAttendanceRosterPersonOrder(
    classData?.attendanceRosterPersonOrder
  );
  const sortedStudentIds = [...targetStudentIds]
    .map((studentId) => clean(studentId))
    .filter(Boolean);
  const studentIdToPersonId = await loadStudentIdToPersonIdMap(sortedStudentIds, reqUser);
  const resolveMatrixRowPersonId = (studentId) => {
    const token = clean(studentId);
    return studentIdToPersonId.get(token) || token;
  };
  if (attendanceRosterPersonOrder.length) {
    const orderMap = classAttendanceRosterOrderService.buildAttendancePersonOrderMap(attendanceRosterPersonOrder);
    sortedStudentIds.sort((left, right) => classAttendanceRosterOrderService.compareByAttendancePersonOrder(
      { studentId: left, studentName: left },
      { studentId: right, studentName: right },
      orderMap,
      {
        resolvePersonId: (row) => resolveMatrixRowPersonId(row?.studentId),
        nameKey: 'studentName'
      }
    ));
  } else {
    sortedStudentIds.sort((left, right) => left.localeCompare(right));
  }

  const allRows = await Promise.all(sortedStudentIds.map((studentId) => buildStudentMatrixRow({
    assignment,
    template,
    teacherId: resolvedTeacherId,
    studentId,
    instance: findMatchingInstance(instances, {
      assignmentId: assignment.id,
      assignmentRowId: assignmentRowKey,
      teacherId: resolvedTeacherId,
      studentId
    }),
    reqUser,
    treatSubmittedAsLocked,
    freshMerge
  })));
  applyRosterNicknamesToReportMatrixRows(allRows, classData?.attendanceRosterNicknames, studentIdToPersonId);
  if (attendanceRosterPersonOrder.length) {
    const orderMap = classAttendanceRosterOrderService.buildAttendancePersonOrderMap(attendanceRosterPersonOrder);
    allRows.sort((a, b) => {
      const primary = classAttendanceRosterOrderService.compareByAttendancePersonOrder(
        a,
        b,
        orderMap,
        {
          resolvePersonId: (row) => resolveMatrixRowPersonId(row?.studentId),
          nameKey: 'studentName'
        }
      );
      if (primary) return primary;
      return a.studentId.localeCompare(b.studentId);
    });
  } else {
    allRows.sort((a, b) => a.studentName.localeCompare(b.studentName) || a.studentId.localeCompare(b.studentId));
  }

  const teacherName = clean(
    allRows[0]?.answers?.teacher_name
    || allRows[0]?.answers?.instructor_name
    || allRows.find((row) => row.answers?.teacher_name)?.answers?.teacher_name
    || resolvedTeacherId
  );
  const className = clean(classData?.title || assignment.classId);
  const reportStartDate = clean(assignment.reportStartDate);
  const reportDueDate = clean(assignment.reportDueDate || assignment.dueDate || assignment.sessionDate);
  const sessionDate = clean(assignment.sessionDate || assignment.reportDueDate);
  const fieldGroups = classifyMatrixFields(template, allRows, assignment, {
    className,
    teacherName,
    reportDate: clean(allRows[0]?.answers?.report_date),
    reportStartDate,
    reportDueDate,
    sessionDate,
    assignmentRowId: assignmentRowKey
  });
  const progress = buildProgress(allRows);
  const parsedWindow = windowParams || matrixWindowService.parseMatrixWindowQuery({});
  const rows = allRows;
  const sharedFieldsGate = reportViewService.evaluateSharedFieldsEditability({
    assignment,
    template,
    instances,
    currentInstanceId: '',
    assignmentRowId: assignmentRowKey,
    allowAdminOverride: isAdminEditor
  });

  const context = {
    assignmentId: toPublicId(assignment.id),
    assignmentRowId: clean(assignment.assignmentRowId || assignmentRow?.rowId),
    templateId: toPublicId(template.id),
    templateTitle: clean(template.title || template.name || 'Report'),
    classId: toPublicId(classData?.id || assignment.classId),
    className,
    sessionId: clean(assignment.sessionId),
    sessionDate,
    reportStartDate,
    reportDueDate,
    teacherId: clean(resolvedTeacherId),
    teacherName,
    scope: clean(assignment.reportScope).toLowerCase(),
    sharedFieldsEditable: sharedFieldsGate.sharedFieldsEditable,
    sharedFieldsLockReason: sharedFieldsGate.reason || '',
    sharedFieldsBlockingSiblingCount: sharedFieldsGate.blockingSiblingCount || 0,
    snapshotComputationFieldIds: reportService.resolveSnapshotComputationFieldIds(template),
    ...fieldGroups,
    rows,
    progress
  };

  if (parsedWindow.applyWindow) {
    return matrixWindowService.applyReportMatrixRowWindow(context, parsedWindow);
  }
  return matrixWindowService.applyReportMatrixRowWindow(context, { applyWindow: false });
}

function matrixPayloadToFormBody(template, rowAnswers = {}, sharedAnswers = {}, submitAction = 'save') {
  const body = { submitAction };
  (Array.isArray(template?.schema?.fields) ? template.schema.fields : []).forEach((field) => {
    if (!field?.id || isVisualField(field)) return;
    const source = field.sharedAcrossStudents === true ? sharedAnswers : rowAnswers;
    if (!source || !Object.prototype.hasOwnProperty.call(source, field.id)) return;
    body[`field__${field.id}`] = source[field.id];
  });
  return body;
}

async function saveMatrixRow({
  assignmentId,
  assignmentRowId = '',
  teacherId = '',
  studentId = '',
  submitAction = 'save',
  answers = {},
  sharedAnswers = {},
  reqUser,
  includeMatrix = true
} = {}) {
  const resolved = await resolveMatrixBase({ assignmentId, assignmentRowId, teacherId, studentId, reqUser });
  const { assignment, assignmentRow, template, teacherId: resolvedTeacherId } = resolved;
  await sessionConductService.assertAssignmentSessionConductReadyOrThrow({
    assignment,
    reqUser,
    schoolDataService
  });
  const resolvedStudentId = studentId && resolved.targetStudentIds.some((targetId) => idsEqual(targetId, studentId))
    ? studentId
    : resolved.targetStudentIds[0];
  const instances = await schoolDataService.fetchData('reportInstances', {
    assignmentId__eq: assignment.id,
    page: 1,
    limit: 10000
  }, reqUser);
  let instance = findMatchingInstance(instances, {
    assignmentId: assignment.id,
    assignmentRowId: assignment.assignmentRowId || assignmentRow?.rowId || '',
    teacherId: resolvedTeacherId,
    studentId: resolvedStudentId
  });

  if (instance) {
    const allowed = await reportViewService.canEditReportInstanceAnswers(instance, reqUser);
    if (!allowed) {
      const status = clean(instance.status).toLowerCase();
      if (status === 'locked') {
        throw new Error('Locked report instances cannot be changed.');
      }
      if (status === 'submitted') {
        throw new Error(
          'Submitted report instances can only be edited by an administrator. Ask an admin to reopen as draft.'
        );
      }
      throw new Error('This report instance cannot be changed.');
    }
  }

  if (!instance) {
    const prefillSnapshot = await reportService.buildPrefillSnapshot({
      assignment,
      teacherId: resolvedTeacherId,
      studentId: resolvedStudentId,
      reqUser,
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
      templateVersion: assignment.templateVersion || template?.schema?.version || 1,
      teacherId: resolvedTeacherId,
      studentId: resolvedStudentId,
      targetKey: `student:${resolvedStudentId}`,
      status: 'draft',
      answers: {},
      prefillSnapshot,
      generatedDocs: [],
      audit: {
        createUser: reqUser?.id || '',
        createDateTime: new Date().toISOString(),
        lastUpdateUser: reqUser?.id || '',
        lastUpdateDateTime: new Date().toISOString()
      }
    }, reqUser);
  }

  const result = await reportInstanceSaveService.persistInstanceAnswers({
    instance,
    template,
    assignment,
    body: matrixPayloadToFormBody(template, answers, sharedAnswers, submitAction),
    submitAction,
    reqUser
  });
  const matrix = includeMatrix
    ? await buildMatrixContext({
        assignmentId: assignment.id,
        assignmentRowId: assignment.assignmentRowId || assignmentRow?.rowId || '',
        teacherId: resolvedTeacherId,
        reqUser,
        windowParams: { applyWindow: false },
        freshMerge: true
      })
    : null;

  return {
    instanceId: toPublicId(result.updatedInstance?.id || instance.id),
    status: result.nextStatus,
    validation: result.validationSummary,
    matrix
  };
}

async function saveMatrixRows({
  assignmentId,
  assignmentRowId = '',
  teacherId = '',
  rows = [],
  submitAction = 'save',
  sharedAnswers = {},
  reqUser
} = {}) {
  const resolved = await resolveMatrixBase({ assignmentId, assignmentRowId, teacherId, reqUser });
  const { assignment, assignmentRow, teacherId: resolvedTeacherId, targetStudentIds } = resolved;
  const instances = await schoolDataService.fetchData('reportInstances', {
    assignmentId__eq: assignment.id,
    page: 1,
    limit: 10000
  }, reqUser);
  const requestedRows = Array.isArray(rows) ? rows : [];
  const results = [];

  for (const row of requestedRows) {
    const studentId = clean(row?.studentId);
    if (!studentId) continue;
    const allowed = targetStudentIds.some((targetId) => idsEqual(targetId, studentId));
    if (!allowed) {
      results.push({ studentId, status: 'error', message: 'This student is not targeted by the report assignment.' });
      continue;
    }
    const instance = findMatchingInstance(instances, {
      assignmentId: assignment.id,
      assignmentRowId: assignment.assignmentRowId || assignmentRow?.rowId || '',
      teacherId: resolvedTeacherId,
      studentId
    });
    if (instance) {
      const canEdit = await reportViewService.canEditReportInstanceAnswers(instance, reqUser);
      if (!canEdit) {
        const reportStatus = clean(instance.status).toLowerCase() || 'unknown';
        results.push({
          studentId,
          status: 'skipped',
          reportStatus,
          message: reportStatus === 'submitted'
            ? 'Submitted report instance was skipped (admin reopen required).'
            : 'Locked report instance was skipped.'
        });
        continue;
      }
    }
    try {
      const saved = await saveMatrixRow({
        assignmentId: assignment.id,
        assignmentRowId: assignment.assignmentRowId || assignmentRow?.rowId || '',
        teacherId: resolvedTeacherId,
        studentId,
        submitAction,
        answers: row?.answers && typeof row.answers === 'object' ? row.answers : {},
        sharedAnswers: sharedAnswers && typeof sharedAnswers === 'object' ? sharedAnswers : {},
        reqUser,
        includeMatrix: false
      });
      results.push({
        studentId,
        status: 'success',
        reportStatus: saved.status,
        instanceId: saved.instanceId,
        validation: saved.validation
      });
    } catch (error) {
      results.push({
        studentId,
        status: 'error',
        message: error.message,
        validation: error.validationSummary || null
      });
    }
  }

  const matrix = await buildMatrixContext({
    assignmentId: assignment.id,
    assignmentRowId: assignment.assignmentRowId || assignmentRow?.rowId || '',
    teacherId: resolvedTeacherId,
    reqUser,
    windowParams: { applyWindow: false },
    freshMerge: true
  });
  const summary = {
    total: requestedRows.length,
    succeeded: results.filter((result) => result.status === 'success').length,
    failed: results.filter((result) => result.status === 'error').length,
    skipped: results.filter((result) => result.status === 'skipped').length
  };
  return { results, summary, matrix };
}

async function lockMatrixRows({
  assignmentId,
  assignmentRowId = '',
  teacherId = '',
  rows = [],
  reqUser
} = {}) {
  const resolved = await resolveMatrixBase({ assignmentId, assignmentRowId, teacherId, reqUser });
  const { assignment, assignmentRow, teacherId: resolvedTeacherId, targetStudentIds } = resolved;
  const effectiveRowId = assignment.assignmentRowId || assignmentRow?.rowId || '';
  const instances = await schoolDataService.fetchData('reportInstances', {
    assignmentId__eq: assignment.id,
    page: 1,
    limit: 10000
  }, reqUser);
  const requestedRows = Array.isArray(rows) ? rows : [];
  const results = [];

  for (const row of requestedRows) {
    const studentId = clean(row?.studentId);
    if (!studentId) continue;
    if (!targetStudentIds.some((targetId) => idsEqual(targetId, studentId))) {
      results.push({ studentId, status: 'error', message: 'This student is not targeted by the report assignment.' });
      continue;
    }
    const instance = findMatchingInstance(instances, {
      assignmentId: assignment.id,
      assignmentRowId: effectiveRowId,
      teacherId: resolvedTeacherId,
      studentId
    });
    if (!instance) {
      results.push({ studentId, status: 'skipped', message: 'A pending report must be saved before it can be locked.' });
      continue;
    }
    if (clean(instance.status).toLowerCase() === 'locked') {
      results.push({ studentId, status: 'skipped', reportStatus: 'locked', instanceId: toPublicId(instance.id), message: 'Report instance is already locked.' });
      continue;
    }
    try {
      const now = new Date().toISOString();
      await schoolDataService.updateData('reportInstances', instance.id, {
        status: 'locked',
        audit: {
          lastUpdateUser: reqUser?.id || '',
          lastUpdateDateTime: now,
          lockedAt: instance.audit?.lockedAt || now
        }
      }, reqUser);
      results.push({ studentId, status: 'success', reportStatus: 'locked', instanceId: toPublicId(instance.id) });
    } catch (error) {
      results.push({ studentId, status: 'error', message: error.message });
    }
  }

  const matrix = await buildMatrixContext({
    assignmentId: assignment.id,
    assignmentRowId: effectiveRowId,
    teacherId: resolvedTeacherId,
    reqUser,
    windowParams: { applyWindow: false }
  });
  const summary = {
    total: requestedRows.length,
    succeeded: results.filter((result) => result.status === 'success').length,
    failed: results.filter((result) => result.status === 'error').length,
    skipped: results.filter((result) => result.status === 'skipped').length
  };
  return { results, summary, matrix };
}


function simulateMatrixClientRecalcDisplay(row, template) {
  const calculationBase = row?.calculationAnswers && typeof row.calculationAnswers === 'object'
    ? row.calculationAnswers
    : (row?.answers && typeof row.answers === 'object' ? row.answers : {});
  const calculationPrefill = row?.calculationPrefill && typeof row.calculationPrefill === 'object'
    ? row.calculationPrefill
    : {};
  const prepared = reportRuleEngineService.prepareReportAnswersForUI({
    template,
    mergedAnswers: calculationBase,
    prefill: calculationPrefill,
    skipRecalculation: false
  });
  return prepared.displayAnswers && typeof prepared.displayAnswers === 'object'
    ? prepared.displayAnswers
    : {};
}

function coerceMatrixPrefillValue(field, value) {
  if (value === undefined || value === null) return '';
  const type = clean(field?.type).toLowerCase();
  if (type === 'number' || type === 'decimal' || type === 'currency') {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : value;
  }
  if (type === 'checkbox' || type === 'boolean') return value === true || String(value).toLowerCase() === 'true';
  return value;
}

async function resolveMatrixData({ assignmentId, assignmentRowId = '', teacherId = '', reqUser } = {}) {
  const resolved = await resolveMatrixBase({ assignmentId, assignmentRowId, teacherId, reqUser });
  const { assignment, assignmentRow, template, teacherId: resolvedTeacherId, targetStudentIds } = resolved;
  const instances = await schoolDataService.fetchData('reportInstances', { assignmentId__eq: assignment.id, page: 1, limit: 10000 }, reqUser);
  const effectiveRowId = assignment.assignmentRowId || assignmentRow?.rowId || assignmentRowId || '';
  return { ...resolved, assignmentRowId: effectiveRowId, resolvedTeacherId, instances, template, assignment, targetStudentIds };
}

async function buildMatrixPrefillPreview({ assignmentId, assignmentRowId = '', teacherId = '', studentId = '', reqUser } = {}) {
  const source = await resolveMatrixData({ assignmentId, assignmentRowId, teacherId, reqUser });
  const filterStudentId = clean(studentId);
  let targetStudentIds = Array.isArray(source.targetStudentIds) ? [...source.targetStudentIds] : [];
  if (filterStudentId) {
    const allowed = targetStudentIds.some((id) => idsEqual(id, filterStudentId));
    if (!allowed) {
      const error = new Error('Student is not on this report matrix.');
      error.statusCode = 400;
      throw error;
    }
    targetStudentIds = [filterStudentId];
  }
  const students = [];
  for (const loopStudentId of targetStudentIds) {
    const studentId = loopStudentId;
    const instance = findMatchingInstance(source.instances, { assignmentId: source.assignment.id, assignmentRowId: source.assignmentRowId, teacherId: source.resolvedTeacherId, studentId });
    const row = await buildStudentMatrixRow({ assignment: source.assignment, template: source.template, teacherId: source.resolvedTeacherId, studentId, instance, reqUser });
    if (!instance) {
      students.push({ studentId: row.studentId, studentName: row.studentName, status: 'pending', locked: false, pending: true, changes: [] });
      continue;
    }
    const gridDisplayAnswers = simulateMatrixClientRecalcDisplay(row, source.template);
    const preview = await reportPrefillRefreshPreviewService.buildPrefillRefreshPreview({
      instance,
      template: source.template,
      assignment: source.assignment,
      reqUser,
      gridDisplayAnswers
    });
    const changes = Array.isArray(preview?.changes) ? preview.changes : [];
    const status = clean(instance.status || 'draft').toLowerCase();
    students.push({ studentId: row.studentId, studentName: row.studentName, status, locked: status === 'locked', pending: false, changes });
  }
  return { status: 'success', assignmentId: toPublicId(source.assignment.id), assignmentRowId: source.assignmentRowId, students, summary: { total: students.length, changed: students.filter((s) => s.changes.length).length, locked: students.filter((s) => s.locked).length, pending: students.filter((s) => s.pending).length } };
}

async function applyMatrixPrefill({ assignmentId, assignmentRowId = '', teacherId = '', updates = [], reqUser } = {}) {
  const source = await resolveMatrixData({ assignmentId, assignmentRowId, teacherId, reqUser });
  const preview = await buildMatrixPrefillPreview({ assignmentId, assignmentRowId: source.assignmentRowId, teacherId: source.resolvedTeacherId, reqUser });
  const requested = Array.isArray(updates) ? updates : [];
  const results = [];
  for (const update of requested) {
    const studentId = clean(update?.studentId);
    const instance = findMatchingInstance(source.instances, { assignmentId: source.assignment.id, assignmentRowId: source.assignmentRowId, teacherId: source.resolvedTeacherId, studentId });
    const previewStudent = preview.students.find((student) => idsEqual(student.studentId, studentId));
    if (!instance || previewStudent?.locked) { results.push({ studentId, status: 'skipped', message: !instance ? 'Pending student has no stored snapshot.' : 'Locked report instance was skipped.' }); continue; }
    const { expandKeysForApply } = require('./reportPrefillMirrorKeys');
    const requestedKeys = (Array.isArray(update?.prefillKeys) ? update.prefillKeys : [])
      .map((key) => reportService.normalizePrefillKey(key))
      .filter(Boolean);
    const keys = new Set(expandKeysForApply(source.assignment?.reportScope, requestedKeys));
    const changes = (previewStudent?.changes || []).filter((change) => {
      const primary = reportService.normalizePrefillKey(change?.prefillKey || '');
      if (keys.has(primary)) return true;
      return (Array.isArray(change?.mirrorKeys) ? change.mirrorKeys : [])
        .map((key) => reportService.normalizePrefillKey(key))
        .some((key) => keys.has(key));
    });
    if (!changes.length) { results.push({ studentId, status: 'skipped', message: 'No selected prefill changes remain.' }); continue; }
    const nextPrefill = { ...(instance.prefillSnapshot || {}) };
    const nextAnswers = { ...(instance.answers || {}) };
    const nextDerivedOverrides = { ...(instance.derivedOverrides || {}) };
    changes.forEach((change) => {
      if (!change?.expressionDriven) {
        const raw = change.newRawValue;
        nextPrefill[change.prefillKey] = raw;
        (Array.isArray(change.mirrorKeys) ? change.mirrorKeys : []).forEach((mirrorKey) => {
          const normalized = reportService.normalizePrefillKey(mirrorKey);
          if (normalized) nextPrefill[normalized] = raw;
        });
      }
      (change.fields || []).forEach((field) => {
        if (!field?.fieldId) return;
        nextAnswers[field.fieldId] = field.newValue;
        nextDerivedOverrides[field.fieldId] = false;
      });
    });
    const merged = reportService.mergeTemplateData(
      source.template,
      { ...instance, prefillSnapshot: nextPrefill, answers: nextAnswers, derivedOverrides: nextDerivedOverrides },
      source.assignment
    );
    const prepared = reportRuleEngineService.prepareReportAnswersForUI({
      template: source.template,
      mergedAnswers: merged,
      prefill: nextPrefill
    });
    (Array.isArray(source.template?.schema?.fields) ? source.template.schema.fields : [])
      .filter((field) => isCalculatedField(field) && field.id)
      .forEach((field) => { nextAnswers[field.id] = prepared.calculationAnswers[field.id]; });
    const mergedForRenderCache = reportService.mergeTemplateData(
      source.template,
      { ...instance, prefillSnapshot: nextPrefill, answers: nextAnswers, derivedOverrides: nextDerivedOverrides },
      source.assignment
    );
    const cacheAt = new Date().toISOString();
    const templateVersionForCache = Number(source.template?.version || instance.templateVersion || 1) || 1;
    const renderCache = {
      templateId: String(source.template?.id || instance.templateId || '').trim(),
      templateVersion: templateVersionForCache,
      capturedAt: cacheAt,
      mergedAnswers: { ...mergedForRenderCache }
    };
    await schoolDataService.updateData('reportInstances', instance.id, {
      prefillSnapshot: nextPrefill,
      answers: nextAnswers,
      derivedOverrides: nextDerivedOverrides,
      renderCache,
      audit: {
        lastUpdateUser: reqUser?.id || '',
        lastUpdateDateTime: cacheAt,
        prefillRefreshedAt: cacheAt,
        ...(instance.audit?.firstSavedAt ? {} : { firstSavedAt: cacheAt })
      }
    }, reqUser);
    results.push({ studentId, status: 'success', appliedCount: changes.length });
  }
  const matrix = await buildMatrixContext({
    assignmentId,
    assignmentRowId: source.assignmentRowId,
    teacherId: source.resolvedTeacherId,
    reqUser,
    windowParams: { applyWindow: false }
  });
  return { results, matrix, summary: { total: requested.length, succeeded: results.filter((r) => r.status === 'success').length, skipped: results.filter((r) => r.status === 'skipped').length, failed: results.filter((r) => r.status === 'error').length } };
}

async function resetMatrixFromLivePrefill({ assignmentId, assignmentRowId = '', teacherId = '', reqUser } = {}) {
  const source = await resolveMatrixData({ assignmentId, assignmentRowId, teacherId, reqUser });
  const results = [];
  for (const studentId of source.targetStudentIds) {
    const instance = findMatchingInstance(source.instances, {
      assignmentId: source.assignment.id,
      assignmentRowId: source.assignmentRowId,
      teacherId: source.resolvedTeacherId,
      studentId
    });
    if (!instance) {
      results.push({ studentId, status: 'skipped', message: 'Pending student has no stored report instance.' });
      continue;
    }
    const statusLower = clean(instance.status).toLowerCase();
    if (statusLower === 'locked') {
      results.push({ studentId, status: 'skipped', message: 'Locked report instance was skipped.' });
      continue;
    }
    const allowed = await reportViewService.canEditReportInstanceAnswers(instance, reqUser);
    if (!allowed) {
      results.push({
        studentId,
        status: 'skipped',
        message: statusLower === 'submitted'
          ? 'Submitted report instance was skipped.'
          : 'This report instance cannot be edited.'
      });
      continue;
    }
    try {
      await reportInstanceLivePrefillResetService.applyFullLivePrefillToInstance({
        instance,
        template: source.template,
        assignment: source.assignment,
        reqUser,
        persist: true
      });
      results.push({ studentId, status: 'success' });
    } catch (error) {
      results.push({ studentId, status: 'error', message: error?.message || 'Reset failed.' });
    }
  }
  const matrix = await buildMatrixContext({
    assignmentId,
    assignmentRowId: source.assignmentRowId,
    teacherId: source.resolvedTeacherId,
    reqUser,
    windowParams: { applyWindow: false }
  });
  return {
    results,
    matrix,
    summary: {
      total: source.targetStudentIds.length,
      succeeded: results.filter((r) => r.status === 'success').length,
      skipped: results.filter((r) => r.status === 'skipped').length,
      failed: results.filter((r) => r.status === 'error').length
    }
  };
}

async function buildMatrixExportPayload({ assignmentId, assignmentRowId = '', teacherId = '', reqUser } = {}) {
  const source = await resolveMatrixData({ assignmentId, assignmentRowId, teacherId, reqUser });
  const matrix = await buildMatrixContext({
    assignmentId,
    assignmentRowId: source.assignmentRowId,
    teacherId: source.resolvedTeacherId,
    reqUser,
    windowParams: { applyWindow: false }
  });
  const rows = [];
  for (const row of matrix.rows) {
    const instance = findMatchingInstance(source.instances, {
      assignmentId: source.assignment.id,
      assignmentRowId: source.assignmentRowId,
      teacherId: source.resolvedTeacherId,
      studentId: row.studentId
    });
    const effective = instance || await reportGenerationEngineService.buildSyntheticInstance({
      template: source.template,
      assignment: source.assignment,
      teacherId: source.resolvedTeacherId,
      studentId: row.studentId,
      reqUser
    });
    const payload = await reportGenerationEngineService.buildStudentPayload({
      template: source.template,
      assignment: source.assignment,
      instance: effective,
      reqUser,
      options: { format: 'json' }
    });
    rows.push({
      studentId: row.studentId,
      studentName: row.studentName,
      status: row.status,
      locked: row.locked,
      pending: row.isPending,
      instanceId: row.instanceId,
      prefillSnapshot: effective.prefillSnapshot || {},
      answers: effective.answers || {},
      rawAnswers: effective.answers || {},
      renderCache: effective.renderCache || null,
      audit: effective.audit || {},
      mergedAnswers: payload.mergedAnswers,
      warnings: payload.warnings || []
    });
  }
  return {
    assignmentId: matrix.assignmentId,
    assignmentRowId: matrix.assignmentRowId,
    templateId: matrix.templateId,
    templateTitle: matrix.templateTitle,
    classId: matrix.classId,
    className: matrix.className,
    sessionId: matrix.sessionId,
    sessionDate: matrix.sessionDate,
    teacherId: matrix.teacherId,
    reportStartDate: matrix.reportStartDate,
    reportDueDate: matrix.reportDueDate,
    assignmentSharedAnswers: reportAssignmentModel.resolveSharedAnswersForRow(
      source.assignment,
      source.assignmentRowId || source.assignment?.assignmentRowId || ''
    ),
    sharedAnswers: reportAssignmentModel.resolveSharedAnswersForRow(
      source.assignment,
      source.assignmentRowId || source.assignment?.assignmentRowId || ''
    ),
    commonFields: matrix.commonFields,
    commonFieldsTrailing: matrix.commonFieldsTrailing,
    sharedFields: matrix.sharedFields,
    rows
  };
}

async function resolveMatrixAssignmentForInstanceMutation({
  assignmentId,
  assignmentRowId = '',
  reqUser
} = {}) {
  const baseAssignment = await reportIntegrityService.assertAssignmentAccessible(assignmentId, reqUser);
  const normalizedRowId = String(assignmentRowId || '').trim();
  const targetRow = reportAssignmentModel.findEffectiveTargetRow(baseAssignment, normalizedRowId);
  if (!targetRow) throw new Error('Report assignment target row not found.');
  const assignment = reportAssignmentModel.applyTargetRowToAssignment(baseAssignment, targetRow);
  const effectiveRowId = String(
    normalizedRowId || assignment.assignmentRowId || targetRow.rowId || ''
  ).trim();
  return { assignment, assignmentRowId: effectiveRowId };
}

async function deleteMatrixReportInstance({
  assignmentId,
  instanceId,
  assignmentRowId = '',
  studentId = '',
  sessionDate = '',
  reqUser,
  req
} = {}) {
  const resolvedAssignment = await resolveMatrixAssignmentForInstanceMutation({
    assignmentId,
    assignmentRowId,
    reqUser
  });
  const assignment = resolvedAssignment.assignment;
  const effectiveAssignmentRowId = resolvedAssignment.assignmentRowId;
  const classId = toPublicId(assignment.classId);
  const sessionId = clean(assignment.sessionId);
  await reportViewService.assertCanRemoveReportInstancesFromMatrix(reqUser, {
    classId,
    sessionId
  });

  let sessionUnassignContext = null;
  if (classId && sessionId) {
    const ctx = await sessionDeliveryEscalatedAccessService.loadSessionManageContext(req, {
      classId,
      sessionId,
      sessionDate: sessionDate || clean(assignment.sessionDate)
    });
    const { classData, sessions } = ctx;
    const { session } = sessionDeliveryEscalatedAccessService.findSessionInList(
      sessions,
      sessionId,
      sessionDate || clean(assignment.sessionDate)
    );
    if (!session) throw new Error('Session not found.');
    schoolRecordAccessService.assertSessionAccessible({
      classRow: classData,
      session,
      access: schoolRecordAccessService.resolveAccessFromRequest(req),
      context: 'manageSession'
    });
    sessionUnassignContext = {
      classData,
      session,
      sessions,
      sessionRoster: Array.isArray(session?.roster) ? session.roster.map((row) => ({ ...row })) : [],
      expectedClassId: classId,
      expectedSessionId: sessionId
    };
  }

  return sessionReportAssignmentService.removeReportInstanceFromAssignmentContext({
    instanceId,
    assignmentId: assignment.id,
    assignmentRowId: effectiveAssignmentRowId,
    studentId,
    reqUser,
    sessionUnassignContext
  });
}

module.exports = {
  isVisualField,
  isFieldHiddenFromDisplay,
  isCalculatedField,
  toFieldDto,
  isReadOnlyField,
  isStudentNameField,
  isCommonContextPrefillField,
  valuesAreIdentical,
  buildFieldHelpText,
  buildFieldSectionMap,
  buildMatrixSharedSectionMap,
  buildCalculationPrefill,
  findMatchingInstance,
  classifyMatrixFields,
  buildProgress,
  buildMatrixContext,
  matrixPayloadToFormBody,
  saveMatrixRow,
  saveMatrixRows,
  lockMatrixRows,
  buildMatrixPrefillPreview,
  applyMatrixPrefill,
  resetMatrixFromLivePrefill,
  buildMatrixExportPayload,
  deleteMatrixReportInstance
};
