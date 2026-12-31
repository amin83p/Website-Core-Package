/* eslint-disable */
(function (global) {
  'use strict';

  let prepareAvailability;
  const availabilitySrc = global.document?.currentScript?.dataset?.availabilitySrc;
  if (availabilitySrc && !global.openTeacherProgramSlotAvailabilityModal) {
    let loading = false;
    global.openTeacherProgramSlotAvailabilityModal = async function loadAvailability() {
      if (loading) return;
      loading = true;
      const button = global.document.getElementById('btn_teacherProgramSlotAvailability');
      if (button) button.disabled = true;
      if (prepareAvailability && !(await prepareAvailability())) {
        loading = false;
        if (button) button.disabled = false;
        global.showMessageModal?.({ title: 'Teacher availability', message: 'Could not load enrollment tools. Please retry.', icon: 'warning' });
        return;
      }
      const script = global.document.createElement('script');
      script.src = availabilitySrc;
      script.onload = script.onerror = () => {
        loading = false;
        if (button) button.disabled = false;
        const open = global.openTeacherProgramSlotAvailabilityModal;
        if (typeof open === 'function' && open !== loadAvailability) {
          open();
          return;
        }
        script.remove();
        global.showMessageModal?.({
          title: 'Teacher availability',
          message: 'Could not load teacher availability. Please try again.',
          icon: 'warning',
          buttons: [{ text: 'OK', class: 'btn-primary' }]
        });
      };
      global.document.head.appendChild(script);
    };
  }

  function todayIso(timeZone) {
    const now = new Date();
    try {
      return new Intl.DateTimeFormat('sv-SE', { timeZone: timeZone || undefined }).format(now);
    } catch {
      return new Intl.DateTimeFormat('sv-SE').format(now);
    }
  }

  function installWeekTools(deps) {
    const tools = document.getElementById('scheduleWeekTools');
    const core = global.SessionCalendarCore;
    if (!tools || !core) return {};
    const label = document.getElementById('scheduleRangeLabel');
    const formatter = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    let anchor = '';
    const today = () => todayIso(deps.orgTimeZone);
    function syncRange() {
      const { startDate, endDate } = deps.getScheduleRange();
      const valid = startDate && endDate && startDate <= endDate;
      const days = valid ? core.daysBetweenInclusive(startDate, endDate) : 0;
      const preset = valid && core.mondayOfWeek(startDate) === startDate && [7, 14].includes(days);
      const displaySpan = typeof deps.getWeekDisplaySpan === 'function' ? Number(deps.getWeekDisplaySpan()) : 14;
      const spanPressed = displaySpan === 7 ? 7 : 14;
      for (const btn of tools.querySelectorAll('[data-span]')) {
        btn.setAttribute('aria-pressed', String(Number(btn.dataset.span) === spanPressed));
      }
      if (!valid) { label.textContent = 'Choose dates'; return; }
      const range = formatter.formatRange(new Date(startDate), new Date(endDate));
      const text = preset ? range : 'Custom \u00b7 ' + range;
      if (label.textContent !== text) label.textContent = text;
    }
    tools.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const { startDate, endDate } = deps.getScheduleRange();
      const valid = startDate && endDate && startDate <= endDate;
      const days = valid ? core.daysBetweenInclusive(startDate, endDate) : 14;
      const span = Number(btn.dataset.span);
      const shift = Number(btn.dataset.shift);
      let start, length;
      if (span) {
        if (btn.getAttribute('aria-pressed') === 'true') return;
        if (typeof deps.setWeekDisplaySpan === 'function') {
          deps.setWeekDisplaySpan(span);
          syncRange();
          return;
        }
        const date = valid && anchor >= startDate && anchor <= endDate ? anchor : startDate;
        start = core.mondayOfWeek(date || today());
        length = span;
      } else if (!shift || !valid) {
        start = core.mondayOfWeek(today());
        length = days === 7 ? 7 : 14;
      } else {
        start = core.addDaysIso(startDate, days * shift);
        length = days;
      }
      anchor = '';
      deps.changeRange(start, core.addDaysIso(start, length - 1));
      syncRange();
    });
    return { syncRange, anchorSession(date) { anchor = date; } };
  }

  function installDirectory(deps) {
    const panel = document.getElementById('scheduleDirectory');
    if (!panel) return {};
    const host = document.getElementById('scheduleDirectoryNames');
    const input = document.getElementById('scheduleFindPerson');
    const filter = document.getElementById('sch_role');
    const prev = document.getElementById('schedulePeoplePrev');
    const next = document.getElementById('schedulePeopleNext');
    const total = document.getElementById('schedulePeopleTotal');
    const recent = document.getElementById('scheduleRecentPeople');
    const historyButton = document.getElementById('scheduleToggleRecent');
    const toggle = document.getElementById('scheduleToggleFilters');
    const userId = document.getElementById('user-id')?.dataset.id;
    const orgId = document.getElementById('activeOrgIdRef')?.dataset.id;
    const storageKey = userId && orgId ? 'schedule.recent.' + JSON.stringify([orgId, userId]) : '';
    const recentPanelKey = userId && orgId ? `schedule.recentPanelVisible.${orgId}.${userId}` : '';
    const pageSize = 6;
    let page = 1, request, recentRequest, timer, recentIds = [];
    try {
      const ids = storageKey && JSON.parse(sessionStorage.getItem(storageKey));
      if (Array.isArray(ids)) recentIds = ids.filter(id => typeof id === 'string').slice(0, 10);
    } catch { /* Session storage may be disabled. */ }

    function syncSelection() {
      for (const list of [host, recent]) {
        for (const btn of list.querySelectorAll('[data-person]')) {
          btn.setAttribute('aria-pressed', String(btn.dataset.person === deps.scheduleState.activePersonId));
        }
      }
    }

    function closeSearch() {
      clearTimeout(timer);
      request?.abort();
      panel.hidden = true;
      host.replaceChildren();
    }

    function rememberPerson(id) {
      recentIds = [id, ...recentIds.filter(value => value !== id)].slice(0, 10);
      try {
        if (storageKey) sessionStorage.setItem(storageKey, JSON.stringify(recentIds));
      } catch { /* Keep the in-memory history. */ }
      if (!recent.hidden) void loadRecent();
    }

    function renderNames(list, rows) {
      const names = new Map();
      rows.forEach(row => names.set(row.displayName, (names.get(row.displayName) || 0) + 1));
      list.replaceChildren(...rows.map(row => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.person = row.personId;
        const roles = row.availableRoles.map(role => role.label);
        if (row.hasAccount) roles.push('User');
        const name = document.createElement('span');
        name.textContent = row.displayName;
        const role = document.createElement('small');
        role.textContent = roles.join(' / ') + (names.get(row.displayName) > 1 ? ' \u00b7 ' + row.personId : '');
        button.title = row.displayName + ' \u00b7 ' + role.textContent;
        button.append(name, role);
        button.onclick = () => {
          closeSearch();
          input.value = '';
          deps.pickPerson(row);
          rememberPerson(row.personId);
          if (list === host) input.focus({ preventScroll: true });
        };
        return button;
      }));
      syncSelection();
    }

    async function fetchNames(query, signal) {
      const response = await fetch('/school/schedules/api/school-person-picker?' + query, {
        signal, cache: 'no-store', headers: { Accept: 'application/json', 'X-AJAX-Request': 'true' }
      });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.items)) throw new Error('Directory unavailable');
      return data;
    }

    async function loadRecent() {
      recentRequest?.abort();
      if (recent.hidden) return;
      if (!recentIds.length) {
        recent.textContent = 'No recent searches yet.';
        return;
      }
      recentRequest = new AbortController();
      const { signal } = recentRequest;
      const query = new URLSearchParams({ view: 'recent', role: filter.value, pageSize: 10 });
      recentIds.forEach(id => query.append('personId', id));
      recent.textContent = 'Loading recent searches\u2026';
      try {
        const { items } = await fetchNames(query, signal);
        if (signal.aborted) return;
        if (items.length) renderNames(recent, items);
        else recent.textContent = 'No recent searches for this role.';
      } catch {
        if (!signal.aborted) recent.textContent = 'Could not load recent searches.';
      }
    }

    function validSearch() { return (input.value.match(/\p{L}/gu) || []).length >= 3; }
    async function loadMatches() {
      closeSearch();
      if (!validSearch()) return;
      request = new AbortController();
      const { signal } = request;
      const query = new URLSearchParams({ view: 'chips', role: filter.value, q: input.value.trim(), page, pageSize });
      panel.hidden = false;
      prev.disabled = next.disabled = true;
      total.textContent = 'Searching\u2026';
      try {
        const data = await fetchNames(query, signal);
        if (signal.aborted) return;
        renderNames(host, data.items);
        total.textContent = data.total ? ((page - 1) * pageSize + 1) + '\u2013' + Math.min(page * pageSize, data.total) + ' of ' + data.total : 'No matches';
        prev.disabled = page === 1;
        next.disabled = page * pageSize >= data.total;
      } catch {
        if (signal.aborted) return;
        total.textContent = 'Search unavailable';
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = 'Retry search';
        retry.onclick = loadMatches;
        host.replaceChildren(retry);
      }
    }

    function search() {
      closeSearch();
      page = 1;
      if (validSearch()) timer = setTimeout(loadMatches, 280);
    }
    function readRecentPanelVisible() {
      if (!recentPanelKey) return false;
      try {
        return window.localStorage.getItem(recentPanelKey) === '1';
      } catch { /* storage may be unavailable */ }
      return false;
    }

    function persistRecentPanelVisible(enabled) {
      if (!recentPanelKey) return;
      try {
        window.localStorage.setItem(recentPanelKey, enabled ? '1' : '0');
      } catch { /* storage may be unavailable */ }
    }

    function setRecent(enabled) {
      recent.hidden = !enabled;
      historyButton.setAttribute('aria-pressed', String(enabled));
      persistRecentPanelVisible(enabled);
      void loadRecent();
    }
    toggle?.addEventListener('click', () => {
      toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
    });
    input.addEventListener('input', search);
    input.addEventListener('focus', search);
    input.addEventListener('click', () => { if (panel.hidden) search(); });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === 'ArrowDown') {
        e.preventDefault();
        const first = host.querySelector('button');
        if (first) first.focus();
        else void loadMatches();
      }
    });
    panel.addEventListener('keydown', e => {
      if (!['ArrowUp','ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const options = [...host.querySelectorAll('button')];
      const index = options.indexOf(e.target) + (e.key === 'ArrowUp' ? -1 : 1);
      if (index < 0) input.focus();
      else options[index]?.focus();
    });
    const searchBox = input.parentElement;
    searchBox.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        input.focus();
        closeSearch();
      }
    });
    const closeOutside = e => { if (!searchBox.contains(e.target)) closeSearch(); };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    historyButton.onclick = () => setRecent(recent.hidden);
    if (readRecentPanelVisible()) setRecent(true);
    filter.addEventListener('change', () => { search(); void loadRecent(); });
    prev.onclick = () => { page--; void loadMatches(); };
    next.onclick = () => { page++; void loadMatches(); };
    return {
      syncSelection, rememberPerson,
      resetDirectory() {
        closeSearch();
        input.value = '';
        setRecent(readRecentPanelVisible());
      }
    };
  }

  function installMasterScheduleViewerAdmin(deps) {
    prepareAvailability = deps.prepareAvailability;
    const escapeHtml = deps.escapeHtml;
    const scheduleState = deps.scheduleState;
    const persistScheduleViewerPreferencesPartial = deps.persistScheduleViewerPreferencesPartial;
    const renderSchedulePersonTabs = deps.renderSchedulePersonTabs;
    const mapSchedulePersonsForPreferences = deps.mapSchedulePersonsForPreferences;
    const closeOtherPopovers = deps.closeOtherSchedulePopovers || (() => {});

    let popoverEl = null;
    let openPersonId = '';

    function findPerson(personId) {
      const id = String(personId || '').trim();
      return scheduleState.persons.find((row) => row.id === id) || null;
    }

    function personHasCustomChipColors(person) {
      return Boolean(person?.chipBgColor && person?.chipTextColor);
    }

    function borderColorFromBg(hex) {
      const color = String(hex || '').trim();
      if (!/^#[0-9a-f]{6}$/i.test(color)) return '#9ec5fe';
      return color;
    }

    function personTabDecoration(person) {
      if (!personHasCustomChipColors(person)) {
        return { extraClass: '', extraStyle: '' };
      }
      const bg = String(person.chipBgColor || '').trim();
      const text = String(person.chipTextColor || '').trim();
      const border = borderColorFromBg(bg);
      return {
        extraClass: 'has-custom-chip-colors',
        extraStyle: `--schedule-person-tab-bg:${bg};--schedule-person-tab-text:${text};--schedule-person-tab-border:${border}`
      };
    }

    function ensurePopoverEl() {
      if (popoverEl) return popoverEl;
      popoverEl = document.createElement('div');
      popoverEl.className = 'schedule-person-chip-color-popover';
      popoverEl.id = 'schedulePersonChipColorPopover';
      popoverEl.setAttribute('role', 'dialog');
      popoverEl.setAttribute('aria-label', 'Person tab colors');
      popoverEl.hidden = true;
      popoverEl.innerHTML = `
        <div class="schedule-day-size-popover-label">Tab colors</div>
        <div class="schedule-person-chip-color-fields">
          <label class="schedule-person-chip-color-field">
            <span class="schedule-person-chip-color-field-label">Background</span>
            <input type="color" class="form-control form-control-color" data-schedule-person-chip-bg aria-label="Tab background color">
          </label>
          <label class="schedule-person-chip-color-field">
            <span class="schedule-person-chip-color-field-label">Text</span>
            <input type="color" class="form-control form-control-color" data-schedule-person-chip-text aria-label="Tab text color">
          </label>
        </div>
        <div class="schedule-person-chip-color-actions">
          <button type="button" class="btn btn-sm btn-primary" data-schedule-person-chip-apply>Apply</button>
          <button type="button" class="btn btn-sm btn-outline-secondary" data-schedule-person-chip-reset>Default</button>
        </div>
      `;
      document.body.appendChild(popoverEl);

      popoverEl.addEventListener('click', (event) => {
        if (event.target.closest('[data-schedule-person-chip-apply]')) {
          event.preventDefault();
          void applyPersonChipColors();
          return;
        }
        if (event.target.closest('[data-schedule-person-chip-reset]')) {
          event.preventDefault();
          void resetPersonChipColors();
        }
      });

      popoverEl.addEventListener('input', (event) => {
        if (!openPersonId) return;
        const bgInput = popoverEl.querySelector('[data-schedule-person-chip-bg]');
        const textInput = popoverEl.querySelector('[data-schedule-person-chip-text]');
        if (event.target !== bgInput && event.target !== textInput) return;
        previewPersonChipColors(openPersonId, bgInput?.value, textInput?.value);
      });

      return popoverEl;
    }

    function closePersonChipColorPopover() {
      if (!popoverEl) return;
      popoverEl.hidden = true;
      popoverEl.classList.remove('is-open');
      openPersonId = '';
    }

    function positionPopover(anchorEl) {
      if (!popoverEl || !anchorEl) return;
      const rect = anchorEl.getBoundingClientRect();
      const margin = 6;
      popoverEl.style.position = 'fixed';
      popoverEl.style.zIndex = '1090';
      popoverEl.style.left = `${Math.max(8, rect.left)}px`;
      popoverEl.style.top = `${rect.bottom + margin}px`;
      const popRect = popoverEl.getBoundingClientRect();
      if (popRect.right > window.innerWidth - 8) {
        popoverEl.style.left = `${Math.max(8, window.innerWidth - popRect.width - 8)}px`;
      }
    }

    function previewPersonChipColors(personId, bg, text) {
      const tab = document.querySelector(`[data-schedule-person-tab="${CSS.escape(personId)}"]`);
      if (!tab) return;
      const bgColor = String(bg || '').trim();
      const textColor = String(text || '').trim();
      if (!bgColor || !textColor) return;
      tab.classList.add('has-custom-chip-colors');
      tab.style.setProperty('--schedule-person-tab-bg', bgColor);
      tab.style.setProperty('--schedule-person-tab-text', textColor);
      tab.style.setProperty('--schedule-person-tab-border', borderColorFromBg(bgColor));
    }

    function openPersonChipColorPopover(personId, anchorEl) {
      const person = findPerson(personId);
      if (!person || !anchorEl) return;
      closeOtherPopovers();
      const host = ensurePopoverEl();
      openPersonId = person.id;
      const defaultBg = '#eef6ff';
      const defaultText = '#4a6fa5';
      const bgInput = host.querySelector('[data-schedule-person-chip-bg]');
      const textInput = host.querySelector('[data-schedule-person-chip-text]');
      if (bgInput) bgInput.value = person.chipBgColor || defaultBg;
      if (textInput) textInput.value = person.chipTextColor || defaultText;
      host.hidden = false;
      host.classList.add('is-open');
      positionPopover(anchorEl);
    }

    async function persistPersonChipColors() {
      if (typeof persistScheduleViewerPreferencesPartial !== 'function') return false;
      if (typeof mapSchedulePersonsForPreferences !== 'function') return false;
      return persistScheduleViewerPreferencesPartial({
        persons: mapSchedulePersonsForPreferences()
      });
    }

    async function applyPersonChipColors() {
      if (!openPersonId || !popoverEl) return;
      const person = findPerson(openPersonId);
      if (!person) return;
      const bg = popoverEl.querySelector('[data-schedule-person-chip-bg]')?.value;
      const text = popoverEl.querySelector('[data-schedule-person-chip-text]')?.value;
      if (!bg || !text) return;
      person.chipBgColor = bg;
      person.chipTextColor = text;
      closePersonChipColorPopover();
      renderSchedulePersonTabs();
      await persistPersonChipColors();
    }

    async function resetPersonChipColors() {
      if (!openPersonId) return;
      const person = findPerson(openPersonId);
      if (!person) return;
      delete person.chipBgColor;
      delete person.chipTextColor;
      closePersonChipColorPopover();
      renderSchedulePersonTabs();
      await persistPersonChipColors();
    }

    function handlePersonTabClick({ tab, personId, isActive }) {
      if (!isActive || !tab) return false;
      openPersonChipColorPopover(personId, tab);
      return true;
    }

    function bindPersonChipColorPopoverDismiss() {
      if (bindPersonChipColorPopoverDismiss.bound) return;
      bindPersonChipColorPopoverDismiss.bound = true;
      document.addEventListener('click', (event) => {
        if (!popoverEl || popoverEl.hidden) return;
        const anchorTab = openPersonId
          ? document.querySelector(`[data-schedule-person-tab="${CSS.escape(openPersonId)}"]`)
          : null;
        if (popoverEl.contains(event.target)) return;
        if (anchorTab && anchorTab.contains(event.target)) return;
        closePersonChipColorPopover();
      });
      document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        closePersonChipColorPopover();
      });
      window.addEventListener('resize', () => {
        if (!openPersonId || popoverEl?.hidden) return;
        const tab = document.querySelector(`[data-schedule-person-tab="${CSS.escape(openPersonId)}"]`);
        if (tab) positionPopover(tab);
      });
      window.addEventListener('scroll', () => {
        if (!openPersonId || popoverEl?.hidden) return;
        const tab = document.querySelector(`[data-schedule-person-tab="${CSS.escape(openPersonId)}"]`);
        if (tab) positionPopover(tab);
      }, true);
    }

    bindPersonChipColorPopoverDismiss();

    return {
      ...installWeekTools(deps),
      ...installDirectory(deps),
      personTabDecoration,
      handlePersonTabClick,
      closePersonChipColorPopover
    };
  }

  global.MasterScheduleViewerAdmin = { install: installMasterScheduleViewerAdmin, todayIso };
})(typeof window !== 'undefined' ? window : globalThis);
