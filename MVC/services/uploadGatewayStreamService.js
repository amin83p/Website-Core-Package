'use strict';

const { pipeline } = require('node:stream/promises');
const { setTimeout: delay } = require('node:timers/promises');
const uploadPathUtils = require('../utils/uploadPathUtils');
const {
  getGatewayBaseUrl,
  getGatewayTimeoutMs,
  isRailwayProxyMode,
  isBrowserUnsafeGatewayBaseUrl,
  getUploadRemoteReadMode
} = require('../utils/uploadModeUtils');
const { downloadRemoteUploadFile } = require('./fileGatewayClientService');

function clean(value) {
  return String(value || '').trim();
}

function shouldRedirectRemoteUploadRead() {
  return getUploadRemoteReadMode() !== 'proxy';
}

function requestUploadPath(req) {
  const pathname = String(req.originalUrl || req.url || '').split(/[?#]/, 1)[0];
  const relative = uploadPathUtils.extractRelativeUploadPath(pathname);
  // Only accept individual filename components. Never let URL normalization
  // move a gateway request outside its original upload folder.
  if (relative.split('/').some(part => /^(?:\.|%2e){1,2}$|%2f|%5c/i.test(part))) return '';
  return relative;
}

function buildPublicGatewayUploadUrlFromRequest(req = {}) {
  const baseUrl = getGatewayBaseUrl();
  if (!baseUrl || isBrowserUnsafeGatewayBaseUrl(baseUrl)) return '';
  const relative = requestUploadPath(req);
  if (!relative) return '';
  const encoded = relative.split('/').filter(Boolean).map((part) => {
    let decoded = part;
    try {
      decoded = decodeURIComponent(part);
    } catch (_) {
      decoded = part;
    }
    return encodeURIComponent(decoded);
  }).join('/');
  return `${baseUrl.replace(/\/+$/, '')}/uploads/${encoded}`;
}

function cleanRelativePath(value = '') {
  return String(value || '').trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
}

function isBrowserStreamableMediaPath(relativePath = '') {
  return /\.(mp3|wav|ogg|m4a|aac|webm)(\?|$)/i.test(cleanRelativePath(relativePath));
}

function mimeTypeForUploadRelativePath(relativePath = '') {
  const lower = cleanRelativePath(relativePath).toLowerCase();
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.aac')) return 'audio/aac';
  if (lower.endsWith('.webm')) return 'audio/webm';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.ico')) return 'image/x-icon';
  if (lower.endsWith('.jfif') || lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return '';
}

function parseUploadsRelativePath(relativePath = '') {
  const parts = cleanRelativePath(relativePath).split('/').filter(Boolean);
  if (!parts.length) return null;
  const head = parts[0].toUpperCase();
  if (head === 'GLOBAL') {
    return { scopeKey: 'GLOBAL', relativePath: parts.slice(1).join('/') };
  }
  if (head.startsWith('ORG_')) {
    return {
      scopeKey: head.replace(/^ORG_/, ''),
      relativePath: parts.slice(1).join('/')
    };
  }
  return null;
}

// Public images have the same static URL that redirect mode uses. Stream that
// resource on our origin instead of making a signed file-manager POST per photo.
async function proxyPublicImage(url, res) {
  const signal = AbortSignal.timeout(getGatewayTimeoutMs());
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      redirect: 'manual',
      headers: { Accept: 'image/*', 'X-Public-Image-Proxy': '1' },
      signal
    });
    const type = (response.headers.get('content-type') || '').split(';')[0].trim();
    if (response.status === 200 && /^image\//i.test(type) && response.body) {
      res.setHeader('Content-Type', type);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return pipeline(response.body, res);
    }
    await response.body?.cancel();
    const retryAfter = response.headers.get('retry-after');
    if (!attempt && [429, 502, 503, 504].includes(response.status)) {
      const waitMs = retryAfter == null ? 1500 : /^\d+$/.test(retryAfter)
        ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
      if (waitMs >= 0 && waitMs <= 10000) {
        await delay(waitMs, undefined, { signal });
        if (res.destroyed) return;
        continue;
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    if (retryAfter) res.setHeader('Retry-After', retryAfter);
    const status = response.status === 429 ? 429 : response.status >= 400 && response.status < 500 ? 404 : 502;
    return res.status(status).send('Image unavailable');
  }
}

async function streamUploadFromGateway(req, res) {
  const relative = requestUploadPath(req);
  if (!relative) {
    res.status(404).send('Not found');
    return;
  }
  const parsed = parseUploadsRelativePath(relative);
  if (!parsed) {
    res.status(404).send('Not found');
    return;
  }

  // Preview iframes and browser-side preview asset inlining must stay on the
  // application origin. A redirect to the remote gateway can be blocked by
  // iframe/CORS policy even though the image would load in a normal page.
  const forcePreviewStream = String(req.query?.preview || '').trim() === '1';
  const forceSameOriginStream = forcePreviewStream || isBrowserStreamableMediaPath(relative);
  const mediaMime = mimeTypeForUploadRelativePath(relative);
  if (shouldRedirectRemoteUploadRead() && !forceSameOriginStream) {
    const remoteUrl = buildPublicGatewayUploadUrlFromRequest(req);
    if (remoteUrl) {
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.redirect(307, remoteUrl);
    }
  }

  try {
    if (!forceSameOriginStream && isRailwayProxyMode() && mediaMime.startsWith('image/')
        && !req.headers?.['x-public-image-proxy']) {
      const url = buildPublicGatewayUploadUrlFromRequest(req);
      if (url && new URL(url).host !== req.headers?.host) {
        return await proxyPublicImage(url, res);
      }
    }
    let decodedRelativePath = String(parsed.relativePath || '');
    try {
      decodedRelativePath = decodeURIComponent(decodedRelativePath);
    } catch (_) {
      // keep encoded path when URI decoding fails
    }
    const downloaded = await downloadRemoteUploadFile(parsed.scopeKey, decodedRelativePath);
    const buffer = Buffer.from(await downloaded.blob.arrayBuffer());
    res.setHeader('Content-Type', mediaMime || downloaded.mimeType || 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(buffer);
  } catch (error) {
    if (res.destroyed || res.headersSent) return;
    console.warn('[UploadGatewayStream] Failed to stream upload:', error?.message || error);
    const isProd = String(process.env.NODE_ENV || '').toLowerCase() === 'production';
    if (isProd) {
      res.status(404).send('Not found');
      return;
    }
    res.status(502).send(error?.message || 'Gateway upload stream failed.');
  }
}

module.exports = {
  parseUploadsRelativePath,
  streamUploadFromGateway,
  buildPublicGatewayUploadUrlFromRequest,
  shouldRedirectRemoteUploadRead,
  isBrowserStreamableMediaPath,
  mimeTypeForUploadRelativePath
};
