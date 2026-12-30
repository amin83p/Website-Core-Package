const fs = require('fs').promises;
const fsSync = require('fs');
const path = require('path');
const { buildSignedHeaders } = require('./fileGatewayAuthService');
const { writeGatewayUploadBuffer } = require('./fileGatewayStorageService');
const { getGatewayBaseUrl, getGatewayTimeoutMs, isRailwayProxyMode } = require('../utils/uploadModeUtils');
const uploadPathUtils = require('../utils/uploadPathUtils');

function clean(value) {
  return String(value || '').trim();
}

const gatewayDownloadWaiters = [];
let gatewayDownloadActive = 0;

function getGatewayDownloadConcurrency() {
  const raw = Number.parseInt(String(process.env.FILE_GATEWAY_DOWNLOAD_CONCURRENCY || '').trim(), 10);
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  return Math.min(12, Math.max(1, raw));
}

function getGatewayDownloadMinIntervalMs() {
  const raw = Number.parseInt(String(process.env.FILE_GATEWAY_DOWNLOAD_MIN_INTERVAL_MS || '').trim(), 10);
  if (!Number.isFinite(raw) || raw < 0) return 450;
  return Math.min(5000, raw);
}

let lastGatewayDownloadStartMs = 0;

async function waitGatewayDownloadInterval() {
  const minGap = getGatewayDownloadMinIntervalMs();
  const now = Date.now();
  const waitMs = Math.max(0, lastGatewayDownloadStartMs + minGap - now);
  if (waitMs) await sleep(waitMs);
  lastGatewayDownloadStartMs = Date.now();
}

function drainGatewayDownloadQueue() {
  while (gatewayDownloadActive < getGatewayDownloadConcurrency() && gatewayDownloadWaiters.length) {
    const entry = gatewayDownloadWaiters.shift();
    gatewayDownloadActive += 1;
    Promise.resolve()
      .then(entry.task)
      .then(entry.resolve, entry.reject)
      .finally(() => {
        gatewayDownloadActive -= 1;
        drainGatewayDownloadQueue();
      });
  }
}

