'use strict';

const crypto = require('crypto');
const tokenRepository = require('../../repositories/school/postTrainingSurveyAccessTokenRepository');
const postTrainingSurveyEmailTemplateService = require('./postTrainingSurveyEmailTemplateService');
const postTrainingSurveyActivityService = require('./postTrainingSurveyActivityService');
const postTrainingSurveyService = require('./postTrainingSurveyService');
const accessPolicyService = require('./postTrainingSurveyAccessPolicyService');
const schoolPostTrainingSurveyQuestionnaireModel = require('../../models/school/schoolPostTrainingSurveyQuestionnaireModel');
const postTrainingSurveyQuestionnaireService = require('./postTrainingSurveyQuestionnaireService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const schoolDataService = require('./schoolDataService');
const { requireCoreModule, constants } = require('./schoolCoreContracts');
const { requireCoreModule: requireCoreModuleRaw } = require('./schoolCoreModuleResolver');

const emailOutboxService = requireCoreModule('MVC/services/emailOutboxService');
const appPublicUrlService = requireCoreModule('MVC/services/appPublicUrlService');
const { resolveSendAtForSchedule } = requireCoreModuleRaw('MVC/utils/scheduleSendAtUtils');
const {
  formatInstantInTimezone,
  resolveActiveOrgTimezoneFromUser,
  resolveDefaultTimezone
} = requireCoreModuleRaw('MVC/utils/timezoneUtils');

const SOURCE = 'post_training_survey';
const PURPOSE = 'post_training_survey_email';
const DEFAULT_EXPIRY_DAYS = 14;
const PUBLIC_RESPONSE_PATH = '/school/post-training-surveys/public/respond/';

function text(value) {
  return String(value == null ? '' : value).trim();
}

function userId(reqUser) {
  return text(reqUser?.id || reqUser?.userId) || 'SYSTEM';
}

function resolveTimeZone(reqUser) {
  try {
    return resolveActiveOrgTimezoneFromUser(reqUser) || resolveDefaultTimezone();
  } catch (_) {
    return resolveDefaultTimezone();
  }
}

function resolveOrigin(req, reqUser) {
  return text(appPublicUrlService.resolvePublicSiteUrl({ req }))
    || text(reqUser?.baseUrl || reqUser?.appBaseUrl)
    || 'https://example.school';
}

function resolveRequestOrigin(req) {
  const protocol = text(req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http')
    .split(',')[0]
    .trim()
    .replace(/:$/, '');
  const host = text(req?.headers?.['x-forwarded-host'] || req?.headers?.host || req?.get?.('host'))
    .split(',')[0]
    .trim();
  return protocol && host ? `${protocol}://${host}` : '';
}

function buildSurveyLink(token, req, reqUser) {
  return `${resolveOrigin(req, reqUser).replace(/\/$/, '')}${PUBLIC_RESPONSE_PATH}${encodeURIComponent(token)}`;
}

function buildExpiryDateLabel(expiresAt, timeZone) {
  return formatInstantInTimezone(expiresAt, timeZone, {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
}

function addDays(iso, days) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return new Date(Date.now() + days * 86400000).toISOString();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString();
}

function subtractDays(iso, days) {
  const date = new Date(iso);
  const amount = Number.isFinite(Number(days)) ? Number(days) : DEFAULT_EXPIRY_DAYS;
  if (Number.isNaN(date.getTime())) return new Date(Date.now() - amount * 86400000).toISOString();
  date.setUTCDate(date.getUTCDate() - amount);
  return date.toISOString();
}

function maskRecipient(value) {
  const email = text(value);
  const at = email.indexOf('@');
  if (at <= 1) return email;
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}

async function resolveRecipient(survey, reqUser) {
  // Post Training Surveys store the school student-record ID. The email lives
  // on the linked person, so resolving the survey's student ID directly as a
  // person ID makes valid student emails look missing.
  let student = null;
  try {
    student = await schoolDataService.getDataById('students', survey?.studentId, reqUser);
  } catch (_) {
    student = null;
  }
  const personId = resolveRecipientPersonId({ survey, student });
  let person = null;
  if (personId) {
    person = await schoolPersonAccessService.getPersonById({
      reqUser,
      personId,
      requireSchoolRole: false
    });
  }
  // Keep a legacy fallback for older records that stored the person ID in
  // studentId, and accept a directly embedded student email when available.
  if (!person && text(survey?.studentId) !== personId) {
    person = await schoolPersonAccessService.getPersonById({
      reqUser,
      personId: survey?.studentId,
      requireSchoolRole: false
    });
  }
  const email = text(schoolPersonAccessService.readPersonEmail(person || {}))
    || text(schoolPersonAccessService.readPersonEmail(student || {}));
  if (!email) {
    const error = new Error('The student does not have an email address on file.');
    error.statusCode = 400;
    throw error;
  }
  return {
    email,
    person,
    displayName: schoolPersonAccessService.formatPersonName(
      person || student || {},
      survey?.studentNameSnapshot || survey?.studentId || 'Student'
    )
  };
}

function resolveRecipientPersonId({ survey = {}, student = {} } = {}) {
  return text(student?.personId || student?.personID || survey?.personId);
}

async function resolveOrgName(orgId, reqUser) {
  try {
    const canonical = text(await schoolPersonAccessService.getOrganizationName(orgId));
    if (canonical) return canonical;
  } catch (_) {
    // Continue with the organization snapshot carried by the authenticated
    // request. This is populated by the auth context even when a Mongo lookup
    // is temporarily unavailable or the organization repository is on a
    // different backend.
  }
  const targetOrgId = text(orgId);
  const display = reqUser?.activeOrgDisplay || {};
  if (!targetOrgId || !display.orgId || text(display.orgId) === targetOrgId) {
    const displayName = text(display.name || display.orgName || display.organizationName);
    if (displayName) return displayName;
  }
  const allowed = Array.isArray(reqUser?.allowedOrgs) ? reqUser.allowedOrgs : [];
  const allowedOrg = allowed.find((row) => text(row?.orgId || row?.id) === targetOrgId);
  return text(
    allowedOrg?.name
    || allowedOrg?.orgName
    || allowedOrg?.organizationName
    || reqUser?.activeOrgName
  );
}

function resolveAppName() {
  try {
    const brandingService = requireCoreModule('MVC/services/appBrandingService');
    const brand = typeof brandingService.getBrand === 'function' ? brandingService.getBrand() : {};
    return text(brand?.appName || brand?.appShortName) || 'School Portal';
  } catch (_) {
    return 'School Portal';
  }
}

async function getSurveyForScope(surveyId, orgId, reqUser, options = {}) {
  return postTrainingSurveyService.getSurveyById(surveyId, orgId, reqUser, options);
}

async function getActiveTemplate(templateId, orgId, reqUser) {
  const template = await postTrainingSurveyEmailTemplateService.getTemplateById(templateId, orgId, reqUser);
  if (!template || template.isActive === false) {
    const error = new Error('The selected email template is no longer active.');
    error.statusCode = 400;
    throw error;
  }
  return template;
}

async function listDeliveryRows(orgId, surveyId) {
  const rows = await emailOutboxService.listByMetaSource(orgId, SOURCE, {
    page: 1,
    limit: 5000,
    sortBy: 'sendAt',
    sortDir: 'desc'
  });
  return (Array.isArray(rows) ? rows : []).filter(
    (row) => text(row?.meta?.surveyId) === text(surveyId)
  );
}

async function getDeliveryStatus({ orgId, surveyId, survey = null } = {}) {
  const rows = await listDeliveryRows(orgId, surveyId);
  const completedByToken = await tokenRepository.hasCompleted(orgId, surveyId);
  const completed = completedByToken || text(survey?.status).toLowerCase() === 'completed';
  const sentRows = rows.filter((row) => text(row.status).toLowerCase() === 'sent');
  const pendingRows = rows.filter((row) => ['queued', 'sending'].includes(text(row.status).toLowerCase()));
  const failedRows = rows.filter((row) => text(row.status).toLowerCase() === 'failed');
  const cancelledRows = rows.filter((row) => text(row.status).toLowerCase() === 'cancelled');
  return {
    recipient: text(rows[0]?.to),
    recipientMasked: maskRecipient(rows[0]?.to),
    sentCount: sentRows.length,
    pendingCount: pendingRows.length,
    failedCount: failedRows.length,
    cancelledCount: cancelledRows.length,
    completed,
    canSend: !completed,
    attempts: rows.slice(0, 20).map((row) => ({
      id: text(row.id),
      status: text(row.status).toLowerCase(),
      subject: text(row.subject),
      sendAt: text(row.sendAt),
      sentAt: text(row.sentAt),
      templateId: text(row.templateId),
      templateName: text(row.meta?.templateName)
    }))
  };
}

async function assertCanSend({ orgId, surveyId, survey }) {
  const status = await getDeliveryStatus({ orgId, surveyId, survey });
  if (status.completed) {
    const error = new Error('This survey has been completed and another email cannot be sent.');
    error.statusCode = 409;
    error.deliveryStatus = status;
    throw error;
  }
  return status;
}

async function buildPreview({ survey, orgId, reqUser, req, template, rawToken, expiresAt, validityDays = DEFAULT_EXPIRY_DAYS }) {
  const recipient = await resolveRecipient(survey, reqUser);
  const timeZone = resolveTimeZone(reqUser);
  const orgName = await resolveOrgName(orgId, reqUser);
  const baseUrl = resolveOrigin(req, reqUser);
  // Rendered previews must use the origin currently serving the page. The
  // configured public URL may point at a production host while staff are
  // previewing locally, which makes otherwise valid upload URLs appear broken.
  const previewOrigin = resolveRequestOrigin(req) || baseUrl;
  const context = {
    STUDENT_NAME: recipient.displayName || text(survey.studentNameSnapshot) || text(survey.studentId),
    STUDENT_FIRST_NAME: (recipient.displayName || text(survey.studentNameSnapshot) || 'Student').split(/\s+/)[0],
    SURVEY_LINK: buildSurveyLink(rawToken, req, reqUser),
    LINK_EXPIRES_DATE: buildExpiryDateLabel(expiresAt, timeZone),
    LINK_EXPIRES_DAYS: String(validityDays),
    ORG_NAME: orgName || text(reqUser?.activeOrgName) || 'Your organization',
    APP_NAME: resolveAppName(),
    ASSIGNEE_NAME: text(survey.assigneeNameSnapshot) || 'Your training team',
    SURVEY_ID: text(survey.id)
  };
  const preview = await require('./schoolEmailTemplateService').renderPreviewForInApp({
    serviceKey: template.serviceKey,
    subsectionKey: template.subsectionKey,
    input: template,
    reqUser: { ...(reqUser || {}), baseUrl: previewOrigin, appBaseUrl: previewOrigin },
    overrides: context,
    previewOrigin
  });
  return {
    ...preview,
    to: recipient.email,
    recipientName: recipient.displayName,
    context,
    expiresAt,
    timeZone
  };
}

async function prepareEmail({ surveyId, orgId, reqUser, req, templateId } = {}) {
  const survey = await getSurveyForScope(surveyId, orgId, reqUser);
  await assertCanSend({ orgId, surveyId, survey });
  const template = await getActiveTemplate(templateId, orgId, reqUser);
  const accessPolicy = await accessPolicyService.getPolicyForOrg(orgId);
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const expiresAt = addDays(new Date().toISOString(), accessPolicy.validityDays);
  const prepared = await tokenRepository.create({
    orgId,
    surveyId,
    token: rawToken,
    status: 'prepared',
    templateId: template.id,
    templateName: template.name,
    recipient: '',
    expiresAt,
    draftExpiresAt: addDays(new Date().toISOString(), 1 / 48),
    audit: { createUser: userId(reqUser), createDateTime: new Date().toISOString() }
  });
  const preview = await buildPreview({
    survey,
    orgId,
    reqUser,
    req,
    template,
    rawToken,
    expiresAt,
    validityDays: accessPolicy.validityDays
  });
  await tokenRepository.updateById(prepared.id, { recipient: preview.to }, { orgId, surveyId });
  return {
    draftId: prepared.id,
    templateId: template.id,
    templateName: template.name,
    to: preview.to,
    subject: preview.subject,
    plainText: preview.plainText,
    // Keep both names during the transition. The survey modal consumes `html`,
    // while older callers and the send pipeline use `htmlBody`.
    html: preview.html,
    htmlBody: preview.html,
    bodyInner: preview.bodyInner,
    expiresAt,
    timeZone: preview.timeZone,
    sendAtDefaultLocal: requireCoreModuleRaw('MVC/utils/scheduleSendAtUtils').defaultSendAtLocalFromNow(preview.timeZone, 60)
  };
}

async function appendEmailActivity({ surveyId, orgId, payload, reqUser } = {}) {
  const current = await schoolDataService.getDataById('postTrainingSurveys', surveyId, constants.SYSTEM_CONTEXT);
  if (!current || text(current.orgId) !== text(orgId)) return null;
  const currentLog = Array.isArray(current.activityLog) ? current.activityLog : [];
  const duplicate = currentLog.some((entry) => (
    text(entry?.email?.outboxId) === text(payload?.outboxId)
      && text(entry?.email?.status).toLowerCase() === text(payload?.status).toLowerCase()
  ));
  if (duplicate) return current;
  const entry = postTrainingSurveyActivityService.buildSurveyEmailActivityEntry(payload, reqUser);
  const activityLog = postTrainingSurveyActivityService.appendActivityLog(currentLog, entry);
  const actorId = userId(reqUser);
  return schoolDataService.updateData('postTrainingSurveys', surveyId, {
    activityLog,
    audit: {
      ...(current.audit || {}),
      lastUpdateUser: actorId,
      lastUpdateDateTime: new Date().toISOString()
    }
  }, constants.SYSTEM_CONTEXT);
}

async function sendPreparedEmail({ surveyId, orgId, reqUser, req, draftId, sendNow, sendAtLocal } = {}) {
  const prepared = await tokenRepository.getById(draftId, { orgId, surveyId });
  if (!prepared || prepared.status !== 'prepared' || (prepared.draftExpiresAt && new Date(prepared.draftExpiresAt).getTime() <= Date.now())) {
    const error = new Error('Survey email preview has expired or was already used.');
    error.statusCode = 409;
    throw error;
  }
  const rawToken = await tokenRepository.revealToken(prepared);
  if (!rawToken) throw new Error('Survey email token could not be restored.');
  const survey = await getSurveyForScope(surveyId, orgId, reqUser);
  await assertCanSend({ orgId, surveyId, survey });
  const template = await getActiveTemplate(prepared.templateId, orgId, reqUser);
  const accessPolicy = await accessPolicyService.getPolicyForOrg(orgId);
  const timeZone = resolveTimeZone(reqUser);
  const sendAt = resolveSendAtForSchedule({ sendAtLocal, sendNow, timeZone });
  const expiresAt = addDays(sendAt, accessPolicy.validityDays);
  const preview = await buildPreview({
    survey,
    orgId,
    reqUser,
    req,
    template,
    rawToken,
    expiresAt,
    validityDays: accessPolicy.validityDays
  });
  const dedupeKey = `pts-email::${text(orgId)}::${text(surveyId)}::${text(prepared.id)}`;
  const outbox = await emailOutboxService.enqueue({
    orgId: text(orgId),
    to: preview.to,
    subject: preview.subject,
    text: preview.plainText,
    html: preview.html,
    sendAt,
    dedupeKey,
    meta: {
      source: SOURCE,
      purpose: PURPOSE,
      surveyId: text(surveyId),
      attemptId: text(prepared.id),
      templateId: text(template.id),
      templateName: text(template.name),
      tokenId: text(prepared.id)
    }
  });
  if (!outbox) throw new Error('Email was not queued.');
  await tokenRepository.promotePrepared(prepared.id, {
    outboxId: outbox.id,
    recipient: preview.to,
    issuedAt: new Date().toISOString(),
    expiresAt,
    draftExpiresAt: ''
  }, { orgId, surveyId });
  await appendEmailActivity({
    surveyId,
    orgId,
    reqUser,
    payload: {
      attemptId: prepared.id,
      outboxId: outbox.id,
      templateId: template.id,
      templateName: template.name,
      recipient: preview.to,
      status: sendNow ? 'queued' : 'scheduled',
      sendAt
    }
  });
  return {
    outboxId: outbox.id,
    draftId: prepared.id,
    to: preview.to,
    subject: preview.subject,
    sendAt,
    sendNow: Boolean(sendNow),
    expiresAt
  };
}

async function syncOutboxStatus(row, status, errorMessage = '') {
  if (text(row?.meta?.source) !== SOURCE) return null;
  return appendEmailActivity({
    surveyId: row?.meta?.surveyId,
    orgId: row?.orgId,
    reqUser: constants.SYSTEM_CONTEXT,
    payload: {
      attemptId: row?.meta?.attemptId,
      outboxId: row?.id,
      templateId: row?.meta?.templateId || row?.templateId,
      templateName: row?.meta?.templateName,
      recipient: row?.to,
      status,
      sendAt: row?.sendAt,
      sentAt: row?.sentAt,
      error: errorMessage
    }
  });
}

function buildCompletionActivityEntry(survey, at, studentResponse) {
  const from = text(survey?.status).toLowerCase() || 'new';
  const mark = studentResponse && Number.isFinite(studentResponse.overallMark)
    ? studentResponse.overallMark
    : null;
  const detail = mark == null
    ? 'Student submitted the survey response.'
    : `Student submitted the survey response. Overall mark: ${mark}/10.`;
  return {
    at,
    type: 'survey_response',
    actorUserId: 'STUDENT',
    actorName: 'Student',
    title: 'Survey completed',
    detail,
    changes: [{ path: 'status', label: 'Status', type: 'changed', from, to: 'Completed' }]
  };
}

async function loadQuestionnaireForOrg(orgId) {
  return schoolPostTrainingSurveyQuestionnaireModel.getQuestionnaireForOrg(orgId);
}

function assertPublicCanAccessQuestionnaire(scope, req, token) {
  const { row, survey, policy } = scope;
  if (row.status === 'completed' || text(survey.status).toLowerCase() === 'completed') {
    const error = new Error('This survey has already been completed.');
    error.statusCode = 410;
    throw error;
  }
  assertPublicSurveyIsAvailable(scope);
  if (policy.authentication.enabled === true && !accessPolicyService.isSessionVerified(req, token)) {
    const error = new Error('Verify your identity before accessing the survey.');
    error.statusCode = 403;
    throw error;
  }
}

async function getPublicQuestionnairePayload(token, req) {
  const scope = await loadPublicSurveyScope(token);
  assertPublicCanAccessQuestionnaire(scope, req, token);
  const questionnaire = await loadQuestionnaireForOrg(scope.row.orgId);
  return {
    questionnaire: postTrainingSurveyQuestionnaireService.buildPublicQuestionnairePayload(questionnaire)
  };
}

async function loadPublicSurveyScope(token) {
  const row = await tokenRepository.getByToken(token);
  if (!row) {
    const error = new Error('Survey link is invalid.');
    error.statusCode = 404;
    throw error;
  }
  const survey = await schoolDataService.getDataById('postTrainingSurveys', row.surveyId, constants.SYSTEM_CONTEXT);
  if (!survey || text(survey.orgId) !== text(row.orgId)) {
    const error = new Error('Survey record not found.');
    error.statusCode = 404;
    throw error;
  }
  const policy = await accessPolicyService.getPolicyForOrg(row.orgId);
  const effectiveExpiresAt = row.issuedAt
    ? accessPolicyService.computeEffectiveExpiry(row.issuedAt, policy.validityDays)
    : row.expiresAt;
  return { row, survey, policy, effectiveExpiresAt };
}

function assertPublicSurveyIsAvailable(scope) {
  const { row, effectiveExpiresAt } = scope;
  if (row.status !== 'issued' || !effectiveExpiresAt || new Date(effectiveExpiresAt).getTime() <= Date.now()) {
    const error = new Error('Survey link has expired or is no longer available.');
    error.statusCode = 410;
    throw error;
  }
}

async function resolvePublicIdentity(scope) {
  const { survey } = scope;
  let student = null;
  try {
    student = await schoolDataService.getDataById('students', survey?.studentId, constants.SYSTEM_CONTEXT);
    if (student && text(student.orgId) && text(student.orgId) !== text(scope.row.orgId)) student = null;
  } catch (_) {
    student = null;
  }
  const personId = resolveRecipientPersonId({ survey, student });
  let person = null;
  if (personId) {
    try {
      person = await schoolDataService.getDataById('persons', personId, constants.SYSTEM_CONTEXT);
    } catch (_) {
      person = null;
    }
  }
  return { person, student };
}

async function verifyPublicSurvey({ token, submittedValues = {}, req } = {}) {
  const scope = await loadPublicSurveyScope(token);
  if (scope.row.status === 'completed' || text(scope.survey.status).toLowerCase() === 'completed') {
    return { surveyId: scope.survey.id, verified: true, alreadyCompleted: true };
  }
  assertPublicSurveyIsAvailable(scope);
  if (scope.policy.authentication.enabled !== true) {
    return { surveyId: scope.survey.id, verified: true, authenticationRequired: false };
  }
  if (accessPolicyService.isSessionVerified(req, token)) {
    return { surveyId: scope.survey.id, verified: true, authenticationRequired: true };
  }
  const sessionId = req?.sessionID || req?.session?.id || 'anonymous';
  const attempt = await accessPolicyService.getAttemptState(token, sessionId);
  if (accessPolicyService.isLocked(attempt)) {
    const error = new Error('Too many unsuccessful verification attempts. Please try again later.');
    error.statusCode = 429;
    error.retryAt = attempt.lockedUntil;
    throw error;
  }
  const { person, student } = await resolvePublicIdentity(scope);
  const comparison = accessPolicyService.compareIdentity(
    scope.policy,
    accessPolicyService.buildIdentityValues({ person, student }),
    submittedValues
  );
  if (comparison.reason === 'unavailable') {
    const error = new Error('The survey cannot verify your identity because the required information is unavailable.');
    error.statusCode = 422;
    throw error;
  }
  if (!comparison.ok) {
    const failure = await accessPolicyService.recordFailedAttempt(token, sessionId);
    const error = new Error(failure.locked
      ? 'Too many unsuccessful verification attempts. Please try again later.'
      : 'The information provided could not be verified.');
    error.statusCode = failure.locked ? 429 : 401;
    error.retryAt = failure.lockedUntil;
    throw error;
  }
  await accessPolicyService.clearFailedAttempts(token, sessionId);
  await accessPolicyService.markSessionVerified(req, token);
  return {
    surveyId: scope.survey.id,
    verified: true,
    authenticationRequired: true,
    verifiedUntil: new Date(Date.now() + accessPolicyService.VERIFICATION_SESSION_MS).toISOString()
  };
}

async function completePublicSurvey(token, req, body = {}) {
  const scope = await loadPublicSurveyScope(token);
  const { row, policy } = scope;
  if (row.status === 'completed') {
    return { surveyId: row.surveyId, alreadyCompleted: true, completedAt: row.completedAt };
  }
  assertPublicSurveyIsAvailable(scope);
  if (policy.authentication.enabled === true && !accessPolicyService.isSessionVerified(req, token)) {
    const error = new Error('Verify your identity before completing the survey.');
    error.statusCode = 403;
    throw error;
  }
  const questionnaire = await loadQuestionnaireForOrg(row.orgId);
  const studentResponse = postTrainingSurveyQuestionnaireService.validateSubmissionPayload(questionnaire, body);
  const completed = await tokenRepository.completeByToken(token, {
    issuedAtAfter: row.issuedAt
      ? subtractDays(new Date().toISOString(), policy.validityDays)
      : ''
  });
  if (!completed) {
    const retry = await tokenRepository.getByToken(token);
    if (retry?.status === 'completed') {
      return { surveyId: retry.surveyId, alreadyCompleted: true, completedAt: retry.completedAt };
    }
    throw new Error('Survey completion could not be recorded.');
  }
  const survey = await schoolDataService.getDataById('postTrainingSurveys', completed.surveyId, constants.SYSTEM_CONTEXT);
  if (!survey || text(survey.orgId) !== text(completed.orgId)) throw new Error('Survey record not found.');
  const completedAt = completed.completedAt || new Date().toISOString();
  const activityLog = postTrainingSurveyActivityService.appendActivityLog(
    survey.activityLog,
    buildCompletionActivityEntry(survey, completedAt, studentResponse)
  );
  await schoolDataService.updateData('postTrainingSurveys', survey.id, {
    status: 'completed',
    completedAt,
    completionSource: 'student_submission',
    studentResponse,
    activityLog,
    audit: {
      ...(survey.audit || {}),
      lastUpdateUser: 'STUDENT',
      lastUpdateDateTime: completedAt
    }
  }, constants.SYSTEM_CONTEXT);
  return {
    surveyId: survey.id,
    alreadyCompleted: false,
    completedAt,
    overallMark: studentResponse.overallMark
  };
}

async function getPublicResponseContext(token, req) {
  const { row, survey, policy, effectiveExpiresAt } = await loadPublicSurveyScope(token);
  const authenticationRequired = policy.authentication.enabled === true;
  const verified = !authenticationRequired || accessPolicyService.isSessionVerified(req, token);
  const completed = row.status === 'completed' || text(survey.status).toLowerCase() === 'completed';
  let questionnaire = null;
  if (verified && !completed) {
    const orgQuestionnaire = await loadQuestionnaireForOrg(row.orgId);
    questionnaire = postTrainingSurveyQuestionnaireService.buildPublicQuestionnairePayload(orgQuestionnaire);
  }
  const existingResponse = survey.studentResponse && typeof survey.studentResponse === 'object'
    ? survey.studentResponse
    : null;
  return {
    token: row,
    survey: {
      id: survey.id,
      studentName: text(survey.studentNameSnapshot) || 'Student',
      status: text(survey.status).toLowerCase()
    },
    expired: row.status !== 'issued' || !effectiveExpiresAt || new Date(effectiveExpiresAt).getTime() <= Date.now(),
    effectiveExpiresAt,
    validityDays: policy.validityDays,
    completed,
    authenticationRequired,
    verified,
    questionnaire,
    studentResponse: completed ? existingResponse : null,
    verificationFields: authenticationRequired
      ? policy.authentication.fields
        .map((key) => accessPolicyService.getFieldCatalog().find((field) => field.key === key))
        .filter(Boolean)
      : []
  };
}

module.exports = {
  SOURCE,
  PURPOSE,
  DEFAULT_EXPIRY_DAYS,
  PUBLIC_RESPONSE_PATH,
  getDeliveryStatus,
  prepareEmail,
  sendPreparedEmail,
  syncOutboxStatus,
  verifyPublicSurvey,
  completePublicSurvey,
  getPublicQuestionnairePayload,
  getPublicResponseContext,
  appendEmailActivity,
  buildSurveyLink,
  maskRecipient,
  resolveRecipientPersonId
};
