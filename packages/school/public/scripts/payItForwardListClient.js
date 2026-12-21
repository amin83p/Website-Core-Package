(function (global) {
  'use strict';

  function plainMessage(value) {
    return String(value || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function apiHeaders() {
    const csrf = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content')
      || document.querySelector('input[name="_csrf"]')?.value
      || '';
    const headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Ajax-Request': 'true'
    };
    if (csrf) headers['CSRF-Token'] = csrf;
    const actionStateId = String(document.getElementById('actionStateIdRef')?.dataset?.id || '').trim();
    if (actionStateId) headers['X-Action-State-Id'] = actionStateId;
    return headers;
  }

  async function showConfirm(title, message) {
    if (typeof global.showMessageModal === 'function' && document.getElementById('messageModal')) {
      const result = await global.showMessageModal({
        title,
        message: plainMessage(message),
        icon: 'warning',
        buttons: [
          { text: 'Cancel', class: 'btn-outline-secondary', value: false },
          { text: 'Delete', class: 'btn-danger', value: true }
        ]
      });
      return result === true;
    }
    return global.confirm(plainMessage(message));
  }

  function removeRowFromTable(entryId) {
    const row = document.querySelector(`#first-table tr[data-entry-id="${entryId}"]`);
    if (!row) return;
    row.remove();
    const tbody = document.querySelector('#first-table tbody');
    const dataRows = tbody?.querySelectorAll('tr[data-entry-id]');
    if (tbody && (!dataRows || !dataRows.length)) {
      const empty = document.createElement('tr');
      empty.setAttribute('data-empty-row', '');
      empty.innerHTML = '<td colspan="5" class="text-center py-4 text-muted">No entries found.</td>';
      tbody.appendChild(empty);
    }
  }

  async function deleteEntry(entryId, label) {
    const ok = await showConfirm('Delete entry', `Delete "${label || 'this entry'}"? This cannot be undone.`);
    if (!ok) return;
    const res = await fetch(`/school/pay-it-forward/api/${encodeURIComponent(entryId)}/delete`, {
      method: 'POST',
      headers: apiHeaders(),
      body: JSON.stringify({})
    });
    let data = {};
    try {
      data = await res.json();
    } catch (_) {
      data = {};
    }
    if (!res.ok) {
      const msg = data.message || 'Delete failed.';
      if (typeof global.showMessageModal === 'function') {
        await global.showMessageModal({
          title: 'Delete failed',
          message: plainMessage(msg),
          icon: 'error',
          buttons: [{ text: 'OK', class: 'btn-danger' }]
        });
      } else {
        global.alert(msg);
      }
      return;
    }
    removeRowFromTable(entryId);
  }

  function bindPhotoViewerButtons(root) {
    const scope = root && typeof root.querySelectorAll === 'function' ? root : document;
    scope.querySelectorAll('[data-pif-photo-open]').forEach((btn) => {
      if (btn.dataset.pifPhotoBound === '1') return;
      btn.dataset.pifPhotoBound = '1';
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        const url = String(btn.getAttribute('data-url') || '').trim();
        const name = String(btn.getAttribute('data-filename') || 'Photo').trim();
        const mime = String(btn.getAttribute('data-mime') || 'image/jpeg').trim();
        if (!url) return;
        if (global.ImageViewer && typeof global.ImageViewer.open === 'function') {
          const viewerEl = document.getElementById('imageViewerModal');
          if (viewerEl) {
            global.SchoolModalStack?.mountModalToBody?.(viewerEl);
          }
          global.ImageViewer.open(url, name, mime);
          return;
        }
        global.open(url, '_blank', 'noopener,noreferrer');
      });
    });
  }

  function bindListEvents() {
    bindPhotoViewerButtons(document);
    document.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-pif-list-delete]');
      if (!btn) return;
      ev.preventDefault();
      void deleteEntry(btn.getAttribute('data-entry-id'), btn.getAttribute('data-entry-label'));
    });
  }

  function init() {
    bindListEvents();
  }

  document.addEventListener('DOMContentLoaded', init);
}(typeof window !== 'undefined' ? window : globalThis));