function runGatewayDownloadQueued(task) {
  return new Promise((resolve, reject) => {
    gatewayDownloadWaiters.push({ task, resolve, reject });
    drainGatewayDownloadQueue();
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeScopeKey(scopeKey = '') {
  const token = clean(scopeKey).toUpperCase();
  if (!token || token === 'GLOBAL') return 'GLOBAL';
  return token.replace(/^ORG_/, '');
}

function cleanRelativePath(value = '') {
  return clean(value)
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
}

function joinRelative(...parts) {
  return parts
    .map((part) => cleanRelativePath(part))
    .filter(Boolean)
    .join('/');
}

function splitRelativePath(relativePath = '') {
  const parts = cleanRelativePath(relativePath).split('/').filter(Boolean);
  const name = parts.pop() || '';
  return {
    dir: parts.join('/'),
    name
  };
}

function isSameOrInsideRelativePath(basePath = '', targetPath = '') {
  const base = cleanRelativePath(basePath);
  const target = cleanRelativePath(targetPath);
  return Boolean(base && target && (base === target || target.startsWith(`${base}/`)));
}

function buildConflictName(name = '', index = 0) {
  const token = clean(name);
  if (index <= 0) return token;
  const ext = path.extname(token);
  const base = path.basename(token, ext);
  return `${base}_${index}${ext}`;
}

function buildRelativeUploadUrl(scopeKey = '', relativePath = '') {
  const scope = normalizeScopeKey(scopeKey);
  const scopeFolder = scope === 'GLOBAL' ? 'GLOBAL' : `ORG_${scope}`;
  const parts = [scopeFolder, ...cleanRelativePath(relativePath).split('/').filter(Boolean)];
  return `/uploads/${parts.join('/')}`;
}

function buildUploadUrl(scopeKey = '', relativePath = '') {
  const scope = normalizeScopeKey(scopeKey);
  const scopeFolder = scope === 'GLOBAL' ? 'GLOBAL' : `ORG_${scope}`;
  const parts = [scopeFolder, ...cleanRelativePath(relativePath).split('/').filter(Boolean)];
  const encoded = parts.map((part) => encodeURIComponent(part)).join('/');
  return `${clean(getGatewayBaseUrl()).replace(/\/+$/, '')}/uploads/${encoded}`;
}

async function readLocalUploadIfPresent(scopeKey = '', relativePath = '') {
  const relativeUrl = buildRelativeUploadUrl(scopeKey, relativePath);
  const resolved = uploadPathUtils.resolveExistingUploadDiskPath(relativeUrl);
  if (!resolved?.diskPath) return null;
  const buffer = await fs.readFile(resolved.diskPath);
  return {
    buffer,
    mimeType: 'application/octet-stream',
    size: buffer.length,
    uploadUrl: relativeUrl
  };
}

function getRoutePath(routePath = '') {
  const token = `/${clean(routePath).replace(/^\/+/, '')}`;
  return token;
}

function getGatewayUrl(routePath = '') {
  const baseUrl = getGatewayBaseUrl();
  if (!baseUrl) {
    throw new Error('RAILWAY_GATEWAY_BASE_URL is not configured.');
  }
  return `${baseUrl}${getRoutePath(routePath)}`;
}

function looksLikeHtml(value = '') {
  return /^\s*<!doctype html/i.test(value) || /^\s*<html[\s>]/i.test(value);
}

function summarizeGatewayTextError(text = '', status = 0, fallbackMessage = '') {
  const raw = clean(text);
  if (!raw) return fallbackMessage || `Gateway request failed (${status}).`;
  if (looksLikeHtml(raw)) {
    return status === 404
      ? 'Railway file gateway route was not found. Deploy the latest app changes and restart the Railway service, then try again.'
      : `Railway file gateway returned an HTML error page (${status}). Check the Railway deployment logs.`;
  }
  return raw.length > 500 ? `${raw.slice(0, 500)}...` : raw;
}

function extractGatewayNetworkCause(error) {
  const cause = error?.cause;
  if (!cause) return '';
  const code = clean(cause?.code || cause?.name || '');
  const message = clean(cause?.message || '');
  if (code && message) return `${code}: ${message}`;
  return code || message;
}

function summarizeGatewayFetchFailure(error, routePath = '') {
  const route = getRoutePath(routePath);
  const baseUrl = clean(getGatewayBaseUrl());
  const gatewayTarget = baseUrl ? `${baseUrl}${route}` : route;
  const timeoutMs = getGatewayTimeoutMs();
  const name = clean(error?.name || '');
  const message = clean(error?.message || '');
  const causeText = extractGatewayNetworkCause(error);
  const detail = causeText || message;

  if (name === 'AbortError') {
    return `Railway file gateway request timed out after ${timeoutMs} ms (${gatewayTarget}). Check gateway availability or increase FILE_GATEWAY_TIMEOUT_MS.`;
  }

  if (!baseUrl) {
    return 'RAILWAY_GATEWAY_BASE_URL is not configured for Railway proxy mode.';
  }

  if (/fetch failed|failed to fetch|networkerror|econnrefused|enotfound|eai_again|socket/i.test(detail)) {
    return `Unable to reach Railway file gateway at ${gatewayTarget}. Verify RAILWAY_GATEWAY_BASE_URL, network access, and gateway deployment.`;
  }

  if (detail) {
    return `Railway file gateway request failed (${gatewayTarget}): ${detail}`;
  }
  return `Railway file gateway request failed (${gatewayTarget}).`;
}

async function fetchJson(routePath = '', options = {}) {
  const route = getRoutePath(routePath);
  const url = getGatewayUrl(route);
  const method = String(options.method || 'POST').toUpperCase();
  const signedHeaders = buildSignedHeaders({ method, routePath: route });
  const headers = {
    ...signedHeaders,
    ...(options.headers || {})
  };

  const controller = new AbortController();
  const timeoutMs = getGatewayTimeoutMs();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      method,
      headers,
      signal: controller.signal
    });
    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    let result = {};
    let responseText = '';
    if (contentType.includes('application/json')) {
      result = await response.json().catch(() => ({}));
    } else {
      responseText = await response.text().catch(() => '');
    }

    if (!response.ok || result?.status === 'error') {
      const fallback = `Gateway request failed (${response.status}).`;
      const message = result?.message
        || summarizeGatewayTextError(responseText, response.status, fallback);
      const error = new Error(message);
      error.statusCode = response.status;
      error.gatewayPayload = result;
      error.routePath = route;
      throw error;
    }
    return result;
  } catch (error) {
    if (error && typeof error === 'object' && Number.isFinite(error.statusCode)) {
      throw error;
    }
    throw new Error(summarizeGatewayFetchFailure(error, route));
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchGatewayResponse(routePath = '', options = {}) {
  const route = getRoutePath(routePath);
  const url = getGatewayUrl(route);
  const method = String(options.method || 'POST').toUpperCase();
  const signedHeaders = buildSignedHeaders({ method, routePath: route });
  const headers = {
    ...signedHeaders,
    ...(options.headers || {})
  };

  const controller = new AbortController();
  const timeoutMs = getGatewayTimeoutMs();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      method,
      headers,
      signal: controller.signal
    });
    if (!response.ok) {
      const contentType = response.headers.get('content-type') || '';
      let message = `Gateway request failed (${response.status}).`;
      if (contentType.includes('application/json')) {
        const result = await response.json().catch(() => ({}));
        message = result?.message || message;
      } else {
        const text = await response.text().catch(() => '');
        message = summarizeGatewayTextError(text, response.status, message);
      }
      const error = new Error(message);
      error.statusCode = response.status;
      throw error;
    }
    return response;
  } catch (error) {
    if (error && typeof error === 'object' && Number.isFinite(error.statusCode)) {
      throw error;
    }
    throw new Error(summarizeGatewayFetchFailure(error, route));
  } finally {
    clearTimeout(timeout);
  }
}

