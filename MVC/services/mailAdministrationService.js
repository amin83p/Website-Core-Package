'use strict';

const { isBuiltInAdminId } = require('../models/userModel');
const organizations = require('../repositories/organizationRepository');
const repository = require('../repositories/emailProviderProfileRepository');
const { idsEqual, toPublicId } = require('../utils/idAdapter');
const graph = require('./microsoftMailService');

const categories = Object.freeze({
  reset: 'Password resets', accounts: 'Account verification', general: 'General communications',
  notifications: 'Notifications and reminders', reports: 'Reports and summaries',
  surveys: 'Training surveys', newsletters: 'News and newsletters', scheduled: 'Other scheduled mail'
});
const connectionDefaults = {
  applicationName: 'aminapp', tenantId: '29885c0c-8943-4d92-89c4-fe3dea719263',
  clientId: 'f9a7a4cd-2b5c-491e-a87d-f854ed092269', staffDomain: 'equilibrium.ab.ca'
};
const guid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
const text = value => String(value ?? '').trim();
const lower = value => text(value).toLowerCase();
const isRoot = user => isBuiltInAdminId(user?.id) && !user?.mailImpersonation;

function forbidden(message = 'Only built-in SuperAdmins can manage mail connections.') {
  throw Object.assign(new Error(message), { statusCode: 403 });
}

function categoryFor(event, meta = {}) {
  meta ||= {};
  const key = text(event).toUpperCase();
  if (key === 'AUTH_PASSWORD_RESET_CODE') return 'reset';
  if (/VERIFY|VERIFICATION|ACCOUNT|^AUTH_/.test(key)) return 'accounts';
  if (meta.source === 'post_training_survey' || key.includes('SURVEY')) return 'surveys';
  if (key.includes('NEWSLETTER') || meta.purpose === 'news_article_notification') return 'newsletters';
  if (meta.audience === 'manager_summary' || /REPORT|SUMMARY/.test(key) || /summary|report/i.test(text(meta.purpose))) return 'reports';
  if (/notification|reminder/i.test(text(meta.purpose)) || /NOTIFICATION|SESSION|REMINDER/.test(key) || meta.source === 'school.notificationCenter') return 'notifications';
  return key || meta.purpose === 'general' ? 'general' : 'scheduled';
}

async function orgChoices() {
  const rows = await organizations.list({ scope: { canViewAll: true }, query: { page: 1, limit: 5000 } });
  const choices = rows.filter(row => row.id && !idsEqual(row.id, 'SYSTEM')).map(row => ({
    id: toPublicId(row.id), name: text(row.identity?.displayName || row.identity?.legalName || row.name || row.orgName || row.organizationName || row.id)
  })).sort((a,b) => a.name.localeCompare(b.name));
  return [{ id: 'SYSTEM', name: 'Global' }, ...choices];
}

async function scope(req, res, next) {
  try {
    const actor = { ...req.user, mailImpersonation: Boolean(req.userSession?.impersonatedByUserId) };
    const root = isRoot(actor);
    const orgId = toPublicId(actor.activeOrgId);
    if (!orgId) forbidden('Select an active organization from the sidebar.');
    // A form left open during a sidebar switch must never write to the new organization.
    const expected = req.body?.expectedOrgId || req.body?.mailOrgId;
    if (expected && !idsEqual(expected, orgId)) {
      forbidden('The active organization has changed. Reload the page before continuing.');
    }
    const choices = root && orgId === 'SYSTEM' ? await orgChoices() : [];
    req.mailUser = actor;
    req.mailAdmin = { root, choices, orgId, categories };
    res.locals.mailAdmin = req.mailAdmin;
    next();
  } catch (error) {
    res.status(error.statusCode || 400).json({ status: 'error', message: error.message });
  }
}

function parseSettings(raw) {
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { throw new Error('Invalid email settings.'); }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Email settings are required.');
  return raw;
}

