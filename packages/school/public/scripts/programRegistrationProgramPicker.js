(function (global) {
  'use strict';

  const UNASSIGNED_DEPARTMENT_ID = '__unassigned__';
  const UNASSIGNED_DEPARTMENT_NAME = 'Unassigned';

  const deps = {
    programChoices: []
  };

  const state = {
    step: 'departments',
    layout: 'wizard',
    selectionMode: 'multi',
    departmentId: '',
    departmentName: '',
    selectedIds: new Set(),
    onDone: null,
    modal: null,
    wired: false
  };

  function qs(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function compareAlpha(a, b) {
    return String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base' });
  }

  function normalizeChoice(row) {
    const programId = String(row?.programId || row?.id || '').trim();
    if (!programId) return null;
    const label = String(row?.label || programId).trim();
    const departmentId = String(row?.departmentId || UNASSIGNED_DEPARTMENT_ID).trim() || UNASSIGNED_DEPARTMENT_ID;
    const departmentName = String(row?.departmentName || UNASSIGNED_DEPARTMENT_NAME).trim() || UNASSIGNED_DEPARTMENT_NAME;
    const departmentCode = String(row?.departmentCode || '').trim();
    return {
      programId,
      label,
      departmentId,
      departmentName,
      departmentCode,
      sortLabel: String(row?.sortLabel || label).trim()
    };
  }

  function groupChoicesByDepartment(choices) {
    const groups = new Map();
    (Array.isArray(choices) ? choices : []).forEach(function (raw) {
      const row = normalizeChoice(raw);
      if (!row) return;
      const key = row.departmentId;
      if (!groups.has(key)) {
        groups.set(key, {
          departmentId: key,
          departmentName: row.departmentName,
          departmentCode: row.departmentCode,
          programs: []
        });
      }
      groups.get(key).programs.push(row);
    });
    const list = Array.from(groups.values());
    list.forEach(function (group) {
      group.programs.sort(function (a, b) {
        return compareAlpha(a.sortLabel || a.label, b.sortLabel || b.label);
      });
    });
    list.sort(function (a, b) {
      return compareAlpha(a.departmentName, b.departmentName);
    });
    return list;
  }

  function choiceLabelMap(choices) {
    const map = {};
    (Array.isArray(choices) ? choices : []).forEach(function (raw) {
      const row = normalizeChoice(raw);
      if (row) map[row.programId] = row.label;
    });
    return map;
  }

  function updateSummary() {
    const countEl = qs('prgRegPickerSelectedCount');
    if (countEl) countEl.textContent = String(state.selectedIds.size);
  }

  function updateFooterChrome() {
    const single = state.selectionMode === 'single';
    qs('prgRegPickerSummary')?.classList.toggle('d-none', single);
    qs('prgRegPickerDoneBtn')?.classList.toggle('d-none', single);
  }

  function findChoiceMeta(programId) {
    const target = String(programId || '').trim();
    if (!target) return null;
    for (let i = 0; i < deps.programChoices.length; i += 1) {
      const row = normalizeChoice(deps.programChoices[i]);
      if (row && row.programId === target) return row;
    }
    return null;
  }

  function finishPickerSelection(programIds) {
    const ids = (Array.isArray(programIds) ? programIds : [])
      .map(function (id) { return String(id || '').trim(); })
      .filter(Boolean);
    const labels = choiceLabelMap(deps.programChoices);
    const callback = state.onDone;
    getModal()?.hide?.();
    if (typeof callback === 'function') {
      const metas = ids.map(function (id) { return findChoiceMeta(id); });
      callback({
        programIds: ids,
        labels: ids.map(function (id) { return labels[id] || id; }),
        departmentIds: metas.map(function (meta) { return meta ? meta.departmentId : ''; }),
        departmentNames: metas.map(function (meta) { return meta ? meta.departmentName : ''; })
      });
    }
  }

  function setColumnsShell(active) {
    const modalRoot = qs('programRegistrationProgramPickerModal');
    const modalDialog = modalRoot?.querySelector('.modal-dialog');
    if (modalRoot) modalRoot.classList.toggle('prg-reg-picker-mode-columns', Boolean(active));
    if (modalDialog) {
      modalDialog.classList.toggle('modal-dialog-scrollable', !active);
      if (active) {
        modalDialog.classList.remove('modal-lg', 'modal-xl');
      } else {
        modalDialog.classList.add('modal-lg');
        modalDialog.classList.remove('modal-xl');
      }
    }
  }

  function resetModalLayoutClasses() {
    setColumnsShell(false);
    const grid = qs('prgRegPickerGrid');
    if (grid) {
      grid.className = 'prg-reg-picker-grid';
      grid.style.removeProperty('--prg-reg-dept-count');
      grid.style.removeProperty('grid-template-columns');
    }
  }

  function updateChrome() {
    const backRail = qs('prgRegPickerBackRail');
    const breadcrumb = qs('prgRegPickerBreadcrumb');
    const columnsMode = state.layout === 'columns';
    if (backRail) backRail.classList.toggle('d-none', columnsMode || state.step !== 'programs');
    if (breadcrumb) {
      if (columnsMode && state.selectionMode === 'single') {
        breadcrumb.textContent = 'One column per department — select one program';
      } else if (columnsMode) {
        breadcrumb.textContent = 'One column per department — select all that apply';
      } else {
        breadcrumb.textContent = state.step === 'departments' ? 'Departments' : (state.departmentName || 'Programs');
      }
    }
    updateSummary();
    updateFooterChrome();
  }

  function renderDepartments() {
    const grid = qs('prgRegPickerGrid');
    const empty = qs('prgRegPickerEmpty');
    const groups = groupChoicesByDepartment(deps.programChoices);
    if (!grid) return;
    grid.className = 'prg-reg-picker-grid';
    if (!groups.length) {
      grid.innerHTML = '';
      empty?.classList.remove('d-none');
      return;
    }
    empty?.classList.add('d-none');
    grid.innerHTML = groups.map(function (group) {
      const pickedInDept = group.programs.filter(function (p) {
        return state.selectedIds.has(p.programId);
      }).length;
      const sub = group.departmentCode
        ? group.departmentCode + ' · ' + group.programs.length + ' program' + (group.programs.length === 1 ? '' : 's')
        : group.programs.length + ' program' + (group.programs.length === 1 ? '' : 's');
      return ''
        + '<button type="button" class="prg-reg-picker-tile" data-prg-reg-picker-action="department" data-department-id="'
        + escapeHtml(group.departmentId) + '" data-department-name="' + escapeHtml(group.departmentName) + '">'
        + '<div class="d-flex justify-content-between align-items-start gap-2">'
        + '<div class="prg-reg-picker-tile-title">' + escapeHtml(group.departmentName) + '</div>'
        + '<i class="bi bi-chevron-right text-muted" aria-hidden="true"></i>'
        + '</div>'
        + '<div class="prg-reg-picker-tile-sub">' + escapeHtml(sub)
        + (pickedInDept ? ' · <span class="text-primary fw-semibold">' + pickedInDept + ' picked</span>' : '')
        + '</div>'
        + '</button>';
    }).join('');
  }

  function renderColumns() {
    const grid = qs('prgRegPickerGrid');
    const empty = qs('prgRegPickerEmpty');
    setColumnsShell(true);
    const groups = groupChoicesByDepartment(deps.programChoices);
    if (!grid) return;
    grid.className = 'prg-reg-picker-columns';
    const deptCount = Math.max(1, groups.length);
    grid.style.setProperty('--prg-reg-dept-count', String(deptCount));
    grid.style.gridTemplateColumns = 'repeat(' + deptCount + ', minmax(12.5rem, 1fr))';
    if (!groups.length) {
      grid.innerHTML = '';
      grid.style.removeProperty('--prg-reg-dept-count');
      grid.style.removeProperty('grid-template-columns');
      empty?.classList.remove('d-none');
      return;
    }
    empty?.classList.add('d-none');
    grid.innerHTML = groups.map(function (group) {
      const pickedInDept = group.programs.filter(function (p) {
        return state.selectedIds.has(p.programId);
      }).length;
      const programsHtml = group.programs.map(function (program) {
        const selected = state.selectedIds.has(program.programId);
        const icon = selected
          ? '<i class="bi bi-check-circle-fill text-primary" aria-hidden="true"></i>'
          : '<i class="bi bi-circle text-muted opacity-50" aria-hidden="true"></i>';
        return ''
          + '<button type="button" class="prg-reg-picker-program-row' + (selected ? ' is-selected' : '') + '"'
          + ' data-prg-reg-picker-action="program" data-program-id="' + escapeHtml(program.programId) + '"'
          + ' data-department-id="' + escapeHtml(group.departmentId) + '"'
          + ' data-department-name="' + escapeHtml(group.departmentName) + '">'
          + '<span class="prg-reg-picker-program-row-label">' + escapeHtml(program.label) + '</span>'
          + icon
          + '</button>';
      }).join('');
      const deptMeta = [
        group.departmentCode ? escapeHtml(group.departmentCode) : '',
        group.programs.length + ' program' + (group.programs.length === 1 ? '' : 's'),
        pickedInDept ? pickedInDept + ' picked' : ''
      ].filter(Boolean).join(' · ');
      return ''
        + '<div class="prg-reg-picker-dept-column" role="list">'
        + '<div class="prg-reg-picker-dept-column-title">'
        + '<span class="prg-reg-picker-dept-column-title-main">' + escapeHtml(group.departmentName) + '</span>'
        + (deptMeta ? '<span class="prg-reg-picker-dept-column-meta">' + deptMeta + '</span>' : '')
        + '</div>'
        + '<div class="prg-reg-picker-dept-column-body">' + programsHtml + '</div>'
        + '</div>';
    }).join('');
  }

  function renderPrograms() {
    const grid = qs('prgRegPickerGrid');
    const empty = qs('prgRegPickerEmpty');
    const groups = groupChoicesByDepartment(deps.programChoices);
    const group = groups.find(function (g) { return g.departmentId === state.departmentId; });
    const programs = group ? group.programs : [];
    if (!grid) return;
    grid.className = 'prg-reg-picker-grid';
    if (!programs.length) {
      grid.innerHTML = '';
      empty?.classList.remove('d-none');
      return;
    }
    empty?.classList.add('d-none');
    grid.innerHTML = programs.map(function (program) {
      const selected = state.selectedIds.has(program.programId);
      return ''
        + '<button type="button" class="prg-reg-picker-tile' + (selected ? ' is-selected' : '') + '"'
        + ' data-prg-reg-picker-action="program" data-program-id="' + escapeHtml(program.programId) + '"'
        + ' data-department-id="' + escapeHtml(state.departmentId) + '"'
        + ' data-department-name="' + escapeHtml(state.departmentName) + '">'
        + '<div class="d-flex justify-content-between align-items-start gap-2">'
        + '<div class="prg-reg-picker-tile-title">' + escapeHtml(program.label) + '</div>'
        + (selected ? '<i class="bi bi-check-circle-fill text-primary" aria-hidden="true"></i>' : '<i class="bi bi-circle text-muted opacity-50" aria-hidden="true"></i>')
        + '</div>'
        + '</button>';
    }).join('');
  }

  function render() {
    updateChrome();
    if (state.layout === 'columns') {
      renderColumns();
      return;
    }
    resetModalLayoutClasses();
    if (state.step === 'departments') renderDepartments();
    else renderPrograms();
  }

  function resolveProgramPickerModalOptions() {
    if (state.dismissOnBackdrop === false) return { backdrop: 'static', keyboard: false };
    return { backdrop: true, keyboard: true };
  }

  function getModal() {
    const el = qs('programRegistrationProgramPickerModal');
    if (!el || !global.bootstrap?.Modal) return null;
    const options = resolveProgramPickerModalOptions();
    const wantStatic = options.backdrop === 'static';
    const hasStatic = String(el.getAttribute('data-bs-backdrop') || '') === 'static';
    if (state.modal && wantStatic !== hasStatic) {
      state.modal.dispose();
      state.modal = null;
    }
    el.setAttribute('data-bs-backdrop', wantStatic ? 'static' : 'true');
    el.setAttribute('data-bs-keyboard', wantStatic ? 'false' : 'true');
    if (!state.modal) {
      state.modal = global.bootstrap.Modal.getOrCreateInstance(el, options);
    }
    return state.modal;
  }

  function wireOnce() {
    if (state.wired) return;
    state.wired = true;
    const grid = qs('prgRegPickerGrid');
    grid?.addEventListener('click', function (event) {
      const btn = event.target.closest('[data-prg-reg-picker-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-prg-reg-picker-action');
      if (action === 'department') {
        state.step = 'programs';
        state.departmentId = String(btn.getAttribute('data-department-id') || '').trim();
        state.departmentName = String(btn.getAttribute('data-department-name') || '').trim();
        render();
        return;
      }
      if (action === 'program') {
        const programId = String(btn.getAttribute('data-program-id') || '').trim();
        if (!programId) return;
        if (state.selectionMode === 'single') {
          state.selectedIds = new Set([programId]);
          finishPickerSelection([programId]);
          return;
        }
        if (state.selectedIds.has(programId)) state.selectedIds.delete(programId);
        else state.selectedIds.add(programId);
        if (state.layout === 'columns') renderColumns();
        else renderPrograms();
        updateSummary();
      }
    });
    function goBackToDepartments() {
      state.step = 'departments';
      state.departmentId = '';
      state.departmentName = '';
      render();
    }
    qs('prgRegPickerBackRail')?.addEventListener('click', goBackToDepartments);
    qs('prgRegPickerDoneBtn')?.addEventListener('click', function () {
      finishPickerSelection(Array.from(state.selectedIds));
    });
    qs('programRegistrationProgramPickerModal')?.addEventListener('hidden.bs.modal', function () {
      state.onDone = null;
      state.layout = 'wizard';
      state.selectionMode = 'multi';
      state.step = 'departments';
      resetModalLayoutClasses();
      updateFooterChrome();
      qs('prgRegPickerScroll')?.scrollTo?.({ left: 0, top: 0 });
    });
  }

  function configure(options) {
    if (!options || typeof options !== 'object') return;
    if (Array.isArray(options.programChoices)) deps.programChoices = options.programChoices.slice();
  }

  function open(options) {
    options = options || {};
    wireOnce();
    const layout = String(options.layout || 'wizard').trim().toLowerCase();
    state.layout = layout === 'columns' ? 'columns' : 'wizard';
    state.step = 'departments';
    state.departmentId = '';
    state.departmentName = '';
    const titleEl = qs('prgRegPickerTitle');
    if (titleEl) {
      titleEl.textContent = String(options.title || 'Pick programs').trim() || 'Pick programs';
    }
    state.selectedIds = new Set(
      (Array.isArray(options.selectedIds) ? options.selectedIds : [])
        .map(function (id) { return String(id || '').trim(); })
        .filter(Boolean)
    );
    state.onDone = typeof options.onDone === 'function' ? options.onDone : null;
    state.dismissOnBackdrop = options.dismissOnBackdrop !== false;
    const mode = String(options.selectionMode || 'multi').trim().toLowerCase();
    state.selectionMode = mode === 'single' ? 'single' : 'multi';
    render();
    getModal()?.show?.();
  }

  global.ProgramRegistrationProgramPicker = {
    configure: configure,
    open: open,
    groupChoicesByDepartment: groupChoicesByDepartment,
    compareAlpha: compareAlpha
  };
})(typeof window !== 'undefined' ? window : globalThis);