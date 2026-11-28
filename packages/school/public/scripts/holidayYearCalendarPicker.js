(function initHolidayYearCalendarPicker(global) {
  'use strict';

  const MONTHS = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  let modalEl = null;
  let bsModal = null;
  let confirmResolver = null;
  let dayTipEl = null;
  let dayTipAnchor = null;
  let state = {
    year: new Date().getFullYear(),
    holidays: [],
    rangeStart: '',
    rangeEnd: '',
    highlightDates: new Set(),
    fetchHeaders: {}
  };

  function qs(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function buildLookup(rows) {
    const map = new Map();
    (Array.isArray(rows) ? rows : []).forEach((row) => {
      const key = String(row?.date || '').slice(0, 10);
      if (!key) return;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(row);
    });
    return map;
  }

  function buildTooltip(items) {
    return (Array.isArray(items) ? items : [])
      .map((row) => String(row?.title || '').trim())
      .filter(Boolean)
      .join('\n');
  }

  function holidayDayTipStyle(items) {
    const rows = Array.isArray(items) ? items : [];
    const hasOff = rows.some((row) => row?.countsAsSchoolOff !== false);
    if (hasOff) {
      return { bg: '#7f1d1d', fg: '#fef2f2', border: '#dc3545' };
    }
    if (rows.length) {
      return { bg: '#0f172a', fg: '#ffffff', border: '#0d6efd' };
    }
    return { bg: '#0f172a', fg: '#ffffff', border: '#0d6efd' };
  }

  function ensureDayTipEl() {
    if (dayTipEl && dayTipEl.isConnected) return dayTipEl;
    dayTipEl = document.createElement('div');
    dayTipEl.className = 'sch-event-tip';
    dayTipEl.setAttribute('role', 'tooltip');
    dayTipEl.hidden = true;
    document.body.appendChild(dayTipEl);
    return dayTipEl;
  }

  function hideDayTip() {
    if (!dayTipEl) return;
    dayTipEl.classList.remove('is-visible', 'is-below');
    dayTipEl.hidden = true;
    dayTipEl.innerHTML = '';
    dayTipAnchor = null;
  }

  function showDayTip(target) {
    if (!target) return;
    const tipEl = ensureDayTipEl();
    const label = String(target.getAttribute('data-tip') || '').trim();
    if (!label) {
      hideDayTip();
      return;
    }
    const tipBg = target.getAttribute('data-tip-bg') || '#0f172a';
    const tipFg = target.getAttribute('data-tip-fg') || '#ffffff';
    const tipBorder = target.getAttribute('data-tip-border') || '#0d6efd';
    const parts = label.split('\n').map((part) => String(part || '').trim()).filter(Boolean);
    tipEl.innerHTML = parts.map((part, index) => {
      const isDate = /^Date:/i.test(part);
      return `<span class="sch-tip-line${index > 0 ? ' sch-tip-sub' : ''}${isDate ? ' sch-tip-date' : ''}">${escapeHtml(part)}</span>`;
    }).join('');
    tipEl.style.background = tipBg;
    tipEl.style.color = tipFg;
    tipEl.style.borderColor = tipBorder;
    tipEl.style.setProperty('--sch-tip-arrow', tipBg);
    tipEl.hidden = false;
    tipEl.classList.remove('is-below');
    const rect = target.getBoundingClientRect();
    let left = rect.left + (rect.width / 2);
    const tipWidth = tipEl.offsetWidth || 160;
    const tipHeight = tipEl.offsetHeight || 80;
    const pad = 10;
    left = Math.max(pad + tipWidth / 2, Math.min(left, global.innerWidth - pad - tipWidth / 2));
    tipEl.style.left = `${left}px`;
    if ((rect.top - tipHeight - 14) < pad) {
      tipEl.classList.add('is-below');
      tipEl.style.top = `${Math.min(global.innerHeight - pad - tipHeight, rect.bottom)}px`;
    } else {
      tipEl.style.top = `${Math.max(8, rect.top)}px`;
    }
    tipEl.classList.add('is-visible');
    dayTipAnchor = target;
  }

  function shouldUseHoverTips() {
    if (global.matchMedia?.('(hover: none)')?.matches) return false;
    if (global.matchMedia?.('(max-width: 767.98px)')?.matches) return false;
    return true;
  }

  function dateInRange(dateKey, start, end) {
    if (!start || !end) return false;
    const left = start <= end ? start : end;
    const right = start <= end ? end : start;
    return dateKey >= left && dateKey <= right;
  }

  function updateSelectionLabel() {
    const label = qs('wodOccasionCalendarSelection');
    const confirm = qs('wodOccasionCalendarConfirm');
    if (!label) return;
    if (!state.rangeStart) {
      label.textContent = 'No range selected.';
      if (confirm) confirm.disabled = true;
      return;
    }
    const end = state.rangeEnd || state.rangeStart;
    const left = state.rangeStart <= end ? state.rangeStart : end;
    const right = state.rangeStart <= end ? end : state.rangeStart;
    label.textContent = left === right
      ? `Selected day: ${left}`
      : `Selected range: ${left} → ${right}`;
    if (confirm) confirm.disabled = false;
  }

  function paintDayClasses(dayEl, dateKey, lookup) {
    dayEl.classList.remove('is-range', 'is-range-edge', 'is-holiday-off', 'is-holiday-observance', 'is-suggestion-highlight');
    const items = lookup.get(dateKey) || [];
    const end = state.rangeEnd || state.rangeStart;
    if (state.rangeStart && dateInRange(dateKey, state.rangeStart, end)) {
      dayEl.classList.add('is-range');
      if (dateKey === state.rangeStart || dateKey === end) dayEl.classList.add('is-range-edge');
    }
    if (state.highlightDates.has(dateKey)) dayEl.classList.add('is-suggestion-highlight');
    const hasOff = items.some((row) => row?.countsAsSchoolOff !== false);
    if (hasOff) dayEl.classList.add('is-holiday-off');
    else if (items.length) dayEl.classList.add('is-holiday-observance');
  }

  function renderYearGrid() {
    hideDayTip();
    const container = qs('wodOccasionYearCalendarGrid');
    if (!container) return;
    const lookup = buildLookup(state.holidays);
    container.innerHTML = '';

    for (let monthIndex = 0; monthIndex < 12; monthIndex += 1) {
      const col = document.createElement('div');
      col.className = 'col-12 col-md-6 col-xl-4';
      const card = document.createElement('div');
      card.className = 'card border-0 shadow-sm h-100';
      const header = document.createElement('div');
      header.className = 'card-header bg-danger-subtle text-danger fw-bold py-2';
      header.textContent = `${MONTHS[monthIndex]} ${state.year}`;
      card.appendChild(header);

      const body = document.createElement('div');
      body.className = 'card-body p-2';
      const table = document.createElement('table');
      table.className = 'table table-sm mb-0 align-middle text-center';
      table.innerHTML = '<thead><tr class="small text-muted"><th>Su</th><th>Mo</th><th>Tu</th><th>We</th><th>Th</th><th>Fr</th><th>Sa</th></tr></thead>';
      const tbody = document.createElement('tbody');
      const firstDay = new Date(state.year, monthIndex, 1).getDay();
      const daysInMonth = new Date(state.year, monthIndex + 1, 0).getDate();
      let day = 1;

      for (let week = 0; week < 6; week += 1) {
        const row = document.createElement('tr');
        let rendered = false;
        for (let weekDay = 0; weekDay < 7; weekDay += 1) {
          const cell = document.createElement('td');
          cell.className = 'py-1 px-0';
          if ((week === 0 && weekDay < firstDay) || day > daysInMonth) {
            cell.innerHTML = '<span class="text-muted"> </span>';
          } else {
            rendered = true;
            const dateKey = `${state.year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const isSuggestionDay = state.highlightDates.has(dateKey);
            let dayHost = cell;
            if (isSuggestionDay) {
              const wrap = document.createElement('span');
              wrap.className = 'wod-occasion-day-wrap wod-occasion-day-wrap--suggestion';
              wrap.innerHTML = '<span class="wod-occasion-suggestion-rings" aria-hidden="true"><span></span><span></span><span></span></span>';
              cell.appendChild(wrap);
              dayHost = wrap;
            }
            const dayEl = document.createElement('span');
            dayEl.className = 'd-inline-flex align-items-center justify-content-center rounded-circle wod-occasion-day text-dark';
            dayEl.textContent = String(day);
            dayEl.dataset.dateKey = dateKey;
            paintDayClasses(dayEl, dateKey, lookup);
            const items = lookup.get(dateKey) || [];
            if (items.length) {
              const tipStyle = holidayDayTipStyle(items);
              const tipLabel = buildTooltip(items);
              dayEl.setAttribute('data-tip', tipLabel);
              dayEl.setAttribute('data-tip-bg', tipStyle.bg);
              dayEl.setAttribute('data-tip-fg', tipStyle.fg);
              dayEl.setAttribute('data-tip-border', tipStyle.border);
              dayEl.setAttribute('aria-label', tipLabel.replace(/\n/g, ', '));
            }
            dayEl.addEventListener('click', () => {
              if (!state.rangeStart || (state.rangeStart && state.rangeEnd)) {
                state.rangeStart = dateKey;
                state.rangeEnd = '';
              } else {
                state.rangeEnd = dateKey;
              }
              renderYearGrid();
              updateSelectionLabel();
            });
            dayHost.appendChild(dayEl);
            day += 1;
          }
          row.appendChild(cell);
        }
        if (!rendered && day > daysInMonth) break;
        tbody.appendChild(row);
      }
      table.appendChild(tbody);
      body.appendChild(table);
      card.appendChild(body);
      col.appendChild(card);
      container.appendChild(col);
    }
    updateSelectionLabel();
  }

  async function loadYear(year) {
    const y = Number(year) || new Date().getFullYear();
    const res = await fetch(`/school/word-of-day/api/holiday-year/${encodeURIComponent(String(y))}`, {
      headers: {
        Accept: 'application/json',
        ...(state.fetchHeaders || {})
      },
      credentials: 'same-origin'
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || 'Unable to load holiday calendar.');
    state.year = Number(data.year) || y;
    state.holidays = Array.isArray(data.holidays) ? data.holidays : [];
    renderYearGrid();
  }

  function setYearLabel(year) {
    const label = qs('wodOccasionCalendarYear');
    if (!label) return;
    const y = Number(year) || new Date().getFullYear();
    label.textContent = `${y} holidays`;
  }

  function finish(result) {
    const resolve = confirmResolver;
    confirmResolver = null;
    if (bsModal) bsModal.hide();
    if (typeof resolve === 'function') resolve(result);
  }

  function bindDayHoverTips() {
    const grid = qs('wodOccasionYearCalendarGrid');
    if (!grid || grid.dataset.wodTipBound === '1') return;
    grid.dataset.wodTipBound = '1';
    grid.addEventListener('pointerover', (event) => {
      if (!shouldUseHoverTips()) return;
      const target = event.target.closest('.wod-occasion-day[data-tip]');
      if (!target || !grid.contains(target)) return;
      showDayTip(target);
    });
    grid.addEventListener('pointerout', (event) => {
      const target = event.target.closest('.wod-occasion-day[data-tip]');
      if (!target) return;
      const related = event.relatedTarget;
      if (related && target.contains(related)) return;
      if (dayTipAnchor === target) hideDayTip();
    });
  }

  function bindModalOnce() {
    if (!modalEl || modalEl.dataset.wodPickerBound === '1') return;
    modalEl.dataset.wodPickerBound = '1';
    bindDayHoverTips();
    qs('wodOccasionCalendarConfirm')?.addEventListener('click', () => {
      if (!state.rangeStart) {
        finish(null);
        return;
      }
      const end = state.rangeEnd || state.rangeStart;
      const start = state.rangeStart <= end ? state.rangeStart : end;
      const stop = state.rangeStart <= end ? end : state.rangeStart;
      finish({ startDate: start, endDate: stop, source: 'manual_calendar' });
    });
    modalEl.addEventListener('hidden.bs.modal', () => {
      hideDayTip();
      if (confirmResolver) finish(null);
    });
  }

  function init(options = {}) {
    const hasBootstrap = Boolean(global.bootstrap?.Modal);
    const found = qs(options.modalId || 'wodOccasionYearCalendarModal');
    if (!found || !hasBootstrap) {
      modalEl = null;
      bsModal = null;
      return false;
    }
    modalEl = found;
    bsModal = global.bootstrap.Modal.getOrCreateInstance(modalEl);
    state.fetchHeaders = options.fetchHeaders && typeof options.fetchHeaders === 'object'
      ? options.fetchHeaders
      : {};
    bindModalOnce();
    return true;
  }

  async function open(options = {}) {
    if (!bsModal && !init(options)) return null;
    state.rangeStart = String(options.startDate || '').slice(0, 10);
    state.rangeEnd = String(options.endDate || '').slice(0, 10);
    state.highlightDates = new Set(
      (Array.isArray(options.highlightDates) ? options.highlightDates : [])
        .map((row) => String(row || '').slice(0, 10))
        .filter(Boolean)
    );
    const centerYear = Number(options.year) || new Date().getFullYear();
    setYearLabel(centerYear);
    const hint = qs('wodOccasionCalendarHint');
    if (hint) {
      hint.textContent = options.suggestionMode
        ? 'Pulsing purple days mark occasion suggestions. Choose any start and end dates—including before or after the occasion.'
        : 'School holiday calendar for this year only. Click a start date, then an end date (same day allowed).';
    }
    try {
      await loadYear(centerYear);
    } catch (error) {
      await global.alert?.(error.message || 'Unable to load calendar.');
      return null;
    }
    return new Promise((resolve) => {
      confirmResolver = resolve;
      if (!bsModal) {
        finish(null);
        return;
      }
      bsModal.show();
    });
  }

  global.HolidayYearCalendarPicker = {
    init,
    open
  };
}(typeof window !== 'undefined' ? window : globalThis));