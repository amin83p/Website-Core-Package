(function () {
  'use strict';

  const DEVICE_CLASSES = ['nc-preview--mobile', 'nc-preview--tablet', 'nc-preview--desktop'];

  function bindDevicePreview(options = {}) {
    const shellEl = options.shellEl;
    const buttons = options.buttons || {};
    if (!shellEl) return null;

    function setDevice(mode) {
      const token = String(mode || 'desktop').toLowerCase();
      shellEl.classList.remove(...DEVICE_CLASSES);
      if (token === 'mobile') shellEl.classList.add('nc-preview--mobile');
      else if (token === 'tablet') shellEl.classList.add('nc-preview--tablet');
      else shellEl.classList.add('nc-preview--desktop');

      Object.keys(buttons).forEach((key) => {
        const btn = buttons[key];
        if (!btn) return;
        const active = key === token;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }

    if (buttons.mobile) {
      buttons.mobile.addEventListener('click', (e) => {
        e.preventDefault();
        setDevice('mobile');
      });
    }
    if (buttons.tablet) {
      buttons.tablet.addEventListener('click', (e) => {
        e.preventDefault();
        setDevice('tablet');
      });
    }
    if (buttons.desktop) {
      buttons.desktop.addEventListener('click', (e) => {
        e.preventDefault();
        setDevice('desktop');
      });
    }

    setDevice('desktop');
    return { setDevice };
  }

  function previewAssetUrl(origin, assetPath) {
    if (/[?&]preview=1(?:&|$)/i.test(assetPath)) return `${origin}${assetPath}`;
    const separator = assetPath.includes('?') ? '&' : '?';
    return `${origin}${assetPath}${separator}preview=1`;
  }

  function previewImageMimeType(source, fallbackType) {
    const path = String(source || '').split('?')[0].toLowerCase();
    if (path.endsWith('.png')) return 'image/png';
    if (path.endsWith('.jpg') || path.endsWith('.jpeg')) return 'image/jpeg';
    if (path.endsWith('.gif')) return 'image/gif';
    if (path.endsWith('.webp')) return 'image/webp';
    return String(fallbackType || '').trim() || 'image/png';
  }

  function blobToDataUrl(blob, mimeType) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const value = String(reader.result || '');
        resolve(value.replace(/^data:[^;]+/i, `data:${mimeType}`));
      };
      reader.onerror = () => reject(reader.error || new Error('Unable to read preview image.'));
      reader.readAsDataURL(blob);
    });
  }

  function rewriteEmailPreviewAssetUrls(html, origin) {
    let doc = String(html || '');
    if (!doc || !origin) return doc;
    doc = doc.replace(
      /\bsrc=(["'])(\/uploads\/[^"']+)\1/gi,
      (_, quote, path) => `src=${quote}${previewAssetUrl(origin, path)}${quote}`
    );
    doc = doc.replace(/\bsrc=(["'])(\/(?!uploads\/)[^"']+)\1/gi, (_, quote, path) => `src=${quote}${origin}${path}${quote}`);
    doc = doc.replace(
      /\bsrc=(["'])https?:\/\/[^"']+(\/uploads\/[^"']+)\1/gi,
      (_, quote, path) => `src=${quote}${previewAssetUrl(origin, path)}${quote}`
    );
    doc = doc.replace(
      /\bsrc=(["'])(?:\.\/)?(uploads\/[^"']+)\1/gi,
      (_, quote, path) => `src=${quote}${origin}/${path}${path.includes('preview=1') ? '' : '?preview=1'}${quote}`
    );
    doc = doc.replace(
      /\bhref=(["'])(\/uploads\/[^"']+)\1/gi,
      (_, quote, path) => `href=${quote}${previewAssetUrl(origin, path)}${quote}`
    );
    if (/<base[\s>]/i.test(doc)) return doc;
    if (/<head[\s>]/i.test(doc)) {
      const safeOrigin = `${origin}/`;
      return doc.replace(/<head(\s[^>]*)?>/i, (match) => `${match}<base href="${safeOrigin.replace(/"/g, '&quot;')}">`);
    }
    return doc;
  }

  function prepareEmailPreviewSrcdoc(html) {
    const origin = String(window.location.origin || '').trim().replace(/\/$/, '');
    return rewriteEmailPreviewAssetUrls(html, origin);
  }

  async function prepareEmailPreviewSrcdocAsync(html) {
    const origin = String(window.location.origin || '').trim().replace(/\/$/, '');
    let output = rewriteEmailPreviewAssetUrls(html, origin);
    if (!output || !origin) return output;

    const sources = [...new Set([...output.matchAll(/\bsrc=(["'])([^"']+)\1/gi)]
      .map((match) => match[2])
      .filter((source) => /\/uploads\//i.test(source) && !/^data:/i.test(source)))];

    for (const source of sources) {
      try {
        const assetUrl = /^https?:\/\//i.test(source)
          ? source
          : `${origin}${source.startsWith('/') ? source : `/${source}`}`;
        // eslint-disable-next-line no-await-in-loop
        const response = await fetch(assetUrl, { credentials: 'same-origin' });
        if (!response.ok) continue;
        // eslint-disable-next-line no-await-in-loop
        const blob = await response.blob();
        if (!blob.size || blob.size > 5 * 1024 * 1024) continue;
        const mimeType = previewImageMimeType(source, blob.type);
        // eslint-disable-next-line no-await-in-loop
        const dataUrl = await blobToDataUrl(new Blob([blob], { type: mimeType }), mimeType);
        output = output.split(`src="${source}"`).join(`src="${dataUrl}"`);
        output = output.split(`src='${source}'`).join(`src='${dataUrl}'`);
      } catch (_) {
        // Keep the rewritten URL when an optional asset cannot be fetched.
      }
    }

    return output;
  }

  window.NotificationCenterEmailPreviewDevices = {
    bindDevicePreview,
    prepareEmailPreviewSrcdoc,
    prepareEmailPreviewSrcdocAsync
  };
})();