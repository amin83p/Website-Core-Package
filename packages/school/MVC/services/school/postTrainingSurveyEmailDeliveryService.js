'use strict';

const crypto = require('crypto');
const tokenRepository = require('../../repositories/school/postTrainingSurveyAccessTokenRepository');
const responseRepository = require('../../repositories/school/postTrainingSurveyResponseRepository');
const postTrainingSurveyEmailTemplateService = require('./postTrainingSurveyEmailTemplateService');
const postTrainingSurveyActivityService = require('./postTrainingSurveyActivityService');
const postTrainingSurveyService = require('./postTrainingSurveyService');
const accessPolicyService = require('./postTrainingSurveyAccessPolicyService');
const schoolPostTrainingSurveyQuestionnaireModel = require('../../models/school/schoolPostTrainingSurveyQuestionnaireModel');
const postTrainingSurveyQuestionnaireService = require('./postTrainingSurveyQuestionnaireService');
const swagService = require('./postTrainingSurveySwagService');
const { requireDeliveryAddress } = require('../../models/school/postTrainingSurveyDeliveryAddress');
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

function surveyFulfillmentLocked(survey) {
  return postTrainingSurveyService.isSurveyFulfillmentLocked(survey?.status);
}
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
  const amount = Number(days);
  const ms = (Number.isFinite(amount) ? amount : 0) * 86400000;
  // Use millisecond math so fractional days (e.g. draft TTL of 1/48 ≈ 30 minutes) work.
  if (Number.isNaN(date.getTime())) return new Date(Date.now() + ms).toISOString();
  return new Date(date.getTime() + ms).toISOString();
}

function readRecipientEmails(person) {
  const entries = Array.isArray(person?.contact?.emails) ? person.contact.emails : [];
  const byAddress = new Map();
  for (const value of [
    ...entries.filter((entry) => entry?.isPrimary === true).map((entry) => entry.email),
    ...entries.slice().reverse().map((entry) => entry?.email || entry)
  ]) {
    const email = text(value);
    if (/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(email) && !byAddress.has(email.toLowerCase())) {
      byAddress.set(email.toLowerCase(), email);
    }
  }
  if (byAddress.size) return [...byAddress.values()];
  const legacy = text(schoolPersonAccessService.readPersonEmail(person || {}));
  return /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(legacy) ? [legacy] : [];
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
  const emails = readRecipientEmails(person || student);
  if (!emails.length) {
    const error = new Error('The student does not have an email address on file.');
    error.statusCode = 400;
    throw error;
  }
  return {
    emails,
    displayName: schoolPersonAccessService.formatPersonName(
      person || student || {},
      survey?.studentNameSnapshot || survey?.studentId || 'Student'
    )
  };
}

function isValidDeliveryEmail(email) {
  return /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(text(email));
}

function selectRecipientEmails(available, requested) {
  if (requested === undefined) return available.slice(0, 1);
  if (!Array.isArray(requested) || !requested.length) {
    throw invitationError('Choose at least one recipient email address.', 400);
  }
  const accountAddresses = new Map((Array.isArray(available) ? available : []).map((email) => [email.toLowerCase(), email]));
  const byLower = new Map();
  for (const raw of requested) {
    const normalized = text(raw);
    if (!isValidDeliveryEmail(normalized)) {
      throw invitationError('Enter a valid email address for the recipient.', 400);
    }
    const key = normalized.toLowerCase();
    const resolved = accountAddresses.get(key) || normalized;
    byLower.set(key, resolved);
  }
  return [...byLower.values()];
}

function envelopeEmailPreview(preview, extras = {}) {
  const surveyLink = text(preview?.context?.SURVEY_LINK);
  const canCopy = extras.canCopy !== false;
  const canCopyLink = extras.canCopyLink != null
    ? Boolean(extras.canCopyLink)
    : (canCopy && Boolean(surveyLink));
  return {
    draftId: text(extras.draftId),
    previewOnly: extras.previewOnly === true,
    canCopy,
    canCopyLink,
    surveyLink,
    to: preview.to,
    recipientOptions: preview.recipientOptions,
    recipientEmails: preview.recipientEmails,
    subject: preview.subject,
    plainText: preview.plainText,
    html: preview.html,
    htmlBody: preview.html,
    bodyInner: preview.bodyInner,
    expiresAt: preview.expiresAt,
    timeZone: preview.timeZone,
    sendAtDefaultLocal: extras.sendAtDefaultLocal,
    templateId: extras.templateId,
    templateName: extras.templateName
  };
}

const ENGAGEMENT_ONCE_TYPES = new Set(['survey_invitation_opened', 'survey_started']);
const AUTH_FAIL_DEDUPE_MS = 60 * 1000;

function buildEngagementEntry(kind, payload) {
  if (kind === 'survey_invitation_opened') {
    return postTrainingSurveyActivityService.buildSurveyInvitationOpenedEntry(payload);
  }
  if (kind === 'survey_started') {
    return postTrainingSurveyActivityService.buildSurveyStartedEntry(payload);
  }
  if (kind === 'survey_auth_failed') {
    return postTrainingSurveyActivityService.buildSurveyAuthFailedEntry(payload);
  }
  return null;
}

function engagementAlreadyLogged(log, kind, tokenId, atIso) {
  const id = text(tokenId);
  if (!id) return true;
  const atMs = Date.parse(atIso || '') || Date.now();
  return (Array.isArray(log) ? log : []).some((entry) => {
    if (text(entry?.type) !== kind || text(entry?.email?.attemptId) !== id) return false;
    if (ENGAGEMENT_ONCE_TYPES.has(kind)) return true;
    const entryMs = Date.parse(entry?.at || '');
    return Number.isFinite(entryMs) && Math.abs(atMs - entryMs) < AUTH_FAIL_DEDUPE_MS;
  });
}

