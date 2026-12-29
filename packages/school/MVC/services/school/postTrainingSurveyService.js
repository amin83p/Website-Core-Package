'use strict';

const schoolDataService = require('./schoolDataService');
const responseRepository = require('../../repositories/school/postTrainingSurveyResponseRepository');
const { resolveOperationAdminAccess } = require('./schoolAdminAccessService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const postTrainingSurveyActivityService = require('./postTrainingSurveyActivityService');
const postTrainingSurveyUpdateAccessService = require('./postTrainingSurveyUpdateAccessService');
const postTrainingSurveyDeleteAccessService = require('./postTrainingSurveyDeleteAccessService');
const postTrainingSurveyQuestionnaireAccessService = require('./postTrainingSurveyQuestionnaireAccessService');
const postTrainingSurveyDeliveryDefaultsPolicyModel = require('../../models/school/postTrainingSurveyDeliveryDefaultsPolicyModel');
const {
  POST_TRAINING_SURVEY_UPDATE_CHANNELS,
  POST_TRAINING_SURVEY_UPDATE_OUTCOMES
} = require('../../models/school/schoolPostTrainingSurveyModel');
const {
  POST_TRAINING_SURVEY_STATUSES,
  POST_TRAINING_SURVEY_DELETABLE_STATUSES,
  POST_TRAINING_SURVEY_EDITABLE_STATUSES,
  normalizeProgramRow,
  normalizeEnrollmentRow,
  normalizeDeliveryMethods,
  defaultDeliveryMethods,
  enrollmentsToPrograms,
  normalizeAssigneeHistory,
  normalizeAssigneeHistoryRow,
  normalizeActivityLog
} = require('../../models/school/schoolPostTrainingSurveyModel');
const { requireCoreModule } = require('./schoolCoreContracts');
const { filterSurveyEnrollmentsExcludingVoid } = require('./hubEnrollmentListingVisibilityService');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const uploadStorage = requireCoreModule('MVC/services/uploadStorageService');
const accessService = requireCoreModule('MVC/services/security');
const {
  formatInstantInTimezone,
  resolveActiveOrgTimezoneFromUser,
  resolveDefaultTimezone
} = requireCoreModule('MVC/utils/timezoneUtils');
const { SCHOOL_SECTIONS, OPERATIONS } = require('../../../config/accessConstants');

function normalizeText(value) {
  return String(value || '').trim();
}

function normalizeSwagImageUrl(value) {
  const raw = normalizeText(value);
  if (!raw) return '';
  if (/^data:image\//i.test(raw)) return raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      return new URL(raw).href;
    } catch (_) {
      return '';
    }
  }
  const candidate = /^uploads\//i.test(raw) ? `/${raw}` : raw;
  if (/^\/uploads\//i.test(candidate)) return encodeURI(candidate);
  try {
    return encodeURI(uploadStorage.normalizeReference(candidate));
  } catch (_) {
    return '';
  }
}

function swagImageReference(image) {
  return typeof image === 'string' ? image : image?.url || image?.path || image?.src;
}

function firstSwagImageUrl(row = {}) {
  const images = Array.isArray(row.images) ? row.images : [];
  const image = images.find((item) => item && typeof item === 'object' && normalizeText(swagImageReference(item)))
    || images.find((item) => typeof item === 'string' && normalizeText(item));
  return normalizeSwagImageUrl(swagImageReference(image) || row.thumbnailUrl);
}

function listSwagImages(row) {
  const images = Array.isArray(row.images) ? row.images : [];
  const gallery = images.map((image, index) => {
    const sortOrder = Number(image?.sortOrder);
    return {
      url: normalizeSwagImageUrl(swagImageReference(image)),
      mimeType: normalizeText(image?.mimeType),
      sortOrder: Number.isFinite(sortOrder) ? sortOrder : index
    };
  }).filter(({ url }) => url).sort((a, b) => a.sortOrder - b.sortOrder);
  if (gallery.length) return gallery.map(({ url, mimeType }) => ({ url, mimeType }));

  const url = normalizeSwagImageUrl(row.thumbnailUrl);
  return url ? [{ url, mimeType: '' }] : [];
}

function isSurveyFulfillmentLocked(status) {
  const token = normalizeText(status).toLowerCase();
  return token === 'closed' || token === 'swag_sent';
}

function hasDeliveryAddressLine(row) {
  const addr = row?.studentResponse?.swagOffer?.deliveryAddress;
  return Boolean(normalizeText(addr?.line1));
}

function resolveSurveyFulfillmentCapabilities(row, updateAccess = null, reqUser = null) {
  const rawStatus = normalizeText(row?.status).toLowerCase();
  const submitted = Boolean(row?.studentResponse?.submittedAt);
  const canPrintSurvey = submitted;
  const canPrintAddress = submitted
    && (rawStatus === 'completed' || rawStatus === 'swag_sent')
    && hasDeliveryAddressLine(row);
  const actorPersonId = getActorPersonId(reqUser);
  const isAssignee = postTrainingSurveyUpdateAccessService.isActiveAssignee(row, actorPersonId);
  const canStaffFulfillment = updateAccess?.canManageSurveySwagDelivery === true
    || (updateAccess?.canAddSurveyUpdate === true && isAssignee);
  const canMarkSwagSent = rawStatus === 'completed'
    && !hasPendingSwagCompletion(row)
    && canStaffFulfillment;
  return { canPrintSurvey, canPrintAddress, canMarkSwagSent };
}

function hasPendingSwagCompletion(survey) {
  if (!survey || typeof survey !== 'object') return false;
  if (isSurveyFulfillmentLocked(survey.status)) return false;
  const invite = survey.publicInviteDraft;
  if (invite && typeof invite === 'object') {
    const swagIds = Array.isArray(invite.swagItemIds) ? invite.swagItemIds : [];
    if (invite.pendingResponse && swagIds.length) return true;
  }
  const offer = survey.studentResponse?.swagOffer;
  if (survey.offerSwagAfterCompletion === false || !offer) return false;
  if (normalizeText(offer.status).toLowerCase() !== 'pending') return false;
  const itemIds = Array.isArray(offer.itemIds) ? offer.itemIds : [];
  return itemIds.length > 0 && !normalizeText(offer.selection?.itemId);
}

function effectiveSurveyStatus(survey) {
  const raw = normalizeText(survey?.status).toLowerCase();
  if (raw === 'completed' && hasPendingSwagCompletion(survey)) return 'in_progress';
  return raw || 'new';
}

function statusLabel(status) {
  const token = normalizeText(status).toLowerCase();
  if (token === 'draft') return 'Draft';
  if (token === 'in_progress') return 'In Progress';
  if (token === 'completed') return 'Completed';
  if (token === 'closed') return 'Closed';
  if (token === 'swag_sent') return 'SWAG Sent';
  if (token === 'read') return 'Read (legacy)';
  return 'New';
}

function statusPresentation(status) {
  const token = normalizeText(status).toLowerCase();
  if (token === 'draft') {
    return { chipClass: 'pts-status-chip--draft', iconClass: 'bi-pencil-square' };
  }
  if (token === 'in_progress') {
    return { chipClass: 'pts-status-chip--progress', iconClass: 'bi-hourglass-split' };
  }
  if (token === 'completed') {
    return { chipClass: 'pts-status-chip--completed', iconClass: 'bi-check-circle-fill' };
  }
  if (token === 'closed') {
    return { chipClass: 'pts-status-chip--closed', iconClass: 'bi-x-octagon-fill' };
  }
  if (token === 'swag_sent') {
    return { chipClass: 'pts-status-chip--swag-sent', iconClass: 'bi-box-seam-fill' };
  }
  if (token === 'read') {
    return { chipClass: 'pts-status-chip--read', iconClass: 'bi-check-circle-fill' };
  }
  return { chipClass: 'pts-status-chip--new', iconClass: 'bi-stars' };
}

function deliveryChannelLabel(channel) {
  const token = normalizeText(channel).toLowerCase();
  if (token === 'phone') return 'Phone';
  if (token === 'in_person') return 'In Person';
  return 'Email';
}

function assertOrgRow(row, orgId) {
  if (!row || !idsEqual(row.orgId, orgId)) {
    throw new Error('<b>Security Violation</b><br>Unauthorized organization access.');
  }
}

function getActorPersonId(user) {
  return toPublicId(user?.personId || user?.person?.id || '');
}

async function userHasReadAll(user, ipAddress = '') {
  return postTrainingSurveyQuestionnaireAccessService.evaluateSurveySectionAdminAccess(user, ipAddress);
}

function countIncludedEnrollments(enrollments) {
  return (Array.isArray(enrollments) ? enrollments : []).filter((row) => row?.included !== false).length;
}

const ASSIGN_WITHOUT_ENROLLMENT_NOTES_MESSAGE = 'Add notes describing the student’s class history or context so the assignee can handle this survey without enrollments listed in the app.';

function validateSurveyAssignEnrollmentRules(mode, includedCount, notesText) {
  if (mode !== 'assign' || includedCount >= 1) return;
  if (!normalizeText(notesText)) {
    throw new Error(ASSIGN_WITHOUT_ENROLLMENT_NOTES_MESSAGE);
  }
}

function countIncludedInstructors(programs) {
  let count = 0;
  (Array.isArray(programs) ? programs : []).forEach((program) => {
    (Array.isArray(program?.instructors) ? program.instructors : []).forEach((row) => {
      if (row?.included !== false) count += 1;
    });
  });
  return count;
}

function summarizeDeliveryMethods(methods) {
  return (Array.isArray(methods) ? methods : [])
    .filter((row) => row?.enabled !== false)
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
    .map((row) => `${deliveryChannelLabel(row.channel)} (${row.maxAttempts || 0})`)
    .join(' · ');
}

function resolveSurveyParticipantRole(row, actorPersonId) {
  const isCreator = Boolean(actorPersonId) && idsEqual(row?.createdByPersonId, actorPersonId);
  const isAssignee = Boolean(actorPersonId) && idsEqual(row?.assigneePersonId, actorPersonId);
  return {
    isCreator,
    isAssignee,
    isParticipant: isCreator || isAssignee
  };
}

function resolveSurveyListCapabilities(row, reqUser, readAll = false) {
  const actorPersonId = getActorPersonId(reqUser);
  const { isCreator, isAssignee, isParticipant } = resolveSurveyParticipantRole(row, actorPersonId);
  const canView = Boolean(readAll || isParticipant);
  const status = effectiveSurveyStatus(row);
  const editable = POST_TRAINING_SURVEY_EDITABLE_STATUSES.includes(status);
  const canManage = readAll || isParticipant;
  const terminalView = ['read', 'completed', 'closed', 'swag_sent'].includes(status);
  const canOpenSurvey = canManage && (editable || terminalView);
  return {
    canView,
    canOpen: canOpenSurvey,
    canDelete: false,
    canMarkRead: false,
    isCreator,
    isAssignee,
    isParticipant
  };
}

async function assertSurveyParticipantAccess(row, reqUser, ipAddress, canReadAll) {
  const readAll = canReadAll ?? await userHasReadAll(reqUser, ipAddress);
  if (readAll) return;
  const actorPersonId = getActorPersonId(reqUser);
  const { isParticipant } = resolveSurveyParticipantRole(row, actorPersonId);
  if (!isParticipant) {
    throw new Error('<b>Access denied</b><br>You can only access surveys you created or are assigned to.');
  }
}

function resolveSurveyDisplayTimeZone(reqUser) {
  if (!reqUser || typeof reqUser !== 'object') return resolveDefaultTimezone();
  return resolveActiveOrgTimezoneFromUser(reqUser);
}

function formatSurveyCreatedDateTimeLabel(created, reqUser) {
  if (!created) return '';
  const timeZone = resolveSurveyDisplayTimeZone(reqUser);
  const label = formatInstantInTimezone(created, timeZone, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  });
  return label === '-' ? '' : label;
}

