'use strict';

const profiles = require('./emailProviderProfileService');
const graph = require('./microsoftMailService');
const resend = require('./resendEmailService');
const { idsEqual } = require('../utils/idAdapter');
const { SYSTEM_CONTEXT } = require('../../config/constants');

function serviceSender(credentials) {
  const address = String(credentials?.fromEmail || '').trim();
  if (!address) throw new Error('Configure a default service email on this provider profile.');
  profiles.validateSenderDomain(address, credentials.verifiedDomains);
  return address;
}

function sessionIdentity(session, credentials, userId) {
  const device = session?.deviceFingerprint;
  const account = device?.microsoftMail;
  const idle = Number(session?.idleTimeoutMinutes);
  const now = Date.now();
  if (credentials.provider !== graph.GRAPH || !credentials.allowPersonal ||
      !account?.reference || device.authProvider !== 'microsoft' || session.impersonatedByUserId ||
      session.status !== 'active' || !idsEqual(session.userId, userId) ||
      !idsEqual(session.currentOrgId, credentials.orgId) || !(Date.parse(session.absoluteExpiry) > now) ||
      (idle > 0 && !(Date.parse(session.lastActivityAt) + idle * 60000 > now)) ||
      account.tenantId !== credentials.tenantId ||
      !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(account.objectId) ||
      !/^[^@\s]+@[^@\s]+$/.test(account.email) ||
      account.email.split('@')[1] !== credentials.staffDomain) {
    throw new Error('Sign in with your authorized Microsoft 365 account to use personal sending.');
  }
  return account;
}

// Only the staff survey outreach action offers a personal send. Notification,
// password reset, scheduled and generic template APIs cannot opt into it.
async function surveySenderOptions(req, orgId) {
  const result = { profiles: [] };
  if (!idsEqual(req.user?.activeOrgId, orgId)) return result;
  const repository = require('../repositories/emailProviderProfileRepository');
  const rows = await repository.list({ scope: { canViewAll: true },
    query: { orgId__eq: orgId, isActive__eq: true, limit: 500, page: 1 } });
  for (const row of rows) {
    if (!idsEqual(row.orgId, orgId) || row.isActive === false) continue;
    const route = row.mailSettings?.routes?.surveys;
    if (route) result.defaultFrom = route === 'default' ? row.defaultFromEmail : route;
    else if (row.isDefault && !result.defaultFrom) result.defaultFrom = row.defaultFromEmail;
    if (row.provider !== graph.GRAPH || !row.allowPersonal) continue;
    try {
      const account = sessionIdentity(req.userSession, graph.resolveProfile(row), req.user.id);
      result.profiles.push({ id: row.id, label: row.label, email: account.email });
    } catch { /* A service-only send remains available. */ }
  }
  return result;
}

async function authorizeSurvey(req, orgId, profileId, sendNow) {
  if (sendNow !== true || !profileId || !idsEqual(req.user?.activeOrgId, orgId)) {
    throw new Error('Only an immediate survey invitation can use your Microsoft mailbox.');
  }
  const credentials = await profiles.resolveProviderCredentials(orgId, profileId);
  const account = sessionIdentity(req.userSession, credentials, req.user.id);
  return {
    providerProfileId: credentials.providerProfileId,
    personalSend: { reference: account.reference, userId: req.user.id, profileId: credentials.providerProfileId,
      clientId: credentials.clientId, orgId, expiresAt: Date.now() + 15 * 60 * 1000 }
  };
}

async function recheckSurvey(row, credentials) {
  const grant = row.personalSend;
  if (row.meta?.source !== 'post_training_survey' || !row.meta.tokenId || !row.meta.surveyId ||
      row.eventKey || row.templateId || !idsEqual(grant.orgId, row.orgId) ||
      !idsEqual(grant.profileId, credentials.providerProfileId) || !idsEqual(row.providerProfileId, grant.profileId) ||
      !grant.userId || !grant.reference || grant.clientId !== credentials.clientId || !(grant.expiresAt > Date.now())) {
    throw new Error('Personal mail authorization is invalid or expired. Prepare a new invitation.');
  }
  const data = require('./dataService');
  const [sessions, user] = await Promise.all([
    data.fetchData('sessions', { q: grant.userId, type: 'exact_match', searchFields: 'userId' }, SYSTEM_CONTEXT),
    data.getDataById('users', grant.userId, SYSTEM_CONTEXT)
  ]);
  const session = sessions.find(item => item.deviceFingerprint?.microsoftMail?.reference === grant.reference);
  const identity = sessionIdentity(session, credentials, grant.userId);
  if (!user?.active || user.status !== 'active') throw new Error('Personal sender account is inactive.');
  const membership = user.organizations?.find(item => idsEqual(item.orgId, row.orgId));
  const person = user.personId && await data.getDataById('persons', user.personId, SYSTEM_CONTEXT);
  const linked = person?.organizations?.find(item => idsEqual(item.orgId, row.orgId));
  if ((membership?.memberStatus ?? linked?.memberStatus) !== 'active') throw new Error('Active school membership required for personal mail.');
  return identity;
}

async function deliver(credentials, message, personal) {
  const from = serviceSender(credentials);
  const meta = { ...message.meta, providerProfileId: credentials.providerProfileId || '',
    senderMode: personal ? 'personal' : 'service' };
  const payload = { ...message, from, meta };
  const route = {
    provider: credentials.provider || 'resend', sender: personal?.email || from,
    providerProfileId: meta.providerProfileId, senderMode: meta.senderMode
  };
  try {
    let response;
    if (credentials.provider === graph.GRAPH) {
      response = await graph.send({ ...payload, credentials, personal });
    } else {
      if (personal || route.provider !== 'resend' || !credentials.apiKey) {
        throw new Error('Email provider credentials are unavailable.');
      }
      response = await resend.sendEmail({ ...payload, credentials: { apiKey: credentials.apiKey, from, logDelivery: credentials.mailSettings?.logDelivery } });
    }
    return { ...response, delivery: { ...route, requestId: response?.requestId || response?.id || '' } };
  } catch (error) {
    error.delivery = route;
    throw error;
  }
}

async function sendQueued(row, credentials, message) {
  const personal = row.personalSend ? await recheckSurvey(row, credentials) : null;
  if (personal) message.meta.actor = { userId: row.personalSend.userId, email: personal.email };
  return deliver(credentials, message, personal);
}

module.exports = { serviceSender, surveySenderOptions, authorizeSurvey, sendQueued,
  sendService: (credentials, message) => deliver(credentials, message, null) };