async function gatewayUploadBlobViaRemoteGateway({
  scopeKey = '',
  relativeDir = '',
  desiredName = '',
  blob = null,
  mimeType = 'application/octet-stream'
} = {}) {
  const safeName = clean(desiredName) || 'file';
  const buffer = Buffer.from(await blob.arrayBuffer());
  const form = new FormData();
  form.append('scopeKey', clean(scopeKey) || 'GLOBAL');
  form.append('relativeDir', clean(relativeDir) || '');
  form.append('desiredName', safeName);
  form.append(
    'file',
    new Blob([buffer], { type: clean(mimeType) || 'application/octet-stream' }),
    safeName
  );

  const result = await fetchJson('/internal/file-gateway/upload', {
    method: 'POST',
    body: form
  });

  return {
    status: result?.status || 'success',
    message: result?.message || 'File uploaded via gateway.',
    renamed: Boolean(result?.renamed),
    url: clean(result?.url),
    relativePath: clean(result?.relativePath),
    fileName: clean(result?.fileName) || safeName,
    originalName: clean(result?.originalName) || safeName,
    type: clean(result?.type) || (String(mimeType || '').startsWith('image/') ? 'image' : 'file')
  };
}

async function gatewayUploadBlob({
  scopeKey = '',
  relativeDir = '',
  desiredName = '',
  blob = null,
  mimeType = 'application/octet-stream'
} = {}) {
  if (isRailwayProxyMode()) {
    const uploadStoragePolicy = require('./uploadStoragePolicyService');
    uploadStoragePolicy.assertRailwayGatewayReady();
    return gatewayUploadBlobViaRemoteGateway({
      scopeKey,
      relativeDir,
      desiredName,
      blob,
      mimeType
    });
  }

  const buffer = Buffer.from(await blob.arrayBuffer());
  return writeGatewayUploadBuffer({
    scopeKey: clean(scopeKey),
    relativeDir: clean(relativeDir),
    desiredName: clean(desiredName) || 'file',
    buffer,
    mimeType: clean(mimeType) || 'application/octet-stream'
  });
}