function decorateListRow(row, capabilities = null, reqUser = null, updateAccess = null, deleteAccess = null) {
  const created = row?.audit?.createDateTime || '';
  const enrollments = Array.isArray(row?.enrollments) ? row.enrollments : [];
  const programs = Array.isArray(row?.programs) ? row.programs : [];
  const primaryProgram = enrollments[0]?.programLabel || programs[0]?.programLabel || '';
  const includedEnrollmentCount = countIncludedEnrollments(enrollments) || countIncludedInstructors(programs);
  const notesPreview = normalizeText(row?.notes).slice(0, 120);
  const caps = capabilities && typeof capabilities === 'object' ? capabilities : {};
  const displayStatus = effectiveSurveyStatus(row);
  const statusTheme = statusPresentation(displayStatus);
  return {
    ...row,
    displayStatus,
    statusLabel: statusLabel(displayStatus),
    statusChipClass: statusTheme.chipClass,
    statusIconClass: statusTheme.iconClass,
    createdDateTimeLabel: formatSurveyCreatedDateTimeLabel(created, reqUser),
    displayTimeZone: resolveSurveyDisplayTimeZone(reqUser),
    programCount: enrollments.length || programs.length,
    primaryProgramLabel: primaryProgram,
    includedEnrollmentCount,
    includedInstructorCount: includedEnrollmentCount,
    deliverySummary: summarizeDeliveryMethods(row.deliveryMethods),
    eligibleSwagCount: Array.isArray(row?.eligibleSwagIds) ? row.eligibleSwagIds.length : 0,
    notesPreview,
    canOpen: caps.canOpen === true,
    canDelete: deleteAccess?.canDeleteSurvey === true,
    canMarkRead: caps.canMarkRead === true,
    canView: caps.canView !== false,
    canAddSurveyUpdate: updateAccess?.canAddSurveyUpdate === true,
    canEditSurveyUpdateTimestamp: updateAccess?.canEditSurveyUpdateTimestamp === true,
    canManageSurveyUpdateReasons: updateAccess?.canManageSurveyUpdateReasons === true,
    canManageSurveySwagDelivery: updateAccess?.canManageSurveySwagDelivery === true,
    canAdminEditCompletedSurvey: updateAccess?.canAdminEditCompletedSurvey === true,
    ...resolveSurveyFulfillmentCapabilities(row, updateAccess, reqUser)
  };
}

