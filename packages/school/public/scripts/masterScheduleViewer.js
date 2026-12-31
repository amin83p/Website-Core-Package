/* eslint-disable */
(function (global) {
  'use strict';

  function readMasterScheduleViewerConfig() {
    const el = document.getElementById('masterScheduleViewerConfig');
    if (!el) return {};
    try {
      return JSON.parse(el.textContent || '{}');
    } catch (_) {
      return {};
    }
  }

  document.addEventListener('DOMContentLoaded', () => {

    const cfg = readMasterScheduleViewerConfig();
    const canSelectAnyPerson = cfg.canSelectAnyPerson === true;
    const canDragCreateSessions = cfg.canDragCreateSessions === true;
    const canLoadAllSchedules = cfg.canLoadAllSchedules === true;
    const canDeleteClassSessions = cfg.canDeleteClassSessions === true;
    const canOpenRollingEnrollment = cfg.canOpenRollingEnrollment === true;
    const canAssignSessionReports = cfg.canAssignSessionReports === true;
    const canCreateClassFromTemplate = cfg.canCreateClassFromTemplate === true;
    const canManageActivityAssignees = cfg.canManageActivityAssignees === true;
    const initialScheduleRoles = Array.isArray(cfg.initialScheduleRoles) ? cfg.initialScheduleRoles : [];
    const initialDefaultRole = String(cfg.initialDefaultRole || '');
    const initialLockedPersonId = String(cfg.initialLockedPersonId || '');
    const initialLockedPersonName = String(cfg.initialLockedPersonName || '');
    const initialScheduleViewerPrefs = cfg.initialScheduleViewerPrefs && typeof cfg.initialScheduleViewerPrefs === 'object'
      ? cfg.initialScheduleViewerPrefs
      : {};
    const SCHEDULE_VIEWER_PREFS_API = String(cfg.api?.viewerPreferences || '/school/schedules/api/viewer-preferences');
    const SCHEDULE_COMMIT_STAGED_API = String(cfg.api?.commitStagedSessions || '/school/schedules/api/commit-staged-sessions');
    const SCHEDULE_COMMIT_STAGED_PRECHECK_API = String(cfg.api?.commitStagedSessionsPrecheck || '/school/schedules/api/commit-staged-sessions/precheck');
    const SCHEDULE_VALIDATE_PENDING_ENROLL_API = String(cfg.api?.validatePendingEnrollmentsCommit || '/school/schedules/api/enroll-students/validate-pending-commit');
    const SCHEDULE_EXECUTE_PENDING_ENROLL_API = String(cfg.api?.executePendingEnrollmentsCommit || '/school/schedules/api/enroll-students/execute-pending-commit');
    const SCHEDULE_COMMIT_TIMEOUT_MS = Number(cfg.constants?.commitTimeoutMs) || 120000;
    const SCHEDULE_DRAFT_BACKUP_KEY = String(cfg.constants?.draftBackupKey || 'schoolMasterViewer.scheduleDraftBackup');
    const SCHEDULE_UPDATE_CLASS_SESSION_SCHEDULE_API = String(cfg.api?.updateClassSessionSchedule || '/school/schedules/api/update-class-session-schedule');
    const SCHEDULE_PERSON_SESSION_MANAGEMENT_API = String(cfg.api?.personScheduleSessionManagement || '/school/schedules/api/person-schedule-session-management');
    const SCHEDULE_UPDATE_CLASS_SESSION_STATUS_API = String(cfg.api?.updateClassSessionStatus || '/school/schedules/api/update-class-session-status');
    const SCHEDULE_UPDATE_WORK_SESSION_SCHEDULE_API = String(cfg.api?.updateWorkSessionSchedule || '/school/schedules/api/update-work-session-schedule');
    const SCHEDULE_RELOCATE_WORK_SESSION_ASSIGNEE_API = String(cfg.api?.relocateWorkSessionAssigneeSchedule || '/school/schedules/api/relocate-work-session-assignee-schedule');
    const SCHEDULE_REMOVE_WORK_SESSION_ASSIGNEE_API = String(cfg.api?.removeWorkSessionAssigneeSchedule || '/school/schedules/api/remove-work-session-assignee-schedule');
    const SCHEDULE_BULK_UPDATE_WORK_SESSION_ASSIGNEE_API = String(cfg.api?.bulkUpdateWorkSessionAssigneeTiming || '/school/schedules/api/bulk-update-work-session-assignee-timing');
    const canManageWorkSessionsFromSchedule = canDragCreateSessions && canManageActivityAssignees;
    const SCHEDULE_BULK_DELETE_SESSIONS_PREVIEW_API = String(cfg.api?.bulkDeleteSessionsPreview || '/school/schedules/api/bulk-delete-sessions/preview');
    const SCHEDULE_BULK_DELETE_SESSIONS_API = String(cfg.api?.bulkDeleteSessions || '/school/schedules/api/bulk-delete-sessions');
    const SCHEDULE_BULK_UPDATE_CLASS_SESSION_SCHEDULE_API = String(cfg.api?.bulkUpdateClassSessionSchedule || '/school/schedules/api/bulk-update-class-session-schedule');
    const SCHEDULE_REFRESH_SESSIONS_API = String(cfg.api?.refreshScheduleSessions || '/school/schedules/api/schedule-viewer/refresh-sessions');
    const SCHEDULE_DRAGGABLE_BLOCK_SELECTOR = String(cfg.constants?.draggableBlockSelector || '[data-event-type="schedule_draft"], .is-schedule-draft[data-session-id], [data-event-type="class_session"][data-schedule-editable="1"]');
    const scheduleCalendarCore = window.SessionCalendarCore;
    const TIMELINE_START_HOUR = scheduleCalendarCore?.TIMELINE_START_HOUR ?? 7;
    const TIMELINE_END_HOUR = scheduleCalendarCore?.TIMELINE_END_HOUR ?? 22;
    const TOTAL_MINUTES = (TIMELINE_END_HOUR - TIMELINE_START_HOUR) * 60;
    const DEFAULT_STAGED_VIEW_PADDING_WEEKS_BEFORE = 2;
    const DEFAULT_STAGED_VIEW_PADDING_WEEKS_AFTER = 2;
    const MAX_STAGED_VIEW_PADDING_WEEKS = 12;

    function timeToMinutes(timeStr) {
        if (scheduleCalendarCore) return scheduleCalendarCore.timeToMinutes(timeStr);
        if (!timeStr) return 0;
        const [h, m] = timeStr.split(':').map(Number);
        return (h * 60) + m;
    }

    function calculatePosition(startStr, endStr) {
        if (scheduleCalendarCore) return scheduleCalendarCore.calculatePosition(startStr, endStr);
        let startMin = timeToMinutes(startStr);
        let endMin = timeToMinutes(endStr);
        const timelineStartMin = TIMELINE_START_HOUR * 60;
        const timelineEndMin = TIMELINE_END_HOUR * 60;
        if (startMin < timelineStartMin) startMin = timelineStartMin;
        if (endMin > timelineEndMin) endMin = timelineEndMin;
        if (endMin <= startMin) endMin = startMin + 30;
        const leftPercent = ((startMin - timelineStartMin) / TOTAL_MINUTES) * 100;
        const widthPercent = ((endMin - startMin) / TOTAL_MINUTES) * 100;
        return { left: leftPercent, width: widthPercent, startMin, endMin };
    }

    function setActiveRangeChip(range) {
        if (global.SchoolDateRangeShortcuts) {
            global.SchoolDateRangeShortcuts.setActiveMenuOption(
                document.getElementById('scheduleDateRangeMenu'),
                range
            );
        }
    }

    const setDateRange = (start, end) => {
        document.getElementById('sch_startDate').value = start.toISOString().split('T')[0];
        document.getElementById('sch_endDate').value = end.toISOString().split('T')[0];
    };

    function isScheduleToolbarDateFieldFocused() {
        const active = document.activeElement;
        if (!active) return false;
        const id = String(active.id || '').trim();
        return id === 'sch_startDate' || id === 'sch_endDate';
    }

    function setDateRangeFromIso(startDate, endDate) {
        if (isScheduleToolbarDateFieldFocused()) return;
        const startEl = document.getElementById('sch_startDate');
        const endEl = document.getElementById('sch_endDate');
        const prevKey = scheduleHolidayRangeKey(startEl?.value || '', endEl?.value || '');
        const start = String(startDate || '').trim();
        const end = String(endDate || '').trim();
        if (startEl) startEl.value = start;
        if (endEl) endEl.value = end;
        const nextKey = scheduleHolidayRangeKey(start, end);
        if (nextKey && nextKey !== prevKey) {
            scheduleState.holidayRangeKey = '';
        }
    }

    function applyDefaultWeekRange() {
        const today = new Date();
        const day = today.getDay() || 7;
        const start = new Date(today);
        start.setHours(-24 * (day - 1));
        const end = new Date(start);
        end.setDate(start.getDate() + 6);
        setDateRange(start, end);
        setActiveRangeChip('week');
    }

    function applyDefaultAdminTwoWeekRange(anchor = '') {
        if (scheduleCalendarCore?.computeViewRange) {
            const range = scheduleCalendarCore.computeViewRange('twoWeeks', anchor || global.MasterScheduleViewerAdmin?.todayIso?.(cfg.orgTimeZone) || '');
            const startIso = String(range?.startDate || '').trim();
            const endIso = String(range?.endDate || '').trim();
            if (startIso && endIso) {
                setDateRangeFromIso(startIso, endIso);
                setActiveRangeChip('twoWeeks');
                return;
            }
        }
        const today = new Date();
        const day = today.getDay() || 7;
        const start = new Date(today);
        start.setHours(-24 * (day - 1));
        const end = new Date(start);
        end.setDate(start.getDate() + 13);
        setDateRange(start, end);
        setActiveRangeChip('twoWeeks');
    }

    function applyDefaultDateRangeForViewer() {
        if (canSelectAnyPerson) applyDefaultAdminTwoWeekRange();
        else applyDefaultWeekRange();
    }

    function measureScheduleWeekGridHostWidth(container) {
        const el = container || document.getElementById('visualDisplayArea');
        if (!el) return 0;
        return Math.max(0, el.clientWidth || el.offsetWidth || 0);
    }

    function resolveScheduleFortnightGutterWidth(narrowViewport) {
        if (narrowViewport) return SCHEDULE_MOBILE_TIME_GUTTER_WIDTH;
        return 76;
    }

    function readFortnightVisibleDayCount(container) {
        const fromDataset = Number(container?.dataset?.sessionVisibleDayCount || '');
        if (Number.isFinite(fromDataset) && fromDataset > 0) {
            return Math.max(1, Math.min(SCHEDULE_FORTNIGHT_DAY_COUNT, Math.floor(fromDataset)));
        }
        return SCHEDULE_FORTNIGHT_DAY_COUNT;
    }

    function computeAdminHorizontalFortnightTrackStep(eventsByDate, gridOptions = {}) {
        const core = scheduleCalendarCore;
        if (!core?.assignTracks || !core?.buildFortnightRangeBlocks) {
            return 42;
        }
        const viewRange = gridOptions.viewRange || {};
        const blockOptions = {
            filterStartDate: gridOptions.filterStartDate || viewRange.startDate,
            filterEndDate: gridOptions.filterEndDate || viewRange.endDate
        };
        const blocks = core.buildFortnightRangeBlocks(viewRange, blockOptions);
        if (!blocks.length) return 42;
        const bounds = {
            timelineStartHour: gridOptions.timelineStartHour,
            timelineEndHour: gridOptions.timelineEndHour
        };
        const filterEmptyDays = gridOptions.filterEmptyDays === true;
        const hideAllEmpty = gridOptions.fortnightHideAllEmptyDays === true;
        const fortnightOverhead = 118;
        const dayRowPad = 6;
        const available = Math.max(200, getScheduleFortnightRowHeight('timeline') - fortnightOverhead - 8);
        const minStep = 28;
        const maxStep = 64;

        const resolveDays = (week) => {
            if (hideAllEmpty) {
                return (Array.isArray(week.days) ? week.days : []).filter(
                    (day) => ((eventsByDate || {})[day?.date] || []).length > 0
                );
            }
            if (filterEmptyDays && core.filterWeekDaysForDisplay) {
                return core.filterWeekDaysForDisplay(week.days, eventsByDate, true);
            }
            return Array.isArray(week.days) ? week.days : [];
        };

        for (let step = maxStep; step >= minStep; step -= 1) {
            let fitsAllBlocks = true;
            let worstTotal = 0;
            blocks.forEach((week) => {
                let blockTotal = 0;
                resolveDays(week).forEach((day) => {
                    const dayEvents = ((eventsByDate || {})[day.date] || []).slice();
                    const tracks = core.assignTracks(dayEvents, bounds);
                    const trackCount = Math.max(1, tracks.length);
                    blockTotal += (trackCount * step) + dayRowPad;
                });
                worstTotal = Math.max(worstTotal, blockTotal);
                if (blockTotal > available) fitsAllBlocks = false;
            });
            if (fitsAllBlocks) {
                return step;
            }
        }
        return minStep;
    }

    function computeAdminFortnightFitDayWidth(container, dayCountOverride) {
        const narrowViewport = isScheduleNarrowViewport();
        const width = measureScheduleWeekGridHostWidth(container);
        const dayCount = Math.max(
            1,
            Math.min(
                SCHEDULE_FORTNIGHT_DAY_COUNT,
                Number(dayCountOverride) || readFortnightVisibleDayCount(container)
            )
        );
        if (!width) return { fits: true, dayWidth: SCHEDULE_MIN_DAY_WIDTH, available: 0, dayCount };
        const gutter = resolveScheduleFortnightGutterWidth(narrowViewport);
        const padding = narrowViewport ? 6 : 24;
        const minDay = SCHEDULE_FORTNIGHT_MIN_DAY_WIDTH;
        const available = Math.max(0, width - gutter - padding);
        const dayWidth = Math.max(minDay, Math.floor(available / dayCount));
        const fits = Math.floor(available / dayCount) >= minDay;
        return { fits, dayWidth, available, gutter, minDay, dayCount };
    }

    function readAdminWeekDisplaySpanFromPrefs(prefs = initialScheduleViewerPrefs) {
        const parsed = Number(prefs?.adminWeekDisplaySpan);
        return parsed === 7 ? 7 : 14;
    }

    function readAdminWeekDisplaySpan() {
        return scheduleState.adminWeekDisplaySpan === 7 ? 7 : 14;
    }

    function setAdminWeekDisplaySpan(span) {
        const next = Number(span) === 7 ? 7 : 14;
        if (readAdminWeekDisplaySpan() === next) return;
        scheduleState.adminWeekDisplaySpan = next;
        scheduleState.responsiveRangeBackup = null;
        void persistScheduleViewerPreferencesPartial({ adminWeekDisplaySpan: next }, { silent: true });
        scheduleAdminUi?.syncRange?.();
        refreshScheduleActiveView();
    }

    function adminFortnightRangeEligibleForMode(mode) {
        if (!canSelectAnyPerson) return false;
        if (readAdminWeekDisplaySpan() !== 14) return false;
        const viewMode = String(mode || normalizedScheduleViewMode() || '').trim();
        if (viewMode !== 'verticalTimeline' && viewMode !== 'timeline') return false;
        return estimateScheduleWeekCountForRange() >= 2;
    }

    function adminFortnightWouldFitAtCurrentWidth(container) {
        return computeAdminFortnightFitDayWidth(container).fits;
    }

    function shouldUseAdminFortnightRangeLayout(mode) {
        return adminFortnightRangeEligibleForMode(mode);
    }

    function readScheduleDateRangeMenuToken() {
        const menu = document.getElementById('scheduleDateRangeMenu');
        const active = menu?.querySelector('.dropdown-item.active, [data-range-option].active');
        return String(active?.dataset?.rangeOption || active?.dataset?.range || '').trim();
    }

    function syncResponsiveAdminScheduleRange() {
        if (isScheduleToolbarDateFieldFocused()) return false;
        if (!canSelectAnyPerson) return false;
        const mode = normalizedScheduleViewMode();
        if (mode !== 'verticalTimeline' && mode !== 'timeline') return false;
        if (adminFortnightRangeEligibleForMode(mode)) return false;
        const container = document.getElementById('visualDisplayArea');
        const days = scheduleRangeInclusiveDayCount();
        const fortnightWouldFit = adminFortnightWouldFitAtCurrentWidth(container);
        const shouldCollapseToSingleWeek = days > 7
            && adminFortnightRangeEligibleForMode(mode)
            && !fortnightWouldFit;
        if (shouldCollapseToSingleWeek) {
            if (!scheduleState.responsiveRangeBackup) {
                const range = getScheduleRange();
                scheduleState.responsiveRangeBackup = {
                    startDate: range.startDate,
                    endDate: range.endDate,
                    rangeChip: readScheduleDateRangeMenuToken() || 'twoWeeks'
                };
                const weekEnd = scheduleCalendarCore?.addDaysIso
                    ? scheduleCalendarCore.addDaysIso(range.startDate, 6)
                    : range.endDate;
                setDateRangeFromIso(range.startDate, weekEnd);
                return true;
            }
            return false;
        }
        if (scheduleState.responsiveRangeBackup && fortnightWouldFit) {
            const backup = scheduleState.responsiveRangeBackup;
            scheduleState.responsiveRangeBackup = null;
            setDateRangeFromIso(backup.startDate, backup.endDate);
            if (backup.rangeChip) setActiveRangeChip(backup.rangeChip);
            return true;
        }
        return false;
    }

    function resolveScheduleFortnightGridRange(range) {
        if (scheduleCalendarCore?.resolveFortnightGridSpan) {
            return scheduleCalendarCore.resolveFortnightGridSpan(range?.startDate, range?.endDate);
        }
        const filterStart = scheduleCalendarCore?.normalizeDateOnly?.(range?.startDate) || String(range?.startDate || '').trim();
        const filterEnd = scheduleCalendarCore?.normalizeDateOnly?.(range?.endDate) || String(range?.endDate || '').trim();
        return { startDate: filterStart, endDate: filterEnd };
    }

    function getSchedulePersonFetchRange() {
        const filter = getScheduleRange();
        if (!shouldUseAdminFortnightRangeLayout(normalizedScheduleViewMode())) {
            return { startDate: filter.startDate, endDate: filter.endDate };
        }
        return resolveScheduleFortnightGridRange(filter);
    }

    function estimateAdminFortnightRowCount() {
        const grid = resolveScheduleFortnightGridRange(getScheduleRange());
        if (!grid.startDate || !grid.endDate || !scheduleCalendarCore?.daysBetweenInclusive) {
            const days = scheduleRangeInclusiveDayCount();
            return Math.max(1, Math.ceil(days / 14));
        }
        const totalDays = scheduleCalendarCore.daysBetweenInclusive(grid.startDate, grid.endDate);
        return Math.max(1, Math.ceil(totalDays / 14));
    }

    function resolveScheduleGridWeekMetrics(weekCountOverride, mode) {
        const weekCount = Math.max(1, Number(weekCountOverride) || estimateScheduleWeekCountForRange());
        const fortnight = shouldUseAdminFortnightRangeLayout(mode);
        const layoutWeekRows = fortnight ? estimateAdminFortnightRowCount() : weekCount;
        return { weekCount, layoutWeekRows, fortnight };
    }

    function syncAdminFortnightRangeLayout(mode, container) {
        const el = container || document.getElementById('visualDisplayArea');
        if (!el) return;
        const fortnight = shouldUseAdminFortnightRangeLayout(mode);
        el.classList.toggle('schedule-week-grid-continuous-range', fortnight);
        el.classList.toggle('schedule-week-grid-fortnight-stack', fortnight);
        el.classList.remove('schedule-week-grid-duo-row');
    }

    function scheduleRangeInclusiveDayCount() {
        const range = getScheduleRange();
        if (!range.startDate || !range.endDate) return 7;
        if (scheduleCalendarCore?.daysBetweenInclusive) {
            return Math.max(1, scheduleCalendarCore.daysBetweenInclusive(range.startDate, range.endDate));
        }
        return 7;
    }

    const normalizeSessionStatus = (status) => String(status || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'scheduled';
    let sessionStatusMetaMap = new Map();
    function getStatusMeta(status) {
        const normalized = normalizeSessionStatus(status);
        return sessionStatusMetaMap.get(normalized) || null;
    }
    function formatStatusLabel(status) {
        const normalized = normalizeSessionStatus(status);
        if (normalized === 'approved_leave' || normalized === 'approved_leave_snapshot') return 'Approved Leave';
        const meta = getStatusMeta(status);
        if (meta?.label) return meta.label;
        return normalized.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    }
    function escapeHtml(value) {
        return String(value || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }
    function buildSessionCaseBadgeHtml(caseSummary) {
        if (!caseSummary || !caseSummary.hasCases) return '';
        const tone = String(caseSummary.badgeTone || 'muted').trim().toLowerCase();
        const classMap = {
            danger: 'bg-danger-subtle text-danger-emphasis border-danger-subtle',
            warning: 'bg-warning-subtle text-warning-emphasis border-warning-subtle',
            info: 'bg-info-subtle text-info-emphasis border-info-subtle',
            muted: 'bg-secondary-subtle text-secondary-emphasis border-secondary-subtle'
        };
        const label = caseSummary.badgeLabel || `${caseSummary.totalCount || 0} case(s)`;
        const title = [
            `Cases: ${caseSummary.totalCount || 0}`,
            `Active: ${caseSummary.activeCount || 0}`,
            `Urgent: ${caseSummary.urgentCount || 0}`,
            `Warning: ${caseSummary.warningCount || 0}`,
            `Info: ${caseSummary.infoCount || 0}`,
            `Resolved/closed: ${caseSummary.resolvedCount || 0}`
        ].join(' | ');
        return `<span class="badge border ms-1 ${classMap[tone] || classMap.muted}" title="${escapeHtml(title)}"><i class="bi bi-exclamation-diamond-fill me-1"></i>${escapeHtml(label)}</span>`;
    }
    function buildScheduleCoTeacherBadgesHtml(event, { inline = false } = {}) {
        if (String(event?.eventType || '').trim().toLowerCase() !== 'class_session') return '';
        if (event?.hasCoTeachers !== true) return '';
        const viewerIsCoTeacher = event.viewerIsSessionCoTeacher === true;
        const coTeacherTitle = viewerIsCoTeacher ? 'You are a co-teacher on this session' : 'Co-teacher on this session';
        const coTeacherIconClass = viewerIsCoTeacher ? 'text-primary' : 'text-secondary';
        const coTeacherIcon = `<span class="schedule-co-teacher-badge ${coTeacherIconClass}" title="${escapeHtml(coTeacherTitle)}" aria-label="${escapeHtml(coTeacherTitle)}"><i class="bi bi-people-fill" aria-hidden="true"></i></span>`;
        let paymentIcon = '';
        if (viewerIsCoTeacher) {
            const paid = event.viewerCoTeacherPaid !== false;
            const payTitle = paid ? 'Paid co-teacher' : 'Unpaid co-teacher';
            const payClass = paid ? 'text-success' : 'text-warning-emphasis';
            const payBi = paid ? 'bi-cash-coin' : 'bi-cash-stack';
            paymentIcon = `<span class="schedule-co-teacher-badge ${payClass}" title="${escapeHtml(payTitle)}" aria-label="${escapeHtml(payTitle)}"><i class="bi ${payBi}" aria-hidden="true"></i></span>`;
        }
        const layoutClass = inline ? 'schedule-co-teacher-badges schedule-co-teacher-badges--inline' : 'schedule-co-teacher-badges';
        return `<span class="${layoutClass}">${coTeacherIcon}${paymentIcon}</span>`;
    }

    function prefsHaveSavedWorkspace(prefs) {
        if (!prefs || typeof prefs !== 'object') return false;
        return Boolean(
            (Array.isArray(prefs.persons) && prefs.persons.length)
            || (prefs.startDate && prefs.endDate)
        );
    }

    function hasSavedDateRangePreference() {
        const prefs = initialScheduleViewerPrefs && typeof initialScheduleViewerPrefs === 'object'
            ? initialScheduleViewerPrefs
            : {};
        return Boolean(String(prefs.startDate || '').trim() && String(prefs.endDate || '').trim());
    }

    function updateScheduleDateRangeSaveButtonState() {
        const btn = document.getElementById('btn_saveScheduleDateRange');
        if (!btn) return;
        const saved = hasSavedDateRangePreference();
        btn.classList.toggle('is-saved', saved);
        btn.classList.toggle('is-unsaved', !saved);
        btn.setAttribute('aria-pressed', saved ? 'true' : 'false');
        btn.title = saved
            ? 'Saved date range — click to update or delete'
            : 'Save this date range for future visits';
    }

    function buildLockedPersonDateRangePayload(range) {
        const payload = {
            startDate: range.startDate,
            endDate: range.endDate
        };
        if (!canSelectAnyPerson && initialLockedPersonId) {
            const active = scheduleState.persons.find((person) => person.id === initialLockedPersonId)
                || scheduleState.persons[0]
                || null;
            payload.activePersonId = initialLockedPersonId;
            payload.persons = [{
                id: initialLockedPersonId,
                name: active?.name || initialLockedPersonName || initialLockedPersonId,
                selectedRole: String(active?.selectedRole || initialDefaultRole || '').trim()
            }];
        }
        return payload;
    }

    async function saveScheduleDateRangePreference() {
        const range = getScheduleRange();
        if (!validateScheduleToolbarDateFields().ok) {
            await uiAlert('Select a valid date range first.', 'Date range', { icon: 'info' });
            return false;
        }
        const payload = canSelectAnyPerson
            ? { ...buildScheduleWorkspacePayload(), startDate: range.startDate, endDate: range.endDate }
            : buildLockedPersonDateRangePayload(range);
        const saved = await putScheduleWorkspacePreferences(payload, { silent: true });
        if (!saved) return false;
        updateScheduleDateRangeSaveButtonState();
        await uiAlert('Date range saved for future visits.', 'Date range', { icon: 'success' });
        return true;
    }

    async function deleteSavedDateRangePreference() {
        const payload = { startDate: '', endDate: '' };
        const saved = await putScheduleWorkspacePreferences(payload, { silent: true });
        if (!saved) return false;
        await uiAlert('Saved date range removed. Future visits will use the current week until you save again.', 'Date range', { icon: 'success' });
        return true;
    }

    async function handleScheduleDateRangeSaveButtonClick() {
        if (hasSavedDateRangePreference()) {
            const choice = await uiDateRangeSaveOrDeleteChoice();
            if (!choice || choice === 'Cancel') return;
            if (choice === 'Delete') {
                await deleteSavedDateRangePreference();
                return;
            }
            if (choice === 'Save') {
                await saveScheduleDateRangePreference();
            }
            return;
        }
        await saveScheduleDateRangePreference();
    }

    function clampStagedViewPaddingWeeks(value, fallback) {
        const parsed = Number(value);
        if (!Number.isFinite(parsed)) return fallback;
        return Math.max(0, Math.min(MAX_STAGED_VIEW_PADDING_WEEKS, Math.floor(parsed)));
    }

    function readStagedViewPaddingFromPrefs(prefs = initialScheduleViewerPrefs) {
        const source = prefs && typeof prefs === 'object' ? prefs : {};
        return {
            paddingWeeksBefore: clampStagedViewPaddingWeeks(
                source.stagedViewPaddingWeeksBefore,
                DEFAULT_STAGED_VIEW_PADDING_WEEKS_BEFORE
            ),
            paddingWeeksAfter: clampStagedViewPaddingWeeks(
                source.stagedViewPaddingWeeksAfter,
                DEFAULT_STAGED_VIEW_PADDING_WEEKS_AFTER
            )
        };
    }

    function formatStagedViewPaddingLabel(padding = {}) {
        const before = clampStagedViewPaddingWeeks(
            padding.paddingWeeksBefore,
            DEFAULT_STAGED_VIEW_PADDING_WEEKS_BEFORE
        );
        const after = clampStagedViewPaddingWeeks(
            padding.paddingWeeksAfter,
            DEFAULT_STAGED_VIEW_PADDING_WEEKS_AFTER
        );
        return `${before} wk before · ${after} wk after`;
    }

    function getStagedViewPaddingRangeOptions(prefs = initialScheduleViewerPrefs) {
        return readStagedViewPaddingFromPrefs(prefs);
    }
    function isLeaveEvent(event) {
        const candidates = [
            event?.eventType,
            event?.targetType,
            event?.status,
            event?.role,
            event?.roleLabel
        ].map((value) => String(value || '').trim().toLowerCase());
        return candidates.some((value) => value === 'leave_request' || value === 'approved_leave' || value === 'approved_leave_snapshot' || value === 'leave');
    }
    function isReportScheduleEvent(event) {
        return String(event?.eventType || '').trim().toLowerCase() === 'report_task'
            || Boolean(String(event?.assignmentId || '').trim());
    }
    function isReadableScheduleReportTitle(value) {
        const text = String(value || '').trim();
        return Boolean(text) && !/^\d+$/.test(text);
    }
    function getScheduleReportClassLabel(event) {
        const className = String(event?.className || '').trim();
        const prefix = className.split('|')[0].trim();
        if (isReadableScheduleReportTitle(prefix)) return prefix;
        return '';
    }
    function getScheduleReportTitle(event) {
        const explicit = String(event?.reportTemplateTitle || event?.reportTitle || '').trim();
        if (isReadableScheduleReportTitle(explicit)) return explicit;
        const className = String(event?.className || '').trim();
        const match = className.match(/\|\s*Report:\s*(.+)$/i);
        if (match) {
            const candidate = String(match[1] || '').trim();
            if (isReadableScheduleReportTitle(candidate)) return candidate;
        }
        return 'Report';
    }
    function buildReportPriorityMarker(event) {
        if (!isReportScheduleEvent(event)) return '';
        const reportTitle = getScheduleReportTitle(event);
        return `<span class="report-priority-marker" role="img" aria-label="${escapeHtml(reportTitle)}" title="${escapeHtml(reportTitle)}"><i class="bi bi-stars" aria-hidden="true"></i></span>`;
    }
    function prepareEventsByDateForTimelineGrid(eventsByDate) {
        if (window.ScheduleEmbeddedReportUtils?.prepareEventsByDateForTimelineGrid) {
            return window.ScheduleEmbeddedReportUtils.prepareEventsByDateForTimelineGrid(eventsByDate);
        }
        return eventsByDate;
    }

    function buildEmbeddedReportBadgesHtml(reports) {
        const list = Array.isArray(reports) ? reports : [];
        if (!list.length) return '';
        const badges = list.map((report) => {
            const title = getScheduleReportTitle(report);
            const time = formatScheduleClockRange(report?.start, report?.end);
            const tip = time && time !== '-' ? `${title} (${time})` : title;
            const detailsUrl = String(report?.detailsUrl || '').trim();
            const inner = `<i class="bi bi-stars" aria-hidden="true"></i><span class="schedule-embedded-report-badge-label">${escapeHtml(title)}</span>`;
            if (detailsUrl) {
                return `<a class="schedule-embedded-report-badge" href="${escapeHtml(detailsUrl)}" target="_blank" rel="noopener" title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}">${inner}</a>`;
            }
            return `<span class="schedule-embedded-report-badge" title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}">${inner}</span>`;
        }).join('');
        return `<div class="schedule-embedded-reports">${badges}</div>`;
    }
    function getEmbeddedReportTooltipLine(event) {
        const reports = Array.isArray(event?.embeddedReports) ? event.embeddedReports : [];
        if (!reports.length) return '';
        return reports.map((report) => getScheduleReportTitle(report)).filter(Boolean).join(', ');
    }
    function buildScheduleEmbeddedReportsClass(event) {
        const reports = Array.isArray(event?.embeddedReports) ? event.embeddedReports : [];
        return reports.length ? ' has-embedded-reports' : '';
    }
    function getEventTitle(event) {
        const soloName = normalizeScheduleTooltipValue(event?.soloStudentName || event?.singleStudentName);
        const soloStudentId = String(event?.soloStudentId || '').trim();
        const soloPersonId = String(event?.soloStudentPersonId || '').trim();
        const readableSoloName = soloName && !isScheduleOpaqueLabel(soloName, soloStudentId, soloPersonId) ? soloName : '';
        const suppressSoloForPendingDraftEnrollment = event?.isDraft === true && stagedSessionHasPendingEnrollment(event);
        if (!suppressSoloForPendingDraftEnrollment && readableSoloName && (event?.isOneOnOneClass || event?.soloStudentId)) return readableSoloName;
        if (isReportScheduleEvent(event)) {
            const reportTitle = getScheduleReportTitle(event);
            const classLabel = getScheduleReportClassLabel(event);
            return classLabel ? `${classLabel} | ${reportTitle}` : reportTitle;
        }
        return String(event?.className || event?.title || event?.label || event?.classId || 'Schedule Item').trim();
    }

    function parseScheduleDepartmentCodeToken(label) {
        const raw = String(label || '').trim();
        if (!raw) return '';
        const first = raw.split(/\s+/)[0];
        if (/^[A-Za-z][A-Za-z0-9]{1,11}$/.test(first)) return first.toUpperCase();
        return '';
    }

    function resolveScheduleEventDepartmentLabel(event) {
        const fromEvent = String(event?.departmentCode || event?.deliveryDepartmentCode || '').trim();
        if (fromEvent) return fromEvent.toUpperCase();
        const classId = String(event?.classId || '').trim();
        if (classId) {
            const match = (scheduleState.activeClasses || []).find((row) => String(row?.id || '').trim() === classId);
            const fromClass = String(match?.departmentCode || '').trim();
            if (fromClass) return fromClass.toUpperCase();
        }
        const fromName = parseScheduleDepartmentCodeToken(event?.departmentName || event?.deliveryDepartmentName);
        if (fromName) return fromName;
        return '';
    }

    function resolveScheduleWorkSessionDepartmentName(event) {
        const name = normalizeScheduleTooltipValue(event?.departmentName || event?.deliveryDepartmentName);
        if (name) return name;
        const code = resolveScheduleEventDepartmentLabel(event);
        return code || '';
    }

    function resolveScheduleWorkSessionAssigneeClockRange(event) {
        const assigneeStart = normalizeScheduleTooltipValue(event?.assigneeStartTime || event?.assigneeStart);
        const assigneeEnd = normalizeScheduleTooltipValue(event?.assigneeEndTime || event?.assigneeEnd);
        if (assigneeStart || assigneeEnd) {
            return formatScheduleClockRange(assigneeStart, assigneeEnd);
        }
        const entryStart = normalizeScheduleTooltipValue(event?.entryStartTime || event?.sessionStartTime);
        const entryEnd = normalizeScheduleTooltipValue(event?.entryEndTime || event?.sessionEndTime);
        const blockStart = normalizeScheduleTooltipValue(event?.start || event?.startTime);
        const blockEnd = normalizeScheduleTooltipValue(event?.end || event?.endTime);
        if (entryStart && entryEnd && blockStart && blockEnd
            && (entryStart !== blockStart || entryEnd !== blockEnd)) {
            return formatScheduleClockRange(blockStart, blockEnd);
        }
        return formatScheduleClockRange(blockStart, blockEnd);
    }

    function resolveScheduleSoloStudentDisplayName(event) {
        if (event?.isDraft === true && stagedSessionHasPendingEnrollment(event)) return '';
        const rawName = normalizeScheduleTooltipValue(event?.soloStudentName || event?.singleStudentName);
        if (!rawName || isScheduleOpaqueLabel(rawName, event?.soloStudentId, event?.soloStudentPersonId)) return '';
        return rawName;
    }

    function resolveScheduleEventClassMaxCapacity(event) {
        const fromEvent = Number(event?.classMaxCapacity);
        if (fromEvent === 1) return 1;
        const classId = String(event?.classId || '').trim();
        if (!classId) return Number.NaN;
        const match = (scheduleState.activeClasses || []).find((row) => String(row?.id || '').trim() === classId);
        const cap = Number(match?.maxCapacity ?? match?.lifecycle?.maxCapacity);
        return Number.isFinite(cap) ? cap : Number.NaN;
    }

    function scheduleEventShowsOneOnOneStudentName(event) {
        if (event?.isOneOnOneClass === true) return true;
        if (Boolean(String(event?.soloStudentId || '').trim())) return true;
        return resolveScheduleEventClassMaxCapacity(event) === 1;
    }

    function scheduleEventIsRollingOneOnOneClassSession(event) {
        if (!isClassSessionScheduleEvent(event) || event?.isDraft === true) return false;
        if (!scheduleEventShowsOneOnOneStudentName(event)) return false;
        const classId = String(event?.classId || '').trim();
        if (!classId) return false;
        const match = (scheduleState.activeClasses || []).find((row) => String(row?.id || '').trim() === classId);
        const mode = String(match?.registrationMode || match?.lifecycle?.registrationMode || '').trim().toLowerCase();
        if (mode && mode !== 'rolling') return false;
        const cap = Number.isFinite(Number(match?.maxCapacity))
            ? Number(match.maxCapacity)
            : resolveScheduleEventClassMaxCapacity(event);
        return cap === 1;
    }

    function scheduleEventIsRollingGroupClassSession(event) {
        if (!isClassSessionScheduleEvent(event) || event?.isDraft === true) return false;
        if (scheduleEventIsRollingOneOnOneClassSession(event)) return false;
        if (scheduleEventShowsOneOnOneStudentName(event)) return false;
        const cap = resolveScheduleEventClassMaxCapacity(event);
        if (cap === 1) return false;
        const classId = String(event?.classId || '').trim();
        if (!classId) return false;
        const match = (scheduleState.activeClasses || []).find((row) => String(row?.id || '').trim() === classId);
        const mode = String(match?.registrationMode || match?.lifecycle?.registrationMode || '').trim().toLowerCase();
        if (mode && mode !== 'rolling') return false;
        return true;
    }

    function getScheduleEventCardDisplayTitle(event) {
        if (isReportScheduleEvent(event)) return getEventTitle(event);
        if (isClassSessionScheduleEvent(event) || event?.isDraft === true) {
            const dept = resolveScheduleEventDepartmentLabel(event);
            if (dept) return dept;
            const classLabel = String(event?.className || event?.title || '').trim();
            if (classLabel) return classLabel;
        }
        return getEventTitle(event);
    }

    function mapScheduleSliderToTrackStep(sliderValue) {
        const width = Math.max(SCHEDULE_MIN_DAY_WIDTH, Math.min(SCHEDULE_MAX_DAY_WIDTH, Math.round(Number(sliderValue) || SCHEDULE_DEFAULT_DAY_WIDTH)));
        const ratio = (width - SCHEDULE_MIN_DAY_WIDTH) / (SCHEDULE_MAX_DAY_WIDTH - SCHEDULE_MIN_DAY_WIDTH);
        return Math.round(72 + ratio * (132 - 72));
    }

    function readScheduleTrackStepFromSlider(widthOverride, mode = normalizedScheduleViewMode()) {
        const width = Number.isFinite(Number(widthOverride))
            ? Number(widthOverride)
            : readScheduleSliderValueForMode(mode);
        return mapScheduleSliderToTrackStep(width);
    }

    function applyHorizontalTimelineTrackLayout(container, trackStep) {
        if (!container) return false;
        const compact = container.classList.contains('schedule-horizontal-timeline-compact');
        const stepMin = compact ? 28 : 60;
        const step = Math.max(stepMin, Math.min(140, Math.round(Number(trackStep) || 76)));
        container.style.setProperty('--session-timeline-track-step', `${step}px`);
        const tracks = container.querySelectorAll('.session-cal-timeline-track');
        if (!tracks.length) return false;
        const dayRowMin = compact ? 26 : 72;
        const lanePad = compact ? 6 : 12;
        const topInset = compact ? 2 : 4;
        const blockMin = compact ? 22 : 48;
        const blockInset = compact ? 4 : 8;
        tracks.forEach((track) => {
            const blocks = track.querySelectorAll('.session-cal-positioned-horizontal');
            let maxTrackIndex = 0;
            blocks.forEach((block) => {
                const idx = Number(block.getAttribute('data-track-index'));
                const trackIndex = Number.isFinite(idx) ? idx : 0;
                maxTrackIndex = Math.max(maxTrackIndex, trackIndex);
                const blockHeight = Math.max(blockMin, step - blockInset);
                block.style.top = `${(trackIndex * step) + topInset}px`;
                block.style.height = `${blockHeight}px`;
                block.style.minHeight = `${blockHeight}px`;
            });
            const trackCount = Math.max(1, maxTrackIndex + 1);
            track.style.height = `${Math.max(dayRowMin, trackCount * step + lanePad)}px`;
        });
        return true;
    }
    function getEventDetailsUrl(event) {
        return String(event?.detailsUrl || '').trim() || (
            event?.sessionId && event?.classId
                ? `/school/classes/${encodeURIComponent(event.classId)}/sessions/${encodeURIComponent(event.sessionId)}`
                : ''
        );
    }

    function shouldOpenSessionOnClick(event) {
        if (!event || event.isDraft || canDragCreateSessions) return false;
        return Boolean(getEventDetailsUrl(event));
    }

    function buildScheduleSessionBlockClickHandler(event) {
        // Non-admin session open is handled by the visualArea click listener.
        if (!shouldOpenSessionOnClick(event)) return '';
        return '';
    }
    function mergeScheduleBlockLayoutStyle(layoutStyle, scan) {
        const scd = window.ScheduleCompletionDisplay;
        if (!scd || !scan) return layoutStyle;
        const statusStyle = scd.buildScheduleBlockStyle(scan);
        return statusStyle ? `${layoutStyle};${statusStyle}` : layoutStyle;
    }

    function scheduleEventRoleClass(event) {
        if (isLeaveEvent(event)) return 'event-leave';
        const roleText = String(event?.role || event?.roleLabel || event?.roles?.[0] || '').trim().toLowerCase();
        if (roleText.includes('staff')) return 'role-staff';
        if (roleText.includes('teacher')) return 'role-teacher';
        return 'role-student';
    }
    function isSchoolActivityScheduleEvent(event) {
        const type = String(event?.eventType || '').trim();
        return type === 'school_activity' || type === 'school_activity_draft';
    }

    function resolveSchoolActivityAttendanceChip(event) {
        if (!isSchoolActivityScheduleEvent(event)) return null;
        if (String(event?.evaluationType || '').trim().toLowerCase() === 'completion') return null;
        const status = String(event?.status || '').trim().toLowerCase();
        const map = {
            attended: { shortLabel: 'Attended', statusClass: 'status-attendance-attended', icon: 'bi-check-circle-fill' },
            absent: { shortLabel: 'Absent', statusClass: 'status-attendance-absent', icon: 'bi-x-circle-fill' },
            excused: { shortLabel: 'Excused', statusClass: 'status-attendance-excused', icon: 'bi-envelope-paper-fill' }
        };
        if (!map[status]) return null;
        const label = event?.statusLabel || map[status].shortLabel;
        return { ...map[status], label };
    }

    function scheduleStatusChip(event, statusMap, scan) {
        const resolvedScan = scan || (window.ScheduleCompletionDisplay ? window.ScheduleCompletionDisplay.resolveScheduleCompletionScan(event, statusMap) : null);
        const leaveEvent = isLeaveEvent(event);
        const activityAttendance = !event?.hasOverlap ? resolveSchoolActivityAttendanceChip(event) : null;
        const label = activityAttendance?.label || resolvedScan?.scanLabel || formatStatusLabel(event?.status);
        const shortLabel = event?.hasOverlap === true
            ? 'Overlap'
            : (activityAttendance
                ? activityAttendance.shortLabel
                : (leaveEvent ? 'Leave' : (label || (resolvedScan?.isComplete ? 'Done' : 'Pending'))));
        const statusClass = event?.hasOverlap
            ? 'status-overlap'
            : (activityAttendance
                ? activityAttendance.statusClass
                : (leaveEvent ? 'status-leave' : (resolvedScan?.isComplete ? 'status-complete' : 'status-pending')));
        const icon = event?.hasOverlap
            ? 'bi-exclamation-triangle-fill'
            : (activityAttendance
                ? activityAttendance.icon
                : (leaveEvent ? 'bi-airplane-fill' : (resolvedScan?.isComplete ? 'bi-check-circle-fill' : 'bi-clock-history')));
        return `<span class="schedule-status-chip ${statusClass}" style="${escapeHtml(resolvedScan?.badgeStyle || '')}" aria-label="${escapeHtml(label)}"><i class="bi ${escapeHtml(icon)}" aria-hidden="true"></i><span class="schedule-status-chip-label">${escapeHtml(shortLabel)}</span></span>`;
    }
    function normalizeScheduleTooltipValue(value) {
        const text = String(value ?? '').trim();
        if (!text || text === '[object Object]') return '';
        return text;
    }
    function scheduleSoloStudentHtml(event) {
        if (scheduleEventShowsOneOnOneStudentName(event)) return '';
        const name = resolveScheduleSoloStudentDisplayName(event);
        if (!name) return '';
        return `<div class="schedule-event-student"><i class="bi bi-person-check-fill" aria-hidden="true"></i><span>${escapeHtml(name)}</span></div>`;
    }
    function scheduleSessionSelectHtml(event, options = {}) {
        if (!canSelectAnyPerson) return '';
        const key = scheduleSessionSelectionKey(event);
        if (!key) return '';
        const selectionSet = getActiveScheduleSelectionSet();
        const checked = selectionSet.has(key);
        const disabled = !checked && !canSelectScheduleSession(event);
        const icon = checked ? 'bi-check-lg' : (disabled ? 'bi-x-lg' : 'bi-plus-lg');
        const stateClass = checked ? ' is-selected' : (disabled ? ' is-disabled' : '');
        const cornerTopRight = options?.corner === 'top-right';
        const cornerClass = cornerTopRight ? ' schedule-session-select--modal-tr' : '';
        const cornerStyle = cornerTopRight
            ? ' style="position:absolute;top:2px;right:2px;left:auto;bottom:auto;z-index:27"'
            : '';
        const isWork = isWorkSessionScheduleEvent(event);
        const title = checked
            ? 'Selected session'
            : (disabled
                ? (isWork ? 'Only blocks from the selected activity can be selected' : 'Only sessions from the selected class can be selected')
                : 'Select session');
        const activityAttr = isWork ? ` data-session-activity-id="${escapeHtml(event?.activityId || '')}"` : '';
        return `<label class="schedule-session-select${cornerClass}${stateClass}"${cornerStyle} title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}"><input type="checkbox" class="form-check-input" data-schedule-session-select data-session-key="${escapeHtml(key)}" data-session-class-id="${escapeHtml(event?.classId || '')}"${activityAttr} ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span class="schedule-session-select-icon"><i class="bi ${escapeHtml(icon)}" aria-hidden="true"></i></span></label>`;
    }
    function scheduleDraftSelectHtml(event) {
        if (!isScheduleOnScreenManageEnabled()) return '';
        if (event?.isDraft !== true && event?.isStaged !== true) return '';
        const sessionId = String(event?.sessionId || event?.id || '').trim();
        if (!sessionId) return '';
        const checked = getActiveDraftSelectionSet().has(sessionId);
        const icon = checked ? 'bi-check-lg' : 'bi-plus-lg';
        const stateClass = checked ? ' is-selected' : '';
        const title = checked ? 'Selected staged session' : 'Select staged session';
        return `<label class="schedule-session-select schedule-draft-select${stateClass}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}"><input type="checkbox" class="form-check-input" data-schedule-draft-select data-draft-session-id="${escapeHtml(sessionId)}" ${checked ? 'checked' : ''}><span class="schedule-session-select-icon"><i class="bi ${escapeHtml(icon)}" aria-hidden="true"></i></span></label>`;
    }
    function buildScheduleSelectionControlHtml(event, options = {}) {
        if (event?.isDraft === true || event?.isStaged === true) return scheduleDraftSelectHtml(event);
        return scheduleSessionSelectHtml(event, options);
    }
    function buildScheduleSessionSelectedClass(event) {
        if (event?.isDraft === true || event?.isStaged === true) {
            if (!isScheduleOnScreenManageEnabled()) return '';
            return isDraftSessionSelected(event) ? ' is-session-selected is-draft-selected' : '';
        }
        if (!canSelectAnyPerson) return '';
        const selectionKey = scheduleSessionSelectionKey(event);
        return selectionKey && getActiveScheduleSelectionSet().has(selectionKey) ? ' is-session-selected' : '';
    }
    function buildScheduleSessionUnselectableClass(event) {
        if (!canSelectAnyPerson) return '';
        if (event?.isDraft === true) return '';
        const selectionKey = scheduleSessionSelectionKey(event);
        return selectionKey && !canSelectScheduleSession(event) ? ' is-session-unselectable' : '';
    }
    function formatScheduleClockTime(timeStr, options = {}) {
        if (scheduleCalendarCore?.formatClockTime) return scheduleCalendarCore.formatClockTime(timeStr, options);
        return String(timeStr || '').trim() || '-';
    }

    function formatScheduleCardClockTime(timeStr) {
        return formatScheduleClockTime(timeStr, { alwaysShowMinutes: true, omitPeriod: true });
    }

    function formatScheduleClockRange(startStr, endStr) {
        if (scheduleCalendarCore?.formatClockTimeRange) return scheduleCalendarCore.formatClockTimeRange(startStr, endStr);
        const start = String(startStr || '').trim();
        const end = String(endStr || '').trim();
        if (!start && !end) return '-';
        if (!start) return end;
        if (!end) return start;
        return `${start} – ${end}`;
    }

    function buildScheduleEventTimeRangeHtml(startStr, endStr, event = null) {
        const start = formatScheduleCardClockTime(startStr);
        const end = formatScheduleCardClockTime(endStr);
        const rangeLabel = formatScheduleClockRange(startStr, endStr);
        const startHtml = escapeHtml(start || '-');
        const studentLine = event && scheduleEventShowsOneOnOneStudentName(event)
            ? resolveScheduleSoloStudentDisplayName(event)
            : '';
        const studentHtml = studentLine
            ? `<span class="schedule-event-time-student-line">${escapeHtml(studentLine)}</span>`
            : '';
        if (!end || end === start) {
            return `<span class="schedule-event-time-wrap"><span class="schedule-event-time schedule-event-time-stacked" aria-label="${escapeHtml(rangeLabel)}"><span class="schedule-event-time-start">${startHtml}</span></span>${studentHtml}</span>`;
        }
        return `<span class="schedule-event-time-wrap"><span class="schedule-event-time schedule-event-time-stacked" aria-label="${escapeHtml(rangeLabel)}"><span class="schedule-event-time-start">${startHtml}</span><span class="schedule-event-time-end">${escapeHtml(end)}</span></span>${studentHtml}</span>`;
    }

    function buildScheduleSessionTooltipSessionLabel(event) {
        if (isWorkSessionScheduleEvent(event)) {
            return resolveScheduleWorkSessionDepartmentName(event) || 'Activity';
        }
        if (!isClassSessionScheduleEvent(event) && event?.isDraft !== true) return getEventTitle(event);
        const classLabel = String(event?.className || event?.title || '').trim();
        const dept = resolveScheduleEventDepartmentLabel(event);
        return dept || classLabel || getEventTitle(event);
    }

    function buildScheduleEventTooltip(event, statusMap, scan) {
        const detailParts = [];
        const addDetail = (label, value) => {
            const cleaned = normalizeScheduleTooltipValue(value);
            if (cleaned) detailParts.push(`${label}: ${cleaned}`);
        };
        const role = isLeaveEvent(event) ? 'Approved Leave' : (event?.roleLabel || event?.role || event?.roles?.[0] || '');
        const time = isWorkSessionScheduleEvent(event)
            ? resolveScheduleWorkSessionAssigneeClockRange(event)
            : formatScheduleClockRange(event?.start, event?.end);
        const caseSummary = event?.caseSummary && typeof event.caseSummary === 'object'
            ? [
                event.caseSummary.hasCases === true ? 'Has cases' : '',
                event.caseSummary.openCount != null ? `Open: ${event.caseSummary.openCount}` : '',
                event.caseSummary.totalCount != null ? `Total: ${event.caseSummary.totalCount}` : ''
            ].filter(Boolean).join(' | ')
            : '';
        const isActivityEvent = isSchoolActivityScheduleEvent(event)
            || String(event?.targetType || '').trim() === 'activity';
        const hoursValue = isActivityEvent
            ? Number(event?.paidHours ?? event?.duration ?? 0)
            : Number(event?.duration ?? 0);
        if (isReportScheduleEvent(event)) {
            addDetail('Report', getScheduleReportTitle(event));
            const classLabel = getScheduleReportClassLabel(event);
            if (classLabel) addDetail('Class', classLabel);
        } else if (isWorkSessionScheduleEvent(event)) {
            const deptHeadline = resolveScheduleWorkSessionDepartmentName(event) || 'Activity';
            if (deptHeadline) detailParts.push(deptHeadline);
        } else {
            addDetail('Session', buildScheduleSessionTooltipSessionLabel(event));
            const embeddedReports = getEmbeddedReportTooltipLine(event);
            if (embeddedReports) addDetail('Reports', embeddedReports);
        }
        addDetail('Date', formatScheduleDateLabel(event?.date));
        addDetail('Time', time);
        if (Number.isFinite(hoursValue) && hoursValue > 0) {
            addDetail(isActivityEvent ? 'Paid hours' : 'Duration', `${hoursValue.toFixed(2)} h`);
        }
        addDetail('Status', scan?.scanLabel || formatStatusLabel(event?.status));
        addDetail('Role', role);
        addDetail('Person', event?.personName || event?.teacherName || event?.studentName);
        if (scheduleEventShowsOneOnOneStudentName(event)) {
            addDetail('Student', resolveScheduleSoloStudentDisplayName(event));
        }
        addDetail('Room', event?.room || event?.roomName || event?.location);
        addDetail('Cases', caseSummary);
        if (event?.hasOverlap) addDetail('Conflict', 'Overlaps another scheduled item');
        if (window.ScheduleCompletionDisplay && window.ScheduleCompletionDisplay.isMakeupRequiredDisplayEvent(event)) {
            addDetail('Make-up', window.ScheduleCompletionDisplay.MAKEUP_DISPLAY_TEXT);
        }
        if (event?.hasCoTeachers === true) {
            addDetail('Co-teachers', 'Yes');
            if (event.viewerIsSessionCoTeacher === true) {
                addDetail('Your co-teacher pay', event.viewerCoTeacherPaid !== false ? 'Paid' : 'Unpaid');
            }
        }
        return detailParts.join('\n');
    }
    function scheduleStatusTipStyle(event, statusMap) {
        if (isLeaveEvent(event)) return { bg: '#ffd43b', fg: '#4d3200', border: '#f59f00' };
        const meta = isWorkSessionScheduleEvent(event)
            ? global.ScheduleCompletionDisplay.workStatusColors(event.status, statusMap)
            : statusMap.get(normalizeSessionStatus(event?.status));
        return {
            bg: String(meta?.colorBg || '#0f172a').trim() || '#0f172a',
            fg: String(meta?.colorText || '#ffffff').trim() || '#ffffff',
            border: String(meta?.colorBorder || meta?.colorBg || '#0f172a').trim() || '#0f172a'
        };
    }
    function getEventCategoryLabels(event) {
        if (Array.isArray(event?.hourCategoryLabels) && event.hourCategoryLabels.length) {
            return event.hourCategoryLabels;
        }
        if (isLeaveEvent(event)) return ['Approved Leave'];

        const schoolRoles = new Set();
        const roleSources = [
            ...(Array.isArray(event?.roles) ? event.roles : []),
            event?.role,
            event?.roleLabel
        ];
        roleSources.forEach((value) => {
            String(value || '')
                .split('/')
                .map((part) => part.trim())
                .filter(Boolean)
                .forEach((part) => {
                    const normalized = String(part || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
                    const label = normalized === 'teacher' || normalized.includes('school_teacher')
                        ? 'Teacher'
                        : (normalized === 'student' || normalized.includes('school_student')
                            ? 'Student'
                            : (normalized === 'staff' || normalized.includes('school_staff') ? 'Staff' : ''));
                    if (label) schoolRoles.add(label);
                });
        });
        if (schoolRoles.size) return [...schoolRoles];

        const labels = [];
        [event?.roleLabel, event?.role].forEach((role) => {
            String(role || '')
                .split('/')
                .map((part) => part.trim())
                .filter(Boolean)
                .forEach((label) => {
                    if (label && !labels.includes(label)) labels.push(label);
                });
        });
        return labels.length ? labels : ['Schedule'];
    }
    function renderCategoryHourTotals(events) {
        const totals = new Map();
        (Array.isArray(events) ? events : []).forEach((event) => {
            if (event?.countsTowardHours === false) return;
            const duration = Number(event?.duration || 0);
            if (!Number.isFinite(duration) || duration <= 0) return;
            getEventCategoryLabels(event).forEach((label) => {
                totals.set(label, (totals.get(label) || 0) + duration);
            });
        });
        if (!totals.size) {
            return `<span class="schedule-hours-chip hours-category-teacher schedule-hours-chip--empty"><span class="schedule-hours-dot"></span><span>Teacher: 0.00 h</span></span>`;
        }
        const getCategoryClass = (label) => {
            const normalized = String(label || '').trim().toLowerCase();
            if (normalized.includes('leave')) return 'hours-category-leave';
            if (normalized.includes('teacher')) return 'hours-category-teacher';
            if (normalized.includes('student')) return 'hours-category-student';
            if (normalized.includes('staff')) return 'hours-category-staff';
            return 'hours-category-default';
        };
        return Array.from(totals.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([label, hours]) => `
                <span class="schedule-hours-chip ${getCategoryClass(label)}">
                    <span class="schedule-hours-dot"></span>
                    <span>${escapeHtml(label)}: ${hours.toFixed(2)} h</span>
                </span>
            `)
            .join(' ');
    }
    function resolvePersonPickerName(item) {
        const preferred = String(item?.preferredName || item?.name?.preferred || '').trim();
        if (preferred) return preferred;
        const nameValue = item?.displayName || item?.fullName || item?.label || item?.name || '';
        if (nameValue && typeof nameValue === 'object') {
            const objectName = `${nameValue.first || ''} ${nameValue.middle || ''} ${nameValue.last || ''}`.replace(/\s+/g, ' ').trim();
            if (objectName) return objectName;
        }
        const direct = String(nameValue || '').trim();
        if (direct && direct !== '[object Object]') return direct;
        const fromParts = `${item?.firstName || ''} ${item?.middleName || ''} ${item?.lastName || ''}`.replace(/\s+/g, ' ').trim();
        return fromParts || String(item?.personId || item?.id || '').trim();
    }

    // --- Modal-friendly messaging helpers ---
    function inferScheduleAlertIcon(message = '', title = '', options = {}) {
        const explicit = String(options.icon || options.type || '').trim();
        if (explicit) return explicit;
        const titleLower = String(title || '').toLowerCase();
        const messageLower = String(message || '').toLowerCase();
        const combined = `${titleLower} ${messageLower}`;
        if (/fail|error|unable to|popup blocked/.test(combined)) return 'error';
        if (/saved|deleted|success/.test(titleLower)) return 'success';
        if (/conflict|warning|blocked|nothing saved|overlap|cannot/.test(combined)) return 'warning';
        return 'info';
    }

    function resolveScheduleMessageHtmlOption(message, options = {}) {
        if (options.html === true) return true;
        if (options.html === false) return false;
        return /<[^>]+>/.test(String(message || ''));
    }

    const uiAlert = async (message, title = 'Notice', options = {}) => {
        const icon = String(options.icon || inferScheduleAlertIcon(message, title, options) || 'info').trim() || 'info';
        const html = resolveScheduleMessageHtmlOption(message, options);
        const okClassByIcon = {
            error: 'btn-danger',
            warning: 'btn-warning',
            success: 'btn-success',
            info: 'btn-primary'
        };
        const okClass = String(options.okClass || okClassByIcon[icon] || 'btn-primary').trim();
        if (window.SchoolMessageUi && typeof window.SchoolMessageUi.showAlert === 'function') {
            await window.SchoolMessageUi.showAlert(title, icon, String(message || ''), {
                ...options,
                html,
                okText: options.okText || 'OK',
                buttonClass: okClass
            });
            return;
        }
        if (typeof window.showMessageModal === 'function') {
            await window.showMessageModal({
                title,
                message: String(message || ''),
                icon,
                html,
                size: options.size || 'md',
                buttons: [{ text: options.okText || 'OK', class: okClass }]
            });
            return;
        }
        console.error('showMessageModal is not available on Master Schedule.');
        const plain = String(message || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (typeof window.alert === 'function') window.alert(plain || title);
    };

    const uiConfirm = async (message, title = 'Confirm', options = {}) => {
        const icon = String(options.icon || 'warning').trim() || 'warning';
        const html = resolveScheduleMessageHtmlOption(message, options);
        if (window.SchoolMessageUi && typeof window.SchoolMessageUi.showConfirm === 'function') {
            return window.SchoolMessageUi.showConfirm(String(message || ''), title, { ...options, html });
        }
        const cancelText = String(options.cancelText || options.noText || 'No').trim() || 'No';
        const confirmText = String(options.confirmText || options.yesText || 'Yes').trim() || 'Yes';
        const cancelClass = String(options.cancelClass || 'btn-secondary btn-md').trim();
        const confirmClass = String(options.confirmClass || (icon === 'warning' ? 'btn-warning btn-md' : 'btn-primary btn-md')).trim();
        if (typeof window.showMessageModal === 'function') {
            const res = await window.showMessageModal({
                title,
                icon,
                message: String(message || ''),
                html,
                size: options.size || 'md',
                buttons: [
                    { text: cancelText, class: cancelClass },
                    { text: confirmText, class: confirmClass }
                ]
            });
            return res === confirmText;
        }
        console.error('showMessageModal is not available on Master Schedule.');
        return false;
    };

    async function uiDateRangeSaveOrDeleteChoice() {
        const message = 'Do you want to save the current Date Range, or Delete the Saved Date Range?';
        if (typeof window.showMessageModal === 'function') {
            return window.showMessageModal({
                title: 'Date range',
                message,
                icon: 'info',
                size: 'md',
                buttons: [
                    { text: 'Delete', class: 'btn-danger btn-md' },
                    { text: 'Save', class: 'btn-primary btn-md' },
                    { text: 'Cancel', class: 'btn-secondary btn-md' }
                ]
            });
        }
        return 'Cancel';
    }

    async function confirmDiscardPendingDraftsIfNeeded(actionLabel = 'Reload the schedule') {
        if (countAllPendingDraftSessions() <= 0) return true;
        return await uiConfirm(
            `You have staged sessions that are not saved to class schedules. ${actionLabel} anyway? Staged sessions will stay in this browser until you save or delete them.`,
            'Unsaved staged sessions',
            {
                icon: 'warning',
                cancelText: 'Stay',
                confirmText: 'Continue',
                confirmClass: 'btn-warning btn-md'
            }
        );
    }

    const SCHEDULE_DAY_WIDTH_STORAGE_KEY = 'schoolMasterViewer.scheduleDayWidth';
    const SCHEDULE_VERTICAL_DAY_WIDTH_KEY = 'schoolMasterViewer.scheduleVerticalDayWidth';
    const SCHEDULE_HORIZONTAL_SLIDER_KEY = 'schoolMasterViewer.scheduleHorizontalSliderWidth';
    const SCHEDULE_DAY_WIDTH_USER_KEY = 'schoolMasterViewer.scheduleDayWidthUserAdjusted';
    const SCHEDULE_VERTICAL_DAY_WIDTH_USER_KEY = 'schoolMasterViewer.scheduleVerticalDayWidthUserAdjusted';
    const SCHEDULE_HORIZONTAL_SLIDER_USER_KEY = 'schoolMasterViewer.scheduleHorizontalSliderUserAdjusted';
    const SCHEDULE_HIDE_EMPTY_DAYS_KEY = 'schoolMasterViewer.scheduleHideEmptyDays';
    const SCHEDULE_VIEW_MODE_STORAGE_KEY = 'schoolMasterViewer.scheduleViewMode';
    const SCHEDULE_WEEK_TIMELINE_OVERRIDES_KEY = 'schoolMasterViewer.weekTimelineOverrides';
    const SCHEDULE_DEFAULT_TIMELINE_START_HOUR = 7;
    const SCHEDULE_DEFAULT_TIMELINE_END_HOUR = 22;
    const SCHEDULE_DEFAULT_DAY_WIDTH = 320;
    const SCHEDULE_MIN_DAY_WIDTH = 72;
    /** Minimum per-day column width before admin two-week (14-column) layout collapses to one week. */
    const SCHEDULE_FORTNIGHT_MIN_DAY_WIDTH = 40;
    const SCHEDULE_FORTNIGHT_DAY_COUNT = 14;
    const SCHEDULE_MAX_DAY_WIDTH = 520;
    const SCHEDULE_DEFAULT_HOUR_SLOTS = SCHEDULE_DEFAULT_TIMELINE_END_HOUR - SCHEDULE_DEFAULT_TIMELINE_START_HOUR;
    const SCHEDULE_GRID_MIN_HEIGHT = 680;
    const SCHEDULE_GRID_SINGLE_WEEK_MAX = 1280;
    const SCHEDULE_GRID_WEEK_OVERHEAD = 112;
    const SCHEDULE_GRID_TARGET_HOUR_HEIGHT = 48;
    const SCHEDULE_GRID_PER_WEEK_HEIGHT = SCHEDULE_GRID_WEEK_OVERHEAD + (SCHEDULE_DEFAULT_HOUR_SLOTS * SCHEDULE_GRID_TARGET_HOUR_HEIGHT);
    /** Fixed pixel height per admin fortnight card — vertical (display hours resize slots, not the card). */
    const SCHEDULE_FORTNIGHT_ROW_TARGET_HOUR_HEIGHT = 44;
    const SCHEDULE_FORTNIGHT_ROW_HEIGHT = SCHEDULE_GRID_WEEK_OVERHEAD
        + (SCHEDULE_DEFAULT_HOUR_SLOTS * SCHEDULE_FORTNIGHT_ROW_TARGET_HOUR_HEIGHT);
    /** Taller fortnight card for horizontal timeline (14 day rows + time header). */
    const SCHEDULE_FORTNIGHT_HORIZONTAL_DAY_ROW_HEIGHT = 56;
    const SCHEDULE_FORTNIGHT_HORIZONTAL_TIMELINE_CHROME = 96;
    const SCHEDULE_FORTNIGHT_HORIZONTAL_ROW_HEIGHT = SCHEDULE_GRID_WEEK_OVERHEAD
        + (SCHEDULE_FORTNIGHT_DAY_COUNT * SCHEDULE_FORTNIGHT_HORIZONTAL_DAY_ROW_HEIGHT)
        + SCHEDULE_FORTNIGHT_HORIZONTAL_TIMELINE_CHROME;
    const SCHEDULE_FORTNIGHT_STACK_GAP = 14;
    const SCHEDULE_FORTNIGHT_STACK_PAD = 32;

    function getScheduleFortnightRowHeight(mode = normalizedScheduleViewMode()) {
        const resolvedMode = resolveScheduleViewMode(mode);
        if (resolvedMode === 'timeline' && shouldUseAdminFortnightRangeLayout(resolvedMode)) {
            return SCHEDULE_FORTNIGHT_HORIZONTAL_ROW_HEIGHT;
        }
        return SCHEDULE_FORTNIGHT_ROW_HEIGHT;
    }

    function computeAdminFortnightGridHostHeight(layoutWeekRows = 1, mode = normalizedScheduleViewMode()) {
        const rows = Math.max(1, Number(layoutWeekRows) || 1);
        const rowHeight = getScheduleFortnightRowHeight(mode);
        if (rows <= 1) return rowHeight;
        return (rows * rowHeight) + ((rows - 1) * SCHEDULE_FORTNIGHT_STACK_GAP) + SCHEDULE_FORTNIGHT_STACK_PAD;
    }
    let scheduleGridResizeObserver = null;

    function readTimelinePresetFromPrefs(prefs = {}) {
        const core = scheduleCalendarCore;
        if (core?.resolveTimelineBounds) {
            return core.resolveTimelineBounds({
                timelineStartHour: prefs?.timelineStartHour,
                timelineEndHour: prefs?.timelineEndHour
            });
        }
        return {
            startHour: SCHEDULE_DEFAULT_TIMELINE_START_HOUR,
            endHour: SCHEDULE_DEFAULT_TIMELINE_END_HOUR,
            slotCount: SCHEDULE_DEFAULT_HOUR_SLOTS,
            totalMinutes: SCHEDULE_DEFAULT_HOUR_SLOTS * 60
        };
    }

    function readWeekTimelineOverrides() {
        try {
            if (!window.localStorage) return {};
            const raw = window.localStorage.getItem(SCHEDULE_WEEK_TIMELINE_OVERRIDES_KEY);
            if (!raw) return {};
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
            return parsed;
        } catch (error) {
            return {};
        }
    }

    function saveWeekTimelineOverrides(overrides = {}) {
        try {
            if (!window.localStorage) return;
            const keys = Object.keys(overrides || {});
            if (!keys.length) {
                window.localStorage.removeItem(SCHEDULE_WEEK_TIMELINE_OVERRIDES_KEY);
                return;
            }
            window.localStorage.setItem(SCHEDULE_WEEK_TIMELINE_OVERRIDES_KEY, JSON.stringify(overrides));
        } catch (error) { /* storage can be unavailable */ }
    }

    function getScheduleTimelinePresetBounds() {
        return scheduleState.timelinePreset || readTimelinePresetFromPrefs(initialScheduleViewerPrefs);
    }

    function getScheduleHourSlotsForBounds(bounds = {}) {
        const resolved = scheduleCalendarCore?.resolveTimelineBounds
            ? scheduleCalendarCore.resolveTimelineBounds(bounds)
            : getScheduleTimelinePresetBounds();
        return Math.max(2, Number(resolved.slotCount || SCHEDULE_DEFAULT_HOUR_SLOTS));
    }

    function getScheduleMaxHourSlotsForLayout() {
        const preset = getScheduleTimelinePresetBounds();
        let maxSlots = getScheduleHourSlotsForBounds(preset);
        const overrides = scheduleState.weekTimelineOverrides || {};
        Object.values(overrides).forEach((entry) => {
            maxSlots = Math.max(maxSlots, getScheduleHourSlotsForBounds(entry));
        });
        return maxSlots;
    }

    function timelineHourToTimeInputValue(hour) {
        const h = Math.max(0, Math.min(23, Math.floor(Number(hour) || 0)));
        return `${String(h).padStart(2, '0')}:00`;
    }

    function parseTimelineTimeInputValue(value) {
        const raw = String(value || '').trim();
        const match = raw.match(/^(\d{1,2}):(\d{2})$/);
        if (!match) return null;
        const hour = Number(match[1]);
        const minute = Number(match[2]);
        if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour > 23 || minute > 59) return null;
        return hour + (minute >= 30 ? 1 : 0);
    }

    function formatScheduleTimelinePresetLabel(bounds = {}) {
        const resolved = scheduleCalendarCore?.resolveTimelineBounds
            ? scheduleCalendarCore.resolveTimelineBounds(bounds)
            : getScheduleTimelinePresetBounds();
        const startLabel = scheduleCalendarCore?.formatClockTime
            ? scheduleCalendarCore.formatClockTime(timelineHourToTimeInputValue(resolved.startHour))
            : `${resolved.startHour}:00`;
        const endLabel = scheduleCalendarCore?.formatClockTime
            ? scheduleCalendarCore.formatClockTime(timelineHourToTimeInputValue(resolved.endHour))
            : `${resolved.endHour}:00`;
        return `${startLabel} – ${endLabel}`;
    }

    function collectWeekScheduleEvents(weekDays, eventsByDate) {
        const events = [];
        (Array.isArray(weekDays) ? weekDays : []).forEach((day) => {
            if (!day?.inRange) return;
            const dayEvents = eventsByDate?.[day.date] || [];
            dayEvents.forEach((ev) => events.push(ev));
        });
        return events;
    }

    function resolveScheduleWeekTimelineBounds(weekStart, weekDays, eventsByDate) {
        const override = scheduleState.weekTimelineOverrides?.[weekStart];
        if (override && scheduleCalendarCore?.resolveTimelineBounds) {
            return scheduleCalendarCore.resolveTimelineBounds(override);
        }
        return getScheduleTimelinePresetBounds();
    }

    function buildScheduleWeekTimelineActionHtml(weekStart, weekDays, eventsByDate, effectiveBounds) {
        const preset = getScheduleTimelinePresetBounds();
        const hasOverride = Boolean(scheduleState.weekTimelineOverrides?.[weekStart]);
        if (hasOverride) {
            return `<button type="button" class="btn btn-sm btn-outline-secondary schedule-week-time-btn" data-schedule-week-reset-time data-week-start="${escapeHtml(weekStart)}" title="Use preset display hours for this week" aria-label="Use preset display hours for this week">Use preset hours</button>`;
        }
        const weekEvents = collectWeekScheduleEvents(weekDays, eventsByDate);
        const outside = scheduleCalendarCore?.sessionsOutsideTimelineBounds
            ? scheduleCalendarCore.sessionsOutsideTimelineBounds(weekEvents, effectiveBounds || preset)
            : false;
        if (!outside) return '';
        return `<button type="button" class="btn btn-sm btn-outline-primary schedule-week-time-btn" data-schedule-week-expand-time data-week-start="${escapeHtml(weekStart)}" title="Expand display hours for this week" aria-label="Expand display hours for this week"><i class="bi bi-arrows-expand" aria-hidden="true"></i> Expand hours</button>`;
    }

    function pruneScheduleWeekTimelineOverrides() {
        const preset = getScheduleTimelinePresetBounds();
        const next = { ...(scheduleState.weekTimelineOverrides || {}) };
        let changed = false;
        Object.keys(next).forEach((weekStart) => {
            const entry = next[weekStart];
            if (!entry) {
                delete next[weekStart];
                changed = true;
                return;
            }
            const resolved = scheduleCalendarCore?.resolveTimelineBounds
                ? scheduleCalendarCore.resolveTimelineBounds(entry)
                : null;
            if (!resolved) {
                delete next[weekStart];
                changed = true;
                return;
            }
            if (resolved.startHour <= preset.startHour && resolved.endHour >= preset.endHour) {
                delete next[weekStart];
                changed = true;
            }
        });
        if (changed) {
            scheduleState.weekTimelineOverrides = next;
            saveWeekTimelineOverrides(next);
        }
    }

    function expandScheduleWeekTimelineOverride(weekStart) {
        const person = activeSchedulePerson();
        if (!person) return;
        const grouped = groupEventsByDate(getScheduleEventsForPerson(person.id));
        const range = getScheduleRange();
        const viewRange = {
            startDate: range.startDate,
            endDate: range.endDate,
            preset: 'custom',
            anchorDate: range.startDate
        };
        const weekBlocks = scheduleCalendarCore?.buildWeekBlocks
            ? scheduleCalendarCore.buildWeekBlocks(viewRange)
            : [];
        const week = weekBlocks.find((block) => block.weekStart === weekStart);
        if (!week) return;
        const weekEvents = collectWeekScheduleEvents(week.days, grouped);
        const preset = getScheduleTimelinePresetBounds();
        const expanded = scheduleCalendarCore?.expandTimelineBoundsToFitSessions
            ? scheduleCalendarCore.expandTimelineBoundsToFitSessions(preset, weekEvents, 0)
            : preset;
        if (expanded.startHour <= preset.startHour && expanded.endHour >= preset.endHour) return;
        scheduleState.weekTimelineOverrides = {
            ...(scheduleState.weekTimelineOverrides || {}),
            [weekStart]: {
                timelineStartHour: expanded.startHour,
                timelineEndHour: expanded.endHour
            }
        };
        saveWeekTimelineOverrides(scheduleState.weekTimelineOverrides);
        refreshScheduleActiveView();
    }

    function resetScheduleWeekTimelineOverride(weekStart) {
        const next = { ...(scheduleState.weekTimelineOverrides || {}) };
        if (!next[weekStart]) return;
        delete next[weekStart];
        scheduleState.weekTimelineOverrides = next;
        saveWeekTimelineOverrides(next);
        refreshScheduleActiveView();
    }

    function applyScheduleTimelinePreset(startHour, endHour) {
        const bounds = scheduleCalendarCore?.resolveTimelineBounds
            ? scheduleCalendarCore.resolveTimelineBounds({ timelineStartHour: startHour, timelineEndHour: endHour })
            : readTimelinePresetFromPrefs({ timelineStartHour: startHour, timelineEndHour: endHour });
        scheduleState.timelinePreset = bounds;
        void persistScheduleViewerPreferencesPartial({
            timelineStartHour: bounds.startHour,
            timelineEndHour: bounds.endHour
        }, { silent: true });
        pruneScheduleWeekTimelineOverrides();
        refreshScheduleActiveView();
    }

    function isScheduleSyntheticEntityLabel(label) {
        const cleaned = String(label || '').trim();
        if (!cleaned) return true;
        if (/^CEP-/i.test(cleaned)) return true;
        if (/^SES[-_]/i.test(cleaned)) return true;
        if (/^CLS[-_]/i.test(cleaned)) return true;
        return false;
    }

    function isScheduleOpaqueLabel(label, ...candidateIds) {
        const cleaned = String(label || '').trim();
        if (!cleaned) return true;
        if (isScheduleSyntheticEntityLabel(cleaned)) return true;
        if (/^[0-9]+$/.test(cleaned)) return true;
        return candidateIds.some((id) => {
            const candidate = String(id || '').trim();
            return candidate && cleaned === candidate;
        });
    }

    function readScheduleViewMode() {
        try {
            const stored = window.localStorage ? String(window.localStorage.getItem(SCHEDULE_VIEW_MODE_STORAGE_KEY) || '').trim() : '';
            if (stored === 'calendar' || stored === 'timeline' || stored === 'verticalTimeline') return stored;
        } catch (error) { /* storage can be unavailable */ }
        return 'verticalTimeline';
    }

    function resolveScheduleViewMode(mode = 'verticalTimeline') {
        if (mode === 'calendar' || mode === 'timeline' || mode === 'verticalTimeline') return mode;
        return 'verticalTimeline';
    }

    const SCHEDULE_ON_SCREEN_MANAGE_KEY = 'schoolMasterViewer.onScreenManageEnabled';

    function saveScheduleOnScreenManageEnabled(enabled) {
        if (!canDragCreateSessions || !window.localStorage) return;
        try {
            if (enabled) window.localStorage.setItem(SCHEDULE_ON_SCREEN_MANAGE_KEY, '1');
            else window.localStorage.removeItem(SCHEDULE_ON_SCREEN_MANAGE_KEY);
        } catch (_) { /* storage unavailable */ }
    }

    function isScheduleOnScreenManageEnabled() {
        return canDragCreateSessions && scheduleState.onScreenManageEnabled === true;
    }

    function syncScheduleOnScreenManageRailButton() {
        if (!canSelectAnyPerson) return;
        const btn = document.querySelector('[data-schedule-admin-action="toggle-on-screen-manage"]');
        if (!btn) return;
        const on = isScheduleOnScreenManageEnabled();
        btn.classList.toggle('is-on', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        const label = on
            ? 'On-screen manage is on (draw sessions, drag, resize). Click to turn off.'
            : 'Turn on on-screen manage (draw sessions, drag, resize)';
        btn.title = label;
        btn.setAttribute('aria-label', label);
        document.documentElement.classList.toggle('schedule-on-screen-manage-active', on);
    }

    const scheduleState = {
        persons: [],
        activePersonId: '',
        eventsByPersonId: {},
        draftEventsByPersonId: {},
        draftBatchesByPersonId: {},
        statusMetaByPersonId: {},
        errorByPersonId: {},
        loadedPersonIds: new Set(),
        loadingPersons: new Set(),
        managementErrors: new Map(),
        editReadyDurationMsByPersonId: {},
        selectedSessionKeysByPersonId: {},
        selectedDraftSessionIdsByPersonId: {},
        pendingEnrollStudentsByClassId: {},
        pendingEnrollMetaByClassId: {},
        lastLoadedAtByPersonId: {},
        scheduleFingerprintByPersonId: {},
        staleAfterHidden: false,
        schedulePollTimerId: null,
        schedulePollIntervalMs: 60000,
        schedulePollInFlight: null,
        remoteUpdatePending: false,
        remoteUpdateFingerprint: '',
        remoteUpdateModalDismissed: false,
        remoteUpdateModalOpen: false,
        localMutationGraceUntil: 0,
        focusStagedSessionOnNextLayout: false,
        pendingStagedScrollDate: '',
        viewMode: readScheduleViewMode(),
        hideEmptyDays: false,
        isAdminViewer: canSelectAnyPerson,
        canDragCreateSessions,
        onScreenManageEnabled: false,
        sessionManagementLoadedByPersonId: new Set(),
        verticalDayWidthUserAdjusted: false,
        horizontalSliderUserAdjusted: false,
        suppressGridClick: false,
        autoChangeDetectorEnabled: readScheduleAutoChangeDetector(),
        timelinePreset: readTimelinePresetFromPrefs(initialScheduleViewerPrefs),
        weekTimelineOverrides: readWeekTimelineOverrides(),
        holidayDateSet: new Set(),
        holidayRangeKey: '',
        activeClasses: [],
        activeClassesByPersonId: {},
        activeClassFilterId: '',
        loadDurationMsByPersonId: {},
        pendingLoadTiming: null,
        responsiveRangeBackup: null,
        adminWeekDisplaySpan: readAdminWeekDisplaySpanFromPrefs(initialScheduleViewerPrefs)
    };

    // This viewer belongs to one organization for its lifetime. Never share reads between pages.
    const pendingHolidays = new Map();
    const scheduleReads = new Map();

    function cancelScheduleReads(id, kind) {
        const reads = scheduleReads.get(id);
        if (!reads) return;
        if (kind) {
            reads.get(kind)?.abort();
            reads.delete(kind);
            return;
        }
        for (const read of reads.values()) read.abort();
        scheduleReads.delete(id);
        scheduleState.loadingPersons.delete(id);
        scheduleState.sessionManagementLoadedByPersonId.delete(id);
        scheduleState.managementErrors.delete(id);
        if (scheduleState.pendingLoadTiming?.personId === id) scheduleState.pendingLoadTiming = null;
    }

    function beginScheduleRead(person, kind) {
        const id = person.id;
        cancelScheduleReads(id, kind === 'load' ? null : kind);
        if (!scheduleReads.has(id)) scheduleReads.set(id, new Map());
        const controller = new AbortController();
        const range = getSchedulePersonFetchRange();
        let role = person.selectedRole;
        // Availability review can extend a teacher's range without opening a workspace tab.
        const standaloneReview = kind === 'slice' && !scheduleState.persons.some(row => row.id === id);
        const owns = () => scheduleReads.get(id)?.get(kind) === read;
        const current = () => {
            const now = getSchedulePersonFetchRange();
            return owns() && (standaloneReview || scheduleState.persons.includes(person)) && role === person.selectedRole
                && now.startDate === range.startDate && now.endDate === range.endDate;
        };
        const read = {
            current, owns, range, signal: controller.signal, abort: () => controller.abort(),
            acceptRole(nextRole) {
                role = nextRole;
                person.selectedRole = nextRole;
            }
        };
        scheduleReads.get(id).set(kind, read);
        return read;
    }

    function loadedScheduleMatchesSelection(personId) {
        const load = scheduleReads.get(personId)?.get('load');
        return !load || load.current();
    }

    function scheduleManagementReady() {
        return isScheduleOnScreenManageEnabled()
            && scheduleState.sessionManagementLoadedByPersonId.has(scheduleState.activePersonId)
            && loadedScheduleMatchesSelection(scheduleState.activePersonId);
    }

    function scheduleHolidayRangeKey(startDate, endDate) {
        const start = scheduleCalendarCore?.normalizeDateOnly?.(startDate) || String(startDate || '').trim();
        const end = scheduleCalendarCore?.normalizeDateOnly?.(endDate) || String(endDate || '').trim();
        return start && end ? `${start}|${end}` : '';
    }

    function getScheduleHolidayDatesForRender() {
        const set = scheduleState.holidayDateSet;
        return set && set.size ? set : null;
    }

    function isScheduleHolidayDate(dateStr) {
        const date = scheduleCalendarCore?.normalizeDateOnly?.(dateStr) || String(dateStr || '').trim();
        if (!date || !scheduleState.holidayDateSet?.size) return false;
        return scheduleState.holidayDateSet.has(date);
    }

    async function fetchScheduleHolidayDatesForRange(startDate, endDate) {
        const collector = window.SessionEnrollmentCalendarModal?.collectHolidayDatesForRange;
        if (typeof collector === 'function') {
            return collector(startDate, endDate, { throwOnError: true });
        }
        const start = scheduleCalendarCore?.normalizeDateOnly?.(startDate) || String(startDate || '').trim();
        const end = scheduleCalendarCore?.normalizeDateOnly?.(endDate) || String(endDate || '').trim();
        if (!start || !end) return [];
        const resp = await fetch(
            `/school/schedules/api/holiday-dates?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
            { headers: { Accept: 'application/json', 'X-AJAX-Request': 'true' }, credentials: 'same-origin' }
        );
        const data = await resp.json();
        if (!resp.ok || !Array.isArray(data?.holidays)) throw new Error('Holiday lookup failed');
        return data.holidays.map(row => scheduleCalendarCore?.normalizeDateOnly?.(row?.date)
            || String(row?.date || '').trim()).filter(Boolean);
    }

    function getScheduleHolidayFetchRange() {
        const filter = getScheduleRange();
        if (shouldUseAdminFortnightRangeLayout(normalizedScheduleViewMode())) {
            return resolveScheduleFortnightGridRange(filter);
        }
        return { startDate: filter.startDate, endDate: filter.endDate };
    }

    async function syncScheduleHolidayDates() {
        const range = getScheduleHolidayFetchRange();
        const key = scheduleHolidayRangeKey(range.startDate, range.endDate);
        if (!key) {
            scheduleState.holidayDateSet = new Set();
            scheduleState.holidayRangeKey = '';
            return;
        }
        if (key === scheduleState.holidayRangeKey) return;
        scheduleState.holidayDateSet = new Set();
        scheduleState.holidayRangeKey = '';
        if (!pendingHolidays.has(key)) {
            pendingHolidays.set(key, fetchScheduleHolidayDatesForRange(range.startDate, range.endDate)
                .catch(error => { console.warn('Schedule holiday lookup failed', error); return null; })
                .finally(() => pendingHolidays.delete(key)));
        }
        const dates = await pendingHolidays.get(key);
        const current = getScheduleHolidayFetchRange();
        if (!dates || key !== scheduleHolidayRangeKey(current.startDate, current.endDate)) return;
        scheduleState.holidayRangeKey = key;
        scheduleState.holidayDateSet = new Set(dates.filter(Boolean));
    }

    function refreshScheduleViewWithHolidays() {
        void syncScheduleHolidayDates().then(() => refreshScheduleActiveView());
    }

    function readScheduleAutoChangeDetector() {
        if (typeof initialScheduleViewerPrefs?.autoChangeDetector === 'boolean') {
            return initialScheduleViewerPrefs.autoChangeDetector;
        }
        return true;
    }

    let scheduleViewerPrefsSaveTimer = null;

    async function persistScheduleViewerPreferencesPartial(partial = {}, options = {}) {
        const silent = options.silent === true;
        try {
            const res = await fetch(SCHEDULE_VIEWER_PREFS_API, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'X-AJAX-Request': 'true',
                    Accept: 'application/json'
                },
                credentials: 'same-origin',
                body: JSON.stringify(partial)
            });
            const result = await res.json().catch(() => ({}));
            if (!res.ok || result.status !== 'success') {
                if (!silent) throw new Error(result.message || 'Unable to save preferences.');
                return false;
            }
            if (initialScheduleViewerPrefs && typeof initialScheduleViewerPrefs === 'object' && partial && typeof partial === 'object') {
                Object.assign(initialScheduleViewerPrefs, partial);
            }
            if (partial.timelineStartHour != null || partial.timelineEndHour != null) {
                scheduleState.timelinePreset = readTimelinePresetFromPrefs({
                    ...(initialScheduleViewerPrefs || {}),
                    ...partial
                });
            }
            return true;
        } catch (error) {
            if (!silent) {
                await uiAlert(error.message || 'Unable to save preferences.', 'Schedule', { icon: 'error' });
            }
            return false;
        }
    }

    function applyScheduleAutoChangeDetector(enabled, options = {}) {
        scheduleState.autoChangeDetectorEnabled = enabled === true;
        if (options.persist === true) {
            if (hasServerSavedWorkspace()) {
                queueScheduleWorkspaceAutoPersist();
                return;
            }
            if (scheduleViewerPrefsSaveTimer) window.clearTimeout(scheduleViewerPrefsSaveTimer);
            scheduleViewerPrefsSaveTimer = window.setTimeout(() => {
                void persistScheduleViewerPreferencesPartial({ autoChangeDetector: enabled === true }, { silent: true });
            }, 250);
        }
    }

    function saveScheduleAutoChangeDetector(enabled) {
        applyScheduleAutoChangeDetector(enabled, { persist: true });
    }

    function migrateScheduleAutoChangeDetectorFromLocalStorage() {
        try {
            if (!window.localStorage) return;
            const legacyKey = 'schoolMasterViewer.scheduleAutoChangeDetector';
            const stored = window.localStorage.getItem(legacyKey);
            if (stored === null) return;
            if (typeof initialScheduleViewerPrefs?.autoChangeDetector !== 'boolean') {
                void persistScheduleViewerPreferencesPartial({ autoChangeDetector: stored !== '0' }, { silent: true });
            }
            window.localStorage.removeItem(legacyKey);
        } catch (error) { /* storage can be unavailable */ }
    }

    function isScheduleAutoChangeDetectorEnabled() {
        return scheduleState.autoChangeDetectorEnabled !== false;
    }

    function countAllPendingDraftSessions() {
        return Object.values(scheduleState.draftEventsByPersonId || {})
            .reduce((sum, rows) => sum + (Array.isArray(rows) ? rows.length : 0), 0);
    }

    async function fetchWithScheduleTimeout(url, options = {}, timeoutMs = SCHEDULE_COMMIT_TIMEOUT_MS) {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
        try {
            return await fetch(url, { ...options, signal: controller.signal });
        } catch (error) {
            if (error?.name === 'AbortError') {
                throw new Error('Save timed out. The server took too long to respond. Your staged sessions were kept — try again.');
            }
            throw error;
        } finally {
            window.clearTimeout(timeoutId);
        }
    }

    function persistScheduleDraftBackup() {
        if (!canDragCreateSessions || !window.localStorage) return;
        try {
            const hasDrafts = countAllPendingDraftSessions() > 0
                || Object.values(scheduleState.draftBatchesByPersonId || {}).some((rows) => Array.isArray(rows) && rows.length)
                || Object.values(scheduleState.pendingEnrollStudentsByClassId || {}).some((rows) => Array.isArray(rows) && rows.length);
            if (!hasDrafts) {
                window.localStorage.removeItem(SCHEDULE_DRAFT_BACKUP_KEY);
                return;
            }
            window.localStorage.setItem(SCHEDULE_DRAFT_BACKUP_KEY, JSON.stringify({
                draftEventsByPersonId: scheduleState.draftEventsByPersonId || {},
                draftBatchesByPersonId: scheduleState.draftBatchesByPersonId || {},
                pendingEnrollStudentsByClassId: scheduleState.pendingEnrollStudentsByClassId || {},
                pendingEnrollMetaByClassId: scheduleState.pendingEnrollMetaByClassId || {},
                savedAt: new Date().toISOString()
            }));
        } catch (_) { /* storage unavailable */ }
    }

    let scheduleDraftBackupTimer = null;
    function schedulePersistDraftBackup() {
        if (!canDragCreateSessions) return;
        if (scheduleDraftBackupTimer) window.clearTimeout(scheduleDraftBackupTimer);
        scheduleDraftBackupTimer = window.setTimeout(() => {
            scheduleDraftBackupTimer = null;
            persistScheduleDraftBackup();
        }, 300);
    }

    function clearScheduleDraftBackup() {
        try {
            if (window.localStorage) window.localStorage.removeItem(SCHEDULE_DRAFT_BACKUP_KEY);
        } catch (_) { /* storage unavailable */ }
    }

    function restoreScheduleDraftBackup() {
        if (!canDragCreateSessions || !window.localStorage) return;
        try {
            const raw = window.localStorage.getItem(SCHEDULE_DRAFT_BACKUP_KEY);
            if (!raw) return;
            const payload = JSON.parse(raw);
            if (!payload || typeof payload !== 'object') return;
            Object.entries(payload.draftEventsByPersonId || {}).forEach(([personId, rows]) => {
                if (!Array.isArray(rows) || !rows.length) return;
                const existing = Array.isArray(scheduleState.draftEventsByPersonId[personId])
                    ? scheduleState.draftEventsByPersonId[personId]
                    : [];
                if (existing.length) return;
                scheduleState.draftEventsByPersonId[personId] = rows;
            });
            Object.entries(payload.draftBatchesByPersonId || {}).forEach(([personId, rows]) => {
                if (!Array.isArray(rows) || !rows.length) return;
                if (Array.isArray(scheduleState.draftBatchesByPersonId[personId]) && scheduleState.draftBatchesByPersonId[personId].length) return;
                scheduleState.draftBatchesByPersonId[personId] = rows;
            });
            if (!Object.keys(scheduleState.pendingEnrollStudentsByClassId || {}).length) {
                scheduleState.pendingEnrollStudentsByClassId = payload.pendingEnrollStudentsByClassId && typeof payload.pendingEnrollStudentsByClassId === 'object'
                    ? payload.pendingEnrollStudentsByClassId
                    : {};
            }
            if (!Object.keys(scheduleState.pendingEnrollMetaByClassId || {}).length) {
                scheduleState.pendingEnrollMetaByClassId = payload.pendingEnrollMetaByClassId && typeof payload.pendingEnrollMetaByClassId === 'object'
                    ? payload.pendingEnrollMetaByClassId
                    : {};
            }
            stripAllDraftSessionSoloDisplayForPendingEnrollments();
        } catch (_) { /* storage unavailable */ }
    }

    function bindScheduleDraftUnloadGuard() {
        // Draft safety uses localStorage backup/restore; in-app actions use uiConfirm modals.
    }

    function getScheduleEventsForPerson(personId) {
        const base = Array.isArray(scheduleState.eventsByPersonId[personId]) ? scheduleState.eventsByPersonId[personId] : [];
        const drafts = Array.isArray(scheduleState.draftEventsByPersonId?.[personId]) ? scheduleState.draftEventsByPersonId[personId] : [];
        if (!drafts.length) return base;
        const withoutDrafts = base.filter((ev) => ev?.isDraft !== true);
        return [...withoutDrafts, ...drafts];
    }

    function activePersonHasDraftStagedSessions() {
        const person = activeSchedulePerson();
        const drafts = scheduleState.draftEventsByPersonId?.[person?.id];
        return Array.isArray(drafts) && drafts.some((ev) => ev?.isDraft === true);
    }

    function getFirstDraftStagedSessionDate(personId) {
        const drafts = Array.isArray(scheduleState.draftEventsByPersonId?.[personId])
            ? scheduleState.draftEventsByPersonId[personId]
            : [];
        const dates = drafts
            .filter((ev) => ev?.isDraft === true)
            .map((ev) => scheduleCalendarCore?.normalizeDateOnly?.(ev?.date) || String(ev?.date || '').trim())
            .filter(Boolean)
            .sort();
        return dates[0] || '';
    }

    function getSchedulePageScrollOffset() {
        const header = document.getElementById('main-header');
        const headerBottom = header ? header.getBoundingClientRect().bottom : 80;
        return Math.max(16, Math.round(headerBottom + 8));
    }

    function isScheduleElementVerticallyScrollable(el) {
        if (!el) return false;
        const style = window.getComputedStyle(el);
        const overflowY = style.overflowY;
        if (overflowY !== 'auto' && overflowY !== 'scroll' && overflowY !== 'overlay') return false;
        return el.scrollHeight > el.clientHeight + 1;
    }

    function findScheduleWeekRowForDate(container, date) {
        if (!container || !date) return null;
        const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(date) : date.replace(/"/g, '\\"');
        const cell = container.querySelector(`[data-cal-date="${escaped}"]`);
        if (cell) return cell.closest('.session-cal-week-row');
        const rows = container.querySelectorAll('.session-cal-week-row');
        for (const row of rows) {
            if (row.querySelector(`[data-cal-date="${escaped}"]`)) return row;
        }
        return null;
    }

    function scrollSchedulePageToWeekRow(weekRow) {
        if (!weekRow) return false;
        const offset = getSchedulePageScrollOffset();
        const targetTop = Math.max(0, window.pageYOffset + weekRow.getBoundingClientRect().top - offset);
        window.scrollTo({ top: targetTop, left: 0, behavior: 'auto' });
        document.documentElement.scrollTop = targetTop;
        document.body.scrollTop = targetTop;
        return true;
    }

    function scrollScheduleTimelineToStagedDate(dateStr) {
        const date = scheduleCalendarCore?.normalizeDateOnly?.(dateStr) || String(dateStr || '').trim();
        if (!date) return false;
        const container = document.getElementById('visualDisplayArea');
        if (!container || !container.classList.contains('schedule-week-grid-host')) return false;
        const weekRow = findScheduleWeekRowForDate(container, date);
        if (!weekRow) return false;
        const cell = container.querySelector(`[data-cal-date="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(date) : date}"]`);
        const scrollEl = container.querySelector('.session-cal-vertical-scroll');

        if (isScheduleElementVerticallyScrollable(scrollEl)) {
            const scrollRect = scrollEl.getBoundingClientRect();
            const rowRect = weekRow.getBoundingClientRect();
            scrollEl.scrollTop += rowRect.top - scrollRect.top - 8;
            return true;
        }

        const timelineShell = weekRow.querySelector('.session-cal-timeline-hover-shell');
        if (isScheduleElementVerticallyScrollable(timelineShell)) {
            const shellRect = timelineShell.getBoundingClientRect();
            const targetRect = (cell || weekRow).getBoundingClientRect();
            timelineShell.scrollTop += targetRect.top - shellRect.top - 8;
            return true;
        }

        return scrollSchedulePageToWeekRow(weekRow);
    }

    function isDateWithinScheduleRange(dateStr) {
        const date = normalizeBulkSelectIsoDate(dateStr);
        if (!date) return false;
        const range = getScheduleRange();
        const start = normalizeBulkSelectIsoDate(range.startDate);
        const end = normalizeBulkSelectIsoDate(range.endDate);
        if (!start || !end) return false;
        return date >= start && date <= end;
    }

    async function promptNavigateToPartialModalWeek(closeInfo) {
        const closePayload = (closeInfo && typeof closeInfo === 'object') ? closeInfo : { firstStagedDate: closeInfo };
        const anchor = scheduleCalendarCore?.normalizeDateOnly?.(closePayload.anchorDate)
            || scheduleCalendarCore?.normalizeDateOnly?.(closePayload.firstStagedDate)
            || '';
        if (!anchor) return;
        const weekStart = scheduleCalendarCore?.mondayOfWeek?.(anchor) || anchor;
        const weekEnd = scheduleCalendarCore?.addDaysIso?.(weekStart, 6) || anchor;
        const weekLabel = scheduleCalendarCore?.formatWeekLabel
            ? scheduleCalendarCore.formatWeekLabel(weekStart, weekEnd)
            : anchor;
        const confirmed = typeof uiConfirm === 'function'
            ? await uiConfirm(
                `Go to the week of ${weekLabel} on the master schedule?`,
                'Review staged sessions',
                {
                    icon: 'info',
                    cancelText: 'Not now',
                    confirmText: 'Go to week',
                    confirmClass: 'btn-primary btn-md'
                }
            )
            : false;
        if (!confirmed) return;
        if (!isDateWithinScheduleRange(anchor)) {
            await ensureScheduleViewRangeForBulkSelect({ startDate: weekStart, endDate: weekEnd, mode: 'draft' });
        }
        scheduleState.pendingStagedScrollDate = anchor;
        scheduleState.focusStagedSessionOnNextLayout = true;
        focusScheduleTimelineOnFirstStagedSession(anchor);
    }

    function focusScheduleTimelineOnFirstStagedSession(firstStagedDate) {
        const person = activeSchedulePerson();
        const date = scheduleCalendarCore?.normalizeDateOnly?.(
            (firstStagedDate && typeof firstStagedDate === 'object')
                ? (firstStagedDate.anchorDate || firstStagedDate.firstStagedDate)
                : firstStagedDate
        )
            || scheduleCalendarCore?.normalizeDateOnly?.(scheduleState.pendingStagedScrollDate)
            || getFirstDraftStagedSessionDate(person?.id)
            || '';
        if (!date) return;
        scheduleState.pendingStagedScrollDate = date;
        const attemptScroll = () => scrollScheduleTimelineToStagedDate(date);
        const scheduleAttempts = (extraDelay = 0) => {
            [0, 120, 350, 650, 1000].forEach((delay) => {
                setTimeout(attemptScroll, extraDelay + delay);
            });
        };
        scheduleAttempts(0);
        if (document.body.classList.contains('modal-open')) {
            const observer = new MutationObserver(() => {
                if (!document.body.classList.contains('modal-open')) {
                    observer.disconnect();
                    scheduleAttempts(80);
                }
            });
            observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        }
    }

    function buildScheduleDraftBadge(event) {
        if (event?.isDraft !== true) return '';
        return '<span class="badge bg-warning text-dark schedule-draft-badge mb-1">Draft</span>';
    }

    function buildScheduleDraftEnrollmentBadge(event) {
        if (!stagedSessionHasPendingEnrollment(event)) return '';
        return '<span class="badge bg-info-subtle text-info-emphasis border schedule-draft-enrollment-badge mb-1">Draft enrollment</span>';
    }


    let bindScheduleDragCreate = function bindScheduleDragCreate() {};
    let resolveScheduleDraftEventFromTarget = function resolveScheduleDraftEventFromTarget() { return null; };
    let bindScheduleDraftSessionContextMenu = function bindScheduleDraftSessionContextMenu() {};
    let commitScheduleDraftSessions = async function commitScheduleDraftSessions() {};
    let getScheduleStageModalEl = function getScheduleStageModalEl() { return null; };
    let getDraftBatchesForPerson = function getDraftBatchesForPerson() { return []; };
    let syncPartialModalFromTimelineDrafts = function syncPartialModalFromTimelineDrafts() {};
    let isScheduleSavedSessionWorkActive = function isScheduleSavedSessionWorkActive() { return false; };
    let isLatestScheduleSessionMutation = function isLatestScheduleSessionMutation() { return true; };
    let buildScheduleDraftResizeHandlesHtml = function buildScheduleDraftResizeHandlesHtml() { return ''; };
    let openScheduleDraftEditFromTarget = function openScheduleDraftEditFromTarget() {};
    let isScheduleDraftEditInteractionTarget = function isScheduleDraftEditInteractionTarget() { return false; };
    let showScheduleDraftSessionContextMenu = function showScheduleDraftSessionContextMenu() {};
    let hideScheduleDraftEditOverlay = function hideScheduleDraftEditOverlay() {};
    let hideScheduleDraftMoveOverlay = function hideScheduleDraftMoveOverlay() {};
    let openScheduleSavedSessionEditOverlay = function openScheduleSavedSessionEditOverlay() {};
    let openScheduleWorkSessionEditOverlay = function openScheduleWorkSessionEditOverlay() {};
    let openScheduleSavedSessionMoveOverlay = function openScheduleSavedSessionMoveOverlay() {};
    let openReviewStagedSessionsModal = function openReviewStagedSessionsModal() {};
    let openReviewClassScheduleModal = function openReviewClassScheduleModal() {};
    let openScheduleClassPickerForEnroll = function openScheduleClassPickerForEnroll() {};
    let openScheduleStageModalForClass = function openScheduleStageModalForClass() {};
    let openTeacherAvailabilityStagedReview = function openTeacherAvailabilityStagedReview() { return false; };
    let openTeacherAvailabilityTpsaStageFlow = function openTeacherAvailabilityTpsaStageFlow() { return false; };
    let commitStagedSessionsForClass = null;
    let scheduleAdminUi = null;

    const shouldInstallScheduleStaging = (canDragCreateSessions || canSelectAnyPerson)
      && global.MasterScheduleViewerStaging
      && typeof global.MasterScheduleViewerStaging.install === 'function';
    if (shouldInstallScheduleStaging) {
      const stagingDeps = {
        ensureSessionEnrollmentCalendarApi,
        escapeHtml, scheduleState, uiAlert, uiConfirm, scheduleCalendarCore,
        setDateRangeFromIso, setActiveRangeChip, schedulePersistDraftBackup,
        fetchWithScheduleTimeout, SCHEDULE_COMMIT_STAGED_API, SCHEDULE_COMMIT_STAGED_PRECHECK_API,
        commitStagedSessionsForClass: (...args) => (
          typeof commitStagedSessionsForClass === 'function' ? commitStagedSessionsForClass(...args) : Promise.resolve({ createdCount: 0 })
        ),
        setScheduleActiveClassFilter,
        countAllPendingDraftSessions,
        clearScheduleDraftBackup, getScheduleEventsForPerson, focusScheduleTimelineOnFirstStagedSession,
        promptNavigateToPartialModalWeek,
        canCreateClassFromTemplate,
        canDragCreateSessions, isScheduleOnScreenManageEnabled: scheduleManagementReady, SCHEDULE_DRAGGABLE_BLOCK_SELECTOR, getEventTitle,
        formatScheduleClockRange, timeToMinutes, calculatePosition, normalizeSessionStatus,
        sessionStatusMetaMap, getStatusMeta, activeSchedulePerson, refreshScheduleActiveView,
        loadActiveSchedulePerson, acknowledgeLocalScheduleMutation, getScheduleHolidayDatesForRender,
        refreshScheduleViewWithHolidays, loadSchedulePerson,
        buildSessionCaseBadgeHtml, TIMELINE_START_HOUR, TIMELINE_END_HOUR, TOTAL_MINUTES,
        scheduleDraftSelectHtml, toggleDraftSessionSelection, isDraftSessionSelected,
        getActiveDraftSelectionSet, clearActiveDraftSessionSelection, hasPendingDraftWorkForPerson,
        resolveScheduleContextEventFromTarget, isScheduledClassSessionForQuickEdit,
        canScheduleSessionChangeDate, canScheduleSessionChangeTime, formatSessionManagementBlockerMessage,
        isScheduleEventMutableUnderClassFocus, selectedScheduleRole, syncScheduleActiveClassChipAfterStaging,
        getScheduleRange, appendSavedClassSessionsToState, patchSavedClassSessionEventInState,
        applySavedSessionScheduleUpdate, applyWorkSessionAssigneeScheduleUpdate,
        removeWorkSessionAssigneeFromSchedule,
        isScheduledWorkSessionScheduleEditable, isWorkSessionScheduleEvent,
        resolveStagingPassSessionIds, getSelectedDraftEvents,
        updateScheduleDraftSelectedControls, selectDraftSessionsInStagingPass,
        getStagedViewPaddingRangeOptions,
        getScheduleTimelinePresetBounds,
        resolveScheduleWeekTimelineBounds: (weekStart) => resolveScheduleWeekTimelineBounds(weekStart, [], {}),
        formatScheduleTimelinePresetLabel,
        fetchPersonScheduleEventsForRange,
        selectedScheduleRole,
        showLoading: (options) => {
            if (typeof global.showLoading === 'function') return global.showLoading(options);
            return null;
        },
        hideLoading: (token) => {
            if (typeof global.hideLoading === 'function') global.hideLoading(token ?? { force: true });
        },
        showBootstrapModal: showScheduleBootstrapModal,
        hideBootstrapModal: hideScheduleBootstrapModal,
        openScheduleSessionBulkSelectModal,
        clearAllScheduleSelections,
        getPendingEnrollStudentsForClass,
        clearPendingEnrollStudentsForClass,
        getPendingEnrollMetaForClass,
        setPendingEnrollMetaForClass,
        resolveScheduleClassDisplayLabel,
        classHasPendingEnrollments,
        canManagePendingEnrollmentsForDraftContext,
        stagedSessionHasPendingEnrollment,
        replacePendingEnrollStudentsForClass,
        removePendingEnrollStudentAt,
        prunePendingEnrollmentsForClass,
        buildScheduleDraftEnrollmentBadge,
        linkClassOnlyPendingEnrollmentsToStagedSessions,
        onScheduleStagedSessionsApplied: (payload) => {
            if (typeof global.__scheduleEnrollPostStageHandler === 'function') {
                void global.__scheduleEnrollPostStageHandler(payload);
            }
        },
        openPendingEnrollmentManageModal: async (classId) => {
            if (!(await ensureEnrollTools())) return;
            if (typeof global.MasterScheduleEnrollStudents?.openPendingEnrollmentManageModal === 'function') {
                global.MasterScheduleEnrollStudents.openPendingEnrollmentManageModal(classId);
            }
        },
        openSessionEnrollmentCalendar: (options) => openSessionEnrollmentCalendar(options)
      };
      const stagingExports = global.MasterScheduleViewerStaging.install(stagingDeps);
      if (stagingExports && typeof stagingExports === 'object') {
        if (typeof stagingExports.bindScheduleDragCreate === 'function') bindScheduleDragCreate = stagingExports.bindScheduleDragCreate;
        if (typeof stagingExports.resolveScheduleDraftEventFromTarget === 'function') resolveScheduleDraftEventFromTarget = stagingExports.resolveScheduleDraftEventFromTarget;
        if (typeof stagingExports.bindScheduleDraftSessionContextMenu === 'function') bindScheduleDraftSessionContextMenu = stagingExports.bindScheduleDraftSessionContextMenu;
        if (typeof stagingExports.commitScheduleDraftSessions === 'function') commitScheduleDraftSessions = stagingExports.commitScheduleDraftSessions;
        if (typeof stagingExports.getScheduleStageModalEl === 'function') getScheduleStageModalEl = stagingExports.getScheduleStageModalEl;
        if (typeof stagingExports.getDraftBatchesForPerson === 'function') getDraftBatchesForPerson = stagingExports.getDraftBatchesForPerson;
        if (typeof stagingExports.syncPartialModalFromTimelineDrafts === 'function') syncPartialModalFromTimelineDrafts = stagingExports.syncPartialModalFromTimelineDrafts;
        if (typeof stagingExports.isScheduleSavedSessionWorkActive === 'function') isScheduleSavedSessionWorkActive = stagingExports.isScheduleSavedSessionWorkActive;
        if (typeof stagingExports.isLatestScheduleSessionMutation === 'function') isLatestScheduleSessionMutation = stagingExports.isLatestScheduleSessionMutation;
        if (typeof stagingExports.buildScheduleDraftResizeHandlesHtml === 'function') buildScheduleDraftResizeHandlesHtml = stagingExports.buildScheduleDraftResizeHandlesHtml;
        if (typeof stagingExports.openScheduleDraftEditFromTarget === 'function') openScheduleDraftEditFromTarget = stagingExports.openScheduleDraftEditFromTarget;
        if (typeof stagingExports.isScheduleDraftEditInteractionTarget === 'function') isScheduleDraftEditInteractionTarget = stagingExports.isScheduleDraftEditInteractionTarget;
        if (typeof stagingExports.showScheduleDraftSessionContextMenu === 'function') showScheduleDraftSessionContextMenu = stagingExports.showScheduleDraftSessionContextMenu;
        if (typeof stagingExports.hideScheduleDraftEditOverlay === 'function') hideScheduleDraftEditOverlay = stagingExports.hideScheduleDraftEditOverlay;
        if (typeof stagingExports.hideScheduleDraftMoveOverlay === 'function') hideScheduleDraftMoveOverlay = stagingExports.hideScheduleDraftMoveOverlay;
        if (typeof stagingExports.openScheduleSavedSessionEditOverlay === 'function') openScheduleSavedSessionEditOverlay = stagingExports.openScheduleSavedSessionEditOverlay;
        if (typeof stagingExports.openScheduleWorkSessionEditOverlay === 'function') openScheduleWorkSessionEditOverlay = stagingExports.openScheduleWorkSessionEditOverlay;
        if (typeof stagingExports.openScheduleSavedSessionMoveOverlay === 'function') openScheduleSavedSessionMoveOverlay = stagingExports.openScheduleSavedSessionMoveOverlay;
        if (typeof stagingExports.openReviewStagedSessionsModal === 'function') openReviewStagedSessionsModal = stagingExports.openReviewStagedSessionsModal;
        if (typeof stagingExports.openReviewClassScheduleModal === 'function') openReviewClassScheduleModal = stagingExports.openReviewClassScheduleModal;
        if (typeof stagingExports.openScheduleClassPickerForCallback === 'function') {
            openScheduleClassPickerForEnroll = stagingExports.openScheduleClassPickerForCallback;
        }
        if (typeof stagingExports.openScheduleStageModalForClass === 'function') {
            openScheduleStageModalForClass = stagingExports.openScheduleStageModalForClass;
        }
        if (typeof stagingExports.openTeacherAvailabilityStagedReview === 'function') {
            openTeacherAvailabilityStagedReview = stagingExports.openTeacherAvailabilityStagedReview;
        }
        if (typeof stagingExports.openTeacherAvailabilityTpsaStageFlow === 'function') {
            openTeacherAvailabilityTpsaStageFlow = stagingExports.openTeacherAvailabilityTpsaStageFlow;
        }
      }
    }

    if (canSelectAnyPerson && global.MasterScheduleViewerAdmin && typeof global.MasterScheduleViewerAdmin.install === 'function') {
      scheduleAdminUi = global.MasterScheduleViewerAdmin.install({
        orgTimeZone: cfg.orgTimeZone,
        async prepareAvailability() {
            const [enroll, calendar, styles] = await Promise.all([
                ensureEnrollTools(), ensureSessionEnrollmentCalendarApi(), loadAdminStyles(adminAssets.availabilityCss)
            ]);
            return Boolean(enroll && calendar && styles);
        },
        getScheduleRange,
        getWeekDisplaySpan: readAdminWeekDisplaySpan,
        setWeekDisplaySpan: setAdminWeekDisplaySpan,
        changeRange(start, end) {
            const previous = getScheduleRange();
            if (previous.startDate === start && previous.endDate === end) return;
            const selection = {};
            const draftSelection = {};
            for (const person of scheduleState.persons) {
                const events = getScheduleEventsForPerson(person.id).filter(row => row.date >= start && row.date <= end);
                const saved = scheduleState.selectedSessionKeysByPersonId[person.id];
                const drafts = scheduleState.selectedDraftSessionIdsByPersonId[person.id];
                if (saved?.size) selection[person.id] = new Set(events.map(scheduleSessionSelectionKey).filter(key => saved.has(key)));
                if (drafts?.size) draftSelection[person.id] = new Set(events.filter(row => row.isDraft)
                    .map(row => row.sessionId || row.id).filter(id => drafts.has(id)));
            }
            if (!applyScheduleDateRange(start, end)) return;
            scheduleState.selectedSessionKeysByPersonId = selection;
            scheduleState.selectedDraftSessionIdsByPersonId = draftSelection;
            const days = scheduleRangeInclusiveDayCount();
            setActiveRangeChip(days === 14 ? 'twoWeeks' : days === 7 ? 'week' : '');
            refreshScheduleViewWithHolidays();
            const person = activeSchedulePerson();
            if (person) void loadSchedulePerson(person);
        },
        pickPerson(item) {
            const previous = scheduleState.activePersonId;
            const previousRole = activeSchedulePerson()?.selectedRole;
            const role = directoryRole();
            const person = addSchedulePerson(item, { activate: true, selectedRole: role });
            if (!person) return;
            if (person.id !== previous) notifyActiveSchedulePersonChanged();
            queueScheduleWorkspaceAutoPersist();
            resetScheduleActiveClassFilter();
            syncScheduleActiveClassesForActivePerson();
            if (previous !== person.id || previousRole !== role || !scheduleState.loadedPersonIds.has(person.id)) {
                void loadSchedulePerson(person);
            } else refreshScheduleActiveView();
        },
        escapeHtml,
        scheduleState,
        persistScheduleViewerPreferencesPartial,
        renderSchedulePersonTabs,
        mapSchedulePersonsForPreferences,
        closeOtherSchedulePopovers: () => {
          closeScheduleTimeRangePopover();
          closeScheduleStagedPaddingPopover();
          closeScheduleDaySizePopover();
          closeScheduleActiveClassPopover();
        }
      });
    }

    function countActivePersonDraftSessions() {
        if (!canDragCreateSessions) return 0;
        const person = activeSchedulePerson();
        if (!person?.id) return 0;
        const drafts = scheduleState.draftEventsByPersonId?.[person.id];
        return Array.isArray(drafts) ? drafts.length : 0;
    }

    function countSavedClassSessionsForActivePerson() {
        const person = activeSchedulePerson();
        if (!person?.id || !scheduleState.loadedPersonIds.has(person.id)) return 0;
        return getScheduleEventsForPerson(person.id).filter(isClassSessionScheduleEvent).length;
    }

    function buildScheduleSaveDraftsButtonHtml() {
        if (!canDragCreateSessions) return '';
        const count = countActivePersonDraftSessions();
        if (!count) return '';
        const label = count === 1 ? 'Save changes' : `Save changes (${count})`;
        return `<button type="button" class="btn btn-success btn-sm schedule-save-drafts-btn" data-schedule-save-drafts title="Save staged sessions to class schedules" aria-label="${escapeHtml(label)}"><i class="bi bi-check2-circle" aria-hidden="true"></i><span>${escapeHtml(label)}</span></button>`;
    }

    function buildScheduleReviewStagedButtonHtml() {
        if (!canDragCreateSessions) return '';
        const count = countActivePersonDraftSessions();
        if (!count) return '';
        const label = 'Review staged sessions';
        return `<button type="button" class="btn btn-outline-primary btn-sm schedule-review-staged-btn" data-schedule-review-staged-sessions title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}"><i class="bi bi-calendar2-week" aria-hidden="true"></i><span>${escapeHtml(label)}</span></button>`;
    }

    function buildScheduleReviewClassCalendarButtonHtml() {
        if (!canDragCreateSessions) return '';
        const savedCount = countSavedClassSessionsForActivePerson();
        if (!savedCount) return '';
        const label = 'Review class schedule';
        return `<button type="button" class="btn btn-sm btn-outline-secondary schedule-view-icon-btn schedule-review-class-calendar-btn" data-schedule-review-class-calendar title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}"><i class="bi bi-calendar2-range" aria-hidden="true"></i></button>`;
    }

    function saveScheduleViewMode(mode) {
        const normalized = resolveScheduleViewMode(mode);
        scheduleState.viewMode = normalized;
        try {
            if (window.localStorage) window.localStorage.setItem(SCHEDULE_VIEW_MODE_STORAGE_KEY, normalized);
        } catch (error) { /* storage can be unavailable */ }
    }

    function resolveSchedulePersonId(item) {
        return String(item?.personId || item?.id || item?._id || '').trim();
    }

    function directoryRole() {
        const role = String(document.getElementById('sch_role')?.value || '').trim();
        return role === 'user' ? '' : role;
    }

    function selectedScheduleRole() {
        return canSelectAnyPerson ? (activeSchedulePerson()?.selectedRole ?? directoryRole()) : directoryRole();
    }

    function activeSchedulePerson() {
        return scheduleState.persons.find((person) => person.id === scheduleState.activePersonId) || null;
    }

    function isWorkSessionSelectionKey(key) {
        return String(key || '').startsWith('work::');
    }

    function scheduleSessionSelectionKey(event) {
        if (isLeaveEvent(event) || String(event?.eventType || event?.targetType || '').trim().toLowerCase() === 'report_task') return '';
        if (isWorkSessionScheduleEvent(event)) {
            const activityId = String(event?.activityId || '').trim();
            const entryId = String(event?.activityEntryId || '').trim();
            const personId = String(event?.personId || activeSchedulePerson()?.id || '').trim();
            if (!activityId || !entryId || !personId) return '';
            return `work::${activityId}::${entryId}::${personId}`;
        }
        const classId = String(event?.classId || '').trim();
        const sessionId = String(event?.sessionId || event?.sourceSessionId || event?.id || '').trim();
        const date = String(event?.date || '').trim();
        if (!classId || !sessionId || !date) return '';
        return `${classId}::${sessionId}::${date}`;
    }

    function isClassSessionScheduleEvent(event) {
        if (!event || event.isDraft) return false;
        const eventType = String(event?.eventType || event?.targetType || '').trim().toLowerCase();
        if (eventType && eventType !== 'class_session' && eventType !== 'session') return false;
        if (isLeaveEvent(event) || isReportScheduleEvent(event)) return false;
        if (String(event?.activityId || '').trim()) return false;
        return Boolean(String(event?.classId || '').trim() && String(event?.sessionId || '').trim() && String(event?.date || '').trim());
    }

    function readSessionManagementPolicy(event) {
        const policy = event?.sessionManagement;
        if (isScheduleOnScreenManageEnabled() && !event?.isDraft && (!scheduleManagementReady() || !policy)) {
            return { canDelete: false, canChangeDate: false, canChangeTime: false, canChangeStatus: false };
        }
        if (!policy || typeof policy !== 'object') {
            return {
                canDelete: true,
                canChangeDate: true,
                canChangeTime: true,
                canChangeStatus: true
            };
        }
        return {
            canDelete: policy.canDelete !== false,
            canChangeDate: policy.canChangeDate !== false,
            canChangeTime: policy.canChangeTime !== false,
            canChangeStatus: policy.canChangeStatus !== false,
            blockers: Array.isArray(policy.blockers) ? policy.blockers : []
        };
    }

    function formatSessionManagementBlockerMessage(event, fallback = 'This session change is not allowed.') {
        const blockers = readSessionManagementPolicy(event).blockers || [];
        if (!blockers.length) return fallback;
        const labels = blockers.map((row) => String(row?.label || row?.code || '').trim()).filter(Boolean);
        return labels.length ? `${fallback}\n\nBlocked by: ${labels.join(', ')}` : fallback;
    }

    function resetScheduleActiveClassFilter() {
        scheduleState.activeClassFilterId = '';
    }

    function normalizeScheduleActiveClassItem(classMeta = {}) {
        const id = String(classMeta?.id || classMeta?.classId || '').trim();
        if (!id) return null;
        return {
            id,
            title: String(classMeta?.title || classMeta?.classLabel || classMeta?.className || id).trim(),
            code: String(classMeta?.code || '').trim(),
            status: String(classMeta?.status || 'active').trim(),
            programName: String(classMeta?.programName || '').trim(),
            termLabel: String(classMeta?.termLabel || '').trim(),
            departmentCode: String(classMeta?.departmentCode || classMeta?.departmentId || '').trim(),
            departmentName: String(classMeta?.departmentName || '').trim(),
            registrationMode: String(classMeta?.registrationMode || '').trim()
        };
    }

    function upsertScheduleActiveClassForPerson(personId, classMeta = {}) {
        const pid = String(personId || '').trim();
        const item = normalizeScheduleActiveClassItem(classMeta);
        if (!pid || !item) return;
        if (!scheduleState.activeClassesByPersonId) scheduleState.activeClassesByPersonId = {};
        const list = Array.isArray(scheduleState.activeClassesByPersonId[pid])
            ? scheduleState.activeClassesByPersonId[pid].slice()
            : [];
        const index = list.findIndex((row) => String(row?.id || '').trim() === item.id);
        if (index >= 0) list[index] = { ...list[index], ...item };
        else list.push(item);
        list.sort((a, b) => String(a.title || a.id).localeCompare(String(b.title || b.id), undefined, { sensitivity: 'base' }));
        scheduleState.activeClassesByPersonId[pid] = list;
        if (String(scheduleState.activePersonId || '').trim() === pid) {
            scheduleState.activeClasses = list;
        }
    }

    function applyScheduleActiveClassFilterAfterStaging(personId, classId) {
        const pid = String(personId || '').trim();
        const cid = String(classId || '').trim();
        if (!pid || !cid || String(scheduleState.activePersonId || '').trim() !== pid) return;
        scheduleState.activeClassFilterId = cid;
    }

    function syncScheduleActiveClassChipAfterStaging(personId, classMeta = {}) {
        const pid = String(personId || '').trim();
        const classId = String(classMeta?.classId || classMeta?.id || '').trim();
        if (!pid || !classId) return;
        upsertScheduleActiveClassForPerson(pid, classMeta);
        applyScheduleActiveClassFilterAfterStaging(pid, classId);
    }

    function syncScheduleActiveClassesForActivePerson() {
        const personId = String(activeSchedulePerson()?.id || '').trim();
        scheduleState.activeClasses = personId && Array.isArray(scheduleState.activeClassesByPersonId[personId])
            ? scheduleState.activeClassesByPersonId[personId]
            : [];
        const filterId = String(scheduleState.activeClassFilterId || '').trim();
        if (!filterId) return;
        const stillValid = scheduleState.activeClasses.some((row) => String(row?.id || '').trim() === filterId);
        if (!stillValid) scheduleState.activeClassFilterId = '';
    }

    function isScheduleEventInActiveClassFocus(event) {
        const filterId = String(scheduleState.activeClassFilterId || '').trim();
        if (!filterId) return true;
        if (isClassSessionScheduleEvent(event)) return String(event?.classId || '').trim() === filterId;
        if (event?.isDraft === true) return String(event?.classId || '').trim() === filterId;
        return false;
    }

    function isScheduleEventMutableUnderClassFocus(event) {
        return isScheduleEventInActiveClassFocus(event);
    }

    function buildScheduleClassFilterMutedClass(event) {
        return isScheduleEventInActiveClassFocus(event) ? '' : ' is-schedule-class-filter-muted';
    }

    function getScheduleActiveClassFilterLabel() {
        const filterId = String(scheduleState.activeClassFilterId || '').trim();
        if (!filterId) return 'All Active Classes';
        const match = (scheduleState.activeClasses || []).find((row) => String(row?.id || '').trim() === filterId);
        return String(match?.title || match?.id || filterId).trim() || 'Class';
    }

    function canScheduleSessionChangeDate(event) {
        if (!isScheduleEventMutableUnderClassFocus(event)) return false;
        return isScheduledClassSessionForQuickEdit(event) && readSessionManagementPolicy(event).canChangeDate === true;
    }

    function canScheduleSessionChangeTime(event) {
        if (!isScheduleEventMutableUnderClassFocus(event)) return false;
        return isScheduledClassSessionForQuickEdit(event) && readSessionManagementPolicy(event).canChangeTime === true;
    }

    function isClassSessionEligibleForStatusChange(event) {
        if (!isClassSessionScheduleEvent(event)) return false;
        if (!isScheduleEventMutableUnderClassFocus(event)) return false;
        if (event?.locked === true || event?.scheduleDisplayOnly === true) return false;
        return readSessionManagementPolicy(event).canChangeStatus === true;
    }

    function canScheduleSessionChangeStatus(event) {
        return isClassSessionEligibleForStatusChange(event);
    }

    function isScheduledClassSessionForQuickEdit(event) {
        return isClassSessionScheduleEvent(event)
            && normalizeSessionStatus(event?.status) === 'scheduled'
            && event?.locked !== true
            && event?.scheduleDisplayOnly !== true;
    }

    function isScheduledClassSessionScheduleEditable(event) {
        return isScheduleEventMutableUnderClassFocus(event)
            && isScheduledClassSessionForQuickEdit(event)
            && (canScheduleSessionChangeDate(event) || canScheduleSessionChangeTime(event));
    }

    function isWorkSessionScheduleEvent(event) {
        const type = String(event?.eventType || '').trim();
        return (type === 'school_activity' || type === 'school_activity_draft')
            && String(event?.activityEntryId || '').trim();
    }

    function buildScheduleSessionContextDataAttrs(event) {
        const selectionKey = escapeHtml(scheduleSessionSelectionKey(event));
        const keyAttr = selectionKey ? `data-schedule-session-key="${selectionKey}"` : '';
        if (isWorkSessionScheduleEvent(event)) {
            const activityId = escapeHtml(String(event.activityId || '').trim());
            const entryId = escapeHtml(String(event.activityEntryId || '').trim());
            const eventType = String(event?.eventType || '').trim() === 'school_activity_draft'
                ? 'school_activity_draft'
                : 'school_activity';
            const draftAttr = event?.isDraft === true ? ' data-activity-draft="1"' : '';
            return `${keyAttr} data-event-type="${eventType}" data-activity-id="${activityId}" data-activity-entry-id="${entryId}"${draftAttr}`;
        }
        if (event?.isDraft === true) {
            const classId = escapeHtml(String(event.classId || '').trim());
            const sessionId = escapeHtml(String(event.sessionId || event.id || '').trim());
            const sessionDate = escapeHtml(String(event.date || '').trim());
            const attemptId = escapeHtml(String(event.stagingAttemptId || '').trim());
            const attemptAttr = attemptId ? ` data-staging-attempt-id="${attemptId}"` : '';
            return `${keyAttr} data-class-id="${classId}" data-session-id="${sessionId}" data-session-date="${sessionDate}" data-event-type="schedule_draft"${attemptAttr}`;
        }
        if (!isClassSessionScheduleEvent(event)) return keyAttr;
        const classId = escapeHtml(String(event.classId || '').trim());
        const sessionId = escapeHtml(String(event.sessionId || '').trim());
        const sessionDate = escapeHtml(String(event.date || '').trim());
        const editableAttr = (isScheduleOnScreenManageEnabled() && isScheduledClassSessionScheduleEditable(event)) ? ' data-schedule-editable="1"' : '';
        return `${keyAttr} data-class-id="${classId}" data-session-id="${sessionId}" data-session-date="${sessionDate}" data-event-type="class_session"${editableAttr}`;
    }

    function resolveWorkSessionEventFromTarget(target) {
        const block = target?.closest?.('[data-event-type="school_activity"][data-activity-entry-id], [data-event-type="school_activity_draft"][data-activity-entry-id]');
        if (!block) return null;
        const person = activeSchedulePerson();
        if (!person?.id) return null;
        const activityId = String(block.getAttribute('data-activity-id') || '').trim();
        const entryId = String(block.getAttribute('data-activity-entry-id') || '').trim();
        const events = getScheduleEventsForPerson(person.id);
        return events.find((row) => String(row?.activityId || '').trim() === activityId
            && String(row?.activityEntryId || '').trim() === entryId) || null;
    }

    function resolveScheduleContextEventFromTarget(target) {
        const block = target?.closest?.('[data-event-type="class_session"][data-session-id][data-class-id]');
        if (!block) return null;
        const key = String(block.getAttribute('data-schedule-session-key') || '').trim();
        const person = activeSchedulePerson();
        if (!person?.id) return null;
        const events = getScheduleEventsForPerson(person.id);
        if (key) {
            const matched = events.find((row) => scheduleSessionSelectionKey(row) === key);
            if (matched) return matched;
        }
        const classId = String(block.getAttribute('data-class-id') || '').trim();
        const sessionId = String(block.getAttribute('data-session-id') || '').trim();
        const sessionDate = String(block.getAttribute('data-session-date') || '').trim();
        return events.find((row) => String(row?.classId || '').trim() === classId
            && String(row?.sessionId || '').trim() === sessionId
            && String(row?.date || '').trim() === sessionDate) || null;
    }

    function resolveScheduleContextEventBySessionRef(ref = {}) {
        const person = activeSchedulePerson();
        if (!person?.id) return null;
        const sessionId = String(ref.sessionId || '').trim();
        if (!sessionId) return null;
        const classId = String(ref.classId || '').trim();
        const date = String(ref.date || '').trim();
        const events = getScheduleEventsForPerson(person.id);
        return events.find((row) => {
            if (row?.isDraft === true) return false;
            const sid = String(row?.sessionId || row?.id || '').trim();
            if (sid !== sessionId) return false;
            if (classId && String(row?.classId || '').trim() !== classId) return false;
            if (date && String(row?.date || '').trim() !== date) return false;
            return isClassSessionScheduleEvent(row) || isWorkSessionScheduleEvent(row);
        }) || null;
    }

    function showScheduleSessionContextMenuFromPartialModal(ref, mouseEvent) {
        const event = resolveScheduleContextEventBySessionRef(ref);
        if (!event) return false;
        hideScheduleSessionContextMenu();
        if (typeof hideScheduleDraftSessionContextMenu === 'function') hideScheduleDraftSessionContextMenu();
        showScheduleSessionContextMenu(event, mouseEvent);
        return true;
    }

    function normalizeScheduleStatusAccessType(value) {
        return String(value || 'all').trim().toLowerCase();
    }

    function scheduleStatusMatchesCapacityMode(meta, capacityMode) {
        const mode = String(capacityMode || '').trim().toLowerCase();
        if (!mode || mode === 'both') return true;
        const capacity = String(meta?.classCapacity || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
        const normalizedCapacity = !capacity || capacity === 'all'
            ? 'both'
            : (capacity === 'one_on_one' || capacity === '1_on_1' || capacity === 'oneonone' ? 'one_on_one' : (capacity === 'group' ? 'group' : 'both'));
        if (normalizedCapacity === 'both') return true;
        return normalizedCapacity === mode;
    }

    function buildScheduleSessionStatusMenuItems(event) {
        const person = activeSchedulePerson();
        const statusMeta = Array.isArray(scheduleState.statusMetaByPersonId[person?.id || ''])
            ? scheduleState.statusMetaByPersonId[person.id]
            : [];
        const allowAdminStatuses = canSelectAnyPerson === true;
        const capacityMode = event?.isOneOnOneClass ? 'one_on_one' : 'group';
        const currentStatus = normalizeSessionStatus(event?.status);
        return statusMeta
            .filter((row) => row?.active !== false)
            .filter((row) => allowAdminStatuses || normalizeScheduleStatusAccessType(row?.accessType) !== 'admins')
            .filter((row) => scheduleStatusMatchesCapacityMode(row, capacityMode))
            .sort((a, b) => Number(a?.sortOrder || 0) - Number(b?.sortOrder || 0))
            .map((row) => ({
                code: normalizeSessionStatus(row?.code),
                label: String(row?.label || row?.code || '').trim(),
                colorBg: row?.colorBg || '#e2e3e5',
                colorText: row?.colorText || '#41464b',
                colorBorder: row?.colorBorder || '#c6c8ca',
                isCurrent: normalizeSessionStatus(row?.code) === currentStatus,
                makeUpRequired: row?.makeUpRequired === true,
                mergedSessionRequired: row?.mergedSessionRequired === true,
                requiresManageSession: row?.makeUpRequired === true
            }));
    }

    function buildWorkSessionStatusMenuItems(event) {
        const evaluationType = String(event?.evaluationType || '').trim().toLowerCase();
        if (evaluationType === 'completion') {
            const current = String(event?.completionStatus || event?.status || '').trim().toLowerCase();
            const isCompleted = current === 'completed';
            return [
                {
                    code: 'pending_completion',
                    label: 'Pending completion',
                    completionStatus: 'pending',
                    isCurrent: !isCompleted,
                    requiresManageSession: false
                },
                {
                    code: 'completed',
                    label: 'Completed',
                    completionStatus: 'completed',
                    isCurrent: isCompleted,
                    requiresManageSession: false
                }
            ];
        }
        const current = String(event?.status || 'attended').trim().toLowerCase();
        return [
            { code: 'attended', label: 'Attended', assigneeStatus: 'attended', isCurrent: current === 'attended', requiresManageSession: false },
            { code: 'absent', label: 'Absent', assigneeStatus: 'absent', isCurrent: current === 'absent', requiresManageSession: false },
            { code: 'excused', label: 'Excused', assigneeStatus: 'excused', isCurrent: current === 'excused', requiresManageSession: false }
        ];
    }

    function scheduleAttendanceFlagIsTrue(value) {
        return value === true || value === 1 || ['true', '1', 'yes', 'on'].includes(String(value || '').trim().toLowerCase());
    }

    function scheduleAttendanceIsAbsentLike(status) {
        const att = String(status || '').trim().toLowerCase();
        return att === 'absent' || att === 'acf';
    }

    function scheduleBuildLateTimingIcon(rec) {
        const late = Number(rec?.lateMinutes) || 0;
        const early = Number(rec?.earlyLeaveMinutes) || 0;
        const markAppearance = window.AttendanceMarkAppearance;
        const innerIcon = markAppearance?.buildMarkIconHtml
            ? markAppearance.buildMarkIconHtml('late')
            : '<i class="bi bi-clock-fill status-late"></i>';
        const ringClass = (late > 0 && scheduleAttendanceFlagIsTrue(rec?.lateExcused))
            || (early > 0 && scheduleAttendanceFlagIsTrue(rec?.earlyLeaveExcused))
            ? 'attendance-timing-excuse-partial'
            : '';
        if (markAppearance?.buildTimingExcuseIcon) {
            return markAppearance.buildTimingExcuseIcon(innerIcon, ringClass);
        }
        return innerIcon;
    }

    function scheduleBuildAttendanceTooltip(rec) {
        const markAppearance = window.AttendanceMarkAppearance;
        const status = String(rec?.attendance || rec?.status || '').trim().toLowerCase();
        let tooltip = 'Not marked yet';
        if (status === 'present') tooltip = markAppearance?.getMark('present')?.label || 'Present';
        else if (status === 'late') tooltip = markAppearance?.getMark('late')?.label || 'Late';
        else if (status === 'excused' || (status === 'absent' && scheduleAttendanceFlagIsTrue(rec?.absenceExcused))) {
            tooltip = markAppearance?.getMark('excused_absence')?.label || 'Excused absence';
        } else if (status === 'absent') tooltip = markAppearance?.getMark('absent')?.label || 'Absent';
        else if (status === 'acf' && scheduleAttendanceFlagIsTrue(rec?.absenceExcused)) {
            tooltip = markAppearance?.getMark('excused_absence')?.label || 'Excused ACF';
        } else if (status === 'acf') tooltip = markAppearance?.getMark('acf')?.label || 'Absent Camera Off';
        else if (status === 'not_applicable') tooltip = markAppearance?.getMark('not_applicable')?.label || 'N/A';

        const late = Number(rec?.lateMinutes) || 0;
        const early = Number(rec?.earlyLeaveMinutes) || 0;
        const parts = [tooltip];
        if (late > 0) parts.push(`Late ${late} min${scheduleAttendanceFlagIsTrue(rec?.lateExcused) ? ' (excused)' : ''}`);
        if (early > 0) parts.push(`Early leave ${early} min${scheduleAttendanceFlagIsTrue(rec?.earlyLeaveExcused) ? ' (excused)' : ''}`);
        if (scheduleAttendanceIsAbsentLike(status) && scheduleAttendanceFlagIsTrue(rec?.absenceExcused)) parts.push('Absence excused');
        if (rec?.notesPreview) parts.push(rec.notesPreview);
        return parts.join(' · ');
    }

    function scheduleBuildAttendanceMarkHtml(rec) {
        const markAppearance = window.AttendanceMarkAppearance;
        const buildIcon = (key, ringClass) => {
            if (markAppearance?.buildMarkIconHtml) {
                return ringClass
                    ? markAppearance.buildMarkIconHtml(key, { ringClass })
                    : markAppearance.buildMarkIconHtml(key);
            }
            return '';
        };
        const status = String(rec?.attendance || rec?.status || '').trim().toLowerCase();
        let icon = buildIcon('unmarked') || '<i class="bi bi-dash text-muted"></i>';
        if (status === 'present') icon = buildIcon('present');
        else if (status === 'late') icon = scheduleBuildLateTimingIcon(rec);
        else if (status === 'excused' || (status === 'absent' && scheduleAttendanceFlagIsTrue(rec?.absenceExcused))) {
            icon = buildIcon('excused_absence', 'attendance-timing-excuse-full');
        } else if (status === 'absent') icon = buildIcon('absent');
        else if (status === 'acf' && scheduleAttendanceFlagIsTrue(rec?.absenceExcused)) {
            icon = buildIcon('excused_absence', 'attendance-timing-excuse-full');
        } else if (status === 'acf') icon = buildIcon('acf');
        else if (status === 'not_applicable') icon = buildIcon('not_applicable');

        const notesIcon = rec?.hasNotes
            ? (buildIcon('notes') || '<i class="bi bi-chat-dots-fill status-notes"></i>')
            : '';
        const tooltip = escapeHtml(scheduleBuildAttendanceTooltip(rec));
        return `<div class="schedule-session-attendance-mark" title="${tooltip}">
            <span class="schedule-session-attendance-icon">${icon}</span>
            ${notesIcon ? `<span class="schedule-session-attendance-notes">${notesIcon}</span>` : ''}
            <span class="schedule-session-attendance-detail small text-muted">${tooltip}</span>
        </div>`;
    }

    function formatScheduleDateLabel(ymd) {
        const raw = String(ymd || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw || '—';
        const d = new Date(`${raw}T00:00:00`);
        if (Number.isNaN(d.getTime())) return raw;
        return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    }

    function formatScheduleEnrollmentDateRange(row) {
        const start = formatScheduleDateLabel(row?.enrollmentStartDate);
        const end = formatScheduleDateLabel(row?.enrollmentEndDate);
        if (start !== '—' && end !== '—') return `${start} – ${end}`;
        if (start !== '—') return `From ${start}`;
        if (end !== '—') return `Until ${end}`;
        return '—';
    }

    function buildAttendanceMatrixUrlForSession(event) {
        const classId = String(event?.classId || '').trim();
        const sessionId = String(event?.sessionId || '').trim();
        const sessionDate = String(event?.date || '').trim();
        const url = new URL(`${window.location.origin}/school/attendances`);
        if (classId) url.searchParams.set('classId', classId);
        if (sessionDate) {
            url.searchParams.set('startDate', sessionDate);
            url.searchParams.set('endDate', sessionDate);
        }
        if (sessionId) url.searchParams.set('sessionIds', sessionId);
        return url.pathname + url.search;
    }

    function patchScheduleEventInState(event, updates = {}) {
        const person = activeSchedulePerson();
        if (!person?.id || !event) return null;
        const events = Array.isArray(scheduleState.eventsByPersonId[person.id]) ? scheduleState.eventsByPersonId[person.id] : [];
        let patched = null;
        scheduleState.eventsByPersonId[person.id] = events.map((ev) => {
            if (isWorkSessionScheduleEvent(event)) {
                if (String(ev?.activityEntryId || '').trim() !== String(event.activityEntryId || '').trim()) return ev;
                if (String(ev?.activityId || '').trim() !== String(event.activityId || '').trim()) return ev;
                const eventPersonId = String(event.personId || person.id || '').trim();
                const rowPersonId = String(ev?.personId || '').trim();
                if (eventPersonId && rowPersonId && eventPersonId !== rowPersonId) return ev;
            } else {
                if (String(ev?.classId || '').trim() !== String(event.classId || '').trim()
                    || String(ev?.sessionId || '').trim() !== String(event.sessionId || '').trim()
                    || String(ev?.date || '').trim() !== String(event.date || '').trim()) return ev;
            }
            const next = { ...ev };
            if (updates.date) next.date = updates.date;
            if (updates.start) next.start = updates.start;
            if (updates.end) next.end = updates.end;
            if (updates.duration !== undefined) next.duration = updates.duration;
            if (updates.status) next.status = updates.status;
            if (updates.completionStatus) next.completionStatus = updates.completionStatus;
            if (updates.statusLabel) next.statusLabel = updates.statusLabel;
            patched = next;
            return next;
        });
        return patched;
    }

    function buildClassSessionCoTeacherEventFields(personId, coTeachers = []) {
        const pid = String(personId || '').trim();
        const rows = Array.isArray(coTeachers) ? coTeachers : [];
        const entry = rows.find((row) => String(row?.personId || '').trim() === pid);
        return {
            hasCoTeachers: rows.length > 0,
            coTeacherCount: rows.length,
            coTeachers: rows.map((row) => ({
                personId: String(row?.personId || ''),
                name: String(row?.name || ''),
                roleLabel: String(row?.roleLabel || ''),
                canEdit: row?.canEdit === true,
                paid: row?.paid !== false,
                paidHours: row?.paid === false ? 0 : (row?.paidHours ?? null)
            })),
            viewerIsSessionCoTeacher: Boolean(entry),
            viewerCoTeacherPaid: entry ? entry.paid !== false : null
        };
    }

    function patchClassSessionCoTeachersInState(sessionUpdates = [], { action = 'upsert', teacherId = '' } = {}) {
        const removedTeacherId = String(teacherId || '').trim();
        const isRemove = String(action || '').trim().toLowerCase() === 'remove';
        const updates = Array.isArray(sessionUpdates) ? sessionUpdates : [];
        const touchedPersonIds = new Set();
        const updateKeys = new Set(
            updates.map((row) => `${String(row?.classId || '').trim()}::${String(row?.sessionId || '').trim()}`)
        );

        Object.keys(scheduleState.eventsByPersonId || {}).forEach((personKey) => {
            const events = scheduleState.eventsByPersonId[personKey];
            if (!Array.isArray(events)) return;
            let changed = false;
            const next = [];
            events.forEach((ev) => {
                if (String(ev?.eventType || '').trim().toLowerCase() !== 'class_session') {
                    next.push(ev);
                    return;
                }
                const sessionKey = `${String(ev?.classId || '').trim()}::${String(ev?.sessionId || '').trim()}`;
                if (!updateKeys.has(sessionKey)) {
                    next.push(ev);
                    return;
                }
                const match = updates.find((row) => (
                    String(row?.classId || '').trim() === String(ev?.classId || '').trim()
                    && String(row?.sessionId || '').trim() === String(ev?.sessionId || '').trim()
                ));
                const coTeachers = Array.isArray(match?.coTeachers) ? match.coTeachers : [];
                const viewerPersonId = String(ev?.personId || personKey || '').trim();
                if (
                    isRemove
                    && removedTeacherId
                    && viewerPersonId === removedTeacherId
                    && ev.viewerIsSessionCoTeacher === true
                    && !coTeachers.some((row) => String(row?.personId || '').trim() === removedTeacherId)
                ) {
                    changed = true;
                    touchedPersonIds.add(personKey);
                    return;
                }
                next.push({
                    ...ev,
                    ...buildClassSessionCoTeacherEventFields(viewerPersonId, coTeachers)
                });
                changed = true;
                touchedPersonIds.add(personKey);
            });
            if (changed) scheduleState.eventsByPersonId[personKey] = next;
        });
        return touchedPersonIds;
    }

    function refreshClassSessionCoTeacherBlocksInView(sessionUpdates = []) {
        const person = activeSchedulePerson();
        if (!person?.id) return;
        const updates = Array.isArray(sessionUpdates) ? sessionUpdates : [];
        const updateKeys = new Set(
            updates.map((row) => `${String(row?.classId || '').trim()}::${String(row?.sessionId || '').trim()}`)
        );
        const events = getScheduleEventsForPerson(person.id).filter((ev) => (
            String(ev?.eventType || '').trim().toLowerCase() === 'class_session'
            && updateKeys.has(`${String(ev?.classId || '').trim()}::${String(ev?.sessionId || '').trim()}`)
        ));
        if (!events.length) {
            refreshScheduleActiveView();
            return;
        }
        if (events.length > 12) {
            refreshScheduleActiveView();
            return;
        }
        let failed = false;
        events.forEach((ev) => {
            if (!rerenderScheduleSessionBlockFromState(ev)) failed = true;
        });
        if (failed) refreshScheduleActiveView();
    }

    async function applyClassSessionCoTeacherChangesInView({ sessions = [], action = 'upsert', teacherId = '' } = {}) {
        const touchedPersonIds = patchClassSessionCoTeachersInState(sessions, { action, teacherId });
        refreshClassSessionCoTeacherBlocksInView(sessions);
        const tasks = [...touchedPersonIds].map((personId) => acknowledgeLocalScheduleMutation({ id: personId }));
        await Promise.all(tasks);
    }

    function normalizeScheduleSessionRefRow(row = {}) {
        return {
            classId: String(row?.classId || '').trim(),
            sessionId: String(row?.sessionId || row?.id || '').trim(),
            date: String(row?.date || row?.sessionDate || '').trim()
        };
    }

    function listLoadedSchedulePersonIds() {
        const ids = new Set();
        scheduleState.persons.forEach((person) => {
            if (person?.id && scheduleState.loadedPersonIds.has(person.id)) ids.add(person.id);
        });
        Object.keys(scheduleState.eventsByPersonId || {}).forEach((personId) => {
            if (scheduleState.loadedPersonIds.has(personId)) ids.add(personId);
        });
        return Array.from(ids);
    }

    function upsertClassSessionEventsInState(personId, events = []) {
        const pid = String(personId || '').trim();
        if (!pid) return false;
        const incoming = (Array.isArray(events) ? events : []).filter((ev) => (
            String(ev?.eventType || '').trim().toLowerCase() === 'class_session'
        ));
        if (!incoming.length) return false;
        const existing = Array.isArray(scheduleState.eventsByPersonId[pid]) ? scheduleState.eventsByPersonId[pid] : [];
        const keyOf = (ev) => buildSavedClassSessionStateKey(ev?.classId, ev?.sessionId, ev?.date);
        const incomingByKey = new Map();
        incoming.forEach((ev) => {
            const key = keyOf(ev);
            if (key && !key.endsWith('::')) incomingByKey.set(key, ev);
        });
        if (!incomingByKey.size) return false;
        const consumed = new Set();
        const next = existing.map((ev) => {
            const key = keyOf(ev);
            if (incomingByKey.has(key)) {
                consumed.add(key);
                return incomingByKey.get(key);
            }
            return ev;
        });
        incomingByKey.forEach((ev, key) => {
            if (!consumed.has(key)) next.push(ev);
        });
        scheduleState.eventsByPersonId[pid] = next;
        return true;
    }

    async function fetchScheduleViewerSessionRefresh({ personIds = [], sessionRefs = [] } = {}) {
        const ids = (Array.isArray(personIds) ? personIds : []).map((id) => String(id || '').trim()).filter(Boolean);
        const refs = (Array.isArray(sessionRefs) ? sessionRefs : [])
            .map(normalizeScheduleSessionRefRow)
            .filter((row) => row.classId && row.sessionId);
        if (!ids.length || !refs.length) return { updates: [] };
        const fetchRange = getSchedulePersonFetchRange();
        const rolesByPersonId = {};
        scheduleState.persons.forEach((person) => {
            if (!person?.id || !ids.includes(person.id)) return;
            rolesByPersonId[person.id] = String(person.selectedRole || selectedScheduleRole() || '').trim();
        });
        const res = await fetch(SCHEDULE_REFRESH_SESSIONS_API, {
            method: 'POST',
            cache: 'no-store',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                'X-AJAX-Request': 'true'
            },
            body: JSON.stringify({
                personIds: ids,
                startDate: fetchRange.startDate,
                endDate: fetchRange.endDate,
                sessionRefs: refs,
                rolesByPersonId
            })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.status !== 'success') {
            throw new Error(data.message || `Request failed (${res.status}).`);
        }
        return data.data || { updates: [] };
    }

    async function reloadLoadedSchedulePersons(options = {}) {
        const silent = options.silent !== false;
        const loaded = new Set(listLoadedSchedulePersonIds());
        await forSchedulePeople(scheduleState.persons.filter(person => loaded.has(person.id)),
            person => loadSchedulePerson(person, { silent }));
    }

    function listUnsavedWorkspacePersonIdsOnScreen() {
        if (!canSelectAnyPerson) return [];
        const loaded = new Set(listLoadedSchedulePersonIds());
        const screenIds = scheduleState.persons
            .map((person) => String(person?.id || '').trim())
            .filter((id) => id && loaded.has(id));
        if (!hasServerSavedWorkspace()) return [...new Set(screenIds)];
        const savedIds = new Set(
            (Array.isArray(initialScheduleViewerPrefs?.persons) ? initialScheduleViewerPrefs.persons : [])
                .map((row) => String(row?.id || '').trim())
                .filter(Boolean)
        );
        return [...new Set(screenIds.filter((id) => !savedIds.has(id)))];
    }

    async function reloadUnsavedWorkspacePersonSchedules(options = {}) {
        const silent = options.silent === true;
        const ids = listUnsavedWorkspacePersonIdsOnScreen();
        if (!ids.length) return false;
        const idSet = new Set(ids);
        await forSchedulePeople(
            scheduleState.persons.filter((person) => idSet.has(person.id)),
            (person) => loadSchedulePerson(person, { silent })
        );
        refreshScheduleViewWithHolidays();
        return true;
    }

    async function refreshScheduleAfterEnrollmentPipelineApply() {
        if (await reloadUnsavedWorkspacePersonSchedules({ silent: false })) return;
        await reloadLoadedSchedulePersons({ silent: true });
        refreshScheduleViewWithHolidays();
    }

    function resolveScheduleWorkspacePersonIds(affectedPersonIds = []) {
        const workspaceIds = new Set(
            scheduleState.persons
                .map((person) => String(person?.id || '').trim())
                .filter(Boolean)
        );
        const affected = (Array.isArray(affectedPersonIds) ? affectedPersonIds : [])
            .map((id) => String(id || '').trim())
            .filter((id) => workspaceIds.has(id));
        return [...new Set([
            ...listLoadedSchedulePersonIds(),
            ...affected
        ])];
    }

    function canPatchScheduleEvents(person, refs, events) {
        const existing = scheduleState.eventsByPersonId[person.id] || [];
        if (scheduleState.errorByPersonId[person.id] || !loadedScheduleMatchesSelection(person.id) || !Array.isArray(events)) return false;
        return refs.every(ref => {
            const matches = event => event?.eventType === 'class_session'
                && event.classId === ref.classId && event.sessionId === ref.sessionId;
            const next = events.find(matches);
            // Moves, newly visible classes and changes to report markers require a complete rebuild.
            return next && (!ref.date || ref.date === next.date)
                && existing.some(event => matches(event) && event.date === next.date)
                && !existing.some(event => event?.classId === ref.classId && event.eventType === 'report_task');
        });
    }

    async function applyScheduleSessionChangesInView({
        removed = [],
        upsertRefs = [],
        affectedPersonIds = [],
        showProgress = false
    } = {}) {
        let loadingToken = null;
        if (showProgress === true && typeof window.showLoading === 'function') {
            loadingToken = window.showLoading('Updating schedule view...');
        }
        try {
            const removedRows = (Array.isArray(removed) ? removed : [])
                .map(normalizeScheduleSessionRefRow)
                .filter((row) => row.classId && row.sessionId);
            const upsertRows = (Array.isArray(upsertRefs) ? upsertRefs : [])
                .map(normalizeScheduleSessionRefRow)
                .filter((row) => row.classId && row.sessionId);
            const workspaceAffectedIds = (Array.isArray(affectedPersonIds) ? affectedPersonIds : [])
                .map((id) => String(id || '').trim())
                .filter(Boolean)
                .filter((id) => scheduleState.persons.some((person) => person.id === id));
            const personIds = resolveScheduleWorkspacePersonIds(affectedPersonIds);
            const reload = new Set(removedRows.length ? personIds : workspaceAffectedIds);
            const partial = upsertRows.length ? personIds.filter(id => !reload.has(id)) : [];
            const patched = [];
            if (partial.length) {
                const reads = new Map(scheduleState.persons.filter(person => partial.includes(person.id))
                    .map(person => [person.id, beginScheduleRead(person, 'patch')]));
                let updates = [];
                try {
                    const result = await fetchScheduleViewerSessionRefresh({ personIds: partial, sessionRefs: upsertRows });
                    if (Array.isArray(result.updates)) updates = result.updates;
                } catch (_) { /* reload each unresolved person below */ }
                for (const id of partial) {
                    if (!reads.get(id)?.current()) continue;
                    const person = scheduleState.persons.find(row => row.id === id);
                    const events = updates.find(row => row?.personId === id)?.events;
                    if (scheduleState.loadingPersons.has(id) || !canPatchScheduleEvents(person, upsertRows, events)
                        || !upsertClassSessionEventsInState(id, events)) {
                        reload.add(id);
                    } else {
                        patched.push(person);
                    }
                }
            }
            if (patched.includes(activeSchedulePerson())) refreshScheduleActiveView();
            // Partial responses describe only the requested sessions, never the entire date range.
            await forSchedulePeople(scheduleState.persons.filter(person => reload.has(person.id) || patched.includes(person)),
                async person => {
                    if (reload.has(person.id)) {
                        if (!await loadSchedulePerson(person, { silent: true })) return;
                        await acknowledgeLocalScheduleMutation(person, scheduleState.scheduleFingerprintByPersonId[person.id]);
                    } else {
                        await acknowledgeLocalScheduleMutation(person);
                    }
                });
        } finally {
            if (loadingToken != null && typeof window.hideLoading === 'function') {
                window.hideLoading(loadingToken);
            }
        }
    }

    function buildSavedClassSessionStateKey(classId, sessionId, date) {
        return `${String(classId || '').trim()}::${String(sessionId || '').trim()}::${String(date || '').trim()}`;
    }

    function removeSavedClassSessionsFromState(personId, classId, rows = []) {
        const pid = String(personId || '').trim();
        const cid = String(classId || '').trim();
        if (!pid) return;
        const removeKeys = new Set(
            (Array.isArray(rows) ? rows : []).map((row) => buildSavedClassSessionStateKey(
                cid || row?.classId,
                row?.sessionId,
                row?.date || row?.sessionDate
            )).filter((key) => key && !key.endsWith('::'))
        );
        if (!removeKeys.size) return;
        const events = Array.isArray(scheduleState.eventsByPersonId[pid]) ? scheduleState.eventsByPersonId[pid] : [];
        scheduleState.eventsByPersonId[pid] = events.filter((ev) => {
            if (String(ev?.eventType || '').trim().toLowerCase() !== 'class_session') return true;
            const key = buildSavedClassSessionStateKey(ev?.classId, ev?.sessionId, ev?.date);
            return !removeKeys.has(key);
        });
    }

    function scheduleEventMergeKey(event) {
        if (!event || typeof event !== 'object') return '';
        if (isClassSessionScheduleEvent(event)) {
            return buildSavedClassSessionStateKey(event?.classId, event?.sessionId, event?.date);
        }
        if (isWorkSessionScheduleEvent(event)) {
            const activityId = String(event?.activityId || '').trim();
            const entryId = String(event?.activityEntryId || '').trim();
            const personId = String(event?.personId || '').trim();
            const date = normalizeBulkSelectIsoDate(event?.date);
            if (activityId && entryId && personId && date) {
                return `work::${activityId}::${entryId}::${personId}::${date}`;
            }
        }
        const id = String(event?.id || event?.sessionId || '').trim();
        const date = normalizeBulkSelectIsoDate(event?.date);
        return `ev::${id}::${date}`;
    }

    function removeScheduleEventsBySelectionKey(personId, selectionKey) {
        const pid = String(personId || '').trim();
        const key = String(selectionKey || '').trim();
        if (!pid || !key) return;
        scheduleState.eventsByPersonId[pid] = getScheduleEventsForPerson(pid)
            .filter((row) => scheduleSessionSelectionKey(row) !== key);
    }

    function removeWorkSessionEventsForEntryIds(personId, entryIds = []) {
        const pid = String(personId || '').trim();
        const removed = new Set((Array.isArray(entryIds) ? entryIds : []).map((id) => String(id || '').trim()).filter(Boolean));
        if (!pid || !removed.size) return;
        scheduleState.eventsByPersonId[pid] = getScheduleEventsForPerson(pid).filter((row) => {
            if (!isWorkSessionScheduleEvent(row)) return true;
            return !removed.has(String(row?.activityEntryId || '').trim());
        });
    }

    function mergePersonScheduleEventsIntoState(personId, events = []) {
        const pid = String(personId || '').trim();
        if (!pid) return 0;
        const existing = Array.isArray(scheduleState.eventsByPersonId[pid])
            ? scheduleState.eventsByPersonId[pid]
            : [];
        const index = new Map();
        existing.forEach((event, rowIndex) => {
            const key = scheduleEventMergeKey(event);
            if (key) index.set(key, rowIndex);
        });
        const merged = existing.slice();
        let added = 0;
        (Array.isArray(events) ? events : []).forEach((event) => {
            const key = scheduleEventMergeKey(event);
            if (!key || key.endsWith('::')) return;
            if (index.has(key)) {
                merged[index.get(key)] = event;
                return;
            }
            index.set(key, merged.length);
            merged.push(event);
            added += 1;
        });
        scheduleState.eventsByPersonId[pid] = merged;
        return added;
    }

    function appendSavedClassSessionsToState(personId, events = []) {
        const pid = String(personId || '').trim();
        if (!pid) return 0;
        const existing = Array.isArray(scheduleState.eventsByPersonId[pid]) ? scheduleState.eventsByPersonId[pid] : [];
        const existingKeys = new Set(
            existing
                .filter((ev) => String(ev?.eventType || '').trim().toLowerCase() === 'class_session')
                .map((ev) => buildSavedClassSessionStateKey(ev?.classId, ev?.sessionId, ev?.date))
        );
        const toAdd = (Array.isArray(events) ? events : []).filter((ev) => {
            const key = buildSavedClassSessionStateKey(ev?.classId, ev?.sessionId, ev?.date);
            return key && !key.endsWith('::') && !existingKeys.has(key);
        });
        if (!toAdd.length) return 0;
        scheduleState.eventsByPersonId[pid] = [...existing, ...toAdd];
        return toAdd.length;
    }

    function revertSavedSessionScheduleInState(event, lookupSessionDate) {
        if (!event) return;
        patchSavedClassSessionEventInState(
            { ...event, date: lookupSessionDate },
            {
                date: lookupSessionDate,
                start: event.start || event.startTime,
                end: event.end || event.endTime,
                duration: event.duration
            }
        );
        refreshScheduleActiveView();
    }

    function findScheduleEventInState(event, previousKey = '') {
        const person = activeSchedulePerson();
        const events = getScheduleEventsForPerson(person?.id);
        const prevKey = String(previousKey || scheduleSessionSelectionKey(event) || '').trim();
        if (prevKey) {
            const matched = events.find((row) => scheduleSessionSelectionKey(row) === prevKey);
            if (matched) return matched;
        }
        if (isWorkSessionScheduleEvent(event)) {
            return events.find((row) => String(row?.activityEntryId || '').trim() === String(event.activityEntryId || '').trim()
                && String(row?.activityId || '').trim() === String(event.activityId || '').trim()) || null;
        }
        return null;
    }

    function findScheduleSessionBlockElement(event, previousKey = '') {
        const prevKey = String(previousKey || scheduleSessionSelectionKey(event) || '').trim();
        if (prevKey) {
            const byKey = document.querySelector(`[data-schedule-session-key="${prevKey}"]`);
            if (byKey) return byKey;
        }
        if (isWorkSessionScheduleEvent(event)) {
            const entryId = String(event.activityEntryId || '').trim();
            const activityId = String(event.activityId || '').trim();
            if (!entryId) return null;
            if (activityId) {
                const scoped = document.querySelector(`[data-event-type="school_activity"][data-activity-entry-id="${entryId}"][data-activity-id="${activityId}"]`);
                if (scoped) return scoped;
            }
            return document.querySelector(`[data-event-type="school_activity"][data-activity-entry-id="${entryId}"]`);
        }
        return null;
    }

    function rerenderScheduleSessionBlockFromState(event, { previousKey } = {}) {
        const prevKey = String(previousKey || scheduleSessionSelectionKey(event) || '').trim();
        const updated = findScheduleEventInState(event, prevKey);
        const block = findScheduleSessionBlockElement(event, prevKey);
        if (!updated || !block) return false;
        const mode = normalizedScheduleViewMode();
        const html = mode === 'timeline'
            ? buildScheduleHorizontalBlockInner(updated)
            : buildScheduleVerticalBlockInner(updated);
        const wrapper = document.createElement('div');
        wrapper.innerHTML = html.trim();
        const next = wrapper.firstElementChild;
        if (!next) return false;
        block.replaceWith(next);
        return true;
    }

    function patchSavedClassSessionEventInState(event, updates = {}) {
        return patchScheduleEventInState(event, updates);
    }

    async function applySavedSessionScheduleUpdate({
        event,
        lookupSessionDate,
        date,
        startTime,
        endTime,
        durationHours,
        forceConflicts = false,
        mutationToken = null,
        deferPostUpdate = false,
        skipLoading = false,
        errorElementId = ''
    } = {}) {
        if (!canDragCreateSessions || !event) return false;
        const sessionId = String(event.sessionId || '').trim();
        const sessionLookupDate = String(lookupSessionDate || event.date || '').trim();
        const resolvedEnd = endTime || (scheduleCalendarCore?.addDurationToTime
            ? scheduleCalendarCore.addDurationToTime(startTime, durationHours || event.duration || 1)
            : startTime);
        const errorEl = (errorElementId && document.getElementById(errorElementId))
            || document.getElementById('scheduleDraftEditError')
            || document.getElementById('scheduleDraftMoveError');
        let loadingShown = false;
        try {
            if (!skipLoading && typeof window.showLoading === 'function') {
                window.showLoading(forceConflicts === true ? 'Saving session schedule...' : 'Updating session schedule...');
                loadingShown = true;
            }
            const res = await fetch(SCHEDULE_UPDATE_CLASS_SESSION_SCHEDULE_API, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-AJAX-Request': 'true' },
                credentials: 'same-origin',
                body: JSON.stringify({
                    classId: event.classId,
                    sessionId: event.sessionId,
                    sessionDate: sessionLookupDate,
                    date,
                    startTime,
                    endTime: resolvedEnd,
                    forceConflicts: forceConflicts === true
                })
            });
            const result = await res.json();
            if (res.status === 409 && result.code === 'SESSION_METADATA_CONFLICTS' && forceConflicts !== true) {
                if (loadingShown && typeof window.hideLoading === 'function') window.hideLoading({ force: true });
                loadingShown = false;
                if (deferPostUpdate) {
                    const message = result.message || 'Schedule conflicts were detected. No changes were applied.';
                    if (errorEl) {
                        errorEl.textContent = message;
                        errorEl.classList.remove('d-none');
                    } else if (typeof uiAlert === 'function') {
                        uiAlert(message, 'Schedule conflict', { icon: 'warning' });
                    }
                    revertSavedSessionScheduleInState(event, sessionLookupDate);
                    return false;
                }
                const conflicts = Array.isArray(result.data?.conflicts) ? result.data.conflicts : [];
                const lines = conflicts.slice(0, 5).map((row) => {
                    const parts = [row?.date, row?.existTime, row?.teacherName, row?.conflictClass].filter(Boolean);
                    return parts.join(' · ');
                }).join('\n');
                const confirmed = typeof uiConfirm === 'function'
                    ? await uiConfirm(`${result.message || 'Schedule conflicts were detected.'}${lines ? `\n\n${lines}` : ''}\n\nSave anyway?`, 'Schedule conflict', {
                        icon: 'warning',
                        cancelText: 'Cancel',
                        confirmText: 'Save anyway',
                        confirmClass: 'btn-warning btn-md'
                    })
                    : false;
                if (confirmed) {
                    return applySavedSessionScheduleUpdate({
                        event,
                        lookupSessionDate: sessionLookupDate,
                        date,
                        startTime,
                        endTime: resolvedEnd,
                        durationHours,
                        forceConflicts: true,
                        mutationToken,
                        deferPostUpdate,
                        skipLoading,
                        errorElementId
                    });
                }
                const message = result.message || 'Schedule conflicts were detected. No changes were applied.';
                if (errorEl) {
                    errorEl.textContent = message;
                    errorEl.classList.remove('d-none');
                }
                revertSavedSessionScheduleInState(event, sessionLookupDate);
                return false;
            }
            if (!res.ok || result.status !== 'success') {
                const message = result.message
                    || (result.code === 'SESSION_DATE_MOVE_BLOCKED' ? 'This session cannot be moved to another date.'
                        : result.code === 'SESSION_TIME_CHANGE_BLOCKED' ? 'This session time cannot be changed.'
                            : 'Unable to update session schedule.');
                if (errorEl) {
                    errorEl.textContent = message;
                    errorEl.classList.remove('d-none');
                } else if (typeof uiAlert === 'function') {
                    uiAlert(message, 'Update session', { icon: 'error' });
                }
                revertSavedSessionScheduleInState(event, sessionLookupDate);
                return false;
            }
            if (!isLatestScheduleSessionMutation(sessionId, mutationToken)) {
                return false;
            }
            const session = result.session || {};
            patchSavedClassSessionEventInState(
                { ...event, date: sessionLookupDate },
                {
                    date: session.date || date,
                    start: session.startTime || startTime,
                    end: session.endTime || resolvedEnd,
                    duration: session.durationHours || durationHours
                }
            );
            if (!deferPostUpdate) {
                hideScheduleDraftEditOverlay();
                hideScheduleDraftMoveOverlay();
                refreshScheduleActiveView();
                const person = activeSchedulePerson();
                if (person?.id) await acknowledgeLocalScheduleMutation(person);
                if (typeof uiAlert === 'function') {
                    await uiAlert(
                        result.message || 'Session schedule updated.',
                        'Session updated',
                        { icon: 'success' }
                    );
                }
            }
            return true;
        } catch (error) {
            const message = error.message || 'Unable to update session schedule.';
            if (errorEl) {
                errorEl.textContent = message;
                errorEl.classList.remove('d-none');
            } else if (typeof uiAlert === 'function') {
                uiAlert(message, 'Update session', { icon: 'error' });
            }
            revertSavedSessionScheduleInState(event, sessionLookupDate);
            return false;
        } finally {
            if (loadingShown && typeof window.hideLoading === 'function') window.hideLoading({ force: true });
        }
    }

    async function applyClassSessionStatusUpdate(event, status) {
        if (!event || !status) return false;
        if (!canScheduleSessionChangeStatus(event)) {
            if (typeof uiAlert === 'function') {
                uiAlert(formatSessionManagementBlockerMessage(event, 'This session status cannot be changed from Master Schedule.'), 'Session status', { icon: 'warning' });
            }
            return false;
        }
        const previousKey = scheduleSessionSelectionKey(event);
        if (typeof window.showLoading === 'function') window.showLoading('Updating session status...');
        try {
            const res = await fetch(SCHEDULE_UPDATE_CLASS_SESSION_STATUS_API, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-AJAX-Request': 'true' },
                credentials: 'same-origin',
                body: JSON.stringify({
                    classId: event.classId,
                    sessionId: event.sessionId,
                    sessionDate: event.date,
                    status
                })
            });
            const result = await res.json();
            if (result.code === 'MANAGE_SESSION_REQUIRED') {
                window.open(buildSessionManagerUrlForEvent(event), '_blank', 'noopener');
                return false;
            }
            if (!res.ok || result.status !== 'success') {
                if (typeof uiAlert === 'function') uiAlert(result.message || 'Unable to update session status.', 'Session status', { icon: 'error' });
                return false;
            }
            const session = result.session || {};
            patchScheduleEventInState(event, { status: session.status || status });
            hideScheduleSessionContextMenu();
            if (!rerenderScheduleSessionBlockFromState(event, { previousKey })) {
                refreshScheduleActiveView();
            }
            const person = activeSchedulePerson();
            if (person?.id) await acknowledgeLocalScheduleMutation(person);
            return true;
        } catch (error) {
            if (typeof uiAlert === 'function') uiAlert(error.message || 'Unable to update session status.', 'Session status', { icon: 'error' });
            return false;
        } finally {
            if (typeof window.hideLoading === 'function') window.hideLoading({ force: true });
        }
    }

    function showScheduleOperationWaitingModal(note, options = {}) {
        if (typeof window.showLoading !== 'function') return null;
        const token = window.showLoading({
            title: String(options.title || 'Master Schedule').trim() || 'Please wait',
            note: String(note || 'Processing your request...').trim(),
            operation: String(options.operation || 'Work session').trim()
        });
        return token;
    }

    function hideScheduleOperationWaitingModal(token) {
        if (typeof window.hideLoading !== 'function') return;
        window.hideLoading(token != null ? token : { force: true });
    }

    async function showScheduleOperationResultModal(message, title, options = {}, loadingToken = null) {
        hideScheduleOperationWaitingModal(loadingToken);
        if (typeof uiAlert === 'function' && String(message || '').trim()) {
            await uiAlert(message, title, options);
        }
    }

    function setActiveSavedBulkDurationChip(hours) {
        const group = document.getElementById('scheduleSavedBulkEditDurationGroup');
        if (!group) return;
        const target = Number(hours);
        group.querySelectorAll('[data-saved-bulk-edit-duration]').forEach((btn) => {
            const chip = Number(btn.getAttribute('data-saved-bulk-edit-duration'));
            btn.classList.toggle('active', chip === target);
        });
        group.querySelector('.session-stage-duration-more')?.classList.toggle('active', target > 3);
    }

    async function applyWorkSessionAssigneeScheduleUpdate({
        event,
        date,
        startTime,
        endTime,
        durationHours,
        forceConflicts = false,
        deferPostUpdate = false,
        errorElementId = ''
    } = {}) {
        if (!canManageWorkSessionsFromSchedule || !event) return false;
        const person = activeSchedulePerson();
        const personId = String(event.personId || person?.id || '').trim();
        const previousKey = scheduleSessionSelectionKey(event);
        const sourceDate = String(event?.date || '').trim();
        const resolvedEnd = endTime || (scheduleCalendarCore?.addDurationToTime
            ? scheduleCalendarCore.addDurationToTime(startTime, durationHours || event.duration || 1)
            : startTime);
        const errorEl = (errorElementId && document.getElementById(errorElementId))
            || document.getElementById('scheduleDraftEditError');
        let loadingToken = null;
        try {
            loadingToken = showScheduleOperationWaitingModal(
                forceConflicts === true ? 'Saving work session…' : 'Updating work session…',
                { operation: forceConflicts === true ? 'Saving' : 'Updating' }
            );
            const requestBody = {
                activityId: event.activityId,
                entryId: event.activityEntryId,
                personId,
                date,
                startTime,
                endTime: resolvedEnd,
                durationHours,
                forceConflicts: forceConflicts === true
            };
            const res = await fetch(SCHEDULE_RELOCATE_WORK_SESSION_ASSIGNEE_API, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-AJAX-Request': 'true' },
                credentials: 'same-origin',
                body: JSON.stringify(requestBody)
            });
            const result = await res.json().catch(() => ({}));
            if (res.status === 409 && result.code === 'SESSION_METADATA_CONFLICTS' && forceConflicts !== true) {
                hideScheduleOperationWaitingModal(loadingToken);
                loadingToken = null;
                const conflicts = Array.isArray(result.data?.conflicts) ? result.data.conflicts : [];
                const lines = conflicts.slice(0, 5).map((row) => {
                    const parts = [row?.date, row?.existTime, row?.teacherName, row?.conflictClass].filter(Boolean);
                    return parts.join(' · ');
                }).join('\n');
                const confirmed = typeof uiConfirm === 'function'
                    ? await uiConfirm(`${result.message || 'Schedule conflicts were detected.'}${lines ? `\n\n${lines}` : ''}\n\nSave anyway?`, 'Schedule conflict', {
                        icon: 'warning',
                        cancelText: 'Cancel',
                        confirmText: 'Save anyway',
                        confirmClass: 'btn-warning btn-md'
                    })
                    : false;
                if (confirmed) {
                    return applyWorkSessionAssigneeScheduleUpdate({
                        event,
                        date,
                        startTime,
                        endTime: resolvedEnd,
                        durationHours,
                        forceConflicts: true,
                        deferPostUpdate,
                        errorElementId
                    });
                }
                if (errorEl) {
                    errorEl.textContent = result.message || 'Schedule conflicts were detected. No changes were applied.';
                    errorEl.classList.remove('d-none');
                }
                return false;
            }
            if (!res.ok || result.status !== 'success') {
                const message = result.message || 'Unable to update work session.';
                if (errorEl) {
                    errorEl.textContent = message;
                    errorEl.classList.remove('d-none');
                }
                if (!deferPostUpdate) {
                    await showScheduleOperationResultModal(message, 'Work session', { icon: 'error' }, loadingToken);
                    loadingToken = null;
                }
                return false;
            }
            const serverEvents = Array.isArray(result.data?.events) ? result.data.events : [];
            const persistedStart = String(result.data?.startTime || startTime || '').trim();
            const persistedEnd = String(result.data?.endTime || resolvedEnd || '').trim();
            const removedEntryIds = Array.isArray(result.data?.removedEntryIds)
                ? result.data.removedEntryIds
                : (result.data?.sourceEntryRemoved && result.data?.sourceEntryId ? [result.data.sourceEntryId] : []);
            if (person?.id) {
                if (String(date || '').trim() !== sourceDate || removedEntryIds.length) {
                    removeScheduleEventsBySelectionKey(person.id, previousKey);
                }
                removeWorkSessionEventsForEntryIds(person.id, removedEntryIds);
                if (serverEvents.length) {
                    mergePersonScheduleEventsIntoState(person.id, serverEvents);
                } else {
                    patchScheduleEventInState(event, {
                        date,
                        start: persistedStart,
                        end: persistedEnd,
                        duration: durationHours || event.duration
                    });
                }
            }
            if (!deferPostUpdate) hideScheduleDraftEditOverlay?.();
            hideScheduleSessionContextMenu();
            // Timeline slot top/height live on the day column wrapper; inner rerender alone cannot move the card.
            refreshScheduleActiveView();
            if (person?.id) await acknowledgeLocalScheduleMutation(person);
            if (!deferPostUpdate) {
                await showScheduleOperationResultModal(
                    result.message || 'Work session updated.',
                    'Work session',
                    { icon: 'success' },
                    loadingToken
                );
                loadingToken = null;
            }
            return true;
        } catch (error) {
            const message = error.message || 'Unable to update work session.';
            if (errorEl) {
                errorEl.textContent = message;
                errorEl.classList.remove('d-none');
            }
            if (!deferPostUpdate) {
                await showScheduleOperationResultModal(message, 'Work session', { icon: 'error' }, loadingToken);
                loadingToken = null;
            }
            return false;
        } finally {
            hideScheduleOperationWaitingModal(loadingToken);
        }
    }

    async function removeWorkSessionAssigneeFromSchedule(event, {
        skipLoading = false,
        manageLoadingToken = false,
        deferViewRefresh = false,
        deferSuccessModal = false,
        deferFingerprintSync = false
    } = {}) {
        if (!canManageWorkSessionsFromSchedule || !event) return false;
        const person = activeSchedulePerson();
        const personId = String(event.personId || person?.id || '').trim();
        const previousKey = scheduleSessionSelectionKey(event);
        let loadingToken = null;
        if (!skipLoading) {
            loadingToken = showScheduleOperationWaitingModal('Removing work session assignee…', { operation: 'Remove' });
        }
        try {
            const res = await fetch(SCHEDULE_REMOVE_WORK_SESSION_ASSIGNEE_API, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-AJAX-Request': 'true' },
                credentials: 'same-origin',
                body: JSON.stringify({
                    activityId: event.activityId,
                    entryId: event.activityEntryId,
                    personId
                })
            });
            const result = await res.json().catch(() => ({}));
            if (!res.ok || result.status !== 'success') {
                await showScheduleOperationResultModal(
                    result.message || 'Unable to remove work session assignee.',
                    'Work session',
                    { icon: 'error' },
                    skipLoading || manageLoadingToken ? null : loadingToken
                );
                if (!skipLoading && !manageLoadingToken) loadingToken = null;
                return false;
            }
            const personIdKey = String(person?.id || '').trim();
            if (personIdKey) {
                removeScheduleEventsBySelectionKey(personIdKey, previousKey);
                removeWorkSessionEventsForEntryIds(
                    personIdKey,
                    Array.isArray(result.data?.removedEntryIds) ? result.data.removedEntryIds
                        : (result.data?.entryRemoved ? [event.activityEntryId] : [])
                );
            }
            hideScheduleSessionContextMenu();
            if (!deferViewRefresh) refreshScheduleActiveView();
            if (person?.id && !deferFingerprintSync) await acknowledgeLocalScheduleMutation(person);
            if (!skipLoading && !manageLoadingToken && !deferSuccessModal) {
                await showScheduleOperationResultModal(
                    result.message || 'Work session assignee removed.',
                    'Work session',
                    { icon: 'success' },
                    loadingToken
                );
                loadingToken = null;
            }
            return true;
        } catch (error) {
            await showScheduleOperationResultModal(
                error.message || 'Unable to remove work session assignee.',
                'Work session',
                { icon: 'error' },
                skipLoading || manageLoadingToken ? null : loadingToken
            );
            if (!skipLoading && !manageLoadingToken) loadingToken = null;
            return false;
        } finally {
            if (!skipLoading && !manageLoadingToken) hideScheduleOperationWaitingModal(loadingToken);
        }
    }

    async function applyWorkSessionStatusUpdate(event, item) {
        if (!event || !item) return false;
        const person = activeSchedulePerson();
        if (!person?.id) return false;
        const previousKey = scheduleSessionSelectionKey(event);
        const completionStatus = String(item.getAttribute('data-work-completion-status') || '').trim();
        const assigneeStatus = String(item.getAttribute('data-work-assignee-status') || '').trim();
        const body = {
            activityId: event.activityId,
            entryId: event.activityEntryId,
            personId: person.id
        };
        if (completionStatus) body.completionStatus = completionStatus;
        if (assigneeStatus) body.status = assigneeStatus;
        if (typeof window.showLoading === 'function') window.showLoading('Updating work session status...');
        try {
            const res = await fetch(SCHEDULE_UPDATE_WORK_SESSION_SCHEDULE_API, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-AJAX-Request': 'true' },
                credentials: 'same-origin',
                body: JSON.stringify(body)
            });
            const result = await res.json();
            if (!res.ok || result.status !== 'success') {
                if (typeof uiAlert === 'function') uiAlert(result.message || 'Unable to update work session.', 'Work session', { icon: 'error' });
                return false;
            }
            const entry = result.data?.entry || {};
            const nextStatus = completionStatus === 'completed'
                ? 'completed'
                : (completionStatus === 'pending' ? 'pending_completion' : (assigneeStatus || event.status));
            const label = entry.statusLabel || item.textContent.trim() || formatStatusLabel(nextStatus);
            const complete = completionStatus ? completionStatus === 'completed' : Boolean(assigneeStatus);
            patchScheduleEventInState(event, {
                status: nextStatus,
                completionStatus: completionStatus || event.completionStatus,
                statusLabel: label,
                completionScan: { isComplete: complete, state: complete ? 'completed' : 'pending', scanLabel: label }
            });
            hideScheduleSessionContextMenu();
            if (!rerenderScheduleSessionBlockFromState(event, { previousKey })) {
                refreshScheduleActiveView();
            }
            const person = activeSchedulePerson();
            if (person?.id) await acknowledgeLocalScheduleMutation(person);
            return true;
        } catch (error) {
            if (typeof uiAlert === 'function') uiAlert(error.message || 'Unable to update work session.', 'Work session', { icon: 'error' });
            return false;
        } finally {
            if (typeof window.hideLoading === 'function') window.hideLoading({ force: true });
        }
    }

    function buildSessionManagerUrlForEvent(event) {
        const detailsUrl = String(getEventDetailsUrl(event) || '').trim();
        if (detailsUrl) return detailsUrl;
        const classId = encodeURIComponent(String(event?.classId || '').trim());
        const sessionId = encodeURIComponent(String(event?.sessionId || '').trim());
        return `/school/classes/${classId}/sessions/${sessionId}`;
    }

    function buildRollingEnrollmentUrlForClass(classId) {
        const id = String(classId || '').trim();
        if (!id) return '';
        return `/school/classes/${encodeURIComponent(id)}/rolling-enrollment`;
    }

    function renderScheduleSessionListModalTable(rows, columns) {
        const list = Array.isArray(rows) ? rows : [];
        if (!list.length) {
            return '<div class="p-4 text-center text-muted">No students found for this session.</div>';
        }
        const head = columns.map((col) => `<th>${escapeHtml(col.label)}</th>`).join('');
        const body = list.map((row) => {
            const cells = columns.map((col) => `<td>${col.render(row)}</td>`).join('');
            return `<tr>${cells}</tr>`;
        }).join('');
        return `<div class="table-responsive"><table class="table table-sm table-hover align-middle mb-0 schedule-session-context-table"><thead class="table-light"><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
    }

    function buildScheduleSessionModalSubtitle(session) {
        const parts = [];
        if (session?.className) parts.push(session.className);
        if (session?.date) parts.push(session.date);
        const time = formatScheduleClockRange(session?.start, session?.end);
        if (time && time !== '—') parts.push(time);
        if (session?.status) parts.push(formatStatusLabel(session.status));
        return parts.join(' · ');
    }

    let scheduleSessionContextEvent = null;
    let scheduleSessionContextMenuSuppressDismissUntil = 0;
    let scheduleLongPressSuppressContextMenuUntil = 0;
    const SCHEDULE_LONG_PRESS_MS = 500;
    const SCHEDULE_LONG_PRESS_MOVE_PX = 10;
    let scheduleSessionAttendanceModalInstance = null;
    let scheduleSessionEnrollmentModalInstance = null;
    let scheduleSessionEnrollmentModalEvent = null;
    let scheduleSessionEnrollmentUseCurrentDate = false;

    function closeScheduleSessionContextStatusPicker() {
        const picker = document.getElementById('scheduleSessionContextStatusPicker');
        if (picker) {
            picker.classList.add('d-none');
            picker.classList.remove('is-drop-up', 'is-fixed-placement');
            picker.style.maxHeight = '';
            picker.style.visibility = '';
            picker.style.top = '';
            picker.style.left = '';
            picker.style.width = '';
            picker.style.maxWidth = '';
            picker.style.minWidth = '';
            picker.style.position = '';
        }
        document.getElementById('scheduleSessionContextMenu')?.classList.remove('is-status-picker-open');
        const chipBtn = document.getElementById('scheduleSessionContextStatusChip');
        if (chipBtn) {
            chipBtn.setAttribute('aria-expanded', 'false');
            chipBtn.classList.remove('is-picker-open', 'is-drop-up');
        }
    }

    function syncScheduleSessionContextStatusPickerPlacement(picker, anchorEl) {
        if (!picker || !anchorEl) return;
        const viewportMargin = 8;
        const gapPx = 6;
        picker.classList.remove('is-drop-up', 'is-fixed-placement');
        anchorEl.classList.remove('is-drop-up');
        picker.style.top = '';
        picker.style.left = '';
        picker.style.width = '';
        picker.style.maxWidth = '';
        picker.style.minWidth = '';
        picker.style.position = '';
        picker.style.maxHeight = '';
        picker.classList.add('is-fixed-placement');
        picker.style.position = 'fixed';
        picker.style.minWidth = '0';
        picker.style.maxWidth = '320px';
        picker.style.width = 'max-content';
        picker.style.visibility = 'hidden';
        picker.classList.remove('d-none');
        const anchorRect = anchorEl.getBoundingClientRect();
        const menuEl = document.getElementById('scheduleSessionContextMenu');
        const menuWidth = menuEl?.getBoundingClientRect().width || 280;
        const naturalHeight = picker.scrollHeight;
        const spaceBelow = window.innerHeight - anchorRect.bottom - viewportMargin;
        const spaceAbove = anchorRect.top - viewportMargin;
        const fitsBelow = spaceBelow >= naturalHeight + gapPx;
        const fitsAbove = spaceAbove >= naturalHeight + gapPx;
        let dropUp = false;
        if (!fitsBelow && fitsAbove) {
            dropUp = true;
        } else if (!fitsBelow && !fitsAbove) {
            dropUp = spaceAbove > spaceBelow;
        }
        const maxHeight = Math.max(96, Math.floor((dropUp ? spaceAbove : spaceBelow) - gapPx));
        const contentWidth = Math.ceil(picker.scrollWidth);
        const pickerWidth = Math.min(320, window.innerWidth - 2 * viewportMargin, Math.max(anchorRect.width, menuWidth, contentWidth));
        const left = Math.max(viewportMargin, Math.min(anchorRect.left, window.innerWidth - pickerWidth - viewportMargin));
        picker.style.left = `${left}px`;
        picker.style.width = `${pickerWidth}px`;
        picker.style.maxWidth = '320px';
        picker.style.maxHeight = `${maxHeight}px`;
        if (dropUp) {
            picker.classList.add('is-drop-up');
            anchorEl.classList.add('is-drop-up');
            const heightUsed = Math.min(naturalHeight, maxHeight);
            picker.style.top = `${Math.max(viewportMargin, anchorRect.top - gapPx - heightUsed)}px`;
        } else {
            picker.style.top = `${anchorRect.bottom + gapPx}px`;
        }
        picker.style.visibility = '';
    }

    function isScheduleSessionContextStatusItemActionable(event, item) {
        if (!item || item.isCurrent) return false;
        if (!isScheduleEventMutableUnderClassFocus(event)) return false;
        if (isWorkSessionScheduleEvent(event)) return canDragCreateSessions === true;
        return canScheduleSessionChangeStatus(event);
    }

    function buildScheduleSessionContextStatusPickerItemHtml(event, item) {
        const attrs = [
            `data-schedule-session-status="${escapeHtml(item.code)}"`,
            item.requiresManageSession ? 'data-requires-manage-session="1"' : '',
            item.mergedSessionRequired ? 'data-merge-session-required="1"' : '',
            item.completionStatus ? `data-work-completion-status="${escapeHtml(item.completionStatus)}"` : '',
            item.assigneeStatus ? `data-work-assignee-status="${escapeHtml(item.assigneeStatus)}"` : ''
        ].filter(Boolean).join(' ');
        const chipStyle = `style="background:${escapeHtml(item.colorBg)};color:${escapeHtml(item.colorText)};border-color:${escapeHtml(item.colorBorder)};"`;
        return `<button type="button" class="schedule-session-context-status-picker-item" role="menuitem" ${attrs}><span class="schedule-session-context-status-chip" ${chipStyle}>${escapeHtml(item.label)}</span></button>`;
    }

    let contextTrigger = null;
    function hideScheduleSessionContextMenu() {
        const menu = document.getElementById('scheduleSessionContextMenu');
        if (!menu) return;
        closeScheduleSessionContextStatusPicker();
        menu.classList.add('d-none');
        menu.classList.remove('show');
        menu.setAttribute('aria-hidden', 'true');
        scheduleSessionContextEvent = null;
    }

    function renderScheduleSessionContextStatusList(event) {
        const container = document.getElementById('scheduleSessionContextStatusList');
        if (!container) return;
        const items = isWorkSessionScheduleEvent(event)
            ? buildWorkSessionStatusMenuItems(event).map(item => ({
                ...item, ...global.ScheduleCompletionDisplay.workStatusColors(item.code, sessionStatusMetaMap)
            }))
            : buildScheduleSessionStatusMenuItems(event);
        if (!items.length) {
            container.innerHTML = '<div class="schedule-session-context-status-empty">No statuses available</div>';
            return;
        }
        const current = items.find(item => item.isCurrent) || {
            code: event.status,
            label: event.statusLabel || formatStatusLabel(event.status),
            ...(isWorkSessionScheduleEvent(event)
                ? global.ScheduleCompletionDisplay.workStatusColors(event.status, sessionStatusMetaMap)
                : getStatusMeta(event.status))
        };
        const changeableItems = items.filter((item) => isScheduleSessionContextStatusItemActionable(event, item));
        const canChangeStatus = changeableItems.length > 0;
        const chipBtnStyle = `style="background:${escapeHtml(current.colorBg)};color:${escapeHtml(current.colorText)};border-color:${escapeHtml(current.colorBorder)};"`;
        const pickerHtml = changeableItems.map((item) => buildScheduleSessionContextStatusPickerItemHtml(event, item)).join('');
        const chevron = canChangeStatus
            ? '<i class="bi bi-chevron-down schedule-session-context-status-chip-toggle-chevron" aria-hidden="true"></i>'
            : '';
        container.innerHTML = `
            <div class="schedule-session-context-status-host">
                <button type="button" id="scheduleSessionContextStatusChip" class="schedule-session-context-status-chip-toggle"
                    ${chipBtnStyle}
                    ${canChangeStatus ? 'aria-haspopup="true" aria-expanded="false"' : 'disabled'}
                    title="${canChangeStatus ? 'Change session status' : 'Session status'}">
                    <span class="schedule-session-context-status-chip-label">${escapeHtml(current.label)}</span>
                    ${chevron}
                </button>
                <div id="scheduleSessionContextStatusPicker" class="schedule-session-context-status-picker d-none" role="menu">
                    ${pickerHtml}
                </div>
            </div>
        `;
    }

    function renderScheduleSessionContextMenuHeader(event) {
        const titleEl = document.getElementById('scheduleSessionContextMenuTitle');
        const metaEl = document.getElementById('scheduleSessionContextMenuMeta');
        if (!titleEl || !metaEl || !event) return;
        const classLabel = String(event?.className || '').trim();
        const displayedTitle = (isClassSessionScheduleEvent(event) && classLabel)
            ? classLabel
            : getEventTitle(event);
        titleEl.textContent = displayedTitle;
        const classId = String(event?.classId || '').trim();
        const canOpenClassForm = Boolean(classId) && isClassSessionScheduleEvent(event);
        titleEl.classList.toggle('is-navigable', canOpenClassForm);
        titleEl.disabled = !canOpenClassForm;
        titleEl.title = canOpenClassForm ? 'Open class form (opens in new tab)' : '';
        const meta = [
            String(event?.date || '').trim(),
            formatScheduleClockRange(event?.start, event?.end),
            formatStatusLabel(event?.status)
        ].filter((part) => part && part !== '—').join(' · ');
        metaEl.textContent = meta;
        metaEl.classList.toggle('d-none', !meta);
    }

    function appendScheduleSessionInfoRow(rows, label, value) {
        const cleaned = normalizeScheduleTooltipValue(value);
        if (!cleaned) return;
        rows.push(
            '<div class="schedule-session-info-row"><dt>'
            + escapeHtml(label)
            + '</dt><dd>'
            + escapeHtml(cleaned)
            + '</dd></div>'
        );
    }

    function formatScheduleRegistrationMode(mode) {
        const token = String(mode || '').trim().toLowerCase();
        if (token === 'rolling') return 'Rolling';
        if (token === 'term_based') return 'Term-based';
        return '';
    }

    function buildScheduleSessionContextInfoHtml(event) {
        const lifecycle = event?.classLifecycle && typeof event.classLifecycle === 'object' ? event.classLifecycle : {};
        const classRows = [];
        appendScheduleSessionInfoRow(classRows, 'Name', event?.className);
        appendScheduleSessionInfoRow(classRows, 'Registration', formatScheduleRegistrationMode(lifecycle.registrationMode));
        const cycleStart = String(lifecycle.cycleStartDate || '').trim();
        const cycleEnd = String(lifecycle.cycleEndDate || '').trim();
        if (cycleStart || cycleEnd) {
            const cycleLabel = [formatScheduleDateLabel(cycleStart), formatScheduleDateLabel(cycleEnd)].filter(Boolean).join(' – ');
            appendScheduleSessionInfoRow(classRows, 'Cycle', cycleLabel);
        }
        if (Number(lifecycle.cycleNo) > 0) {
            appendScheduleSessionInfoRow(classRows, 'Cycle number', String(lifecycle.cycleNo));
        }
        appendScheduleSessionInfoRow(classRows, 'Student', event?.soloStudentName || event?.singleStudentName);

        const sessionRows = [];
        appendScheduleSessionInfoRow(sessionRows, 'Date', formatScheduleDateLabel(event?.date));
        const timeLabel = formatScheduleClockRange(event?.start, event?.end);
        if (timeLabel && timeLabel !== '-') appendScheduleSessionInfoRow(sessionRows, 'Time', timeLabel);
        const hours = Number(event?.duration);
        if (Number.isFinite(hours) && hours > 0) {
            appendScheduleSessionInfoRow(sessionRows, 'Duration', `${hours.toFixed(2)} h`);
        }
        appendScheduleSessionInfoRow(sessionRows, 'Status', formatStatusLabel(event?.status));
        appendScheduleSessionInfoRow(sessionRows, 'Role', event?.roleLabel);
        if (window.ScheduleCompletionDisplay && window.ScheduleCompletionDisplay.isMakeupRequiredDisplayEvent(event)) {
            appendScheduleSessionInfoRow(sessionRows, 'Make-up', window.ScheduleCompletionDisplay.MAKEUP_DISPLAY_TEXT);
        }
        if (event?.locked === true) appendScheduleSessionInfoRow(sessionRows, 'Locked', 'Yes');

        const section = (title, rows) => {
            if (!rows.length) return '';
            return '<section class="schedule-session-info-section"><h6>'
                + escapeHtml(title)
                + '</h6><dl>'
                + rows.join('')
                + '</dl></section>';
        };
        return section('Class', classRows) + section('Session', sessionRows) + buildScheduleSessionCoTeacherInfoHtml(event);
    }

    function buildScheduleSessionCoTeacherInfoHtml(event) {
        const rows = Array.isArray(event?.coTeachers) ? event.coTeachers : [];
        const mainTeacherId = String(event?.mainTeacherId || '').trim();
        const mainTeacherName = String(event?.mainTeacherName || '').trim();
        const blocks = [];
        if (mainTeacherName) {
            const mainLines = [];
            appendScheduleSessionInfoRow(mainLines, 'Name', mainTeacherName);
            appendScheduleSessionInfoRow(mainLines, 'Role', 'Main teacher');
            blocks.push('<div class="schedule-session-info-coteacher"><dl>' + mainLines.join('') + '</dl></div>');
        }
        if (!blocks.length && !rows.length) return '';
        blocks.push(...rows.filter((row) => {
            const personId = String(row?.personId || '').trim();
            return !personId || !mainTeacherId || personId !== mainTeacherId;
        }).map((row) => {
            const lines = [];
            appendScheduleSessionInfoRow(lines, 'Name', row?.name);
            appendScheduleSessionInfoRow(lines, 'Role', row?.roleLabel);
            appendScheduleSessionInfoRow(lines, 'Can edit', row?.canEdit === true ? 'Yes' : 'No');
            appendScheduleSessionInfoRow(lines, 'Pay', row?.paid === false ? 'Unpaid' : 'Paid');
            if (row?.paid !== false && row?.paidHours != null && row?.paidHours !== '') {
                const hours = Number(row.paidHours);
                if (Number.isFinite(hours)) appendScheduleSessionInfoRow(lines, 'Paid hours', `${hours.toFixed(2)} h`);
            }
            return '<div class="schedule-session-info-coteacher"><dl>' + lines.join('') + '</dl></div>';
        }));
        return '<section class="schedule-session-info-section"><h6>Teachers</h6>' + blocks.join('') + '</section>';
    }

    function openScheduleSessionContextInfoModal(event) {
        const modalEl = document.getElementById('scheduleSessionContextInfoModal');
        const body = document.getElementById('scheduleSessionContextInfoModalBody');
        const subtitle = document.getElementById('scheduleSessionContextInfoModalSubtitle');
        if (!modalEl || !body || !event || !window.bootstrap?.Modal) return;
        if (subtitle) {
            subtitle.textContent = String(event.className || event.title || '').trim();
            const badge = document.createElement('span');
            const scan = global.ScheduleCompletionDisplay.resolveScheduleCompletionScan(event, sessionStatusMetaMap);
            badge.className = 'badge ms-2';
            badge.style.cssText = scan.badgeStyle;
            badge.textContent = scan.scanLabel;
            subtitle.append(badge);
        }
        body.innerHTML = buildScheduleSessionContextInfoHtml(event) || '<p class="text-muted mb-0">No details are available for this item.</p>';
        showScheduleBootstrapModal(modalEl);
    }

    function showScheduleSessionContextMenu(event, mouseEvent) {
        const menu = document.getElementById('scheduleSessionContextMenu');
        const isClass = isClassSessionScheduleEvent(event);
        const isWork = isWorkSessionScheduleEvent(event);
        if (!menu || (!isClass && !isWork)) return;
        contextTrigger = mouseEvent.target?.closest?.('[tabindex],button') || document.activeElement;
        scheduleAdminUi?.anchorSession?.(event.date);
        scheduleSessionContextEvent = event;
        const isBulkSavedContext = isSavedSessionMultiSelectContextMenu(event);
        const bulkSection = document.getElementById('scheduleSessionContextMenuBulk');
        const bulkDivider = document.getElementById('scheduleSessionContextMenuBulkDivider');
        if (isBulkSavedContext) {
            const selectedCount = countActiveScheduleSelectedSessions();
            const titleEl = document.getElementById('scheduleSessionContextMenuTitle');
            const metaEl = document.getElementById('scheduleSessionContextMenuMeta');
            if (titleEl) titleEl.textContent = `${String(selectedCount)} sessions selected`;
            if (metaEl) {
                metaEl.textContent = 'Edit or delete selected sessions';
                metaEl.classList.remove('d-none');
            }
            const filterId = String(scheduleState.activeClassFilterId || '').trim();
            const selectedClassId = activeScheduleSelectedClassId();
            const selectionKind = activeScheduleSelectionKind();
            const bulkClassActionAllowed = selectionKind === 'work'
                ? canManageWorkSessionsFromSchedule
                : (!filterId || (selectedClassId && selectedClassId === filterId));
            const bulkEditBtn = document.getElementById('btn_scheduleSessionContextEditSelected');
            if (bulkEditBtn) {
                bulkEditBtn.disabled = !bulkClassActionAllowed;
                bulkEditBtn.classList.toggle('disabled', !bulkClassActionAllowed);
                bulkEditBtn.setAttribute('aria-disabled', bulkClassActionAllowed ? 'false' : 'true');
            }
            const bulkDeleteBtn = document.getElementById('btn_scheduleSessionContextDeleteSelected');
            if (bulkDeleteBtn) {
                bulkDeleteBtn.disabled = !bulkClassActionAllowed;
                bulkDeleteBtn.classList.toggle('disabled', !bulkClassActionAllowed);
                bulkDeleteBtn.setAttribute('aria-disabled', bulkClassActionAllowed ? 'false' : 'true');
            }
            bulkSection?.classList.remove('d-none');
            bulkDivider?.classList.remove('d-none');
            document.getElementById('btn_scheduleSessionContextUnselectAllBulk')?.classList.remove('d-none');
            document.getElementById('btn_scheduleSessionContextEdit')?.classList.add('d-none');
            document.getElementById('btn_scheduleSessionContextMove')?.classList.add('d-none');
            document.getElementById('btn_scheduleSessionContextDelete')?.classList.add('d-none');
            document.getElementById('btn_scheduleSessionContextAttendance')?.classList.add('d-none');
            document.getElementById('btn_scheduleSessionContextEnrollment')?.classList.add('d-none');
            document.getElementById('btn_scheduleSessionContextEnrollStudent')?.classList.add('d-none');
            document.getElementById('btn_scheduleSessionContextOneOnOneAdjust')?.classList.add('d-none');
            document.getElementById('btn_scheduleSessionContextAssignReport')?.classList.add('d-none');
            document.getElementById('btn_scheduleSessionContextOpenSession')?.classList.add('d-none');
            document.getElementById('btn_scheduleSessionContextRollingEnrollment')?.classList.add('d-none');
            document.querySelectorAll('#scheduleSessionContextMenu .schedule-session-context-menu-divider').forEach((el) => {
                if (el.id === 'scheduleSessionContextMenuBulkDivider') return;
                el.classList.add('d-none');
            });
            document.querySelector('#scheduleSessionContextMenu .schedule-session-context-menu-section-label')?.classList.add('d-none');
            document.getElementById('btn_scheduleSessionContextInfo')?.classList.add('d-none');
            document.getElementById('scheduleSessionContextStatusList')?.classList.add('d-none');
            document.getElementById('btn_scheduleSessionContextSelect')?.classList.add('d-none');
            document.getElementById('btn_scheduleSessionContextUnselectAll')?.classList.add('d-none');
            document.getElementById('btn_scheduleSessionContextUndoTakeOver')?.classList.add('d-none');
            document.getElementById('btn_scheduleSessionContextUndoMerge')?.classList.add('d-none');
        } else {
            renderScheduleSessionContextMenuHeader(event);
            renderScheduleSessionContextStatusList(event);
            bulkSection?.classList.add('d-none');
            bulkDivider?.classList.add('d-none');
            const canManageWork = isWork && canManageWorkSessionsFromSchedule;
            document.getElementById('btn_scheduleSessionContextSelect')?.classList.toggle('d-none', !(isClass || canManageWork));
            const savedSelectedCount = countActiveScheduleSelectedSessions();
            const showUnselectAll = (canSelectAnyPerson || canManageWork) && (isClass || isWork) && savedSelectedCount > 0;
            document.getElementById('btn_scheduleSessionContextUnselectAll')?.classList.toggle('d-none', !showUnselectAll);
            document.getElementById('btn_scheduleSessionContextUnselectAllBulk')?.classList.add('d-none');
            const canUndoMerge = isClass
                && typeof global.canUndoMergeScheduleEvent === 'function'
                && global.canUndoMergeScheduleEvent(event);
            const canUndoTakeOver = isClass
                && !canUndoMerge
                && typeof global.canUndoTakeOverScheduleEvent === 'function'
                && global.canUndoTakeOverScheduleEvent(event);
            document.getElementById('btn_scheduleSessionContextUndoMerge')?.classList.toggle('d-none', !canUndoMerge);
            document.getElementById('btn_scheduleSessionContextUndoTakeOver')?.classList.toggle('d-none', !canUndoTakeOver);
            const quickEdit = (isClass && isScheduledClassSessionScheduleEditable(event))
                || (isWork && isScheduledWorkSessionScheduleEditable(event));
            const canMoveDate = isClass && canScheduleSessionChangeDate(event);
            document.getElementById('btn_scheduleSessionContextEdit')?.classList.toggle('d-none', !quickEdit);
            document.getElementById('btn_scheduleSessionContextMove')?.classList.toggle('d-none', !(isClass && quickEdit && canMoveDate));
            const showDelete = isWork
                ? canManageWork
                : (canDeleteClassSessions
                    && isClass
                    && readSessionManagementPolicy(event).canDelete !== false);
            document.getElementById('btn_scheduleSessionContextDelete')?.classList.toggle('d-none', !showDelete);
            document.getElementById('btn_scheduleSessionContextAttendance')?.classList.toggle('d-none', !isClass);
            document.getElementById('btn_scheduleSessionContextEnrollment')?.classList.toggle('d-none', !isClass);
            const showEnrollStudent = canOpenRollingEnrollment
                && canSelectAnyPerson
                && scheduleEventIsRollingGroupClassSession(event);
            document.getElementById('btn_scheduleSessionContextEnrollStudent')?.classList.toggle('d-none', !showEnrollStudent);
            const showOneOnOneAdjust = canSelectAnyPerson && scheduleEventIsRollingOneOnOneClassSession(event);
            document.getElementById('btn_scheduleSessionContextOneOnOneAdjust')?.classList.toggle('d-none', !showOneOnOneAdjust);
            const showAssignReport = canAssignSessionReports && isClass && event?.isDraft !== true;
            document.getElementById('btn_scheduleSessionContextAssignReport')?.classList.toggle('d-none', !showAssignReport);
            const manageUrl = buildSessionManagerUrlForEvent(event);
            document.getElementById('btn_scheduleSessionContextOpenSession')?.classList.toggle('d-none', !manageUrl);
            const classId = String(event?.classId || '').trim();
            const rollingEnrollmentUrl = buildRollingEnrollmentUrlForClass(classId);
            document.getElementById('btn_scheduleSessionContextRollingEnrollment')?.classList.toggle(
                'd-none',
                !(canOpenRollingEnrollment && isClass && rollingEnrollmentUrl)
            );
            document.querySelectorAll('#scheduleSessionContextMenu .schedule-session-context-menu-divider').forEach((el) => {
                if (el.id === 'scheduleSessionContextMenuBulkDivider') return;
                el.classList.remove('d-none');
            });
            document.querySelector('#scheduleSessionContextMenu .schedule-session-context-menu-section-label')?.classList.remove('d-none');
            document.getElementById('btn_scheduleSessionContextInfo')?.classList.remove('d-none');
            document.getElementById('scheduleSessionContextStatusList')?.classList.remove('d-none');
            if (isWork) {
                ['btn_scheduleSessionContextEdit', 'btn_scheduleSessionContextDelete'].forEach((btnId) => {
                    const btn = document.getElementById(btnId);
                    if (!btn || btn.classList.contains('d-none')) return;
                    const allowed = canManageWork;
                    btn.disabled = !allowed;
                    btn.classList.toggle('disabled', !allowed);
                    btn.setAttribute('aria-disabled', allowed ? 'false' : 'true');
                });
            } else {
                const mutable = isScheduleEventMutableUnderClassFocus(event);
                const classFilterAllowed = isScheduleSessionDeleteAllowedForClassFilter(event);
                ['btn_scheduleSessionContextEdit', 'btn_scheduleSessionContextMove', 'btn_scheduleSessionContextDelete'].forEach((btnId) => {
                    const btn = document.getElementById(btnId);
                    if (!btn || btn.classList.contains('d-none')) return;
                    const allowed = btnId === 'btn_scheduleSessionContextDelete'
                        ? (mutable && classFilterAllowed)
                        : mutable;
                    btn.disabled = !allowed;
                    btn.classList.toggle('disabled', !allowed);
                    btn.setAttribute('aria-disabled', allowed ? 'false' : 'true');
                });
            }
        }
        if (menu.parentElement !== document.body) document.body.appendChild(menu);
        menu.classList.remove('d-none');
        menu.classList.add('show');
        const menuWidth = menu.offsetWidth;
        const menuHeight = menu.offsetHeight;
        const left = Math.min(mouseEvent.clientX, window.innerWidth - menuWidth - 8);
        const top = Math.min(mouseEvent.clientY, window.innerHeight - menuHeight - 8);
        menu.style.position = 'fixed';
        menu.style.left = `${Math.max(8, left)}px`;
        menu.style.top = `${Math.max(8, top)}px`;
        menu.style.zIndex = '2200';
        menu.setAttribute('aria-hidden', 'false');
        scheduleSessionContextMenuSuppressDismissUntil = Date.now() + 250;
    }

    async function loadScheduleSessionAttendanceModal(event) {
        const bodyEl = document.getElementById('scheduleSessionAttendanceModalBody');
        const subtitleEl = document.getElementById('scheduleSessionAttendanceModalSubtitle');
        if (!bodyEl || !event) return;
        bodyEl.innerHTML = '<div class="p-4 text-center text-muted"><span class="spinner-border spinner-border-sm me-2"></span>Loading attendance list...</div>';
        if (subtitleEl) subtitleEl.textContent = buildScheduleSessionModalSubtitle({ className: event.className, date: event.date, start: event.start, end: event.end, status: event.status });
        const params = new URLSearchParams({
            classId: String(event.classId || '').trim(),
            sessionId: String(event.sessionId || '').trim()
        });
        const res = await fetch(`/school/schedules/api/session-attendance-list?${params.toString()}`, {
            headers: { 'X-AJAX-Request': 'true' },
            cache: 'no-store'
        });
        const result = await res.json();
        if (!res.ok || result.status !== 'success') throw new Error(result.message || 'Unable to load attendance list.');
        if (subtitleEl) subtitleEl.textContent = buildScheduleSessionModalSubtitle(result.session || {});
        bodyEl.innerHTML = renderScheduleSessionListModalTable(result.students, [
            { label: 'Student', render: (row) => `<div class="fw-semibold">${escapeHtml(row.name || row.personId || '')}</div>` },
            { label: 'Attendance', render: (row) => scheduleBuildAttendanceMarkHtml(row) },
            { label: 'Applicability', render: (row) => `<span class="small text-muted">${escapeHtml(row.applicability || '')}</span>` }
        ]);
    }

    async function openScheduleSessionAttendanceModal(event) {
        const modalEl = document.getElementById('scheduleSessionAttendanceModal');
        const openSessionEl = document.getElementById('btn_scheduleSessionAttendanceOpenSession');
        const openMatrixEl = document.getElementById('btn_scheduleSessionAttendanceOpenMatrix');
        if (!modalEl || !event) return;
        if (!scheduleSessionAttendanceModalInstance && window.bootstrap?.Modal) {
            scheduleSessionAttendanceModalInstance = window.bootstrap.Modal.getOrCreateInstance(modalEl);
        }
        if (openSessionEl) openSessionEl.href = buildSessionManagerUrlForEvent(event);
        if (openMatrixEl) openMatrixEl.href = buildAttendanceMatrixUrlForSession(event);
        showScheduleBootstrapModal(modalEl);
        try {
            await loadScheduleSessionAttendanceModal(event);
        } catch (error) {
            const bodyEl = document.getElementById('scheduleSessionAttendanceModalBody');
            if (bodyEl) bodyEl.innerHTML = `<div class="p-4 text-danger">${escapeHtml(error.message || 'Unable to load attendance list.')}</div>`;
        }
    }

    function renderScheduleEnrollmentAsOfNote(result) {
        const noteEl = document.getElementById('scheduleSessionEnrollmentAsOfNote');
        if (!noteEl) return;
        const sessionDate = String(result?.session?.date || '').trim();
        const asOfDate = String(result?.asOfDate || '').trim();
        if (!asOfDate || asOfDate === sessionDate) {
            noteEl.textContent = `Usage shown as of session date (${formatScheduleDateLabel(sessionDate)}).`;
            return;
        }
        noteEl.textContent = `Usage shown as of today (${formatScheduleDateLabel(asOfDate)}).`;
    }

    async function loadScheduleSessionEnrollmentModal(event, { useCurrentDate = false } = {}) {
        const bodyEl = document.getElementById('scheduleSessionEnrollmentModalBody');
        const subtitleEl = document.getElementById('scheduleSessionEnrollmentModalSubtitle');
        const refreshBtn = document.getElementById('btn_scheduleSessionEnrollmentRefreshCurrent');
        if (!bodyEl || !event) return;
        scheduleSessionEnrollmentUseCurrentDate = useCurrentDate === true;
        bodyEl.innerHTML = '<div class="p-4 text-center text-muted"><span class="spinner-border spinner-border-sm me-2"></span>Loading enrollment list...</div>';
        if (subtitleEl) subtitleEl.textContent = buildScheduleSessionModalSubtitle({ className: event.className, date: event.date, start: event.start, end: event.end, status: event.status });
        const params = new URLSearchParams({
            classId: String(event.classId || '').trim(),
            sessionId: String(event.sessionId || '').trim()
        });
        if (useCurrentDate) params.set('useCurrentDate', '1');
        const res = await fetch(`/school/schedules/api/session-enrollment-list?${params.toString()}`, {
            headers: { 'X-AJAX-Request': 'true' },
            cache: 'no-store'
        });
        const result = await res.json();
        if (!res.ok || result.status !== 'success') throw new Error(result.message || 'Unable to load enrollment list.');
        if (subtitleEl) subtitleEl.textContent = buildScheduleSessionModalSubtitle(result.session || {});
        renderScheduleEnrollmentAsOfNote(result);
        if (refreshBtn) {
            refreshBtn.disabled = result.asOfMode === 'current';
            refreshBtn.textContent = result.asOfMode === 'current' ? 'Showing today' : 'Update to today';
        }
        bodyEl.innerHTML = renderScheduleSessionListModalTable(result.students, [
            { label: 'Student', render: (row) => `<div class="fw-semibold">${escapeHtml(row.name || row.personId || '')}</div>` },
            { label: 'Enrollment window', render: (row) => `<span class="small">${escapeHtml(formatScheduleEnrollmentDateRange(row))}</span>` },
            { label: 'Target', render: (row) => `<span class="small text-muted">${escapeHtml(row.capLabel || '—')}</span>` },
            { label: 'Consumed', render: (row) => `<span class="small">${escapeHtml(row.consumedLabel || '—')}</span>` },
            { label: 'Remaining', render: (row) => `<span class="small">${escapeHtml(row.remainingLabel || '—')}</span>` }
        ]);
    }

    async function openScheduleSessionEnrollmentModal(event) {
        const modalEl = document.getElementById('scheduleSessionEnrollmentModal');
        const openSessionEl = document.getElementById('btn_scheduleSessionEnrollmentOpenSession');
        if (!modalEl || !event) return;
        scheduleSessionEnrollmentModalEvent = event;
        if (!scheduleSessionEnrollmentModalInstance && window.bootstrap?.Modal) {
            scheduleSessionEnrollmentModalInstance = window.bootstrap.Modal.getOrCreateInstance(modalEl);
        }
        if (openSessionEl) openSessionEl.href = buildSessionManagerUrlForEvent(event);
        showScheduleBootstrapModal(modalEl);
        try {
            await loadScheduleSessionEnrollmentModal(event, { useCurrentDate: false });
        } catch (error) {
            const bodyEl = document.getElementById('scheduleSessionEnrollmentModalBody');
            if (bodyEl) bodyEl.innerHTML = `<div class="p-4 text-danger">${escapeHtml(error.message || 'Unable to load enrollment list.')}</div>`;
        }
    }

    function isScheduleContextMenuTriggerIgnored(target) {
        if (!target) return true;
        if (target.closest('.schedule-event-info-btn')) return true;
        if (target.closest('[data-schedule-session-select], .schedule-session-select')) return true;
        if (target.closest('[data-schedule-draft-select], .schedule-draft-select')) return true;
        if (target.closest('.schedule-draft-resize-handle')) return true;
        return false;
    }

    function isScheduleSessionContextMenuTarget(target) {
        if (!target || isScheduleContextMenuTriggerIgnored(target)) return false;
        return Boolean(target.closest('.event-block, .vertical-event-block, .cal-session-chip'));
    }

    function openScheduleSessionContextMenuFromTarget(target, uiEvent) {
        if (isScheduleContextMenuTriggerIgnored(target)) return false;
        const draftEvent = resolveScheduleDraftEventFromTarget(target);
        if (draftEvent) {
            uiEvent.preventDefault?.();
            uiEvent.stopPropagation?.();
            if (isWorkSessionScheduleEvent(draftEvent)) {
                showScheduleSessionContextMenu(draftEvent, uiEvent);
            } else {
                showScheduleDraftSessionContextMenu(draftEvent, uiEvent, 'timeline');
            }
            return true;
        }
        const event = resolveScheduleContextEventFromTarget(target);
        if (!event) {
            const workEvent = resolveWorkSessionEventFromTarget(target);
            if (!workEvent) return false;
            uiEvent.preventDefault?.();
            uiEvent.stopPropagation?.();
            showScheduleSessionContextMenu(workEvent, uiEvent);
            return true;
        }
        uiEvent.preventDefault?.();
        uiEvent.stopPropagation?.();
        showScheduleSessionContextMenu(event, uiEvent);
        return true;
    }

    function bindScheduleSessionContextMenuLongPress(visualArea) {
        let longPressTimer = null;
        let longPressOrigin = null;

        const clearLongPressTimer = () => {
            if (longPressTimer) {
                clearTimeout(longPressTimer);
                longPressTimer = null;
            }
            longPressOrigin = null;
        };

        const finishLongPress = (origin) => {
            if (!origin) return;
            const syntheticEvent = {
                clientX: origin.x,
                clientY: origin.y,
                preventDefault() {},
                stopPropagation() {}
            };
            const opened = openScheduleSessionContextMenuFromTarget(origin.target, syntheticEvent);
            if (!opened) return;
            scheduleLongPressSuppressContextMenuUntil = Date.now() + 450;
            try { window.getSelection?.()?.removeAllRanges?.(); } catch (_) { /* ignore */ }
            try { navigator.vibrate?.(10); } catch (_) { /* ignore */ }
        };

        const beginLongPressWatch = (target, x, y, pointerId, via = 'pointer') => {
            if (!isScheduleSessionContextMenuTarget(target)) return false;
            if (longPressTimer) {
                clearTimeout(longPressTimer);
                longPressTimer = null;
            }
            longPressOrigin = { x, y, target, pointerId, via };
            longPressTimer = setTimeout(() => {
                longPressTimer = null;
                const origin = longPressOrigin;
                longPressOrigin = null;
                finishLongPress(origin);
            }, SCHEDULE_LONG_PRESS_MS);
            return true;
        };

        visualArea.addEventListener('pointerdown', (pointerEvent) => {
            if (pointerEvent.pointerType === 'mouse' && pointerEvent.button !== 0) return;
            beginLongPressWatch(pointerEvent.target, pointerEvent.clientX, pointerEvent.clientY, pointerEvent.pointerId, 'pointer');
        });

        visualArea.addEventListener('pointermove', (pointerEvent) => {
            if (!longPressOrigin || longPressOrigin.pointerId !== pointerEvent.pointerId) return;
            const dx = pointerEvent.clientX - longPressOrigin.x;
            const dy = pointerEvent.clientY - longPressOrigin.y;
            if (Math.hypot(dx, dy) > SCHEDULE_LONG_PRESS_MOVE_PX) clearLongPressTimer();
        });

        visualArea.addEventListener('pointerup', clearLongPressTimer);
        visualArea.addEventListener('pointercancel', clearLongPressTimer);
        visualArea.addEventListener('lostpointercapture', clearLongPressTimer);

        visualArea.addEventListener('touchstart', (touchEvent) => {
            if (touchEvent.touches.length !== 1) return;
            const touch = touchEvent.touches[0];
            if (!beginLongPressWatch(touchEvent.target, touch.clientX, touch.clientY, touch.identifier, 'touch')) return;
            touchEvent.preventDefault();
        }, { passive: false });

        visualArea.addEventListener('touchmove', (touchEvent) => {
            if (!longPressOrigin) return;
            const touch = Array.from(touchEvent.touches).find((row) => row.identifier === longPressOrigin.pointerId)
                || touchEvent.touches[0];
            if (!touch) return;
            const dx = touch.clientX - longPressOrigin.x;
            const dy = touch.clientY - longPressOrigin.y;
            if (Math.hypot(dx, dy) > SCHEDULE_LONG_PRESS_MOVE_PX) clearLongPressTimer();
        }, { passive: true });

        visualArea.addEventListener('touchend', clearLongPressTimer);
        visualArea.addEventListener('touchcancel', clearLongPressTimer);
    }

    function bindScheduleSessionContextMenu() {
        const menu = document.getElementById('scheduleSessionContextMenu');
        const visualArea = document.getElementById('visualDisplayArea');
        if (!menu || !visualArea) return;

        bindScheduleSessionBulkSelectModal();

        visualArea.addEventListener('contextmenu', (mouseEvent) => {
            if (Date.now() < scheduleLongPressSuppressContextMenuUntil) {
                mouseEvent.preventDefault();
                mouseEvent.stopPropagation();
                return;
            }
            openScheduleSessionContextMenuFromTarget(mouseEvent.target, mouseEvent);
        });

        bindScheduleSessionContextMenuLongPress(visualArea);
        function menuItems(host) {
            return Array.from(host.querySelectorAll('button:not(:disabled),a[href]'))
                .filter(item => item.getClientRects().length && item.closest('[role="menu"]') === host);
        }
        visualArea.addEventListener('keydown', key => {
            if (key.key !== 'ContextMenu' && !(key.shiftKey && key.key === 'F10')) return;
            const rect = key.target.getBoundingClientRect();
            if (!openScheduleSessionContextMenuFromTarget(key.target, {
                target: key.target, clientX: rect.left, clientY: rect.bottom
            })) return;
            key.preventDefault();
            menuItems(menu)[0]?.focus({ preventScroll: true });
        });
        menu.addEventListener('keydown', key => {
            const host = key.target.closest('[role="menu"]');
            if (!host) return;
            const trigger = document.getElementById('scheduleSessionContextStatusChip');
            if (host !== menu && (key.key === 'ArrowLeft' || key.key === 'Escape')) {
                key.preventDefault();
                key.stopPropagation();
                closeScheduleSessionContextStatusPicker();
                trigger?.focus({ preventScroll: true });
                return;
            }
            if (key.target === trigger && key.key === 'ArrowRight') {
                key.preventDefault();
                trigger.click();
                return;
            }
            const items = menuItems(host);
            const index = items.indexOf(key.target);
            const positions = { Home: 0, End: items.length - 1, ArrowUp: index - 1, ArrowDown: index + 1 };
            if (Object.hasOwn(positions, key.key) && items.length) {
                key.preventDefault();
                items[(positions[key.key] + items.length) % items.length].focus();
            }
        });

        visualArea.addEventListener('dblclick', (mouseEvent) => {
            if (isScheduleDraftEditInteractionTarget(mouseEvent.target)) return;
            if (isScheduleOnScreenManageEnabled()) {
                if (openScheduleDraftEditFromTarget(mouseEvent.target, 'timeline')) {
                    mouseEvent.preventDefault();
                    mouseEvent.stopPropagation();
                    return;
                }
                const savedEvent = resolveScheduleContextEventFromTarget(mouseEvent.target);
                if (savedEvent && isScheduledClassSessionForQuickEdit(savedEvent)) {
                    mouseEvent.preventDefault();
                    mouseEvent.stopPropagation();
                    openScheduleSavedSessionEditOverlay(savedEvent);
                }
                return;
            }
            const savedEvent = resolveScheduleContextEventFromTarget(mouseEvent.target)
                || resolveWorkSessionEventFromTarget(mouseEvent.target);
            if (!savedEvent) return;
            const manageUrl = buildSessionManagerUrlForEvent(savedEvent);
            if (!manageUrl) return;
            mouseEvent.preventDefault();
            mouseEvent.stopPropagation();
            window.open(manageUrl, '_blank', 'noopener');
        });

        document.getElementById('btn_scheduleSessionContextOpenSession')?.addEventListener('click', (clickEvent) => {
            clickEvent.preventDefault();
            const event = scheduleSessionContextEvent;
            hideScheduleSessionContextMenu();
            if (!event) return;
            const manageUrl = buildSessionManagerUrlForEvent(event);
            if (manageUrl) window.open(manageUrl, '_blank', 'noopener');
        });
        document.getElementById('scheduleSessionContextMenuTitle')?.addEventListener('click', (clickEvent) => {
            const titleEl = clickEvent.currentTarget;
            if (!titleEl || titleEl.disabled || !titleEl.classList.contains('is-navigable')) return;
            clickEvent.preventDefault();
            const event = scheduleSessionContextEvent;
            hideScheduleSessionContextMenu();
            const classId = String(event?.classId || '').trim();
            if (!classId) return;
            window.open(`/school/classes/edit/${encodeURIComponent(classId)}`, '_blank', 'noopener');
        });
        document.getElementById('btn_scheduleSessionContextRollingEnrollment')?.addEventListener('click', (clickEvent) => {
            clickEvent.preventDefault();
            const event = scheduleSessionContextEvent;
            hideScheduleSessionContextMenu();
            if (!event) return;
            const rollingUrl = buildRollingEnrollmentUrlForClass(event?.classId);
            if (rollingUrl) window.open(rollingUrl, '_blank', 'noopener');
        });
        document.getElementById('btn_scheduleSessionContextDeleteSelected')?.addEventListener('click', (clickEvent) => {
            clickEvent.preventDefault();
            hideScheduleSessionContextMenu();
            const workEvents = getSelectedSavedWorkSessionEvents();
            if (workEvents.length >= 2) {
                void (async () => {
                    const confirmed = typeof uiConfirm === 'function'
                        ? await uiConfirm(
                            `Remove assignees from ${workEvents.length} selected work sessions on the schedule?`,
                            'Delete sessions',
                            {
                                icon: 'warning',
                                confirmText: 'Remove',
                                confirmClass: 'btn-danger btn-md'
                            }
                        )
                        : false;
                    if (!confirmed) return;
                    const bulkLoadingToken = showScheduleOperationWaitingModal(
                        `Removing ${workEvents.length} work session assignees…`,
                        { operation: 'Remove' }
                    );
                    try {
                        for (const row of workEvents) {
                            await removeWorkSessionAssigneeFromSchedule(row, {
                                skipLoading: true,
                                manageLoadingToken: true,
                                deferViewRefresh: true,
                                deferSuccessModal: true,
                                deferFingerprintSync: true
                            });
                        }
                        clearAllScheduleSelections();
                        refreshScheduleActiveView();
                        const bulkPerson = activeSchedulePerson();
                        if (bulkPerson?.id) await acknowledgeLocalScheduleMutation(bulkPerson);
                        await showScheduleOperationResultModal(
                            `Removed ${workEvents.length} work session assignees.`,
                            'Work session',
                            { icon: 'success' },
                            bulkLoadingToken
                        );
                        bulkLoadingToken = null;
                    } finally {
                        hideScheduleOperationWaitingModal(bulkLoadingToken);
                    }
                })();
                return;
            }
            void openScheduleBulkSessionDeleteModal();
        });
        document.getElementById('btn_scheduleSessionContextDelete')?.addEventListener('click', (clickEvent) => {
            clickEvent.preventDefault();
            const event = scheduleSessionContextEvent;
            hideScheduleSessionContextMenu();
            if (!event) return;
            if (isWorkSessionScheduleEvent(event)) {
                void (async () => {
                    const confirmed = typeof uiConfirm === 'function'
                        ? await uiConfirm('Remove this assignee from the work session on the schedule?', 'Delete session', {
                            icon: 'warning',
                            confirmText: 'Remove',
                            confirmClass: 'btn-danger btn-md'
                        })
                        : false;
                    if (confirmed) void removeWorkSessionAssigneeFromSchedule(event);
                })();
                return;
            }
            const payload = buildSavedSessionDeletePayloadFromEvent(event);
            if (!payload) return;
            void openScheduleBulkSessionDeleteModal({ payload });
        });
        document.getElementById('btn_scheduleSessionContextInfo')?.addEventListener('click', (clickEvent) => {
            clickEvent.preventDefault();
            const event = scheduleSessionContextEvent;
            hideScheduleSessionContextMenu();
            if (!event) return;
            openScheduleSessionContextInfoModal(event);
        });
        document.getElementById('btn_scheduleSessionContextEditSelected')?.addEventListener('click', (clickEvent) => {
            clickEvent.preventDefault();
            hideScheduleSessionContextMenu();
            openScheduleSavedBulkEditOverlay();
        });

        document.getElementById('scheduleSavedBulkEditOverlay')?.addEventListener('click', (clickEvent) => {
            if (clickEvent.target.closest('[data-saved-bulk-edit-dismiss]')) {
                hideScheduleSavedBulkEditOverlay();
                return;
            }
            if (clickEvent.target.closest('#btn_scheduleSavedBulkEditApply')) {
                clickEvent.preventDefault();
                void applyScheduleSavedBulkEditOverlay();
                return;
            }
            const durationBtn = clickEvent.target.closest('[data-saved-bulk-edit-duration]');
            if (durationBtn) {
                setActiveSavedBulkDurationChip(Number(durationBtn.getAttribute('data-saved-bulk-edit-duration') || 0));
            }
        });
        document.getElementById('btn_scheduleSessionContextEdit')?.addEventListener('click', (clickEvent) => {
            clickEvent.preventDefault();
            const event = scheduleSessionContextEvent;
            hideScheduleSessionContextMenu();
            if (!event) return;
            if (isWorkSessionScheduleEvent(event)) {
                openScheduleWorkSessionEditOverlay(event);
                return;
            }
            openScheduleSavedSessionEditOverlay(event);
        });
        document.getElementById('btn_scheduleSessionContextMove')?.addEventListener('click', (clickEvent) => {
            clickEvent.preventDefault();
            const event = scheduleSessionContextEvent;
            hideScheduleSessionContextMenu();
            if (event) openScheduleSavedSessionMoveOverlay(event);
        });
        document.getElementById('scheduleSessionContextStatusList')?.addEventListener('click', async (clickEvent) => {
            const chipBtn = clickEvent.target.closest('#scheduleSessionContextStatusChip');
            if (chipBtn && !chipBtn.disabled) {
                clickEvent.preventDefault();
                clickEvent.stopPropagation();
                const picker = document.getElementById('scheduleSessionContextStatusPicker');
                if (!picker) return;
                const willOpen = picker.classList.contains('d-none');
                closeScheduleSessionContextStatusPicker();
                if (willOpen) {
                    document.getElementById('scheduleSessionContextMenu')?.classList.add('is-status-picker-open');
                    chipBtn.classList.add('is-picker-open');
                    chipBtn.setAttribute('aria-expanded', 'true');
                    syncScheduleSessionContextStatusPickerPlacement(picker, chipBtn);
                    if (!clickEvent.detail) menuItems(picker)[0]?.focus({ preventScroll: true });
                    scheduleSessionContextMenuSuppressDismissUntil = Date.now() + 250;
                }
                return;
            }
            const item = clickEvent.target.closest('[data-schedule-session-status]');
            if (!item) return;
            const event = scheduleSessionContextEvent;
            if (!event) return;
            clickEvent.preventDefault();
            clickEvent.stopPropagation();
            closeScheduleSessionContextStatusPicker();
            if (item.getAttribute('data-merge-session-required') === '1') {
                hideScheduleSessionContextMenu();
                if (typeof global.openMasterScheduleMergeWizardForSessions === 'function') {
                    global.openMasterScheduleMergeWizardForSessions([event]);
                } else if (typeof uiAlert === 'function') {
                    uiAlert('Merge Sessions is not available on this page.', 'Session status', { icon: 'warning' });
                }
                return;
            }
            if (item.getAttribute('data-requires-manage-session') === '1') {
                hideScheduleSessionContextMenu();
                const manageUrl = isWorkSessionScheduleEvent(event)
                    ? String(event.detailsUrl || '').trim()
                    : buildSessionManagerUrlForEvent(event);
                if (manageUrl) window.open(manageUrl, '_blank', 'noopener');
                return;
            }
            if (isWorkSessionScheduleEvent(event)) {
                await applyWorkSessionStatusUpdate(event, item);
                return;
            }
            await applyClassSessionStatusUpdate(event, item.getAttribute('data-schedule-session-status'));
        });

        document.getElementById('btn_scheduleSessionContextAttendance')?.addEventListener('click', async (clickEvent) => {
            clickEvent.preventDefault();
            const event = scheduleSessionContextEvent;
            hideScheduleSessionContextMenu();
            if (event) await openScheduleSessionAttendanceModal(event);
        });
        document.getElementById('btn_scheduleSessionContextEnrollment')?.addEventListener('click', async (clickEvent) => {
            clickEvent.preventDefault();
            const event = scheduleSessionContextEvent;
            hideScheduleSessionContextMenu();
            if (event) await openScheduleSessionEnrollmentModal(event);
        });
        document.getElementById('btn_scheduleSessionContextEnrollStudent')?.addEventListener('click', async (clickEvent) => {
            clickEvent.preventDefault();
            const event = scheduleSessionContextEvent;
            hideScheduleSessionContextMenu();
            if (!event) return;
            const classId = String(event?.classId || '').trim();
            if (!classId) return;
            const classTitle = String(event?.classTitle || event?.title || event?.classLabel || '').trim();
            if (!(await ensureEnrollTools())) return;
            const startFromSession = global.MasterScheduleEnrollStudents
                && typeof global.MasterScheduleEnrollStudents.startFromSession === 'function'
                ? global.MasterScheduleEnrollStudents.startFromSession
                : null;
            if (startFromSession) {
                try {
                    await startFromSession(event);
                } catch (error) {
                    await uiAlert(error.message || 'Unable to start enrollment.', 'Enroll Student', { icon: 'warning' });
                }
                return;
            }
            const openEmbed = typeof global.openMasterScheduleRollingEnrollmentEmbed === 'function'
                ? global.openMasterScheduleRollingEnrollmentEmbed
                : null;
            if (!openEmbed) {
                await uiAlert('Enrollment is unavailable.', 'Enroll Student', { icon: 'warning' });
                return;
            }
            try {
                await openEmbed(classId, classTitle || 'Enroll Student', { autoNewEnrollment: true });
            } catch (error) {
                await uiAlert(error.message || 'Unable to open enrollment.', 'Enroll Student', { icon: 'warning' });
            }
        });
        document.getElementById('btn_scheduleSessionContextOneOnOneAdjust')?.addEventListener('click', async (clickEvent) => {
            clickEvent.preventDefault();
            const event = scheduleSessionContextEvent;
            hideScheduleSessionContextMenu();
            if (!event || !canSelectAnyPerson) return;
            const personId = scheduleState.activePersonId;
            const [installer, calendar] = await Promise.all([loadAdjustment(), ensureSessionEnrollmentCalendarApi()]);
            if (personId !== scheduleState.activePersonId) return;
            if (!installer || !calendar) {
                await uiAlert('Enrollment tools could not load. Please retry.', 'Enrollment', { icon: 'warning' });
                return;
            }
            if (!global.openOneOnOneEnrollmentAdjustForSession) installAdjustment();
            if (event && typeof global.openOneOnOneEnrollmentAdjustForSession === 'function') {
                global.openOneOnOneEnrollmentAdjustForSession(event);
            }
        });
        document.getElementById('btn_scheduleSessionContextSelect')?.addEventListener('click', (clickEvent) => {
            clickEvent.preventDefault();
            const event = scheduleSessionContextEvent;
            hideScheduleSessionContextMenu();
            if (event) openScheduleSessionBulkSelectModal(event, { mode: 'saved', source: 'timeline' });
        });
        function onScheduleSessionContextUnselectAll(clickEvent) {
            clickEvent.preventDefault();
            hideScheduleSessionContextMenu();
            clearAllScheduleSelections();
        }
        document.getElementById('btn_scheduleSessionContextUnselectAll')?.addEventListener('click', onScheduleSessionContextUnselectAll);
        document.getElementById('btn_scheduleSessionContextUnselectAllBulk')?.addEventListener('click', onScheduleSessionContextUnselectAll);
        document.getElementById('btn_scheduleSessionEnrollmentRefreshCurrent')?.addEventListener('click', async (clickEvent) => {
            clickEvent.preventDefault();
            const event = scheduleSessionEnrollmentModalEvent;
            if (!event) return;
            try {
                await loadScheduleSessionEnrollmentModal(event, { useCurrentDate: true });
            } catch (error) {
                const bodyEl = document.getElementById('scheduleSessionEnrollmentModalBody');
                if (bodyEl) bodyEl.innerHTML = `<div class="p-4 text-danger">${escapeHtml(error.message || 'Unable to load enrollment list.')}</div>`;
            }
        });

        document.addEventListener('click', (clickEvent) => {
            if (Date.now() < scheduleSessionContextMenuSuppressDismissUntil) return;
            if (!menu || menu.classList.contains('d-none')) return;
            if (clickEvent.target.closest('#scheduleSessionContextMenu')) return;
            hideScheduleSessionContextMenu();
        });
        document.addEventListener('scroll', e => {
            if (!menu.contains(e.target)) hideScheduleSessionContextMenu();
        }, true);
        document.addEventListener('keydown', (keyEvent) => {
            if (keyEvent.key === 'Escape') {
                if (menu.classList.contains('show')) {
                    hideScheduleSessionContextMenu();
                    contextTrigger?.focus?.({ preventScroll: true });
                } else hideScheduleSavedBulkEditOverlay();
            }
        });
    }

    function scheduleSessionClassIdFromKey(key) {
        if (isWorkSessionSelectionKey(key)) return '';
        return String(key || '').split('::')[0] || '';
    }

    function scheduleSessionActivityIdFromKey(key) {
        if (!isWorkSessionSelectionKey(key)) return '';
        const parts = String(key || '').split('::');
        return parts[1] || '';
    }

    function activeScheduleSelectedActivityId() {
        const firstKey = Array.from(getActiveScheduleSelectionSet())[0] || '';
        return scheduleSessionActivityIdFromKey(firstKey);
    }

    function activeScheduleSelectionKind() {
        const firstKey = Array.from(getActiveScheduleSelectionSet())[0] || '';
        if (isWorkSessionSelectionKey(firstKey)) return 'work';
        if (firstKey) return 'class';
        return '';
    }

    function canSelectWorkScheduleSession(event) {
        if (!canManageWorkSessionsFromSchedule) return false;
        if (event?.isDraft === true && !isWorkSessionScheduleEvent(event)) return false;
        if (countActiveDraftSelectedSessions() > 0) return false;
        if (!isWorkSessionScheduleEvent(event)) return false;
        const key = scheduleSessionSelectionKey(event);
        if (!key) return false;
        if (activeScheduleSelectedClassId()) return false;
        const activityId = String(event?.activityId || '').trim();
        const selectedActivityId = activeScheduleSelectedActivityId();
        return !selectedActivityId || selectedActivityId === activityId || getActiveScheduleSelectionSet().has(key);
    }

    function isScheduledWorkSessionScheduleEditable(event) {
        return canManageWorkSessionsFromSchedule && isWorkSessionScheduleEvent(event) && event?.isDraft !== true;
    }

    function getActiveScheduleSelectionSet() {
        const person = activeSchedulePerson();
        if (!person?.id) return new Set();
        if (!(scheduleState.selectedSessionKeysByPersonId[person.id] instanceof Set)) {
            scheduleState.selectedSessionKeysByPersonId[person.id] = new Set();
        }
        return scheduleState.selectedSessionKeysByPersonId[person.id];
    }

    function getActiveDraftSelectionSet() {
        if (!isScheduleOnScreenManageEnabled()) return new Set();
        const person = activeSchedulePerson();
        if (!person?.id) return new Set();
        if (!(scheduleState.selectedDraftSessionIdsByPersonId[person.id] instanceof Set)) {
            scheduleState.selectedDraftSessionIdsByPersonId[person.id] = new Set();
        }
        return scheduleState.selectedDraftSessionIdsByPersonId[person.id];
    }

    function countActiveDraftSelectedSessions() {
        return getActiveDraftSelectionSet().size;
    }

    function isDraftSessionSelected(event) {
        const sessionId = String(event?.sessionId || event?.id || '').trim();
        if (!sessionId) return false;
        return getActiveDraftSelectionSet().has(sessionId);
    }

    function getSelectedDraftEvents() {
        const person = activeSchedulePerson();
        if (!person?.id) return [];
        const selectedIds = getActiveDraftSelectionSet();
        if (!selectedIds.size) return [];
        const drafts = Array.isArray(scheduleState.draftEventsByPersonId?.[person.id])
            ? scheduleState.draftEventsByPersonId[person.id]
            : [];
        return drafts.filter((ev) => {
            const id = String(ev?.sessionId || ev?.id || '').trim();
            return id && selectedIds.has(id);
        });
    }

    function hasPendingDraftWorkForPerson(personId) {
        const id = String(personId || '').trim();
        if (!id) return false;
        const drafts = scheduleState.draftEventsByPersonId?.[id];
        return Array.isArray(drafts) && drafts.length > 0;
    }

    function toggleDraftSessionSelection(sessionId) {
        const id = String(sessionId || '').trim();
        if (!id || !isScheduleOnScreenManageEnabled()) return;
        if (countActiveScheduleSelectedSessions() > 0) {
            if (typeof uiAlert === 'function') {
                uiAlert('Clear saved session selections before selecting staged sessions.', 'Staged session selection', { icon: 'info' });
            }
            return;
        }
        const selectionSet = getActiveDraftSelectionSet();
        if (selectionSet.has(id)) selectionSet.delete(id);
        else selectionSet.add(id);
        refreshScheduleActiveView();
    }

    function resolveStagingPassSessionIds(event, source = 'timeline') {
        const sessionId = String(event?.sessionId || event?.id || '').trim();
        const attemptId = String(event?.stagingAttemptId || '').trim();
        const classId = String(event?.classId || '').trim();
        if (source === 'partialModal' && window.SessionEnrollmentCalendarModal?.getStagedSessionIdsForAttempt) {
            return window.SessionEnrollmentCalendarModal.getStagedSessionIdsForAttempt(attemptId, sessionId, classId);
        }
        const person = activeSchedulePerson();
        if (!person?.id) return [];
        const drafts = (scheduleState.draftEventsByPersonId[person.id] || []).filter((ev) => ev?.isDraft === true);
        if (attemptId) {
            return drafts
                .filter((ev) => String(ev?.stagingAttemptId || '').trim() === attemptId)
                .map((ev) => String(ev?.sessionId || ev?.id || '').trim())
                .filter(Boolean);
        }
        const batches = getDraftBatchesForPerson(person.id, classId);
        const batch = batches.find((row) => (row?.sessionIds || []).some((sid) => String(sid || '').trim() === sessionId));
        if (batch) {
            const idSet = new Set((batch.sessionIds || []).map((sid) => String(sid || '').trim()).filter(Boolean));
            return drafts
                .map((ev) => String(ev?.sessionId || ev?.id || '').trim())
                .filter((id) => id && idSet.has(id));
        }
        return sessionId ? [sessionId] : [];
    }

    function selectDraftSessionsInStagingPass(event, source = 'timeline') {
        if (!isScheduleOnScreenManageEnabled() || !event) return;
        if (countActiveScheduleSelectedSessions() > 0) {
            if (typeof uiAlert === 'function') {
                uiAlert('Clear saved session selections before selecting staged sessions.', 'Staged session selection', { icon: 'info' });
            }
            return;
        }
        const ids = resolveStagingPassSessionIds(event, source);
        if (!ids.length) return;
        const selectionSet = getActiveDraftSelectionSet();
        selectionSet.clear();
        ids.forEach((id) => selectionSet.add(id));
        refreshScheduleActiveView();
        if (source === 'partialModal' && window.SessionEnrollmentCalendarModal?.refreshPartialPickerFromState) {
            window.SessionEnrollmentCalendarModal.refreshPartialPickerFromState();
        } else {
            syncPartialModalFromTimelineDrafts();
        }
    }

    function clearActiveDraftSessionSelection() {
        const person = activeSchedulePerson();
        if (person?.id) scheduleState.selectedDraftSessionIdsByPersonId[person.id] = new Set();
        refreshScheduleActiveView();
    }

    let scheduleBulkSelectAnchor = null;
    let scheduleBulkSelectMode = '';
    let scheduleBulkSelectKind = 'class';
    let scheduleBulkSelectSource = 'timeline';
    let scheduleSessionBulkSelectModalInstance = null;
    let scheduleBulkSelectEnrollmentScope = null;
    let scheduleBulkSelectEnrollmentScopeLoading = false;
    let scheduleBulkSelectEnrollmentScopeError = '';

    function normalizeBulkSelectIsoDate(value) {
        const cleaned = scheduleCalendarCore?.normalizeDateOnly?.(value) || String(value || '').trim();
        return cleaned;
    }

    function compareBulkSelectIsoDates(a, b) {
        const left = normalizeBulkSelectIsoDate(a);
        const right = normalizeBulkSelectIsoDate(b);
        if (!left || !right) return 0;
        if (left < right) return -1;
        if (left > right) return 1;
        return 0;
    }

    function unionIsoDateRange(current, extraStart, extraEnd) {
        const curStart = normalizeBulkSelectIsoDate(current?.startDate);
        const curEnd = normalizeBulkSelectIsoDate(current?.endDate);
        const extStart = normalizeBulkSelectIsoDate(extraStart);
        const extEnd = normalizeBulkSelectIsoDate(extraEnd);
        if (!curStart || !curEnd) {
            if (!extStart || !extEnd) return { startDate: '', endDate: '', changed: false };
            return { startDate: extStart, endDate: extEnd, changed: true };
        }
        let startDate = curStart;
        let endDate = curEnd;
        if (extStart && compareBulkSelectIsoDates(extStart, startDate) < 0) startDate = extStart;
        if (extEnd && compareBulkSelectIsoDates(extEnd, endDate) > 0) endDate = extEnd;
        const changed = startDate !== curStart || endDate !== curEnd;
        return { startDate, endDate, changed };
    }

    function dateExtentsFromEvents(events) {
        const list = Array.isArray(events) ? events : [];
        let minDate = '';
        let maxDate = '';
        list.forEach((ev) => {
            const date = normalizeBulkSelectIsoDate(ev?.date);
            if (!date) return;
            if (!minDate || compareBulkSelectIsoDates(date, minDate) < 0) minDate = date;
            if (!maxDate || compareBulkSelectIsoDates(date, maxDate) > 0) maxDate = date;
        });
        if (!minDate || !maxDate) return { minDate: null, maxDate: null };
        return { minDate, maxDate };
    }

    function defaultBulkSelectStopDate(anchorDate) {
        const anchor = normalizeBulkSelectIsoDate(anchorDate);
        const rangeEnd = normalizeBulkSelectIsoDate(getScheduleRange().endDate);
        const anchorPlusThreeMonths = anchor && scheduleCalendarCore?.addDaysIso
            ? scheduleCalendarCore.addDaysIso(anchor, 90)
            : rangeEnd;
        if (rangeEnd && anchorPlusThreeMonths) {
            return rangeEnd < anchorPlusThreeMonths ? rangeEnd : anchorPlusThreeMonths;
        }
        return rangeEnd || anchorPlusThreeMonths || anchor;
    }

    function listBulkSelectCandidateEvents(personId, mode) {
        const pid = String(personId || '').trim();
        if (!pid) return [];
        if (mode === 'draft') {
            return (scheduleState.draftEventsByPersonId?.[pid] || []).filter((ev) => ev?.isDraft === true);
        }
        const base = Array.isArray(scheduleState.eventsByPersonId[pid]) ? scheduleState.eventsByPersonId[pid] : [];
        if (scheduleBulkSelectKind === 'work') {
            return base.filter((ev) => isWorkSessionScheduleEvent(ev));
        }
        return base.filter((ev) => isClassSessionScheduleEvent(ev));
    }

    function bulkSelectIsoWeekday(dateStr) {
        const date = normalizeBulkSelectIsoDate(dateStr);
        if (!date) return null;
        const dow = new Date(`${date}T12:00:00`).getDay();
        return Number.isFinite(dow) ? dow : null;
    }

    function normalizeBulkSelectWeekdays(weekdays) {
        if (!Array.isArray(weekdays)) return null;
        const set = new Set();
        weekdays.forEach((value) => {
            const n = Number(value);
            if (Number.isFinite(n) && n >= 0 && n <= 6) set.add(n);
        });
        return Array.from(set);
    }

    function readBulkSelectWeekdays() {
        const selected = [];
        document.querySelectorAll('[data-bulk-select-weekday]:checked').forEach((input) => {
            const n = Number(input.getAttribute('data-bulk-select-weekday'));
            if (Number.isFinite(n) && n >= 0 && n <= 6) selected.push(n);
        });
        return normalizeBulkSelectWeekdays(selected) || [];
    }

    function setBulkSelectWeekdayChecks(selectedWeekdays) {
        const selected = new Set(normalizeBulkSelectWeekdays(selectedWeekdays) || [0, 1, 2, 3, 4, 5, 6]);
        document.querySelectorAll('[data-bulk-select-weekday]').forEach((input) => {
            const dow = Number(input.getAttribute('data-bulk-select-weekday'));
            input.checked = selected.has(dow);
        });
    }

    function readBulkSelectModalSelectionMode() {
        const checked = document.querySelector('input[name="scheduleSessionBulkSelectMode"]:checked');
        const value = String(checked?.value || 'count').trim();
        if (value === 'date') return 'date';
        if (value === 'enrollment') return 'enrollment';
        return 'count';
    }

    function readBulkSelectEnrollmentAction() {
        const checked = document.querySelector('input[name="scheduleSessionBulkSelectEnrollmentAction"]:checked');
        return String(checked?.value || 'all').trim() === 'fromDate' ? 'fromDate' : 'all';
    }

    function bulkSelectEnrollmentSessionIdSet(scope) {
        const ids = new Set();
        (Array.isArray(scope?.sessionIdsInScope) ? scope.sessionIdsInScope : []).forEach((row) => {
            const id = String(row || '').trim();
            if (id) ids.add(id);
        });
        return ids;
    }

    function countEnrollmentSessionsFromDate(scope, fromDate) {
        const from = normalizeBulkSelectIsoDate(fromDate);
        if (!from) return 0;
        return (Array.isArray(scope?.sessionsInScope) ? scope.sessionsInScope : []).filter((row) => {
            const date = normalizeBulkSelectIsoDate(row?.date);
            return date && compareBulkSelectIsoDates(date, from) >= 0;
        }).length;
    }

    function syncBulkSelectEnrollmentScopeUi() {
        const summaryEl = document.getElementById('scheduleSessionBulkSelectEnrollmentSummary');
        const enrollmentRadio = document.getElementById('scheduleSessionBulkSelectModeEnrollment');
        const scope = scheduleBulkSelectEnrollmentScope;
        if (scheduleBulkSelectEnrollmentScopeLoading) {
            if (summaryEl) summaryEl.innerHTML = '<span class="text-muted">Loading enrollment…</span>';
            if (enrollmentRadio) enrollmentRadio.disabled = true;
            return;
        }
        if (scheduleBulkSelectEnrollmentScopeError) {
            if (summaryEl) {
                summaryEl.innerHTML = `<span class="text-warning">${escapeHtml(scheduleBulkSelectEnrollmentScopeError)}</span>`;
            }
            if (enrollmentRadio) enrollmentRadio.disabled = true;
            return;
        }
        if (!scope) {
            if (summaryEl) summaryEl.innerHTML = '<span class="text-muted">Enrollment details are not available.</span>';
            if (enrollmentRadio) enrollmentRadio.disabled = true;
            return;
        }
        const studentLabel = String(scope.studentLabel || scope.studentId || 'Student').trim();
        const sessionCount = (Array.isArray(scope.sessionsInScope) ? scope.sessionsInScope.length : 0)
            || bulkSelectEnrollmentSessionIdSet(scope).size;
        if (summaryEl) {
            const sessionLabel = `${sessionCount} session${sessionCount === 1 ? '' : 's'} in this enrollment`;
            summaryEl.innerHTML = [
                `<strong class="text-body">${escapeHtml(studentLabel)}</strong>`,
                `<span class="text-muted"> · ${escapeHtml(sessionLabel)}</span>`
            ].join('');
        }
        if (enrollmentRadio) enrollmentRadio.disabled = sessionCount < 1;
    }

    function updateBulkSelectEnrollmentFromCount() {
        const countEl = document.getElementById('scheduleSessionBulkSelectEnrollmentFromCount');
        const fromInput = document.getElementById('scheduleSessionBulkSelectEnrollmentFromDate');
        if (!countEl) return;
        const action = readBulkSelectEnrollmentAction();
        const scope = scheduleBulkSelectEnrollmentScope;
        if (action !== 'fromDate' || !scope) {
            countEl.classList.add('d-none');
            countEl.textContent = '';
            return;
        }
        const fromDate = normalizeBulkSelectIsoDate(fromInput?.value);
        const count = countEnrollmentSessionsFromDate(scope, fromDate);
        countEl.textContent = `${count} session${count === 1 ? '' : 's'}`;
        countEl.classList.toggle('d-none', !fromDate);
    }

    async function loadBulkSelectEnrollmentScope(anchorEvent) {
        const classId = String(anchorEvent?.classId || '').trim();
        const sessionId = String(anchorEvent?.sessionId || anchorEvent?.id || '').trim();
        scheduleBulkSelectEnrollmentScope = null;
        scheduleBulkSelectEnrollmentScopeError = '';
        scheduleBulkSelectEnrollmentScopeLoading = true;
        syncBulkSelectEnrollmentScopeUi();
        if (!classId || !sessionId) {
            scheduleBulkSelectEnrollmentScopeLoading = false;
            scheduleBulkSelectEnrollmentScopeError = 'Session is missing class or session id.';
            syncBulkSelectEnrollmentScopeUi();
            return;
        }
        try {
            const res = await fetch('/school/schedules/api/one-on-one-enrollment/scope', {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'X-AJAX-Request': 'true'
                },
                body: JSON.stringify({ classId, sessionId })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || String(data?.status || '').toLowerCase() !== 'success' || !data.data) {
                throw new Error(data?.message || `Unable to load enrollment (${res.status}).`);
            }
            scheduleBulkSelectEnrollmentScope = data.data;
        } catch (error) {
            scheduleBulkSelectEnrollmentScope = null;
            scheduleBulkSelectEnrollmentScopeError = error?.message || 'Unable to load enrollment.';
        } finally {
            scheduleBulkSelectEnrollmentScopeLoading = false;
            syncBulkSelectEnrollmentScopeUi();
            updateBulkSelectEnrollmentFromCount();
        }
    }

    function syncBulkSelectModalModeUi() {
        const selectionMode = readBulkSelectModalSelectionMode();
        const stopInput = document.getElementById('scheduleSessionBulkSelectStopDate');
        const countInput = document.getElementById('scheduleSessionBulkSelectCount');
        const standardFields = document.getElementById('scheduleSessionBulkSelectStandardFields');
        const enrollmentPanel = document.getElementById('scheduleSessionBulkSelectEnrollmentPanel');
        const helpEl = document.getElementById('scheduleSessionBulkSelectHelp');
        const fromDateInput = document.getElementById('scheduleSessionBulkSelectEnrollmentFromDate');
        const isEnrollmentMode = selectionMode === 'enrollment';
        const isDateMode = selectionMode === 'date';
        if (standardFields) standardFields.classList.toggle('d-none', isEnrollmentMode);
        if (enrollmentPanel) enrollmentPanel.classList.toggle('d-none', !isEnrollmentMode);
        if (helpEl) helpEl.classList.toggle('d-none', isEnrollmentMode);
        if (stopInput) stopInput.disabled = !isDateMode || isEnrollmentMode;
        if (countInput) countInput.disabled = isDateMode || isEnrollmentMode;
        if (fromDateInput) {
            const fromDateAction = readBulkSelectEnrollmentAction() === 'fromDate';
            fromDateInput.disabled = !isEnrollmentMode || !fromDateAction;
        }
        if (isEnrollmentMode) {
            syncBulkSelectEnrollmentScopeUi();
            updateBulkSelectEnrollmentFromCount();
        }
    }

    function collectMatchingSessionsForEnrollmentBulkSelect(anchorEvent, scope, options = {}) {
        const anchor = anchorEvent && typeof anchorEvent === 'object' ? anchorEvent : null;
        const person = activeSchedulePerson();
        const classId = String(anchor?.classId || scope?.classId || '').trim();
        const sessionIds = bulkSelectEnrollmentSessionIdSet(scope);
        if (!anchor || !person?.id || !classId || !sessionIds.size) return [];
        const action = String(options.enrollmentAction || 'all').trim() === 'fromDate' ? 'fromDate' : 'all';
        const fromDate = action === 'fromDate' ? normalizeBulkSelectIsoDate(options.fromDate) : '';
        if (action === 'fromDate' && !fromDate) return [];
        return listBulkSelectCandidateEvents(person.id, 'saved')
            .filter((ev) => String(ev?.classId || '').trim() === classId)
            .filter((ev) => {
                const sessionId = String(ev?.sessionId || ev?.id || '').trim();
                if (!sessionIds.has(sessionId)) return false;
                const date = normalizeBulkSelectIsoDate(ev?.date);
                if (!date) return false;
                if (action === 'fromDate' && compareBulkSelectIsoDates(date, fromDate) < 0) return false;
                return true;
            })
            .sort((a, b) => {
                const dateCmp = compareBulkSelectIsoDates(a?.date, b?.date);
                if (dateCmp !== 0) return dateCmp;
                return timeToMinutes(a?.start) - timeToMinutes(b?.start);
            });
    }

    function enrollmentBulkSelectDateSpan(scope, enrollmentAction, fromDate) {
        const rows = Array.isArray(scope?.sessionsInScope) ? scope.sessionsInScope : [];
        let dates = rows
            .map((row) => normalizeBulkSelectIsoDate(row?.date))
            .filter(Boolean);
        if (enrollmentAction === 'fromDate') {
            const from = normalizeBulkSelectIsoDate(fromDate);
            if (!from) return { startDate: '', endDate: '' };
            dates = dates.filter((date) => compareBulkSelectIsoDates(date, from) >= 0);
        }
        if (!dates.length) return { startDate: '', endDate: '' };
        dates.sort(compareBulkSelectIsoDates);
        return { startDate: dates[0], endDate: dates[dates.length - 1] };
    }

    function planBulkSelectEnrollmentRangeLoad(anchor, scope, enrollmentAction, fromDate) {
        const span = enrollmentBulkSelectDateSpan(scope, enrollmentAction, fromDate);
        const matches = collectMatchingSessionsForEnrollmentBulkSelect(anchor, scope, {
            enrollmentAction,
            fromDate
        });
        if (!span.startDate || !span.endDate) {
            return { needsReload: false, matches, startDate: '', endDate: '', skipReason: 'no_enrollment_dates' };
        }
        const inView = scheduleViewRangeCoversIsoSpan(span.startDate, span.endDate);
        return {
            needsReload: !inView,
            matches,
            startDate: span.startDate,
            endDate: span.endDate,
            skipReason: inView ? 'enrollment_span_in_loaded_view' : ''
        };
    }

    function bulkSelectCountModeHorizonEnd(anchorDate) {
        const anchor = normalizeBulkSelectIsoDate(anchorDate);
        const rangeEnd = normalizeBulkSelectIsoDate(getScheduleRange().endDate);
        const twoYearsOut = anchor && scheduleCalendarCore?.addDaysIso
            ? scheduleCalendarCore.addDaysIso(anchor, 730)
            : rangeEnd;
        let end = rangeEnd || twoYearsOut || anchor;
        if (twoYearsOut && compareBulkSelectIsoDates(twoYearsOut, end) > 0) end = twoYearsOut;
        return end || anchor;
    }

    function collectMatchingSessionsForBulkSelect(anchorEvent, options = {}) {
        const anchor = anchorEvent && typeof anchorEvent === 'object' ? anchorEvent : null;
        const mode = String(options.mode || 'saved').trim() === 'draft' ? 'draft' : 'saved';
        const selectionMode = String(options.selectionMode || 'count').trim() === 'date' ? 'date' : 'count';
        const stopDate = selectionMode === 'date' ? normalizeBulkSelectIsoDate(options.stopDate) : '';
        const maxCount = selectionMode === 'count'
            ? Math.max(0, Math.floor(Number(options.maxCount) || 0))
            : 0;
        const weekdayFilter = normalizeBulkSelectWeekdays(options.weekdays);
        const weekdaySet = weekdayFilter ? new Set(weekdayFilter) : null;
        const person = activeSchedulePerson();
        if (!anchor || !person?.id) return [];
        if (selectionMode === 'date' && !stopDate) return [];
        if (selectionMode === 'count' && !maxCount) return [];
        if (weekdayFilter && !weekdayFilter.length) return [];
        const anchorDate = normalizeBulkSelectIsoDate(anchor.date);
        const anchorStartMin = timeToMinutes(anchor.start);
        const anchorEndMin = timeToMinutes(anchor.end);
        if (!anchorDate || anchorEndMin <= anchorStartMin) return [];
        if (isWorkSessionScheduleEvent(anchor)) {
            const activityId = String(anchor.activityId || '').trim();
            if (!activityId) return [];
            if (selectionMode === 'date' && compareBulkSelectIsoDates(stopDate, anchorDate) < 0) return [];
            const candidates = listBulkSelectCandidateEvents(person.id, mode)
                .filter((ev) => String(ev?.activityId || '').trim() === activityId)
                .filter((ev) => {
                    const date = normalizeBulkSelectIsoDate(ev?.date);
                    if (!date) return false;
                    if (compareBulkSelectIsoDates(date, anchorDate) < 0) return false;
                    if (selectionMode === 'date' && compareBulkSelectIsoDates(date, stopDate) > 0) return false;
                    if (weekdaySet) {
                        const dow = bulkSelectIsoWeekday(date);
                        if (dow == null || !weekdaySet.has(dow)) return false;
                    }
                    const startMin = timeToMinutes(ev?.start);
                    const endMin = timeToMinutes(ev?.end);
                    return startMin === anchorStartMin && endMin === anchorEndMin;
                })
                .sort((a, b) => {
                    const dateCmp = compareBulkSelectIsoDates(a?.date, b?.date);
                    if (dateCmp !== 0) return dateCmp;
                    return timeToMinutes(a?.start) - timeToMinutes(b?.start);
                });
            if (selectionMode === 'count') return candidates.slice(0, maxCount);
            return candidates;
        }
        const classId = String(anchor.classId || '').trim();
        if (!classId) return [];
        if (selectionMode === 'date' && compareBulkSelectIsoDates(stopDate, anchorDate) < 0) return [];
        const candidates = listBulkSelectCandidateEvents(person.id, mode)
            .filter((ev) => String(ev?.classId || '').trim() === classId)
            .filter((ev) => {
                const date = normalizeBulkSelectIsoDate(ev?.date);
                if (!date) return false;
                if (compareBulkSelectIsoDates(date, anchorDate) < 0) return false;
                if (selectionMode === 'date' && compareBulkSelectIsoDates(date, stopDate) > 0) return false;
                if (weekdaySet) {
                    const dow = bulkSelectIsoWeekday(date);
                    if (dow == null || !weekdaySet.has(dow)) return false;
                }
                const startMin = timeToMinutes(ev?.start);
                return startMin >= anchorStartMin && startMin <= anchorEndMin;
            })
            .sort((a, b) => {
                const dateCmp = compareBulkSelectIsoDates(a?.date, b?.date);
                if (dateCmp !== 0) return dateCmp;
                return timeToMinutes(a?.start) - timeToMinutes(b?.start);
            });
        if (selectionMode === 'count') return candidates.slice(0, maxCount);
        return candidates;
    }

    function buildBulkSelectCollectOptions(anchorEvent, criteria) {
        const anchorDate = normalizeBulkSelectIsoDate(anchorEvent?.date);
        const selectionMode = criteria.selectionMode === 'date' ? 'date' : 'count';
        return {
            mode: criteria.mode,
            selectionMode,
            stopDate: selectionMode === 'date' ? criteria.stopDate : '',
            maxCount: selectionMode === 'count' ? criteria.maxCount : 0,
            weekdays: Array.isArray(criteria.weekdays) ? criteria.weekdays.slice() : undefined
        };
    }

    function scheduleViewRangeCoversIsoSpan(startDate, endDate) {
        const start = normalizeBulkSelectIsoDate(startDate);
        const end = normalizeBulkSelectIsoDate(endDate);
        if (!start || !end) return false;
        const range = getScheduleRange();
        const rangeStart = normalizeBulkSelectIsoDate(range.startDate);
        const rangeEnd = normalizeBulkSelectIsoDate(range.endDate);
        if (!rangeStart || !rangeEnd) return false;
        return compareBulkSelectIsoDates(start, rangeStart) >= 0
            && compareBulkSelectIsoDates(end, rangeEnd) <= 0;
    }

    function planBulkSelectRangeLoad(anchor, collectOpts, criteria) {
        const anchorDate = normalizeBulkSelectIsoDate(anchor?.date);
        const selectionMode = criteria.selectionMode === 'date' ? 'date' : 'count';
        const matches = collectMatchingSessionsForBulkSelect(anchor, collectOpts);
        if (selectionMode === 'date') {
            const stopDate = normalizeBulkSelectIsoDate(criteria.stopDate);
            const inView = scheduleViewRangeCoversIsoSpan(anchorDate, stopDate);
            return {
                needsReload: !inView,
                matches,
                startDate: anchorDate,
                endDate: stopDate,
                skipReason: inView ? 'date_span_in_loaded_view' : ''
            };
        }
        const maxCount = Math.max(0, Math.floor(Number(criteria.maxCount) || 0));
        if (matches.length >= maxCount && maxCount > 0) {
            return {
                needsReload: false,
                matches,
                startDate: '',
                endDate: '',
                skipReason: 'count_satisfied_in_loaded_view'
            };
        }
        const horizonEnd = bulkSelectCountModeHorizonEnd(anchorDate);
        const inView = scheduleViewRangeCoversIsoSpan(anchorDate, horizonEnd);
        return {
            needsReload: !inView,
            matches,
            startDate: anchorDate,
            endDate: horizonEnd,
            skipReason: inView ? 'count_horizon_in_loaded_view' : ''
        };
    }

    function applyBulkSessionSelection(matches = [], options = {}) {
        const mode = String(options.mode || 'saved').trim() === 'draft' ? 'draft' : 'saved';
        const source = options.source === 'partialModal' ? 'partialModal' : 'timeline';
        const list = Array.isArray(matches) ? matches : [];
        if (!list.length) return 0;
        if (mode === 'draft') {
            if (countActiveScheduleSelectedSessions() > 0) {
                if (typeof uiAlert === 'function') {
                    uiAlert('Clear saved session selections before selecting staged sessions.', 'Staged session selection', { icon: 'info' });
                }
                return 0;
            }
            const selectionSet = getActiveDraftSelectionSet();
            selectionSet.clear();
            list.forEach((ev) => {
                const id = String(ev?.sessionId || ev?.id || '').trim();
                if (id) selectionSet.add(id);
            });
            refreshScheduleActiveView();
            if (source === 'partialModal' && window.SessionEnrollmentCalendarModal?.refreshPartialPickerFromState) {
                window.SessionEnrollmentCalendarModal.refreshPartialPickerFromState();
            } else {
                syncPartialModalFromTimelineDrafts();
            }
            return list.length;
        }
        if (countActiveDraftSelectedSessions() > 0) {
            if (typeof uiAlert === 'function') {
                uiAlert('Clear staged session selections before selecting saved sessions.', 'Saved session selection', { icon: 'info' });
            }
            return 0;
        }
        const selectionSet = getActiveScheduleSelectionSet();
        selectionSet.clear();
        let added = 0;
        const anchorClassId = String(options.anchorClassId || '').trim();
        list.forEach((ev) => {
            const key = scheduleSessionSelectionKey(ev);
            if (!key) return;
            const classId = String(ev?.classId || '').trim();
            const allowed = anchorClassId && classId === anchorClassId
                ? isClassSessionScheduleEvent(ev) && countActiveDraftSelectedSessions() === 0
                : canSelectScheduleSession(ev);
            if (!allowed) return;
            selectionSet.add(key);
            added += 1;
        });
        refreshScheduleActiveView();
        return added;
    }

    function canOpenScheduleSessionBulkSelectModal(anchorEvent, mode = 'saved') {
        if (!anchorEvent) return false;
        if (mode === 'draft') {
            if (!isScheduleOnScreenManageEnabled() || anchorEvent.isDraft !== true) return false;
            return countActiveScheduleSelectedSessions() === 0;
        }
        if (isWorkSessionScheduleEvent(anchorEvent)) {
            return canManageWorkSessionsFromSchedule && countActiveDraftSelectedSessions() === 0;
        }
        if (!canSelectAnyPerson || !isClassSessionScheduleEvent(anchorEvent)) return false;
        return countActiveDraftSelectedSessions() === 0;
    }

    function openScheduleSessionBulkSelectModal(anchorEvent, options = {}) {
        const mode = String(options.mode || 'saved').trim() === 'draft' ? 'draft' : 'saved';
        const source = options.source === 'partialModal' ? 'partialModal' : 'timeline';
        scheduleBulkSelectKind = isWorkSessionScheduleEvent(anchorEvent) ? 'work' : 'class';
        if (!canOpenScheduleSessionBulkSelectModal(anchorEvent, mode)) {
            if (mode === 'draft' && countActiveScheduleSelectedSessions() > 0) {
                if (typeof uiAlert === 'function') {
                    uiAlert('Clear saved session selections before selecting staged sessions.', 'Staged session selection', { icon: 'info' });
                }
            } else if (mode === 'saved' && countActiveDraftSelectedSessions() > 0) {
                if (typeof uiAlert === 'function') {
                    uiAlert('Clear staged session selections before selecting saved sessions.', 'Saved session selection', { icon: 'info' });
                }
            }
            return;
        }
        const modalEl = document.getElementById('scheduleSessionBulkSelectModal');
        if (!modalEl || !anchorEvent) return;
        scheduleBulkSelectAnchor = anchorEvent;
        scheduleBulkSelectMode = mode;
        scheduleBulkSelectSource = source;
        const hintEl = document.getElementById('scheduleSessionBulkSelectHint');
        const stopInput = document.getElementById('scheduleSessionBulkSelectStopDate');
        const countInput = document.getElementById('scheduleSessionBulkSelectCount');
        const modeCountRadio = document.getElementById('scheduleSessionBulkSelectModeCount');
        const anchorDate = normalizeBulkSelectIsoDate(anchorEvent.date);
        const defaultStop = defaultBulkSelectStopDate(anchorDate);
        if (modeCountRadio) modeCountRadio.checked = true;
        setBulkSelectWeekdayChecks([0, 1, 2, 3, 4, 5, 6]);
        const enrollmentOption = document.getElementById('scheduleSessionBulkSelectEnrollmentOption');
        const enrollmentFromDateInput = document.getElementById('scheduleSessionBulkSelectEnrollmentFromDate');
        const enrollmentActionAll = document.getElementById('scheduleSessionBulkSelectEnrollmentActionAll');
        const showEnrollmentBulkSelect = mode === 'saved' && scheduleEventIsRollingOneOnOneClassSession(anchorEvent);
        scheduleBulkSelectEnrollmentScope = null;
        scheduleBulkSelectEnrollmentScopeError = '';
        scheduleBulkSelectEnrollmentScopeLoading = false;
        if (enrollmentOption) enrollmentOption.classList.toggle('d-none', !showEnrollmentBulkSelect);
        if (enrollmentActionAll) enrollmentActionAll.checked = true;
        if (enrollmentFromDateInput) {
            enrollmentFromDateInput.value = anchorDate || '';
            enrollmentFromDateInput.min = anchorDate || '';
        }
        if (showEnrollmentBulkSelect) {
            void loadBulkSelectEnrollmentScope(anchorEvent);
        } else {
            syncBulkSelectEnrollmentScopeUi();
        }
        syncBulkSelectModalModeUi();
        if (stopInput) {
            stopInput.min = anchorDate || '';
            stopInput.value = defaultStop || anchorDate || '';
        }
        const previewDateMatches = collectMatchingSessionsForBulkSelect(anchorEvent, {
            mode,
            selectionMode: 'date',
            stopDate: stopInput?.value || defaultStop,
            maxCount: 0,
            weekdays: readBulkSelectWeekdays()
        });
        const defaultCount = Math.min(10, Math.max(1, previewDateMatches.length || 1));
        if (countInput) countInput.value = String(defaultCount);
        if (hintEl) {
            const classLabel = getEventTitle(anchorEvent);
            const timeLabel = formatScheduleClockRange(anchorEvent.start, anchorEvent.end);
            const anchorKindLabel = scheduleBulkSelectKind === 'work' ? 'activity' : 'class';
            hintEl.textContent = `Anchor: ${classLabel} · ${anchorDate || '—'} · ${timeLabel}. Select matching ${anchorKindLabel} work blocks by count or end date.`;
        }
        if (!scheduleSessionBulkSelectModalInstance && window.bootstrap?.Modal) {
            scheduleSessionBulkSelectModalInstance = window.bootstrap.Modal.getOrCreateInstance(modalEl);
        }
        showScheduleBootstrapModal(modalEl);
    }

    async function applyScheduleSessionBulkSelectModal() {
        const anchor = scheduleBulkSelectAnchor;
        const mode = scheduleBulkSelectMode;
        const source = scheduleBulkSelectSource;
        const stopInput = document.getElementById('scheduleSessionBulkSelectStopDate');
        const countInput = document.getElementById('scheduleSessionBulkSelectCount');
        const selectionMode = readBulkSelectModalSelectionMode();
        const stopDate = normalizeBulkSelectIsoDate(stopInput?.value);
        const maxCount = Math.floor(Number(countInput?.value) || 0);
        const weekdays = readBulkSelectWeekdays();
        const anchorDate = normalizeBulkSelectIsoDate(anchor?.date);
        const criteria = { mode, selectionMode, stopDate, maxCount, weekdays };
        if (!anchor) return;
        let collectOpts = null;
        let loadPlan = null;
        if (selectionMode === 'enrollment') {
            if (mode !== 'saved') {
                await uiAlert('Enrollment selection applies to saved class sessions only.', 'Select sessions', { icon: 'info' });
                return;
            }
            if (scheduleBulkSelectEnrollmentScopeLoading) {
                await uiAlert('Enrollment details are still loading. Please wait and try again.', 'Select sessions', { icon: 'info' });
                return;
            }
            const scope = scheduleBulkSelectEnrollmentScope;
            if (!scope) {
                await uiAlert(scheduleBulkSelectEnrollmentScopeError || 'Unable to load enrollment for this session.', 'Select sessions', { icon: 'warning' });
                return;
            }
            const enrollmentAction = readBulkSelectEnrollmentAction();
            const enrollmentFromInput = document.getElementById('scheduleSessionBulkSelectEnrollmentFromDate');
            const enrollmentFromDate = normalizeBulkSelectIsoDate(enrollmentFromInput?.value) || anchorDate;
            if (enrollmentAction === 'fromDate' && !enrollmentFromDate) {
                await uiAlert('Choose a start date for enrollment session selection.', 'Select sessions', { icon: 'info' });
                return;
            }
            loadPlan = planBulkSelectEnrollmentRangeLoad(anchor, scope, enrollmentAction, enrollmentFromDate);
            if (!loadPlan.matches.length && !loadPlan.needsReload) {
                await uiAlert('No sessions in this enrollment match the selected criteria in the loaded schedule.', 'Select sessions', { icon: 'info' });
                return;
            }
        } else {
            if (!weekdays.length) {
                await uiAlert('Select at least one weekday.', 'Select sessions', { icon: 'info' });
                return;
            }
            if (selectionMode === 'count' && maxCount < 1) {
                await uiAlert('Enter how many sessions to select (at least 1).', 'Select sessions', { icon: 'info' });
                return;
            }
            if (selectionMode === 'date' && !stopDate) {
                await uiAlert('Choose an end date for selection.', 'Select sessions', { icon: 'info' });
                return;
            }
            if (selectionMode === 'date' && compareBulkSelectIsoDates(stopDate, anchorDate) < 0) {
                await uiAlert('End date must be on or after the selected session date.', 'Select sessions', { icon: 'info' });
                return;
            }
            const anchorStartMin = timeToMinutes(anchor.start);
            const anchorEndMin = timeToMinutes(anchor.end);
            if (anchorEndMin <= anchorStartMin) {
                await uiAlert('The selected session must have a valid start and end time.', 'Select sessions', { icon: 'info' });
                return;
            }
            collectOpts = buildBulkSelectCollectOptions(anchor, criteria);
            loadPlan = planBulkSelectRangeLoad(anchor, collectOpts, criteria);
        }
        const applyBtn = document.getElementById('btn_scheduleSessionBulkSelectApply');
        let loadingToken = null;
        if (applyScheduleSessionBulkSelectModal.inFlight === true) return;
        applyScheduleSessionBulkSelectModal.inFlight = true;
        if (applyBtn) applyBtn.disabled = true;
        scheduleSessionBulkSelectModalInstance?.hide();
        if (typeof window.showLoading === 'function') {
            loadingToken = window.showLoading({
                title: 'Select sessions',
                note: loadPlan.needsReload
                    ? 'Expanding the schedule date range and selecting sessions…'
                    : 'Selecting sessions…',
                operation: 'Loading'
            });
        }
        try {
            let matches = loadPlan.matches;
            if (loadPlan.needsReload) {
                const rangeResult = await ensureScheduleViewRangeForBulkSelect({
                    startDate: loadPlan.startDate,
                    endDate: loadPlan.endDate,
                    mode
                });
                if (rangeResult.reloaded) {
                    if (selectionMode === 'enrollment') {
                        const scope = scheduleBulkSelectEnrollmentScope;
                        const enrollmentAction = readBulkSelectEnrollmentAction();
                        const enrollmentFromInput = document.getElementById('scheduleSessionBulkSelectEnrollmentFromDate');
                        const enrollmentFromDate = normalizeBulkSelectIsoDate(enrollmentFromInput?.value) || anchorDate;
                        matches = collectMatchingSessionsForEnrollmentBulkSelect(anchor, scope, {
                            enrollmentAction,
                            fromDate: enrollmentFromDate
                        });
                    } else {
                        matches = collectMatchingSessionsForBulkSelect(anchor, collectOpts);
                    }
                }
            }
            if (!matches.length) {
                const emptyMessage = selectionMode === 'enrollment'
                    ? 'No sessions in this enrollment match the selected criteria.'
                    : 'No sessions match the selected weekdays, time window, and date range.';
                await uiAlert(emptyMessage, 'Select sessions', { icon: 'info' });
                return;
            }
            const added = applyBulkSessionSelection(matches, {
                mode,
                source,
                anchorClassId: String(anchor?.classId || '').trim()
            });
            if (!added) return;
            const firstMatchDate = normalizeBulkSelectIsoDate(matches[0]?.date);
            if (firstMatchDate) {
                scheduleState.pendingStagedScrollDate = firstMatchDate;
                focusScheduleTimelineOnFirstStagedSession(firstMatchDate);
            }
        } finally {
            applyScheduleSessionBulkSelectModal.inFlight = false;
            if (applyBtn) applyBtn.disabled = false;
            if (loadingToken != null && typeof window.hideLoading === 'function') {
                window.hideLoading(loadingToken);
            } else if (typeof window.hideLoading === 'function') {
                window.hideLoading({ force: true });
            }
            scheduleBulkSelectAnchor = null;
        }
    }

    function bindScheduleSessionBulkSelectModal() {
        if (bindScheduleSessionBulkSelectModal.bound) return;
        bindScheduleSessionBulkSelectModal.bound = true;
        document.querySelectorAll('input[name="scheduleSessionBulkSelectMode"]').forEach((input) => {
            input.addEventListener('change', () => syncBulkSelectModalModeUi());
        });
        document.querySelectorAll('input[name="scheduleSessionBulkSelectEnrollmentAction"]').forEach((input) => {
            input.addEventListener('change', () => syncBulkSelectModalModeUi());
        });
        document.getElementById('scheduleSessionBulkSelectEnrollmentFromDate')?.addEventListener('change', () => {
            updateBulkSelectEnrollmentFromCount();
        });
        document.getElementById('btn_scheduleSessionBulkSelectApply')?.addEventListener('click', (clickEvent) => {
            clickEvent.preventDefault();
            void applyScheduleSessionBulkSelectModal();
        });
    }

    function activeScheduleSelectedClassId() {
        const firstKey = Array.from(getActiveScheduleSelectionSet())[0] || '';
        return scheduleSessionClassIdFromKey(firstKey);
    }

    function canSelectScheduleSession(event) {
        if (isWorkSessionScheduleEvent(event)) return canSelectWorkScheduleSession(event);
        if (event?.isDraft === true) return false;
        if (countActiveDraftSelectedSessions() > 0) return false;
        if (activeScheduleSelectedActivityId()) return false;
        if (!isScheduleEventInActiveClassFocus(event)) return false;
        const key = scheduleSessionSelectionKey(event);
        if (!key) return false;
        const classId = String(event?.classId || '').trim();
        const selectedClassId = activeScheduleSelectedClassId();
        return !selectedClassId || selectedClassId === classId || getActiveScheduleSelectionSet().has(key);
    }

    function countActiveScheduleSelectedSessions() {
        return getActiveScheduleSelectionSet().size;
    }

    function countTotalScheduleSelectedSessions() {
        return countActiveScheduleSelectedSessions() + countActiveDraftSelectedSessions();
    }

    function formatScheduleSelectionChipLabel() {
        const savedCount = countActiveScheduleSelectedSessions();
        const draftCount = countActiveDraftSelectedSessions();
        if (draftCount > 0) return `${draftCount} staged selected`;
        if (savedCount > 0) return `${savedCount} selected`;
        return '0 selected';
    }

    function scheduleSessionPartsFromKey(key) {
        const token = String(key || '');
        if (isWorkSessionSelectionKey(token)) {
            const parts = token.split('::');
            return {
                activityId: parts[1] || '',
                entryId: parts[2] || '',
                personId: parts[3] || '',
                classId: '',
                sessionId: '',
                sessionDate: ''
            };
        }
        const parts = token.split('::');
        return {
            classId: parts[0] || '',
            sessionId: parts[1] || '',
            sessionDate: parts[2] || '',
            activityId: '',
            entryId: '',
            personId: ''
        };
    }

    function buildSelectedSavedSessionDeletePayload() {
        const keys = Array.from(getActiveScheduleSelectionSet());
        if (!keys.length) return null;
        const classId = activeScheduleSelectedClassId();
        const sessions = keys.map((key) => {
            const parts = scheduleSessionPartsFromKey(key);
            return { sessionId: parts.sessionId, sessionDate: parts.sessionDate };
        }).filter((row) => row.sessionId);
        if (!classId || !sessions.length) return null;
        return { classId, sessions };
    }

    function buildSavedSessionDeletePayloadFromEvent(event) {
        if (!isClassSessionScheduleEvent(event)) return null;
        const classId = String(event?.classId || '').trim();
        const sessionId = String(event?.sessionId || event?.id || '').trim();
        const sessionDate = String(event?.date || event?.sessionDate || '').trim();
        if (!classId || !sessionId || !sessionDate) return null;
        return {
            classId,
            sessions: [{ sessionId, sessionDate }]
        };
    }

    function isScheduleSessionDeleteAllowedForClassFilter(event) {
        const filterId = String(scheduleState.activeClassFilterId || '').trim();
        const eventClassId = String(event?.classId || '').trim();
        if (!filterId) return true;
        return Boolean(eventClassId && eventClassId === filterId);
    }

    function buildScheduleSelectionChipHtml() {
        const total = countTotalScheduleSelectedSessions();
        const label = formatScheduleSelectionChipLabel();
        const title = total ? 'Clear all selections' : 'No sessions selected';
        return `<button type="button" class="schedule-selected-count-pill ${total ? '' : 'is-empty'}" data-schedule-clear-all-selected title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}" ${total ? '' : 'disabled'}><i class="bi bi-check2-square" aria-hidden="true"></i><span data-schedule-selected-count>${escapeHtml(label)}</span></button>`;
    }

    function buildScheduleActiveClassChipHtml() {
        const person = activeSchedulePerson();
        const classes = Array.isArray(scheduleState.activeClasses) ? scheduleState.activeClasses : [];
        if (!person?.id || !scheduleState.loadedPersonIds.has(person.id)) return '';
        const filterId = String(scheduleState.activeClassFilterId || '').trim();
        const label = escapeHtml(getScheduleActiveClassFilterLabel());
        const menuItems = [
            `<button type="button" class="schedule-active-class-option${filterId ? '' : ' is-selected'}" data-schedule-active-class="" role="menuitem"><span>All Active Classes</span>${filterId ? '' : '<i class="bi bi-check-lg ms-auto" aria-hidden="true"></i>'}</button>`
        ].concat(classes.map((row) => {
            const id = escapeHtml(String(row.id || '').trim());
            const title = escapeHtml(String(row.title || row.id || 'Class').trim());
            const selected = filterId === String(row.id || '').trim();
            return `<button type="button" class="schedule-active-class-option${selected ? ' is-selected' : ''}" data-schedule-active-class="${id}" role="menuitem"><span>${title}</span>${selected ? '<i class="bi bi-check-lg ms-auto" aria-hidden="true"></i>' : ''}</button>`;
        }));
        return `
            <div class="schedule-active-class-popover-host schedule-active-class-popover-host--title-row">
                <button type="button" class="schedule-active-class-chip" data-schedule-active-class-toggle aria-expanded="false" aria-haspopup="true" title="Filter by active class">
                    <i class="bi bi-mortarboard" aria-hidden="true"></i>
                    <span class="schedule-active-class-chip-label">${label}</span>
                    <i class="bi bi-chevron-down schedule-active-class-chip-chevron" aria-hidden="true"></i>
                </button>
                <div class="schedule-active-class-popover" role="menu" aria-label="Active classes">
                    ${menuItems.join('')}
                </div>
            </div>
        `;
    }

    function closeScheduleActiveClassPopover() {
        const host = document.querySelector('.schedule-active-class-popover-host');
        if (!host) return;
        host.querySelector('.schedule-active-class-popover')?.classList.remove('is-open');
        const toggle = host.querySelector('[data-schedule-active-class-toggle]');
        toggle?.setAttribute('aria-expanded', 'false');
        toggle?.classList.remove('active');
    }

    function openScheduleActiveClassPopover() {
        scheduleAdminUi?.closePersonChipColorPopover?.();
        closeScheduleTimeRangePopover();
        closeScheduleDaySizePopover();
        closeScheduleStagedPaddingPopover();
        const host = document.querySelector('.schedule-active-class-popover-host');
        if (!host) return;
        host.querySelector('.schedule-active-class-popover')?.classList.add('is-open');
        const toggle = host.querySelector('[data-schedule-active-class-toggle]');
        toggle?.setAttribute('aria-expanded', 'true');
        toggle?.classList.add('active');
    }

    function toggleScheduleActiveClassPopover() {
        const popover = document.querySelector('.schedule-active-class-popover.is-open');
        if (popover) closeScheduleActiveClassPopover();
        else openScheduleActiveClassPopover();
    }

    function setScheduleActiveClassFilter(classId) {
        scheduleState.activeClassFilterId = String(classId || '').trim();
        closeScheduleActiveClassPopover();
        refreshScheduleActiveView();
    }

    function bindScheduleActiveClassPopoverDismiss() {
        if (bindScheduleActiveClassPopoverDismiss.bound) return;
        bindScheduleActiveClassPopoverDismiss.bound = true;
        document.addEventListener('click', (event) => {
            const host = document.querySelector('.schedule-active-class-popover-host');
            if (!host) return;
            const popover = host.querySelector('.schedule-active-class-popover');
            if (!popover?.classList.contains('is-open')) return;
            if (host.contains(event.target)) return;
            closeScheduleActiveClassPopover();
        });
        document.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            closeScheduleActiveClassPopover();
        });
    }

    function renderBulkSessionDeleteSummaryHtml(plan) {
        const deletable = Array.isArray(plan?.deletable) ? plan.deletable : [];
        const blocked = Array.isArray(plan?.blocked) ? plan.blocked : [];
        const deletableCount = deletable.length;
        const blockedCount = blocked.length;
        const intro = deletableCount
            ? '<p class="text-danger small mb-2">Deleted sessions cannot be undone. Review highlighted sessions in the week or list view.</p>'
            : '<p class="text-muted small mb-2">No sessions can be deleted.</p>';
        const summary = deletableCount
            ? `<p class="small mb-2"><strong>${deletableCount}</strong> session${deletableCount === 1 ? '' : 's'} will be deleted.</p>`
            : '';
        const blockedHtml = blockedCount
            ? '<div class="small fw-semibold text-uppercase text-muted mb-2">Cannot be deleted</div>'
                + blocked.map((row) => {
                    const blockers = Array.isArray(row.blockers) ? row.blockers : [];
                    const blockerList = blockers.map((blocker) => {
                        const detail = blocker.detail ? ` <span class="text-muted">(${escapeHtml(blocker.detail)})</span>` : '';
                        return `<li>${escapeHtml(blocker.label || blocker.code || 'Blocked')}${detail}</li>`;
                    }).join('');
                    const datePart = row.date ? ` <span class="text-muted small">(${escapeHtml(row.date)})</span>` : '';
                    return `<div class="border rounded p-2 mb-2 bg-light-subtle"><div class="fw-semibold mb-1">${escapeHtml(row.label || row.sessionId || 'Session')}${datePart}</div><ul class="small mb-0">${blockerList}</ul></div>`;
                }).join('')
            : '';
        return intro + summary + blockedHtml;
    }

    function renderBulkSessionDeletePreviewHtml(plan) {
        const deletable = Array.isArray(plan?.deletable) ? plan.deletable : [];
        const blocked = Array.isArray(plan?.blocked) ? plan.blocked : [];
        const deletableHtml = deletable.length
            ? '<div class="small fw-semibold text-uppercase text-muted mb-2">Will be deleted</div>'
                + '<ul class="list-group list-group-flush mb-3">'
                + deletable.map((row) => {
                    const datePart = row.date ? ` <span class="text-muted small">(${escapeHtml(row.date)})</span>` : '';
                    return `<li class="list-group-item px-0 py-2"><strong>${escapeHtml(row.label || row.sessionId || 'Session')}</strong>${datePart}</li>`;
                }).join('')
                + '</ul>'
            : '<p class="text-muted small mb-3">No selected sessions can be deleted.</p>';
        const blockedHtml = blocked.length
            ? '<div class="small fw-semibold text-uppercase text-muted mb-2">Cannot be deleted</div>'
                + blocked.map((row) => {
                    const blockers = Array.isArray(row.blockers) ? row.blockers : [];
                    const blockerList = blockers.map((blocker) => {
                        const detail = blocker.detail ? ` <span class="text-muted">(${escapeHtml(blocker.detail)})</span>` : '';
                        return `<li>${escapeHtml(blocker.label || blocker.code || 'Blocked')}${detail}</li>`;
                    }).join('');
                    const datePart = row.date ? ` <span class="text-muted small">(${escapeHtml(row.date)})</span>` : '';
                    return `<div class="border rounded p-3 mb-2 bg-light-subtle"><div class="fw-semibold mb-1">${escapeHtml(row.label || row.sessionId || 'Session')}${datePart}</div><ul class="small mb-0">${blockerList}</ul></div>`;
                }).join('')
            : '';
        const intro = deletable.length
            ? '<p class="text-danger small mb-3">Deleted sessions cannot be undone.</p>'
            : '';
        return intro + deletableHtml + blockedHtml;
    }

    function removeDeletedSessionsFromSelection(deleted = []) {
        const person = activeSchedulePerson();
        if (!person?.id) return;
        const selectionSet = getActiveScheduleSelectionSet();
        (Array.isArray(deleted) ? deleted : []).forEach((row) => {
            const classId = activeScheduleSelectedClassId();
            const sessionId = String(row?.sessionId || '').trim();
            const sessionDate = String(row?.date || row?.sessionDate || '').trim();
            if (!classId || !sessionId) return;
            selectionSet.delete(`${classId}::${sessionId}::${sessionDate}`);
        });
    }

    function buildBulkDeleteReviewCalendarEvents(plan, payload) {
        const classId = String(payload?.classId || '').trim();
        const deletable = Array.isArray(plan?.deletable) ? plan.deletable : [];
        return deletable.map((row) => ({
            classId,
            sessionId: String(row.sessionId || '').trim(),
            date: String(row.date || row.sessionDate || '').trim(),
            start: String(row.startTime || row.start || '').trim(),
            end: String(row.endTime || row.end || '').trim(),
            title: String(row.label || row.classTitle || 'Session').trim(),
            teacherName: String(row.teacherName || '').trim(),
            isSessionDeletePreview: true,
            selectable: false
        })).filter((row) => row.sessionId);
    }

    function bulkDeleteReviewDateBounds(events = []) {
        const dates = events.map((row) => String(row.date || '').trim()).filter(Boolean).sort();
        return { startDate: dates[0] || '', endDate: dates.at(-1) || dates[0] || '' };
    }

    async function executeBulkSessionDeleteApply(payload, actionStateId, { modalEl = null, bodyEl = null, confirmBtn = null } = {}) {
        if (!actionStateId) {
            if (typeof uiAlert === 'function') await uiAlert('Delete token is missing. Close this dialog and try again.', 'Delete Failed', { icon: 'error' });
            return { ok: false };
        }
        if (confirmBtn) confirmBtn.disabled = true;
        let loadingToken = typeof window.showLoading === 'function'
            ? window.showLoading({ title: 'Deleting Sessions', note: 'Removing selected sessions...', operation: 'Delete sessions' })
            : null;
        try {
            const deleteRes = await fetch(SCHEDULE_BULK_DELETE_SESSIONS_API, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-AJAX-Request': 'true',
                    Accept: 'application/json'
                },
                credentials: 'same-origin',
                body: JSON.stringify({ ...payload, actionStateId })
            });
            const deletePayload = await deleteRes.json().catch(() => ({}));
            if (!deleteRes.ok || deletePayload.status !== 'success') {
                const err = new Error(deletePayload.message || 'Unable to delete selected sessions.');
                err.html = /<[^>]+>/.test(String(deletePayload.message || ''));
                throw err;
            }
            const result = deletePayload.data || {};
            removeDeletedSessionsFromSelection(result.deleted || []);
            const person = activeSchedulePerson();
            if (person?.id) {
                removeSavedClassSessionsFromState(person.id, payload.classId, result.deleted || []);
                await acknowledgeLocalScheduleMutation(person);
                refreshScheduleActiveView();
            }
            if (modalEl) hideScheduleBootstrapModal(modalEl);
            const summaryMessage = String(deletePayload.message || 'Selected sessions deleted.');
            const blocked = Array.isArray(result.blocked) ? result.blocked : [];
            if (typeof uiAlert === 'function') {
                const alertIcon = blocked.length ? 'warning' : 'success';
                const alertTitle = blocked.length ? 'Sessions Partially Deleted' : 'Sessions Deleted';
                await uiAlert(summaryMessage, alertTitle, { icon: alertIcon });
            }
            if (blocked.length && bodyEl && modalEl) {
                const blockedPlan = { deletable: [], blocked };
                bodyEl.innerHTML = renderBulkSessionDeletePreviewHtml(blockedPlan);
                if (confirmBtn) {
                    confirmBtn.classList.add('d-none');
                    confirmBtn.disabled = true;
                }
                showScheduleBootstrapModal(modalEl);
            } else {
                refreshScheduleActiveView();
            }
            return { ok: true, blocked };
        } catch (error) {
            if (typeof uiAlert === 'function') {
                await uiAlert(
                    error.message || 'Unable to delete selected sessions.',
                    'Delete Failed',
                    { icon: 'error', html: error.html === true }
                );
            }
            if (confirmBtn) confirmBtn.disabled = false;
            return { ok: false, error };
        } finally {
            if (loadingToken && typeof window.hideLoading === 'function') window.hideLoading(loadingToken);
        }
    }

    async function openScheduleBulkSessionDeleteCalendarReview(payload, plan, actionStateId) {
        const calendarApi = await ensureSessionEnrollmentCalendarApi();
        if (typeof calendarApi?.open !== 'function' || !document.getElementById('sessionEnrollmentCalendarModal')) {
            return false;
        }
        const events = buildBulkDeleteReviewCalendarEvents(plan, payload);
        if (!events.length) return false;
        const bounds = bulkDeleteReviewDateBounds(events);
        const deletableCount = events.length;
        const blockedCount = Array.isArray(plan?.blocked) ? plan.blocked.length : 0;
        try {
            await openSessionEnrollmentCalendar({
                mode: 'scheduleReview',
                reviewKind: 'delete',
                viewPreset: 'fourWeeks',
                paddingWeeksBefore: 2,
                paddingWeeksAfter: 2,
                classId: payload.classId,
                classLabel: String(plan?.classTitle || payload.classId || '').trim(),
                startDate: bounds.startDate,
                endDate: bounds.endDate,
                anchorDate: bounds.startDate,
                existingEvents: events,
                deleteReviewPanelHtml: renderBulkSessionDeleteSummaryHtml(plan),
                deleteCanConfirm: deletableCount > 0,
                onSessionDeleteConfirm: async () => {
                    const applied = await executeBulkSessionDeleteApply(payload, actionStateId);
                    if (applied.ok) {
                        document.getElementById('sessionEnrollmentCalendarModal')
                            ?.querySelector?.('[data-bs-dismiss="modal"]')
                            ?.click?.();
                    }
                }
            });
            return true;
        } catch (_) {
            return false;
        }
    }

    async function openScheduleBulkSessionDeleteModal(options = {}) {
        if (!canDeleteClassSessions) return;
        const payload = options.payload || buildSelectedSavedSessionDeletePayload();
        if (!payload?.classId || !payload.sessions?.length) {
            if (typeof uiAlert === 'function') await uiAlert('Select one or more saved class sessions to delete.', 'Delete sessions', { icon: 'info' });
            return;
        }

        const modalEl = document.getElementById('scheduleBulkSessionDeleteModal');
        const bodyEl = document.getElementById('scheduleBulkSessionDeleteModalBody');
        const confirmBtn = document.getElementById('btn_scheduleBulkSessionDeleteConfirm');
        if (!modalEl || !bodyEl || !confirmBtn) return;

        const selectedCount = Array.isArray(payload.sessions) ? payload.sessions.length : 0;
        let previewLoadingToken = null;
        if (typeof window.showLoading === 'function') {
            previewLoadingToken = window.showLoading({
                title: 'Delete sessions',
                note: `Checking ${selectedCount} selected session${selectedCount === 1 ? '' : 's'}…`,
                operation: 'Preview'
            });
        }
        let actionStateId = '';
        try {
            const res = await fetch(SCHEDULE_BULK_DELETE_SESSIONS_PREVIEW_API, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-AJAX-Request': 'true',
                    Accept: 'application/json'
                },
                credentials: 'same-origin',
                body: JSON.stringify(payload)
            });
            const previewPayload = await res.json().catch(() => ({}));
            if (!res.ok || previewPayload.status !== 'success') {
                throw new Error(previewPayload.message || 'Unable to preview session delete.');
            }
            actionStateId = String(previewPayload.actionStateId || '').trim();
            const plan = previewPayload.data || {};
            const deletableCount = Array.isArray(plan.deletable) ? plan.deletable.length : 0;
            const openedCalendar = await openScheduleBulkSessionDeleteCalendarReview(payload, plan, actionStateId);
            if (openedCalendar) return;

            bodyEl.innerHTML = renderBulkSessionDeletePreviewHtml(plan);
            confirmBtn.classList.add('d-none');
            confirmBtn.disabled = true;
            confirmBtn.onclick = null;
            showScheduleBootstrapModal(modalEl);
            if (deletableCount > 0) {
                confirmBtn.classList.remove('d-none');
                confirmBtn.innerHTML = `<i class="bi bi-trash me-1"></i>Delete ${deletableCount} session${deletableCount === 1 ? '' : 's'}`;
                confirmBtn.disabled = false;
                confirmBtn.onclick = async () => {
                    await executeBulkSessionDeleteApply(payload, actionStateId, { modalEl, bodyEl, confirmBtn });
                };
            }
        } catch (error) {
            bodyEl.innerHTML = `<div class="alert alert-danger mb-0">${escapeHtml(error.message || 'Unable to preview session delete.')}</div>`;
            confirmBtn.classList.add('d-none');
            showScheduleBootstrapModal(modalEl);
        } finally {
            if (previewLoadingToken != null && typeof window.hideLoading === 'function') {
                window.hideLoading(previewLoadingToken);
            }
        }
    }

    const SCHEDULE_SAVED_BULK_DURATION_CHIPS_BASE = [0.5, 1, 1.5, 2, 2.5, 3];
    const SCHEDULE_SAVED_BULK_DURATION_CHIPS_EXTENDED = [3.5, 4, 4.5, 5, 6, 7, 8];
    const SCHEDULE_SAVED_BULK_DURATION_CHIPS = SCHEDULE_SAVED_BULK_DURATION_CHIPS_BASE
        .concat(SCHEDULE_SAVED_BULK_DURATION_CHIPS_EXTENDED);

    function nearestScheduleDurationChip(hours) {
        const value = Number(hours || 0);
        let best = SCHEDULE_SAVED_BULK_DURATION_CHIPS[0];
        let bestDiff = Infinity;
        SCHEDULE_SAVED_BULK_DURATION_CHIPS.forEach((chip) => {
            const diff = Math.abs(chip - value);
            if (diff < bestDiff) {
                bestDiff = diff;
                best = chip;
            }
        });
        return best;
    }

    function doesScheduleEventBlockConflicts(event) {
        return event?.scheduleDisplayOnly !== true && event?.blocksConflicts !== false;
    }

    function collectScheduleConflictSessionsForPerson(personId, excludeSessionId = '') {
        const saved = Array.isArray(scheduleState.eventsByPersonId[personId]) ? scheduleState.eventsByPersonId[personId] : [];
        const drafts = Array.isArray(scheduleState.draftEventsByPersonId?.[personId]) ? scheduleState.draftEventsByPersonId[personId] : [];
        const excluded = String(excludeSessionId || '').trim();
        return [...saved.filter((ev) => ev?.isDraft !== true), ...drafts]
            .filter((ev) => doesScheduleEventBlockConflicts(ev))
            .filter((ev) => {
                const id = String(ev?.sessionId || ev?.id || '').trim();
                return !excluded || id !== excluded;
            });
    }

    function getSelectedSavedClassSessionEvents() {
        const person = activeSchedulePerson();
        if (!person?.id) return [];
        const keys = Array.from(getActiveScheduleSelectionSet());
        if (keys.length < 1) return [];
        const classId = activeScheduleSelectedClassId();
        if (!classId) return [];
        const events = getScheduleEventsForPerson(person.id);
        return keys.map((key) => {
            const parts = scheduleSessionPartsFromKey(key);
            if (String(parts.classId || '').trim() !== classId) return null;
            if (key) {
                const matched = events.find((row) => scheduleSessionSelectionKey(row) === key);
                if (matched) return matched;
            }
            return events.find((row) => String(row?.classId || '').trim() === parts.classId
                && String(row?.sessionId || '').trim() === parts.sessionId
                && String(row?.date || '').trim() === parts.sessionDate) || null;
        }).filter((row) => row && isClassSessionScheduleEvent(row));
    }

    function getPendingEnrollMetaForClass(classId) {
        const id = String(classId || '').trim();
        const meta = scheduleState.pendingEnrollMetaByClassId?.[id];
        return meta && typeof meta === 'object' ? { ...meta } : null;
    }

    function resolveScheduleClassDisplayLabel(classId, personId) {
        const id = String(classId || '').trim();
        if (!id) return '';
        const readableLabel = (value) => {
            const label = String(value || '').trim();
            if (!label) return '';
            return isScheduleOpaqueLabel(label, id) ? '' : label;
        };
        const fromMeta = readableLabel(getPendingEnrollMetaForClass(id)?.className);
        if (fromMeta) return fromMeta;

        const pid = String(personId || '').trim();
        const classLists = [];
        if (pid && Array.isArray(scheduleState.activeClassesByPersonId?.[pid])) {
            classLists.push(...scheduleState.activeClassesByPersonId[pid]);
        }
        if (Array.isArray(scheduleState.activeClasses)) classLists.push(...scheduleState.activeClasses);
        const activeMatch = classLists.find((row) => String(row?.id || '').trim() === id);
        const fromActive = readableLabel(activeMatch?.title);
        if (fromActive) return fromActive;

        const draftRows = pid && Array.isArray(scheduleState.draftEventsByPersonId?.[pid])
            ? scheduleState.draftEventsByPersonId[pid]
            : [];
        for (const ev of draftRows) {
            if (String(ev?.classId || '').trim() !== id) continue;
            const fromDraft = readableLabel(ev?.className || ev?.classLabel);
            if (fromDraft) return fromDraft;
        }
        return id;
    }

    function setPendingEnrollMetaForClass(classId, meta) {
        const id = String(classId || '').trim();
        if (!id || !meta || typeof meta !== 'object') return;
        if (!scheduleState.pendingEnrollMetaByClassId) scheduleState.pendingEnrollMetaByClassId = {};
        scheduleState.pendingEnrollMetaByClassId[id] = { ...meta };
        if (canDragCreateSessions) schedulePersistDraftBackup();
    }

    function classHasPendingEnrollments(classId) {
        const id = String(classId || '').trim();
        const rows = scheduleState.pendingEnrollStudentsByClassId?.[id];
        return Array.isArray(rows) && rows.length > 0;
    }

    function pendingEnrollmentStudentSignatureForSession(classId, sessionId) {
        const cid = String(classId || '').trim();
        const sid = String(sessionId || '').trim();
        if (!cid || !sid) return '';
        const entries = scheduleState.pendingEnrollStudentsByClassId?.[cid];
        if (!Array.isArray(entries) || !entries.length) return '';
        const studentIds = entries
            .filter((entry) => (Array.isArray(entry?.selectedSessionIds) ? entry.selectedSessionIds : [])
                .some((linkedId) => String(linkedId || '').trim() === sid))
            .map((entry) => String(entry?.students?.[0]?.studentId || entry?.studentId || '').trim())
            .filter(Boolean)
            .sort();
        return studentIds.join('\u0001');
    }

    function draftSessionsShareSamePendingEnrollments(classId, sessionIds) {
        const cid = String(classId || '').trim();
        const ids = (Array.isArray(sessionIds) ? sessionIds : [])
            .map((row) => String(row || '').trim())
            .filter(Boolean);
        if (!cid || !ids.length || !classHasPendingEnrollments(cid)) return false;
        const signatures = ids.map((sessionId) => pendingEnrollmentStudentSignatureForSession(cid, sessionId));
        const first = signatures[0];
        if (!first) return false;
        return signatures.every((signature) => signature === first);
    }

    function canManagePendingEnrollmentsForDraftContext(event, selectedIdsSet) {
        const classId = String(event?.classId || '').trim();
        const sessionId = String(event?.sessionId || event?.id || '').trim();
        if (!classId || !sessionId) return false;
        const selectedIds = selectedIdsSet && typeof selectedIdsSet.has === 'function' ? selectedIdsSet : new Set();
        const contextSessionIds = selectedIds.size >= 2 && selectedIds.has(sessionId)
            ? Array.from(selectedIds)
            : [sessionId];
        return draftSessionsShareSamePendingEnrollments(classId, contextSessionIds);
    }

    function stagedSessionHasPendingEnrollment(event) {
        if (event?.isDraft !== true) return false;
        const classId = String(event?.classId || '').trim();
        const sessionId = String(event?.sessionId || event?.id || '').trim();
        if (!classId || !sessionId) return false;
        const entries = scheduleState.pendingEnrollStudentsByClassId?.[classId];
        if (!Array.isArray(entries) || !entries.length) return false;
        return entries.some((entry) => (Array.isArray(entry?.selectedSessionIds) ? entry.selectedSessionIds : [])
            .some((sid) => String(sid || '').trim() === sessionId));
    }

    function stripDraftSessionSoloDisplayForPendingEnrollments(classId) {
        const cid = String(classId || '').trim();
        if (!cid || !classHasPendingEnrollments(cid)) return 0;
        const linkedSessionIds = new Set();
        getPendingEnrollStudentsForClass(cid).forEach((entry) => {
            (Array.isArray(entry?.selectedSessionIds) ? entry.selectedSessionIds : []).forEach((sid) => {
                const id = String(sid || '').trim();
                if (id) linkedSessionIds.add(id);
            });
        });
        if (!linkedSessionIds.size) return 0;
        let cleared = 0;
        Object.values(scheduleState.draftEventsByPersonId || {}).forEach((rows) => {
            (Array.isArray(rows) ? rows : []).forEach((ev) => {
                if (ev?.isDraft !== true) return;
                if (String(ev?.classId || '').trim() !== cid) return;
                const sid = String(ev?.sessionId || ev?.id || '').trim();
                if (!linkedSessionIds.has(sid)) return;
                if (ev.soloStudentName || ev.singleStudentName || ev.soloStudentId || ev.soloStudentPersonId) {
                    delete ev.soloStudentName;
                    delete ev.singleStudentName;
                    delete ev.soloStudentId;
                    delete ev.soloStudentPersonId;
                    cleared += 1;
                }
            });
        });
        return cleared;
    }

    function stripAllDraftSessionSoloDisplayForPendingEnrollments() {
        Object.keys(scheduleState.pendingEnrollStudentsByClassId || {}).forEach((classId) => {
            stripDraftSessionSoloDisplayForPendingEnrollments(classId);
        });
    }

    function replacePendingEnrollStudentsForClass(classId, entries) {
        const id = String(classId || '').trim();
        if (!id) return;
        if (!scheduleState.pendingEnrollStudentsByClassId) scheduleState.pendingEnrollStudentsByClassId = {};
        const rows = Array.isArray(entries) ? entries.map((row) => ({ ...(row || {}) })) : [];
        if (!rows.length) {
            clearPendingEnrollStudentsForClass(id);
            return;
        }
        scheduleState.pendingEnrollStudentsByClassId[id] = rows;
        stripDraftSessionSoloDisplayForPendingEnrollments(id);
        if (canDragCreateSessions) schedulePersistDraftBackup();
    }

    function removePendingEnrollStudentAt(classId, index) {
        const id = String(classId || '').trim();
        const rows = scheduleState.pendingEnrollStudentsByClassId?.[id];
        if (!id || !Array.isArray(rows)) return;
        const idx = Number(index);
        if (!Number.isFinite(idx) || idx < 0 || idx >= rows.length) return;
        rows.splice(idx, 1);
        if (!rows.length) clearPendingEnrollStudentsForClass(id);
        else if (canDragCreateSessions) schedulePersistDraftBackup();
    }

    function collectStagedSessionIdsForClass(classId) {
        const cid = String(classId || '').trim();
        const ids = new Set();
        Object.values(scheduleState.draftEventsByPersonId || {}).forEach((rows) => {
            (Array.isArray(rows) ? rows : []).forEach((ev) => {
                if (ev?.isDraft !== true) return;
                if (String(ev?.classId || '').trim() !== cid) return;
                const sid = String(ev?.sessionId || ev?.id || '').trim();
                if (sid) ids.add(sid);
            });
        });
        return ids;
    }

    function linkClassOnlyPendingEnrollmentsToStagedSessions(classId, studentId = '') {
        const cid = String(classId || '').trim();
        if (!cid) return;
        const targetStudentId = String(studentId || '').trim();
        const meta = getPendingEnrollMetaForClass(cid);
        if (String(meta?.sessionMode || '').trim() !== 'class_only') return;
        const stagedIds = collectStagedSessionIdsForClass(cid);
        if (!stagedIds.size) return;
        const person = activeSchedulePerson();
        const drafts = Array.isArray(scheduleState.draftEventsByPersonId?.[person?.id])
            ? scheduleState.draftEventsByPersonId[person.id]
            : [];
        const selectedSessions = drafts
            .filter((ev) => ev?.isDraft === true && String(ev?.classId || '').trim() === cid)
            .map((ev) => ({
                sessionId: String(ev?.sessionId || ev?.id || '').trim(),
                date: String(ev?.date || '').trim(),
                start: String(ev?.start || '').trim(),
                end: String(ev?.end || '').trim()
            }))
            .filter((sessionRow) => sessionRow.sessionId && sessionRow.date);
        const sessionIdList = [...stagedIds];
        const entries = getPendingEnrollStudentsForClass(cid);
        if (!entries.length) return;
        const next = entries.map((entry) => {
            const entryStudentId = pendingEnrollEntryStudentId(entry);
            if (targetStudentId && entryStudentId !== targetStudentId) return entry;
            return {
                ...entry,
                selectedSessionIds: sessionIdList,
                selectedSessions
            };
        });
        replacePendingEnrollStudentsForClass(cid, next);
    }

    function prunePendingEnrollmentsForClass(classId) {
        const cid = String(classId || '').trim();
        if (!cid || !classHasPendingEnrollments(cid)) return;
        const liveIds = collectStagedSessionIdsForClass(cid);
        const entries = getPendingEnrollStudentsForClass(cid);
        const next = entries.map((entry) => ({
            ...entry,
            selectedSessionIds: (Array.isArray(entry?.selectedSessionIds) ? entry.selectedSessionIds : [])
                .map((sid) => String(sid || '').trim())
                .filter((sid) => liveIds.has(sid))
        })).filter((entry) => entry.selectedSessionIds.length > 0);
        if (!next.length) clearPendingEnrollStudentsForClass(cid);
        else replacePendingEnrollStudentsForClass(cid, next);
    }

    function getPendingEnrollStudentsForClass(classId) {
        const id = String(classId || '').trim();
        const rows = scheduleState.pendingEnrollStudentsByClassId?.[id];
        return Array.isArray(rows) ? rows.slice() : [];
    }

    function pendingEnrollEntryStudentId(entry) {
        return String(entry?.students?.[0]?.studentId || entry?.studentId || '').trim();
    }

    function appendPendingEnrollStudentForClass(classId, entry) {
        const id = String(classId || '').trim();
        if (!id || !entry || typeof entry !== 'object') return;
        const studentId = pendingEnrollEntryStudentId(entry);
        if (!scheduleState.pendingEnrollStudentsByClassId) scheduleState.pendingEnrollStudentsByClassId = {};
        if (!Array.isArray(scheduleState.pendingEnrollStudentsByClassId[id])) {
            scheduleState.pendingEnrollStudentsByClassId[id] = [];
        }
        if (studentId && scheduleState.pendingEnrollStudentsByClassId[id].some((row) => pendingEnrollEntryStudentId(row) === studentId)) {
            return;
        }
        scheduleState.pendingEnrollStudentsByClassId[id].push({ ...entry });
        stripDraftSessionSoloDisplayForPendingEnrollments(id);
        if (canDragCreateSessions) schedulePersistDraftBackup();
    }

    function clearPendingEnrollStudentsForClass(classId) {
        const id = String(classId || '').trim();
        if (scheduleState.pendingEnrollStudentsByClassId && id) {
            delete scheduleState.pendingEnrollStudentsByClassId[id];
        }
        if (scheduleState.pendingEnrollMetaByClassId && id) {
            delete scheduleState.pendingEnrollMetaByClassId[id];
        }
        if (canDragCreateSessions) schedulePersistDraftBackup();
    }

    let enrollStudentsRailHandler = null;
    function bindEnrollStudentsRail(handler) {
        enrollStudentsRailHandler = typeof handler === 'function' ? handler : null;
    }

    let manageEnrollmentRailHandler = null;
    function bindManageEnrollmentRail(handler) {
        manageEnrollmentRailHandler = typeof handler === 'function' ? handler : null;
    }

    let moveSessionsRailHandler = null;
    function bindMoveSessionsRail(handler) {
        moveSessionsRailHandler = typeof handler === 'function' ? handler : null;
    }

    let mergeSessionsRailHandler = null;
    function bindMergeSessionsRail(handler) {
        mergeSessionsRailHandler = typeof handler === 'function' ? handler : null;
    }

    let takeOverSessionsRailHandler = null;
    function bindTakeOverSessionsRail(handler) {
        takeOverSessionsRailHandler = typeof handler === 'function' ? handler : null;
    }

    let addCoTeacherRailHandler = null;
    function bindAddCoTeacherRail(handler) {
        addCoTeacherRailHandler = typeof handler === 'function' ? handler : null;
    }

    let createClassFromTemplateRailHandler = null;
    function bindCreateClassFromTemplateRail(handler) {
        createClassFromTemplateRailHandler = typeof handler === 'function' ? handler : null;
    }

    let teacherClassesRailHandler = null;
    function bindTeacherClassesRail(handler) {
        teacherClassesRailHandler = typeof handler === 'function' ? handler : null;
    }

    let claimNumbersRailHandler = null;
    function bindClaimNumbersRail(handler) {
        claimNumbersRailHandler = typeof handler === 'function' ? handler : null;
    }

    let personScheduleNoteRailHandler = null;
    function bindPersonScheduleNoteRail(handler) {
        personScheduleNoteRailHandler = typeof handler === 'function' ? handler : null;
    }

    let manageActivitiesRailHandler = null;
    function bindManageActivitiesRail(handler) {
        manageActivitiesRailHandler = typeof handler === 'function' ? handler : null;
    }

    const activeSchedulePersonChangeListeners = new Set();
    function bindActiveSchedulePersonChangeListener(handler) {
        if (typeof handler !== 'function') return;
        activeSchedulePersonChangeListeners.add(handler);
    }

    function notifyActiveSchedulePersonChanged() {
        activeSchedulePersonChangeListeners.forEach((handler) => {
            try {
                void handler();
            } catch (_error) {
                // ignore listener errors
            }
        });
    }

    const SCHEDULE_CHILD_MODAL_ABOVE_ENROLLMENT_Z = 2350;

    function isSessionEnrollmentCalendarModalOpen() {
        if (typeof global.SessionEnrollmentCalendarModal?.isOpen === 'function') {
            return global.SessionEnrollmentCalendarModal.isOpen();
        }
        const calendarEl = document.getElementById('sessionEnrollmentCalendarModal');
        return Boolean(calendarEl && calendarEl.classList.contains('show'));
    }

    function elevateScheduleChildModalAboveEnrollmentCalendar(modalEl) {
        if (!modalEl || !isSessionEnrollmentCalendarModalOpen()) return;
        const calendarEl = document.getElementById('sessionEnrollmentCalendarModal');
        const calendarZ = Number.parseInt(window.getComputedStyle(calendarEl || modalEl).zIndex, 10);
        const baseZ = Number.isFinite(calendarZ) && calendarZ > 0 ? calendarZ : 1055;
        const modalZ = Math.max(baseZ + 20, SCHEDULE_CHILD_MODAL_ABOVE_ENROLLMENT_Z);
        modalEl.style.zIndex = String(modalZ);
        const backdrops = document.querySelectorAll('.modal-backdrop');
        const backdropEl = backdrops.length ? backdrops[backdrops.length - 1] : null;
        const backdropZ = modalZ - 10;
        if (backdropEl) backdropEl.style.zIndex = String(backdropZ);
    }

    function bindScheduleBootstrapModalStackClear(modalEl) {
        if (!modalEl || modalEl.dataset.scheduleBootstrapModalStackBound === '1') return;
        modalEl.dataset.scheduleBootstrapModalStackBound = '1';
        modalEl.addEventListener('hidden.bs.modal', () => {
            global.SchoolModalStack?.clearRaise?.(modalEl);
        });
    }

    function resolveScheduleBootstrapModalOptions(modalEl) {
        if (!modalEl) return {};
        const backdrop = String(modalEl.getAttribute('data-bs-backdrop') || '').trim().toLowerCase();
        if (backdrop === 'static') return { backdrop: 'static', keyboard: false };
        return {};
    }

    function showScheduleBootstrapModal(modalEl) {
        if (!modalEl || !window.bootstrap?.Modal) return;
        const stack = global.SchoolModalStack;
        if (stack?.mountModalToBody) stack.mountModalToBody(modalEl);
        bindScheduleBootstrapModalStackClear(modalEl);
        modalEl.addEventListener('shown.bs.modal', () => {
            if (isSessionEnrollmentCalendarModalOpen()) {
                elevateScheduleChildModalAboveEnrollmentCalendar(modalEl);
            } else if (typeof stack?.raiseAboveOpenModals === 'function') {
                stack.raiseAboveOpenModals(modalEl);
            }
        }, { once: true });
        const modalOptions = resolveScheduleBootstrapModalOptions(modalEl);
        window.bootstrap.Modal.getOrCreateInstance(modalEl, modalOptions).show();
    }

    function hideScheduleBootstrapModal(modalEl) {
        if (!modalEl || !window.bootstrap?.Modal) return;
        window.bootstrap.Modal.getOrCreateInstance(modalEl).hide();
    }

    const adminAssets = document.getElementById('scheduleAdminAssets')?.dataset;
    const adminTools = new Map();
    function loadAdminStyles(url) {
        if (!url || !canSelectAnyPerson) return Promise.resolve(false);
        if (!adminTools.has(url)) {
            const sheet = document.createElement('link');
            sheet.rel = 'stylesheet';
            sheet.href = url;
            adminTools.set(url, new Promise(resolve => {
                sheet.onload = () => resolve(true);
                sheet.onerror = () => {
                    sheet.remove();
                    adminTools.delete(url);
                    resolve(false);
                };
            }));
            document.head.appendChild(sheet);
        }
        return adminTools.get(url);
    }
    function loadAdminTool(url, ready) {
        if (ready()) return Promise.resolve(ready());
        if (!canSelectAnyPerson || !url) return Promise.resolve(null);
        if (adminTools.has(url)) return adminTools.get(url);
        const loading = new Promise(resolve => {
            const script = document.createElement('script');
            script.src = url;
            script.onload = script.onerror = () => {
                const api = ready();
                if (!api) {
                    script.remove();
                    adminTools.delete(url);
                }
                resolve(api || null);
            };
            document.head.appendChild(script);
        });
        adminTools.set(url, loading);
        return loading;
    }
    const loadReportClient = () => loadAdminTool(adminAssets?.reportSrc, () => global.installSessionReportAssignmentClient);
    const loadEnrollment = () => loadAdminTool(adminAssets?.enrollSrc, () => global.installMasterScheduleEnrollStudents);
    const loadAdjustment = () => loadAdminTool(adminAssets?.adjustSrc, () => global.installMasterScheduleOneOnOneEnrollmentAdjust);
    if (canSelectAnyPerson) {
        const warmTool = e => {
            if (e.target.closest?.('[data-schedule-admin-action="enroll-students"], [data-schedule-admin-action="claim-numbers"], #btn_scheduleSessionContextEnrollStudent')) void loadEnrollment();
            if (canAssignSessionReports && e.target.closest?.('#btn_scheduleSessionContextAssignReport')) void loadReportClient();
            if (e.target.closest?.('#btn_scheduleSessionContextOneOnOneAdjust')) void loadAdjustment();
            if (e.target.closest?.('#btn_scheduleSessionContextOneOnOneAdjust, [data-schedule-admin-action="manage-enrollment"], [data-schedule-admin-action="review-no-enrollment-sessions"]')) {
                void ensureSessionEnrollmentCalendarApi();
            }
        };
        document.addEventListener('pointerover', warmTool);
        document.addEventListener('focusin', warmTool);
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

    function ensureSessionEnrollmentCalendarApi() {
        const ready = global.SessionEnrollmentCalendarModal;
        if (typeof ready?.open === 'function') return Promise.resolve(ready);
        if (!global.SessionCalendarCore || !document.getElementById('sessionEnrollmentCalendarModal')) {
            return Promise.resolve(null);
        }
        return loadAdminTool(adminAssets?.calendarSrc, () => global.SessionEnrollmentCalendarModal?.open
            ? global.SessionEnrollmentCalendarModal : null);
    }

    async function openSessionEnrollmentCalendar(options = {}) {
        bindSessionEnrollmentCalendarStackRaise();
        const el = document.getElementById('sessionEnrollmentCalendarModal');
        if (!el) return false;
        if (global.SchoolModalStack?.mountModalToBody) global.SchoolModalStack.mountModalToBody(el);
        let api = global.SessionEnrollmentCalendarModal;
        if (typeof api?.open !== 'function') {
            api = await ensureSessionEnrollmentCalendarApi();
        }
        if (typeof api?.open !== 'function') {
            await uiAlert('The enrollment calendar could not load. Please retry.', 'Calendar', { icon: 'warning' });
            return false;
        }
        api.open(options);
        return true;
    }

    function isSavedSessionMultiSelectContextMenu(event) {
        if (countActiveScheduleSelectedSessions() < 2) return false;
        const key = scheduleSessionSelectionKey(event);
        if (!key || !getActiveScheduleSelectionSet().has(key)) return false;
        if (isWorkSessionScheduleEvent(event)) return canManageWorkSessionsFromSchedule;
        if (!isClassSessionScheduleEvent(event)) return false;
        return canDragCreateSessions || canDeleteClassSessions;
    }

    function getSelectedSavedWorkSessionEvents() {
        const person = activeSchedulePerson();
        if (!person?.id) return [];
        const keys = Array.from(getActiveScheduleSelectionSet()).filter((key) => isWorkSessionSelectionKey(key));
        if (!keys.length) return [];
        const activityId = activeScheduleSelectedActivityId();
        if (!activityId) return [];
        const events = getScheduleEventsForPerson(person.id);
        return keys.map((key) => events.find((row) => scheduleSessionSelectionKey(row) === key) || null)
            .filter((row) => row && isWorkSessionScheduleEvent(row));
    }

    function selectedWorkSessionsShareStartAndDuration(events = []) {
        const rows = Array.isArray(events) ? events : [];
        if (rows.length < 2) return true;
        const firstStart = String(rows[0]?.start || '').trim();
        const firstEnd = String(rows[0]?.end || '').trim();
        return rows.every((row) => String(row?.start || '').trim() === firstStart
            && String(row?.end || '').trim() === firstEnd);
    }

    function readScheduleSavedBulkEditFormValues() {
        const activeChip = document.querySelector('#scheduleSavedBulkEditDurationGroup [data-saved-bulk-edit-duration].active');
        const durationHours = Number(activeChip?.getAttribute('data-saved-bulk-edit-duration') || 0);
        return {
            startTime: String(document.getElementById('scheduleSavedBulkEditStartTime')?.value || '').trim(),
            durationHours
        };
    }

    function validateBulkSavedSessionScheduleChange(selectedEvents, values = {}) {
        const startTime = String(values.startTime || '').trim();
        const durationHours = Number(values.durationHours || 0);
        if (!startTime) {
            return { ok: false, message: 'Start time is required.' };
        }
        if (!durationHours || durationHours <= 0) {
            return { ok: false, message: 'Duration is required.' };
        }
        if (!scheduleCalendarCore?.addDurationToTime) {
            return { ok: false, message: 'Schedule calendar is unavailable.' };
        }
        const endTime = scheduleCalendarCore.addDurationToTime(startTime, durationHours);
        for (const ev of selectedEvents) {
            if (!isScheduledClassSessionForQuickEdit(ev)) {
                const title = getEventTitle(ev);
                return { ok: false, message: `${title} cannot be edited from Master Schedule.` };
            }
            if (!canScheduleSessionChangeTime(ev)) {
                return {
                    ok: false,
                    message: formatSessionManagementBlockerMessage(ev, 'This session time cannot be changed.')
                };
            }
        }
        const excludeIds = new Set(selectedEvents.map((ev) => String(ev?.sessionId || ev?.id || '').trim()).filter(Boolean));
        const person = activeSchedulePerson();
        if (!person?.id) return { ok: false, message: 'No active schedule person.' };
        const allConflicts = collectScheduleConflictSessionsForPerson(person.id);
        const conflictSessions = allConflicts.filter((row) => {
            const rowId = String(row?.sessionId || row?.id || '').trim();
            return !excludeIds.has(rowId);
        });
        for (const ev of selectedEvents) {
            const sessionId = String(ev?.sessionId || ev?.id || '').trim();
            const hasConflict = scheduleCalendarCore?.checkScheduleTimeConflict?.({
                date: ev.date,
                startTime,
                endTime,
                sessions: conflictSessions,
                excludeSessionId: sessionId
            });
            if (hasConflict) {
                const title = getEventTitle(ev);
                const dateLabel = String(ev?.date || '').trim();
                return {
                    ok: false,
                    message: `Conflict for ${title}${dateLabel ? ` on ${dateLabel}` : ''}. No changes were applied.`
                };
            }
        }
        return { ok: true, startTime, endTime, durationHours };
    }

    function hideScheduleSavedBulkEditOverlay() {
        const overlay = document.getElementById('scheduleSavedBulkEditOverlay');
        if (!overlay) return;
        overlay.classList.remove('session-enrollment-stage-standalone');
        overlay.classList.add('d-none');
        overlay.classList.remove('show');
        overlay.style.display = 'none';
        overlay.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('schedule-stage-overlay-open');
        const errorEl = document.getElementById('scheduleSavedBulkEditError');
        if (errorEl) {
            errorEl.classList.add('d-none');
            errorEl.textContent = '';
        }
    }

    function openScheduleSavedBulkEditOverlay() {
        const workEvents = getSelectedSavedWorkSessionEvents();
        if (workEvents.length >= 2) {
            if (!canManageWorkSessionsFromSchedule) return;
            if (!selectedWorkSessionsShareStartAndDuration(workEvents)) {
                void uiAlert('Select work sessions that share the same start time and duration to edit timing in bulk.', 'Edit sessions', { icon: 'info' });
                return;
            }
        } else if (!canDragCreateSessions) {
            return;
        }
        const selectedEvents = workEvents.length >= 2 ? workEvents : getSelectedSavedClassSessionEvents();
        if (selectedEvents.length < 2) {
            if (typeof uiAlert === 'function') {
                void uiAlert('Select two or more saved sessions from the same class or activity to edit.', 'Edit sessions', { icon: 'info' });
            }
            return;
        }
        const overlay = document.getElementById('scheduleSavedBulkEditOverlay');
        if (!overlay) return;
        const contextEl = document.getElementById('scheduleSavedBulkEditOverlayContext');
        if (contextEl) {
            contextEl.textContent = `${selectedEvents.length} session(s) selected`;
        }
        const first = selectedEvents[0] || {};
        const dateEl = document.getElementById('scheduleSavedBulkEditDate');
        if (dateEl) dateEl.value = String(first.date || '').trim();
        const startEl = document.getElementById('scheduleSavedBulkEditStartTime');
        if (startEl) startEl.value = String(first.start || first.startTime || '').trim();
        const durationHours = nearestScheduleDurationChip(first.duration || first.scheduledDuration || 1);
        setActiveSavedBulkDurationChip(durationHours);
        const errorEl = document.getElementById('scheduleSavedBulkEditError');
        if (errorEl) {
            errorEl.classList.add('d-none');
            errorEl.textContent = '';
        }
        document.body.classList.add('schedule-stage-overlay-open');
        overlay.classList.add('session-enrollment-stage-standalone');
        if (overlay.parentElement !== document.body) {
            document.body.appendChild(overlay);
        }
        overlay.classList.remove('d-none');
        overlay.classList.add('show');
        overlay.style.display = 'flex';
        overlay.setAttribute('aria-hidden', 'false');
    }

    let scheduleSavedBulkEditInFlight = false;

    async function postBulkSavedSessionScheduleUpdates(selectedEvents, validation, { forceConflicts = false } = {}) {
        const classId = String(selectedEvents[0]?.classId || activeScheduleSelectedClassId() || '').trim();
        if (!classId) throw new Error('No active class for bulk update.');
        const updates = selectedEvents.map((event) => ({
            sessionId: event.sessionId,
            sessionDate: String(event.date || '').trim(),
            date: String(event.date || '').trim(),
            startTime: validation.startTime,
            endTime: validation.endTime,
            durationHours: validation.durationHours
        }));
        const res = await fetch(SCHEDULE_BULK_UPDATE_CLASS_SESSION_SCHEDULE_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-AJAX-Request': 'true' },
            credentials: 'same-origin',
            body: JSON.stringify({
                classId,
                updates,
                forceConflicts: forceConflicts === true
            })
        });
        const result = await res.json().catch(() => ({}));
        return { res, result };
    }

    function patchBulkSavedSessionScheduleResults(selectedEvents, serverSessions = []) {
        const byId = new Map(
            (Array.isArray(serverSessions) ? serverSessions : []).map((row) => [
                String(row?.sessionId || row?.id || '').trim(),
                row
            ])
        );
        selectedEvents.forEach((event) => {
            const sessionId = String(event?.sessionId || '').trim();
            const sessionDate = String(event?.date || '').trim();
            const session = byId.get(sessionId);
            if (!session) return;
            patchSavedClassSessionEventInState(
                { ...event, date: sessionDate },
                {
                    date: session.date || sessionDate,
                    start: session.startTime || event.start,
                    end: session.endTime || event.end,
                    duration: session.durationHours || event.duration
                }
            );
        });
    }

    async function applyScheduleSavedBulkEditOverlay() {
        if (scheduleSavedBulkEditInFlight) return;
        const workSelected = getSelectedSavedWorkSessionEvents();
        const selectedEvents = workSelected.length >= 2 ? workSelected : getSelectedSavedClassSessionEvents();
        if (selectedEvents.length < 2) return;
        const values = readScheduleSavedBulkEditFormValues();
        const errorEl = document.getElementById('scheduleSavedBulkEditError');
        if (workSelected.length >= 2) {
            if (!selectedWorkSessionsShareStartAndDuration(workSelected)) {
                if (errorEl) {
                    errorEl.textContent = 'Selected work sessions must share the same start time and duration.';
                    errorEl.classList.remove('d-none');
                }
                return;
            }
            scheduleSavedBulkEditInFlight = true;
            const validationEnd = scheduleCalendarCore?.addDurationToTime
                ? scheduleCalendarCore.addDurationToTime(values.startTime, values.durationHours)
                : values.startTime;
            let bulkWorkLoadingToken = null;
            try {
                bulkWorkLoadingToken = showScheduleOperationWaitingModal('Updating selected work sessions…', { operation: 'Updating' });
                const activityId = String(workSelected[0]?.activityId || '').trim();
                const updates = workSelected.map((event) => ({
                    entryId: event.activityEntryId,
                    personId: event.personId || activeSchedulePerson()?.id,
                    date: event.date,
                    startTime: values.startTime,
                    endTime: validationEnd,
                    durationHours: values.durationHours
                }));
                const res = await fetch(SCHEDULE_BULK_UPDATE_WORK_SESSION_ASSIGNEE_API, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-AJAX-Request': 'true' },
                    credentials: 'same-origin',
                    body: JSON.stringify({ activityId, updates })
                });
                const result = await res.json().catch(() => ({}));
                if (!res.ok || result.status !== 'success') {
                    if (errorEl) {
                        errorEl.textContent = result.message || 'Unable to bulk update work sessions.';
                        errorEl.classList.remove('d-none');
                    }
                    await showScheduleOperationResultModal(
                        result.message || 'Unable to bulk update work sessions.',
                        'Work session',
                        { icon: 'error' },
                        bulkWorkLoadingToken
                    );
                    bulkWorkLoadingToken = null;
                    return;
                }
                const eventsByPerson = result.data?.eventsByPerson && typeof result.data.eventsByPerson === 'object'
                    ? result.data.eventsByPerson
                    : {};
                workSelected.forEach((event) => {
                    const pid = String(event.personId || activeSchedulePerson()?.id || '').trim();
                    const serverEvents = Array.isArray(eventsByPerson[pid]) ? eventsByPerson[pid] : [];
                    if (pid && serverEvents.length) {
                        mergePersonScheduleEventsIntoState(pid, serverEvents);
                        return;
                    }
                    patchScheduleEventInState(event, {
                        start: values.startTime,
                        end: validationEnd,
                        duration: values.durationHours
                    });
                });
                hideScheduleSavedBulkEditOverlay();
                clearAllScheduleSelections();
                refreshScheduleActiveView();
                await showScheduleOperationResultModal(
                    result.message || 'Work sessions updated.',
                    'Work session',
                    { icon: 'success' },
                    bulkWorkLoadingToken
                );
                bulkWorkLoadingToken = null;
            } finally {
                hideScheduleOperationWaitingModal(bulkWorkLoadingToken);
                scheduleSavedBulkEditInFlight = false;
            }
            return;
        }
        const validation = validateBulkSavedSessionScheduleChange(selectedEvents, values);
        if (!validation.ok) {
            if (errorEl) {
                errorEl.textContent = validation.message;
                errorEl.classList.remove('d-none');
            }
            return;
        }
        if (errorEl) {
            errorEl.classList.add('d-none');
            errorEl.textContent = '';
        }
        scheduleSavedBulkEditInFlight = true;
        let loadingToken = typeof window.showLoading === 'function'
            ? window.showLoading('Updating selected sessions...')
            : null;
        try {
            let { res, result } = await postBulkSavedSessionScheduleUpdates(selectedEvents, validation, { forceConflicts: false });
            if (res.status === 409 && result.code === 'SESSION_METADATA_CONFLICTS') {
                const conflicts = Array.isArray(result.data?.conflicts) ? result.data.conflicts : [];
                const lines = conflicts.slice(0, 5).map((row) => {
                    const parts = [row?.date, row?.existTime, row?.teacherName, row?.conflictClass].filter(Boolean);
                    return parts.join(' · ');
                }).join('\n');
                const confirmed = typeof uiConfirm === 'function'
                    ? await uiConfirm(`${result.message || 'Schedule conflicts were detected.'}${lines ? `\n\n${lines}` : ''}\n\nSave anyway?`, 'Schedule conflict', {
                        icon: 'warning',
                        cancelText: 'Cancel',
                        confirmText: 'Save anyway',
                        confirmClass: 'btn-warning btn-md'
                    })
                    : false;
                if (!confirmed) {
                    if (errorEl) {
                        errorEl.textContent = result.message || 'Schedule conflicts were detected. No changes were applied.';
                        errorEl.classList.remove('d-none');
                    }
                    return;
                }
                ({ res, result } = await postBulkSavedSessionScheduleUpdates(selectedEvents, validation, { forceConflicts: true }));
            }
            if (!res.ok || result.status !== 'success') {
                const message = result.message
                    || (res.status === 429 ? 'Too many requests. Please wait a moment and try again.' : 'Unable to update selected sessions.');
                if (errorEl) {
                    errorEl.textContent = message;
                    errorEl.classList.remove('d-none');
                } else if (typeof uiAlert === 'function') {
                    await uiAlert(message, 'Sessions update', { icon: 'error' });
                }
                return;
            }
            const updatedCount = Number(result?.data?.updatedCount || selectedEvents.length);
            patchBulkSavedSessionScheduleResults(selectedEvents, result?.data?.sessions);
            hideScheduleSavedBulkEditOverlay();
            refreshScheduleViewWithHolidays();
            const person = activeSchedulePerson();
            if (person?.id) await acknowledgeLocalScheduleMutation(person);
            if (typeof uiAlert === 'function') {
                await uiAlert(
                    result.message || `Updated ${updatedCount} session${updatedCount === 1 ? '' : 's'}.`,
                    'Sessions updated',
                    { icon: 'success' }
                );
            }
        } finally {
            scheduleSavedBulkEditInFlight = false;
            if (loadingToken && typeof window.hideLoading === 'function') window.hideLoading(loadingToken);
        }
    }

    function hasScheduleWorkspaceToSave() {
        const range = getScheduleRange();
        const hasRange = Boolean(range.startDate && range.endDate);
        if (canSelectAnyPerson) return scheduleState.persons.length > 0 && hasRange;
        return hasRange;
    }

    function mapSchedulePersonsForPreferences() {
        return scheduleState.persons.map((person) => {
            const row = {
                id: person.id,
                name: person.name || person.id,
                selectedRole: String(person.selectedRole || '').trim()
            };
            if (person.chipBgColor) row.chipBgColor = String(person.chipBgColor).trim();
            if (person.chipTextColor) row.chipTextColor = String(person.chipTextColor).trim();
            return row;
        });
    }

    function buildScheduleWorkspacePayload() {
        const range = getScheduleRange();
        return {
            startDate: range.startDate,
            endDate: range.endDate,
            activePersonId: scheduleState.activePersonId || '',
            persons: mapSchedulePersonsForPreferences(),
            autoChangeDetector: isScheduleAutoChangeDetectorEnabled(),
            adminWeekDisplaySpan: readAdminWeekDisplaySpan()
        };
    }

    function hasServerSavedWorkspace() {
        // Self-service preferences always include the locked person, even before Save.
        return canSelectAnyPerson ? prefsHaveSavedWorkspace(initialScheduleViewerPrefs) : hasSavedDateRangePreference();
    }

    function buildScheduleWorkspaceSaveChipHtml() {
        return `<button type="button" class="schedule-workspace-save-chip" data-schedule-save-workspace title="Save selected people and date range" aria-label="Save workspace"><i class="bi bi-bookmark" aria-hidden="true"></i><span>Save</span></button>`;
    }

    function buildScheduleWorkspaceClearChipHtml() {
        return `<button type="button" class="schedule-workspace-clear-chip" data-schedule-clear-workspace title="Clear saved people and date range for future visits" aria-label="Clear saved workspace"><i class="bi bi-bookmark-x" aria-hidden="true"></i><span>Clear</span></button>`;
    }

    function buildScheduleWorkspaceActionsHtml() {
        const parts = [];
        if (hasScheduleWorkspaceToSave() && !hasServerSavedWorkspace()) {
            parts.push(buildScheduleWorkspaceSaveChipHtml());
        }
        if (hasServerSavedWorkspace()) parts.push(buildScheduleWorkspaceClearChipHtml());
        return parts.join('');
    }

    let scheduleWorkspaceAutoPersistTimer = null;
    let workspaceWrite = Promise.resolve();

    function cancelWorkspaceAutoPersist() {
        window.clearTimeout(scheduleWorkspaceAutoPersistTimer);
        scheduleWorkspaceAutoPersistTimer = null;
    }

    function putScheduleWorkspacePreferences(payload, options = {}) {
        cancelWorkspaceAutoPersist();
        // Preserve edit order when a second range or Clear arrives during a slow save.
        workspaceWrite = workspaceWrite.then(() => writeScheduleWorkspacePreferences(payload, options));
        return workspaceWrite;
    }

    async function writeScheduleWorkspacePreferences(payload, options) {
        const silent = options.silent === true;
        try {
            const res = await fetch(SCHEDULE_VIEWER_PREFS_API, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'X-AJAX-Request': 'true',
                    Accept: 'application/json'
                },
                credentials: 'same-origin',
                keepalive: options.keepalive === true,
                body: JSON.stringify(payload)
            });
            const result = await res.json().catch(() => ({}));
            if (!res.ok || result.status !== 'success') {
                throw new Error(result.message || 'Unable to save workspace.');
            }
            Object.assign(initialScheduleViewerPrefs, payload);
            updateScheduleDateRangeSaveButtonState();
            if (silent) renderSchedulePersonTabs();
            return true;
        } catch (error) {
            if (!silent) {
                await uiAlert(error.message || 'Unable to save workspace.', 'Save workspace', { icon: 'error' });
            }
            return false;
        }
    }

    function flushScheduleWorkspaceAutoPersist() {
        if (scheduleWorkspaceAutoPersistTimer === null) return;
        cancelWorkspaceAutoPersist();
        if (!hasServerSavedWorkspace() || !validateScheduleToolbarDateFields().ok) return;
        // With no tabs open, keep the saved people and update only the dates.
        const payload = scheduleState.persons.length ? buildScheduleWorkspacePayload() : getScheduleRange();
        void putScheduleWorkspacePreferences(payload, { silent: true, keepalive: true });
    }

    function queueScheduleWorkspaceAutoPersist() {
        cancelWorkspaceAutoPersist();
        if (!hasServerSavedWorkspace() || !validateScheduleToolbarDateFields().ok) return;
        scheduleWorkspaceAutoPersistTimer = window.setTimeout(flushScheduleWorkspaceAutoPersist, 250);
    }

    window.addEventListener('pagehide', flushScheduleWorkspaceAutoPersist);

    function buildScheduleWorkspaceActionsContainerHtml() {
        const actions = buildScheduleWorkspaceActionsHtml();
        if (!actions) return '';
        return `<span class="schedule-workspace-actions" data-schedule-workspace-actions>${actions}</span>`;
    }

    async function saveScheduleWorkspace() {
        if (!validateScheduleToolbarDateFields().ok) {
            await uiAlert('Select a valid date range before saving.', 'Save workspace', { icon: 'info' });
            return;
        }
        if (canSelectAnyPerson && !scheduleState.persons.length) {
            await uiAlert('Select at least one person before saving.', 'Save workspace', { icon: 'info' });
            return;
        }
        const confirmed = await uiConfirm(
            'This saves your open person tabs and the current date range for future visits. After you save once, tab and date changes update automatically. Staged sessions and other unsaved grid changes are not saved. Continue?',
            'Save workspace?',
            { icon: 'warning', cancelText: 'Cancel', confirmText: 'Save', confirmClass: 'btn-primary btn-md' }
        );
        if (!confirmed) return;
        const payload = buildScheduleWorkspacePayload();
        const saved = await putScheduleWorkspacePreferences(payload, { silent: false });
        if (!saved) return;
        renderSchedulePersonTabs();
        await uiAlert('Workspace saved.', 'Save workspace', { icon: 'success' });
    }

    async function clearScheduleWorkspace() {
        if (!hasServerSavedWorkspace()) return;
        const confirmed = await uiConfirm(
            'This removes your saved people and date range. The current screen will stay as-is, but the page will not preload them next time. Continue?',
            'Clear saved workspace?',
            { icon: 'warning', cancelText: 'Cancel', confirmText: 'Clear', confirmClass: 'btn-danger btn-md' }
        );
        if (!confirmed) return;
        const saved = await putScheduleWorkspacePreferences({
            startDate: '', endDate: '', activePersonId: '', persons: []
        });
        if (!saved) return;
        renderSchedulePersonTabs();
        await uiAlert('Saved workspace cleared.', 'Clear workspace', { icon: 'success' });
    }

    async function loadAllSavedSchedulePersons() {
        if (!scheduleState.persons.length) return;
        for (const person of scheduleState.persons) {
            // eslint-disable-next-line no-await-in-loop
            await loadSchedulePerson(person);
        }
    }

    function updateScheduleSelectionControls() {
        const total = countTotalScheduleSelectedSessions();
        const label = formatScheduleSelectionChipLabel();
        document.querySelectorAll('[data-schedule-selected-count]').forEach((el) => {
            el.textContent = label;
        });
        document.querySelectorAll('[data-schedule-clear-all-selected]').forEach((btn) => {
            btn.classList.toggle('is-empty', total === 0);
            btn.disabled = total === 0;
            const title = total ? 'Clear all selections' : 'No sessions selected';
            btn.title = title;
            btn.setAttribute('aria-label', title);
        });
    }

    function updateScheduleDraftSelectedControls() {
        updateScheduleSelectionControls();
    }

    function clearAllScheduleSelections() {
        const person = activeSchedulePerson();
        if (!person?.id) return;
        scheduleState.selectedSessionKeysByPersonId[person.id] = new Set();
        scheduleState.selectedDraftSessionIdsByPersonId[person.id] = new Set();
        refreshScheduleActiveView();
    }

    function sortSchedulePersons() {
        scheduleState.persons.sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id), undefined, { sensitivity: 'base' }));
    }

    function syncActivePersonInputs() {
        const person = activeSchedulePerson();
        const idEl = document.getElementById('sch_personId');
        const nameEl = document.getElementById('sch_personName');
        if (idEl) idEl.value = person?.id || '';
        if (nameEl) nameEl.value = scheduleState.persons.length
            ? `${scheduleState.persons.length} selected - ${person?.name || person?.id || ''}`
            : '';
    }

    function renderSchedulePersonTabs() {
        scheduleAdminUi?.syncSelection?.();
        scheduleAdminUi?.syncRange?.();
        const host = document.getElementById('schedulePersonTabs');
        if (!host) return;
        sortSchedulePersons();
        const actionsHtml = buildScheduleWorkspaceActionsContainerHtml();
        if (!scheduleState.persons.length) {
            host.innerHTML = actionsHtml;
            syncActivePersonInputs();
            syncScheduleLoadAllButtonVisibility();
            return;
        }
        const lastIndex = scheduleState.persons.length - 1;
        host.innerHTML = scheduleState.persons.map((person, index) => {
            const active = person.id === scheduleState.activePersonId;
            const closeButton = canSelectAnyPerson
                ? `<button type="button" class="schedule-person-tab-close" data-schedule-remove-person="${escapeHtml(person.id)}" aria-label="Close ${escapeHtml(person.name || person.id)}" title="Close tab">&times;</button>`
                : '';
            const roleLabel = person.selectedRole
                ? person.selectedRole.charAt(0).toUpperCase() + person.selectedRole.slice(1)
                : person.availableRoles?.map(role => role.label).join(' / ') || 'User';
            const tabDecoration = scheduleAdminUi?.personTabDecoration?.(person) || { extraClass: '', extraStyle: '' };
            const tabExtraClass = tabDecoration.extraClass ? ` ${tabDecoration.extraClass}` : '';
            const tabExtraStyle = tabDecoration.extraStyle ? ` style="${escapeHtml(tabDecoration.extraStyle)}"` : '';
            const tabWrap = `
                <div class="schedule-person-tab-wrap">
                    <button type="button" class="btn btn-sm schedule-person-tab ${active ? 'active' : ''}${tabExtraClass}" aria-pressed="${active}" data-schedule-person-tab="${escapeHtml(person.id)}"${tabExtraStyle}>
                        <i class="bi bi-person-circle"></i>
                        <span class="text-truncate">${escapeHtml(person.name || person.id)}</span>
                        <small>${escapeHtml(roleLabel)}</small>
                    </button>
                    ${closeButton}
                </div>
            `;
            if (index === lastIndex) {
                return `<div class="schedule-person-tab-group schedule-person-tab-group--with-actions">${tabWrap}${actionsHtml}</div>`;
            }
            return tabWrap;
        }).join('');
        syncActivePersonInputs();
        syncScheduleLoadAllButtonVisibility();
        const current = host.querySelector('[aria-pressed="true"][data-schedule-person-tab]');
        if (current && host.scrollWidth > host.clientWidth) {
            host.scrollLeft += current.getBoundingClientRect().left - host.getBoundingClientRect().left
                - (host.clientWidth - current.offsetWidth) / 2;
        }
    }

    function syncScheduleLoadAllButtonVisibility() {
        const btn = document.getElementById('btn_loadAllSchedules');
        if (!btn) return;
        btn.disabled = scheduleState.persons.length < 2;
        btn.title = btn.disabled ? 'Open two or more schedules to load all tabs' : 'Load all open schedules';
    }

    function updateRoleOptionsForActivePerson() {
        const person = activeSchedulePerson();
        const roleEl = document.getElementById('sch_role');
        if (!roleEl || roleEl.tagName !== 'SELECT') return;
        if (canSelectAnyPerson) return;
        const roles = Array.isArray(person?.availableRoles) ? person.availableRoles : [];
        if (!roles.length) {
            return;
        } else {
            roleEl.innerHTML = roles.length > 1 ? '<option value="">All Roles</option>' : '';
        }
        roles.forEach((role) => {
            const key = String(role?.key || '').trim();
            if (!key) return;
            const option = document.createElement('option');
            option.value = key;
            option.textContent = role?.label || key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
            roleEl.appendChild(option);
        });
        const current = String(person?.selectedRole || '').trim();
        if (current && Array.from(roleEl.options).some((option) => option.value === current)) roleEl.value = current;
        else roleEl.value = '';
        roleEl.disabled = !canSelectAnyPerson && roles.length <= 1;
    }

    function addSchedulePerson(item, options = {}) {
        const id = resolveSchedulePersonId(item);
        if (!id || (!canSelectAnyPerson && id !== initialLockedPersonId)) return null;
        let person = scheduleState.persons.find((row) => row.id === id);
        let addedNewPerson = false;
        if (!person) {
            addedNewPerson = true;
            person = {
                id,
                name: resolvePersonPickerName(item) || String(item?.displayName || item?.name || id).trim() || id,
                availableRoles: Array.isArray(item?.availableRoles) ? item.availableRoles : [],
                selectedRole: String(options.selectedRole ?? item?.selectedRole ?? directoryRole()).trim()
            };
            if (item?.chipBgColor) person.chipBgColor = String(item.chipBgColor).trim();
            if (item?.chipTextColor) person.chipTextColor = String(item.chipTextColor).trim();
            scheduleState.persons.push(person);
        } else {
            person.name = resolvePersonPickerName(item) || person.name || id;
            if (Array.isArray(item?.availableRoles)) person.availableRoles = item.availableRoles;
            person.selectedRole = String(options.selectedRole ?? item?.selectedRole ?? person.selectedRole ?? directoryRole()).trim();
            if (item?.chipBgColor) person.chipBgColor = String(item.chipBgColor).trim();
            if (item?.chipTextColor) person.chipTextColor = String(item.chipTextColor).trim();
        }
        sortSchedulePersons();
        if (!scheduleState.activePersonId || options.activate) scheduleState.activePersonId = id;
        if (addedNewPerson && !options.suppressWorkspaceAutoPersist) {
            queueScheduleWorkspaceAutoPersist();
        }
        return person;
    }

    function removeSchedulePerson(id) {
        cancelScheduleReads(id);
        delete scheduleState.activeClassesByPersonId[id];
        delete scheduleState.editReadyDurationMsByPersonId[id];
        scheduleState.persons = scheduleState.persons.filter((person) => person.id !== id);
        delete scheduleState.eventsByPersonId[id];
        delete scheduleState.statusMetaByPersonId[id];
        delete scheduleState.errorByPersonId[id];
        delete scheduleState.selectedSessionKeysByPersonId[id];
        delete scheduleState.selectedDraftSessionIdsByPersonId[id];
        delete scheduleState.lastLoadedAtByPersonId[id];
        delete scheduleState.scheduleFingerprintByPersonId[id];
        scheduleState.loadedPersonIds.delete(id);
        if (scheduleState.activePersonId === id) {
            scheduleState.activePersonId = scheduleState.persons[0]?.id || '';
            clearRemoteUpdatePending();
        }
        queueScheduleWorkspaceAutoPersist();
        refreshScheduleActiveView();
    }

    function clearLoadedSchedules() {
        for (const id of scheduleReads.keys()) cancelScheduleReads(id);
        scheduleState.sessionManagementLoadedByPersonId.clear();
        scheduleState.managementErrors.clear();
        scheduleState.editReadyDurationMsByPersonId = {};
        scheduleState.eventsByPersonId = {};
        scheduleState.statusMetaByPersonId = {};
        scheduleState.errorByPersonId = {};
        scheduleState.selectedSessionKeysByPersonId = {};
        scheduleState.selectedDraftSessionIdsByPersonId = {};
        scheduleState.lastLoadedAtByPersonId = {};
        scheduleState.scheduleFingerprintByPersonId = {};
        scheduleState.staleAfterHidden = false;
        scheduleState.remoteUpdatePending = false;
        scheduleState.remoteUpdateFingerprint = '';
        scheduleState.remoteUpdateModalDismissed = false;
        scheduleState.remoteUpdateModalOpen = false;
        stopScheduleAutoRefresh();
        scheduleState.loadedPersonIds.clear();
        scheduleState.activeClasses = [];
        scheduleState.activeClassesByPersonId = {};
        resetScheduleActiveClassFilter();
    }

    function isScheduleStageModalOpen() {
        const modalEl = getScheduleStageModalEl();
        return Boolean(modalEl && !modalEl.classList.contains('d-none'));
    }

    function hasScheduleLocalWork() {
        if (countActiveScheduleSelectedSessions() > 0) return true;
        if (countActiveDraftSelectedSessions() > 0) return true;
        if (isScheduleStageModalOpen()) return true;
        const person = activeSchedulePerson();
        if (person?.id) {
            const drafts = scheduleState.draftEventsByPersonId?.[person.id];
            if (Array.isArray(drafts) && drafts.length > 0) return true;
        }
        return false;
    }

    function isScheduleDraftWorkActive() {
        if (isScheduleStageModalOpen()) return true;
        const person = activeSchedulePerson();
        if (person?.id) {
            const drafts = scheduleState.draftEventsByPersonId?.[person.id];
            if (Array.isArray(drafts) && drafts.length > 0) return true;
        }
        if (window.SessionEnrollmentCalendarModal?.isOpen?.()) return true;
        const editOverlay = document.getElementById('scheduleDraftEditOverlay');
        if (editOverlay && !editOverlay.classList.contains('d-none')) return true;
        const moveOverlay = document.getElementById('scheduleDraftMoveOverlay');
        if (moveOverlay && !moveOverlay.classList.contains('d-none')) return true;
        if (document.body.classList.contains('is-schedule-draft-moving')) return true;
        if (document.body.classList.contains('is-schedule-draft-resizing')) return true;
        const bulkOverlay = document.getElementById('scheduleDraftBulkEditOverlay');
        if (bulkOverlay && !bulkOverlay.classList.contains('d-none')) return true;
        const savedBulkOverlay = document.getElementById('scheduleSavedBulkEditOverlay');
        if (savedBulkOverlay && !savedBulkOverlay.classList.contains('d-none')) return true;
        if (typeof isScheduleSavedSessionWorkActive === 'function' && isScheduleSavedSessionWorkActive()) return true;
        return false;
    }

    function isScheduleRemoteUpdatePromptBlocked() {
        if (isScheduleDraftWorkActive()) return true;
        if (scheduleState.remoteUpdateModalOpen) return true;
        if (scheduleState.loadingPersons.has(scheduleState.activePersonId)) return true;
        if (document.querySelector('.modal.show')) return true;
        const loadingEl = document.getElementById('globalLoadingModal');
        if (loadingEl?.classList.contains('is-visible')) return true;
        return false;
    }

    function clearRemoteUpdatePending() {
        scheduleState.remoteUpdatePending = false;
        scheduleState.remoteUpdateFingerprint = '';
        scheduleState.remoteUpdateModalDismissed = false;
        scheduleState.remoteUpdateModalOpen = false;
    }

    async function acknowledgeLocalScheduleMutation(person, fingerprintOverride = '') {
        if (!person?.id) return;
        person = scheduleState.persons.find(row => row.id === person.id);
        if (!person) return;
        const read = beginScheduleRead(person, 'version');
        const override = String(fingerprintOverride || '').trim();
        if (override) {
            scheduleState.scheduleFingerprintByPersonId[person.id] = override;
            if (person.id === scheduleState.activePersonId) clearRemoteUpdatePending();
            scheduleState.localMutationGraceUntil = Date.now() + 15000;
            return;
        }
        const range = getSchedulePersonFetchRange();
        if (!range.startDate || !range.endDate) return;
        try {
            const params = buildScheduleVersionQuery(person);
            const res = await fetch(`/school/schedules/api/person-schedule-version?${params.toString()}`, {
                signal: read.signal,
                cache: 'no-store',
                headers: { 'X-AJAX-Request': 'true', Accept: 'application/json' },
                credentials: 'same-origin'
            });
            const result = await res.json().catch(() => ({}));
            if (!read.current()) return;
            if (!res.ok || result.status !== 'success') return;
            const nextFingerprint = String(result.fingerprint || '').trim();
            if (nextFingerprint) {
                scheduleState.scheduleFingerprintByPersonId[person.id] = nextFingerprint;
            }
            if (person.id === scheduleState.activePersonId) clearRemoteUpdatePending();
            scheduleState.localMutationGraceUntil = Date.now() + 15000;
        } catch (error) {
            if (read.current()) console.warn('Schedule fingerprint sync failed', error);
        }
    }

    function markRemoteUpdatePending(nextFingerprint) {
        const fingerprint = String(nextFingerprint || '').trim();
        if (!fingerprint) return;
        if (scheduleState.remoteUpdatePending && scheduleState.remoteUpdateFingerprint === fingerprint) return;
        scheduleState.remoteUpdatePending = true;
        scheduleState.remoteUpdateFingerprint = fingerprint;
        scheduleState.remoteUpdateModalDismissed = false;
        refreshScheduleActiveView();
        void promptScheduleRemoteUpdateIfNeeded();
    }

    async function promptScheduleRemoteUpdateIfNeeded() {
        const person = activeSchedulePerson();
        if (!person || !scheduleState.loadedPersonIds.has(person.id)) return;
        if (!scheduleState.remoteUpdatePending) return;
        if (!isScheduleAutoChangeDetectorEnabled()) return;
        if (scheduleState.remoteUpdateModalDismissed) return;
        if (document.visibilityState !== 'visible') return;
        if (isScheduleRemoteUpdatePromptBlocked()) return;

        scheduleState.remoteUpdateModalOpen = true;
        try {
            const message = 'Schedule data has changed. Refresh to see the latest sessions.';
            const title = 'Schedule update available';
            let result = 'Dismiss';
            if (typeof window.showMessageModal === 'function') {
                result = await window.showMessageModal({
                    title,
                    icon: 'warning',
                    message,
                    buttons: [
                        { text: 'Dismiss', class: 'btn-secondary' },
                        { text: 'Refresh now', class: 'btn-warning' }
                    ]
                });
            } else {
                const confirmed = await uiConfirm(message, title, {
                    icon: 'warning',
                    cancelText: 'Dismiss',
                    confirmText: 'Refresh now',
                    confirmClass: 'btn-warning btn-md'
                });
                result = confirmed ? 'Refresh now' : 'Dismiss';
            }
            if (!scheduleState.remoteUpdatePending) return;
            if (result === 'Refresh now') {
                await requestScheduleRefresh();
            } else {
                scheduleState.remoteUpdateModalDismissed = true;
            }
        } finally {
            scheduleState.remoteUpdateModalOpen = false;
        }
    }

    async function requestScheduleRefresh() {
        const person = activeSchedulePerson();
        if (!person) return;
        if (hasScheduleLocalWork()) {
            const confirmed = await uiConfirm(
                'Refreshing will reload the schedule and clear your current selection. Continue?',
                'Refresh schedule?',
                { icon: 'warning', cancelText: 'Cancel', confirmText: 'Refresh', confirmClass: 'btn-warning btn-md' }
            );
            if (!confirmed) return;
        }
        await loadSchedulePerson(person, { silent: true });
    }

    function buildScheduleVersionQuery(person) {
        const range = getSchedulePersonFetchRange();
        const role = person.id === scheduleState.activePersonId
            ? String(selectedScheduleRole() || person.selectedRole || '').trim()
            : String(person.selectedRole || '').trim();
        const params = new URLSearchParams({
            personId: person.id,
            startDate: range.startDate,
            endDate: range.endDate
        });
        if (role) params.set('role', role);
        return params;
    }

    function stopScheduleAutoRefresh() {
        if (scheduleState.schedulePollTimerId) {
            window.clearInterval(scheduleState.schedulePollTimerId);
            scheduleState.schedulePollTimerId = null;
        }
    }

    function startScheduleAutoRefresh() {
        stopScheduleAutoRefresh();
        if (document.visibilityState !== 'visible') return;
        scheduleState.schedulePollTimerId = window.setInterval(() => {
            pollScheduleVersionForActivePerson();
        }, scheduleState.schedulePollIntervalMs);
    }

    async function pollScheduleVersionForActivePerson() {
        if (document.visibilityState !== 'visible') return;
        if (scheduleState.schedulePollInFlight?.current()) return;
        if (!isScheduleAutoChangeDetectorEnabled()) return;
        if (isScheduleRemoteUpdatePromptBlocked()) return;
        const person = activeSchedulePerson();
        if (!person) return;
        const range = getSchedulePersonFetchRange();
        if (!range.startDate || !range.endDate) return;
        if (!scheduleState.loadedPersonIds.has(person.id)) return;
        if (scheduleState.errorByPersonId[person.id] || !loadedScheduleMatchesSelection(person.id)) return;

        const read = beginScheduleRead(person, 'version');
        scheduleState.schedulePollInFlight = read;
        try {
            const params = buildScheduleVersionQuery(person);
            const res = await fetch(`/school/schedules/api/person-schedule-version?${params.toString()}`, {
                signal: read.signal,
                headers: { 'X-AJAX-Request': 'true', Accept: 'application/json' },
                credentials: 'same-origin'
            });
            const result = await res.json().catch(() => ({}));
            if (!read.current() || activeSchedulePerson() !== person || !isScheduleAutoChangeDetectorEnabled()
                || document.visibilityState !== 'visible') return;
            if (!res.ok || result.status !== 'success') return;
            const nextFingerprint = String(result.fingerprint || '').trim();
            if (!nextFingerprint) return;
            const currentFingerprint = String(scheduleState.scheduleFingerprintByPersonId[person.id] || '').trim();
            if (!currentFingerprint) {
                scheduleState.scheduleFingerprintByPersonId[person.id] = nextFingerprint;
                return;
            }
            if (nextFingerprint === currentFingerprint) return;
            // Recheck after the draft/grace period. A remote change is not an acknowledgement.
            if (isScheduleDraftWorkActive() || Number(scheduleState.localMutationGraceUntil || 0) > Date.now()) return;
            if (isScheduleRemoteUpdatePromptBlocked()) return;
            markRemoteUpdatePending(nextFingerprint);
        } catch (error) {
            if (read.current()) console.warn('Schedule version poll failed', error);
        } finally {
            if (scheduleState.schedulePollInFlight === read) scheduleState.schedulePollInFlight = null;
        }
    }

    function getScheduleRange() {
        return {
            startDate: document.getElementById('sch_startDate')?.value || '',
            endDate: document.getElementById('sch_endDate')?.value || ''
        };
    }

    function normalizeScheduleToolbarDateIso(value) {
        return scheduleCalendarCore?.normalizeDateOnly?.(value) || String(value || '').trim();
    }

    function isScheduleToolbarDateFieldValid(value) {
        const raw = String(value || '').trim();
        if (!raw) return false;
        const normalized = normalizeScheduleToolbarDateIso(raw);
        if (!normalized) return false;
        const parsed = new Date(`${normalized}T12:00:00`);
        return !Number.isNaN(parsed.getTime());
    }

    function validateScheduleToolbarDateFields() {
        const startEl = document.getElementById('sch_startDate');
        const endEl = document.getElementById('sch_endDate');
        const issues = [];
        if (!isScheduleToolbarDateFieldValid(startEl?.value)) {
            issues.push('Enter a valid start date.');
        }
        if (!isScheduleToolbarDateFieldValid(endEl?.value)) {
            issues.push('Enter a valid end date.');
        }
        if (!issues.length && startEl.value > endEl.value) {
            issues.push('End date must be on or after the start date.');
        }
        return { ok: issues.length === 0, issues };
    }

    async function ensureScheduleToolbarDatesValidForLoad(title = 'Load schedule') {
        const result = validateScheduleToolbarDateFields();
        if (result.ok) return true;
        await uiAlert(result.issues.join(' '), title, { icon: 'info' });
        return false;
    }

    function handleScheduleToolbarDateFieldChange() {
        scheduleAdminUi?.syncRange?.();
        updateScheduleDateRangeSaveButtonState();
        queueScheduleWorkspaceAutoPersist();
    }

    function applyScheduleDateRange(startDate, endDate) {
        const startEl = document.getElementById('sch_startDate');
        const endEl = document.getElementById('sch_endDate');
        const start = String(startDate || '').trim();
        const end = String(endDate || '').trim();
        if (!start || !end || !startEl || !endEl) return false;
        const changed = startEl.value !== start || endEl.value !== end;
        startEl.value = start;
        endEl.value = end;
        if (changed) {
            resetScheduleActiveClassFilter();
            clearLoadedSchedules();
            queueScheduleWorkspaceAutoPersist();
        }
        updateScheduleDateRangeSaveButtonState();
        return true;
    }

    function focusSchedulePersonTab(personId) {
        const id = String(personId || '').trim();
        if (!id) return;
        renderSchedulePersonTabs();
        const tab = document.querySelector(`[data-schedule-person-tab="${CSS.escape(id)}"]`);
        if (!tab) return;
        tab.focus({ preventScroll: false });
        tab.closest('.schedule-person-tab-wrap')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    async function prepareScheduleTeacherForAvailabilityEnroll(options = {}) {
        const personId = String(options.personId || '').trim();
        const displayName = String(options.displayName || personId || '').trim();
        const startDate = String(options.startDate || '').trim();
        const endDate = String(options.endDate || '').trim();
        if (!personId || !startDate || !endDate) return false;
        if (!applyScheduleDateRange(startDate, endDate)) return false;
        const roleEl = document.getElementById('sch_role');
        if (roleEl) roleEl.value = 'teacher';
        scheduleAdminUi?.resetDirectory?.();
        const previousActiveId = scheduleState.activePersonId;
        const person = addSchedulePerson({
            id: personId,
            displayName,
            name: displayName,
            selectedRole: 'teacher'
        }, { selectedRole: 'teacher', activate: true });
        if (!person) return false;
        person.selectedRole = 'teacher';
        if (previousActiveId !== personId) {
            notifyActiveSchedulePersonChanged();
        }
        resetScheduleActiveClassFilter();
        syncScheduleActiveClassesForActivePerson();
        const range = getScheduleRange();
        const rangeMatches = range.startDate === startDate && range.endDate === endDate;
        const scheduleLoaded = scheduleState.loadedPersonIds.has(personId)
            && Array.isArray(scheduleState.eventsByPersonId[personId])
            && rangeMatches;
        if (!scheduleLoaded) {
            await loadSchedulePerson(person, { showProgressModal: false });
        } else {
            refreshScheduleActiveView();
        }
        focusSchedulePersonTab(personId);
        return true;
    }

    function readScheduleHideEmptyDays() {
        try {
            if (window.localStorage) {
                const stored = window.localStorage.getItem(SCHEDULE_HIDE_EMPTY_DAYS_KEY);
                if (stored === '1') return true;
                if (stored === '0') return false;
            }
        } catch (error) { /* storage can be unavailable */ }
        return false;
    }

    function scheduleShouldFilterEmptyDays() {
        if (activePersonHasDraftStagedSessions()) return false;
        return scheduleState.hideEmptyDays === true;
    }

    function saveScheduleHideEmptyDays(enabled) {
        try {
            if (window.localStorage) window.localStorage.setItem(SCHEDULE_HIDE_EMPTY_DAYS_KEY, enabled ? '1' : '0');
        } catch (error) { /* storage can be unavailable */ }
    }

    scheduleState.hideEmptyDays = readScheduleHideEmptyDays();

    function clampScheduleSliderValue(value, fallback = SCHEDULE_DEFAULT_DAY_WIDTH) {
        const parsed = Number(value);
        if (!Number.isFinite(parsed)) return fallback;
        return Math.max(SCHEDULE_MIN_DAY_WIDTH, Math.min(SCHEDULE_MAX_DAY_WIDTH, Math.round(parsed)));
    }

    function isScheduleWeekGridMode(mode = normalizedScheduleViewMode()) {
        return mode === 'verticalTimeline' || mode === 'timeline';
    }

    function readScheduleVerticalDayWidthUserAdjusted() {
        try {
            if (window.localStorage) {
                const stored = window.localStorage.getItem(SCHEDULE_VERTICAL_DAY_WIDTH_USER_KEY);
                if (stored === '1') return true;
                if (stored === '0') return false;
                return window.localStorage.getItem(SCHEDULE_DAY_WIDTH_USER_KEY) === '1';
            }
        } catch (error) { /* storage can be unavailable */ }
        return false;
    }

    function readScheduleHorizontalSliderUserAdjusted() {
        try {
            if (window.localStorage) return window.localStorage.getItem(SCHEDULE_HORIZONTAL_SLIDER_USER_KEY) === '1';
        } catch (error) { /* storage can be unavailable */ }
        return false;
    }

    function saveScheduleVerticalDayWidthUserAdjusted(adjusted) {
        scheduleState.verticalDayWidthUserAdjusted = adjusted === true;
        try {
            if (window.localStorage) window.localStorage.setItem(SCHEDULE_VERTICAL_DAY_WIDTH_USER_KEY, adjusted ? '1' : '0');
        } catch (error) { /* storage can be unavailable */ }
    }

    function saveScheduleHorizontalSliderUserAdjusted(adjusted) {
        scheduleState.horizontalSliderUserAdjusted = adjusted === true;
        try {
            if (window.localStorage) window.localStorage.setItem(SCHEDULE_HORIZONTAL_SLIDER_USER_KEY, adjusted ? '1' : '0');
        } catch (error) { /* storage can be unavailable */ }
    }

    function resetScheduleWeekGridUserSizing() {
        saveScheduleVerticalDayWidthUserAdjusted(false);
        saveScheduleHorizontalSliderUserAdjusted(false);
        const container = document.getElementById('visualDisplayArea');
        if (container) {
            container.classList.add('session-cal-auto-day-width');
            container.classList.remove('schedule-week-grid-manual-day-width');
            container.classList.remove('schedule-week-grid-manual-track-height');
            clearFortnightManualDayColumnSizing(container);
        }
    }

    function applyScheduleDaySizeAutoFit() {
        resetScheduleWeekGridUserSizing();
        const mode = normalizedScheduleViewMode();
        const container = document.getElementById('visualDisplayArea');
        if (isAdminHorizontalFortnightCompactMode(mode)) {
            scheduleState.adminHorizontalFortnightTrackStep = null;
            refreshScheduleActiveView();
            requestAnimationFrame(() => {
                applyScheduleWeekGridLayout(mode);
                syncScheduleWidthControlDisplay(undefined, mode);
            });
            closeScheduleDaySizePopover();
            return;
        }
        if (container?.classList.contains('schedule-week-grid-host')) {
            if (shouldUseAdminFortnightRangeLayout(mode) && mode === 'verticalTimeline') {
                refreshScheduleActiveView();
                requestAnimationFrame(() => applyScheduleWeekGridLayout(mode));
            } else {
                applyScheduleWeekGridLayout(mode);
            }
            const fitWidth = Number(String(container.style.getPropertyValue('--session-day-width') || '').replace('px', '').trim());
            if (Number.isFinite(fitWidth) && fitWidth > 0) {
                syncScheduleWidthControlDisplay(fitWidth, mode);
            } else {
                syncScheduleWidthControlDisplay(undefined, mode);
            }
        } else {
            refreshScheduleActiveView();
            syncScheduleWidthControlDisplay(undefined, mode);
        }
        closeScheduleDaySizePopover();
    }

    function readScheduleVerticalDayWidth() {
        try {
            if (window.localStorage) {
                const stored = Number(window.localStorage.getItem(SCHEDULE_VERTICAL_DAY_WIDTH_KEY));
                if (Number.isFinite(stored)) return clampScheduleSliderValue(stored);
                const legacy = Number(window.localStorage.getItem(SCHEDULE_DAY_WIDTH_STORAGE_KEY));
                if (Number.isFinite(legacy)) return clampScheduleSliderValue(legacy);
            }
        } catch (error) { /* storage can be unavailable */ }
        return SCHEDULE_DEFAULT_DAY_WIDTH;
    }

    function readScheduleHorizontalSliderWidth() {
        try {
            const stored = window.localStorage ? Number(window.localStorage.getItem(SCHEDULE_HORIZONTAL_SLIDER_KEY)) : NaN;
            if (Number.isFinite(stored)) return clampScheduleSliderValue(stored);
        } catch (error) { /* storage can be unavailable */ }
        return SCHEDULE_DEFAULT_DAY_WIDTH;
    }

    function readScheduleSliderValueForMode(mode = normalizedScheduleViewMode()) {
        return mode === 'timeline' ? readScheduleHorizontalSliderWidth() : readScheduleVerticalDayWidth();
    }

    function saveScheduleSliderValueForMode(mode, width) {
        const resolved = clampScheduleSliderValue(width);
        try {
            if (!window.localStorage) return resolved;
            if (mode === 'timeline') {
                window.localStorage.setItem(SCHEDULE_HORIZONTAL_SLIDER_KEY, String(resolved));
            } else if (mode === 'verticalTimeline') {
                window.localStorage.setItem(SCHEDULE_VERTICAL_DAY_WIDTH_KEY, String(resolved));
                window.localStorage.setItem(SCHEDULE_DAY_WIDTH_STORAGE_KEY, String(resolved));
            }
        } catch (error) { /* storage can be unavailable */ }
        return resolved;
    }

    scheduleState.verticalDayWidthUserAdjusted = readScheduleVerticalDayWidthUserAdjusted();
    scheduleState.horizontalSliderUserAdjusted = readScheduleHorizontalSliderUserAdjusted();
    if (scheduleState.verticalDayWidthUserAdjusted && isScheduleWeekGridMode(scheduleState.viewMode) && scheduleState.viewMode !== 'timeline') {
        applyScheduleDayWidth(readScheduleVerticalDayWidth(), { mode: 'verticalTimeline' });
    }
    if (scheduleState.horizontalSliderUserAdjusted && scheduleState.viewMode === 'timeline' && !isAdminHorizontalFortnightCompactMode('timeline')) {
        applyScheduleDayWidth(readScheduleHorizontalSliderWidth(), { mode: 'timeline' });
    }

    function saveScheduleDayWidth(width) {
        return saveScheduleSliderValueForMode(normalizedScheduleViewMode(), width);
    }

    function clearFortnightManualDayColumnSizing(container) {
        if (!container) return;
        const selectors = [
            '.session-cal-week-row-continuous .session-cal-day-header',
            '.session-cal-week-row-continuous .session-cal-day-cell',
            '.session-cal-week-row-continuous .session-cal-day-header-row',
            '.session-cal-week-row-continuous .session-cal-days-row'
        ];
        selectors.forEach((selector) => {
            container.querySelectorAll(selector).forEach((el) => {
                el.style.removeProperty('flex');
                el.style.removeProperty('min-width');
                el.style.removeProperty('width');
                el.style.removeProperty('max-width');
            });
        });
    }

    function syncFortnightManualDayColumnSizing(container, widthPx) {
        if (!container?.classList.contains('schedule-week-grid-continuous-range')) return;
        if (!container.classList.contains('schedule-week-grid-manual-day-width')) {
            clearFortnightManualDayColumnSizing(container);
            return;
        }
        const w = `${clampScheduleSliderValue(widthPx)}px`;
        container.querySelectorAll('.session-cal-week-row-continuous .session-cal-day-header, .session-cal-week-row-continuous .session-cal-day-cell').forEach((el) => {
            el.style.flex = `0 0 ${w}`;
            el.style.minWidth = w;
            el.style.width = w;
        });
        container.querySelectorAll('.session-cal-week-row-continuous .session-cal-day-header-row, .session-cal-week-row-continuous .session-cal-days-row').forEach((row) => {
            row.style.width = 'auto';
            row.style.minWidth = 'max-content';
        });
    }

    function isAdminHorizontalFortnightCompactMode(mode = normalizedScheduleViewMode()) {
        return resolveScheduleViewMode(mode) === 'timeline' && shouldUseAdminFortnightRangeLayout(mode);
    }

    function syncFortnightVerticalManualDayScroll(container, mode) {
        if (resolveScheduleViewMode(mode) !== 'verticalTimeline') return;
        if (!container?.classList.contains('schedule-week-grid-manual-day-width')) return;
        const scrollEl = container.querySelector('.session-cal-vertical-scroll');
        const stack = container.querySelector('.session-cal-week-stack');
        if (!scrollEl || !stack) return;
        scrollEl.style.overflowX = 'auto';
        scrollEl.style.overflowY = 'hidden';
        scrollEl.style.maxWidth = '100%';
        stack.style.width = 'max-content';
        stack.style.minWidth = '100%';
        container.querySelectorAll('.session-cal-week-row-continuous .session-cal-week-grid-vertical').forEach((grid) => {
            grid.style.overflowX = 'visible';
            grid.style.width = 'max-content';
            grid.style.minWidth = '100%';
        });
    }

    function tightenAdminHorizontalFortnightTrackStepIfNeeded(container) {
        if (!container?.classList.contains('schedule-horizontal-timeline-compact')) return;
        let step = Number(scheduleState.adminHorizontalFortnightTrackStep);
        if (!Number.isFinite(step) || step <= 0) step = 33;
        const rowHeight = getScheduleFortnightRowHeight('timeline');
        const shells = container.querySelectorAll('.session-cal-week-row-continuous .session-cal-timeline-hover-shell');
        if (!shells.length) return;

        const hasOverflow = () => {
            let overflow = false;
            shells.forEach((shell) => {
                if (shell.scrollHeight > shell.clientHeight + 2) overflow = true;
            });
            container.querySelectorAll('.session-cal-week-row-continuous.session-cal-week-row-timeline').forEach((row) => {
                if (row.scrollHeight > rowHeight + 2) overflow = true;
            });
            return overflow;
        };

        for (let attempt = 0; attempt < 10 && step >= 26; attempt += 1) {
            applyHorizontalTimelineTrackLayout(container, step);
            if (!hasOverflow()) {
                scheduleState.adminHorizontalFortnightTrackStep = step;
                container.style.setProperty('--session-timeline-track-step', `${step}px`);
                syncScheduleWidthControlDisplay(undefined, 'timeline');
                return;
            }
            step -= 1;
        }
    }

    function applyScheduleDayWidth(width, options = {}) {
        const userInitiated = options.userInitiated === true;
        const mode = resolveScheduleViewMode(options.mode || normalizedScheduleViewMode());
        const resolved = clampScheduleSliderValue(width);
        if (isAdminHorizontalFortnightCompactMode(mode)) {
            const container = document.getElementById('visualDisplayArea');
            if (userInitiated) {
                saveScheduleSliderValueForMode(mode, resolved);
                saveScheduleHorizontalSliderUserAdjusted(true);
                container?.classList.add('schedule-week-grid-manual-track-height');
            } else if (scheduleState.horizontalSliderUserAdjusted) {
                container?.classList.add('schedule-week-grid-manual-track-height');
            }
            if (userInitiated || scheduleState.horizontalSliderUserAdjusted) {
                const sliderWidth = userInitiated ? resolved : readScheduleHorizontalSliderWidth();
                const step = readScheduleTrackStepFromSlider(sliderWidth, 'timeline');
                scheduleState.adminHorizontalFortnightTrackStep = step;
                applyHorizontalTimelineTrackLayout(container, step);
                syncScheduleWidthControlDisplay(sliderWidth, mode);
                return resolved;
            }
            const fitted = Number(scheduleState.adminHorizontalFortnightTrackStep);
            const step = Number.isFinite(fitted) && fitted > 0 ? fitted : 33;
            applyHorizontalTimelineTrackLayout(container, step);
            syncScheduleWidthControlDisplay(undefined, mode);
            return resolved;
        }
        if (userInitiated) {
            saveScheduleSliderValueForMode(mode, resolved);
            if (mode === 'timeline') {
                saveScheduleHorizontalSliderUserAdjusted(true);
                const container = document.getElementById('visualDisplayArea');
                container?.classList.add('schedule-week-grid-manual-track-height');
            } else if (mode === 'verticalTimeline') {
                saveScheduleVerticalDayWidthUserAdjusted(true);
                const container = document.getElementById('visualDisplayArea');
                container?.classList.remove('session-cal-auto-day-width');
                container?.classList.add('schedule-week-grid-manual-day-width');
            }
        }
        if (mode === 'verticalTimeline') {
            document.querySelector('.schedule-shell')?.style.setProperty('--schedule-day-width', `${resolved}px`);
            const container = document.getElementById('visualDisplayArea');
            if (container) {
                container.style.setProperty('--session-day-width', `${resolved}px`);
                syncFortnightManualDayColumnSizing(container, resolved);
            }
        }
        if (mode === 'timeline') {
            const container = document.getElementById('visualDisplayArea');
            const step = readScheduleTrackStepFromSlider(resolved, 'timeline');
            applyHorizontalTimelineTrackLayout(container, step);
        }
        syncScheduleWidthControlDisplay(resolved, mode);
        return resolved;
    }

    function syncScheduleWidthControlDisplay(widthOverride, modeOverride) {
        const input = document.getElementById('scheduleDayWidth');
        const value = document.getElementById('scheduleDayWidthValue');
        if (!input || !value) return;
        const mode = resolveScheduleViewMode(modeOverride || normalizedScheduleViewMode());
        const container = document.getElementById('visualDisplayArea');
        if (isAdminHorizontalFortnightCompactMode(mode) && container) {
            if (scheduleState.horizontalSliderUserAdjusted) {
                const width = readScheduleHorizontalSliderWidth();
                input.value = String(width);
                value.textContent = `${readScheduleTrackStepFromSlider(width, 'timeline')}px`;
                return;
            }
            const fitted = Number(scheduleState.adminHorizontalFortnightTrackStep);
            const cssStep = Number(String(container.style.getPropertyValue('--session-timeline-track-step') || '').replace('px', '').trim());
            const step = Number.isFinite(fitted) && fitted > 0
                ? fitted
                : (Number.isFinite(cssStep) && cssStep > 0 ? cssStep : 33);
            value.textContent = `${step}px`;
            return;
        }
        let width = Number(widthOverride);
        if (!Number.isFinite(width)) {
            if (mode === 'timeline') {
                width = readScheduleHorizontalSliderWidth();
            } else if (mode === 'verticalTimeline') {
                const cssWidth = Number(String(container?.style.getPropertyValue('--session-day-width') || '').replace('px', '').trim());
                width = Number.isFinite(cssWidth) && cssWidth > 0
                    ? cssWidth
                    : (scheduleState.verticalDayWidthUserAdjusted ? readScheduleVerticalDayWidth() : SCHEDULE_DEFAULT_DAY_WIDTH);
            } else {
                width = readScheduleSliderValueForMode(mode);
            }
        }
        const resolved = clampScheduleSliderValue(width);
        input.value = String(resolved);
        if (mode === 'timeline') {
            value.textContent = `${readScheduleTrackStepFromSlider(resolved, 'timeline')}px`;
        } else {
            value.textContent = `${resolved}px`;
        }
    }

    function estimateScheduleWeekCountForRange() {
        if (!scheduleCalendarCore?.buildWeekBlocks) return 1;
        const range = getScheduleRange();
        if (!range.startDate || !range.endDate) return 1;
        const blocks = scheduleCalendarCore.buildWeekBlocks({
            startDate: range.startDate,
            endDate: range.endDate,
            preset: 'custom',
            anchorDate: range.startDate
        });
        return Math.max(1, blocks.length || 1);
    }

    function scheduleLayoutViewportHeight() {
        const vv = window.visualViewport;
        if (vv && Number.isFinite(vv.height) && vv.height > 0) return vv.height;
        return window.innerHeight;
    }

    function isScheduleNarrowViewport() {
        return window.matchMedia('(max-width: 767.98px)').matches;
    }

    const SCHEDULE_MOBILE_DAY_WIDTH = 62;
    const SCHEDULE_MOBILE_TIME_GUTTER_WIDTH = 44;

    function computeScheduleGridViewportHeight(container, weekCount = 1, layoutWeekRowsOverride, mode = normalizedScheduleViewMode()) {
        const el = container || document.getElementById('visualDisplayArea');
        if (!el) return SCHEDULE_GRID_MIN_HEIGHT;
        const top = el.getBoundingClientRect().top || 0;
        const metrics = resolveScheduleGridWeekMetrics(weekCount, mode);
        const weeks = Math.max(
            1,
            Number(layoutWeekRowsOverride ?? metrics.layoutWeekRows) || metrics.weekCount || 1
        );
        const viewportRemainder = Math.max(SCHEDULE_GRID_MIN_HEIGHT, scheduleLayoutViewportHeight() - top - 8);
        const singleWeekHeight = Math.min(viewportRemainder, SCHEDULE_GRID_SINGLE_WEEK_MAX);
        if (metrics.fortnight) {
            return Math.max(computeAdminFortnightGridHostHeight(weeks, mode), SCHEDULE_GRID_MIN_HEIGHT);
        }
        if (weeks <= 1) {
            return singleWeekHeight;
        }
        const stackedHeight = (weeks * SCHEDULE_GRID_PER_WEEK_HEIGHT) + 32;
        return Math.max(stackedHeight, singleWeekHeight);
    }

    function syncScheduleMonthViewLayout(container) {
        const calendarBody = document.querySelector('.schedule-calendar-card-body');
        if (calendarBody) {
            calendarBody.classList.add('is-month-view');
            calendarBody.classList.remove('schedule-calendar-card-body-multi-week');
            calendarBody.style.removeProperty('min-height');
        }
        if (!container) return;
        container.classList.remove('schedule-week-grid-host');
        container.classList.add('schedule-month-view-host');
        container.style.removeProperty('height');
        container.style.removeProperty('min-height');
    }

    function clearScheduleMonthViewLayout(container) {
        const calendarBody = document.querySelector('.schedule-calendar-card-body');
        calendarBody?.classList.remove('is-month-view');
        container?.classList.remove('schedule-month-view-host');
        container?.classList.remove('schedule-week-grid-duo-row');
        container?.classList.remove('schedule-week-grid-continuous-range');
        container?.classList.remove('schedule-week-grid-fortnight-stack');
    }

    function syncScheduleCalendarCardBody(weekCount, gridHeight, mode) {
        const body = document.querySelector('.schedule-calendar-card-body');
        if (!body) return;
        const weeks = Math.max(1, Number(weekCount) || 1);
        const minBody = Math.max(SCHEDULE_GRID_MIN_HEIGHT, Number(gridHeight) || 0) + 16;
        body.style.minHeight = `${minBody}px`;
        body.classList.toggle('schedule-calendar-card-body-multi-week', weeks > 1);
        const fortnightLayout = shouldUseAdminFortnightRangeLayout(mode);
        const fortnightStack = fortnightLayout && weeks > 1;
        body.classList.toggle('schedule-calendar-card-body-fortnight-stack', fortnightStack);
        body.classList.toggle('schedule-calendar-card-body-fortnight-fixed', fortnightLayout);
        if (fortnightLayout) {
            body.style.overflow = 'hidden';
            body.style.removeProperty('max-height');
        } else {
            body.style.removeProperty('max-height');
            body.style.removeProperty('overflow');
            body.classList.remove('schedule-calendar-card-body-fortnight-fixed');
        }
    }

    function applyScheduleWeekGridHostSize(container, weekCountOverride, mode) {
        const metrics = resolveScheduleGridWeekMetrics(weekCountOverride, mode);
        const height = computeScheduleGridViewportHeight(
            container,
            metrics.weekCount,
            metrics.layoutWeekRows,
            mode
        );
        const fortnightLayout = shouldUseAdminFortnightRangeLayout(mode);
        const fortnightRowHeight = getScheduleFortnightRowHeight(mode);
        container.style.removeProperty('flex');
        container.style.height = `${height}px`;
        container.style.minHeight = `${height}px`;
        if (fortnightLayout) {
            container.style.maxHeight = `${height}px`;
            container.style.setProperty('--schedule-fortnight-row-height', `${fortnightRowHeight}px`);
        } else {
            container.style.removeProperty('max-height');
            container.style.removeProperty('--schedule-fortnight-row-height');
        }
        syncScheduleCalendarCardBody(metrics.layoutWeekRows, height, mode);
        return height;
    }

    function computeScheduleWeekGridLayout(mode, container, options = {}) {
        const el = container || document.getElementById('visualDisplayArea');
        const isVertical = mode === 'verticalTimeline';
        const narrowViewport = isScheduleNarrowViewport();
        const autoFit = isVertical && !scheduleState.verticalDayWidthUserAdjusted;
        const scrollEl = el?.querySelector('.session-cal-vertical-scroll');
        const weekRows = scrollEl ? scrollEl.querySelectorAll('.session-cal-week-row') : [];
        const weekCount = options.weekCountOverride || weekRows.length || estimateScheduleWeekCountForRange();
        const metrics = resolveScheduleGridWeekMetrics(weekCount, mode);
        const gridHeight = applyScheduleWeekGridHostSize(el, weekCount, mode);
        const fortnightLayout = shouldUseAdminFortnightRangeLayout(mode);
        const dayCount = fortnightLayout
            ? SCHEDULE_FORTNIGHT_DAY_COUNT
            : Math.max(1, Number(el?.dataset?.sessionVisibleDayCount || options.dayCountOverride || 7));

        let dayWidth;
        if (fortnightLayout && isVertical && scheduleState.verticalDayWidthUserAdjusted) {
            dayWidth = readScheduleVerticalDayWidth();
        } else if (fortnightLayout && isVertical && autoFit) {
            const fitDays = readFortnightVisibleDayCount(el);
            dayWidth = computeAdminFortnightFitDayWidth(el, fitDays).dayWidth;
        } else if (autoFit && scheduleCalendarCore?.computeAutoDayWidth) {
            dayWidth = scheduleCalendarCore.computeAutoDayWidth(el, {
                gutterWidth: narrowViewport ? SCHEDULE_MOBILE_TIME_GUTTER_WIDTH : 64,
                dayCount,
                min: narrowViewport ? 40 : SCHEDULE_MIN_DAY_WIDTH,
                max: narrowViewport ? 480 : 280,
                padding: narrowViewport ? 6 : 24,
                fallback: narrowViewport ? SCHEDULE_MOBILE_DAY_WIDTH : 120
            });
        } else if (isVertical && narrowViewport) {
            dayWidth = SCHEDULE_MOBILE_DAY_WIDTH;
        } else {
            dayWidth = readScheduleVerticalDayWidth();
        }

        const overheadPerWeek = SCHEDULE_GRID_WEEK_OVERHEAD;
        const layoutWeekRowsForOverhead = metrics.layoutWeekRows || weekCount;
        const hourSlots = getScheduleMaxHourSlotsForLayout();
        const hourHeightMin = narrowViewport ? 22 : 34;
        let hourHeight;
        if (fortnightLayout) {
            const gridBodyHeight = Math.max(180, getScheduleFortnightRowHeight(mode) - overheadPerWeek);
            hourHeight = Math.max(hourHeightMin, Math.floor(gridBodyHeight / hourSlots));
        } else {
            const scrollHeight = scrollEl?.clientHeight || Math.max(320, gridHeight - 12);
            const availableForGrid = Math.max(220, scrollHeight - layoutWeekRowsForOverhead * overheadPerWeek);
            const hourHeightMax = narrowViewport ? 40 : 72;
            const layoutWeekRows = metrics.layoutWeekRows || weekCount;
            hourHeight = Math.max(hourHeightMin, Math.min(hourHeightMax, Math.floor(availableForGrid / (hourSlots * layoutWeekRows))));
        }
        let trackStep = Math.max(76, Math.min(132, Math.round(hourHeight * 2.35)));
        const horizontalFortnightCompact = fortnightLayout && mode === 'timeline';
        if (horizontalFortnightCompact) {
            const fitted = Number(scheduleState.adminHorizontalFortnightTrackStep);
            trackStep = Number.isFinite(fitted) && fitted > 0
                ? fitted
                : Math.max(28, Math.min(64, Math.floor((getScheduleFortnightRowHeight('timeline') - 92) / Math.max(1, readFortnightVisibleDayCount(el)))));
        } else if (mode === 'timeline' && scheduleState.horizontalSliderUserAdjusted && !horizontalFortnightCompact) {
            trackStep = readScheduleTrackStepFromSlider(undefined, 'timeline');
        }

        return { dayWidth, hourHeight, trackStep, autoFit, gridHeight, dayCount, weekCount, narrowViewport, fortnightLayout };
    }

    function applyScheduleWeekGridLayout(mode) {
        const container = document.getElementById('visualDisplayArea');
        if (!container || !container.classList.contains('schedule-week-grid-host')) return null;
        syncAdminFortnightRangeLayout(mode, container);
        const isVertical = mode === 'verticalTimeline';
        const narrowViewport = isScheduleNarrowViewport();
        container.classList.toggle('session-cal-auto-day-width', isVertical && !scheduleState.verticalDayWidthUserAdjusted);
        container.classList.toggle('schedule-week-grid-narrow', narrowViewport && isVertical);
        container.classList.toggle('schedule-cal-horizontal-mode', mode === 'timeline');
        container.classList.toggle('schedule-week-grid-manual-day-width', isVertical && scheduleState.verticalDayWidthUserAdjusted);
        const layout = computeScheduleWeekGridLayout(mode, container);
        const horizontalFortnightCompact = layout.fortnightLayout && mode === 'timeline';
        container.classList.toggle('schedule-horizontal-timeline-compact', horizontalFortnightCompact);
        container.classList.toggle(
            'schedule-week-grid-manual-track-height',
            mode === 'timeline' && scheduleState.horizontalSliderUserAdjusted
        );
        const appliedDayWidth = (layout.fortnightLayout && isVertical && scheduleState.verticalDayWidthUserAdjusted)
            ? readScheduleVerticalDayWidth()
            : layout.dayWidth;
        if (isVertical || !layout.fortnightLayout) {
            container.style.setProperty('--session-day-width', `${appliedDayWidth}px`);
        }
        if (layout.fortnightLayout && isVertical) {
            syncFortnightManualDayColumnSizing(container, appliedDayWidth);
        } else {
            clearFortnightManualDayColumnSizing(container);
        }
        container.style.setProperty('--session-hour-height', `${layout.hourHeight}px`);
        container.style.setProperty('--session-hour-slot-count', String(getScheduleMaxHourSlotsForLayout()));
        if (layout.fortnightLayout) {
            container.querySelectorAll('.session-cal-week-row-continuous').forEach((row) => {
                const rowHeight = getScheduleFortnightRowHeight(mode);
                row.style.flex = '0 0 auto';
                row.style.height = `${rowHeight}px`;
                row.style.minHeight = `${rowHeight}px`;
                row.style.maxHeight = `${rowHeight}px`;
                if (mode === 'timeline') {
                    row.style.display = 'flex';
                    row.style.flexDirection = 'column';
                    row.style.minHeight = '0';
                }
            });
        }
        container.style.setProperty('--session-timeline-track-step', `${layout.trackStep}px`);
        const meridiemGutter = isVertical && container.classList.contains('session-cal-meridiem-time-gutter');
        let timeGutterWidth = narrowViewport && isVertical ? SCHEDULE_MOBILE_TIME_GUTTER_WIDTH : 76;
        if (meridiemGutter) {
            timeGutterWidth = narrowViewport ? 68 : 76;
        }
        container.style.setProperty('--session-time-gutter-width', `${timeGutterWidth}px`);
        if (mode === 'timeline') {
            applyHorizontalTimelineTrackLayout(container, layout.trackStep);
        }
        if (horizontalFortnightCompact) {
            if (scheduleState.horizontalSliderUserAdjusted) {
                applyScheduleDayWidth(readScheduleHorizontalSliderWidth(), { mode: 'timeline' });
            } else {
                applyHorizontalTimelineTrackLayout(container, layout.trackStep);
                tightenAdminHorizontalFortnightTrackStepIfNeeded(container);
            }
        } else if (mode === 'timeline' && scheduleState.horizontalSliderUserAdjusted) {
            applyScheduleDayWidth(readScheduleHorizontalSliderWidth(), { mode: 'timeline' });
        } else if (isVertical && scheduleState.verticalDayWidthUserAdjusted && !narrowViewport) {
            applyScheduleDayWidth(readScheduleVerticalDayWidth(), { mode: 'verticalTimeline' });
        }
        if (isVertical && layout.fortnightLayout && scheduleState.verticalDayWidthUserAdjusted) {
            syncFortnightVerticalManualDayScroll(container, mode);
        }
        syncScheduleWidthControlDisplay(readScheduleSliderValueForMode(mode), mode);
        return layout;
    }

    function scheduleWeekGridLayoutAfterRender(mode) {
        const pending = scheduleState.pendingLoadTiming;
        const person = activeSchedulePerson();
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                if (person !== activeSchedulePerson()) return;
                applyScheduleWeekGridLayout(mode);
                syncScheduleAdminWeekRailVisibility();
                if (pending && scheduleState.pendingLoadTiming === pending) {
                    finalizeScheduleLoadTimingAfterRender(pending.personId);
                }
                if (!scheduleState.focusStagedSessionOnNextLayout || !activePersonHasDraftStagedSessions()) return;
                scheduleState.focusStagedSessionOnNextLayout = false;
                const date = scheduleState.pendingStagedScrollDate || getFirstDraftStagedSessionDate(person?.id);
                if (date) focusScheduleTimelineOnFirstStagedSession(date);
            });
        });
    }

    function formatScheduleLoadDuration(ms) {
        if (!Number.isFinite(ms) || ms < 0) return '';
        if (ms < 1000) return `${Math.round(ms)} ms`;
        return `${(ms / 1000).toFixed(1)} s`;
    }

    function completeScheduleLoadTiming(personId, meta = {}) {
        const pending = scheduleState.pendingLoadTiming;
        if (!pending || pending.personId !== personId) return false;
        const durationMs = Math.round(performance.now() - pending.startedAt);
        scheduleState.loadDurationMsByPersonId[personId] = durationMs;
        scheduleState.pendingLoadTiming = null;
        if (personId === scheduleState.activePersonId) {
            renderScheduleControls(normalizedScheduleViewMode());
        }
        return true;
    }

    function abandonSchedulePendingLoadTiming(reason = '') {
        const pending = scheduleState.pendingLoadTiming;
        if (!pending) return;
        scheduleState.pendingLoadTiming = null;
    }

    function finalizeScheduleLoadTimingAfterRender(personId) {
        completeScheduleLoadTiming(personId, { phase: 'render' });
    }

    function scheduleLoadTimingAfterPaint(personId) {
        const pending = scheduleState.pendingLoadTiming;
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                if (pending && scheduleState.pendingLoadTiming === pending) finalizeScheduleLoadTimingAfterRender(personId);
            });
        });
    }

    function buildScheduleLoadDurationChipHtml() {
        const person = activeSchedulePerson();
        if (!person) return '';
        const pending = scheduleState.pendingLoadTiming;
        if (pending?.personId === person.id) {
            const phaseLabel = scheduleState.loadingPersons.has(person.id) ? 'Loading…' : 'Rendering…';
            const title = 'Measuring time from schedule fetch to rendered calendar';
            return `<span class="schedule-load-duration-chip schedule-load-duration-chip--chip-row is-active" title="${escapeHtml(title)}" aria-live="polite"><i class="bi bi-stopwatch" aria-hidden="true"></i><span>${escapeHtml(phaseLabel)}</span></span>`;
        }
        if (!scheduleState.loadedPersonIds.has(person.id)) return '';
        const durationMs = scheduleState.loadDurationMsByPersonId[person.id];
        if (!Number.isFinite(durationMs)) return '';
        const label = `Loaded in ${formatScheduleLoadDuration(durationMs)}`;
        const title = 'Time from schedule fetch to rendered calendar';
        return `<span class="schedule-load-duration-chip schedule-load-duration-chip--chip-row" title="${escapeHtml(title)}" aria-label="${escapeHtml(label)}"><i class="bi bi-stopwatch" aria-hidden="true"></i><span>${escapeHtml(label)}</span></span>`;
    }

    function syncScheduleAdminWeekRailVisibility() {
        if (!canSelectAnyPerson) return;
        const rail = document.getElementById('scheduleAdminWeekRail');
        if (!rail) return;
        const scheduleContainer = document.getElementById('scheduleContainer');
        const container = document.getElementById('visualDisplayArea');
        const mode = normalizedScheduleViewMode();
        const weekGridMode = mode === 'verticalTimeline' || mode === 'timeline';
        const show = Boolean(
            scheduleContainer
            && !scheduleContainer.classList.contains('d-none')
            && container
            && container.classList.contains('schedule-week-grid-host')
            && weekGridMode
        );
        rail.classList.toggle('d-none', !show);
        if (show) {
            syncScheduleAdminWeekRailStickyTop();
            syncScheduleOnScreenManageRailButton();
        }
    }

    function scheduleAdminWeekRailUsesViewportFixedPosition() {
        const body = document.querySelector('.schedule-calendar-card-body');
        return Boolean(body?.classList.contains('schedule-calendar-card-body-fortnight-fixed'));
    }

    function syncScheduleAdminWeekRailStickyTop() {
        if (!canSelectAnyPerson) return;
        const rail = document.getElementById('scheduleAdminWeekRail');
        const railInner = document.querySelector('#scheduleAdminWeekRail .schedule-admin-week-rail-inner');
        if (!rail || !railInner || railInner.closest('.d-none')) return;
        const viewbarTopRaw = getComputedStyle(document.documentElement).getPropertyValue('--schedule-viewbar-sticky-top').trim();
        const viewbarTop = Number.parseFloat(viewbarTopRaw) || 110;
        const railHeight = railInner.offsetHeight || 140;
        const minTop = viewbarTop + 8;
        const viewportHeight = scheduleLayoutViewportHeight();
        const safeBottom = 8;
        const maxTop = Math.max(minTop, viewportHeight - railHeight - safeBottom);
        const centeredTop = (viewportHeight - railHeight) / 2;
        const stickyTop = Math.min(maxTop, Math.max(minTop, centeredTop));
        const useViewportFixed = scheduleAdminWeekRailUsesViewportFixedPosition();
        railInner.classList.toggle('is-rail-viewport-fixed', useViewportFixed);
        if (useViewportFixed) {
            const gridRect = document.getElementById('visualDisplayArea')?.getBoundingClientRect();
            const railRect = rail.getBoundingClientRect();
            let top = stickyTop;
            let clampMin = minTop;
            let clampMax = maxTop;
            if (gridRect) {
                clampMin = Math.max(minTop, gridRect.top + 8);
                clampMax = Math.min(maxTop, gridRect.bottom - railHeight - safeBottom);
            }
            if (clampMax < clampMin) {
                top = clampMin;
            } else {
                top = Math.min(clampMax, Math.max(clampMin, stickyTop));
            }
            railInner.style.position = 'fixed';
            railInner.style.zIndex = '20';
            railInner.style.left = `${Math.max(0, railRect.left).toFixed(2)}px`;
            railInner.style.top = `${top.toFixed(2)}px`;
            railInner.style.width = `${Math.max(0, railRect.width).toFixed(2)}px`;
        } else {
            railInner.style.removeProperty('position');
            railInner.style.removeProperty('zIndex');
            railInner.style.removeProperty('left');
            railInner.style.removeProperty('top');
            railInner.style.removeProperty('width');
            document.documentElement.style.setProperty('--schedule-admin-rail-sticky-top', `${stickyTop.toFixed(2)}px`);
        }
    }

    function bindScheduleAdminWeekRailPositionSync() {
        if (!canSelectAnyPerson || bindScheduleAdminWeekRailPositionSync.bound) return;
        bindScheduleAdminWeekRailPositionSync.bound = true;
        let railRaf = 0;
        const scheduleRailSync = () => {
            if (railRaf) return;
            railRaf = requestAnimationFrame(() => {
                railRaf = 0;
                syncScheduleAdminWeekRailStickyTop();
            });
        };
        window.addEventListener('scroll', scheduleRailSync, { passive: true, capture: true });
        window.addEventListener('resize', scheduleRailSync, { passive: true });
        const scheduleContainer = document.getElementById('scheduleContainer');
        scheduleContainer?.addEventListener('scroll', scheduleRailSync, { passive: true, capture: true });
        if (typeof ResizeObserver === 'function') {
            const grid = document.getElementById('visualDisplayArea');
            if (grid) {
                const observer = new ResizeObserver(scheduleRailSync);
                observer.observe(grid);
            }
        }
    }

    function bindScheduleAdminWeekRail() {
        if (!canSelectAnyPerson || bindScheduleAdminWeekRail.bound) return;
        bindScheduleAdminWeekRail.bound = true;
        const rail = document.getElementById('scheduleAdminWeekRail');
        if (!rail) return;
        // Enrollment action handlers (enroll-students wired via masterScheduleEnrollStudents.js).
        rail.addEventListener('click', (clickEvent) => {
            const actionEl = clickEvent.target.closest('[data-schedule-admin-action]');
            if (!actionEl) return;
            clickEvent.preventDefault();
            const action = String(actionEl.getAttribute('data-schedule-admin-action') || '').trim();
            if (action === 'toggle-on-screen-manage') {
                const enablingManage = !scheduleState.onScreenManageEnabled;
                scheduleState.onScreenManageEnabled = enablingManage;
                saveScheduleOnScreenManageEnabled(scheduleState.onScreenManageEnabled);
                syncScheduleOnScreenManageRailButton();
                const person = activeSchedulePerson();
                if (enablingManage && person) {
                    if (scheduleState.loadingPersons.has(person.id)) return;
                    const scheduleAlreadyLoaded = scheduleState.loadedPersonIds.has(person.id)
                        && Array.isArray(scheduleState.eventsByPersonId[person.id]);
                    if (scheduleAlreadyLoaded) {
                        void fetchSessionManagementFlagsForPerson(person, { showProgressModal: true });
                    } else {
                        void loadSchedulePerson(person, { showProgressModal: true });
                    }
                } else {
                    for (const id of scheduleReads.keys()) cancelScheduleReads(id, 'flags');
                    scheduleState.managementErrors.clear();
                    scheduleState.sessionManagementLoadedByPersonId.clear();
                    refreshScheduleActiveView();
                }
                return;
            }
            if (action === 'enroll-students' && typeof enrollStudentsRailHandler === 'function') {
                void enrollStudentsRailHandler();
            }
            if (action === 'manage-enrollment' && typeof manageEnrollmentRailHandler === 'function') {
                void manageEnrollmentRailHandler();
            }
            if (action === 'review-no-enrollment-sessions') {
                void openReviewClassScheduleModal({ filterNoEnrollmentOnly: true });
                return;
            }
            if (action === 'move-enrollments' && typeof moveSessionsRailHandler === 'function') {
                void moveSessionsRailHandler();
            }
            if (action === 'merge-sessions' && typeof mergeSessionsRailHandler === 'function') {
                void mergeSessionsRailHandler();
            }
            if (action === 'take-over-sessions' && typeof takeOverSessionsRailHandler === 'function') {
                void takeOverSessionsRailHandler();
            }
            if (action === 'add-co-teacher' && typeof addCoTeacherRailHandler === 'function') {
                void addCoTeacherRailHandler();
            }
            if (action === 'create-class-from-template' && typeof createClassFromTemplateRailHandler === 'function') {
                void createClassFromTemplateRailHandler();
            }
            if (action === 'list-teacher-classes' && typeof teacherClassesRailHandler === 'function') {
                void teacherClassesRailHandler();
            }
            if (action === 'claim-numbers' && typeof claimNumbersRailHandler === 'function') {
                void claimNumbersRailHandler();
            }
            if (action === 'person-schedule-note' && typeof personScheduleNoteRailHandler === 'function') {
                void personScheduleNoteRailHandler();
            }
            if (action === 'manage-activities' && typeof manageActivitiesRailHandler === 'function') {
                void manageActivitiesRailHandler();
            }
        });
        bindScheduleAdminWeekRailPositionSync();
    }

    function bindScheduleGridResizeObserver() {
        const container = document.getElementById('visualDisplayArea');
        if (!container || scheduleGridResizeObserver) return;
        scheduleGridResizeObserver = new ResizeObserver(() => {
            const mode = normalizedScheduleViewMode();
            if (mode === 'calendar') return;
            if (syncResponsiveAdminScheduleRange()) {
                refreshScheduleActiveView();
                return;
            }
            if (!container.classList.contains('schedule-week-grid-host')) return;
            applyScheduleWeekGridLayout(mode);
        });
        scheduleGridResizeObserver.observe(container);
        window.addEventListener('resize', () => {
            const mode = normalizedScheduleViewMode();
            if (mode === 'calendar') return;
            if (syncResponsiveAdminScheduleRange()) {
                refreshScheduleActiveView();
                return;
            }
            if (!container.classList.contains('schedule-week-grid-host')) return;
            const prevFortnight = container.classList.contains('schedule-week-grid-continuous-range');
            applyScheduleWeekGridLayout(mode);
            const nextFortnight = container.classList.contains('schedule-week-grid-continuous-range');
            if (prevFortnight !== nextFortnight) {
                refreshScheduleActiveView();
            }
        });
    }

    function scheduleHideEmptyDaysButtonHtml() {
        const filtering = scheduleShouldFilterEmptyDays();
        const active = filtering ? ' active' : '';
        const pressed = filtering ? 'true' : 'false';
        return `<button type="button" class="btn btn-sm btn-outline-secondary schedule-view-icon-btn schedule-hide-empty-btn${active}" data-schedule-hide-empty-days aria-label="Hide days without sessions" title="Hide days without sessions" aria-pressed="${pressed}"><i class="bi bi-calendar2-x" aria-hidden="true"></i></button>`;
    }

    function scheduleTimeRangePopoverHostHtml() {
        const preset = getScheduleTimelinePresetBounds();
        const startValue = timelineHourToTimeInputValue(preset.startHour);
        const endValue = timelineHourToTimeInputValue(preset.endHour);
        const label = formatScheduleTimelinePresetLabel(preset);
        return `
            <div class="schedule-time-range-popover-host">
                <button type="button" class="btn btn-sm btn-outline-secondary schedule-view-icon-btn" data-schedule-time-range-toggle aria-label="Adjust display hours" title="Adjust display hours" aria-expanded="false" aria-controls="scheduleTimeRangePopover">
                    <i class="bi bi-clock" aria-hidden="true"></i>
                </button>
                <div class="schedule-time-range-popover" id="scheduleTimeRangePopover" role="dialog" aria-label="Display hours">
                    <div class="schedule-day-size-popover-label">Display hours</div>
                    <div class="schedule-time-range-fields">
                        <label class="schedule-time-range-field">
                            <span class="schedule-time-range-field-label">Start</span>
                            <input type="time" class="form-control form-control-sm" id="scheduleTimelineStartInput" value="${escapeHtml(startValue)}" step="3600" aria-label="Display start time">
                        </label>
                        <label class="schedule-time-range-field">
                            <span class="schedule-time-range-field-label">End</span>
                            <input type="time" class="form-control form-control-sm" id="scheduleTimelineEndInput" value="${escapeHtml(endValue)}" step="3600" aria-label="Display end time">
                        </label>
                    </div>
                    <div class="schedule-time-range-summary">
                        <span class="badge text-bg-light border" id="scheduleTimelineRangeBadge">${escapeHtml(label)}</span>
                    </div>
                    <div class="schedule-time-range-actions">
                        <button type="button" class="btn btn-sm btn-primary" data-schedule-time-range-apply>Apply</button>
                        <button type="button" class="btn btn-sm btn-outline-secondary" data-schedule-time-range-reset>Default</button>
                    </div>
                </div>
            </div>
        `;
    }

    function closeScheduleTimeRangePopover() {
        const host = document.querySelector('.schedule-time-range-popover-host');
        if (!host) return;
        host.querySelector('.schedule-time-range-popover')?.classList.remove('is-open');
        const toggle = host.querySelector('[data-schedule-time-range-toggle]');
        toggle?.setAttribute('aria-expanded', 'false');
        toggle?.classList.remove('active');
    }

    function openScheduleTimeRangePopover() {
        scheduleAdminUi?.closePersonChipColorPopover?.();
        closeScheduleDaySizePopover();
        closeScheduleStagedPaddingPopover();
        closeScheduleActiveClassPopover();
        const host = document.querySelector('.schedule-time-range-popover-host');
        if (!host) return;
        const preset = getScheduleTimelinePresetBounds();
        const startInput = host.querySelector('#scheduleTimelineStartInput');
        const endInput = host.querySelector('#scheduleTimelineEndInput');
        const badge = host.querySelector('#scheduleTimelineRangeBadge');
        if (startInput) startInput.value = timelineHourToTimeInputValue(preset.startHour);
        if (endInput) endInput.value = timelineHourToTimeInputValue(preset.endHour);
        if (badge) badge.textContent = formatScheduleTimelinePresetLabel(preset);
        host.querySelector('.schedule-time-range-popover')?.classList.add('is-open');
        const toggle = host.querySelector('[data-schedule-time-range-toggle]');
        toggle?.setAttribute('aria-expanded', 'true');
        toggle?.classList.add('active');
    }

    function toggleScheduleTimeRangePopover() {
        const popover = document.querySelector('.schedule-time-range-popover.is-open');
        if (popover) closeScheduleTimeRangePopover();
        else openScheduleTimeRangePopover();
    }

    function syncScheduleTimeRangePopoverPreview() {
        const host = document.querySelector('.schedule-time-range-popover-host');
        if (!host) return;
        const startHour = parseTimelineTimeInputValue(host.querySelector('#scheduleTimelineStartInput')?.value);
        const endHour = parseTimelineTimeInputValue(host.querySelector('#scheduleTimelineEndInput')?.value);
        const badge = host.querySelector('#scheduleTimelineRangeBadge');
        if (!badge || startHour === null || endHour === null) return;
        badge.textContent = formatScheduleTimelinePresetLabel({
            timelineStartHour: startHour,
            timelineEndHour: endHour
        });
    }

    function applyScheduleTimeRangeFromPopover() {
        const host = document.querySelector('.schedule-time-range-popover-host');
        if (!host) return;
        const startHour = parseTimelineTimeInputValue(host.querySelector('#scheduleTimelineStartInput')?.value);
        const endHour = parseTimelineTimeInputValue(host.querySelector('#scheduleTimelineEndInput')?.value);
        if (startHour === null || endHour === null) {
            void uiAlert('Please choose a valid start and end time.', 'Display hours', { icon: 'info' });
            return;
        }
        if (endHour - startHour < 2) {
            void uiAlert('Display hours must span at least 2 hours.', 'Display hours', { icon: 'info' });
            return;
        }
        applyScheduleTimelinePreset(startHour, endHour);
        closeScheduleTimeRangePopover();
    }

    function resetScheduleTimeRangeToDefault() {
        applyScheduleTimelinePreset(SCHEDULE_DEFAULT_TIMELINE_START_HOUR, SCHEDULE_DEFAULT_TIMELINE_END_HOUR);
        closeScheduleTimeRangePopover();
    }

    function scheduleStagedPaddingPopoverHostHtml() {
        const padding = readStagedViewPaddingFromPrefs();
        const label = formatStagedViewPaddingLabel(padding);
        return `
            <div class="schedule-staged-padding-popover-host">
                <button type="button" class="btn btn-sm btn-outline-secondary schedule-view-icon-btn" data-schedule-staged-padding-toggle aria-label="Adjust staged session view padding" title="Adjust staged session view padding" aria-expanded="false" aria-controls="scheduleStagedPaddingPopover">
                    <i class="bi bi-calendar-range" aria-hidden="true"></i>
                </button>
                <div class="schedule-staged-padding-popover" id="scheduleStagedPaddingPopover" role="dialog" aria-label="Staged session view padding">
                    <div class="schedule-day-size-popover-label">Staged session padding</div>
                    <div class="schedule-staged-padding-fields">
                        <label class="schedule-staged-padding-field">
                            <span class="schedule-staged-padding-field-label">Weeks before</span>
                            <input type="number" class="form-control form-control-sm" id="scheduleStagedPaddingWeeksBeforeInput" value="${escapeHtml(String(padding.paddingWeeksBefore))}" min="0" max="${MAX_STAGED_VIEW_PADDING_WEEKS}" step="1" aria-label="Weeks before first staged session">
                        </label>
                        <label class="schedule-staged-padding-field">
                            <span class="schedule-staged-padding-field-label">Weeks after</span>
                            <input type="number" class="form-control form-control-sm" id="scheduleStagedPaddingWeeksAfterInput" value="${escapeHtml(String(padding.paddingWeeksAfter))}" min="0" max="${MAX_STAGED_VIEW_PADDING_WEEKS}" step="1" aria-label="Weeks after last staged session">
                        </label>
                    </div>
                    <div class="schedule-staged-padding-summary">
                        <span class="badge text-bg-light border" id="scheduleStagedPaddingBadge">${escapeHtml(label)}</span>
                    </div>
                    <div class="schedule-staged-padding-actions">
                        <button type="button" class="btn btn-sm btn-primary" data-schedule-staged-padding-apply>Apply</button>
                        <button type="button" class="btn btn-sm btn-outline-secondary" data-schedule-staged-padding-reset>Default</button>
                    </div>
                </div>
            </div>
        `;
    }

    function closeScheduleStagedPaddingPopover() {
        const host = document.querySelector('.schedule-staged-padding-popover-host');
        if (!host) return;
        host.querySelector('.schedule-staged-padding-popover')?.classList.remove('is-open');
        const toggle = host.querySelector('[data-schedule-staged-padding-toggle]');
        toggle?.setAttribute('aria-expanded', 'false');
        toggle?.classList.remove('active');
    }

    function openScheduleStagedPaddingPopover() {
        scheduleAdminUi?.closePersonChipColorPopover?.();
        closeScheduleDaySizePopover();
        closeScheduleTimeRangePopover();
        closeScheduleActiveClassPopover();
        const host = document.querySelector('.schedule-staged-padding-popover-host');
        if (!host) return;
        const padding = readStagedViewPaddingFromPrefs();
        const beforeInput = host.querySelector('#scheduleStagedPaddingWeeksBeforeInput');
        const afterInput = host.querySelector('#scheduleStagedPaddingWeeksAfterInput');
        const badge = host.querySelector('#scheduleStagedPaddingBadge');
        if (beforeInput) beforeInput.value = String(padding.paddingWeeksBefore);
        if (afterInput) afterInput.value = String(padding.paddingWeeksAfter);
        if (badge) badge.textContent = formatStagedViewPaddingLabel(padding);
        host.querySelector('.schedule-staged-padding-popover')?.classList.add('is-open');
        const toggle = host.querySelector('[data-schedule-staged-padding-toggle]');
        toggle?.setAttribute('aria-expanded', 'true');
        toggle?.classList.add('active');
    }

    function toggleScheduleStagedPaddingPopover() {
        const popover = document.querySelector('.schedule-staged-padding-popover.is-open');
        if (popover) closeScheduleStagedPaddingPopover();
        else openScheduleStagedPaddingPopover();
    }

    function readStagedViewPaddingFromPopoverInputs(host) {
        if (!host) return null;
        const beforeRaw = host.querySelector('#scheduleStagedPaddingWeeksBeforeInput')?.value;
        const afterRaw = host.querySelector('#scheduleStagedPaddingWeeksAfterInput')?.value;
        return {
            paddingWeeksBefore: clampStagedViewPaddingWeeks(
                beforeRaw,
                DEFAULT_STAGED_VIEW_PADDING_WEEKS_BEFORE
            ),
            paddingWeeksAfter: clampStagedViewPaddingWeeks(
                afterRaw,
                DEFAULT_STAGED_VIEW_PADDING_WEEKS_AFTER
            )
        };
    }

    function syncScheduleStagedPaddingPopoverPreview() {
        const host = document.querySelector('.schedule-staged-padding-popover-host');
        if (!host) return;
        const padding = readStagedViewPaddingFromPopoverInputs(host);
        if (!padding) return;
        const badge = host.querySelector('#scheduleStagedPaddingBadge');
        if (badge) badge.textContent = formatStagedViewPaddingLabel(padding);
    }

    async function applyScheduleStagedPaddingFromPopover() {
        const host = document.querySelector('.schedule-staged-padding-popover-host');
        const padding = readStagedViewPaddingFromPopoverInputs(host);
        if (!padding) return;
        const saved = await persistScheduleViewerPreferencesPartial({
            stagedViewPaddingWeeksBefore: padding.paddingWeeksBefore,
            stagedViewPaddingWeeksAfter: padding.paddingWeeksAfter
        });
        if (!saved) return;
        closeScheduleStagedPaddingPopover();
    }

    async function resetScheduleStagedPaddingToDefault() {
        const saved = await persistScheduleViewerPreferencesPartial({
            stagedViewPaddingWeeksBefore: DEFAULT_STAGED_VIEW_PADDING_WEEKS_BEFORE,
            stagedViewPaddingWeeksAfter: DEFAULT_STAGED_VIEW_PADDING_WEEKS_AFTER
        });
        if (!saved) return;
        closeScheduleStagedPaddingPopover();
    }

    function bindScheduleStagedPaddingPopoverDismiss() {
        if (bindScheduleStagedPaddingPopoverDismiss.bound) return;
        bindScheduleStagedPaddingPopoverDismiss.bound = true;
        document.addEventListener('click', (event) => {
            const host = document.querySelector('.schedule-staged-padding-popover-host');
            if (!host) return;
            const popover = host.querySelector('.schedule-staged-padding-popover');
            if (!popover?.classList.contains('is-open')) return;
            if (host.contains(event.target)) return;
            closeScheduleStagedPaddingPopover();
        });
        document.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            closeScheduleStagedPaddingPopover();
        });
        document.addEventListener('input', (event) => {
            if (!event.target?.closest?.('.schedule-staged-padding-popover-host')) return;
            syncScheduleStagedPaddingPopoverPreview();
        });
    }

    function bindScheduleTimeRangePopoverDismiss() {
        if (bindScheduleTimeRangePopoverDismiss.bound) return;
        bindScheduleTimeRangePopoverDismiss.bound = true;
        document.addEventListener('click', (event) => {
            const host = document.querySelector('.schedule-time-range-popover-host');
            if (!host) return;
            const popover = host.querySelector('.schedule-time-range-popover');
            if (!popover?.classList.contains('is-open')) return;
            if (host.contains(event.target)) return;
            closeScheduleTimeRangePopover();
        });
        document.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            closeScheduleTimeRangePopover();
        });
    }

    function scheduleWidthControlHtml() {
        const mode = normalizedScheduleViewMode();
        const width = readScheduleSliderValueForMode(mode);
        const ariaLabel = mode === 'timeline' ? 'Row height' : 'Day width';
        const autoFitLabel = mode === 'timeline' ? 'Auto row height' : 'Auto day width';
        return `
            <div class="schedule-width-control">
                <input type="range" class="form-range" id="scheduleDayWidth" min="${SCHEDULE_MIN_DAY_WIDTH}" max="${SCHEDULE_MAX_DAY_WIDTH}" step="10" value="${escapeHtml(width)}" aria-label="${escapeHtml(ariaLabel)}">
                <span class="badge text-bg-light border schedule-width-value" id="scheduleDayWidthValue">${escapeHtml(mode === 'timeline' ? `${readScheduleTrackStepFromSlider(width, 'timeline')}px` : `${width}px`)}</span>
            </div>
            <div class="schedule-day-size-actions">
                <button type="button" class="btn btn-sm btn-outline-primary" data-schedule-day-size-auto-fit>${escapeHtml(autoFitLabel)}</button>
            </div>
        `;
    }

    function scheduleDaySizePopoverHostHtml(mode) {
        const label = mode === 'timeline' ? 'Row height' : 'Day width';
        const title = mode === 'timeline' ? 'Adjust row height' : 'Adjust day width';
        return `
            <div class="schedule-day-size-popover-host">
                <button type="button" class="btn btn-sm btn-outline-secondary schedule-view-icon-btn${scheduleState.verticalDayWidthUserAdjusted || scheduleState.horizontalSliderUserAdjusted ? '' : ' active'}" data-schedule-day-size-toggle aria-label="${escapeHtml(title)}" title="${escapeHtml(title)}" aria-expanded="false" aria-controls="scheduleDaySizePopover">
                    <i class="bi bi-sliders" aria-hidden="true"></i>
                </button>
                <div class="schedule-day-size-popover" id="scheduleDaySizePopover" role="dialog" aria-label="${escapeHtml(label)}">
                    <div class="schedule-day-size-popover-label">${escapeHtml(label)}</div>
                    ${scheduleWidthControlHtml()}
                </div>
            </div>
        `;
    }

    function closeScheduleDaySizePopover() {
        const host = document.querySelector('.schedule-day-size-popover-host');
        if (!host) return;
        host.querySelector('.schedule-day-size-popover')?.classList.remove('is-open');
        const toggle = host.querySelector('[data-schedule-day-size-toggle]');
        toggle?.setAttribute('aria-expanded', 'false');
        toggle?.classList.remove('active');
    }

    function openScheduleDaySizePopover() {
        scheduleAdminUi?.closePersonChipColorPopover?.();
        closeScheduleTimeRangePopover();
        closeScheduleStagedPaddingPopover();
        const host = document.querySelector('.schedule-day-size-popover-host');
        if (!host) return;
        host.querySelector('.schedule-day-size-popover')?.classList.add('is-open');
        const toggle = host.querySelector('[data-schedule-day-size-toggle]');
        toggle?.setAttribute('aria-expanded', 'true');
        toggle?.classList.add('active');
        syncScheduleWidthControlDisplay();
    }

    function toggleScheduleDaySizePopover() {
        const popover = document.querySelector('.schedule-day-size-popover.is-open');
        if (popover) closeScheduleDaySizePopover();
        else openScheduleDaySizePopover();
    }

    function bindScheduleDaySizePopoverDismiss() {
        if (bindScheduleDaySizePopoverDismiss.bound) return;
        bindScheduleDaySizePopoverDismiss.bound = true;
        document.addEventListener('click', (event) => {
            const host = document.querySelector('.schedule-day-size-popover-host');
            if (!host) return;
            const popover = host.querySelector('.schedule-day-size-popover');
            if (!popover?.classList.contains('is-open')) return;
            if (host.contains(event.target)) return;
            closeScheduleDaySizePopover();
        });
        document.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            closeScheduleDaySizePopover();
        });
    }

    function scheduleGridToolbarControlsHtml() {
        return `${buildScheduleReviewStagedButtonHtml()}${buildScheduleSaveDraftsButtonHtml()}`;
    }

    function scheduleLegendItemsForMode(mode) {
        const info = [];
        const seen = new Set();
        const person = activeSchedulePerson();
        for (const event of person ? getScheduleEventsForPerson(person.id) : []) {
            const key = [event.eventType, event.status].join('/');
            if (seen.has(key)) continue;
            seen.add(key);
            const scan = global.ScheduleCompletionDisplay.resolveScheduleCompletionScan(event, sessionStatusMetaMap);
            info.push('<span class="schedule-legend-item badge" style="' + escapeHtml(scan.badgeStyle) + '">' + escapeHtml(scan.scanLabel) + '</span>');
        }
        if (mode === 'calendar') info.push('<span class="schedule-legend-item">Choose a date for its day view.</span>');
        info.push(
            '<span class="schedule-legend-item"><i class="bi bi-calendar-plus"></i> Make-up required</span>',
            '<span class="schedule-legend-item"><i class="bi bi-exclamation-triangle text-danger"></i> Conflict</span>',
            '<span class="schedule-legend-item"><i class="bi bi-stars text-danger"></i> Important report</span>'
        );
        return info;
    }

    function scheduleViewName(mode) {
        if (mode === 'calendar') return 'Month view';
        if (mode === 'timeline') return 'Horizontal day view';
        return 'Vertical day view';
    }

    function normalizedScheduleViewMode(mode = scheduleState.viewMode) {
        return resolveScheduleViewMode(mode);
    }

    function buildScheduleLoadStatusChipsHtml() {
        const person = activeSchedulePerson();
        if (!person) return '';
        const refreshChip = buildScheduleLoadedAtRefreshChipHtml();
        const durationChip = buildScheduleLoadDurationChipHtml();
        if (!refreshChip && !durationChip) return '';
        return `<div class="schedule-loaded-at-wrap">${refreshChip}${durationChip}</div>`;
    }

    function buildScheduleLoadedAtRefreshChipHtml() {
        const person = activeSchedulePerson();
        if (!person) return '';
        if (scheduleState.loadingPersons.has(person.id)) return '';
        if (!scheduleState.loadedPersonIds.has(person.id)) return '';
        if (scheduleState.errorByPersonId[person.id]) return '';
        const loadedAt = scheduleState.lastLoadedAtByPersonId[person.id];
        if (!loadedAt && !scheduleState.remoteUpdatePending) return '';
        const staleClass = (scheduleState.staleAfterHidden || scheduleState.remoteUpdatePending) ? ' is-stale' : '';
        const label = scheduleState.remoteUpdatePending
            ? 'New'
            : formatScheduleLastLoadedTimeHHMM(loadedAt);
        const title = scheduleState.remoteUpdatePending
            ? 'New schedule data is available. Click to refresh.'
            : `Last loaded at ${formatSchoolInstant(loadedAt)}. Click to refresh schedule data.`;
        const autoDetectOn = isScheduleAutoChangeDetectorEnabled();
        const toggleClass = autoDetectOn ? 'is-on' : 'is-off';
        const toggleLabel = autoDetectOn ? 'ON' : 'OFF';
        const toggleTitle = autoDetectOn
            ? 'Auto-detect schedule changes is on. Click to turn off.'
            : 'Auto-detect schedule changes is off. Click to turn on.';
        return `<div class="schedule-loaded-at-chip-shell"><button type="button" class="schedule-loaded-at-chip schedule-loaded-at-chip--time${staleClass}" data-schedule-refresh-loaded title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}"><span class="schedule-loaded-at-chip-time">${escapeHtml(label)}</span></button><button type="button" class="schedule-auto-detect-toggle ${toggleClass}" data-schedule-auto-detect-toggle aria-pressed="${autoDetectOn ? 'true' : 'false'}" title="${escapeHtml(toggleTitle)}" aria-label="${escapeHtml(toggleTitle)}">Auto ${escapeHtml(toggleLabel)}</button></div>`;
    }

    function markScheduleDataStaleAfterReturn() {
        const person = activeSchedulePerson();
        if (!person || !scheduleState.lastLoadedAtByPersonId[person.id]) return;
        if (scheduleState.staleAfterHidden) return;
        scheduleState.staleAfterHidden = true;
        refreshScheduleActiveView();
    }

    function renderScheduleControls(mode) {
        const legend = document.getElementById('legendContainer');
        const modalBody = document.getElementById('scheduleLegendModalBody');
        if (modalBody) modalBody.innerHTML = `<div class="schedule-legend-items">${scheduleLegendItemsForMode(mode).join('')}</div>`;
        if (!legend) return;
        let switchButtons = '';
        if (mode === 'calendar') {
            switchButtons = '<button type="button" class="btn btn-sm btn-outline-primary schedule-view-icon-btn" data-schedule-view-vertical aria-label="Switch to vertical day view" title="Switch to vertical day view"><i class="bi bi-columns-gap" aria-hidden="true"></i></button>';
        } else {
            switchButtons = [
                mode === 'verticalTimeline'
                    ? '<button type="button" class="btn btn-sm btn-outline-primary schedule-view-icon-btn" data-schedule-view-timeline aria-label="Switch to horizontal day view" title="Switch to horizontal day view"><i class="bi bi-layout-three-columns" aria-hidden="true"></i></button>'
                    : '<button type="button" class="btn btn-sm btn-outline-primary schedule-view-icon-btn" data-schedule-view-vertical aria-label="Switch to vertical day view" title="Switch to vertical day view"><i class="bi bi-columns-gap" aria-hidden="true"></i></button>',
                '<button type="button" class="btn btn-sm btn-outline-primary schedule-view-icon-btn" data-schedule-view-month aria-label="Switch to month view" title="Switch to month view"><i class="bi bi-calendar3" aria-hidden="true"></i></button>'
            ].join('');
        }
        const showWeekGridControls = mode === 'verticalTimeline' || mode === 'timeline';
        const daySizeControl = showWeekGridControls ? scheduleDaySizePopoverHostHtml(mode) : '';
        const timeRangeControl = showWeekGridControls ? scheduleTimeRangePopoverHostHtml() : '';
        const stagedPaddingControl = (canSelectAnyPerson && showWeekGridControls)
            ? scheduleStagedPaddingPopoverHostHtml()
            : '';
        const hideEmptyDaysButton = showWeekGridControls ? scheduleHideEmptyDaysButtonHtml() : '';
        const classCalendarReviewButton = showWeekGridControls ? buildScheduleReviewClassCalendarButtonHtml() : '';
        const row2RightControls = showWeekGridControls
            ? `<div class="schedule-viewbar-grid-controls">${scheduleGridToolbarControlsHtml()}</div>`
            : '';
        const loadStatusChips = buildScheduleLoadStatusChipsHtml();
        legend.innerHTML = `
            <div class="schedule-viewbar">
                <div class="schedule-viewbar-row">
                    <div class="schedule-viewbar-row-left schedule-viewbar-title-group">
                        <span class="schedule-view-name"><i class="bi bi-calendar-day me-1"></i>${escapeHtml(scheduleViewName(mode))}</span>
                        ${buildScheduleActiveClassChipHtml()}
                    </div>
                    <div class="schedule-viewbar-row-right schedule-viewbar-actions">
                    ${timeRangeControl}
                    ${stagedPaddingControl}
                    ${daySizeControl}
                    ${switchButtons}
                        ${hideEmptyDaysButton}
                        ${classCalendarReviewButton}
                        <button type="button" class="btn btn-sm btn-outline-secondary schedule-view-icon-btn" data-schedule-open-legend aria-label="Legend" title="Legend"><i class="bi bi-info-circle" aria-hidden="true"></i></button>
                    </div>
                </div>
                <div class="schedule-viewbar-row">
                    <div class="schedule-viewbar-row-left schedule-viewbar-chips">
                        <div class="schedule-viewbar-chips-primary">
                            ${buildScheduleSelectionChipHtml()}
                            <div id="lbl_totalHours" class="schedule-toolbar-hours">${renderCategoryHourTotals([])}</div>
                        </div>
                        ${loadStatusChips}
                    </div>
                    <div class="schedule-viewbar-row-right is-controls-row">
                        ${row2RightControls}
                    </div>
                </div>
            </div>
        `;
        syncScheduleWidthControlDisplay();
        updateScheduleSelectionControls();
        const summaryPerson = activeSchedulePerson();
        if (summaryPerson && scheduleState.loadedPersonIds.has(summaryPerson.id) && !scheduleState.errorByPersonId[summaryPerson.id]) {
            refreshScheduleSummary(getScheduleEventsForPerson(summaryPerson.id));
        }
    }

    function groupEventsByDate(events) {
        if (scheduleCalendarCore) {
            const grouped = scheduleCalendarCore.groupEventsByDate(events);
            Object.keys(grouped).forEach((date) => {
                grouped[date].sort((a, b) => {
                    const aStart = timeToMinutes(a?.start);
                    const bStart = timeToMinutes(b?.start);
                    if (aStart !== bStart) return aStart - bStart;
                    return getEventTitle(a).localeCompare(getEventTitle(b));
                });
            });
            return grouped;
        }
        const grouped = {};
        (Array.isArray(events) ? events : []).forEach((ev) => {
            if (!ev?.date) return;
            if (!grouped[ev.date]) grouped[ev.date] = [];
            grouped[ev.date].push(ev);
        });
        Object.keys(grouped).forEach((date) => {
            grouped[date].sort((a, b) => {
                const aStart = timeToMinutes(a?.start);
                const bStart = timeToMinutes(b?.start);
                if (aStart !== bStart) return aStart - bStart;
                return getEventTitle(a).localeCompare(getEventTitle(b));
            });
        });
        return grouped;
    }

    function formatSchoolInstant(value) {
        if (window.AppOrgDateTime && typeof window.AppOrgDateTime.formatSchoolInstant === 'function') {
            return window.AppOrgDateTime.formatSchoolInstant(value);
        }
        const dateObj = value instanceof Date ? value : new Date(value);
        if (Number.isNaN(dateObj.getTime())) return String(value || '');
        return dateObj.toLocaleString();
    }

    function formatScheduleLastLoadedTimeHHMM(value) {
        const dateObj = value instanceof Date ? value : new Date(value);
        if (Number.isNaN(dateObj.getTime())) return '--:--';
        if (window.AppOrgDateTime && typeof window.AppOrgDateTime.formatSchoolTime === 'function') {
            return window.AppOrgDateTime.formatSchoolTime(value);
        }
        return dateObj.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
    }

    function schPrintFormatDateShort(ymd) {
        const raw = String(ymd || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw || '—';
        const d = new Date(`${raw}T00:00:00`);
        if (Number.isNaN(d.getTime())) return raw;
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }

    function schPrintFormatWeekday(ymd) {
        const raw = String(ymd || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
        const d = new Date(`${raw}T00:00:00`);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleDateString('en-US', { weekday: 'short' });
    }

    function schPrintFormatRangeLabel(startDate, endDate) {
        const start = String(startDate || '').trim();
        const end = String(endDate || '').trim();
        if (!start && !end) return 'All dates';
        if (start && end) return `${schPrintFormatDateShort(start)} – ${schPrintFormatDateShort(end)}`;
        if (start) return `From ${schPrintFormatDateShort(start)}`;
        return `Through ${schPrintFormatDateShort(end)}`;
    }

    function setSchedulePrintEnabled(enabled) {
        const printBtn = document.getElementById('btn_printSchedule');
        if (!printBtn) return;
        printBtn.disabled = !enabled;
        printBtn.title = enabled ? 'Print the loaded schedule' : 'Load a schedule first';
    }

    function collectSchedulePrintData() {
        const person = activeSchedulePerson();
        if (!person || !scheduleState.loadedPersonIds.has(person.id) || scheduleState.errorByPersonId[person.id]) {
            return null;
        }
        const events = getScheduleEventsForPerson(person.id);
        events.sort((a, b) => {
            const dateCmp = String(a?.date || '').localeCompare(String(b?.date || ''));
            if (dateCmp !== 0) return dateCmp;
            const aStart = timeToMinutes(a?.start);
            const bStart = timeToMinutes(b?.start);
            if (aStart !== bStart) return aStart - bStart;
            return getEventTitle(a).localeCompare(getEventTitle(b));
        });
        const statusMeta = scheduleState.statusMetaByPersonId[person.id] || [];
        const statusMap = new Map(
            statusMeta
                .map((row) => [normalizeSessionStatus(row?.code), row])
                .filter(([code]) => Boolean(code))
        );
        const range = getScheduleRange();
        const role = String(person.selectedRole || selectedScheduleRole() || '').trim();
        return {
            personName: String(person.name || person.id || 'Schedule').trim() || 'Schedule',
            role,
            viewMode: normalizedScheduleViewMode(),
            startDate: range.startDate,
            endDate: range.endDate,
            events,
            statusMap
        };
    }

    function schPrintBuildSummary(events) {
        const list = Array.isArray(events) ? events : [];
        let totalHours = 0;
        const categoryTotals = new Map();
        list.forEach((event) => {
            if (event?.countsTowardHours === false) return;
            const duration = Number(event?.duration || 0);
            if (!Number.isFinite(duration) || duration <= 0) return;
            totalHours += duration;
            getEventCategoryLabels(event).forEach((label) => {
                categoryTotals.set(label, (categoryTotals.get(label) || 0) + duration);
            });
        });
        const statParts = [
            `<span class="stat"><b>${list.length}</b> items</span>`,
            `<span class="stat">Total <b>${totalHours.toFixed(2)}</b> h</span>`
        ];
        Array.from(categoryTotals.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .forEach(([label, hours]) => {
                statParts.push(`<span class="stat">${escapeHtml(label)} <b>${hours.toFixed(2)}</b> h</span>`);
            });
        return statParts;
    }

    function schPrintBuildLegend() {
        return 'Columns: # · Date · Time · Session · Role · Status · Hours · Student · Room · Notes';
    }

    function buildSchedulePrintDocument(data, meta = {}) {
        const payload = data && typeof data === 'object' ? data : {};
        const events = Array.isArray(payload.events) ? payload.events : [];
        const statusMap = payload.statusMap instanceof Map ? payload.statusMap : new Map();
        const personName = String(payload.personName || meta.personName || 'Schedule').trim() || 'Schedule';
        const roleLabel = String(payload.role || meta.role || '').trim();
        const viewModeLabel = scheduleViewName(payload.viewMode || meta.viewMode || 'verticalTimeline');
        const orgName = String(meta.orgName || '').trim();
        const rangeLabel = schPrintFormatRangeLabel(meta.startDate || payload.startDate, meta.endDate || payload.endDate);
        const printedAt = meta.printedAt instanceof Date ? meta.printedAt : new Date();
        const printedAtLabel = formatSchoolInstant(printedAt);
        const fallbackSettings = {
            includeOrg: true,
            orgName,
            includeHeaderNote: false,
            headerNote: '',
            orientation: 'landscape',
            density: 'compact',
            requestedByLabel: '',
            logoUrl: ''
        };
        const settings = window.AppPrintManager?.normalizeSettings
            ? window.AppPrintManager.normalizeSettings({ ...fallbackSettings, ...(meta.printSettings || {}) })
            : fallbackSettings;
        const displayOrgName = settings.includeOrg ? String(settings.orgName || orgName || '').trim() : '';
        const logoUrl = String(settings.logoUrl || '').trim();
        const logoHtml = logoUrl
            ? `<img class="print-logo" src="${escapeHtml(logoUrl)}" alt="Organization logo" onerror="this.style.display='none'">`
            : '';
        const pageCss = window.PrintDocumentBuilder?.buildPageCss
            ? window.PrintDocumentBuilder.buildPageCss(settings.orientation)
            : `@page { margin: 10mm; size: ${settings.orientation === 'portrait' ? 'portrait' : 'landscape'}; }`;
        const previewControlsHtml = window.AppPrintManager?.buildPreviewControlsHtml
            ? window.AppPrintManager.buildPreviewControlsHtml(settings)
            : '<div class="screen-actions no-print"><button type="button" onclick="window.print()">Print</button><button type="button" onclick="window.close()">Close</button></div>';
        const printNoteHtml = window.AppPrintManager?.buildPrintNoteHtml
            ? window.AppPrintManager.buildPrintNoteHtml(settings)
            : '';
        const orientationScript = window.PrintDocumentBuilder?.buildPreviewOrientationScript
            ? window.PrintDocumentBuilder.buildPreviewOrientationScript({ orientation: settings.orientation, sourcePath: location.pathname, mode: 'master-schedule' })
            : '';

        const bodyRows = events.map((event, index) => {
            const scan = window.ScheduleCompletionDisplay
                ? window.ScheduleCompletionDisplay.resolveScheduleCompletionScan(event, statusMap)
                : null;
            const statusLabel = scan?.scanLabel || formatStatusLabel(event?.status);
            const soloName = normalizeScheduleTooltipValue(event?.soloStudentName || event?.singleStudentName);
            const student = soloName && !isScheduleOpaqueLabel(soloName, event?.soloStudentId, event?.soloStudentPersonId)
                ? soloName
                : '';
            const room = normalizeScheduleTooltipValue(event?.room || event?.roomName || event?.location);
            const role = isLeaveEvent(event)
                ? 'Approved Leave'
                : String(event?.roleLabel || event?.role || event?.roles?.[0] || '').trim();
            const duration = Number.isFinite(Number(event?.duration)) ? `${Number(event.duration).toFixed(2)} h` : '';
            const caseSummary = event?.caseSummary?.hasCases
                ? String(event.caseSummary.badgeLabel || `${event.caseSummary.totalCount || 0} case(s)`)
                : '';
            const conflict = event?.hasOverlap ? 'Overlap' : '';
            const notes = [caseSummary, conflict].filter(Boolean).join(' · ');
            const shortDate = schPrintFormatDateShort(event?.date);
            const weekday = schPrintFormatWeekday(event?.date);
            return `
                <tr>
                    <td class="num-col">${index + 1}</td>
                    <td class="date-col"><div class="day-date">${escapeHtml(shortDate)}</div>${weekday ? `<div class="day-wd">${escapeHtml(weekday)}</div>` : ''}</td>
                    <td class="time-col">${escapeHtml(formatScheduleClockRange(event?.start, event?.end))}</td>
                    <td class="session-col">${escapeHtml(getEventTitle(event))}</td>
                    <td class="role-col">${escapeHtml(role || '—')}</td>
                    <td class="status-col" style="${escapeHtml(scan?.badgeStyle || '')};print-color-adjust:exact">${escapeHtml(statusLabel || '—')}</td>
                    <td class="dur-col">${escapeHtml(duration || '—')}</td>
                    <td class="student-col">${escapeHtml(student || '—')}</td>
                    <td class="room-col">${escapeHtml(room || '—')}</td>
                    <td class="notes-col">${escapeHtml(notes || '—')}</td>
                </tr>
            `;
        }).join('');

        const emptyRow = `<tr><td colspan="10" class="empty-msg">No schedule items found in this date range.</td></tr>`;
        const printStatParts = schPrintBuildSummary(events);
        const printLegend = schPrintBuildLegend();

        return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(`Master Schedule — ${personName}`)}</title>
  <style id="print-page-orientation-css">${pageCss}</style>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "Segoe UI", Arial, sans-serif;
      font-size: 10px;
      color: #111;
      line-height: 1.25;
    }
    body.print-density-normal { font-size: 11px; line-height: 1.35; }
    .sheet { padding: 0; }
    .identity-block { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; margin-bottom: 8px; }
    .identity-copy { min-width: 0; flex: 1 1 auto; }
    .print-logo { display: block; flex: 0 0 auto; width: auto; height: 58px; max-width: 180px; object-fit: contain; object-position: right top; }
    .doc-header { margin-bottom: 8px; }
    .doc-header h1 {
      margin: 0 0 2px 0;
      font-size: 16px;
      font-weight: 700;
    }
    .org-name {
      font-size: 13px;
      font-weight: 700;
      margin: 0 0 4px 0;
    }
    .print-note {
      margin: 0 0 8px;
      border: 1px solid #cfd7e3;
      background: #f4f7fb;
      padding: 6px 8px;
      color: #333;
      white-space: pre-wrap;
    }
    .meta-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 18px;
      color: #333;
      margin-bottom: 6px;
    }
    .meta-row span strong { font-weight: 600; }
    .summary {
      display: flex;
      flex-wrap: wrap;
      gap: 6px 14px;
      border: 1px solid #ccc;
      background: #f8f9fa;
      padding: 6px 8px;
      margin-bottom: 8px;
      border-radius: 2px;
    }
    .summary .stat { white-space: nowrap; }
    .summary .stat b { font-weight: 700; }
    .legend {
      margin: 0 0 8px 0;
      color: #444;
      font-size: 9.5px;
    }
    table.matrix {
      width: 100%;
      border-collapse: collapse;
      table-layout: auto;
    }
    table.matrix th,
    table.matrix td {
      border: 1px solid #bbb;
      padding: 3px 4px;
      vertical-align: middle;
    }
    table.matrix thead th {
      background: #eef1f4;
      font-weight: 700;
      text-align: center;
    }
    table.matrix thead { display: table-header-group; }
    table.matrix tbody tr { page-break-inside: avoid; }
    .num-col { width: 28px; text-align: center; color: #555; }
    .date-col { text-align: center; min-width: 52px; white-space: nowrap; }
    .day-date { font-size: 9.5px; }
    .day-wd { font-size: 8px; color: #666; font-weight: 500; }
    .time-col { text-align: center; min-width: 72px; white-space: nowrap; }
    .session-col { text-align: left; min-width: 110px; font-weight: 600; }
    .role-col, .status-col, .student-col, .room-col, .notes-col { text-align: left; }
    .dur-col { text-align: center; min-width: 44px; white-space: nowrap; font-weight: 600; }
    .empty-msg { text-align: center; color: #666; padding: 16px !important; }
    .doc-footer {
      margin-top: 10px;
      padding-top: 4px;
      border-top: 1px solid #ddd;
      color: #666;
      font-size: 9px;
      display: flex;
      justify-content: space-between;
      gap: 12px;
    }
    @media print {
      body { margin: 0; }
      .no-print { display: none !important; }
      a { color: inherit; text-decoration: none; }
    }
    @media screen {
      body { background: #e9ecef; padding: 16px; }
      .sheet {
        background: #fff;
        padding: 14px 16px;
        box-shadow: 0 1px 6px rgba(0,0,0,0.12);
        max-width: 100%;
      }
      .screen-actions {
        margin-bottom: 10px;
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      .screen-actions-label { color: #333; font-weight: 600; }
      .screen-actions button {
        font: inherit;
        padding: 6px 12px;
        cursor: pointer;
        border: 1px solid #adb5bd;
        background: #fff;
        border-radius: 4px;
      }
      .screen-actions button.is-active { background: #174ea6; border-color: #174ea6; color: #fff; }
      .screen-actions-hint { margin: -4px 0 10px; color: #555; font-size: 11px; }
    }
  </style>
</head>
<body class="print-density-${settings.density}" data-print-orientation="${settings.orientation}">
  ${previewControlsHtml}
  <div class="sheet">
    <div class="identity-block">
      <div class="identity-copy">
        <header class="doc-header">
          ${displayOrgName ? `<div class="org-name">${escapeHtml(displayOrgName)}</div>` : ''}
          <h1>Master Schedule</h1>
          <div class="meta-row">
            <span><strong>Person:</strong> ${escapeHtml(personName)}</span>
            ${roleLabel ? `<span><strong>Role:</strong> ${escapeHtml(roleLabel)}</span>` : ''}
            <span><strong>Range:</strong> ${escapeHtml(rangeLabel)}</span>
            <span><strong>View:</strong> ${escapeHtml(viewModeLabel)}</span>
            <span><strong>Printed:</strong> ${escapeHtml(printedAtLabel)}</span>
            ${settings.requestedByLabel ? `<span><strong>Requested by:</strong> ${escapeHtml(settings.requestedByLabel)}</span>` : ''}
          </div>
        </header>
      </div>
      ${logoHtml}
    </div>
    ${printNoteHtml}

    <div class="summary">
      ${printStatParts.join('\n      ')}
    </div>
    <div class="legend">${escapeHtml(printLegend)}</div>

    <table class="matrix">
      <thead>
        <tr>
          <th class="num-col">#</th>
          <th class="date-col">Date</th>
          <th class="time-col">Time</th>
          <th class="session-col">Session</th>
          <th class="role-col">Role</th>
          <th class="status-col">Status</th>
          <th class="dur-col">Hours</th>
          <th class="student-col">Student</th>
          <th class="room-col">Room</th>
          <th class="notes-col">Notes</th>
        </tr>
      </thead>
      <tbody>
        ${bodyRows || emptyRow}
      </tbody>
    </table>

    <footer class="doc-footer">
      <span>Generated from Master Schedule Viewer</span>
      <span>${escapeHtml(personName)} · ${escapeHtml(rangeLabel)}</span>
    </footer>
  </div>
  ${orientationScript}
</body>
</html>`;
    }

    function openSchedulePrint() {
        const printData = collectSchedulePrintData();
        if (!printData) {
            uiAlert('Load a schedule for the active person first.', 'Nothing to print', { icon: 'info' });
            return;
        }

        const orgName = String(document.getElementById('activeOrgNameRef')?.getAttribute('data-name') || '').trim();
        const defaults = { orgName, orientation: 'landscape', density: 'compact' };
        const openPreview = (settings = defaults) => {
            const html = buildSchedulePrintDocument(printData, {
                orgName,
                startDate: printData.startDate,
                endDate: printData.endDate,
                personName: printData.personName,
                role: printData.role,
                viewMode: printData.viewMode,
                printedAt: new Date(),
                printSettings: settings
            });
            const printWindow = window.AppPrintManager?.openHtmlPreview
                ? window.AppPrintManager.openHtmlPreview({
                    title: 'Master Schedule',
                    html,
                    settings,
                    sourcePath: location.pathname,
                    view: 'master-schedule'
                })
                : null;
            if (!printWindow) {
                uiAlert('Allow pop-ups for this site to open the print page.', 'Popup blocked', { icon: 'warning' });
            }
        };

        if (window.AppPrintManager?.openSettings) {
            window.AppPrintManager.openSettings({
                mode: 'master-schedule',
                defaults,
                onConfirm: openPreview
            });
        } else {
            openPreview(defaults);
        }
    }

    function refreshScheduleSummary(events) {
        const lblHours = document.getElementById('lbl_totalHours');
        if (lblHours) lblHours.innerHTML = renderCategoryHourTotals(events || []);
    }

    const agenda = document.getElementById('scheduleAgenda');
    const mobileScreen = global.matchMedia?.('(max-width: 767px)');
    let preferAgenda = true;

    function syncReadingMode() {
        if (!agenda) return;
        const person = activeSchedulePerson();
        const ready = person && scheduleState.loadedPersonIds.has(person.id)
            && !scheduleState.loadingPersons.has(person.id) && !scheduleState.errorByPersonId[person.id];
        const visible = Boolean(mobileScreen?.matches && preferAgenda && ready && !isScheduleOnScreenManageEnabled());
        agenda.hidden = !visible;
        agenda.replaceChildren();
        document.querySelectorAll('[data-reading-mode]').forEach(button => {
            button.setAttribute('aria-pressed', String((button.dataset.readingMode === 'agenda') === visible));
        });
        if (!visible) return;
        const statusMap = new Map((scheduleState.statusMetaByPersonId[person.id] || []).map(row => [normalizeSessionStatus(row.code), row]));
        const { startDate, endDate } = getScheduleRange();
        const events = getScheduleEventsForPerson(person.id).filter(event =>
            event.date >= startDate && event.date <= endDate && isScheduleEventInActiveClassFocus(event));
        const grouped = groupEventsByDate(events);
        const fragment = document.createDocumentFragment();
        for (const date of Object.keys(grouped).sort()) {
            const title = document.createElement('h3');
            title.textContent = new Date(date + 'T12:00:00').toLocaleDateString('en-US', {
                weekday: 'long', month: 'short', day: 'numeric'
            });
            fragment.append(title);
            for (const event of grouped[date]) {
                const scan = global.ScheduleCompletionDisplay.resolveScheduleCompletionScan(event, statusMap);
                const item = document.createElement('button');
                item.type = 'button';
                item.style.cssText = scan.rowStyle;
                item.setAttribute('aria-haspopup', 'dialog');
                const name = document.createElement('strong');
                name.textContent = event.className || getEventTitle(event);
                const time = document.createElement('span');
                time.textContent = formatScheduleClockRange(event.start, event.end);
                const details = document.createElement('small');
                details.textContent = [scan.scanLabel, event.roomName, event.hasOverlap && 'Conflict',
                    event.isDraft && 'Draft', global.ScheduleCompletionDisplay.isMakeupRequiredDisplayEvent(event) && 'Make-up required']
                    .filter(Boolean).join(' / ');
                item.append(name, time, details);
                item.addEventListener('click', () => {
                    scheduleAdminUi?.anchorSession?.(date);
                    document.getElementById('scheduleSessionContextInfoModal')?.addEventListener('hidden.bs.modal',
                        () => item.focus(), { once: true });
                    openScheduleSessionContextInfoModal(event);
                });
                fragment.append(item);
            }
        }
        if (!events.length) fragment.append('No sessions in this range.');
        agenda.append(fragment);
    }
    document.querySelectorAll('[data-reading-mode]').forEach(button => {
        button.addEventListener('click', () => {
            preferAgenda = button.dataset.readingMode === 'agenda';
            syncReadingMode();
            if (!preferAgenda) refreshScheduleActiveView();
        });
    });
    mobileScreen?.addEventListener?.('change', () => {
        syncReadingMode();
        if (!mobileScreen.matches) refreshScheduleActiveView();
    });

    function refreshScheduleActiveView() {
        syncReadingMode();
        if (syncResponsiveAdminScheduleRange()) {
            /* range changed — continue refresh with updated inputs */
        }
        renderSchedulePersonTabs();
        const person = activeSchedulePerson();
        updateRoleOptionsForActivePerson();
        const empty = document.getElementById('scheduleChoosePerson');
        if (empty) empty.hidden = Boolean(person);
        const container = document.getElementById('visualDisplayArea');
        if (!container) return;
        document.getElementById('scheduleRulesWarning')?.remove();
        if (person && scheduleState.managementErrors.has(person.id)) {
            const warning = document.createElement('div');
            warning.id = 'scheduleRulesWarning';
            warning.className = 'alert alert-warning py-2';
            warning.setAttribute('role', 'alert');
            warning.textContent = 'Session edit rules could not be loaded. Turn on-screen manage off and on to retry.';
            container.before(warning);
        }
        if (!person) {
            document.getElementById('scheduleContainer')?.classList.add('d-none');
            document.getElementById('legendContainer').innerHTML = '';
            refreshScheduleSummary([]);
            setSchedulePrintEnabled(false);
            syncScheduleAdminWeekRailVisibility();
            return;
        }
        document.getElementById('scheduleContainer')?.classList.remove('d-none');
        if (scheduleState.loadingPersons.has(person.id)) {
            renderScheduleControls(normalizedScheduleViewMode());
            refreshScheduleSummary([]);
            setSchedulePrintEnabled(false);
            container.innerHTML = `<div class="text-center py-5"><div class="spinner-border text-primary"></div><div class="mt-2 text-muted small">Loading schedule for ${escapeHtml(person.name || person.id)}...</div></div>`;
            syncScheduleAdminWeekRailVisibility();
            return;
        }
        if (!scheduleState.loadedPersonIds.has(person.id)) {
            renderScheduleControls(normalizedScheduleViewMode());
            refreshScheduleSummary([]);
            setSchedulePrintEnabled(false);
            container.innerHTML = `<div class="alert alert-light text-center border py-5 text-muted"><i class="bi bi-arrow-clockwise fs-1 d-block mb-2"></i>Schedule is ready to load for ${escapeHtml(person.name || person.id)}.</div>`;
            syncScheduleAdminWeekRailVisibility();
            return;
        }
        if (scheduleState.errorByPersonId[person.id]) {
            renderScheduleControls(normalizedScheduleViewMode());
            refreshScheduleSummary([]);
            setSchedulePrintEnabled(false);
            container.innerHTML = `<div class="alert alert-danger text-center"><i class="bi bi-x-circle me-2"></i>${escapeHtml(scheduleState.errorByPersonId[person.id])}</div>`;
            syncScheduleAdminWeekRailVisibility();
            scheduleLoadTimingAfterPaint(person.id);
            return;
        }
        const events = getScheduleEventsForPerson(person.id);
        sessionStatusMetaMap = new Map(
            (scheduleState.statusMetaByPersonId[person.id] || [])
                .map((row) => [normalizeSessionStatus(row?.code), row])
                .filter(([code]) => Boolean(code))
        );
        const grouped = groupEventsByDate(events);
        const mode = normalizedScheduleViewMode();
        renderScheduleControls(mode);
        refreshScheduleSummary(events);
        if (mode === 'calendar') {
            const range = getScheduleRange();
            syncScheduleMonthViewLayout(container);
            renderCalendarView(grouped, range.startDate, range.endDate, container);
            setSchedulePrintEnabled(true);
            syncScheduleAdminWeekRailVisibility();
            syncScheduleReviewModalSelectionChrome();
            scheduleLoadTimingAfterPaint(person.id);
            return;
        }
        clearScheduleMonthViewLayout(container);
        container.classList.add('schedule-week-grid-host');
        if (!events.length && scheduleShouldFilterEmptyDays()) {
            container.innerHTML = `<div class="alert alert-light text-center border py-5 text-muted"><i class="bi bi-calendar-x fs-1 d-block mb-2"></i>No schedule items found in this date range.</div>`;
            setSchedulePrintEnabled(true);
            syncScheduleAdminWeekRailVisibility();
            scheduleLoadTimingAfterPaint(person.id);
            return;
        }
        const rendered = mode === 'timeline'
            ? renderTimelineView(grouped, container)
            : renderVerticalTimelineView(grouped, container);
        if (!rendered) {
            container.innerHTML = `<div class="alert alert-light text-center border py-5 text-muted"><i class="bi bi-calendar-x fs-1 d-block mb-2"></i>No schedule items found in this date range.</div>`;
            scheduleLoadTimingAfterPaint(person.id);
        } else {
            scheduleWeekGridLayoutAfterRender(mode);
            bindScheduleDragCreate(container, mode);
        }
        setSchedulePrintEnabled(true);
        if (typeof schedulePersistDraftBackup === 'function') schedulePersistDraftBackup();
        syncScheduleAdminWeekRailVisibility();
        syncScheduleReviewModalSelectionChrome();
    }

    function syncScheduleReviewModalSelectionChrome() {
        const modalApi = window.SessionEnrollmentCalendarModal;
        if (!modalApi?.isOpen?.() || typeof modalApi.refreshPartialPickerFromState !== 'function') return;
        modalApi.refreshPartialPickerFromState();
    }

    function mergeSessionManagementFlagsIntoPersonEvents(personId, flags = []) {
        const events = scheduleState.eventsByPersonId[personId];
        if (!Array.isArray(events) || !events.length) return;
        const byKey = new Map();
        (Array.isArray(flags) ? flags : []).forEach((row) => {
            const classId = String(row?.classId || '').trim();
            const sessionId = String(row?.sessionId || '').trim();
            if (!classId || !sessionId || !row?.sessionManagement) return;
            byKey.set(`${classId}::${sessionId}`, row.sessionManagement);
        });
        events.forEach((event) => {
            if (!event?.classId || !event?.sessionId) return;
            const policy = byKey.get(`${event.classId}::${event.sessionId}`);
            if (policy) event.sessionManagement = policy;
            else delete event.sessionManagement;
        });
    }

    async function fetchSessionManagementFlagsForPerson(person, options = {}) {
        if (!person?.id) return false;
        if (!isScheduleOnScreenManageEnabled()) return false;
        if (!loadedScheduleMatchesSelection(person.id)) return loadSchedulePerson(person, options);
        const startedAt = options.startedAt ?? performance.now();
        const read = beginScheduleRead(person, 'flags');
        delete scheduleState.editReadyDurationMsByPersonId[person.id];
        const range = read.range;
        scheduleState.sessionManagementLoadedByPersonId.delete(person.id);
        scheduleState.managementErrors.delete(person.id);
        if (!range.startDate || !range.endDate) return false;
        const role = person.id === scheduleState.activePersonId
            ? String(selectedScheduleRole() || person.selectedRole || '').trim()
            : String(person.selectedRole || '').trim();
        const personLabel = String(person.name || person.id || '').trim() || 'selected person';
        const showProgressModal = options.showProgressModal === true;
        const parentLoadingToken = options.loadingToken || null;
        let loadingToken = parentLoadingToken;
        let manageLoadProgressTimer = null;
        const stopManageLoadProgressPulse = () => {
            if (manageLoadProgressTimer) {
                clearInterval(manageLoadProgressTimer);
                manageLoadProgressTimer = null;
            }
        };
        if (showProgressModal && !loadingToken && typeof window.showLoading === 'function') {
            loadingToken = window.showLoading({
                title: 'On-screen manage',
                note: `Loading session edit rules for ${personLabel}.`,
                operation: 'Starting',
                progress: 5
            });
        }
        const bumpManageLoadProgress = (progress, operation) => {
            if (!read.current() || !loadingToken || typeof window.updateLoading !== 'function') return;
            window.updateLoading({ progress, operation });
        };
        const startManageLoadProgressPulse = (startProgress = 36, capProgress = 78) => {
            stopManageLoadProgressPulse();
            let current = startProgress;
            manageLoadProgressTimer = setInterval(() => {
                current = Math.min(capProgress, current + 1);
                bumpManageLoadProgress(current, 'Loading session edit rules');
                if (current >= capProgress) stopManageLoadProgressPulse();
            }, 400);
        };
        const ownsLoadingToken = showProgressModal && loadingToken && !parentLoadingToken;
        try {
            bumpManageLoadProgress(20, 'Loading session edit rules');
            startManageLoadProgressPulse(25, 78);
            const params = new URLSearchParams({
                personId: person.id,
                startDate: range.startDate,
                endDate: range.endDate
            });
            if (role) params.set('role', role);
            const res = await fetch(`${SCHEDULE_PERSON_SESSION_MANAGEMENT_API}?${params.toString()}`, {
                signal: read.signal,
                cache: 'no-store',
                headers: { 'X-AJAX-Request': 'true', Accept: 'application/json' },
                credentials: 'same-origin'
            });
            stopManageLoadProgressPulse();
            const result = await res.json();
            if (!read.current() || !isScheduleOnScreenManageEnabled()) return false;
            if (!res.ok || result.status !== 'success' || !Array.isArray(result.flags)) {
                throw new Error(result.message || 'Unable to load session edit rules.');
            }
            if (result.selectedRole && role && result.selectedRole !== role) throw new Error('Schedule role changed.');
            bumpManageLoadProgress(85, 'Applying edit rules');
            mergeSessionManagementFlagsIntoPersonEvents(person.id, result.flags);
            if (Array.isArray(result.availableRoles)) person.availableRoles = result.availableRoles;
            if (result.selectedRole) read.acceptRole(result.selectedRole);
            scheduleState.sessionManagementLoadedByPersonId.add(person.id);
            scheduleState.editReadyDurationMsByPersonId[person.id] = Math.round(performance.now() - startedAt);
            bumpManageLoadProgress(95, 'Rendering');
            return true;
        } catch (error) {
            if (read.current()) scheduleState.managementErrors.set(person.id, true);
            return false;
        } finally {
            stopManageLoadProgressPulse();
            if (ownsLoadingToken && typeof window.hideLoading === 'function') {
                window.hideLoading(loadingToken);
            }
            if (read.current() && !options.fromFullLoad && person.id === scheduleState.activePersonId) {
                refreshScheduleActiveView();
            }
        }
    }

    async function fetchPersonScheduleEventsForRange(person, { startDate, endDate, updatePageDateRange = false, refreshMainView = false } = {}) {
        if (!person?.id) return false;
        person = scheduleState.persons.find(row => row.id === person.id) || person;
        const sliceStart = normalizeBulkSelectIsoDate(startDate);
        const sliceEnd = normalizeBulkSelectIsoDate(endDate);
        if (!sliceStart || !sliceEnd || compareBulkSelectIsoDates(sliceEnd, sliceStart) < 0) return false;
        const role = person.id === scheduleState.activePersonId
            ? String(selectedScheduleRole() || person.selectedRole || '').trim()
            : String(person.selectedRole || '').trim();
        person.selectedRole = role;
        const read = beginScheduleRead(person, 'slice');
        const params = new URLSearchParams({
            personId: person.id,
            startDate: sliceStart,
            endDate: sliceEnd,
            enrichment: 'minimal'
        });
        if (role) params.set('role', role);
        let res, result;
        try {
            res = await fetch(`/school/schedules/api/person-schedule?${params.toString()}`, {
                signal: read.signal,
                cache: 'no-store',
                headers: { 'X-AJAX-Request': 'true', Accept: 'application/json' },
                credentials: 'same-origin'
            });
            result = await res.json();
            if (!read.current()) return false;
            const guarded = typeof window.applyGuardedApiResult === 'function'
                ? await window.applyGuardedApiResult(result, { busyTitle: 'Schedule Load In Progress', replayTitle: 'Schedule Already Loaded' })
                : { stop: false };
            if (!read.current() || guarded.stop) return false;
        } catch (error) {
            if (!read.current()) return false;
            throw error;
        }
        if (!res.ok || result.status !== 'success') {
            throw new Error(result.message || 'Unable to load schedule.');
        }
        mergePersonScheduleEventsIntoState(person.id, Array.isArray(result.events) ? result.events : []);
        if (updatePageDateRange) {
            const union = unionIsoDateRange(getScheduleRange(), sliceStart, sliceEnd);
            if (union.changed && union.startDate && union.endDate) {
                setDateRangeFromIso(union.startDate, union.endDate);
                setActiveRangeChip('');
                queueScheduleWorkspaceAutoPersist();
                await syncScheduleHolidayDates();
            }
        }
        if (refreshMainView && person.id === scheduleState.activePersonId) {
            refreshScheduleActiveView();
        }
        return true;
    }

    async function loadSchedulePerson(person, options = {}) {
        if (!person) return false;
        const silent = options.silent === true;
        const showProgressModal = options.showProgressModal === true;
        const loadTitle = scheduleState.persons.length > 1 && options.loadAllContext === true
            ? 'Load all schedules'
            : 'Load schedule';
        if (!(await ensureScheduleToolbarDatesValidForLoad(loadTitle))) return false;
        if (!scheduleState.persons.includes(person)) return false;
        const startedAt = performance.now();
        const isActivePerson = person.id === scheduleState.activePersonId;
        if (isActivePerson) syncResponsiveAdminScheduleRange();
        const role = String((isActivePerson && selectedScheduleRole()) || person.selectedRole || '').trim();
        person.selectedRole = role;
        const read = beginScheduleRead(person, 'load');
        const fetchRange = read.range;
        scheduleState.loadingPersons.add(person.id);
        if (isActivePerson) {
            scheduleState.pendingLoadTiming = { personId: person.id, startedAt };
            resetScheduleActiveClassFilter();
            refreshScheduleActiveView();
        } else renderSchedulePersonTabs();
        let loadingToken = null;
        if (showProgressModal && typeof window.showLoading === 'function') {
            const personLabel = String(person.name || person.id || '').trim() || 'selected person';
            loadingToken = window.showLoading({
                title: 'On-screen manage',
                note: `Loading schedule and session edit rules for ${personLabel}.`,
                operation: 'Starting',
                progress: 5
            });
        } else if (!silent && typeof window.showLoading === 'function') {
            loadingToken = window.showLoading(`Loading schedule for ${person.name || person.id}...`);
        }
        try {
            const holidays = syncScheduleHolidayDates();
            const params = new URLSearchParams({ personId: person.id, startDate: fetchRange.startDate, endDate: fetchRange.endDate });
            if (role) params.set('role', role);
            params.set('enrichment', 'minimal');
            const res = await fetch(`/school/schedules/api/person-schedule?${params.toString()}`, {
                signal: read.signal,
                cache: 'no-store',
                headers: { 'X-AJAX-Request': 'true', Accept: 'application/json' },
                credentials: 'same-origin'
            });
            const result = await res.json();
            await holidays;
            if (!read.current()) return false;
            const guarded = typeof window.applyGuardedApiResult === 'function'
                ? await window.applyGuardedApiResult(result, { busyTitle: 'Schedule Load In Progress', replayTitle: 'Schedule Already Loaded' })
                : { stop: false };
            if (!read.current()) return false;
            if (guarded.stop) {
                if (scheduleState.pendingLoadTiming?.personId === person.id) scheduleState.pendingLoadTiming = null;
                return false;
            }
            if (!res.ok || result.status !== 'success') throw new Error(result.message || 'Unable to load schedule.');
            if (Array.isArray(result.availableRoles)) person.availableRoles = result.availableRoles;
            read.acceptRole(result.selectedRole || role);
            scheduleState.eventsByPersonId[person.id] = Array.isArray(result.events) ? result.events : [];
            scheduleState.statusMetaByPersonId[person.id] = Array.isArray(result.statusMeta) ? result.statusMeta : [];
            scheduleState.activeClassesByPersonId[person.id] = Array.isArray(result.activeClasses) ? result.activeClasses : [];
            if (person.id === scheduleState.activePersonId) {
                scheduleState.activeClasses = scheduleState.activeClassesByPersonId[person.id];
                resetScheduleActiveClassFilter();
            }
            delete scheduleState.errorByPersonId[person.id];
            scheduleState.loadedPersonIds.add(person.id);
            scheduleState.lastLoadedAtByPersonId[person.id] = new Date().toISOString();
            scheduleState.staleAfterHidden = false;
            const fingerprint = String(result.fingerprint || '').trim();
            if (fingerprint) scheduleState.scheduleFingerprintByPersonId[person.id] = fingerprint;
            else delete scheduleState.scheduleFingerprintByPersonId[person.id];
            scheduleState.sessionManagementLoadedByPersonId.delete(person.id);
            if (person.id === scheduleState.activePersonId && isScheduleOnScreenManageEnabled()) {
                scheduleState.loadingPersons.delete(person.id);
                refreshScheduleActiveView();
                await fetchSessionManagementFlagsForPerson(person, { loadingToken, startedAt, fromFullLoad: true });
            }
            if (!read.current()) return false;
            if (person.id === scheduleState.activePersonId) clearRemoteUpdatePending();
            if (person.id === scheduleState.activePersonId) startScheduleAutoRefresh();
            return true;
        } catch (error) {
            if (!read.current()) return false;
            scheduleState.eventsByPersonId[person.id] = [];
            scheduleState.statusMetaByPersonId[person.id] = [];
            scheduleState.activeClassesByPersonId[person.id] = [];
            if (person.id === scheduleState.activePersonId) scheduleState.activeClasses = [];
            delete scheduleState.scheduleFingerprintByPersonId[person.id];
            scheduleState.errorByPersonId[person.id] = error.message || 'Unable to load schedule.';
            scheduleState.loadedPersonIds.add(person.id);
            if (person.id === scheduleState.activePersonId) stopScheduleAutoRefresh();
            return false;
        } finally {
            const loadedPersonId = person.id;
            const activeOnComplete = loadedPersonId === scheduleState.activePersonId;
            if (loadingToken && typeof window.hideLoading === 'function') window.hideLoading(loadingToken);
            if (read.current()) finishScheduleLoad(person, activeOnComplete);
            else if (read.owns()) {
                scheduleState.loadingPersons.delete(person.id);
                if (scheduleState.pendingLoadTiming?.personId === person.id) scheduleState.pendingLoadTiming = null;
                if (activeOnComplete) refreshScheduleActiveView();
            }
        }
    }

    function finishScheduleLoad(person, activeOnComplete) {
        const loadedPersonId = person.id;
        scheduleState.loadingPersons.delete(person.id);
        if (activeOnComplete) refreshScheduleActiveView();
        else renderSchedulePersonTabs();
        if (scheduleState.pendingLoadTiming?.personId === loadedPersonId) {
            if (!activeOnComplete) {
                completeScheduleLoadTiming(loadedPersonId, { phase: 'data-only' });
            } else {
                const mode = normalizedScheduleViewMode();
                const weekGridMode = mode === 'verticalTimeline' || mode === 'timeline';
                if (!weekGridMode) {
                    scheduleLoadTimingAfterPaint(loadedPersonId);
                }
            }
        }
        if (scheduleState.remoteUpdatePending) void promptScheduleRemoteUpdateIfNeeded();
    }

    async function fetchAndReplacePersonScheduleForToolbarRange(person, range) {
        if (!person?.id || !range?.startDate || !range?.endDate) return false;
        const role = person.id === scheduleState.activePersonId
            ? String(selectedScheduleRole() || person.selectedRole || '').trim()
            : String(person.selectedRole || '').trim();
        person.selectedRole = role;
        const params = new URLSearchParams({
            personId: person.id,
            startDate: range.startDate,
            endDate: range.endDate,
            enrichment: 'minimal'
        });
        if (role) params.set('role', role);
        const res = await fetch(`/school/schedules/api/person-schedule?${params.toString()}`, {
            cache: 'no-store',
            headers: { 'X-AJAX-Request': 'true', Accept: 'application/json' },
            credentials: 'same-origin'
        });
        const result = await res.json();
        if (!res.ok || result.status !== 'success') return false;
        if (Array.isArray(result.availableRoles)) person.availableRoles = result.availableRoles;
        if (result.selectedRole) person.selectedRole = result.selectedRole;
        scheduleState.eventsByPersonId[person.id] = Array.isArray(result.events) ? result.events : [];
        scheduleState.statusMetaByPersonId[person.id] = Array.isArray(result.statusMeta) ? result.statusMeta : [];
        scheduleState.activeClassesByPersonId[person.id] = Array.isArray(result.activeClasses) ? result.activeClasses : [];
        if (person.id === scheduleState.activePersonId) {
            scheduleState.activeClasses = scheduleState.activeClassesByPersonId[person.id];
            resetScheduleActiveClassFilter();
        }
        delete scheduleState.errorByPersonId[person.id];
        scheduleState.loadedPersonIds.add(person.id);
        scheduleState.lastLoadedAtByPersonId[person.id] = new Date().toISOString();
        const fingerprint = String(result.fingerprint || '').trim();
        if (fingerprint) scheduleState.scheduleFingerprintByPersonId[person.id] = fingerprint;
        else delete scheduleState.scheduleFingerprintByPersonId[person.id];
        scheduleState.sessionManagementLoadedByPersonId.delete(person.id);
        if (person.id === scheduleState.activePersonId && isScheduleOnScreenManageEnabled()) {
            await fetchSessionManagementFlagsForPerson(person, { silent: true, fromFullLoad: true });
        } else if (person.id === scheduleState.activePersonId) {
            refreshScheduleActiveView();
        }
        if (person.id === scheduleState.activePersonId) clearRemoteUpdatePending();
        return true;
    }

    async function refreshScheduleAfterManageActivitySave(person, { events = [], extraStartDate = '', extraEndDate = '' } = {}) {
        if (!person?.id) return { ok: false, merged: 0, fetched: false, eventCount: 0 };
        const resolved = scheduleState.persons.find((row) => row.id === person.id) || person;
        cancelScheduleReads(resolved.id, null);
        let range = getScheduleRange();
        const union = unionIsoDateRange(
            range,
            normalizeBulkSelectIsoDate(extraStartDate),
            normalizeBulkSelectIsoDate(extraEndDate)
        );
        if (union.changed && union.startDate && union.endDate) {
            setDateRangeFromIso(union.startDate, union.endDate);
            setActiveRangeChip('');
            queueScheduleWorkspaceAutoPersist();
            await syncScheduleHolidayDates();
            range = { startDate: union.startDate, endDate: union.endDate };
        }
        const merged = mergePersonScheduleEventsIntoState(
            resolved.id,
            Array.isArray(events) ? events : []
        );
        let fetched = false;
        if (range.startDate && range.endDate) {
            fetched = await fetchAndReplacePersonScheduleForToolbarRange(resolved, range) === true;
        }
        if (!fetched) {
            refreshScheduleActiveView();
        }
        await acknowledgeLocalScheduleMutation(resolved);
        const scrollDate = normalizeBulkSelectIsoDate(extraStartDate);
        if (scrollDate && resolved.id === scheduleState.activePersonId) {
            focusScheduleTimelineOnFirstStagedSession(scrollDate);
        }
        const eventCount = getScheduleEventsForPerson(resolved.id).length;
        return { ok: true, merged, fetched, eventCount };
    }

    async function reloadActiveScheduleForViewRange(options = {}) {
        const person = activeSchedulePerson();
        if (!person?.id) return false;
        scheduleState.loadedPersonIds.delete(person.id);
        return await loadSchedulePerson(person, { silent: options.silent !== false });
    }

    async function ensureScheduleViewRangeForBulkSelect({ startDate, endDate, mode } = {}) {
        const extraStart = normalizeBulkSelectIsoDate(startDate);
        const extraEnd = normalizeBulkSelectIsoDate(endDate);
        if (!extraStart && !extraEnd) return { changed: false, reloaded: false };
        const union = unionIsoDateRange(getScheduleRange(), extraStart, extraEnd);
        if (!union.changed || !union.startDate || !union.endDate) {
            return { changed: false, reloaded: false };
        }
        setDateRangeFromIso(union.startDate, union.endDate);
        setActiveRangeChip('');
        queueScheduleWorkspaceAutoPersist();
        if (String(mode || '').trim() === 'draft') {
            refreshScheduleViewWithHolidays();
            return { changed: true, reloaded: false };
        }
        const reloaded = await reloadActiveScheduleForViewRange({ silent: true });
        return { changed: true, reloaded: reloaded === true };
    }

    async function loadActiveSchedulePerson() {
        const person = activeSchedulePerson();
        if (!person) {
            await uiAlert('Please select a person first.', 'Load schedule', { icon: 'info' });
            return;
        }
        if (!(await confirmDiscardPendingDraftsIfNeeded('Reload the schedule'))) return;
        await loadSchedulePerson(person);
    }

    async function loadAllSchedulePeople() {
        if (scheduleState.persons.length <= 1) return;
        if (!(await confirmDiscardPendingDraftsIfNeeded('Load all selected schedules'))) return;
        if (!(await ensureScheduleToolbarDatesValidForLoad('Load all schedules'))) return;
        await forSchedulePeople(scheduleState.persons, person => loadSchedulePerson(person, {
            loadAllContext: true, silent: person.id !== scheduleState.activePersonId
        }));
    }

    async function forSchedulePeople(people, run) {
        const queue = [...people];
        const initialRange = getSchedulePersonFetchRange();
        async function worker() {
            while (queue.length) {
                const range = getSchedulePersonFetchRange();
                if (range.startDate !== initialRange.startDate || range.endDate !== initialRange.endDate) break;
                const person = queue.shift();
                if (scheduleState.persons.includes(person)) await run(person);
            }
        }
        await Promise.all([worker(), worker(), worker()]);
    }

    function bindScheduleDateRangeShortcuts() {
        const shortcuts = global.SchoolDateRangeShortcuts;
        if (!shortcuts) return;
        shortcuts.bindDateRangeShortcuts({
            menuId: 'scheduleDateRangeMenu',
            buttonId: 'btn_scheduleDateShortcuts',
            startInputId: 'sch_startDate',
            endInputId: 'sch_endDate',
            clearActiveOnManualChange: false,
            confirmBeforeApply: async ({ payload, rangeLabel }) => {
                const person = activeSchedulePerson();
                const html = shortcuts.buildDateRangeShortcutConfirmHtml({
                    shortcutLabel: rangeLabel,
                    startDate: payload.startDate,
                    endDate: payload.endDate,
                    allDates: payload.token === 'allTime',
                    footerNote: person
                        ? 'The schedule will reload for the selected person when you confirm.'
                        : 'Dates will update on confirm. Select a person and use Load to fetch schedule data for this range.'
                });
                return uiConfirm(html, 'Load schedule for this range?', {
                    icon: 'info',
                    html: true,
                    cancelText: 'Not now',
                    confirmText: 'Load schedule',
                    confirmClass: 'btn-primary btn-md'
                });
            },
            onApply: async () => {
                handleScheduleToolbarDateFieldChange();
                resetScheduleActiveClassFilter();
                clearLoadedSchedules();
                refreshScheduleViewWithHolidays();
                if (activeSchedulePerson()) {
                    await loadActiveSchedulePerson();
                }
            }
        });
    }

    bindScheduleDateRangeShortcuts();

if (canSelectAnyPerson) {
    const btnPicker = document.getElementById('btn_openPersonPicker');
    if (btnPicker) {
        btnPicker.addEventListener('click', () => {
            const pickerRole = directoryRole();
            const pickerParams = new URLSearchParams();
            const filter = document.getElementById('sch_role').value;
            if (filter) pickerParams.set('role', filter);
            const pickerEndpoint = '/school/schedules/api/school-person-picker' + (pickerParams.toString() ? `?${pickerParams.toString()}` : '');
            GenericPicker.open(GenericPickerPresets.normalizeConfig({
                title: 'Select School People',
                icon: 'bi-person-badge',
                apiEndpoint: pickerEndpoint,
                placeholder: 'Search school people...',
                multiselect: true,
                selectedItems: scheduleState.persons.map((person) => ({
                    id: person.id,
                    personId: person.id,
                    displayName: person.name,
                    availableRoles: person.availableRoles
                })),
                context: GenericPickerContexts.activeOrganizationScope({ label: 'Active Organization' }),
                renderer: (item) => {
                    const displayName = escapeHtml(resolvePersonPickerName(item) || 'School Person');
                    const personId = escapeHtml(resolveSchedulePersonId(item));
                    const email = escapeHtml(item?.email || '');
                    const roleBadges = (Array.isArray(item?.availableRoles) ? item.availableRoles : [])
                        .map((role) => `<span class="badge bg-primary-subtle text-primary border">${escapeHtml(role?.label || role?.key || '')}</span>`)
                        .join(' ');
                    return `
                        <div class="d-flex justify-content-between align-items-center w-100 gap-3">
                            <div class="d-flex align-items-center gap-3">
                                <div class="rounded-circle bg-primary text-white d-flex align-items-center justify-content-center shadow-sm fw-bold" style="width:40px;height:40px;">
                                    ${displayName.charAt(0).toUpperCase()}
                                </div>
                                <div>
                                    <div class="fw-bold text-dark">${displayName}</div>
                                    <div class="text-muted small">${email || 'School-linked person'}</div>
                                    <div class="mt-1 d-flex flex-wrap gap-1">${roleBadges || '<span class="badge bg-light text-muted border">School Role</span>'}</div>
                                </div>
                            </div>
                            <span class="badge bg-light text-secondary border font-monospace">${personId}</span>
                        </div>
                    `;
                },
                onSelect: (items) => {
                    (Array.isArray(items) ? items : [items]).forEach(item => {
                        const person = addSchedulePerson(item, { selectedRole: pickerRole });
                        if (person) scheduleAdminUi?.rememberPerson?.(person.id);
                    });
                    if (!scheduleState.activePersonId && scheduleState.persons.length) scheduleState.activePersonId = scheduleState.persons[0].id;
                    refreshScheduleActiveView();
                }
            }));
        });
    }

    document.getElementById('btn_clearPerson')?.addEventListener('click', () => {
        scheduleState.persons = [];
        scheduleState.activePersonId = '';
        clearLoadedSchedules();
        const roleEl = document.getElementById('sch_role');
        if (roleEl) {
            roleEl.value = '';
            scheduleAdminUi?.resetDirectory?.();
        }
        refreshScheduleActiveView();
    });

    document.getElementById('btn_resetScheduleFilters')?.addEventListener('click', () => {
        cancelWorkspaceAutoPersist();
        scheduleState.persons = [];
        scheduleState.activePersonId = '';
        const roleEl = document.getElementById('sch_role');
        if (roleEl) roleEl.value = '';
        scheduleAdminUi?.resetDirectory?.();
        clearLoadedSchedules();
        scheduleState.viewMode = 'verticalTimeline';
        try {
            if (window.localStorage) window.localStorage.setItem(SCHEDULE_VIEW_MODE_STORAGE_KEY, 'verticalTimeline');
        } catch (error) { /* storage can be unavailable */ }
        applyDefaultDateRangeForViewer();
        refreshScheduleActiveView();
    });
}

    document.getElementById('btn_loadSchedule')?.addEventListener('click', loadActiveSchedulePerson);
if (canLoadAllSchedules) {
    document.getElementById('btn_loadAllSchedules')?.addEventListener('click', loadAllSchedulePeople);
}
    document.getElementById('btn_printSchedule')?.addEventListener('click', () => openSchedulePrint());

    document.getElementById('sch_role')?.addEventListener('change', () => {
        const person = activeSchedulePerson();
        if (canSelectAnyPerson) return; // The directory filter must not close open schedules.
        if (!person) return;
        cancelScheduleReads(person.id);
        person.selectedRole = selectedScheduleRole();
        delete scheduleState.eventsByPersonId[person.id];
        delete scheduleState.statusMetaByPersonId[person.id];
        delete scheduleState.errorByPersonId[person.id];
        delete scheduleState.lastLoadedAtByPersonId[person.id];
        delete scheduleState.scheduleFingerprintByPersonId[person.id];
        scheduleState.loadedPersonIds.delete(person.id);
        refreshScheduleActiveView();
    });

    document.getElementById('sch_startDate')?.addEventListener('change', handleScheduleToolbarDateFieldChange);
    document.getElementById('sch_endDate')?.addEventListener('change', handleScheduleToolbarDateFieldChange);

    document.getElementById('btn_saveScheduleDateRange')?.addEventListener('click', () => {
        void handleScheduleDateRangeSaveButtonClick();
    });
    updateScheduleDateRangeSaveButtonState();

    document.getElementById('schedulePersonTabs')?.addEventListener('click', (event) => {
        const saveWorkspaceButton = event.target.closest('[data-schedule-save-workspace]');
        if (saveWorkspaceButton) {
            event.preventDefault();
            event.stopPropagation();
            void saveScheduleWorkspace();
            return;
        }
        const clearWorkspaceButton = event.target.closest('[data-schedule-clear-workspace]');
        if (clearWorkspaceButton) {
            event.preventDefault();
            event.stopPropagation();
            void clearScheduleWorkspace();
            return;
        }
        const closeButton = event.target.closest('[data-schedule-remove-person]');
        if (closeButton) {
            event.preventDefault();
            event.stopPropagation();
            removeSchedulePerson(closeButton.getAttribute('data-schedule-remove-person') || '');
            return;
        }
        const tab = event.target.closest('[data-schedule-person-tab]');
        if (!tab) return;
        const personId = tab.getAttribute('data-schedule-person-tab') || '';
        if (scheduleAdminUi?.handlePersonTabClick?.({
            event,
            tab,
            personId,
            isActive: personId === scheduleState.activePersonId
        })) {
            return;
        }
        const previousActivePersonId = scheduleState.activePersonId;
        scheduleState.activePersonId = personId || scheduleState.activePersonId;
        if (previousActivePersonId !== scheduleState.activePersonId) {
            const pending = scheduleState.pendingLoadTiming;
            if (pending
                && pending.personId !== scheduleState.activePersonId
                && !scheduleState.loadingPersons.has(pending.personId)) {
                abandonSchedulePendingLoadTiming('active-person-changed-before-finalize');
            }
            queueScheduleWorkspaceAutoPersist();
            notifyActiveSchedulePersonChanged();
        }
        resetScheduleActiveClassFilter();
        syncScheduleActiveClassesForActivePerson();
        if (!scheduleState.loadedPersonIds.has(personId) && !scheduleState.loadingPersons.has(personId)) {
            void loadSchedulePerson(activeSchedulePerson());
            return;
        }
        if (
            isScheduleOnScreenManageEnabled()
            && personId
            && !scheduleState.sessionManagementLoadedByPersonId.has(personId)
        ) {
            const person = scheduleState.persons.find((row) => row.id === personId);
            if (person) {
                if (scheduleState.loadingPersons.has(person.id)) {
                    refreshScheduleActiveView();
                    return;
                }
                const scheduleAlreadyLoaded = scheduleState.loadedPersonIds.has(person.id)
                    && Array.isArray(scheduleState.eventsByPersonId[person.id]);
                if (scheduleAlreadyLoaded) {
                    void fetchSessionManagementFlagsForPerson(person, { showProgressModal: true });
                } else {
                    void loadSchedulePerson(person, { showProgressModal: true });
                }
                return;
            }
        }
        refreshScheduleActiveView();
    });

    bindScheduleDaySizePopoverDismiss();
    bindScheduleTimeRangePopoverDismiss();
    bindScheduleStagedPaddingPopoverDismiss();
    bindScheduleActiveClassPopoverDismiss();

    document.getElementById('legendContainer')?.addEventListener('input', (event) => {
        const timeStart = event.target.closest('#scheduleTimelineStartInput');
        const timeEnd = event.target.closest('#scheduleTimelineEndInput');
        if (timeStart || timeEnd) {
            syncScheduleTimeRangePopoverPreview();
            return;
        }
        const slider = event.target.closest('#scheduleDayWidth');
        if (slider) {
            const mode = normalizedScheduleViewMode();
            applyScheduleDayWidth(slider.value, { userInitiated: true });
            if (mode === 'verticalTimeline' || mode === 'timeline') applyScheduleWeekGridLayout(mode);
        }
    });
    document.getElementById('legendContainer')?.addEventListener('change', (event) => {
        const slider = event.target.closest('#scheduleDayWidth');
        if (slider) {
            saveScheduleDayWidth(slider.value);
            if (normalizedScheduleViewMode() === 'timeline') {
                const container = document.getElementById('visualDisplayArea');
                if (!applyHorizontalTimelineTrackLayout(container, readScheduleTrackStepFromSlider(slider.value, 'timeline'))) {
                    refreshScheduleActiveView();
                }
            }
        }
    });
    document.getElementById('legendContainer')?.addEventListener('click', (event) => {
        const activeClassToggle = event.target.closest('[data-schedule-active-class-toggle]');
        if (activeClassToggle) {
            event.preventDefault();
            event.stopPropagation();
            toggleScheduleActiveClassPopover();
            return;
        }
        const activeClassOption = event.target.closest('[data-schedule-active-class]');
        if (activeClassOption && activeClassOption.closest('.schedule-active-class-popover-host')) {
            event.preventDefault();
            event.stopPropagation();
            setScheduleActiveClassFilter(activeClassOption.getAttribute('data-schedule-active-class') || '');
            return;
        }
        const timeRangeToggle = event.target.closest('[data-schedule-time-range-toggle]');
        if (timeRangeToggle) {
            event.preventDefault();
            event.stopPropagation();
            toggleScheduleTimeRangePopover();
            return;
        }
        const timeRangeApply = event.target.closest('[data-schedule-time-range-apply]');
        if (timeRangeApply) {
            event.preventDefault();
            applyScheduleTimeRangeFromPopover();
            return;
        }
        const timeRangeReset = event.target.closest('[data-schedule-time-range-reset]');
        if (timeRangeReset) {
            event.preventDefault();
            resetScheduleTimeRangeToDefault();
            return;
        }
        const stagedPaddingToggle = event.target.closest('[data-schedule-staged-padding-toggle]');
        if (stagedPaddingToggle) {
            event.preventDefault();
            event.stopPropagation();
            toggleScheduleStagedPaddingPopover();
            return;
        }
        const stagedPaddingApply = event.target.closest('[data-schedule-staged-padding-apply]');
        if (stagedPaddingApply) {
            event.preventDefault();
            void applyScheduleStagedPaddingFromPopover();
            return;
        }
        const stagedPaddingReset = event.target.closest('[data-schedule-staged-padding-reset]');
        if (stagedPaddingReset) {
            event.preventDefault();
            void resetScheduleStagedPaddingToDefault();
            return;
        }
        const daySizeToggle = event.target.closest('[data-schedule-day-size-toggle]');
        if (daySizeToggle) {
            event.preventDefault();
            event.stopPropagation();
            toggleScheduleDaySizePopover();
            return;
        }
        const daySizeAutoFit = event.target.closest('[data-schedule-day-size-auto-fit]');
        if (daySizeAutoFit) {
            event.preventDefault();
            applyScheduleDaySizeAutoFit();
            return;
        }
        const hideEmptyButton = event.target.closest('[data-schedule-hide-empty-days]');
        if (hideEmptyButton) {
            scheduleState.hideEmptyDays = !scheduleState.hideEmptyDays;
            saveScheduleHideEmptyDays(scheduleState.hideEmptyDays);
            resetScheduleWeekGridUserSizing();
            refreshScheduleActiveView();
            return;
        }
        const legendButton = event.target.closest('[data-schedule-open-legend]');
        if (legendButton) {
            const modalEl = document.getElementById('scheduleLegendModal');
            if (modalEl && window.bootstrap) window.bootstrap.Modal.getOrCreateInstance(modalEl).show();
            return;
        }
        const clearAllSelectedButton = event.target.closest('[data-schedule-clear-all-selected]');
        if (clearAllSelectedButton && !clearAllSelectedButton.disabled) {
            clearAllScheduleSelections();
            return;
        }
        const reviewClassCalendarButton = event.target.closest('[data-schedule-review-class-calendar]');
        if (reviewClassCalendarButton) {
            event.preventDefault();
            if (window.SessionEnrollmentCalendarModal?.isOpen?.()) return;
            void openReviewClassScheduleModal();
            return;
        }
        const reviewStagedButton = event.target.closest('[data-schedule-review-staged-sessions]');
        if (reviewStagedButton) {
            event.preventDefault();
            if (window.SessionEnrollmentCalendarModal?.isOpen?.()) return;
            void openReviewStagedSessionsModal();
            return;
        }
        const saveDraftsButton = event.target.closest('[data-schedule-save-drafts]');
        if (saveDraftsButton) {
            event.preventDefault();
            void commitScheduleDraftSessions();
            return;
        }
        const refreshLoadedButton = event.target.closest('[data-schedule-refresh-loaded]');
        const autoDetectToggle = event.target.closest('[data-schedule-auto-detect-toggle]');
        if (autoDetectToggle) {
            event.preventDefault();
            event.stopPropagation();
            const nextEnabled = !isScheduleAutoChangeDetectorEnabled();
            saveScheduleAutoChangeDetector(nextEnabled);
            if (nextEnabled) {
                startScheduleAutoRefresh();
            } else {
                clearRemoteUpdatePending();
            }
            refreshScheduleActiveView();
            return;
        }
        if (refreshLoadedButton) {
            requestScheduleRefresh();
            return;
        }
        const verticalButton = event.target.closest('[data-schedule-view-vertical]');
        const dayButton = event.target.closest('[data-schedule-view-timeline]');
        const monthButton = event.target.closest('[data-schedule-view-month]');
        if (!verticalButton && !dayButton && !monthButton) return;
        saveScheduleViewMode(verticalButton ? 'verticalTimeline' : (dayButton ? 'timeline' : 'calendar'));
        refreshScheduleActiveView();
    });

    function buildScheduleWeekGridRenderOptions(mode) {
        const container = document.getElementById('visualDisplayArea');
        const fortnight = shouldUseAdminFortnightRangeLayout(mode);
        const layout = computeScheduleWeekGridLayout(mode, container, {
            weekCountOverride: fortnight ? estimateAdminFortnightRowCount() : estimateScheduleWeekCountForRange(),
            dayCountOverride: fortnight ? 14 : 7
        });
        return {
            ...buildScheduleWeekGridOptions(),
            fortnightRangeBlocks: fortnight,
            timeGutterMeridiemGroups: mode === 'verticalTimeline',
            timelineStartHour: getScheduleTimelinePresetBounds().startHour,
            timelineEndHour: getScheduleTimelinePresetBounds().endHour,
            resolveWeekTimelineBounds: (weekStart, weekEnd, weekDays, eventsByDate) => (
                resolveScheduleWeekTimelineBounds(weekStart, weekDays, eventsByDate)
            ),
            buildWeekLabelExtraHtml: (weekStart, weekEnd, weekDays, eventsByDate, effectiveBounds) => (
                buildScheduleWeekTimelineActionHtml(weekStart, weekDays, eventsByDate, effectiveBounds)
            ),
            dayWidth: layout.dayWidth,
            hourHeight: layout.hourHeight,
            timelineTrackStep: layout.trackStep,
            holidayDates: getScheduleHolidayDatesForRender()
        };
    }

    function buildScheduleWeekGridOptions() {
        const range = getScheduleRange();
        const filterEmptyDays = scheduleShouldFilterEmptyDays();
        const mode = normalizedScheduleViewMode();
        const fortnight = shouldUseAdminFortnightRangeLayout(mode);
        const gridRange = fortnight ? resolveScheduleFortnightGridRange(range) : range;
        return {
            viewRange: {
                startDate: gridRange.startDate,
                endDate: gridRange.endDate,
                preset: 'custom',
                anchorDate: gridRange.startDate
            },
            filterStartDate: range.startDate,
            filterEndDate: range.endDate,
            dayWidth: readScheduleVerticalDayWidth(),
            filterEmptyDays,
            fortnightHideAllEmptyDays: fortnight && filterEmptyDays,
            enableTimeHover: isScheduleOnScreenManageEnabled(),
            buildPositionedBlockHtml: buildSchedulePositionedBlockHtml,
            buildDayHeaderBadgeHtml: (day, dayEvents, inRange) => {
                if (!inRange) return '';
                const hasConflict = (dayEvents || []).some((ev) => ev && ev.hasOverlap === true);
                if (hasConflict) {
                    return '<i class="bi bi-exclamation-triangle-fill text-danger" aria-label="Conflict"></i>';
                }
                const count = (dayEvents || []).length;
                return count ? `<span class="badge bg-primary">${escapeHtml(String(count))}</span>` : '';
            },
            buildDayExtraClasses: (day, dayEvents, inRange, mode) => {
                if (!inRange) return '';
                const hasConflict = (dayEvents || []).some((ev) => ev && ev.hasOverlap === true);
                if (!hasConflict) return '';
                if (mode === 'vertical-header') return 'conflict';
                return 'border-danger';
            }
        };
    }

    function buildScheduleEventInfoButtonHtml() {
        return '<button type="button" class="schedule-event-info-btn" aria-label="Session details" title="Session details"><i class="bi bi-info-circle" aria-hidden="true"></i></button>';
    }

    function buildScheduleVerticalBlockInner(ev, layout = {}) {
        const scd = window.ScheduleCompletionDisplay;
                const eventTitle = getScheduleEventCardDisplayTitle(ev);
                const cssClass = scheduleEventRoleClass(ev);
                const scan = scd ? scd.resolveScheduleCompletionScan(ev, sessionStatusMetaMap) : null;
                const embeddedReportsClass = buildScheduleEmbeddedReportsClass(ev);
                const overlapLaneClass = Number(layout?.trackCount || 1) > 1 ? ' is-schedule-overlap-lane' : '';
                const blockClasses = scd
            ? scd.buildScheduleBlockClasses(scan, `vertical-event-block ${cssClass}${overlapLaneClass} ${ev.hasOverlap ? 'border-danger border-2' : ''}${ev.isDraft ? ' is-schedule-draft' : ''}${embeddedReportsClass}`)
            : `vertical-event-block ${cssClass}${overlapLaneClass} ${ev.hasOverlap ? 'border-danger border-2' : ''}${ev.isDraft ? ' is-schedule-draft' : ''}${embeddedReportsClass}`;
                const statusChip = scheduleStatusChip(ev, sessionStatusMetaMap, scan);
                const selectedClass = buildScheduleSessionSelectedClass(ev);
                const unselectableClass = buildScheduleSessionUnselectableClass(ev);
                const mutedClass = buildScheduleClassFilterMutedClass(ev);
                const selectionControl = buildScheduleSelectionControlHtml(ev);
                const makeupBadge = scd ? scd.buildMakeupRequiredBadge(ev, { compact: true }) : '';
                const detailsUrl = getEventDetailsUrl(ev);
                const caseBadge = buildSessionCaseBadgeHtml(ev?.caseSummary);
                const embeddedReportBadges = buildEmbeddedReportBadgesHtml(ev?.embeddedReports);
                const coTeacherBadges = buildScheduleCoTeacherBadgesHtml(ev);
        const clickHandler = buildScheduleSessionBlockClickHandler(ev);
                const tipLabel = buildScheduleEventTooltip(ev, sessionStatusMetaMap, scan);
                const tipStyle = scheduleStatusTipStyle(ev, sessionStatusMetaMap);
                const soloStudentHtml = scheduleSoloStudentHtml(ev);
        const resizeHandles = isScheduleOnScreenManageEnabled() && isScheduleEventMutableUnderClassFocus(ev) && (ev.isDraft || canScheduleSessionChangeTime(ev))
            ? buildScheduleDraftResizeHandlesHtml()
            : '';
        return `
                        <div class="${blockClasses}${selectedClass}${unselectableClass}${mutedClass}" 
                 style="${mergeScheduleBlockLayoutStyle('position:absolute;inset:2px;', scan)}"
                             ${buildScheduleSessionContextDataAttrs(ev)}
                             data-tip="${escapeHtml(tipLabel)}"
                             data-tip-bg="${escapeHtml(tipStyle.bg)}"
                             data-tip-fg="${escapeHtml(tipStyle.fg)}"
                             data-tip-border="${escapeHtml(tipStyle.border)}"
                             aria-label="${escapeHtml(tipLabel)}"
                             tabindex="0"
                             ${clickHandler}>
                             ${selectionControl}
                             ${buildScheduleEventInfoButtonHtml()}
                             ${statusChip}
                             ${coTeacherBadges}
                             ${buildScheduleDraftBadge(ev)}
                             ${buildScheduleDraftEnrollmentBadge(ev)}
                             <div class="schedule-event-title">${isReportScheduleEvent(ev) ? `${buildReportPriorityMarker(ev)} ` : ''}${escapeHtml(eventTitle)}</div>
                             ${embeddedReportBadges}
                             ${caseBadge ? `<div class="mt-1">${caseBadge}</div>` : ''}
                             <div class="event-meta x-small">
                    ${buildScheduleEventTimeRangeHtml(ev.start, ev.end, ev)}
                                ${makeupBadge}
                             </div>
                             ${soloStudentHtml}
                             ${resizeHandles}
                    </div>
                `;
    }

    function buildScheduleHorizontalCompactBlockInner(ev, layout = {}) {
        const scd = window.ScheduleCompletionDisplay;
        const eventTitle = getScheduleEventCardDisplayTitle(ev);
        const cssClass = scheduleEventRoleClass(ev);
        const scan = scd ? scd.resolveScheduleCompletionScan(ev, sessionStatusMetaMap) : null;
        const embeddedReportsClass = buildScheduleEmbeddedReportsClass(ev);
        const overlapLaneClass = Number(layout?.trackCount || 1) > 1 ? ' is-schedule-overlap-lane' : '';
        const blockClasses = scd
            ? scd.buildScheduleBlockClasses(scan, `event-block ${cssClass}${overlapLaneClass} is-schedule-horizontal-compact ${ev.hasOverlap ? 'border-danger border-2' : ''}${ev.isDraft ? ' is-schedule-draft' : ''}${embeddedReportsClass}`)
            : `event-block ${cssClass}${overlapLaneClass} is-schedule-horizontal-compact ${ev.hasOverlap ? 'border-danger border-2' : ''}${ev.isDraft ? ' is-schedule-draft' : ''}${embeddedReportsClass}`;
        const statusChip = scheduleStatusChip(ev, sessionStatusMetaMap, scan);
        const selectedClass = buildScheduleSessionSelectedClass(ev);
        const unselectableClass = buildScheduleSessionUnselectableClass(ev);
        const mutedClass = buildScheduleClassFilterMutedClass(ev);
        const selectionControl = buildScheduleSelectionControlHtml(ev, { corner: 'top-right' });
        const clickHandler = buildScheduleSessionBlockClickHandler(ev);
        const tipLabel = buildScheduleEventTooltip(ev, sessionStatusMetaMap, scan);
        const tipStyle = scheduleStatusTipStyle(ev, sessionStatusMetaMap);
        const compactStart = formatScheduleCompactClock(ev?.start);
        const compactEnd = formatScheduleCompactClock(ev?.end);
        const compactTime = (!compactEnd || compactEnd === compactStart)
            ? (compactStart || '-')
            : `${compactStart}–${compactEnd}`;
        const soloLabel = scheduleEventShowsOneOnOneStudentName(ev)
            ? resolveScheduleSoloStudentDisplayName(ev)
            : '';
        const draftMark = buildScheduleDraftBadge(ev) || buildScheduleDraftEnrollmentBadge(ev);
        return `
            <div class="${blockClasses}${selectedClass}${unselectableClass}${mutedClass}"
                 style="${mergeScheduleBlockLayoutStyle('position:absolute;inset:1px 1px 1px 1px;', scan)}"
                 ${buildScheduleSessionContextDataAttrs(ev)}
                 data-tip="${escapeHtml(tipLabel)}"
                 data-tip-bg="${escapeHtml(tipStyle.bg)}"
                 data-tip-fg="${escapeHtml(tipStyle.fg)}"
                 data-tip-border="${escapeHtml(tipStyle.border)}"
                 aria-label="${escapeHtml(tipLabel)}"
                 tabindex="0"
                 ${clickHandler}>
                ${selectionControl}
                ${buildScheduleEventInfoButtonHtml()}
                <div class="schedule-horizontal-compact-line1">
                    <span class="schedule-horizontal-compact-time">${escapeHtml(compactTime)}</span>
                    <span class="schedule-horizontal-compact-title">${isReportScheduleEvent(ev) ? `${buildReportPriorityMarker(ev)} ` : ''}${escapeHtml(eventTitle)}</span>
                </div>
                <div class="schedule-horizontal-compact-line2">
                    ${statusChip}
                    ${draftMark}
                    ${soloLabel ? `<span class="schedule-horizontal-compact-student">${escapeHtml(soloLabel)}</span>` : ''}
                </div>
            </div>
        `;
    }

    function buildScheduleHorizontalBlockInner(ev, layout = {}) {
        const scd = window.ScheduleCompletionDisplay;
                const eventTitle = getScheduleEventCardDisplayTitle(ev);
                const cssClass = scheduleEventRoleClass(ev);
                const scan = scd ? scd.resolveScheduleCompletionScan(ev, sessionStatusMetaMap) : null;
                const embeddedReportsClass = buildScheduleEmbeddedReportsClass(ev);
                const overlapLaneClass = Number(layout?.trackCount || 1) > 1 ? ' is-schedule-overlap-lane' : '';
                const blockClasses = scd
            ? scd.buildScheduleBlockClasses(scan, `event-block ${cssClass}${overlapLaneClass} ${ev.hasOverlap ? 'border-danger border-2' : ''}${ev.isDraft ? ' is-schedule-draft' : ''}${embeddedReportsClass}`)
            : `event-block ${cssClass}${overlapLaneClass} ${ev.hasOverlap ? 'border-danger border-2' : ''}${ev.isDraft ? ' is-schedule-draft' : ''}${embeddedReportsClass}`;
                const statusChip = scheduleStatusChip(ev, sessionStatusMetaMap, scan);
                const selectedClass = buildScheduleSessionSelectedClass(ev);
                const unselectableClass = buildScheduleSessionUnselectableClass(ev);
                const mutedClass = buildScheduleClassFilterMutedClass(ev);
                const selectionControl = buildScheduleSelectionControlHtml(ev);
                const makeupBadge = scd ? scd.buildMakeupRequiredBadge(ev, { compact: true }) : '';
                const caseBadge = buildSessionCaseBadgeHtml(ev?.caseSummary);
                const embeddedReportBadges = buildEmbeddedReportBadgesHtml(ev?.embeddedReports);
                const coTeacherBadges = buildScheduleCoTeacherBadgesHtml(ev);
                const clickHandler = buildScheduleSessionBlockClickHandler(ev);
                const tipLabel = buildScheduleEventTooltip(ev, sessionStatusMetaMap, scan);
                const tipStyle = scheduleStatusTipStyle(ev, sessionStatusMetaMap);
                const soloStudentHtml = scheduleSoloStudentHtml(ev);
        return `
                    <div class="${blockClasses}${selectedClass}${unselectableClass}${mutedClass}"
                 style="${mergeScheduleBlockLayoutStyle('position:absolute;inset:2px 2px 2px 2px;', scan)}"
                         ${buildScheduleSessionContextDataAttrs(ev)}
                         data-tip="${escapeHtml(tipLabel)}"
                         data-tip-bg="${escapeHtml(tipStyle.bg)}"
                         data-tip-fg="${escapeHtml(tipStyle.fg)}"
                         data-tip-border="${escapeHtml(tipStyle.border)}"
                         aria-label="${escapeHtml(tipLabel)}"
                         tabindex="0"
                         ${clickHandler}>
                         ${selectionControl}
                         ${buildScheduleEventInfoButtonHtml()}
                         ${statusChip}
                         ${coTeacherBadges}
                         ${buildScheduleDraftBadge(ev)}
                         ${buildScheduleDraftEnrollmentBadge(ev)}
                         <div class="schedule-event-title">${isReportScheduleEvent(ev) ? `${buildReportPriorityMarker(ev)} ` : ''}${escapeHtml(eventTitle)}</div>
                         ${embeddedReportBadges}
                         ${caseBadge ? `<div class="mt-1">${caseBadge}</div>` : ''}
                         <div class="event-meta x-small">
                    ${buildScheduleEventTimeRangeHtml(ev.start, ev.end, ev)}
                            ${makeupBadge}
                         </div>
                         ${soloStudentHtml}
                    </div>
                `;
    }

    function buildSchedulePartialClassReviewTimeHtml(startStr, endStr) {
        const compactStart = formatScheduleCompactClock(startStr);
        const compactEnd = formatScheduleCompactClock(endStr);
        const rangeLabel = formatScheduleClockRange(startStr, endStr);
        if (!compactEnd || compactEnd === compactStart) {
            return `<div class="event-meta session-cal-class-review-time" aria-label="${escapeHtml(rangeLabel)}"><span class="session-cal-class-review-time-line">${escapeHtml(compactStart || '-')}</span></div>`;
        }
        return `<div class="event-meta session-cal-class-review-time" aria-label="${escapeHtml(rangeLabel)}"><span class="session-cal-class-review-time-line">${escapeHtml(compactStart)}–${escapeHtml(compactEnd)}</span></div>`;
    }

    function buildScheduleReviewSessionCardHtml(event, layout = {}) {
        const isDraft = event.isStaged === true;
        const ev = isDraft ? { ...event, isDraft: true } : event;
        const list = layout.mode === 'singleDay';
        const canSelectSaved = !layout.readOnly && layout.savedSelection === true;
        const draftMenu = isDraft && !layout.readOnly ? global.ScheduleDraftSessionMenu : null;
        const scd = window.ScheduleCompletionDisplay;
        const scan = scd?.resolveScheduleCompletionScan(ev, sessionStatusMetaMap);
        const base = list ? 'session-day-card session-cal-class-review-list-card' : 'vertical-event-block';
        const classes = [base, scheduleEventRoleClass(ev), 'is-partial-class-review-compact'];
        if (layout.readOnly) classes.push('is-review-read-only');
        if (Number(layout.trackCount || 1) > 1) classes.push('is-schedule-overlap-lane');
        if (isDraft) {
            classes.push(list ? 'is-staged' : 'session-enrollment-block is-staged');
            if (draftMenu?.isDraftSelected?.(ev)) classes.push('is-session-selected is-draft-selected');
        } else if (canSelectSaved) {
            classes.push(buildScheduleSessionSelectedClass(ev), buildScheduleSessionUnselectableClass(ev), buildScheduleClassFilterMutedClass(ev));
        }
        const baseClasses = classes.filter(Boolean).join(' ');
        const blockClasses = scd ? scd.buildScheduleBlockClasses(scan, baseClasses) : baseClasses;
        const selection = draftMenu?.buildDraftSelectHtml?.(ev)
            || (canSelectSaved ? buildScheduleSelectionControlHtml(ev, { corner: 'top-right' }) : '');
        const resize = draftMenu && !list ? buildScheduleDraftResizeHandlesHtml() : '';
        const draftLabel = isDraft ? `<span class="session-block-status${list ? ' session-block-status-inline' : ''}">Staged</span>` : '';
        const enrollmentStatusLabel = !isDraft && layout.enrollmentDeleteReview && (ev.statusLabel || ev.status)
            ? `<span class="session-block-status${list ? ' session-block-status-inline' : ''}">${escapeHtml(ev.statusLabel || ev.status)}</span>`
            : '';
        const draftEnrollment = draftMenu?.buildScheduleDraftEnrollmentBadge?.(ev) || '';
        const studentLabel = scheduleEventShowsOneOnOneStudentName(ev) ? resolveScheduleSoloStudentDisplayName(ev) : '';
        const tipLabel = buildScheduleEventTooltip(ev, sessionStatusMetaMap, scan);
        const tipStyle = scheduleStatusTipStyle(ev, sessionStatusMetaMap);
        const style = mergeScheduleBlockLayoutStyle(list ? '' : 'position:absolute;inset:2px;', scan);
        let sessionAttrs = '';
        if (!layout.readOnly) {
            sessionAttrs = !isDraft && canSelectSaved
                ? buildScheduleSessionContextDataAttrs(ev)
                : `data-session-id="${escapeHtml(ev.sessionId)}"`;
            if (isDraft) sessionAttrs += ' data-session-kind="staged"';
        }
        return `
            <div class="${blockClasses}" style="${style}" ${sessionAttrs}
                 data-tip="${escapeHtml(tipLabel)}"
                 data-tip-bg="${escapeHtml(tipStyle.bg)}"
                 data-tip-fg="${escapeHtml(tipStyle.fg)}"
                 data-tip-border="${escapeHtml(tipStyle.border)}"
                 aria-label="${escapeHtml(tipLabel)}"
                 ${layout.readOnly ? `title="${escapeHtml(tipLabel)}"` : ''}
                 ${layout.readOnly ? '' : 'tabindex="0"'}>
                 ${selection}${resize}${draftLabel}${enrollmentStatusLabel}${draftEnrollment}
                 ${buildSchedulePartialClassReviewTimeHtml(ev.start, ev.end)}
                 ${studentLabel ? `<div class="schedule-event-title session-cal-class-review-student">${escapeHtml(studentLabel)}</div>` : ''}
            </div>
        `;
    }

    function buildSchedulePositionedBlockHtml(ev, layout = {}) {
        const mode = String(layout?.mode || '').trim();
        if (mode === 'timeline' && layout?.horizontalTimelineCompact === true) {
            return buildScheduleHorizontalCompactBlockInner(ev, layout);
        }
        if (mode === 'timeline') return buildScheduleHorizontalBlockInner(ev, layout);
        return buildScheduleVerticalBlockInner(ev, layout);
    }

    function renderTimelineView(eventsByDate, container) {
        if (!scheduleCalendarCore?.renderHorizontalWeekGrid) {
            container.innerHTML = `<div class="alert alert-warning">Calendar layout is unavailable.</div>`;
            return false;
        }
        const horizontalFortnight = shouldUseAdminFortnightRangeLayout('timeline');
        applyScheduleWeekGridHostSize(
            container,
            horizontalFortnight ? estimateAdminFortnightRowCount() : estimateScheduleWeekCountForRange(),
            'timeline'
        );
        const preparedEventsByDate = prepareEventsByDateForTimelineGrid(eventsByDate);
        const renderOptions = buildScheduleWeekGridRenderOptions('timeline');
        if (horizontalFortnight) {
            renderOptions.horizontalTimelineCompact = true;
            const fittedStep = computeAdminHorizontalFortnightTrackStep(preparedEventsByDate, renderOptions);
            renderOptions.timelineTrackStep = fittedStep;
            scheduleState.adminHorizontalFortnightTrackStep = fittedStep;
        } else {
            scheduleState.adminHorizontalFortnightTrackStep = null;
        }
        return scheduleCalendarCore.renderHorizontalWeekGrid(preparedEventsByDate, container, null, renderOptions);
    }

    function renderVerticalTimelineView(eventsByDate, container) {
        if (!scheduleCalendarCore?.renderVerticalWeekGrid) {
            container.innerHTML = `<div class="alert alert-warning">Calendar layout is unavailable.</div>`;
            return false;
        }
        const verticalFortnight = shouldUseAdminFortnightRangeLayout('verticalTimeline');
        applyScheduleWeekGridHostSize(
            container,
            verticalFortnight ? estimateAdminFortnightRowCount() : estimateScheduleWeekCountForRange(),
            'verticalTimeline'
        );
        const preparedEventsByDate = prepareEventsByDateForTimelineGrid(eventsByDate);
        return scheduleCalendarCore.renderVerticalWeekGrid(preparedEventsByDate, container, null, buildScheduleWeekGridRenderOptions('verticalTimeline'));
    }

    function formatScheduleCompactClock(timeStr) {
        return formatScheduleCardClockTime(timeStr);
    }

    function sortScheduleDayEvents(events) {
        return (Array.isArray(events) ? events : []).slice().sort((a, b) => {
            const startA = String(a?.start || '');
            const startB = String(b?.start || '');
            if (startA !== startB) return startA.localeCompare(startB);
            return getEventTitle(a).localeCompare(getEventTitle(b));
        });
    }

    function buildCalendarSessionChipHtml(event, scd, statusMap) {
        const scan = scd?.resolveScheduleCompletionScan
            ? scd.resolveScheduleCompletionScan(event, statusMap)
            : null;
        const stateClass = event?.hasOverlap
            ? 'is-conflict'
            : (isLeaveEvent(event)
                ? 'is-leave'
                : (scan?.isComplete ? 'is-complete' : 'is-pending'));
        const compactStart = formatScheduleCompactClock(event?.start);
        const compactEnd = formatScheduleCompactClock(event?.end);
        const timeLabel = compactEnd && compactEnd !== compactStart
            ? `${compactStart}–${compactEnd}`
            : (compactStart || '-');
        const makeupMark = scd?.isMakeupRequiredDisplayEvent && scd.isMakeupRequiredDisplayEvent(event)
            ? '<span class="cal-session-makeup">M</span>'
            : '';
        const tooltip = buildScheduleEventTooltip(event, statusMap, scan);
        const contextAttrs = buildScheduleSessionContextDataAttrs(event);
        const mutedClass = buildScheduleClassFilterMutedClass(event);
        return `<div class="cal-session-chip ${stateClass}${mutedClass}" style="${escapeHtml(scan?.badgeStyle || '')}" ${contextAttrs} data-tip="${escapeHtml(tooltip)}" title="${escapeHtml(tooltip)}"><span class="cal-session-time">${escapeHtml(timeLabel)}${makeupMark}</span>${buildScheduleEventInfoButtonHtml()}</div>`;
    }

    function buildCalendarDaySessionsHtml(dayEvents, scd, statusMap, maxVisible = 4) {
        const sorted = sortScheduleDayEvents(dayEvents);
        if (!sorted.length) return '';
        const visible = sorted.slice(0, maxVisible);
        const overflow = sorted.length - visible.length;
        const chips = visible.map((event) => buildCalendarSessionChipHtml(event, scd, statusMap)).join('');
        const more = overflow > 0 ? `<div class="cal-session-more">+${overflow}</div>` : '';
        return `<div class="cal-day-sessions">${chips}${more}</div>`;
    }

    function renderCalendarView(eventsByDate, startStr, endStr, container) {
        const scd = window.ScheduleCompletionDisplay;
        let current = new Date(startStr + 'T00:00:00');
        current.setDate(1); 
        
        const end = new Date(endStr + 'T00:00:00');
        end.setMonth(end.getMonth() + 1);
        end.setDate(0); 

        let html = '<div class="schedule-month-stack">';
        while (current <= end) {
            const year = current.getFullYear();
            const month = current.getMonth();
            const monthName = current.toLocaleString('default', { month: 'long', year: 'numeric' });
            const firstDayIndex = new Date(year, month, 1).getDay(); 
            const daysInMonth = new Date(year, month + 1, 0).getDate();
            html += `
                <div class="schedule-month-card">
                    <div class="card shadow-sm border-0 h-100">
                        <div class="card-header text-white text-center fw-bold py-2">${escapeHtml(monthName)}</div>
                        <div class="card-body p-2 p-md-3">
                            <div class="cal-grid">
            `;
            ['S','M','T','W','T','F','S'].forEach(d => html += `<div class="text-center x-small fw-bold text-muted mb-1">${d}</div>`);
            for(let i=0; i<firstDayIndex; i++) html += `<div class="cal-day empty"></div>`;
            
            for(let d=1; d<=daysInMonth; d++) {
                const dateStr = `${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
                const dayEvents = eventsByDate[dateStr] || [];
                const hasConflict = dayEvents.some(e => e.hasOverlap);
                const hasLeave = dayEvents.some(e => isLeaveEvent(e));
                const count = dayEvents.length;
                const reportMarker = dayEvents.some(isReportScheduleEvent) ? buildReportPriorityMarker(dayEvents.find(isReportScheduleEvent)) : '';
                let classes = 'cal-day ';
                
                if (hasConflict) {
                    classes += 'conflict';
                } else if (hasLeave) {
                    classes += 'leave';
                } else if (count > 0) {
                    classes += 'active';
                } else {
                    classes += 'empty';
                }
                if (isScheduleHolidayDate(dateStr)) {
                    classes += ' holiday';
                }

                const sessionsHtml = count > 0
                    ? buildCalendarDaySessionsHtml(dayEvents, scd, sessionStatusMetaMap)
                    : '';

                html += `<div class="${classes}" data-date="${dateStr}" title="${count} session${count === 1 ? '' : 's'} scheduled">
                            <div class="cal-day-head">
                                ${reportMarker}<span class="cal-day-number">${d}</span>
                            </div>
                            ${sessionsHtml}
                         </div>`;
            }

            html += `</div></div></div></div>`;
            current.setMonth(current.getMonth() + 1);
        }
        
        html += '</div>';
        container.innerHTML = html;
    }

    document.getElementById('visualDisplayArea').addEventListener('click', (e) => {
        const expandWeekTime = e.target.closest('[data-schedule-week-expand-time]');
        if (expandWeekTime) {
            e.preventDefault();
            e.stopPropagation();
            const weekStart = expandWeekTime.getAttribute('data-week-start') || '';
            if (weekStart) expandScheduleWeekTimelineOverride(weekStart);
            return;
        }
        const resetWeekTime = e.target.closest('[data-schedule-week-reset-time]');
        if (resetWeekTime) {
            e.preventDefault();
            e.stopPropagation();
            const weekStart = resetWeekTime.getAttribute('data-week-start') || '';
            if (weekStart) resetScheduleWeekTimelineOverride(weekStart);
            return;
        }
        if (scheduleState.suppressGridClick) {
            scheduleState.suppressGridClick = false;
            return;
        }
        if (e.target.closest('.event-block, .vertical-event-block')) return; 

        const dayEl = e.target.closest('.cal-day.active, .cal-day.conflict, .cal-day.leave');
        if (dayEl) {
            const dateStr = dayEl.getAttribute('data-date');
            if (dateStr) {
                document.getElementById('sch_startDate').value = dateStr;
                document.getElementById('sch_endDate').value = dateStr;
                clearLoadedSchedules();
                scheduleState.viewMode = 'verticalTimeline';
                loadActiveSchedulePerson();
            }
        }
    });

    const scheduleTipEl = document.createElement('div');
    scheduleTipEl.className = 'sch-event-tip';
    scheduleTipEl.setAttribute('role', 'tooltip');
    scheduleTipEl.hidden = true;
    document.body.appendChild(scheduleTipEl);
    let scheduleTipAnchor = null;

    const hideScheduleTip = () => {
        scheduleTipEl.classList.remove('is-visible', 'is-below');
        scheduleTipEl.hidden = true;
        scheduleTipAnchor = null;
    };
    const showScheduleTip = (target) => {
        if (document.body.classList.contains('is-schedule-draft-moving')) {
            hideScheduleTip();
            return;
        }
        const label = String(target?.getAttribute('data-tip') || '').trim();
        if (!label) {
            hideScheduleTip();
            return;
        }
        const tipBg = target.getAttribute('data-tip-bg') || '#0f172a';
        const tipFg = target.getAttribute('data-tip-fg') || '#ffffff';
        const tipBorder = target.getAttribute('data-tip-border') || tipBg;
        const parts = (label.includes('\n') ? label.split('\n') : label.split(' | '))
            .map((part) => String(part || '').trim())
            .filter(Boolean);
        scheduleTipEl.innerHTML = parts.map((part, index) => {
            const isDate = /^Date:/i.test(part);
            return `<span class="sch-tip-line${index > 0 ? ' sch-tip-sub' : ''}${isDate ? ' sch-tip-date' : ''}">${escapeHtml(part)}</span>`;
        }).join('');
        scheduleTipEl.style.background = tipBg;
        scheduleTipEl.style.color = tipFg;
        scheduleTipEl.style.borderColor = tipBorder;
        scheduleTipEl.style.setProperty('--sch-tip-arrow', tipBg);
        scheduleTipEl.hidden = false;
        scheduleTipEl.classList.remove('is-below');
        const rect = target.getBoundingClientRect();
        let left = rect.left + (rect.width / 2);
        const tipWidth = scheduleTipEl.offsetWidth || 160;
        const tipHeight = scheduleTipEl.offsetHeight || 80;
        const pad = 10;
        left = Math.max(pad + tipWidth / 2, Math.min(left, window.innerWidth - pad - tipWidth / 2));
        scheduleTipEl.style.left = `${left}px`;
        if ((rect.top - tipHeight - 14) < pad) {
            scheduleTipEl.classList.add('is-below');
            scheduleTipEl.style.top = `${Math.min(window.innerHeight - pad - tipHeight, rect.bottom)}px`;
        } else {
            scheduleTipEl.style.top = `${Math.max(8, rect.top)}px`;
        }
        scheduleTipEl.classList.add('is-visible');
        scheduleTipAnchor = target;
    };

    const shouldUseScheduleHoverTips = () => {
        if (window.matchMedia('(hover: none)').matches) return false;
        if (window.matchMedia('(max-width: 767.98px)').matches) return false;
        return true;
    };

    const SCHEDULE_TIP_TARGET_SELECTOR = [
        '#visualDisplayArea .event-block[data-tip]',
        '#visualDisplayArea .vertical-event-block[data-tip]',
        '#visualDisplayArea .cal-session-chip[data-tip]',
        '#sessionEnrollmentCalendarHost .event-block[data-tip]',
        '#sessionEnrollmentCalendarHost .vertical-event-block[data-tip]',
        '#sessionEnrollmentCalendarHost .session-day-card[data-tip]'
    ].join(', ');

    function handleScheduleSessionSelectionClick(event) {
        if (!canSelectAnyPerson) return false;
        const input = event.target.closest('[data-schedule-session-select]');
        const label = event.target.closest('.schedule-session-select:not(.schedule-draft-select)');
        const card = event.target.closest('[data-schedule-session-key]');
        if (!input && !label && !card) return false;
        if (countActiveDraftSelectedSessions() > 0) {
            event.preventDefault();
            event.stopPropagation();
            if (typeof uiAlert === 'function') {
                uiAlert('Clear staged session selections before selecting saved sessions.', 'Saved session selection', { icon: 'info' });
            }
            return true;
        }
        event.preventDefault();
        event.stopPropagation();
        scheduleAdminUi?.anchorSession?.(card?.dataset.sessionDate);
        const checkbox = input || label?.querySelector('[data-schedule-session-select]') || card?.querySelector('[data-schedule-session-select]');
        const key = String((checkbox?.getAttribute('data-session-key') || card?.getAttribute('data-schedule-session-key') || '')).trim();
        const isWorkKey = isWorkSessionSelectionKey(key);
        const classId = String(checkbox?.getAttribute('data-session-class-id') || scheduleSessionClassIdFromKey(key)).trim();
        const activityId = String(checkbox?.getAttribute('data-session-activity-id') || scheduleSessionActivityIdFromKey(key)).trim();
        const selectionSet = getActiveScheduleSelectionSet();
        if (!key || checkbox?.disabled) return true;
        const selectedClassId = activeScheduleSelectedClassId();
        const selectedActivityId = activeScheduleSelectedActivityId();
        if (!selectionSet.has(key)) {
            if (isWorkKey && selectedActivityId && selectedActivityId !== activityId) return true;
            if (!isWorkKey && selectedClassId && selectedClassId !== classId) return true;
        }
        const nextChecked = !selectionSet.has(key);
        if (nextChecked) {
            if (isWorkKey) {
                Array.from(selectionSet).forEach((token) => {
                    if (!isWorkSessionSelectionKey(token)) selectionSet.delete(token);
                });
            } else {
                Array.from(selectionSet).forEach((token) => {
                    if (isWorkSessionSelectionKey(token)) selectionSet.delete(token);
                });
            }
            selectionSet.add(key);
        } else {
            selectionSet.delete(key);
        }
        refreshScheduleActiveView();
        return true;
    }

    const visualArea = document.getElementById('visualDisplayArea');
    const sessionCalendarHost = document.getElementById('sessionEnrollmentCalendarHost');
    visualArea.addEventListener('click', (event) => {
        const infoBtn = event.target.closest('.schedule-event-info-btn');
        if (infoBtn) {
            event.preventDefault();
            event.stopPropagation();
            const block = infoBtn.closest('.event-block[data-tip], .vertical-event-block[data-tip], .cal-session-chip[data-tip]');
            if (!block) return;
            if (scheduleTipAnchor === block && scheduleTipEl.classList.contains('is-visible')) {
                hideScheduleTip();
                return;
            }
            showScheduleTip(block);
            return;
        }
        const draftInput = event.target.closest('[data-schedule-draft-select]');
        const draftLabel = event.target.closest('.schedule-draft-select');
        if (draftInput || draftLabel) {
            if (!isScheduleOnScreenManageEnabled()) return;
            event.preventDefault();
            event.stopPropagation();
            const checkbox = draftInput || draftLabel?.querySelector('[data-schedule-draft-select]');
            const sessionId = String(checkbox?.getAttribute('data-draft-session-id') || '').trim();
            if (!sessionId) return;
            toggleDraftSessionSelection(sessionId);
            return;
        }
        if (!canSelectAnyPerson) {
            const savedEvent = resolveScheduleContextEventFromTarget(event.target)
                || resolveWorkSessionEventFromTarget(event.target);
            if (!savedEvent) return;
            const manageUrl = buildSessionManagerUrlForEvent(savedEvent);
            if (!manageUrl) return;
            event.preventDefault();
            event.stopPropagation();
            window.open(manageUrl, '_blank', 'noopener');
            return;
        }
        if (handleScheduleSessionSelectionClick(event)) return;
    }, true);
    if (sessionCalendarHost) {
        sessionCalendarHost.addEventListener('click', (event) => {
            const infoBtn = event.target.closest('.schedule-event-info-btn');
            if (infoBtn) {
                event.preventDefault();
                event.stopPropagation();
                const block = infoBtn.closest('[data-tip]');
                if (!block) return;
                if (scheduleTipAnchor === block && scheduleTipEl.classList.contains('is-visible')) {
                    hideScheduleTip();
                    return;
                }
                showScheduleTip(block);
                return;
            }
            if (handleScheduleSessionSelectionClick(event)) return;
        }, true);
    }
    document.addEventListener('pointerover', (event) => {
        if (!shouldUseScheduleHoverTips()) return;
        const target = event.target.closest(SCHEDULE_TIP_TARGET_SELECTOR);
        if (!target) return;
        showScheduleTip(target);
    });
    document.addEventListener('pointerout', (event) => {
        const target = event.target.closest(SCHEDULE_TIP_TARGET_SELECTOR);
        if (!target) return;
        const next = event.relatedTarget;
        if (next && target.contains(next)) return;
        hideScheduleTip();
    });
    document.addEventListener('focusin', (event) => {
        const target = event.target.closest(SCHEDULE_TIP_TARGET_SELECTOR);
        if (target) showScheduleTip(target);
    });
    document.addEventListener('focusout', (event) => {
        const target = event.target.closest(SCHEDULE_TIP_TARGET_SELECTOR);
        if (!target) return;
        const next = event.relatedTarget;
        if (next && target.contains(next)) return;
        hideScheduleTip();
    });
    bindScheduleSessionContextMenu();
    bindScheduleDraftSessionContextMenu();
    window.addEventListener('scroll', hideScheduleTip, true);
    window.addEventListener('resize', hideScheduleTip);
    bindScheduleGridResizeObserver();

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            stopScheduleAutoRefresh();
            return;
        }
        markScheduleDataStaleAfterReturn();
        if (scheduleState.loadedPersonIds.has(scheduleState.activePersonId || '')) {
            startScheduleAutoRefresh();
            pollScheduleVersionForActivePerson();
            if (scheduleState.remoteUpdatePending && !scheduleState.remoteUpdateModalDismissed) {
                void promptScheduleRemoteUpdateIfNeeded();
            }
        }
    });
    window.addEventListener('pageshow', (event) => {
        if (!event.persisted) return;
        markScheduleDataStaleAfterReturn();
        if (scheduleState.loadedPersonIds.has(scheduleState.activePersonId || '')) {
            startScheduleAutoRefresh();
            pollScheduleVersionForActivePerson();
            if (scheduleState.remoteUpdatePending && !scheduleState.remoteUpdateModalDismissed) {
                void promptScheduleRemoteUpdateIfNeeded();
            }
        }
    });
    window.addEventListener('beforeunload', stopScheduleAutoRefresh);

    document.addEventListener('hidden.bs.modal', () => {
        if (!scheduleState.remoteUpdatePending || scheduleState.remoteUpdateModalDismissed) return;
        if (!isScheduleAutoChangeDetectorEnabled()) return;
        if (isScheduleRemoteUpdatePromptBlocked()) return;
        void promptScheduleRemoteUpdateIfNeeded();
    });

    // --- 3. Deep Link / Saved Workspace Auto-Loader ---
    function applyInitialScheduleDateRange(savedPrefs, prefillStartDate, prefillEndDate, prefillDate) {
        // Explicit link dates apply to this visit. A person-only link keeps the saved range.
        if (prefillStartDate && prefillEndDate) {
            setDateRangeFromIso(prefillStartDate, prefillEndDate);
        } else if (prefillDate) {
            if (canSelectAnyPerson) applyDefaultAdminTwoWeekRange(normalizeScheduleToolbarDateIso(prefillDate));
            else {
                const range = scheduleCalendarCore.computeViewRange('week', normalizeScheduleToolbarDateIso(prefillDate));
                setDateRangeFromIso(range.startDate, range.endDate);
            }
        } else if (savedPrefs.startDate && savedPrefs.endDate && savedPrefs.startDate <= savedPrefs.endDate) {
            setDateRangeFromIso(savedPrefs.startDate, savedPrefs.endDate);
        } else if (canSelectAnyPerson) {
            applyDefaultAdminTwoWeekRange();
        } else {
            applyDefaultWeekRange();
        }
    }

    async function initializeScheduleViewer() {
        migrateScheduleAutoChangeDetectorFromLocalStorage();
        if (typeof restoreScheduleDraftBackup === 'function') restoreScheduleDraftBackup();

        const urlParams = new URLSearchParams(window.location.search);
        const prefillId = canSelectAnyPerson ? urlParams.get('personId') : initialLockedPersonId;
        const prefillName = canSelectAnyPerson ? urlParams.get('personName') : initialLockedPersonName;
        const prefillDate = urlParams.get('date');
        const prefillStartDate = urlParams.get('startDate');
        const prefillEndDate = urlParams.get('endDate');
        const prefillRole = urlParams.get('role');
        const initialRoleEl = document.getElementById('sch_role');
        if (canSelectAnyPerson && prefillRole && initialRoleEl && Array.from(initialRoleEl.options).some((option) => option.value === prefillRole)) {
            initialRoleEl.value = prefillRole;
        }

        const hasUrlPerson = canSelectAnyPerson && Boolean(String(prefillId || '').trim());
        const savedPrefs = initialScheduleViewerPrefs;
        applyInitialScheduleDateRange(savedPrefs, prefillStartDate, prefillEndDate, prefillDate);

        if (hasUrlPerson || !canSelectAnyPerson) {
            if (prefillId) {
                addSchedulePerson({
                    id: prefillId,
                    personId: prefillId,
                    displayName: prefillName || prefillId,
                    availableRoles: canSelectAnyPerson ? [] : initialScheduleRoles
                }, {
                    activate: true,
                    selectedRole: selectedScheduleRole() || (canSelectAnyPerson && prefillRole) || initialDefaultRole,
                    suppressWorkspaceAutoPersist: true
                });
            }
            refreshScheduleViewWithHolidays();
            if (prefillId) await loadActiveSchedulePerson();
            return;
        }

        const savedPersons = Array.isArray(savedPrefs.persons) ? savedPrefs.persons : [];
        for (const entry of savedPersons) {
            addSchedulePerson({
                ...entry,
                personId: entry.id,
                displayName: entry.name || entry.id
            }, {
                selectedRole: entry.selectedRole || '',
                activate: entry.id === savedPrefs.activePersonId,
                suppressWorkspaceAutoPersist: true
            });
        }

        refreshScheduleViewWithHolidays();
        if (scheduleState.persons.length) await loadAllSavedSchedulePersons();
    }

    if (canDragCreateSessions && typeof global.MasterScheduleDraftSaveOrchestrator?.install === 'function') {
        const draftSaveOrchestratorExports = global.MasterScheduleDraftSaveOrchestrator.install({
            fetchWithScheduleTimeout,
            SCHEDULE_COMMIT_STAGED_API,
            SCHEDULE_COMMIT_STAGED_PRECHECK_API,
            SCHEDULE_VALIDATE_PENDING_ENROLL_API,
            SCHEDULE_EXECUTE_PENDING_ENROLL_API,
            scheduleState,
            uiAlert,
            uiConfirm,
            escapeHtml,
            activeSchedulePerson,
            getScheduleRange,
            selectedScheduleRole,
            appendSavedClassSessionsToState,
            acknowledgeLocalScheduleMutation,
            getActiveDraftSelectionSet,
            schedulePersistDraftBackup: () => { if (canDragCreateSessions) schedulePersistDraftBackup(); },
            clearScheduleDraftBackup,
            countAllPendingDraftSessions,
            getPendingEnrollStudentsForClass,
            replacePendingEnrollStudentsForClass,
            resolveScheduleClassDisplayLabel,
            getPendingEnrollMetaForClass,
            refreshScheduleAfterEnrollmentPipelineApply
        });
        if (draftSaveOrchestratorExports?.runSelectedDraftSave) {
            global.MasterScheduleDraftSaveOrchestrator.runSelectedDraftSave = draftSaveOrchestratorExports.runSelectedDraftSave;
        }
        if (typeof draftSaveOrchestratorExports?.commitSessionsForClass === 'function') {
            commitStagedSessionsForClass = draftSaveOrchestratorExports.commitSessionsForClass;
        }
    }
    if (canDragCreateSessions && typeof global.MasterScheduleDraftSaveWork?.install === 'function') {
        global.MasterScheduleDraftSaveWork.install({
            scheduleState,
            uiAlert,
            uiConfirm,
            escapeHtml,
            showBootstrapModal: showScheduleBootstrapModal,
            hideBootstrapModal: hideScheduleBootstrapModal,
            activeSchedulePerson,
            getPendingEnrollStudentsForClass,
            getPendingEnrollMetaForClass,
            resolveScheduleClassDisplayLabel,
            removePendingEnrollStudentAt,
            refreshScheduleViewWithHolidays,
            syncPartialModalFromTimelineDrafts,
            runSelectedDraftSave: global.MasterScheduleDraftSaveOrchestrator?.runSelectedDraftSave
        });
    }
    async function ensureEnrollTools() {
        if (global.MasterScheduleEnrollStudents) return true;
        const [installer, styles] = await Promise.all([loadEnrollment(), loadAdminStyles(adminAssets?.pickerCss)]);
        if (!installer || !styles) {
            await uiAlert('Enrollment tools could not load. Please retry.', 'Enrollment', { icon: 'warning' });
            return false;
        }
        if (!global.MasterScheduleEnrollStudents) installEnrollment();
        return true;
    }
    if (canSelectAnyPerson) {
        bindEnrollStudentsRail(async () => {
            if (await ensureEnrollTools()) return enrollStudentsRailHandler();
        });
        bindClaimNumbersRail(async () => {
            if (await ensureEnrollTools()) return claimNumbersRailHandler();
        });
    }
    function installEnrollment() {
        global.installMasterScheduleEnrollStudents({
            uiAlert,
            uiConfirm,
            escapeHtml,
            showBootstrapModal: showScheduleBootstrapModal,
            hideBootstrapModal: hideScheduleBootstrapModal,
            bindEnrollStudentsRail,
            bindClaimNumbersRail,
            countActiveScheduleSelectedSessions,
            countActiveDraftSelectedSessions,
            getSelectedSavedClassSessionEvents,
            getSelectedDraftEvents,
            setPendingEnrollStudentsForClass: appendPendingEnrollStudentForClass,
            setPendingEnrollMetaForClass,
            getPendingEnrollStudentsForClass,
            getPendingEnrollMetaForClass,
            resolveScheduleClassDisplayLabel,
            replacePendingEnrollStudentsForClass,
            removePendingEnrollStudentAt,
            clearPendingEnrollStudentsForClass,
            refreshScheduleViewWithHolidays,
            syncPartialModalFromTimelineDrafts,
            schedulePersistDraftBackup: () => { if (canDragCreateSessions) schedulePersistDraftBackup(); },
            applyScheduleSessionChangesInView,
            showLoading: (options) => {
                if (typeof global.showLoading === 'function') return global.showLoading(options);
                return null;
            },
            hideLoading: (token) => {
                if (typeof global.hideLoading === 'function') global.hideLoading(token ?? { force: true });
            },
            activeSchedulePerson,
            getScheduleRange,
            openScheduleClassPickerForEnroll,
            prepareScheduleTeacherForAvailabilityEnroll,
            openScheduleStageModalForClass,
            openTeacherAvailabilityStagedReview,
            openTeacherAvailabilityTpsaStageFlow,
            commitStagedSessionsForClass: (...args) => (
                typeof commitStagedSessionsForClass === 'function' ? commitStagedSessionsForClass(...args) : Promise.resolve({ createdCount: 0 })
            ),
            linkClassOnlyPendingEnrollmentsToStagedSessions,
            countActivePersonDraftSessions,
            scheduleState,
            SCHEDULE_COMMIT_STAGED_PRECHECK_API,
            reloadUnsavedWorkspacePersonSchedules
        });
    }
    if (canAssignSessionReports && typeof global.installMasterScheduleAssignReport === 'function') {
        global.installMasterScheduleAssignReport({
            loadReportClient,
            uiAlert,
            escapeHtml,
            hideScheduleSessionContextMenu,
            getScheduleSessionContextEvent: () => scheduleSessionContextEvent,
            applyScheduleSessionChangesInView
        });
    }
    if (canManageActivityAssignees && typeof global.installMasterScheduleManageActivities === 'function') {
        global.installMasterScheduleManageActivities({
            uiAlert,
            uiConfirm,
            escapeHtml,
            getConfig: readMasterScheduleViewerConfig,
            bindManageActivitiesRail,
            activeSchedulePerson,
            getScheduleRange,
            refreshScheduleActiveView,
            refreshScheduleAfterManageActivitySave,
            acknowledgeLocalScheduleMutation,
            applyScheduleSessionChangesInView,
            mergeActivityScheduleEvents: mergePersonScheduleEventsIntoState,
            showLoading: (options) => {
                if (typeof global.showLoading === 'function') return global.showLoading(options);
                return null;
            },
            hideLoading: (token) => {
                if (typeof global.hideLoading === 'function') global.hideLoading(token ?? { force: true });
            },
            collectHolidayDatesForRange: async (startDate, endDate) => {
                if (!window.SessionEnrollmentCalendarModal?.collectHolidayDatesForRange) {
                    await ensureSessionEnrollmentCalendarApi?.();
                }
                if (window.SessionEnrollmentCalendarModal?.collectHolidayDatesForRange) {
                    return window.SessionEnrollmentCalendarModal.collectHolidayDatesForRange(startDate, endDate);
                }
                return [];
            },
            ensureSessionEnrollmentCalendarApi,
            bindSessionEnrollmentCalendarStackRaise
        });
    }
    if (canSelectAnyPerson && typeof global.installMasterScheduleManageEnrollment === 'function') {
        global.installMasterScheduleManageEnrollment({
            uiAlert,
            escapeHtml,
            showBootstrapModal: showScheduleBootstrapModal,
            hideBootstrapModal: hideScheduleBootstrapModal,
            bindManageEnrollmentRail,
            countActiveScheduleSelectedSessions,
            countActiveDraftSelectedSessions,
            getSelectedSavedClassSessionEvents,
            scheduleEventIsRollingOneOnOneClassSession,
            openSessionEnrollmentCalendar,
            openScheduleClassPickerForEnroll,
            showLoading: (options) => {
                if (typeof global.showLoading === 'function') return global.showLoading(options);
                return null;
            },
            hideLoading: (token) => {
                if (typeof global.hideLoading === 'function') global.hideLoading(token ?? { force: true });
            },
            refreshScheduleAfterEnrollmentChange: async () => {
                if (typeof refreshScheduleViewWithHolidays === 'function') {
                    await refreshScheduleViewWithHolidays();
                } else if (typeof applyScheduleSessionChangesInView === 'function') {
                    applyScheduleSessionChangesInView();
                }
            }
        });
    }
    function installAdjustment() {
        global.installMasterScheduleOneOnOneEnrollmentAdjust({
            uiAlert,
            uiConfirm,
            showMessageModal: typeof global.showMessageModal === 'function' ? global.showMessageModal.bind(global) : null,
            escapeHtml,
            showBootstrapModal: showScheduleBootstrapModal,
            hideBootstrapModal: hideScheduleBootstrapModal,
            showLoading: typeof global.showLoading === 'function' ? global.showLoading.bind(global) : null,
            updateLoading: typeof global.updateLoading === 'function' ? global.updateLoading.bind(global) : null,
            hideLoading: typeof global.hideLoading === 'function' ? global.hideLoading.bind(global) : null,
            refreshScheduleViewWithHolidays,
            reloadLoadedSchedulePersons,
            applyScheduleSessionChangesInView,
            sessionEnrollmentStageModal: global.SessionEnrollmentStageModal,
            canDeleteClassSessions,
            renderBulkSessionDeletePreviewHtml,
            renderBulkSessionDeleteSummaryHtml,
            openScheduleClassPickerForCallback: openScheduleClassPickerForEnroll,
            openSessionEnrollmentCalendar
        });
    }
    if (canSelectAnyPerson && typeof global.installMasterScheduleMoveSessions === 'function') {
        global.installMasterScheduleMoveSessions({
            uiAlert,
            escapeHtml,
            showBootstrapModal: showScheduleBootstrapModal,
            hideBootstrapModal: hideScheduleBootstrapModal,
            bindMoveSessionsRail,
            countActiveScheduleSelectedSessions,
            countActiveDraftSelectedSessions,
            getSelectedSavedClassSessionEvents,
            refreshScheduleViewWithHolidays,
            applyScheduleSessionChangesInView,
            reloadLoadedSchedulePersons
        });
    }
    if (canSelectAnyPerson && typeof global.installMasterScheduleMergeSessions === 'function') {
        global.installMasterScheduleMergeSessions({
            uiAlert,
            uiConfirm,
            escapeHtml,
            showBootstrapModal: showScheduleBootstrapModal,
            hideBootstrapModal: hideScheduleBootstrapModal,
            hideScheduleSessionContextMenu,
            getScheduleSessionContextEvent: () => scheduleSessionContextEvent,
            bindMergeSessionsRail,
            countActiveScheduleSelectedSessions,
            countActiveDraftSelectedSessions,
            getSelectedSavedClassSessionEvents,
            refreshScheduleViewWithHolidays,
            applyScheduleSessionChangesInView
        });
    }
    if (canSelectAnyPerson && typeof global.installMasterScheduleTakeOverSessions === 'function') {
        global.installMasterScheduleTakeOverSessions({
            uiAlert,
            uiConfirm,
            escapeHtml,
            showBootstrapModal: showScheduleBootstrapModal,
            hideBootstrapModal: hideScheduleBootstrapModal,
            hideScheduleSessionContextMenu,
            getScheduleSessionContextEvent: () => scheduleSessionContextEvent,
            bindTakeOverSessionsRail,
            countActiveScheduleSelectedSessions,
            countActiveDraftSelectedSessions,
            getSelectedSavedClassSessionEvents,
            refreshScheduleViewWithHolidays,
            applyScheduleSessionChangesInView,
            reloadLoadedSchedulePersons
        });
    }
    if (canSelectAnyPerson && typeof global.installMasterScheduleAddCoTeacher === 'function') {
        global.installMasterScheduleAddCoTeacher({
            uiAlert,
            escapeHtml,
            showBootstrapModal: showScheduleBootstrapModal,
            hideBootstrapModal: hideScheduleBootstrapModal,
            bindAddCoTeacherRail,
            countActiveScheduleSelectedSessions,
            countActiveDraftSelectedSessions,
            getSelectedSavedClassSessionEvents,
            refreshScheduleViewWithHolidays,
            applyClassSessionCoTeacherChangesInView,
            applyScheduleSessionChangesInView
        });
    }
    if (canSelectAnyPerson && typeof global.installMasterScheduleCreateClassFromTemplate === 'function') {
        if (typeof global.installMasterScheduleGroupClassSessionGeneration === 'function') {
            global.installMasterScheduleGroupClassSessionGeneration({
                uiAlert,
                uiConfirm,
                activeSchedulePerson,
                canDragCreateSessions,
                openScheduleStageModalForClass,
                setScheduleActiveClassFilter,
                syncScheduleActiveClassChipAfterStaging,
                scheduleCalendarCore
            });
        }
        global.installMasterScheduleCreateClassFromTemplate({
            ensurePickerStyles: () => loadAdminStyles(adminAssets?.pickerCss),
            uiAlert,
            escapeHtml,
            bindCreateClassFromTemplateRail,
            bindTeacherClassesRail,
            selectedScheduleRole,
            activeSchedulePerson,
            scheduleState,
            canDragCreateSessions,
            openScheduleClassPickerForEnroll,
            setScheduleActiveClassFilter,
            syncScheduleActiveClassChipAfterStaging,
            offerGroupClassSessionGeneration: global.offerGroupClassSessionGeneration
        });
    }
    if (canSelectAnyPerson && typeof global.installMasterSchedulePersonNote === 'function') {
        global.installMasterSchedulePersonNote({
            uiAlert,
            escapeHtml,
            showBootstrapModal: showScheduleBootstrapModal,
            hideBootstrapModal: hideScheduleBootstrapModal,
            bindPersonScheduleNoteRail,
            bindActiveSchedulePersonChangeListener,
            activeSchedulePerson
        });
    }
    if (canSelectAnyPerson && typeof global.installMasterScheduleSessionCreator === 'function') {
        global.installMasterScheduleSessionCreator({
            refreshScheduleViewWithHolidays,
            reloadLoadedSchedulePersons,
            getConfig: readMasterScheduleViewerConfig,
            ensureProgramPickerStyles: () => loadAdminStyles(adminAssets?.pickerCss)
        });
    }
    function installMasterSchedulePageWidthLock() {
        const root = document.documentElement;
        const enforce = () => {
            root.classList.remove('app-page-width-wide', 'app-page-width-full');
        };
        enforce();
        const menuBlock = document.getElementById('appPageWidthMenuBlock');
        if (menuBlock) {
            menuBlock.classList.add('d-none');
            menuBlock.setAttribute('aria-hidden', 'true');
            const divider = menuBlock.previousElementSibling;
            if (divider?.matches?.('hr.dropdown-divider')) divider.classList.add('d-none');
        }
        if (typeof global.applyAppPageWidth === 'function' && !global.__masterSchedulePageWidthLockInstalled) {
            const nativeApply = global.applyAppPageWidth;
            global.applyAppPageWidth = function masterScheduleGuardedApplyAppPageWidth(mode, options = {}) {
                if (root.classList.contains('schedule-master-admin-viewer')) {
                    enforce();
                    return String(mode || 'standard').trim().toLowerCase() || 'standard';
                }
                return nativeApply(mode, options);
            };
            global.__masterSchedulePageWidthLockInstalled = true;
        }
        ['appPageWidthStandard', 'appPageWidthWide', 'appPageWidthFull'].forEach((id) => {
            document.getElementById(id)?.addEventListener('change', enforce);
        });
    }
    document.documentElement.classList.add(
        'schedule-master-schedule-page',
        canSelectAnyPerson ? 'schedule-master-admin-viewer' : 'schedule-master-self-viewer'
    );
    if (canSelectAnyPerson) {
        installMasterSchedulePageWidthLock();
    } else if (typeof applyAppPageWidth === 'function' && typeof getStoredAppPageWidth === 'function') {
        applyAppPageWidth('full', { persist: false });
        window.addEventListener('pagehide', () => {
            applyAppPageWidth(getStoredAppPageWidth(), { persist: false });
        });
    }
    bindScheduleAdminWeekRail();
    scheduleState.onScreenManageEnabled = false;
    saveScheduleOnScreenManageEnabled(false);
    syncScheduleOnScreenManageRailButton();
    if (typeof bindScheduleDraftUnloadGuard === 'function') bindScheduleDraftUnloadGuard();
  if (canSelectAnyPerson || canDragCreateSessions) {
        global.MasterScheduleViewerSessionContext = {
            showFromPartialModal: showScheduleSessionContextMenuFromPartialModal,
            resolveSavedSession: resolveScheduleContextEventBySessionRef,
            buildReviewSessionCardHtml: buildScheduleReviewSessionCardHtml
        };
    }
    global.MasterScheduleViewerUi = {
      getDisplayHourClockRange() {
        const bounds = getScheduleTimelinePresetBounds();
        return {
          start: timelineHourToTimeInputValue(bounds.startHour),
          end: timelineHourToTimeInputValue(bounds.endHour)
        };
      }
    };
    void initializeScheduleViewer();


  });
})(typeof window !== 'undefined' ? window : globalThis);