async function recordPublicSurveyEngagement(surveyId, orgId, { tokenId, kind, detail, locked } = {}) {
  const at = new Date().toISOString();
  const entry = buildEngagementEntry(kind, { tokenId, at, reason: detail, locked });
  if (!entry) return null;
  return responseRepository.updateResponse(surveyId, orgId, (current) => {
    const log = current.activityLog || [];
    if (engagementAlreadyLogged(log, kind, tokenId, at)) return null;
    return { activityLog: postTrainingSurveyActivityService.appendActivityLog(log, entry) };
  });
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
  return emailOutboxService.listEntries({
    ...deliveryQuery(orgId, surveyId),
    sortBy: 'sendAt',
    sortDir: 'desc'
  });
}

function deliveryQuery(orgId, surveyId) {
  return { orgId__eq: text(orgId), 'meta.source__eq': SOURCE, 'meta.surveyId__eq': text(surveyId) };
}

function outboxRecipients(row) {
  return Array.isArray(row.meta?.recipients) && row.meta.recipients.length
    ? row.meta.recipients.join(', ')
    : text(row.to);
}

async function getSentEmailLink({ orgId, surveyId, outboxId, reqUser, req }) {
  const survey = await getSurveyForScope(surveyId, orgId, reqUser, { ipAddress: req?.ip });
  const scope = { orgId, surveyId };
  const receipt = (await tokenRepository.listBySurvey(orgId, surveyId))
    .find((invite) => invite.outboxId === outboxId && invite.sentAt);
  let tokenId = receipt?.id;
  if (!tokenId) {
    const row = await emailOutboxService.getById(outboxId);
    const sent = row?.status === 'sent' && row.orgId === orgId
      && row.meta?.source === SOURCE && row.meta.surveyId === surveyId ? row : null;
    const activity = (survey.activityLog || []).find(({ email }) => email?.outboxId === outboxId && email.status === 'sent');
    tokenId = sent?.meta?.tokenId || activity?.email?.attemptId;
  }
  const invite = tokenId ? await tokenRepository.getById(tokenId, scope) : null;
  const rawToken = invite ? await tokenRepository.revealToken(invite) : '';
  if (!rawToken) throw invitationError('The link for this sent email is unavailable.', 404);
  return buildSurveyLink(rawToken, req, reqUser);
}

function isLegacyPending(survey) {
  return !surveyFulfillmentLocked(survey) && survey?.completionSource === 'student_submission'
    && survey.studentResponse?.swagOffer?.status === 'pending';
}

function isFinalized(survey) {
  if (isLegacyPending(survey)) return false;
  if (postTrainingSurveyService.hasPendingSwagCompletion(survey)) return false;
  return survey?.status === 'completed' || Boolean(survey?.studentResponse?.submittedAt);
}

function canIssueInvitation(survey) {
  return Boolean(survey) && !surveyFulfillmentLocked(survey) && !isFinalized(survey);
}

function publicDraft(survey) {
  if (!isLegacyPending(survey)) return survey.publicInviteDraft;
  const response = survey.studentResponse;
  return {
    revision: '', questionnaireVersion: response.questionnaireVersion, answers: response.answers,
    pendingResponse: response, swagItemIds: response.swagOffer.itemIds, swagDraft: null
  };
}

function studentQuestionnaireCommitted(survey) {
  return Boolean(publicDraft(survey)?.pendingResponse);
}

function storedAnswersMatchCommitted(pendingResponse, studentResponse, questionnaire) {
  if (!pendingResponse || !studentResponse) return false;
  if (Number(pendingResponse.questionnaireVersion) !== Number(studentResponse.questionnaireVersion)) {
    return false;
  }
  const previous = normalizePartialSurveyAnswers({ answers: pendingResponse.answers }, questionnaire);
  const incoming = normalizePartialSurveyAnswers({ answers: studentResponse.answers }, questionnaire);
  return oldAnswersMatch(previous, incoming, questionnaire);
}

function reopenLegacyPending(survey) {
  return isLegacyPending(survey)
    ? { status: 'in_progress', completedAt: '', completionSource: '', studentResponse: null, publicInviteDraft: publicDraft(survey) }
    : {};
}

