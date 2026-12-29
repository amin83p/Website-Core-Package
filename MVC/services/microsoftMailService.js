'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { X509Certificate, createPrivateKey, randomUUID } = require('node:crypto');
const { ConfidentialClientApplication } = require('@azure/msal-node');
const { idsEqual } = require('../utils/idAdapter');

const GRAPH = 'microsoft365';
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const mailbox = /^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const clients = new Map();

// The portal selects an alias. Only server configuration can supply file paths.
function certificateLocations(orgId) {
  let aliases;
  try { aliases = JSON.parse(process.env.MICROSOFT_MAIL_CERTIFICATES || '[]'); }
  catch { throw new Error('Invalid Microsoft mail certificate configuration.'); }
  const locations = new Map([['default', {
    certificatePath: '/etc/aminapp/aminapp.crt', privateKeyPath: '/etc/aminapp/aminapp.key'
  }]]);
  for (const entry of aliases) {
    if (entry.orgId && !idsEqual(entry.orgId, orgId)) continue;
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(entry.id) || entry.id === 'legacy') throw new Error('Invalid certificate alias.');
    locations.set(entry.id, { certificatePath: entry.certificatePath, privateKeyPath: entry.privateKeyPath });
  }
  if (process.env.MICROSOFT_MAIL_CONNECTIONS) {
    try {
      const { certificatePath, privateKeyPath } = connection(orgId);
      locations.set('legacy', { certificatePath, privateKeyPath });
    } catch { /* No legacy connection for this organization. */ }
  }
  return locations;
}

function certificateOptions(orgId) {
  return Array.from(certificateLocations(orgId).keys(), id => ({ id }));
}

function inspectCertificate(orgId, id) {
  try {
    const { days, expiresAt, thumbprint } = certificate(certificateLocations(orgId).get(id));
    return { days, expiresAt, thumbprint, warningDays: [7, 14, 30, 60].find(n => days <= n) || 0 };
  } catch (error) { return { error: error.message }; }
}

function connection(orgId, settings) {
  if (settings) {
    const { tenantId, clientId, staffDomain, certificateId } = settings;
    if (!uuid.test(tenantId) || !uuid.test(clientId)) throw new Error('Invalid Microsoft application IDs.');
    const location = certificateLocations(orgId).get(certificateId);
    if (!location) throw new Error('Microsoft mail certificate alias unavailable.');
    return { tenantId, clientId, staffDomain, ...location, allowPersonal: Boolean(staffDomain),
      serviceMailboxes: settings.mailboxes.filter(row => row.active && mailbox.test(row.email)).map(row => row.email) };
  }
  let rows;
  try { rows = JSON.parse(process.env.MICROSOFT_MAIL_CONNECTIONS || '[]'); }
  catch { throw new Error('Invalid Microsoft mail server configuration.'); }
  const matches = Array.isArray(rows) ? rows.filter(row => row && idsEqual(row.orgId, orgId)) : [];
  if (matches.length !== 1 || !orgId) throw new Error('Configure one Microsoft mail connection for this organization.');
  const row = matches[0];
  const addresses = Array.isArray(row.serviceMailboxes) ? row.serviceMailboxes.map(s => String(s).trim().toLowerCase()) : [];
  if (!uuid.test(row.clientId) || !uuid.test(row.tenantId) || !addresses.length || !addresses.every(s => mailbox.test(s))) {
    throw new Error('Check the Microsoft tenant, application and approved service mailboxes.');
  }
  const staffDomain = String(row.staffDomain || '').trim().toLowerCase();
  return {
    tenantId: row.tenantId.toLowerCase(), clientId: row.clientId.toLowerCase(),
    serviceMailboxes: [...new Set(addresses)], staffDomain,
    allowPersonal: row.allowPersonal === true && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(staffDomain),
    certificatePath: row.certificatePath, privateKeyPath: row.privateKeyPath
  };
}

