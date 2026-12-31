/* eslint-disable */
(function (global) {
  'use strict';

  function installMasterScheduleStaging(deps) {
        const SCHEDULE_STAGE_DURATION_CHIPS = [0.5, 1, 1.5, 2, 2.5, 3];
        const SCHEDULE_STAGE_EXTENDED_DURATION_CHIPS = [3.5, 4, 4.5, 5, 6, 7, 8];
        const SCHEDULE_STAGE_ALL_DURATION_CHIPS = SCHEDULE_STAGE_DURATION_CHIPS.concat(SCHEDULE_STAGE_EXTENDED_DURATION_CHIPS);
        const SCHEDULE_STAGE_DEFAULT_WEEKDAYS = [1, 2, 3, 4];
        const SCHEDULE_STAGE_COUNT_MIN = 1;
        const SCHEDULE_STAGE_COUNT_MAX = 72;
        const SCHEDULE_REVIEW_ALL_CLASSES_ID = '__schedule_review_all_classes__';
        let scheduleThroughDatePreviewDelegated = false;
        let scheduleStageContext = null;
        let scheduleStageClassContext = null;
        let scheduleStageClassPickerItems = [];
        let scheduleClassPickerModalInstance = null;
        let scheduleClassPickerPickHandler = null;
        let scheduleClassPickerFlowOptions = null;
        let stagingPersonOverride = null;

        function classCreateFromTemplateIsReady() {
            return deps.canCreateClassFromTemplate === true
                && typeof global.ClassCreateFromTemplateModal?.open === 'function'
                && Boolean(document.getElementById('classCreateFromTemplateModal'));
        }

        function createClassFromTemplateUnavailableMessage() {
            if (deps.canCreateClassFromTemplate !== true) {
                return 'Create class is not available in your current organization. Switch out of System/Global mode to a valid organization, or pick an existing class.';
            }
            return 'Create class from template is not available on this page. Refresh the schedule page and try again.';
        }

        function resolveStagingActivePerson() {
            if (stagingPersonOverride?.id) return stagingPersonOverride;
            return deps.activeSchedulePerson();
        }

        function clearStagingPersonOverride() {
            stagingPersonOverride = null;
        }
    
        function nearestScheduleStageDurationChip(hours) {
            const value = Number(hours || 0);
            let best = SCHEDULE_STAGE_ALL_DURATION_CHIPS[0];
            let bestDiff = Infinity;
            SCHEDULE_STAGE_ALL_DURATION_CHIPS.forEach((chip) => {
                const diff = Math.abs(chip - value);
                if (diff < bestDiff) {
                    bestDiff = diff;
                    best = chip;
                }
            });
            return best;
        }

        function setActiveScheduleDraftEditDurationChip(hours) {
            const group = document.getElementById('scheduleDraftEditDurationGroup');
            if (!group) return;
            const target = Number(hours);
            group.querySelectorAll('[data-draft-edit-duration]').forEach((btn) => {
                const chip = Number(btn.getAttribute('data-draft-edit-duration'));
                btn.classList.toggle('active', chip === target);
            });
            group.querySelector('.session-stage-duration-more')?.classList.toggle('active', target > 3);
        }

        function formatScheduleStageClockLabel(time24) {
            const token = String(time24 || '').trim();
            if (!token) return '';
            if (deps.scheduleCalendarCore?.formatClockTime) return deps.scheduleCalendarCore.formatClockTime(token);
            return token;
        }

        function resolveDisplayHourBoundsForAnchorDate(anchorDate) {
            const anchor = deps.scheduleCalendarCore?.normalizeDateOnly
                ? deps.scheduleCalendarCore.normalizeDateOnly(anchorDate)
                : String(anchorDate || '').trim();
            const core = deps.scheduleCalendarCore;
            const resolveBounds = core?.resolveTimelineBounds;
            if (!resolveBounds) {
                return { startHour: deps.TIMELINE_START_HOUR || 7, endHour: deps.TIMELINE_END_HOUR || 22 };
            }
            if (anchor && typeof deps.resolveScheduleWeekTimelineBounds === 'function') {
                const weekStart = core.mondayOfWeek ? core.mondayOfWeek(anchor) : anchor;
                return resolveBounds(deps.resolveScheduleWeekTimelineBounds(weekStart));
            }
            if (typeof deps.getScheduleTimelinePresetBounds === 'function') {
                return resolveBounds(deps.getScheduleTimelinePresetBounds());
            }
            return resolveBounds();
        }

        function scheduleStageSessionOutsideDisplayHours(startTime24, durationHours, anchorDate) {
            const timeToMin = deps.timeToMinutes || deps.scheduleCalendarCore?.timeToMinutes;
            if (typeof timeToMin !== 'function') return null;
            const startMin = timeToMin(startTime24);
            const durationMin = Math.max(0, Number(durationHours) || 0) * 60;
            if (!Number.isFinite(startMin) || durationMin <= 0) return null;
            const endMin = startMin + durationMin;
            const bounds = resolveDisplayHourBoundsForAnchorDate(anchorDate);
            const timelineStartMin = bounds.startHour * 60;
            const timelineEndMin = bounds.endHour * 60;
            if (startMin >= timelineStartMin && endMin <= timelineEndMin) return null;
            return { bounds, startMin, endMin };
        }

        function buildScheduleStageOutsideDisplayHoursMessage(startTime24, durationHours, anchorDate) {
            const outside = scheduleStageSessionOutsideDisplayHours(startTime24, durationHours, anchorDate);
            if (!outside) return '';
            const minutesToTime24 = deps.scheduleCalendarCore?.minutesToTime24;
            const endTime24 = typeof minutesToTime24 === 'function'
                ? minutesToTime24(outside.endMin)
                : startTime24;
            const selectedStart = deps.escapeHtml(formatScheduleStageClockLabel(startTime24));
            const selectedEnd = deps.escapeHtml(formatScheduleStageClockLabel(endTime24));
            const displayRange = typeof deps.formatScheduleTimelinePresetLabel === 'function'
                ? deps.escapeHtml(deps.formatScheduleTimelinePresetLabel(outside.bounds))
                : deps.escapeHtml(`${outside.bounds.startHour}:00 – ${outside.bounds.endHour}:00`);
            return [
                'This session is outside the visible <strong>Display hours</strong> on the schedule.',
                `<br><br>Selected time: <strong>${selectedStart} – ${selectedEnd}</strong>`,
                `<br>Display hours: <strong>${displayRange}</strong>`,
                '<br><br>Change the start time or session length, or use the clock icon to expand Display hours, then try again.'
            ].join('');
        }

        async function assertScheduleStageWithinDisplayHours(startTime24, durationHours, anchorDate) {
            const message = buildScheduleStageOutsideDisplayHoursMessage(startTime24, durationHours, anchorDate);
            if (!message) return true;
            if (typeof deps.uiAlert === 'function') {
                await deps.uiAlert(message, 'Outside display hours', { icon: 'warning', html: true });
            }
            return false;
        }
    
        const stageModalApi = () => global.SessionEnrollmentStageModal;

        function getScheduleStageModalEl() {
            const fromApi = stageModalApi()?.getEl?.();
            if (fromApi) return fromApi;
            const visible = document.querySelector('#sessionEnrollmentStageModal.show');
            if (visible) return visible;
            const calendarModal = document.getElementById('sessionEnrollmentCalendarModal');
            return calendarModal?.querySelector('#sessionEnrollmentStageModal')
                || document.getElementById('sessionEnrollmentStageModal');
        }

        function hideScheduleBootstrapModalAsync(modalEl) {
            if (!modalEl || !modalEl.classList.contains('show')) return Promise.resolve();
            if (typeof deps.hideBootstrapModal !== 'function') return Promise.resolve();
            return new Promise((resolve) => {
                modalEl.addEventListener('hidden.bs.modal', () => resolve(), { once: true });
                deps.hideBootstrapModal(modalEl);
            });
        }

        function bindSessionEnrollmentCalendarStackRaise() {
            const el = document.getElementById('sessionEnrollmentCalendarModal');
            const stack = global.SchoolModalStack;
            if (!el) return;
            if (stack?.mountModalToBody) stack.mountModalToBody(el);
            if (el.dataset.scheduleCalendarStackBound === '1') return;
            el.dataset.scheduleCalendarStackBound = '1';
            el.addEventListener('hidden.bs.modal', () => {
                stack?.clearRaise?.(el);
            });
            el.addEventListener('shown.bs.modal', () => {
                stack?.raiseAboveOpenModals?.(el);
            });
        }
    
        function hideScheduleStageModal() {
            scheduleStageContext = null;
            stageModalApi()?.hide?.();
        }
    
        function showScheduleStageModal() {
            const modalEl = getScheduleStageModalEl();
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
        }
    
        function readScheduleStageSessionCount() {
            const modalEl = getScheduleStageModalEl();
            const display = modalEl?.querySelector('#sessionEnrollmentStageCountDisplay');
            const raw = display && 'value' in display ? display.value : display?.textContent;
            const value = Number(raw || 4);
            if (!Number.isFinite(value)) return 4;
            return Math.max(SCHEDULE_STAGE_COUNT_MIN, Math.min(SCHEDULE_STAGE_COUNT_MAX, Math.round(value)));
        }
    
        function syncScheduleStageCountDisplay(count) {
            const modalEl = getScheduleStageModalEl();
            const normalized = Math.max(SCHEDULE_STAGE_COUNT_MIN, Math.min(SCHEDULE_STAGE_COUNT_MAX, Math.round(Number(count) || 4)));
            const display = modalEl?.querySelector('#sessionEnrollmentStageCountDisplay');
            if (display) {
                if ('value' in display) display.value = String(normalized);
                else display.textContent = String(normalized);
            }
            modalEl?.querySelectorAll('[data-stage-count]').forEach((btn) => {
                const chip = Number(btn.getAttribute('data-stage-count'));
                btn.classList.toggle('active', chip === normalized);
            });
        }

        function readScheduleStageLimitMode() {
            const api = stageModalApi();
            if (typeof api?.readLimitMode === 'function') return api.readLimitMode();
            const modalEl = getScheduleStageModalEl();
            const through = modalEl?.querySelector('#sessionEnrollmentStageLimitModeThroughDate');
            const weeks = modalEl?.querySelector('#sessionEnrollmentStageLimitModeWeeks');
            if (through?.checked) return 'throughDate';
            if (weeks?.checked) return 'weeks';
            return 'count';
        }

        function isScheduleRangeLimitMode() {
            const mode = readScheduleStageLimitMode();
            return mode === 'throughDate' || mode === 'weeks';
        }

        function readScheduleStageStartDate() {
            const modalEl = getScheduleStageModalEl();
            const raw = String(modalEl?.querySelector('#sessionEnrollmentStageStartDate')?.value || '').trim();
            const fromInput = deps.scheduleCalendarCore?.normalizeDateOnly
                ? deps.scheduleCalendarCore.normalizeDateOnly(raw)
                : raw;
            if (fromInput) return fromInput;
            const fallback = String(scheduleStageContext?.date || '').trim();
            return deps.scheduleCalendarCore?.normalizeDateOnly
                ? deps.scheduleCalendarCore.normalizeDateOnly(fallback)
                : fallback;
        }

        function syncScheduleStageStartDateInput(value) {
            const modalEl = getScheduleStageModalEl();
            const startInput = modalEl?.querySelector('#sessionEnrollmentStageStartDate');
            if (!startInput) return;
            const normalized = deps.scheduleCalendarCore?.normalizeDateOnly
                ? deps.scheduleCalendarCore.normalizeDateOnly(value || scheduleStageContext?.date || '')
                : String(value || scheduleStageContext?.date || '').trim();
            if (normalized) startInput.value = normalized;
            if (scheduleStageContext && normalized) scheduleStageContext.date = normalized;
            syncScheduleThroughDateStartMin();
        }

        function normalizeScheduleStageStartTime24(value) {
            const raw = String(value || '').trim();
            if (!raw) return '';
            const match = raw.match(/^(\d{1,2}):(\d{2})/);
            if (!match) return raw.slice(0, 5);
            return `${String(match[1]).padStart(2, '0')}:${match[2]}`;
        }

        function readScheduleStageStartTime() {
            const modalEl = getScheduleStageModalEl();
            const fromInput = normalizeScheduleStageStartTime24(modalEl?.querySelector('#sessionEnrollmentStageStartTime')?.value);
            if (fromInput) return fromInput;
            return normalizeScheduleStageStartTime24(scheduleStageContext?.startTime24 || '09:00') || '09:00';
        }

        function handleScheduleStageStartTimeInputChange() {
            const startTime = readScheduleStageStartTime();
            if (scheduleStageContext && startTime) {
                scheduleStageContext.startTime24 = startTime;
                scheduleStageContext.startTimeLabel = deps.scheduleCalendarCore?.formatClockTime
                    ? deps.scheduleCalendarCore.formatClockTime(startTime)
                    : startTime;
            }
            syncScheduleStageContextHeader();
            if (isScheduleRangeLimitMode()) {
                updateScheduleStageSessionPreview().catch(() => {});
            }
        }

        function syncScheduleStageContextHeader() {
            if (!scheduleStageContext) return;
            const modalEl = getScheduleStageModalEl();
            const contextEl = modalEl?.querySelector('#sessionEnrollmentStageContext');
            if (!contextEl || !deps.scheduleCalendarCore) return;
            const dateLabel = deps.scheduleCalendarCore.formatDayHeaderLong(readScheduleStageStartDate());
            const timeLabel = String(scheduleStageContext.startTimeLabel || scheduleStageContext.startTime24 || '').trim();
            const classLabel = String(scheduleStageClassContext?.classLabel || '').trim();
            contextEl.textContent = classLabel
                ? `${classLabel} · ${dateLabel} · Start ${timeLabel}`
                : `${dateLabel} · Start ${timeLabel}`;
        }

        function syncScheduleThroughDateStartMin() {
            const modalEl = getScheduleStageModalEl();
            const throughInput = modalEl?.querySelector('#sessionEnrollmentStageThroughDate');
            if (!throughInput) return;
            const anchorDate = readScheduleStageStartDate();
            if (!anchorDate) return;
            throughInput.min = anchorDate;
            const through = deps.scheduleCalendarCore?.normalizeDateOnly
                ? deps.scheduleCalendarCore.normalizeDateOnly(String(throughInput.value || '').trim())
                : String(throughInput.value || '').trim();
            if (through && through < anchorDate) {
                const coerced = deps.scheduleCalendarCore?.coerceThroughDateRelativeToAnchor
                    ? deps.scheduleCalendarCore.coerceThroughDateRelativeToAnchor(anchorDate, through)
                    : '';
                if (coerced && coerced >= anchorDate) throughInput.value = coerced;
                else throughInput.value = '';
            }
        }

        function handleScheduleStageStartDateInputChange() {
            const startDate = readScheduleStageStartDate();
            if (scheduleStageContext && startDate) scheduleStageContext.date = startDate;
            syncScheduleStageContextHeader();
            syncScheduleThroughDateStartMin();
            if (isScheduleRangeLimitMode()) {
                updateScheduleStageSessionPreview().catch(() => {});
            }
        }

        function estimateDefaultScheduleStageThroughDate(anchorDate, count = 4) {
            const anchor = deps.scheduleCalendarCore?.normalizeDateOnly
                ? deps.scheduleCalendarCore.normalizeDateOnly(anchorDate)
                : String(anchorDate || '').trim();
            if (!anchor || !deps.scheduleCalendarCore?.addDaysIso) return '';
            const weeksSpan = Math.max(2, Math.ceil(Number(count) || 4) / 2) + 1;
            return deps.scheduleCalendarCore.addDaysIso(anchor, weeksSpan * 7 + 14);
        }

        function syncScheduleStageLimitModeUi(limitMode) {
            const api = stageModalApi();
            if (typeof api?.syncLimitModeUi === 'function') {
                api.syncLimitModeUi(limitMode);
                return;
            }
        }

        function setScheduleStageLimitMode(limitMode) {
            syncScheduleStageLimitModeUi(limitMode);
            updateScheduleStageSessionPreview().catch(() => {});
        }

        function applyScheduleStageEnrollmentCapPrefill(prefill = {}) {
            const capMode = String(prefill.enrollmentCapMode || '').trim();
            if (!capMode) return;
            const modalEl = getScheduleStageModalEl();
            if (!modalEl) return;
            const startDate = String(prefill.startDate || '').trim();
            if (startDate) syncScheduleStageStartDateInput(startDate);
            const endDate = String(prefill.endDate || prefill.throughDate || '').trim();
            const sessionCount = Number.parseInt(String(prefill.targetSessionCount ?? prefill.sessionCount ?? ''), 10);
            const targetHours = Number.parseFloat(String(prefill.targetHours ?? ''));
            const durationHours = Number(prefill.durationHours);

            if (capMode === 'session_cap' && Number.isFinite(sessionCount) && sessionCount > 0) {
                setScheduleStageLimitMode('count');
                syncScheduleStageCountDisplay(sessionCount);
            } else if (capMode === 'date_window' && endDate) {
                setScheduleStageLimitMode('throughDate');
                const throughInput = modalEl.querySelector('#sessionEnrollmentStageThroughDate');
                if (throughInput) throughInput.value = endDate;
                syncScheduleThroughDateStartMin();
            } else if (capMode === 'hour_cap') {
                if (endDate) {
                    setScheduleStageLimitMode('throughDate');
                    const throughInput = modalEl.querySelector('#sessionEnrollmentStageThroughDate');
                    if (throughInput) throughInput.value = endDate;
                    syncScheduleThroughDateStartMin();
                } else if (Number.isFinite(targetHours) && targetHours > 0) {
                    const chip = Number.isFinite(durationHours) && durationHours > 0
                        ? durationHours
                        : nearestScheduleStageDurationChip(scheduleStageContext?.durationHours || 1);
                    const estCount = Math.max(1, Math.ceil(targetHours / chip));
                    setScheduleStageLimitMode('count');
                    syncScheduleStageCountDisplay(estCount);
                }
            }

            if (Number.isFinite(durationHours) && durationHours > 0) {
                const durationChip = nearestScheduleStageDurationChip(durationHours);
                modalEl.querySelectorAll('[data-stage-duration]').forEach((btn) => {
                    const hours = Number(btn.getAttribute('data-stage-duration'));
                    btn.classList.toggle('active', hours === durationChip);
                });
            }
            if (isScheduleRangeLimitMode()) {
                updateScheduleStageSessionPreview().catch(() => {});
            }
        }

        let scheduleStagePreviewToken = 0;

        function resolveScheduleStageClassLifecycle(classId = '') {
            const cid = String(classId || scheduleStageClassContext?.classId || '').trim();
            const fromContext = scheduleStageClassContext?.lifecycle;
            if (fromContext && typeof fromContext === 'object') return fromContext;
            const person = deps.activeSchedulePerson();
            const events = typeof deps.getScheduleEventsForPerson === 'function'
                ? deps.getScheduleEventsForPerson(person?.id || '')
                : [];
            const match = (Array.isArray(events) ? events : []).find((ev) => {
                return String(ev?.classId || '').trim() === cid && ev?.classLifecycle;
            });
            return match?.classLifecycle || {};
        }

        function formatScheduleThroughDatePreviewMessage(sessionCount, sessions, throughDate) {
            const count = Math.max(0, Number(sessionCount) || 0);
            if (!count) return 'No sessions in this date range with current settings.';
            const list = Array.isArray(sessions) ? sessions : [];
            const lastDate = list.length
                ? String(list[list.length - 1]?.date || '').trim()
                : '';
            const through = String(throughDate || '').trim();
            let message = count === 1 ? '1 session will be staged.' : `${String(count)} sessions will be staged.`;
            if (lastDate && deps.scheduleCalendarCore?.formatDayHeaderLong) {
                message += ` Last: ${deps.scheduleCalendarCore.formatDayHeaderLong(lastDate)}.`;
            }
            if (through && lastDate && lastDate < through) {
                const lifecycle = resolveScheduleStageClassLifecycle();
                const cycleEnd = deps.scheduleCalendarCore?.normalizeDateOnly
                    ? deps.scheduleCalendarCore.normalizeDateOnly(
                        lifecycle.cycleEndDate || scheduleStageClassContext?.cycleEndDate || ''
                    )
                    : String(lifecycle.cycleEndDate || scheduleStageClassContext?.cycleEndDate || '').trim();
                if (!(cycleEnd && lastDate <= cycleEnd && through > cycleEnd)) {
                    message += ' Some dates could not be filled (teacher schedule conflicts, holidays, or limits).';
                } else {
                    message += ` Class cycle ends ${cycleEnd}; Master Schedule will not change cycle dates when sessions are saved.`;
                }
            } else if (through && lastDate && through > lastDate) {
                const lifecycle = resolveScheduleStageClassLifecycle();
                const cycleEnd = deps.scheduleCalendarCore?.normalizeDateOnly
                    ? deps.scheduleCalendarCore.normalizeDateOnly(
                        lifecycle.cycleEndDate || scheduleStageClassContext?.cycleEndDate || ''
                    )
                    : String(lifecycle.cycleEndDate || scheduleStageClassContext?.cycleEndDate || '').trim();
                if (cycleEnd && through > cycleEnd) {
                    message += ` Class cycle ends ${cycleEnd}; Master Schedule will not change cycle dates when sessions are saved.`;
                }
            }
            return message;
        }

        function setScheduleThroughDatePreviewMessage(message, visible) {
            const modalEl = getScheduleStageModalEl();
            const previewEl = modalEl?.querySelector('#sessionEnrollmentStageThroughDatePreview');
            if (!previewEl) return;
            const text = String(message || '').trim();
            if (!visible || !text) {
                previewEl.classList.add('d-none');
                previewEl.textContent = '';
                return;
            }
            previewEl.textContent = text;
            previewEl.classList.remove('d-none');
        }

        function setScheduleWeeksPreviewMessage(message, visible) {
            const modalEl = getScheduleStageModalEl();
            const previewEl = modalEl?.querySelector('#sessionEnrollmentStageWeeksPreview');
            if (!previewEl) return;
            const text = String(message || '').trim();
            if (!visible || !text) {
                previewEl.classList.add('d-none');
                previewEl.textContent = '';
                return;
            }
            previewEl.textContent = text;
            previewEl.classList.remove('d-none');
        }

        function bindScheduleThroughDatePreviewDelegation() {
            if (scheduleThroughDatePreviewDelegated) return;
            scheduleThroughDatePreviewDelegated = true;
            const onStageDateInput = (event) => {
                const target = event.target;
                if (!target) return;
                const fieldId = String(target.id || '').trim();
                if (fieldId !== 'sessionEnrollmentStageThroughDate'
                    && fieldId !== 'sessionEnrollmentStageWeeksDisplay'
                    && fieldId !== 'sessionEnrollmentStageStartDate'
                    && fieldId !== 'sessionEnrollmentStageStartTime') return;
                const modal = target.closest('#sessionEnrollmentStageModal');
                if (!modal || modal.classList.contains('d-none')) return;
                if (fieldId === 'sessionEnrollmentStageStartDate') {
                    handleScheduleStageStartDateInputChange();
                    return;
                }
                if (fieldId === 'sessionEnrollmentStageStartTime') {
                    handleScheduleStageStartTimeInputChange();
                    return;
                }
                updateScheduleStageSessionPreview().catch(() => {});
            };
            document.addEventListener('change', onStageDateInput);
            document.addEventListener('input', onStageDateInput);
        }

        async function updateScheduleStageSessionPreview() {
            const modalEl = getScheduleStageModalEl();
            if (!modalEl || !scheduleStageContext) {
                setScheduleThroughDatePreviewMessage('', false);
                setScheduleWeeksPreviewMessage('', false);
                return;
            }
            const limitMode = readScheduleStageLimitMode();
            if (!isScheduleRangeLimitMode()) {
                setScheduleThroughDatePreviewMessage('', false);
                setScheduleWeeksPreviewMessage('', false);
                return;
            }
            const form = readScheduleStageFormValues();
            if (!form.weekdays.length) {
                const msg = 'Select at least one weekday.';
                if (limitMode === 'weeks') setScheduleWeeksPreviewMessage(msg, true);
                else setScheduleThroughDatePreviewMessage(msg, true);
                return;
            }
            const startDate = form.startDate || readScheduleStageStartDate();
            let projectedEnd = '';
            if (limitMode === 'weeks') {
                projectedEnd = deps.scheduleCalendarCore?.resolveStageRangeEnd
                    ? deps.scheduleCalendarCore.resolveStageRangeEnd({
                        limitMode: 'weeks',
                        anchorDate: startDate,
                        weekCount: form.weekCount
                    })
                    : '';
                if (!projectedEnd) {
                    setScheduleWeeksPreviewMessage('Choose a start date to preview session count.', true);
                    setScheduleThroughDatePreviewMessage('', false);
                    return;
                }
                setScheduleThroughDatePreviewMessage('', false);
            } else {
                setScheduleWeeksPreviewMessage('', false);
                if (!form.throughDate) {
                    setScheduleThroughDatePreviewMessage('Choose a through date to preview session count.', true);
                    return;
                }
                projectedEnd = form.throughDate;
            }
            const token = ++scheduleStagePreviewToken;
            let blockedDates = [];
            if (form.skipHolidays) {
                if (!window.SessionEnrollmentCalendarModal) await deps.ensureSessionEnrollmentCalendarApi?.();
                if (!window.SessionEnrollmentCalendarModal?.collectHolidayDatesForRange) {
                    await deps.uiAlert?.('Holiday dates could not load. Retry before staging.', 'Schedule');
                    return;
                }
                blockedDates = await window.SessionEnrollmentCalendarModal.collectHolidayDatesForRange(
                    startDate,
                    projectedEnd
                );
            }
            if (token !== scheduleStagePreviewToken) return;
            const person = deps.activeSchedulePerson();
            const genOptions = {
                anchorDate: startDate,
                startTime: readScheduleStageStartTime(),
                durationHours: form.durationHours,
                weekdays: form.weekdays,
                limitMode,
                enrollmentStart: startDate,
                enrollmentEnd: projectedEnd,
                blockedDates,
                existingSessions: collectScheduleConflictSessionsForPerson(person?.id || ''),
                scheduleDefaults: {
                    teacherId: person?.id || '',
                    teacherName: person?.name || ''
                }
            };
            if (limitMode === 'weeks') genOptions.weekCount = form.weekCount;
            const result = deps.scheduleCalendarCore?.generateRotatingWeekdaySessions
                ? deps.scheduleCalendarCore.generateRotatingWeekdaySessions(genOptions)
                : { sessions: [] };
            if (token !== scheduleStagePreviewToken) return;
            const previewMessage = formatScheduleThroughDatePreviewMessage(
                result.sessions?.length || 0,
                result.sessions,
                projectedEnd
            );
            if (limitMode === 'weeks') {
                setScheduleWeeksPreviewMessage(previewMessage, true);
            } else {
                setScheduleThroughDatePreviewMessage(previewMessage, true);
            }
        }

        function isScheduleReviewAllClassesId(classId) {
            return String(classId || '').trim() === SCHEDULE_REVIEW_ALL_CLASSES_ID;
        }

        function renderScheduleClassPickerAllClassesItem() {
            return `<button type="button" class="schedule-class-picker-item schedule-class-picker-item--all" role="option"
              data-class-id="${SCHEDULE_REVIEW_ALL_CLASSES_ID}"
              data-class-title="All classes"
              data-search="all classes">
              <span class="schedule-class-picker-item-icon" aria-hidden="true"><i class="bi bi-collection"></i></span>
              <span class="schedule-class-picker-item-main">
                <span class="schedule-class-picker-item-title d-block">All classes</span>
                <span class="schedule-class-picker-item-meta d-block">Saved sessions from every class in the loaded range</span>
              </span>
              <i class="bi bi-chevron-right schedule-class-picker-item-chevron" aria-hidden="true"></i>
            </button>`;
        }

        function toPickerPublicId(value) {
            if (value === null || value === undefined) return '';
            if (typeof value === 'object') {
                if (value.id != null) return toPickerPublicId(value.id);
                if (value._id != null) return toPickerPublicId(value._id);
            }
            return String(value).trim();
        }

        function pickerIdsEqual(left, right) {
            const a = toPickerPublicId(left);
            const b = toPickerPublicId(right);
            return Boolean(a && b && a === b);
        }

        function classPickerItemHasRequiredProgram(item, requiredProgramId, requiredTermId) {
            const programId = toPickerPublicId(requiredProgramId);
            if (!programId) return true;
            const terms = Array.isArray(item?.allowedProgramTerms) ? item.allowedProgramTerms : [];
            const ids = Array.isArray(item?.allowedProgramIds) ? item.allowedProgramIds : [];
            if (!terms.length && !ids.length) return false;

            let result = false;
            if (terms.length) {
                const matches = terms.filter((row) => pickerIdsEqual(row?.programId, programId));
                if (matches.length) {
                    const termId = toPickerPublicId(requiredTermId);
                    if (!termId) {
                        result = true;
                    } else {
                        const requiringTerm = matches.filter((row) => toPickerPublicId(row?.termId));
                        if (!requiringTerm.length) {
                            result = true;
                        } else {
                            result = requiringTerm.some((row) => pickerIdsEqual(row?.termId, termId))
                                || matches.some((row) => !toPickerPublicId(row?.termId));
                        }
                    }
                }
            } else {
                result = ids.some((id) => pickerIdsEqual(id, programId));
            }
            return result;
        }

        function scheduleClassPickerRenderOptionsFromFlow(options = {}) {
            const requiredProgramId = String(options.requiredProgramId || '').trim();
            const requiredTermId = String(options.requiredTermId || '').trim();
            if (!requiredProgramId) return {};
            return { requiredProgramId, requiredTermId };
        }

        function compareScheduleClassPickerByTitle(a, b) {
            const compareFn = global.ScheduleClassPickerTitleDisplay?.compareScheduleClassPickerItems;
            if (typeof compareFn === 'function') return compareFn(a, b);
            return String(a?.title || a?.id || '').localeCompare(String(b?.title || b?.id || ''), undefined, { sensitivity: 'base' });
        }

        function sortScheduleClassPickerItemsForDisplay(items, pickerRenderOptions = {}) {
            const required = String(pickerRenderOptions.requiredProgramId || '').trim();
            const list = Array.isArray(items) ? items.slice() : [];
            if (!required) {
                list.sort(compareScheduleClassPickerByTitle);
                return list;
            }
            const requiredTermId = String(pickerRenderOptions.requiredTermId || '').trim();
            return list.sort((a, b) => {
                const aOk = classPickerItemHasRequiredProgram(a, required, requiredTermId);
                const bOk = classPickerItemHasRequiredProgram(b, required, requiredTermId);
                if (aOk !== bOk) return aOk ? -1 : 1;
                return compareScheduleClassPickerByTitle(a, b);
            });
        }

        function buildClassPickerPresentation(item, pickerRenderOptions = {}) {
            const requiredProgramId = String(pickerRenderOptions.requiredProgramId || '').trim();
            const requiredTermId = String(pickerRenderOptions.requiredTermId || '').trim();
            const selectable = classPickerItemHasRequiredProgram(item, requiredProgramId, requiredTermId);
            const titleApi = global.ScheduleClassPickerTitleDisplay;
            if (titleApi && typeof titleApi.buildClassPickerItemView === 'function') {
                return {
                    selectable,
                    view: titleApi.buildClassPickerItemView(item, {
                        escapeHtml: deps.escapeHtml,
                        warnProgramMismatch: !selectable && Boolean(requiredProgramId)
                    })
                };
            }
            const rawTitle = String(item.title || item.id || '').trim();
            return {
                selectable,
                view: {
                    rawTitle,
                    displayTitle: rawTitle,
                    badgesHtml: '',
                    searchText: [item.title, item.code, item.id, item.programName, item.termLabel, item.departmentName]
                        .map((value) => String(value || '').trim())
                        .filter(Boolean)
                        .join(' ')
                        .toLowerCase()
                }
            };
        }

        function renderScheduleClassPickerItem(item, pickerRenderOptions = {}) {
            const { selectable, view } = buildClassPickerPresentation(item, pickerRenderOptions);
            const titleAttr = deps.escapeHtml(view.rawTitle || item.title || item.id);
            const displayTitle = deps.escapeHtml(view.displayTitle || view.rawTitle || item.id);
            const program = String(item.programName || '').trim();
            const term = String(item.termLabel || '').trim();
            const dept = String(item.departmentName || '').trim();
            const metaBits = [program, term, dept].filter(Boolean);
            const metaLine = metaBits.join(' · ');
            const disabledClass = selectable ? '' : ' schedule-class-picker-item--disabled';
            const disabledAttrs = selectable ? '' : ' disabled aria-disabled="true" data-selectable="0"';
            return `<button type="button" class="schedule-class-picker-item${disabledClass}" role="option"
              data-class-id="${deps.escapeHtml(item.id)}"
              data-class-title="${titleAttr}"
              data-selectable="${selectable ? '1' : '0'}"
              data-search="${deps.escapeHtml(view.searchText)}"${disabledAttrs}>
              <span class="schedule-class-picker-item-icon" aria-hidden="true"><i class="bi bi-easel-fill"></i></span>
              <span class="schedule-class-picker-item-main">
                <span class="schedule-class-picker-item-title d-block">${displayTitle}</span>
                ${metaLine ? `<span class="schedule-class-picker-item-meta d-block">${deps.escapeHtml(metaLine)}</span>` : ''}
                ${view.badgesHtml ? `<div class="schedule-class-picker-item-foot">${view.badgesHtml}</div>` : ''}
              </span>
              <i class="bi bi-chevron-right schedule-class-picker-item-chevron" aria-hidden="true"></i>
            </button>`;
        }
    
        async function refreshScheduleStageClassMetadata() {
            const classId = String(scheduleStageClassContext?.classId || '').trim();
            if (!classId) return;
            const person = deps.activeSchedulePerson();
            if (!person?.id) return;
            try {
                const items = await fetchInstructorClassesForPerson(person.id);
                scheduleStageClassPickerItems = items;
                const match = items.find((row) => String(row?.id || '').trim() === classId);
                if (!match || !scheduleStageClassContext) return;
                const pickerTitle = String(match.title || match.className || '').trim();
                if (pickerTitle && pickerTitle !== classId) {
                    scheduleStageClassContext.classLabel = pickerTitle;
                } else if (typeof deps.resolveScheduleClassDisplayLabel === 'function') {
                    const resolved = String(deps.resolveScheduleClassDisplayLabel(classId, person.id) || '').trim();
                    if (resolved && resolved !== classId) scheduleStageClassContext.classLabel = resolved;
                }
                scheduleStageClassContext.lifecycle = match.lifecycle || {};
                scheduleStageClassContext.cycleEndDate = String(match.cycleEndDate || match.lifecycle?.cycleEndDate || '').trim();
                scheduleStageClassContext.cycleStartDate = String(match.cycleStartDate || match.lifecycle?.cycleStartDate || '').trim();
                scheduleStageClassContext.registrationMode = String(match.registrationMode || match.lifecycle?.registrationMode || '').trim();
                syncScheduleStageContextHeader();
            } catch (_) {
                // keep existing class context
            }
        }

        async function fetchInstructorClassesForPerson(personId) {
            const url = `/school/schedules/api/instructor-classes?personId=${encodeURIComponent(personId)}`;
            const res = await fetch(url, { headers: { Accept: 'application/json', 'X-AJAX-Request': 'true' } });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || data.status !== 'success') {
                throw new Error(data.message || 'Unable to load instructor classes.');
            }
            return Array.isArray(data.items) ? data.items : [];
        }
    
        function scheduleClassPickerUsesEnrollFlowStaticBackdrop() {
            return typeof scheduleClassPickerPickHandler === 'function';
        }

        function hideScheduleClassPickerModal() {
            const el = document.getElementById('scheduleClassPickerModal');
            if (!el || !window.bootstrap?.Modal) return;
            const instance = window.bootstrap.Modal.getInstance(el) || scheduleClassPickerModalInstance;
            instance?.hide();
        }

        function getScheduleClassPickerModal() {
            const el = document.getElementById('scheduleClassPickerModal');
            if (!el || !window.bootstrap?.Modal) return null;
            const useStatic = scheduleClassPickerUsesEnrollFlowStaticBackdrop();
            const wantBackdrop = useStatic ? 'static' : 'true';
            const currentBackdrop = String(el.getAttribute('data-bs-backdrop') || 'true');
            const isOpen = el.classList.contains('show');
            if (scheduleClassPickerModalInstance && currentBackdrop !== wantBackdrop && !isOpen) {
                scheduleClassPickerModalInstance.dispose();
                scheduleClassPickerModalInstance = null;
            }
            el.setAttribute('data-bs-backdrop', wantBackdrop);
            el.setAttribute('data-bs-keyboard', useStatic ? 'false' : 'true');
            if (!scheduleClassPickerModalInstance) {
                const modalOptions = useStatic
                    ? { backdrop: 'static', keyboard: false }
                    : { backdrop: true, keyboard: true };
                scheduleClassPickerModalInstance = window.bootstrap.Modal.getOrCreateInstance(el, modalOptions);
            }
            return scheduleClassPickerModalInstance;
        }

        function showScheduleClassPickerModal() {
            const el = document.getElementById('scheduleClassPickerModal');
            const instance = getScheduleClassPickerModal();
            if (!el || !instance) return;
            const stack = global.SchoolModalStack;
            if (stack?.mountModalToBody) stack.mountModalToBody(el);
            if (!el.dataset.schoolModalStackPickerBound) {
                el.dataset.schoolModalStackPickerBound = '1';
                el.addEventListener('hidden.bs.modal', () => {
                    if (typeof stack?.clearRaise === 'function') stack.clearRaise(el);
                    scheduleClassPickerModalInstance = null;
                });
            }
            el.addEventListener('shown.bs.modal', () => {
                stack?.raiseAboveOpenModals?.(el);
            }, { once: true });
            instance.show();
        }
    
        function bindScheduleClassPickerList() {
            const listEl = document.getElementById('scheduleClassPickerList');
            const searchEl = document.getElementById('scheduleClassPickerSearch');
            if (!listEl || listEl.dataset.bound === '1') return;
            listEl.dataset.bound = '1';
            listEl.addEventListener('click', (event) => {
                const item = event.target.closest('.schedule-class-picker-item');
                if (!item) return;
                if (item.getAttribute('data-selectable') === '0' || item.disabled) {
                    if (typeof deps.uiAlert === 'function') {
                        deps.uiAlert(
                            'This class does not include the program from your availability check. Pick a highlighted class or create a new class with that program.',
                            'Enroll students',
                            { icon: 'info' }
                        );
                    }
                    return;
                }
                const classId = String(item.getAttribute('data-class-id') || '').trim();
                const picked = scheduleStageClassPickerItems.find((row) => String(row?.id || '').trim() === classId);
                const classLabel = String(item.getAttribute('data-class-title') || picked?.title || '').trim();
                scheduleStageClassContext = {
                    id: classId,
                    classId,
                    title: classLabel,
                    classLabel,
                    lifecycle: picked?.lifecycle || {},
                    cycleEndDate: String(picked?.cycleEndDate || picked?.lifecycle?.cycleEndDate || '').trim(),
                    cycleStartDate: String(picked?.cycleStartDate || picked?.lifecycle?.cycleStartDate || '').trim(),
                    registrationMode: String(picked?.registrationMode || picked?.lifecycle?.registrationMode || '').trim(),
                    allowedProgramIds: Array.isArray(picked?.allowedProgramIds) ? picked.allowedProgramIds : [],
                    allowedProgramLabels: Array.isArray(picked?.allowedProgramLabels) ? picked.allowedProgramLabels : [],
                    programName: String(picked?.programName || '').trim()
                };
                if (typeof scheduleClassPickerPickHandler === 'function') {
                    const handler = scheduleClassPickerPickHandler;
                    hideScheduleClassPickerModal();
                    scheduleClassPickerPickHandler = null;
                    try { handler(); } catch (err) { console.error(err); }
                    return;
                }
                hideScheduleClassPickerModal();
                openScheduleStageModal(scheduleStageContext);
            });
            searchEl?.addEventListener('input', () => {
                const q = String(searchEl.value || '').trim().toLowerCase();
                listEl.querySelectorAll('.schedule-class-picker-item').forEach((item) => {
                    const hay = String(item.getAttribute('data-search') || item.textContent || '').trim().toLowerCase();
                    item.classList.toggle('d-none', Boolean(q) && !hay.includes(q));
                });
            });
            document.getElementById('btn_scheduleClassPickerCreateClass')?.addEventListener('click', () => {
                void handleScheduleClassPickerCreateClass();
            });
        }
    
        function resolveScheduleStageClassFromActiveFilter() {
            const filterId = String(deps.scheduleState.activeClassFilterId || '').trim();
            if (!filterId) return null;
            const match = (deps.scheduleState.activeClasses || []).find((row) => String(row?.id || '').trim() === filterId);
            if (!match) return null;
            return {
                classId: filterId,
                classLabel: String(match.title || match.id || filterId).trim(),
                lifecycle: match.lifecycle || {},
                cycleEndDate: String(match.cycleEndDate || match.lifecycle?.cycleEndDate || '').trim(),
                cycleStartDate: String(match.cycleStartDate || match.lifecycle?.cycleStartDate || '').trim(),
                registrationMode: String(match.registrationMode || match.lifecycle?.registrationMode || '').trim()
            };
        }
    
        async function loadScheduleClassPickerItemsForPerson(personId, options = {}) {
            const pid = String(personId || '').trim();
            if (!pid) return [];
            let items = await fetchInstructorClassesForPerson(pid);
            if (options.rollingOnly === true) {
                items = items.filter((item) => String(item?.registrationMode || '').trim().toLowerCase() === 'rolling');
            }
            if (options.oneOnOneOnly === true) {
                items = items.filter((item) => Number(item?.maxCapacity) === 1);
            }
            const excludeClassIds = new Set(
                (Array.isArray(options.excludeClassIds) ? options.excludeClassIds : [])
                    .map((id) => String(id || '').trim())
                    .filter(Boolean)
            );
            if (excludeClassIds.size) {
                items = items.filter((item) => !excludeClassIds.has(String(item?.id || '').trim()));
            }
            if (options.onlyShowProgramCompatible === true) {
                const requiredProgramId = String(options.requiredProgramId || '').trim();
                const requiredTermId = String(options.requiredTermId || '').trim();
                if (requiredProgramId) {
                    items = items.filter((item) => classPickerItemHasRequiredProgram(item, requiredProgramId, requiredTermId));
                } else {
                    items = items.filter((item) => {
                        const ids = Array.isArray(item?.allowedProgramIds) ? item.allowedProgramIds : [];
                        return !ids.length;
                    });
                }
            }
            return items;
        }

        async function openScheduleClassPickerForCallback(options = {}) {
            const flowLabel = String(options.flowLabel || 'Enroll Students').trim() || 'Enroll Students';
            const overridePersonId = String(options.instructorPersonId || '').trim();
            const overridePersonName = String(options.instructorDisplayName || '').trim();
            const person = overridePersonId
                ? { id: overridePersonId, name: overridePersonName || overridePersonId }
                : deps.activeSchedulePerson();
            if (!person?.id) {
                if (typeof deps.uiAlert === 'function') {
                    deps.uiAlert('Load a teacher schedule before continuing.', flowLabel, { icon: 'info' });
                }
                return;
            }
            const requireLoaded = options.requireLoadedSchedule !== false && !overridePersonId;
            if (requireLoaded && !deps.scheduleState.loadedPersonIds.has(person.id)) {
                if (typeof deps.uiAlert === 'function') {
                    deps.uiAlert('Load the schedule first, then try again.', flowLabel, { icon: 'info' });
                }
                return;
            }
            const onClassPicked = typeof options.onClassPicked === 'function' ? options.onClassPicked : null;
            if (!onClassPicked) return;
            scheduleClassPickerFlowOptions = options;
            scheduleClassPickerPickHandler = () => {
                const picked = scheduleStageClassContext
                    ? { ...scheduleStageClassContext }
                    : null;
                if (picked) onClassPicked(picked);
            };
            bindScheduleClassPickerList();
            const createBtn = document.getElementById('btn_scheduleClassPickerCreateClass');
            const showCreateClass = options.allowCreateClass === true;
            if (createBtn) createBtn.classList.toggle('d-none', !showCreateClass);
            const listEl = document.getElementById('scheduleClassPickerList');
            const emptyEl = document.getElementById('scheduleClassPickerEmpty');
            const searchEl = document.getElementById('scheduleClassPickerSearch');
            const subtitleEl = document.getElementById('scheduleClassPickerSubtitle');
            const titleEl = document.getElementById('scheduleClassPickerModalTitle');
            if (!listEl) return;
            if (titleEl) {
                titleEl.textContent = String(options.title || '').trim() || 'Choose class';
            }
            listEl.innerHTML = '<div class="schedule-class-picker-loading text-center text-muted"><div class="spinner-border spinner-border-sm text-primary mb-2" role="status" aria-hidden="true"></div><div class="small">Loading classes...</div></div>';
            if (emptyEl) emptyEl.classList.add('d-none');
            if (searchEl) searchEl.value = '';
            const teacherName = String(person.name || person.id || '').trim();
            const requiredProgramId = String(options.requiredProgramId || '').trim();
            if (subtitleEl) {
                subtitleEl.textContent = String(options.subtitle || '').trim()
                    || (requiredProgramId
                        ? `Classes where ${teacherName || 'this teacher'} is an instructor. Only classes that include the availability program can be selected.`
                        : (teacherName
                            ? `Active classes where ${teacherName} is an instructor.`
                            : 'Choose a class to enroll students.'));
            }
            try {
                const loadedItems = await loadScheduleClassPickerItemsForPerson(person.id, options);
                const items = sortScheduleClassPickerItemsForDisplay(
                    loadedItems,
                    scheduleClassPickerRenderOptionsFromFlow(options)
                );
                const pickerRenderOptions = scheduleClassPickerRenderOptionsFromFlow(options);
                scheduleStageClassPickerItems = items;
                const emptyDetailEl = document.getElementById('scheduleClassPickerEmptyDetail');
                if (emptyDetailEl) {
                    emptyDetailEl.textContent = requiredProgramId && showCreateClass
                        ? 'No classes include this program. Create a new class to continue.'
                        : 'This teacher has no active instructor classes in the current organization.';
                }
                if (!items.length) {
                    listEl.innerHTML = '';
                    if (emptyEl) emptyEl.classList.remove('d-none');
                } else {
                    if (emptyEl) emptyEl.classList.add('d-none');
                    listEl.innerHTML = items.map((item) => renderScheduleClassPickerItem(item, pickerRenderOptions)).join('');
                }
                showScheduleClassPickerModal();
            } catch (err) {
                scheduleClassPickerPickHandler = null;
                scheduleClassPickerFlowOptions = null;
                if (listEl) {
                    listEl.innerHTML = '';
                    if (emptyEl) emptyEl.classList.remove('d-none');
                }
                if (typeof deps.uiAlert === 'function') {
                    deps.uiAlert(err.message || 'Unable to load classes.', flowLabel, { icon: 'error' });
                }
            }
        }

        async function handleScheduleClassPickerCreateClass() {
            const opts = scheduleClassPickerFlowOptions || {};
            const flowLabel = String(opts.flowLabel || 'Enroll Students').trim() || 'Enroll Students';
            const overridePersonId = String(opts.instructorPersonId || '').trim();
            const person = overridePersonId
                ? { id: overridePersonId, name: String(opts.instructorDisplayName || '').trim() || overridePersonId }
                : deps.activeSchedulePerson();
            const teacherPersonId = String(person?.id || '').trim();
            if (!teacherPersonId) {
                if (typeof deps.uiAlert === 'function') {
                    deps.uiAlert('A teacher is required to create a class.', flowLabel, { icon: 'info' });
                }
                return;
            }
            const modalApi = global.ClassCreateFromTemplateModal;
            if (!classCreateFromTemplateIsReady() || !modalApi || typeof modalApi.open !== 'function') {
                if (typeof deps.uiAlert === 'function') {
                    deps.uiAlert(createClassFromTemplateUnavailableMessage(), flowLabel, { icon: 'warning' });
                }
                return;
            }
            hideScheduleClassPickerModal();
            const requiredProgramId = String(opts.requiredProgramId || '').trim();
            const requiredProgramLabel = String(opts.requiredProgramLabel || '').trim();
            const createdId = await new Promise((resolve) => {
                void modalApi.open({
                    teacherPersonId,
                    redirectOnSuccess: false,
                    pickProgramFirst: !requiredProgramId,
                    programId: requiredProgramId || undefined,
                    programLabel: requiredProgramLabel || undefined,
                    onSuccess: async (result) => {
                        resolve(String(result?.classId || result?.id || '').trim() || null);
                    }
                });
            });
            if (!createdId) return;
            const picked = {
                classId: createdId,
                classLabel: createdId,
                title: createdId,
                lifecycle: {},
                cycleEndDate: '',
                cycleStartDate: '',
                registrationMode: 'rolling'
            };
            scheduleStageClassContext = {
                classId: createdId,
                classLabel: createdId,
                lifecycle: {},
                cycleEndDate: '',
                cycleStartDate: '',
                registrationMode: 'rolling'
            };
            const onClassPicked = typeof opts.onClassPicked === 'function' ? opts.onClassPicked : null;
            if (onClassPicked) {
                scheduleClassPickerFlowOptions = null;
                scheduleClassPickerPickHandler = null;
                onClassPicked(picked);
                return;
            }
            const listEl = document.getElementById('scheduleClassPickerList');
            const emptyEl = document.getElementById('scheduleClassPickerEmpty');
            try {
                const items = sortScheduleClassPickerItemsForDisplay(
                    await loadScheduleClassPickerItemsForPerson(teacherPersonId, opts),
                    scheduleClassPickerRenderOptionsFromFlow(opts)
                );
                scheduleStageClassPickerItems = items;
                const pickerRenderOptions = scheduleClassPickerRenderOptionsFromFlow(opts);
                if (listEl) {
                    if (!items.length) {
                        listEl.innerHTML = '';
                        emptyEl?.classList.remove('d-none');
                    } else {
                        emptyEl?.classList.add('d-none');
                        listEl.innerHTML = items.map((item) => renderScheduleClassPickerItem(item, pickerRenderOptions)).join('');
                    }
                }
                showScheduleClassPickerModal();
            } catch (err) {
                if (typeof deps.uiAlert === 'function') {
                    deps.uiAlert(err.message || 'Unable to refresh classes.', flowLabel, { icon: 'error' });
                }
            }
        }

        function openScheduleStageModalForClass(classMeta, contextOverrides = {}) {
            const classId = String(classMeta?.classId || '').trim();
            if (!classId) return;
            scheduleStageClassContext = {
                classId,
                classLabel: String(classMeta?.classLabel || classMeta?.title || classId).trim(),
                lifecycle: classMeta?.lifecycle || {},
                cycleEndDate: String(classMeta?.cycleEndDate || classMeta?.lifecycle?.cycleEndDate || '').trim(),
                cycleStartDate: String(classMeta?.cycleStartDate || classMeta?.lifecycle?.cycleStartDate || '').trim(),
                registrationMode: String(classMeta?.registrationMode || classMeta?.lifecycle?.registrationMode || '').trim()
            };
            const person = deps.activeSchedulePerson();
            const range = typeof deps.getScheduleRange === 'function' ? deps.getScheduleRange() : {};
            const anchorDate = String(contextOverrides.date || range.startDate || '').trim()
                || String(new Date().toISOString().slice(0, 10));
            const stageContext = {
                date: anchorDate,
                startTime24: contextOverrides.startTime24 || '09:00',
                durationHours: contextOverrides.durationHours || 1,
                ...contextOverrides
            };
            if (contextOverrides.enrollmentCapPrefill && typeof contextOverrides.enrollmentCapPrefill === 'object') {
                stageContext.enrollmentCapPrefill = contextOverrides.enrollmentCapPrefill;
            }
            openScheduleStageModal(stageContext);
        }

        async function openScheduleClassPickerModal(dragContext) {
            const person = deps.activeSchedulePerson();
            if (!person?.id) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert('Load a teacher schedule before creating sessions.', 'Stage Sessions', { icon: 'info' });
                return;
            }
            if (!deps.scheduleState.loadedPersonIds.has(person.id)) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert('Load the schedule first, then create staged sessions.', 'Stage Sessions', { icon: 'info' });
                return;
            }
            scheduleStageContext = dragContext;
            const filteredClass = resolveScheduleStageClassFromActiveFilter();
            if (filteredClass) {
                scheduleStageClassContext = filteredClass;
                openScheduleStageModal(dragContext);
                return;
            }
            scheduleStageClassContext = null;
            bindScheduleClassPickerList();
            const listEl = document.getElementById('scheduleClassPickerList');
            const emptyEl = document.getElementById('scheduleClassPickerEmpty');
            const searchEl = document.getElementById('scheduleClassPickerSearch');
            const subtitleEl = document.getElementById('scheduleClassPickerSubtitle');
            if (!listEl) return;
            listEl.innerHTML = '<div class="schedule-class-picker-loading text-center text-muted"><div class="spinner-border spinner-border-sm text-primary mb-2" role="status" aria-hidden="true"></div><div class="small">Loading classes...</div></div>';
            if (emptyEl) emptyEl.classList.add('d-none');
            if (searchEl) searchEl.value = '';
            if (subtitleEl) {
                const teacherName = String(person.name || person.id || '').trim();
                subtitleEl.textContent = teacherName
                    ? `Active classes where ${teacherName} is an instructor.`
                    : 'Choose a class to stage sessions for.';
            }
            try {
                const items = sortScheduleClassPickerItemsForDisplay(
                    await fetchInstructorClassesForPerson(person.id),
                    {}
                );
                scheduleStageClassPickerItems = items;
                if (!items.length) {
                    listEl.innerHTML = '';
                    if (emptyEl) emptyEl.classList.remove('d-none');
                } else {
                    if (emptyEl) emptyEl.classList.add('d-none');
                    listEl.innerHTML = items.map((item) => renderScheduleClassPickerItem(item, {})).join('');
                }
                showScheduleClassPickerModal();
            } catch (err) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert(err.message || 'Unable to load classes.', 'Stage Sessions', { icon: 'error' });
            }
        }
    
        function readScheduleStageFormValues() {
            if (stageModalApi()?.readForm) return stageModalApi().readForm();
            return {
                durationHours: 1,
                weekdays: [],
                count: 4,
                skipHolidays: true,
                limitMode: 'count',
                weekCount: 4,
                throughDate: '',
                startDate: ''
            };
        }
    
        function mapStagedSessionsToScheduleEvents(sessions, classMeta = {}, attemptId = '') {
            const classId = String(classMeta.classId || '').trim();
            const className = String(classMeta.classLabel || classMeta.className || classId || 'Class').trim();
            const person = resolveStagingActivePerson();
            const role = deps.selectedScheduleRole() || 'teacher';
            const roleLabel = role === 'staff' ? 'Staff' : (role === 'student' ? 'Student' : 'Teacher');
            const resolvedAttemptId = String(attemptId || '').trim();
            return (Array.isArray(sessions) ? sessions : []).map((row, index) => {
                const sessionId = String(row?.sessionId || '').trim() || `DRAFT_${Date.now()}_${index + 1}`;
                const date = String(row?.date || '').trim();
                const start = String(row?.startTime || row?.start || '').trim();
                const end = String(row?.endTime || row?.end || '').trim();
                return {
                    id: sessionId,
                    sessionId,
                    eventType: 'class_session',
                    targetType: 'session',
                    personId: person?.id || '',
                    date,
                    start,
                    end,
                    classId,
                    className,
                    duration: Number(row?.durationHours || 0),
                    scheduledDuration: Number(row?.durationHours || 0),
                    status: 'scheduled',
                    roles: [roleLabel],
                    roleLabel,
                    role: roleLabel,
                    hasOverlap: false,
                    isDraft: true,
                    stagingAttemptId: String(row?.stagingAttemptId || resolvedAttemptId || '').trim(),
                    detailsUrl: '',
                    countsTowardHours: true,
                    blocksConflicts: true
                };
            });
        }
    
        function createStagingAttemptId() {
            return `STAGE_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        }
    
        function createDraftBatch({ attemptId, classId, classLabel, stageParams, sessionIds } = {}) {
            return {
                attemptId: String(attemptId || createStagingAttemptId()).trim(),
                classId: String(classId || '').trim(),
                classLabel: String(classLabel || classId || 'Class').trim(),
                createdAt: new Date().toISOString(),
                stageParams: (stageParams && typeof stageParams === 'object') ? { ...stageParams } : {},
                sessionIds: Array.isArray(sessionIds) ? sessionIds.map((id) => String(id || '').trim()).filter(Boolean) : []
            };
        }
    
        function getDraftBatchesForPerson(personId, classId = '') {
            const batches = Array.isArray(deps.scheduleState.draftBatchesByPersonId?.[personId])
                ? deps.scheduleState.draftBatchesByPersonId[personId]
                : [];
            const filterClassId = String(classId || '').trim();
            if (!filterClassId) return batches.slice();
            return batches.filter((batch) => String(batch?.classId || '').trim() === filterClassId);
        }
    
        function formatStagingAttemptLabel(batch, drafts = []) {
            const classLabel = String(batch?.classLabel || batch?.classId || 'Class').trim();
            const sessionIds = Array.isArray(batch?.sessionIds) ? batch.sessionIds : [];
            const batchDrafts = (Array.isArray(drafts) ? drafts : []).filter((row) => sessionIds.includes(String(row?.sessionId || row?.id || '').trim()));
            const dates = batchDrafts.map((row) => String(row?.date || '').trim()).filter(Boolean).sort();
            const span = dates.length >= 2
                ? `${deps.scheduleCalendarCore?.formatDayHeaderShort ? deps.scheduleCalendarCore.formatDayHeaderShort(dates[0]) : dates[0]}–${deps.scheduleCalendarCore?.formatDayHeaderShort ? deps.scheduleCalendarCore.formatDayHeaderShort(dates[dates.length - 1]) : dates[dates.length - 1]}`
                : (dates[0] ? (deps.scheduleCalendarCore?.formatDayHeaderShort ? deps.scheduleCalendarCore.formatDayHeaderShort(dates[0]) : dates[0]) : '');
            const duration = Number(batch?.stageParams?.durationHours || 1);
            const durationLabel = duration === 1 ? '1 hr' : `${duration} hrs`;
            return `${classLabel} · ${sessionIds.length} session${sessionIds.length === 1 ? '' : 's'}${span ? ` · ${span}` : ''} · ${durationLabel}`;
        }
    
        function doesScheduleEventBlockConflicts(event) {
            return event?.scheduleDisplayOnly !== true && event?.blocksConflicts !== false;
        }
    
        function collectScheduleConflictSessionsForPerson(personId, excludeSessionId = '') {
            const saved = Array.isArray(deps.scheduleState.eventsByPersonId[personId]) ? deps.scheduleState.eventsByPersonId[personId] : [];
            const drafts = Array.isArray(deps.scheduleState.draftEventsByPersonId?.[personId]) ? deps.scheduleState.draftEventsByPersonId[personId] : [];
            const excluded = String(excludeSessionId || '').trim();
            return [...saved.filter((ev) => ev?.isDraft !== true), ...drafts]
                .filter((ev) => doesScheduleEventBlockConflicts(ev))
                .filter((ev) => {
                    const id = String(ev?.sessionId || ev?.id || '').trim();
                    return !excluded || id !== excluded;
                });
        }
    
        function recomputeDraftOverlaps(personId) {
            if (!personId || !deps.scheduleCalendarCore?.checkScheduleTimeConflict) return;
            const drafts = Array.isArray(deps.scheduleState.draftEventsByPersonId?.[personId]) ? deps.scheduleState.draftEventsByPersonId[personId] : [];
            if (!drafts.length) return;
            const conflicts = collectScheduleConflictSessionsForPerson(personId);
            deps.scheduleState.draftEventsByPersonId[personId] = drafts.map((ev) => {
                const sessionId = String(ev?.sessionId || ev?.id || '').trim();
                const hasOverlap = deps.scheduleCalendarCore.checkScheduleTimeConflict({
                    date: ev.date,
                    startTime: ev.start,
                    endTime: ev.end,
                    sessions: conflicts,
                    excludeSessionId: sessionId
                });
                return { ...ev, hasOverlap: hasOverlap === true };
            });
        }
    
        function removeDraftBatchSessions(personId, attemptId) {
            const id = String(attemptId || '').trim();
            if (!personId || !id) return;
            const drafts = Array.isArray(deps.scheduleState.draftEventsByPersonId?.[personId]) ? deps.scheduleState.draftEventsByPersonId[personId] : [];
            deps.scheduleState.draftEventsByPersonId[personId] = drafts.filter((ev) => String(ev?.stagingAttemptId || '') !== id);
            const batches = Array.isArray(deps.scheduleState.draftBatchesByPersonId?.[personId]) ? deps.scheduleState.draftBatchesByPersonId[personId] : [];
            deps.scheduleState.draftBatchesByPersonId[personId] = batches.filter((batch) => String(batch?.attemptId || '') !== id);
        }
    
        function deleteDraftSession(sessionId, options = {}) {
            const suppressRefresh = options?.suppressRefresh === true;
            const person = deps.activeSchedulePerson();
            if (!person?.id || !sessionId) return;
            const id = String(sessionId).trim();
            const workDraftEvent = resolveActivityWorkDraftEventForDelete(id);
            if (workDraftEvent && typeof deps.removeWorkSessionAssigneeFromSchedule === 'function') {
                void deps.removeWorkSessionAssigneeFromSchedule(workDraftEvent, {
                    skipLoading: suppressRefresh,
                    deferViewRefresh: suppressRefresh
                });
                return;
            }
            const drafts = Array.isArray(deps.scheduleState.draftEventsByPersonId?.[person.id]) ? deps.scheduleState.draftEventsByPersonId[person.id] : [];
            const removed = drafts.find((ev) => String(ev?.sessionId || '') === id);
            deps.scheduleState.draftEventsByPersonId[person.id] = drafts.filter((ev) => String(ev?.sessionId || '') !== id);
            deps.getActiveDraftSelectionSet().delete(id);
            const batches = Array.isArray(deps.scheduleState.draftBatchesByPersonId?.[person.id]) ? deps.scheduleState.draftBatchesByPersonId[person.id] : [];
            deps.scheduleState.draftBatchesByPersonId[person.id] = batches.map((batch) => ({
                ...batch,
                sessionIds: (batch.sessionIds || []).filter((sid) => String(sid) !== id)
            })).filter((batch) => (batch.sessionIds || []).length > 0);
            if (removed?.stagingAttemptId) {
                const attemptId = String(removed.stagingAttemptId).trim();
                const stillHasAttempt = (deps.scheduleState.draftEventsByPersonId[person.id] || []).some((ev) => String(ev?.stagingAttemptId || '') === attemptId);
                if (!stillHasAttempt) {
                    deps.scheduleState.draftBatchesByPersonId[person.id] = (deps.scheduleState.draftBatchesByPersonId[person.id] || [])
                        .filter((batch) => String(batch?.attemptId || '') !== attemptId);
                }
            }
            if (suppressRefresh) {
                if (removed?.classId && typeof deps.prunePendingEnrollmentsForClass === 'function') {
                    deps.prunePendingEnrollmentsForClass(String(removed.classId).trim());
                }
                return;
            }
            if (removed?.classId && typeof deps.prunePendingEnrollmentsForClass === 'function') {
                deps.prunePendingEnrollmentsForClass(String(removed.classId).trim());
            }
            recomputeDraftOverlaps(person.id);
            deps.scheduleState.remoteUpdatePending = true;
            deps.refreshScheduleActiveView();
            syncPartialModalFromTimelineDrafts();
        }
    
        function applyDraftSessionMove(update = {}) {
            const person = deps.activeSchedulePerson();
            if (!person?.id || !update?.sessionId) return false;
            const id = String(update.sessionId).trim();
            const conflictSessions = collectScheduleConflictSessionsForPerson(person.id, id);
            const hasConflict = deps.scheduleCalendarCore?.checkScheduleTimeConflict?.({
                date: update.date,
                startTime: update.startTime,
                endTime: update.endTime,
                sessions: conflictSessions,
                excludeSessionId: id
            });
            if (hasConflict) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert('That time slot conflicts with another session.', 'Move staged session', { icon: 'warning' });
                return false;
            }
            const drafts = Array.isArray(deps.scheduleState.draftEventsByPersonId?.[person.id]) ? deps.scheduleState.draftEventsByPersonId[person.id] : [];
            deps.scheduleState.draftEventsByPersonId[person.id] = drafts.map((ev) => {
                if (String(ev?.sessionId || '') !== id) return ev;
                return {
                    ...ev,
                    date: update.date,
                    start: update.startTime,
                    end: update.endTime,
                    duration: update.durationHours,
                    scheduledDuration: update.durationHours
                };
            });
            recomputeDraftOverlaps(person.id);
            deps.scheduleState.remoteUpdatePending = true;
            deps.refreshScheduleActiveView();
            syncPartialModalFromTimelineDrafts();
            return true;
        }
    
        function applyDraftSessionResize(update = {}) {
            const person = deps.activeSchedulePerson();
            if (!person?.id || !update?.sessionId) return false;
            const id = String(update.sessionId).trim();
            const conflictSessions = collectScheduleConflictSessionsForPerson(person.id, id);
            const hasConflict = deps.scheduleCalendarCore?.checkScheduleTimeConflict?.({
                date: update.date,
                startTime: update.startTime,
                endTime: update.endTime,
                sessions: conflictSessions,
                excludeSessionId: id
            });
            if (hasConflict) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert('That time slot conflicts with another session.', 'Resize staged session', { icon: 'warning' });
                return false;
            }
            const drafts = Array.isArray(deps.scheduleState.draftEventsByPersonId?.[person.id]) ? deps.scheduleState.draftEventsByPersonId[person.id] : [];
            deps.scheduleState.draftEventsByPersonId[person.id] = drafts.map((ev) => {
                if (String(ev?.sessionId || '') !== id) return ev;
                return {
                    ...ev,
                    date: update.date,
                    start: update.startTime,
                    end: update.endTime,
                    duration: update.durationHours,
                    scheduledDuration: update.durationHours
                };
            });
            recomputeDraftOverlaps(person.id);
            deps.scheduleState.remoteUpdatePending = true;
            deps.refreshScheduleActiveView();
            syncPartialModalFromTimelineDrafts();
            return true;
        }
    
        function applyDraftSessionEdit(sessionId, values = {}) {
            const person = deps.activeSchedulePerson();
            if (!person?.id || !sessionId) return false;
            const id = String(sessionId).trim();
            const date = String(values.date || '').trim();
            const startTime = String(values.startTime || '').trim();
            const durationHours = Number(values.durationHours || 0);
            const endTime = deps.scheduleCalendarCore?.addDurationToTime
                ? deps.scheduleCalendarCore.addDurationToTime(startTime, durationHours)
                : startTime;
            const conflictSessions = collectScheduleConflictSessionsForPerson(person.id, id);
            const hasConflict = deps.scheduleCalendarCore?.checkScheduleTimeConflict?.({
                date,
                startTime,
                endTime,
                sessions: conflictSessions,
                excludeSessionId: id
            });
            if (hasConflict) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert('That time slot conflicts with another session.', 'Edit staged session', { icon: 'warning' });
                return false;
            }
            const drafts = Array.isArray(deps.scheduleState.draftEventsByPersonId?.[person.id]) ? deps.scheduleState.draftEventsByPersonId[person.id] : [];
            deps.scheduleState.draftEventsByPersonId[person.id] = drafts.map((ev) => {
                if (String(ev?.sessionId || '') !== id) return ev;
                return {
                    ...ev,
                    date,
                    start: startTime,
                    end: endTime,
                    duration: durationHours,
                    scheduledDuration: durationHours
                };
            });
            recomputeDraftOverlaps(person.id);
            deps.scheduleState.remoteUpdatePending = true;
            deps.refreshScheduleActiveView();
            syncPartialModalFromTimelineDrafts();
            return true;
        }
    
        function deleteDraftAttempt(attemptId) {
            const person = deps.activeSchedulePerson();
            const id = String(attemptId || '').trim();
            if (!person?.id || !id) return;
            const drafts = Array.isArray(deps.scheduleState.draftEventsByPersonId?.[person.id])
                ? deps.scheduleState.draftEventsByPersonId[person.id]
                : [];
            const classIds = new Set(
                drafts
                    .filter((ev) => String(ev?.stagingAttemptId || '') === id)
                    .map((ev) => String(ev?.classId || '').trim())
                    .filter(Boolean)
            );
            removeDraftBatchSessions(person.id, id);
            classIds.forEach((cid) => {
                if (typeof deps.prunePendingEnrollmentsForClass === 'function') deps.prunePendingEnrollmentsForClass(cid);
            });
            recomputeDraftOverlaps(person.id);
            deps.scheduleState.remoteUpdatePending = true;
            deps.refreshScheduleActiveView();
            syncPartialModalFromTimelineDrafts();
        }
    
        function syncPartialModalFromTimelineDrafts() {
            if (!window.SessionEnrollmentCalendarModal?.syncFromParentDrafts) return;
            const person = deps.activeSchedulePerson();
            if (!person?.id) return;
            const drafts = Array.isArray(deps.scheduleState.draftEventsByPersonId?.[person.id]) ? deps.scheduleState.draftEventsByPersonId[person.id] : [];
            const batches = Array.isArray(deps.scheduleState.draftBatchesByPersonId?.[person.id]) ? deps.scheduleState.draftBatchesByPersonId[person.id] : [];
            window.SessionEnrollmentCalendarModal.syncFromParentDrafts({
                sessionsToCreate: drafts.map((ev) => ({
                    sessionId: ev.sessionId,
                    date: ev.date,
                    startTime: ev.start,
                    endTime: ev.end,
                    durationHours: ev.duration || ev.scheduledDuration || 0,
                    stagingAttemptId: ev.stagingAttemptId,
                    isStaged: true
                })),
                stagingAttempts: batches
            });
        }
    
        function syncTimelineFromPartialModalDrafts(payload = {}) {
            applyDraftStagedSessionsToSchedule(payload);
        }
    
        function applyDraftStagedSessionsToSchedule(payload = {}) {
            const person = deps.activeSchedulePerson();
            if (!person?.id || !scheduleStageClassContext?.classId) return;
            const sessions = Array.isArray(payload.sessionsToCreate) ? payload.sessionsToCreate : [];
            const stagingAttempts = Array.isArray(payload.stagingAttempts) ? payload.stagingAttempts : [];
            const classId = scheduleStageClassContext.classId;
            const defaultAttemptId = String(stagingAttempts[0]?.attemptId || sessions[0]?.stagingAttemptId || createStagingAttemptId()).trim();
            const draftEvents = mapStagedSessionsToScheduleEvents(sessions, scheduleStageClassContext, defaultAttemptId);
            const payloadAttemptIds = new Set();
            stagingAttempts.forEach((batch) => {
                const attemptId = String(batch?.attemptId || '').trim();
                if (attemptId) payloadAttemptIds.add(attemptId);
            });
            draftEvents.forEach((ev) => {
                const attemptId = String(ev?.stagingAttemptId || '').trim();
                if (attemptId) payloadAttemptIds.add(attemptId);
            });
            if (!deps.scheduleState.draftEventsByPersonId) deps.scheduleState.draftEventsByPersonId = {};
            const existingDrafts = Array.isArray(deps.scheduleState.draftEventsByPersonId[person.id])
                ? deps.scheduleState.draftEventsByPersonId[person.id]
                : [];
            const incomingSessionIds = new Set(draftEvents.map((ev) => String(ev?.sessionId || '').trim()).filter(Boolean));
            const keptDrafts = existingDrafts.filter((ev) => {
                if (String(ev?.classId || '') !== classId) return true;
                const attemptId = String(ev?.stagingAttemptId || '').trim();
                if (attemptId) return !payloadAttemptIds.has(attemptId);
                const sessionId = String(ev?.sessionId || ev?.id || '').trim();
                return !incomingSessionIds.has(sessionId);
            });
            deps.scheduleState.draftEventsByPersonId[person.id] = [...keptDrafts, ...draftEvents];
            if (!deps.scheduleState.draftBatchesByPersonId) deps.scheduleState.draftBatchesByPersonId = {};
            const existingBatches = Array.isArray(deps.scheduleState.draftBatchesByPersonId[person.id])
                ? deps.scheduleState.draftBatchesByPersonId[person.id]
                : [];
            const nextBatches = stagingAttempts.length
                ? stagingAttempts.slice()
                : [createDraftBatch({
                    attemptId: defaultAttemptId,
                    classId,
                    classLabel: scheduleStageClassContext.classLabel,
                    stageParams: scheduleStageClassContext.lastStageParams || {},
                    sessionIds: draftEvents.map((ev) => ev.sessionId)
                })];
            const payloadBatchById = new Map(
                nextBatches.map((batch) => [String(batch?.attemptId || '').trim(), batch]).filter(([id]) => id)
            );
            const keptBatches = existingBatches.filter((batch) => {
                if (String(batch?.classId || '') !== classId) return true;
                return !payloadBatchById.has(String(batch?.attemptId || '').trim());
            });
            deps.scheduleState.draftBatchesByPersonId[person.id] = [...keptBatches, ...Array.from(payloadBatchById.values())];
            recomputeDraftOverlaps(person.id);
            const stagedPaddingOptions = typeof deps.getStagedViewPaddingRangeOptions === 'function'
                ? deps.getStagedViewPaddingRangeOptions()
                : {};
            const viewRange = sessions.length
                ? deps.scheduleCalendarCore.computeStagedSessionsViewRange(sessions, {
                    ...(payload.viewRange || {}),
                    ...stagedPaddingOptions
                })
                : (payload.viewRange || {});
            const start = String(viewRange.startDate || '').trim();
            const end = String(viewRange.endDate || '').trim();
            if (start && end) {
                deps.setDateRangeFromIso(start, end);
                deps.setActiveRangeChip('');
            }
            const stagedDates = sessions
                .map((row) => deps.scheduleCalendarCore?.normalizeDateOnly?.(row?.date) || String(row?.date || '').trim())
                .filter(Boolean)
                .sort();
            deps.scheduleState.pendingStagedScrollDate = stagedDates[0] || deps.scheduleState.pendingStagedScrollDate || '';
            deps.scheduleState.focusStagedSessionOnNextLayout = true;
            deps.scheduleState.remoteUpdatePending = true;
            deps.syncScheduleActiveClassChipAfterStaging(person.id, {
                id: classId,
                classId,
                title: scheduleStageClassContext.classLabel,
                classLabel: scheduleStageClassContext.classLabel
            });
            deps.refreshScheduleViewWithHolidays();
            if (typeof deps.linkClassOnlyPendingEnrollmentsToStagedSessions === 'function') {
                deps.linkClassOnlyPendingEnrollmentsToStagedSessions(classId);
            }
            if (typeof deps.onScheduleStagedSessionsApplied === 'function') {
                try {
                    deps.onScheduleStagedSessionsApplied({
                        classId,
                        personId: person.id,
                        sessionIds: draftEvents.map((ev) => String(ev?.sessionId || ev?.id || '').trim()).filter(Boolean)
                    });
                } catch (err) {
                    console.error(err);
                }
            }
        }

        async function commitScheduleDraftSessions() {
            if (typeof global.MasterScheduleDraftSaveWork?.openSaveDraftWorkModal === 'function') {
                return global.MasterScheduleDraftSaveWork.openSaveDraftWorkModal();
            }
            if (typeof deps.uiAlert === 'function') {
                await deps.uiAlert('Save staged work is unavailable. Reload the page and try again.', 'Save staged work', { icon: 'warning' });
            }
        }
    
        let scheduleStageEditAttemptId = '';

        function collectDraftClassIdsForPerson(personId) {
            const pid = String(personId || '').trim();
            if (!pid) return [];
            const drafts = Array.isArray(deps.scheduleState.draftEventsByPersonId?.[pid])
                ? deps.scheduleState.draftEventsByPersonId[pid]
                : [];
            const ids = new Set();
            drafts.forEach((ev) => {
                if (ev?.isDraft !== true) return;
                const classId = String(ev?.classId || '').trim();
                if (classId) ids.add(classId);
            });
            return Array.from(ids);
        }

        function draftScheduleEventToStagedSessionRow(ev) {
            return {
                sessionId: String(ev?.sessionId || ev?.id || '').trim(),
                classId: String(ev?.classId || '').trim(),
                classLabel: String(ev?.className || ev?.classLabel || ev?.title || '').trim(),
                date: String(ev?.date || '').trim(),
                startTime: String(ev?.start || ev?.startTime || '').trim(),
                endTime: String(ev?.end || ev?.endTime || '').trim(),
                durationHours: Number(ev?.duration || ev?.scheduledDuration || 0),
                stagingAttemptId: String(ev?.stagingAttemptId || '').trim()
            };
        }

        function resolveScheduleStageClassContextForId(classId) {
            const cid = String(classId || '').trim();
            if (!cid) return null;
            const filtered = resolveScheduleStageClassFromActiveFilter();
            if (filtered?.classId === cid) return filtered;
            const activeMatch = (deps.scheduleState.activeClasses || []).find((row) => String(row?.id || '').trim() === cid);
            if (activeMatch) {
                return {
                    classId: cid,
                    classLabel: String(activeMatch.title || activeMatch.id || cid).trim(),
                    lifecycle: activeMatch.lifecycle || {},
                    cycleEndDate: String(activeMatch.cycleEndDate || activeMatch.lifecycle?.cycleEndDate || '').trim(),
                    cycleStartDate: String(activeMatch.cycleStartDate || activeMatch.lifecycle?.cycleStartDate || '').trim(),
                    registrationMode: String(activeMatch.registrationMode || activeMatch.lifecycle?.registrationMode || '').trim()
                };
            }
            const person = deps.activeSchedulePerson();
            const batches = getDraftBatchesForPerson(person?.id || '', cid);
            const batch = batches[0];
            return {
                classId: cid,
                classLabel: String(batch?.classLabel || cid).trim(),
                lifecycle: {},
                cycleEndDate: '',
                cycleStartDate: '',
                registrationMode: ''
            };
        }

        function isSavedClassSessionEvent(ev) {
            if (!ev || ev.isDraft === true) return false;
            const eventType = String(ev?.eventType || ev?.targetType || '').trim().toLowerCase();
            if (eventType && eventType !== 'class_session' && eventType !== 'session') return false;
            return Boolean(String(ev?.classId || '').trim());
        }

        function collectClassIdsWithSavedSessions(personId) {
            const pid = String(personId || '').trim();
            if (!pid) return [];
            const events = deps.getScheduleEventsForPerson(pid).filter(isSavedClassSessionEvent);
            const ids = new Set();
            events.forEach((ev) => {
                const classId = String(ev?.classId || '').trim();
                if (classId) ids.add(classId);
            });
            return Array.from(ids);
        }

        function collectClassIdsWithNoEnrollmentSavedSessions(personId) {
            const pid = String(personId || '').trim();
            if (!pid) return [];
            const events = deps.getScheduleEventsForPerson(pid)
                .filter(isSavedClassSessionEvent)
                .filter((ev) => ev?.hasExpectedEnrollment === false);
            const ids = new Set();
            events.forEach((ev) => {
                const classId = String(ev?.classId || '').trim();
                if (classId) ids.add(classId);
            });
            return Array.from(ids);
        }

        let reviewClassScheduleOpenOptions = { filterNoEnrollmentOnly: false };

        function mapReviewPayloadToPendingStagedSessions(sessionsToCreate, person) {
            const pid = String(person?.id || '').trim();
            return (Array.isArray(sessionsToCreate) ? sessionsToCreate : []).map((row) => ({
                sessionId: String(row?.sessionId || row?.id || '').trim(),
                date: String(row?.date || '').trim(),
                startTime: String(row?.startTime || row?.start || '').trim(),
                endTime: String(row?.endTime || row?.end || '').trim(),
                delivery: row?.delivery && typeof row.delivery === 'object'
                    ? row.delivery
                    : {
                        deliveredBy: String(row?.teacherId || row?.delivery?.deliveredBy || pid).trim(),
                        deliveredByName: String(row?.teacherName || row?.delivery?.deliveredByName || person?.name || pid).trim()
                    }
            })).filter((row) => row.sessionId && row.date && row.startTime && row.endTime);
        }

        async function postCommitStagedPrecheck(classId, person, pendingStagedSessions) {
            const url = String(deps.SCHEDULE_COMMIT_STAGED_PRECHECK_API || '').trim();
            if (!url || !pendingStagedSessions.length) return;
            const res = await deps.fetchWithScheduleTimeout(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({
                    classId: String(classId || '').trim(),
                    personId: String(person?.id || '').trim(),
                    pendingStagedSessions
                })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                throw new Error(data?.message || data?.error || 'Unable to verify staged sessions.');
            }
        }

        async function handleGroupClassCreateApproveCommit(payload) {
            const classId = scheduleStageClassContext?.classId;
            const person = resolveStagingActivePerson();
            if (!classId || !person?.id) {
                throw new Error('Load the teacher schedule before saving sessions.');
            }
            const sessionsToCreate = Array.isArray(payload?.sessionsToCreate) ? payload.sessionsToCreate : [];
            const pendingStagedSessions = mapReviewPayloadToPendingStagedSessions(sessionsToCreate, person);
            if (!pendingStagedSessions.length) {
                throw new Error('No sessions to save.');
            }
            const viewRange = payload?.viewRange && typeof payload.viewRange === 'object' ? payload.viewRange : {};
            await postCommitStagedPrecheck(classId, person, pendingStagedSessions);
            const commitFn = deps.commitStagedSessionsForClass;
            if (typeof commitFn !== 'function') {
                throw new Error('Unable to save sessions on this page.');
            }
            const classLabel = String(scheduleStageClassContext?.classLabel || classId).trim();
            const commitResult = await commitFn({
                person,
                classId,
                classLabel,
                pendingStagedSessions,
                extendCycleEndDate: true,
                startDate: String(viewRange.startDate || '').trim(),
                endDate: String(viewRange.endDate || '').trim()
            });
            const createdCount = Number(commitResult?.createdCount || 0);
            if (typeof deps.setScheduleActiveClassFilter === 'function') {
                deps.setScheduleActiveClassFilter(classId);
            }
            if (typeof deps.syncScheduleActiveClassChipAfterStaging === 'function') {
                deps.syncScheduleActiveClassChipAfterStaging(person.id, {
                    classId,
                    classLabel,
                    title: classLabel
                });
            }
            deps.refreshScheduleActiveView?.();
            if (typeof deps.uiAlert === 'function') {
                const message = createdCount > 0
                    ? `${createdCount} session${createdCount === 1 ? '' : 's'} saved to ${classLabel}.`
                    : (commitResult?.data?.message || 'Sessions saved.');
                deps.uiAlert(message, 'Sessions saved', { icon: 'success' });
            }
            return commitResult;
        }

        async function openPartialStagedSessionsReviewModal({
            sessionsToCreate,
            stagingAttempts,
            startDate,
            endDate,
            viewRange,
            applyToTimelineFirst,
            partialClassScheduleReview,
            filterNoEnrollmentOnly,
            onReviewClose,
            commitOnApprove,
            viewPreset,
            onApproveCommit
        } = {}) {
            const classId = scheduleStageClassContext?.classId;
            if (!classId) return false;
            if (!window.SessionEnrollmentCalendarModal?.open) await deps.ensureSessionEnrollmentCalendarApi?.();
            if (!window.SessionEnrollmentCalendarModal?.open) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert('Calendar modal is not available on this page.', 'Review staged sessions', { icon: 'warning' });
                return false;
            }
            await hideScheduleBootstrapModalAsync(document.getElementById('scheduleEnrollQueueModal'));
            bindSessionEnrollmentCalendarStackRaise();
            const person = resolveStagingActivePerson();
            const sessions = Array.isArray(sessionsToCreate) ? sessionsToCreate : [];
            const attempts = Array.isArray(stagingAttempts) ? stagingAttempts : [];
            const stagedPaddingOptions = typeof deps.getStagedViewPaddingRangeOptions === 'function'
                ? deps.getStagedViewPaddingRangeOptions()
                : {};
            const directCommitReview = commitOnApprove === true;
            if (applyToTimelineFirst !== false && !directCommitReview) {
                applyDraftStagedSessionsToSchedule({
                    sessionsToCreate: sessions,
                    stagingAttempts: attempts,
                    viewRange
                });
            }
            const firstStagedDate = sessions
                .map((row) => String(row?.date || '').trim())
                .filter(Boolean)
                .sort()[0] || String(startDate || '').trim();
            const allClassesReview = isScheduleReviewAllClassesId(classId);
            const resolveExistingEvents = () => collectSavedClassReviewEvents(person?.id || '', {
                classId, allClassesReview, filterNoEnrollmentOnly
            });
            const conflictScheduleEvents = collectScheduleConflictSessionsForPerson(person?.id || '');
            const defaultOnClose = typeof deps.promptNavigateToPartialModalWeek === 'function'
                ? deps.promptNavigateToPartialModalWeek
                : (closeInfo) => {
                    const date = (closeInfo && typeof closeInfo === 'object')
                        ? (closeInfo.anchorDate || closeInfo.firstStagedDate)
                        : closeInfo;
                    if (typeof deps.focusScheduleTimelineOnFirstStagedSession === 'function') {
                        deps.focusScheduleTimelineOnFirstStagedSession(date);
                    }
                };
            const onClose = (closeInfo) => {
                try {
                    defaultOnClose(closeInfo);
                } finally {
                    if (typeof onReviewClose === 'function') onReviewClose();
                }
            };
            window.SessionEnrollmentCalendarModal.open({
                mode: 'scheduleReview',
                reviewKind: partialClassScheduleReview ? 'class' : 'staged',
                classId,
                classLabel: scheduleStageClassContext.classLabel,
                startDate,
                endDate,
                cycleEndDate: String(scheduleStageClassContext.cycleEndDate || '').trim(),
                viewPreset: directCommitReview ? String(viewPreset || 'week').trim() : undefined,
                anchorDate: directCommitReview ? firstStagedDate : undefined,
                commitOnApprove: directCommitReview,
                onApproveCommit: directCommitReview
                    ? (typeof onApproveCommit === 'function' ? onApproveCommit : handleGroupClassCreateApproveCommit)
                    : undefined,
                ...stagedPaddingOptions,
                sessionsToCreate: sessions,
                stagingAttempts: attempts,
                existingEvents: resolveExistingEvents(),
                conflictScheduleEvents,
                onSave: directCommitReview
                    ? null
                    : (payload) => applyDraftStagedSessionsToSchedule(payload),
                onStagedSessionsChange: directCommitReview ? null : syncTimelineFromPartialModalDrafts,
                onClose,
                partialAllClassesReview: allClassesReview,
                filterNoEnrollmentOnly: filterNoEnrollmentOnly === true,
                resolveExistingEventsForReview: resolveExistingEvents,
                onExtendLoadedWeek: partialClassScheduleReview ? async ({ direction, startDate: modalStart, endDate: modalEnd }) => {
                    const core = deps.scheduleCalendarCore;
                    const fetchFn = deps.fetchPersonScheduleEventsForRange;
                    const reviewPerson = resolveStagingActivePerson();
                    if (!reviewPerson?.id || !core?.mondayOfWeek || !core?.addDaysIso || typeof fetchFn !== 'function') {
                        throw new Error('Unable to load more weeks for this review.');
                    }
                    const start = core.normalizeDateOnly(modalStart);
                    const end = core.normalizeDateOnly(modalEnd);
                    if (!start || !end) return null;
                    let sliceStart = '';
                    let sliceEnd = '';
                    let nextStart = start;
                    let nextEnd = end;
                    if (direction === 'before') {
                        const weekStart = core.mondayOfWeek(start);
                        sliceStart = core.addDaysIso(weekStart, -7);
                        sliceEnd = core.addDaysIso(sliceStart, 6);
                        nextStart = sliceStart;
                    } else {
                        const weekStart = core.mondayOfWeek(end);
                        sliceStart = core.addDaysIso(weekStart, 7);
                        sliceEnd = core.addDaysIso(sliceStart, 6);
                        nextEnd = sliceEnd;
                    }
                    await fetchFn(reviewPerson, {
                        startDate: sliceStart,
                        endDate: sliceEnd,
                        updatePageDateRange: false,
                        refreshMainView: false
                    });
                    return { startDate: nextStart, endDate: nextEnd };
                } : null
            });
            return true;
        }

        function openTeacherAvailabilityTpsaStageFlow({
            teacherPersonId = '',
            teacherDisplayName = '',
            classMeta = {},
            availabilityContext = {},
            tpsaFromEnrollQueue = false
        } = {}) {
            const classId = String(classMeta?.classId || classMeta?.id || '').trim();
            const personId = String(teacherPersonId || '').trim();
            if (!classId || !personId) return false;
            const ctx = availabilityContext && typeof availabilityContext === 'object' ? availabilityContext : {};
            const dates = (Array.isArray(ctx.displayDates) && ctx.displayDates.length)
                ? ctx.displayDates.map((d) => String(d || '').trim()).filter(Boolean)
                : (Array.isArray(ctx.occurrenceDates) ? ctx.occurrenceDates : [])
                    .map((d) => String(d || '').trim()).filter(Boolean);
            if (!dates.length) {
                if (typeof deps.uiAlert === 'function') {
                    deps.uiAlert('No class days are available to stage from the availability check.', 'Enroll students', { icon: 'info' });
                }
                return false;
            }
            void (async () => {
                const queueModalEl = document.getElementById('scheduleEnrollQueueModal');
                if (queueModalEl && tpsaFromEnrollQueue === true) {
                    queueModalEl.dataset.tpsaDismissConfirmed = '1';
                }
                await hideScheduleBootstrapModalAsync(queueModalEl);
                scheduleStageClassContext = {
                    classId,
                    classLabel: String(classMeta?.classLabel || classMeta?.title || classId).trim(),
                    lifecycle: classMeta?.lifecycle || {},
                    cycleEndDate: String(classMeta?.cycleEndDate || classMeta?.lifecycle?.cycleEndDate || '').trim(),
                    cycleStartDate: String(classMeta?.cycleStartDate || classMeta?.lifecycle?.cycleStartDate || '').trim(),
                    registrationMode: String(classMeta?.registrationMode || classMeta?.lifecycle?.registrationMode || '').trim()
                };
                stagingPersonOverride = {
                    id: personId,
                    name: String(teacherDisplayName || '').trim() || personId
                };
                const enrollStart = String(ctx.enrollmentStartDate || '').trim();
                const enrollEnd = String(ctx.enrollmentEndDate || '').trim();
                const firstDate = enrollStart || dates[0];
                const lastDate = enrollEnd || dates[dates.length - 1];
                const slotMode = String(ctx.evaluationMode || '').trim().toLowerCase() === 'slot';
                const startTime = slotMode ? String(ctx.startTime || '').trim() : '';
                const durationMinutes = slotMode ? Math.max(0, Math.round(Number(ctx.durationMinutes) || 0)) : 0;
                const durationHours = durationMinutes >= 15 ? durationMinutes / 60 : null;
                const weekdaySet = new Set();
                const core = deps.scheduleCalendarCore;
                dates.forEach((date) => {
                    if (!core?.parseAnchorDate) return;
                    const parsed = core.parseAnchorDate(date);
                    if (parsed?.getDay != null) weekdaySet.add(parsed.getDay());
                });
                const weekdays = weekdaySet.size
                    ? Array.from(weekdaySet).sort((a, b) => a - b)
                    : SCHEDULE_STAGE_DEFAULT_WEEKDAYS.slice();
                const capPrefill = ctx.enrollmentCapPrefill && typeof ctx.enrollmentCapPrefill === 'object'
                    ? { ...ctx.enrollmentCapPrefill }
                    : {
                        enrollmentCapMode: 'date_window',
                        startDate: firstDate,
                        endDate: lastDate,
                        targetSessionCount: dates.length
                    };
                if (durationHours != null) capPrefill.durationHours = durationHours;
                openScheduleStageModal({
                    date: firstDate,
                    startTime24: startTime,
                    allowEmptyStartTime: !startTime,
                    durationHours: durationHours == null ? undefined : durationHours,
                    clearDurationWhenEmpty: durationHours == null,
                    weekdays,
                    count: dates.length,
                    limitMode: 'count',
                    throughDate: lastDate,
                    skipHolidays: ctx.skipHolidays !== false,
                    tpsaAvailabilityDates: dates,
                    tpsaSkipHolidays: ctx.skipHolidays === true,
                    tpsaHolidayDates: Array.isArray(ctx.holidayDates) ? ctx.holidayDates : [],
                    tpsaFromEnrollQueue: tpsaFromEnrollQueue === true,
                    primaryLabel: 'Create staged sessions',
                    title: 'Create sessions for enrollment',
                    prefill: capPrefill
                });
                const stageEl = getScheduleStageModalEl();
                if (stageEl) {
                    stageEl.style.setProperty('z-index', '1200', 'important');
                }
            })();
            return true;
        }

        function openTeacherAvailabilityStagedReview({
            teacherPersonId = '',
            teacherDisplayName = '',
            classMeta = {},
            sessionsToCreate = [],
            startDate = '',
            endDate = ''
        } = {}) {
            const classId = String(classMeta?.classId || classMeta?.id || '').trim();
            if (!classId) return false;
            const personId = String(teacherPersonId || '').trim();
            if (!personId) return false;
            scheduleStageClassContext = {
                classId,
                classLabel: String(classMeta?.classLabel || classMeta?.title || classId).trim(),
                lifecycle: classMeta?.lifecycle || {},
                cycleEndDate: String(classMeta?.cycleEndDate || classMeta?.lifecycle?.cycleEndDate || '').trim(),
                cycleStartDate: String(classMeta?.cycleStartDate || classMeta?.lifecycle?.cycleStartDate || '').trim(),
                registrationMode: String(classMeta?.registrationMode || classMeta?.lifecycle?.registrationMode || '').trim()
            };
            stagingPersonOverride = {
                id: personId,
                name: String(teacherDisplayName || '').trim() || personId
            };
            const sessions = Array.isArray(sessionsToCreate) ? sessionsToCreate : [];
            const stagedPaddingOptions = typeof deps.getStagedViewPaddingRangeOptions === 'function'
                ? deps.getStagedViewPaddingRangeOptions()
                : {};
            const paddedRange = deps.scheduleCalendarCore?.computeStagedSessionsViewRange
                ? deps.scheduleCalendarCore.computeStagedSessionsViewRange(sessions, { ...stagedPaddingOptions })
                : { startDate, endDate };
            const rangeStart = String(paddedRange?.startDate || startDate || '').trim();
            const rangeEnd = String(paddedRange?.endDate || endDate || '').trim();
            return openPartialStagedSessionsReviewModal({
                sessionsToCreate: sessions,
                stagingAttempts: [],
                startDate: rangeStart,
                endDate: rangeEnd,
                viewRange: paddedRange,
                applyToTimelineFirst: false,
                onReviewClose: () => clearStagingPersonOverride()
            });
        }

        function openReviewStagedSessionsForCurrentClass() {
            const person = deps.activeSchedulePerson();
            const classId = String(scheduleStageClassContext?.classId || '').trim();
            if (!person?.id || !classId) return;
            const drafts = (Array.isArray(deps.scheduleState.draftEventsByPersonId?.[person.id])
                ? deps.scheduleState.draftEventsByPersonId[person.id]
                : []).filter((ev) => ev?.isDraft === true && String(ev?.classId || '').trim() === classId);
            if (!drafts.length) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert('No staged sessions found for this class.', 'Review staged sessions', { icon: 'info' });
                return;
            }
            const sessionsToCreate = drafts.map(draftScheduleEventToStagedSessionRow);
            const stagingAttempts = getDraftBatchesForPerson(person.id, classId);
            const stagedPaddingOptions = typeof deps.getStagedViewPaddingRangeOptions === 'function'
                ? deps.getStagedViewPaddingRangeOptions()
                : {};
            const paddedRange = deps.scheduleCalendarCore.computeStagedSessionsViewRange(sessionsToCreate, {
                ...stagedPaddingOptions
            });
            openPartialStagedSessionsReviewModal({
                sessionsToCreate,
                stagingAttempts,
                startDate: paddedRange.startDate,
                endDate: paddedRange.endDate,
                viewRange: paddedRange,
                applyToTimelineFirst: false
            });
        }

        async function openReviewStagedSessionsClassPicker(classIds) {
            const person = deps.activeSchedulePerson();
            if (!person?.id || !Array.isArray(classIds) || !classIds.length) return;
            scheduleClassPickerPickHandler = () => {
                openReviewStagedSessionsForCurrentClass();
            };
            bindScheduleClassPickerList();
            const listEl = document.getElementById('scheduleClassPickerList');
            const emptyEl = document.getElementById('scheduleClassPickerEmpty');
            const searchEl = document.getElementById('scheduleClassPickerSearch');
            const subtitleEl = document.getElementById('scheduleClassPickerSubtitle');
            if (!listEl) return;
            listEl.innerHTML = '<div class="schedule-class-picker-loading text-center text-muted"><div class="spinner-border spinner-border-sm text-primary mb-2" role="status" aria-hidden="true"></div><div class="small">Loading classes...</div></div>';
            if (emptyEl) emptyEl.classList.add('d-none');
            if (searchEl) searchEl.value = '';
            if (subtitleEl) subtitleEl.textContent = 'Choose a class to review staged sessions.';
            const allowed = new Set(classIds.map((id) => String(id || '').trim()).filter(Boolean));
            try {
                let items = await fetchInstructorClassesForPerson(person.id);
                items = items.filter((item) => allowed.has(String(item?.id || '').trim()));
                allowed.forEach((cid) => {
                    if (items.some((item) => String(item?.id || '').trim() === cid)) return;
                    const ctx = resolveScheduleStageClassContextForId(cid);
                    items.push({
                        id: cid,
                        title: ctx?.classLabel || cid,
                        lifecycle: ctx?.lifecycle || {},
                        cycleEndDate: ctx?.cycleEndDate || '',
                        cycleStartDate: ctx?.cycleStartDate || '',
                        registrationMode: ctx?.registrationMode || ''
                    });
                });
                items = sortScheduleClassPickerItemsForDisplay(items, {});
                scheduleStageClassPickerItems = items;
                if (!items.length) {
                    listEl.innerHTML = '';
                    if (emptyEl) emptyEl.classList.remove('d-none');
                } else {
                    if (emptyEl) emptyEl.classList.add('d-none');
                    listEl.innerHTML = items.map((item) => renderScheduleClassPickerItem(item)).join('');
                }
                showScheduleClassPickerModal();
            } catch (err) {
                scheduleClassPickerPickHandler = null;
                if (typeof deps.uiAlert === 'function') deps.uiAlert(err.message || 'Unable to load classes.', 'Review staged sessions', { icon: 'error' });
            }
        }

        function countScheduleWeeksInIsoRange(startDate, endDate) {
            const core = deps.scheduleCalendarCore;
            const start = String(startDate || '').trim();
            const end = String(endDate || '').trim();
            if (!start || !end || !core?.buildWeekBlocks) return 1;
            const blocks = core.buildWeekBlocks({
                startDate: start,
                endDate: end,
                preset: 'custom',
                anchorDate: start
            });
            return Math.max(1, blocks.length || 1);
        }

        function resolveClassReviewModalRangeFromPage() {
            const core = deps.scheduleCalendarCore;
            const norm = core?.normalizeDateOnly
                ? (value) => core.normalizeDateOnly(value)
                : (value) => String(value || '').trim();
            const page = typeof deps.getScheduleRange === 'function' ? deps.getScheduleRange() : {};
            const pageStart = norm(page?.startDate || '');
            const pageEnd = norm(page?.endDate || '');
            if (!pageStart || !pageEnd) {
                return {
                    startDate: '',
                    endDate: '',
                    contentStart: '',
                    contentEnd: '',
                    pageWeekCount: 0
                };
            }
            const pageWeekCount = countScheduleWeeksInIsoRange(pageStart, pageEnd);
            const contentStartMonday = core?.mondayOfWeek ? core.mondayOfWeek(pageStart) : pageStart;
            let contentStart = contentStartMonday;
            let contentEnd = pageEnd;
            if (pageWeekCount < 5) {
                contentEnd = core?.addDaysIso
                    ? norm(core.addDaysIso(contentStartMonday, (5 * 7) - 1))
                    : pageEnd;
            }
            const displayStart = core?.addDaysIso
                ? norm(core.addDaysIso(contentStart, -7))
                : contentStart;
            const displayEnd = norm(contentEnd);
            const range = {
                startDate: displayStart,
                endDate: displayEnd,
                contentStart: norm(contentStart),
                contentEnd: displayEnd,
                pageWeekCount
            };
            return range;
        }

        function resolveClassReviewModalViewRange(seedSessions = [], modalRange = {}) {
            const core = deps.scheduleCalendarCore;
            const stagedPaddingOptions = typeof deps.getStagedViewPaddingRangeOptions === 'function'
                ? deps.getStagedViewPaddingRangeOptions()
                : {};
            if (!core?.computeStagedSessionsViewRange) {
                return {
                    startDate: modalRange.startDate,
                    endDate: modalRange.endDate,
                    anchorDate: modalRange.startDate
                };
            }
            return core.computeStagedSessionsViewRange(seedSessions, {
                startDate: modalRange.startDate,
                endDate: modalRange.endDate,
                anchorDate: modalRange.startDate,
                ...stagedPaddingOptions
            });
        }

        function scheduleLoadedRangeCoversDates(startDate, endDate) {
            const loaded = typeof deps.getScheduleRange === 'function' ? deps.getScheduleRange() : {};
            const start = String(startDate || '').trim();
            const end = String(endDate || '').trim();
            const loadedStart = String(loaded?.startDate || '').trim();
            const loadedEnd = String(loaded?.endDate || '').trim();
            if (!start || !end || !loadedStart || !loadedEnd) return false;
            return loadedStart <= start && loadedEnd >= end;
        }

        async function ensurePersonScheduleSessionsForClassReview(person, { classId, allClassesReview, modalRange }) {
            const startDate = String(modalRange?.startDate || '').trim();
            const endDate = String(modalRange?.endDate || '').trim();
            if (!person?.id || !startDate || !endDate) {
                return { fetchedCount: 0 };
            }
            if (scheduleLoadedRangeCoversDates(startDate, endDate)) {
                return { fetchedCount: 0 };
            }
            const role = (typeof deps.selectedScheduleRole === 'function' ? deps.selectedScheduleRole() : '')
                || String(person?.selectedRole || '').trim();
            const params = new URLSearchParams({
                personId: person.id,
                startDate,
                endDate,
                enrichment: 'minimal'
            });
            if (role) params.set('role', role);
            const fetchFn = typeof deps.fetchWithScheduleTimeout === 'function'
                ? deps.fetchWithScheduleTimeout
                : fetch;
            const res = await fetchFn(`/school/schedules/api/person-schedule?${params.toString()}`, {
                cache: 'no-store',
                headers: { 'X-AJAX-Request': 'true', Accept: 'application/json' },
                credentials: 'same-origin'
            });
            const result = await res.json();
            const guarded = typeof window.applyGuardedApiResult === 'function'
                ? await window.applyGuardedApiResult(result, { busyTitle: 'Schedule Load In Progress', replayTitle: 'Schedule Already Loaded' })
                : { stop: false };
            if (guarded.stop) {
                return { fetchedCount: 0, blocked: true };
            }
            if (!res.ok || result.status !== 'success') {
                throw new Error(result.message || 'Unable to load schedule sessions for review.');
            }
            const events = (Array.isArray(result.events) ? result.events : [])
                .filter(isSavedClassSessionEvent)
                .filter((ev) => allClassesReview || String(ev?.classId || '').trim() === classId);
            const fetchedCount = typeof deps.appendSavedClassSessionsToState === 'function'
                ? deps.appendSavedClassSessionsToState(person.id, events)
                : events.length;
            return { fetchedCount };
        }

        function collectSavedClassReviewEvents(personId, { classId, allClassesReview, filterNoEnrollmentOnly }) {
            let savedEvents = deps.getScheduleEventsForPerson(personId)
                .filter(isSavedClassSessionEvent)
                .filter((ev) => allClassesReview || String(ev?.classId || '').trim() === classId);
            if (filterNoEnrollmentOnly) {
                savedEvents = savedEvents.filter((ev) => ev?.hasExpectedEnrollment === false);
            }
            return savedEvents;
        }

        async function openReviewClassScheduleForCurrentClass() {
            const person = deps.activeSchedulePerson();
            const classId = String(scheduleStageClassContext?.classId || '').trim();
            if (!person?.id || !classId) return;
            const filterNoEnrollmentOnly = reviewClassScheduleOpenOptions.filterNoEnrollmentOnly === true;
            const allClassesReview = isScheduleReviewAllClassesId(classId);
            const alertTitle = filterNoEnrollmentOnly ? 'Sessions with no enrollment' : 'Review class schedule';
            let seedEvents = collectSavedClassReviewEvents(person.id, { classId, allClassesReview, filterNoEnrollmentOnly: false });
            let loadingToken = null;
            try {
                if (typeof deps.showLoading === 'function') {
                    loadingToken = deps.showLoading({
                        title: alertTitle,
                        note: 'Loading scheduled sessions for the review range...',
                        operation: 'Loading'
                    });
                }
                const modalRange = resolveClassReviewModalRangeFromPage();
                if (!modalRange.startDate || !modalRange.endDate) {
                    if (typeof deps.uiAlert === 'function') {
                        deps.uiAlert('Set a date range on the schedule before reviewing class sessions.', alertTitle, { icon: 'info' });
                    }
                    return;
                }
                const prefetch = await ensurePersonScheduleSessionsForClassReview(person, {
                    classId,
                    allClassesReview,
                    modalRange
                });
                if (prefetch.blocked) return;
                let savedEvents = collectSavedClassReviewEvents(person.id, { classId, allClassesReview, filterNoEnrollmentOnly });
                if (!savedEvents.length) {
                    const message = filterNoEnrollmentOnly
                        ? 'No saved sessions without expected enrollment were found for this class.'
                        : 'No saved class sessions were found for this class.';
                    if (typeof deps.uiAlert === 'function') deps.uiAlert(message, alertTitle, { icon: 'info' });
                    return;
                }
                const drafts = (Array.isArray(deps.scheduleState.draftEventsByPersonId?.[person.id])
                    ? deps.scheduleState.draftEventsByPersonId[person.id]
                    : []).filter((ev) => ev?.isDraft === true && (allClassesReview || String(ev?.classId || '').trim() === classId));
                const sessionsToCreate = drafts.map(draftScheduleEventToStagedSessionRow);
                const stagingAttempts = allClassesReview
                    ? getDraftBatchesForPerson(person.id)
                    : getDraftBatchesForPerson(person.id, classId);
                const viewRange = resolveClassReviewModalViewRange(sessionsToCreate, modalRange);
                openPartialStagedSessionsReviewModal({
                    sessionsToCreate,
                    stagingAttempts,
                    startDate: modalRange.startDate,
                    endDate: modalRange.endDate,
                    viewRange,
                    applyToTimelineFirst: false,
                    partialClassScheduleReview: true,
                    filterNoEnrollmentOnly
                });
            } catch (err) {
                if (typeof deps.uiAlert === 'function') {
                    deps.uiAlert(err.message || 'Unable to load class sessions for review.', alertTitle, { icon: 'error' });
                }
            } finally {
                if (typeof deps.hideLoading === 'function') deps.hideLoading(loadingToken);
            }
        }

        async function openReviewClassScheduleClassPicker(classIds) {
            const person = deps.activeSchedulePerson();
            if (!person?.id || !Array.isArray(classIds) || !classIds.length) return;
            bindScheduleClassPickerList();
            const listEl = document.getElementById('scheduleClassPickerList');
            const emptyEl = document.getElementById('scheduleClassPickerEmpty');
            const searchEl = document.getElementById('scheduleClassPickerSearch');
            const subtitleEl = document.getElementById('scheduleClassPickerSubtitle');
            if (!listEl) return;
            listEl.innerHTML = '<div class="schedule-class-picker-loading text-center text-muted"><div class="spinner-border spinner-border-sm text-primary mb-2" role="status" aria-hidden="true"></div><div class="small">Loading classes...</div></div>';
            if (emptyEl) emptyEl.classList.add('d-none');
            if (searchEl) searchEl.value = '';
            if (subtitleEl) subtitleEl.textContent = 'Choose a class to review saved sessions.';
            const allowed = new Set(classIds.map((id) => String(id || '').trim()).filter(Boolean));
            try {
                let items = await fetchInstructorClassesForPerson(person.id);
                items = items.filter((item) => allowed.has(String(item?.id || '').trim()));
                allowed.forEach((cid) => {
                    if (items.some((item) => String(item?.id || '').trim() === cid)) return;
                    const ctx = resolveScheduleStageClassContextForId(cid);
                    items.push({
                        id: cid,
                        title: ctx?.classLabel || cid,
                        lifecycle: ctx?.lifecycle || {},
                        cycleEndDate: ctx?.cycleEndDate || '',
                        cycleStartDate: ctx?.cycleStartDate || '',
                        registrationMode: ctx?.registrationMode || ''
                    });
                });
                items = sortScheduleClassPickerItemsForDisplay(items, {});
                scheduleStageClassPickerItems = items;
                if (!items.length) {
                    listEl.innerHTML = '';
                    if (emptyEl) emptyEl.classList.remove('d-none');
                } else {
                    if (emptyEl) emptyEl.classList.add('d-none');
                    const allItem = classIds.length > 1 ? renderScheduleClassPickerAllClassesItem() : '';
                    listEl.innerHTML = `${allItem}${items.map((item) => renderScheduleClassPickerItem(item)).join('')}`;
                }
                showScheduleClassPickerModal();
            } catch (err) {
                scheduleClassPickerPickHandler = null;
                if (typeof deps.uiAlert === 'function') deps.uiAlert(err.message || 'Unable to load classes.', 'Review class schedule', { icon: 'error' });
            }
        }

        async function openReviewClassScheduleModal(options = {}) {
            if (window.SessionEnrollmentCalendarModal?.isOpen?.()) return;
            const filterNoEnrollmentOnly = options?.filterNoEnrollmentOnly === true;
            reviewClassScheduleOpenOptions = { filterNoEnrollmentOnly };
            const alertTitle = filterNoEnrollmentOnly
                ? 'Sessions with no enrollment'
                : 'Review class schedule';
            const person = deps.activeSchedulePerson();
            if (!person?.id) {
                if (typeof deps.uiAlert === 'function') {
                    deps.uiAlert('Load a teacher schedule before reviewing class sessions.', alertTitle, { icon: 'info' });
                }
                return;
            }
            if (!deps.scheduleState.loadedPersonIds.has(person.id)) {
                if (typeof deps.uiAlert === 'function') {
                    deps.uiAlert('Load the schedule first, then review class sessions.', alertTitle, { icon: 'info' });
                }
                return;
            }
            const classIds = filterNoEnrollmentOnly
                ? collectClassIdsWithNoEnrollmentSavedSessions(person.id)
                : collectClassIdsWithSavedSessions(person.id);
            if (!classIds.length) {
                const message = filterNoEnrollmentOnly
                    ? 'No saved sessions without expected enrollment in the loaded date range.'
                    : 'No saved class sessions in the loaded date range.';
                if (typeof deps.uiAlert === 'function') deps.uiAlert(message, alertTitle, { icon: 'info' });
                return;
            }
            const filterId = String(deps.scheduleState.activeClassFilterId || '').trim();
            if (filterId && classIds.includes(filterId)) {
                scheduleStageClassContext = resolveScheduleStageClassContextForId(filterId);
                await openReviewClassScheduleForCurrentClass();
                return;
            }
            if (classIds.length === 1) {
                scheduleStageClassContext = resolveScheduleStageClassContextForId(classIds[0]);
                await openReviewClassScheduleForCurrentClass();
                return;
            }
            scheduleClassPickerPickHandler = () => {
                void openReviewClassScheduleForCurrentClass();
            };
            await openReviewClassScheduleClassPicker(classIds);
        }

        async function openReviewStagedSessionsModal() {
            if (window.SessionEnrollmentCalendarModal?.isOpen?.()) return;
            const person = deps.activeSchedulePerson();
            if (!person?.id) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert('Load a teacher schedule before reviewing staged sessions.', 'Review staged sessions', { icon: 'info' });
                return;
            }
            if (!deps.scheduleState.loadedPersonIds.has(person.id)) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert('Load the schedule first, then review staged sessions.', 'Review staged sessions', { icon: 'info' });
                return;
            }
            const classIds = collectDraftClassIdsForPerson(person.id);
            if (!classIds.length) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert('There are no staged sessions to review.', 'Review staged sessions', { icon: 'info' });
                return;
            }
            const filterId = String(deps.scheduleState.activeClassFilterId || '').trim();
            if (filterId && classIds.includes(filterId)) {
                scheduleStageClassContext = resolveScheduleStageClassContextForId(filterId);
                openReviewStagedSessionsForCurrentClass();
                return;
            }
            if (classIds.length === 1) {
                scheduleStageClassContext = resolveScheduleStageClassContextForId(classIds[0]);
                openReviewStagedSessionsForCurrentClass();
                return;
            }
            await openReviewStagedSessionsClassPicker(classIds);
        }
    
        async function commitScheduleStageCreate() {
            if (!scheduleStageContext || !scheduleStageClassContext?.classId) return;
            const tpsaDates = (Array.isArray(scheduleStageContext.tpsaAvailabilityDates)
                ? scheduleStageContext.tpsaAvailabilityDates
                : []).map((d) => String(d || '').trim()).filter(Boolean);
            if (tpsaDates.length) {
                const stageStartTime = readScheduleStageStartTime();
                if (!stageStartTime) {
                    if (typeof deps.uiAlert === 'function') deps.uiAlert('Choose a session start time.', 'Stage Sessions', { icon: 'info' });
                    return;
                }
                const form = readScheduleStageFormValues();
                if (!form.durationHours || form.durationHours <= 0) {
                    if (typeof deps.uiAlert === 'function') deps.uiAlert('Choose a session length.', 'Stage Sessions', { icon: 'info' });
                    return;
                }
                const tpsaAnchor = readScheduleStageStartDate() || scheduleStageContext.date;
                if (!(await assertScheduleStageWithinDisplayHours(stageStartTime, form.durationHours, tpsaAnchor))) {
                    return;
                }
                const buildFn = global.MasterScheduleEnrollStudents?.buildStagedSessionsFromTpsaDates;
                if (typeof buildFn !== 'function') {
                    if (typeof deps.uiAlert === 'function') deps.uiAlert('Unable to build staged sessions.', 'Stage Sessions', { icon: 'warning' });
                    return;
                }
                const sessions = buildFn({
                    displayDates: tpsaDates,
                    holidayDates: scheduleStageContext.tpsaHolidayDates,
                    skipHolidays: scheduleStageContext.tpsaSkipHolidays === true,
                    startTime: stageStartTime,
                    durationMinutes: Math.round(form.durationHours * 60)
                }, {
                    classId: scheduleStageClassContext.classId,
                    classLabel: scheduleStageClassContext.classLabel
                });
                if (!sessions.length) {
                    if (typeof deps.uiAlert === 'function') {
                        deps.uiAlert('No sessions could be staged for the availability dates.', 'Stage Sessions', { icon: 'warning' });
                    }
                    return;
                }
                const stagedPaddingOptions = typeof deps.getStagedViewPaddingRangeOptions === 'function'
                    ? deps.getStagedViewPaddingRangeOptions()
                    : {};
                const paddedRange = deps.scheduleCalendarCore?.computeStagedSessionsViewRange
                    ? deps.scheduleCalendarCore.computeStagedSessionsViewRange(sessions, { ...stagedPaddingOptions })
                    : { startDate: tpsaDates[0], endDate: tpsaDates[tpsaDates.length - 1] };
                const attemptId = createStagingAttemptId();
                const sessionsWithAttempt = sessions.map((row) => ({ ...row, stagingAttemptId: attemptId }));
                const stagingAttempts = [createDraftBatch({
                    attemptId,
                    classId: scheduleStageClassContext.classId,
                    classLabel: scheduleStageClassContext.classLabel,
                    stageParams: {
                        durationHours: form.durationHours,
                        startTime: stageStartTime,
                        tpsaAvailabilityDates: tpsaDates
                    },
                    sessionIds: sessions.map((row) => row.sessionId)
                })];
                hideScheduleStageModal();
                await openPartialStagedSessionsReviewModal({
                    sessionsToCreate: sessionsWithAttempt,
                    stagingAttempts,
                    startDate: paddedRange.startDate,
                    endDate: paddedRange.endDate,
                    viewRange: paddedRange,
                    applyToTimelineFirst: true,
                    onReviewClose: () => clearStagingPersonOverride()
                });
                return;
            }
            const form = readScheduleStageFormValues();
            if (!form.weekdays.length) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert('Select at least one weekday.', 'Stage Sessions', { icon: 'info' });
                return;
            }
            const anchorDate = form.startDate || readScheduleStageStartDate();
            if (!anchorDate) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert('Choose a start date.', 'Stage Sessions', { icon: 'info' });
                return;
            }
            if (scheduleStageContext) scheduleStageContext.date = anchorDate;
            const limitMode = deps.scheduleCalendarCore?.normalizeStageLimitMode
                ? deps.scheduleCalendarCore.normalizeStageLimitMode(form.limitMode)
                : (form.limitMode === 'throughDate' ? 'throughDate' : form.limitMode === 'weeks' ? 'weeks' : 'count');
            if (limitMode === 'throughDate') {
                if (!form.throughDate) {
                    if (typeof deps.uiAlert === 'function') deps.uiAlert('Choose a through date.', 'Stage Sessions', { icon: 'info' });
                    return;
                }
                if (form.throughDate < anchorDate) {
                    if (typeof deps.uiAlert === 'function') deps.uiAlert('Through date must be on or after the slot date.', 'Stage Sessions', { icon: 'info' });
                    return;
                }
            }
            if (limitMode === 'weeks') {
                const weekCount = Number(form.weekCount || 0);
                if (!Number.isFinite(weekCount) || weekCount < 1) {
                    if (typeof deps.uiAlert === 'function') deps.uiAlert('Choose how many weeks to stage.', 'Stage Sessions', { icon: 'info' });
                    return;
                }
            }
            const stageStartTimeForBounds = readScheduleStageStartTime();
            if (!stageStartTimeForBounds) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert('Choose a session start time.', 'Stage Sessions', { icon: 'info' });
                return;
            }
            if (!form.durationHours || form.durationHours <= 0) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert('Choose a session length.', 'Stage Sessions', { icon: 'info' });
                return;
            }
            if (!(await assertScheduleStageWithinDisplayHours(stageStartTimeForBounds, form.durationHours, anchorDate))) {
                return;
            }
            const editAttemptId = String(scheduleStageEditAttemptId || '').trim();
            if (editAttemptId) {
                const person = deps.activeSchedulePerson();
                if (person?.id) removeDraftBatchSessions(person.id, editAttemptId);
            }
            const createBtn = getScheduleStageModalEl()?.querySelector('#btn_sessionEnrollmentStageCreate');
            if (createBtn) {
                createBtn.disabled = true;
                createBtn.textContent = 'Creating...';
            }
            try {
                const count = readScheduleStageSessionCount();
                let projectedEnd = '';
                if (limitMode === 'throughDate') {
                    projectedEnd = form.throughDate;
                } else if (limitMode === 'weeks') {
                    projectedEnd = deps.scheduleCalendarCore?.resolveStageRangeEnd
                        ? deps.scheduleCalendarCore.resolveStageRangeEnd({
                            limitMode: 'weeks',
                            anchorDate,
                            weekCount: form.weekCount
                        })
                        : '';
                } else {
                    projectedEnd = deps.scheduleCalendarCore.addDaysIso(
                        anchorDate,
                        Math.max(2, Math.ceil(count / 2) + 1) * 7 + 14
                    );
                }
                let blockedDates = [];
                if (form.skipHolidays) {
                    if (!window.SessionEnrollmentCalendarModal) await deps.ensureSessionEnrollmentCalendarApi?.();
                    if (!window.SessionEnrollmentCalendarModal?.collectHolidayDatesForRange) {
                        await deps.uiAlert?.('Holiday dates could not load. Retry before staging.', 'Schedule');
                        return;
                    }
                    blockedDates = await window.SessionEnrollmentCalendarModal.collectHolidayDatesForRange(
                        anchorDate,
                        projectedEnd
                    );
                }
                const person = deps.activeSchedulePerson();
                const stageStartTime = readScheduleStageStartTime();
                if (scheduleStageContext) scheduleStageContext.startTime24 = stageStartTime;
                const genOptions = {
                    anchorDate,
                    startTime: stageStartTime,
                    durationHours: form.durationHours,
                    weekdays: form.weekdays,
                    limitMode,
                    enrollmentStart: anchorDate,
                    enrollmentEnd: projectedEnd,
                    blockedDates,
                    existingSessions: collectScheduleConflictSessionsForPerson(person?.id || ''),
                    scheduleDefaults: {
                        teacherId: person?.id || '',
                        teacherName: person?.name || ''
                    }
                };
                if (limitMode === 'count') genOptions.count = count;
                if (limitMode === 'weeks') genOptions.weekCount = form.weekCount;
                const result = deps.scheduleCalendarCore.generateRotatingWeekdaySessions(genOptions);
                const rangeEndLabel = limitMode === 'throughDate'
                    ? form.throughDate
                    : projectedEnd;
                if (isScheduleRangeLimitMode() && result.sessions.length) {
                    const lastDate = String(result.sessions[result.sessions.length - 1]?.date || '').trim();
                    if (lastDate && rangeEndLabel && lastDate < rangeEndLabel && typeof deps.uiAlert === 'function') {
                        await deps.uiAlert(
                            `Only sessions through ${lastDate} could be staged (target end ${rangeEndLabel}). Check holidays, conflicts, or limits.`,
                            'Stage Sessions',
                            { icon: 'warning' }
                        );
                    }
                }
                if (!result.sessions.length) {
                    if (typeof deps.uiAlert === 'function') {
                        const hint = limitMode === 'count'
                            ? 'No sessions could be generated. Adjust weekdays, count, or holiday settings.'
                            : 'No sessions could be generated. Adjust weekdays, date range, or holiday settings.';
                        deps.uiAlert(hint, 'Stage Sessions', { icon: 'warning' });
                    }
                    return;
                }
                const stagedPaddingOptions = typeof deps.getStagedViewPaddingRangeOptions === 'function'
                    ? deps.getStagedViewPaddingRangeOptions()
                    : {};
                const paddedRange = deps.scheduleCalendarCore.computeStagedSessionsViewRange(result.sessions, {
                    anchorDate,
                    ...stagedPaddingOptions
                });
                const startDate = paddedRange.startDate;
                const endDate = paddedRange.endDate;
                const stageParams = {
                    durationHours: form.durationHours,
                    weekdays: form.weekdays,
                    limitMode,
                    count: limitMode === 'count' ? count : undefined,
                    weekCount: limitMode === 'weeks' ? form.weekCount : undefined,
                    throughDate: limitMode === 'throughDate' ? form.throughDate : undefined,
                    skipHolidays: form.skipHolidays,
                    anchorDate,
                    startTime: scheduleStageContext.startTime24
                };
                scheduleStageClassContext.lastStageParams = stageParams;
                const attemptId = editAttemptId || createStagingAttemptId();
                const sessionsWithAttempt = result.sessions.map((row) => ({ ...row, stagingAttemptId: attemptId }));
                const stagingAttempts = [createDraftBatch({
                    attemptId,
                    classId: scheduleStageClassContext.classId,
                    classLabel: scheduleStageClassContext.classLabel,
                    stageParams,
                    sessionIds: result.sessions.map((row) => row.sessionId)
                })];
                scheduleStageEditAttemptId = '';
                hideScheduleStageModal();
                const isGroupClassCreateCommit = scheduleStageContext?.sessionGenerationFlow === 'groupClassCreateCommit';
                await openPartialStagedSessionsReviewModal({
                    sessionsToCreate: sessionsWithAttempt,
                    stagingAttempts,
                    startDate,
                    endDate,
                    viewRange: paddedRange,
                    applyToTimelineFirst: !isGroupClassCreateCommit,
                    commitOnApprove: isGroupClassCreateCommit,
                    viewPreset: isGroupClassCreateCommit ? 'week' : undefined
                });
            } finally {
                if (createBtn) {
                    createBtn.disabled = false;
                    createBtn.textContent = 'Create staged sessions';
                }
            }
        }
    
        async function confirmTpsaStageDismissFromEnrollQueue() {
            const message = 'Close without creating sessions? Unsaved staging choices will be lost. Enrollment drafts you already queued remain until you discard them from the enroll dialog.';
            if (typeof deps.uiConfirm === 'function') {
                return deps.uiConfirm(message, 'Discard staging changes', {
                    icon: 'warning',
                    cancelText: 'Keep editing',
                    confirmText: 'Discard',
                    confirmClass: 'btn-danger btn-md'
                });
            }
            return window.confirm(message);
        }

        function openScheduleStageModal(context) {
            if (!context) return;
            scheduleStageContext = { ...context, purpose: 'stageCreate' };
            const api = stageModalApi();
            if (!api?.open) return;
            const tpsaFromEnrollQueue = scheduleStageContext.tpsaFromEnrollQueue === true;
            api.configureStaging?.({
                onHide: () => { scheduleStageContext = null; },
                onPrimaryStaging: () => commitScheduleStageCreate(),
                onPrimaryError: (err) => {
                    if (typeof deps.uiAlert === 'function') {
                        deps.uiAlert(err?.message || 'Unable to create staged sessions.', 'Stage Sessions', { icon: 'error' });
                    }
                },
                syncHeader: () => syncScheduleStageContextHeader(),
                updatePreview: () => updateScheduleStageSessionPreview(),
                afterOpen: () => refreshScheduleStageClassMetadata().finally(() => {
                    if (scheduleStageContext?.enrollmentCapPrefill) {
                        applyScheduleStageEnrollmentCapPrefill(scheduleStageContext.enrollmentCapPrefill);
                    }
                    if (isScheduleRangeLimitMode()) {
                        updateScheduleStageSessionPreview().catch(() => {});
                    }
                }),
                onStartFieldChange: () => {
                    handleScheduleStageStartDateInputChange();
                    handleScheduleStageStartTimeInputChange();
                }
            });
            bindScheduleThroughDatePreviewDelegation();
            const durationHours = context.clearDurationWhenEmpty === true
                ? (Number(context.durationHours) > 0 ? nearestScheduleStageDurationChip(context.durationHours) : null)
                : nearestScheduleStageDurationChip(context.durationHours);
            const openOptions = {
                purpose: 'stageCreate',
                title: context.title || 'Stage sessions',
                primaryLabel: context.primaryLabel || global.SessionEnrollmentStageModal?.DEFAULT_PRIMARY_LABEL || 'Create staged sessions',
                date: context.date,
                startTime24: context.startTime24,
                startTimeLabel: context.startTimeLabel,
                allowEmptyStartTime: context.allowEmptyStartTime === true,
                durationHours,
                clearDurationWhenEmpty: context.clearDurationWhenEmpty === true,
                weekdays: Array.isArray(context.weekdays) ? context.weekdays : SCHEDULE_STAGE_DEFAULT_WEEKDAYS,
                count: context.count,
                limitMode: context.limitMode,
                weekCount: context.weekCount,
                throughDate: context.throughDate,
                skipHolidays: context.skipHolidays,
                prefill: context.prefill || context.enrollmentCapPrefill,
                skipClassMetadata: false
            };
            if (tpsaFromEnrollQueue) {
                openOptions.onDismissConfirm = () => confirmTpsaStageDismissFromEnrollQueue();
            }
            api.open(openOptions);
        }

        function handleScheduleBlockMoveComplete(update = {}) {
            const sessionId = String(update?.sessionId || '').trim();
            if (!sessionId) return;
            const block = document.querySelector(`[data-session-id="${sessionId}"][data-event-type="class_session"][data-schedule-editable="1"]`);
            if (block) {
                const event = deps.resolveScheduleContextEventFromTarget(block);
                if (event) {
                    const originalDate = String(event.date || '').trim();
                    const nextDate = String(update.date || '').trim();
                    const dateChanged = Boolean(nextDate && originalDate && nextDate !== originalDate);
                    if (dateChanged && !deps.canScheduleSessionChangeDate(event)) {
                        if (typeof deps.uiAlert === 'function') {
                            deps.uiAlert(deps.formatSessionManagementBlockerMessage(event, 'This session cannot be moved to another date.'), 'Move session', { icon: 'warning' });
                        }
                        deps.refreshScheduleActiveView();
                        return;
                    }
                    if (!deps.canScheduleSessionChangeTime(event)) {
                        if (typeof deps.uiAlert === 'function') {
                            deps.uiAlert(deps.formatSessionManagementBlockerMessage(event, 'This session time cannot be changed.'), 'Move session', { icon: 'warning' });
                        }
                        deps.refreshScheduleActiveView();
                        return;
                    }
                    commitSavedSessionScheduleUpdate(event, {
                        date: update.date,
                        startTime: update.startTime,
                        endTime: update.endTime,
                        durationHours: update.durationHours
                    });
                    return;
                }
            }
            applyDraftSessionMove(update);
        }
    
        function handleScheduleBlockResizeComplete(update = {}) {
            const sessionId = String(update?.sessionId || '').trim();
            if (!sessionId) return;
            const block = document.querySelector(`[data-session-id="${sessionId}"][data-event-type="class_session"][data-schedule-editable="1"]`);
            if (block) {
                const event = deps.resolveScheduleContextEventFromTarget(block);
                if (event) {
                    if (!deps.canScheduleSessionChangeTime(event)) {
                        if (typeof deps.uiAlert === 'function') {
                            deps.uiAlert(deps.formatSessionManagementBlockerMessage(event, 'This session duration cannot be changed.'), 'Resize session', { icon: 'warning' });
                        }
                        deps.refreshScheduleActiveView();
                        return;
                    }
                    commitSavedSessionScheduleUpdate(event, {
                        date: update.date,
                        startTime: update.startTime,
                        endTime: update.endTime,
                        durationHours: update.durationHours
                    });
                    return;
                }
            }
            applyDraftSessionResize(update);
        }
    
        function isScheduleWeekGridDragMode(mode) {
            return mode === 'verticalTimeline' || mode === 'timeline';
        }

        function bindScheduleDragCreate(container, mode) {
            if (!container || !deps.scheduleCalendarCore?.bindCalendarDragCreate) return;
            const weekGridDragEnabled = isScheduleWeekGridDragMode(mode)
                && deps.canDragCreateSessions === true
                && (typeof deps.isScheduleOnScreenManageEnabled === 'function' ? deps.isScheduleOnScreenManageEnabled() === true : false);
            deps.scheduleCalendarCore.bindCalendarDragCreate(container, {
                enabled: weekGridDragEnabled,
                onDragComplete: openScheduleClassPickerModal,
                setSuppressGridClick: (value) => { deps.scheduleState.suppressGridClick = value === true; }
            });
            if (deps.scheduleCalendarCore.bindCalendarDragMove) {
                deps.scheduleCalendarCore.bindCalendarDragMove(container, {
                    enabled: weekGridDragEnabled,
                    blockSelector: deps.SCHEDULE_DRAGGABLE_BLOCK_SELECTOR,
                    canStartMove: (sessionId, block) => {
                        if (block?.closest?.('.session-cal-draft-resize-handle')) return false;
                        const ev = deps.resolveScheduleContextEventFromTarget(block) || resolveScheduleDraftEventFromTarget(block);
                        if (ev && !deps.isScheduleEventMutableUnderClassFocus(ev)) return false;
                        return true;
                    },
                    getConflictSessions: () => {
                        const person = deps.activeSchedulePerson();
                        return person?.id ? collectScheduleConflictSessionsForPerson(person.id) : [];
                    },
                    onMoveConflict: () => {
                        if (typeof deps.uiAlert === 'function') deps.uiAlert('That time slot conflicts with another session.', 'Move session', { icon: 'warning' });
                    },
                    onMoveOutOfWeek: () => {
                        if (typeof deps.uiAlert === 'function') {
                            deps.uiAlert('Drop the session on a day in the same week row. To move to another week, use Move from the session menu.', 'Move session', { icon: 'info' });
                        }
                        deps.refreshScheduleActiveView();
                    },
                    onMoveComplete: (update) => { handleScheduleBlockMoveComplete(update); }
                });
            }
            if (deps.scheduleCalendarCore.bindCalendarDragResize) {
                deps.scheduleCalendarCore.bindCalendarDragResize(container, {
                    enabled: weekGridDragEnabled,
                    canStartResize: (sessionId, block) => {
                        const ev = deps.resolveScheduleContextEventFromTarget(block) || resolveScheduleDraftEventFromTarget(block);
                        if (ev && !deps.isScheduleEventMutableUnderClassFocus(ev)) return false;
                        return true;
                    },
                    getConflictSessions: () => {
                        const person = deps.activeSchedulePerson();
                        return person?.id ? collectScheduleConflictSessionsForPerson(person.id) : [];
                    },
                    onResizeConflict: () => {
                        if (typeof deps.uiAlert === 'function') deps.uiAlert('That time slot conflicts with another session.', 'Resize session', { icon: 'warning' });
                    },
                    onResizeComplete: (update) => { handleScheduleBlockResizeComplete(update); }
                });
            }
        }
    
        let scheduleDraftContextEvent = null;
        let scheduleDraftContextSource = 'timeline';
        let scheduleDraftContextMenuSuppressDismissUntil = 0;
        let scheduleDraftAttemptPickerAction = null;
        let scheduleDraftAttemptPickerClassId = '';
        let scheduleDraftAttemptPickerSource = 'timeline';
        let scheduleDraftAttemptPickerModalInstance = null;
        let scheduleDraftEditSessionId = '';
        let scheduleDraftEditSource = 'timeline';
        let scheduleDraftMoveSessionId = '';
        let scheduleDraftMoveSource = 'timeline';
        let scheduleDraftMoveDurationHours = 0;
        let scheduleSessionEditOverlayMode = 'draft';
        let scheduleSavedSessionEditEvent = null;
        let scheduleDraftMenuBound = false;
        const scheduleSessionMutationTokens = new Map();
    
        function isScheduleSavedSessionWorkActive() {
            if (scheduleSessionEditOverlayMode !== 'saved' && scheduleSessionEditOverlayMode !== 'work') return false;
            const editOverlay = document.getElementById('scheduleDraftEditOverlay');
            const moveOverlay = document.getElementById('scheduleDraftMoveOverlay');
            return Boolean(
                (editOverlay && !editOverlay.classList.contains('d-none'))
                || (moveOverlay && !moveOverlay.classList.contains('d-none'))
                || document.body.classList.contains('is-schedule-draft-moving')
                || document.body.classList.contains('is-schedule-draft-resizing')
            );
        }
    
        function beginScheduleSessionMutation(sessionId) {
            const id = String(sessionId || '').trim();
            if (!id) return 0;
            const next = (scheduleSessionMutationTokens.get(id) || 0) + 1;
            scheduleSessionMutationTokens.set(id, next);
            return next;
        }
    
        function isLatestScheduleSessionMutation(sessionId, mutationToken) {
            const id = String(sessionId || '').trim();
            if (!id || mutationToken == null) return true;
            return scheduleSessionMutationTokens.get(id) === mutationToken;
        }
    
        function commitSavedSessionScheduleUpdate(event, {
            date,
            startTime,
            endTime,
            durationHours
        } = {}) {
            if (!event) return;
            const sessionId = String(event.sessionId || '').trim();
            if (!sessionId) return;
            const mutationToken = beginScheduleSessionMutation(sessionId);
            const lookupSessionDate = String(event.date || '').trim();
            const resolvedEnd = endTime || (deps.scheduleCalendarCore?.addDurationToTime
                ? deps.scheduleCalendarCore.addDurationToTime(startTime, durationHours || event.duration || 1)
                : startTime);
            deps.patchSavedClassSessionEventInState(
                { ...event, date: lookupSessionDate },
                {
                    date,
                    start: startTime,
                    end: resolvedEnd,
                    duration: durationHours
                }
            );
            deps.refreshScheduleActiveView();
            void deps.applySavedSessionScheduleUpdate({
                event,
                lookupSessionDate,
                date,
                startTime,
                endTime: resolvedEnd,
                durationHours,
                mutationToken
            });
        }
    
        function buildScheduleDraftResizeHandlesHtml() {
            return '<span class="session-cal-draft-resize-handle session-cal-draft-resize-handle-top" data-resize-edge="top" aria-hidden="true"></span>'
                + '<span class="session-cal-draft-resize-handle session-cal-draft-resize-handle-bottom" data-resize-edge="bottom" aria-hidden="true"></span>';
        }
    
        function resolveScheduleDraftEventFromTarget(target) {
            const block = target?.closest?.('[data-event-type="schedule_draft"][data-session-id]');
            if (!block) return null;
            const person = deps.activeSchedulePerson();
            if (!person?.id) return null;
            const sessionId = String(block.getAttribute('data-session-id') || '').trim();
            const events = deps.getScheduleEventsForPerson(person.id);
            return events.find((row) => row?.isDraft === true
                && !deps.isWorkSessionScheduleEvent?.(row)
                && String(row?.sessionId || row?.id || '').trim() === sessionId) || null;
        }

        function resolveActivityWorkDraftEventForDelete(sessionId) {
            const person = deps.activeSchedulePerson();
            const id = String(sessionId || '').trim();
            if (!person?.id || !id) return null;
            const events = deps.getScheduleEventsForPerson(person.id);
            return events.find((row) => deps.isWorkSessionScheduleEvent?.(row)
                && String(row?.sessionId || row?.id || '').trim() === id) || null;
        }
    
        function openScheduleDraftEditFromTarget(target, source = 'timeline') {
            const draftEvent = resolveScheduleDraftEventFromTarget(target);
            if (!draftEvent) return false;
            openScheduleDraftEditOverlay(draftEvent, source);
            return true;
        }
    
        function isScheduleDraftEditInteractionTarget(target) {
            return Boolean(
                target?.closest?.('.schedule-draft-select, [data-schedule-draft-select], .session-cal-draft-resize-handle')
            );
        }
    
        function hideScheduleDraftSessionContextMenu() {
            const menu = document.getElementById('scheduleDraftSessionContextMenu');
            if (!menu) return;
            menu.classList.add('d-none');
            menu.classList.remove('show');
            menu.setAttribute('aria-hidden', 'true');
            scheduleDraftContextEvent = null;
            scheduleDraftContextSource = 'timeline';
        }
    
        function renderScheduleDraftSessionContextMenuHeader(event) {
            const header = document.getElementById('scheduleDraftSessionContextMenuHeader');
            if (!header || !event) return;
            const title = deps.escapeHtml(deps.getEventTitle(event));
            const meta = [
                deps.escapeHtml(String(event?.date || '').trim()),
                deps.escapeHtml(deps.formatScheduleClockRange(event?.start, event?.end)),
                'Draft'
            ].filter((part) => part && part !== '—').join(' · ');
            header.innerHTML = `<div class="schedule-session-context-menu-title">${title}</div>${meta ? `<div class="schedule-session-context-menu-meta">${meta}</div>` : ''}`;
        }
    
        function setDraftManagePendingEnrollmentsVisibility(event, selectedIds, showManage) {
            const manageBtn = document.getElementById('btn_scheduleDraftContextManagePendingEnrollments');
            const manageBulkBtn = document.getElementById('btn_scheduleDraftContextManagePendingEnrollmentsBulk');
            [manageBtn, manageBulkBtn].forEach((btn) => {
                if (!btn) return;
                btn.classList.toggle('d-none', !showManage);
                btn.disabled = !showManage;
            });
        }

        function showScheduleDraftSessionContextMenu(event, mouseEvent, source = 'timeline') {
            const menu = document.getElementById('scheduleDraftSessionContextMenu');
            if (!menu || !event || event.isDraft !== true) return;
            scheduleDraftContextEvent = event;
            scheduleDraftContextSource = source === 'partialModal' ? 'partialModal' : 'timeline';
            const sessionId = String(event.sessionId || event.id || '').trim();
            const selectedIds = deps.getActiveDraftSelectionSet();
            const isBulkContext = selectedIds.size >= 2 && selectedIds.has(sessionId);
            const bulkSection = document.getElementById('scheduleDraftSessionContextMenuBulk');
            const bulkDivider = document.getElementById('scheduleDraftSessionContextMenuBulkDivider');
            const singleSection = document.getElementById('scheduleDraftSessionContextMenuSingle');
            const batchSection = document.getElementById('scheduleDraftSessionContextMenuBatch');
            const showManagePending = typeof deps.canManagePendingEnrollmentsForDraftContext === 'function'
                && deps.canManagePendingEnrollmentsForDraftContext(event, selectedIds);
            if (isBulkContext) {
                const header = document.getElementById('scheduleDraftSessionContextMenuHeader');
                if (header) {
                    header.innerHTML = `<div class="schedule-session-context-menu-title">${deps.escapeHtml(String(selectedIds.size))} staged sessions selected</div><div class="schedule-session-context-menu-meta">Edit or delete all selected staged sessions</div>`;
                }
                bulkSection?.classList.remove('d-none');
                bulkDivider?.classList.remove('d-none');
                singleSection?.classList.add('d-none');
                batchSection?.classList.add('d-none');
                document.getElementById('btn_scheduleDraftContextUnselectAllBulk')?.classList.toggle('d-none', selectedIds.size < 1);
                setDraftManagePendingEnrollmentsVisibility(event, selectedIds, showManagePending);
            } else {
                renderScheduleDraftSessionContextMenuHeader(event);
                bulkSection?.classList.add('d-none');
                bulkDivider?.classList.add('d-none');
                singleSection?.classList.remove('d-none');
                batchSection?.classList.remove('d-none');
                document.getElementById('btn_scheduleDraftContextUnselectAllBulk')?.classList.add('d-none');
                document.getElementById('btn_scheduleDraftContextUnselectAll')?.classList.toggle('d-none', selectedIds.size < 1);
                const passIds = deps.resolveStagingPassSessionIds(event, scheduleDraftContextSource);
                const passLabel = document.getElementById('scheduleDraftContextSelectPassLabel');
                const passBtn = document.getElementById('btn_scheduleDraftContextSelectPass');
                const passCount = passIds.length;
                if (passLabel) {
                    passLabel.textContent = passCount > 1
                        ? `Select this staging pass (${passCount})`
                        : 'Select this staging pass';
                }
                if (passBtn) {
                    passBtn.disabled = passCount === 0;
                    passBtn.classList.toggle('disabled', passCount === 0);
                    passBtn.setAttribute('aria-disabled', passCount === 0 ? 'true' : 'false');
                }
                setDraftManagePendingEnrollmentsVisibility(event, selectedIds, showManagePending);
            }
            const menuWidth = 280;
            const menuHeight = isBulkContext
                ? (showManagePending ? 160 : 120)
                : (showManagePending ? 260 : 220);
            const left = Math.min(mouseEvent.clientX, window.innerWidth - menuWidth - 8);
            const top = Math.min(mouseEvent.clientY, window.innerHeight - menuHeight - 8);
            if (menu.parentElement !== document.body) document.body.appendChild(menu);
            menu.style.position = 'fixed';
            menu.style.left = `${Math.max(8, left)}px`;
            menu.style.top = `${Math.max(8, top)}px`;
            menu.style.zIndex = '2200';
            menu.classList.remove('d-none');
            menu.classList.add('show');
            menu.setAttribute('aria-hidden', 'false');
            scheduleDraftContextMenuSuppressDismissUntil = Date.now() + 250;
        }
    
        function getScheduleDraftAttemptPickerModal() {
            const modalEl = document.getElementById('scheduleDraftAttemptPickerModal');
            if (!modalEl || !window.bootstrap?.Modal) return null;
            if (!scheduleDraftAttemptPickerModalInstance) {
                scheduleDraftAttemptPickerModalInstance = window.bootstrap.Modal.getOrCreateInstance(modalEl);
            }
            return scheduleDraftAttemptPickerModalInstance;
        }
    
        function synthesizeDraftBatchesFromEvents(personId, classId = '') {
            const drafts = Array.isArray(deps.scheduleState.draftEventsByPersonId?.[personId])
                ? deps.scheduleState.draftEventsByPersonId[personId]
                : [];
            const filterClassId = String(classId || '').trim();
            const classDrafts = drafts.filter((ev) => {
                if (ev?.isDraft !== true) return false;
                if (!filterClassId) return true;
                return String(ev?.classId || '').trim() === filterClassId;
            });
            if (!classDrafts.length) return [];
            const grouped = new Map();
            classDrafts.forEach((ev) => {
                const attemptKey = String(ev?.stagingAttemptId || ev?.classId || 'default').trim();
                if (!grouped.has(attemptKey)) grouped.set(attemptKey, []);
                grouped.get(attemptKey).push(ev);
            });
            return Array.from(grouped.entries()).map(([attemptKey, rows]) => {
                const first = rows[0] || {};
                const sessionIds = rows.map((row) => String(row?.sessionId || row?.id || '').trim()).filter(Boolean);
                const durationHours = Number(first?.duration || first?.scheduledDuration || 1);
                return createDraftBatch({
                    attemptId: attemptKey.startsWith('STAGE_') ? attemptKey : createStagingAttemptId(),
                    classId: String(first?.classId || filterClassId || '').trim(),
                    classLabel: String(first?.className || first?.classId || filterClassId || 'Class').trim(),
                    stageParams: {
                        durationHours,
                        anchorDate: String(first?.date || '').trim(),
                        startTime: String(first?.start || '').trim(),
                        count: sessionIds.length
                    },
                    sessionIds
                });
            });
        }
    
        function openScheduleDraftAttemptPicker(action, attempts, subtitle, classId = '', source = 'timeline') {
            const listEl = document.getElementById('scheduleDraftAttemptPickerList');
            const subtitleEl = document.getElementById('scheduleDraftAttemptPickerSubtitle');
            if (!listEl) return;
            scheduleDraftAttemptPickerAction = action;
            scheduleDraftAttemptPickerClassId = String(classId || '').trim();
            scheduleDraftAttemptPickerSource = source === 'partialModal' ? 'partialModal' : 'timeline';
            if (subtitleEl) subtitleEl.textContent = subtitle || 'Choose which staged session batch to update.';
            const person = deps.activeSchedulePerson();
            const drafts = Array.isArray(deps.scheduleState.draftEventsByPersonId?.[person?.id || ''])
                ? deps.scheduleState.draftEventsByPersonId[person.id]
                : [];
            listEl.innerHTML = attempts.map((batch) => {
                const attemptId = deps.escapeHtml(String(batch?.attemptId || '').trim());
                const label = deps.escapeHtml(formatStagingAttemptLabel(batch, drafts));
                return `<button type="button" class="list-group-item list-group-item-action" data-draft-attempt-id="${attemptId}">${label}</button>`;
            }).join('');
            getScheduleDraftAttemptPickerModal()?.show();
        }
    
        function resolveDraftAttemptsForContext(classId = '', source = scheduleDraftContextSource) {
            const person = deps.activeSchedulePerson();
            if (!person?.id) return [];
            const filterClassId = String(classId || '').trim();
            if (source === 'partialModal' && window.SessionEnrollmentCalendarModal?.getStagingAttempts) {
                const attempts = window.SessionEnrollmentCalendarModal.getStagingAttempts(filterClassId);
                if (attempts.length) return attempts;
            }
            const batches = getDraftBatchesForPerson(person.id, filterClassId);
            if (batches.length) return batches;
            return synthesizeDraftBatchesFromEvents(person.id, filterClassId);
        }
    
        function confirmDeleteDraftAttempt(attemptId, source = scheduleDraftContextSource) {
            if (source === 'partialModal' && window.SessionEnrollmentCalendarModal?.deleteStagedAttempt) {
                window.SessionEnrollmentCalendarModal.deleteStagedAttempt(attemptId);
                return;
            }
            deleteDraftAttempt(attemptId);
        }
    
        async function promptDeleteDraftAttempt(attemptId, source = scheduleDraftContextSource) {
            const id = String(attemptId || '').trim();
            if (!id) return;
            const ok = await deps.uiConfirm('Delete all staged sessions in this batch?', 'Delete all staged', {
                icon: 'warning',
                cancelText: 'Cancel',
                confirmText: 'Delete',
                confirmClass: 'btn-danger btn-md'
            });
            if (ok) confirmDeleteDraftAttempt(id, source);
        }
    
        function openScheduleStageModalForBatchEdit(batch) {
            if (!batch?.stageParams) return;
            const params = batch.stageParams;
            scheduleStageEditAttemptId = String(batch.attemptId || '').trim();
            scheduleStageClassContext = scheduleStageClassContext || {};
            openScheduleStageModal({
                date: String(params.anchorDate || '').trim(),
                startTime24: String(params.startTime || '').trim(),
                startTimeLabel: deps.scheduleCalendarCore?.formatClockTime
                    ? deps.scheduleCalendarCore.formatClockTime(params.startTime)
                    : String(params.startTime || '').trim(),
                durationHours: nearestScheduleStageDurationChip(params.durationHours)
            });
            const modalEl = getScheduleStageModalEl();
            modalEl?.querySelectorAll('[data-stage-duration]').forEach((btn) => {
                const hours = Number(btn.getAttribute('data-stage-duration'));
                btn.classList.toggle('active', hours === nearestScheduleStageDurationChip(params.durationHours));
            });
            modalEl?.querySelectorAll('[data-stage-weekday]').forEach((btn) => {
                const dow = Number(btn.getAttribute('data-stage-weekday'));
                btn.classList.toggle('active', (params.weekdays || []).includes(dow));
            });
            const editLimitMode = deps.scheduleCalendarCore?.normalizeStageLimitMode
                ? deps.scheduleCalendarCore.normalizeStageLimitMode(params.limitMode)
                : (String(params.limitMode || 'count').trim() === 'throughDate' ? 'throughDate' : 'count');
            setScheduleStageLimitMode(editLimitMode);
            if (editLimitMode === 'throughDate') {
                const throughInput = modalEl?.querySelector('#sessionEnrollmentStageThroughDate');
                if (throughInput) throughInput.value = String(params.throughDate || '').trim();
            } else if (editLimitMode === 'weeks') {
                const api = stageModalApi();
                if (typeof api?.syncWeeksDisplay === 'function') {
                    api.syncWeeksDisplay(Number(params.weekCount || 4));
                }
            } else {
                syncScheduleStageCountDisplay(Number(params.count || 4));
            }
            const skipEl = modalEl?.querySelector('#sessionEnrollmentStageSkipHolidays');
            if (skipEl) skipEl.checked = params.skipHolidays === true;
        }
    
        function runScheduleDraftDeleteAll(event, source = 'timeline') {
            if (!event) return;
            const classId = String(event.classId || scheduleStageClassContext?.classId || '').trim();
            const attempts = resolveDraftAttemptsForContext(classId, source);
            if (!attempts.length) return;
            if (attempts.length === 1) {
                void promptDeleteDraftAttempt(attempts[0].attemptId, source);
                return;
            }
            openScheduleDraftAttemptPicker('delete', attempts, 'Choose which staged session batch to delete.', classId, source);
        }
    
        function runScheduleDraftEditAll(event, source = 'timeline') {
            if (!event) return;
            const classId = String(event.classId || scheduleStageClassContext?.classId || '').trim();
            const attempts = resolveDraftAttemptsForContext(classId, source);
            if (!attempts.length) return;
            if (attempts.length === 1) {
                if (source === 'partialModal' && window.SessionEnrollmentCalendarModal?.editStagedAttempt) {
                    window.SessionEnrollmentCalendarModal.editStagedAttempt(attempts[0].attemptId);
                } else {
                    openScheduleStageModalForBatchEdit(attempts[0]);
                }
                return;
            }
            openScheduleDraftAttemptPicker('edit', attempts, 'Choose which staged session batch to edit.', classId, source);
        }
    
        function hideScheduleDraftEditOverlay() {
            const overlay = document.getElementById('scheduleDraftEditOverlay');
            scheduleDraftEditSessionId = '';
            scheduleDraftEditSource = 'timeline';
            scheduleSessionEditOverlayMode = 'draft';
            scheduleSavedSessionEditEvent = null;
            if (!overlay) return;
            overlay.classList.remove('session-enrollment-stage-standalone');
            overlay.classList.add('d-none');
            overlay.classList.remove('show');
            overlay.style.display = 'none';
            overlay.setAttribute('aria-hidden', 'true');
            const errorEl = document.getElementById('scheduleDraftEditError');
            if (errorEl) {
                errorEl.classList.add('d-none');
                errorEl.textContent = '';
            }
        }
    
        function hideScheduleDraftMoveOverlay() {
            const overlay = document.getElementById('scheduleDraftMoveOverlay');
            scheduleDraftMoveSessionId = '';
            scheduleDraftMoveSource = 'timeline';
            scheduleDraftMoveDurationHours = 0;
            scheduleSessionEditOverlayMode = 'draft';
            scheduleSavedSessionEditEvent = null;
            if (!overlay) return;
            overlay.classList.remove('session-enrollment-stage-standalone');
            overlay.classList.add('d-none');
            overlay.classList.remove('show');
            overlay.style.display = 'none';
            overlay.setAttribute('aria-hidden', 'true');
            const errorEl = document.getElementById('scheduleDraftMoveError');
            if (errorEl) {
                errorEl.classList.add('d-none');
                errorEl.textContent = '';
            }
        }
    
        function openScheduleSavedSessionEditOverlay(event) {
            if (!event || !deps.isScheduledClassSessionForQuickEdit(event)) return;
            scheduleSessionEditOverlayMode = 'saved';
            scheduleSavedSessionEditEvent = event;
            openScheduleDraftEditOverlay(event, 'timeline');
        }

        function openScheduleWorkSessionEditOverlay(event) {
            if (!event || typeof deps.isScheduledWorkSessionScheduleEditable !== 'function'
                || !deps.isScheduledWorkSessionScheduleEditable(event)) return;
            scheduleSessionEditOverlayMode = 'work';
            scheduleSavedSessionEditEvent = event;
            scheduleDraftEditSessionId = String(event.activityEntryId || event.sessionId || event.id || '').trim();
            openScheduleDraftEditOverlay(event, 'timeline');
        }
    
        function openScheduleSavedSessionMoveOverlay(event) {
            if (!event || !deps.isScheduledClassSessionForQuickEdit(event)) return;
            scheduleSessionEditOverlayMode = 'saved';
            scheduleSavedSessionEditEvent = event;
            openScheduleDraftMoveOverlay(event, 'timeline');
        }
    
        function openScheduleDraftEditOverlay(event, source = 'timeline') {
            if (!event) return;
            const overlay = document.getElementById('scheduleDraftEditOverlay');
            if (!overlay) return;
            if (scheduleSessionEditOverlayMode !== 'saved' && scheduleSessionEditOverlayMode !== 'work') {
                scheduleSessionEditOverlayMode = 'draft';
                scheduleSavedSessionEditEvent = null;
            }
            scheduleDraftEditSessionId = String(
                scheduleSessionEditOverlayMode === 'work'
                    ? (event.activityEntryId || event.sessionId || event.id || '')
                    : (event.sessionId || event.id || '')
            ).trim();
            scheduleDraftEditSource = source === 'partialModal' ? 'partialModal' : 'timeline';
            const contextEl = document.getElementById('scheduleDraftEditOverlayContext');
            if (contextEl) {
                contextEl.textContent = `${deps.getEventTitle(event)} · ${String(event.date || '').trim()}`;
            }
            const dateEl = document.getElementById('scheduleDraftEditDate');
            const startEl = document.getElementById('scheduleDraftEditStartTime');
            const isWorkEdit = scheduleSessionEditOverlayMode === 'work';
            if (dateEl) {
                dateEl.value = String(event.date || '').trim();
                const canChangeDate = isWorkEdit
                    || scheduleSessionEditOverlayMode !== 'saved'
                    || deps.canScheduleSessionChangeDate(event);
                dateEl.disabled = !canChangeDate;
                dateEl.readOnly = !canChangeDate;
                dateEl.title = canChangeDate ? '' : 'This session cannot be moved to another date.';
            }
            if (startEl) {
                startEl.value = String(event.start || '').trim();
                const canChangeTime = isWorkEdit
                    || scheduleSessionEditOverlayMode !== 'saved'
                    || deps.canScheduleSessionChangeTime(event);
                startEl.disabled = !canChangeTime;
                startEl.readOnly = !canChangeTime;
                startEl.title = canChangeTime ? '' : 'This session time cannot be changed.';
            }
            const errorEl = document.getElementById('scheduleDraftEditError');
            if (errorEl) {
                errorEl.classList.add('d-none');
                errorEl.textContent = '';
            }
            const durationHours = nearestScheduleStageDurationChip(event.duration || event.scheduledDuration || 1);
            setActiveScheduleDraftEditDurationChip(durationHours);
            overlay.classList.add('session-enrollment-stage-standalone');
            if (overlay.parentElement !== document.body) {
                document.body.appendChild(overlay);
            }
            overlay.classList.remove('d-none');
            overlay.classList.add('show');
            overlay.style.display = 'flex';
            overlay.setAttribute('aria-hidden', 'false');
        }
    
        function openScheduleDraftMoveOverlay(event, source = 'timeline') {
            if (!event) return;
            const overlay = document.getElementById('scheduleDraftMoveOverlay');
            if (!overlay) return;
            if (scheduleSessionEditOverlayMode !== 'saved') {
                scheduleSessionEditOverlayMode = 'draft';
                scheduleSavedSessionEditEvent = null;
            }
            scheduleDraftMoveSessionId = String(event.sessionId || event.id || '').trim();
            scheduleDraftMoveSource = source === 'partialModal' ? 'partialModal' : 'timeline';
            scheduleDraftMoveDurationHours = Number(event.duration || event.scheduledDuration || event.durationHours || 0);
            const contextEl = document.getElementById('scheduleDraftMoveOverlayContext');
            if (contextEl) {
                contextEl.textContent = `${deps.getEventTitle(event)} · ${String(event.date || '').trim()}`;
            }
            const dateEl = document.getElementById('scheduleDraftMoveDate');
            const startEl = document.getElementById('scheduleDraftMoveStartTime');
            if (dateEl) {
                dateEl.value = String(event.date || '').trim();
                const canChangeDate = scheduleSessionEditOverlayMode !== 'saved' || deps.canScheduleSessionChangeDate(event);
                dateEl.disabled = !canChangeDate;
                dateEl.readOnly = !canChangeDate;
                dateEl.title = canChangeDate ? '' : 'This session cannot be moved to another date.';
            }
            if (startEl) {
                startEl.value = String(event.start || event.startTime || '').trim();
                const canChangeTime = scheduleSessionEditOverlayMode !== 'saved' || deps.canScheduleSessionChangeTime(event);
                startEl.disabled = !canChangeTime;
                startEl.readOnly = !canChangeTime;
                startEl.title = canChangeTime ? '' : 'This session time cannot be changed.';
            }
            const errorEl = document.getElementById('scheduleDraftMoveError');
            if (errorEl) {
                errorEl.classList.add('d-none');
                errorEl.textContent = '';
            }
            overlay.classList.add('session-enrollment-stage-standalone');
            if (overlay.parentElement !== document.body) {
                document.body.appendChild(overlay);
            }
            overlay.classList.remove('d-none');
            overlay.classList.add('show');
            overlay.style.display = 'flex';
            overlay.setAttribute('aria-hidden', 'false');
        }
    
        function readScheduleDraftMoveFormValues() {
            return {
                date: String(document.getElementById('scheduleDraftMoveDate')?.value || '').trim(),
                startTime: String(document.getElementById('scheduleDraftMoveStartTime')?.value || '').trim()
            };
        }
    
        function applyScheduleDraftMoveOverlay() {
            const sessionId = String(scheduleDraftMoveSessionId || '').trim();
            if (!sessionId) return;
            const values = readScheduleDraftMoveFormValues();
            const errorEl = document.getElementById('scheduleDraftMoveError');
            if (!values.date || !values.startTime) {
                if (errorEl) {
                    errorEl.textContent = 'Date and start time are required.';
                    errorEl.classList.remove('d-none');
                }
                return;
            }
            const durationHours = Number(scheduleDraftMoveDurationHours || 0) || nearestScheduleStageDurationChip(1);
            const endTime = deps.scheduleCalendarCore?.addDurationToTime
                ? deps.scheduleCalendarCore.addDurationToTime(values.startTime, durationHours)
                : values.startTime;
            const movePayload = {
                sessionId,
                date: values.date,
                startTime: values.startTime,
                endTime,
                durationHours
            };
            if (scheduleSessionEditOverlayMode === 'saved' && scheduleSavedSessionEditEvent) {
                const originalDate = String(scheduleSavedSessionEditEvent.date || '').trim();
                if (values.date !== originalDate && !deps.canScheduleSessionChangeDate(scheduleSavedSessionEditEvent)) {
                    if (errorEl) {
                        errorEl.textContent = deps.formatSessionManagementBlockerMessage(scheduleSavedSessionEditEvent, 'This session cannot be moved to another date.');
                        errorEl.classList.remove('d-none');
                    }
                    return;
                }
                if (!deps.canScheduleSessionChangeTime(scheduleSavedSessionEditEvent)) {
                    if (errorEl) {
                        errorEl.textContent = deps.formatSessionManagementBlockerMessage(scheduleSavedSessionEditEvent, 'This session time cannot be changed.');
                        errorEl.classList.remove('d-none');
                    }
                    return;
                }
                commitSavedSessionScheduleUpdate(scheduleSavedSessionEditEvent, {
                    date: values.date,
                    startTime: values.startTime,
                    endTime,
                    durationHours
                });
                return;
            }
            let ok = false;
            if (scheduleDraftMoveSource === 'partialModal' && window.SessionEnrollmentCalendarModal?.moveStagedSession) {
                ok = window.SessionEnrollmentCalendarModal.moveStagedSession(sessionId, movePayload) !== false;
            } else {
                ok = applyDraftSessionMove(movePayload);
            }
            if (ok) {
                hideScheduleDraftMoveOverlay();
                return;
            }
            if (errorEl) {
                errorEl.textContent = 'That time slot conflicts with another session.';
                errorEl.classList.remove('d-none');
            }
        }
    
        function readScheduleDraftEditFormValues() {
            const overlay = document.getElementById('scheduleDraftEditOverlay');
            const durationBtn = overlay?.querySelector('[data-draft-edit-duration].active');
            return {
                date: String(document.getElementById('scheduleDraftEditDate')?.value || '').trim(),
                startTime: String(document.getElementById('scheduleDraftEditStartTime')?.value || '').trim(),
                durationHours: Number(durationBtn?.getAttribute('data-draft-edit-duration') || 1)
            };
        }
    
        function applyScheduleDraftEditOverlay() {
            const values = readScheduleDraftEditFormValues();
            const errorEl = document.getElementById('scheduleDraftEditError');
            if (!values.date || !values.startTime) {
                if (errorEl) {
                    errorEl.textContent = 'Date and start time are required.';
                    errorEl.classList.remove('d-none');
                }
                return;
            }
            if (scheduleSessionEditOverlayMode === 'work' && scheduleSavedSessionEditEvent
                && typeof deps.applyWorkSessionAssigneeScheduleUpdate === 'function') {
                const endTime = deps.scheduleCalendarCore?.addDurationToTime
                    ? deps.scheduleCalendarCore.addDurationToTime(values.startTime, values.durationHours)
                    : values.startTime;
                void deps.applyWorkSessionAssigneeScheduleUpdate({
                    event: scheduleSavedSessionEditEvent,
                    date: values.date,
                    startTime: values.startTime,
                    endTime,
                    durationHours: values.durationHours,
                    errorElementId: 'scheduleDraftEditError'
                }).then((ok) => {
                    if (ok) hideScheduleDraftEditOverlay();
                });
                return;
            }
            const sessionId = String(scheduleDraftEditSessionId || '').trim();
            if (!sessionId) return;
            if (scheduleSessionEditOverlayMode === 'saved' && scheduleSavedSessionEditEvent) {
                const originalDate = String(scheduleSavedSessionEditEvent.date || '').trim();
                if (values.date !== originalDate && !deps.canScheduleSessionChangeDate(scheduleSavedSessionEditEvent)) {
                    if (errorEl) {
                        errorEl.textContent = deps.formatSessionManagementBlockerMessage(scheduleSavedSessionEditEvent, 'This session cannot be moved to another date.');
                        errorEl.classList.remove('d-none');
                    }
                    return;
                }
                if (!deps.canScheduleSessionChangeTime(scheduleSavedSessionEditEvent)) {
                    if (errorEl) {
                        errorEl.textContent = deps.formatSessionManagementBlockerMessage(scheduleSavedSessionEditEvent, 'This session time cannot be changed.');
                        errorEl.classList.remove('d-none');
                    }
                    return;
                }
                const endTime = deps.scheduleCalendarCore?.addDurationToTime
                    ? deps.scheduleCalendarCore.addDurationToTime(values.startTime, values.durationHours)
                    : values.startTime;
                commitSavedSessionScheduleUpdate(scheduleSavedSessionEditEvent, {
                    date: values.date,
                    startTime: values.startTime,
                    endTime,
                    durationHours: values.durationHours
                });
                return;
            }
            let ok = false;
            if (scheduleDraftEditSource === 'partialModal' && window.SessionEnrollmentCalendarModal?.editStagedSession) {
                ok = window.SessionEnrollmentCalendarModal.editStagedSession(sessionId, values) !== false;
            } else {
                ok = applyDraftSessionEdit(sessionId, values);
            }
            if (ok) hideScheduleDraftEditOverlay();
        }
    
        let scheduleDraftBulkEditSource = 'timeline';
    
        function hideScheduleDraftBulkEditOverlay() {
            const overlay = document.getElementById('scheduleDraftBulkEditOverlay');
            scheduleDraftBulkEditSource = 'timeline';
            if (!overlay) return;
            overlay.classList.remove('session-enrollment-stage-standalone');
            overlay.classList.add('d-none');
            overlay.classList.remove('show');
            overlay.style.display = 'none';
            overlay.setAttribute('aria-hidden', 'true');
            const errorEl = document.getElementById('scheduleDraftBulkEditError');
            if (errorEl) {
                errorEl.classList.add('d-none');
                errorEl.textContent = '';
            }
        }
    
        function openScheduleDraftBulkEditOverlay(source = 'timeline') {
            const selectedEvents = deps.getSelectedDraftEvents();
            if (selectedEvents.length < 2) return;
            const overlay = document.getElementById('scheduleDraftBulkEditOverlay');
            if (!overlay) return;
            scheduleDraftBulkEditSource = source === 'partialModal' ? 'partialModal' : 'timeline';
            const contextEl = document.getElementById('scheduleDraftBulkEditOverlayContext');
            if (contextEl) {
                contextEl.textContent = `${selectedEvents.length} staged session(s) selected`;
            }
            const first = selectedEvents[0] || {};
            const startEl = document.getElementById('scheduleDraftBulkEditStartTime');
            const endEl = document.getElementById('scheduleDraftBulkEditEndTime');
            if (startEl) startEl.value = String(first.start || first.startTime || '').trim();
            if (endEl) endEl.value = String(first.end || first.endTime || '').trim();
            const errorEl = document.getElementById('scheduleDraftBulkEditError');
            if (errorEl) {
                errorEl.classList.add('d-none');
                errorEl.textContent = '';
            }
            overlay.classList.add('session-enrollment-stage-standalone');
            if (overlay.parentElement !== document.body) {
                document.body.appendChild(overlay);
            }
            overlay.classList.remove('d-none');
            overlay.classList.add('show');
            overlay.style.display = 'flex';
            overlay.setAttribute('aria-hidden', 'false');
        }
    
        function readScheduleDraftBulkEditFormValues() {
            return {
                startTime: String(document.getElementById('scheduleDraftBulkEditStartTime')?.value || '').trim(),
                endTime: String(document.getElementById('scheduleDraftBulkEditEndTime')?.value || '').trim()
            };
        }
    
        function validateBulkDraftSessionTimes(selectedEvents, values = {}) {
            const startTime = String(values.startTime || '').trim();
            const endTime = String(values.endTime || '').trim();
            if (!startTime || !endTime) {
                return { ok: false, message: 'Start time and end time are required.' };
            }
            const startMin = deps.timeToMinutes(startTime);
            const endMin = deps.timeToMinutes(endTime);
            if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) {
                return { ok: false, message: 'End time must be after start time.' };
            }
            const excludeIds = new Set(selectedEvents.map((ev) => String(ev?.sessionId || ev?.id || '').trim()).filter(Boolean));
            const person = deps.activeSchedulePerson();
            if (!person?.id) return { ok: false, message: 'No active schedule person.' };
            const allConflicts = collectScheduleConflictSessionsForPerson(person.id);
            const conflictSessions = allConflicts.filter((row) => {
                const rowId = String(row?.sessionId || row?.id || '').trim();
                return !excludeIds.has(rowId);
            });
            for (const ev of selectedEvents) {
                const sessionId = String(ev?.sessionId || ev?.id || '').trim();
                const hasConflict = deps.scheduleCalendarCore?.checkScheduleTimeConflict?.({
                    date: ev.date,
                    startTime,
                    endTime,
                    sessions: conflictSessions,
                    excludeSessionId: sessionId
                });
                if (hasConflict) {
                    const title = deps.getEventTitle(ev);
                    const dateLabel = String(ev?.date || '').trim();
                    return {
                        ok: false,
                        message: `Conflict for ${title}${dateLabel ? ` on ${dateLabel}` : ''}. No changes were applied.`
                    };
                }
            }
            const durationHours = deps.scheduleCalendarCore?.computeDurationHoursFromTimes
                ? deps.scheduleCalendarCore.computeDurationHoursFromTimes(startTime, endTime)
                : Math.round(((endMin - startMin) / 60) * 100) / 100;
            return { ok: true, startTime, endTime, durationHours };
        }
    
        function applyBulkDraftSessionTimes(selectedEvents, values = {}, source = 'timeline') {
            const validation = validateBulkDraftSessionTimes(selectedEvents, values);
            if (!validation.ok) {
                if (typeof deps.uiAlert === 'function') deps.uiAlert(validation.message, 'Edit selected staged sessions', { icon: 'warning' });
                return false;
            }
            const { startTime, endTime, durationHours } = validation;
            if (source === 'partialModal' && window.SessionEnrollmentCalendarModal?.applyBulkStagedSessionTimes) {
                const ok = window.SessionEnrollmentCalendarModal.applyBulkStagedSessionTimes(
                    selectedEvents.map((ev) => String(ev?.sessionId || ev?.id || '').trim()).filter(Boolean),
                    { startTime, endTime, durationHours }
                );
                if (ok) {
                    hideScheduleDraftBulkEditOverlay();
                    const person = deps.activeSchedulePerson();
                    if (person?.id) deps.scheduleState.selectedDraftSessionIdsByPersonId[person.id] = new Set();
                    deps.updateScheduleDraftSelectedControls();
                }
                return ok;
            }
            const person = deps.activeSchedulePerson();
            if (!person?.id) return false;
            const selectedIds = new Set(selectedEvents.map((ev) => String(ev?.sessionId || ev?.id || '').trim()).filter(Boolean));
            const drafts = Array.isArray(deps.scheduleState.draftEventsByPersonId?.[person.id])
                ? deps.scheduleState.draftEventsByPersonId[person.id]
                : [];
            deps.scheduleState.draftEventsByPersonId[person.id] = drafts.map((ev) => {
                const id = String(ev?.sessionId || ev?.id || '').trim();
                if (!selectedIds.has(id)) return ev;
                return {
                    ...ev,
                    start: startTime,
                    end: endTime,
                    duration: durationHours,
                    scheduledDuration: durationHours
                };
            });
            recomputeDraftOverlaps(person.id);
            deps.scheduleState.remoteUpdatePending = true;
            if (person?.id) deps.scheduleState.selectedDraftSessionIdsByPersonId[person.id] = new Set();
            hideScheduleDraftBulkEditOverlay();
            deps.refreshScheduleActiveView();
            syncPartialModalFromTimelineDrafts();
            return true;
        }
    
        function applyScheduleDraftBulkEditOverlay() {
            const selectedEvents = deps.getSelectedDraftEvents();
            if (selectedEvents.length < 2) return;
            const values = readScheduleDraftBulkEditFormValues();
            const errorEl = document.getElementById('scheduleDraftBulkEditError');
            const validation = validateBulkDraftSessionTimes(selectedEvents, values);
            if (!validation.ok) {
                if (errorEl) {
                    errorEl.textContent = validation.message;
                    errorEl.classList.remove('d-none');
                }
                return;
            }
            applyBulkDraftSessionTimes(selectedEvents, values, scheduleDraftBulkEditSource);
        }
    
        function buildStagedDeleteReviewEvents(selectedIds) {
            const person = deps.activeSchedulePerson();
            const drafts = person?.id
                ? (deps.scheduleState.draftEventsByPersonId?.[person.id] || [])
                : [];
            const idSet = new Set(selectedIds.map((id) => String(id || '').trim()).filter(Boolean));
            return drafts
                .filter((ev) => idSet.has(String(ev?.sessionId || ev?.id || '').trim()))
                .map((ev) => ({
                    classId: String(ev.classId || '').trim(),
                    sessionId: String(ev.sessionId || ev.id || '').trim(),
                    date: String(ev.date || '').trim(),
                    start: String(ev.start || ev.startTime || '').trim(),
                    end: String(ev.end || ev.endTime || '').trim(),
                    title: String(ev.classTitle || ev.title || ev.classLabel || 'Staged session').trim(),
                    isStaged: true,
                    isSessionDeletePreview: true,
                    selectable: false
                }))
                .filter((row) => row.sessionId && row.classId);
        }

        function applyStagedSessionDeletes(selectedIds, source) {
            if (source === 'partialModal' && window.SessionEnrollmentCalendarModal?.deleteSelectedStagedSessions) {
                window.SessionEnrollmentCalendarModal.deleteSelectedStagedSessions(selectedIds);
                const person = deps.activeSchedulePerson();
                if (person?.id) deps.scheduleState.selectedDraftSessionIdsByPersonId[person.id] = new Set();
                deps.updateScheduleDraftSelectedControls();
                return;
            }
            const person = deps.activeSchedulePerson();
            const classIds = new Set();
            if (person?.id) {
                selectedIds.forEach((sessionId) => {
                    const sid = String(sessionId || '').trim();
                    const match = (deps.scheduleState.draftEventsByPersonId?.[person.id] || [])
                        .find((ev) => String(ev?.sessionId || ev?.id || '').trim() === sid);
                    if (match?.classId) classIds.add(String(match.classId).trim());
                });
            }
            selectedIds.forEach((sessionId) => {
                deleteDraftSession(sessionId, { suppressRefresh: true });
            });
            if (person?.id) {
                deps.scheduleState.selectedDraftSessionIdsByPersonId[person.id] = new Set();
                recomputeDraftOverlaps(person.id);
                deps.scheduleState.remoteUpdatePending = true;
            }
            classIds.forEach((cid) => {
                if (typeof deps.prunePendingEnrollmentsForClass === 'function') deps.prunePendingEnrollmentsForClass(cid);
            });
            deps.refreshScheduleActiveView();
            syncPartialModalFromTimelineDrafts();
        }

        async function openStagedDeleteCalendarReview(selectedIds, source) {
            if (typeof deps.openSessionEnrollmentCalendar !== 'function') return false;
            const events = buildStagedDeleteReviewEvents(selectedIds);
            if (!events.length) return false;
            const classId = events[0].classId;
            const dates = events.map((row) => row.date).filter(Boolean).sort();
            const count = events.length;
            try {
                await deps.openSessionEnrollmentCalendar({
                    mode: 'scheduleReview',
                    reviewKind: 'delete',
                    viewPreset: 'fourWeeks',
                    paddingWeeksBefore: 2,
                    paddingWeeksAfter: 2,
                    classId,
                    classLabel: String(events[0]?.title || 'Staged sessions').trim(),
                    startDate: dates[0] || '',
                    endDate: dates.at(-1) || dates[0] || '',
                    anchorDate: dates[0] || '',
                    existingEvents: events,
                    deleteReviewPanelHtml: `<p class="small mb-0">${deps.escapeHtml(String(count))} staged session${count === 1 ? '' : 's'} will be removed from this schedule.</p>`,
                    deleteCanConfirm: true,
                    onSessionDeleteConfirm: () => {
                        applyStagedSessionDeletes(selectedIds, source);
                    }
                });
                return true;
            } catch (_) {
                return false;
            }
        }

        async function promptDeleteSelectedDraftSessions(source = 'timeline') {
            const selectedIds = Array.from(deps.getActiveDraftSelectionSet());
            if (!selectedIds.length) return;
            const openedReview = await openStagedDeleteCalendarReview(selectedIds, source);
            if (openedReview) return;
            const ok = await deps.uiConfirm(`Delete ${selectedIds.length} selected staged session(s)?`, 'Delete All', {
                icon: 'warning',
                cancelText: 'Cancel',
                confirmText: 'Delete',
                confirmClass: 'btn-danger btn-md'
            });
            if (!ok) return;
            applyStagedSessionDeletes(selectedIds, source);
        }
    
        function bindScheduleDraftSessionContextMenu() {
            if (scheduleDraftMenuBound) return;
            scheduleDraftMenuBound = true;
    
            document.getElementById('btn_scheduleDraftContextDelete')?.addEventListener('click', (clickEvent) => {
                clickEvent.preventDefault();
                const event = scheduleDraftContextEvent;
                const source = scheduleDraftContextSource;
                hideScheduleDraftSessionContextMenu();
                if (!event) return;
                const sessionId = String(event.sessionId || event.id || '').trim();
                if (source === 'partialModal' && window.SessionEnrollmentCalendarModal?.deleteStagedSession) {
                    window.SessionEnrollmentCalendarModal.deleteStagedSession(sessionId);
                } else {
                    deleteDraftSession(sessionId);
                }
            });
    
            document.getElementById('btn_scheduleDraftContextMoveSession')?.addEventListener('click', (clickEvent) => {
                clickEvent.preventDefault();
                const event = scheduleDraftContextEvent;
                const source = scheduleDraftContextSource;
                hideScheduleDraftSessionContextMenu();
                if (event) openScheduleDraftMoveOverlay(event, source);
            });
    
            document.getElementById('btn_scheduleDraftContextEdit')?.addEventListener('click', (clickEvent) => {
                clickEvent.preventDefault();
                const event = scheduleDraftContextEvent;
                const source = scheduleDraftContextSource;
                hideScheduleDraftSessionContextMenu();
                if (event) openScheduleDraftEditOverlay(event, source);
            });
    
            document.getElementById('btn_scheduleDraftContextSelect')?.addEventListener('click', (clickEvent) => {
                clickEvent.preventDefault();
                const event = scheduleDraftContextEvent;
                const source = scheduleDraftContextSource;
                hideScheduleDraftSessionContextMenu();
                if (event && typeof deps.openScheduleSessionBulkSelectModal === 'function') {
                    deps.openScheduleSessionBulkSelectModal(event, { mode: 'draft', source });
                }
            });

            function onScheduleDraftContextUnselectAll(clickEvent) {
                clickEvent.preventDefault();
                hideScheduleDraftSessionContextMenu();
                if (typeof deps.clearAllScheduleSelections === 'function') deps.clearAllScheduleSelections();
            }
            document.getElementById('btn_scheduleDraftContextUnselectAll')?.addEventListener('click', onScheduleDraftContextUnselectAll);
            document.getElementById('btn_scheduleDraftContextUnselectAllBulk')?.addEventListener('click', onScheduleDraftContextUnselectAll);

            document.getElementById('btn_scheduleDraftContextSelectPass')?.addEventListener('click', (clickEvent) => {
                clickEvent.preventDefault();
                const event = scheduleDraftContextEvent;
                const source = scheduleDraftContextSource;
                hideScheduleDraftSessionContextMenu();
                if (event) deps.selectDraftSessionsInStagingPass(event, source);
            });

            function openManagePendingEnrollmentsFromDraftMenu(clickEvent) {
                clickEvent.preventDefault();
                const event = scheduleDraftContextEvent;
                hideScheduleDraftSessionContextMenu();
                const classId = String(event?.classId || '').trim();
                if (!classId) return;
                if (typeof deps.openPendingEnrollmentManageModal === 'function') {
                    deps.openPendingEnrollmentManageModal(classId);
                }
            }

            document.getElementById('btn_scheduleDraftContextManagePendingEnrollments')?.addEventListener('click', openManagePendingEnrollmentsFromDraftMenu);
            document.getElementById('btn_scheduleDraftContextManagePendingEnrollmentsBulk')?.addEventListener('click', openManagePendingEnrollmentsFromDraftMenu);
    
            document.getElementById('btn_scheduleDraftContextDeleteAll')?.addEventListener('click', (clickEvent) => {
                clickEvent.preventDefault();
                const event = scheduleDraftContextEvent;
                const source = scheduleDraftContextSource;
                hideScheduleDraftSessionContextMenu();
                runScheduleDraftDeleteAll(event, source);
            });
    
            document.getElementById('btn_scheduleDraftContextEditAll')?.addEventListener('click', (clickEvent) => {
                clickEvent.preventDefault();
                const event = scheduleDraftContextEvent;
                const source = scheduleDraftContextSource;
                hideScheduleDraftSessionContextMenu();
                runScheduleDraftEditAll(event, source);
            });
    
            document.getElementById('btn_scheduleDraftContextEditAllSelected')?.addEventListener('click', (clickEvent) => {
                clickEvent.preventDefault();
                const source = scheduleDraftContextSource;
                hideScheduleDraftSessionContextMenu();
                openScheduleDraftBulkEditOverlay(source);
            });
    
            document.getElementById('btn_scheduleDraftContextDeleteAllSelected')?.addEventListener('click', (clickEvent) => {
                clickEvent.preventDefault();
                const source = scheduleDraftContextSource;
                hideScheduleDraftSessionContextMenu();
                void promptDeleteSelectedDraftSessions(source);
            });
    
            document.getElementById('scheduleDraftAttemptPickerList')?.addEventListener('click', (clickEvent) => {
                const btn = clickEvent.target.closest('[data-draft-attempt-id]');
                if (!btn) return;
                clickEvent.preventDefault();
                const attemptId = String(btn.getAttribute('data-draft-attempt-id') || '').trim();
                const action = scheduleDraftAttemptPickerAction;
                const pickerClassId = scheduleDraftAttemptPickerClassId;
                const pickerSource = scheduleDraftAttemptPickerSource;
                getScheduleDraftAttemptPickerModal()?.hide();
                scheduleDraftAttemptPickerAction = null;
                scheduleDraftAttemptPickerClassId = '';
                scheduleDraftAttemptPickerSource = 'timeline';
                if (!attemptId || !action) return;
                if (action === 'delete') {
                    void promptDeleteDraftAttempt(attemptId, pickerSource);
                    return;
                }
                const attempts = resolveDraftAttemptsForContext(pickerClassId, pickerSource);
                const batch = attempts.find((row) => String(row?.attemptId || '') === attemptId);
                if (!batch) return;
                if (pickerSource === 'partialModal' && window.SessionEnrollmentCalendarModal?.editStagedAttempt) {
                    window.SessionEnrollmentCalendarModal.editStagedAttempt(attemptId);
                } else {
                    openScheduleStageModalForBatchEdit(batch);
                }
            });
    
            document.getElementById('scheduleDraftMoveOverlay')?.addEventListener('click', (clickEvent) => {
                if (clickEvent.target.closest('[data-draft-move-dismiss]')) {
                    hideScheduleDraftMoveOverlay();
                    return;
                }
                if (clickEvent.target.closest('#btn_scheduleDraftMoveApply')) {
                    clickEvent.preventDefault();
                    applyScheduleDraftMoveOverlay();
                }
            });
    
            document.getElementById('scheduleDraftEditOverlay')?.addEventListener('click', (clickEvent) => {
                if (clickEvent.target.closest('[data-draft-edit-dismiss]')) {
                    hideScheduleDraftEditOverlay();
                    return;
                }
                if (clickEvent.target.closest('#btn_scheduleDraftEditApply')) {
                    clickEvent.preventDefault();
                    applyScheduleDraftEditOverlay();
                    return;
                }
                const durationBtn = clickEvent.target.closest('[data-draft-edit-duration]');
                if (durationBtn) {
                    setActiveScheduleDraftEditDurationChip(Number(durationBtn.getAttribute('data-draft-edit-duration') || 0));
                }
            });
    
            document.getElementById('scheduleDraftBulkEditOverlay')?.addEventListener('click', (clickEvent) => {
                if (clickEvent.target.closest('[data-draft-bulk-edit-dismiss]')) {
                    hideScheduleDraftBulkEditOverlay();
                    return;
                }
                if (clickEvent.target.closest('#btn_scheduleDraftBulkEditApply')) {
                    clickEvent.preventDefault();
                    applyScheduleDraftBulkEditOverlay();
                }
            });
    
            document.getElementById('btn_scheduleDraftBulkEditApply')?.addEventListener('click', (clickEvent) => {
                clickEvent.preventDefault();
                applyScheduleDraftBulkEditOverlay();
            });
    
            document.addEventListener('click', (clickEvent) => {
                if (Date.now() < scheduleDraftContextMenuSuppressDismissUntil) return;
                const menu = document.getElementById('scheduleDraftSessionContextMenu');
                if (!menu || menu.classList.contains('d-none')) return;
                if (clickEvent.target.closest('#scheduleDraftSessionContextMenu')) return;
                hideScheduleDraftSessionContextMenu();
            });
            document.addEventListener('scroll', hideScheduleDraftSessionContextMenu, true);
            document.addEventListener('keydown', (keyEvent) => {
                if (keyEvent.key === 'Escape') {
                    hideScheduleDraftSessionContextMenu();
                    hideScheduleDraftEditOverlay();
                    hideScheduleDraftMoveOverlay();
                    hideScheduleDraftBulkEditOverlay();
                }
            });
        }
    
        window.ScheduleDraftSessionMenu = {
            show: showScheduleDraftSessionContextMenu,
            hide: hideScheduleDraftSessionContextMenu,
            openEditOverlay: openScheduleDraftEditOverlay,
            openMoveOverlay: openScheduleDraftMoveOverlay,
            openBulkEditOverlay: openScheduleDraftBulkEditOverlay,
            formatAttemptLabel: formatStagingAttemptLabel,
            buildDraftSelectHtml: deps.scheduleDraftSelectHtml,
            toggleDraftSelection: deps.toggleDraftSessionSelection,
            isDraftSelected: deps.isDraftSessionSelected,
            getSelectedDraftIds: () => Array.from(deps.getActiveDraftSelectionSet()),
            clearDraftSelection: deps.clearActiveDraftSessionSelection,
            hasPendingDraftWork: deps.hasPendingDraftWorkForPerson,
            buildScheduleDraftEnrollmentBadge: deps.buildScheduleDraftEnrollmentBadge
        };
    
    return {
      bindScheduleDragCreate,
      resolveScheduleDraftEventFromTarget,
      bindScheduleDraftSessionContextMenu,
      commitScheduleDraftSessions,
      getScheduleStageModalEl,
      getDraftBatchesForPerson,
      syncPartialModalFromTimelineDrafts,
      isScheduleSavedSessionWorkActive,
      isLatestScheduleSessionMutation,
      buildScheduleDraftResizeHandlesHtml,
      openScheduleDraftEditFromTarget,
      isScheduleDraftEditInteractionTarget,
      showScheduleDraftSessionContextMenu,
      hideScheduleDraftEditOverlay,
      hideScheduleDraftMoveOverlay,
      openScheduleSavedSessionEditOverlay,
      openScheduleWorkSessionEditOverlay,
      openScheduleSavedSessionMoveOverlay,
      openReviewStagedSessionsModal,
      openReviewClassScheduleModal,
      openScheduleClassPickerForCallback,
      openScheduleStageModalForClass,
      openTeacherAvailabilityStagedReview,
      openTeacherAvailabilityTpsaStageFlow
    };
  }

  global.MasterScheduleViewerStaging = { install: installMasterScheduleStaging };
})(typeof window !== 'undefined' ? window : globalThis);