function normalizeSettings(input, profile) {
  const raw = parseSettings(input);
  const microsoft = profile.provider === graph.GRAPH;
  const domains = [...new Set(text(raw.domains).split(/[\s,;]+/).filter(Boolean).map(lower))];
  if (!domains.length || !domains.every(value => domain.test(value))) throw new Error('Enter approved email domains.');
  const seen = new Set();
  if (!Array.isArray(raw.mailboxes) || !raw.mailboxes.length || raw.mailboxes.length > 100) {
    throw new Error('Register between 1 and 100 service mailboxes.');
  }
  const mailboxes = raw.mailboxes.map(row => {
    const email = lower(row.email);
    if (!/^[a-z0-9._%+'-]+@[^@]+$/.test(email) || email.length > 254 || !domains.includes(email.split('@')[1])) {
      throw new Error('Each mailbox must belong to an approved domain.');
    }
    if (seen.has(email)) throw new Error('Each service mailbox must be unique.');
    seen.add(email);
    return { email, purpose: text(row.purpose).slice(0, 100), active: row.active !== false };
  });
  const active = mailboxes.filter(row => row.active).map(row => row.email);
  if (!active.includes(lower(profile.defaultFromEmail))) throw new Error('Choose an active default service mailbox.');
  const routes = {};
  for (const key of Object.keys(categories)) {
    const value = lower(raw.routes?.[key]);
    if (!value) continue;
    if (value !== 'default' && !active.includes(value)) throw new Error('Change the route for ' + categories[key] + ' to an active mailbox.');
    routes[key] = value;
  }
  const settings = {
    description: text(raw.description).slice(0, 500), domains, mailboxes, routes,
    sharedOrgIds: profile.orgId === 'SYSTEM' && Array.isArray(raw.sharedOrgIds)
      ? [...new Set(raw.sharedOrgIds.map(text).filter(id => id && id !== 'SYSTEM'))] : [],
    allowOrgRouting: raw.allowOrgRouting === true, allowOrgMailboxes: raw.allowOrgMailboxes === true,
    allowOrgTests: raw.allowOrgTests === true, allowAutomated: raw.allowAutomated !== false,
    saveToSentItems: raw.saveToSentItems !== false, expiryWarnings: raw.expiryWarnings !== false,
    logDelivery: raw.logDelivery !== false
  };
  if (microsoft) {
    settings.applicationName = text(raw.applicationName).slice(0, 100);
    settings.tenantId = lower(raw.tenantId);
    settings.clientId = lower(raw.clientId);
    settings.staffDomain = lower(raw.staffDomain);
    settings.certificateId = graph.certificateIdForInput(profile.orgId, raw.certificateId);
    if (!guid.test(settings.tenantId) || !guid.test(settings.clientId)) throw new Error('Enter valid tenant and client IDs.');
    if (!domains.includes(settings.staffDomain)) throw new Error('Include the staff domain in approved domains.');
  }
  return settings;
}

function sharedWith(profile, orgId) {
  return profile?.orgId === 'SYSTEM' && profile.mailSettings?.sharedOrgIds?.some(id => idsEqual(id, orgId)) === true;
}

async function validateAssignments(profile) {
  const config = profile.mailSettings;
  if (config.sharedOrgIds.length) {
    const choices = await orgChoices();
    if (config.sharedOrgIds.some(id => !choices.some(row => idsEqual(id, row.id)))) throw new Error('Unknown organization for sharing.');
  }
  const assigned = Object.keys(config.routes);
  if (!profile.isActive || !assigned.length) return;
  const rows = await repository.list({ scope: { canViewAll: false, orgIds: [profile.orgId] }, query: { page: 1, limit: 5000 } });
  const conflicts = new Set();
  const owners = [];
  for (const row of rows) {
    if (!idsEqual(row.orgId, profile.orgId) || row.isActive === false || idsEqual(profile.id, row.id)) continue;
    const keys = assigned.filter(key => row.mailSettings?.routes?.[key]);
    if (!keys.length) continue;
    for (const key of keys) conflicts.add(key);
    owners.push('“' + row.label + '” already handles ' + keys.map(key => categories[key]).join(', ') + '.');
  }
  if (conflicts.size) {
    const message = owners.join(' ') + ' Changing the default provider keeps these assignments in place. ' +
      'To move a category, first set it to Unassigned on its current profile.';
    throw Object.assign(new Error(message), { statusCode: 409, conflictingRoutes: [...conflicts] });
  }
}

async function configure(profile, payload, user, previous = null) {
  const old = previous?.mailSettings;
  if (!isRoot(user)) {
    if (!old || !(old.allowOrgMailboxes || old.allowOrgRouting)) forbidden();
    const input = parseSettings(payload.mailSettings);
    const delegated = { ...old };
    profile.label = previous.label;
    profile.provider = previous.provider;
    profile.isActive = previous.isActive;
    profile.allowPersonal = previous.allowPersonal;
    delete profile.apiKey;
    if (!old.allowOrgMailboxes) {
      profile.defaultFromEmail = previous.defaultFromEmail;
      profile.isDefault = previous.isDefault;
    }
    if (old.allowOrgRouting) delegated.routes = input.routes;
    payload = { mailSettings: delegated };
  }
  profile.defaultFromEmail = lower(profile.defaultFromEmail);
  const mailSettings = normalizeSettings(payload.mailSettings, profile);
  profile.verifiedDomains = mailSettings.domains;
  profile.mailSettings = mailSettings;
  if (profile.provider === graph.GRAPH) {
    delete profile.apiKey;
    const info = await graph.inspectCertificate(profile.orgId, mailSettings.certificateId);
    if (profile.isActive && info.error) throw new Error(info.error + ' Save as inactive until the certificate is installed.');
    mailSettings.certificate = info.error ? null : { thumbprint: info.thumbprint, expiresAt: info.expiresAt };
  } else {
    profile.allowPersonal = false;
  }
  if (!mailSettings.allowAutomated && Object.keys(mailSettings.routes).length) {
    throw new Error('Enable automated mail or clear the category assignments.');
  }
  if (profile.isDefault && (!profile.isActive || !mailSettings.allowAutomated)) {
    throw new Error('The default provider must be active and allow automated mail.');
  }
  if (previous) profile.id = previous.id;
  await validateAssignments(profile);
  const watched = ['label', 'isDefault', 'isActive', 'defaultFromEmail', 'allowPersonal'];
  const changes = watched.filter(field => previous?.[field] !== profile[field]);
  for (const field of Object.keys(mailSettings)) {
    if (JSON.stringify(old?.[field]) !== JSON.stringify(mailSettings[field])) changes.push(field);
  }
  if (profile.apiKey) changes.push('API key rotated');
  profile.configurationHistory = [...(previous?.configurationHistory || []), {
    at: new Date().toISOString(), actor: toPublicId(user.id), action: previous ? 'Updated' : 'Created', changes
  }].slice(-100);
}

function formOptions(profile, admin) {
  const settings = profile?.mailSettings;
  const info = graph.describe(admin.orgId);
  const microsoft = !profile || profile.provider === graph.GRAPH;
  const fallback = microsoft ? info.serviceMailboxes : [];
  const defaultFrom = profile?.defaultFromEmail || '';
  const addresses = [...new Set([...fallback, defaultFrom].filter(Boolean))];
  const initial = settings || {
    ...connectionDefaults, tenantId: info.tenantId || connectionDefaults.tenantId,
    clientId: info.clientId || connectionDefaults.clientId, staffDomain: info.staffDomain || connectionDefaults.staffDomain,
    domains: [...new Set([...(profile?.verifiedDomains || []), ...addresses.map(email => email.split('@')[1]),
      ...(microsoft ? [info.staffDomain || connectionDefaults.staffDomain] : [])])],
    certificateId: info.tenantId ? 'legacy' : 'default',
    mailboxes: addresses.map(email => ({ email, purpose: '', active: true })), routes: {}
  };
  if (!admin.root) return {
    mailboxes: initial.mailboxes.filter(row => row.active), routes: initial.routes,
    allowOrgRouting: initial.allowOrgRouting, allowOrgMailboxes: initial.allowOrgMailboxes, allowOrgTests: initial.allowOrgTests
  };
  const certificates = graph.certificateOptions(admin.orgId);
  if (!profile && !info.tenantId) {
    const choices = certificates.filter(item => item.installed !== false);
    if (choices.length === 1 && choices[0].volume) initial.certificateId = choices[0].id;
  }
  return { ...initial, certificates, volumeRoot: graph.volumeRoot(), certificateInput: graph.certificateInput(initial.certificateId),
    railwayProxy: require('./uploadStoragePolicyService').isRailwayGatewayBackend() };
}

module.exports = { categories, isRoot, scope, categoryFor, sharedWith, configure, formOptions, normalizeSettings, forbidden };