async function listOrgSurveys(orgId, reqUser, filters = {}, ipAddress = '') {
  const rows = await schoolDataService.fetchAllData(
    'postTrainingSurveys',
    {},
    reqUser,
    schoolDataService.buildRouteAccessContext({ user: reqUser })
  );
  const readAll = await userHasReadAll(reqUser, ipAddress);
  const actorPersonId = getActorPersonId(reqUser);

  let scoped = (Array.isArray(rows) ? rows : []).filter((row) => idsEqual(row.orgId, orgId));
  if (!readAll) {
    if (!actorPersonId) {
      scoped = [];
    } else {
      scoped = scoped.filter((row) => (
        idsEqual(row.assigneePersonId, actorPersonId)
        || idsEqual(row.createdByPersonId, actorPersonId)
      ));
    }
  }

  const status = normalizeText(filters.status).toLowerCase();
  if (status && POST_TRAINING_SURVEY_STATUSES.includes(status)) {
    scoped = scoped.filter((row) => normalizeText(row.status).toLowerCase() === status);
  }
  const studentId = toPublicId(filters.studentId);
  if (studentId) {
    scoped = scoped.filter((row) => idsEqual(row.studentId, studentId));
  }
  const assigneePersonId = toPublicId(filters.assigneePersonId);
  if (assigneePersonId) {
    scoped = scoped.filter((row) => idsEqual(row.assigneePersonId, assigneePersonId));
  }

  scoped.sort((a, b) => {
    const aTime = String(a?.audit?.createDateTime || '');
    const bTime = String(b?.audit?.createDateTime || '');
    return bTime.localeCompare(aTime);
  });

  const decorated = [];
  for (const row of scoped) {
    const updateAccess = await postTrainingSurveyUpdateAccessService.evaluateSurveyUpdateAccess(reqUser, row, ipAddress);
    const deleteAccess = await postTrainingSurveyDeleteAccessService.evaluateSurveyDeleteAccess(reqUser, row, ipAddress);
    decorated.push(decorateListRow(
      row,
      resolveSurveyListCapabilities(row, reqUser, readAll),
      reqUser,
      updateAccess,
      deleteAccess
    ));
  }
  return decorated;
}

async function getSurveyById(id, orgId, reqUser, { enforceParticipantAccess = true, ipAddress } = {}) {
  const row = await schoolDataService.getDataById('postTrainingSurveys', id, reqUser);
  assertOrgRow(row, orgId);
  if (enforceParticipantAccess) {
    await assertSurveyParticipantAccess(row, reqUser, ipAddress);
  }
  return row;
}

async function listSurveysForStudent(orgId, studentId, reqUser, ipAddress) {
  return listOrgSurveys(orgId, reqUser, { studentId }, ipAddress);
}

async function resolvePersonDisplayName(reqUser, personId, fallback = '') {
  const id = toPublicId(personId);
  if (!id) return normalizeText(fallback);
  try {
    const person = await schoolPersonAccessService.getPersonById({ reqUser, personId: id });
    return schoolPersonAccessService.formatPersonName(person, normalizeText(fallback) || id);
  } catch (_) {
    return normalizeText(fallback) || id;
  }
}

function parseJsonField(body, key, fallback) {
  if (Array.isArray(body[key])) return body[key];
  if (typeof body[key] === 'string') {
    try {
      return JSON.parse(body[key]);
    } catch (_) {
      return fallback;
    }
  }
  return fallback;
}

