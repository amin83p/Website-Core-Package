'use strict';
(function (global) {
  const API_BASE = '/school/student-management/api';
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

  const HUB_STUDENTS_MIN_SEARCH = 3;
  const HUB_STUDENTS_RECENT_KEY = 'schoolStudentManagementRecent';
  const HUB_STUDENTS_RECENT_MAX = 5;
  const HUB_STUDENTS_URL_STUDENT_ID = 'studentId';
  const HUB_STUDENTS_URL_STUDENT_NAME = 'studentName';
  let hubStudentsSelectedId = '';
  let hubStudentsSelectedDisplayName = '';
  let hubStudentsSearchTimer = null;
  let hubStudentsSearchAbort = null;
  let hubStudentsProfileAbort = null;
  let hubStudentsSuggestActiveIndex = -1;
  let hubStudentsDocCloseBound = false;
  let hubStudentsBorderLightsRaf = 0;
  let hubStudentsBorderLightsState = null;

  const HUB_STUDENTS_BORDER_LIGHT_COLORS = [
    { core: 'rgba(56, 189, 248, 0.95)', glow: 'rgba(56, 189, 248, 0.55)' },
    { core: 'rgba(34, 197, 94, 0.95)', glow: 'rgba(34, 197, 94, 0.5)' },
    { core: 'rgba(167, 139, 250, 0.95)', glow: 'rgba(167, 139, 250, 0.52)' },
    { core: 'rgba(251, 191, 36, 0.95)', glow: 'rgba(251, 191, 36, 0.5)' },
    { core: 'rgba(244, 114, 182, 0.95)', glow: 'rgba(244, 114, 182, 0.48)' },
    { core: 'rgba(34, 211, 238, 0.95)', glow: 'rgba(34, 211, 238, 0.5)' },
    { core: 'rgba(251, 146, 60, 0.95)', glow: 'rgba(251, 146, 60, 0.5)' }
  ];
  let hubStudentsActiveProfile = null;
  let hubStudentsManagersConfigured = false;
  let hubStudentsSearchPending = 0;
  let hubStudentsProgramShortcutConfigured = false;
  let hubStudentsCollapsibleBound = false;

  function hubStudentsCanEditClb() {
    return global.__HUB_STUDENTS_CAN_EDIT_CLB__ === true;
  }

  function hubStudentsCanCreateProgramReg() {
    return global.__HUB_STUDENTS_CAN_CREATE_PROGRAM_REG__ === true;
  }

  function hubStudentsCanExportAttendanceExcel() {
    return global.__HUB_STUDENTS_CAN_EXPORT_ATTENDANCE_EXCEL__ === true;
  }

  function hubStudentsResolveWaitSymbol() {
    const sym = global.__HUB_STUDENTS_WAIT_SYMBOL__;
    if (!sym || typeof sym !== 'object') return null;
    const type = String(sym.type || '').trim().toLowerCase();
    const value = String(sym.value || '').trim();
    if (!type || !value) return null;
    return { type: type, value: value };
  }

  function hubStudentsWaitSymbolMarkup(variant) {
    const isHero = variant === 'hero';
    const sym = hubStudentsResolveWaitSymbol();
    if (sym) {
      if (sym.type === 'image') {
        if (isHero) {
          return '<div class="hub-students-hero-wait-symbol" style="background-image:url('
            + JSON.stringify(sym.value)
            + ')" role="presentation" aria-hidden="true"></div>';
        }
        return '<span class="hub-students-wait-scene-symbol-surface"><img class="hub-students-wait-symbol-media hub-students-wait-symbol-media--seamless" src="' + escapeHtml(sym.value) + '" alt="" aria-hidden="true"></span>';
      }
      if (sym.type === 'class') {
        const heroClass = isHero ? ' hub-students-hero-wait-symbol-icon' : ' hub-students-wait-symbol-icon';
        return '<i class="' + escapeHtml(sym.value) + ' hub-students-wait-symbol-media' + heroClass + '" aria-hidden="true"></i>';
      }
    }
    const spinnerClass = isHero
      ? 'spinner-border text-primary hub-students-hero-wait-fallback-spinner'
      : 'spinner-border text-primary hub-students-wait-fallback-spinner';
    return [
      '<div class="' + spinnerClass + '" role="status" aria-hidden="true">',
      '<span class="visually-hidden">Loading...</span>',
      '</div>'
    ].join('');
  }

  function hubStudentsSearchSceneHtml(caption) {
    const text = String(caption || 'Searching students…');
    return [
      '<div class="hub-students-wait-scene-wrap hub-students-wait-scene-wrap--inline" aria-live="polite" role="status">',
      hubStudentsWaitSymbolMarkup('inline'),
      '<div class="hub-students-wait-scene-caption">' + escapeHtml(text) + '</div>',
      '</div>'
    ].join('');
  }

  function hubStudentsHeroUsesIntegratedWaitImage() {
    const sym = hubStudentsResolveWaitSymbol();
    return !!(sym && sym.type === 'image');
  }

  function hubStudentsSyncHeroLoadingVisual(isLoading) {
    const emptyHero = document.getElementById('hubStudentsEmptyHero');
    if (!emptyHero) return;
    const core = emptyHero.querySelector('.hub-students-empty-hero-logo-core');
    if (!core) return;
    if (!isLoading || !hubStudentsHeroUsesIntegratedWaitImage()) {
      core.classList.remove('hub-students-empty-hero-logo-core--wait-image');
      core.style.removeProperty('--hub-hero-wait-image');
      return;
    }
    const sym = hubStudentsResolveWaitSymbol();
    core.classList.add('hub-students-empty-hero-logo-core--wait-image');
    core.style.setProperty('--hub-hero-wait-image', 'url(' + JSON.stringify(sym.value) + ')');
  }

  function hubStudentsHeroLoadingSceneHtml(caption) {
    const text = String(caption || 'Loading student…');
    if (hubStudentsHeroUsesIntegratedWaitImage()) {
      return [
        '<div class="hub-students-wait-scene-wrap hub-students-wait-scene-wrap--hero hub-students-wait-scene-wrap--integrated" aria-live="polite" role="status">',
        '<div class="hub-students-wait-scene-caption hub-students-hero-wait-caption">' + escapeHtml(text) + '</div>',
        '</div>'
      ].join('');
    }
    return [
      '<div class="hub-students-wait-scene-wrap hub-students-wait-scene-wrap--hero" aria-live="polite" role="status">',
      hubStudentsWaitSymbolMarkup('hero'),
      '<div class="hub-students-wait-scene-caption hub-students-hero-wait-caption">' + escapeHtml(text) + '</div>',
      '</div>'
    ].join('');
  }

  function hubStudentsCollapsibleCardHeader(cardKey, iconClass, title, actionsHtml) {
    return [
      '<div class="hub-students-card-header hub-students-card-header--split">',
      '<button type="button" class="hub-students-card-toggle hub-students-panel-toggle" data-hub-students-card-toggle="',
      escapeHtml(cardKey),
      '" aria-expanded="true">',
      '<span class="hub-students-panel-chevron" aria-hidden="true">▸</span>',
      '<span class="hub-students-card-toggle-title"><i class="bi ' + iconClass + ' me-2"></i>' + escapeHtml(title) + '</span>',
      '</button>',
      actionsHtml || '',
      '</div>'
    ].join('');
  }

  function hubStudentsCollapsibleCardWrap(cardKey, headerHtml, bodyHtml, extraSectionAttrs) {
    return [
      '<section class="hub-students-card hub-students-collapsible-panel is-open" data-hub-students-card="',
      escapeHtml(cardKey),
      '" data-hub-students-collapsible="',
      escapeHtml(cardKey),
      '"',
      extraSectionAttrs ? ' ' + extraSectionAttrs : '',
      '>',
      headerHtml,
      '<div class="hub-students-card-collapsible-body">',
      bodyHtml,
      '</div>',
      '</section>'
    ].join('');
  }

  function hubStudentsSideCardToggleHeader(collapsibleKey, iconClass, title, actionsHtml) {
    return [
      '<div class="hub-students-side-card-header hub-students-card-header--split">',
      '<button type="button" class="hub-students-side-card-toggle hub-students-panel-toggle" data-hub-students-card-toggle="',
      escapeHtml(collapsibleKey),
      '" aria-expanded="true">',
      '<span class="hub-students-panel-chevron" aria-hidden="true">▸</span>',
      '<span class="hub-students-card-toggle-title"><i class="bi ' + iconClass + ' me-2"></i>' + escapeHtml(title) + '</span>',
      '</button>',
      '<div class="hub-students-side-card-header-actions d-flex flex-wrap gap-1 justify-content-end">',
      actionsHtml || '',
      '</div>',
      '</div>'
    ].join('');
  }

  let hubStudentsWcbSummarySelection = null;

  function hubStudentsSideBtnLink(href, label, iconClass) {
    const icon = iconClass ? '<i class="bi ' + iconClass + ' me-1"></i>' : '';
    return '<a class="btn btn-sm btn-outline-secondary hub-students-side-action" href="' + escapeHtml(href)
      + '" target="_blank" rel="noopener noreferrer">' + icon + escapeHtml(label) + '</a>';
  }

  function hubStudentsSideBtnEmbed(href, label, modalTitle, iconClass) {
    const icon = iconClass ? '<i class="bi ' + iconClass + ' me-1"></i>' : '';
    const url = escapeHtml(String(href || '').trim());
    const title = escapeHtml(String(modalTitle || label || 'Open').trim());
    return '<button type="button" class="btn btn-sm btn-outline-secondary hub-students-side-action"'
      + ' data-hub-students-embed-open="1"'
      + ' data-hub-students-embed-url="' + url + '"'
      + ' data-hub-students-embed-title="' + title + '">'
      + icon + escapeHtml(label) + '</button>';
  }

  function hubStudentsSideBtnAction(label, attrs, variant) {
    const tone = variant === 'primary' ? 'btn-outline-primary' : 'btn-outline-secondary';
    return '<button type="button" class="btn btn-sm ' + tone + ' hub-students-side-action" ' + attrs + '>'
      + escapeHtml(label) + '</button>';
  }

  function hubStudentsFormatField(value, fallback) {
    const text = String(value == null ? '' : value).trim();
    return text || (fallback || '—');
  }

  function hubStudentsNormalizeList(values, fallbackSingle) {
    const fromArray = Array.isArray(values) ? values : [];
    const cleaned = fromArray.map(function (value) { return String(value == null ? '' : value).trim(); }).filter(Boolean);
    if (cleaned.length) return cleaned;
    const single = String(fallbackSingle == null ? '' : fallbackSingle).trim();
    return single ? [single] : [];
  }

  function hubStudentsFieldManageButtonHtml(label, personFocus) {
    if (!hubStudentsCanEditClb() || !personFocus) return '';
    return [
      '<button type="button" class="btn btn-sm btn-outline-secondary hub-students-field-manage"',
      ' data-hub-students-person-focus="' + escapeHtml(personFocus) + '"',
      ' title="Manage ' + escapeHtml(label) + '">',
      '<i class="bi bi-pencil-square me-1"></i>Manage</button>'
    ].join('');
  }

  function hubStudentsFieldLabelHtml(label, personFocus) {
    return [
      '<div class="hub-students-field-label hub-students-field-label--row">',
      '<span class="hub-students-field-label-text">' + escapeHtml(label) + '</span>',
      hubStudentsFieldManageButtonHtml(label, personFocus),
      '</div>'
    ].join('');
  }

  function hubStudentsFieldBlock(label, values, fallbackSingle, gridClass, layoutMode, personFocus) {
    const items = hubStudentsNormalizeList(values, fallbackSingle);
    const useInline = layoutMode === 'inline' && items.length > 0 && items.length <= 3;
    const valueHtml = !items.length
      ? '<div class="hub-students-field-value">' + escapeHtml('—') + '</div>'
      : (useInline
        ? '<div class="hub-students-inline-values">' + escapeHtml(items.join(' · ')) + '</div>'
        : '<ul class="hub-students-value-list">' + items.map(function (item) {
          return '<li>' + escapeHtml(item) + '</li>';
        }).join('') + '</ul>');
    const extraClass = gridClass ? ' ' + gridClass : '';
    return [
      '<div class="hub-students-field' + extraClass + '">',
      hubStudentsFieldLabelHtml(label, personFocus),
      valueHtml,
      '</div>'
    ].join('');
  }

  function hubStudentsScalarField(label, value, gridClass, personFocus) {
    const extraClass = gridClass ? ' ' + gridClass : '';
    return [
      '<div class="hub-students-field' + extraClass + '">',
      hubStudentsFieldLabelHtml(label, personFocus),
      '<div class="hub-students-field-value">' + escapeHtml(hubStudentsFormatField(value)) + '</div>',
      '</div>'
    ].join('');
  }

  function hubStudentsReadClbSkill(bucket, skill) {
    const src = bucket && typeof bucket === 'object' ? bucket : {};
    const value = String(src[skill] == null ? '' : src[skill]).trim();
    return value || '—';
  }

  function hubStudentsRenderClbSkillGrid(entry) {
    const skills = ['listening', 'speaking', 'reading', 'writing'];
    const headers = skills.map(function (skill) {
      return '<div class="hub-students-clb-skill-h">' + escapeHtml(skill.charAt(0).toUpperCase()) + '</div>';
    }).join('');
    const row = function (label, bucket) {
      const cells = skills.map(function (skill) {
        return '<div class="hub-students-clb-skill-v">' + escapeHtml(hubStudentsReadClbSkill(bucket, skill)) + '</div>';
      }).join('');
      return '<div class="hub-students-clb-row-label">' + escapeHtml(label) + '</div>' + cells;
    };
    return [
      '<div class="hub-students-clb-grid">',
      '<div></div>',
      headers,
      row('Goal', entry?.goal),
      row('Current', entry?.current),
      row('Result', entry?.result),
      '</div>'
    ].join('');
  }

  function hubStudentsStudentRecordUrl(profile) {
    const fromProfile = String(profile?.editUrl || '').trim();
    if (fromProfile) return fromProfile;
    const id = String(profile?.id || '').trim();
    if (!id) return '';
    return '/school/students/edit/' + encodeURIComponent(id);
  }

  function hubStudentsNameLinkHtml(profile) {
    const label = escapeHtml(profile?.name || profile?.id || '');
    const href = hubStudentsStudentRecordUrl(profile);
    if (!href) return '<span>' + label + '</span>';
    return '<a href="' + escapeHtml(href) + '" target="_blank" rel="noopener noreferrer" class="hub-students-hero-name-link">' + label + '</a>';
  }

  function hubStudentsFormatClbEvaluationType(value) {
    const token = String(value || '').trim().toLowerCase();
    if (!token) return '';
    if (token === 'placement_test') return 'Placement test';
    if (token === 'previous_enrollments') return 'Previous enrollment(s)';
    if (token === 'teacher') return 'Teacher';
    return 'Referral';
  }

  function hubStudentsProgramRegToneClass(status, verificationStatus) {
    const statusToken = String(status || '').trim().toLowerCase();
    const verificationToken = String(verificationStatus || '').trim().toLowerCase();
    if (verificationToken === 'voided' || statusToken === 'void' || statusToken === 'cancelled') {
      return 'hub-students-program-reg--void';
    }
    if (statusToken === 'completed') {
      return 'hub-students-program-reg--completed';
    }
    if (statusToken === 'withdrawn' || statusToken === 'rolled_back'
      || verificationToken === 'reversed' || verificationToken === 'rolled_back') {
      return 'hub-students-program-reg--inactive';
    }
    if (['registered', 'draft', 'error'].includes(statusToken)
      || ['draft', 'partial', 'verified', 'pending'].includes(verificationToken)) {
      return 'hub-students-program-reg--active';
    }
    return 'hub-students-program-reg--other';
  }

  function hubStudentsFormatProgramRegStatus(row) {
    const verification = String(row?.verificationStatus || '').trim();
    const status = String(row?.status || '').trim();
    const label = verification && verification !== 'pending' ? verification : status;
    if (!label) return '—';
    return label.replace(/_/g, ' ').replace(/\b\w/g, function (ch) { return ch.toUpperCase(); });
  }

  function hubStudentsFormatProgramRegDate(value) {
    return formatHubDateKey(value, { year: 'numeric', month: 'short', day: 'numeric' })
      || hubStudentsFormatField(value);
  }

  function renderHubStudentsProgramRegListHtml(rows) {
    const list = Array.isArray(rows) ? rows.slice() : [];
    if (!list.length) {
      return '<div class="text-muted small">No program registrations on file.</div>';
    }
    list.sort(function (a, b) {
      const dateCmp = String(b?.registrationDate || '').localeCompare(String(a?.registrationDate || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(a?.programLabel || '').localeCompare(String(b?.programLabel || ''));
    });
    return [
      '<ul class="hub-students-program-reg-list">',
      list.map(function (row) {
        const tone = hubStudentsProgramRegToneClass(row?.status, row?.verificationStatus);
        const regId = String(row?.id || '').trim();
        const manageLink = regId
          ? hubStudentsSideBtnEmbed(
            '/school/programs/registrations/' + encodeURIComponent(regId),
            'Open',
            String(row?.programLabel || row?.programId || 'Program registration').trim(),
            'bi-box-arrow-up-right'
          )
          : '';
        const regDate = row?.registrationDate ? hubStudentsFormatProgramRegDate(row.registrationDate) : '—';
        return [
          '<li class="hub-students-program-reg-item ' + tone + '">',
          '<div class="hub-students-program-reg-main">',
          '<div class="hub-students-program-reg-title">' + escapeHtml(row?.programLabel || row?.programId || 'Program') + '</div>',
          '<div class="hub-students-program-reg-date-line">' + escapeHtml(regDate) + '</div>',
          '<div class="hub-students-program-reg-meta">',
          '<span class="hub-students-program-reg-status">' + escapeHtml(hubStudentsFormatProgramRegStatus(row)) + '</span>',
          '</div>',
          '</div>',
          '<div class="hub-students-side-card-actions">' + manageLink + '</div>',
          '</li>'
        ].join('');
      }).join(''),
      '</ul>'
    ].join('');
  }

  function renderHubStudentsProgramRegsCard(profile) {
    const body = document.getElementById('hubStudentsProgramRegsBody');
    if (!body) return;
    if (!profile || !profile.id) {
      body.innerHTML = '';
      return;
    }
    body.innerHTML = renderHubStudentsProgramRegListHtml(profile.programRegistrations);
    requestAnimationFrame(function () {
      hubStudentsSyncCardHeights();
    });
  }

  function setHubStudentsProgramRegsCardLoading() {
    const body = document.getElementById('hubStudentsProgramRegsBody');
    if (!body) return;
    body.innerHTML = [
      '<div class="text-muted small d-flex align-items-center">',
      '<span class="spinner-border spinner-border-sm text-primary me-2" role="status"></span>',
      'Loading program registrations…',
      '</div>'
    ].join('');
  }

  function hubStudentsEnrollmentToneClass(status) {
    const token = String(status || '').trim().toLowerCase();
    if (['active', 'planned', 'to_be_confirmed', 'waiting_list', 'draft'].includes(token)) {
      return 'hub-students-enrollment--active';
    }
    if (token === 'completed') return 'hub-students-enrollment--completed';
    if (['withdrawn', 'cancelled', 'archived', 'void'].includes(token)) {
      return 'hub-students-enrollment--closed';
    }
    return 'hub-students-enrollment--other';
  }

  function hubStudentsCanCloseEnrollment(status) {
    const token = String(status || '').trim().toLowerCase();
    return ['active', 'to_be_confirmed', 'waiting_list', 'draft'].includes(token);
  }

  function hubStudentsFormatEnrollmentStatus(status) {
    const token = String(status || '').trim();
    if (!token) return '—';
    return token.replace(/_/g, ' ').replace(/\b\w/g, function (ch) { return ch.toUpperCase(); });
  }

  function hubStudentsFormatEnrollmentDateRange(row) {
    const start = hubStudentsFormatProgramRegDate(row?.startDate);
    const endRaw = String(row?.endDate || '').trim();
  const end = endRaw ? hubStudentsFormatProgramRegDate(endRaw) : 'Open';
    if (start === '—' && end === 'Open') return '—';
    return start + ' → ' + end;
  }

  function hubStudentsNormalizeClockTime(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const match = raw.match(/^(\d{1,2}):(\d{2})/);
    if (!match) return raw;
    return String(match[1]).padStart(2, '0') + ':' + match[2];
  }

  function hubStudentsEnrollmentValidityRank(status) {
    const tone = hubStudentsEnrollmentToneClass(status);
    if (tone === 'hub-students-enrollment--active') return 0;
    if (tone === 'hub-students-enrollment--completed') return 1;
    if (tone === 'hub-students-enrollment--closed') return 2;
    return 3;
  }

  function hubStudentsSortEnrollments(rows) {
    return (Array.isArray(rows) ? rows : []).slice().sort(function (a, b) {
      const rankDiff = hubStudentsEnrollmentValidityRank(a?.status) - hubStudentsEnrollmentValidityRank(b?.status);
      if (rankDiff !== 0) return rankDiff;
      const timeA = hubStudentsNormalizeClockTime(a?.sessionStartTime);
      const timeB = hubStudentsNormalizeClockTime(b?.sessionStartTime);
      if (timeA !== timeB) {
        if (!timeA) return 1;
        if (!timeB) return -1;
        return timeA.localeCompare(timeB);
      }
      const titleA = String(a?.classTitle || a?.classId || '');
      const titleB = String(b?.classTitle || b?.classId || '');
      return titleA.localeCompare(titleB);
    });
  }

  function renderHubStudentsEnrollmentListHtml(rows) {
    const list = hubStudentsSortEnrollments(rows);
    if (!list.length) {
      return '<div class="text-muted small">No class enrollments on file.</div>';
    }
    const canEdit = hubStudentsCanEditClb();
    return [
      '<ul class="hub-students-enrollment-list">',
      list.map(function (row) {
        const tone = hubStudentsEnrollmentToneClass(row?.status);
        const periodId = String(row?.id || '').trim();
        const subParts = [
          row?.programLabel ? escapeHtml(row.programLabel) : '',
          row?.termLabel ? escapeHtml(row.termLabel) : ''
        ].filter(Boolean).join(' · ');
        const closeBtn = (canEdit && hubStudentsCanCloseEnrollment(row?.status))
          ? hubStudentsSideBtnAction('Close', 'data-hub-students-close-enrollment="' + escapeHtml(periodId) + '"', 'secondary')
          : '';
        const editBtn = canEdit && periodId
          ? hubStudentsSideBtnAction('Edit', 'data-hub-students-edit-enrollment="' + escapeHtml(periodId) + '"', 'primary')
          : '';
        const openLink = row?.editUrl
          ? hubStudentsSideBtnEmbed(
            row.editUrl,
            'Open',
            String(row?.classTitle || row?.classId || 'Class enrollment').trim(),
            'bi-box-arrow-up-right'
          )
          : '';
        const dateRange = hubStudentsFormatEnrollmentDateRange(row);
        const teacherName = String(row?.teacherName || '').trim() || '—';
        return [
          '<li class="hub-students-enrollment-item ' + tone + '">',
          '<div class="hub-students-enrollment-main">',
          '<div class="hub-students-enrollment-title">' + escapeHtml(row?.classTitle || row?.classId || 'Class') + '</div>',
          subParts ? '<div class="hub-students-enrollment-sub">' + subParts + '</div>' : '',
          '<div class="hub-students-enrollment-date-line">' + escapeHtml(dateRange) + '</div>',
          '<div class="hub-students-enrollment-meta">',
          '<span class="hub-students-enrollment-status">' + escapeHtml(hubStudentsFormatEnrollmentStatus(row?.status)) + '</span>',
          row?.subjectLabel ? '<span>' + escapeHtml(row.subjectLabel) + '</span>' : '',
          '</div>',
          '</div>',
          '<div class="hub-students-enrollment-teacher-col">',
          '<div class="hub-students-enrollment-teacher-name">' + escapeHtml(teacherName) + '</div>',
          row?.sessionTimeLabel
            ? '<div class="hub-students-enrollment-session-time">' + escapeHtml(row.sessionTimeLabel) + '</div>'
            : '',
          '</div>',
          '<div class="hub-students-side-card-actions hub-students-enrollment-actions">',
          editBtn,
          closeBtn,
          openLink,
          '</div>',
          '</li>'
        ].join('');
      }).join(''),
      '</ul>'
    ].join('');
  }

  function renderHubStudentsEnrollmentsCard(profile) {
    const body = document.getElementById('hubStudentsEnrollmentsBody');
    if (!body) return;
    if (!profile || !profile.id) {
      body.innerHTML = '';
      return;
    }
    body.innerHTML = renderHubStudentsEnrollmentListHtml(profile.classEnrollments);
    requestAnimationFrame(function () {
      hubStudentsSyncCardHeights();
    });
  }

  function hubStudentsBuildOnHoldOpenUrl(enrollment, hold) {
    const editUrl = String(enrollment?.editUrl || '').trim();
    const periodId = String(enrollment?.id || '').trim();
    const holdId = String(hold?.id || '').trim();
    if (!editUrl || !periodId) return editUrl;
    if (editUrl.indexOf('/rolling-enrollment') < 0) return editUrl;
    try {
      const base = (global.location && global.location.origin) ? global.location.origin : 'http://localhost';
      const parsed = new URL(editUrl, base);
      parsed.searchParams.set('openOnHold', '1');
      parsed.searchParams.set('periodId', periodId);
      if (holdId) parsed.searchParams.set('holdId', holdId);
      return hubStudentsNormalizeEmbedUrl(parsed.pathname + parsed.search + parsed.hash);
    } catch (error) {
      const join = editUrl.indexOf('?') >= 0 ? '&' : '?';
      let out = editUrl + join + 'openOnHold=1&periodId=' + encodeURIComponent(periodId);
      if (holdId) out += '&holdId=' + encodeURIComponent(holdId);
      return hubStudentsNormalizeEmbedUrl(out);
    }
  }

  function hubStudentsCollectAppliedOnHolds(classEnrollments) {
    const bag = [];
    (Array.isArray(classEnrollments) ? classEnrollments : []).forEach(function (enrollment) {
      const holds = Array.isArray(enrollment?.enrollmentHoldPeriods) ? enrollment.enrollmentHoldPeriods : [];
      holds.forEach(function (hold) {
        if (String(hold?.status || 'applied').toLowerCase() !== 'applied') return;
        const start = String(hold?.startDate || '').trim();
        const end = String(hold?.endDate || '').trim();
        if (!start || !end) return;
        bag.push({ hold: hold, enrollment: enrollment });
      });
    });
    return bag.sort(function (a, b) {
      const endCmp = String(b.hold?.endDate || '').localeCompare(String(a.hold?.endDate || ''));
      if (endCmp !== 0) return endCmp;
      return String(b.hold?.startDate || '').localeCompare(String(a.hold?.startDate || ''));
    });
  }

  function hubStudentsFormatOnHoldDateRange(hold) {
    const start = String(hold?.startDate || '').trim();
    const end = String(hold?.endDate || '').trim();
    if (!start && !end) return '—';
    if (start && end) return start + ' → ' + end;
    return start || end;
  }

  function renderHubStudentsOnHoldsListHtml(classEnrollments) {
    const rows = hubStudentsCollectAppliedOnHolds(classEnrollments);
    if (!rows.length) {
      return '<div class="text-muted small">No on-hold periods on file.</div>';
    }
    return [
      '<ul class="hub-students-onhold-list">',
      rows.map(function (row) {
        const hold = row.hold || {};
        const enrollment = row.enrollment || {};
        const classTitle = String(enrollment?.classTitle || enrollment?.classId || 'Class').trim();
        const reason = String(hold?.reason || '').trim();
        const sessionCount = Array.isArray(hold?.sessionIds) ? hold.sessionIds.length : 0;
        const openUrl = hubStudentsBuildOnHoldOpenUrl(enrollment, hold);
        const openBtn = openUrl
          ? hubStudentsSideBtnAction(
            'Open',
            ' data-hub-students-open-on-hold="1"'
            + ' data-hub-on-hold-url="' + escapeHtml(openUrl) + '"'
            + ' data-hub-on-hold-title="' + escapeHtml('On hold — ' + classTitle) + '"',
            'secondary'
          )
          : '';
        return [
          '<li class="hub-students-onhold-item">',
          '<div class="hub-students-onhold-main">',
          '<div class="hub-students-onhold-title"><i class="bi bi-pause-circle me-1 text-secondary" aria-hidden="true"></i>',
          escapeHtml(classTitle),
          '</div>',
          '<div class="hub-students-onhold-dates">' + escapeHtml(hubStudentsFormatOnHoldDateRange(hold)) + '</div>',
          reason ? '<div class="hub-students-onhold-reason">' + escapeHtml(reason) + '</div>' : '',
          sessionCount ? '<div class="hub-students-onhold-meta text-muted small">' + escapeHtml(String(sessionCount) + ' session(s) marked N/A') + '</div>' : '',
          '</div>',
          '<div class="hub-students-side-card-actions hub-students-onhold-actions">',
          openBtn,
          '</div>',
          '</li>'
        ].join('');
      }).join(''),
      '</ul>'
    ].join('');
  }

  function renderHubStudentsOnHoldsCard(profile) {
    const body = document.getElementById('hubStudentsOnHoldsBody');
    if (!body) return;
    if (!profile || !profile.id) {
      body.innerHTML = '';
      return;
    }
    body.innerHTML = renderHubStudentsOnHoldsListHtml(profile.classEnrollments);
    requestAnimationFrame(function () {
      hubStudentsSyncCardHeights();
    });
  }

  function setHubStudentsOnHoldsCardLoading() {
    const body = document.getElementById('hubStudentsOnHoldsBody');
    if (!body) return;
    body.innerHTML = [
      '<div class="text-muted small d-flex align-items-center">',
      '<span class="spinner-border spinner-border-sm text-secondary me-2" role="status"></span>',
      'Loading on-hold periods…',
      '</div>'
    ].join('');
  }

  function setHubStudentsEnrollmentsCardLoading() {
    const body = document.getElementById('hubStudentsEnrollmentsBody');
    if (!body) return;
    body.innerHTML = [
      '<div class="text-muted small d-flex align-items-center">',
      '<span class="spinner-border spinner-border-sm text-primary me-2" role="status"></span>',
      'Loading enrollments…',
      '</div>'
    ].join('');
  }

  function resolveHubStudentsBrandLogoUrl() {
    const cssLogo = global.getComputedStyle
      ? global.getComputedStyle(document.documentElement).getPropertyValue('--app-brand-logo-url').trim()
      : '';
    if (cssLogo) {
      return cssLogo.replace(/^url\((['"]?)(.+)\1\)$/i, '$2');
    }
    return '/uploads/GLOBAL/logo/Logo1.png';
  }

  function hubStudentsBorderRand(min, max) {
    return min + Math.random() * (max - min);
  }

  function hubStudentsBorderRandInt(min, max) {
    return Math.floor(hubStudentsBorderRand(min, max + 0.999));
  }

  const HUB_STUDENTS_LOGO_LIGHT_BOUNDS = { min: 14, max: 86 };
  const HUB_STUDENTS_LOGO_LIGHT_SPEED = 0.92;

  function hubStudentsCreateBorderLightSpot(colorIndex) {
    const bounds = HUB_STUDENTS_LOGO_LIGHT_BOUNDS;
    return {
      colorIndex: colorIndex % HUB_STUDENTS_BORDER_LIGHT_COLORS.length,
      x: hubStudentsBorderRand(bounds.min, bounds.max),
      y: hubStudentsBorderRand(bounds.min, bounds.max),
      vx: hubStudentsBorderRand(-0.022, 0.022),
      vy: hubStudentsBorderRand(-0.022, 0.022),
      wobblePhase: Math.random() * Math.PI * 2,
      wobbleAmp: hubStudentsBorderRand(0.35, 1.4),
      wobbleSpeed: hubStudentsBorderRand(0.00055, 0.0016),
      size: hubStudentsBorderRand(0.65, 1.1)
    };
  }

  function hubStudentsStopBorderLights() {
    if (hubStudentsBorderLightsRaf) {
      cancelAnimationFrame(hubStudentsBorderLightsRaf);
      hubStudentsBorderLightsRaf = 0;
    }
    if (hubStudentsBorderLightsState && hubStudentsBorderLightsState.countTimer) {
      clearTimeout(hubStudentsBorderLightsState.countTimer);
    }
    hubStudentsBorderLightsState = null;
  }

  function hubStudentsBorderLightsScheduleCountTick(state) {
    if (!state) return;
    state.countTimer = setTimeout(function () {
      if (hubStudentsBorderLightsState !== state) return;
      hubStudentsBorderLightsAdjustCount(state);
      hubStudentsBorderLightsScheduleCountTick(state);
    }, hubStudentsBorderRand(1800, 3200));
  }

  function hubStudentsBorderLightsAdjustCount(state) {
    const n = state.spots.length;
    const pickColor = function () {
      return hubStudentsBorderRandInt(0, HUB_STUDENTS_BORDER_LIGHT_COLORS.length - 1);
    };
    const addSpot = function () {
      if (state.spots.length >= 7) return;
      state.spots.push(hubStudentsCreateBorderLightSpot(pickColor()));
      const el = document.createElement('span');
      el.className = 'hub-students-empty-hero-border-light';
      el.style.opacity = '0';
      state.layer.appendChild(el);
      state.spotEls.push(el);
      requestAnimationFrame(function () {
        el.style.opacity = '1';
      });
    };
    const removeSpot = function () {
      if (state.spots.length <= 3) return;
      const idx = hubStudentsBorderRandInt(0, state.spots.length - 1);
      const el = state.spotEls[idx];
      if (el) {
        el.style.opacity = '0';
        setTimeout(function () {
          if (el.parentNode) el.parentNode.removeChild(el);
        }, 420);
      }
      state.spots.splice(idx, 1);
      state.spotEls.splice(idx, 1);
    };
    if (n < 3) {
      addSpot();
      return;
    }
    const target = hubStudentsBorderRandInt(3, 7);
    if (n < target) addSpot();
    else if (n > target) removeSpot();
    else if (Math.random() < 0.55) {
      if (Math.random() < 0.5 && n > 3) removeSpot();
      else if (n < 7) addSpot();
    }
  }

  function hubStudentsClampLogoLight(spot) {
    const bounds = HUB_STUDENTS_LOGO_LIGHT_BOUNDS;
    if (spot.x < bounds.min) {
      spot.x = bounds.min;
      spot.vx = Math.abs(spot.vx || 0.012) * hubStudentsBorderRand(0.65, 1.05);
    } else if (spot.x > bounds.max) {
      spot.x = bounds.max;
      spot.vx = -Math.abs(spot.vx || 0.012) * hubStudentsBorderRand(0.65, 1.05);
    }
    if (spot.y < bounds.min) {
      spot.y = bounds.min;
      spot.vy = Math.abs(spot.vy || 0.012) * hubStudentsBorderRand(0.65, 1.05);
    } else if (spot.y > bounds.max) {
      spot.y = bounds.max;
      spot.vy = -Math.abs(spot.vy || 0.012) * hubStudentsBorderRand(0.65, 1.05);
    }
  }

  function hubStudentsStartBorderLights(wrap) {
    if (!wrap || wrap.classList.contains('is-loading')) return;
    hubStudentsStopBorderLights();
    const layer = wrap.querySelector('.hub-students-empty-hero-border-lights');
    if (!layer) return;
    layer.innerHTML = '';
    const spots = [];
    const spotEls = [];
    const startCount = hubStudentsBorderRandInt(3, 7);
    for (let i = 0; i < startCount; i++) {
      spots.push(hubStudentsCreateBorderLightSpot(hubStudentsBorderRandInt(0, HUB_STUDENTS_BORDER_LIGHT_COLORS.length - 1)));
      const el = document.createElement('span');
      el.className = 'hub-students-empty-hero-border-light';
      layer.appendChild(el);
      spotEls.push(el);
    }
    const state = {
      wrap: wrap,
      layer: layer,
      spots: spots,
      spotEls: spotEls,
      lastTime: 0,
      countTimer: null
    };
    hubStudentsBorderLightsState = state;
    hubStudentsBorderLightsScheduleCountTick(state);
    const tick = function (now) {
      if (hubStudentsBorderLightsState !== state) return;
      const dt = state.lastTime ? Math.min(now - state.lastTime, 48) : 16;
      state.lastTime = now;
      const moveScale = HUB_STUDENTS_LOGO_LIGHT_SPEED * dt;
      spots.forEach(function (spot, i) {
        if (Math.random() < 0.0045) {
          spot.vx = hubStudentsBorderRand(-0.026, 0.026);
          spot.vy = hubStudentsBorderRand(-0.026, 0.026);
        }
        spot.x += spot.vx * moveScale;
        spot.y += spot.vy * moveScale;
        hubStudentsClampLogoLight(spot);
        const wobbleX = Math.sin(spot.wobblePhase + now * spot.wobbleSpeed) * spot.wobbleAmp;
        const wobbleY = Math.cos((spot.wobblePhase * 1.25) + now * spot.wobbleSpeed) * spot.wobbleAmp;
        spot.wobblePhase += spot.wobbleSpeed * dt;
        const color = HUB_STUDENTS_BORDER_LIGHT_COLORS[spot.colorIndex];
        const el = spotEls[i];
        if (!el) return;
        el.style.left = (spot.x + wobbleX) + '%';
        el.style.top = (spot.y + wobbleY) + '%';
        el.style.setProperty('--hub-light-core', color.core);
        el.style.setProperty('--hub-light-glow', color.glow);
        el.style.transform = 'translate(-50%, -50%) scale(' + spot.size.toFixed(3) + ')';
      });
      hubStudentsBorderLightsRaf = requestAnimationFrame(tick);
    };
    hubStudentsBorderLightsRaf = requestAnimationFrame(tick);
  }

  function hubStudentsSyncEmptyHeroBorderLights() {
    const emptyHero = document.getElementById('hubStudentsEmptyHero');
    if (!emptyHero || emptyHero.classList.contains('d-none')) {
      hubStudentsStopBorderLights();
      return;
    }
    const wrap = emptyHero.querySelector('.hub-students-empty-hero-logo-wrap');
    if (wrap) {
      hubStudentsStartBorderLights(wrap);
    }
  }

  function renderHubStudentsEmptyHero() {
    const host = document.getElementById('hubStudentsEmptyHero');
    if (!host) return;
    const logoUrl = resolveHubStudentsBrandLogoUrl();
    host.innerHTML = [
      '<div class="hub-students-empty-hero-logo-wrap" aria-hidden="true">',
      '<span class="hub-students-empty-hero-logo-core">',
      '<div class="hub-students-empty-hero-border-lights" aria-hidden="true"></div>',
      '<div class="hub-students-empty-hero-brand">',
      logoUrl
        ? '<img class="hub-students-empty-hero-logo" src="' + escapeHtml(logoUrl) + '" alt="" onerror="this.style.display=\'none\';this.nextElementSibling?.classList.remove(\'d-none\');">'
        : '',
      '<i class="bi bi-mortarboard hub-students-empty-hero-fallback' + (logoUrl ? ' d-none' : '') + '"></i>',
      '</div>',
      '<div class="hub-students-empty-hero-loading d-none" aria-live="polite">',
      hubStudentsHeroLoadingSceneHtml('Loading student…'),
      '</div>',
      '</span>',
      '</div>'
    ].join('');
    hubStudentsSyncEmptyHeroBorderLights();
  }

  function setHubStudentsWorkspaceView(view) {
    const mode = view === 'student' || view === 'logo-loading' || view === 'logo' ? view : (view ? 'student' : 'logo');
    const emptyHero = document.getElementById('hubStudentsEmptyHero');
    const cardStack = document.getElementById('hubStudentsCardStack');
    const programCard = document.getElementById('hubStudentsProgramRegsCard');
    const enrollmentsCard = document.getElementById('hubStudentsEnrollmentsCard');
    const onHoldsCard = document.getElementById('hubStudentsOnHoldsCard');
    const showStudent = mode === 'student';
    const showLogo = mode === 'logo' || mode === 'logo-loading';
    if (emptyHero) {
      emptyHero.classList.toggle('d-none', !showLogo);
      emptyHero.classList.toggle('hub-students-empty-hero-page--loading', mode === 'logo-loading');
      const loadingEl = emptyHero.querySelector('.hub-students-empty-hero-loading');
      if (loadingEl) loadingEl.classList.toggle('d-none', mode !== 'logo-loading');
      const logoWrap = emptyHero.querySelector('.hub-students-empty-hero-logo-wrap');
      if (logoWrap) logoWrap.classList.toggle('is-loading', mode === 'logo-loading');
      hubStudentsSyncHeroLoadingVisual(mode === 'logo-loading');
      hubStudentsSyncEmptyHeroBorderLights();
    } else {
      hubStudentsStopBorderLights();
    }
    if (cardStack) cardStack.classList.toggle('d-none', !showStudent);
    if (programCard) programCard.classList.toggle('d-none', !showStudent);
    if (enrollmentsCard) enrollmentsCard.classList.toggle('d-none', !showStudent);
    if (onHoldsCard) onHoldsCard.classList.toggle('d-none', !showStudent);
    requestAnimationFrame(function () {
      hubStudentsSyncCardHeights();
    });
  }

  function hubStudentsUpdateAddProgramButtonState(hasStudent) {
    const btn = document.getElementById('hubStudentsAddProgramBtn');
    if (!btn) return;
    const canCreate = hubStudentsCanCreateProgramReg();
    if (!canCreate) {
      btn.classList.add('d-none');
      return;
    }
    btn.classList.remove('d-none');
    btn.disabled = !hasStudent;
  }

  function setHubStudentsWorkspaceSelectionState(hasStudent) {
    setHubStudentsWorkspaceView(hasStudent ? 'student' : 'logo');
    hubStudentsUpdateQuickActionsState(hasStudent);
    hubStudentsUpdateAddProgramButtonState(hasStudent);
  }

  let hubStudentsPendingDateRangeTool = '';
  const HUB_STUDENTS_EMBED_QUERY = 'smEmbed';

  function hubStudentsParseSelectionFromLocation() {
    try {
      const search = global.location && global.location.search ? global.location.search : '';
      const params = new URLSearchParams(search);
      return {
        id: String(params.get(HUB_STUDENTS_URL_STUDENT_ID) || '').trim(),
        name: String(params.get(HUB_STUDENTS_URL_STUDENT_NAME) || '').trim()
      };
    } catch (error) {
      return { id: '', name: '' };
    }
  }

  function hubStudentsProfileDisplayName(profileOrName, fallbackId) {
    if (profileOrName && typeof profileOrName === 'object') {
      return String(profileOrName.name || profileOrName.id || '').trim();
    }
    const name = String(profileOrName || '').trim();
    if (name) return name;
    return String(fallbackId || '').trim();
  }

  function hubStudentsSetSearchInputDisplayName(name) {
    const display = String(name || '').trim();
    hubStudentsSelectedDisplayName = display;
    const input = document.getElementById('hubStudentsSearchInput');
    if (input && display) input.value = display;
  }

  function hubStudentsSyncSelectionUrl(studentId, nameHint) {
    const id = String(studentId || '').trim();
    const name = hubStudentsProfileDisplayName(nameHint, id);
    if (!id) {
      hubStudentsSelectedDisplayName = '';
      hubStudentsWriteSelectionToUrl('', '');
      return;
    }
    hubStudentsSelectedDisplayName = name || id;
    hubStudentsWriteSelectionToUrl(id, hubStudentsSelectedDisplayName);
  }

  function hubStudentsWriteSelectionToUrl(studentId, studentName) {
    if (!global.history || typeof global.history.replaceState !== 'function') return;
    try {
      const url = new URL(global.location.href);
      const id = String(studentId || '').trim();
      const name = String(studentName || '').trim();
      if (!id) {
        url.searchParams.delete(HUB_STUDENTS_URL_STUDENT_ID);
        url.searchParams.delete(HUB_STUDENTS_URL_STUDENT_NAME);
      } else {
        url.searchParams.set(HUB_STUDENTS_URL_STUDENT_ID, id);
        if (name) url.searchParams.set(HUB_STUDENTS_URL_STUDENT_NAME, name);
        else url.searchParams.delete(HUB_STUDENTS_URL_STUDENT_NAME);
      }
      const next = url.pathname + url.search + url.hash;
      const current = global.location.pathname + global.location.search + global.location.hash;
      if (next !== current) {
        global.history.replaceState(global.history.state, '', next);
      }
    } catch (error) { /* ignore */ }
  }

  function hubStudentsFinishWaitingModalAfterPaint() {
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        hubStudentsHideBusy();
      });
    });
  }

  function hubStudentsWithEmbedParams(params) {
    const bag = params instanceof URLSearchParams ? params : new URLSearchParams(params || '');
    bag.set(HUB_STUDENTS_EMBED_QUERY, '1');
    return bag;
  }

  function hubStudentsNormalizeEmbedUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    try {
      const base = (global.location && global.location.origin) ? global.location.origin : 'http://localhost';
      const parsed = new URL(raw, base);
      parsed.searchParams.set(HUB_STUDENTS_EMBED_QUERY, '1');
      return parsed.pathname + parsed.search + parsed.hash;
    } catch (error) {
      if (/[?&]smEmbed=1(?:&|$)/.test(raw)) return raw;
      const join = raw.indexOf('?') >= 0 ? '&' : '?';
      return raw + join + HUB_STUDENTS_EMBED_QUERY + '=1';
    }
  }

  function hubStudentsGetQuickActionButtons() {
    return Array.from(document.querySelectorAll('[data-hub-students-open]'));
  }

  function hubStudentsUpdateQuickActionsState(hasStudent) {
    hubStudentsGetQuickActionButtons().forEach(function (btn) {
      const toolKey = String(btn.getAttribute('data-hub-students-open') || '').trim();
      if (toolKey === 'wcb-summary-attendance') {
        btn.disabled = !hasStudent || !hubStudentsCanExportAttendanceExcel();
        return;
      }
      btn.disabled = !hasStudent;
    });
    const surveyQuickBtn = document.getElementById('hubStudentsPostTrainingSurveyQuickBtn');
    if (surveyQuickBtn) surveyQuickBtn.disabled = !hasStudent;
    const refreshBtn = document.getElementById('hubStudentsSearchRefresh');
    if (refreshBtn) refreshBtn.disabled = !hasStudent;
  }

  function hubStudentsRefreshSelectedProfile() {
    const fromProfile = hubStudentsActiveProfile && hubStudentsActiveProfile.id
      ? String(hubStudentsActiveProfile.id).trim()
      : '';
    const hidden = document.getElementById('hubStudentsSelectedId');
    const fromHidden = hidden ? String(hidden.value || '').trim() : '';
    const id = fromProfile || fromHidden || String(hubStudentsSelectedId || '').trim();
    if (!id) return;
    void loadHubStudentProfile(id, { mode: 'refresh', showWaitingModal: true });
  }

  const HUB_WCB_PART_ORDER = ['first', 'second', 'full'];
  const HUB_WCB_PART_TILE_TITLE = {
    first: '1\u201315',
    second: '16\u201331',
    full: 'Full month'
  };

  function hubStudentsFormatWcbPeriodShortDate(dateValue) {
    return formatHubDateKey(dateValue, { month: 'short', day: 'numeric' })
      || String(dateValue || '').trim();
  }

  function hubStudentsFormatWcbPeriodRangeLabel(startDate, endDate) {
    const start = hubStudentsFormatWcbPeriodShortDate(startDate);
    const end = hubStudentsFormatWcbPeriodShortDate(endDate);
    if (!start && !end) return '';
    if (start === end) return start;
    return start + ' \u2013 ' + end;
  }

  function buildHubWcbSummaryPeriodGroups() {
    const byMonth = [];
    const monthIndex = new Map();
    for (let offset = 0; offset >= -11; offset -= 1) {
      HUB_WCB_PART_ORDER.forEach(function (part) {
        const token = 'm' + offset + '-' + part;
        const range = hubStudentsDatesFromRangeToken(token);
        if (!range.startDate || !range.endDate) return;
        const start = new Date(range.startDate + 'T00:00:00');
        if (Number.isNaN(start.getTime())) return;
        const monthName = start.toLocaleDateString('en-US', { month: 'long' });
        const year = start.getFullYear();
        const monthKey = year + '-' + String(start.getMonth() + 1).padStart(2, '0');
        let tileTitle = HUB_WCB_PART_TILE_TITLE[part] || part;
        if (part === 'second') {
          const end = new Date(range.endDate + 'T00:00:00');
          const endDay = Number.isNaN(end.getTime()) ? 31 : end.getDate();
          tileTitle = '16\u2013' + endDay;
        }
        const option = {
          token: token,
          part: part,
          startDate: range.startDate,
          endDate: range.endDate,
          tileTitle: tileTitle,
          rangeLabel: hubStudentsFormatWcbPeriodRangeLabel(range.startDate, range.endDate),
          choiceLabel: monthName + (part === 'full' ? '' : ' ' + tileTitle)
        };
        if (!monthIndex.has(monthKey)) {
          const group = {
            monthKey: monthKey,
            sortKey: monthKey,
            monthName: monthName,
            year: year,
            options: []
          };
          monthIndex.set(monthKey, group);
          byMonth.push(group);
        }
        monthIndex.get(monthKey).options.push(option);
      });
    }
    byMonth.forEach(function (group) {
      group.options.sort(function (a, b) {
        return HUB_WCB_PART_ORDER.indexOf(a.part) - HUB_WCB_PART_ORDER.indexOf(b.part);
      });
    });
    byMonth.sort(function (a, b) {
      return String(b.sortKey).localeCompare(String(a.sortKey));
    });
    return byMonth;
  }

  function hubStudentsNormalizeHubDateInput(value = '') {
    return String(value || '').trim();
  }

  function hubStudentsValidateWcbDateRange(startDate = '', endDate = '') {
    const start = hubStudentsNormalizeHubDateInput(startDate);
    const end = hubStudentsNormalizeHubDateInput(endDate);
    if (!start || !end) return { ok: false, message: 'Choose both start and end dates.' };
    if (end < start) return { ok: false, message: 'End date must be on or after start date.' };
    return { ok: true, startDate: start, endDate: end };
  }

  function hubStudentsSetWcbSummaryCustomError(message = '') {
    const el = document.getElementById('hubStudentsWcbSummaryCustomError');
    if (!el) return;
    const text = String(message || '').trim();
    if (!text) {
      el.classList.add('d-none');
      el.textContent = '';
      return;
    }
    el.textContent = text;
    el.classList.remove('d-none');
  }

  function hubStudentsSetWcbSummarySelection(selection) {
    hubStudentsWcbSummarySelection = selection && typeof selection === 'object' ? selection : null;
    hubStudentsSetWcbSummaryCustomError('');
    renderHubStudentsWcbSummaryPeriodGrid();
  }

  function hubStudentsSyncWcbSummaryToolbarUi() {
    const selection = hubStudentsWcbSummarySelection;
    const customWrap = document.getElementById('hubStudentsWcbSummaryCustomRange');
    const startEl = document.getElementById('hubStudentsWcbSummaryCustomStart');
    const endEl = document.getElementById('hubStudentsWcbSummaryCustomEnd');
    const isCustom = selection?.source === 'custom';
    if (customWrap) customWrap.classList.toggle('hub-students-wcb-custom-range--active', isCustom);
    if (isCustom && startEl && endEl) {
      startEl.value = selection.startDate || '';
      endEl.value = selection.endDate || '';
    }
    document.querySelectorAll('#hubStudentsWcbSummaryShortcuts [data-hub-wcb-range-token]').forEach(function (btn) {
      const token = String(btn.getAttribute('data-hub-wcb-range-token') || '').trim();
      const active = Boolean(selection?.rangeToken && selection.rangeToken === token);
      btn.classList.toggle('active', active);
    });
  }

  function hubStudentsSyncWcbSummarySelectionUi() {
    const bar = document.getElementById('hubStudentsWcbSummarySelectionBar');
    const textEl = document.getElementById('hubStudentsWcbSummarySelectionText');
    const exportBtn = document.getElementById('hubStudentsWcbSummaryExportBtn');
    const selection = hubStudentsWcbSummarySelection;
    const hasSelection = Boolean(selection?.startDate && selection?.endDate);
    hubStudentsSyncWcbSummaryToolbarUi();
    if (bar) {
      bar.classList.toggle('hub-students-wcb-selection-bar--active', hasSelection);
    }
    if (textEl) {
      const rangeLabel = hubStudentsFormatWcbPeriodRangeLabel(selection?.startDate, selection?.endDate);
      textEl.textContent = hasSelection
        ? ('Selected: ' + (selection.choiceLabel || rangeLabel) + (rangeLabel ? ' (' + rangeLabel + ')' : ''))
        : 'Select a shortcut, custom range, or semi-monthly period below.';
    }
    if (exportBtn) exportBtn.disabled = !hasSelection;
  }

  function hubStudentsApplyWcbSummaryShortcut(token, label) {
    const range = hubStudentsDatesFromRangeToken(token);
    const check = hubStudentsValidateWcbDateRange(range.startDate, range.endDate);
    if (!check.ok) {
      hubStudentsSetWcbSummaryCustomError(check.message);
      return;
    }
    hubStudentsSetWcbSummarySelection({
      startDate: check.startDate,
      endDate: check.endDate,
      choiceLabel: String(label || token).trim() || 'Quick range',
      source: 'shortcut',
      rangeToken: String(token || '').trim()
    });
  }

  function hubStudentsApplyWcbSummaryCustomRange() {
    const startEl = document.getElementById('hubStudentsWcbSummaryCustomStart');
    const endEl = document.getElementById('hubStudentsWcbSummaryCustomEnd');
    const check = hubStudentsValidateWcbDateRange(startEl?.value, endEl?.value);
    if (!check.ok) {
      hubStudentsSetWcbSummaryCustomError(check.message);
      return;
    }
    hubStudentsSetWcbSummarySelection({
      startDate: check.startDate,
      endDate: check.endDate,
      choiceLabel: 'Custom range',
      source: 'custom',
      rangeToken: ''
    });
  }

  function renderHubStudentsWcbSummaryPeriodGrid() {
    const grid = document.getElementById('hubStudentsWcbSummaryPeriodGrid');
    if (!grid) return;
    const groups = buildHubWcbSummaryPeriodGroups();
    const head = [
      '<div class="hub-students-wcb-period-table">',
      '<div class="hub-students-wcb-period-table-head">',
      '<div class="hub-students-wcb-col-head hub-students-wcb-col-head--month">Month</div>',
      '<div class="hub-students-wcb-col-head">1\u201315</div>',
      '<div class="hub-students-wcb-col-head">16\u2013 end</div>',
      '<div class="hub-students-wcb-col-head">Full</div>',
      '</div>'
    ].join('');
    const rows = groups.map(function (group) {
      const tiles = group.options.map(function (option) {
        const active = hubStudentsWcbSummarySelection
          && hubStudentsWcbSummarySelection.startDate === option.startDate
          && hubStudentsWcbSummarySelection.endDate === option.endDate;
        return [
          '<button type="button" class="hub-students-wcb-period-tile',
          active ? ' hub-students-wcb-period-tile--active' : '',
          '" data-hub-wcb-start="', escapeHtml(option.startDate),
          '" data-hub-wcb-end="', escapeHtml(option.endDate),
          '" data-hub-wcb-choice="', escapeHtml(option.choiceLabel),
          '" aria-pressed="', active ? 'true' : 'false', '">',
          '<span class="hub-students-wcb-period-tile-title">', escapeHtml(option.tileTitle), '</span>',
          '<span class="hub-students-wcb-period-tile-meta">', escapeHtml(option.rangeLabel), '</span>',
          '</button>'
        ].join('');
      }).join('');
      return [
        '<div class="hub-students-wcb-month-row">',
        '<div class="hub-students-wcb-month-label">',
        escapeHtml(group.monthName),
        '<span>', escapeHtml(String(group.year)), '</span>',
        '</div>',
        tiles,
        '</div>'
      ].join('');
    }).join('');
    grid.innerHTML = head + rows + '</div>';
    hubStudentsSyncWcbSummarySelectionUi();
  }

  function hubStudentsOpenWcbSummaryModal() {
    if (!hubStudentsCanExportAttendanceExcel()) {
      void hubStudentsShowSimpleMsg('Permission', 'warning', 'You do not have permission to export attendance Excel.');
      return;
    }
    const profile = hubStudentsRequireSelectedProfile();
    if (!profile) return;
    const personId = String(profile.personId || '').trim();
    if (!personId) {
      void hubStudentsShowSimpleMsg('Unavailable', 'warning', 'This student does not have a linked person profile for attendance export.');
      return;
    }
    hubStudentsWcbSummarySelection = null;
    hubStudentsSetWcbSummaryCustomError('');
    const customStart = document.getElementById('hubStudentsWcbSummaryCustomStart');
    const customEnd = document.getElementById('hubStudentsWcbSummaryCustomEnd');
    if (customStart) customStart.value = '';
    if (customEnd) customEnd.value = '';
    const studentLabel = document.getElementById('hubStudentsWcbSummaryStudentLabel');
    if (studentLabel) studentLabel.textContent = String(profile.name || profile.id).trim();
    renderHubStudentsWcbSummaryPeriodGrid();
    const modalEl = document.getElementById('hubStudentsWcbSummaryModal');
    hubStudentsShowModal(modalEl);
  }

  async function hubStudentsExportWcbSummaryAttendance() {
    const profile = hubStudentsActiveProfile;
    const selection = hubStudentsWcbSummarySelection;
    if (!profile || !selection) return;
    const personId = String(profile.personId || '').trim();
    if (!personId) {
      void hubStudentsShowSimpleMsg('Unavailable', 'warning', 'Missing person profile for export.');
      return;
    }
    const params = new URLSearchParams();
    params.set('personId', personId);
    params.set('startDate', selection.startDate);
    params.set('endDate', selection.endDate);
    params.set('exportTemplate', 'wcbSummaryAttendanceReport');
    let loadingVisible = false;
    if (typeof global.showLoading === 'function') {
      global.showLoading({ title: 'Exporting Excel', note: 'Building WCB summary attendance workbook…' });
      loadingVisible = true;
    }
    try {
      const response = await fetch('/school/attendances/report/api/export-excel.xlsx?' + params.toString(), {
        method: 'GET',
        credentials: 'same-origin',
        headers: {
          'X-AJAX-Request': 'true',
          Accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/json'
        }
      });
      if (!response.ok) {
        const payload = await response.json().catch(function () { return null; });
        throw new Error(payload?.message || ('Export failed (' + response.status + ').'));
      }
      const blob = await response.blob();
      if (!blob || blob.size === 0) throw new Error('Export returned an empty file.');
      const disposition = response.headers.get('Content-Disposition') || '';
      const fileNameMatch = disposition.match(/filename="([^"]+)"/i);
      const fileName = fileNameMatch?.[1]
        || ('WCB_Summary_' + selection.startDate + '_' + selection.endDate + '.xlsx');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      const modalEl = document.getElementById('hubStudentsWcbSummaryModal');
      if (modalEl && global.bootstrap?.Modal) {
        const inst = global.bootstrap.Modal.getInstance(modalEl);
        if (inst) inst.hide();
      }
    } catch (error) {
      void hubStudentsShowSimpleMsg('Export failed', 'error', error.message || 'Unable to export WCB summary.');
    } finally {
      if (loadingVisible && typeof global.hideLoading === 'function') {
        global.hideLoading({ force: true });
      }
    }
  }

  let hubStudentsWcbSummaryModalBound = false;

  function bindHubStudentsWcbSummaryModal() {
    if (hubStudentsWcbSummaryModalBound) return;
    hubStudentsWcbSummaryModalBound = true;
    const grid = document.getElementById('hubStudentsWcbSummaryPeriodGrid');
    grid?.addEventListener('click', function (event) {
      const btn = event.target.closest('[data-hub-wcb-start]');
      if (!btn) return;
      hubStudentsSetWcbSummarySelection({
        startDate: String(btn.getAttribute('data-hub-wcb-start') || '').trim(),
        endDate: String(btn.getAttribute('data-hub-wcb-end') || '').trim(),
        choiceLabel: String(btn.getAttribute('data-hub-wcb-choice') || '').trim(),
        source: 'semi-monthly',
        rangeToken: ''
      });
    });
    document.getElementById('hubStudentsWcbSummaryShortcuts')?.addEventListener('click', function (event) {
      const chip = event.target.closest('[data-hub-wcb-range-token]');
      if (!chip) return;
      hubStudentsApplyWcbSummaryShortcut(
        chip.getAttribute('data-hub-wcb-range-token'),
        chip.textContent
      );
    });
    document.getElementById('hubStudentsWcbSummaryCustomApply')?.addEventListener('click', function () {
      hubStudentsApplyWcbSummaryCustomRange();
    });
    const customStart = document.getElementById('hubStudentsWcbSummaryCustomStart');
    const customEnd = document.getElementById('hubStudentsWcbSummaryCustomEnd');
    [customStart, customEnd].forEach(function (input) {
      input?.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
          event.preventDefault();
          hubStudentsApplyWcbSummaryCustomRange();
        }
      });
    });
    document.getElementById('hubStudentsWcbSummaryExportBtn')?.addEventListener('click', function () {
      void hubStudentsExportWcbSummaryAttendance();
    });
  }

  function bindHubStudentsPostTrainingSurvey() {
    if (!global.__HUB_STUDENTS_SURVEY_ENABLED__) return;
    if (!global.postTrainingSurveyComposer) return;
    const openSurvey = function () {
      const profile = hubStudentsRequireSelectedProfile();
      if (!profile) return;
      const name = String(profile.name || profile.id || '').trim();
      void global.postTrainingSurveyComposer.handleSurveyButtonForStudent(profile.id, name).catch(function (error) {
        void hubStudentsShowSimpleMsg('Survey', 'danger', error.message || 'Unable to open survey.');
      });
    };
    const quickBtn = document.getElementById('hubStudentsPostTrainingSurveyQuickBtn');
    if (quickBtn) quickBtn.addEventListener('click', openSurvey);
  }

  let hubStudentsFinalStatementModalBound = false;
  const hubStudentsFinalStatementState = {
    step: 'select',
    enrollments: [],
    selectedIds: new Set(),
    analysis: null
  };

  function hubStudentsFinalStatementBandLabel(key, label) {
    const meta = HUB_FS_BAND_ORDER.find(item => item.key === String(key || '').trim().toLowerCase());
    return '<span class="fs-band ' + hubStudentsFinalStatementBandColClass(key) + '">'
      + '<i class="bi bi-' + (meta?.icon || 'clock') + '" aria-hidden="true"></i>'
      + escapeHtml(label) + '</span>';
  }

  function hubStudentsFormatFinalStatementLabel(value) {
    const token = String(value || '').trim().replace(/_/g, ' ');
    if (!token) return '—';
    const lower = token.toLowerCase();
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  }

  function hubStudentsFinalStatementEnrollmentStatusBadgeClass(status) {
    const token = String(status || '').trim().toLowerCase();
    if (token === 'active') return 'fs-status-badge--active';
    if (token === 'planned') return 'fs-status-badge--planned';
    if (token === 'to_be_confirmed') return 'fs-status-badge--pending';
    if (token === 'waiting_list') return 'fs-status-badge--waiting';
    if (token === 'draft') return 'fs-status-badge--draft';
    if (token === 'completed') return 'fs-status-badge--completed';
    if (['withdrawn', 'cancelled', 'archived', 'void'].includes(token)) return 'fs-status-badge--closed';
    return 'fs-status-badge--other';
  }

  function hubStudentsSetFinalStatementError(message) {
    const el = document.getElementById('hubStudentsFinalStatementError');
    if (!el) return;
    const text = String(message || '').trim();
    if (!text) {
      el.classList.add('d-none');
      el.innerHTML = '';
      return;
    }
    el.innerHTML = text;
    el.classList.remove('d-none');
  }

  function hubStudentsSyncFinalStatementSelectionUi() {
    const total = hubStudentsFinalStatementState.enrollments.length;
    const selectedCount = hubStudentsFinalStatementState.selectedIds.size;
    const totalBadge = document.getElementById('hubStudentsFinalStatementEnrollmentTotal');
    if (totalBadge) {
      totalBadge.textContent = String(total);
    }
    const bar = document.getElementById('hubStudentsFinalStatementSelectionBar');
    const text = document.getElementById('hubStudentsFinalStatementSelectionText');
    if (bar && text) {
      const active = selectedCount > 0;
      bar.classList.toggle('fs-selection-bar--active', active);
      bar.hidden = !total || hubStudentsFinalStatementState.step === 'analyze';
      text.textContent = selectedCount + ' of ' + total + ' selected';
    }
    const selectAll = document.getElementById('hubStudentsFinalStatementSelectAll');
    if (selectAll) {
      const eligibleIds = hubStudentsFinalStatementState.enrollments
        .map(function (row) { return String(row.enrollmentPeriodId || row.id || '').trim(); })
        .filter(Boolean);
      selectAll.disabled = !eligibleIds.length;
      selectAll.indeterminate = selectedCount > 0 && selectedCount < eligibleIds.length;
      selectAll.checked = eligibleIds.length > 0 && selectedCount === eligibleIds.length;
    }
  }

  function hubStudentsSyncFinalStatementStepUi() {
    const isAnalyze = hubStudentsFinalStatementState.step === 'analyze';
    const selectPane = document.getElementById('hubStudentsFinalStatementStepSelect');
    const analyzePane = document.getElementById('hubStudentsFinalStatementStepAnalyze');
    if (selectPane && selectPane.hidden !== isAnalyze) {
      selectPane.closest('.modal-body').scrollTop = 0;
    }
    if (selectPane) selectPane.hidden = isAnalyze;
    if (analyzePane) analyzePane.hidden = !isAnalyze;
    const pillSelect = document.getElementById('hubStudentsFinalStatementStepPillSelect');
    const pillAnalyze = document.getElementById('hubStudentsFinalStatementStepPillAnalyze');
    const active = isAnalyze ? pillAnalyze : pillSelect;
    const inactive = isAnalyze ? pillSelect : pillAnalyze;
    active?.setAttribute('aria-current', 'step');
    inactive?.removeAttribute('aria-current');
    if (pillSelect) {
      pillSelect.classList.toggle('fs-complete', isAnalyze);
      pillSelect.querySelector('span').innerHTML = isAnalyze ? '<i class="bi bi-check-lg"></i>' : '1';
    }
    const backBtn = document.getElementById('hubStudentsFinalStatementBackBtn');
    const nextBtn = document.getElementById('hubStudentsFinalStatementNextBtn');
    const genBtn = document.getElementById('hubStudentsFinalStatementGenerateBtn');
    if (backBtn) backBtn.hidden = !isAnalyze;
    if (nextBtn) {
      nextBtn.hidden = isAnalyze;
      nextBtn.disabled = !hubStudentsValidateFinalStatementSelection();
    }
    if (genBtn) {
      genBtn.hidden = !isAnalyze;
      genBtn.disabled = !hubStudentsFinalStatementState.analysis;
    }
    hubStudentsSyncFinalStatementSelectionUi();
  }

  function hubStudentsValidateFinalStatementSelection() {
    const warning = document.getElementById('hubStudentsFinalStatementMixedProgramWarning');
    const selected = hubStudentsFinalStatementState.enrollments.filter(function (row) {
      return hubStudentsFinalStatementState.selectedIds.has(String(row.enrollmentPeriodId || row.id || '').trim());
    });
    const programIds = new Set(selected.map(function (row) { return String(row.programId || '').trim(); }).filter(Boolean));
    const mixed = programIds.size > 1;
    if (warning) {
      warning.classList.toggle('d-none', !mixed);
      if (mixed) warning.textContent = 'All selected enrollments must belong to the same program.';
    }
    return !mixed && selected.length > 0;
  }

  function hubStudentsRenderFinalStatementEnrollments() {
    const body = document.getElementById('hubStudentsFinalStatementEnrollmentsBody');
    if (!body) return;
    const rows = hubStudentsFinalStatementState.enrollments;
    if (!rows.length) {
      body.innerHTML = [
        '<tr><td colspan="5" class="fs-empty-state">',
        '<div class="fs-empty-state-icon" aria-hidden="true"><i class="bi bi-journal-x"></i></div>',
        '<div class="fw-semibold text-dark mb-1">No eligible enrollments</div>',
        '<div class="small">Approve programs under School Settings → Final Statement, then return here.</div>',
        '</td></tr>'
      ].join('');
      hubStudentsSyncFinalStatementStepUi();
      return;
    }
    body.innerHTML = rows.map(function (row) {
      const id = String(row.enrollmentPeriodId || row.id || '').trim();
      const checked = hubStudentsFinalStatementState.selectedIds.has(id);
      const dates = [row.startDate, row.endDate].filter(Boolean).map(hubStudentsFormatFinalStatementDisplayDate).join(' – ') || '—';
      const title = row.classTitle || '—';
      return [
        '<tr class="hub-fs-enrollment-row', checked ? ' is-selected' : '', '" data-enrollment-id="', escapeHtml(id), '">',
        '<td><input type="checkbox" class="form-check-input hub-fs-enrollment-check" aria-label="',
        escapeHtml('Select ' + title + ', ' + dates), '" data-enrollment-id="', escapeHtml(id), '"', checked ? ' checked' : '', '></td>',
        '<td><div class="fs-class-title">', escapeHtml(title), '</div>',
        row.programLabel ? '<div class="fs-class-program">' + escapeHtml(row.programLabel) + '</div>' : '', '</td>',
        '<td class="fs-dates">', escapeHtml(dates), '</td>',
        '<td><span class="fs-status-badge ', hubStudentsFinalStatementEnrollmentStatusBadgeClass(row.status), '">',
        escapeHtml(hubStudentsFormatFinalStatementLabel(row.status)), '</span></td>',
        '<td>', hubStudentsFinalStatementBandLabel(row.timeBand, hubStudentsFormatFinalStatementLabel(row.timeBandLabel || row.timeBand)), '</td>',
        '</tr>'
      ].join('');
    }).join('');
    hubStudentsSyncFinalStatementStepUi();
  }

  function hubStudentsFormatFinalStatementDisplayDate(value) {
    const token = String(value || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(token)) return token || '—';
    const parts = token.split('-').map(Number);
    if (parts.length !== 3) return token;
    const date = new Date(parts[0], parts[1] - 1, parts[2]);
    if (Number.isNaN(date.getTime())) return token;
    return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  const HUB_FS_BAND_ORDER = [
    { key: 'morning', label: 'Morning', short: 'AM', icon: 'sunrise' },
    { key: 'afternoon', label: 'Afternoon', short: 'PM', icon: 'sun' },
    { key: 'evening', label: 'Evening', short: 'EV', icon: 'moon-stars' }
  ];

  const HUB_FS_ATTENDANCE_GROUP_LABELS = {
    unexcusedAbsences: 'Unexcused absences',
    excusedAbsences: 'Excused absences',
    unexcusedLates: 'Unexcused lates',
    excusedLates: 'Excused lates'
  };

  const HUB_FS_ATTENDANCE_GROUP_ORDER = [
    'unexcusedAbsences',
    'excusedAbsences',
    'unexcusedLates',
    'excusedLates'
  ];

  function hubStudentsFindFinalStatementBand(bands, bandKey) {
    const want = String(bandKey || '').trim().toLowerCase();
    return (Array.isArray(bands) ? bands : []).find(function (band) {
      const token = String(band?.band || '').trim().toLowerCase();
      const label = String(band?.bandLabel || '').trim().toLowerCase();
      return token === want || label === want;
    }) || null;
  }

  function hubStudentsFormatFinalStatementBandPeriod(band) {
    if (!band) return '—';
    const start = hubStudentsFormatFinalStatementDisplayDate(band.startDate);
    const end = hubStudentsFormatFinalStatementDisplayDate(band.endDate);
    if (start === '—' && end === '—') return '—';
    return start + ' – ' + end;
  }

  function hubStudentsAverageMarkDisplayForBandAnchor(preview, anchor) {
    if (!preview?.cells?.[anchor]) return '—';
    const bucket = preview.cells[anchor];
    let weightedSum = 0;
    let weight = 0;
    Object.values(bucket).forEach(function (cell) {
      if (cell?.averagePercent == null || !Number.isFinite(Number(cell.averagePercent))) return;
      const w = Math.max(1, Number(cell.instanceCount) || 1);
      weightedSum += Number(cell.averagePercent) * w;
      weight += w;
    });
    if (!weight) return '—';
    const avg = Math.round((weightedSum / weight) * 100) / 100;
    return String(avg) + '%';
  }

  function hubStudentsFinalStatementActiveBandMetas(bands) {
    return HUB_FS_BAND_ORDER.filter(function (meta) {
      const band = hubStudentsFindFinalStatementBand(bands, meta.key);
      return band && Number(band.enrollmentCount) > 0;
    });
  }

  function hubStudentsFinalStatementBandColClass(bandKey) {
    const token = String(bandKey || '').trim().toLowerCase();
    if (token === 'morning' || token === 'afternoon' || token === 'evening') {
      return 'fs-band-col-' + token;
    }
    return '';
  }

  function hubStudentsCollectFinalStatementAnchorDates(analysis, bands) {
    const fromAnalysis = Array.isArray(analysis?.semiMonthlyAnchorDates)
      ? analysis.semiMonthlyAnchorDates
      : [];
    if (fromAnalysis.length) {
      return fromAnalysis.map(function (anchor) { return String(anchor || '').trim(); }).filter(Boolean);
    }
    const dates = new Set();
    (Array.isArray(bands) ? bands : []).forEach(function (band) {
      (band?.semiMonthlyPreview?.anchorDates || []).forEach(function (anchor) {
        const token = String(anchor || '').trim();
        if (token) dates.add(token);
      });
    });
    return [...dates].sort();
  }

  function hubStudentsAttendanceCountForBand(cells, monthKey, metricKey, bandKey) {
    const bucket = cells?.[monthKey]?.[bandKey];
    if (!bucket) return '—';
    return String(Number(bucket[metricKey]) || 0);
  }

  function hubStudentsRenderFinalStatementBandSummaryTable(bands) {
    const activeMetas = hubStudentsFinalStatementActiveBandMetas(bands);
    if (!activeMetas.length) {
      return '<p class="fs-empty-note">No morning, afternoon or evening enrollments in this selection.</p>';
    }
    const bodyRows = activeMetas.map(function (meta) {
      const band = hubStudentsFindFinalStatementBand(bands, meta.key);
      const enrollments = band ? String(band.enrollmentCount || 0) : '0';
      const start = hubStudentsFormatFinalStatementDisplayDate(band?.startDate);
      const end = hubStudentsFormatFinalStatementDisplayDate(band?.endDate);
      return [
        '<tr><th scope="row">', hubStudentsFinalStatementBandLabel(meta.key, meta.label), '</th>',
        '<td class="text-center fw-semibold">', escapeHtml(enrollments), '</td>',
        '<td class="text-nowrap">', escapeHtml(start), '</td>',
        '<td class="text-nowrap">', escapeHtml(end), '</td>',
        '</tr>'
      ].join('');
    }).join('');
    return [
      '<div class="fs-scroll" tabindex="0" role="region" aria-labelledby="fsOverviewTitle">',
      '<table class="fs-band-summary-table" aria-labelledby="fsOverviewTitle">',
      '<thead><tr>',
      '<th>Band</th>',
      '<th class="text-center">Enrollments</th>',
      '<th>Start date</th>',
      '<th>End date</th>',
      '</tr></thead>',
      '<tbody>', bodyRows, '</tbody>',
      '</table></div>'
    ].join('');
  }

  function hubStudentsRenderFinalStatementCombinedMarksTable(analysis) {
    const bands = Array.isArray(analysis?.bands) ? analysis.bands : [];
    const activeMetas = hubStudentsFinalStatementActiveBandMetas(bands);
    const anchorDates = hubStudentsCollectFinalStatementAnchorDates(analysis, bands);
    if (!anchorDates.length) {
      return '<p class="fs-empty-note">No semi-monthly mark dates in this selection. Check semi-monthly templates in School Settings.</p>';
    }
    if (!activeMetas.length) {
      return '<p class="fs-empty-note">No marks available for these time bands.</p>';
    }
    const headCols = activeMetas.map(function (meta) {
      return '<th scope="col" class="' + hubStudentsFinalStatementBandColClass(meta.key) + '">'
        + escapeHtml(meta.label) + '</th>';
    }).join('');
    const bodyRows = anchorDates.map(function (anchor) {
      const cells = activeMetas.map(function (meta) {
        const band = hubStudentsFindFinalStatementBand(bands, meta.key);
        const display = band?.semiMonthlyPreview
          ? hubStudentsAverageMarkDisplayForBandAnchor(band.semiMonthlyPreview, anchor)
          : '—';
        return '<td class="fs-band-mark-cell' + (display === '—' ? ' fs-no-mark' : '') + '">' + escapeHtml(display) + '</td>';
      }).join('');
      return '<tr><th scope="row" class="fs-date">' + escapeHtml(hubStudentsFormatFinalStatementDisplayDate(anchor)) + '</th>' + cells + '</tr>';
    }).join('');
    return [
      '<div class="fs-scroll" tabindex="0" role="region" aria-labelledby="fsMarksTitle">',
      '<table class="fs-band-marks-combined-table fs-semi-monthly-grid" aria-labelledby="fsMarksTitle">',
      '<thead><tr>',
      '<th scope="col" class="fs-date">Report date</th>',
      headCols,
      '</tr></thead>',
      '<tbody>', bodyRows, '</tbody>',
      '</table></div>',
      '<p class="fs-semi-monthly-note">Sessions are grouped by the nearest report date (the 15th or month end). Each mark is a weighted average across templates for that time band.</p>'
    ].join('');
  }

  function hubStudentsRenderFinalStatementAttendanceTable(analysis) {
    const preview = analysis?.attendancePreview;
    const months = Array.isArray(preview?.months) ? preview.months : [];
    const metrics = Array.isArray(preview?.metrics) ? preview.metrics : [];
    const cells = preview?.cells && typeof preview.cells === 'object' ? preview.cells : {};
    const activeBandMetas = HUB_FS_BAND_ORDER.filter(function (meta) {
      return (preview?.activeBands || []).includes(meta.key);
    });
    if (!months.length) {
      return '<p class="fs-empty-note">No attendance months in this date range.</p>';
    }
    if (!metrics.length || !activeBandMetas.length) {
      return '<p class="fs-empty-note">Attendance preview is not available for this selection.</p>';
    }

    const metricsByGroup = new Map();
    metrics.forEach(function (metric) {
      const group = String(metric?.group || 'other');
      if (!metricsByGroup.has(group)) metricsByGroup.set(group, []);
      metricsByGroup.get(group).push(metric);
    });

    const bandColCount = activeBandMetas.length;
    const groupHeadCells = ['<th rowspan="3" class="fs-att-month-col">Month</th>'];
    HUB_FS_ATTENDANCE_GROUP_ORDER.forEach(function (groupKey) {
      const groupMetrics = metricsByGroup.get(groupKey) || [];
      if (!groupMetrics.length) return;
      const label = HUB_FS_ATTENDANCE_GROUP_LABELS[groupKey] || groupKey;
      groupHeadCells.push(
        '<th colspan="' + (groupMetrics.length * bandColCount) + '" class="fs-att-group-head">' + escapeHtml(label) + '</th>'
      );
    });

    const metricHeadCells = [];
    HUB_FS_ATTENDANCE_GROUP_ORDER.forEach(function (groupKey) {
      const groupMetrics = metricsByGroup.get(groupKey) || [];
      groupMetrics.forEach(function (metric) {
        metricHeadCells.push(
          '<th colspan="' + bandColCount + '" class="fs-att-metric-head">'
          + escapeHtml(String(metric?.label || metric?.key || ''))
          + '</th>'
        );
      });
    });

    const bandHeadCells = [];
    metrics.forEach(function () {
      activeBandMetas.forEach(function (meta, index) {
        bandHeadCells.push(
          '<th scope="col" class="fs-att-band-head ' + (index === 0 ? 'fs-metric-start ' : '') + hubStudentsFinalStatementBandColClass(meta.key) + '">'
          + '<abbr title="' + meta.label + '">' + meta.short + '</abbr></th>'
        );
      });
    });

    const bodyRows = months.map(function (monthRow) {
      const monthKey = String(monthRow?.monthKey || '').trim();
      const monthLabel = String(monthRow?.monthLabel || monthKey).trim();
      const metricCells = metrics.map(function (metric) {
        const metricKey = String(metric?.key || '').trim();
        return activeBandMetas.map(function (meta, index) {
          const value = hubStudentsAttendanceCountForBand(cells, monthKey, metricKey, meta.key);
          return '<td class="fs-att-metric-cell' + (index === 0 ? ' fs-metric-start' : '') + (value === '0' ? ' fs-att-zero' : '') + '">'
            + escapeHtml(value) + '</td>';
        }).join('');
      }).join('');
      return '<tr><th scope="row" class="fs-att-month-col">' + escapeHtml(monthLabel) + '</th>' + metricCells + '</tr>';
    }).join('');

    return [
      '<div class="fs-scroll" tabindex="0" role="region" aria-labelledby="fsAttendanceTitle">',
      '<table class="fs-attendance-table" aria-labelledby="fsAttendanceTitle">',
      '<thead>',
      '<tr>', groupHeadCells.join(''), '</tr>',
      '<tr>', metricHeadCells.join(''), '</tr>',
      '<tr>', bandHeadCells.join(''), '</tr>',
      '</thead>',
      '<tbody>', bodyRows, '</tbody>',
      '</table></div>'
    ].join('');
  }

  function hubStudentsRenderFinalStatementAnalysis(analysis) {
    const summary = document.getElementById('hubStudentsFinalStatementAnalyzeSummary');
    const warnings = Array.isArray(analysis.warnings) ? analysis.warnings : [];
    const bands = Array.isArray(analysis.bands) ? analysis.bands : [];
    const period = hubStudentsFormatFinalStatementBandPeriod(analysis.dateSpan);
    summary.innerHTML = [
      '<div class="fs-program"><h3>', escapeHtml(analysis.programLabel || 'Program'), '</h3>',
      period === '—' ? '' : '<span>' + escapeHtml(period) + '</span>', '</div>',
      warnings.length
        ? '<ul class="fs-warnings" aria-label="Warnings">' + warnings.map(w => '<li>' + escapeHtml(w) + '</li>').join('') + '</ul>'
        : ''
    ].join('');
    document.getElementById('hubStudentsFinalStatementBandsPanel').innerHTML = hubStudentsRenderFinalStatementBandSummaryTable(bands);
    document.getElementById('hubStudentsFinalStatementMarks').innerHTML = hubStudentsRenderFinalStatementCombinedMarksTable(analysis);
    document.getElementById('hubStudentsFinalStatementAttendancePanel').hidden = !analysis.personId;
    document.getElementById('hubStudentsFinalStatementAttendance').innerHTML = analysis.personId
      ? hubStudentsRenderFinalStatementAttendanceTable(analysis) : '';

    const clb = analysis.clb || {};
    const clbBody = document.getElementById('hubStudentsFinalStatementClbBody');
    if (!clb.hasResult) {
      clbBody.innerHTML = '<p class="fs-empty-note">No CLB result entry found.</p>';
      return;
    }
    const resultDate = hubStudentsFormatFinalStatementDisplayDate(clb.resultRecordedAt || clb.recordedAt);
    const skills = ['Listening', 'Speaking', 'Reading', 'Writing'].map(function (skill) {
      return '<div><dt>' + skill + '</dt><dd>' + escapeHtml(clb[skill.toLowerCase()] ?? '—') + '</dd></div>';
    });
    clbBody.innerHTML = '<p class="fs-clb-date">Result date · ' + escapeHtml(resultDate) + '</p>'
      + '<dl class="fs-clb-skills">' + skills.join('') + '</dl>';
  }

  async function hubStudentsLoadFinalStatementEnrollments(studentId) {
    const response = await fetch(API_BASE + '/students/' + encodeURIComponent(studentId) + '/final-statement/enrollments', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { 'X-AJAX-Request': 'true', Accept: 'application/json' }
    });
    const payload = await response.json().catch(function () { return null; });
    if (!response.ok || payload?.status !== 'success') {
      throw new Error(payload?.message || 'Unable to load enrollments.');
    }
    hubStudentsFinalStatementState.enrollments = Array.isArray(payload.rows) ? payload.rows : [];
    hubStudentsFinalStatementState.selectedIds = new Set();
    hubStudentsFinalStatementState.analysis = null;
    hubStudentsRenderFinalStatementEnrollments();
  }

  async function hubStudentsAnalyzeFinalStatement() {
    const profile = hubStudentsRequireSelectedProfile();
    if (!profile || !hubStudentsValidateFinalStatementSelection()) return;
    const studentId = String(profile.id || '').trim();
    const ids = [...hubStudentsFinalStatementState.selectedIds];
    hubStudentsSetFinalStatementError('');
    const nextBtn = document.getElementById('hubStudentsFinalStatementNextBtn');
    if (nextBtn) nextBtn.disabled = true;
    hubStudentsShowBusy('Analyzing final statement selections…');
    try {
      const response = await fetch(API_BASE + '/students/' + encodeURIComponent(studentId) + '/final-statement/analyze', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'X-AJAX-Request': 'true',
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ enrollmentPeriodIds: ids })
      });
      const payload = await response.json().catch(function () { return null; });
      if (!response.ok || payload?.status !== 'success') {
        throw new Error(payload?.message || 'Analysis failed.');
      }
      hubStudentsFinalStatementState.analysis = payload.analysis || null;
      hubStudentsFinalStatementState.step = 'analyze';
      hubStudentsRenderFinalStatementAnalysis(hubStudentsFinalStatementState.analysis);
      hubStudentsSyncFinalStatementStepUi();
    } catch (error) {
      hubStudentsSetFinalStatementError(error.message || 'Analysis failed.');
    } finally {
      hubStudentsFinishWaitingModalAfterPaint();
      if (nextBtn) nextBtn.disabled = !hubStudentsValidateFinalStatementSelection();
    }
  }

  async function hubStudentsGenerateFinalStatementDocx() {
    const profile = hubStudentsRequireSelectedProfile();
    if (!profile || !hubStudentsFinalStatementState.analysis) return;
    const studentId = String(profile.id || '').trim();
    const ids = [...hubStudentsFinalStatementState.selectedIds];
    const genBtn = document.getElementById('hubStudentsFinalStatementGenerateBtn');
    if (genBtn) genBtn.disabled = true;
    hubStudentsShowBusy('Generating Final Statement DOCX…');
    try {
      const response = await fetch(API_BASE + '/students/' + encodeURIComponent(studentId) + '/final-statement/generate', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'X-AJAX-Request': 'true',
          Accept: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ enrollmentPeriodIds: ids })
      });
      if (!response.ok) {
        const payload = await response.json().catch(function () { return null; });
        throw new Error(payload?.message || 'Generate failed.');
      }
      const blob = await response.blob();
      const disposition = response.headers.get('Content-Disposition') || '';
      const fileNameMatch = disposition.match(/filename="([^"]+)"/i);
      const fileName = fileNameMatch?.[1] || 'final-statement.docx';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      const modalEl = document.getElementById('hubStudentsFinalStatementModal');
      if (modalEl && global.bootstrap?.Modal) {
        const inst = global.bootstrap.Modal.getInstance(modalEl);
        if (inst) inst.hide();
      }
    } catch (error) {
      hubStudentsSetFinalStatementError(error.message || 'Unable to generate DOCX.');
    } finally {
      hubStudentsFinishWaitingModalAfterPaint();
      if (genBtn) genBtn.disabled = !hubStudentsFinalStatementState.analysis;
    }
  }

  async function hubStudentsOpenFinalStatementModal() {
    const profile = hubStudentsRequireSelectedProfile();
    if (!profile) return;
    hubStudentsFinalStatementState.step = 'select';
    hubStudentsFinalStatementState.analysis = null;
    hubStudentsFinalStatementState.enrollments = [];
    hubStudentsFinalStatementState.selectedIds.clear();
    hubStudentsSetFinalStatementError('');
    const studentLabel = document.getElementById('hubStudentsFinalStatementStudentLabel');
    if (studentLabel) studentLabel.textContent = String(profile.name || profile.id).trim();
    hubStudentsSyncFinalStatementStepUi();
    const body = document.getElementById('hubStudentsFinalStatementEnrollmentsBody');
    if (body) {
      body.innerHTML = '<tr><td colspan="5" class="fs-empty-state"><span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Loading enrollments…</td></tr>';
    }
    const totalBadge = document.getElementById('hubStudentsFinalStatementEnrollmentTotal');
    if (totalBadge) totalBadge.textContent = '…';
    const modalEl = document.getElementById('hubStudentsFinalStatementModal');
    hubStudentsShowModal(modalEl);
    try {
      await hubStudentsLoadFinalStatementEnrollments(String(profile.id || '').trim());
    } catch (error) {
      if (body) body.innerHTML = '<tr><td colspan="5" class="fs-empty-state">Enrollments unavailable</td></tr>';
      if (totalBadge) totalBadge.textContent = '—';
      hubStudentsSetFinalStatementError(error.message || 'Unable to load enrollments.');
    }
  }

  function bindHubStudentsFinalStatementModal() {
    if (hubStudentsFinalStatementModalBound) return;
    hubStudentsFinalStatementModalBound = true;
    function hubStudentsToggleFinalStatementEnrollmentRow(id, checked) {
      const token = String(id || '').trim();
      if (!token) return;
      if (checked) hubStudentsFinalStatementState.selectedIds.add(token);
      else hubStudentsFinalStatementState.selectedIds.delete(token);
      const row = document.querySelector('#hubStudentsFinalStatementEnrollmentsBody tr[data-enrollment-id="' + token + '"]');
      const input = row?.querySelector('.hub-fs-enrollment-check');
      if (input) input.checked = checked === true;
      if (row) row.classList.toggle('is-selected', checked === true);
      hubStudentsSyncFinalStatementStepUi();
    }

    document.getElementById('hubStudentsFinalStatementEnrollmentsBody')?.addEventListener('change', function (event) {
      const input = event.target && event.target.closest('.hub-fs-enrollment-check');
      if (!input) return;
      const id = String(input.getAttribute('data-enrollment-id') || '').trim();
      if (!id) return;
      hubStudentsToggleFinalStatementEnrollmentRow(id, input.checked);
    });
    document.getElementById('hubStudentsFinalStatementEnrollmentsBody')?.addEventListener('click', function (event) {
      const target = event.target;
      if (!target || target.closest('.hub-fs-enrollment-check')) return;
      const row = target.closest('.hub-fs-enrollment-row');
      if (!row) return;
      const id = String(row.getAttribute('data-enrollment-id') || '').trim();
      if (!id) return;
      const input = row.querySelector('.hub-fs-enrollment-check');
      hubStudentsToggleFinalStatementEnrollmentRow(id, !(input && input.checked));
    });
    document.getElementById('hubStudentsFinalStatementSelectAll')?.addEventListener('change', function (event) {
      const checked = event.target && event.target.checked === true;
      hubStudentsFinalStatementState.enrollments.forEach(function (row) {
        const id = String(row.enrollmentPeriodId || row.id || '').trim();
        if (!id) return;
        if (checked) hubStudentsFinalStatementState.selectedIds.add(id);
        else hubStudentsFinalStatementState.selectedIds.delete(id);
      });
      hubStudentsRenderFinalStatementEnrollments();
    });
    document.getElementById('hubStudentsFinalStatementNextBtn')?.addEventListener('click', function () {
      void hubStudentsAnalyzeFinalStatement();
    });
    document.getElementById('hubStudentsFinalStatementBackBtn')?.addEventListener('click', function () {
      hubStudentsFinalStatementState.step = 'select';
      hubStudentsSetFinalStatementError('');
      hubStudentsSyncFinalStatementStepUi();
    });
    document.getElementById('hubStudentsFinalStatementGenerateBtn')?.addEventListener('click', function () {
      void hubStudentsGenerateFinalStatementDocx();
    });
  }

  function hubStudentsRequireSelectedProfile() {
    const profile = hubStudentsActiveProfile;
    if (profile && profile.id) return profile;
    void hubStudentsShowSimpleMsg('Select a student', 'info', 'Search for and select a student before opening this tool.');
    return null;
  }

  function hubStudentsFormatDateLocal(d) {
    if (!(d instanceof Date) || Number.isNaN(d.getTime())) return '';
    const shortcuts = global.SchoolDateRangeShortcuts;
    if (shortcuts && typeof shortcuts.formatDateLocal === 'function') {
      return shortcuts.formatDateLocal(d);
    }
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function hubStudentsPriorMonthsRange(monthCount) {
    const n = Number(monthCount);
    if (!Number.isFinite(n) || n < 1) return { startDate: '', endDate: '' };
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = new Date(today.getFullYear(), today.getMonth() - n, 1);
    const end = new Date(today.getFullYear(), today.getMonth(), 0);
    return {
      startDate: hubStudentsFormatDateLocal(start),
      endDate: hubStudentsFormatDateLocal(end)
    };
  }

  function hubStudentsDatesFromRangeToken(token) {
    const key = String(token || '').trim();
    if (key === 'last-2-months') return hubStudentsPriorMonthsRange(2);
    if (key === 'last-3-months') return hubStudentsPriorMonthsRange(3);
    if (key === 'last-6-months') return hubStudentsPriorMonthsRange(6);
    const shortcuts = global.SchoolDateRangeShortcuts;
    if (shortcuts && typeof shortcuts.datesFromRangeToken === 'function') {
      const resolved = shortcuts.datesFromRangeToken(key);
      return {
        startDate: String(resolved?.startDate || '').trim(),
        endDate: String(resolved?.endDate || '').trim()
      };
    }
    return { startDate: '', endDate: '' };
  }

  function hubStudentsBuildAttendanceReportUrl(studentRecordId, startDate, endDate) {
    const params = hubStudentsWithEmbedParams();
    params.set('studentIds', String(studentRecordId || '').trim());
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    return '/school/attendances/report?' + params.toString();
  }

  function hubStudentsBuildClassConductReportUrl(studentRecordId, startDate, endDate) {
    const params = hubStudentsWithEmbedParams();
    params.set('studentIds', String(studentRecordId || '').trim());
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    return '/school/class-conduct-report?' + params.toString();
  }

  function hubStudentsBuildGradesMatrixUrl() {
    return '/school/grades-matrix?' + hubStudentsWithEmbedParams().toString();
  }

  function hubStudentsBuildPersonReportsUrl(personId) {
    const params = hubStudentsWithEmbedParams();
    params.set('personId', String(personId || '').trim());
    return '/school/reports/person-reports?' + params.toString();
  }

  function hubStudentsBuildReportInstanceV2EmbedUrl(instanceId) {
    const id = String(instanceId || '').trim();
    if (!id) return '';
    const params = hubStudentsWithEmbedParams();
    const qs = params.toString();
    const base = '/school/reports/instances/edit-v2/' + encodeURIComponent(id);
    return qs ? base + '?' + qs : base;
  }

  function hubStudentsReportStatusBadgeClass(status) {
    const token = String(status || '').trim().toLowerCase();
    if (token === 'submitted') return 'bg-success';
    if (token === 'locked') return 'bg-dark';
    return 'bg-warning text-dark';
  }

  function hubStudentsSortReportInstanceRows(rows) {
    return (Array.isArray(rows) ? rows : []).slice().sort(function (left, right) {
      const leftDate = String(left?.sessionDate || '').trim();
      const rightDate = String(right?.sessionDate || '').trim();
      if (leftDate !== rightDate) return rightDate.localeCompare(leftDate);
      const leftTitle = String(left?.templateTitle || left?.templateId || '').trim().toLowerCase();
      const rightTitle = String(right?.templateTitle || right?.templateId || '').trim().toLowerCase();
      return leftTitle.localeCompare(rightTitle);
    });
  }

  function hubStudentsRenderReportInstancesList(rows) {
    const sorted = hubStudentsSortReportInstanceRows(rows);
    if (!sorted.length) {
      return '<p class="text-center text-muted py-4 mb-0">No report instances found for this student.</p>';
    }
    const body = sorted.map(function (row) {
      const status = String(row?.status || '').trim().toLowerCase();
      const badgeClass = hubStudentsReportStatusBadgeClass(status);
      const instanceId = String(row?.id || '').trim();
      const embedUrl = instanceId ? hubStudentsBuildReportInstanceV2EmbedUrl(instanceId) : '';
      const reportTitle = 'Report — ' + String(row?.templateTitle || row?.templateId || 'Review').trim();
      const openBtn = embedUrl
        ? '<button type="button" class="btn btn-primary btn-sm" data-hub-students-embed-open="1"'
          + ' data-hub-students-embed-url="' + escapeHtml(embedUrl) + '"'
          + ' data-hub-students-embed-title="' + escapeHtml(reportTitle) + '">'
          + '<i class="bi bi-box-arrow-up-right me-1"></i>Review</button>'
        : '<span class="text-muted small">—</span>';
      const classTitle = escapeHtml(row?.classTitle || row?.classId || '-');
      const templateTitle = escapeHtml(row?.templateTitle || row?.templateId || '-');
      const templateVersion = Number(row?.templateVersion || 1) || 1;
      const instanceTitle = instanceId ? ' title="' + escapeHtml(instanceId) + '"' : '';
      return [
        '<tr>',
        '<td class="ps-3 hub-students-reports-template"' + instanceTitle + '>',
        '<span class="fw-semibold text-dark">' + templateTitle + '</span>',
        ' <span class="text-muted small">v' + templateVersion + '</span>',
        '</td>',
        '<td class="hub-students-reports-class"><span class="fw-semibold">' + classTitle + '</span></td>',
        '<td>' + escapeHtml(row?.sessionDate || '-') + '</td>',
        '<td class="hub-students-reports-teacher">' + escapeHtml(row?.teacherName || '-') + '</td>',
        '<td><span class="badge ' + badgeClass + '">' + escapeHtml(status || '-') + '</span></td>',
        '<td class="text-end pe-3 hub-students-reports-col-action">' + openBtn + '</td>',
        '</tr>'
      ].join('');
    }).join('');
    return [
      '<div class="table-responsive">',
      '<table class="table table-sm table-hover align-middle mb-0 hub-students-reports-table">',
      '<thead class="table-light"><tr>',
      '<th class="ps-3">Template</th><th>Class</th><th>Session date</th><th>Teacher</th><th>Status</th>',
      '<th class="pe-3 text-end">Actions</th>',
      '</tr></thead><tbody>',
      body,
      '</tbody></table></div>'
    ].join('');
  }

  async function hubStudentsFetchReportInstances(studentId) {
    const sid = String(studentId || '').trim();
    if (!sid) throw new Error('Student id is required.');
    const response = await fetch('/school/student-management/api/students/' + encodeURIComponent(sid) + '/report-instances', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    const payload = await response.json().catch(function () { return null; });
    if (!response.ok || !payload || payload.status !== 'success') {
      throw new Error(String(payload?.message || 'Unable to load report instances.'));
    }
    return payload;
  }

  function hubStudentsSetReportsModalState(patch) {
    const loading = document.getElementById('hubStudentsReportsLoading');
    const errorEl = document.getElementById('hubStudentsReportsError');
    const accessEl = document.getElementById('hubStudentsReportsAccessNote');
    const listEl = document.getElementById('hubStudentsReportsList');
    const fullLink = document.getElementById('hubStudentsReportsFullListLink');
    if (loading) loading.classList.toggle('d-none', patch?.loading !== true);
    if (errorEl) {
      const message = String(patch?.error || '').trim();
      errorEl.textContent = message;
      errorEl.classList.toggle('d-none', !message);
    }
    if (accessEl) {
      const note = String(patch?.accessNote || '').trim();
      accessEl.textContent = note;
      accessEl.classList.toggle('d-none', !note);
    }
    if (listEl) {
      if (patch?.listHtml !== undefined) listEl.innerHTML = patch.listHtml;
      listEl.classList.toggle('d-none', patch?.showList !== true);
    }
    if (fullLink) {
      const href = String(patch?.fullListUrl || '').trim();
      if (href) {
        fullLink.href = href;
        fullLink.classList.remove('d-none');
      } else {
        fullLink.href = '#';
        fullLink.classList.add('d-none');
      }
    }
  }

  async function hubStudentsOpenReportsModal() {
    const profile = hubStudentsRequireSelectedProfile();
    if (!profile) return;
    const personId = String(profile.personId || '').trim();
    if (!personId) {
      void hubStudentsShowSimpleMsg('Unavailable', 'warning', 'This student does not have a linked person profile.');
      return;
    }
    const modalEl = document.getElementById('hubStudentsReportsModal');
    const titleEl = document.getElementById('hubStudentsReportsModalLabel');
    if (!modalEl) return;
    const studentLabel = String(profile.name || profile.id || '').trim() || 'Student';
    if (titleEl) titleEl.textContent = 'Report instances — ' + studentLabel;
    hubStudentsSetReportsModalState({
      loading: true,
      error: '',
      accessNote: '',
      showList: false,
      listHtml: '',
      fullListUrl: hubStudentsBuildPersonReportsUrl(personId)
    });
    hubStudentsShowModal(modalEl);
    try {
      const payload = await hubStudentsFetchReportInstances(profile.id);
      const fullListUrl = String(payload?.fullListUrl || hubStudentsBuildPersonReportsUrl(personId)).trim();
      hubStudentsSetReportsModalState({
        loading: false,
        error: '',
        accessNote: String(payload?.accessNote || '').trim(),
        showList: true,
        listHtml: hubStudentsRenderReportInstancesList(payload?.rows),
        fullListUrl
      });
    } catch (error) {
      hubStudentsSetReportsModalState({
        loading: false,
        error: error?.message || 'Unable to load report instances.',
        accessNote: '',
        showList: false,
        listHtml: '',
        fullListUrl: hubStudentsBuildPersonReportsUrl(personId)
      });
    }
  }

  function hubStudentsBuildSessionCasesUrl(personId, startDate, endDate) {
    const params = hubStudentsWithEmbedParams();
    const pid = String(personId || '').trim();
    if (pid) params.set('studentPersonId', pid);
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    return '/school/session-student-cases?' + params.toString();
  }

  function hubStudentsSetEmbedLoading(visible) {
    const loading = document.getElementById('hubStudentsEmbedLoading');
    if (!loading) return;
    loading.classList.toggle('is-hidden', !visible);
  }

  function hubStudentsHandleEmbedOpenClick(event) {
    const btn = event.target && event.target.closest('[data-hub-students-embed-open]');
    if (!btn) return false;
    event.preventDefault();
    const url = String(btn.getAttribute('data-hub-students-embed-url') || '').trim();
    const title = String(btn.getAttribute('data-hub-students-embed-title') || 'Open').trim();
    if (!url) return true;
    hubStudentsOpenEmbedModal(title, url);
    return true;
  }

  function hubStudentsOpenEmbedModal(title, url) {
    const modalEl = document.getElementById('hubStudentsEmbedModal');
    const frame = document.getElementById('hubStudentsEmbedFrame');
    const titleEl = document.getElementById('hubStudentsEmbedModalLabel');
    const embedUrl = hubStudentsNormalizeEmbedUrl(url);
    if (!modalEl || !frame || !embedUrl) return;
    if (titleEl) titleEl.textContent = String(title || 'School tool').trim() || 'School tool';
    hubStudentsSetEmbedLoading(true);
    frame.onload = function () {
      hubStudentsSetEmbedLoading(false);
    };
    frame.src = embedUrl;
    hubStudentsShowModal(modalEl);
  }

  function hubStudentsApplyDateRangeToken(token) {
    const dates = hubStudentsDatesFromRangeToken(token);
    const startEl = document.getElementById('hubStudentsDateRangeStart');
    const endEl = document.getElementById('hubStudentsDateRangeEnd');
    if (startEl) startEl.value = String(dates.startDate || '').trim();
    if (endEl) endEl.value = String(dates.endDate || '').trim();
    const shortcuts = document.getElementById('hubStudentsDateRangeShortcuts');
    if (shortcuts) {
      shortcuts.querySelectorAll('[data-hub-students-range-token]').forEach(function (btn) {
        const isActive = String(btn.getAttribute('data-hub-students-range-token') || '') === String(token || '');
        btn.classList.toggle('active', isActive);
        btn.classList.toggle('btn-secondary', isActive);
        btn.classList.toggle('btn-outline-secondary', !isActive);
      });
    }
  }

  function hubStudentsOpenDateRangePicker(toolKey, modalTitle) {
    hubStudentsPendingDateRangeTool = String(toolKey || '').trim();
    const modalEl = document.getElementById('hubStudentsDateRangeModal');
    const labelEl = document.getElementById('hubStudentsDateRangeModalLabel');
    const errorEl = document.getElementById('hubStudentsDateRangeError');
    if (labelEl) labelEl.textContent = modalTitle || 'Choose date range';
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.classList.add('d-none');
    }
    hubStudentsApplyDateRangeToken('m0-full');
    hubStudentsShowModal(modalEl);
  }

  function hubStudentsReadDateRangeFields() {
    const startEl = document.getElementById('hubStudentsDateRangeStart');
    const endEl = document.getElementById('hubStudentsDateRangeEnd');
    return {
      startDate: String(startEl?.value || '').trim(),
      endDate: String(endEl?.value || '').trim()
    };
  }

  function hubStudentsConfirmDateRangeOpen() {
    const profile = hubStudentsRequireSelectedProfile();
    if (!profile) return;
    const range = hubStudentsReadDateRangeFields();
    const errorEl = document.getElementById('hubStudentsDateRangeError');
    if (!range.startDate || !range.endDate) {
      if (errorEl) {
        errorEl.textContent = 'Choose both a start date and an end date.';
        errorEl.classList.remove('d-none');
      }
      return;
    }
    if (range.startDate > range.endDate) {
      if (errorEl) {
        errorEl.textContent = 'The start date must be on or before the end date.';
        errorEl.classList.remove('d-none');
      }
      return;
    }
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.classList.add('d-none');
    }
    const studentId = String(profile.id || '').trim();
    let url = '';
    let title = '';
    if (hubStudentsPendingDateRangeTool === 'attendance-report') {
      url = hubStudentsBuildAttendanceReportUrl(studentId, range.startDate, range.endDate);
      title = 'Student attendance report';
    } else if (hubStudentsPendingDateRangeTool === 'class-conduct-report') {
      url = hubStudentsBuildClassConductReportUrl(studentId, range.startDate, range.endDate);
      title = 'Class conduct report';
    } else {
      void hubStudentsShowSimpleMsg('Unavailable', 'warning', 'This tool is not configured.');
      return;
    }
    const dateModal = document.getElementById('hubStudentsDateRangeModal');
    if (dateModal && global.bootstrap?.Modal) {
      const inst = global.bootstrap.Modal.getInstance(dateModal);
      if (inst) inst.hide();
    }
    hubStudentsOpenEmbedModal(title, url);
  }

  function hubStudentsHandleQuickOpen(toolKey) {
    const key = String(toolKey || '').trim();
    const profile = hubStudentsRequireSelectedProfile();
    if (!profile) return;
    if (key === 'attendance-report') {
      hubStudentsOpenDateRangePicker('attendance-report', 'Attendance — date range');
      return;
    }
    if (key === 'class-conduct-report') {
      hubStudentsOpenDateRangePicker('class-conduct-report', 'Class conduct — date range');
      return;
    }
    if (key === 'grades-matrix') {
      hubStudentsOpenEmbedModal('Grades matrix', hubStudentsBuildGradesMatrixUrl());
      return;
    }
    if (key === 'person-reports') {
      void hubStudentsOpenReportsModal();
      return;
    }
    if (key === 'session-cases') {
      const personId = String(profile.personId || '').trim();
      const month = hubStudentsDatesFromRangeToken('m0-full');
      hubStudentsOpenEmbedModal(
        'Student cases',
        hubStudentsBuildSessionCasesUrl(personId, month.startDate, month.endDate)
      );
      return;
    }
    if (key === 'referral-links') {
      const label = String(profile.name || profile.id).trim();
      if (global.StudentReferralLinksManager) {
        global.StudentReferralLinksManager.open({
          studentId: profile.id,
          studentLabel: label,
          onSaved: function () {
            return hubStudentsRefreshProfileSections(profile.id, [HUB_STUDENTS_PROFILE_SECTIONS.referrals]);
          }
        });
      }
      return;
    }
    if (key === 'timeline') {
      const timelineProfile = hubStudentsRequireSelectedProfile();
      if (!timelineProfile) return;
      if (global.StudentFileTimeline) {
        global.StudentFileTimeline.configure({ apiBase: '/school/student-timeline/api' });
        global.StudentFileTimeline.openForStudent({
          studentId: timelineProfile.id,
          studentName: timelineProfile.name,
          restoreLastPrefs: false
        });
      }
      return;
    }
    if (key === 'wcb-summary-attendance') {
      hubStudentsOpenWcbSummaryModal();
      return;
    }
    if (key === 'final-statement') {
      void hubStudentsOpenFinalStatementModal();
      return;
    }
  }

  let hubStudentsEmbedModalBound = false;
  let hubStudentsEmbedOpenDocBound = false;

  function bindHubStudentsEmbedModals() {
    if (hubStudentsEmbedModalBound) return;
    hubStudentsEmbedModalBound = true;
    if (!hubStudentsEmbedOpenDocBound) {
      hubStudentsEmbedOpenDocBound = true;
      document.addEventListener('click', function (event) {
        hubStudentsHandleEmbedOpenClick(event);
      });
    }
    const embedModal = document.getElementById('hubStudentsEmbedModal');
    if (embedModal) {
      embedModal.addEventListener('shown.bs.modal', function () {
        document.body.classList.add('hub-students-embed-dim');
      });
      embedModal.addEventListener('hidden.bs.modal', function () {
        document.body.classList.remove('hub-students-embed-dim');
        const frame = document.getElementById('hubStudentsEmbedFrame');
        if (frame) {
          frame.onload = null;
          frame.src = 'about:blank';
        }
        hubStudentsSetEmbedLoading(false);
      });
    }
    const shortcuts = document.getElementById('hubStudentsDateRangeShortcuts');
    if (shortcuts) {
      shortcuts.addEventListener('click', function (event) {
        const btn = event.target && event.target.closest('[data-hub-students-range-token]');
        if (!btn) return;
        hubStudentsApplyDateRangeToken(btn.getAttribute('data-hub-students-range-token') || '');
      });
    }
    const confirmBtn = document.getElementById('hubStudentsDateRangeConfirm');
    if (confirmBtn) {
      confirmBtn.addEventListener('click', function () {
        hubStudentsConfirmDateRangeOpen();
      });
    }
  }

  function bindHubStudentsQuickActions() {
    bindHubStudentsEmbedModals();
    hubStudentsGetQuickActionButtons().forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (btn.disabled) return;
        hubStudentsHandleQuickOpen(btn.getAttribute('data-hub-students-open') || '');
      });
    });
    hubStudentsUpdateQuickActionsState(Boolean(hubStudentsActiveProfile && hubStudentsActiveProfile.id));
  }

  function hubStudentsFormatClaimLine(claim) {
    const label = String(claim?.label || '').trim();
    const number = String(claim?.number || '').trim();
    if (label && number) return label + ' ' + number;
    return number || label || '—';
  }

  function hubStudentsResolvePrimaryClaim(profile) {
    if (!profile || typeof profile !== 'object') return null;
    const rows = Array.isArray(profile.claimNumbers) ? profile.claimNumbers : [];
    let claim = rows.find(function (row) {
      return row && row.isPrimary === true;
    }) || null;
    if (!claim && rows.length === 1) {
      claim = rows[0];
    }
    if (claim) {
      const number = String(claim.number || '').trim();
      const label = String(claim.label || '').trim();
      if (number || label) return claim;
    }
    const fallbackNumber = String(profile.primaryClaimNumber || '').trim();
    if (fallbackNumber) {
      return { number: fallbackNumber, label: '' };
    }
    return null;
  }

  function hubStudentsHeroPrimaryClaimHtml(profile) {
    const claim = hubStudentsResolvePrimaryClaim(profile);
    if (!claim) return '';
    const line = hubStudentsFormatClaimLine(claim);
    if (!line || line === '—') return '';
    return '<div class="hub-students-hero-claim-line" title="Primary claim number">' + escapeHtml(line) + '</div>';
  }

  function hubStudentsCardHeaderHtml(iconClass, title, cardKey) {
    const actions = hubStudentsCanEditClb()
      ? [
        '<div class="hub-students-card-actions d-flex flex-wrap gap-1" data-hub-students-stop-toggle="1">',
        '<button type="button" class="btn btn-sm btn-outline-secondary" data-hub-students-manage="' + escapeHtml(cardKey) + '">',
        '<i class="bi bi-pencil-square me-1"></i>Manage</button>',
        '<button type="button" class="btn btn-sm btn-outline-primary" data-hub-students-add="' + escapeHtml(cardKey) + '">',
        '<i class="bi bi-plus-lg me-1"></i>Add</button>',
        '</div>'
      ].join('')
      : '';
    return hubStudentsCollapsibleCardHeader(cardKey, iconClass, title, actions);
  }

  function renderHubStudentsClaimsListHtml(claimNumbers) {
    const rows = Array.isArray(claimNumbers) ? claimNumbers : [];
    if (!rows.length) {
      return '<div class="text-muted small">No claim numbers on file.</div>';
    }
    return [
      '<div class="hub-students-claims-strip">',
      rows.map(function (claim) {
        const label = String(claim?.label || 'Claim').trim();
        const number = String(claim?.number || '').trim();
        const notes = String(claim?.notes || '').trim();
        const primary = claim?.isPrimary === true
          ? '<span class="hub-students-claim-chip-primary">Primary</span>'
          : '';
        const claimId = String(claim?.id || '').trim();
        const chipAttrs = claimId
          ? ' class="hub-students-claim-chip hub-students-claim-chip--clickable" data-hub-students-claim-id="' + escapeHtml(claimId) + '" role="button" tabindex="0"'
          : ' class="hub-students-claim-chip"';
        return [
          '<div' + chipAttrs + '>',
          '<div class="hub-students-claim-chip-label">' + escapeHtml(label || 'Claim') + '</div>',
          '<div class="hub-students-claim-chip-number">' + escapeHtml(number || '—') + '</div>',
          notes ? '<div class="hub-students-claim-chip-notes">' + escapeHtml(notes) + '</div>' : '',
          primary,
          '</div>'
        ].join('');
      }).join(''),
      '</div>'
    ].join('');
  }

  function renderHubStudentsClbListHtml(clbLevelHistory) {
    const entries = Array.isArray(clbLevelHistory) ? clbLevelHistory : [];
    if (!entries.length) {
      return '<div class="text-muted small">No CLB level history on file.</div>';
    }
    return [
      '<div class="hub-students-clb-stack">',
      entries.map(function (entry) {
        const recordedAt = formatHubDateKey(entry?.recordedAt || '', { year: 'numeric', month: 'short', day: 'numeric' })
          || hubStudentsFormatField(entry?.recordedAt);
        const evalLabel = hubStudentsFormatClbEvaluationType(entry?.evaluationType);
        const headParts = [recordedAt, evalLabel].filter(Boolean);
        const entryId = String(entry?.id || '').trim();
        const entryAttrs = entryId
          ? ' class="hub-students-clb-entry hub-students-clb-entry--clickable" data-hub-students-clb-entry-id="' + escapeHtml(entryId) + '" role="button" tabindex="0"'
          : ' class="hub-students-clb-entry"';
        return [
          '<div' + entryAttrs + '>',
          '<div class="hub-students-clb-entry-head">' + escapeHtml(headParts.join(' · ') || 'CLB entry') + '</div>',
          hubStudentsRenderClbSkillGrid(entry),
          '</div>'
        ].join('');
      }).join(''),
      '</div>'
    ].join('');
  }

  function hubStudentsReferralMetaLine(label, valueHtml, muted) {
    if (!valueHtml) return '';
    const cls = muted ? ' hub-students-referral-chip-line--muted' : '';
    return [
      '<div class="hub-students-referral-chip-line' + cls + '">',
      label ? '<span class="hub-students-referral-chip-line-key">' + escapeHtml(label) + '</span>' : '',
      '<span class="hub-students-referral-chip-line-val">' + valueHtml + '</span>',
      '</div>'
    ].join('');
  }

  function hubStudentsReferralEmailHtml(email) {
    const value = String(email || '').trim();
    if (!value) return '';
    return '<a href="mailto:' + escapeHtml(value) + '">' + escapeHtml(value) + '</a>';
  }

  function renderHubStudentsReferralsListHtml(referralLinks) {
    const rows = Array.isArray(referralLinks) ? referralLinks : [];
    if (!rows.length) {
      return '<div class="text-muted small">No referral links on file.</div>';
    }
    return [
      '<div class="hub-students-claims-strip">',
      rows.map(function (link) {
        const referralLabel = String(link?.referralLabel || link?.referralId || 'Referral').trim();
        const orgLabel = String(link?.organizationLabel || link?.organizationId || '').trim() || '—';
        const programLabel = String(link?.programLabel || link?.programId || '').trim();
        const email = String(link?.referralEmail || '').trim();
        const phone = String(link?.referralPhone || '').trim();
        const linkDateRaw = String(link?.linkDate || '').trim();
        const linkDate = linkDateRaw ? formatHubDateKey(linkDateRaw) : '';
        const comment = String(link?.comment || '').trim();
        const linkId = String(link?.id || '').trim();
        const metaLines = [
          hubStudentsReferralMetaLine('Org', escapeHtml(orgLabel), true),
          programLabel ? hubStudentsReferralMetaLine('Program', escapeHtml(programLabel), true) : '',
          linkDate ? hubStudentsReferralMetaLine('Date', escapeHtml(linkDate), true) : '',
          email ? hubStudentsReferralMetaLine('Email', hubStudentsReferralEmailHtml(email), false) : '',
          phone ? hubStudentsReferralMetaLine('Phone', escapeHtml(phone), false) : '',
          comment ? hubStudentsReferralMetaLine('', escapeHtml(comment), true) : ''
        ].filter(Boolean).join('');
        const chipAttrs = linkId
          ? ' class="hub-students-claim-chip hub-students-referral-chip--clickable" data-hub-students-referral-link-id="' + escapeHtml(linkId) + '" role="button" tabindex="0"'
          : ' class="hub-students-claim-chip"';
        return [
          '<div' + chipAttrs + '>',
          '<div class="hub-students-claim-chip-label">' + escapeHtml(referralLabel) + '</div>',
          metaLines ? '<div class="hub-students-referral-chip-meta">' + metaLines + '</div>' : '',
          '</div>'
        ].join('');
      }).join(''),
      '</div>'
    ].join('');
  }

  function renderHubStudentsReferralsCard(profile) {
    const card = document.querySelector('[data-hub-students-card="referrals"]');
    if (!card) return;
    if (!profile || !profile.id) {
      card.outerHTML = hubStudentsCollapsibleCardWrap(
        'referrals',
        hubStudentsCardHeaderHtml('bi-people', 'Referrals', 'referrals'),
        '<div class="hub-students-card-empty">Select a student to view referrals.</div>'
      );
      return;
    }
    const linkCount = Array.isArray(profile.referralLinks) ? profile.referralLinks.length : 0;
    const title = 'Referrals' + (linkCount ? ' (' + linkCount + ')' : '');
    card.outerHTML = hubStudentsCollapsibleCardWrap(
      'referrals',
      hubStudentsCardHeaderHtml('bi-people', title, 'referrals'),
      '<div class="hub-students-card-body">' + renderHubStudentsReferralsListHtml(profile.referralLinks) + '</div>'
    );
    requestAnimationFrame(function () {
      hubStudentsSyncCardHeights();
    });
  }

  function renderHubStudentsClaimsCard(profile) {
    const card = document.querySelector('[data-hub-students-card="claims"]');
    if (!card) return;
    if (!profile || !profile.id) {
      card.outerHTML = hubStudentsCollapsibleCardWrap(
        'claims',
        hubStudentsCardHeaderHtml('bi-card-checklist', 'Claim numbers', 'claims'),
        '<div class="hub-students-card-empty">Select a student to view claim numbers.</div>'
      );
      return;
    }
    const claimCount = Array.isArray(profile.claimNumbers) ? profile.claimNumbers.length : 0;
    const title = 'Claim numbers' + (claimCount ? ' (' + claimCount + ')' : '');
    card.outerHTML = hubStudentsCollapsibleCardWrap(
      'claims',
      hubStudentsCardHeaderHtml('bi-card-checklist', title, 'claims'),
      '<div class="hub-students-card-body">' + renderHubStudentsClaimsListHtml(profile.claimNumbers) + '</div>'
    );
    requestAnimationFrame(function () {
      hubStudentsSyncCardHeights();
    });
  }

  function renderHubStudentsClbCard(profile) {
    const card = document.querySelector('[data-hub-students-card="clb"]');
    if (!card) return;
    if (!profile || !profile.id) {
      card.outerHTML = hubStudentsCollapsibleCardWrap(
        'clb',
        hubStudentsCardHeaderHtml('bi-bar-chart-steps', 'CLB entries', 'clb'),
        '<div class="hub-students-card-empty">Select a student to view CLB entries.</div>'
      );
      return;
    }
    const entryCount = Array.isArray(profile.clbLevelHistory) ? profile.clbLevelHistory.length : 0;
    const title = 'CLB entries' + (entryCount ? ' (' + entryCount + ')' : '');
    card.outerHTML = hubStudentsCollapsibleCardWrap(
      'clb',
      hubStudentsCardHeaderHtml('bi-bar-chart-steps', title, 'clb'),
      '<div class="hub-students-card-body">' + renderHubStudentsClbListHtml(profile.clbLevelHistory) + '</div>'
    );
  }

  function renderHubStudentsPersonalCard(profile) {
    const card = document.querySelector('[data-hub-students-card="personal"]');
    if (!card) return;
    if (!profile || !profile.id) {
      card.outerHTML = hubStudentsCollapsibleCardWrap(
        'personal',
        hubStudentsCollapsibleCardHeader('personal', 'bi-person-vcard', 'Personal information', ''),
        '<div class="hub-students-card-empty" style="color:#000;">Select a student to view personal information.</div>'
      );
      return;
    }
    const nameHtml = hubStudentsNameLinkHtml(profile);
    const primaryClaimHtml = hubStudentsHeroPrimaryClaimHtml(profile);
    const customId = String(profile.customStudentId == null ? '' : profile.customStudentId).trim();
    const studentNumber = String(profile.studentNumber == null ? '' : profile.studentNumber).trim();
    const metaIds = [
      customId ? '<div class="hub-students-hero-id-meta">' + escapeHtml(customId) + '</div>' : '',
      studentNumber && studentNumber !== customId ? '<div class="hub-students-hero-id-meta">' + escapeHtml(studentNumber) + '</div>' : ''
    ].join('');
    const personalBody = [
      '<div class="hub-students-card-body">',
      '<div class="hub-students-hero">',
      '<div class="hub-students-hero-main">',
      '<div class="hub-students-hero-name-row">',
      '<h3 class="hub-students-hero-name">' + nameHtml + '</h3>',
      primaryClaimHtml,
      '</div>',
      '<div class="hub-students-hero-id-under">' + escapeHtml(profile.id) + '</div>',
      metaIds,
      '</div>',
      '</div>',
      '<div class="hub-students-fields">',
      hubStudentsScalarField('Date of birth', profile.dateOfBirth, '', ''),
      hubStudentsScalarField('Gender', profile.gender, '', 'gender'),
      hubStudentsScalarField('Fee category', profile.feeCategory, '', ''),
      hubStudentsFieldBlock('Emails', profile.emails, profile.email, '', 'inline', 'emails'),
      hubStudentsFieldBlock('Phones', profile.phones, profile.phone, '', 'inline', 'phones'),
      hubStudentsFieldBlock('Addresses', profile.addresses, profile.addressOneLine, 'hub-students-field--full', 'inline', 'addresses'),
      '</div>',
      '</div>'
    ].join('');
    card.outerHTML = hubStudentsCollapsibleCardWrap(
      'personal',
      hubStudentsCollapsibleCardHeader('personal', 'bi-person-vcard', 'Personal information', ''),
      personalBody
    );
    requestAnimationFrame(function () {
      hubStudentsSyncCardHeights();
    });
  }

  function setHubStudentsPersonalCardLoading() {
    const card = document.querySelector('[data-hub-students-card="personal"]');
    if (!card) return;
    card.outerHTML = hubStudentsCollapsibleCardWrap(
      'personal',
      hubStudentsCollapsibleCardHeader('personal', 'bi-person-vcard', 'Personal information', ''),
      [
        '<div class="hub-students-card-empty text-muted small d-flex align-items-center justify-content-center gap-2">',
        '<span class="spinner-border spinner-border-sm text-primary" role="status" aria-hidden="true"></span>',
        '<span>Loading student…</span>',
        '</div>'
      ].join('')
    );
  }

  function setHubStudentsPersonalCardError(message) {
    const card = document.querySelector('[data-hub-students-card="personal"]');
    if (!card) return;
    card.outerHTML = hubStudentsCollapsibleCardWrap(
      'personal',
      hubStudentsCollapsibleCardHeader('personal', 'bi-person-vcard', 'Personal information', ''),
      '<div class="hub-students-card-empty text-danger">' + escapeHtml(message || 'Unable to load profile.') + '</div>'
    );
  }

  const HUB_STUDENTS_PROFILE_SECTIONS = Object.freeze({
    personal: 'personal',
    claims: 'claims',
    clb: 'clb',
    referrals: 'referrals',
    programRegs: 'programRegs',
    enrollments: 'enrollments',
    onHolds: 'onHolds'
  });

  function hubStudentsNormalizeProfileSections(sections) {
    if (sections == null) {
      return Object.keys(HUB_STUDENTS_PROFILE_SECTIONS);
    }
    const list = Array.isArray(sections) ? sections : [sections];
    return list.map(function (key) { return String(key || '').trim(); }).filter(Boolean);
  }

  function applyHubStudentProfile(profile, sections) {
    const keys = hubStudentsNormalizeProfileSections(sections);
    const set = new Set(keys);
    const active = profile && profile.id ? profile : null;
    hubStudentsActiveProfile = active;
    if (set.has(HUB_STUDENTS_PROFILE_SECTIONS.personal)) renderHubStudentsPersonalCard(active);
    if (set.has(HUB_STUDENTS_PROFILE_SECTIONS.claims)) renderHubStudentsClaimsCard(active);
    if (set.has(HUB_STUDENTS_PROFILE_SECTIONS.clb)) renderHubStudentsClbCard(active);
    if (set.has(HUB_STUDENTS_PROFILE_SECTIONS.referrals)) renderHubStudentsReferralsCard(active);
    if (set.has(HUB_STUDENTS_PROFILE_SECTIONS.programRegs)) renderHubStudentsProgramRegsCard(active);
    if (set.has(HUB_STUDENTS_PROFILE_SECTIONS.enrollments)) renderHubStudentsEnrollmentsCard(active);
    if (set.has(HUB_STUDENTS_PROFILE_SECTIONS.onHolds)) renderHubStudentsOnHoldsCard(active);
    const hasStudent = Boolean(active && active.id);
    hubStudentsUpdateQuickActionsState(hasStudent);
    hubStudentsUpdateAddProgramButtonState(hasStudent);
    requestAnimationFrame(function () {
      hubStudentsMeasurePairedSideCardHeights();
    });
  }

  function hubStudentsRefreshProfileSections(studentId, sections) {
    return loadHubStudentProfile(studentId, { mode: 'refresh', sections: sections });
  }

  let hubStudentsBusyToken = null;
  let hubStudentsBusyDepth = 0;

  function hubStudentsShowBusy(note) {
    hubStudentsBusyDepth += 1;
    if (typeof global.showLoading !== 'function') return;
    if (!hubStudentsBusyToken) {
      hubStudentsBusyToken = global.showLoading({
        title: 'Please wait',
        note: String(note || 'Processing…'),
        operation: 'Student File Management'
      });
    } else if (typeof global.updateLoading === 'function') {
      global.updateLoading({
        note: String(note || 'Processing…'),
        operation: 'Student File Management'
      });
    }
  }

  function hubStudentsHideBusy() {
    hubStudentsBusyDepth = Math.max(0, hubStudentsBusyDepth - 1);
    if (hubStudentsBusyDepth > 0) return;
    if (hubStudentsBusyToken && typeof global.hideLoading === 'function') {
      global.hideLoading(hubStudentsBusyToken);
    }
    hubStudentsBusyToken = null;
  }

  async function loadHubStudentProfile(studentId, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const mode = String(opts.mode || 'initial').trim() === 'refresh' ? 'refresh' : 'initial';
    const showWaitingModal = opts.showWaitingModal === true;
    const sectionKeys = hubStudentsNormalizeProfileSections(opts.sections);
    const id = String(studentId || '').trim();
    hubStudentsSelectedId = id;
    const hidden = document.getElementById('hubStudentsSelectedId');
    if (hidden) hidden.value = id;
    if (!id) {
      if (hubStudentsProfileAbort) {
        try { hubStudentsProfileAbort.abort(); } catch (error) { /* ignore */ }
        hubStudentsProfileAbort = null;
      }
      hubStudentsActiveProfile = null;
      hubStudentsSyncSelectionUrl('', '');
      const input = document.getElementById('hubStudentsSearchInput');
      if (input) input.value = '';
      renderHubStudentsEmptyHero();
      setHubStudentsWorkspaceView('logo');
      applyHubStudentProfile(null, null);
      return;
    }
    if (hubStudentsProfileAbort) {
      try { hubStudentsProfileAbort.abort(); } catch (error) { /* ignore */ }
    }
    hubStudentsProfileAbort = new AbortController();
    let waitingModalActive = false;
    if (showWaitingModal) {
      hubStudentsShowBusy('Refreshing student file…');
      waitingModalActive = true;
    }
    const useCardLoading = mode === 'initial' || showWaitingModal;
    if (mode === 'initial') {
      setHubStudentsWorkspaceView('logo-loading');
    }
    if (useCardLoading) {
      setHubStudentsPersonalCardLoading();
      setHubStudentsProgramRegsCardLoading();
      setHubStudentsEnrollmentsCardLoading();
      setHubStudentsOnHoldsCardLoading();
    }
    try {
      const response = await fetch('' + API_BASE + '/students/' + encodeURIComponent(id) + '/profile', {
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'same-origin',
        signal: hubStudentsProfileAbort.signal
      });
      const payload = await response.json().catch(function () {
        return { status: 'error', message: 'Unable to load student profile.' };
      });
      if (!response.ok || payload.status !== 'success') {
        throw new Error(payload.message || 'Unable to load student profile.');
      }
      const profile = payload.profile || null;
      if (profile && profile.id) {
        hubStudentsSyncSelectionUrl(profile.id, profile);
        hubStudentsSetSearchInputDisplayName(hubStudentsProfileDisplayName(profile));
      }
      if (mode === 'initial') {
        setHubStudentsWorkspaceView(profile && profile.id ? 'student' : 'logo');
        applyHubStudentProfile(profile, null);
      } else {
        applyHubStudentProfile(profile, sectionKeys);
      }
    } catch (error) {
      if (error && error.name === 'AbortError') return;
      if (mode === 'refresh') {
        void hubStudentsShowSimpleMsg('Update', 'warning', error.message || 'Unable to refresh student data.');
        return;
      }
      hubStudentsSyncSelectionUrl('', '');
      hubStudentsActiveProfile = null;
      renderHubStudentsEmptyHero();
      setHubStudentsWorkspaceView('logo');
      setHubStudentsPersonalCardError(error.message || 'Unable to load student profile.');
      renderHubStudentsClaimsCard(null);
      renderHubStudentsClbCard(null);
      renderHubStudentsReferralsCard(null);
      renderHubStudentsProgramRegsCard(null);
      renderHubStudentsEnrollmentsCard(null);
      renderHubStudentsOnHoldsCard(null);
      hubStudentsUpdateQuickActionsState(false);
      hubStudentsUpdateAddProgramButtonState(false);
    } finally {
      if (waitingModalActive) {
        hubStudentsFinishWaitingModalAfterPaint();
      }
    }
  }

  function clearHubStudentsSuggestList() {
    const list = document.getElementById('hubStudentsSuggestList');
    if (!list) return;
    list.innerHTML = '';
    hubStudentsSuggestActiveIndex = -1;
  }

  function renderHubStudentsSuggestLoading() {
    const list = document.getElementById('hubStudentsSuggestList');
    if (!list) return;
    hubStudentsSuggestActiveIndex = -1;
    list.innerHTML = '<li class="hub-students-suggest-loading">' + hubStudentsSearchSceneHtml('Searching students…') + '</li>';
  }

  function renderHubStudentsSuggestList(results) {
    const list = document.getElementById('hubStudentsSuggestList');
    if (!list) return;
    hubStudentsSuggestActiveIndex = -1;
    const rows = Array.isArray(results) ? results : [];
    if (!rows.length) {
      list.innerHTML = '<li class="px-3 py-2 small text-muted">No students match this search.</li>';
      return;
    }
    list.innerHTML = rows.map(function (row, index) {
      return [
        '<li>',
        '<button type="button" class="hub-students-suggest-item" data-hub-students-pick="' + escapeHtml(row.id) + '" data-hub-students-index="' + String(index) + '">',
        '<div class="fw-semibold">' + escapeHtml(row.name || row.id) + '</div>',
        '<div class="small text-muted">' + escapeHtml(row.subtitle || row.id) + '</div>',
        '</button>',
        '</li>'
      ].join('');
    }).join('');
  }

  function hubStudentsSetActiveSuggestion(index) {
    const list = document.getElementById('hubStudentsSuggestList');
    if (!list) return;
    const buttons = list.querySelectorAll('.hub-students-suggest-item');
    if (!buttons.length) return;
    const max = buttons.length - 1;
    let next = Number(index);
    if (!Number.isFinite(next)) next = -1;
    if (next < 0) next = max;
    if (next > max) next = 0;
    hubStudentsSuggestActiveIndex = next;
    buttons.forEach(function (btn, idx) {
      btn.classList.toggle('is-active', idx === hubStudentsSuggestActiveIndex);
    });
    const active = buttons[hubStudentsSuggestActiveIndex];
    if (active && typeof active.scrollIntoView === 'function') {
      active.scrollIntoView({ block: 'nearest' });
    }
  }

  function readHubStudentsRecentSearches() {
    try {
      const raw = window.localStorage.getItem(HUB_STUDENTS_RECENT_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return (Array.isArray(parsed) ? parsed : [])
        .map(function (row) {
          const id = String(row?.id || '').trim();
          const name = String(row?.name || '').trim();
          if (!id) return null;
          return { id: id, name: name || id };
        })
        .filter(Boolean)
        .slice(0, HUB_STUDENTS_RECENT_MAX);
    } catch (error) {
      return [];
    }
  }

  function writeHubStudentsRecentSearches(rows) {
    try {
      window.localStorage.setItem(HUB_STUDENTS_RECENT_KEY, JSON.stringify(rows.slice(0, HUB_STUDENTS_RECENT_MAX)));
    } catch (error) {
      // ignore storage errors
    }
  }

  function rememberHubStudentsRecentSearch(row) {
    const id = String(row?.id || '').trim();
    if (!id) return;
    const name = String(row?.name || id).trim();
    const next = [{ id: id, name: name }].concat(
      readHubStudentsRecentSearches().filter(function (item) { return item.id !== id; })
    ).slice(0, HUB_STUDENTS_RECENT_MAX);
    writeHubStudentsRecentSearches(next);
    renderHubStudentsRecentSearches();
  }

  function renderHubStudentsRecentSearches() {
    const host = document.getElementById('hubStudentsRecentList');
    const block = document.getElementById('hubStudentsRecentBlock');
    if (!host) return;
    const rows = readHubStudentsRecentSearches();
    if (block) block.classList.toggle('d-none', !rows.length);
    if (!rows.length) {
      host.innerHTML = '';
      return;
    }
    host.innerHTML = rows.map(function (row) {
      const title = row.name + ' (' + row.id + ')';
      return [
        '<li>',
        '<button type="button" class="hub-students-recent-chip" title="' + escapeHtml(title) + '"',
        ' data-hub-students-recent-id="' + escapeHtml(row.id) + '" data-hub-students-recent-name="' + escapeHtml(row.name) + '">',
        escapeHtml(row.name),
        '</button>',
        '</li>'
      ].join('');
    }).join('');
  }

  function hubStudentsRenderCollapsiblePanel(panelKey, title, bodyHtml) {
    return [
      '<div class="hub-students-panel hub-students-collapsible-panel is-open" data-hub-students-panel="' + escapeHtml(panelKey) + '">',
      '<button type="button" class="hub-students-panel-title hub-students-panel-toggle" data-hub-students-panel-toggle="' + escapeHtml(panelKey) + '" aria-expanded="true">',
      '<span class="hub-students-panel-chevron" aria-hidden="true">▸</span>',
      '<span class="flex-grow-1">' + escapeHtml(title) + '</span>',
      '</button>',
      '<div class="hub-students-panel-body" data-hub-students-panel-body="' + escapeHtml(panelKey) + '">',
      bodyHtml,
      '</div>',
      '</div>'
    ].join('');
  }

  function bindHubStudentsCollapsiblePanels() {
    const root = document.querySelector('[data-student-management-root]');
    if (!root || hubStudentsCollapsibleBound) return;
    hubStudentsCollapsibleBound = true;
    root.addEventListener('click', function (event) {
      if (event.target.closest('[data-hub-students-stop-toggle]')) return;
      const toggle = event.target.closest('[data-hub-students-card-toggle], [data-hub-students-panel-toggle]');
      if (!toggle) return;
      event.preventDefault();
      const key = toggle.getAttribute('data-hub-students-card-toggle')
        || toggle.getAttribute('data-hub-students-panel-toggle')
        || '';
      if (!key) return;
      const panel = root.querySelector('[data-hub-students-collapsible="' + key + '"]')
        || root.querySelector('[data-hub-students-panel="' + key + '"]');
      if (!panel) return;
      const body = panel.querySelector(':scope > .hub-students-card-collapsible-body')
        || panel.querySelector('[data-hub-students-panel-body="' + key + '"]');
      if (!body) return;
      const willOpen = !panel.classList.contains('is-open');
      panel.classList.toggle('is-open', willOpen);
      panel.classList.toggle('is-collapsed', !willOpen);
      body.classList.toggle('is-collapsed', !willOpen);
      toggle.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      requestAnimationFrame(function () {
        hubStudentsSyncCardHeights();
      });
    });
  }

  function hubStudentsPickRow(row) {
    if (!row) return;
    const id = String(row.id || '').trim();
    const name = String(row.name || id).trim();
    const input = document.getElementById('hubStudentsSearchInput');
    if (input) input.value = name;
    clearHubStudentsSuggestList();
    rememberHubStudentsRecentSearch({ id: id, name: name });
    hubStudentsSyncSelectionUrl(id, name);
    void loadHubStudentProfile(id);
  }

  async function runHubStudentsSearch(query) {
    const q = String(query || '').trim();
    if (q.length < HUB_STUDENTS_MIN_SEARCH) {
      clearHubStudentsSuggestList();
      return;
    }
    if (hubStudentsSearchAbort) {
      try { hubStudentsSearchAbort.abort(); } catch (error) { /* ignore */ }
    }
    hubStudentsSearchPending += 1;
    renderHubStudentsSuggestLoading();
    hubStudentsSearchAbort = new AbortController();
    try {
      const params = new URLSearchParams();
      params.set('q', q);
      params.set('limit', '12');
      const response = await fetch('' + API_BASE + '/students/search?' + params.toString(), {
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'same-origin',
        signal: hubStudentsSearchAbort.signal
      });
      const payload = await response.json().catch(function () {
        return { status: 'error', message: 'Search failed.' };
      });
      if (!response.ok || payload.status !== 'success') {
        throw new Error(payload.message || 'Search failed.');
      }
      renderHubStudentsSuggestList(payload.results || []);
    } catch (error) {
      if (error && error.name === 'AbortError') return;
      renderHubStudentsSuggestList([]);
    } finally {
      hubStudentsSearchPending = Math.max(0, hubStudentsSearchPending - 1);
    }
  }

  function bindHubStudentsWorkspaceControls() {
    const input = document.getElementById('hubStudentsSearchInput');
    const list = document.getElementById('hubStudentsSuggestList');
    const clearBtn = document.getElementById('hubStudentsSearchClear');
    const refreshBtn = document.getElementById('hubStudentsSearchRefresh');
    if (!input) return;

    input.addEventListener('input', function () {
      const q = String(input.value || '').trim();
      if (hubStudentsSearchTimer) clearTimeout(hubStudentsSearchTimer);
      if (q.length < HUB_STUDENTS_MIN_SEARCH) {
        clearHubStudentsSuggestList();
        return;
      }
      hubStudentsSearchTimer = setTimeout(function () {
        void runHubStudentsSearch(q);
      }, 250);
    });

    input.addEventListener('keydown', function (event) {
      const key = event.key || '';
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        if (!list || !list.querySelector('.hub-students-suggest-item')) return;
        event.preventDefault();
        const delta = key === 'ArrowDown' ? 1 : -1;
        const base = hubStudentsSuggestActiveIndex < 0 ? -1 : hubStudentsSuggestActiveIndex;
        hubStudentsSetActiveSuggestion(base + delta);
        return;
      }
      if (key === 'Enter') {
        const active = list && hubStudentsSuggestActiveIndex >= 0
          ? list.querySelectorAll('.hub-students-suggest-item')[hubStudentsSuggestActiveIndex]
          : null;
        if (active) {
          event.preventDefault();
          const id = active.getAttribute('data-hub-students-pick') || '';
          const nameEl = active.querySelector('.fw-semibold');
          hubStudentsPickRow({ id: id, name: nameEl ? nameEl.textContent : id });
        }
        return;
      }
      if (key === 'Escape') {
        clearHubStudentsSuggestList();
      }
    });

    if (list) {
      list.addEventListener('mousedown', function (event) {
        const btn = event.target && event.target.closest('[data-hub-students-pick]');
        if (!btn) return;
        event.preventDefault();
        const id = btn.getAttribute('data-hub-students-pick') || '';
        const nameEl = btn.querySelector('.fw-semibold');
        hubStudentsPickRow({ id: id, name: nameEl ? nameEl.textContent : id });
      });
    }

    const recentList = document.getElementById('hubStudentsRecentList');
    if (recentList) {
      recentList.addEventListener('click', function (event) {
        const btn = event.target && event.target.closest('[data-hub-students-recent-id]');
        if (!btn) return;
        const id = btn.getAttribute('data-hub-students-recent-id') || '';
        const name = btn.getAttribute('data-hub-students-recent-name') || id;
        hubStudentsPickRow({ id: id, name: name });
      });
    }

    if (refreshBtn) {
      refreshBtn.addEventListener('click', function () {
        if (refreshBtn.disabled) return;
        hubStudentsRefreshSelectedProfile();
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        input.value = '';
        clearHubStudentsSuggestList();
        void loadHubStudentProfile('');
        input.focus();
      });
    }

    if (!hubStudentsDocCloseBound) {
      hubStudentsDocCloseBound = true;
      document.addEventListener('click', function hubStudentsDocClose(event) {
        if (false) return;
        const wrap = document.getElementById('hubStudentsSearchWrap');
        if (wrap && wrap.contains(event.target)) return;
        clearHubStudentsSuggestList();
      });
    }

    if (!hubStudentsCardHeightResizeBound) {
      hubStudentsCardHeightResizeBound = true;
      let resizeTimer = null;
      window.addEventListener('resize', function () {
        if (false) return;
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(function () {
          requestAnimationFrame(function () {
            hubStudentsSyncCardHeights();
          });
        }, 120);
      });
    }
  }

  function hubStudentsFormatCount(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return '—';
    return String(n.toLocaleString());
  }

  function hubStudentsPopulationStatHtml(label, value) {
    return [
      '<div class="hub-students-stat-tile">',
      '<div class="hub-students-stat-tile-label">' + escapeHtml(label) + '</div>',
      '<div class="hub-students-stat-tile-value">' + escapeHtml(hubStudentsFormatCount(value)) + '</div>',
      '</div>'
    ].join('');
  }

  let hubStudentsCardHeightResizeBound = false;

  function hubStudentsCollapsiblePanelOpen(panel) {
    return !!(panel && panel.classList.contains('is-open') && !panel.classList.contains('is-collapsed'));
  }

  function hubStudentsResetPairedSideCardHeights() {
    ['hubStudentsProgramRegsCard', 'hubStudentsEnrollmentsCard', 'hubStudentsOnHoldsCard'].forEach(function (id) {
      const el = document.getElementById(id);
      if (!el) return;
      el.style.minHeight = '';
      el.style.height = '';
    });
  }

  function hubStudentsPairSideCardMinHeight(sideCard, referenceEl) {
    if (!sideCard || sideCard.classList.contains('d-none')) return;
    if (!hubStudentsCollapsiblePanelOpen(sideCard)) {
      sideCard.style.minHeight = '';
      return;
    }
    if (!referenceEl || !hubStudentsCollapsiblePanelOpen(referenceEl)) {
      sideCard.style.minHeight = '';
      return;
    }
    const refHeight = referenceEl.offsetHeight;
    if (refHeight > 0) sideCard.style.minHeight = refHeight + 'px';
    else sideCard.style.minHeight = '';
  }

  function hubStudentsMeasurePairedSideCardHeights() {
    const programCard = document.getElementById('hubStudentsProgramRegsCard');
    const enrollmentsCard = document.getElementById('hubStudentsEnrollmentsCard');
    const personalCard = document.querySelector('[data-hub-students-card="personal"]');
    const claimsClbPair = document.getElementById('hubStudentsClaimsClbPair');
    hubStudentsPairSideCardMinHeight(programCard, personalCard);
    if (programCard) void programCard.offsetHeight;
    hubStudentsPairSideCardMinHeight(enrollmentsCard, claimsClbPair);
    const onHoldsCard = document.getElementById('hubStudentsOnHoldsCard');
    const referralsCard = document.querySelector('[data-hub-students-card="referrals"]');
    hubStudentsPairSideCardMinHeight(onHoldsCard, referralsCard);
  }

  function hubStudentsSyncCardHeights() {
    const sideColumn = document.querySelector('.hub-students-side-pair-column');
    const mainPanel = document.getElementById('hubStudentsMainPanel');
    hubStudentsResetPairedSideCardHeights();
    if (!sideColumn || !mainPanel) {
      requestAnimationFrame(function () {
        hubStudentsMeasurePairedSideCardHeights();
      });
      return;
    }
    sideColumn.style.minHeight = '';
    const target = Math.max(sideColumn.offsetHeight, mainPanel.offsetHeight);
    if (target > 0) sideColumn.style.minHeight = target + 'px';
    requestAnimationFrame(function () {
      hubStudentsMeasurePairedSideCardHeights();
      requestAnimationFrame(function () {
        hubStudentsMeasurePairedSideCardHeights();
      });
    });
  }

  let hubStudentsEnrollmentActionStateId = '';

  function hubStudentsIsRollingEnrollmentAncillaryUrl(url) {
    const u = String(url || '');
    return /\/school\/classes\/api\/(?:[^/]+\/)?enrollment-periods\b/i.test(u)
      || /\/school\/classes\/api\/enrollment-close-reasons\b/i.test(u)
      || /\/school\/schedules\/api\/manage-enrollments\b/i.test(u);
  }

  function hubStudentsSeedEnrollmentActionStateId() {
    const seed = String(global.__HUB_STUDENTS_ACTION_STATE_ID__ || '').trim();
    if (seed) hubStudentsEnrollmentActionStateId = seed;
  }

  function hubStudentsResolveActionStateId() {
    return hubStudentsEnrollmentActionStateId
      || String(global.__HUB_STUDENTS_ACTION_STATE_ID__ || '').trim();
  }

  function hubStudentsResolveActionStateIdForUrl(url) {
    return hubStudentsIsRollingEnrollmentAncillaryUrl(url) ? hubStudentsResolveActionStateId() : '';
  }

  function hubStudentsRememberEnrollmentActionStateId(value, requestUrl) {
    const id = String(value || '').trim();
    if (!id || !hubStudentsIsRollingEnrollmentAncillaryUrl(requestUrl)) return;
    hubStudentsEnrollmentActionStateId = id;
    global.__HUB_STUDENTS_ACTION_STATE_ID__ = id;
  }

  async function hubStudentsAncillaryRequestJson(url, method, payload, options) {
    const upperMethod = String(method || 'GET').toUpperCase();
    const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(upperMethod);
    let requestUrl = String(url || '').trim();
    const actionStateId = hubStudentsResolveActionStateIdForUrl(requestUrl);
    const headers = {
      'X-AJAX-Request': 'true',
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json'
    };
    let bodyPayload = payload;
    if (isMutating && payload && typeof payload === 'object' && actionStateId && !payload.actionStateId) {
      bodyPayload = { ...payload, actionStateId: actionStateId };
    }
    if (!isMutating && actionStateId) {
      const sep = requestUrl.indexOf('?') >= 0 ? '&' : '?';
      requestUrl += sep + 'actionStateId=' + encodeURIComponent(actionStateId);
    }
    if (actionStateId) headers['X-Action-State-Id'] = actionStateId;
    if (isMutating && bodyPayload) headers['Content-Type'] = 'application/json';
    const response = await fetch(requestUrl, {
      method: upperMethod,
      headers: headers,
      credentials: 'same-origin',
      body: bodyPayload ? JSON.stringify(bodyPayload) : undefined
    });
    const result = await response.json().catch(function () {
      return {};
    });
    hubStudentsRememberEnrollmentActionStateId(
      result.actionStateId || response.headers.get('x-action-state-id'),
      requestUrl
    );
    if (!response.ok || String(result.status || '').toLowerCase() === 'error') {
      if (options && options.allowErrorResult) return result;
      throw new Error(result.message || 'Request failed.');
    }
    return result;
  }

  function configureHubStudentsProgramShortcut() {
    if (hubStudentsProgramShortcutConfigured || !global.ProgramRegistrationShortcut) return;
    hubStudentsProgramShortcutConfigured = true;
    const cycle = global.__HUB_PROGRAM_REG_CYCLE__ || {};
    global.ProgramRegistrationShortcut.configure({
      canCreate: hubStudentsCanCreateProgramReg(),
      programChoices: global.__HUB_PROGRAM_CHOICES__ || [],
      cycleWindow: { startDate: String(cycle.startDate || '').trim(), endDate: String(cycle.endDate || '').trim() },
      orgToday: String(global.__HUB_PROGRAM_REG_ORG_TODAY__ || '').trim(),
      defaultNote: '',
      approveNoteFallback: 'Approved from Student File Management',
      endpoints: {
        preview: '/school/programs/register-students/preview',
        apply: '/school/programs/register-students/apply',
        approvePrefix: '/school/programs/register-students/approve/'
      },
      requestJson: hubStudentsAncillaryRequestJson,
      showMsg: hubStudentsShowSimpleMsg,
      htmlEscape: escapeHtml,
      getStudent: function () {
        const profile = hubStudentsActiveProfile;
        if (!profile || !profile.id) return { id: '', label: '' };
        return { id: String(profile.id).trim(), label: String(profile.name || profile.id).trim() };
      },
      getRegistrationDate: function () {
        return String(global.__HUB_PROGRAM_REG_ORG_TODAY__ || '').trim();
      },
      onAfterOneShotSuccess: async function () {
        const profile = hubStudentsActiveProfile;
        if (profile && profile.id) {
          await hubStudentsRefreshProfileSections(profile.id, [HUB_STUDENTS_PROFILE_SECTIONS.programRegs]);
        }
      }
    });
    global.ProgramRegistrationShortcut.install();
  }

  function openHubStudentsClaimDetailModal(claimId) {
    const profile = hubStudentsActiveProfile;
    const rows = profile && Array.isArray(profile.claimNumbers) ? profile.claimNumbers : [];
    const claim = rows.find(function (row) { return String(row?.id || '') === String(claimId || ''); });
    if (!claim) return;
    const labelEl = document.getElementById('hubStudentsClaimDetailLabel');
    const numberEl = document.getElementById('hubStudentsClaimDetailNumber');
    const notesEl = document.getElementById('hubStudentsClaimDetailNotes');
    const primaryEl = document.getElementById('hubStudentsClaimDetailPrimary');
    if (labelEl) labelEl.textContent = String(claim.label || 'Claim').trim() || '—';
    if (numberEl) numberEl.textContent = String(claim.number || '').trim() || '—';
    if (notesEl) notesEl.textContent = String(claim.notes || '').trim() || '—';
    if (primaryEl) primaryEl.textContent = claim.isPrimary === true ? 'Yes' : 'No';
    hubStudentsShowModal(document.getElementById('hubStudentsClaimDetailModal'));
  }

  function hubStudentsMountModalToBody(el) {
    if (global.SchoolModalStack && typeof global.SchoolModalStack.mountModalToBody === 'function') {
      return global.SchoolModalStack.mountModalToBody(el);
    }
    if (!el || el.parentElement === document.body) return el;
    document.body.appendChild(el);
    return el;
  }

  function hubStudentsRaiseModalAboveStack(el) {
    if (global.SchoolModalStack && typeof global.SchoolModalStack.raiseAboveOpenModals === 'function') {
      return global.SchoolModalStack.raiseAboveOpenModals(el);
    }
    return null;
  }

  function hubStudentsClearRaisedModal(el) {
    if (global.SchoolModalStack && typeof global.SchoolModalStack.clearRaise === 'function') {
      global.SchoolModalStack.clearRaise(el);
    }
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

  function openHubStudentsPersonProfileModal(focus) {
    const profile = hubStudentsActiveProfile;
    if (!profile || !profile.id) return;
    if (!hubStudentsCanEditClb()) {
      void hubStudentsShowSimpleMsg('Permission', 'warning', 'You do not have permission to manage student contact details.');
      return;
    }
    const personId = String(profile.personId || '').trim();
    if (!personId) {
      void hubStudentsShowSimpleMsg('Unavailable', 'warning', 'This student does not have a linked person profile.');
      return;
    }
    if (!global.SchoolPersonProfileModal || typeof global.SchoolPersonProfileModal.open !== 'function') {
      void hubStudentsShowSimpleMsg('Unavailable', 'warning', 'Person profile editor is not loaded on this page.');
      return;
    }
    const studentId = String(profile.id || '').trim();
    global.SchoolPersonProfileModal.open({
      personId: personId,
      linkType: 'student',
      linkId: studentId,
      focus: String(focus || 'full').trim() || 'full',
      onSaved: function () {
        return hubStudentsRefreshProfileSections(studentId, [HUB_STUDENTS_PROFILE_SECTIONS.personal]);
      }
    });
  }

  function configureHubStudentsAncillaryManagers() {
    if (hubStudentsManagersConfigured) return;
    hubStudentsManagersConfigured = true;
    hubStudentsSeedEnrollmentActionStateId();
    const canEdit = hubStudentsCanEditClb();
    const shared = {
      requestJson: hubStudentsAncillaryRequestJson,
      canEdit: canEdit,
      mountModal: hubStudentsMountModalToBody
    };
    const claimEl = document.getElementById('rollingStudentClaimNumbersModal');
    const refLinkEl = document.getElementById('rollingStudentReferralLinksModal');
    const clbEl = document.getElementById('rollingStudentClbModal');
    if (global.StudentClaimNumbersManager) {
      global.StudentClaimNumbersManager.configure({
        requestJson: shared.requestJson,
        canEdit: canEdit,
        mountModal: shared.mountModal,
        raiseModal: hubStudentsRaiseModalAboveStack,
        clearModalStack: hubStudentsClearRaisedModal,
        showModal: function () {
          hubStudentsShowModal(claimEl);
        },
        getModalEl: function () {
          return claimEl;
        }
      });
    }
    const quickReferralEl = document.getElementById('referralQuickCreateModal');
    if (global.SchoolReferralQuickCreate) {
      global.SchoolReferralQuickCreate.configure({
        requestJson: shared.requestJson,
        mountModal: shared.mountModal,
        showModal: function () {
          hubStudentsShowModal(quickReferralEl);
        },
        getModalEl: function () {
          return quickReferralEl;
        }
      });
    }
    if (global.StudentReferralLinksManager) {
      global.StudentReferralLinksManager.configure({
        requestJson: shared.requestJson,
        canEdit: canEdit,
        mountModal: shared.mountModal,
        raiseModal: hubStudentsRaiseModalAboveStack,
        clearModalStack: hubStudentsClearRaisedModal,
        showModal: function () {
          hubStudentsShowModal(refLinkEl);
        },
        getModalEl: function () {
          return refLinkEl;
        }
      });
    }
    if (global.RollingStudentClbManager) {
      global.RollingStudentClbManager.configure({
        requestJson: shared.requestJson,
        canEdit: canEdit,
        mountModal: shared.mountModal,
        raiseModal: hubStudentsRaiseModalAboveStack,
        clearModalStack: hubStudentsClearRaisedModal,
        showModal: function () {
          hubStudentsShowModal(clbEl);
        },
        getModalEl: function () {
          return clbEl;
        }
      });
    }
    if (global.SchoolStudentManagementEnrollmentClose) {
      global.SchoolStudentManagementEnrollmentClose.configure({
        requestJson: function (url, method, payload) {
          return hubStudentsAncillaryRequestJson(url, method, payload);
        },
        showMsg: hubStudentsShowSimpleMsg,
        onClosed: function () {
          const profile = hubStudentsActiveProfile;
          if (profile && profile.id) {
            return hubStudentsRefreshProfileSections(profile.id, [
              HUB_STUDENTS_PROFILE_SECTIONS.enrollments,
              HUB_STUDENTS_PROFILE_SECTIONS.onHolds
            ]);
          }
        },
        showBusy: hubStudentsShowBusy,
        hideBusy: hubStudentsHideBusy
      });
    }
    if (typeof global.installEnrollmentCloseReasonPicker === 'function') {
      const hubCloseReasonPicker = global.installEnrollmentCloseReasonPicker({
        textareaId: 'close_reasonEnd',
        pickButtonId: 'btnPickCloseReasonEnd',
        initialReasons: global.__HUB_ENROLLMENT_CLOSE_REASONS__ || [],
        canManageCatalog: global.__HUB_CAN_MANAGE_ENROLLMENT_CLOSE_REASONS__ === true,
        getActionStateId: hubStudentsResolveActionStateId,
        messageBox: async function (opts) {
          if (typeof global.showMessageModal === 'function') {
            return global.showMessageModal({
              title: opts?.title,
              icon: opts?.icon,
              message: opts?.message,
              html: Boolean(opts?.html),
              buttons: opts?.buttons
            });
          }
          await hubStudentsShowSimpleMsg(String(opts?.title || 'Notice'), String(opts?.icon || 'info'), String(opts?.message || ''));
          return opts?.buttons?.[0]?.text || 'OK';
        }
      });
      hubCloseReasonPicker.bindPickButton('btnPickEditCloseReasonEnd', 'edit_closeReasonEnd');
    }
    if (global.HubStudentsEnrollmentPeriodEdit) {
      global.HubStudentsEnrollmentPeriodEdit.configure({
        requestJson: hubStudentsAncillaryRequestJson,
        showMsg: hubStudentsShowSimpleMsg,
        showBusy: hubStudentsShowBusy,
        hideBusy: hubStudentsHideBusy,
        onSaved: function () {
          const profile = hubStudentsActiveProfile;
          if (profile && profile.id) {
            return hubStudentsRefreshProfileSections(profile.id, [
              HUB_STUDENTS_PROFILE_SECTIONS.enrollments,
              HUB_STUDENTS_PROFILE_SECTIONS.onHolds
            ]);
          }
        }
      });
    }
  }

  function bindHubStudentsAncillaryActions() {
    const root = document.querySelector('[data-student-management-root]');
    if (!root || root.dataset.hubStudentsAncillaryBound === '1') return;
    root.dataset.hubStudentsAncillaryBound = '1';
    root.addEventListener('click', function (event) {
      const personFocusBtn = event.target.closest('[data-hub-students-person-focus]');
      if (personFocusBtn) {
        event.preventDefault();
        openHubStudentsPersonProfileModal(personFocusBtn.getAttribute('data-hub-students-person-focus') || 'full');
        return;
      }
      const editEnrollmentBtn = event.target.closest('[data-hub-students-edit-enrollment]');
      if (editEnrollmentBtn) {
        event.preventDefault();
        if (!hubStudentsCanEditClb()) return;
        const profile = hubStudentsActiveProfile;
        const periodId = String(editEnrollmentBtn.getAttribute('data-hub-students-edit-enrollment') || '').trim();
        if (!profile || !profile.id || !periodId) return;
        const row = (Array.isArray(profile.classEnrollments) ? profile.classEnrollments : [])
          .find(function (item) { return String(item?.id || '') === periodId; });
        if (row && global.HubStudentsEnrollmentPeriodEdit) {
          void global.HubStudentsEnrollmentPeriodEdit.openForEnrollmentRow(row, profile.id).catch(function (error) {
            void hubStudentsShowSimpleMsg('Edit enrollment', 'warning', error && error.message ? error.message : 'Unable to open enrollment editor.');
          });
        }
        return;
      }
      const closeEnrollmentBtn = event.target.closest('[data-hub-students-close-enrollment]');
      if (closeEnrollmentBtn) {
        event.preventDefault();
        const profile = hubStudentsActiveProfile;
        const periodId = String(closeEnrollmentBtn.getAttribute('data-hub-students-close-enrollment') || '').trim();
        if (!hubStudentsCanEditClb()) return;
        if (!profile || !profile.id) return;
        const row = (Array.isArray(profile.classEnrollments) ? profile.classEnrollments : [])
          .find(function (item) { return String(item?.id || '') === periodId; });
        if (row && global.SchoolStudentManagementEnrollmentClose) {
          global.SchoolStudentManagementEnrollmentClose.openForEnrollment(row);
        }
        return;
      }
      const onHoldBtn = event.target.closest('[data-hub-students-open-on-hold]');
      if (onHoldBtn) {
        event.preventDefault();
        const url = String(onHoldBtn.getAttribute('data-hub-on-hold-url') || '').trim();
        const title = String(onHoldBtn.getAttribute('data-hub-on-hold-title') || 'On hold').trim();
        if (!url) {
          void hubStudentsShowSimpleMsg('Unavailable', 'warning', 'This on-hold period does not have a linked page.');
          return;
        }
        hubStudentsOpenEmbedModal(title, url);
        return;
      }
      const clbEntryBtn = event.target.closest('[data-hub-students-clb-entry-id]');
      if (clbEntryBtn) {
        event.preventDefault();
        if (!hubStudentsCanEditClb()) return;
        const profile = hubStudentsActiveProfile;
        if (!profile || !profile.id) return;
        const editEntryId = String(clbEntryBtn.getAttribute('data-hub-students-clb-entry-id') || '').trim();
        if (!editEntryId || !global.RollingStudentClbManager) return;
        const label = String(profile.name || profile.id).trim();
        global.RollingStudentClbManager.open({
          studentId: profile.id,
          studentLabel: label,
          editEntryId: editEntryId,
          onSaved: function () {
            return hubStudentsRefreshProfileSections(profile.id, [HUB_STUDENTS_PROFILE_SECTIONS.clb]);
          }
        });
        return;
      }
      const claimChip = event.target.closest('[data-hub-students-claim-id]');
      if (claimChip) {
        event.preventDefault();
        const claimId = String(claimChip.getAttribute('data-hub-students-claim-id') || '').trim();
        if (claimId) openHubStudentsClaimDetailModal(claimId);
        return;
      }
      const referralChip = event.target.closest('[data-hub-students-referral-link-id]');
      if (referralChip) {
        event.preventDefault();
        if (!hubStudentsCanEditClb()) return;
        const profile = hubStudentsActiveProfile;
        if (!profile || !profile.id) return;
        const editLinkId = String(referralChip.getAttribute('data-hub-students-referral-link-id') || '').trim();
        if (!editLinkId || !global.StudentReferralLinksManager) return;
        const label = String(profile.name || profile.id).trim();
        global.StudentReferralLinksManager.open({
          studentId: profile.id,
          studentLabel: label,
          editLinkId: editLinkId,
          onSaved: function () {
            return hubStudentsRefreshProfileSections(profile.id, [HUB_STUDENTS_PROFILE_SECTIONS.referrals]);
          }
        });
        return;
      }
      const manageBtn = event.target.closest('[data-hub-students-manage]');
      const addBtn = event.target.closest('[data-hub-students-add]');
      const target = manageBtn || addBtn;
      if (!target) return;
      if (!hubStudentsCanEditClb()) return;
      const profile = hubStudentsActiveProfile;
      if (!profile || !profile.id) return;
      const cardKey = String(
        manageBtn ? manageBtn.getAttribute('data-hub-students-manage') : addBtn.getAttribute('data-hub-students-add')
      ).trim();
      const isAdd = Boolean(addBtn);
      const label = String(profile.name || profile.id).trim();
      if (cardKey === 'claims' && global.StudentClaimNumbersManager) {
        global.StudentClaimNumbersManager.open({
          studentId: profile.id,
          studentLabel: label,
          openEditorOnShow: isAdd,
          onSaved: function () {
            return hubStudentsRefreshProfileSections(profile.id, [
              HUB_STUDENTS_PROFILE_SECTIONS.claims,
              HUB_STUDENTS_PROFILE_SECTIONS.personal
            ]);
          }
        });
      }
      if (cardKey === 'referrals' && global.StudentReferralLinksManager) {
        global.StudentReferralLinksManager.open({
          studentId: profile.id,
          studentLabel: label,
          openEditorOnShow: isAdd,
          onSaved: function () {
            return hubStudentsRefreshProfileSections(profile.id, [HUB_STUDENTS_PROFILE_SECTIONS.referrals]);
          }
        });
      }
      if (cardKey === 'clb' && global.RollingStudentClbManager) {
        global.RollingStudentClbManager.open({
          studentId: profile.id,
          studentLabel: label,
          openEditorOnShow: isAdd,
          onSaved: function () {
            return hubStudentsRefreshProfileSections(profile.id, [HUB_STUDENTS_PROFILE_SECTIONS.clb]);
          }
        });
      }
    });
  }

  function renderHubStudentsPopulationCard(options) {
    const body = document.getElementById('hubStudentsBannerStatsBody');
    if (!body) return;
    if (!options || options === 'loading') {
      body.className = 'text-muted small d-flex align-items-center justify-content-end';
      body.innerHTML = [
        '<span class="spinner-border spinner-border-sm text-primary me-2" role="status" aria-hidden="true"></span>',
        'Loading student counts…'
      ].join('');
      requestAnimationFrame(function () {
        hubStudentsSyncCardHeights();
      });
      return;
    }
    if (options.error) {
      body.className = 'text-danger small d-flex align-items-center justify-content-end';
      body.innerHTML = escapeHtml(options.error);
      requestAnimationFrame(function () {
        hubStudentsSyncCardHeights();
      });
      return;
    }
    const summary = options.summary && typeof options.summary === 'object' ? options.summary : {};
    body.className = 'd-flex justify-content-end';
    body.innerHTML = hubStudentsPopulationStatHtml('Total students', summary.total);
    requestAnimationFrame(function () {
      hubStudentsSyncCardHeights();
    });
  }

  async function loadHubStudentsPopulationSummary() {
    renderHubStudentsPopulationCard('loading');
    try {
      const response = await fetch('' + API_BASE + '/students/summary', {
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'same-origin'
      });
      const payload = await response.json().catch(function () {
        return { status: 'error', message: 'Unable to load student counts.' };
      });
      if (!response.ok || payload.status !== 'success') {
        throw new Error(payload.message || 'Unable to load student counts.');
      }
      renderHubStudentsPopulationCard({ summary: payload.summary || {} });
    } catch (error) {
      renderHubStudentsPopulationCard({ error: error.message || 'Unable to load student counts.' });
    }
  }

  function mountStudentManagementWorkspace() {
    const workspace = document.getElementById('schoolStudentManagementWorkspace');
    if (!workspace) return;
    workspace.innerHTML = [
      '<div id="hubStudentsEmptyHero" class="hub-students-empty-hero-page" role="presentation"></div>',
      '<div class="hub-workspace-card">',
      '<div class="hub-students-workspace-toolbar">',
      '<div class="hub-students-toolbar-left">',
      '<div class="hub-students-search-wrap" id="hubStudentsSearchWrap">',
      '<div class="input-group">',
      '<span class="input-group-text"><i class="bi bi-search"></i></span>',
      '<input type="search" class="form-control" id="hubStudentsSearchInput" autocomplete="off" spellcheck="false" placeholder="Type at least 3 characters to search by name or ID..." aria-label="Search students" aria-autocomplete="list" aria-controls="hubStudentsSuggestList" aria-expanded="false" value="' + escapeHtml(hubStudentsSelectedDisplayName) + '">',
      '<button type="button" class="btn btn-outline-secondary" id="hubStudentsSearchRefresh" title="Refresh student file" aria-label="Refresh student file" disabled><i class="bi bi-arrow-clockwise" aria-hidden="true"></i></button>',
      '<button type="button" class="btn btn-outline-secondary" id="hubStudentsSearchClear" title="Clear selection" aria-label="Clear selection"><i class="bi bi-x-lg" aria-hidden="true"></i></button>',
      '</div>',
      '<ul class="hub-students-suggest-list" id="hubStudentsSuggestList" role="listbox"></ul>',
      '</div>',
      '<input type="hidden" id="hubStudentsSelectedId" value="' + escapeHtml(hubStudentsSelectedId) + '">',
      '<div class="hub-students-recent d-none" id="hubStudentsRecentBlock">',
      '<div class="hub-students-recent-label">Recent</div>',
      '<ul class="hub-students-recent-list" id="hubStudentsRecentList"></ul>',
      '</div>',
      '</div>',
      '<div class="hub-students-quick-actions" aria-label="Student tools">',
      '<button type="button" class="btn btn-sm btn-outline-secondary" data-hub-students-open="attendance-report" disabled>Attendance</button>',
      '<button type="button" class="btn btn-sm btn-outline-secondary" data-hub-students-open="grades-matrix" disabled>Grades</button>',
      '<button type="button" class="btn btn-sm btn-outline-secondary" data-hub-students-open="class-conduct-report" disabled>Class Conducts</button>',
      '<button type="button" class="btn btn-sm btn-outline-secondary" data-hub-students-open="person-reports" disabled>Reports</button>',
      '<button type="button" class="btn btn-sm btn-outline-secondary" data-hub-students-open="session-cases" disabled>Cases</button>',
      '<button type="button" class="btn btn-sm btn-outline-secondary" data-hub-students-open="referral-links" disabled>Referrals</button>',
      '<button type="button" class="btn btn-sm btn-outline-secondary" data-hub-students-open="timeline" disabled>Timeline</button>',
      (global.__HUB_STUDENTS_SURVEY_ENABLED__
        ? '<button type="button" class="btn btn-sm btn-outline-primary" id="hubStudentsPostTrainingSurveyQuickBtn" disabled><i class="bi bi-ui-checks me-1"></i>Survey</button>'
        : ''),
      '<button type="button" class="btn btn-sm btn-outline-success" data-hub-students-open="wcb-summary-attendance" disabled',
      (hubStudentsCanExportAttendanceExcel() ? '' : ' title="You do not have permission to export attendance Excel."'),
      '>Summary Attendance Report</button>',
      '<button type="button" class="btn btn-sm btn-outline-primary" data-hub-students-open="final-statement" disabled>Final Statement</button>',
      '</div>',
      '</div>',
      '<div class="hub-students-workspace-body" id="hubStudentsWorkspaceBody">',
      '<div class="hub-students-side-pair-column" id="hubStudentsSideColumn">',
      '<div class="hub-students-side-pair" id="hubStudentsSidePair">',
      '<section class="hub-students-side-card hub-students-program-regs-card hub-students-collapsible-panel is-open d-none" id="hubStudentsProgramRegsCard" data-hub-students-collapsible="program-regs">',
      hubStudentsSideCardToggleHeader(
        'program-regs',
        'bi-journal-bookmark',
        'Program registrations',
        (hubStudentsCanCreateProgramReg()
          ? '<button type="button" class="btn btn-sm btn-outline-primary" id="hubStudentsAddProgramBtn" disabled data-hub-students-stop-toggle="1"><i class="bi bi-journal-plus me-1"></i>Add program</button>'
          : '')
      ),
      '<div class="hub-students-side-card-body hub-students-card-collapsible-body" id="hubStudentsProgramRegsBody"></div>',
      '</section>',
      '<section class="hub-students-side-card hub-students-enrollments-card hub-students-collapsible-panel is-open d-none" id="hubStudentsEnrollmentsCard" data-hub-students-collapsible="enrollments">',
      hubStudentsSideCardToggleHeader('enrollments', 'bi-collection', 'Enrollments', ''),
      '<div class="hub-students-side-card-body hub-students-card-collapsible-body" id="hubStudentsEnrollmentsBody"></div>',
      '</section>',
      '<section class="hub-students-side-card hub-students-onholds-card hub-students-collapsible-panel is-open d-none" id="hubStudentsOnHoldsCard" data-hub-students-collapsible="on-hold">',
      hubStudentsSideCardToggleHeader('on-hold', 'bi-pause-circle', 'On hold', ''),
      '<div class="hub-students-side-card-body hub-students-card-collapsible-body" id="hubStudentsOnHoldsBody"></div>',
      '</section>',
      '</div>',
      '</div>',
      '<div class="hub-students-main-panel" id="hubStudentsMainPanel">',
      '<div class="hub-students-card-stack d-none" id="hubStudentsCardStack">',
      hubStudentsCollapsibleCardWrap(
        'personal',
        hubStudentsCollapsibleCardHeader('personal', 'bi-person-vcard', 'Personal information', ''),
        '<div class="hub-students-card-empty" style="color:#000;">Select a student to view personal information.</div>'
      ),
      '<div class="hub-students-claims-clb-pair" id="hubStudentsClaimsClbPair">',
      hubStudentsCollapsibleCardWrap(
        'claims',
        hubStudentsCardHeaderHtml('bi-card-checklist', 'Claim numbers', 'claims'),
        '<div class="hub-students-card-empty">Select a student to view claim numbers.</div>'
      ),
      hubStudentsCollapsibleCardWrap(
        'clb',
        hubStudentsCardHeaderHtml('bi-bar-chart-steps', 'CLB entries', 'clb'),
        '<div class="hub-students-card-empty">Select a student to view CLB entries.</div>'
      ),
      '</div>',
      hubStudentsCollapsibleCardWrap(
        'referrals',
        hubStudentsCardHeaderHtml('bi-people', 'Referrals', 'referrals'),
        '<div class="hub-students-card-empty">Select a student to view referrals.</div>'
      ),
      '</div>',
      '</div>',
      '</div>',
      '</div>'
    ].join('');
    bindHubStudentsWorkspaceControls();
    bindHubStudentsCollapsiblePanels();
    configureHubStudentsProgramShortcut();
    const addProgramBtn = document.getElementById('hubStudentsAddProgramBtn');
    if (addProgramBtn) {
      addProgramBtn.addEventListener('click', function (event) {
        event.preventDefault();
        event.stopPropagation();
        if (!hubStudentsCanCreateProgramReg()) return;
        const profile = hubStudentsActiveProfile;
        if (!profile || !profile.id) return;
        if (global.ProgramRegistrationShortcut) void global.ProgramRegistrationShortcut.open();
      });
    }
    bindHubStudentsWcbSummaryModal();
    bindHubStudentsFinalStatementModal();
    bindHubStudentsPostTrainingSurvey();
    bindHubStudentsQuickActions();
    configureHubStudentsAncillaryManagers();
    bindHubStudentsAncillaryActions();
    renderHubStudentsRecentSearches();
    renderHubStudentsPersonalCard(null);
    renderHubStudentsClaimsCard(null);
    renderHubStudentsClbCard(null);
    renderHubStudentsReferralsCard(null);
    renderHubStudentsProgramRegsCard(null);
    renderHubStudentsEnrollmentsCard(null);
    renderHubStudentsOnHoldsCard(null);
    renderHubStudentsEmptyHero();
    setHubStudentsWorkspaceSelectionState(Boolean(hubStudentsSelectedId));
    void loadHubStudentsPopulationSummary();
    if (hubStudentsSelectedId) {
      void loadHubStudentProfile(hubStudentsSelectedId);
    }
    requestAnimationFrame(function () {
      const focusInput = document.getElementById('hubStudentsSearchInput');
      if (focusInput) focusInput.focus();
      hubStudentsSyncCardHeights();
    });
  }

  function bootStudentManagementPage() {
    const fromUrl = hubStudentsParseSelectionFromLocation();
    hubStudentsSelectedId = fromUrl.id;
    hubStudentsSelectedDisplayName = fromUrl.name;
    mountStudentManagementWorkspace();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootStudentManagementPage);
  } else {
    bootStudentManagementPage();
  }
})(window);
