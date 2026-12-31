(function (global) {
  'use strict';

  function installMasterScheduleCreateClassFromTemplate(deps) {
    if (!deps || typeof deps !== 'object') return;

    const escapeHtml = typeof deps.escapeHtml === 'function'
      ? deps.escapeHtml
      : (value) => String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    let standalonePickerItems = [];
    let standalonePickerPickHandler = null;
    let standaloneClassPickerModalInstance = null;

    function clean(value) {
      return String(value || '').trim();
    }

    function resolveTeacherPersonIdForOpen() {
      const person = typeof deps.activeSchedulePerson === 'function' ? deps.activeSchedulePerson() : null;
      const personId = clean(person?.id);
      if (!personId) return '';
      const role = clean(typeof deps.selectedScheduleRole === 'function' ? deps.selectedScheduleRole() : '').toLowerCase();
      if (role === 'teacher') return personId;
      const availableRoles = Array.isArray(person?.availableRoles) ? person.availableRoles : [];
      const hasTeacherRole = availableRoles.some((row) => clean(row?.key || row).toLowerCase() === 'teacher');
      if (hasTeacherRole && role !== 'student') return personId;
      return '';
    }

    async function openCreateClassFromTemplateModal() {
      if (deps.ensurePickerStyles && !(await deps.ensurePickerStyles())) {
        void deps.uiAlert?.('Program picker styles could not load. Please retry.', 'Create class');
        return;
      }
      const modalApi = global.ClassCreateFromTemplateModal;
      if (!modalApi || typeof modalApi.open !== 'function') {
        void deps.uiAlert?.(
          'Create class from template is not available on this page.',
          'Create class from template',
          { icon: 'warning' }
        );
        return;
      }
      void modalApi.open({
        teacherPersonId: resolveTeacherPersonIdForOpen(),
        useMasterScheduleClassTemplateApi: true,
        redirectOnSuccess: false,
        pickProgramFirst: true,
        showSessionGenerationUi: true,
        onSuccess: async (result, context) => {
          if (typeof deps.offerGroupClassSessionGeneration === 'function') {
            await deps.offerGroupClassSessionGeneration(result, context);
            return;
          }
          await deps.uiAlert?.(result?.message || 'Class created.', 'Success', { icon: 'success' });
        }
      });
    }

    function buildClassPickerPresentation(item) {
      const titleApi = global.ScheduleClassPickerTitleDisplay;
      if (titleApi && typeof titleApi.buildClassPickerItemView === 'function') {
        return titleApi.buildClassPickerItemView(item, { escapeHtml });
      }
      const rawTitle = clean(item.title || item.id);
      return {
        rawTitle,
        displayTitle: rawTitle,
        badgesHtml: '',
        searchText: [item.title, item.code, item.id, item.programName, item.termLabel, item.departmentName]
          .map((value) => clean(value))
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
      };
    }

    function renderScheduleClassPickerItem(item) {
      const view = buildClassPickerPresentation(item);
      const titleAttr = escapeHtml(view.rawTitle || item.title || item.id);
      const displayTitle = escapeHtml(view.displayTitle || view.rawTitle || item.id);
      const program = clean(item.programName);
      const term = clean(item.termLabel);
      const dept = clean(item.departmentName);
      const metaBits = [program, term, dept].filter(Boolean);
      const metaLine = metaBits.join(' · ');
      return `<button type="button" class="schedule-class-picker-item" role="option"
        data-class-id="${escapeHtml(item.id)}"
        data-class-title="${titleAttr}"
        data-search="${escapeHtml(view.searchText)}">
        <span class="schedule-class-picker-item-icon" aria-hidden="true"><i class="bi bi-easel-fill"></i></span>
        <span class="schedule-class-picker-item-main">
          <span class="schedule-class-picker-item-title d-block">${displayTitle}</span>
          ${metaLine ? `<span class="schedule-class-picker-item-meta d-block">${escapeHtml(metaLine)}</span>` : ''}
          ${view.badgesHtml ? `<div class="schedule-class-picker-item-foot">${view.badgesHtml}</div>` : ''}
        </span>
        <i class="bi bi-chevron-right schedule-class-picker-item-chevron" aria-hidden="true"></i>
      </button>`;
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

    function getStandaloneClassPickerModal() {
      const el = document.getElementById('scheduleClassPickerModal');
      if (!el || !global.bootstrap?.Modal) return null;
      if (!standaloneClassPickerModalInstance) {
        standaloneClassPickerModalInstance = global.bootstrap.Modal.getOrCreateInstance(el);
      }
      return standaloneClassPickerModalInstance;
    }

    function bindStandaloneScheduleClassPickerList() {
      const listEl = document.getElementById('scheduleClassPickerList');
      const searchEl = document.getElementById('scheduleClassPickerSearch');
      if (!listEl || listEl.dataset.instructorListBound === '1') return;
      listEl.dataset.instructorListBound = '1';
      listEl.addEventListener('click', (event) => {
        if (listEl.dataset.bound === '1') return;
        const item = event.target.closest('.schedule-class-picker-item');
        if (!item) return;
        const classId = clean(item.getAttribute('data-class-id'));
        const picked = standalonePickerItems.find((row) => clean(row?.id) === classId);
        const classLabel = clean(item.getAttribute('data-class-title') || picked?.title || classId);
        const classMeta = {
          classId,
          classLabel,
          lifecycle: picked?.lifecycle || {},
          cycleEndDate: clean(picked?.cycleEndDate || picked?.lifecycle?.cycleEndDate),
          cycleStartDate: clean(picked?.cycleStartDate || picked?.lifecycle?.cycleStartDate),
          registrationMode: clean(picked?.registrationMode || picked?.lifecycle?.registrationMode),
          id: classId,
          title: clean(picked?.title || classLabel)
        };
        if (typeof standalonePickerPickHandler === 'function') {
          const handler = standalonePickerPickHandler;
          standalonePickerPickHandler = null;
          getStandaloneClassPickerModal()?.hide();
          try { handler(classMeta); } catch (err) { console.error(err); }
        }
      });
      searchEl?.addEventListener('input', () => {
        if (listEl.dataset.bound === '1') return;
        const q = clean(searchEl.value).toLowerCase();
        listEl.querySelectorAll('.schedule-class-picker-item').forEach((row) => {
          const hay = clean(row.getAttribute('data-search') || row.textContent).toLowerCase();
          row.classList.toggle('d-none', Boolean(q) && !hay.includes(q));
        });
      });
    }

    async function openStandaloneInstructorClassPicker(options = {}) {
      const flowLabel = clean(options.flowLabel) || 'Teacher classes';
      const person = typeof deps.activeSchedulePerson === 'function' ? deps.activeSchedulePerson() : null;
      if (!person?.id) {
        void deps.uiAlert?.('Load a teacher schedule before continuing.', flowLabel, { icon: 'info' });
        return;
      }
      const loaded = deps.scheduleState?.loadedPersonIds;
      if (loaded && typeof loaded.has === 'function' && !loaded.has(person.id)) {
        void deps.uiAlert?.('Load the schedule first, then try again.', flowLabel, { icon: 'info' });
        return;
      }
      bindStandaloneScheduleClassPickerList();
      const listEl = document.getElementById('scheduleClassPickerList');
      const emptyEl = document.getElementById('scheduleClassPickerEmpty');
      const searchEl = document.getElementById('scheduleClassPickerSearch');
      const subtitleEl = document.getElementById('scheduleClassPickerSubtitle');
      const titleEl = document.getElementById('scheduleClassPickerModalTitle');
      if (!listEl) {
        void deps.uiAlert?.('Class list is not available on this page.', flowLabel, { icon: 'warning' });
        return;
      }
      if (titleEl) {
        titleEl.innerHTML = '<i class="bi bi-easel-fill text-primary me-2" aria-hidden="true"></i>'
          + escapeHtml(clean(options.title) || 'Teacher classes');
      }
      const teacherName = clean(person.name || person.id);
      if (subtitleEl) {
        subtitleEl.textContent = clean(options.subtitle)
          || (teacherName
            ? `Active classes where ${teacherName} is an instructor.`
            : 'Active instructor classes for the selected teacher.');
      }
      listEl.innerHTML = '<div class="schedule-class-picker-loading text-center text-muted"><div class="spinner-border spinner-border-sm text-primary mb-2" role="status" aria-hidden="true"></div><div class="small">Loading classes...</div></div>';
      if (emptyEl) emptyEl.classList.add('d-none');
      if (searchEl) searchEl.value = '';
      standalonePickerPickHandler = typeof options.onClassPicked === 'function' ? options.onClassPicked : null;
      try {
        const items = await fetchInstructorClassesForPerson(person.id);
        standalonePickerItems = items;
        if (!items.length) {
          listEl.innerHTML = '';
          emptyEl?.classList.remove('d-none');
        } else {
          emptyEl?.classList.add('d-none');
          listEl.innerHTML = items.map((item) => renderScheduleClassPickerItem(item)).join('');
        }
        getStandaloneClassPickerModal()?.show();
      } catch (err) {
        standalonePickerPickHandler = null;
        void deps.uiAlert?.(err.message || 'Unable to load classes.', flowLabel, { icon: 'error' });
      }
    }

    function applyTeacherClassPick(person, picked) {
      const classId = clean(picked?.classId || picked?.id);
      if (!classId) return;
      if (typeof deps.syncScheduleActiveClassChipAfterStaging === 'function') {
        deps.syncScheduleActiveClassChipAfterStaging(person.id, picked);
      }
      if (typeof deps.setScheduleActiveClassFilter === 'function') {
        deps.setScheduleActiveClassFilter(classId);
        return;
      }
      global.location.href = `/school/classes/${encodeURIComponent(classId)}/edit`;
    }

    function openTeacherClassesList() {
      const role = clean(typeof deps.selectedScheduleRole === 'function' ? deps.selectedScheduleRole() : '');
      if (role.toLowerCase() !== 'teacher') {
        void deps.uiAlert?.('Choose Teacher as the schedule role, then load a teacher to list their classes.', 'Teacher classes', { icon: 'info' });
        return;
      }
      const person = typeof deps.activeSchedulePerson === 'function' ? deps.activeSchedulePerson() : null;
      if (!person?.id) {
        void deps.uiAlert?.('Load a teacher schedule before listing classes.', 'Teacher classes', { icon: 'info' });
        return;
      }
      const pickerOptions = {
        title: 'Teacher classes',
        flowLabel: 'Teacher classes',
        onClassPicked: (picked) => applyTeacherClassPick(person, picked)
      };
      const integratedPicker = deps.openScheduleClassPickerForEnroll;
      if (deps.canDragCreateSessions === true && typeof integratedPicker === 'function') {
        void integratedPicker({
          ...pickerOptions,
          subtitle: person.name
            ? `Active classes where ${person.name} is an instructor.`
            : ''
        });
        return;
      }
      void openStandaloneInstructorClassPicker(pickerOptions);
    }

    deps.bindCreateClassFromTemplateRail?.(openCreateClassFromTemplateModal);
    deps.bindTeacherClassesRail?.(openTeacherClassesList);
  }

  global.installMasterScheduleCreateClassFromTemplate = installMasterScheduleCreateClassFromTemplate;
})(typeof window !== 'undefined' ? window : globalThis);