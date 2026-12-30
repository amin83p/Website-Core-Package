'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { X509Certificate, createPrivateKey, randomUUID } = require('node:crypto');
const { ConfidentialClientApplication } = require('@azure/msal-node');
const { idsEqual } = require('../utils/idAdapter');
const uploadStorage = require('./uploadStoragePolicyService');

const GRAPH = 'microsoft365';
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const mailbox = /^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const clients = new Map();
const volumePrefix = 'volume:';
const volumeName = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,252}$/;
const volumeRoot = () => process.env.MICROSOFT_MAIL_VOLUME_ROOT || '/data';
const serverDefault = { certificatePath: '/etc/aminapp/aminapp.crt', privateKeyPath: '/etc/aminapp/aminapp.key' };
const isAlias = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
const isVolumeFolder = name => name.length <= 512 && name.split('/').every(part => volumeName.test(part));
const isCertificateId = id => isAlias(id) || (typeof id === 'string' && id.startsWith(volumePrefix) && isVolumeFolder(id.slice(volumePrefix.length)));

function relativeFolder(directory) {
  const name = path.relative(volumeRoot(), directory).split(path.sep).join('/');
  return isVolumeFolder(name) ? name : '';
}

function volumeFolder(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return '';
  return relativeFolder(path.dirname(file));
}

function volumeFiles(name) {
  const directory = path.join(volumeRoot(), name);
  return { directory, certificatePath: path.join(directory, 'aminapp.crt'), privateKeyPath: path.join(directory, 'aminapp.key') };
}

// Discover only immediate certificate folders when rendering the picker. Workers
// resolve a saved folder directly without scanning the volume for each message.
function volumeNames() {
  try {
    return fs.readdirSync(volumeRoot(), { withFileTypes: true })
      .filter(entry => entry.isDirectory() && volumeName.test(entry.name))
      .map(entry => entry.name)
      .filter(name => {
        const files = volumeFiles(name);
        return fs.existsSync(files.certificatePath) || fs.existsSync(files.privateKeyPath);
      }).sort();
  } catch { return []; }
}

// Resolve only approved aliases and volume-relative folders. The server owns both filenames.
function certificateLocations(orgId, requestedId, discover = true) {
  let aliases;
  try {
    aliases = JSON.parse(process.env.MICROSOFT_MAIL_CERTIFICATES || '[]');
    if (!Array.isArray(aliases) || !aliases.every(row => row && typeof row === 'object')) throw new Error();
  } catch { throw new Error('Invalid Microsoft mail certificate configuration.'); }
  const locations = new Map([['default', serverDefault]]);
  for (const entry of aliases) {
    if (entry.orgId && !idsEqual(entry.orgId, orgId)) continue;
    if (!isAlias(entry.id) || entry.id === 'legacy') throw new Error('Invalid certificate alias.');
    locations.set(entry.id, { certificatePath: entry.certificatePath, privateKeyPath: entry.privateKeyPath });
  }
  if (process.env.MICROSOFT_MAIL_CONNECTIONS) {
    try {
      const { certificatePath, privateKeyPath } = connection(orgId);
      locations.set('legacy', { certificatePath, privateKeyPath });
    } catch { /* No legacy connection for this organization. */ }
  }
  if (requestedId && !requestedId.startsWith(volumePrefix)) return locations;
  // A configured directory must never reappear as an unrestricted folder
  // when its alias or legacy connection belongs to another organization.
  let connections;
  try {
    connections = JSON.parse(process.env.MICROSOFT_MAIL_CONNECTIONS || '[]');
    if (!Array.isArray(connections)) return locations;
  } catch { return locations; }
  const reserved = new Set([...aliases, ...connections].flatMap(row =>
    [volumeFolder(row?.certificatePath).toLowerCase(), volumeFolder(row?.privateKeyPath).toLowerCase()]));
  const names = requestedId ? [requestedId.slice(volumePrefix.length)] : (discover ? volumeNames() : []);
  for (const name of names) {
    if (!isVolumeFolder(name) || reserved.has(name.toLowerCase())) continue;
    locations.set(volumePrefix + name, volumeFiles(name));
  }
  return locations;
}