function parseEnrollmentsFromBody(body = {}) {
  let raw = parseJsonField(body, 'enrollmentsJson', null);
  const fromJsonKey = Array.isArray(raw) && raw.length > 0;
  if (!fromJsonKey) {
    raw = parseJsonField(body, 'enrollments', []);
  }
  if (Array.isArray(raw) && raw.length) {
    return raw.map(normalizeEnrollmentRow);
  }
  const fallback = parseProgramsFromBody(body).flatMap((program) => (
    (program.instructors || []).map((instructor) => normalizeEnrollmentRow({
      enrollmentPeriodId: instructor.enrollmentPeriodId,
      classId: instructor.classId,
      programId: program.programId,
      programLabel: program.programLabel,
      teacherName: instructor.name,
      included: instructor.included !== false
    }))
  ));
  return fallback;
}

function enrollmentSnapshotKey(row) {
  return row.enrollmentPeriodId || JSON.stringify([row.classId, row.programId, row.teacherName]);
}

function parseProgramsFromBody(body = {}) {
  let programs = [];
  if (Array.isArray(body.programs)) programs = body.programs;
  else if (typeof body.programsJson === 'string') {
    try {
      programs = JSON.parse(body.programsJson);
    } catch (_) {
      programs = [];
    }
  }
  return (Array.isArray(programs) ? programs : []).map(normalizeProgramRow);
}

function hasDeliveryMethodsInBody(body = {}) {
  if (Array.isArray(body.deliveryMethods)) return true;
  const json = parseJsonField(body, 'deliveryMethodsJson', null);
  return Array.isArray(json);
}

function parseDeliveryMethodsFromBody(body = {}) {
  const raw = parseJsonField(body, 'deliveryMethods', null);
  if (Array.isArray(raw)) return normalizeDeliveryMethods(raw);
  const json = parseJsonField(body, 'deliveryMethodsJson', null);
  if (Array.isArray(json)) return normalizeDeliveryMethods(json);
  return defaultDeliveryMethods();
}

async function resolveDeliveryMethodsForSave(orgId, body) {
  if (hasDeliveryMethodsInBody(body)) return parseDeliveryMethodsFromBody(body);
  return postTrainingSurveyDeliveryDefaultsPolicyModel.getDeliveryMethodsForOrg(orgId);
}

function parseEligibleSwagIdsFromBody(body = {}) {
  if (Array.isArray(body.eligibleSwagIds)) return body.eligibleSwagIds;
  const token = normalizeText(body.eligibleSwagIds);
  if (token) return token.split(',').map((row) => row.trim()).filter(Boolean);
  return [];
}

function resolveSaveMode(body = {}) {
  const mode = normalizeText(body.saveMode).toLowerCase();
  if (mode === 'draft') return 'draft';
  if (mode === 'save') return 'save';
  return 'assign';
}

function resolveSurveyStatusForSave(currentStatus, mode) {
  const current = normalizeText(currentStatus).toLowerCase();
  if (mode === 'draft') return 'draft';
  if (mode === 'save') return current || 'new';
  if (current === 'in_progress') return 'in_progress';
  return 'new';
}

function assertSaveModeAllowed(currentStatus, mode, { isCreate = false } = {}) {
  const current = normalizeText(currentStatus).toLowerCase();
  if (mode === 'draft' && !isCreate && current !== 'draft') {
    throw new Error('Save Draft is only available while the survey is still a draft.');
  }
  if (mode === 'assign' && !isCreate && current !== 'draft') {
    throw new Error('Use Save to update a survey that has already been assigned.');
  }
}

function parseReassignAssigneePersonId(body = {}) {
  return toPublicId(body.reassignAssigneePersonId || body.newAssigneePersonId);
}

async function resolveAssigneeFieldsForSave({
  current = null,
  body = {},
  reqUser,
  mode = 'assign'
} = {}) {
  const currentStatus = normalizeText(current?.status).toLowerCase();
  const isDraftPhase = !current || currentStatus === 'draft' || mode === 'draft';
  const sync = normalizeAssigneeHistory(current?.assigneeHistory, {
    assigneePersonId: current?.assigneePersonId,
    assigneeNameSnapshot: current?.assigneeNameSnapshot,
    audit: current?.audit
  });
  let history = sync.history.map((row) => ({ ...row }));

  if (isDraftPhase) {
    const assigneePersonId = toPublicId(body.assigneePersonId);
    const assigneeName = assigneePersonId
      ? await resolvePersonDisplayName(reqUser, assigneePersonId, assigneePersonId)
      : '';
    if (mode === 'assign' && assigneePersonId) {
      const now = new Date().toISOString();
      history = [normalizeAssigneeHistoryRow({
        personId: assigneePersonId,
        nameSnapshot: assigneeName,
        assignedAt: now,
        disabledAt: '',
        active: true
      })];
    }
    return {
      assigneePersonId: mode === 'assign' ? assigneePersonId : (assigneePersonId || ''),
      assigneeNameSnapshot: mode === 'assign' ? assigneeName : (assigneeName || ''),
      assigneeHistory: mode === 'assign' && assigneePersonId ? history : []
    };
  }

  const currentId = toPublicId(sync.activePersonId);
  const reassignId = parseReassignAssigneePersonId(body);
  const requestedId = toPublicId(body.assigneePersonId);
  if (requestedId && !idsEqual(requestedId, currentId) && !reassignId) {
    throw new Error('To change the assignee, select a new staff member under Add another assignee.');
  }
  if (!reassignId || idsEqual(reassignId, currentId)) {
    return {
      assigneePersonId: currentId,
      assigneeNameSnapshot: sync.activeName,
      assigneeHistory: history
    };
  }

  const now = new Date().toISOString();
  history = history.map((row) => {
    if (row.active || idsEqual(row.personId, currentId)) {
      return {
        ...row,
        active: false,
        disabledAt: row.disabledAt || now
      };
    }
    return row;
  });
  const assigneeName = await resolvePersonDisplayName(reqUser, reassignId, reassignId);
  history.push(normalizeAssigneeHistoryRow({
    personId: reassignId,
    nameSnapshot: assigneeName,
    assignedAt: now,
    disabledAt: '',
    active: true
  }));
  const normalized = normalizeAssigneeHistory(history, {});
  return {
    assigneePersonId: normalized.activePersonId,
    assigneeNameSnapshot: normalized.activeName,
    assigneeHistory: normalized.history
  };
}

