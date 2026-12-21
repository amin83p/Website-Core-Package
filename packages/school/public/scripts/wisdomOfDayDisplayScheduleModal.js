(function initWisdomOfDayDisplayScheduleModal(global) {
  'use strict';

  const MONTHS = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

  const BULK_SOURCE_LABELS = {
    occasion: 'Occasion match',
    balanced: 'Balanced pool'
  };

  const MAX_BULK_RANGE_DAYS = 366;

  const state = {
    dayOccasionBound: false,
    bulkAssignBound: false,
    bulkProposal: null,
    toolbarBound: false,
    dayActionsBound: false,
    globalDayCaptureBound: false,
    viewMode: 'month',
    year: new Date().getFullYear(),
    month: new Date().getMonth(),
    daysByKey: new Map(),
    selectedDateKey: ''
  };

  let scheduleModal;
  let bulkAssignModal;

  function qs(id) {
    return document.getElementById(id);
  }

  function scheduleModalEl() {
    return qs('wisdomOfDayDisplayScheduleModal');
  }

  function scheduleCanvasEl() {
    return scheduleModalEl()?.querySelector('#wotdScheduleCalendarCanvas') || qs('wodScheduleCalendarCanvas');
  }

  function wf() {
    return global.WisdomOfDayWorkflow;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function csrfHeaders() {
    const token = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content')
      || document.querySelector('input[name="_csrf"]')?.value
      || '';
    const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
    if (token) headers['CSRF-Token'] = token;
    return headers;
  }

  function dateKeyFromParts(year, monthIndex, day) {
    return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function monthBounds(year, monthIndex) {
    const from = dateKeyFromParts(year, monthIndex, 1);
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const to = dateKeyFromParts(year, monthIndex, daysInMonth);
    return { from, to };
  }

  function yearBounds(year) {
    return { from: `${year}-01-01`, to: `${year}-12-31` };
  }

  const monthNameFormatter = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
  const monthOnlyFormatter = new Intl.DateTimeFormat(undefined, { month: 'long' });
  let calendarBootstrap = null;
  let yearOptionsList = [];

  function readCalendarBootstrap() {
    if (calendarBootstrap) return calendarBootstrap;
    const el = qs('wodDisplayScheduleCalendarBootstrap');
    if (!el) {
      calendarBootstrap = {};
      return calendarBootstrap;
    }
    try {
      calendarBootstrap = JSON.parse(el.textContent || '{}');
    } catch (_) {
      calendarBootstrap = {};
    }
    return calendarBootstrap;
  }

  function orgTodayKey() {
    const boot = readCalendarBootstrap();
    const fromBoot = String(boot.orgToday || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(fromBoot)) return fromBoot;
    const fromGlobal = String(global.AppOrgDateTime?.today || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(fromGlobal)) return fromGlobal;
    return dateKeyFromParts(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
  }

  function orgYearValue() {
    const boot = readCalendarBootstrap();
    const fromBoot = Number(String(boot.orgYear || '').trim());
    if (Number.isFinite(fromBoot) && fromBoot > 0) return fromBoot;
    if (global.AppOrgDateTime?.orgYear) {
      const fromGlobal = Number(global.AppOrgDateTime.orgYear());
      if (Number.isFinite(fromGlobal) && fromGlobal > 0) return fromGlobal;
    }
    return Number(orgTodayKey().slice(0, 4));
  }

  function parseDateKeyParts(dateKey) {
    const match = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    return {
      year: Number(match[1]),
      month: Number(match[2]) - 1,
      day: Number(match[3])
    };
  }

  function orgCursorParts() {
    const parsed = parseDateKeyParts(orgTodayKey());
    if (parsed) return parsed;
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth(), day: now.getDate() };
  }

  function dateKeyFromLocalDate(date) {
    return dateKeyFromParts(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function resolveYearOptions() {
    const boot = readCalendarBootstrap();
    const fromBoot = Array.isArray(boot.yearOptions)
      ? boot.yearOptions.map((y) => String(y || '').trim()).filter((y) => /^\d{4}$/.test(y))
      : [];
    yearOptionsList = [...new Set(fromBoot)].sort((a, b) => Number(b) - Number(a));
    return yearOptionsList;
  }

  function clampYear(year) {
    const options = yearOptionsList.length ? yearOptionsList : resolveYearOptions();
    if (!options.length) return Number(year) || orgYearValue();
    const token = String(year);
    if (options.includes(token)) return Number(token);
    const orgY = String(orgYearValue());
    if (options.includes(orgY)) return Number(orgY);
    const target = Number(year) || Number(orgY);
    let best = options[0];
    let bestDist = Math.abs(Number(best) - target);
    options.forEach((y) => {
      const dist = Math.abs(Number(y) - target);
      if (dist < bestDist) {
        best = y;
        bestDist = dist;
      }
    });
    return Number(best);
  }

  function assignmentLabel(day) {
    if (!day || typeof day !== 'object') return 'Automatic';
    if (day.invalid) return 'Invalid';
    if (day.mode === 'excluded') return 'Excluded';
    if (day.autoLocked) return 'Auto-selected';
    if (day.mode === 'scheduled') return 'Scheduled';
    if (day.word) return 'Automatic';
    return 'Automatic';
  }

  function dayDisplayKind(day) {
    if (!day || typeof day !== 'object') return 'automatic';
    if (day.mode === 'excluded') return 'excluded';
    if (day.invalid) return 'invalid';
    if (day.autoLocked) return 'auto-selected';
    if (day.mode === 'scheduled') return 'scheduled';
    return 'automatic';
  }

  function dayKindClass(day) {
    return `is-wotd-kind-${dayDisplayKind(day)}`;
  }

  const KIND_BADGE_CLASS = {
    excluded: 'text-bg-secondary',
    automatic: 'text-bg-light border',
    scheduled: 'text-bg-primary',
    'auto-selected': 'text-bg-info',
    invalid: 'text-bg-warning'
  };

  function tileWordLine(day) {
    if (!day) return '—';
    if (day.mode === 'excluded') return 'Excluded';
    if (day.invalid) return 'Invalid assignment';
    if (day.word) return String(day.word).trim();
    return '—';
  }

  function isMultiPartWord(text) {
    return /\s/.test(String(text || '').trim());
  }

  function wordPillLayoutClass(day) {
    const text = String(day?.word || '').trim();
    if (!text) return '';
    return isMultiPartWord(text) ? 'wotd-sched-word-pill--phrase' : 'wotd-sched-word-pill--single';
  }

  function calendarWordHtml(day) {
    if (!day) return escapeHtml('—');
    if (day.mode === 'excluded') return escapeHtml('Excluded');
    if (day.invalid) return escapeHtml('Invalid assignment');
    const text = String(day.word || '').trim();
    if (!text) return escapeHtml('—');
    const kind = isMultiPartWord(text) ? 'phrase' : 'single';
    return `<span class="wotd-sched-cal-word wotd-sched-cal-word--${kind}">${escapeHtml(text)}</span>`;
  }

  function tileExtraClasses(day) {
    return dayKindClass(day);
  }

  function getDay(dateKey) {
    return state.daysByKey.get(dateKey) || null;
  }

  async function showAlert(title, message, icon) {
    if (wf()?.showAlert) {
      await wf().showAlert(title, message, icon);
      return;
    }
    if (typeof global.showMessageModal === 'function') {
      await global.showMessageModal({
        title,
        message,
        icon: icon || 'error',
        buttons: [{ text: 'OK', class: 'btn-primary' }]
      });
    }
  }

  async function showConfirm(title, message, options) {
    if (wf()?.showConfirm) {
      return wf().showConfirm(title, message, options);
    }
    if (typeof global.showMessageModal === 'function') {
      const confirmText = options?.confirmText || 'Continue';
      const cancelText = options?.cancelText || 'Cancel';
      const result = await global.showMessageModal({
        title,
        message,
        icon: options?.icon || 'warning',
        buttons: [
          { text: cancelText, class: 'btn-secondary' },
          { text: confirmText, class: options?.confirmClass || 'btn-warning' }
        ]
      });
      return result === confirmText;
    }
    return false;
  }

  function setStatus(message, isError) {
    const el = qs('wodScheduleStatus');
    if (!el) return;
    el.textContent = String(message || '');
    el.classList.toggle('text-danger', Boolean(isError));
    el.classList.toggle('text-muted', !isError);
    el.classList.toggle('d-none', !message);
  }

  function visibleRange() {
    if (state.viewMode === 'year') return yearBounds(state.year);
    return monthBounds(state.year, state.month);
  }

  async function fetchRange(from, to) {
    if (!from || !to) {
      setStatus('Could not determine date range.', true);
      return;
    }
    setStatus('Loading…', false);
    const url = `/school/wisdom-of-day/api/display-schedule?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    const resp = await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      setStatus(data.message || 'Could not load schedule.', true);
      return;
    }
    (data.days || []).forEach((day) => {
      const key = String(day?.dateKey || '').slice(0, 10);
      if (key) state.daysByKey.set(key, day);
    });
    const days = data.days || [];
    const invalidCount = days.filter((d) => d.invalid).length;
    setStatus(
      invalidCount
        ? `Loaded ${days.length} day(s). ${invalidCount} invalid — reassign to fix.`
        : `Loaded ${days.length} day(s).`,
      invalidCount > 0
    );
    renderCalendar();
    updateDayActionPanel();
    if (state.selectedDateKey && !qs('wodScheduleDayDetailOverlay')?.classList.contains('d-none')) {
      loadDayOccasionSuggestions(state.selectedDateKey).catch(() => {});
    }
  }

  async function refreshVisibleRange() {
    const { from, to } = visibleRange();
    await fetchRange(from, to);
  }

  async function putSchedule(body) {
    const resp = await fetch('/school/wisdom-of-day/api/display-schedule', {
      method: 'PUT',
      headers: csrfHeaders(),
      credentials: 'same-origin',
      body: JSON.stringify(body)
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.message || 'Update failed.');
    return data;
  }

  function assignWord(dateKey, entryId) {
    return putSchedule({ dateKey, entryId });
  }

  function excludeDate(dateKey) {
    return putSchedule({ dateKey, mode: 'exclude' });
  }

  function includeDate(dateKey) {
    return putSchedule({ dateKey, mode: 'automatic' });
  }

  function updateRangeLabel() {
    const label = qs('wodScheduleRangeLabel');
    if (!label) return;
    if (state.viewMode === 'year') {
      label.textContent = String(state.year);
      return;
    }
    label.textContent = monthNameFormatter.format(new Date(state.year, state.month, 1));
  }

  function syncDropdowns() {
    const yearSel = qs('wodScheduleYearSelect');
    const monthSel = qs('wodScheduleMonthSelect');
    if (yearSel) {
      yearSel.value = String(state.year);
      if (yearSel.value !== String(state.year)) {
        const fallback = yearOptionsList.includes(String(state.year))
          ? String(state.year)
          : (yearOptionsList[yearOptionsList.length - 1] || String(state.year));
        yearSel.value = fallback;
        state.year = Number(fallback) || state.year;
      }
    }
    if (monthSel) {
      monthSel.value = String(state.month);
      monthSel.classList.toggle('d-none', state.viewMode === 'year');
    }
    const monthBtn = qs('wodScheduleViewMonthBtn');
    const yearBtn = qs('wodScheduleViewYearBtn');
    if (monthBtn) {
      monthBtn.classList.toggle('btn-primary', state.viewMode === 'month');
      monthBtn.classList.toggle('btn-outline-primary', state.viewMode !== 'month');
    }
    if (yearBtn) {
      yearBtn.classList.toggle('btn-primary', state.viewMode === 'year');
      yearBtn.classList.toggle('btn-outline-primary', state.viewMode !== 'year');
    }
    updateRangeLabel();
  }

  function setViewMode(mode) {
    state.viewMode = mode === 'year' ? 'year' : 'month';
    syncDropdowns();
  }

  function dayCellClasses(dayData, dateKey, muted, todayKey) {
    const selected = state.selectedDateKey === dateKey;
    return [
      'calendar-day-cell',
      'is-clickable',
      'wotd-sched-day-cell',
      muted ? 'is-muted' : '',
      dateKey === todayKey ? 'is-today' : '',
      selected ? 'is-selected' : '',
      dayData?.hasSuggestions && dayData?.mode !== 'excluded' ? 'is-wotd-suggest' : '',
      tileExtraClasses(dayData)
    ].filter(Boolean).join(' ');
  }

  function renderMonth() {
    const canvas = scheduleCanvasEl();
    if (!canvas) return;
    const year = state.year;
    const monthIndex = state.month;
    const monthStart = new Date(year, monthIndex, 1);
    const firstGrid = new Date(monthStart);
    firstGrid.setDate(firstGrid.getDate() - firstGrid.getDay());
    const todayKey = orgTodayKey();

    let html = `<div class="calendar-weekdays">${WEEKDAYS.map((day) => `<div>${day}</div>`).join('')}</div><div class="calendar-month-grid">`;
    for (let i = 0; i < 42; i += 1) {
      const day = new Date(firstGrid);
      day.setDate(firstGrid.getDate() + i);
      const dateKey = dateKeyFromLocalDate(day);
      const muted = day.getMonth() !== monthIndex;
      const dayData = getDay(dateKey);
      const wordLine = calendarWordHtml(dayData);
      const statusLine = escapeHtml(assignmentLabel(dayData));
      const pillLayout = wordPillLayoutClass(dayData);
      html += `<button type="button" class="${dayCellClasses(dayData, dateKey, muted, todayKey)}" data-date-key="${escapeHtml(dateKey)}" data-wotd-schedule-day="1">
        <div class="calendar-day-number">
          <span>${day.getDate()}</span>
          ${dayData?.hasSuggestions ? '<span class="wotd-sched-suggestion-dot" aria-hidden="true"></span>' : ''}
        </div>
        <div class="calendar-event-list">
          <span class="calendar-event-pill wotd-sched-word-pill ${pillLayout} ${dayKindClass(dayData)}">
            <span class="calendar-event-time">${statusLine}</span>
            <span class="wotd-sched-cal-word-wrap">${wordLine}</span>
          </span>
        </div>
      </button>`;
    }
    html += '</div>';
    canvas.innerHTML = html;
  }

  function renderYear() {
    const canvas = scheduleCanvasEl();
    if (!canvas) return;
    const todayKey = orgTodayKey();
    const year = state.year;
    let html = '<div class="calendar-year-grid">';

    for (let monthIndex = 0; monthIndex < 12; monthIndex += 1) {
      const monthLabel = monthOnlyFormatter.format(new Date(year, monthIndex, 1));
      html += `<section class="calendar-year-month">
        <div class="calendar-year-month-title wotd-sched-mini-month-title" role="button" tabindex="0" data-wotd-schedule-focus-month="${monthIndex}">
          <span>${monthLabel}</span>
        </div>
        <div class="p-2">
          <table class="calendar-year-table">
            <thead><tr>${WEEKDAYS.map((day) => `<th>${day.slice(0, 2)}</th>`).join('')}</tr></thead>
            <tbody>`;

      const firstDay = new Date(year, monthIndex, 1).getDay();
      const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
      let dayNumber = 1;

      for (let week = 0; week < 6; week += 1) {
        let renderedCell = false;
        html += '<tr>';
        for (let weekDay = 0; weekDay < 7; weekDay += 1) {
          if ((week === 0 && weekDay < firstDay) || dayNumber > daysInMonth) {
            html += '<td></td>';
            continue;
          }
          renderedCell = true;
          const dateKey = dateKeyFromParts(year, monthIndex, dayNumber);
          const dayData = getDay(dateKey);
          const selected = state.selectedDateKey === dateKey;
          const classes = [
            'calendar-year-day',
            'is-clickable',
            weekDay === 0 || weekDay === 6 ? 'is-weekend' : '',
            dateKey === todayKey ? 'is-today' : '',
            dayData?.word ? 'has-events' : '',
            dayData?.hasSuggestions ? 'is-wotd-suggest' : '',
            dayKindClass(dayData),
            selected ? 'is-selected' : ''
          ].filter(Boolean).join(' ');
          const title = escapeHtml(tileWordLine(dayData));
          html += `<td><button type="button" class="${classes}" data-date-key="${escapeHtml(dateKey)}" data-wotd-schedule-day="1"${title ? ` title="${title}"` : ''}>${dayNumber}</button></td>`;
          dayNumber += 1;
        }
        html += '</tr>';
        if (!renderedCell && dayNumber > daysInMonth) break;
      }

      html += '</tbody></table></div></section>';
    }
    html += '</div>';
    canvas.innerHTML = html;
  }

  function bindCanvasDayClicks() {
    const canvas = scheduleCanvasEl();
    if (!canvas || canvas.dataset.wodCanvasClickBound === '1') return;
    canvas.dataset.wodCanvasClickBound = '1';
    canvas.addEventListener('click', (event) => {
      const dayBtn = event.target.closest('[data-wotd-schedule-day], button[data-date-key]');
      if (!dayBtn) return;
      event.preventDefault();
      event.stopPropagation();
      const key = dayBtn.getAttribute('data-date-key') || '';
      if (key) selectDay(key);
    });
  }

  function bindGlobalDayCapture() {
    if (state.globalDayCaptureBound) return;
    state.globalDayCaptureBound = true;
    document.addEventListener('click', (event) => {
      const scheduleEl = qs('wisdomOfDayDisplayScheduleModal');
      if (!scheduleEl?.classList.contains('show')) return;
      const canvas = scheduleCanvasEl();
      if (!canvas) return;
      const dayBtn = event.target?.closest?.('[data-wotd-schedule-day], button[data-date-key]');
      if (!dayBtn || !canvas.contains(dayBtn)) return;
      event.preventDefault();
      event.stopPropagation();
      const key = dayBtn.getAttribute('data-date-key') || '';
      if (key) selectDay(key);
    }, true);
  }

  function showDayDetailOverlay() {
    const overlay = qs('wodScheduleDayDetailOverlay');
    if (!overlay) return;
    overlay.classList.remove('d-none');
    overlay.setAttribute('aria-hidden', 'false');
  }

  function hideDayDetailOverlay() {
    const overlay = qs('wodScheduleDayDetailOverlay');
    if (!overlay) return;
    overlay.classList.add('d-none');
    overlay.setAttribute('aria-hidden', 'true');
  }

  function renderCalendar() {
    if (state.viewMode === 'year') renderYear();
    else renderMonth();
  }

  function restoreWotdScheduleModalStack() {
    const scheduleEl = qs('wisdomOfDayDisplayScheduleModal');
    const openModals = [...document.querySelectorAll('.modal.show')]
      .filter((el) => el === scheduleEl || el.id === 'wodScheduleBulkAssignModal');
    let backdrops = [...document.querySelectorAll('.modal-backdrop')];
    while (backdrops.length > openModals.length) {
      backdrops.pop()?.remove();
      backdrops = [...document.querySelectorAll('.modal-backdrop')];
    }
    const scheduleOpen = scheduleEl?.classList.contains('show');
    if (scheduleOpen) {
      document.body.classList.add('modal-open');
      const topModal = openModals[openModals.length - 1] || scheduleEl;
      const modalZ = Number.parseInt(window.getComputedStyle(topModal).zIndex, 10) || 1055;
      const topBackdrop = document.querySelectorAll('.modal-backdrop');
      const lastBackdrop = topBackdrop[topBackdrop.length - 1];
      if (lastBackdrop) lastBackdrop.style.zIndex = String(Math.max(modalZ - 5, 1040));
    }
  }

  function showStackedModal(modalEl, instance) {
    if (!modalEl || !instance) return false;
    global.SchoolModalStack?.mountModalToBody?.(modalEl);
    global.SchoolModalStack?.raiseAboveOpenModals?.(modalEl);
    instance.show();
    return true;
  }

  function bindDayDetailOverlay() {
    const overlay = qs('wodScheduleDayDetailOverlay');
    if (!overlay || overlay.dataset.wodDayOverlayBound === '1') return;
    overlay.dataset.wodDayOverlayBound = '1';
    const close = () => clearSelection();
    qs('wodScheduleDayDetailClose')?.addEventListener('click', close);
    qs('wodScheduleDayDetailCloseBtn')?.addEventListener('click', close);
  }

  function selectDay(dateKey) {
    state.selectedDateKey = String(dateKey || '').slice(0, 10);
    updateDayActionPanel();
    showDayDetailOverlay();
    renderCalendar();
    loadDayOccasionSuggestions(state.selectedDateKey).catch(() => {});
  }

  function clearSelection() {
    state.selectedDateKey = '';
    hideDayDetailOverlay();
    clearDayOccasionSection();
    renderCalendar();
    updateDayActionPanel();
  }

  function clearDayOccasionSection() {
    const section = qs('wodScheduleDayOccasionSection');
    const list = qs('wodScheduleDayOccasionList');
    if (section) section.classList.add('d-none');
    if (list) list.innerHTML = '';
  }

  function parseDateKeyUtc(dateKey) {
    const key = String(dateKey || '').slice(0, 10);
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
    if (!m) return null;
    return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  }

  function countInclusiveDays(from, to) {
    const a = parseDateKeyUtc(from);
    const b = parseDateKeyUtc(to);
    if (!a || !b || a > b) return null;
    return Math.floor((b - a) / 86400000) + 1;
  }

  function buildOccasionSuggestionsHtml(suggestions) {
    if (!Array.isArray(suggestions) || !suggestions.length) {
      return '<div class="list-group-item small text-muted py-2">No occasion suggestions for this date.</div>';
    }
    return suggestions.map((row) => {
      const range = row.suggestionStart === row.suggestionEnd
        ? row.suggestionStart
        : `${row.suggestionStart} → ${row.suggestionEnd}`;
      const meta = [
        row.authorName ? `By ${escapeHtml(row.authorName)}` : '',
        row.matchedTitle ? `Occasion: ${escapeHtml(row.matchedTitle)}` : '',
        range ? `Suggested: ${escapeHtml(range)}` : ''
      ].filter(Boolean).join(' · ');
      const disabled = row.alreadySelected === true;
      if (disabled) {
        return `<button type="button" class="list-group-item list-group-item-action text-start py-2" disabled aria-disabled="true">
          <div class="fw-semibold text-muted">${escapeHtml(row.quoteText || '')} <span class="badge bg-secondary-subtle text-secondary border">Already scheduled</span></div>
          <div class="small text-muted">${meta || '—'}</div>
        </button>`;
      }
      return `<button type="button" class="list-group-item list-group-item-action text-start py-2" data-wotd-schedule-suggested-pick data-entry-id="${escapeHtml(row.entryId)}">
        <div class="fw-semibold text-primary">${escapeHtml(row.quoteText || '')}</div>
        <div class="small text-muted">${meta || '—'}</div>
      </button>`;
    }).join('');
  }

  async function loadDayOccasionSuggestions(dateKey) {
    const section = qs('wodScheduleDayOccasionSection');
    const list = qs('wodScheduleDayOccasionList');
    const hint = qs('wodScheduleDayOccasionHint');
    if (!section || !list) return;
    const day = getDay(dateKey);
    if (!dateKey || day?.mode === 'excluded' || !day?.hasSuggestions) {
      clearDayOccasionSection();
      return;
    }
    section.classList.remove('d-none');
    if (hint) {
      hint.textContent = 'Approved words whose display date suggestion includes this day. Select one to assign it.';
    }
    list.innerHTML = '<div class="list-group-item small text-muted py-2">Loading occasion suggestions…</div>';
    const url = `/school/wisdom-of-day/api/display-schedule/suggested?dateKey=${encodeURIComponent(dateKey)}`;
    const resp = await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    const data = await resp.json().catch(() => ({}));
    if (state.selectedDateKey !== dateKey) return;
    if (!resp.ok) {
      list.innerHTML = `<div class="list-group-item small text-danger py-2">${escapeHtml(data.message || 'Could not load occasion suggestions.')}</div>`;
      return;
    }
    const suggestions = data.suggestions || [];
    if (!suggestions.length) {
      section.classList.add('d-none');
      list.innerHTML = '';
      return;
    }
    list.innerHTML = buildOccasionSuggestionsHtml(suggestions);
  }

  function bindDayOccasionList() {
    if (state.dayOccasionBound) return;
    const list = qs('wodScheduleDayOccasionList');
    if (!list) return;
    state.dayOccasionBound = true;
    list.addEventListener('click', async (event) => {
      const pick = event.target.closest('[data-wotd-schedule-suggested-pick]');
      if (!pick) return;
      const entryId = pick.getAttribute('data-entry-id') || '';
      const dateKey = state.selectedDateKey;
      if (!entryId || !dateKey) return;
      try {
        await assignWord(dateKey, entryId);
        await refreshVisibleRange();
        selectDay(dateKey);
      } catch (err) {
        await showAlert('Assign failed', err.message || 'Could not assign suggested word.', 'error');
      }
    });
  }

  function updateDayActionPanel() {
    const title = qs('wodScheduleDayDetailModalLabel');
    const dateEl = qs('wodScheduleDayDetailDate');
    const assignEl = qs('wodScheduleDayDetailAssignment');
    const wordEl = qs('wodScheduleDayDetailWord');
    const authorEl = qs('wodScheduleDayDetailAuthor');
    const assignBtn = qs('wodScheduleDayAssign');
    const autoSuggestBtn = qs('wodScheduleDayAutoSuggest');
    const excludeBtn = qs('wodScheduleDayExclude');
    const includeBtn = qs('wodScheduleDayInclude');
    const detailBtn = qs('wodScheduleDayViewDetail');
    if (!state.selectedDateKey) return;

    const day = getDay(state.selectedDateKey);
    const kind = dayDisplayKind(day);
    const label = assignmentLabel(day);
    if (title) title.textContent = `Display schedule — ${state.selectedDateKey}`;
    if (dateEl) dateEl.textContent = state.selectedDateKey;
    if (assignEl) {
      const badgeClass = KIND_BADGE_CLASS[kind] || KIND_BADGE_CLASS.automatic;
      assignEl.innerHTML = `<span class="badge wotd-sched-kind-badge ${badgeClass}">${escapeHtml(label)}</span>`;
    }
    if (wordEl) wordEl.textContent = day?.mode === 'excluded' ? '—' : (day?.word || '—');
    if (authorEl) {
      authorEl.textContent = day?.mode === 'excluded' ? '—' : (day?.authorName || '—');
    }

    const excluded = day?.mode === 'excluded';
    const assignDisabled = excluded || day?.assignDisabled === true;
    if (assignBtn) {
      assignBtn.classList.toggle('d-none', excluded);
      assignBtn.disabled = assignDisabled;
      assignBtn.setAttribute('aria-disabled', assignDisabled ? 'true' : 'false');
      const assignLabel = assignBtn.querySelector('.wotd-sched-day-btn-label');
      const assignText = day?.mode === 'scheduled' && !day?.invalid ? 'Change' : 'Assign';
      if (assignLabel) assignLabel.textContent = assignText;
      const assignIcon = assignBtn.querySelector('.bi');
      if (assignIcon) {
        assignIcon.className = day?.mode === 'scheduled' && !day?.invalid
          ? 'bi bi-arrow-repeat'
          : 'bi bi-journal-plus';
      }
      assignBtn.setAttribute('data-date-key', state.selectedDateKey);
      assignBtn.setAttribute('data-entry-id', day?.entryId || '');
    }
    const manualScheduled = day?.mode === 'scheduled' && !day?.invalid && !day?.autoLocked;
    if (autoSuggestBtn) {
      const autoHidden = excluded || manualScheduled || day?.autoLocked;
      autoSuggestBtn.classList.toggle('d-none', autoHidden);
      autoSuggestBtn.disabled = assignDisabled || autoHidden;
      autoSuggestBtn.setAttribute('data-date-key', state.selectedDateKey);
    }
    if (excludeBtn && includeBtn) {
      if (excluded) {
        excludeBtn.classList.add('d-none');
        includeBtn.classList.remove('d-none');
        includeBtn.setAttribute('data-date-key', state.selectedDateKey);
      } else {
        excludeBtn.classList.remove('d-none');
        includeBtn.classList.add('d-none');
        excludeBtn.setAttribute('data-date-key', state.selectedDateKey);
      }
    }
    if (detailBtn) {
      const entryId = String(day?.entryId || '').trim();
      const wordText = String(day?.word || '').trim();
      const hasWordForDay = !excluded && Boolean(entryId && wordText);
      detailBtn.classList.toggle('d-none', !hasWordForDay);
      detailBtn.disabled = !hasWordForDay;
      detailBtn.setAttribute('data-entry-id', entryId);
    }
  }

  function rebuildYearSelect() {
    const sel = qs('wodScheduleYearSelect');
    if (!sel) return;
    const options = resolveYearOptions();
    sel.innerHTML = '';
    options.forEach((y) => {
      const opt = document.createElement('option');
      opt.value = y;
      opt.textContent = y;
      sel.appendChild(opt);
    });
    state.year = clampYear(state.year);
    if (!options.length) {
      setStatus('No school holiday years found. Add holidays in School Calendar → Holidays, then reopen this modal.', true);
    }
    syncDropdowns();
  }

  function populateMonthSelect() {
    const sel = qs('wodScheduleMonthSelect');
    if (!sel || sel.options.length) return;
    MONTHS.forEach((name, index) => {
      const opt = document.createElement('option');
      opt.value = String(index);
      opt.textContent = name;
      sel.appendChild(opt);
    });
  }

  function goToToday() {
    const cursor = orgCursorParts();
    state.year = clampYear(cursor.year);
    state.month = cursor.month;
    state.viewMode = 'month';
    setViewMode('month');
    syncDropdowns();
    refreshVisibleRange().catch((err) => setStatus(err.message || 'Load failed.', true));
  }

  function navigateStep(delta) {
    const options = yearOptionsList.length ? yearOptionsList : resolveYearOptions();
    if (state.viewMode === 'year') {
      const idx = options.indexOf(String(state.year));
      const nextIdx = idx === -1 ? options.length - 1 : idx + delta;
      if (nextIdx >= 0 && nextIdx < options.length) {
        state.year = Number(options[nextIdx]);
      }
    } else {
      state.month += delta;
      if (state.month < 0) {
        state.month = 11;
        const idx = options.indexOf(String(state.year));
        if (idx > 0) state.year = Number(options[idx - 1]);
      } else if (state.month > 11) {
        state.month = 0;
        const idx = options.indexOf(String(state.year));
        if (idx >= 0 && idx < options.length - 1) state.year = Number(options[idx + 1]);
      }
      syncDropdowns();
    }
    refreshVisibleRange().catch((err) => setStatus(err.message || 'Load failed.', true));
  }

  function focusMonth(monthIndex) {
    const m = Number(monthIndex);
    if (Number.isNaN(m) || m < 0 || m > 11) return;
    state.month = m;
    state.viewMode = 'month';
    setViewMode('month');
    syncDropdowns();
    refreshVisibleRange().catch((err) => setStatus(err.message || 'Load failed.', true));
  }

  function bindCalendarClicks() {
    const modalEl = qs('wisdomOfDayDisplayScheduleModal');
    if (!modalEl || modalEl.dataset.wodCalClickBound === '1') return;
    modalEl.dataset.wodCalClickBound = '1';
    modalEl.addEventListener('click', (event) => {
      const monthTitle = event.target.closest('[data-wotd-schedule-focus-month]');
      if (monthTitle) {
        focusMonth(monthTitle.getAttribute('data-wotd-schedule-focus-month'));
      }
    });
    modalEl.addEventListener('keydown', (event) => {
      const monthTitle = event.target.closest('[data-wotd-schedule-focus-month]');
      if (!monthTitle) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        focusMonth(monthTitle.getAttribute('data-wotd-schedule-focus-month'));
      }
    });
  }

  function bindToolbar() {
    if (state.toolbarBound) return;
    populateMonthSelect();
    qs('wodScheduleYearSelect')?.addEventListener('change', (event) => {
      state.year = clampYear(Number(event.target.value) || state.year);
      syncDropdowns();
      refreshVisibleRange().catch((err) => setStatus(err.message || 'Load failed.', true));
    });
    qs('wodScheduleMonthSelect')?.addEventListener('change', (event) => {
      state.month = Number(event.target.value);
      if (state.viewMode === 'month') {
        syncDropdowns();
        refreshVisibleRange().catch((err) => setStatus(err.message || 'Load failed.', true));
      }
    });
    qs('wodSchedulePrevBtn')?.addEventListener('click', () => navigateStep(-1));
    qs('wodScheduleNextBtn')?.addEventListener('click', () => navigateStep(1));
    qs('wodScheduleTodayBtn')?.addEventListener('click', () => goToToday());
    qs('wodScheduleViewMonthBtn')?.addEventListener('click', () => {
      setViewMode('month');
      syncDropdowns();
      refreshVisibleRange().catch((err) => setStatus(err.message || 'Load failed.', true));
    });
    qs('wodScheduleViewYearBtn')?.addEventListener('click', () => {
      setViewMode('year');
      syncDropdowns();
      refreshVisibleRange().catch((err) => setStatus(err.message || 'Load failed.', true));
    });
    qs('wodScheduleBulkAssignBtn')?.addEventListener('click', () => {
      openBulkAssignWizard().catch((err) => showAlert('Suggestions', err.message || 'Could not load suggestions.', 'error'));
    });
    state.toolbarBound = true;
  }

  function bulkAssignRangeLabel(from, to) {
    const f = String(from || '').slice(0, 10);
    const t = String(to || '').slice(0, 10);
    if (f && t && f.slice(0, 7) === t.slice(0, 7)) {
      return monthNameFormatter.format(new Date(Number(f.slice(0, 4)), Number(f.slice(5, 7)) - 1, 1));
    }
    if (f && t) return `${f} → ${t}`;
    return qs('wodScheduleRangeLabel')?.textContent || '';
  }

  function renderBulkAssignTable(proposals) {
    const body = qs('wodScheduleBulkAssignBody');
    const selectAll = qs('wodScheduleBulkAssignSelectAll');
    if (!body) return;
    const rows = Array.isArray(proposals) ? proposals : [];
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="5" class="small text-muted p-3">No automatic days to fill in this range.</td></tr>';
      if (selectAll) {
        selectAll.checked = false;
        selectAll.disabled = true;
      }
      return;
    }
    if (selectAll) {
      selectAll.disabled = false;
      selectAll.checked = true;
    }
    body.innerHTML = rows.map((row) => {
      const src = BULK_SOURCE_LABELS[row.source] || row.source || 'Balanced pool';
      return `<tr>
        <td>
          <input class="form-check-input wotd-sched-bulk-assign-check" type="checkbox" checked
            data-date-key="${escapeHtml(row.dateKey)}" data-entry-id="${escapeHtml(row.entryId)}">
        </td>
        <td class="text-nowrap">${escapeHtml(row.dateKey)}</td>
        <td class="fw-semibold">${escapeHtml(row.quoteText || '')}</td>
        <td class="text-muted">${escapeHtml(row.authorName || '—')}</td>
        <td class="small">${escapeHtml(src)}</td>
      </tr>`;
    }).join('');
  }

  function selectedBulkAssignments() {
    return [...document.querySelectorAll('#wotdScheduleBulkAssignBody .wotd-sched-bulk-assign-check:checked')]
      .map((el) => ({
        dateKey: el.getAttribute('data-date-key') || '',
        entryId: el.getAttribute('data-entry-id') || ''
      }))
      .filter((row) => row.dateKey && row.entryId);
  }

  function readBulkAssignRangeInputs() {
    const from = String(qs('wodScheduleBulkAssignFrom')?.value || '').slice(0, 10);
    const to = String(qs('wodScheduleBulkAssignTo')?.value || '').slice(0, 10);
    if (!from || !to) {
      return { error: 'Choose both start and end dates.' };
    }
    const days = countInclusiveDays(from, to);
    if (days == null) {
      return { error: 'End date must be on or after the start date.' };
    }
    if (days > MAX_BULK_RANGE_DAYS) {
      return { error: `Date range cannot exceed ${MAX_BULK_RANGE_DAYS} days.` };
    }
    return { from, to, days };
  }

  function setBulkAssignRangeInputs(from, to) {
    const fromEl = qs('wodScheduleBulkAssignFrom');
    const toEl = qs('wodScheduleBulkAssignTo');
    if (fromEl) fromEl.value = String(from || '').slice(0, 10);
    if (toEl) toEl.value = String(to || '').slice(0, 10);
  }

  async function fetchBulkAssignProposal(from, to) {
    const summary = qs('wodScheduleBulkAssignSummary');
    const warn = qs('wodScheduleBulkAssignWarn');
    const body = qs('wodScheduleBulkAssignBody');
    const applyBtn = qs('wodScheduleBulkAssignApplyBtn');
    const title = qs('wodScheduleBulkAssignModalLabel');
    const generateBtn = qs('wodScheduleBulkAssignGenerateBtn');
    if (warn) {
      warn.classList.add('d-none');
      warn.textContent = '';
    }
    if (summary) summary.textContent = 'Loading suggestions…';
    if (body) body.innerHTML = '<tr><td colspan="5" class="small text-muted p-3">Loading…</td></tr>';
    if (applyBtn) applyBtn.disabled = true;
    if (generateBtn) generateBtn.disabled = true;

    const url = `/school/wisdom-of-day/api/display-schedule/assignment-proposal?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    const resp = await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    const data = await resp.json().catch(() => ({}));
    if (generateBtn) generateBtn.disabled = false;
    if (!resp.ok) {
      throw new Error(data.message || 'Could not load assignment suggestions.');
    }
    state.bulkProposal = data;
    const proposals = data.proposals || [];
    const skipped = Number(data.stats?.skipped || (data.skipped || []).length || 0);
    const poolExhausted = Number(data.stats?.poolExhausted || 0);
    const incompleteCoverage = data.stats?.incompleteCoverage === true || poolExhausted > 0;
    const rangeLabel = bulkAssignRangeLabel(data.from || from, data.to || to);
    if (title) title.textContent = `Suggest assignments — ${rangeLabel}`;
    if (warn) {
      if (incompleteCoverage && data.message) {
        warn.textContent = data.message;
        warn.classList.remove('d-none');
      } else {
        warn.classList.add('d-none');
        warn.textContent = '';
      }
    }
    if (summary) {
      const poolNote = poolExhausted
        ? `${poolExhausted} day(s) had no suggestion (assign those manually). `
        : '';
      summary.textContent = proposals.length
        ? `${proposals.length} proposal(s) for ${rangeLabel}. ${poolNote}${skipped} day(s) skipped (ineligible or no pool).`
        : `No automatic days to fill for ${rangeLabel}. ${skipped} day(s) were not eligible.`;
    }
    renderBulkAssignTable(proposals);
    if (applyBtn) applyBtn.disabled = !proposals.length;
  }

  async function openBulkAssignWizard() {
    const { from, to } = visibleRange();
    if (!from || !to) {
      await showAlert('Suggestions', 'Could not determine the visible date range.', 'warning');
      return;
    }
    setBulkAssignRangeInputs(from, to);
    const title = qs('wodScheduleBulkAssignModalLabel');
    if (title) title.textContent = 'Suggest assignments';
    const warn = qs('wodScheduleBulkAssignWarn');
    if (warn) {
      warn.classList.add('d-none');
      warn.textContent = '';
    }
    state.bulkProposal = null;
    const summary = qs('wodScheduleBulkAssignSummary');
    if (summary) summary.textContent = 'Confirm the date range below, then click Generate.';
    const body = qs('wodScheduleBulkAssignBody');
    if (body) body.innerHTML = '<tr><td colspan="5" class="small text-muted p-3">No suggestions yet. Set From/To and click Generate.</td></tr>';
    const applyBtn = qs('wodScheduleBulkAssignApplyBtn');
    if (applyBtn) applyBtn.disabled = true;
    const selectAll = qs('wodScheduleBulkAssignSelectAll');
    if (selectAll) selectAll.checked = true;
    const bulkEl = qs('wodScheduleBulkAssignModal');
    if (bulkAssignModal && bulkEl) showStackedModal(bulkEl, bulkAssignModal);
  }

  async function generateBulkAssignProposal() {
    const parsed = readBulkAssignRangeInputs();
    if (parsed.error) {
      await showAlert('Date range', parsed.error, 'warning');
      return;
    }
    await fetchBulkAssignProposal(parsed.from, parsed.to);
  }

  async function applyDayAutoSuggestion(dateKey) {
    const dk = String(dateKey || '').slice(0, 10);
    if (!dk) return;
    const url = `/school/wisdom-of-day/api/display-schedule/assignment-proposal?from=${encodeURIComponent(dk)}&to=${encodeURIComponent(dk)}`;
    const resp = await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.message || 'Could not suggest a word.');
    const proposal = (data.proposals || [])[0];
    if (!proposal) {
      await showAlert('Suggest assignment', 'This day is not eligible for a suggestion (scheduled, excluded, or no approved words).', 'info');
      return;
    }
    const ok = await showConfirm(
      'Suggest assignment',
      `Assign “${proposal.quoteText}”${proposal.authorName ? ` by ${proposal.authorName}` : ''} to ${dk}?`,
      { icon: 'question', confirmText: 'Assign', confirmClass: 'btn-primary' }
    );
    if (!ok) return;
    await assignWord(dk, proposal.entryId);
    await refreshVisibleRange();
    selectDay(dk);
  }

  async function applyBulkAssignments() {
    const assignments = selectedBulkAssignments();
    if (!assignments.length) {
      await showAlert('Apply assignments', 'Select at least one day to schedule.', 'info');
      return;
    }
    const applyBtn = qs('wodScheduleBulkAssignApplyBtn');
    if (applyBtn) {
      applyBtn.disabled = true;
      applyBtn.textContent = 'Applying…';
    }
    try {
      const resp = await fetch('/school/wisdom-of-day/api/display-schedule/assignment-proposal/apply', {
        method: 'POST',
        headers: csrfHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({ assignments })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.message || 'Apply failed.');
      bulkAssignModal?.hide();
      const applied = Number(data.stats?.applied || (data.applied || []).length || 0);
      const failed = Number(data.stats?.failed || (data.failed || []).length || 0);
      setStatus(
        failed
          ? `Scheduled ${applied} day(s). ${failed} failed.`
          : `Scheduled ${applied} day(s).`,
        failed > 0
      );
      await refreshVisibleRange();
      if (failed) {
        await showAlert('Apply assignments', data.message || `Scheduled ${applied} day(s); ${failed} failed.`, 'warning');
      }
    } finally {
      if (applyBtn) {
        applyBtn.disabled = false;
        applyBtn.textContent = 'Apply selected';
      }
    }
  }

  function bindBulkAssignModal() {
    if (state.bulkAssignBound) return;
    const modalEl = qs('wodScheduleBulkAssignModal');
    if (!modalEl || !global.bootstrap?.Modal) return;
    global.SchoolModalStack?.mountModalToBody?.(modalEl);
    bulkAssignModal = global.bootstrap.Modal.getOrCreateInstance(modalEl);
    modalEl.addEventListener('shown.bs.modal', () => {
      global.SchoolModalStack?.raiseAboveOpenModals?.(modalEl);
    });
    modalEl.addEventListener('hidden.bs.modal', () => {
      global.SchoolModalStack?.clearRaise?.(modalEl);
      restoreWotdScheduleModalStack();
    });
    qs('wodScheduleBulkAssignSelectAll')?.addEventListener('change', (event) => {
      const checked = event.target.checked;
      document.querySelectorAll('#wotdScheduleBulkAssignBody .wotd-sched-bulk-assign-check').forEach((el) => {
        el.checked = checked;
      });
    });
    qs('wodScheduleBulkAssignApplyBtn')?.addEventListener('click', () => {
      applyBulkAssignments().catch((err) => showAlert('Apply failed', err.message || 'Could not apply assignments.', 'error'));
    });
    qs('wodScheduleBulkAssignGenerateBtn')?.addEventListener('click', () => {
      generateBulkAssignProposal().catch((err) => showAlert('Suggestions', err.message || 'Could not load suggestions.', 'error'));
    });
    state.bulkAssignBound = true;
  }

  function openAssignPicker(dateKey) {
    if (!global.GenericPicker?.open) {
      return showAlert('Assign word', 'Word picker is not available on this page. Refresh and try again.', 'error');
    }
    const title = `Assign approved word for ${dateKey}`;
    return new Promise((resolve) => {
      global.GenericPicker.open({
        title,
        apiEndpoint: '/school/wisdom-of-day/api/display-schedule/picker',
        searchFields: 'word,quoteText,authorName,attributionName,sourceTitle,contextNote',
        limit: 25,
        getTitle(item) {
          return String(item?.title || item?.word || item?.quoteText || item?.displayName || '').trim();
        },
        getSummary(item) {
          const explicit = String(item?.description || '').trim();
          if (explicit) return explicit;
          const bits = [
            item?.attributionName,
            item?.sourceTitle,
            item?.authorName ? `Added by ${item.authorName}` : ''
          ].map((v) => String(v || '').trim()).filter(Boolean);
          return bits.join(' · ');
        },
        onSelect: async (item) => {
          const entryId = String(item?.entryId || item?.id || '').trim();
          if (!entryId) {
            await showAlert('Assign word', 'Could not read the selected entry id.', 'error');
            resolve();
            return;
          }
          try {
            await assignWord(dateKey, entryId);
            await refreshVisibleRange();
          } catch (err) {
            await showAlert('Assign failed', err.message || 'Could not assign word.', 'error');
          }
          resolve();
        }
      });
    });
  }

  function openEntryDetail(entryId) {
    const id = String(entryId || '').trim();
    if (!id) {
      return showAlert('Word detail', 'No word is assigned for this day.', 'info');
    }
    if (typeof global.WisdomOfDayList?.openEntry === 'function') {
      global.WisdomOfDayList.openEntry(id);
      return undefined;
    }
    return showAlert('Word detail', 'Word detail is not available on this page. Refresh and try again.', 'error');
  }

  function bindDayActions() {
    if (state.dayActionsBound) return;
    const panel = qs('wodScheduleDayActions');
    if (!panel) return;
    state.dayActionsBound = true;

    qs('wodScheduleDayAssign')?.addEventListener('click', async () => {
      const dateKey = state.selectedDateKey;
      if (!dateKey) return;
      try {
        await openAssignPicker(dateKey);
      } catch (err) {
        setStatus(err.message || 'Action failed.', true);
        await showAlert('Schedule update', err.message || 'Action failed.', 'error');
      }
    });

    qs('wodScheduleDayAutoSuggest')?.addEventListener('click', async () => {
      const dateKey = state.selectedDateKey;
      if (!dateKey) return;
      try {
        await applyDayAutoSuggestion(dateKey);
      } catch (err) {
        setStatus(err.message || 'Action failed.', true);
        await showAlert('Suggest assignment', err.message || 'Action failed.', 'error');
      }
    });

    qs('wodScheduleDayExclude')?.addEventListener('click', async () => {
      const dateKey = state.selectedDateKey;
      if (!dateKey) return;
      try {
        const ok = await showConfirm(
          'Exclude this day?',
          `Exclude ${dateKey} from display? Visitors will see no Wisdom of the Day on the home page, dashboard, or public page for that date. Assign is disabled while excluded.`,
          { confirmText: 'Exclude', confirmClass: 'btn-warning' }
        );
        if (!ok) return;
        await excludeDate(dateKey);
        await refreshVisibleRange();
      } catch (err) {
        setStatus(err.message || 'Action failed.', true);
        await showAlert('Schedule update', err.message || 'Action failed.', 'error');
      }
    });

    qs('wodScheduleDayInclude')?.addEventListener('click', async () => {
      const dateKey = state.selectedDateKey;
      if (!dateKey) return;
      try {
        const ok = await showConfirm(
          'Include this day?',
          `Include ${dateKey} for display again? The day will use Automatic selection unless you assign a word.`,
          { confirmText: 'Include day', confirmClass: 'btn-success', icon: 'info' }
        );
        if (!ok) return;
        await includeDate(dateKey);
        await refreshVisibleRange();
      } catch (err) {
        setStatus(err.message || 'Action failed.', true);
        await showAlert('Schedule update', err.message || 'Action failed.', 'error');
      }
    });

    qs('wodScheduleDayViewDetail')?.addEventListener('click', () => {
      const day = getDay(state.selectedDateKey);
      openEntryDetail(day?.entryId);
    });

  }

  function resetCalendarState() {
    const cursor = orgCursorParts();
    state.viewMode = 'month';
    state.year = cursor.year;
    state.month = cursor.month;
    state.daysByKey = new Map();
    state.selectedDateKey = '';
    setViewMode('month');
    rebuildYearSelect();
    updateDayActionPanel();
  }

  function openModal() {
    if (!scheduleModal) return;
    resetCalendarState();
    bindToolbar();
    bindCalendarClicks();
    bindDayActions();
    bindDayOccasionList();
    bindDayDetailOverlay();
    bindCanvasDayClicks();
    bindGlobalDayCapture();
    bindBulkAssignModal();
    syncDropdowns();
    scheduleModal.show();
    renderCalendar();
    refreshVisibleRange().catch((err) => setStatus(err.message || 'Load failed.', true));
  }

  function init() {
    const modalEl = qs('wisdomOfDayDisplayScheduleModal');
    const openBtn = qs('btnWisdomOfDayConfigureDisplay');
    if (!modalEl || !openBtn || !global.bootstrap?.Modal) return;
    scheduleModal = global.bootstrap.Modal.getOrCreateInstance(modalEl);
    bindDayOccasionList();
    bindBulkAssignModal();
    bindDayDetailOverlay();
    bindCanvasDayClicks();
    bindGlobalDayCapture();
    openBtn.addEventListener('click', () => openModal());
    modalEl.addEventListener('hidden.bs.modal', () => clearSelection());
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);