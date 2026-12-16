'use strict';

(function (global) {
  let apiBase = '/school/student-timeline/api';
  let timelineActiveContext = {
    id: '',
    label: '',
    loadOptionsUrl: '',
    timelineBaseUrl: '',
    title: '',
    loadModalTitle: '',
    prefsKey: '',
    sourceCatalog: []
  };
  const timelineLoadPrefsCache = {};
  let timelineInitialized = false;

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatHubDateKey(dateValue, options) {
    options = options || {};
    const raw = String(dateValue || '').trim();
    if (!raw) return '-';
    if (global.AppOrgDateTime && typeof global.AppOrgDateTime.formatDateKey === 'function') {
      return global.AppOrgDateTime.formatDateKey(raw, options);
    }
    return raw;
  }

  function hubStudentsMountModalToBody(el) {
    if (global.SchoolModalStack && typeof global.SchoolModalStack.mountModalToBody === 'function') {
      return global.SchoolModalStack.mountModalToBody(el);
    }
    if (!el || el.parentElement === document.body) return el;
    document.body.appendChild(el);
    return el;
  }

  function hubStudentsShowModal(el) {
    if (!el || !global.bootstrap || !global.bootstrap.Modal) return;
    hubStudentsMountModalToBody(el);
    global.bootstrap.Modal.getOrCreateInstance(el).show();
  }

  async function hubStudentsShowSimpleMsg(title, icon, message) {
    if (global.SchoolMessageUi && typeof global.SchoolMessageUi.showAlert === 'function') {
      await global.SchoolMessageUi.showAlert(title, icon, message);
      return;
    }
    global.alert(String(message || title || 'Notice'));
  }

  function hubStudentsTimelinePrefsKey() {
    const explicit = String(timelineActiveContext.prefsKey || '').trim();
    if (explicit) return 'schoolTimelinePrefs:' + explicit;
    const id = String(timelineActiveContext.id || '').trim();
    return 'schoolTimelinePrefs:' + (id || 'default');
  }

  function hubStudentsGetTimelineLoadPrefs() {
    const key = hubStudentsTimelinePrefsKey();
    if (timelineLoadPrefsCache[key]) return timelineLoadPrefsCache[key];
    return { startDate: '', endDate: '', sources: [] };
  }

  function hubStudentsSetTimelineLoadPrefs(prefs) {
    timelineLoadPrefsCache[hubStudentsTimelinePrefsKey()] = prefs;
  }

  function hubStudentsRequireTimelineContext() {
    const id = String(timelineActiveContext.id || '').trim();
    if (!id) {
      void hubStudentsShowSimpleMsg(
        'Timeline unavailable',
        'info',
        'No subject was selected for the timeline.'
      );
      return null;
    }
    const label = String(timelineActiveContext.label || id).trim();
    return { id: id, name: label, label: label };
  }

  let hubStudentsTimelineModalBound = false;
  let hubStudentsTimelineLoadModalBound = false;
  let hubStudentsTimelineRawPayload = null;
  let hubStudentsTimelineHiddenSources = new Set();
  let hubStudentsTimelineMonthMarkersVisible = true;
  let hubStudentsTimelineLoadFullRange = { minDate: '', maxDate: '' };
  const HUB_TIMELINE_SOURCE_KEYS = [
    'enrollment',
    'registration',
    'clb',
    'referral',
    'report',
    'case',
    'activity'
  ];

  const HUB_TIMELINE_SOURCE_LABELS = {
    enrollment: 'Enrollments',
    registration: 'Registrations',
    clb: 'CLB',
    referral: 'Referrals',
    report: 'Reports',
    case: 'Cases',
    activity: 'Activities',
    creation: 'Creation',
    modifications: 'Modifications',
    notes: 'Notes',
    status_changes: 'Status changes',
    assignee: 'Assignee changes'
  };

  function hubStudentsTimelineSourceTypeClass(sourceKey) {
    const key = String(sourceKey || '').trim().toLowerCase();
    const known = HUB_TIMELINE_SOURCE_KEYS.concat([
      'creation',
      'modifications',
      'notes',
      'status_changes',
      'assignee'
    ]);
    if (known.indexOf(key) >= 0) {
      return 'hub-students-timeline-type--' + key;
    }
    return 'hub-students-timeline-type--registration';
  }

  function hubStudentsRenderTimelineLegend(catalog) {
    const legend = document.getElementById('hubStudentsTimelineLegend');
    if (!legend) return;
    const rows = Array.isArray(catalog) && catalog.length
      ? catalog
      : HUB_TIMELINE_SOURCE_KEYS.map(function (key) {
        return { key: key, label: HUB_TIMELINE_SOURCE_LABELS[key] || key };
      });
    const monthBtn = [
      '<button type="button" class="hub-students-timeline-legend-item hub-students-timeline-type--month-markers"',
      ' data-timeline-layer="month-markers" role="switch" aria-pressed="true">Month lines</button>'
    ].join('');
    legend.innerHTML = rows.map(function (row) {
      const key = String(row.key || '').trim();
      const label = escapeHtml(String(row.label || HUB_TIMELINE_SOURCE_LABELS[key] || key));
      const typeClass = hubStudentsTimelineSourceTypeClass(key);
      return [
        '<button type="button" class="hub-students-timeline-legend-item ' + typeClass + '"',
        ' data-timeline-source="' + escapeHtml(key) + '" role="switch" aria-pressed="true">',
        label,
        '</button>'
      ].join('');
    }).join('') + monthBtn;
    hubStudentsSyncTimelineLegendUi();
  }

  function hubStudentsTimelineEventTypeClass(event) {
    const row = event && typeof event === 'object' ? event : {};
    const source = String(row.source || '').trim();
    if (source) return hubStudentsTimelineSourceTypeClass(source);
    return hubStudentsTimelineTypeClass(row.type);
  }

  function hubStudentsIsTimelineSpanEvent(event) {
    const row = event && typeof event === 'object' ? event : {};
    return String(row.display || '').trim().toLowerCase() === 'span';
  }

  function hubStudentsResolveTimelineEventSource(type) {
    const token = String(type || '').trim().toLowerCase();
    if (token === 'student_enrollment_start' || token.indexOf('class_enrollment') === 0) {
      return 'enrollment';
    }
    if (token === 'program_registration' || token === 'term_registration') return 'registration';
    if (token.indexOf('clb') === 0) return 'clb';
    if (token.indexOf('referral') === 0) return 'referral';
    if (token.indexOf('report') === 0) return 'report';
    if (token.indexOf('session_case') === 0) return 'case';
    if (token.indexOf('activity') === 0) return 'activity';
    if (token.indexOf('registration') >= 0) return 'registration';
    return 'registration';
  }

  function hubStudentsTimelineEventSource(event) {
    const row = event && typeof event === 'object' ? event : {};
  return String(row.source || '').trim() || hubStudentsResolveTimelineEventSource(row.type);
  }

  function hubStudentsFilterTimelineEventsByVisibility(events) {
    const list = Array.isArray(events) ? events : [];
    if (!hubStudentsTimelineHiddenSources.size) return list.slice();
    return list.filter(function (event) {
      return !hubStudentsTimelineHiddenSources.has(hubStudentsTimelineEventSource(event));
    });
  }

  function hubStudentsTimelineAppliedRange(payload) {
    const meta = payload && payload.meta && typeof payload.meta === 'object' ? payload.meta : {};
    const applied = meta.appliedRange && typeof meta.appliedRange === 'object' ? meta.appliedRange : {};
    const range = payload && payload.range && typeof payload.range === 'object' ? payload.range : {};
    const start = String(applied.startDate || range.minDate || '').trim();
    const end = String(applied.endDate || range.maxDate || '').trim();
    return { minDate: start, maxDate: end };
  }

  function hubStudentsSyncTimelineLegendUi() {
    const legend = document.getElementById('hubStudentsTimelineLegend');
    if (!legend) return;
    legend.querySelectorAll('[data-timeline-source]').forEach(function (btn) {
      const key = String(btn.getAttribute('data-timeline-source') || '').trim();
      const on = !hubStudentsTimelineHiddenSources.has(key);
      btn.classList.toggle('is-off', !on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const monthBtn = legend.querySelector('[data-timeline-layer="month-markers"]');
    if (monthBtn) {
      const on = hubStudentsTimelineMonthMarkersVisible;
      monthBtn.classList.toggle('is-off', !on);
      monthBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function hubStudentsSetTimelineMonthMarkersVisible(visible) {
    hubStudentsTimelineMonthMarkersVisible = visible !== false;
    hubStudentsSyncTimelineLegendUi();
    const track = document.getElementById('hubStudentsTimelineTrack');
    if (!track) return;
    const layerEl = track.querySelector('.hub-students-timeline-month-layer');
    if (hubStudentsTimelineMonthMarkersVisible) {
      if (layerEl) {
        layerEl.classList.remove('d-none');
      } else if (hubStudentsTimelineRawPayload) {
        void hubStudentsRenderTimeline(hubStudentsTimelineRawPayload, { visibilityOnly: true });
      }
    } else if (layerEl) {
      layerEl.classList.add('d-none');
    }
  }

  function hubStudentsResetTimelineLegendVisibility() {
    hubStudentsTimelineHiddenSources = new Set();
    hubStudentsTimelineMonthMarkersVisible = true;
    hubStudentsSyncTimelineLegendUi();
  }

  function hubStudentsHideTimelineModal() {
    const modalEl = document.getElementById('hubStudentsTimelineModal');
    if (!modalEl || !global.bootstrap?.Modal) return;
    const inst = global.bootstrap.Modal.getInstance(modalEl);
    if (inst) inst.hide();
  }

  function hubStudentsTimelineTypeClass(type) {
    const token = String(type || '').trim().toLowerCase();
    if (token === 'class_enrollment_on_hold') {
      return 'hub-students-timeline-type--on-hold';
    }
    if (token.indexOf('class_enrollment') === 0 || token === 'student_enrollment_start') {
      return 'hub-students-timeline-type--enrollment';
    }
    if (token.indexOf('clb') === 0) return 'hub-students-timeline-type--clb';
    if (token.indexOf('referral') === 0) return 'hub-students-timeline-type--referral';
    if (token.indexOf('report') === 0) return 'hub-students-timeline-type--report';
    if (token.indexOf('session_case') === 0 || token.indexOf('case') === 0) {
      return 'hub-students-timeline-type--case';
    }
    if (token.indexOf('activity') === 0) return 'hub-students-timeline-type--activity';
    if (token.indexOf('registration') >= 0) return 'hub-students-timeline-type--registration';
    return 'hub-students-timeline-type--registration';
  }

  function hubStudentsTimelineParseDate(iso) {
    const text = String(iso || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
    const parts = text.split('-').map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function hubStudentsTimelinePositionPercent(dateText, minDate, maxDate) {
    const date = hubStudentsTimelineParseDate(dateText);
    const min = hubStudentsTimelineParseDate(minDate);
    const max = hubStudentsTimelineParseDate(maxDate);
    if (!date || !min || !max) return 50;
    if (min.getTime() === max.getTime()) return 50;
    const span = max.getTime() - min.getTime();
    const offset = date.getTime() - min.getTime();
    const pct = (offset / span) * 100;
    return Math.min(100, Math.max(0, pct));
  }

  function hubStudentsTimelineFormatIsoLocal(dateObj) {
    if (!dateObj || Number.isNaN(dateObj.getTime())) return '';
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function hubStudentsTimelineDateFromAxisPercent(pct, minDate, maxDate) {
    const min = hubStudentsTimelineParseDate(minDate);
    const max = hubStudentsTimelineParseDate(maxDate);
    const p = Math.min(100, Math.max(0, Number(pct) || 0));
    if (!min || !max) return '';
    if (min.getTime() === max.getTime()) return hubStudentsTimelineFormatIsoLocal(min);
    const t = min.getTime() + (p / 100) * (max.getTime() - min.getTime());
    return hubStudentsTimelineFormatIsoLocal(new Date(t));
  }

  function hubStudentsTimelineRawPercentFromDisplayPercent(displayPct) {
    const pad = HUB_TIMELINE_AXIS_EDGE_PAD_PCT;
    const inner = 100 - pad * 2;
    if (inner <= 0) return 0;
    const raw = ((Number(displayPct) || 0) - pad) * 100 / inner;
    return Math.min(100, Math.max(0, raw));
  }

  function hubStudentsTimelinePointerToAxisPercent(clientX, track) {
    if (!track) return 50;
    const rect = track.getBoundingClientRect();
    if (!rect.width) return 50;
    const displayPct = ((clientX - rect.left) / rect.width) * 100;
    const innerPct = hubStudentsTimelineRawPercentFromDisplayPercent(displayPct);
    return innerPct;
  }

  function hubStudentsTimelineTrackScrollEl(track) {
    return track && track.closest ? track.closest('.hub-students-timeline-track-scroll') : null;
  }

  function hubStudentsTimelineTrackStageEl(track) {
    const parent = track && track.parentElement;
    if (parent && parent.classList && parent.classList.contains('hub-students-timeline-track-stage')) {
      return parent;
    }
    return null;
  }

  function hubStudentsTimelineMonthStartIso(year, monthIndex) {
    const y = Number(year);
    const m = Number(monthIndex);
    if (!Number.isFinite(y) || !Number.isFinite(m)) return '';
    const month = Math.min(11, Math.max(0, m));
    return String(y) + '-' + String(month + 1).padStart(2, '0') + '-01';
  }

  function hubStudentsTimelineMonthStartsInRange(minDate, maxDate) {
    const min = hubStudentsTimelineParseDate(minDate);
    const max = hubStudentsTimelineParseDate(maxDate);
    if (!min || !max || min.getTime() > max.getTime()) return [];
    const out = [];
    let y = min.getFullYear();
    let m = min.getMonth();
    let cursor = new Date(y, m, 1);
    while (cursor.getTime() < min.getTime()) {
      m += 1;
      if (m > 11) {
        m = 0;
        y += 1;
      }
      cursor = new Date(y, m, 1);
    }
    while (cursor.getTime() <= max.getTime()) {
      out.push(hubStudentsTimelineMonthStartIso(cursor.getFullYear(), cursor.getMonth()));
      m += 1;
      if (m > 11) {
        m = 0;
        y += 1;
      }
      cursor = new Date(y, m, 1);
    }
    return out;
  }

  function hubStudentsTimelineMonthYearLabel(iso) {
    return formatHubDateKey(iso, { year: 'numeric', month: 'long' });
  }

  function hubStudentsTimelineMonthAnchorPercent(iso, minDate, maxDate) {
    const raw = hubStudentsTimelinePositionPercent(iso, minDate, maxDate);
    return hubStudentsTimelineDisplayPercent(raw, 0);
  }

  function hubStudentsRenderTimelineMonthMarkers(axisMinDate, axisMaxDate) {
    if (!hubStudentsTimelineMonthMarkersVisible) return '';
    const months = hubStudentsTimelineMonthStartsInRange(axisMinDate, axisMaxDate);
    if (!months.length) return '';
    return [
      '<div class="hub-students-timeline-month-layer" aria-hidden="false">',
      months.map(function (iso) {
        const pct = hubStudentsTimelineMonthAnchorPercent(iso, axisMinDate, axisMaxDate);
        const tip = escapeHtml(hubStudentsTimelineMonthYearLabel(iso));
        return [
          '<button type="button" class="hub-students-timeline-month-marker"',
          ' style="left:' + String(pct) + '%;"',
          ' data-hub-timeline-month="1"',
          ' data-tip="' + tip + '"',
          ' data-tip-bg="#14532d" data-tip-fg="#f0fdf4" data-tip-border="#22c55e"',
          ' aria-label="' + tip + '"',
          ' tabindex="-1"></button>'
        ].join('');
      }).join(''),
      '</div>'
    ].join('');
  }

  function hubStudentsTimelineTipTargetFromEvent(event, track) {
    const btn = event.target && event.target.closest('[data-tip]');
    if (!btn || !track.contains(btn)) return null;
    if (btn.hasAttribute('data-hub-timeline-action')) return btn;
    if (btn.hasAttribute('data-hub-timeline-month')) return btn;
    return null;
  }

  function hubStudentsEncodeTimelineAction(action) {
    try {
      return escapeHtml(JSON.stringify(action && typeof action === 'object' ? action : {}));
    } catch (error) {
      return escapeHtml('{}');
    }
  }

  function hubStudentsTimelineLoadUi(active) {
    const wrap = document.getElementById('hubStudentsTimelineWrap');
    const track = document.getElementById('hubStudentsTimelineTrack');
    const status = document.getElementById('hubStudentsTimelineLoadStatus');
    const legendBar = wrap ? wrap.querySelector('.hub-students-timeline-legend-bar') : null;
    const truncated = document.getElementById('hubStudentsTimelineTruncated');
    if (wrap) wrap.classList.toggle('hub-students-timeline-wrap--loading', active);
    if (track) track.classList.toggle('is-loading', active);
    if (status) status.classList.toggle('d-none', !active);
    if (legendBar) legendBar.classList.toggle('d-none', active);
    if (active) hubStudentsSetTimelineHelpOpen(false);
    if (truncated && active) truncated.classList.add('d-none');
  }

  function hubStudentsUpdateTimelineAxisProgress(percent, note) {
    const pct = Math.min(100, Math.max(0, Math.round(Number(percent) || 0)));
    const track = document.getElementById('hubStudentsTimelineTrack');
    const status = document.getElementById('hubStudentsTimelineLoadStatus');
    if (track) track.style.setProperty('--axis-progress', String(pct));
    if (status) status.textContent = String(pct) + '% · ' + String(note || '');
  }

  function hubStudentsSetTimelineLoading(visible) {
    hubStudentsTimelineLoadUi(visible);
    if (visible) hubStudentsUpdateTimelineAxisProgress(0, 'Starting…');
  }

  function hubStudentsTimelineLoadingYield() {
    return new Promise(function (resolve) {
      if (typeof global.requestAnimationFrame === 'function') {
        global.requestAnimationFrame(resolve);
      } else {
        setTimeout(resolve, 0);
      }
    });
  }

  function hubStudentsTimelineForcePaint() {
    return hubStudentsTimelineLoadingYield().then(function () {
      return new Promise(function (resolve) {
        setTimeout(resolve, 16);
      });
    });
  }

  function hubStudentsTimelineBucketKey(percent) {
    return Number(percent).toFixed(3);
  }

  const HUB_TIMELINE_STEM_BASE_PX = 56;
  const HUB_TIMELINE_STEM_STEP_PX = 52;
  const HUB_TIMELINE_EVENT_CARD_APPROX_PX = 52;
  const HUB_TIMELINE_ELBOW_BASE_PX = 22;
  const HUB_TIMELINE_ELBOW_STEP_PX = 18;
  const HUB_TIMELINE_ELBOW_LEFT_INDENT_PX = 8;
  const HUB_TIMELINE_ELBOW_CROWD_PX = 10;
  const HUB_TIMELINE_ELBOW_APPROX_PX = 56;
  const HUB_TIMELINE_MAX_CARDS_PER_BUCKET_PER_SIDE = (function () {
    const api = typeof HubStudentTimelineLayoutBalance !== 'undefined'
      ? HubStudentTimelineLayoutBalance
      : null;
    return api && Number(api.HUB_TIMELINE_MAX_CARDS_PER_BUCKET_PER_SIDE) > 0
      ? Number(api.HUB_TIMELINE_MAX_CARDS_PER_BUCKET_PER_SIDE)
      : 2;
  })();

  function hubStudentsTimelineBalanceApi() {
    return typeof HubStudentTimelineLayoutBalance !== 'undefined' ? HubStudentTimelineLayoutBalance : null;
  }
  const HUB_TIMELINE_AXIS_WIDTH_RATIO = 0.95;
  const HUB_TIMELINE_AXIS_EDGE_PAD_PCT = 2.5;
  const HUB_TIMELINE_EDGE_RIGHT_PCT = 86;
  const HUB_TIMELINE_EDGE_LEFT_PCT = 14;
  const HUB_TIMELINE_EDGE_MAX_EFFECTIVE_PCT = 95.5;
  const HUB_TIMELINE_CARD_WIDTH_PX = 176;
  const HUB_TIMELINE_CARD_HEIGHT_PX = 58;
  const HUB_TIMELINE_STEM_MIN_PX = 40;
  const HUB_TIMELINE_STEM_MAX_PX = 680;
  const HUB_TIMELINE_ELBOW_MAX_PX = 280;
  const HUB_TIMELINE_ELBOW_MIN_PX = 0;

  function hubStudentsTimelineResolveElbowPx(value, fallbackPx) {
    const n = Number(value);
    if (Number.isFinite(n)) return Math.max(HUB_TIMELINE_ELBOW_MIN_PX, n);
    return fallbackPx == null ? HUB_TIMELINE_ELBOW_BASE_PX : fallbackPx;
  }
  const HUB_TIMELINE_LAYOUT_PREFS_PREFIX = 'hubStudentsTimelineLayout:';
  const HUB_TIMELINE_DRAG_CLICK_PX = 8;
  const HUB_TIMELINE_STEM_FIRST_ON_DATE_PX = 48;
  const HUB_TIMELINE_ELBOW_DRAG_SCALE = 0.95;
  const HUB_TIMELINE_ZOOM_MIN = 1;
  const HUB_TIMELINE_ZOOM_MAX = 4;
  const HUB_TIMELINE_ZOOM_STEP = 0.12;
  const HUB_TIMELINE_VIEWPORT_SNAP_PCT = 1;
  const HUB_TIMELINE_VIEWPORT_MIN_WINDOW_DAYS = 7;
  const HUB_TIMELINE_VIEWPORT_MIN_WINDOW_RATIO = 0.05;

  let hubStudentsTimelineAxisRange = { minDate: '', maxDate: '' };
  let hubStudentsTimelineViewRange = { startDate: '', endDate: '' };
  let hubStudentsTimelineViewportDragState = null;

  let hubStudentsTimelineLiveLayouts = null;
  let hubStudentsTimelineActiveStudentId = '';
  let hubStudentsTimelineDragState = null;
  let hubStudentsTimelinePanState = null;
  let hubStudentsTimelineZoom = { level: HUB_TIMELINE_ZOOM_MIN, baseAxisPx: 0 };

  function hubStudentsResetTimelineViewport() {
    hubStudentsTimelineAxisRange = { minDate: '', maxDate: '' };
    hubStudentsTimelineViewRange = { startDate: '', endDate: '' };
    hubStudentsTimelineViewportDragState = null;
    const viewport = document.getElementById('hubStudentsTimelineViewport');
    if (viewport) viewport.classList.add('d-none');
    const rangeSync = document.getElementById('hubStudentsTimelineRangeSync');
    if (rangeSync) rangeSync.classList.remove('hub-students-timeline-range-sync--viewport');
  }

  function hubStudentsResetTimelineZoom() {
    hubStudentsTimelineZoom = { level: HUB_TIMELINE_ZOOM_MIN, baseAxisPx: 0 };
    hubStudentsTimelinePanState = null;
    const trackScroll = document.querySelector('#hubStudentsTimelineModal .hub-students-timeline-track-scroll');
    if (trackScroll) {
      trackScroll.classList.remove(
        'hub-students-timeline-track-scroll--zoomed',
        'hub-students-timeline-track-scroll--pan-ready',
        'is-panning'
      );
      trackScroll.scrollLeft = 0;
    }
  }

  function hubStudentsSyncTimelineZoomUi(scroll) {
    if (!scroll) return;
    const zoomed = hubStudentsTimelineZoom.level > HUB_TIMELINE_ZOOM_MIN + 0.001;
    scroll.classList.toggle('hub-students-timeline-track-scroll--zoomed', zoomed);
    scroll.classList.toggle('hub-students-timeline-track-scroll--pan-ready', zoomed);
    if (!zoomed) {
      scroll.classList.remove('is-panning');
      scroll.scrollLeft = 0;
    }
  }

  function hubStudentsSyncTimelineRangeWidth(track) {
    if (!track) return;
    const targets = [
      hubStudentsTimelineTrackStageEl(track),
      document.getElementById('hubStudentsTimelineRangeSync'),
      document.getElementById('hubStudentsTimelineViewport')
    ];
    targets.forEach(function (el) {
      if (!el) return;
      el.style.width = track.style.width || '';
      el.style.minWidth = track.style.minWidth || '';
      el.style.maxWidth = track.style.maxWidth || '';
      el.style.marginLeft = track.style.marginLeft || '';
      el.style.marginRight = track.style.marginRight || '';
    });
    hubStudentsSyncTimelineViewportUi();
  }

  function hubStudentsTimelineMinViewWindowDays(axisMin, axisMax) {
    const min = hubStudentsTimelineParseDate(axisMin);
    const max = hubStudentsTimelineParseDate(axisMax);
    if (!min || !max || min.getTime() >= max.getTime()) {
      return HUB_TIMELINE_VIEWPORT_MIN_WINDOW_DAYS;
    }
    const spanMs = max.getTime() - min.getTime();
    const ratioDays = Math.ceil((spanMs * HUB_TIMELINE_VIEWPORT_MIN_WINDOW_RATIO) / 86400000);
    return Math.max(HUB_TIMELINE_VIEWPORT_MIN_WINDOW_DAYS, ratioDays);
  }

  function hubStudentsTimelineAddDays(isoDate, dayDelta) {
    const text = String(isoDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return '';
    const parts = text.split('-').map(Number);
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    dt.setDate(dt.getDate() + dayDelta);
    return hubStudentsTimelineFormatIsoLocal(dt);
  }

  function hubStudentsTimelineViewRangeIsFull() {
    const axisMin = String(hubStudentsTimelineAxisRange.minDate || '').trim();
    const axisMax = String(hubStudentsTimelineAxisRange.maxDate || '').trim();
    const start = String(hubStudentsTimelineViewRange.startDate || '').trim();
    const end = String(hubStudentsTimelineViewRange.endDate || '').trim();
    return Boolean(axisMin && axisMax && start === axisMin && end === axisMax);
  }

  function hubStudentsTimelineExcludedFractions() {
    const axisMin = hubStudentsTimelineParseDate(hubStudentsTimelineAxisRange.minDate);
    const axisMax = hubStudentsTimelineParseDate(hubStudentsTimelineAxisRange.maxDate);
    const viewStart = hubStudentsTimelineParseDate(hubStudentsTimelineViewRange.startDate);
    const viewEnd = hubStudentsTimelineParseDate(hubStudentsTimelineViewRange.endDate);
    if (!axisMin || !axisMax || !viewStart || !viewEnd) {
      return { left: 0, right: 0 };
    }
    const span = axisMax.getTime() - axisMin.getTime();
    if (span <= 0) return { left: 0, right: 0 };
    const left = Math.max(0, (viewStart.getTime() - axisMin.getTime()) / span);
    const right = Math.max(0, (axisMax.getTime() - viewEnd.getTime()) / span);
    return { left: left, right: right };
  }

  function hubStudentsResetTimelineScrollForViewport() {
    hubStudentsTimelineZoom.level = HUB_TIMELINE_ZOOM_MIN;
    const scroll = document.querySelector('#hubStudentsTimelineModal .hub-students-timeline-track-scroll');
    if (scroll) scroll.scrollLeft = 0;
  }

  function hubStudentsNormalizeTimelineViewRange(normOpts) {
    const opts = normOpts && typeof normOpts === 'object' ? normOpts : {};
    const activeEdge = opts.activeEdge === 'start' || opts.activeEdge === 'end' ? opts.activeEdge : '';
    const axisMin = String(hubStudentsTimelineAxisRange.minDate || '').trim();
    const axisMax = String(hubStudentsTimelineAxisRange.maxDate || '').trim();
    if (!axisMin || !axisMax) return;
    let start = hubStudentsTimelineClampIsoDate(hubStudentsTimelineViewRange.startDate, axisMin, axisMax);
    let end = hubStudentsTimelineClampIsoDate(hubStudentsTimelineViewRange.endDate, axisMin, axisMax);
    if (!start) start = axisMin;
    if (!end) end = axisMax;
    const minWindowDays = hubStudentsTimelineMinViewWindowDays(axisMin, axisMax);
    const maxStart = hubStudentsTimelineAddDays(end, -minWindowDays);
    const minEnd = hubStudentsTimelineAddDays(start, minWindowDays);
    if (start > end) {
      if (activeEdge === 'start') {
        start = maxStart && maxStart < end ? maxStart : end;
      } else if (activeEdge === 'end') {
        end = minEnd && minEnd > start ? minEnd : start;
      } else {
        const tmp = start;
        start = end;
        end = tmp;
      }
    }
    if (activeEdge === 'start') {
      if (maxStart && start > maxStart) start = maxStart;
    } else if (activeEdge === 'end') {
      if (minEnd && end < minEnd) end = minEnd;
    } else {
      if (maxStart && start > maxStart) start = maxStart;
      if (minEnd && end < minEnd) end = minEnd;
    }
    start = hubStudentsTimelineClampIsoDate(start, axisMin, axisMax);
    end = hubStudentsTimelineClampIsoDate(end, axisMin, axisMax);
    hubStudentsTimelineViewRange = { startDate: start, endDate: end };
  }

  function hubStudentsTimelineEventInView(event, viewStart, viewEnd) {
    const row = event && typeof event === 'object' ? event : {};
    const vs = String(viewStart || '').trim();
    const ve = String(viewEnd || '').trim();
    if (!vs || !ve) return true;
    if (hubStudentsIsTimelineSpanEvent(row)) {
      const start = String(row.date || '').trim();
      const end = String(row.endDate || '').trim() || start;
      if (!start || !end) return false;
      return start <= ve && end >= vs;
    }
    const date = String(row.date || '').trim();
    if (!date) return false;
    return date >= vs && date <= ve;
  }

  function hubStudentsTimelineViewportHandleLayout() {
    const pad = HUB_TIMELINE_AXIS_EDGE_PAD_PCT;
    const axisMin = String(hubStudentsTimelineAxisRange.minDate || '').trim();
    const axisMax = String(hubStudentsTimelineAxisRange.maxDate || '').trim();
    const vs = String(hubStudentsTimelineViewRange.startDate || '').trim();
    const ve = String(hubStudentsTimelineViewRange.endDate || '').trim();
    const dragging = Boolean(hubStudentsTimelineViewportDragState);
    const zoomed = !hubStudentsTimelineViewRangeIsFull();
    if (dragging) {
      const startRaw = hubStudentsTimelinePositionPercent(vs, axisMin, axisMax);
      const endRaw = hubStudentsTimelinePositionPercent(ve, axisMin, axisMax);
      return {
        startDisplay: hubStudentsTimelineDisplayPercent(startRaw, 0),
        endDisplay: hubStudentsTimelineDisplayPercent(endRaw, 0),
        showShades: true
      };
    }
    if (!zoomed) {
      const startRaw = hubStudentsTimelinePositionPercent(vs, axisMin, axisMax);
      const endRaw = hubStudentsTimelinePositionPercent(ve, axisMin, axisMax);
      return {
        startDisplay: hubStudentsTimelineDisplayPercent(startRaw, 0),
        endDisplay: hubStudentsTimelineDisplayPercent(endRaw, 0),
        showShades: false
      };
    }
    return {
      startDisplay: pad,
      endDisplay: 100 - pad,
      showShades: false
    };
  }

  function hubStudentsSyncTimelineViewportUi(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const viewport = document.getElementById('hubStudentsTimelineViewport');
    const track = document.getElementById('hubStudentsTimelineTrack');
    const rangeSync = document.getElementById('hubStudentsTimelineRangeSync');
    const handleStart = document.getElementById('hubStudentsTimelineViewportHandleStart');
    const handleEnd = document.getElementById('hubStudentsTimelineViewportHandleEnd');
    const axisMin = String(hubStudentsTimelineAxisRange.minDate || '').trim();
    const axisMax = String(hubStudentsTimelineAxisRange.maxDate || '').trim();
    if (!viewport || !track || !axisMin || !axisMax) {
      if (viewport) viewport.classList.add('d-none');
      return;
    }
    if (!opts.skipNormalize) hubStudentsNormalizeTimelineViewRange();
    const viewStart = hubStudentsTimelineViewRange.startDate;
    const viewEnd = hubStudentsTimelineViewRange.endDate;
    viewport.classList.remove('d-none');
    viewport.setAttribute('aria-hidden', 'false');
    const zoomedToViewWindow = !hubStudentsTimelineViewRangeIsFull();
    const dragging = Boolean(hubStudentsTimelineViewportDragState);
    const layout = hubStudentsTimelineViewportHandleLayout();
    const startDisplay = layout.startDisplay;
    const endDisplay = layout.endDisplay;
    const resetBtn = document.getElementById('hubStudentsTimelineViewportReset');
    if (resetBtn) {
      resetBtn.classList.toggle('d-none', hubStudentsTimelineViewRangeIsFull());
    }
    viewport.classList.toggle('hub-students-timeline-viewport--zoomed', zoomedToViewWindow && !dragging);
    viewport.classList.toggle('hub-students-timeline-viewport--dragging', dragging);
    const shadeLeft = viewport.querySelector('.hub-students-timeline-viewport-shade--left');
    const shadeRight = viewport.querySelector('.hub-students-timeline-viewport-shade--right');
    if (shadeLeft) {
      shadeLeft.style.width = layout.showShades ? String(Math.max(0, startDisplay)) + '%' : '0';
    }
    if (shadeRight) {
      shadeRight.style.width = layout.showShades ? String(Math.max(0, 100 - endDisplay)) + '%' : '0';
    }
    if (handleStart) {
      handleStart.style.left = String(startDisplay) + '%';
      handleStart.setAttribute('aria-valuemin', axisMin);
      handleStart.setAttribute('aria-valuemax', viewEnd);
      handleStart.setAttribute('aria-valuenow', viewStart);
      handleStart.setAttribute('aria-valuetext', formatHubDateKey(viewStart));
    }
    if (handleEnd) {
      handleEnd.style.left = String(endDisplay) + '%';
      handleEnd.setAttribute('aria-valuemin', viewStart);
      handleEnd.setAttribute('aria-valuemax', axisMax);
      handleEnd.setAttribute('aria-valuenow', viewEnd);
      handleEnd.setAttribute('aria-valuetext', formatHubDateKey(viewEnd));
    }
    if (rangeSync) {
      rangeSync.classList.toggle('hub-students-timeline-range-sync--viewport', !hubStudentsTimelineViewRangeIsFull());
    }
  }

  function hubStudentsApplyTimelineViewportFromPointer(clientX, track, edge) {
    const axisMin = String(hubStudentsTimelineAxisRange.minDate || '').trim();
    const axisMax = String(hubStudentsTimelineAxisRange.maxDate || '').trim();
    if (!track || !axisMin || !axisMax) return;
    let rawPct = hubStudentsTimelinePointerToAxisPercent(clientX, track);
    if (rawPct <= HUB_TIMELINE_VIEWPORT_SNAP_PCT) rawPct = 0;
    if (rawPct >= 100 - HUB_TIMELINE_VIEWPORT_SNAP_PCT) rawPct = 100;
    const iso = hubStudentsTimelineDateFromAxisPercent(rawPct, axisMin, axisMax);
    if (!iso) return;
    if (edge === 'start') {
      hubStudentsTimelineViewRange.startDate = iso;
    } else {
      hubStudentsTimelineViewRange.endDate = iso;
    }
    hubStudentsNormalizeTimelineViewRange({ activeEdge: edge });
    hubStudentsSyncTimelineViewportUi({ skipNormalize: true });
    const minLabel = document.getElementById('hubStudentsTimelineMinLabel');
    const maxLabel = document.getElementById('hubStudentsTimelineMaxLabel');
    if (minLabel) minLabel.textContent = hubStudentsTimelineViewRange.startDate;
    if (maxLabel) maxLabel.textContent = hubStudentsTimelineViewRange.endDate;
  }

  async function hubStudentsCommitTimelineViewport() {
    if (!hubStudentsTimelineRawPayload) return;
    await hubStudentsRenderTimeline(hubStudentsTimelineRawPayload, {
      visibilityOnly: true,
      preserveViewRange: true
    });
  }

  async function hubStudentsResetTimelineViewportToLoaded() {
    const axisMin = String(hubStudentsTimelineAxisRange.minDate || '').trim();
    const axisMax = String(hubStudentsTimelineAxisRange.maxDate || '').trim();
    if (!axisMin || !axisMax || !hubStudentsTimelineRawPayload) return;
    hubStudentsTimelineViewRange = { startDate: axisMin, endDate: axisMax };
    await hubStudentsCommitTimelineViewport();
  }

  function hubStudentsBeginTimelineViewportDrag(pointerEvent, handle, edge) {
    const committedZoomed = !hubStudentsTimelineViewRangeIsFull();
    hubStudentsTimelineViewportDragState = {
      pointerId: pointerEvent.pointerId,
      edge: edge,
      moved: false,
      fullAxisPreview: committedZoomed
    };
    try {
      handle.setPointerCapture(pointerEvent.pointerId);
    } catch (captureErr) { /* ignore */ }
    function applyFromPointer() {
      const trackEl = document.getElementById('hubStudentsTimelineTrack');
      if (!trackEl || !hubStudentsTimelineViewportDragState) return;
      hubStudentsApplyTimelineViewportFromPointer(pointerEvent.clientX, trackEl, edge);
    }
    if (committedZoomed && hubStudentsTimelineRawPayload) {
      void hubStudentsRenderTimeline(hubStudentsTimelineRawPayload, {
        visibilityOnly: true,
        preserveViewRange: true,
        viewportDragFullAxis: true
      }).then(applyFromPointer);
    } else {
      applyFromPointer();
    }
  }

  function hubStudentsChangeTimelineZoom(delta, wheelEvent) {
    const track = document.getElementById('hubStudentsTimelineTrack');
    if (!track) return;
    const prevLevel = hubStudentsTimelineZoom.level;
    const next = Math.min(
      HUB_TIMELINE_ZOOM_MAX,
      Math.max(HUB_TIMELINE_ZOOM_MIN, hubStudentsTimelineZoom.level + delta)
    );
    if (Math.abs(next - hubStudentsTimelineZoom.level) < 0.001) return;
    const scroll = hubStudentsTimelineTrackScrollEl(track);
    const prevScrollWidth = scroll ? scroll.scrollWidth : 0;
    const prevScrollLeft = scroll ? scroll.scrollLeft : 0;
    const prevTrackW = track.offsetWidth || Math.round(hubStudentsTimelineZoom.baseAxisPx * prevLevel);
    hubStudentsTimelineZoom.level = next;
    hubStudentsApplyTimelineTrackWidth(track);
    hubStudentsSyncTimelineRangeWidth(track);
    if (scroll) {
      const newScrollWidth = scroll.scrollWidth;
      if (wheelEvent && Number.isFinite(wheelEvent.clientX)) {
        const rect = scroll.getBoundingClientRect();
        const pointerInView = wheelEvent.clientX - rect.left;
        const anchorContentX = prevScrollLeft + pointerInView;
        const ratio = prevScrollWidth > 0 ? anchorContentX / prevScrollWidth : 0;
        const nextLeft = ratio * newScrollWidth - pointerInView;
        const maxScroll = Math.max(0, newScrollWidth - scroll.clientWidth);
        scroll.scrollLeft = Math.max(0, Math.min(maxScroll, nextLeft));
      } else if (prevTrackW > 0 && prevLevel > HUB_TIMELINE_ZOOM_MIN) {
        const scale = track.offsetWidth / prevTrackW;
        scroll.scrollLeft = Math.max(0, prevScrollLeft * scale);
      } else if (prevLevel <= HUB_TIMELINE_ZOOM_MIN + 0.001) {
        scroll.scrollLeft = 0;
      }
    }
    hubStudentsTimelineRecalcTrackPadding(track, hubStudentsTimelineLiveLayouts);
  }

  function hubStudentsTimelineCanPanView(event) {
    if (!event || event.button !== 0) return false;
    if (hubStudentsTimelineZoom.level <= HUB_TIMELINE_ZOOM_MIN + 0.001) return false;
    if (hubStudentsTimelineDragState) return false;
    if (hubStudentsTimelineViewportDragState) return false;
    const target = event.target;
    if (target && target.closest && target.closest('[data-hub-timeline-draggable]')) return false;
    if (target && target.closest && target.closest('.hub-students-timeline-viewport-handle')) return false;
    return true;
  }

  function hubStudentsStartTimelinePan(event, scrollEl) {
    if (!scrollEl || !hubStudentsTimelineCanPanView(event)) return;
    hubStudentsHideTimelineTip();
    hubStudentsTimelinePanState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: scrollEl.scrollLeft,
      moved: false
    };
    scrollEl.classList.add('is-panning');
    try {
      scrollEl.setPointerCapture(event.pointerId);
    } catch (captureError) { /* ignore */ }
  }

  function hubStudentsMoveTimelinePan(event, scrollEl) {
    const pan = hubStudentsTimelinePanState;
    if (!pan || !scrollEl || event.pointerId !== pan.pointerId) return;
    const dx = event.clientX - pan.startX;
    if (Math.abs(dx) > HUB_TIMELINE_DRAG_CLICK_PX) pan.moved = true;
    scrollEl.scrollLeft = pan.startScrollLeft - dx;
    if (pan.moved) event.preventDefault();
  }

  function hubStudentsEndTimelinePan(event, scrollEl) {
    const pan = hubStudentsTimelinePanState;
    if (!pan || !scrollEl || event.pointerId !== pan.pointerId) return;
    scrollEl.classList.remove('is-panning');
    hubStudentsTimelinePanState = null;
    try {
      if (scrollEl.hasPointerCapture(event.pointerId)) {
        scrollEl.releasePointerCapture(event.pointerId);
      }
    } catch (releaseError) { /* ignore */ }
  }

  function hubStudentsTimelineDisplayPercent(percent, nudgePercent) {
    const raw = Math.min(100, Math.max(0, Number(percent) || 0))
      + (Number(nudgePercent) || 0);
    const p = Math.min(100, Math.max(0, raw));
    const pad = HUB_TIMELINE_AXIS_EDGE_PAD_PCT;
    return pad + (p * (100 - pad * 2) / 100);
  }

  function hubStudentsTimelineLayoutEffectivePercent(layout) {
    return Number(layout?.percent) || 0;
  }

  function hubStudentsTimelineMarkerAnchorPercent(layout) {
    const nudge = layout && layout.manualLayout === true
      ? (Number(layout.axisNudgePercent) || 0)
      : 0;
    return hubStudentsTimelineDisplayPercent(layout?.percent, nudge);
  }

  function hubStudentsTimelineSignedElbow(branchSide, elbowPx) {
    const elbow = hubStudentsTimelineResolveElbowPx(elbowPx, 0);
    return branchSide === 'left' ? -elbow : elbow;
  }

  function hubStudentsTimelineApplySignedElbowDrag(layout, startSignedElbow, dx, limits) {
    const cap = limits.elbowMax;
    const signed = startSignedElbow + dx * HUB_TIMELINE_ELBOW_DRAG_SCALE;
    if (signed >= 0) {
      layout.branchSide = 'right';
      layout.elbowWPx = Math.min(cap, Math.max(HUB_TIMELINE_ELBOW_MIN_PX, Math.round(signed)));
    } else {
      layout.branchSide = 'left';
      layout.elbowWPx = Math.min(cap, Math.max(HUB_TIMELINE_ELBOW_MIN_PX, Math.round(-signed)));
    }
  }

  function hubStudentsTimelineSignedStem(side, stemLen) {
    const stem = Math.max(0, Number(stemLen) || 0);
    return side === 'above' ? -stem : stem;
  }

  function hubStudentsTimelineApplySignedStemDrag(layout, drag, dy, limits, clientY) {
    const cap = limits.stemMax;
    const signed = drag.startSignedStem + dy;
    const prevSide = drag.startSide === 'above' ? 'above' : 'below';
    if (signed >= 0) {
      layout.side = 'below';
      layout.stemLen = Math.min(cap, Math.max(0, Math.round(signed)));
    } else {
      layout.side = 'above';
      layout.stemLen = Math.min(cap, Math.max(0, Math.round(-signed)));
    }
    const sideFlipped = layout.side !== prevSide;
    if (sideFlipped) {
      drag.startSide = layout.side;
      drag.startSignedStem = hubStudentsTimelineSignedStem(layout.side, layout.stemLen);
      drag.startStemLen = layout.stemLen;
      drag.startY = clientY;
    }
    return sideFlipped;
  }

  function hubStudentsTimelineDragLimits(track) {
    const scroll = hubStudentsTimelineTrackScrollEl(track);
    const viewH = scroll && scroll.clientHeight > 0 ? scroll.clientHeight : 520;
    const stemMax = Math.min(
      HUB_TIMELINE_STEM_MAX_PX,
      Math.max(360, Math.floor(viewH * 0.48))
    );
    const elbowMax = Math.min(HUB_TIMELINE_ELBOW_MAX_PX, Math.max(220, Math.floor(viewH * 0.22)));
    return { stemMax: stemMax, elbowMax: elbowMax, viewH: viewH };
  }

  function hubStudentsTimelineLayoutPrefsKey(studentId) {
    return HUB_TIMELINE_LAYOUT_PREFS_PREFIX + String(studentId || '').trim();
  }

  function hubStudentsLoadTimelineLayoutPrefs(studentId) {
    try {
      const raw = global.localStorage.getItem(hubStudentsTimelineLayoutPrefsKey(studentId));
      if (!raw) return {};
      const bag = JSON.parse(raw);
      return bag && typeof bag === 'object' ? bag : {};
    } catch (error) {
      return {};
    }
  }

  function hubStudentsSaveTimelineLayoutPref(studentId, eventId, patch) {
    const id = String(eventId || '').trim();
    const sid = String(studentId || '').trim();
    if (!id || !sid || !patch || typeof patch !== 'object') return;
    const bag = hubStudentsLoadTimelineLayoutPrefs(sid);
    bag[id] = Object.assign({}, bag[id] || {}, patch);
    try {
      global.localStorage.setItem(hubStudentsTimelineLayoutPrefsKey(sid), JSON.stringify(bag));
    } catch (error) { /* quota */ }
  }

  function hubStudentsApplyTimelineLayoutPrefs(layouts, studentId) {
    const prefs = hubStudentsLoadTimelineLayoutPrefs(studentId);
    return (Array.isArray(layouts) ? layouts : []).map(function (layout) {
      const eventId = String(layout?.event?.id || '').trim();
      const pref = eventId ? prefs[eventId] : null;
      if (!pref) return layout;
      const next = Object.assign({}, layout);
      if (pref.side === 'above' || pref.side === 'below') next.side = pref.side;
      if (pref.branchSide === 'left' || pref.branchSide === 'right') next.branchSide = pref.branchSide;
      if (Number.isFinite(Number(pref.stemLen))) next.stemLen = Number(pref.stemLen);
      if (Number.isFinite(Number(pref.elbowWPx))) next.elbowWPx = Number(pref.elbowWPx);
      if (pref.manual === true) {
        next.manualLayout = true;
        next.axisNudgePercent = 0;
      } else if (Number.isFinite(Number(pref.axisNudgePercent))) {
        next.axisNudgePercent = Number(pref.axisNudgePercent);
      }
      return next;
    });
  }

  function hubStudentsTimelineOverlapArea(a, b) {
    const left = Math.max(a.x, b.x);
    const right = Math.min(a.x + a.w, b.x + b.w);
    const top = Math.max(a.y, b.y);
    const bottom = Math.min(a.y + a.h, b.y + b.h);
    if (right <= left || bottom <= top) return 0;
    return (right - left) * (bottom - top);
  }

  function hubStudentsTimelineCollectOccupancyRects(layout, trackW) {
    const tw = Math.max(1, Number(trackW) || 960);
    const displayPct = hubStudentsTimelineMarkerAnchorPercent(layout);
    const dotX = (displayPct / 100) * tw;
    const stemLen = Math.max(HUB_TIMELINE_STEM_MIN_PX, Number(layout.stemLen) || HUB_TIMELINE_STEM_BASE_PX);
    const elbowW = hubStudentsTimelineResolveElbowPx(layout.elbowWPx, HUB_TIMELINE_ELBOW_BASE_PX);
    const branchSide = layout.branchSide === 'left' ? 'left' : 'right';
    const side = layout.side === 'above' ? 'above' : 'below';
    const cardW = HUB_TIMELINE_CARD_WIDTH_PX;
    const cardH = HUB_TIMELINE_CARD_HEIGHT_PX;
    const pad = 6;
    const stemRect = {
      x: dotX - 4,
      y: side === 'below' ? 0 : -stemLen,
      w: 8,
      h: stemLen
    };
    let cardX = branchSide === 'right' ? dotX + elbowW - 2 : dotX - elbowW - cardW;
    let cardY = side === 'below' ? stemLen - cardH + 8 : -stemLen - 8;
    const cardRect = { x: cardX, y: cardY, w: cardW, h: cardH + pad };
    return [stemRect, cardRect];
  }

  function hubStudentsTimelineLayoutScore(layout, trackW, placedRects, placedLayouts) {
    const rects = hubStudentsTimelineCollectOccupancyRects(layout, trackW);
    let score = 0;
    const bucket = hubStudentsTimelineBucketKey(layout.percent);
    placedRects.forEach(function (placed) {
      rects.forEach(function (rect) {
        const overlap = hubStudentsTimelineOverlapArea(rect, placed);
        score += overlap;
        if (overlap > 0 && placed.bucket === bucket) score += overlap * 1.5;
      });
    });
    const cardRect = rects[1];
    if (cardRect.x < 0) score += Math.abs(cardRect.x) * 12;
    if (cardRect.x + cardRect.w > trackW) score += (cardRect.x + cardRect.w - trackW) * 12;
    score += (Number(layout.stemLen) || 0) * 0.035;
    score += (Number(layout.elbowWPx) || 0) * 0.02;

    const balance = hubStudentsTimelineBalanceApi();
    const layoutsForBalance = Array.isArray(placedLayouts) ? placedLayouts : [];
    if (balance && layoutsForBalance.length) {
      const candSide = layout.side === 'above' ? 'above' : 'below';
      const percent = Number(layout.percent) || 0;
      score += balance.hubTimelineLayoutRegionalLoad(
        layoutsForBalance,
        percent,
        candSide,
        balance.HUB_TIMELINE_REGIONAL_WINDOW_PCT
      ) * 0.08;
      const belowLoad = balance.hubTimelineLayoutSideLoad(layoutsForBalance, 'below');
      const aboveLoad = balance.hubTimelineLayoutSideLoad(layoutsForBalance, 'above');
      const candFoot = balance.hubTimelineLayoutSideFootprint(layout);
      const afterBelow = belowLoad + (candSide === 'below' ? candFoot : 0);
      const afterAbove = aboveLoad + (candSide === 'above' ? candFoot : 0);
      const imbalanceBefore = Math.abs(belowLoad - aboveLoad);
      const imbalanceAfter = Math.abs(afterBelow - afterAbove);
      score -= Math.max(0, imbalanceBefore - imbalanceAfter) * 0.15;
      if (candSide === 'below' && belowLoad > aboveLoad) {
        score += (belowLoad - aboveLoad) * 0.05;
      } else if (candSide === 'above' && aboveLoad > belowLoad) {
        score += (aboveLoad - belowLoad) * 0.05;
      }
    }
    return score;
  }

  function hubStudentsTimelineUniqueSortedInts(values, minVal, maxVal) {
    const seen = {};
    const out = [];
    (Array.isArray(values) ? values : []).forEach(function (raw) {
      const n = Math.min(maxVal, Math.max(minVal, Math.round(Number(raw))));
      if (!Number.isFinite(n) || seen[n]) return;
      seen[n] = true;
      out.push(n);
    });
    return out.sort(function (a, b) { return a - b; });
  }

  function hubStudentsTimelineLayoutCandidates(layout) {
    const p = Number(layout.percent) || 0;
    const baseStem = Number(layout.stemLen) || HUB_TIMELINE_STEM_BASE_PX;
    const baseElbow = hubStudentsTimelineResolveElbowPx(layout.elbowWPx, HUB_TIMELINE_ELBOW_BASE_PX);
    const stems = hubStudentsTimelineUniqueSortedInts([
      baseStem,
      baseStem + HUB_TIMELINE_STEM_STEP_PX,
      baseStem + HUB_TIMELINE_STEM_STEP_PX * 2,
      baseStem + HUB_TIMELINE_STEM_STEP_PX * 3,
      baseStem + HUB_TIMELINE_STEM_STEP_PX * 4,
      baseStem - HUB_TIMELINE_STEM_STEP_PX,
      HUB_TIMELINE_STEM_FIRST_ON_DATE_PX,
      HUB_TIMELINE_STEM_BASE_PX + (Number(layout.laneIdx) + 1) * HUB_TIMELINE_STEM_STEP_PX
    ], HUB_TIMELINE_STEM_MIN_PX, HUB_TIMELINE_STEM_MAX_PX);
    const elbows = hubStudentsTimelineUniqueSortedInts([
      0,
      baseElbow,
      baseElbow + HUB_TIMELINE_ELBOW_STEP_PX,
      baseElbow + HUB_TIMELINE_ELBOW_STEP_PX * 2,
      HUB_TIMELINE_ELBOW_BASE_PX,
      HUB_TIMELINE_ELBOW_BASE_PX + (Number(layout.laneIdx) + 1) * HUB_TIMELINE_ELBOW_STEP_PX
    ], HUB_TIMELINE_ELBOW_MIN_PX, HUB_TIMELINE_ELBOW_MAX_PX);
    const preferredBranch = layout.branchSide === 'left' ? 'left' : 'right';
    const altBranch = preferredBranch === 'left' ? 'right' : 'left';
    const branches = [preferredBranch, altBranch];
    const out = [];
    branches.forEach(function (branch) {
      if (p >= HUB_TIMELINE_EDGE_RIGHT_PCT && branch === 'right') return;
      if (p <= HUB_TIMELINE_EDGE_LEFT_PCT && branch === 'left') return;
      stems.forEach(function (stemLen) {
        elbows.forEach(function (elbowWPx) {
          out.push(Object.assign({}, layout, {
            stemLen: stemLen,
            elbowWPx: elbowWPx,
            branchSide: branch,
            axisNudgePercent: 0
          }));
        });
      });
    });
    if (layout.manualLayout === true) return out;
    const flippedSide = layout.side === 'above' ? 'below' : 'above';
    out.slice().forEach(function (candidate) {
      out.push(Object.assign({}, candidate, { side: flippedSide }));
    });
    return out;
  }

  function hubStudentsTimelinePushPlacedOccupancy(layout, trackW, placed, placedLayouts) {
    const meta = {
      bucket: hubStudentsTimelineBucketKey(layout.percent),
      side: layout.side === 'above' ? 'above' : 'below',
      percent: Number(layout.percent) || 0
    };
    hubStudentsTimelineCollectOccupancyRects(layout, trackW).forEach(function (rect) {
      placed.push(Object.assign({}, rect, meta));
    });
    if (Array.isArray(placedLayouts)) {
      placedLayouts.push({
        percent: meta.percent,
        side: meta.side,
        stemLen: Number(layout.stemLen) || HUB_TIMELINE_STEM_BASE_PX
      });
    }
  }

  function hubStudentsTimelineLayoutCrowding(layout, layouts, trackW) {
    const tw = Math.max(1, Number(trackW) || 960);
    const selfRects = hubStudentsTimelineCollectOccupancyRects(layout, tw);
    let crowd = 0;
    (Array.isArray(layouts) ? layouts : []).forEach(function (other) {
      if (other === layout) return;
      hubStudentsTimelineCollectOccupancyRects(other, tw).forEach(function (orect) {
        selfRects.forEach(function (srect) {
          crowd += hubStudentsTimelineOverlapArea(srect, orect);
        });
      });
    });
    return crowd;
  }

  function hubStudentsRebalanceTimelineSides(layouts, trackW) {
    const tw = Math.max(1, Number(trackW) || 960);
    const items = Array.isArray(layouts) ? layouts : [];
    const REBALANCE_EPS = 1.5;
    const reorder = items.map(function (_, index) { return index; }).filter(function (index) {
      return items[index].manualLayout !== true;
    });
    reorder.sort(function (a, b) {
      return hubStudentsTimelineLayoutCrowding(items[b], items, tw)
        - hubStudentsTimelineLayoutCrowding(items[a], items, tw);
    });
    reorder.forEach(function (index) {
      const layout = items[index];
      const placed = [];
      const placedLayouts = [];
      items.forEach(function (other, otherIndex) {
        if (otherIndex === index) return;
        hubStudentsTimelinePushPlacedOccupancy(other, tw, placed, placedLayouts);
      });
      const curScore = hubStudentsTimelineLayoutScore(layout, tw, placed, placedLayouts);
      const flippedSide = layout.side === 'above' ? 'below' : 'above';
      const flipped = Object.assign({}, layout, { side: flippedSide });
      const flipScore = hubStudentsTimelineLayoutScore(flipped, tw, placed, placedLayouts);
      if (flipScore + REBALANCE_EPS < curScore) {
        layout.side = flippedSide;
      }
    });
    return items;
  }

  async function hubStudentsOptimizeTimelineLayouts(layouts, trackW, onProgress) {
    const items = (Array.isArray(layouts) ? layouts : []).slice()
      .sort(function (a, b) {
        return Number(a.percent) - Number(b.percent)
          || String(a.event?.id || '').localeCompare(String(b.event?.id || ''));
      });
    const placed = [];
    const placedLayouts = [];
    const tw = Math.max(1, Number(trackW) || 960);
    const total = items.length;
    for (let index = 0; index < items.length; index += 1) {
      const layout = items[index];
      if (layout.manualLayout === true) {
        hubStudentsTimelinePushPlacedOccupancy(layout, tw, placed, placedLayouts);
      } else {
        let best = null;
        let bestScore = Infinity;
        hubStudentsTimelineLayoutCandidates(layout).forEach(function (candidate) {
          const score = hubStudentsTimelineLayoutScore(candidate, tw, placed, placedLayouts);
          if (score < bestScore) {
            bestScore = score;
            best = candidate;
          }
        });
        const chosen = best || layout;
        Object.assign(layout, {
          stemLen: chosen.stemLen,
          elbowWPx: chosen.elbowWPx,
          branchSide: chosen.branchSide,
          side: chosen.side === 'above' ? 'above' : 'below',
          axisNudgePercent: 0
        });
        hubStudentsTimelinePushPlacedOccupancy(layout, tw, placed, placedLayouts);
      }
      if (onProgress && (index % 3 === 0 || index === total - 1)) {
        const pct = 80 + Math.round(((index + 1) / Math.max(1, total)) * 10);
        onProgress(pct, 'Organizing cards (stem, indent, and side)…');
        await hubStudentsTimelineForcePaint();
      }
    }
    hubStudentsRebalanceTimelineSides(items, tw);
    return hubStudentsClampTimelineEdgeLayouts(items);
  }

  function hubStudentsFindTimelineLayoutByEventId(eventId) {
    const id = String(eventId || '').trim();
    if (!id || !Array.isArray(hubStudentsTimelineLiveLayouts)) return null;
    return hubStudentsTimelineLiveLayouts.find(function (layout) {
      return String(layout?.event?.id || '') === id;
    }) || null;
  }

  function hubStudentsApplyTimelineMarkerLayout(marker, layout) {
    if (!marker || !layout) return;
    const side = layout.side === 'above' ? 'above' : 'below';
    const branchSide = layout.branchSide === 'left' ? 'left' : 'right';
    marker.className = 'hub-students-timeline-marker hub-students-timeline-marker--' + side
      + ' hub-students-timeline-marker--branch-' + branchSide;
    const stemLen = Math.round(Number(layout.stemLen) || HUB_TIMELINE_STEM_BASE_PX);
    const elbowWPx = Math.round(hubStudentsTimelineResolveElbowPx(layout.elbowWPx, HUB_TIMELINE_ELBOW_BASE_PX));
    marker.style.left = String(hubStudentsTimelineMarkerAnchorPercent(layout)) + '%';
    marker.style.setProperty('--stem-len', String(stemLen) + 'px');
    marker.style.setProperty('--elbow-w', String(elbowWPx) + 'px');
    const elbow = marker.querySelector('.hub-students-timeline-elbow');
    if (elbow) {
      elbow.className = 'hub-students-timeline-elbow hub-students-timeline-elbow--' + side
        + ' hub-students-timeline-elbow--branch-' + branchSide;
    }
    const stem = marker.querySelector('.hub-students-timeline-stem');
    if (stem) stem.className = 'hub-students-timeline-stem hub-students-timeline-stem--' + side;
  }

  function hubStudentsTimelineRecalcTrackPadding(track, layouts) {
    if (!track) return;
    let maxBelowPx = 80;
    let maxAbovePx = 80;
    (Array.isArray(layouts) ? layouts : []).forEach(function (layout) {
      const elbowW = hubStudentsTimelineResolveElbowPx(layout.elbowWPx, HUB_TIMELINE_ELBOW_APPROX_PX);
      const totalStem = (Number(layout.stemLen) || 0) + HUB_TIMELINE_EVENT_CARD_APPROX_PX + elbowW;
      if (layout.side === 'above') {
        if (totalStem > maxAbovePx) maxAbovePx = totalStem;
      } else if (totalStem > maxBelowPx) {
        maxBelowPx = totalStem;
      }
    });
    track.style.paddingTop = String(Math.ceil(maxAbovePx) + 32) + 'px';
    track.style.paddingBottom = String(Math.ceil(maxBelowPx) + 32) + 'px';
  }

  function hubStudentsClampTimelineEdgeLayouts(layouts, options) {
    const items = Array.isArray(layouts) ? layouts : [];
    const freezeAxisNudge = Boolean(options && options.freezeAxisNudge);
    const allowBranchChoice = Boolean(options && options.allowBranchChoice);
    items.forEach(function (layout) {
      const p = Number(layout.percent);
      if (p >= HUB_TIMELINE_EDGE_RIGHT_PCT) {
        if (!allowBranchChoice) layout.branchSide = 'left';
      } else if (p <= HUB_TIMELINE_EDGE_LEFT_PCT) {
        if (!allowBranchChoice) layout.branchSide = 'right';
      }
      if (!freezeAxisNudge && layout.manualLayout !== true) {
        layout.axisNudgePercent = 0;
      }
    });
    return items;
  }

  function hubStudentsResolveTimelineBranchSide(side, sideOrdinal, percent) {
    const p = Number(percent) || 0;
    if (p >= 88) return 'left';
    if (p <= 12) return 'right';
    if (side === 'below') {
      return sideOrdinal % 2 === 0 ? 'right' : 'left';
    }
    return sideOrdinal % 2 === 0 ? 'left' : 'right';
  }

  function hubStudentsApplyTimelineTrackWidth(track, options) {
    const opts = options && typeof options === 'object' ? options : {};
    if (!track) return { availW: 0, trackW: 0, axisTarget: 0, baseAxisPx: 0, zoomLevel: HUB_TIMELINE_ZOOM_MIN };
    const scroll = hubStudentsTimelineTrackScrollEl(track);
    const availW = scroll && scroll.clientWidth > 0 ? scroll.clientWidth : 0;
    const computedBase = availW > 0 ? Math.round(availW * HUB_TIMELINE_AXIS_WIDTH_RATIO) : 960;
    if (opts.captureBase === true || !hubStudentsTimelineZoom.baseAxisPx) {
      hubStudentsTimelineZoom.baseAxisPx = computedBase;
    }
    const baseAxis = hubStudentsTimelineZoom.baseAxisPx || computedBase;
    const level = Math.min(
      HUB_TIMELINE_ZOOM_MAX,
      Math.max(HUB_TIMELINE_ZOOM_MIN, Number(hubStudentsTimelineZoom.level) || HUB_TIMELINE_ZOOM_MIN)
    );
    hubStudentsTimelineZoom.level = level;
    const axisTarget = Math.round(baseAxis * level);
    track.style.width = String(axisTarget) + 'px';
    track.style.minWidth = '0';
    track.style.maxWidth = String(axisTarget) + 'px';
    if (level <= HUB_TIMELINE_ZOOM_MIN + 0.001) {
      track.style.marginLeft = 'auto';
      track.style.marginRight = 'auto';
      if (scroll) scroll.scrollLeft = 0;
    } else {
      track.style.marginLeft = '0';
      track.style.marginRight = '0';
    }
    hubStudentsSyncTimelineZoomUi(scroll);
    hubStudentsSyncTimelineRangeWidth(track);
    return {
      availW: availW,
      trackW: axisTarget,
      axisTarget: axisTarget,
      baseAxisPx: baseAxis,
      zoomLevel: level
    };
  }

  function hubStudentsAssignTimelineLayout(events, minDate, maxDate) {
    const rows = Array.isArray(events) ? events : [];
    const positioned = rows.map(function (event) {
      const dateKey = String(event?.date || '').trim();
      return {
        event: event,
        dateKey: dateKey,
        percent: hubStudentsTimelinePositionPercent(dateKey, minDate, maxDate)
      };
    }).sort(function (a, b) {
      return a.percent - b.percent
        || String(a.event?.id || '').localeCompare(String(b.event?.id || ''));
    });

    const belowByBucket = {};
    const aboveByBucket = {};
    const bucketBranchAnchor = {};
    let belowTotal = 0;
    let aboveTotal = 0;
    const assignedLayouts = [];
    const balance = hubStudentsTimelineBalanceApi();

    return positioned.map(function (row) {
      const bucket = row.percent.toFixed(3);
      if (!belowByBucket[bucket]) belowByBucket[bucket] = 0;
      if (!aboveByBucket[bucket]) aboveByBucket[bucket] = 0;

      let side = 'below';
      if (balance && typeof balance.pickHubTimelineLayoutSide === 'function') {
        side = balance.pickHubTimelineLayoutSide({
          percent: row.percent,
          bucket: bucket,
          belowByBucket: belowByBucket,
          aboveByBucket: aboveByBucket,
          assignedLayouts: assignedLayouts,
          maxPerBucketPerSide: HUB_TIMELINE_MAX_CARDS_PER_BUCKET_PER_SIDE
        });
      }

      let laneIdx = 0;
      if (side === 'below') {
        laneIdx = belowByBucket[bucket];
        belowByBucket[bucket] += 1;
        belowTotal += 1;
      } else {
        laneIdx = aboveByBucket[bucket];
        aboveByBucket[bucket] += 1;
        aboveTotal += 1;
      }

      const sideOrdinal = side === 'below' ? belowTotal : aboveTotal;
      const p = row.percent;
      let stemLen = HUB_TIMELINE_STEM_BASE_PX + (laneIdx + 1) * HUB_TIMELINE_STEM_STEP_PX;
      let branchSide = hubStudentsResolveTimelineBranchSide(side, sideOrdinal, p);
      let elbowWPx = HUB_TIMELINE_ELBOW_BASE_PX + laneIdx * HUB_TIMELINE_ELBOW_STEP_PX;

      if (laneIdx === 0) {
        stemLen = HUB_TIMELINE_STEM_FIRST_ON_DATE_PX;
        elbowWPx = HUB_TIMELINE_ELBOW_MIN_PX;
        bucketBranchAnchor[bucket] = branchSide;
      } else {
        stemLen = HUB_TIMELINE_STEM_FIRST_ON_DATE_PX
          + (laneIdx + 1) * HUB_TIMELINE_STEM_STEP_PX;
        const anchorBranch = bucketBranchAnchor[bucket];
        if (anchorBranch) {
          branchSide = anchorBranch === 'left' ? 'right' : 'left';
          if (p >= HUB_TIMELINE_EDGE_RIGHT_PCT) branchSide = 'left';
          if (p <= HUB_TIMELINE_EDGE_LEFT_PCT) branchSide = 'right';
          const sameBranchAsFirst = branchSide === anchorBranch;
          elbowWPx = sameBranchAsFirst
            ? HUB_TIMELINE_ELBOW_BASE_PX + (laneIdx + 1) * HUB_TIMELINE_ELBOW_STEP_PX
            : HUB_TIMELINE_ELBOW_MIN_PX;
        } else {
          elbowWPx = HUB_TIMELINE_ELBOW_MIN_PX;
        }
      }

      assignedLayouts.push({
        percent: row.percent,
        side: side,
        stemLen: stemLen
      });

      return {
        event: row.event,
        dateKey: row.dateKey,
        percent: row.percent,
        side: side,
        stemLen: stemLen,
        laneIdx: laneIdx,
        branchSide: branchSide,
        elbowWPx: elbowWPx,
        axisNudgePercent: 0
      };
    });
  }

  function hubStudentsFormatTimelineTipText(event) {
    const bag = event && typeof event === 'object' ? event : {};
    const dateRaw = String(bag.date || bag.dateKey || '').trim();
    const endRaw = String(bag.endDate || '').trim();
    let dateLine = dateRaw ? ('Date: ' + formatHubDateKey(dateRaw)) : '';
    if (hubStudentsIsTimelineSpanEvent(bag) && dateRaw && endRaw) {
      dateLine = 'From: ' + formatHubDateKey(dateRaw) + ' · To: ' + formatHubDateKey(endRaw);
    }
    const tooltipLines = Array.isArray(bag.tooltipLines) ? bag.tooltipLines : [];
    if (tooltipLines.length) {
      return [dateLine]
        .concat(tooltipLines.map(function (line) { return String(line || '').trim(); }).filter(Boolean))
        .filter(Boolean)
        .join('\n');
    }
    const title = String(bag.label || bag.type || 'Event').trim();
    const detail = String(bag.sublabel || '').trim();
    const typeLabel = String(bag.type || '').trim().replace(/_/g, ' ');
    return [dateLine, title, detail, typeLabel].filter(Boolean).join('\n');
  }

  let hubStudentsTimelineTipEl = null;
  let hubStudentsTimelineTipAnchor = null;

  function hubStudentsEnsureTimelineTip() {
    if (hubStudentsTimelineTipEl && hubStudentsTimelineTipEl.isConnected) return hubStudentsTimelineTipEl;
    hubStudentsTimelineTipEl = document.createElement('div');
    hubStudentsTimelineTipEl.className = 'sch-event-tip';
    hubStudentsTimelineTipEl.setAttribute('role', 'tooltip');
    hubStudentsTimelineTipEl.hidden = true;
    document.body.appendChild(hubStudentsTimelineTipEl);
    return hubStudentsTimelineTipEl;
  }

  function hubStudentsHideTimelineTip() {
    const tipEl = hubStudentsTimelineTipEl;
    if (!tipEl) return;
    tipEl.classList.remove('is-visible', 'is-below');
    tipEl.hidden = true;
    tipEl.innerHTML = '';
    hubStudentsTimelineTipAnchor = null;
  }

  function hubStudentsShowTimelineTip(target) {
    if (!target) return;
    const tipEl = hubStudentsEnsureTimelineTip();
    const label = String(target.getAttribute('data-tip') || '').trim();
    if (!label) {
      hubStudentsHideTimelineTip();
      return;
    }
    const tipBg = target.getAttribute('data-tip-bg') || '#0f172a';
    const tipFg = target.getAttribute('data-tip-fg') || '#ffffff';
    const tipBorder = target.getAttribute('data-tip-border') || '#0d6efd';
    const parts = label.split('\n').map(function (part) {
      return String(part || '').trim();
    }).filter(Boolean);
    tipEl.innerHTML = parts.map(function (part, index) {
      const isDate = /^Date:/i.test(part);
      return [
        '<span class="sch-tip-line',
        index > 0 ? ' sch-tip-sub' : '',
        isDate ? ' sch-tip-date' : '',
        '">',
        escapeHtml(part),
        '</span>'
      ].join('');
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
    left = Math.max(pad + tipWidth / 2, Math.min(left, window.innerWidth - pad - tipWidth / 2));
    tipEl.style.left = String(left) + 'px';
    if ((rect.top - tipHeight - 14) < pad) {
      tipEl.classList.add('is-below');
      tipEl.style.top = String(Math.min(window.innerHeight - pad - tipHeight, rect.bottom)) + 'px';
    } else {
      tipEl.style.top = String(Math.max(8, rect.top)) + 'px';
    }
    tipEl.classList.add('is-visible');
    hubStudentsTimelineTipAnchor = target;
  }

  function hubStudentsRenderTimelineSpan(event, axisMinDate, axisMaxDate) {
    const start = String(event?.date || '').trim();
    const end = String(event?.endDate || '').trim() || start;
    if (!start || !end) return '';
    const typeClass = hubStudentsTimelineEventTypeClass(event);
    const leftPct = hubStudentsTimelinePositionPercent(start, axisMinDate, axisMaxDate);
    const rightPct = hubStudentsTimelinePositionPercent(end, axisMinDate, axisMaxDate);
    const leftPos = hubStudentsTimelineDisplayPercent(leftPct, 0);
    const rightPos = hubStudentsTimelineDisplayPercent(rightPct, 0);
    const widthPct = Math.max(0.4, rightPos - leftPos);
    const tipText = escapeHtml(hubStudentsFormatTimelineTipText(event || {}));
    const actionAttr = hubStudentsEncodeTimelineAction(event?.action);
    const eventId = escapeHtml(String(event?.id || ''));
    const label = escapeHtml(String(event?.label || 'On hold'));
    return [
      '<button type="button" class="hub-students-timeline-span ' + typeClass + '"',
      ' style="left:' + String(leftPos) + '%;width:' + String(widthPct) + '%;"',
      ' data-hub-timeline-event-id="' + eventId + '"',
      ' data-hub-timeline-span="1"',
      ' data-hub-timeline-action="' + actionAttr + '"',
      ' data-tip="' + tipText + '"',
      ' data-tip-bg="#334155" data-tip-fg="#f8fafc" data-tip-border="#94a3b8"',
      ' aria-label="' + label + '">',
      '<span class="hub-students-timeline-span-cap hub-students-timeline-span-cap--start" aria-hidden="true"></span>',
      '<span class="hub-students-timeline-span-cap hub-students-timeline-span-cap--end" aria-hidden="true"></span>',
      '<span class="visually-hidden">' + label + '</span>',
      '</button>'
    ].join('');
  }

  function hubStudentsRenderTimelineMarker(layout) {
    const event = layout?.event;
    const typeClass = hubStudentsTimelineEventTypeClass(event);
    const label = escapeHtml(String(event?.label || event?.type || 'Event'));
    const dateRaw = String(layout?.dateKey || event?.date || '').trim();
    const dateLabel = escapeHtml(formatHubDateKey(dateRaw, { year: 'numeric', month: 'short', day: 'numeric' }));
    const tipText = escapeHtml(hubStudentsFormatTimelineTipText(event || {}));
    const actionAttr = hubStudentsEncodeTimelineAction(event?.action);
    const eventId = escapeHtml(String(event?.id || ''));
    const side = layout?.side === 'above' ? 'above' : 'below';
    const stemLen = Number(layout?.stemLen) || HUB_TIMELINE_STEM_BASE_PX;
    const elbowWPx = hubStudentsTimelineResolveElbowPx(layout?.elbowWPx, HUB_TIMELINE_ELBOW_BASE_PX);
    const percent = Number(layout?.percent);
    const branchSide = layout?.branchSide === 'left' ? 'left' : 'right';
    const leftStyle = Number.isFinite(percent)
      ? ('left:' + String(hubStudentsTimelineMarkerAnchorPercent(layout)) + '%;')
      : '';
    const cssVars = '--stem-len:' + String(stemLen) + 'px;--elbow-w:' + String(elbowWPx) + 'px;';
    const cardHtml = [
      '<button type="button" class="hub-students-timeline-event ' + typeClass + '"',
      ' data-hub-timeline-event-id="' + eventId + '"',
      ' data-hub-timeline-draggable="1"',
      ' data-hub-timeline-action="' + actionAttr + '"',
      ' data-tip="' + tipText + '"',
      ' data-tip-bg="#0f172a" data-tip-fg="#ffffff" data-tip-border="#0d6efd"',
      ' aria-describedby="hubStudentsTimelineTip">',
      '<span class="hub-students-timeline-event-date">' + dateLabel + '</span>',
      '<span class="hub-students-timeline-event-label">' + label + '</span>',
      '</button>'
    ].join('');
    const dotWrap = [
      '<div class="hub-students-timeline-dot-wrap">',
      '<span class="hub-students-timeline-dot" aria-hidden="true"></span>',
      '</div>'
    ].join('');
    const elbowHtml = [
      '<div class="hub-students-timeline-elbow hub-students-timeline-elbow--' + side + ' hub-students-timeline-elbow--branch-' + branchSide + '">',
      '<span class="hub-students-timeline-elbow-corner" aria-hidden="true"></span>',
      cardHtml,
      '</div>'
    ].join('');
    return [
      '<div class="hub-students-timeline-marker ' + typeClass + ' hub-students-timeline-marker--' + side + ' hub-students-timeline-marker--branch-' + branchSide + '"',
      ' style="' + leftStyle + cssVars + '" role="listitem">',
      '<div class="hub-students-timeline-stem hub-students-timeline-stem--' + side + '">',
      dotWrap,
      elbowHtml,
      '</div>',
      '</div>'
    ].join('');
  }

  async function hubStudentsRenderTimeline(timeline, renderOpts) {
    const opts = renderOpts && typeof renderOpts === 'object' ? renderOpts : {};
    const visibilityOnly = opts.visibilityOnly === true;
    const preserveViewRange = opts.preserveViewRange === true;
    const viewportDragFullAxis = opts.viewportDragFullAxis === true;
    const wrap = document.getElementById('hubStudentsTimelineWrap');
    const empty = document.getElementById('hubStudentsTimelineEmpty');
    const track = document.getElementById('hubStudentsTimelineTrack');
    const minLabel = document.getElementById('hubStudentsTimelineMinLabel');
    const maxLabel = document.getElementById('hubStudentsTimelineMaxLabel');
    const truncated = document.getElementById('hubStudentsTimelineTruncated');
    const titleEl = document.getElementById('hubStudentsTimelineModalLabel');
    if (!wrap || !empty || !track) return;

    const payload = timeline && typeof timeline === 'object' ? timeline : {};
    if (!visibilityOnly) {
      hubStudentsTimelineRawPayload = payload;
      hubStudentsResetTimelineLegendVisibility();
    }
    const meta = payload.meta && typeof payload.meta === 'object' ? payload.meta : {};
    const subject = payload.subject && typeof payload.subject === 'object'
      ? payload.subject
      : (payload.student && typeof payload.student === 'object' ? payload.student : {});
    const applied = hubStudentsTimelineAppliedRange(payload);
    const axisMinDate = String(applied.minDate || '').trim();
    const axisMaxDate = String(applied.maxDate || '').trim();
    hubStudentsTimelineAxisRange = { minDate: axisMinDate, maxDate: axisMaxDate };
    if (!preserveViewRange || !String(hubStudentsTimelineViewRange.startDate || '').trim()) {
      hubStudentsTimelineViewRange = { startDate: axisMinDate, endDate: axisMaxDate };
    } else {
      hubStudentsNormalizeTimelineViewRange();
    }
    const viewMinDate = String(hubStudentsTimelineViewRange.startDate || axisMinDate).trim();
    const viewMaxDate = String(hubStudentsTimelineViewRange.endDate || axisMaxDate).trim();
    const layoutMinDate = viewportDragFullAxis ? axisMinDate : viewMinDate;
    const layoutMaxDate = viewportDragFullAxis ? axisMaxDate : viewMaxDate;
    const filterMinDate = viewportDragFullAxis ? axisMinDate : viewMinDate;
    const filterMaxDate = viewportDragFullAxis ? axisMaxDate : viewMaxDate;
    const allEvents = Array.isArray(payload.events) ? payload.events : [];
    const events = hubStudentsFilterTimelineEventsByVisibility(allEvents);
    const visibleEvents = events.filter(function (row) {
      return hubStudentsTimelineEventInView(row, filterMinDate, filterMaxDate);
    });
    const spanEvents = visibleEvents.filter(hubStudentsIsTimelineSpanEvent);
    const pointEvents = visibleEvents.filter(function (row) {
      return !hubStudentsIsTimelineSpanEvent(row);
    });

    if (!visibilityOnly) {
      const legendCatalog = Array.isArray(meta.sourceCatalog) && meta.sourceCatalog.length
        ? meta.sourceCatalog
        : timelineActiveContext.sourceCatalog;
      hubStudentsRenderTimelineLegend(legendCatalog);
      hubStudentsUpdateTimelineAxisProgress(46, 'Building timeline…');
      await hubStudentsTimelineForcePaint();
    }

    if (titleEl) {
      const baseTitle = String(timelineActiveContext.title || 'Timeline').trim();
      const name = String(subject.label || subject.name || subject.id || '').trim();
      titleEl.textContent = name ? baseTitle + ' — ' + name : baseTitle;
    }
    if (minLabel) minLabel.textContent = viewMinDate || axisMinDate || '…';
    if (maxLabel) maxLabel.textContent = viewMaxDate || axisMaxDate || '…';

    if (!visibleEvents.length || !axisMinDate || !axisMaxDate || !viewMinDate || !viewMaxDate) {
      if (!visibilityOnly) {
        hubStudentsUpdateTimelineAxisProgress(100, allEvents.length
          ? 'No events match the current visibility filters.'
          : 'No dated events to display.');
        await hubStudentsTimelineForcePaint();
      }
      if (visibilityOnly && allEvents.length && axisMinDate && axisMaxDate) {
        empty.classList.remove('d-none');
        wrap.classList.remove('d-none');
        track.innerHTML = '';
        hubStudentsSyncTimelineViewportUi();
        hubStudentsTimelineLoadUi(false);
        empty.textContent = events.length
          ? 'No events fall inside the visible date range. Widen the axis handles or adjust legend filters.'
          : 'No events are visible for the selected filters. Adjust the legend toggles or reload with different sources and dates.';
        return;
      }
      wrap.classList.add('d-none');
      empty.classList.remove('d-none');
      empty.textContent = allEvents.length
        ? 'No events are visible for the selected filters. Adjust the legend toggles or reload with different sources and dates.'
        : 'No dated events were found with the selected range and sources.';
      track.innerHTML = '';
      track.classList.remove('is-loading');
      if (truncated) truncated.classList.add('d-none');
      hubStudentsTimelineLoadUi(false);
      return;
    }

    empty.classList.add('d-none');

    if (truncated) truncated.classList.toggle('d-none', payload.truncated !== true);

    const studentId = String(subject.id || timelineActiveContext.id || '').trim();
    hubStudentsTimelineActiveStudentId = studentId;
    if (!visibilityOnly) {
      hubStudentsApplyTimelineTrackWidth(track);
    }

    if (!visibilityOnly) {
      hubStudentsUpdateTimelineAxisProgress(56, 'Placing ' + String(pointEvents.length) + ' events on the axis…');
      await hubStudentsTimelineForcePaint();
    }
    let layouts = hubStudentsAssignTimelineLayout(pointEvents, layoutMinDate, layoutMaxDate);

    if (!visibilityOnly) {
      hubStudentsUpdateTimelineAxisProgress(68, 'Applying saved card layout preferences…');
      await hubStudentsTimelineForcePaint();
    }
    layouts = hubStudentsApplyTimelineLayoutPrefs(layouts, studentId);

    const scroll = hubStudentsTimelineTrackScrollEl(track);
    const estTrackW = scroll && scroll.clientWidth > 0
      ? Math.round(scroll.clientWidth * HUB_TIMELINE_AXIS_WIDTH_RATIO)
      : 960;

    if (!visibilityOnly) {
      hubStudentsUpdateTimelineAxisProgress(72, 'Organizing cards (stem, indent, and side)…');
      await hubStudentsTimelineForcePaint();
    }
    layouts = await hubStudentsOptimizeTimelineLayouts(layouts, estTrackW, visibilityOnly
      ? null
      : function (pct, note) {
        hubStudentsUpdateTimelineAxisProgress(pct, note);
      });
    hubStudentsTimelineLiveLayouts = layouts;
    hubStudentsTimelineRecalcTrackPadding(track, layouts);

    if (!visibilityOnly) {
      hubStudentsUpdateTimelineAxisProgress(92, 'Drawing timeline cards and connectors…');
      await hubStudentsTimelineForcePaint();
    }
    const spanLayerHtml = spanEvents.length
      ? '<div class="hub-students-timeline-span-layer" aria-hidden="false">' +
        spanEvents.map(function (row) {
          return hubStudentsRenderTimelineSpan(row, layoutMinDate, layoutMaxDate);
        }).join('') +
        '</div>'
      : '';
    const monthLayerHtml = hubStudentsRenderTimelineMonthMarkers(layoutMinDate, layoutMaxDate);
    track.innerHTML = monthLayerHtml + spanLayerHtml + layouts.map(hubStudentsRenderTimelineMarker).join('');
    track.setAttribute('role', 'list');
    hubStudentsResetTimelineScrollForViewport();
    hubStudentsApplyTimelineTrackWidth(track, visibilityOnly ? undefined : { captureBase: true });

    if (!visibilityOnly) {
      hubStudentsUpdateTimelineAxisProgress(100, 'Timeline ready.');
      await hubStudentsTimelineForcePaint();
    }
    if (typeof global.requestAnimationFrame === 'function') {
      await new Promise(function (resolve) {
        global.requestAnimationFrame(function () {
          hubStudentsResetTimelineScrollForViewport();
          hubStudentsApplyTimelineTrackWidth(track);
          resolve();
        });
      });
    }
    hubStudentsSyncTimelineViewportUi();
    hubStudentsTimelineLoadUi(false);
  }

  async function hubStudentsFetchTimelineLoadOptions() {
    const fetchUrl = String(timelineActiveContext.loadOptionsUrl || '').trim();
    if (!fetchUrl) {
      throw new Error('Timeline load options URL is not configured.');
    }
    const response = await fetch(fetchUrl, {
      headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      credentials: 'same-origin'
    });
    const payload = await response.json().catch(function () {
      return { status: 'error', message: 'Unable to load timeline options.' };
    });
    if (!response.ok || payload.status !== 'success') {
      throw new Error(payload.message || 'Unable to load timeline options.');
    }
    return payload.loadOptions || null;
  }

  async function hubStudentsFetchTimeline(queryOpts) {
    const baseUrl = String(timelineActiveContext.timelineBaseUrl || '').trim();
    if (!baseUrl) {
      throw new Error('Timeline URL is not configured.');
    }
    const q = queryOpts && typeof queryOpts === 'object' ? queryOpts : {};
    const params = new URLSearchParams();
    if (q.startDate) params.set('startDate', String(q.startDate));
    if (q.endDate) params.set('endDate', String(q.endDate));
    if (Array.isArray(q.sources) && q.sources.length) {
      params.set('sources', q.sources.join(','));
    }
    const qs = params.toString();
    const url = baseUrl + (qs ? (baseUrl.indexOf('?') >= 0 ? '&' : '?') + qs : '');
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      credentials: 'same-origin'
    });
    const payload = await response.json().catch(function () {
      return { status: 'error', message: 'Unable to load timeline.' };
    });
    if (!response.ok || payload.status !== 'success') {
      throw new Error(payload.message || 'Unable to load timeline.');
    }
    return payload.timeline || null;
  }

  function hubStudentsTimelineAddMonths(isoDate, monthDelta) {
    const text = String(isoDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return '';
    const parts = text.split('-').map(Number);
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    dt.setUTCMonth(dt.getUTCMonth() + monthDelta);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function hubStudentsTimelineClampIsoDate(value, min, max) {
    const date = String(value || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
    let out = date;
    if (min && out < min) out = min;
    if (max && out > max) out = max;
    return out;
  }

  function hubStudentsSetTimelineLoadDateFields(startDate, endDate) {
    const startEl = document.getElementById('hubStudentsTimelineLoadStart');
    const endEl = document.getElementById('hubStudentsTimelineLoadEnd');
    const min = String(hubStudentsTimelineLoadFullRange.minDate || '').trim();
    const max = String(hubStudentsTimelineLoadFullRange.maxDate || '').trim();
    const start = hubStudentsTimelineClampIsoDate(startDate, min, max);
    const end = hubStudentsTimelineClampIsoDate(endDate, min, max);
    if (startEl) {
      startEl.min = min;
      startEl.max = max;
      startEl.value = start;
    }
    if (endEl) {
      endEl.min = min;
      endEl.max = max;
      endEl.value = end;
    }
  }

  function hubStudentsRenderTimelineSourceCheckboxes(catalog, countsBySource, checkedKeys) {
    const list = document.getElementById('hubStudentsTimelineSourceList');
    if (!list) return;
    const rows = Array.isArray(catalog) ? catalog : HUB_TIMELINE_SOURCE_KEYS.map(function (key) {
      return { key: key, label: HUB_TIMELINE_SOURCE_LABELS[key] || key };
    });
    const defaultKeys = rows.map(function (row) { return String(row.key || '').trim(); }).filter(Boolean);
    const checked = new Set(Array.isArray(checkedKeys) && checkedKeys.length ? checkedKeys : defaultKeys);
    const counts = countsBySource && typeof countsBySource === 'object' ? countsBySource : {};
    list.innerHTML = rows.map(function (row) {
      const key = String(row.key || '').trim();
      const label = escapeHtml(String(row.label || key));
      const count = Number(counts[key]) || 0;
      const on = checked.has(key);
      const typeClass = hubStudentsTimelineSourceTypeClass(key);
      const inputId = 'hubStudentsTimelineSource_' + key;
      return [
        '<label class="hub-students-timeline-source-row ' + typeClass + '" for="' + escapeHtml(inputId) + '">',
        '<input class="form-check-input js-hub-timeline-source flex-shrink-0" type="checkbox"',
        ' id="' + escapeHtml(inputId) + '"',
        ' value="' + escapeHtml(key) + '"',
        on ? ' checked' : '',
        '>',
        '<span class="hub-students-timeline-source-swatch" aria-hidden="true"></span>',
        '<span class="hub-students-timeline-source-label">' + label + '</span>',
        '<span class="hub-students-timeline-source-count badge rounded-pill">' + String(count) + '</span>',
        '</label>'
      ].join('');
    }).join('');
  }

  function hubStudentsReadTimelineLoadSources() {
    return Array.from(document.querySelectorAll('#hubStudentsTimelineSourceList .js-hub-timeline-source:checked'))
      .map(function (el) { return String(el.value || '').trim(); })
      .filter(Boolean);
  }

  function hubStudentsApplyTimelineLoadRangeToken(token) {
    const min = String(hubStudentsTimelineLoadFullRange.minDate || '').trim();
    const max = String(hubStudentsTimelineLoadFullRange.maxDate || '').trim();
    if (!min || !max) return;
    const key = String(token || '').trim().toLowerCase();
    if (key === 'full') {
      hubStudentsSetTimelineLoadDateFields(min, max);
      return;
    }
    const monthsMap = { 'last-3-months': -3, 'last-6-months': -6, 'last-12-months': -12 };
    const monthDelta = monthsMap[key];
    if (monthDelta == null) return;
    let start = hubStudentsTimelineAddMonths(max, monthDelta);
    if (start < min) start = min;
    hubStudentsSetTimelineLoadDateFields(start, max);
    const shortcuts = document.getElementById('hubStudentsTimelineLoadShortcuts');
    if (shortcuts) {
      shortcuts.querySelectorAll('[data-hub-timeline-range]').forEach(function (btn) {
        btn.classList.toggle('active', btn.getAttribute('data-hub-timeline-range') === key);
      });
    }
  }

  async function hubStudentsOpenTimelineLoadModal(restoreLastPrefs) {
    const profile = hubStudentsRequireTimelineContext();
    if (!profile) return;
    const loadTitleEl = document.getElementById('hubStudentsTimelineLoadModalLabel');
    if (loadTitleEl) {
      loadTitleEl.textContent = String(timelineActiveContext.loadModalTitle || 'Load timeline').trim();
    }
    const modalEl = document.getElementById('hubStudentsTimelineLoadModal');
    const busy = document.getElementById('hubStudentsTimelineLoadBusy');
    const form = document.getElementById('hubStudentsTimelineLoadForm');
    const errorEl = document.getElementById('hubStudentsTimelineLoadError');
    const confirmBtn = document.getElementById('hubStudentsTimelineLoadConfirm');
    const spanHint = document.getElementById('hubStudentsTimelineLoadSpanHint');
    if (!modalEl) return;
    if (busy) busy.classList.remove('d-none');
    if (form) form.classList.add('d-none');
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.classList.add('d-none');
    }
    if (confirmBtn) confirmBtn.disabled = true;
    hubStudentsShowModal(modalEl);
    try {
      const loadOptions = await hubStudentsFetchTimelineLoadOptions();
      timelineActiveContext.sourceCatalog = Array.isArray(loadOptions && loadOptions.sources)
        ? loadOptions.sources
        : [];
      hubStudentsTimelineLoadFullRange = loadOptions && loadOptions.fullRange
        ? loadOptions.fullRange
        : { minDate: '', maxDate: '' };
      const min = String(hubStudentsTimelineLoadFullRange.minDate || '').trim();
      const max = String(hubStudentsTimelineLoadFullRange.maxDate || '').trim();
      if (spanHint) {
        spanHint.textContent = min && max
          ? 'Available span: ' + min + ' – ' + max
          : 'No dated events were found for this subject.';
      }
      const prefs = restoreLastPrefs === true
        ? hubStudentsGetTimelineLoadPrefs()
        : { startDate: '', endDate: '', sources: [] };
      const startPref = String(prefs.startDate || min).trim();
      const endPref = String(prefs.endDate || max).trim();
      const catalogRows = Array.isArray(loadOptions && loadOptions.sources) ? loadOptions.sources : [];
      const catalogKeys = catalogRows.map(function (row) { return String(row.key || '').trim(); }).filter(Boolean);
      const sourcesPref = Array.isArray(prefs.sources) && prefs.sources.length
        ? prefs.sources
        : (catalogKeys.length ? catalogKeys : HUB_TIMELINE_SOURCE_KEYS.slice());
      hubStudentsRenderTimelineSourceCheckboxes(loadOptions && loadOptions.sources, loadOptions && loadOptions.countsBySource, sourcesPref);
      hubStudentsSetTimelineLoadDateFields(startPref, endPref);
      if (busy) busy.classList.add('d-none');
      if (form) form.classList.remove('d-none');
      if (confirmBtn) confirmBtn.disabled = !(min && max);
    } catch (error) {
      if (busy) busy.classList.add('d-none');
      if (errorEl) {
        errorEl.textContent = String(error && error.message ? error.message : 'Unable to load timeline options.');
        errorEl.classList.remove('d-none');
      }
    }
  }

  function hubStudentsReadTimelineLoadDateFields() {
    const startEl = document.getElementById('hubStudentsTimelineLoadStart');
    const endEl = document.getElementById('hubStudentsTimelineLoadEnd');
    return {
      startDate: startEl ? String(startEl.value || '').trim() : '',
      endDate: endEl ? String(endEl.value || '').trim() : ''
    };
  }

  async function hubStudentsConfirmTimelineLoad() {
    const profile = hubStudentsRequireTimelineContext();
    if (!profile) return;
    const errorEl = document.getElementById('hubStudentsTimelineLoadError');
    const range = hubStudentsReadTimelineLoadDateFields();
    const sources = hubStudentsReadTimelineLoadSources();
    const min = String(hubStudentsTimelineLoadFullRange.minDate || '').trim();
    const max = String(hubStudentsTimelineLoadFullRange.maxDate || '').trim();
    if (!min || !max) {
      if (errorEl) {
        errorEl.textContent = 'No dated timeline events are available to show.';
        errorEl.classList.remove('d-none');
      }
      return;
    }
    if (!range.startDate || !range.endDate) {
      if (errorEl) {
        errorEl.textContent = 'Choose both start and end dates.';
        errorEl.classList.remove('d-none');
      }
      return;
    }
    if (range.startDate > range.endDate) {
      if (errorEl) {
        errorEl.textContent = 'Start date must be on or before end date.';
        errorEl.classList.remove('d-none');
      }
      return;
    }
    if (range.startDate < min || range.endDate > max) {
      if (errorEl) {
        errorEl.textContent = 'Dates must stay within the available span (' + min + ' – ' + max + ').';
        errorEl.classList.remove('d-none');
      }
      return;
    }
    if (!sources.length) {
      if (errorEl) {
        errorEl.textContent = 'Select at least one event type to load.';
        errorEl.classList.remove('d-none');
      }
      return;
    }
    hubStudentsSetTimelineLoadPrefs({
      startDate: range.startDate,
      endDate: range.endDate,
      sources: sources.slice()
    });
    const loadModal = document.getElementById('hubStudentsTimelineLoadModal');
    if (loadModal && global.bootstrap && global.bootstrap.Modal) {
      const inst = global.bootstrap.Modal.getInstance(loadModal);
      if (inst) inst.hide();
    }
    await hubStudentsOpenTimelineModal({
      startDate: range.startDate,
      endDate: range.endDate,
      sources: sources
    });
  }

  function hubStudentsHandleTimelineEventAction(action) {
    const profile = hubStudentsRequireTimelineContext();
    if (!profile) return;
    const bag = action && typeof action === 'object' ? action : {};
    const kind = String(bag.kind || '').trim();

    if (kind === 'noop') return;

    if (kind === 'enrollment_close') {
      const row = bag.enrollmentRow;
      if (row && global.SchoolStudentManagementEnrollmentClose) {
        global.SchoolStudentManagementEnrollmentClose.openForEnrollment(row);
      }
      return;
    }

    if (kind === 'report_instance_v2') {
      const instanceId = String(bag.instanceId || '').trim();
      let url = String(bag.url || '').trim();
      if (!url && instanceId) url = hubStudentsBuildReportInstanceV2EmbedUrl(instanceId);
      const title = String(bag.title || 'Report Instance (V2)').trim();
      if (!url) {
        void hubStudentsShowSimpleMsg('Unavailable', 'warning', 'This report does not have an editor link.');
        return;
      }
      hubStudentsOpenEmbedModal(title, url);
      return;
    }

    if (kind === 'enrollment_edit_embed' || kind === 'enrollment_on_hold_embed' || kind === 'embed_url') {
      const url = String(bag.url || '').trim();
      const title = String(bag.title || 'Details').trim();
      if (!url) {
        void hubStudentsShowSimpleMsg('Unavailable', 'warning', 'This item does not have a linked page.');
        return;
      }
      hubStudentsOpenEmbedModal(title, url);
      return;
    }

    if (kind === 'manager_clb') {
      const label = String(profile.name || profile.id).trim();
      if (global.RollingStudentClbManager) {
        global.RollingStudentClbManager.open({
          studentId: profile.id,
          studentLabel: label,
          onSaved: function () {
            return loadHubStudentProfile(profile.id);
          }
        });
      }
      return;
    }

    if (kind === 'manager_referrals') {
      const label = String(profile.name || profile.id).trim();
      if (global.StudentReferralLinksManager) {
        global.StudentReferralLinksManager.open({
          studentId: profile.id,
          studentLabel: label,
          onSaved: function () {
            return loadHubStudentProfile(profile.id);
          }
        });
      }
      return;
    }

    if (kind === 'person_reports') {
      void hubStudentsOpenReportsModal();
      return;
    }

    if (kind === 'session_cases_day') {
      const personId = String(bag.personId || profile.personId || '').trim();
      const day = String(bag.date || '').trim();
      hubStudentsOpenEmbedModal(
        'Student cases',
        hubStudentsBuildSessionCasesUrl(personId, day, day)
      );
      return;
    }
  }

  async function hubStudentsFetchTimelineWithProgress(queryOpts) {
    const fetchNotes = [
      'Loading enrollments, CLB, reports, and related events…',
      'Loading referrals, activities, and cases…',
      'Waiting for server response…'
    ];
    let creepPct = 28;
    let noteIdx = 0;
    hubStudentsUpdateTimelineAxisProgress(creepPct, fetchNotes[noteIdx]);
    await hubStudentsTimelineForcePaint();
    const creepTimer = setInterval(function () {
      if (creepPct >= 38) return;
      creepPct += 1;
      noteIdx = (noteIdx + 1) % fetchNotes.length;
      hubStudentsUpdateTimelineAxisProgress(creepPct, fetchNotes[noteIdx]);
    }, 400);
    try {
      return await hubStudentsFetchTimeline(queryOpts);
    } finally {
      clearInterval(creepTimer);
    }
  }

  async function hubStudentsOpenTimelineModal(queryOpts) {
    const profile = hubStudentsRequireTimelineContext();
    if (!profile) return;
    const modalEl = document.getElementById('hubStudentsTimelineModal');
    const empty = document.getElementById('hubStudentsTimelineEmpty');
    const wrap = document.getElementById('hubStudentsTimelineWrap');
    if (!modalEl) return;
    if (empty) {
      empty.classList.add('d-none');
      empty.textContent = 'No dated events were found for the selected range and sources.';
    }
    if (wrap) {
      wrap.classList.remove('d-none');
      const minLabel = document.getElementById('hubStudentsTimelineMinLabel');
      const maxLabel = document.getElementById('hubStudentsTimelineMaxLabel');
      if (minLabel) minLabel.textContent = '…';
      if (maxLabel) maxLabel.textContent = '…';
    }
    hubStudentsResetTimelineZoom();
    hubStudentsResetTimelineViewport();
    const track = document.getElementById('hubStudentsTimelineTrack');
    if (track) track.innerHTML = '';
    hubStudentsSetTimelineLoading(true);
    hubStudentsShowModal(modalEl);
    try {
      await hubStudentsTimelineForcePaint();
      hubStudentsUpdateTimelineAxisProgress(14, 'Opening timeline…');
      await hubStudentsTimelineForcePaint();
      const timeline = await hubStudentsFetchTimelineWithProgress(queryOpts);
      hubStudentsUpdateTimelineAxisProgress(40, 'Events received — building timeline…');
      await hubStudentsTimelineForcePaint();
      await hubStudentsRenderTimeline(timeline);
    } catch (error) {
      hubStudentsTimelineLoadUi(false);
      if (empty) {
        empty.textContent = String(error?.message || 'Unable to load timeline.');
        empty.classList.remove('d-none');
      }
      if (wrap) wrap.classList.add('d-none');
    }
  }

  let hubStudentsTimelineHelpPanelBound = false;
  let hubStudentsTimelineViewportBound = false;

  function hubStudentsBindTimelineViewportHandles() {
    if (hubStudentsTimelineViewportBound) return;
    const handleStart = document.getElementById('hubStudentsTimelineViewportHandleStart');
    const handleEnd = document.getElementById('hubStudentsTimelineViewportHandleEnd');
    const track = document.getElementById('hubStudentsTimelineTrack');
    if (!handleStart || !handleEnd || !track) return;
    hubStudentsTimelineViewportBound = true;

    function bindViewportHandle(handle, edge) {
      handle.addEventListener('pointerdown', function (event) {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        hubStudentsHideTimelineTip();
        hubStudentsBeginTimelineViewportDrag(event, handle, edge);
      });
      handle.addEventListener('pointermove', function (event) {
        const drag = hubStudentsTimelineViewportDragState;
        if (!drag || drag.edge !== edge || event.pointerId !== drag.pointerId) return;
        drag.moved = true;
        const trackEl = document.getElementById('hubStudentsTimelineTrack');
        if (trackEl) hubStudentsApplyTimelineViewportFromPointer(event.clientX, trackEl, edge);
        event.preventDefault();
      });
      function endViewportDrag(event) {
        const drag = hubStudentsTimelineViewportDragState;
        if (!drag || drag.edge !== edge || event.pointerId !== drag.pointerId) return;
        const moved = drag.moved;
        const fullAxisPreview = drag.fullAxisPreview === true;
        hubStudentsTimelineViewportDragState = null;
        try {
          if (handle.hasPointerCapture(event.pointerId)) {
            handle.releasePointerCapture(event.pointerId);
          }
        } catch (releaseErr) { /* ignore */ }
        if (moved) {
          void hubStudentsCommitTimelineViewport();
        } else if (fullAxisPreview && hubStudentsTimelineRawPayload) {
          void hubStudentsRenderTimeline(hubStudentsTimelineRawPayload, {
            visibilityOnly: true,
            preserveViewRange: true
          });
        } else {
          hubStudentsSyncTimelineViewportUi({ skipNormalize: true });
        }
      }
      handle.addEventListener('pointerup', endViewportDrag);
      handle.addEventListener('pointercancel', endViewportDrag);
      handle.addEventListener('dblclick', function (event) {
        event.preventDefault();
        event.stopPropagation();
        const axisMin = String(hubStudentsTimelineAxisRange.minDate || '').trim();
        const axisMax = String(hubStudentsTimelineAxisRange.maxDate || '').trim();
        if (!axisMin || !axisMax) return;
        if (edge === 'start') hubStudentsTimelineViewRange.startDate = axisMin;
        else hubStudentsTimelineViewRange.endDate = axisMax;
        hubStudentsNormalizeTimelineViewRange();
        hubStudentsSyncTimelineViewportUi();
        void hubStudentsCommitTimelineViewport();
      });
    }

    const resetBtn = document.getElementById('hubStudentsTimelineViewportReset');
    if (resetBtn) {
      resetBtn.addEventListener('click', function (event) {
        event.preventDefault();
        void hubStudentsResetTimelineViewportToLoaded();
      });
    }

    bindViewportHandle(handleStart, 'start');
    bindViewportHandle(handleEnd, 'end');
  }

  function hubStudentsSetTimelineHelpOpen(open) {
    const helpBtn = document.getElementById('hubStudentsTimelineHelpBtn');
    const panel = document.getElementById('hubStudentsTimelineHelpPanel');
    if (!helpBtn || !panel) return;
    const show = open === true;
    panel.classList.toggle('d-none', !show);
    helpBtn.setAttribute('aria-expanded', show ? 'true' : 'false');
  }

  function hubStudentsBindTimelineHelpPanel() {
    if (hubStudentsTimelineHelpPanelBound) return;
    const helpBtn = document.getElementById('hubStudentsTimelineHelpBtn');
    const closeBtn = document.getElementById('hubStudentsTimelineHelpClose');
    const panel = document.getElementById('hubStudentsTimelineHelpPanel');
    if (!helpBtn || !panel) return;
    hubStudentsTimelineHelpPanelBound = true;
    helpBtn.addEventListener('click', function () {
      const open = panel.classList.contains('d-none');
      hubStudentsSetTimelineHelpOpen(open);
    });
    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        hubStudentsSetTimelineHelpOpen(false);
      });
    }
  }

  function bindHubStudentsTimelineModal() {
    if (hubStudentsTimelineModalBound) return;
    hubStudentsTimelineModalBound = true;
    const track = document.getElementById('hubStudentsTimelineTrack');
    const trackScroll = document.querySelector('#hubStudentsTimelineModal .hub-students-timeline-track-scroll');
    const timelineModal = document.getElementById('hubStudentsTimelineModal');
    if (!track) return;
    track.addEventListener('pointerdown', function (event) {
      const btn = event.target && event.target.closest('[data-hub-timeline-draggable][data-hub-timeline-event-id]');
      if (!btn || !track.contains(btn)) return;
      if (event.button !== 0) return;
      const eventId = btn.getAttribute('data-hub-timeline-event-id') || '';
      const layout = hubStudentsFindTimelineLayoutByEventId(eventId);
      const marker = btn.closest('.hub-students-timeline-marker');
      if (!layout || !marker) return;
      hubStudentsHideTimelineTip();
      hubStudentsTimelineDragState = {
        pointerId: event.pointerId,
        btn: btn,
        marker: marker,
        eventId: eventId,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
        startStemLen: Number(layout.stemLen) || HUB_TIMELINE_STEM_BASE_PX,
        startElbowWPx: hubStudentsTimelineResolveElbowPx(layout.elbowWPx, HUB_TIMELINE_ELBOW_BASE_PX),
        startBranch: layout.branchSide === 'left' ? 'left' : 'right',
        startSignedElbow: hubStudentsTimelineSignedElbow(
          layout.branchSide === 'left' ? 'left' : 'right',
          layout.elbowWPx
        ),
        side: layout.side === 'above' ? 'above' : 'below',
        startSide: layout.side === 'above' ? 'above' : 'below',
        startSignedStem: hubStudentsTimelineSignedStem(
          layout.side === 'above' ? 'above' : 'below',
          layout.stemLen
        )
      };
      btn.setPointerCapture(event.pointerId);
    });
    track.addEventListener('pointermove', function (event) {
      const drag = hubStudentsTimelineDragState;
      if (!drag || event.pointerId !== drag.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved) {
        if (Math.abs(dx) <= HUB_TIMELINE_DRAG_CLICK_PX && Math.abs(dy) <= HUB_TIMELINE_DRAG_CLICK_PX) {
          return;
        }
        drag.moved = true;
        track.classList.add('is-adjusting');
        event.preventDefault();
      }
      const layout = hubStudentsFindTimelineLayoutByEventId(drag.eventId);
      if (!layout) return;
      const limits = hubStudentsTimelineDragLimits(track);
      layout.axisNudgePercent = 0;
      const dyFromAnchor = event.clientY - drag.startY;
      const dxFromAnchor = event.clientX - drag.startX;
      hubStudentsTimelineApplySignedStemDrag(
        layout,
        drag,
        dyFromAnchor,
        limits,
        event.clientY
      );
      hubStudentsTimelineApplySignedElbowDrag(
        layout,
        drag.startSignedElbow,
        dxFromAnchor,
        limits
      );
      hubStudentsClampTimelineEdgeLayouts([layout], {
        freezeAxisNudge: true,
        allowBranchChoice: true
      });
      layout.manualLayout = true;
      hubStudentsApplyTimelineMarkerLayout(drag.marker, layout);
      hubStudentsTimelineRecalcTrackPadding(track, hubStudentsTimelineLiveLayouts);
    });
    function hubStudentsEndTimelineDrag(event) {
      const drag = hubStudentsTimelineDragState;
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (drag.moved) {
        if (drag.btn) drag.btn.__hubTimelineDragMoved = true;
        const layout = hubStudentsFindTimelineLayoutByEventId(drag.eventId);
        if (layout && hubStudentsTimelineActiveStudentId) {
          hubStudentsSaveTimelineLayoutPref(hubStudentsTimelineActiveStudentId, drag.eventId, {
            side: layout.side,
            branchSide: layout.branchSide,
            stemLen: layout.stemLen,
            elbowWPx: layout.elbowWPx,
            axisNudgePercent: 0,
            manual: true
          });
        }
      }
      try {
        if (drag.btn && drag.btn.hasPointerCapture(event.pointerId)) {
          drag.btn.releasePointerCapture(event.pointerId);
        }
      } catch (releaseError) { /* */ }
      hubStudentsTimelineDragState = null;
      track.classList.remove('is-adjusting');
    }
    track.addEventListener('pointerup', hubStudentsEndTimelineDrag);
    track.addEventListener('pointercancel', hubStudentsEndTimelineDrag);
    track.addEventListener('click', function (event) {
      if (hubStudentsTimelineDragState) return;
      const btn = event.target && event.target.closest('[data-hub-timeline-action]');
      if (!btn) return;
      if (btn.__hubTimelineDragMoved) {
        btn.__hubTimelineDragMoved = false;
        return;
      }
      const raw = btn.getAttribute('data-hub-timeline-action') || '{}';
      let action = {};
      try {
        action = JSON.parse(raw);
      } catch (parseError) {
        action = {};
      }
      hubStudentsHideTimelineTip();
      hubStudentsHandleTimelineEventAction(action);
    });
    track.addEventListener('pointerover', function (event) {
      const btn = hubStudentsTimelineTipTargetFromEvent(event, track);
      if (!btn) return;
      hubStudentsShowTimelineTip(btn);
    });
    track.addEventListener('pointerout', function (event) {
      const btn = hubStudentsTimelineTipTargetFromEvent(event, track);
      const related = event.relatedTarget;
      if (!btn) return;
      if (related && btn.contains(related)) return;
      if (hubStudentsTimelineTipAnchor === btn) hubStudentsHideTimelineTip();
    });
    if (trackScroll) {
      trackScroll.addEventListener('scroll', hubStudentsHideTimelineTip);
      trackScroll.addEventListener('wheel', function (event) {
        if (!event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        const delta = event.deltaY > 0 ? -HUB_TIMELINE_ZOOM_STEP : HUB_TIMELINE_ZOOM_STEP;
        hubStudentsChangeTimelineZoom(delta, event);
      }, { passive: false });
      trackScroll.addEventListener('pointerdown', function (event) {
        hubStudentsStartTimelinePan(event, trackScroll);
      });
      trackScroll.addEventListener('pointermove', function (event) {
        hubStudentsMoveTimelinePan(event, trackScroll);
      });
      trackScroll.addEventListener('pointerup', function (event) {
        hubStudentsEndTimelinePan(event, trackScroll);
      });
      trackScroll.addEventListener('pointercancel', function (event) {
        hubStudentsEndTimelinePan(event, trackScroll);
      });
    }
    track.addEventListener('pointerdown', function (event) {
      if (event.target && event.target.closest('[data-hub-timeline-draggable]')) return;
      if (!trackScroll) return;
      hubStudentsStartTimelinePan(event, trackScroll);
    });
    track.addEventListener('pointermove', function (event) {
      if (!hubStudentsTimelinePanState) return;
      hubStudentsMoveTimelinePan(event, trackScroll);
    });
    track.addEventListener('pointerup', function (event) {
      if (!hubStudentsTimelinePanState) return;
      hubStudentsEndTimelinePan(event, trackScroll);
    });
    track.addEventListener('pointercancel', function (event) {
      if (!hubStudentsTimelinePanState) return;
      hubStudentsEndTimelinePan(event, trackScroll);
    });
    if (timelineModal) {
      timelineModal.addEventListener('hidden.bs.modal', function () {
        hubStudentsHideTimelineTip();
        hubStudentsResetTimelineZoom();
        hubStudentsResetTimelineViewport();
      });
    }
    hubStudentsBindTimelineViewportHandles();
    hubStudentsBindTimelineHelpPanel();
    const changeFiltersBtn = document.getElementById('hubStudentsTimelineChangeFilters');
    if (changeFiltersBtn) {
      changeFiltersBtn.addEventListener('click', function () {
        void hubStudentsOpenTimelineLoadModal(true);
      });
    }
    const legend = document.getElementById('hubStudentsTimelineLegend');
    if (legend) {
      legend.addEventListener('click', function (event) {
        const layerBtn = event.target && event.target.closest('[data-timeline-layer]');
        if (layerBtn) {
          const layer = String(layerBtn.getAttribute('data-timeline-layer') || '').trim();
          if (layer === 'month-markers') {
            hubStudentsSetTimelineMonthMarkersVisible(!hubStudentsTimelineMonthMarkersVisible);
          }
          return;
        }
        const btn = event.target && event.target.closest('[data-timeline-source]');
        if (!btn) return;
        const key = String(btn.getAttribute('data-timeline-source') || '').trim();
        if (!key) return;
        if (hubStudentsTimelineHiddenSources.has(key)) {
          hubStudentsTimelineHiddenSources.delete(key);
        } else {
          hubStudentsTimelineHiddenSources.add(key);
        }
        hubStudentsSyncTimelineLegendUi();
        if (hubStudentsTimelineRawPayload) {
          void hubStudentsRenderTimeline(hubStudentsTimelineRawPayload, { visibilityOnly: true });
        }
      });
    }
    window.addEventListener('scroll', hubStudentsHideTimelineTip, true);
  }

  function bindHubStudentsTimelineLoadModal() {
    if (hubStudentsTimelineLoadModalBound) return;
    hubStudentsTimelineLoadModalBound = true;
    const shortcuts = document.getElementById('hubStudentsTimelineLoadShortcuts');
    if (shortcuts) {
      shortcuts.addEventListener('click', function (event) {
        const btn = event.target && event.target.closest('[data-hub-timeline-range]');
        if (!btn) return;
        hubStudentsApplyTimelineLoadRangeToken(btn.getAttribute('data-hub-timeline-range') || '');
      });
    }
    const confirmBtn = document.getElementById('hubStudentsTimelineLoadConfirm');
    if (confirmBtn) {
      confirmBtn.addEventListener('click', function () {
        void hubStudentsConfirmTimelineLoad();
      });
    }
    const allBtn = document.getElementById('hubStudentsTimelineSourcesAll');
    const noneBtn = document.getElementById('hubStudentsTimelineSourcesNone');
    if (allBtn) {
      allBtn.addEventListener('click', function () {
        document.querySelectorAll('#hubStudentsTimelineSourceList .js-hub-timeline-source').forEach(function (el) {
          el.checked = true;
        });
      });
    }
    if (noneBtn) {
      noneBtn.addEventListener('click', function () {
        document.querySelectorAll('#hubStudentsTimelineSourceList .js-hub-timeline-source').forEach(function (el) {
          el.checked = false;
        });
      });
    }
  }

  function ensureTimelineBindings() {
    if (timelineInitialized) return;
    timelineInitialized = true;
    bindHubStudentsTimelineLoadModal();
    bindHubStudentsTimelineModal();
  }

  function configure(opts) {
    opts = opts || {};
    const next = String(opts.apiBase || '').trim().replace(/\/+$/, '');
    if (next) apiBase = next;
  }

  function init() {
    ensureTimelineBindings();
  }

  function open(opts) {
    opts = opts || {};
    const subjectId = String(opts.subjectId || opts.studentId || '').trim();
    const subjectLabel = String(opts.subjectLabel || opts.studentName || subjectId || '').trim();
    if (!subjectId) {
      void hubStudentsShowSimpleMsg(
        'Timeline unavailable',
        'info',
        'A subject id is required to open the timeline.'
      );
      return;
    }
    let loadOptionsUrl = String(opts.loadOptionsUrl || '').trim();
    let timelineBaseUrl = String(opts.timelineBaseUrl || '').trim();
    if (!loadOptionsUrl || !timelineBaseUrl) {
      const enc = encodeURIComponent(subjectId);
      loadOptionsUrl = loadOptionsUrl || '' + apiBase + '/students/' + enc + '/timeline/load-options';
      timelineBaseUrl = timelineBaseUrl || '' + apiBase + '/students/' + enc + '/timeline';
    }
    timelineActiveContext = {
      id: subjectId,
      label: subjectLabel,
      loadOptionsUrl: loadOptionsUrl,
      timelineBaseUrl: timelineBaseUrl,
      title: String(opts.title || '').trim() || 'Student timeline',
      loadModalTitle: String(opts.loadModalTitle || '').trim() || 'Load student timeline',
      prefsKey: String(opts.prefsKey || '').trim() || 'student-' + subjectId,
      sourceCatalog: []
    };
    ensureTimelineBindings();
    void hubStudentsOpenTimelineLoadModal(opts.restoreLastPrefs === true);
  }

  function openForStudent(opts) {
    opts = opts || {};
    open({
      subjectId: opts.studentId,
      subjectLabel: opts.studentName,
      title: 'Student timeline',
      loadModalTitle: 'Load student timeline',
      prefsKey: 'student-' + String(opts.studentId || '').trim(),
      restoreLastPrefs: opts.restoreLastPrefs
    });
  }

  global.SchoolTimeline = {
    configure: configure,
    init: init,
    open: open
  };

  global.StudentFileTimeline = {
    configure: configure,
    init: init,
    open: open,
    openForStudent: openForStudent
  };
})(typeof window !== 'undefined' ? window : global);