function certificateOptions(orgId) {
  const remote = uploadStorage.isRemoteUploadBackend();
  return Array.from(certificateLocations(orgId, null, !remote), ([id, files]) => {
    if (files === serverDefault) return { id, folder: '/etc/aminapp', installed: remote ? undefined : fs.existsSync(files.certificatePath) };
    const name = volumeFolder(files.certificatePath);
    if (name && name === volumeFolder(files.privateKeyPath)) {
      return { id, folder: path.posix.join(volumeRoot().replaceAll('\\', '/'), name), volume: true };
    }
    return { id };
  });
}

function certificateInput(id) {
  if (!isCertificateId(id) || !id.startsWith(volumePrefix)) return id;
  return path.posix.join(volumeRoot().replaceAll('\\', '/'), id.slice(volumePrefix.length));
}

// A typed path need not be listed. Store the same portable reference as a
// suggested folder, so workers can mount the volume at a different root.
function certificateIdForInput(orgId, input) {
  const value = typeof input === 'string' ? input.trim() : '';
  if (isCertificateId(value)) return value;
  const invalid = () => new Error('Enter a certificate folder under ' + volumeRoot() + ' or choose a server alias.');
  if (!path.isAbsolute(value) || value.split(/[\\/]/).some(part => part === '..' || part === '.')) throw invalid();
  const name = relativeFolder(value);
  const id = volumePrefix + name;
  const locations = certificateLocations(orgId, id);
  if (name && locations.has(id)) return id;

  // A folder reserved by server configuration can only select an alias that
  // this organization is already allowed to use.
  const matches = [...locations].filter(([, files]) => {
    if (!name && files !== serverDefault) return false;
    return [files.certificatePath, files.privateKeyPath].every(file =>
      typeof file === 'string' && path.isAbsolute(file) && path.relative(value, path.dirname(file)) === '');
  });
  if (matches.length === 1) return matches[0][0];
  if (matches.length > 1) throw new Error('Several certificate aliases use this folder. Enter the alias for this provider.');
  if (!name) throw invalid();
  throw new Error('This certificate folder is unavailable. Choose an alias approved for this organization.');
}

function certificateLocation(orgId, id) {
  if (!isCertificateId(id)) throw new Error('Select a Microsoft mail certificate folder or server alias.');
  const locations = certificateLocations(orgId, id);
  // An alias can be defined only on the volume host. Apply its organization
  // restrictions there for both validation and later delivery.
  if (id.startsWith(volumePrefix) && !locations.has(id)) {
    id = certificateIdForInput(orgId, certificateInput(id));
  }
  const files = locations.get(id);
  if (!files) throw new Error('Microsoft mail certificate location unavailable. Select a folder or server alias.');
  return files;
}

// Always execute here, even when the gateway itself has railway_proxy enabled.
// The gateway resolves its own organization aliases and never returns the key or token.
async function validateOnServer(orgId, id, application) {
  const files = certificateLocation(orgId, id);
  debugMailValidateLog('microsoftMailService.js:validateOnServer:start', 'validateOnServer start', {
    certificateId: String(id || '').slice(0, 80),
    hasApplication: Boolean(application),
    volumeRoot: volumeRoot().replaceAll('\\', '/'),
    certificatePath: files.certificatePath.replaceAll('\\', '/'),
    privateKeyPath: files.privateKeyPath.replaceAll('\\', '/')
  });
  const pair = certificate(files);
  if (application) {
    const { tenantId, clientId } = application;
    if (typeof tenantId !== 'string' || typeof clientId !== 'string' || !uuid.test(tenantId) || !uuid.test(clientId)) {
      throw new Error('Invalid Microsoft application IDs.');
    }
    await requestToken(orgId, application, pair, true);
  }
  const { days, expiresAt, thumbprint } = pair;
  return { days, expiresAt, thumbprint, warningDays: [7, 14, 30, 60].find(n => days <= n) || 0 };
}

