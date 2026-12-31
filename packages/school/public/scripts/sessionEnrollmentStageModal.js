(function (global) {
  'use strict';

  const DURATION_CHIPS = [0.5, 1, 1.5, 2, 2.5, 3];
  const DURATION_CHIPS_EXTENDED = [3.5, 4, 4.5, 5, 6, 7, 8];
  const DURATION_CHIPS_ALL = DURATION_CHIPS.concat(DURATION_CHIPS_EXTENDED);
  const DEFAULT_WEEKDAYS = [1, 2, 3, 4];
  const COUNT_MIN = 1;
  const COUNT_MAX = 72;
  const WEEKS_MIN = 1;
  const WEEKS_MAX = 52;
  const DEFAULT_PRIMARY_LABEL = 'Create staged sessions';

  let bound = false;
  let activeSession = null;
  let contextFallback = null;
  let stagingHooks = null;

  function core() {
    return global.SessionCalendarCore || {};
  }

  function getEl() {
    const visible = document.querySelector('#sessionEnrollmentStageModal.show');
    if (visible) return visible;
    const calendarModal = document.getElementById('sessionEnrollmentCalendarModal');
    return calendarModal?.querySelector('#sessionEnrollmentStageModal')
      || document.getElementById('sessionEnrollmentStageModal');
  }

  function normalizeDateOnly(value) {
    const fn = core().normalizeDateOnly;
    return typeof fn === 'function' ? fn(value) : String(value || '').trim();
  }

  function normalizeTime24(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const match = raw.match(/^(\d{1,2}):(\d{2})/);
    if (!match) return raw.slice(0, 5);
    return `${String(match[1]).padStart(2, '0')}:${match[2]}`;
  }

  function nearestDurationChip(hours) {
    const value = Number(hours || 0);
    let best = DURATION_CHIPS_ALL[0];
    let bestDiff = Infinity;
    DURATION_CHIPS_ALL.forEach((chip) => {
      const diff = Math.abs(chip - value);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = chip;
      }
    });
    return best;
  }

  function setActiveStageDurationChips(modalEl, hours) {
    const group = modalEl?.querySelector('#sessionEnrollmentStageDurationGroup');
    if (!group) return;
    const target = Number(hours);
    group.querySelectorAll('[data-stage-duration]').forEach((btn) => {
      const chip = Number(btn.getAttribute('data-stage-duration'));
      btn.classList.toggle('active', chip === target);
    });
    group.querySelector('.session-stage-duration-more')?.classList.toggle('active', target > 3);
  }

  function normalizeLimitMode(value) {
    const fn = core().normalizeStageLimitMode;
    if (typeof fn === 'function') return fn(value);
    const mode = String(value || 'count').trim();
    if (mode === 'throughDate' || mode === 'weeks') return mode;
    return 'count';
  }

  function readWeekCount(modalEl) {
    const display = modalEl?.querySelector('#sessionEnrollmentStageWeeksDisplay');
    const raw = display && 'value' in display ? display.value : display?.textContent;
    const value = Number(raw || 4);
    if (!Number.isFinite(value)) return 4;
    const clampFn = core().clampStageWeekCount;
    if (typeof clampFn === 'function') return clampFn(value);
    return Math.max(WEEKS_MIN, Math.min(WEEKS_MAX, Math.round(value)));
  }

  function syncWeeksDisplay(weekCount, modalEl) {
    const el = modalEl || getEl();
    const clampFn = core().clampStageWeekCount;
    const normalized = typeof clampFn === 'function'
      ? clampFn(weekCount)
      : Math.max(WEEKS_MIN, Math.min(WEEKS_MAX, Math.round(Number(weekCount) || 4)));
    const display = el?.querySelector('#sessionEnrollmentStageWeeksDisplay');
    if (display) {
      if ('value' in display) display.value = String(normalized);
      else display.textContent = String(normalized);
    }
    el?.querySelectorAll('[data-stage-weeks]').forEach((btn) => {
      const chip = Number(btn.getAttribute('data-stage-weeks'));
      btn.classList.toggle('active', chip === normalized);
    });
  }

  function shouldRunRangeLimitPreview(modalEl) {
    const mode = readLimitMode(modalEl);
    return mode === 'throughDate' || mode === 'weeks';
  }

  function readSessionCount(modalEl) {
    const display = modalEl?.querySelector('#sessionEnrollmentStageCountDisplay');
    const raw = display && 'value' in display ? display.value : display?.textContent;
    const value = Number(raw || 4);
    if (!Number.isFinite(value)) return 4;
    return Math.max(COUNT_MIN, Math.min(COUNT_MAX, Math.round(value)));
  }

  function syncCountDisplay(count, modalEl) {
    const el = modalEl || getEl();
    const normalized = Math.max(COUNT_MIN, Math.min(COUNT_MAX, Math.round(Number(count) || 4)));
    const display = el?.querySelector('#sessionEnrollmentStageCountDisplay');
    if (display) {
      if ('value' in display) display.value = String(normalized);
      else display.textContent = String(normalized);
    }
    el?.querySelectorAll('[data-stage-count]').forEach((btn) => {
      const chip = Number(btn.getAttribute('data-stage-count'));
      btn.classList.toggle('active', chip === normalized);
    });
  }

  function readLimitMode(modalEl) {
    const el = modalEl || getEl();
    const through = el?.querySelector('#sessionEnrollmentStageLimitModeThroughDate');
    const weeks = el?.querySelector('#sessionEnrollmentStageLimitModeWeeks');
    if (through?.checked) return 'throughDate';
    if (weeks?.checked) return 'weeks';
    return 'count';
  }

  function readStartDate(modalEl) {
    const el = modalEl || getEl();
    const raw = String(el?.querySelector('#sessionEnrollmentStageStartDate')?.value || '').trim();
    const fromInput = normalizeDateOnly(raw);
    if (fromInput) return fromInput;
    const fallback = String(contextFallback?.date || '').trim();
    return normalizeDateOnly(fallback);
  }

  function readStartTime24(modalEl) {
    const el = modalEl || getEl();
    const fromInput = normalizeTime24(el?.querySelector('#sessionEnrollmentStageStartTime')?.value);
    if (fromInput) return fromInput;
    return normalizeTime24(contextFallback?.startTime24 || '09:00') || '09:00';
  }

  function readThroughDate(modalEl) {
    const el = modalEl || getEl();
    const raw = String(el?.querySelector('#sessionEnrollmentStageThroughDate')?.value || '').trim();
    const normalized = normalizeDateOnly(raw);
    const anchor = readStartDate(el);
    const coerce = core().coerceThroughDateRelativeToAnchor;
    if (normalized && anchor && typeof coerce === 'function') {
      return coerce(anchor, normalized);
    }
    return normalized;
  }

  function ensureAnchorWeekdaySelected(modalEl) {
    const el = modalEl || getEl();
    const startDate = readStartDate(el);
    if (!startDate) return;
    const activeWeekdays = el?.querySelectorAll('[data-stage-weekday].active');
    if (activeWeekdays && activeWeekdays.length > 0) return;
    const parseFn = core().parseLocalDateToken;
    const date = typeof parseFn === 'function' ? parseFn(startDate) : null;
    if (!date || !Number.isFinite(date.getDay())) return;
    const dow = date.getDay();
    el?.querySelectorAll('[data-stage-weekday]').forEach((btn) => {
      if (Number(btn.getAttribute('data-stage-weekday')) === dow) btn.classList.add('active');
    });
  }

  function syncStartDateInput(value, modalEl) {
    const el = modalEl || getEl();
    const startInput = el?.querySelector('#sessionEnrollmentStageStartDate');
    if (!startInput) return;
    const normalized = normalizeDateOnly(value || contextFallback?.date || '');
    if (normalized) startInput.value = normalized;
    if (contextFallback && normalized) contextFallback.date = normalized;
    ensureAnchorWeekdaySelected(el);
    syncThroughDateStartMin(el);
  }

  function syncStartTimeInput(value, modalEl, allowEmpty) {
    const el = modalEl || getEl();
    const timeInput = el?.querySelector('#sessionEnrollmentStageStartTime');
    if (!timeInput) return;
    const raw = value !== undefined ? value : (contextFallback?.startTime24 ?? '');
    if (allowEmpty && !String(raw || '').trim()) {
      timeInput.value = '';
      if (contextFallback) {
        contextFallback.startTime24 = '';
        contextFallback.startTimeLabel = '';
      }
      return;
    }
    const normalized = normalizeTime24(raw || '09:00') || '09:00';
    timeInput.value = normalized;
    if (contextFallback) {
      contextFallback.startTime24 = normalized;
      const fmt = core().formatClockTime;
      contextFallback.startTimeLabel = typeof fmt === 'function' ? fmt(normalized) : normalized;
    }
  }

  function estimateDefaultThroughDate(anchorDate, count) {
    const anchor = normalizeDateOnly(anchorDate);
    if (!anchor || typeof core().addDaysIso !== 'function') return '';
    const weeksSpan = Math.max(2, Math.ceil(Number(count) || 4) / 2) + 1;
    return core().addDaysIso(anchor, weeksSpan * 7 + 14);
  }

  function syncThroughDateStartMin(modalEl) {
    const el = modalEl || getEl();
    const throughInput = el?.querySelector('#sessionEnrollmentStageThroughDate');
    if (!throughInput) return;
    const anchorDate = readStartDate(el);
    if (!anchorDate) return;
    throughInput.min = anchorDate;
    const through = normalizeDateOnly(String(throughInput.value || '').trim());
    const coerce = core().coerceThroughDateRelativeToAnchor;
    if (through && through < anchorDate) {
      const coerced = typeof coerce === 'function' ? coerce(anchorDate, through) : '';
      if (coerced && coerced >= anchorDate) throughInput.value = coerced;
      else throughInput.value = '';
    }
  }

  function syncLimitModeUi(limitMode, modalEl) {
    const el = modalEl || getEl();
    if (!el) return;
    const mode = normalizeLimitMode(limitMode);
    const countRadio = el.querySelector('#sessionEnrollmentStageLimitModeCount');
    const weeksRadio = el.querySelector('#sessionEnrollmentStageLimitModeWeeks');
    const throughRadio = el.querySelector('#sessionEnrollmentStageLimitModeThroughDate');
    if (countRadio) countRadio.checked = mode === 'count';
    if (weeksRadio) weeksRadio.checked = mode === 'weeks';
    if (throughRadio) throughRadio.checked = mode === 'throughDate';
    el.classList.toggle('is-stage-limit-through-date', mode === 'throughDate');
    el.classList.toggle('is-stage-limit-weeks', mode === 'weeks');
    const countSection = el.querySelector('#sessionEnrollmentStageCountSection');
    const weeksSection = el.querySelector('#sessionEnrollmentStageWeeksSection');
    const throughSection = el.querySelector('#sessionEnrollmentStageThroughDateSection');
    if (countSection) countSection.classList.toggle('d-none', mode !== 'count');
    if (weeksSection) weeksSection.classList.toggle('d-none', mode !== 'weeks');
    if (throughSection) throughSection.classList.toggle('d-none', mode !== 'throughDate');
    if (mode === 'throughDate') {
      const throughInput = el.querySelector('#sessionEnrollmentStageThroughDate');
      const anchor = readStartDate(el);
      if (throughInput && anchor && !String(throughInput.value || '').trim()) {
        throughInput.value = estimateDefaultThroughDate(anchor, readSessionCount(el));
      }
      if (throughInput && anchor) throughInput.min = anchor;
    }
  }

  function setLimitMode(limitMode, modalEl) {
    syncLimitModeUi(limitMode, modalEl);
    if (typeof stagingHooks?.updatePreview === 'function') {
      Promise.resolve(stagingHooks.updatePreview()).catch(() => {});
    }
  }

  function readForm() {
    const modalEl = getEl();
    const durationBtn = modalEl?.querySelector('[data-stage-duration].active');
    const durationHours = Number(durationBtn?.getAttribute('data-stage-duration') || 1);
    const weekdays = [];
    modalEl?.querySelectorAll('[data-stage-weekday].active').forEach((btn) => {
      const dow = Number(btn.getAttribute('data-stage-weekday'));
      if (Number.isFinite(dow)) weekdays.push(dow);
    });
    const normalizedWeekdays = typeof core().normalizeWeekdays === 'function'
      ? core().normalizeWeekdays(weekdays)
      : weekdays;
    return {
      durationHours,
      weekdays: normalizedWeekdays,
      count: readSessionCount(modalEl),
      weekCount: readWeekCount(modalEl),
      skipHolidays: Boolean(modalEl?.querySelector('#sessionEnrollmentStageSkipHolidays')?.checked),
      limitMode: readLimitMode(modalEl),
      throughDate: readThroughDate(modalEl),
      startDate: readStartDate(modalEl),
      startTime24: readStartTime24(modalEl)
    };
  }

  function applyPrefill(prefill, modalEl) {
    const el = modalEl || getEl();
    if (!el) return;
    const capMode = String(prefill?.enrollmentCapMode || '').trim();
    if (!capMode) return;
    const startDate = String(prefill.startDate || '').trim();
    if (startDate) syncStartDateInput(startDate, el);
    const endDate = String(prefill.endDate || prefill.throughDate || '').trim();
    const sessionCount = Number.parseInt(String(prefill.targetSessionCount ?? prefill.sessionCount ?? ''), 10);
    const targetHours = Number.parseFloat(String(prefill.targetHours ?? ''));
    const durationHours = Number(prefill.durationHours);

    if (capMode === 'session_cap' && Number.isFinite(sessionCount) && sessionCount > 0) {
      setLimitMode('count', el);
      syncCountDisplay(sessionCount, el);
    } else if (capMode === 'date_window' && endDate) {
      setLimitMode('throughDate', el);
      const throughInput = el.querySelector('#sessionEnrollmentStageThroughDate');
      if (throughInput) throughInput.value = endDate;
      syncThroughDateStartMin(el);
    } else if (capMode === 'hour_cap') {
      if (endDate) {
        setLimitMode('throughDate', el);
        const throughInput = el.querySelector('#sessionEnrollmentStageThroughDate');
        if (throughInput) throughInput.value = endDate;
        syncThroughDateStartMin(el);
      } else if (Number.isFinite(targetHours) && targetHours > 0) {
        const chip = Number.isFinite(durationHours) && durationHours > 0
          ? durationHours
          : nearestDurationChip(contextFallback?.durationHours || 1);
        const estCount = Math.max(1, Math.ceil(targetHours / chip));
        setLimitMode('count', el);
        syncCountDisplay(estCount, el);
      }
    }

    if (Number.isFinite(durationHours) && durationHours > 0) {
      setActiveStageDurationChips(el, nearestDurationChip(durationHours));
    }
  }

  function applyOpenDefaults(options, modalEl) {
    const el = modalEl || getEl();
    if (!el) return;
    const weekdays = Array.isArray(options.weekdays) ? options.weekdays : DEFAULT_WEEKDAYS.slice();
    if (options.clearDurationWhenEmpty === true) {
      el.querySelectorAll('[data-stage-duration]').forEach((btn) => btn.classList.remove('active'));
    } else {
      setActiveStageDurationChips(el, nearestDurationChip(options.durationHours || 1));
    }
    const weekdaySet = new Set(weekdays);
    el.querySelectorAll('[data-stage-weekday]').forEach((btn) => {
      const dow = Number(btn.getAttribute('data-stage-weekday'));
      btn.classList.toggle('active', weekdaySet.has(dow));
    });
    syncCountDisplay(options.count || 4, el);
    syncWeeksDisplay(options.weekCount || 4, el);
    setLimitMode(options.limitMode || 'count', el);
    const throughInput = el.querySelector('#sessionEnrollmentStageThroughDate');
    if (throughInput && options.throughDate) throughInput.value = options.throughDate;
    const skipEl = el.querySelector('#sessionEnrollmentStageSkipHolidays');
    if (skipEl) skipEl.checked = options.skipHolidays !== false;
  }

  function setDateConstraints(dateMin, dateMax, modalEl) {
    const el = modalEl || getEl();
    const startInput = el?.querySelector('#sessionEnrollmentStageStartDate');
    const throughInput = el?.querySelector('#sessionEnrollmentStageThroughDate');
    if (startInput && dateMin) startInput.min = dateMin;
    if (startInput && dateMax) startInput.max = dateMax;
    if (throughInput && dateMax) throughInput.max = dateMax;
  }

  function syncContextHeader(modalEl) {
    const el = modalEl || getEl();
    const contextEl = el?.querySelector('#sessionEnrollmentStageContext');
    if (!contextEl) return;
    if (activeSession?.contextHtml) {
      contextEl.innerHTML = activeSession.contextHtml;
      return;
    }
    if (typeof stagingHooks?.syncHeader === 'function') {
      stagingHooks.syncHeader();
    }
  }

  function hide() {
    document.body.classList.remove('schedule-stage-overlay-open');
    const modalEl = getEl();
    const dismiss = activeSession?.onDismiss;
    activeSession = null;
    contextFallback = null;
    if (!modalEl) return;
    modalEl.classList.add('d-none');
    modalEl.classList.remove('show', 'session-enrollment-stage-standalone');
    modalEl.style.display = 'none';
    modalEl.setAttribute('aria-hidden', 'true');
    const createBtn = modalEl.querySelector('#btn_sessionEnrollmentStageCreate');
    if (createBtn) {
      createBtn.disabled = false;
      createBtn.textContent = DEFAULT_PRIMARY_LABEL;
      createBtn.removeAttribute('title');
    }
    if (typeof dismiss === 'function') dismiss();
    if (typeof stagingHooks?.onHide === 'function') stagingHooks.onHide();
  }

  function showStandalone() {
    const modalEl = getEl();
    if (!modalEl) return;
    document.body.classList.add('schedule-stage-overlay-open');
    modalEl.classList.add('session-enrollment-stage-standalone');
    if (modalEl.parentElement !== document.body) {
      document.body.appendChild(modalEl);
    }
    modalEl.classList.remove('d-none');
    modalEl.classList.add('show');
    modalEl.style.display = 'flex';
    modalEl.setAttribute('aria-hidden', 'false');
    const createBtn = modalEl.querySelector('#btn_sessionEnrollmentStageCreate');
    if (createBtn) {
      createBtn.disabled = false;
      createBtn.removeAttribute('title');
    }
    const startInput = modalEl.querySelector('#sessionEnrollmentStageStartDate');
    if (startInput && typeof startInput.focus === 'function') startInput.focus();

  }

  function open(options = {}) {
    ensureBound();
    const modalEl = getEl();
    if (!modalEl) return;

    const allowEmptyStartTime = options.allowEmptyStartTime === true;
    contextFallback = {
      date: options.date || options.startDate || '',
      startTime24: allowEmptyStartTime ? String(options.startTime24 || '').trim() : (options.startTime24 || '09:00'),
      startTimeLabel: options.startTimeLabel || '',
      durationHours: Number(options.durationHours) > 0 ? options.durationHours : null
    };

    activeSession = {
      purpose: options.purpose || 'custom',
      onPrimary: typeof options.onPrimary === 'function' ? options.onPrimary : null,
      onDismiss: typeof options.onDismiss === 'function' ? options.onDismiss : null,
      onDismissConfirm: typeof options.onDismissConfirm === 'function' ? options.onDismissConfirm : null,
      contextHtml: options.contextHtml || ''
    };

    const titleEl = modalEl.querySelector('#sessionEnrollmentStageModalTitle');
    if (titleEl && options.title) titleEl.textContent = options.title;
    else if (titleEl && options.purpose === 'stageCreate') titleEl.textContent = 'Stage sessions';

    const createBtn = modalEl.querySelector('#btn_sessionEnrollmentStageCreate');
    if (createBtn) {
      createBtn.textContent = options.primaryLabel || DEFAULT_PRIMARY_LABEL;
    }

    syncStartDateInput(options.date || options.startDate, modalEl);
    syncStartTimeInput(options.startTime24, modalEl, allowEmptyStartTime);
    applyOpenDefaults({
      weekdays: options.weekdays,
      durationHours: options.durationHours,
      clearDurationWhenEmpty: options.clearDurationWhenEmpty === true,
      count: options.count,
      limitMode: options.limitMode,
      throughDate: options.throughDate,
      skipHolidays: options.skipHolidays
    }, modalEl);

    if (options.prefill && typeof options.prefill === 'object') {
      applyPrefill(options.prefill, modalEl);
    }

    setDateConstraints(options.dateMin, options.dateMax, modalEl);
    syncContextHeader(modalEl);

    const warningEl = modalEl.querySelector('#sessionEnrollmentStageCapacityWarning');
    if (warningEl && options.skipClassMetadata) {
      warningEl.classList.add('d-none');
      warningEl.textContent = '';
    }

    showStandalone();

    if (!options.skipClassMetadata && typeof stagingHooks?.afterOpen === 'function') {
      Promise.resolve(stagingHooks.afterOpen()).catch(() => {});
    }
  }

  function ensureBound() {
    if (bound) return;
    bound = true;
    const modalEl = getEl();
    if (!modalEl) return;

    modalEl.addEventListener('click', (event) => {
      if (event.target.closest('#btn_sessionEnrollmentStageCreate')) {
        event.preventDefault();
        const form = readForm();
        const run = async () => {
          if (activeSession?.onPrimary) {
            await activeSession.onPrimary(form);
            return;
          }
          if (typeof stagingHooks?.onPrimaryStaging === 'function') {
            await stagingHooks.onPrimaryStaging(form);
          }
        };
        run().catch((err) => {
          console.error(err);
          if (typeof stagingHooks?.onPrimaryError === 'function') {
            stagingHooks.onPrimaryError(err);
          }
        });
        return;
      }
      if (event.target.closest('[data-stage-dismiss]')) {
        event.preventDefault();
        const runHide = async () => {
          if (typeof activeSession?.onDismissConfirm === 'function') {
            const ok = await activeSession.onDismissConfirm();
            if (!ok) return;
          }
          hide();
        };
        void runHide();
      }
    });

    modalEl.querySelectorAll('[data-stage-duration]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setActiveStageDurationChips(modalEl, Number(btn.getAttribute('data-stage-duration') || 1));
        if (shouldRunRangeLimitPreview(modalEl) && stagingHooks?.updatePreview) {
          Promise.resolve(stagingHooks.updatePreview()).catch(() => {});
        }
      });
    });

    modalEl.querySelectorAll('[data-stage-weekday]').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.classList.toggle('active');
        if (!modalEl.querySelectorAll('[data-stage-weekday].active').length) btn.classList.add('active');
        if (shouldRunRangeLimitPreview(modalEl) && stagingHooks?.updatePreview) {
          Promise.resolve(stagingHooks.updatePreview()).catch(() => {});
        }
      });
    });

    modalEl.querySelector('#btn_sessionEnrollmentStageCountDown')?.addEventListener('click', () => {
      syncCountDisplay(readSessionCount(modalEl) - 1, modalEl);
    });
    modalEl.querySelector('#btn_sessionEnrollmentStageCountUp')?.addEventListener('click', () => {
      syncCountDisplay(readSessionCount(modalEl) + 1, modalEl);
    });
    modalEl.querySelectorAll('[data-stage-count]').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncCountDisplay(Number(btn.getAttribute('data-stage-count') || 1), modalEl);
      });
    });
    modalEl.querySelector('#sessionEnrollmentStageCountDisplay')?.addEventListener('change', () => {
      syncCountDisplay(readSessionCount(modalEl), modalEl);
    });
    modalEl.querySelector('#sessionEnrollmentStageCountDisplay')?.addEventListener('input', () => {
      const display = modalEl.querySelector('#sessionEnrollmentStageCountDisplay');
      if (!display || !('value' in display)) return;
      const parsed = Number(display.value);
      if (!Number.isFinite(parsed)) return;
      modalEl.querySelectorAll('[data-stage-count]').forEach((chipBtn) => {
        const chip = Number(chipBtn.getAttribute('data-stage-count'));
        chipBtn.classList.toggle('active', chip === Math.round(parsed));
      });
    });

    modalEl.querySelector('#btn_sessionEnrollmentStageWeeksDown')?.addEventListener('click', () => {
      syncWeeksDisplay(readWeekCount(modalEl) - 1, modalEl);
      if (shouldRunRangeLimitPreview(modalEl) && stagingHooks?.updatePreview) {
        Promise.resolve(stagingHooks.updatePreview()).catch(() => {});
      }
    });
    modalEl.querySelector('#btn_sessionEnrollmentStageWeeksUp')?.addEventListener('click', () => {
      syncWeeksDisplay(readWeekCount(modalEl) + 1, modalEl);
      if (shouldRunRangeLimitPreview(modalEl) && stagingHooks?.updatePreview) {
        Promise.resolve(stagingHooks.updatePreview()).catch(() => {});
      }
    });
    modalEl.querySelectorAll('[data-stage-weeks]').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncWeeksDisplay(Number(btn.getAttribute('data-stage-weeks') || 1), modalEl);
        if (shouldRunRangeLimitPreview(modalEl) && stagingHooks?.updatePreview) {
          Promise.resolve(stagingHooks.updatePreview()).catch(() => {});
        }
      });
    });
    modalEl.querySelector('#sessionEnrollmentStageWeeksDisplay')?.addEventListener('change', () => {
      syncWeeksDisplay(readWeekCount(modalEl), modalEl);
      if (shouldRunRangeLimitPreview(modalEl) && stagingHooks?.updatePreview) {
        Promise.resolve(stagingHooks.updatePreview()).catch(() => {});
      }
    });
    modalEl.querySelector('#sessionEnrollmentStageWeeksDisplay')?.addEventListener('input', () => {
      const display = modalEl.querySelector('#sessionEnrollmentStageWeeksDisplay');
      if (!display || !('value' in display)) return;
      const parsed = Number(display.value);
      if (!Number.isFinite(parsed)) return;
      modalEl.querySelectorAll('[data-stage-weeks]').forEach((chipBtn) => {
        const chip = Number(chipBtn.getAttribute('data-stage-weeks'));
        chipBtn.classList.toggle('active', chip === Math.round(parsed));
      });
    });

    modalEl.querySelector('.session-stage-limit-mode')?.addEventListener('change', (event) => {
      const input = event.target;
      if (!input || input.name !== 'sessionEnrollmentStageLimitMode') return;
      setLimitMode(normalizeLimitMode(input.value), modalEl);
    });

    modalEl.querySelector('#sessionEnrollmentStageThroughDate')?.addEventListener('change', () => {
      if (stagingHooks?.updatePreview) Promise.resolve(stagingHooks.updatePreview()).catch(() => {});
    });
    modalEl.querySelector('#sessionEnrollmentStageThroughDate')?.addEventListener('input', () => {
      if (stagingHooks?.updatePreview) Promise.resolve(stagingHooks.updatePreview()).catch(() => {});
    });

    const onStartFieldChange = () => {
      syncContextHeader(modalEl);
      syncThroughDateStartMin(modalEl);
      if (shouldRunRangeLimitPreview(modalEl) && stagingHooks?.updatePreview) {
        Promise.resolve(stagingHooks.updatePreview()).catch(() => {});
      }
      if (typeof stagingHooks?.onStartFieldChange === 'function') stagingHooks.onStartFieldChange();
    };
    modalEl.querySelector('#sessionEnrollmentStageStartDate')?.addEventListener('change', onStartFieldChange);
    modalEl.querySelector('#sessionEnrollmentStageStartDate')?.addEventListener('input', onStartFieldChange);
    modalEl.querySelector('#sessionEnrollmentStageStartTime')?.addEventListener('change', onStartFieldChange);
    modalEl.querySelector('#sessionEnrollmentStageStartTime')?.addEventListener('input', onStartFieldChange);
    modalEl.querySelector('#sessionEnrollmentStageSkipHolidays')?.addEventListener('change', () => {
      if (stagingHooks?.updatePreview) Promise.resolve(stagingHooks.updatePreview()).catch(() => {});
    });
  }

  function configureStaging(hooks) {
    stagingHooks = hooks && typeof hooks === 'object' ? hooks : null;
    ensureBound();
  }

  global.SessionEnrollmentStageModal = {
    open,
    hide,
    readForm,
    applyPrefill,
    ensureBound,
    configureStaging,
    getEl,
    syncLimitModeUi,
    syncCountDisplay,
    syncStartDateInput,
    syncStartTimeInput,
    readStartDate,
    readStartTime24,
    readSessionCount,
    readWeekCount,
    syncWeeksDisplay,
    readLimitMode,
    nearestDurationChip,
    DEFAULT_PRIMARY_LABEL
  };
})(typeof window !== 'undefined' ? window : globalThis);