async function getDeliveryStatus({ orgId, surveyId, survey = null, historyPage = 1 } = {}) {
  const rows = await listDeliveryRows(orgId, surveyId);
  const completed = isFinalized(survey);
  const sentRows = rows.filter((row) => text(row.status).toLowerCase() === 'sent');
  const pendingRows = rows.filter((row) => ['queued', 'sending'].includes(text(row.status).toLowerCase()));
  const failedRows = rows.filter((row) => text(row.status).toLowerCase() === 'failed');
  const cancelledRows = rows.filter((row) => text(row.status).toLowerCase() === 'cancelled');
  const history = new Map();
  for (const entry of survey?.activityLog || []) {
    const email = entry.email;
    if (email?.status !== 'sent' || !email.outboxId) continue;
    history.set(email.outboxId, {
      id: email.outboxId, recipient: text(email.recipient), subject: text(email.subject), sentAt: text(email.sentAt || entry.at)
    });
  }
  for (const invite of await tokenRepository.listBySurvey(orgId, surveyId)) {
    if (!invite.sentAt || !invite.outboxId) continue;
    history.set(invite.outboxId, {
      id: invite.outboxId, recipient: text(invite.recipient), subject: text(invite.subject), sentAt: text(invite.sentAt)
    });
  }
  for (const row of sentRows) history.set(row.id, {
    id: row.id, recipient: outboxRecipients(row), subject: text(row.subject), sentAt: text(row.sentAt)
  });
  const sentHistory = [...history.values()].sort((a, b) => b.sentAt.localeCompare(a.sentAt) || b.id.localeCompare(a.id));
  const totalPages = Math.max(1, Math.ceil(sentHistory.length / 20));
  const currentPage = Math.min(totalPages, Math.max(1, Number.parseInt(historyPage, 10) || 1));
  return {
    sentCount: sentHistory.length,
    pendingCount: pendingRows.length,
    failedCount: failedRows.length,
    cancelledCount: cancelledRows.length,
    completed,
    canSend: canIssueInvitation(survey),
    sentHistory: sentHistory.slice((currentPage - 1) * 20, currentPage * 20),
    historyPagination: { currentPage, totalPages },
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
  if (!canIssueInvitation(survey)) {
    const error = new Error('This survey is closed or complete and another invitation cannot be sent.');
    error.statusCode = 409;
    error.deliveryStatus = await getDeliveryStatus({ orgId, surveyId, survey });
    throw error;
  }
}

async function buildPreview({
  survey,
  orgId,
  reqUser,
  req,
  template,
  rawToken,
  expiresAt,
  validityDays = DEFAULT_EXPIRY_DAYS,
  requestedRecipients,
  forInAppPreview = true
}) {
  const recipient = await resolveRecipient(survey, reqUser);
  const recipientEmails = selectRecipientEmails(recipient.emails, requestedRecipients);
  const timeZone = resolveTimeZone(reqUser);
  const orgName = await resolveOrgName(orgId, reqUser);
  const baseUrl = resolveOrigin(req, reqUser);
  // Rendered previews must use the origin currently serving the page. The
  // configured public URL may point at a production host while staff are
  // previewing locally, which makes otherwise valid upload URLs appear broken.
  const previewOrigin = resolveRequestOrigin(req) || baseUrl;
  const schoolEmailTemplateService = require('./schoolEmailTemplateService');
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
  let preview;
  if (forInAppPreview) {
    preview = await schoolEmailTemplateService.renderPreviewForInApp({
      serviceKey: template.serviceKey,
      subsectionKey: template.subsectionKey,
      input: template,
      reqUser: { ...(reqUser || {}), baseUrl: previewOrigin, appBaseUrl: previewOrigin },
      overrides: context,
      previewOrigin
    });
  } else {
    const { prepareEmailHtmlForDelivery } = requireCoreModuleRaw('MVC/utils/brandedEmailLayout');
    preview = schoolEmailTemplateService.renderPreview({
      serviceKey: template.serviceKey,
      subsectionKey: template.subsectionKey,
      input: template,
      reqUser: { ...(reqUser || {}), baseUrl, appBaseUrl: baseUrl },
      overrides: context,
      previewOrigin: ''
    });
    preview = {
      ...preview,
      html: prepareEmailHtmlForDelivery(preview.html, baseUrl)
    };
  }
  return {
    ...preview,
    to: recipientEmails.join(', '),
    recipientEmails,
    recipientOptions: recipient.emails,
    recipientName: recipient.displayName,
    context,
    expiresAt,
    timeZone
  };
}

async function resolvePreviewInvitationToken(survey, accessPolicy) {
  const active = survey.activePublicInvitation;
  const id = active?.id || survey.studentResponse?.completionTokenId;
  const stored = id ? await tokenRepository.getById(id, { orgId: survey.orgId, surveyId: survey.id }) : null;
  const issuedAt = active?.activatedAt || stored?.issuedAt;
  const expiresAt = issuedAt ? accessPolicyService.computeEffectiveExpiry(issuedAt, accessPolicy.validityDays)
    : addDays(new Date().toISOString(), accessPolicy.validityDays);
  const rawToken = stored && stored.status !== 'revoked' && Date.parse(expiresAt) > Date.now()
    ? await tokenRepository.revealToken(stored) : '';
  return { rawToken: rawToken || 'preview', expiresAt, canCopy: Boolean(rawToken) };
}

async function prepareEmailPreview({ surveyId, orgId, reqUser, req, templateId } = {}) {
  const survey = await getSurveyForScope(surveyId, orgId, reqUser, { ipAddress: req?.ip });
  const template = await getActiveTemplate(templateId, orgId, reqUser);
  const accessPolicy = await accessPolicyService.getPolicyForOrg(orgId);
  const invitation = await resolvePreviewInvitationToken(survey, accessPolicy);
  const expiresAt = invitation.expiresAt;
  const preview = await buildPreview({
    survey,
    orgId,
    reqUser,
    req,
    template,
    rawToken: invitation.rawToken,
    expiresAt,
    validityDays: accessPolicy.validityDays
  });
  return envelopeEmailPreview(preview, {
    draftId: '',
    previewOnly: true,
    canCopy: invitation.canCopy,
    canCopyLink: invitation.canCopy,
    templateId: template.id,
    templateName: template.name,
    sendAtDefaultLocal: requireCoreModuleRaw('MVC/utils/scheduleSendAtUtils').defaultSendAtLocalFromNow(preview.timeZone, 60)
  });
}

async function prepareEmail({ surveyId, orgId, reqUser, req, templateId } = {}) {
  const survey = await getSurveyForScope(surveyId, orgId, reqUser, { ipAddress: req?.ip });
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
  return envelopeEmailPreview(preview, {
    draftId: prepared.id,
    canCopy: true,
    canCopyLink: true,
    templateId: template.id,
    templateName: template.name,
    sendAtDefaultLocal: requireCoreModuleRaw('MVC/utils/scheduleSendAtUtils').defaultSendAtLocalFromNow(preview.timeZone, 60)
  });
}

async function appendEmailActivity({ surveyId, orgId, payload, reqUser } = {}) {
  const entry = postTrainingSurveyActivityService.buildSurveyEmailActivityEntry(payload, reqUser);
  return responseRepository.updateResponse(surveyId, orgId, (current) => {
    const log = current.activityLog || [];
    if (log.some(({ email }) => email?.outboxId === payload.outboxId && email?.status === payload.status)) return null;
    return { activityLog: postTrainingSurveyActivityService.appendActivityLog(log, entry) };
  });
}

function invitationError(message, statusCode = 409) {
  return Object.assign(new Error(message), { statusCode });
}

async function getTrackedSurvey(orgId, surveyId) {
  return schoolDataService.getDataById('postTrainingSurveys', surveyId, { activeOrgId: orgId });
}

function isNewerInvitation(candidate, current) {
  return !current || candidate.activatedAt > current.activatedAt
    || (candidate.activatedAt === current.activatedAt && candidate.id > current.id);
}

async function activateInvitation(orgId, surveyId, invitation) {
  return responseRepository.updateResponse(surveyId, orgId, (current) => {
    if ((!canIssueInvitation(current) && current.activePublicInvitation) || surveyFulfillmentLocked(current)) {
      return null;
    }
    if (isFinalized(current) && current.studentResponse?.completionTokenId !== invitation.id) return null;
    if (!isNewerInvitation(invitation, current.activePublicInvitation)) return null;
    return { ...reopenLegacyPending(current), activePublicInvitation: invitation };
  });
}

async function reconcileSentInvitation(survey) {
  if (!canIssueInvitation(survey)) return survey;
  const [latest] = await emailOutboxService.listEntries({
    ...deliveryQuery(survey.orgId, survey.id), status__eq: 'sent', sortBy: 'sentAt', sortDir: 'desc', limit: 1
  }, { sort: { sentAt: -1, 'meta.tokenId': -1 } });
  const id = text(latest?.meta?.tokenId);
  if (!id || id === survey.activePublicInvitation?.id) return survey;
  const row = await tokenRepository.getById(id, { orgId: survey.orgId, surveyId: survey.id });
  const activatedAt = text(row?.sentAt || latest.sentAt);
  if (!['issued', 'queued', 'completed'].includes(row?.status) || !Number.isFinite(Date.parse(activatedAt))) return survey;
  const invitation = { id, activatedAt };
  if (!isNewerInvitation(invitation, survey.activePublicInvitation)) return survey;
  return await activateInvitation(survey.orgId, survey.id, invitation)
    || await getTrackedSurvey(survey.orgId, survey.id);
}

async function activateCopiedEmail({ surveyId, orgId, reqUser, req, draftId }) {
  const survey = await getSurveyForScope(surveyId, orgId, reqUser, { ipAddress: req?.ip });
  if (!canIssueInvitation(survey)) throw invitationError('This survey is closed or complete.');
  let draft = await tokenRepository.getById(draftId, { orgId, surveyId });
  if (draft?.status === 'prepared' && Date.parse(draft.draftExpiresAt) > Date.now()) {
    draft = await tokenRepository.promotePrepared(draft.id, {
      issuedAt: new Date().toISOString(), draftExpiresAt: ''
    }, { orgId, surveyId, status: 'copied' });
  }
  if (draft?.status !== 'copied') throw invitationError('This email preview has expired or was already used. Open a new preview.');
  const reconciled = await reconcileSentInvitation(survey);
  const invitation = { id: draft.id, activatedAt: draft.issuedAt };
  const saved = await activateInvitation(orgId, surveyId, invitation);
  const current = saved || await getTrackedSurvey(orgId, surveyId);
  if (!canIssueInvitation(reconciled) || !canIssueInvitation(current) || current.activePublicInvitation?.id !== draft.id) {
    throw invitationError('This copied invitation is no longer current. Open a new email preview.');
  }
  return { activated: true };
}

async function canDispatchInvitation(row) {
  const orgId = text(row.orgId);
  const surveyId = text(row.meta?.surveyId);
  const survey = await getTrackedSurvey(orgId, surveyId);
  if (!canIssueInvitation(survey)) return false;
  const invite = await tokenRepository.getById(row.meta.tokenId, { orgId, surveyId });
  return ['queued', 'issued'].includes(invite?.status) && !invite.sentAt;
}

async function sendPreparedEmail({ surveyId, orgId, reqUser, req, draftId, sendNow, sendAtLocal, notes, recipientEmails, personalProfileId } = {}) {
  const prepared = await tokenRepository.getById(draftId, { orgId, surveyId });
  if (!prepared || prepared.status !== 'prepared' || (prepared.draftExpiresAt && new Date(prepared.draftExpiresAt).getTime() <= Date.now())) {
    const error = new Error('Survey email preview has expired or was already used.');
    error.statusCode = 409;
    throw error;
  }
  const rawToken = await tokenRepository.revealToken(prepared);
  if (!rawToken) throw new Error('Survey email token could not be restored.');
  const survey = await getSurveyForScope(surveyId, orgId, reqUser, { ipAddress: req?.ip });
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
    validityDays: accessPolicy.validityDays,
    requestedRecipients: recipientEmails,
    forInAppPreview: false
  });
  const route = personalProfileId
    ? await requireCoreModule('MVC/services/emailDeliveryService').authorizeSurvey(req, orgId, personalProfileId, sendNow)
    : {};
  const dedupeKey = `pts-email::${text(orgId)}::${text(surveyId)}::${text(prepared.id)}`;
  await tokenRepository.promotePrepared(prepared.id, {
    recipient: preview.to,
    expiresAt,
    draftExpiresAt: ''
  }, { orgId, surveyId, status: 'queued' });
  const outbox = await emailOutboxService.enqueue({
    ...route,
    orgId: text(orgId),
    to: preview.recipientEmails[0],
    subject: preview.subject,
    text: preview.plainText,
    html: preview.html,
    sendAt,
    dedupeKey,
    meta: {
      source: SOURCE,
      purpose: PURPOSE,
      recipients: preview.recipientEmails,
      actor: { userId: reqUser?.id || '' },
      surveyId: text(surveyId),
      attemptId: text(prepared.id),
      templateId: text(template.id),
      templateName: text(template.name),
      tokenId: text(prepared.id)
    }
  });
  if (!outbox) throw new Error('Email was not queued.');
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
  try {
    await postTrainingSurveyService.recordEmailOutreachFromPlatform(surveyId, orgId, reqUser, {
      notes,
      ipAddress: req?.ip
    });
  } catch (error) {
    console.error('Unable to record Post Training Survey email outreach update.', error.message);
  }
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
  if (text(row?.meta?.source) !== SOURCE || !text(row.orgId) || !text(row.meta.surveyId)) return null;
  const recipient = outboxRecipients(row);
  if (status === 'sent' && row.meta.tokenId && Number.isFinite(Date.parse(row.sentAt))) {
    const invite = await tokenRepository.recordSent(row.meta.tokenId, {
      orgId: row.orgId, surveyId: row.meta.surveyId, outboxId: row.id,
      recipient, subject: row.subject, sentAt: row.sentAt
    });
    if (invite && invite.status !== 'revoked') {
      await activateInvitation(row.orgId, row.meta.surveyId, { id: invite.id, activatedAt: text(invite.sentAt) });
    }
  }
  return appendEmailActivity({
    surveyId: row?.meta?.surveyId,
    orgId: row?.orgId,
    reqUser: constants.SYSTEM_CONTEXT,
    payload: {
      attemptId: row?.meta?.attemptId,
      outboxId: row?.id,
      templateId: row?.meta?.templateId || row?.templateId,
      templateName: row?.meta?.templateName,
      recipient,
      subject: row?.subject,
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
  const { policy } = scope;
  if (isFinalized(scope.survey)) {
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
  const organizationContext = { activeOrgId: row.orgId };
  let survey = await getTrackedSurvey(row.orgId, row.surveyId);
  if (!survey || text(survey.orgId) !== text(row.orgId)) {
    const error = new Error('Survey record not found.');
    error.statusCode = 404;
    throw error;
  }
  if (row.status === 'revoked' || surveyFulfillmentLocked(survey)) throw unavailableInvitation();
  survey = await reconcileSentInvitation(survey);
  if (!survey.activePublicInvitation) {
    const legacyRows = await tokenRepository.listBySurvey(row.orgId, row.surveyId);
    const completionId = survey.studentResponse?.completionTokenId;
    const legacy = legacyRows.find((candidate) => (
      completionId ? candidate.id === completionId : candidate.status === 'issued' && (!candidate.outboxId || candidate.sentAt)
    ));
    if (legacy?.id !== row.id || !['issued', 'completed'].includes(row.status)) throw unavailableInvitation();
    const activatedAt = text(legacy.sentAt || legacy.issuedAt || legacy.createdAt);
    if (!Number.isFinite(Date.parse(activatedAt))) throw unavailableInvitation();
    survey = await activateInvitation(row.orgId, row.surveyId, { id: row.id, activatedAt })
      || await getTrackedSurvey(row.orgId, row.surveyId);
  }
  if (survey?.activePublicInvitation?.id !== row.id || surveyFulfillmentLocked(survey)) {
    throw unavailableInvitation();
  }
  const policy = await accessPolicyService.getPolicyForOrg(row.orgId);
  const effectiveExpiresAt = accessPolicyService.computeEffectiveExpiry(survey.activePublicInvitation.activatedAt, policy.validityDays);
  const scope = { row, survey, policy, effectiveExpiresAt, organizationContext };
  if (!hasCurrentInvitation(scope)) throw unavailableInvitation();
  try {
    await recordPublicSurveyEngagement(row.surveyId, row.orgId, {
      tokenId: row.id,
      kind: 'survey_invitation_opened'
    });
  } catch (error) {
    console.error('Unable to record Post Training Survey link open.', error.message);
  }
  return scope;
}

function unavailableInvitation() {
  return invitationError('Survey link has expired or is no longer available.', 410);
}

function assertPublicSurveyIsAvailable(scope) {
  if (!hasCurrentInvitation(scope) || !canIssueInvitation(scope.survey)) throw unavailableInvitation();
}

function hasCurrentInvitation(scope) {
  return scope.survey?.activePublicInvitation?.id === scope.row.id
    && scope.row.status !== 'revoked' && !surveyFulfillmentLocked(scope.survey)
    && Date.parse(scope.effectiveExpiresAt) > Date.now();
}

function isCompleted({ survey }) {
  return isFinalized(survey);
}

function assertDraftWrite(scope, current, revision) {
  if (!hasCurrentInvitation({ ...scope, survey: current })) throw unavailableInvitation();
  if (isFinalized(current)) throw invitationError('This survey has already been completed.');
  if (text(publicDraft(current)?.revision) !== text(revision)) {
    throw invitationError('Your saved progress changed. Reload the page and try again.');
  }
}

function hasPendingSwag(scope) {
  const draft = publicDraft(scope.survey);
  return hasCurrentInvitation(scope) && !isCompleted(scope) && Boolean(draft?.pendingResponse && draft.swagItemIds?.length);
}

function isPublicSessionVerified(scope, req, token) {
  return scope.policy.authentication.enabled !== true || accessPolicyService.isSessionVerified(req, token);
}

function publicResponseUrl(token) {
  return `${PUBLIC_RESPONSE_PATH}${encodeURIComponent(token)}`;
}

function normalizePartialSurveyAnswers(body, questionnaire) {
  const byId = new Map((questionnaire?.questions || []).map((question) => [text(question.id), question]));
  const out = new Map();
  for (const row of Array.isArray(body?.answers) ? body.answers : []) {
    const questionId = text(row?.questionId);
    const question = byId.get(questionId);
    if (!question || (row.answerType && row.answerType !== 'draft' && row.answerType !== question.answerType)) continue;
    let value = text(row?.value).slice(0, 4000);
    if (!value && question.answerType === 'rating_10') {
      const mark = Number(row?.mark);
      if (Number.isFinite(mark) && mark >= 1 && mark <= 10) value = String(Math.round(mark));
    }
    if (!value) continue;
    if (question.answerType === 'rating_10' && !/^(?:[1-9]|10)$/.test(value)) continue;
    if (question.answerType === 'yes_no' && !['yes', 'no'].includes(value)) continue;
    if (question.answerType === 'single_choice' && !question.options.some((option) => option.value === value)) continue;
    out.set(questionId, {
      questionId,
      answerType: question.answerType,
      value,
      comment: text(row?.comment).slice(0, 4000)
    });
  }
  return [...out.values()];
}

async function resolveAssigneeContact(survey, organizationContext) {
  let email = '';
  const personId = text(survey?.assigneePersonId);
  if (personId) {
    for (const reqUser of [organizationContext, constants.SYSTEM_CONTEXT]) {
      try {
        const person = await schoolPersonAccessService.getPersonById({
          reqUser,
          personId,
          requireSchoolRole: false
        });
        email = text(schoolPersonAccessService.readPersonEmail(person));
        if (email) break;
      } catch (_) {
        email = '';
      }
    }
  }
  return { email };
}

async function resolvePublicIdentity(scope) {
  const { survey, organizationContext } = scope;
  let student = null;
  try {
    student = await schoolDataService.getDataById('students', survey?.studentId, organizationContext);
    if (student && text(student.orgId) && text(student.orgId) !== text(scope.row.orgId)) student = null;
  } catch (_) {
    student = null;
  }
  const personId = resolveRecipientPersonId({ survey, student });
  let person = null;
  if (personId) {
    try {
      person = await schoolPersonAccessService.getPersonById({ reqUser: organizationContext, personId });
    } catch (_) {
      person = null;
    }
  }
  return { person, student };
}

async function verifyPublicSurvey({ token, submittedValues = {}, req } = {}) {
  const scope = await loadPublicSurveyScope(token);
  const pendingSwag = hasPendingSwag(scope);
  if (isCompleted(scope) && !pendingSwag) {
    return { surveyId: scope.survey.id, verified: true, alreadyCompleted: true };
  }
  if (!pendingSwag) assertPublicSurveyIsAvailable(scope);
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
    try {
      await recordPublicSurveyEngagement(scope.row.surveyId, scope.row.orgId, {
        tokenId: scope.row.id,
        kind: 'survey_auth_failed',
        detail: 'Required identity information is unavailable for verification.'
      });
    } catch (logError) {
      console.error('Unable to record Post Training Survey verification failure.', logError.message);
    }
    const error = new Error('The survey cannot verify your identity because the required information is unavailable.');
    error.statusCode = 422;
    throw error;
  }
  if (!comparison.ok) {
    const failure = await accessPolicyService.recordFailedAttempt(token, sessionId);
    try {
      await recordPublicSurveyEngagement(scope.row.surveyId, scope.row.orgId, {
        tokenId: scope.row.id,
        kind: 'survey_auth_failed',
        locked: failure.locked === true,
        detail: comparison.reason === 'unavailable'
          ? 'Required identity information is unavailable for verification.'
          : 'The information provided could not be verified.'
      });
    } catch (logError) {
      console.error('Unable to record Post Training Survey verification failure.', logError.message);
    }
    const error = new Error(failure.locked
      ? 'Too many unsuccessful verification attempts. Please try again later.'
      : 'The information provided could not be verified.');
    error.statusCode = failure.locked ? 429 : 401;
    error.retryAt = failure.lockedUntil;
    throw error;
  }
  await accessPolicyService.clearFailedAttempts(token, sessionId);
  await accessPolicyService.markSessionVerified(req, token);
  try {
    await recordPublicSurveyEngagement(scope.row.surveyId, scope.row.orgId, {
      tokenId: scope.row.id,
      kind: 'survey_started'
    });
  } catch (error) {
    console.error('Unable to record Post Training Survey start.', error.message);
  }
  return {
    surveyId: scope.survey.id,
    verified: true,
    authenticationRequired: true,
    verifiedUntil: new Date(Date.now() + accessPolicyService.VERIFICATION_SESSION_MS).toISOString()
  };
}

function finalizeResponse(current, row, response, swagOffer = null) {
  const completedAt = new Date().toISOString();
  const studentResponse = { ...response, submittedAt: completedAt, completionTokenId: row.id, swagOffer };
  return {
    status: 'completed',
    completedAt,
    completionSource: 'student_submission',
    studentResponse,
    publicInviteDraft: null,
    assistedCollectDraft: null,
    activityLog: postTrainingSurveyActivityService.appendActivityLog(
      current.activityLog, buildCompletionActivityEntry(current, completedAt, studentResponse)
    ),
    audit: { ...current.audit, lastUpdateUser: 'STUDENT', lastUpdateDateTime: completedAt }
  };
}

function assertVerified(scope, req, token) {
  if (!isPublicSessionVerified(scope, req, token)) {
    throw invitationError('Verify your identity before continuing with this survey.', 403);
  }
}

async function completePublicSurvey(token, req, body = {}) {
  const scope = await loadPublicSurveyScope(token);
  const { row, policy, survey } = scope;
  assertVerified(scope, req, token);
  if (isCompleted(scope)) return completionResult(scope, token, true);
  const questionnaire = await loadQuestionnaireForOrg(row.orgId);
  const studentResponse = postTrainingSurveyQuestionnaireService.validateSubmissionPayload(questionnaire, body);
  const committed = publicDraft(survey)?.pendingResponse;
  if (committed) {
    if (!storedAnswersMatchCommitted(committed, studentResponse, questionnaire)) {
      throw invitationError('Your survey answers are already saved and cannot be changed.', 403);
    }
    return completionResult(scope, token, hasPendingSwag(scope));
  }
  const candidates = survey.offerSwagAfterCompletion && swagService.surveyMeetsSwagMinimum(policy, studentResponse)
    ? await swagService.listAvailableItems(row.orgId, survey.eligibleSwagIds)
    : [];
  const savedAt = studentResponse.submittedAt;
  const saved = await responseRepository.updateResponse(survey.id, row.orgId, (current) => {
    if (isFinalized(current) && hasCurrentInvitation({ ...scope, survey: current })) return null;
    assertDraftWrite(scope, current, body.revision);
    const itemIds = current.offerSwagAfterCompletion
      ? candidates.map(({ id }) => id).filter((id) => current.eligibleSwagIds.includes(id))
      : [];
    if (!itemIds.length) return finalizeResponse(current, row, studentResponse);
    const previousChoice = publicDraft(current)?.swagDraft;
    return {
      ...reopenLegacyPending(current),
      status: 'in_progress',
      publicInviteDraft: {
        revision: crypto.randomUUID(), savedAt,
        questionnaireVersion: studentResponse.questionnaireVersion,
        answers: studentResponse.answers, pendingResponse: studentResponse, swagItemIds: itemIds,
        swagDraft: itemIds.includes(previousChoice?.itemId) ? previousChoice : null
      },
      audit: { ...current.audit, lastUpdateUser: 'STUDENT', lastUpdateDateTime: savedAt }
    };
  });
  if (saved) return completionResult({ ...scope, survey: saved }, token, false);
  const latest = await loadPublicSurveyScope(token);
  if (isCompleted(latest)) return completionResult(latest, token, true);
  throw unavailableInvitation();
}

async function completionResult(scope, token, alreadyCompleted) {
  const { row, survey } = scope;
  if (isCompleted(scope) && !alreadyCompleted) {
    try {
      await tokenRepository.completeByToken(token, { completedAt: survey.completedAt, invitationId: row.id });
    } catch (error) {
      console.error('Unable to update the invitation for a completed Post Training Survey.', error.message);
    }
  }
  const responseUrl = publicResponseUrl(token);
  return {
    surveyId: row.surveyId,
    alreadyCompleted,
    completedAt: survey.completedAt || '',
    overallMark: survey.studentResponse?.overallMark ?? publicDraft(survey)?.pendingResponse?.overallMark ?? null,
    nextUrl: hasPendingSwag(scope) ? `${responseUrl}/swag` : responseUrl
  };
}

async function getPublicSwagContext(token, req) {
  const scope = await loadPublicSurveyScope(token);
  if (!hasPendingSwag(scope) || !isPublicSessionVerified(scope, req, token)) return null;
  const draft = publicDraft(scope.survey);
  const questionnaire = await loadQuestionnaireForOrg(scope.row.orgId);
  const questionnaireChanged = postTrainingSurveyQuestionnaireService.buildPublicQuestionnairePayload(questionnaire).version
    !== draft.pendingResponse.questionnaireVersion;
  if (questionnaireChanged) {
    const assigneeContact = await resolveAssigneeContact(scope.survey, scope.organizationContext);
    return { questionnaireReviewRequired: true, assigneeContact };
  }
  const itemIds = scope.survey.offerSwagAfterCompletion && swagService.surveyMeetsSwagMinimum(scope.policy, draft.pendingResponse)
    ? draft.swagItemIds.filter((id) => scope.survey.eligibleSwagIds.includes(id))
    : [];
  return {
    items: await swagService.listAvailableItems(scope.row.orgId, itemIds),
    overallMark: draft.pendingResponse.overallMark,
    draftRevision: draft.revision,
    draftSwag: draft.swagDraft
  };
}

async function submitPublicSwag(token, req, body = {}) {
  const scope = await loadPublicSurveyScope(token);
  const { row, survey } = scope;
  assertVerified(scope, req, token);
  const nextUrl = publicResponseUrl(token);
  if (isCompleted(scope)) return { nextUrl };
  const swag = await getPublicSwagContext(token, req);
  if (!swag || swag.questionnaireReviewRequired) {
    throw invitationError('Contact your training team before completing the SWAG step.');
  }
  const selection = body.skip === true || !swag.items.length ? null : swagService.buildSelection(swag.items, body);
  const deliveryAddress = selection ? requireDeliveryAddress(body.deliveryAddress) : null;
  const saved = await responseRepository.updateResponse(survey.id, row.orgId, (current) => {
    if (isFinalized(current) && hasCurrentInvitation({ ...scope, survey: current })) return null;
    assertDraftWrite(scope, current, body.revision);
    const draft = publicDraft(current);
    if (!draft?.pendingResponse || draft.revision !== swag.draftRevision) throw invitationError('Review your latest survey answers.');
    if (selection && (!current.offerSwagAfterCompletion || !current.eligibleSwagIds.includes(selection.itemId))) {
      throw invitationError('The selected item is no longer available for this survey.');
    }
    return finalizeResponse(current, row, draft.pendingResponse, {
      itemIds: draft.swagItemIds, status: selection ? 'selected' : 'skipped', selection,
      deliveryAddress, deliveryAddressVersion: 0, resolvedAt: new Date().toISOString()
    });
  });
  if (saved) await completionResult({ ...scope, survey: saved }, token, false);
  return { nextUrl };
}

async function savePublicSwagDraft(token, req, body = {}) {
  const scope = await loadPublicSurveyScope(token);
  assertVerified(scope, req, token);
  const swag = await getPublicSwagContext(token, req);
  if (!swag || swag.questionnaireReviewRequired) {
    throw invitationError('Contact your training team before choosing SWAG.');
  }
  const item = swag.items.find(({ id }) => id === text(body.itemId));
  if (!item) throw invitationError('Choose an available item.');
  const sizeId = text(body.sizeId) || (item.sizes.length === 1 ? item.sizes[0].id : '');
  const colorId = text(body.colorId) || (item.colors.length === 1 ? item.colors[0].id : '');
  if ((sizeId && !item.sizes.some(({ id }) => id === sizeId)) || (colorId && !item.colors.some(({ id }) => id === colorId))) {
    throw invitationError('Choose an available size and color.');
  }
  const revision = crypto.randomUUID();
  const savedAt = new Date().toISOString();
  const deliveryAddress = body.deliveryAddress === undefined
    ? undefined
    : requireDeliveryAddress(body.deliveryAddress, { partial: true });
  await responseRepository.updateResponse(scope.survey.id, scope.row.orgId, (current) => {
    assertDraftWrite(scope, current, body.revision);
    const draft = publicDraft(current);
    if (!draft?.pendingResponse || draft.revision !== swag.draftRevision
      || !current.offerSwagAfterCompletion || !current.eligibleSwagIds.includes(item.id)) {
      throw invitationError('The selected item is no longer available for this survey.');
    }
    return {
      ...reopenLegacyPending(current),
      publicInviteDraft: {
        ...draft, revision, savedAt,
        swagDraft: {
          itemId: item.id, sizeId, colorId, showAddressPage: body.showAddressPage === true,
          deliveryAddress: deliveryAddress ?? draft.swagDraft?.deliveryAddress ?? null, savedAt
        }
      }
    };
  });
  return { revision, savedAt };
}

async function savePublicSurveyProgress(token, req, body = {}) {
  const scope = await loadPublicSurveyScope(token);
  const { row, survey } = scope;
  assertVerified(scope, req, token);
  if (studentQuestionnaireCommitted(survey)) {
    throw invitationError('Your survey answers are already saved and cannot be changed.', 403);
  }
  const questionnaire = postTrainingSurveyQuestionnaireService.buildPublicQuestionnairePayload(
    await loadQuestionnaireForOrg(row.orgId)
  );
  if (Number(body.questionnaireVersion) !== questionnaire.version) throw invitationError('The survey questions were updated. Reload the page.');
  const answers = normalizePartialSurveyAnswers(body, questionnaire);
  const savedAt = new Date().toISOString();
  const revision = crypto.randomUUID();
  await responseRepository.updateResponse(survey.id, row.orgId, (current) => {
    assertDraftWrite(scope, current, body.revision);
    const previous = publicDraft(current);
    const unchanged = previous?.pendingResponse?.questionnaireVersion === questionnaire.version
      && oldAnswersMatch(previous.pendingResponse.answers, answers, questionnaire);
    return {
      ...reopenLegacyPending(current),
      status: 'in_progress',
      publicInviteDraft: {
        ...previous, revision, questionnaireVersion: questionnaire.version, answers, savedAt,
        pendingResponse: unchanged ? previous.pendingResponse : null
      },
      audit: { ...current.audit, lastUpdateUser: 'STUDENT', lastUpdateDateTime: savedAt }
    };
  });
  return { savedAt, revision, answered: answers.length, total: questionnaire.questions.length };
}

function oldAnswersMatch(previous, answers, questionnaire) {
  const byId = new Map(normalizePartialSurveyAnswers({ answers: previous }, questionnaire)
    .map((answer) => [answer.questionId, answer]));
  return byId.size === answers.length && answers.every((answer) => {
    const saved = byId.get(answer.questionId);
    return saved?.value === answer.value && saved.comment === answer.comment;
  });
}

async function getPublicResponseContext(token, req) {
  const scope = await loadPublicSurveyScope(token);
  const { row, survey, policy, organizationContext } = scope;
  const authenticationRequired = policy.authentication.enabled === true;
  const verified = isPublicSessionVerified(scope, req, token);
  const completed = isCompleted(scope);
  const pendingSwag = hasPendingSwag(scope);
  const studentQuestionnaireLocked = verified && !completed && studentQuestionnaireCommitted(survey);
  const showAssigneeContact = completed;
  let questionnaire = null;
  if (verified && !completed) {
    const orgQuestionnaire = await loadQuestionnaireForOrg(row.orgId);
    questionnaire = postTrainingSurveyQuestionnaireService.buildPublicQuestionnairePayload(orgQuestionnaire);
  }
  const existingResponse = survey.studentResponse && typeof survey.studentResponse === 'object'
    ? survey.studentResponse
    : null;
  const swagOffer = completed && verified && existingResponse?.completionTokenId === row.id ? existingResponse.swagOffer : null;
  const inviteDraft = !completed && verified ? publicDraft(survey) : null;
  const assigneeContact = showAssigneeContact
    ? await resolveAssigneeContact(survey, organizationContext)
    : null;
  let draftAnswers = [];
  let answerSource = [];
  if (inviteDraft) {
    answerSource = inviteDraft.answers?.length
      ? inviteDraft.answers
      : (inviteDraft.pendingResponse?.answers || []);
  }
  if (!answerSource.length && !completed && survey?.studentResponse?.answers?.length) {
    answerSource = survey.studentResponse.answers;
  }
  if (!answerSource.length && !completed && survey?.assistedCollectDraft?.answers?.length) {
    answerSource = survey.assistedCollectDraft.answers;
  }
  if (answerSource.length) {
    const orgQuestionnaire = await loadQuestionnaireForOrg(row.orgId);
    const questionnairePayload = questionnaire
      || postTrainingSurveyQuestionnaireService.buildPublicQuestionnairePayload(orgQuestionnaire);
    draftAnswers = normalizePartialSurveyAnswers({ answers: answerSource }, questionnairePayload);
  }
  if (verified && questionnaire && !completed) {
    try {
      await recordPublicSurveyEngagement(row.surveyId, row.orgId, {
        tokenId: row.id,
        kind: 'survey_started'
      });
    } catch (error) {
      console.error('Unable to record Post Training Survey start.', error.message);
    }
  }
  return {
    survey: {
      studentName: verified ? text(survey.studentNameSnapshot) : ''
    },
    expired: false,
    completed,
    authenticationRequired,
    verified,
    pendingSwag,
    studentQuestionnaireLocked,
    showAssigneeContact,
    assigneeContact,
    questionnaire,
    overallMark: completed && verified ? existingResponse?.overallMark ?? null : null,
    swagSelection: swagOffer?.selection ?? null,
    swagDeliveryAddressSaved: Boolean(swagOffer?.deliveryAddress),
    verificationFields: accessPolicyService.getVerificationFields(policy),
    draftRevision: inviteDraft?.revision || '',
    draftAnswers
  };
}

module.exports = {
  SOURCE,
  PURPOSE,
  DEFAULT_EXPIRY_DAYS,
  PUBLIC_RESPONSE_PATH,
  getDeliveryStatus,
  getSentEmailLink,
  prepareEmail,
  prepareEmailPreview,
  sendPreparedEmail,
  activateCopiedEmail,
  canDispatchInvitation,
  syncOutboxStatus,
  verifyPublicSurvey,
  completePublicSurvey,
  getPublicSwagContext,
  submitPublicSwag,
  getPublicQuestionnairePayload,
  getPublicResponseContext,
  savePublicSurveyProgress,
  savePublicSwagDraft,
  appendEmailActivity,
  buildSurveyLink,
  resolveRecipientPersonId,
  selectRecipientEmails,
  isValidDeliveryEmail,
  recordPublicSurveyEngagement,
  studentQuestionnaireCommitted
};
