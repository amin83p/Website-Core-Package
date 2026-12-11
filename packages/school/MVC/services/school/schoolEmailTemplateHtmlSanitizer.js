'use strict';

const ALLOWED_TAGS = new Set([
  'a', 'b', 'blockquote', 'body', 'br', 'code', 'div', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'head', 'hr', 'html', 'i', 'img', 'li', 'ol', 'p', 'pre', 'small', 'span', 'strong', 'style',
  'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul'
]);
const VOID_TAGS = new Set(['br', 'hr', 'img']);
const ALLOWED_ATTRIBUTES = new Set([
  'align', 'alt', 'border', 'cellpadding', 'cellspacing', 'class', 'colspan', 'height', 'href', 'id',
  'rel', 'role', 'rowspan', 'scope', 'src', 'style', 'target', 'title', 'valign', 'width'
]);

function isTemplateToken(value) {
  return /^\{\{\s*[A-Za-z0-9_-]+\s*\}\}$/.test(String(value == null ? '' : value).trim());
}

function safeUploadUrl(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!/^\/uploads\//i.test(raw)) return '';
  // Media-library filenames may contain spaces or Unicode characters. Keep the
  // controlled upload namespace while rejecting markup, control characters,
  // backslashes, query fragments, and traversal segments.
  if (/[\u0000-\u001f<>"`\\?#]/.test(raw)) return '';
  const segments = raw.split('/').slice(2);
  if (segments.some((segment) => segment === '.' || segment === '..')) return '';
  try {
    const decodedSegments = decodeURIComponent(raw).split('/').slice(2);
    if (decodedSegments.some((segment) => segment === '.' || segment === '..')) return '';
  } catch (_) {
    return '';
  }
  return raw;
}

function safeUrl(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  if (/^(https?:|cid:)/i.test(raw)) return raw;
  // Preserve registered template URL tokens through the first sanitization pass.
  // The template service validates and renders these tokens before sanitizing the
  // final HTML again, so unknown or unsafe values cannot reach the delivered email.
  if (isTemplateToken(raw)) return raw;
  // Images selected from the school media library are stored as root-relative
  // upload references. Keep only the controlled upload namespace; protocol-relative
  // URLs and data/javascript URLs remain rejected.
  const uploadUrl = safeUploadUrl(raw);
  if (uploadUrl) return uploadUrl;
  return '';
}

function sanitizeStyle(value) {
  const raw = String(value == null ? '' : value);
  if (/(?:expression|javascript\s*:|vbscript\s*:|@import|url\s*\(\s*['"]?\s*(?:javascript|data):)/i.test(raw)) return '';
  return raw.replace(/[<>]/g, '').trim();
}

function sanitizeAttributes(rawAttributes) {
  const attributes = String(rawAttributes || '').matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g);
  return Array.from(attributes, ([, rawName, doubleValue, singleValue, bareValue]) => {
    const name = String(rawName || '').toLowerCase();
    if (!ALLOWED_ATTRIBUTES.has(name) || name.startsWith('on') || name === 'srcdoc') return '';
    let value = doubleValue ?? singleValue ?? bareValue ?? '';
    if (name === 'href' || name === 'src') {
      value = safeUrl(value);
      if (!value) return '';
    }
    if (name === 'style') {
      value = sanitizeStyle(value);
      if (!value) return '';
    }
    return ` ${name}="${String(value).replace(/&(?!(?:amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);)/gi, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"`;
  }).join('');
}

function sanitizeEmailHtml(value) {
  let html = String(value == null ? '' : value);
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  html = html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi, (_full, open, css, close) => `${open}${sanitizeStyle(css)}${close}`);
  html = html.replace(/<(script|iframe|form|object|embed|svg|math|link|meta|base|input|button|textarea|select|option|video|audio|canvas)\b[\s\S]*?<\/\1\s*>/gi, '');
  html = html.replace(/<(script|iframe|form|object|embed|svg|math|link|meta|base|input|button|textarea|select|option|video|audio|canvas)\b[^>]*\/?>/gi, '');
  return html.replace(/<!doctype\s+html\s*>|<\/?([A-Za-z][A-Za-z0-9-]*)((?:"[^"]*"|'[^']*'|[^'"<>])*)>|</gi, (full, rawTag, attrs) => {
    if (full === '<') return '&lt;';
    if (!rawTag) return '<!doctype html>';
    const tag = String(rawTag || '').toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return '';
    if (full.startsWith('</')) return VOID_TAGS.has(tag) ? '' : `</${tag}>`;
    return `<${tag}${sanitizeAttributes(String(attrs || '').trim())}${VOID_TAGS.has(tag) ? ' /' : ''}>`;
  });
}

module.exports = {
  ALLOWED_TAGS,
  sanitizeEmailHtml,
  sanitizeStyle,
  safeUrl,
  safeUploadUrl,
  isTemplateToken
};
