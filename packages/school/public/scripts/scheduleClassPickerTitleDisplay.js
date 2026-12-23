(function initScheduleClassPickerTitleDisplay(global) {
  'use strict';

  const PERIOD_TOKENS = new Set(['AM', 'PM', 'EVENING']);
  const DELIVERY_LABELS = {
    I: 'In person',
    O: 'Online',
    OL: 'Online'
  };
  const FORMAT_LABELS = {
    G: 'Group',
    1: '1-on-1'
  };

  const FAMILY_PREFIX_RE = /^[A-Z][A-Z0-9]{0,14}$/;

  function normalizeToken(token) {
    return String(token || '').trim().toUpperCase();
  }

  function pushBadge(badges, badge) {
    if (!badge || !badge.label) return;
    const key = `${badge.kind}:${badge.code}`;
    if (badges.some((row) => `${row.kind}:${row.code}` === key)) return;
    badges.push(badge);
  }

  function badgeFromShortToken(token) {
    const code = normalizeToken(token);
    if (!code) return null;
    if (PERIOD_TOKENS.has(code)) {
      return {
        kind: 'period',
        code,
        label: code === 'EVENING' ? 'Evening' : code
      };
    }
    if (DELIVERY_LABELS[code]) {
      return { kind: 'delivery', code, label: DELIVERY_LABELS[code] };
    }
    if (FORMAT_LABELS[code]) {
      return { kind: 'format', code, label: FORMAT_LABELS[code] };
    }
    return null;
  }

  function parseTrailingFormatTeacher(segment) {
    const raw = String(segment || '').trim();
    const match = raw.match(/^([1G])-([A-Za-z][\w'-]*)$/i);
    if (!match) return null;
    const code = normalizeToken(match[1]);
    return {
      format: { kind: 'format', code, label: FORMAT_LABELS[code] || code },
      teacherName: String(match[2] || '').trim()
    };
  }

  function parseScheduleClassPickerTitle(rawTitle) {
    const raw = String(rawTitle || '').trim();
    if (!raw) {
      return { displayTitle: '', badges: [], teacherName: '', rawTitle: raw };
    }

    let segments = raw.split('/').map((part) => String(part || '').trim()).filter(Boolean);
    const badges = [];
    let teacherName = '';

    if (segments.length >= 2 && FAMILY_PREFIX_RE.test(segments[0])) {
      const family = normalizeToken(segments[0]);
      pushBadge(badges, { kind: 'family', code: family, label: family });
      segments = segments.slice(1);
    }

    if (segments.length) {
      const trailing = parseTrailingFormatTeacher(segments[segments.length - 1]);
      if (trailing) {
        pushBadge(badges, trailing.format);
        teacherName = trailing.teacherName;
        segments = segments.slice(0, -1);
      }
    }

    const subjectChunkParts = [];
    segments.forEach((segment) => {
      const whole = badgeFromShortToken(segment);
      if (whole) {
        pushBadge(badges, whole);
        return;
      }
      const dashParts = segment.split('-').map((part) => String(part || '').trim()).filter(Boolean);
      dashParts.forEach((part) => {
        const badge = badgeFromShortToken(part);
        if (badge) pushBadge(badges, badge);
        else subjectChunkParts.push(part);
      });
    });

    let displayTitle = subjectChunkParts.join(' ').replace(/\s+/g, ' ').trim();
    if (!displayTitle) {
      displayTitle = segments.join(' ').replace(/\s+/g, ' ').trim();
    }
    if (!displayTitle) displayTitle = raw;

    return { displayTitle, badges, teacherName, rawTitle: raw };
  }

  function badgeCssClass(badge) {
    const kind = String(badge?.kind || '').trim().toLowerCase();
    const code = normalizeToken(badge?.code).toLowerCase();
    if (kind === 'family') return `schedule-class-picker-chip--family schedule-class-picker-chip--family-${code}`;
    if (kind === 'period') return 'schedule-class-picker-chip--period';
    if (kind === 'delivery') {
      if (code === 'I') return 'schedule-class-picker-chip--delivery schedule-class-picker-chip--delivery-inperson';
      return 'schedule-class-picker-chip--delivery schedule-class-picker-chip--delivery-online';
    }
    if (kind === 'format') {
      if (code === '1') return 'schedule-class-picker-chip--format schedule-class-picker-chip--format-one';
      return 'schedule-class-picker-chip--format schedule-class-picker-chip--format-group';
    }
    if (kind === 'mode') return 'schedule-class-picker-chip--mode';
    if (kind === 'warn') return 'schedule-class-picker-chip schedule-class-picker-chip--muted';
    return 'schedule-class-picker-chip';
  }

  function renderPickerBadgesHtml(badges, escapeHtml) {
    const esc = typeof escapeHtml === 'function'
      ? escapeHtml
      : (value) => String(value ?? '');
    const chips = (Array.isArray(badges) ? badges : []).map((badge) => (
      `<span class="${badgeCssClass(badge)}">${esc(badge.label)}</span>`
    ));
    if (!chips.length) return '';
    return `<div class="schedule-class-picker-badges">${chips.join('')}</div>`;
  }

  function badgesForPickerRow(parsedBadges, options = {}) {
    const badges = (Array.isArray(parsedBadges) ? parsedBadges : [])
      .filter((badge) => String(badge?.kind || '').toLowerCase() !== 'family');
    if (options.warnProgramMismatch) {
      pushBadge(badges, { kind: 'warn', code: 'program', label: 'Program not on class' });
    }
    return badges;
  }

  function deliverySortRank(parsed) {
    const delivery = (Array.isArray(parsed?.badges) ? parsed.badges : [])
      .find((badge) => String(badge?.kind || '').toLowerCase() === 'delivery');
    if (!delivery) return 2;
    const code = normalizeToken(delivery.code);
    if (code === 'I') return 0;
    if (code === 'O' || code === 'OL') return 1;
    return 2;
  }

  function periodSortRank(parsed) {
    const period = (Array.isArray(parsed?.badges) ? parsed.badges : [])
      .find((badge) => String(badge?.kind || '').toLowerCase() === 'period');
    if (!period) return 3;
    const code = normalizeToken(period.code);
    if (code === 'AM') return 0;
    if (code === 'PM') return 1;
    if (code === 'EVENING') return 2;
    return 3;
  }

  function compareScheduleClassPickerItems(a, b) {
    const titleA = String(a?.title || a?.id || '');
    const titleB = String(b?.title || b?.id || '');
    const parsedA = parseScheduleClassPickerTitle(titleA);
    const parsedB = parseScheduleClassPickerTitle(titleB);
    const deliveryDelta = deliverySortRank(parsedA) - deliverySortRank(parsedB);
    if (deliveryDelta !== 0) return deliveryDelta;
    const periodDelta = periodSortRank(parsedA) - periodSortRank(parsedB);
    if (periodDelta !== 0) return periodDelta;
    return titleA.localeCompare(titleB, undefined, { sensitivity: 'base' });
  }

  function buildClassPickerItemView(item, options = {}) {
    const rawTitle = String(item?.title || item?.id || '').trim();
    const parsed = parseScheduleClassPickerTitle(rawTitle);
    const badges = badgesForPickerRow(parsed.badges, options);
    const registrationModeLabel = String(options.registrationModeLabel || '').trim();

    const searchBits = [
      rawTitle,
      parsed.displayTitle,
      parsed.teacherName,
      item?.code,
      item?.id,
      item?.programName,
      item?.termLabel,
      item?.departmentName,
      registrationModeLabel,
      ...parsed.badges.map((badge) => badge.label)
    ].map((value) => String(value || '').trim()).filter(Boolean);

    return {
      rawTitle,
      displayTitle: parsed.displayTitle || rawTitle,
      teacherName: parsed.teacherName,
      badges,
      badgesHtml: renderPickerBadgesHtml(badges, options.escapeHtml),
      searchText: searchBits.join(' ').toLowerCase()
    };
  }

  global.ScheduleClassPickerTitleDisplay = {
    parseScheduleClassPickerTitle,
    renderPickerBadgesHtml,
    buildClassPickerItemView,
    badgeCssClass,
    compareScheduleClassPickerItems,
    deliverySortRank,
    periodSortRank
  };
})(typeof window !== 'undefined' ? window : globalThis);