(function initStudentDirectoryTypeahead(global) {
  'use strict';

  const DEFAULT_API = '/school/student-management/api/students/search';
  const DEFAULT_MIN_CHARS = 3;
  const DEFAULT_DEBOUNCE_MS = 250;
  const DEFAULT_LIMIT = 12;

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function bindStudentDirectoryTypeahead(options = {}) {
    const inputEl = options.inputEl;
    const listEl = options.listEl;
    const wrapEl = options.wrapEl || inputEl?.closest('[data-student-directory-typeahead-wrap]')
      || inputEl?.parentElement;
    if (!inputEl || !listEl) {
      return { clearList: () => {}, destroy: () => {} };
    }

    const minChars = Number.isFinite(Number(options.minChars))
      ? Math.max(1, Number(options.minChars))
      : DEFAULT_MIN_CHARS;
    const debounceMs = Number.isFinite(Number(options.debounceMs))
      ? Math.max(0, Number(options.debounceMs))
      : DEFAULT_DEBOUNCE_MS;
    const limit = Number.isFinite(Number(options.limit))
      ? Math.max(1, Number(options.limit))
      : DEFAULT_LIMIT;
    const apiUrl = String(options.apiUrl || DEFAULT_API).trim() || DEFAULT_API;
    const onPick = typeof options.onPick === 'function' ? options.onPick : () => {};

    let searchTimer = null;
    let searchAbort = null;
    let activeIndex = -1;
    const abortFns = [];

    function clearList() {
      listEl.innerHTML = '';
      activeIndex = -1;
      inputEl.setAttribute('aria-expanded', 'false');
    }

    function renderLoading() {
      activeIndex = -1;
      listEl.innerHTML = '<li class="roll-enroll-student-suggest-loading px-3 py-2 small text-muted">Searching students…</li>';
      inputEl.setAttribute('aria-expanded', 'true');
    }

    function renderResults(rows) {
      activeIndex = -1;
      const items = Array.isArray(rows) ? rows : [];
      if (!items.length) {
        listEl.innerHTML = '<li class="px-3 py-2 small text-muted">No students match this search.</li>';
        inputEl.setAttribute('aria-expanded', 'true');
        return;
      }
      listEl.innerHTML = items.map((row, index) => {
        const id = String(row?.id || '').trim();
        const name = String(row?.name || id).trim();
        const subtitle = String(row?.subtitle || id).trim();
        return [
          '<li role="presentation">',
          '<button type="button" class="roll-enroll-student-suggest-item" role="option"',
          ` data-student-directory-pick="${escapeHtml(id)}" data-student-directory-index="${index}">`,
          `<div class="fw-semibold">${escapeHtml(name)}</div>`,
          `<div class="small text-muted">${escapeHtml(subtitle)}</div>`,
          '</button>',
          '</li>'
        ].join('');
      }).join('');
      inputEl.setAttribute('aria-expanded', 'true');
    }

    function setActiveSuggestion(nextIndex) {
      const buttons = listEl.querySelectorAll('.roll-enroll-student-suggest-item');
      if (!buttons.length) return;
      const max = buttons.length - 1;
      let idx = Number(nextIndex);
      if (!Number.isFinite(idx)) idx = 0;
      if (idx < 0) idx = max;
      if (idx > max) idx = 0;
      activeIndex = idx;
      buttons.forEach((btn, i) => {
        btn.classList.toggle('is-active', i === activeIndex);
      });
      const active = buttons[activeIndex];
      if (active && typeof active.scrollIntoView === 'function') {
        active.scrollIntoView({ block: 'nearest' });
      }
    }

    function pickRow(row) {
      if (!row) return;
      clearList();
      onPick(row);
    }

    function pickFromButton(btn) {
      if (!btn) return;
      const id = String(btn.getAttribute('data-student-directory-pick') || '').trim();
      const nameEl = btn.querySelector('.fw-semibold');
      pickRow({
        id,
        name: nameEl ? String(nameEl.textContent || '').trim() : id
      });
    }

    async function runSearch(query) {
      const q = String(query || '').trim();
      if (q.length < minChars) {
        clearList();
        return;
      }
      if (searchAbort) {
        try { searchAbort.abort(); } catch (_) { /* ignore */ }
      }
      searchAbort = new AbortController();
      renderLoading();
      try {
        const params = new URLSearchParams();
        params.set('q', q);
        params.set('limit', String(limit));
        const response = await fetch(`${apiUrl}?${params.toString()}`, {
          headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          credentials: 'same-origin',
          signal: searchAbort.signal
        });
        const payload = await response.json().catch(() => ({ status: 'error' }));
        if (!response.ok || payload.status !== 'success') {
          renderResults([]);
          return;
        }
        renderResults(payload.results || []);
      } catch (error) {
        if (error && error.name === 'AbortError') return;
        renderResults([]);
      }
    }

    function onInput() {
      const q = String(inputEl.value || '').trim();
      if (searchTimer) clearTimeout(searchTimer);
      if (q.length < minChars) {
        clearList();
        return;
      }
      searchTimer = setTimeout(() => {
        searchTimer = null;
        void runSearch(q);
      }, debounceMs);
    }

    function onInputKeydown(event) {
      const key = event.key || '';
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        if (!listEl.querySelector('.roll-enroll-student-suggest-item')) return;
        event.preventDefault();
        const delta = key === 'ArrowDown' ? 1 : -1;
        const base = activeIndex < 0 ? -1 : activeIndex;
        setActiveSuggestion(base + delta);
        return;
      }
      if (key === 'Enter') {
        const buttons = listEl.querySelectorAll('.roll-enroll-student-suggest-item');
        if (!buttons.length || activeIndex < 0) return;
        event.preventDefault();
        pickFromButton(buttons[activeIndex]);
        return;
      }
      if (key === 'Escape') {
        clearList();
      }
    }

    function onListClick(event) {
      const btn = event.target.closest('.roll-enroll-student-suggest-item');
      if (!btn) return;
      event.preventDefault();
      pickFromButton(btn);
    }

    function onDocumentMouseDown(event) {
      const target = event.target;
      if (wrapEl && wrapEl.contains(target)) return;
      clearList();
    }

    inputEl.addEventListener('input', onInput);
    inputEl.addEventListener('keydown', onInputKeydown);
    listEl.addEventListener('click', onListClick);
    document.addEventListener('mousedown', onDocumentMouseDown);

    abortFns.push(() => inputEl.removeEventListener('input', onInput));
    abortFns.push(() => inputEl.removeEventListener('keydown', onInputKeydown));
    abortFns.push(() => listEl.removeEventListener('click', onListClick));
    abortFns.push(() => document.removeEventListener('mousedown', onDocumentMouseDown));
    abortFns.push(() => {
      if (searchTimer) clearTimeout(searchTimer);
      if (searchAbort) {
        try { searchAbort.abort(); } catch (_) { /* ignore */ }
      }
    });

    return {
      clearList,
      destroy: () => {
        abortFns.forEach((fn) => fn());
        clearList();
      }
    };
  }

  global.StudentDirectoryTypeahead = {
    bind: bindStudentDirectoryTypeahead,
    DEFAULT_MIN_CHARS,
    DEFAULT_API
  };
})(typeof window !== 'undefined' ? window : globalThis);