async function inspectCertificate(orgId, id, application) {
  try {
    const backend = uploadStorage.getStorageBackend();
    if (backend === uploadStorage.STORAGE_BACKEND_RAILWAY_GATEWAY) {
      uploadStorage.assertRailwayGatewayReady();
      return await require('./fileGatewayClientService').gatewayValidateMicrosoftMail({ orgId, certificateId: id, application });
    }
    if (backend !== uploadStorage.STORAGE_BACKEND_LOCAL && id?.startsWith(volumePrefix)) {
      throw new Error('The active upload backend (' + backend + ') cannot check a server volume path. Use a configured server alias.');
    }
    return await validateOnServer(orgId, id, application);
  } catch (error) { return { error: error.message }; }
}

function connection(orgId, settings) {
  if (settings) {
    const { tenantId, clientId, staffDomain, certificateId } = settings;
    if (!uuid.test(tenantId) || !uuid.test(clientId)) throw new Error('Invalid Microsoft application IDs.');
    const location = certificateLocation(orgId, certificateId);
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

function readCertificateFile(config, privateKey) {
  const file = privateKey ? config.privateKeyPath : config.certificatePath;
  const label = privateKey ? 'private key' : 'certificate';
  const description = config.directory || config === serverDefault
    ? label + ' (' + path.basename(file) + ')' : label;
  if (typeof file !== 'string' || !path.isAbsolute(file)) {
    throw new Error('Configure an absolute path for the Microsoft mail ' + label + '.');
  }
  let real, stat;
  try {
    real = fs.realpathSync(file);
    stat = fs.statSync(real);
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Microsoft mail ' + description + ' not found. Check the selected folder and volume mount.');
    throw new Error('Cannot access the Microsoft mail ' + description + '. Check server permissions.');
  }
  if (!stat.isFile()) throw new Error('The selected Microsoft mail ' + description + ' must be a regular file.');
  if (config.directory) {
    const { getConfiguredUploadRoot, isInsideUploadRoot, DEFAULT_UPLOAD_ROOT } = require('../utils/uploadPathUtils');
    const uploads = getConfiguredUploadRoot() || DEFAULT_UPLOAD_ROOT;
    if (real !== path.resolve(file) || isInsideUploadRoot(real, uploads)) {
      throw new Error('Use a private certificate folder outside uploads, without symbolic links.');
    }
  }
  const relative = path.relative(fs.realpathSync(path.resolve(__dirname, '../..')), real);
  if (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) {
    throw new Error('Keep the Microsoft mail certificate and key outside the application directory.');
  }
  if (privateKey && process.platform !== 'win32' && (stat.mode & 0o077)) {
    throw new Error('Restrict the Microsoft mail private key to the service account (mode 600 or 400).');
  }
  try { return fs.readFileSync(real); }
  catch { throw new Error('Cannot read the Microsoft mail ' + description + '. Check server permissions.'); }
}

function trimLeadingMailFileBytes(raw) {
  let offset = 0;
  while (offset < raw.length && [0x00, 0x09, 0x0a, 0x0d, 0x20].includes(raw[offset])) offset += 1;
  return offset > 0 ? raw.slice(offset) : raw;
}

function looksUtf16LeNoBom(raw) {
  if (raw.length < 8 || raw.length % 2 !== 0) return false;
  let pairs = 0;
  const sample = Math.min(raw.length, 64);
  for (let i = 0; i + 1 < sample; i += 2) {
    if (raw[i + 1] === 0 && raw[i] >= 0x09 && raw[i] <= 0x7e) pairs += 1;
  }
  return pairs >= 4;
}

function bufferToMailText(raw) {
  if (raw.length >= 2 && raw[0] === 0xFF && raw[1] === 0xFE) {
    return raw.slice(2).toString('utf16le');
  }
  if (raw.length >= 2 && raw[0] === 0xFE && raw[1] === 0xFF) {
    return raw.slice(2).toString('utf16be');
  }
  if (looksUtf16LeNoBom(raw)) return raw.toString('utf16le');
  let text = raw.toString('utf8');
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  return text;
}

function extractPemBlock(text = '') {
  const match = String(text).match(/-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/);
  return match ? match[0] : '';
}

// Volume files may be PEM, DER, UTF-16 PEM, or headerless Base64. Normalize before Node parses them.
function decodeMailFile(bytes, label) {
  let raw = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  raw = trimLeadingMailFileBytes(raw);
  if (raw.length && raw[0] === 0x30) return raw;
  let text = bufferToMailText(raw);
  text = text.replace(/\0/g, '').trim().replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!text) throw new Error('The Microsoft mail ' + label + ' file is empty.');
  const pemBlock = extractPemBlock(text);
  if (pemBlock) return Buffer.from(pemBlock, 'utf8');
  if (text.includes('-----BEGIN ')) return Buffer.from(text, 'utf8');
  const encoded = text.replace(/[^A-Za-z0-9+/=]/g, '');
  if (encoded.length >= 16 && /^[A-Za-z0-9+/]+=*$/.test(encoded)) {
    const decoded = trimLeadingMailFileBytes(Buffer.from(encoded, 'base64'));
    if (!decoded.length) throw new Error('The Microsoft mail ' + label + ' file is empty.');
    if (decoded[0] === 0x30) return decoded;
    const inner = bufferToMailText(decoded).replace(/\0/g, '').trim();
    const innerPem = extractPemBlock(inner);
    if (innerPem) return Buffer.from(innerPem, 'utf8');
    if (inner.includes('-----BEGIN ')) return Buffer.from(inner, 'utf8');
    return decoded;
  }
  const leadingHex = raw.slice(0, 16).toString('hex');
  debugMailValidateLog('microsoftMailService.js:decodeMailFile:fail', 'decodeMailFile unrecognized', {
    label,
    byteLength: raw.length,
    leadingHex,
    hasUtf8Begin: text.includes('-----BEGIN '),
    encodedLength: encoded.length,
    utf16LeNoBom: looksUtf16LeNoBom(raw)
  }, 'mail-cert-decode');
  throw new Error('Unrecognized Microsoft mail ' + label + ' file (' + raw.length + ' bytes, leading ' + leadingHex + '). Check that the complete PEM, DER or Base64 file was uploaded.');
}

function parseMailKey(bytes) {
  const raw = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (raw.length && raw[0] === 0x30) {
    try { return createPrivateKey({ key: raw, format: 'der', type: 'pkcs8' }); }
    catch { return createPrivateKey({ key: raw, format: 'der', type: 'pkcs1' }); }
  }
  const text = raw.toString('utf8').trim();
  if (text.includes('-----BEGIN ')) return createPrivateKey(text);
  return createPrivateKey(raw);
}

function debugMailValidateLog(location, message, data = {}, hypothesisId = 'mail-cert') {
  const payload = {
    sessionId: 'b1f297',
    location,
    message,
    data,
    timestamp: Date.now(),
    hypothesisId,
    runId: 'mail-cert-verify'
  };
  // #region agent log
  try {
    console.error('[debug-b1f297]', JSON.stringify(payload));
  } catch { /* ignore */ }
  fetch('http://127.0.0.1:7806/ingest/c7fa1798-3774-4efe-9724-2848436aa81e', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Debug-Session-Id': 'b1f297' },
    body: JSON.stringify(payload)
  }).catch(() => {});
  // #endregion
}