function certificate(config) {
  let cert, key;
  try {
    const project = fs.realpathSync(path.resolve(__dirname, '../..'));
    const externalPath = file => {
      if (!path.isAbsolute(file)) throw new Error();
      const real = fs.realpathSync(file);
      const relative = path.relative(project, real);
      if (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) throw new Error();
      return real;
    };
    const keyFile = externalPath(config.privateKeyPath);
    if (process.platform !== 'win32' && (fs.statSync(keyFile).mode & 0o077)) throw new Error();
    cert = new X509Certificate(fs.readFileSync(externalPath(config.certificatePath)));
    key = createPrivateKey(fs.readFileSync(keyFile));
    if (!cert.checkPrivateKey(key) || key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 2048) throw new Error();
  } catch {
    throw new Error('Check the Microsoft mail certificate, matching RSA key and private file permissions.');
  }
  const days = Math.ceil((Date.parse(cert.validTo) - Date.now()) / 86400000);
  if (days <= 0 || Date.parse(cert.validFrom) > Date.now()) throw new Error('Microsoft mail certificate is expired or not yet valid.');
  return { key, thumbprint: cert.fingerprint256.replaceAll(':', ''), expiresAt: new Date(cert.validTo).toISOString(), days };
}

function describe(orgId) {
  const info = { serviceMailboxes: [], allowPersonal: false };
  try {
    const { certificatePath, privateKeyPath, ...publicInfo } = connection(orgId);
    Object.assign(info, publicInfo);
    const { days, expiresAt, thumbprint } = certificate({ certificatePath, privateKeyPath });
    Object.assign(info, { days, expiresAt, thumbprint, warningDays: [7, 14, 30, 60].find(n => days <= n) || 0 });
  } catch (error) { info.error = error.message; }
  return info;
}

let nextHealthCheck = 0;
async function checkCertificates(logger = console) {
  if (Date.now() < nextHealthCheck) return;
  nextHealthCheck = Date.now() + 24 * 60 * 60 * 1000;
  const warn = message => (logger?.warn || console.warn).call(logger || console, message);
  try {
    for (const { orgId } of JSON.parse(process.env.MICROSOFT_MAIL_CONNECTIONS || '[]')) {
      const info = describe(orgId);
      if (info.error) warn('Microsoft mail for ' + orgId + ' is unavailable. ' + info.error);
      else if (info.warningDays) warn('Microsoft mail certificate for ' + orgId + ' expires on ' + info.expiresAt + '. Renew within ' + info.days + ' days.');
    }
  } catch {
    warn('Invalid Microsoft mail server configuration.');
  }
  try {
    const rows = await require('../repositories/emailProviderProfileRepository').list({
      scope: { canViewAll: true }, query: { isActive__eq: true, provider__eq: GRAPH, limit: 5000 }
    });
    for (const row of rows) {
      if (!row.mailSettings?.expiryWarnings || row.provider !== GRAPH) continue;
      const info = inspectCertificate(row.orgId, row.mailSettings.certificateId);
      if (info.error || info.warningDays) warn('Microsoft mail profile ' + row.id + ' - ' +
        (info.error || 'Renew the certificate before ' + info.expiresAt));
    }
  } catch { warn('Could not check managed mail certificates.'); }
}

function resolveProfile(profile) {
  const config = connection(profile.orgId, profile.mailSettings);
  const fromEmail = String(profile.defaultFromEmail || '').trim().toLowerCase();
  if (!config.serviceMailboxes.includes(fromEmail)) throw new Error('Choose an approved Microsoft service mailbox.');
  return {
    connectionOrgId: profile.orgId, mailSettings: profile.mailSettings,
    provider: GRAPH, providerProfileId: profile.id, orgId: profile.orgId,
    tenantId: config.tenantId, clientId: config.clientId, fromEmail, source: 'org_profile',
    verifiedDomains: [...new Set(config.serviceMailboxes.map(address => address.split('@')[1]))],
    allowPersonal: config.allowPersonal && profile.allowPersonal === true, staffDomain: config.staffDomain
  };
}