function assertEditableStatus(status) {
  const token = normalizeText(status).toLowerCase();
  if (!POST_TRAINING_SURVEY_EDITABLE_STATUSES.includes(token)) {
    throw new Error('This survey can no longer be edited.');
  }
}

async function buildSurveyPayload(orgId, body, reqUser, { mode = 'assign', currentStatus = '', current = null } = {}) {
  const studentId = toPublicId(body.studentId);
  if (!studentId) throw new Error('Student is required.');

  const student = await schoolDataService.getDataById('students', studentId, reqUser);
  if (!student) throw new Error('Student not found or inaccessible.');

  const isCreate = !current && !currentStatus;
  let bodyForAssignee = body;
  if (isCreate && mode === 'assign' && !toPublicId(body?.assigneePersonId)) {
    const deliveryDefaults = await postTrainingSurveyDeliveryDefaultsPolicyModel.getPolicyForOrg(orgId);
    const defaultAssigneePersonId = toPublicId(deliveryDefaults?.defaultAssigneePersonId);
    if (defaultAssigneePersonId) {
      bodyForAssignee = { ...body, assigneePersonId: defaultAssigneePersonId };
    }
  }

  const submittedEnrollments = parseEnrollmentsFromBody(body);
  const selections = new Map(submittedEnrollments.map((row) => [enrollmentSnapshotKey(row), row.included]));
  const enrollments = current ? (current.enrollments || []).map((row) => ({
    ...row,
    included: selections.get(enrollmentSnapshotKey(row)) ?? row.included
  })) : submittedEnrollments;
  const includedCount = countIncludedEnrollments(enrollments);
  if (mode === 'assign') {
    const assigneePersonId = toPublicId(bodyForAssignee.assigneePersonId);
    if (!assigneePersonId) throw new Error('Select a staff assignee for follow-up.');
    validateSurveyAssignEnrollmentRules(mode, includedCount, body.notes);
  }

  const studentName = current ? current.studentNameSnapshot : await resolvePersonDisplayName(reqUser, student.personId, studentId);
  const createdByPersonId = current ? current.createdByPersonId : getActorPersonId(reqUser);
  const createdByName = current ? current.createdByNameSnapshot : await resolvePersonDisplayName(reqUser, createdByPersonId, String(reqUser?.id || ''));
  const offerSwag = body.offerSwagAfterCompletion === true
    || body.offerSwagAfterCompletion === 'true'
    || body.offerSwagAfterCompletion === '1'
    || body.offerSwagAfterCompletion === 1;
  const eligibleSwagIds = offerSwag ? parseEligibleSwagIdsFromBody(body) : [];
  const status = currentStatus
    ? resolveSurveyStatusForSave(currentStatus, mode)
    : (mode === 'draft' ? 'draft' : 'new');

  const assigneeFields = await resolveAssigneeFieldsForSave({
    current: current || (currentStatus ? { status: currentStatus } : null),
    body: bodyForAssignee,
    reqUser,
    mode
  });

  const payload = {
    orgId,
    studentId,
    studentNameSnapshot: studentName,
    status,
    assigneePersonId: assigneeFields.assigneePersonId || '',
    assigneeNameSnapshot: assigneeFields.assigneeNameSnapshot || '',
    assigneeHistory: Array.isArray(assigneeFields.assigneeHistory) ? assigneeFields.assigneeHistory : [],
    createdByPersonId,
    createdByNameSnapshot: createdByName,
    notes: normalizeText(body.notes),
    offerSwagAfterCompletion: offerSwag,
    eligibleSwagIds,
    deliveryMethods: await resolveDeliveryMethodsForSave(orgId, body),
    enrollments
  };
  if (!currentStatus) {
    payload.readAt = '';
    payload.readByPersonId = '';
  }
  return payload;
}

async function createSurvey(orgId, body, reqUser, options = {}) {
  const mode = options.mode || resolveSaveMode(body);
  assertSaveModeAllowed('', mode, { isCreate: true });
  const userId = String(reqUser?.id || 'SYSTEM');
  const payload = await buildSurveyPayload(orgId, body, reqUser, { mode });
  const draftForLog = { ...payload, audit: { createDateTime: new Date().toISOString() } };
  const createdEntry = postTrainingSurveyActivityService.buildCreatedActivityEntry(draftForLog, reqUser);
  const activityLog = postTrainingSurveyActivityService.appendActivityLog([], createdEntry);
  return schoolDataService.addData('postTrainingSurveys', {
    ...payload,
    activityLog,
    audit: { createUser: userId, lastUpdateUser: userId }
  }, reqUser);
}