function certificate(config) {
  let certFile;
  let keyFile;
  try {
    certFile = decodeMailFile(readCertificateFile(config, false), 'certificate');
  } catch (error) {
    debugMailValidateLog('microsoftMailService.js:certificate:decode-cert', 'decode certificate failed', {
      stage: 'decode-cert',
      error: error.message,
      hasDirectory: Boolean(config?.directory)
    });
    throw error;
  }
  let cert;
  let key;
  try { cert = new X509Certificate(certFile); }
  catch (error) {
    debugMailValidateLog('microsoftMailService.js:certificate:parse-cert', 'parse certificate failed', {
      stage: 'parse-cert',
      certLeadingByte: certFile?.[0],
      certLength: certFile?.length || 0
    });
    throw new Error('Cannot parse the Microsoft mail certificate. Check that the certificate file contains the complete X.509 certificate.');
  }
  try {
    keyFile = decodeMailFile(readCertificateFile(config, true), 'private key');
  } catch (error) {
    debugMailValidateLog('microsoftMailService.js:certificate:decode-key', 'decode private key failed', {
      stage: 'decode-key',
      error: error.message
    });
    throw error;
  }
  try { key = parseMailKey(keyFile); }
  catch (error) {
    debugMailValidateLog('microsoftMailService.js:certificate:parse-key', 'parse private key failed', {
      stage: 'parse-key',
      keyLeadingByte: keyFile?.[0],
      keyLength: keyFile?.length || 0
    });
    throw new Error('Cannot parse the Microsoft mail private key. Check that the key file contains an unencrypted RSA private key.');
  }
  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 2048) {
    throw new Error('Use an RSA private key of at least 2048 bits for the Microsoft mail certificate.');
  }
  if (!cert.checkPrivateKey(key)) throw new Error('The Microsoft mail certificate and private key do not match.');
  const days = Math.ceil((Date.parse(cert.validTo) - Date.now()) / 86400000);
  if (days <= 0 || Date.parse(cert.validFrom) > Date.now()) throw new Error('Microsoft mail certificate is expired or not yet valid.');
  const thumbprint = cert.fingerprint256.replaceAll(':', '');
  debugMailValidateLog('microsoftMailService.js:certificate:ok', 'certificate pair validated', {
    stage: 'ok',
    days,
    thumbprintPrefix: thumbprint.slice(0, 8)
  });
  return { key, thumbprint, expiresAt: new Date(cert.validTo).toISOString(), days };
}

