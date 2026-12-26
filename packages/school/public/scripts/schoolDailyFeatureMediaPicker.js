(function initSchoolDailyFeatureMediaPicker(global) {
  'use strict';

  const DEFAULT_FOLDER = 'school/word-of-day';

  const FEATURE_CONFIG = Object.freeze({
    wordOfDay: {
      apiBase: '/school/word-of-day',
      defaultFolder: DEFAULT_FOLDER
    },
    payItForward: {
      apiBase: '/school/pay-it-forward',
      defaultFolder: 'school.payItForward'
    },
    wisdomOfDay: {
      apiBase: '/school/wisdom-of-day',
      defaultFolder: DEFAULT_FOLDER
    }
  });

  function mediaRefFromRow(row = {}) {
    const url = String(row.url || row.path || '').trim();
    if (!url) return null;
    return {
      url,
      fileName: String(row.originalName || row.name || row.filename || '').trim(),
      mimeType: String(row.mimeType || '').trim(),
      sizeBytes: Number.isFinite(Number(row.size)) ? Math.max(0, Math.floor(Number(row.size))) : 0,
      source: 'library'
    };
  }

  async function fetchLibrary(apiBase, { folder = '', kind = 'photo', headers = {} } = {}) {
    const params = new URLSearchParams();
    if (folder) params.set('folder', folder);
    params.set('kind', kind);
    const url = `${apiBase}/api/media/library?${params.toString()}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Ajax-Request': 'true',
        ...headers
      },
      credentials: 'same-origin'
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.message || 'Unable to load media library.');
    }
    return data;
  }

  async function uploadToLibrary(apiBase, file, kind, { headers = {}, entryId = '' } = {}) {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('kind', kind);
    fd.append('entryId', entryId || 'entry_unsaved');
    const requestHeaders = {
      Accept: 'application/json',
      'X-Ajax-Request': 'true',
      ...headers
    };
    delete requestHeaders['Content-Type'];
    delete requestHeaders['content-type'];
    const res = await fetch(`${apiBase}/api/media/upload?kind=${encodeURIComponent(kind)}`, {
      method: 'POST',
      headers: requestHeaders,
      body: fd,
      credentials: 'same-origin'
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.message || 'Upload failed.');
    }
    const media = data.media || {};
    return {
      ...media,
      source: media.source || 'upload'
    };
  }

  async function openDailyMediaPicker(options = {}) {
    const feature = String(options.feature || 'wordOfDay');
    const kind = String(options.kind || 'photo').toLowerCase() === 'audio' ? 'audio' : 'photo';
    const cfg = FEATURE_CONFIG[feature] || FEATURE_CONFIG.wordOfDay;
    const modalApi = global.MediaManagerModal;
    if (!modalApi || typeof modalApi.open !== 'function') {
      throw new Error('Media library is not available on this page.');
    }
    const apiHeaders = typeof options.apiHeaders === 'function' ? options.apiHeaders : () => ({});
    const entryId = String(options.entryId || '').trim();
    const title = kind === 'audio' ? 'Choose existing audio' : 'Choose existing photo';

    await modalApi.open({
      title,
      mode: 'assign',
      mediaKind: kind === 'audio' ? 'audio' : 'image',
      maxSelection: 1,
      defaultView: 'tile',
      defaultFolder: cfg.defaultFolder,
      forceRefresh: true,
      onRefresh: async (query = {}) => {
        const data = await fetchLibrary(cfg.apiBase, {
          folder: query.folder,
          kind,
          headers: apiHeaders()
        });
        return {
          rows: Array.isArray(data.results) ? data.results : [],
          folders: Array.isArray(data.folders) ? data.folders : [],
          currentFolder: data.currentFolder || '',
          parentFolder: data.parentFolder || '',
          defaultFolder: data.defaultFolder || cfg.defaultFolder,
          defaults: data.defaults || null,
          message: data.message || ''
        };
      },
      onUpload: async (files, uploadContext = {}) => {
        const list = Array.isArray(files) ? files : [];
        if (!list.length) return [];
        const uploaded = [];
        for (const file of list) {
          // eslint-disable-next-line no-await-in-loop
          const media = await uploadToLibrary(cfg.apiBase, file, kind, {
            headers: apiHeaders(),
            entryId
          });
          uploaded.push({
            id: media.url,
            name: media.fileName,
            originalName: media.fileName,
            url: media.url,
            mimeType: media.mimeType,
            size: media.sizeBytes
          });
        }
        return uploaded;
      },
      onApply: async (selectedRows) => {
        const rows = Array.isArray(selectedRows) ? selectedRows : [];
        if (!rows.length) throw new Error('Select at least one file.');
        const ref = mediaRefFromRow(rows[0]);
        if (!ref) throw new Error('Selected file is missing a URL.');
        if (typeof options.onSelected === 'function') {
          await options.onSelected(ref, kind);
        }
      }
    });
  }

  global.SchoolDailyFeatureMediaPicker = {
    openDailyMediaPicker,
    mediaRefFromRow,
    fetchLibrary
  };
})(window);