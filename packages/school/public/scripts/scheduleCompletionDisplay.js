(function (global) {
  'use strict';

  const DEFAULT_COMPLETE = Object.freeze({
    bg: '#d1e7dd',
    text: '#0f5132',
    border: '#a3cfbb'
  });
  const DEFAULT_PENDING = Object.freeze({
    bg: '#fff3cd',
    text: '#664d03',
    border: '#ffc107'
  });
  const MAKEUP_DISPLAY_TEXT = 'Make-up required · partial credit · non-blocking';

  function normalizeStatusCode(status) {
    return String(status || '').trim().toLowerCase().replace(/\s+/g, '_');
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isLeaveEvent(event) {
    if (!event || typeof event !== 'object') return false;
    const candidates = [
      event.status,
      event.eventType,
      event.targetType,
      event.roleLabel,
      event.role
    ].map((value) => normalizeStatusCode(value));
    return candidates.some((value) => (
      value === 'leave_request'
      || value === 'approved_leave'
      || value === 'approved_leave_snapshot'
      || value === 'leave'
    ));
  }

  function isMakeupRequiredDisplayEvent(event) {
    return event?.makeUpRequired === true && event?.scheduleDisplayOnly === true;
  }

  function buildMakeupRequiredBadge(event, options) {
    if (!isMakeupRequiredDisplayEvent(event)) return '';
    const compact = options?.compact === true;
    const label = compact ? 'Make-up' : MAKEUP_DISPLAY_TEXT;
    return `<span class="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle schedule-makeup-required-badge ms-1" title="${escapeHtml(MAKEUP_DISPLAY_TEXT)}"><i class="bi bi-calendar-plus me-1" aria-hidden="true"></i>${escapeHtml(label)}</span>`;
  }

  function toStatusMap(statusMetaMap) {
    if (statusMetaMap instanceof Map) return statusMetaMap;
    if (Array.isArray(statusMetaMap)) {
      return new Map(statusMetaMap.map((row) => [normalizeStatusCode(row?.code), row]).filter(([code]) => Boolean(code)));
    }
    return new Map();
  }

  function badgeStyleFromColors(colors) {
    const palette = colors || DEFAULT_PENDING;
    return `background:${palette.bg};color:${palette.text};border-color:${palette.border};`;
  }

  function rowStyleFromColors(colors) {
    const palette = colors || DEFAULT_PENDING;
    return [
      `background-color:${palette.bg}`,
      `color:${palette.text}`,
      `border-left:4px solid ${palette.border}`
    ].join(';');
  }

  function blockStyleFromColors(colors) {
    const palette = colors || DEFAULT_PENDING;
    return [
      `background-color:${palette.bg}`,
      `color:${palette.text}`,
      `border-color:${palette.border}`
    ].join(';');
  }

  function buildScanResult({ state, isComplete, scanLabel, colors, iconClass }) {
    const palette = colors || (isComplete ? DEFAULT_COMPLETE : DEFAULT_PENDING);
    return {
      state,
      isComplete: Boolean(isComplete),
      scanLabel: String(scanLabel || ''),
      badgeStyle: badgeStyleFromColors(palette),
      rowStyle: rowStyleFromColors(palette),
      blockStyle: blockStyleFromColors(palette),
      borderColor: palette.border,
      iconClass: iconClass || (isComplete ? 'bi-check-circle-fill text-success' : 'bi-clock-history text-warning')
    };
  }

  // Color mappings are presentation only. Never substitute another status's completion rules.
  function workStatusColors(status, statusMetaMap) {
    const map = toStatusMap(statusMetaMap);
    const code = normalizeStatusCode(status);
    const source = map.get(code) || Array.from(map.values()).find(row => row.workColorFor?.includes(code));
    return {
      colorBg: source?.colorBg || '#eef2f5',
      colorText: source?.colorText || '#34495b',
      colorBorder: source?.colorBorder || '#aab8c5'
    };
  }

  function resolveScheduleCompletionScan(event, statusMetaMap) {
    const statusMap = toStatusMap(statusMetaMap);
    if (isLeaveEvent(event)) {
      return buildScanResult({
        state: 'leave',
        isComplete: false,
        scanLabel: 'Approved Leave',
        colors: { bg: '#fff3cd', text: '#664d03', border: '#ffc107' },
        iconClass: 'bi-airplane-fill text-warning'
      });
    }

    const activityEventType = String(event?.eventType || '');
    if (activityEventType === 'school_activity' || activityEventType === 'school_activity_draft') {
      if (activityEventType === 'school_activity_draft' || event?.isDraft === true) {
        return buildScanResult({
          state: 'pending',
          isComplete: false,
          scanLabel: 'Draft',
          colors: { bg: '#f8f9fa', text: '#495057', border: '#adb5bd' },
          iconClass: 'bi-pencil-square text-secondary'
        });
      }
      const scan = event?.completionScan && typeof event.completionScan === 'object' ? event.completionScan : null;
      const evaluationType = normalizeStatusCode(event?.evaluationType);
      const attendanceStatus = normalizeStatusCode(event?.status);
      const isComplete = typeof scan?.isComplete === 'boolean' ? scan.isComplete
        : evaluationType === 'completion' && normalizeStatusCode(event?.status || event?.completionStatus) === 'completed';
      const code = evaluationType === 'completion'
        ? (isComplete ? 'completed' : 'pending_completion')
        : (attendanceStatus || 'pending_attendance');
      const palette = workStatusColors(code, statusMap);
      const colors = { bg: palette.colorBg, text: palette.colorText, border: palette.colorBorder };
      const attendanceIcons = {
        attended: 'bi-check-circle-fill text-success',
        absent: 'bi-x-circle-fill text-danger',
        excused: 'bi-envelope-paper-fill text-info'
      };
      if (evaluationType !== 'completion' && attendanceIcons[attendanceStatus]) {
        const scanLabel = scan?.scanLabel || event?.statusLabel || attendanceStatus.charAt(0).toUpperCase() + attendanceStatus.slice(1);
        return buildScanResult({
          state: 'completed',
          isComplete: true,
          scanLabel,
          colors,
          iconClass: attendanceIcons[attendanceStatus]
        });
      }
      return buildScanResult({
        state: isComplete ? 'completed' : 'pending',
        isComplete,
        scanLabel: scan?.scanLabel || event?.statusLabel || (isComplete ? 'Completed' : 'Pending completion'),
        colors
      });
    }

    const code = normalizeStatusCode(event?.status);
    const meta = statusMap.get(code);
    const isComplete = meta?.isFinal === true;
    const colors = meta
      ? { bg: meta.colorBg || DEFAULT_PENDING.bg, text: meta.colorText || DEFAULT_PENDING.text, border: meta.colorBorder || DEFAULT_PENDING.border }
      : (isComplete ? DEFAULT_COMPLETE : DEFAULT_PENDING);
    const scanLabel = meta?.label
      || String(event?.statusLabel || '')
      || code.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
    return buildScanResult({
      state: isComplete ? 'completed' : 'pending',
      isComplete,
      scanLabel,
      colors
    });
  }

  function buildScheduleRowClasses(scan, baseClasses) {
    const classes = String(baseClasses || '').trim();
    if (!scan) return classes;
    if (scan.state === 'leave') return `${classes} leave-event`.trim();
    return classes;
  }

  function buildScheduleBlockClasses(scan, baseClasses) {
    const classes = String(baseClasses || '').trim();
    if (!scan) return classes;
    if (scan.state === 'leave') return classes;
    return classes;
  }

  function buildScheduleBlockStyle(scan) {
    if (!scan || scan.state === 'leave') return '';
    return scan.blockStyle || '';
  }

  function buildScheduleScanIcon(scan) {
    if (!scan) return '';
    const iconClass = scan.iconClass || 'bi-circle text-muted';
    const title = escapeHtml(scan.scanLabel || '');
    return `<i class="bi ${iconClass} schedule-scan-icon" title="${title}" aria-hidden="true"></i>`;
  }

  function summarizeDayCompletion(events, statusMetaMap) {
    let complete = 0;
    let pending = 0;
    (Array.isArray(events) ? events : []).forEach((event) => {
      const scan = resolveScheduleCompletionScan(event, statusMetaMap);
      if (scan.state === 'leave') return;
      if (scan.isComplete) complete += 1;
      else pending += 1;
    });
    return { complete, pending, total: complete + pending };
  }

  function buildDayCompletionChip(summary) {
    if (!summary || summary.total <= 0) return '';
    const complete = Number(summary.complete || 0);
    const total = Number(summary.total || 0);
    return `<span class="badge day-completion-chip bg-success-subtle text-success-emphasis border border-success-subtle">${complete}/${total} complete</span>`;
  }

  function buildCalendarDayBadges(dayEvents, statusMetaMap, options) {
    const opts = options || {};
    const hasConflict = opts.hasConflict === true;
    const hasLeave = opts.hasLeave === true;
    const count = Array.isArray(dayEvents) ? dayEvents.length : 0;
    const makeupCount = (Array.isArray(dayEvents) ? dayEvents : []).filter(isMakeupRequiredDisplayEvent).length;
    const makeupBadge = makeupCount > 0
      ? `<div class="cal-badge cal-badge-makeup bg-warning text-dark" title="${escapeHtml(MAKEUP_DISPLAY_TEXT)}">M${makeupCount}</div>`
      : '';
    if (hasConflict) {
      return `<div class="cal-badge bg-danger">${count}</div>${makeupBadge}`;
    }
    if (hasLeave) {
      return `<div class="cal-badge bg-warning text-dark">${count}</div>${makeupBadge}`;
    }
    if (count <= 0) return '';
    const summary = summarizeDayCompletion(dayEvents, statusMetaMap);
    if (summary.total <= 0) return '';
    const parts = [];
    if (summary.complete > 0) {
      parts.push(`<div class="cal-badge cal-badge-complete bg-success">${summary.complete}</div>`);
    }
    if (summary.pending > 0) {
      parts.push(`<div class="cal-badge cal-badge-pending bg-warning text-dark">${summary.pending}</div>`);
    }
    return `${parts.join('')}${makeupBadge}`;
  }

  function buildScheduleStatusBadge(scan, fallbackLabel, fallbackStyle) {
    if (scan?.scanLabel) {
      return `<span class="session-status-tag" style="${scan.badgeStyle}">${escapeHtml(scan.scanLabel)}</span>`;
    }
    return `<span class="session-status-tag" style="${fallbackStyle || ''}">${escapeHtml(fallbackLabel || '')}</span>`;
  }

  global.ScheduleCompletionDisplay = {
    workStatusColors,
    resolveScheduleCompletionScan,
    buildScheduleRowClasses,
    buildScheduleBlockClasses,
    buildScheduleBlockStyle,
    buildScheduleScanIcon,
    summarizeDayCompletion,
    buildDayCompletionChip,
    buildCalendarDayBadges,
    buildScheduleStatusBadge,
    buildMakeupRequiredBadge,
    isMakeupRequiredDisplayEvent,
    MAKEUP_DISPLAY_TEXT,
    isLeaveEvent
  };
}(typeof window !== 'undefined' ? window : global));
