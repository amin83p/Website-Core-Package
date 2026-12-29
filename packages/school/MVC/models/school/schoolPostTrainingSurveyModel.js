'use strict';

const { normalizeDeliveryAddress } = require('./postTrainingSurveyDeliveryAddress');
const { requireCoreModule, resolveCoreRoot } = require('../../services/school/schoolCoreModuleResolver');
const fs = require('fs').promises;
const fsSync = require('fs');
const path = require('path');
const { queueWrite } = requireCoreModule('MVC/models/fileQueue');
const schoolCatalogEntityIdService = require('../../services/school/schoolCatalogEntityIdService');
const { resolveJsonEntityCreateId } = require('../../services/school/schoolJsonEntityCreateIdService');
const {
  cleanString,
  cleanId,
  cleanBoolean,
  buildAudit
} = require('./libraryEntityCommon');

const POST_TRAINING_SURVEY_STATUSES = Object.freeze([
  'draft',
  'new',
  'in_progress',
  'completed',
  'closed',
  'swag_sent',
  'read'
]);
/** All statuses may be deleted when delete access rules allow (see postTrainingSurveyDeleteAccessService). */
const POST_TRAINING_SURVEY_DELETABLE_STATUSES = Object.freeze([...POST_TRAINING_SURVEY_STATUSES]);
const POST_TRAINING_SURVEY_EDITABLE_STATUSES = Object.freeze(['draft', 'new', 'in_progress']);
const POST_TRAINING_SURVEY_UPDATE_CHANNELS = Object.freeze(['email', 'phone', 'phone_survey', 'meeting']);
const POST_TRAINING_SURVEY_UPDATE_OUTCOMES = Object.freeze(['in_progress', 'completed', 'closed']);
const DELIVERY_CHANNELS = Object.freeze(['email', 'phone', 'in_person']);
const POST_TRAINING_SURVEY_ACTIVITY_LOG_MAX = 200;

const dataPath = path.join(resolveCoreRoot(), 'data/school/postTrainingSurveys.json');

function normalizeActivityLogChangeRow(row = {}) {
  if (!row || typeof row !== 'object') return null;
  return {
    path: cleanString(row.path, { max: 120, allowEmpty: true }),
    label: cleanString(row.label, { max: 200, allowEmpty: true }),
    type: cleanString(row.type, { max: 40, allowEmpty: true }) || 'changed',
    from: row.from == null ? '' : String(row.from).slice(0, 500),
    to: row.to == null ? '' : String(row.to).slice(0, 500)
  };
}

function normalizeSurveyEmailActivity(row = {}) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  return {
    attemptId: cleanString(row.attemptId, { max: 160, allowEmpty: true }),
    outboxId: cleanString(row.outboxId, { max: 160, allowEmpty: true }),
    templateId: cleanString(row.templateId, { max: 160, allowEmpty: true }),
    templateName: cleanString(row.templateName, { max: 240, allowEmpty: true }),
    recipient: cleanString(row.recipient, { max: 320, allowEmpty: true }),
    subject: cleanString(row.subject, { max: 998, allowEmpty: true }),
    status: cleanString(row.status, { max: 40, allowEmpty: true }).toLowerCase(),
    sendAt: cleanString(row.sendAt, { max: 40, allowEmpty: true }),
    sentAt: cleanString(row.sentAt, { max: 40, allowEmpty: true }),
    error: cleanString(row.error, { max: 1000, allowEmpty: true })
  };
}

function normalizeActivityLogEntry(row = {}) {
  if (!row || typeof row !== 'object') return null;
  const at = cleanString(row.at, { max: 40, allowEmpty: true });
  const type = cleanString(row.type, { max: 60, allowEmpty: true });
  if (!at || !type) return null;
  const changes = (Array.isArray(row.changes) ? row.changes : [])
    .map(normalizeActivityLogChangeRow)
    .filter(Boolean);
  const updateChannel = normalizeEnum(
    row.updateChannel,
    POST_TRAINING_SURVEY_UPDATE_CHANNELS,
    ''
  );
  const outcome = normalizeEnum(row.outcome, POST_TRAINING_SURVEY_UPDATE_OUTCOMES, '');
  const entry = {
    at,
    type,
    actorUserId: cleanId(row.actorUserId, { max: 120, allowEmpty: true }),
    actorName: cleanString(row.actorName, { max: 300, allowEmpty: true }),
    title: cleanString(row.title, { max: 300, allowEmpty: true }) || type,
    detail: cleanString(row.detail, { max: 2000, allowEmpty: true }),
    changes
  };
  if (updateChannel) entry.updateChannel = updateChannel;
  if (outcome) entry.outcome = outcome;
  const email = normalizeSurveyEmailActivity(row.email);
  if (email) entry.email = email;
  return entry;
}

