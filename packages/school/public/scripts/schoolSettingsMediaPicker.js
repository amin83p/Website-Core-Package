(function initSchoolSettingsMediaPicker(global) {
  'use strict';

  const LIBRARY_URL = '/school/settings/email-templates/media/library';
  const UPLOAD_URL = '/school/settings/email-templates/media/upload';
  const DEFAULT_FOLDER = 'school/settings/email_templates';

  function mediaRefFromRow(row = {}) {
    const url = String(row.url || row.path || '').trim();
    if (!url) return null;
    return {
      url,
      fileName: String(row.originalName || row.name || row.filename || '').trim(),
      mimeType: String(row.mimeType || '').trim(),
      sizeBytes: Number.isFinite(Number(row.size)) ? Math.max(0, Math.floor(Number(row.size))) : 0,
      source: String(row.source || 'school_settings_library')
    };
  }

  async function fetchLibrary({ folder = '', headers = {} } = {}) {
    const params = new URLSearchParams();
    params.set('folder', folder || '');
    const query = params.toString();
    const res = await fetch(query ? `${LIBRARY_URL}?${query}` : LIBRARY_URL, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Ajax-Request': 'true',
        ...headers
      },
      credentials: 'same-origin'
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || 'Unable to load the school files.');
    return data;
  }

  async function uploadToLibrary(files, { folder = '', headers = {} } = {}) {
    const fd = new FormData();
    (Array.isArray(files) ? files : []).forEach((file) => fd.append('files', file));
    fd.append('folder', folder || '');
    const actionStateId = document.getElementById('schoolEmailTemplatesActionStateId')?.value || '';
    if (actionStateId) fd.append('actionStateId', actionStateId);
    const requestHeaders = {
      Accept: 'application/json',
      'X-Ajax-Request': 'true',
      ...headers
    };
    if (actionStateId) requestHeaders['X-Action-State-Id'] = actionStateId;
    const res = await fetch(UPLOAD_URL, {
      method: 'POST',
      headers: requestHeaders,
      body: fd,
      credentials: 'same-origin'
    });
    const data = await res.json().catch(() => ({}));
    const nextActionStateId = res.headers.get('X-Action-State-Id') || res.headers.get('x-action-state-id') || '';
    if (nextActionStateId) {
      const actionStateInput = document.getElementById('schoolEmailTemplatesActionStateId');
      if (actionStateInput) actionStateInput.value = nextActionStateId;
    }
    if (!res.ok) throw new Error(data.message || 'Image upload failed.');
    return data;
  }

  async function openSchoolSettingsMediaPicker(options = {}) {
    const modalApi = global.MediaManagerModal;
    if (!modalApi || typeof modalApi.open !== 'function') {
      throw new Error('Media library is not available on this page.');
    }
    const apiHeaders = typeof options.apiHeaders === 'function' ? options.apiHeaders : () => ({});

    await modalApi.open({
      title: options.title || 'Select Image From School Files',
      mode: 'assign',
      mediaKind: 'image',
      maxSelection: 1,
      defaultView: 'tile',
      defaultFolder: DEFAULT_FOLDER,
      forceRefresh: true,
      onRefresh: async (query = {}) => {
        const data = await fetchLibrary({ folder: query.folder, headers: apiHeaders() });
        return {
          rows: Array.isArray(data.results) ? data.results : [],
          folders: Array.isArray(data.folders) ? data.folders : [],
          currentFolder: data.currentFolder || '',
          parentFolder: data.parentFolder || '',
          defaultFolder: data.defaultFolder || DEFAULT_FOLDER,
          scopeFolder: data.scopeFolder || '',
          defaults: data.defaults || null,
          message: data.message || ''
        };
      },
      onUpload: async (files, uploadContext = {}) => {
        const uploadFolder = Object.prototype.hasOwnProperty.call(uploadContext, 'currentFolder')
          ? uploadContext.currentFolder
          : (uploadContext.defaultFolder || DEFAULT_FOLDER);
        const data = await uploadToLibrary(files, {
          folder: uploadFolder,
          headers: apiHeaders()
        });
        return {
          rows: Array.isArray(data.results) ? data.results : [],
          message: data.message || ''
        };
      },
      onApply: async (selectedRows) => {
        const rows = Array.isArray(selectedRows) ? selectedRows : [];
        if (!rows.length) throw new Error('Select an image.');
        const ref = mediaRefFromRow(rows[0]);
        if (!ref) throw new Error('Selected image is missing a URL.');
        if (typeof options.onSelected === 'function') await options.onSelected(ref, rows[0]);
      }
    });
  }

  global.SchoolSettingsMediaPicker = {
    openSchoolSettingsMediaPicker,
    mediaRefFromRow,
    fetchLibrary
  };
})(window);