async function updateSurvey(surveyId, orgId, body, reqUser, options = {}) {
  const current = await getSurveyById(surveyId, orgId, reqUser, { ipAddress: options.ipAddress });
  assertEditableStatus(current.status);
  const mode = options.mode || resolveSaveMode(body);
  assertSaveModeAllowed(current.status, mode, { isCreate: false });
  const userId = String(reqUser?.id || 'SYSTEM');
  const payload = await buildSurveyPayload(orgId, { ...body, studentId: current.studentId }, reqUser, {
    mode,
    currentStatus: current.status,
    current
  });
  const afterRow = {
    ...current,
    ...payload,
    createdByPersonId: current.createdByPersonId,
    createdByNameSnapshot: current.createdByNameSnapshot,
    readAt: current.readAt,
    readByPersonId: current.readByPersonId
  };
  let activityLog = postTrainingSurveyActivityService.appendActivityLog(
    current.activityLog,
    postTrainingSurveyActivityService.buildUpdatedActivityEntry(current, afterRow, reqUser)
  );
  if (!idsEqual(current.assigneePersonId, afterRow.assigneePersonId)
    && normalizeText(afterRow.assigneePersonId)) {
    activityLog = postTrainingSurveyActivityService.appendActivityLog(
      activityLog,
      postTrainingSurveyActivityService.buildAssigneeChangedActivityEntry(
        afterRow.assigneeNameSnapshot,
        reqUser,
        'Assignee changed'
      )
    );
  }
  return schoolDataService.updateData('postTrainingSurveys', surveyId, {
    ...payload,
    createdByPersonId: current.createdByPersonId,
    createdByNameSnapshot: current.createdByNameSnapshot,
    readAt: current.readAt,
    readByPersonId: current.readByPersonId,
    activityLog,
    audit: { ...current.audit, lastUpdateUser: userId }
  }, reqUser);
}

async function deleteSurvey(surveyId, orgId, reqUser, ipAddress) {
  const current = await getSurveyById(surveyId, orgId, reqUser, { ipAddress });
  await postTrainingSurveyDeleteAccessService.assertCanDeleteSurvey(reqUser, current, ipAddress);
  await schoolDataService.deleteData('postTrainingSurveys', surveyId, reqUser);
  return current;
}

async function reconcileCompletedSurveyWithPendingSwag(surveyId, row, reqUser) {
  if (normalizeText(row?.status).toLowerCase() !== 'completed' || !hasPendingSwagCompletion(row)) {
    return row;
  }
  const userId = String(reqUser?.id || reqUser?.userId || 'SYSTEM');
  return schoolDataService.updateData('postTrainingSurveys', surveyId, {
    status: 'in_progress',
    completedAt: '',
    audit: { ...row.audit, lastUpdateUser: userId }
  }, reqUser);
}

async function getSurveyForEdit(surveyId, orgId, reqUser, ipAddress) {
  let row = await getSurveyById(surveyId, orgId, reqUser, { enforceParticipantAccess: false, ipAddress });
  row = await reconcileCompletedSurveyWithPendingSwag(surveyId, row, reqUser);
  const readAll = await userHasReadAll(reqUser, ipAddress);
  await assertSurveyParticipantAccess(row, reqUser, ipAddress, readAll);
  const capabilities = resolveSurveyListCapabilities(row, reqUser, readAll);
  const enrollments = await filterSurveyEnrollmentsExcludingVoid(
    Array.isArray(row.enrollments) ? row.enrollments : [],
    row.studentId,
    reqUser
  );
  const [updateAccess, deleteAccess] = await Promise.all([
    postTrainingSurveyUpdateAccessService.evaluateSurveyUpdateAccess(reqUser, row, ipAddress),
    postTrainingSurveyDeleteAccessService.evaluateSurveyDeleteAccess(reqUser, row, ipAddress)
  ]);
  return decorateListRow({
    ...row,
    enrollments,
    programs: enrollments.length ? enrollmentsToPrograms(enrollments) : row.programs,
    deliveryMethods: row.deliveryMethods || defaultDeliveryMethods()
  }, capabilities, reqUser, updateAccess, deleteAccess);
}