async function gatewayUploadFile({
  scopeKey = '',
  relativeDir = '',
  desiredName = '',
  localFilePath = '',
  mimeType = 'application/octet-stream'
} = {}) {
  const absolute = path.resolve(String(localFilePath || ''));
  const fileBuffer = await fs.readFile(absolute);
  const blob = new Blob([fileBuffer], { type: clean(mimeType) || 'application/octet-stream' });
  return gatewayUploadBlob({
    scopeKey,
    relativeDir,
    desiredName: clean(desiredName) || path.basename(absolute),
    blob,
    mimeType
  });
}

async function gatewayDeleteByUploadUrl(uploadUrl = '') {
  return fetchJson('/internal/file-gateway/delete', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uploadUrl: clean(uploadUrl) })
  });
}

async function gatewayDeleteByRelativePath({ scopeKey = '', relativePath = '' } = {}) {
  return fetchJson('/internal/file-gateway/delete', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      scopeKey: clean(scopeKey),
      relativePath: clean(relativePath)
    })
  });
}

async function gatewayDownloadByUploadUrlOnce(uploadUrl = '') {
  await waitGatewayDownloadInterval();
  const token = clean(uploadUrl);
  if (!token) throw new Error('Upload URL is required.');
  const response = await fetchGatewayResponse('/internal/file-gateway/download', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uploadUrl: token })
  });
  const buffer = Buffer.from(await response.arrayBuffer());
  const mimeType = response.headers.get('content-type') || 'application/octet-stream';
  return {
    buffer,
    mimeType,
    size: buffer.length,
    uploadUrl: token
  };
}

async function gatewayDownloadByUploadUrl(uploadUrl = '') {
  const token = clean(uploadUrl);
  if (!token) throw new Error('Upload URL is required.');
  const maxAttempts = 6;
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await runGatewayDownloadQueued(() => gatewayDownloadByUploadUrlOnce(token));
    } catch (error) {
      lastError = error;
      if (Number(error?.statusCode) === 429 && attempt < maxAttempts) {
        await sleep(Math.min(8000, 600 * (2 ** (attempt - 1))));
        continue;
      }
      throw error;
    }
  }
  throw lastError || new Error('Gateway download failed.');
}