function normalizeActivityLog(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .map(normalizeActivityLogEntry)
    .filter(Boolean)
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));
  if (list.length <= POST_TRAINING_SURVEY_ACTIVITY_LOG_MAX) return list;
  return list.slice(list.length - POST_TRAINING_SURVEY_ACTIVITY_LOG_MAX);
}

function normalizeEnum(value, allowed, fallback) {
  const token = cleanString(value, { max: 40, allowEmpty: true }).toLowerCase();
  return allowed.includes(token) ? token : fallback;
}

function normalizeInstructorRow(row = {}) {
  const personId = cleanId(row?.personId, { max: 120, allowEmpty: true });
  const name = cleanString(row?.name, { max: 200, allowEmpty: true });
  const classId = cleanId(row?.classId, { max: 120, allowEmpty: true });
  const enrollmentPeriodId = cleanId(row?.enrollmentPeriodId, { max: 120, allowEmpty: true });
  const key = cleanString(row?.key, { max: 200, allowEmpty: true })
    || (personId ? `pid:${personId}` : `name:${name}|class:${classId}`);
  return {
    key,
    personId,
    name,
    classId,
    enrollmentPeriodId,
    included: row?.included !== false
  };
}

function normalizeProgramRow(row = {}) {
  const programId = cleanId(row?.programId, { max: 120, allowEmpty: true });
  const programLabel = cleanString(row?.programLabel, { max: 300, allowEmpty: true });
  const instructors = (Array.isArray(row?.instructors) ? row.instructors : []).map(normalizeInstructorRow);
  return { programId, programLabel, instructors };
}

function normalizeEnrollmentRow(row = {}) {
  return {
    enrollmentPeriodId: cleanId(row?.enrollmentPeriodId, { max: 120, allowEmpty: true }),
    classId: cleanId(row?.classId, { max: 120, allowEmpty: true }),
    classTitle: cleanString(row?.classTitle, { max: 300, allowEmpty: true }),
    programId: cleanId(row?.programId, { max: 120, allowEmpty: true }),
    programLabel: cleanString(row?.programLabel, { max: 300, allowEmpty: true }),
    teacherName: cleanString(row?.teacherName, { max: 300, allowEmpty: true }),
    termLabel: cleanString(row?.termLabel, { max: 300, allowEmpty: true }),
    included: row?.included !== false
  };
}

function normalizeDeliveryMethodRow(row = {}, index = 0) {
  const channel = normalizeEnum(row?.channel, DELIVERY_CHANNELS, 'email');
  const maxAttemptsRaw = Number(row?.maxAttempts);
  const maxAttempts = Number.isFinite(maxAttemptsRaw) && maxAttemptsRaw >= 0
    ? Math.min(Math.round(maxAttemptsRaw), 99)
    : 0;
  const sortOrderRaw = Number(row?.sortOrder);
  const sortOrder = Number.isFinite(sortOrderRaw) ? Math.round(sortOrderRaw) : index;
  return {
    channel,
    enabled: row?.enabled !== false,
    maxAttempts,
    sortOrder
  };
}

function defaultDeliveryMethods() {
  return [
    { channel: 'email', enabled: true, maxAttempts: 2, sortOrder: 0 },
    { channel: 'phone', enabled: true, maxAttempts: 3, sortOrder: 1 },
    { channel: 'in_person', enabled: true, maxAttempts: 1, sortOrder: 2 }
  ];
}