async function acquireToken(credentials, forceRefresh = false) {
  const config = connection(credentials.connectionOrgId || credentials.orgId, credentials.mailSettings);
  if (config.tenantId !== credentials.tenantId || config.clientId !== credentials.clientId ||
      (!forceRefresh && !config.serviceMailboxes.includes(credentials.fromEmail))) throw new Error('Microsoft mail configuration changed. Reload the profile.');
  const { key, thumbprint } = certificate(config);
  const cacheKey = [config.tenantId, config.clientId, thumbprint].join('/');
  let cached = clients.get(credentials.orgId);
  try {
    if (cached?.cacheKey !== cacheKey) {
      const client = new ConfidentialClientApplication({ auth: {
        clientId: config.clientId,
        authority: 'https://login.microsoftonline.com/' + config.tenantId,
        clientCertificate: { thumbprintSha256: thumbprint, privateKey: key.export({ type: 'pkcs8', format: 'pem' }) }
      } });
      cached = { cacheKey, client };
      clients.set(credentials.orgId, cached);
    }
    const result = await cached.client.acquireTokenByClientCredential({
      scopes: ['https://graph.microsoft.com/.default'], skipCache: forceRefresh
    });
    if (!result?.accessToken) throw new Error();
    return result.accessToken;
  } catch {
    throw new Error('Microsoft mail authentication failed. Check certificate registration, tenant and client IDs.');
  }
}

function recipient(address) {
  const value = String(address || '').trim();
  if (!mailbox.test(value)) throw new Error('Invalid email address.');
  return { emailAddress: { address: value } };
}

async function send({ credentials, personal, to, subject, text, html, replyTo, meta }) {
  const from = personal ? personal.email : credentials.fromEmail;
  const recipients = Array.isArray(to) ? to : [to];
  const audit = {
    provider: GRAPH, from, to: recipients, replyTo, orgId: credentials.orgId,
    subject, text: '[Message body omitted from Microsoft mail history]', sectionId: meta.sectionId, operationId: meta.operationId, eventKey: meta.eventKey,
    actor: meta.actor, meta: { actor: { userId: meta.actor?.userId || '' }, providerProfileId: credentials.providerProfileId, senderMode: meta.senderMode,
      outboxId: meta.outboxId, purpose: meta.purpose, source: meta.source, requestId: randomUUID() }
  };
  const ledger = require('./emailLedgerService');
  try {
    if (!subject || !recipients.length || !(html || text)) throw new Error('Missing Microsoft mail subject, recipient or body.');
    const message = {
      subject, body: { contentType: html ? 'HTML' : 'Text', content: html || text },
      toRecipients: recipients.map(recipient)
    };
    if (replyTo && !personal) message.replyTo = [recipient(replyTo)];
    const token = await acquireToken(credentials);
    const target = personal ? personal.objectId : credentials.fromEmail;
    let response;
    try {
      response = await fetch('https://graph.microsoft.com/v1.0/users/' + encodeURIComponent(target) + '/sendMail', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'client-request-id': audit.meta.requestId },
        body: JSON.stringify({ message, saveToSentItems: Boolean(personal) || credentials.mailSettings?.saveToSentItems !== false })
      });
    } catch {
      throw new Error('Microsoft mail result unknown. Check Sent Items before retrying.');
    }
    audit.providerStatusCode = response.status;
    audit.meta.graphRequestId = response.headers.get('request-id') || '';
    if (response.status !== 202) {
      const error = new Error('Microsoft mail rejected the request (HTTP ' + response.status + '). Reference ' + audit.meta.requestId);
      if (response.status === 429) error.retryAfterSeconds = Math.max(1, parseInt(response.headers.get('retry-after'), 10) || 60);
      throw error;
    }
  } catch (error) {
    await ledger.recordOutboundEmail({ ...audit, status: 'failed', errorMessage: error.message });
    throw error;
  }
  if (credentials.mailSettings?.logDelivery !== false) await ledger.recordOutboundEmail({ ...audit, status: 'accepted' });
  return { ok: true, status: 'accepted', requestId: audit.meta.requestId };
}

module.exports = { GRAPH, certificateOptions, inspectCertificate, describe, checkCertificates, resolveProfile, send, testConnection: async credentials => {
  await acquireToken(credentials, true);
} };