async function downloadRemoteUploadFile(scopeKey = '', relativePath = '') {
  const uploadStoragePolicy = require('./uploadStoragePolicyService');
  if (uploadStoragePolicy.isAzureBlobBackend()) {
    const uploadRemoteDriver = require('./uploadRemoteDriverService');
    return uploadRemoteDriver.downloadRemoteUploadFile(scopeKey, relativePath);
  }
  const strictGateway = uploadStoragePolicy.isRailwayGatewayBackend();

  if (uploadStoragePolicy.allowLocalUploadFallback()) {
    const local = await readLocalUploadIfPresent(scopeKey, relativePath);
    if (local) {
      return {
        blob: new Blob([local.buffer], { type: local.mimeType }),
        mimeType: local.mimeType,
        size: local.size,
        uploadUrl: local.uploadUrl
      };
    }
  }

  const relativeUploadUrl = buildRelativeUploadUrl(scopeKey, relativePath);
  if (isRailwayProxyMode() || getGatewayBaseUrl()) {
    uploadStoragePolicy.assertRailwayGatewayReady();
    const signed = await gatewayDownloadByUploadUrl(relativeUploadUrl);
    return {
      blob: new Blob([signed.buffer], { type: signed.mimeType }),
      mimeType: signed.mimeType,
      size: signed.size,
      uploadUrl: signed.uploadUrl
    };
  }

  if (strictGateway) {
    throw new Error('Railway gateway download is required but gateway is not configured.');
  }

  const uploadUrl = buildUploadUrl(scopeKey, relativePath);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), getGatewayTimeoutMs());
  try {
    const response = await fetch(uploadUrl, {
      method: 'GET',
      signal: controller.signal
    });
    if (!response.ok) {
      const error = new Error(`Unable to download source file (${response.status}).`);
      error.statusCode = response.status;
      throw error;
    }
    const mimeType = response.headers.get('content-type') || 'application/octet-stream';
    const buffer = Buffer.from(await response.arrayBuffer());
    return {
      blob: new Blob([buffer], { type: mimeType }),
      mimeType,
      size: buffer.length,
      uploadUrl
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function createAvailableRemoteFolder(scopeKey = '', relativeDir = '', folderName = '') {
  const desiredName = clean(folderName);
  if (!desiredName) throw new Error('Destination folder name is required.');

  for (let index = 0; index < 250; index += 1) {
    const candidateName = buildConflictName(desiredName, index);
    try {
      await gatewayCreateFolder({
        scopeKey,
        relativeDir,
        folderName: candidateName
      });
      return {
        folderName: candidateName,
        relativeDir: joinRelative(relativeDir, candidateName)
      };
    } catch (error) {
      if (!/already exists/i.test(String(error?.message || ''))) throw error;
    }
  }

  throw new Error('Unable to create a unique destination folder name.');
}

async function copyRemoteFileFallback({
  sourceScopeKey = '',
  sourceRelativePath = '',
  destinationScopeKey = '',
  destinationRelativeDir = ''
} = {}) {
  const source = splitRelativePath(sourceRelativePath);
  if (!source.name) throw new Error('Source file name is required.');
  const downloaded = await downloadRemoteUploadFile(sourceScopeKey, sourceRelativePath);
  return gatewayUploadBlob({
    scopeKey: destinationScopeKey || sourceScopeKey,
    relativeDir: destinationRelativeDir,
    desiredName: source.name,
    blob: downloaded.blob,
    mimeType: downloaded.mimeType
  });
}

async function copyRemoteDirectoryFallback({
  sourceScopeKey = '',
  sourceRelativePath = '',
  destinationScopeKey = '',
  destinationRelativeDir = ''
} = {}) {
  const sourceScope = normalizeScopeKey(sourceScopeKey);
  const destinationScope = normalizeScopeKey(destinationScopeKey || sourceScopeKey);
  const sourcePath = cleanRelativePath(sourceRelativePath);
  const destinationDir = cleanRelativePath(destinationRelativeDir);
  const source = splitRelativePath(sourcePath);
  if (!source.name) throw new Error('Source folder name is required.');
  if (sourceScope === destinationScope && isSameOrInsideRelativePath(sourcePath, destinationDir)) {
    throw new Error('A folder cannot be moved or copied into itself.');
  }

  const created = await createAvailableRemoteFolder(destinationScope, destinationDir, source.name);
  const listed = await gatewayListDirectory({
    scopeKey: sourceScope,
    relativeDir: sourcePath
  });
  const entries = Array.isArray(listed?.files) ? listed.files : [];

  for (const entry of entries) {
    const name = clean(entry?.name);
    if (!name) continue;
    const childSourcePath = joinRelative(sourcePath, name);
    if (entry.isDir) {
      // eslint-disable-next-line no-await-in-loop
      await copyRemoteDirectoryFallback({
        sourceScopeKey: sourceScope,
        sourceRelativePath: childSourcePath,
        destinationScopeKey: destinationScope,
        destinationRelativeDir: created.relativeDir
      });
    } else {
      // eslint-disable-next-line no-await-in-loop
      await copyRemoteFileFallback({
        sourceScopeKey: sourceScope,
        sourceRelativePath: childSourcePath,
        destinationScopeKey: destinationScope,
        destinationRelativeDir: created.relativeDir
      });
    }
  }

  return {
    status: 'success',
    message: 'Copied via gateway compatibility fallback.',
    finalName: created.folderName,
    relativePath: joinRelative(destinationScope === 'GLOBAL' ? 'GLOBAL' : `ORG_${destinationScope}`, created.relativeDir)
  };
}

async function gatewayCopyItemFallback({
  sourceScopeKey = '',
  sourceRelativePath = '',
  destinationScopeKey = '',
  destinationRelativeDir = ''
} = {}) {
  const sourceScope = normalizeScopeKey(sourceScopeKey);
  const destinationScope = normalizeScopeKey(destinationScopeKey || sourceScopeKey);
  const sourcePath = cleanRelativePath(sourceRelativePath);
  const destinationDir = cleanRelativePath(destinationRelativeDir);

  try {
    const copiedFile = await copyRemoteFileFallback({
      sourceScopeKey: sourceScope,
      sourceRelativePath: sourcePath,
      destinationScopeKey: destinationScope,
      destinationRelativeDir: destinationDir
    });
    return {
      ...copiedFile,
      message: 'Copied via gateway compatibility fallback.',
      finalName: clean(copiedFile?.fileName) || splitRelativePath(sourcePath).name
    };
  } catch (fileError) {
    if (![403, 404].includes(Number(fileError?.statusCode || 0))) throw fileError;
    return copyRemoteDirectoryFallback({
      sourceScopeKey: sourceScope,
      sourceRelativePath: sourcePath,
      destinationScopeKey: destinationScope,
      destinationRelativeDir: destinationDir
    });
  }
}

async function gatewayMoveItem({
  sourceScopeKey = '',
  sourceRelativePath = '',
  destinationScopeKey = '',
  destinationRelativeDir = ''
} = {}) {
  const payload = {
    sourceScopeKey: clean(sourceScopeKey),
    sourceRelativePath: clean(sourceRelativePath),
    destinationScopeKey: clean(destinationScopeKey),
    destinationRelativeDir: clean(destinationRelativeDir)
  };
  try {
    return await fetchJson('/internal/file-gateway/move', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch (error) {
    if (Number(error?.statusCode || 0) !== 404) throw error;
    const copied = await gatewayCopyItemFallback(payload);
    await gatewayDeleteByRelativePath({
      scopeKey: payload.sourceScopeKey,
      relativePath: payload.sourceRelativePath
    });
    return {
      ...copied,
      message: 'Moved via gateway compatibility fallback.'
    };
  }
}

async function gatewayCopyItem({
  sourceScopeKey = '',
  sourceRelativePath = '',
  destinationScopeKey = '',
  destinationRelativeDir = ''
} = {}) {
  const payload = {
    sourceScopeKey: clean(sourceScopeKey),
    sourceRelativePath: clean(sourceRelativePath),
    destinationScopeKey: clean(destinationScopeKey),
    destinationRelativeDir: clean(destinationRelativeDir)
  };
  try {
    return await fetchJson('/internal/file-gateway/copy', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch (error) {
    if (Number(error?.statusCode || 0) !== 404) throw error;
    return gatewayCopyItemFallback(payload);
  }
}

async function gatewayRenameItem({
  scopeKey = '',
  relativePath = '',
  newName = ''
} = {}) {
  return fetchJson('/internal/file-gateway/rename', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      scopeKey: clean(scopeKey),
      relativePath: clean(relativePath),
      newName: clean(newName)
    })
  });
}

async function gatewayCreateFolder({ scopeKey = '', relativeDir = '', folderName = '' } = {}) {
  return fetchJson('/internal/file-gateway/mkdir', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      scopeKey: clean(scopeKey),
      relativeDir: clean(relativeDir),
      folderName: clean(folderName)
    })
  });
}