function normalizeDeliveryMethods(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return defaultDeliveryMethods();
  const normalized = list.map((row, index) => normalizeDeliveryMethodRow(row, index));
  normalized.sort((a, b) => a.sortOrder - b.sortOrder);
  return normalized.map((row, index) => ({ ...row, sortOrder: index }));
}

function normalizeEligibleSwagIds(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const seen = new Set();
  const out = [];
  list.forEach((value) => {
    const id = cleanId(value, { max: 80, allowEmpty: true });
    if (!id || seen.has(id)) return;
    seen.add(id);
    out.push(id);
  });
  return out;
}

function deriveEnrollmentsFromPrograms(programs) {
  const out = [];
  const seen = new Set();
  (Array.isArray(programs) ? programs : []).forEach((program) => {
    (Array.isArray(program?.instructors) ? program.instructors : []).forEach((instructor) => {
      const enrollmentPeriodId = cleanId(instructor?.enrollmentPeriodId, { max: 120, allowEmpty: true });
      const key = enrollmentPeriodId || `${program.programId}|${instructor.classId}|${instructor.key}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(normalizeEnrollmentRow({
        enrollmentPeriodId,
        classId: instructor.classId,
        classTitle: '',
        programId: program.programId,
        programLabel: program.programLabel,
        teacherName: instructor.name,
        termLabel: '',
        included: instructor.included !== false
      }));
    });
  });
  return out;
}

function normalizeAssigneeHistoryRow(row = {}) {
  return {
    personId: cleanId(row?.personId, { max: 120, allowEmpty: true }),
    nameSnapshot: cleanString(row?.nameSnapshot, { max: 300, allowEmpty: true }),
    assignedAt: cleanString(row?.assignedAt, { max: 40, allowEmpty: true }),
    disabledAt: cleanString(row?.disabledAt, { max: 40, allowEmpty: true }),
    active: row?.active === true
  };
}

function buildLegacyAssigneeHistory(assigneePersonId, assigneeNameSnapshot, assignedAt = '') {
  const personId = cleanId(assigneePersonId, { max: 120, allowEmpty: true });
  if (!personId) return [];
  return [normalizeAssigneeHistoryRow({
    personId,
    nameSnapshot: assigneeNameSnapshot,
    assignedAt,
    disabledAt: '',
    active: true
  })];
}

function normalizeAssigneeHistory(rows, legacy = {}) {
  let list = (Array.isArray(rows) ? rows : []).map(normalizeAssigneeHistoryRow);
  const legacyId = cleanId(legacy.assigneePersonId, { max: 120, allowEmpty: true });
  if (!list.length && legacyId) {
    list = buildLegacyAssigneeHistory(
      legacyId,
      legacy.assigneeNameSnapshot,
      legacy.audit?.createDateTime || ''
    );
  }
  let activeSeen = false;
  list = list.map((row) => {
    if (!row.active) return row;
    if (activeSeen) {
      return {
        ...row,
        active: false,
        disabledAt: row.disabledAt || legacy.nowIso || ''
      };
    }
    activeSeen = true;
    return row;
  });
  const activeRow = list.find((row) => row.active) || null;
  return {
    history: list,
    activePersonId: activeRow?.personId || legacyId || '',
    activeName: activeRow?.nameSnapshot || legacy.assigneeNameSnapshot || ''
  };
}

function normalizeStudentResponseAnswer(row = {}) {
  if (!row || typeof row !== 'object') return null;
  const questionId = cleanId(row.questionId, { max: 120, allowEmpty: true });
  const answerType = cleanString(row.answerType, { max: 40, allowEmpty: true });
  const value = cleanString(row.value, { max: 4000, allowEmpty: true });
  if (!questionId || !answerType) return null;
  const markRaw = Number(row.mark);
  const out = { questionId, answerType, value };
  if (answerType === 'rating_10' && Number.isFinite(markRaw)) {
    out.mark = Math.min(10, Math.max(1, Math.round(markRaw)));
  }
  const comment = cleanString(row.comment, { max: 4000, allowEmpty: true });
  if (comment) out.comment = comment;
  return out;
}

function normalizeSwagOffer(offer) {
  if (!offer || typeof offer !== 'object') return null;
  const selection = offer.selection;
  const storedStatus = String(offer.status || '').trim().toLowerCase();
  const itemId = storedStatus === 'skipped' ? '' : cleanId(selection?.itemId, { max: 120, allowEmpty: true });
  // A submitted item lives in selection. Unsubmitted choices are stored in the draft.
  const status = itemId ? 'selected' : storedStatus;
  if (!['pending', 'selected', 'skipped'].includes(status)) return null;
  return {
    status,
    itemIds: normalizeEligibleSwagIds(offer.itemIds),
    resolvedAt: cleanString(offer.resolvedAt, { max: 40, allowEmpty: true }),
    deliveryAddress: status === 'selected' ? normalizeDeliveryAddress(offer.deliveryAddress) : null,
    deliveryAddressVersion: Number.isSafeInteger(offer.deliveryAddressVersion) && offer.deliveryAddressVersion >= 0
      ? offer.deliveryAddressVersion
      : 0,
    selection: status === 'selected' && itemId ? {
      itemId,
      itemName: cleanString(selection.itemName, { max: 200, allowEmpty: true }),
      sizeId: cleanId(selection.sizeId, { max: 120, allowEmpty: true }),
      sizeName: cleanString(selection.sizeName, { max: 80, allowEmpty: true }),
      colorId: cleanId(selection.colorId, { max: 120, allowEmpty: true }),
      colorName: cleanString(selection.colorName, { max: 80, allowEmpty: true })
    } : null
  };
}

function normalizeAssistedCollectDraft(row = {}) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const answers = (Array.isArray(row.answers) ? row.answers : [])
    .map(normalizeStudentResponseAnswer)
    .filter(Boolean);
  if (!answers.length) return null;
  const versionRaw = Number(row.questionnaireVersion);
  const questionnaireVersion = Number.isFinite(versionRaw) ? Math.floor(versionRaw) : 0;
  return {
    questionnaireVersion,
    answers,
    savedAt: cleanString(row.savedAt, { max: 40, allowEmpty: true })
  };
}

function normalizePublicInviteDraft(row = {}) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const answers = (Array.isArray(row.answers) ? row.answers : [])
    .map((answer) => answer && normalizeStudentResponseAnswer({ ...answer, answerType: answer.answerType || 'draft' }))
    .filter(Boolean);
  const versionRaw = Number(row.questionnaireVersion);
  const questionnaireVersion = Number.isFinite(versionRaw) ? Math.floor(versionRaw) : 0;
  return {
    revision: cleanString(row.revision, { max: 80, allowEmpty: true }),
    questionnaireVersion,
    answers,
    pendingResponse: normalizeStudentResponse(row.pendingResponse),
    swagItemIds: normalizeEligibleSwagIds(row.swagItemIds),
    swagDraft: normalizeAssistedSwagDraft(row.swagDraft),
    savedAt: cleanString(row.savedAt, { max: 40, allowEmpty: true })
  };
}

function normalizeActivePublicInvitation(row) {
  const id = cleanId(row?.id, { max: 160, allowEmpty: true });
  const activatedAt = cleanString(row?.activatedAt, { max: 40, allowEmpty: true });
  return id && Number.isFinite(Date.parse(activatedAt)) ? { id, activatedAt } : null;
}

function normalizeAssistedSwagDraft(row = {}) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const itemId = cleanId(row.itemId, { max: 120, allowEmpty: true });
  if (!itemId) return null;
  return {
    itemId,
    sizeId: cleanId(row.sizeId, { max: 120, allowEmpty: true }),
    colorId: cleanId(row.colorId, { max: 120, allowEmpty: true }),
    deliveryAddress: normalizeDeliveryAddress(row.deliveryAddress, { partial: true }),
    showAddressPage: cleanBoolean(row.showAddressPage, false),
    savedAt: cleanString(row.savedAt, { max: 40, allowEmpty: true })
  };
}

function normalizeStudentResponse(row = {}) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const answers = (Array.isArray(row.answers) ? row.answers : [])
    .map(normalizeStudentResponseAnswer)
    .filter(Boolean);
  if (!answers.length && !row.submittedAt) return null;
  const versionRaw = Number(row.questionnaireVersion);
  const questionnaireVersion = Number.isFinite(versionRaw) ? Math.floor(versionRaw) : 0;
  const markRaw = row.overallMark == null || row.overallMark === '' ? NaN : Number(row.overallMark);
  const overallMark = Number.isFinite(markRaw) ? Math.round(markRaw * 10) / 10 : null;
  const snapshot = Array.isArray(row.questionsSnapshot) ? row.questionsSnapshot : [];
  return {
    questionnaireVersion,
    submittedAt: cleanString(row.submittedAt, { max: 40, allowEmpty: true }),
    answers,
    overallMark,
    completionTokenId: cleanId(row.completionTokenId, { max: 120, allowEmpty: true }),
    swagOffer: normalizeSwagOffer(row.swagOffer),
    lowRatingFeedback: cleanString(row.lowRatingFeedback, { max: 4000, allowEmpty: true }),
    lowRatingFeedbackDeclined: row.lowRatingFeedbackDeclined === true,
    questionsSnapshot: snapshot
  };
}

function enrollmentsToPrograms(enrollments) {
  const programMap = new Map();
  (Array.isArray(enrollments) ? enrollments : []).forEach((row) => {
    const programId = cleanId(row?.programId, { max: 120, allowEmpty: true });
    if (!programId) return;
    if (!programMap.has(programId)) {
      programMap.set(programId, {
        programId,
        programLabel: cleanString(row?.programLabel, { max: 300, allowEmpty: true }),
        instructors: []
      });
    }
    const bucket = programMap.get(programId);
    bucket.instructors.push(normalizeInstructorRow({
      enrollmentPeriodId: row.enrollmentPeriodId,
      classId: row.classId,
      name: row.teacherName,
      personId: '',
      included: row.included !== false
    }));
  });
  return Array.from(programMap.values()).map(normalizeProgramRow);
}

function normalizeStoredSurvey(row = {}) {
  if (!row || typeof row !== 'object') return row;
  const programs = (Array.isArray(row.programs) ? row.programs : []).map(normalizeProgramRow);
  let enrollments = (Array.isArray(row.enrollments) ? row.enrollments : []).map(normalizeEnrollmentRow);
  if (!enrollments.length && programs.length) {
    enrollments = deriveEnrollmentsFromPrograms(programs);
  }
  const syncedPrograms = programs.length ? programs : enrollmentsToPrograms(enrollments);
  const assigneeSync = normalizeAssigneeHistory(row.assigneeHistory, {
    assigneePersonId: row.assigneePersonId,
    assigneeNameSnapshot: row.assigneeNameSnapshot,
    audit: row.audit
  });
  return {
    ...row,
    id: cleanString(row.id, { max: 80, allowEmpty: false }),
    orgId: cleanString(row.orgId, { max: 80, allowEmpty: false }),
    studentId: cleanString(row.studentId, { max: 120, allowEmpty: false }),
    studentNameSnapshot: cleanString(row.studentNameSnapshot, { max: 300, allowEmpty: true }),
    status: normalizeEnum(row.status, POST_TRAINING_SURVEY_STATUSES, 'new'),
    assigneePersonId: assigneeSync.activePersonId,
    assigneeNameSnapshot: assigneeSync.activeName,
    assigneeHistory: assigneeSync.history,
    createdByPersonId: cleanId(row.createdByPersonId, { max: 120, allowEmpty: true }),
    createdByNameSnapshot: cleanString(row.createdByNameSnapshot, { max: 300, allowEmpty: true }),
    readAt: cleanString(row.readAt, { max: 40, allowEmpty: true }),
    readByPersonId: cleanId(row.readByPersonId, { max: 120, allowEmpty: true }),
    swagSentAt: cleanString(row.swagSentAt, { max: 40, allowEmpty: true }),
    swagSentByPersonId: cleanId(row.swagSentByPersonId, { max: 120, allowEmpty: true }),
    completedAt: cleanString(row.completedAt, { max: 40, allowEmpty: true }),
    completionSource: cleanString(row.completionSource, { max: 80, allowEmpty: true }),
    notes: cleanString(row.notes, { max: 4000, allowEmpty: true }),
    offerSwagAfterCompletion: cleanBoolean(row.offerSwagAfterCompletion, false),
    eligibleSwagIds: normalizeEligibleSwagIds(row.eligibleSwagIds),
    deliveryMethods: normalizeDeliveryMethods(row.deliveryMethods),
    enrollments,
    programs: syncedPrograms,
    activityLog: normalizeActivityLog(row.activityLog),
    studentResponse: normalizeStudentResponse(row.studentResponse),
    assistedCollectDraft: normalizeAssistedCollectDraft(row.assistedCollectDraft),
    assistedSwagDraft: normalizeAssistedSwagDraft(row.assistedSwagDraft),
    publicInviteDraft: normalizePublicInviteDraft(row.publicInviteDraft),
    activePublicInvitation: normalizeActivePublicInvitation(row.activePublicInvitation),
    audit: row.audit && typeof row.audit === 'object' ? row.audit : {}
  };
}

function sanitizeInput(input = {}) {
  const enrollments = (Array.isArray(input.enrollments) ? input.enrollments : []).map(normalizeEnrollmentRow);
  const programs = enrollments.length
    ? enrollmentsToPrograms(enrollments)
    : (Array.isArray(input.programs) ? input.programs : []).map(normalizeProgramRow);
  const assigneeSync = normalizeAssigneeHistory(input.assigneeHistory, {
    assigneePersonId: input.assigneePersonId,
    assigneeNameSnapshot: input.assigneeNameSnapshot,
    audit: input.audit
  });
  return {
    orgId: cleanString(input.orgId, { max: 80, allowEmpty: false }),
    studentId: cleanString(input.studentId, { max: 120, allowEmpty: false }),
    studentNameSnapshot: cleanString(input.studentNameSnapshot, { max: 300, allowEmpty: true }),
    status: normalizeEnum(input.status, POST_TRAINING_SURVEY_STATUSES, 'new'),
    assigneePersonId: assigneeSync.activePersonId,
    assigneeNameSnapshot: assigneeSync.activeName,
    assigneeHistory: assigneeSync.history,
    createdByPersonId: cleanId(input.createdByPersonId, { max: 120, allowEmpty: true }),
    createdByNameSnapshot: cleanString(input.createdByNameSnapshot, { max: 300, allowEmpty: true }),
    readAt: cleanString(input.readAt, { max: 40, allowEmpty: true }),
    readByPersonId: cleanId(input.readByPersonId, { max: 120, allowEmpty: true }),
    completedAt: cleanString(input.completedAt, { max: 40, allowEmpty: true }),
    completionSource: cleanString(input.completionSource, { max: 80, allowEmpty: true }),
    notes: cleanString(input.notes, { max: 4000, allowEmpty: true }),
    offerSwagAfterCompletion: cleanBoolean(input.offerSwagAfterCompletion, false),
    eligibleSwagIds: normalizeEligibleSwagIds(input.eligibleSwagIds),
    deliveryMethods: normalizeDeliveryMethods(input.deliveryMethods),
    enrollments,
    programs
  };
}

async function ensureDataFile() {
  fsSync.mkdirSync(path.dirname(dataPath), { recursive: true });
  if (!fsSync.existsSync(dataPath)) fsSync.writeFileSync(dataPath, '[]');
}

async function getAllPostTrainingSurveys() {
  await ensureDataFile();
  const content = await fs.readFile(dataPath, 'utf8');
  let parsed = [];
  try {
    parsed = JSON.parse(String(content || '[]').replace(/^\uFEFF/, '') || '[]');
  } catch (_) {
    parsed = [];
  }
  return Array.isArray(parsed) ? parsed.map(normalizeStoredSurvey) : [];
}

async function getPostTrainingSurveyById(id) {
  const rows = await getAllPostTrainingSurveys();
  return rows.find((row) => String(row.id) === String(id)) || null;
}

async function addPostTrainingSurvey(payload) {
  return queueWrite(async () => {
    const rows = await getAllPostTrainingSurveys();
    const sanitized = sanitizeInput(payload);
    const existingIds = rows.map((row) => String(row.id || '')).filter(Boolean);
    const userId = String(payload?.audit?.createUser || 'SYSTEM');
    const created = {
      id: await resolveJsonEntityCreateId({
        requestedId: payload?.id,
        existingIds,
        allocate: (opts) => schoolCatalogEntityIdService.allocateUniquePostTrainingSurveyId(opts)
      }),
      ...sanitized,
      activityLog: normalizeActivityLog(payload?.activityLog),
      audit: buildAudit(payload?.audit, userId)
    };
    rows.push(created);
    await fs.writeFile(dataPath, JSON.stringify(rows, null, 2));
    return created;
  });
}

async function updatePostTrainingSurvey(id, payload, { buildPatch } = {}) {
  return queueWrite(async () => {
    const rows = await getAllPostTrainingSurveys();
    const index = rows.findIndex((row) => String(row.id) === String(id));
    if (index < 0) throw new Error('Post training survey not found.');
    const current = rows[index];
    if (buildPatch) {
      payload = buildPatch(current);
      if (!payload) return null;
    }
    const sanitized = sanitizeInput({ ...current, ...payload, orgId: current.orgId });
    const userId = String(payload?.audit?.lastUpdateUser || 'SYSTEM');
    const activityLog = payload?.activityLog !== undefined
      ? normalizeActivityLog(payload.activityLog)
      : current.activityLog;
    rows[index] = {
      ...current,
      ...sanitized,
      orgId: current.orgId,
      id: current.id,
      activityLog,
      studentResponse: payload.studentResponse === undefined
        ? current.studentResponse
        : normalizeStudentResponse(payload.studentResponse),
      publicInviteDraft: payload.publicInviteDraft === undefined
        ? current.publicInviteDraft : normalizePublicInviteDraft(payload.publicInviteDraft),
      activePublicInvitation: payload.activePublicInvitation === undefined
        ? current.activePublicInvitation : normalizeActivePublicInvitation(payload.activePublicInvitation),
      assistedCollectDraft: payload.assistedCollectDraft === undefined
        ? current.assistedCollectDraft : normalizeAssistedCollectDraft(payload.assistedCollectDraft),
      assistedSwagDraft: payload.assistedSwagDraft === undefined
        ? current.assistedSwagDraft : normalizeAssistedSwagDraft(payload.assistedSwagDraft),
      audit: buildAudit({ ...current.audit, lastUpdateUser: userId }, userId)
    };
    await fs.writeFile(dataPath, JSON.stringify(rows, null, 2));
    return rows[index];
  });
}

async function deletePostTrainingSurvey(id) {
  return queueWrite(async () => {
    const rows = await getAllPostTrainingSurveys();
    const index = rows.findIndex((row) => String(row.id) === String(id));
    if (index < 0) throw new Error('Post training survey not found.');
    const removed = rows[index];
    rows.splice(index, 1);
    await fs.writeFile(dataPath, JSON.stringify(rows, null, 2));
    return removed;
  });
}

module.exports = {
  POST_TRAINING_SURVEY_STATUSES,
  POST_TRAINING_SURVEY_DELETABLE_STATUSES,
  POST_TRAINING_SURVEY_EDITABLE_STATUSES,
  POST_TRAINING_SURVEY_UPDATE_CHANNELS,
  POST_TRAINING_SURVEY_UPDATE_OUTCOMES,
  DELIVERY_CHANNELS,
  defaultDeliveryMethods,
  getAllPostTrainingSurveys,
  getPostTrainingSurveyById,
  addPostTrainingSurvey,
  updatePostTrainingSurvey,
  deletePostTrainingSurvey,
  normalizeStoredSurvey,
  sanitizeInput,
  normalizeProgramRow,
  normalizeInstructorRow,
  normalizeEnrollmentRow,
  normalizeDeliveryMethods,
  deriveEnrollmentsFromPrograms,
  enrollmentsToPrograms,
  normalizeAssigneeHistoryRow,
  normalizeAssigneeHistory,
  buildLegacyAssigneeHistory,
  POST_TRAINING_SURVEY_ACTIVITY_LOG_MAX,
  normalizeActivityLogEntry,
  normalizeSurveyEmailActivity,
  normalizeActivityLog,
  normalizeStudentResponse,
  normalizeStudentResponseAnswer,
  normalizeAssistedCollectDraft,
  normalizeAssistedSwagDraft,
  normalizePublicInviteDraft
};