function describe(orgId) {
  const info = { serviceMailboxes: [], allowPersonal: false };
  try {
    const { certificatePath, privateKeyPath, ...publicInfo } = connection(orgId);
    Object.assign(info, publicInfo);
    if (uploadStorage.isRailwayGatewayBackend()) return info;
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
      const info = await inspectCertificate(orgId, 'legacy');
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
      const info = await inspectCertificate(row.orgId, row.mailSettings.certificateId);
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
  return requestToken(credentials.orgId, config, certificate(config), forceRefresh);
}

async function requestToken(orgId, config, { key, thumbprint }, forceRefresh) {
  const cacheKey = [config.tenantId, config.clientId, thumbprint].join('/');
  let cached = clients.get(orgId);
  try {
    if (cached?.cacheKey !== cacheKey) {
      const client = new ConfidentialClientApplication({ auth: {
        clientId: config.clientId,
        authority: 'https://login.microsoftonline.com/' + config.tenantId,
        clientCertificate: { thumbprintSha256: thumbprint, privateKey: key.export({ type: 'pkcs8', format: 'pem' }) }
      } });
      cached = { cacheKey, client };
      clients.set(orgId, cached);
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

async function testConnection(credentials) {
  if (uploadStorage.isRemoteUploadBackend()) {
    const info = await inspectCertificate(credentials.connectionOrgId || credentials.orgId,
      credentials.mailSettings?.certificateId || 'legacy', { tenantId: credentials.tenantId, clientId: credentials.clientId });
    if (info.error) throw new Error(info.error);
    return;
  }
  await acquireToken(credentials, true);
}

module.exports = {
  GRAPH, volumeRoot, certificateInput, certificateIdForInput, certificateOptions,
  inspectCertificate, validateOnServer, describe, checkCertificates, resolveProfile, send, testConnection,
  decodeMailFile
};