async function listSwagOptionsForComposer(orgId, reqUser) {
  const rows = await schoolDataService.fetchAllData('swag', {}, reqUser);
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => idsEqual(row?.orgId, orgId))
    .filter((row) => row?.available !== false)
    .map((row) => ({
      id: String(row.id || ''),
      name: normalizeText(row.name) || row.id,
      thumbnailUrl: firstSwagImageUrl(row)
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

async function markSurveyAsRead(surveyId, orgId, reqUser, ipAddress) {
  const row = await getSurveyById(surveyId, orgId, reqUser, { ipAddress });
  const status = normalizeText(row.status).toLowerCase();
  if (status !== 'new') {
    throw new Error('Only surveys with New status can be marked as read.');
  }
  const readAll = await userHasReadAll(reqUser, ipAddress);
  const actorPersonId = getActorPersonId(reqUser);
  const { isParticipant } = resolveSurveyParticipantRole(row, actorPersonId);
  if (!readAll && !isParticipant) {
    throw new Error('<b>Access denied</b><br>You cannot mark this survey as read.');
  }
  const userId = String(reqUser?.id || 'SYSTEM');
  const now = new Date().toISOString();
  const statusEntry = postTrainingSurveyActivityService.buildStatusChangedActivityEntry(
    row.status,
    'read',
    reqUser,
    now
  );
  const activityLog = postTrainingSurveyActivityService.appendActivityLog(row.activityLog, statusEntry);
  return schoolDataService.updateData('postTrainingSurveys', surveyId, {
    status: 'read',
    readAt: now,
    readByPersonId: actorPersonId || row.readByPersonId || '',
    activityLog,
    audit: { ...row.audit, lastUpdateUser: userId }
  }, reqUser);
}

async function getSurveyActivityTimeline(surveyId, orgId, reqUser, ipAddress) {
  const row = await getSurveyById(surveyId, orgId, reqUser, { ipAddress });
  const formatAt = (iso) => formatSurveyCreatedDateTimeLabel(iso, reqUser) || iso || '—';
  const timeline = postTrainingSurveyActivityService.buildSurveyActivityTimeline(row, reqUser, formatAt);
  const readById = normalizeText(row.readByPersonId);
  if (readById) {
    const readByName = await resolvePersonDisplayName(reqUser, readById, readById);
    timeline.events = timeline.events.map((event) => {
      if (event.type !== 'status_changed' || event.title !== 'Marked as read') return event;
      if (normalizeText(event.actorName) && event.actorName !== '—') return event;
      return { ...event, actorName: readByName };
    });
  }
  return timeline;
}

function buildViewerUrl(_survey) {
  return null;
}

function parseSurveyUpdateOutcome(body) {
  const outcome = normalizeText(body?.outcome).toLowerCase();
  if (!POST_TRAINING_SURVEY_UPDATE_OUTCOMES.includes(outcome)) {
    throw new Error('Invalid update outcome.');
  }
  return outcome;
}

function parseSurveyUpdateChannel(body) {
  const channel = normalizeText(body?.updateChannel).toLowerCase();
  if (!POST_TRAINING_SURVEY_UPDATE_CHANNELS.includes(channel)) {
    throw new Error('Update type is required (email, phone, phone_survey, or meeting).');
  }
  return channel;
}

function outcomeToStatus(outcome) {
  if (outcome === 'completed') return 'completed';
  if (outcome === 'closed') return 'closed';
  return 'in_progress';
}

function parseRecordedAtIso(body, canEditTimestamp) {
  const raw = normalizeText(body?.recordedAt);
  if (!canEditTimestamp || !raw) {
    return new Date().toISOString();
  }
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) {
    throw new Error('Recorded date and time is invalid.');
  }
  return new Date(ms).toISOString();
}

const EMAIL_UPDATE_BLOCKED_STATUSES = new Set(['read', 'completed', 'closed', 'swag_sent']);

async function addSurveyUpdate(surveyId, orgId, reqUser, body, ipAddress) {
  const current = await getSurveyById(surveyId, orgId, reqUser, { ipAddress });
  const access = await postTrainingSurveyUpdateAccessService.assertCanAddSurveyUpdate(reqUser, current, ipAddress);
  const updateChannel = parseSurveyUpdateChannel(body);
  let outcome = parseSurveyUpdateOutcome(body);
  if (updateChannel === 'email') {
    outcome = 'in_progress';
    const statusToken = normalizeText(current.status).toLowerCase();
    if (EMAIL_UPDATE_BLOCKED_STATUSES.has(statusToken)) {
      const error = new Error('Email outreach updates cannot be recorded after the survey has moved past In Progress.');
      error.statusCode = 403;
      throw error;
    }
  }
  const notes = normalizeText(body?.notes).slice(0, 4000);
  if (!notes) {
    throw new Error('Notes are required for a survey update.');
  }
  const recordedAt = parseRecordedAtIso(body, access.canEditSurveyUpdateTimestamp);
  const userId = String(reqUser?.id || 'SYSTEM');
  const nextStatus = outcomeToStatus(outcome);
  const fromStatus = normalizeText(current.status).toLowerCase();

  let activityLog = normalizeActivityLog(current.activityLog);
  const updateEntry = postTrainingSurveyActivityService.buildSurveyUpdateActivityEntry({
    updateChannel,
    notes,
    outcome,
    recordedAt
  }, reqUser);
  activityLog = postTrainingSurveyActivityService.appendActivityLog(activityLog, updateEntry);

  if (fromStatus !== nextStatus) {
    const statusEntry = postTrainingSurveyActivityService.buildStatusChangedActivityEntry(
      fromStatus,
      nextStatus,
      reqUser,
      new Date().toISOString()
    );
    activityLog = postTrainingSurveyActivityService.appendActivityLog(activityLog, statusEntry);
  }

  const patch = {
    status: nextStatus,
    activityLog,
    audit: { ...current.audit, lastUpdateUser: userId }
  };
  if (nextStatus === 'completed') {
    patch.readAt = normalizeText(current.readAt) || recordedAt;
    patch.readByPersonId = normalizeText(current.readByPersonId) || getActorPersonId(reqUser);
  }

  await schoolDataService.updateData('postTrainingSurveys', surveyId, patch, reqUser);
  if (outcome === 'closed') {
    const tokenRepository = require('../../repositories/school/postTrainingSurveyAccessTokenRepository');
    await tokenRepository.revokeActiveInvitationsForSurvey(orgId, surveyId);
  }
  return getSurveyForEdit(surveyId, orgId, reqUser, ipAddress);
}

async function markSurveyAsSwagSent(surveyId, orgId, reqUser, ipAddress) {
  const row = await getSurveyById(surveyId, orgId, reqUser, { ipAddress });
  const status = normalizeText(row.status).toLowerCase();
  if (status !== 'completed') {
    throw new Error('Only completed surveys can be marked as SWAG Sent.');
  }
  if (hasPendingSwagCompletion(row)) {
    throw new Error('Complete the SWAG selection before marking SWAG as sent.');
  }
  const updateAccess = await postTrainingSurveyUpdateAccessService.evaluateSurveyUpdateAccess(
    reqUser,
    row,
    ipAddress
  );
  const fulfillment = resolveSurveyFulfillmentCapabilities(row, updateAccess, reqUser);
  if (!fulfillment.canMarkSwagSent) {
    const error = new Error('<b>Access denied</b><br>You cannot mark this survey as SWAG Sent.');
    error.statusCode = 403;
    throw error;
  }
  const userId = String(reqUser?.id || 'SYSTEM');
  const actorPersonId = getActorPersonId(reqUser);
  const now = new Date().toISOString();
  const statusEntry = postTrainingSurveyActivityService.buildStatusChangedActivityEntry(
    row.status,
    'swag_sent',
    reqUser,
    now
  );
  const activityLog = postTrainingSurveyActivityService.appendActivityLog(row.activityLog, statusEntry);
  await schoolDataService.updateData('postTrainingSurveys', surveyId, {
    status: 'swag_sent',
    swagSentAt: now,
    swagSentByPersonId: actorPersonId || row.swagSentByPersonId || '',
    activityLog,
    audit: { ...row.audit, lastUpdateUser: userId }
  }, reqUser);
  const tokenRepository = require('../../repositories/school/postTrainingSurveyAccessTokenRepository');
  await tokenRepository.revokeActiveInvitationsForSurvey(orgId, surveyId);
  return getSurveyForEdit(surveyId, orgId, reqUser, ipAddress);
}

async function buildSurveyPrintContext(surveyId, orgId, reqUser, ipAddress, { mode = 'survey' } = {}) {
  const survey = await getSurveyForEdit(surveyId, orgId, reqUser, ipAddress);
  if (mode === 'address') {
    if (!survey.canPrintAddress) {
      const error = new Error('A completed survey with a delivery address is required to print the address.');
      error.statusCode = 403;
      throw error;
    }
  } else if (!survey.canPrintSurvey) {
    const error = new Error('This survey has no submitted student response to print.');
    error.statusCode = 403;
    throw error;
  }
  const postTrainingSurveyAssistedResponseService = require('./postTrainingSurveyAssistedResponseService');
  const postTrainingSurveySwagDeliveryService = require('./postTrainingSurveySwagDeliveryService');
  const displayStudentResponse = await postTrainingSurveyAssistedResponseService.buildStaffDisplayStudentResponse(survey);
  const surveyForSwagImage = displayStudentResponse
    ? { ...survey, studentResponse: displayStudentResponse }
    : survey;
  const selectedSwagImage = await postTrainingSurveySwagDeliveryService.getSelectedSwagImage(
    surveyForSwagImage,
    reqUser
  );
  const appBrandingService = requireCoreModule('MVC/services/appBrandingService');
  const logoUrl = normalizeText(appBrandingService.getBrand()?.logoUrl);
  const includedEnrollments = (Array.isArray(survey.enrollments) ? survey.enrollments : [])
    .filter((row) => row?.included !== false)
    .map((row) => ({
      classTitle: normalizeText(row.classTitle) || normalizeText(row.classId) || '—',
      programLabel: normalizeText(row.programLabel) || normalizeText(row.programId) || '—',
      teacherName: normalizeText(row.teacherName) || '—',
      termLabel: normalizeText(row.termLabel) || '—'
    }));
  const eligibleSwagIds = survey.offerSwagAfterCompletion === false
    ? []
    : (Array.isArray(survey.eligibleSwagIds) ? survey.eligibleSwagIds : [])
      .map((id) => String(id || '').trim())
      .filter(Boolean);
  let assignedSwagItems = [];
  if (eligibleSwagIds.length) {
    const swagRows = await schoolDataService.fetchAllData('swag', {}, reqUser);
    const byId = new Map(
      (Array.isArray(swagRows) ? swagRows : [])
        .filter((row) => idsEqual(row?.orgId, orgId))
        .map((row) => [String(row.id || ''), normalizeText(row.name) || String(row.id || '')])
    );
    const selectedId = normalizeText(displayStudentResponse?.swagOffer?.selection?.itemId);
    assignedSwagItems = eligibleSwagIds.map((id) => ({
      id,
      name: byId.get(id) || id,
      selected: selectedId && idsEqual(selectedId, id)
    }));
  }
  const printedByName = await resolvePersonDisplayName(
    reqUser,
    getActorPersonId(reqUser),
    schoolPersonAccessService.formatPersonName(reqUser?.person, reqUser?.name || 'Staff')
  );
  return {
    survey,
    displayStudentResponse,
    selectedSwagImage,
    logoUrl,
    assigneeName: normalizeText(survey.assigneeNameSnapshot) || '—',
    surveyNotes: normalizeText(survey.notes),
    includedEnrollments,
    assignedSwagItems,
    printedAtLabel: formatSurveyCreatedDateTimeLabel(new Date().toISOString(), reqUser),
    printedByName
  };
}

async function recordEmailOutreachFromPlatform(surveyId, orgId, reqUser, { notes, ipAddress } = {}) {
  const survey = await getSurveyById(surveyId, orgId, reqUser, { ipAddress });
  await postTrainingSurveyUpdateAccessService.assertCanAddSurveyUpdate(reqUser, survey, ipAddress);
  const at = new Date().toISOString();
  const entry = postTrainingSurveyActivityService.buildSurveyUpdateActivityEntry({
    updateChannel: 'email', outcome: 'in_progress', recordedAt: at,
    notes: normalizeText(notes).slice(0, 4000) || 'Survey email queued from the platform.'
  }, reqUser);
  return responseRepository.updateResponse(surveyId, orgId, (current) => {
    if (isSurveyFulfillmentLocked(current.status) || normalizeText(current.status).toLowerCase() === 'completed') {
      return null;
    }
    return {
      status: 'in_progress',
      activityLog: postTrainingSurveyActivityService.appendActivityLog(current.activityLog, entry),
      audit: { ...current.audit, lastUpdateUser: reqUser?.id || reqUser?._id, lastUpdateDateTime: at }
    };
  });
}

module.exports = {
  POST_TRAINING_SURVEY_STATUSES,
  POST_TRAINING_SURVEY_DELETABLE_STATUSES,
  statusLabel,
  statusPresentation,
  hasPendingSwagCompletion,
  effectiveSurveyStatus,
  deliveryChannelLabel,
  resolveSurveyListCapabilities,
  assertSurveyParticipantAccess,
  listOrgSurveys,
  getSurveyById,
  listSurveysForStudent,
  createSurvey,
  updateSurvey,
  deleteSurvey,
  getSurveyForEdit,
  listSwagOptionsForComposer,
  firstSwagImageUrl,
  listSwagImages,
  markSurveyAsRead,
  markSurveyAsSwagSent,
  buildSurveyPrintContext,
  isSurveyFulfillmentLocked,
  resolveSurveyFulfillmentCapabilities,
  getSurveyActivityTimeline,
  addSurveyUpdate,
  recordEmailOutreachFromPlatform,
  buildViewerUrl,
  parseProgramsFromBody,
  parseEnrollmentsFromBody,
  userHasReadAll,
  decorateListRow,
  formatSurveyCreatedDateTimeLabel,
  resolveSaveMode,
  resolveSurveyStatusForSave,
  assertSaveModeAllowed,
  validateSurveyAssignEnrollmentRules,
  ASSIGN_WITHOUT_ENROLLMENT_NOTES_MESSAGE
};