async function gatewayListDirectory({ scopeKey = '', relativeDir = '' } = {}) {
  return fetchJson('/internal/file-gateway/list', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      scopeKey: clean(scopeKey),
      relativeDir: clean(relativeDir)
    })
  });
}

async function gatewayListRuntimePackages() {
  return fetchJson('/internal/file-gateway/packages/runtime/list', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({})
  });
}

async function gatewayDownloadRuntimePackage(packageId = '') {
  const response = await fetchGatewayResponse('/internal/file-gateway/packages/runtime/download', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ packageId: clean(packageId) })
  });

  const contentDisposition = String(response.headers.get('content-disposition') || '');
  const fileNameMatch = /filename="([^"]+)"/i.exec(contentDisposition);
  const fileName = clean(fileNameMatch?.[1] || '');
  const mimeType = String(response.headers.get('content-type') || 'application/gzip').toLowerCase();
  const buffer = Buffer.from(await response.arrayBuffer());

  return {
    fileName: fileName || `runtime-package-${clean(packageId) || 'download'}.tar.gz`,
    mimeType,
    size: buffer.length,
    buffer
  };
}

async function gatewayValidateMicrosoftMail({ orgId, certificateId, application }) {
  const test = application ? 'connection' : 'certificate';
  let result;
  try {
    result = await fetchJson('/internal/file-gateway/microsoft-mail/validate', {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orgId, certificateId, test, tenantId: application?.tenantId, clientId: application?.clientId })
    });
  } catch (error) {
    if (error.statusCode === 404) throw new Error('Railway Proxy is active, but the gateway returned HTTP 404 for the Microsoft mail validation route. The certificate folder was not checked. Deploy the updated file gateway to the service configured in RAILWAY_GATEWAY_BASE_URL.');
    if (error.statusCode === 401) throw new Error('Railway rejected the request. Check the file gateway shared key.');
    if (error.statusCode === 400 && error.gatewayPayload?.message) throw new Error(error.gatewayPayload.message);
    throw new Error('Could not validate Microsoft mail through the Railway file gateway. Check the gateway configuration and connection.');
  }
  const { days, expiresAt, thumbprint, warningDays } = result?.certificate || {};
  if (result?.status !== 'success' || result.test !== test || !Number.isInteger(days) || days < 1 ||
      typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt)) ||
      typeof thumbprint !== 'string' || !/^[A-F0-9]{64}$/i.test(thumbprint)) {
    throw new Error('Invalid Microsoft mail validation response. Check that the Railway file gateway is up to date.');
  }
  return { days, expiresAt, thumbprint, warningDays: Number(warningDays) || 0 };
}

async function gatewayDownloadOrgBackup({ orgId = '' } = {}) {
  return fetchGatewayResponse('/internal/file-gateway/org-backup/download', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ orgId: clean(orgId) })
  });
}

async function gatewayRestoreOrgBackup({
  orgId = '',
  buffer = null,
  fileName = 'org-upload-backup.tar.gz',
  mimeType = 'application/gzip'
} = {}) {
  const form = new FormData();
  const source = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  const blob = new Blob([source], { type: clean(mimeType) || 'application/gzip' });
  form.append('orgId', clean(orgId));
  form.append('backupFile', blob, clean(fileName) || 'org-upload-backup.tar.gz');

  return fetchJson('/internal/file-gateway/org-backup/restore', {
    method: 'POST',
    body: form
  });
}

module.exports = {
  gatewayValidateMicrosoftMail,
  readLocalUploadIfPresent,
  gatewayUploadBlob,
  gatewayUploadFile,
  gatewayDownloadByUploadUrl,
  downloadRemoteUploadFile,
  gatewayDeleteByUploadUrl,
  gatewayDeleteByRelativePath,
  gatewayMoveItem,
  gatewayCopyItem,
  gatewayRenameItem,
  gatewayCreateFolder,
  gatewayListDirectory,
  gatewayListRuntimePackages,
  gatewayDownloadRuntimePackage,
  gatewayDownloadOrgBackup,
  gatewayRestoreOrgBackup
};
