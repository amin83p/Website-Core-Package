'use strict';

(function (global) {
  const API_BASE = '/school/post-training-surveys/api';
  const HUB_SEARCH = '/school/student-management/api/students/search';

  let state = {
    studentId: '',
    studentName: '',
    programs: [],
    staffOptions: [],
    staffFilter: ''
  };

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getModal(id) {
    const el = document.getElementById(id);
    if (!el || !global.bootstrap) return null;
    return global.bootstrap.Modal.getOrCreateInstance(el);
  }

  function showToast(message, variant) {
    if (global.schoolMessageUi && typeof global.schoolMessageUi.showToast === 'function') {
      global.schoolMessageUi.showToast(message, variant || 'success');
      return;
    }
    alert(message);
  }

  async function fetchJson(url, options) {
    const res = await fetch(url, options || {});
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.status === 'error') {
      throw new Error(data.message || 'Request failed.');
    }
    return data;
  }

  function clonePrograms(programs) {
    return (Array.isArray(programs) ? programs : []).map((program) => ({
      programId: program.programId,
      programLabel: program.programLabel,
      instructors: (Array.isArray(program.instructors) ? program.instructors : []).map((row) => ({ ...row }))
    }));
  }

  function renderProgramsFixed() {
    const host = document.getElementById('ptsComposerPrograms');
    if (!host) return;
    if (!state.programs.length) {
      host.innerHTML = '<div class="text-muted">No program enrollments found for this student.</div>';
      return;
    }
    host.innerHTML = state.programs.map((program) => {
      const instructors = Array.isArray(program.instructors) ? program.instructors : [];
      const active = instructors.filter((row) => row.included !== false);
      const removed = instructors.filter((row) => row.included === false);
      const activeHtml = active.map((row) => (
        '<div class="d-flex justify-content-between align-items-center border rounded p-2 mb-2">'
        + '<span>' + escapeHtml(row.name || row.key) + '</span>'
        + '<button type="button" class="btn btn-outline-danger btn-sm" data-pts-action="remove" data-program-id="'
        + escapeHtml(program.programId) + '" data-instructor-key="' + escapeHtml(row.key) + '">Remove</button>'
        + '</div>'
      )).join('');
      const removedHtml = removed.length
        ? ('<div class="mt-2 small text-muted">Removed instructors</div>'
          + removed.map((row) => (
            '<div class="d-flex justify-content-between align-items-center border border-dashed rounded p-2 mb-2">'
            + '<span class="text-muted">' + escapeHtml(row.name || row.key) + '</span>'
            + '<button type="button" class="btn btn-outline-secondary btn-sm" data-pts-action="restore" data-program-id="'
            + escapeHtml(program.programId) + '" data-instructor-key="' + escapeHtml(row.key) + '">Add back</button>'
            + '</div>'
          )).join(''))
        : '';
      return (
        '<section class="card border shadow-sm">'
        + '<div class="card-header fw-semibold bg-white">' + escapeHtml(program.programLabel || program.programId) + '</div>'
        + '<div class="card-body">' + (activeHtml || '<div class="text-muted small">No instructors included.</div>') + removedHtml + '</div>'
        + '</section>'
      );
    }).join('');
  }

  function renderAssigneeOptions() {
    const select = document.getElementById('ptsComposerAssignee');
    if (!select) return;
    const filter = String(state.staffFilter || '').trim().toLowerCase();
    const options = (state.staffOptions || []).filter((row) => {
      if (!filter) return true;
      return String(row.name || '').toLowerCase().includes(filter)
        || String(row.personId || '').toLowerCase().includes(filter);
    });
    select.innerHTML = [
      '<option value="">Select staff member…</option>',
      ...options.map((row) => (
        '<option value="' + escapeHtml(row.personId) + '">' + escapeHtml(row.name || row.personId) + '</option>'
      ))
    ].join('');
  }

  function toggleInstructor(programId, instructorKey, included) {
    state.programs = state.programs.map((program) => {
      if (String(program.programId) !== String(programId)) return program;
      return {
        ...program,
        instructors: (program.instructors || []).map((row) => (
          String(row.key) === String(instructorKey) ? { ...row, included } : row
        ))
      };
    });
    renderProgramsFixed();
  }

  function setComposerLoading(isLoading) {
    const loading = document.getElementById('ptsComposerLoading');
    const form = document.getElementById('ptsComposerForm');
    const submitBtn = document.getElementById('ptsComposerSubmit');
    if (loading) loading.classList.toggle('d-none', !isLoading);
    if (form) form.classList.toggle('d-none', isLoading);
    if (submitBtn) submitBtn.disabled = isLoading;
  }

  function setHubLoading(isLoading) {
    const loading = document.getElementById('ptsSurveyHubLoading');
    const content = document.getElementById('ptsSurveyHubContent');
    const error = document.getElementById('ptsSurveyHubError');
    const createBtn = document.getElementById('ptsSurveyPickerCreateAnother');
    if (loading) loading.classList.toggle('d-none', !isLoading);
    if (content) content.classList.toggle('d-none', isLoading);
    if (error) error.classList.add('d-none');
    if (createBtn) createBtn.disabled = isLoading;
  }

  function formatStatusBadge(status, label) {
    const token = String(status || '').toLowerCase();
    const cls = token === 'read' ? 'bg-secondary' : 'bg-primary';
  return '<span class="badge ' + cls + '">' + escapeHtml(label || status || 'New') + '</span>';
  }

  function renderSurveyHubList(surveys) {
    const list = document.getElementById('ptsSurveyPickerList');
    const empty = document.getElementById('ptsSurveyHubEmpty');
    const count = document.getElementById('ptsSurveyHubCount');
    const rows = Array.isArray(surveys) ? surveys : [];
    if (count) count.textContent = String(rows.length);
    if (!list || !empty) return;
    if (!rows.length) {
      list.innerHTML = '';
      list.classList.add('d-none');
      empty.classList.remove('d-none');
      return;
    }
    empty.classList.add('d-none');
    list.classList.remove('d-none');
    list.innerHTML = rows.map((row) => (
      '<button type="button" class="list-group-item list-group-item-action py-3" data-survey-id="' + escapeHtml(row.id) + '">'
      + '<div class="d-flex flex-wrap justify-content-between align-items-start gap-2">'
      + '<div class="fw-semibold font-monospace">' + escapeHtml(row.id) + '</div>'
      + formatStatusBadge(row.status, row.statusLabel)
      + '</div>'
      + '<div class="small text-muted mt-1">Created: ' + escapeHtml(row.createdDateTimeLabel || '—') + '</div>'
      + '<div class="small">Assignee: ' + escapeHtml(row.assigneeNameSnapshot || '—') + '</div>'
      + '<div class="small text-muted">Programs: ' + escapeHtml(String(row.programCount != null ? row.programCount : '—')) + '</div>'
      + '</button>'
    )).join('');
  }

  function showSurveyHubError(message) {
    const loading = document.getElementById('ptsSurveyHubLoading');
    const content = document.getElementById('ptsSurveyHubContent');
    const error = document.getElementById('ptsSurveyHubError');
    if (loading) loading.classList.add('d-none');
    if (content) content.classList.add('d-none');
    if (error) {
      error.textContent = message || 'Unable to load surveys.';
      error.classList.remove('d-none');
    }
  }

  async function ensureStaffOptions() {
    if (state.staffOptions.length) return;
    const data = await fetchJson(API_BASE + '/staff-assignees');
    state.staffOptions = Array.isArray(data.options) ? data.options : [];
    renderAssigneeOptions();
  }

  function persistHubStudentContext(studentId, studentName) {
    const list = document.getElementById('ptsSurveyPickerList');
    if (list) {
      list.dataset.studentId = studentId || '';
      list.dataset.studentName = studentName || '';
    }
    const banner = document.getElementById('ptsSurveyHubStudentBanner');
    if (banner) {
      banner.textContent = studentName
        ? 'Student: ' + studentName + ' (' + studentId + ')'
        : 'Student: ' + studentId;
    }
  }

  async function openSurveyHubForStudent(studentId, studentName) {
    const sid = String(studentId || '').trim();
    const sname = String(studentName || '').trim();
    if (!sid) throw new Error('Student is required.');
    const hubModal = getModal('postTrainingSurveyPickerModal');
    if (!hubModal) return;
    setHubLoading(true);
    const createBtn = document.getElementById('ptsSurveyPickerCreateAnother');
    if (createBtn) createBtn.disabled = true;
    hubModal.show();
    persistHubStudentContext(sid, sname);
    try {
      const data = await fetchJson(API_BASE + '/by-student/' + encodeURIComponent(sid));
      const surveys = Array.isArray(data.surveys) ? data.surveys : [];
      renderSurveyHubList(surveys);
      setHubLoading(false);
      if (createBtn) createBtn.disabled = false;
    } catch (err) {
      showSurveyHubError(err.message || 'Unable to load surveys.');
      if (createBtn) createBtn.disabled = false;
    }
  }

  async function openComposerForStudent(studentId, studentName) {
    state.studentId = String(studentId || '').trim();
    state.studentName = String(studentName || '').trim();
    const composerModal = getModal('postTrainingSurveyComposerModal');
    if (!composerModal) return;
    const hubModal = getModal('postTrainingSurveyPickerModal');
    if (hubModal) hubModal.hide();
    setComposerLoading(true);
    const banner = document.getElementById('ptsComposerStudentBanner');
    if (banner) {
      banner.textContent = state.studentName
        ? 'Student: ' + state.studentName + ' (' + state.studentId + ')'
        : 'Student: ' + state.studentId;
    }
    composerModal.show();
    try {
      const data = await fetchJson(API_BASE + '/planner/' + encodeURIComponent(state.studentId));
      state.programs = clonePrograms(data.payload && data.payload.programs);
      await ensureStaffOptions();
      renderProgramsFixed();
      renderAssigneeOptions();
      setComposerLoading(false);
      const submitBtn = document.getElementById('ptsComposerSubmit');
      if (submitBtn) submitBtn.disabled = false;
    } catch (err) {
      setComposerLoading(false);
      composerModal.hide();
      showToast(err.message || 'Unable to load survey composer.', 'danger');
    }
  }

  async function submitComposer(options) {
    options = options || {};
    const assignee = document.getElementById('ptsComposerAssignee');
    const assigneePersonId = assignee ? String(assignee.value || '').trim() : '';
    if (!state.studentId) throw new Error('Student is required.');
    if (!assigneePersonId) throw new Error('Select a staff assignee.');
    const body = new URLSearchParams();
    body.set('studentId', state.studentId);
    body.set('assigneePersonId', assigneePersonId);
    body.set('programsJson', JSON.stringify(state.programs));
    const data = await fetchJson(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: body.toString()
    });
    showToast('Post training survey created.', 'success');
    const modal = getModal('postTrainingSurveyComposerModal');
    if (modal) modal.hide();
    if (typeof options.onCreated === 'function') {
      options.onCreated(data.survey);
    } else if (data.survey && data.survey.id) {
      global.location.href = '/school/post-training-surveys/' + encodeURIComponent(data.survey.id);
    }
  }

  function openViewerStub(survey) {
    const surveyId = String(survey?.id || survey || '').trim();
    const frame = document.getElementById('ptsSurveyViewerFrame');
    const placeholder = document.getElementById('ptsViewerPlaceholder');
    const detailLink = document.getElementById('ptsViewerOpenDetail');
    const hubModal = getModal('postTrainingSurveyPickerModal');
    if (hubModal) hubModal.hide();
    if (frame) {
      frame.dataset.surveyId = surveyId;
      frame.src = 'about:blank';
      frame.classList.add('d-none');
    }
    if (placeholder) placeholder.classList.remove('d-none');
    if (detailLink) {
      detailLink.href = '/school/post-training-surveys/' + encodeURIComponent(surveyId);
      detailLink.classList.remove('d-none');
    }
    const modal = getModal('postTrainingSurveyViewerModal');
    if (modal) modal.show();
  }

  /** @deprecated use openSurveyHubForStudent */
  function openPicker(surveys, studentId, studentName) {
    persistHubStudentContext(studentId, studentName);
    renderSurveyHubList(surveys);
    setHubLoading(false);
    const hubModal = getModal('postTrainingSurveyPickerModal');
    if (hubModal) hubModal.show();
  }

  async function handleSurveyButtonForStudent(studentId, studentName) {
    await openSurveyHubForStudent(studentId, studentName);
  }

  function bindComposerEvents() {
    const programsHost = document.getElementById('ptsComposerPrograms');
    if (programsHost) {
      programsHost.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-pts-action]');
        if (!btn) return;
        const action = btn.getAttribute('data-pts-action');
        const programId = btn.getAttribute('data-program-id');
        const instructorKey = btn.getAttribute('data-instructor-key');
        if (action === 'remove') toggleInstructor(programId, instructorKey, false);
        if (action === 'restore') toggleInstructor(programId, instructorKey, true);
      });
    }
    const assigneeSearch = document.getElementById('ptsComposerAssigneeSearch');
    if (assigneeSearch) {
      assigneeSearch.addEventListener('input', () => {
        state.staffFilter = assigneeSearch.value;
        renderAssigneeOptions();
      });
    }
    const submitBtn = document.getElementById('ptsComposerSubmit');
    if (submitBtn) {
      submitBtn.addEventListener('click', async () => {
        submitBtn.disabled = true;
        try {
          await submitComposer({
            onCreated: () => {
              void openSurveyHubForStudent(state.studentId, state.studentName);
            }
          });
        } catch (err) {
          showToast(err.message || 'Unable to create survey.', 'danger');
        } finally {
          submitBtn.disabled = false;
        }
      });
    }
    const pickerList = document.getElementById('ptsSurveyPickerList');
    if (pickerList) {
      pickerList.addEventListener('click', (event) => {
        const item = event.target.closest('[data-survey-id]');
        if (!item) return;
        const surveyId = item.getAttribute('data-survey-id');
        openViewerStub({ id: surveyId });
      });
    }
    const createAnother = document.getElementById('ptsSurveyPickerCreateAnother');
    if (createAnother) {
      createAnother.addEventListener('click', async () => {
        const studentId = pickerList?.dataset?.studentId || state.studentId || '';
        const studentName = pickerList?.dataset?.studentName || state.studentName || '';
        if (!studentId) return;
        await openComposerForStudent(studentId, studentName);
      });
    }
  }

  let studentSearchTimer = null;

  function bindStudentSearchModal(onPick) {
    const input = document.getElementById('ptsStudentSearchInput');
    const results = document.getElementById('ptsStudentSearchResults');
    if (!input || !results) return;
    input.addEventListener('input', () => {
      clearTimeout(studentSearchTimer);
      const q = String(input.value || '').trim();
      if (q.length < 3) {
        results.classList.add('d-none');
        results.innerHTML = '';
        return;
      }
      studentSearchTimer = setTimeout(async () => {
        try {
          const data = await fetchJson(HUB_SEARCH + '?q=' + encodeURIComponent(q) + '&limit=12');
          const students = Array.isArray(data.results) ? data.results : [];
          if (!students.length) {
            results.innerHTML = '<li class="list-group-item text-muted">No students found.</li>';
          } else {
            results.innerHTML = students.map((row) => (
              '<li class="list-group-item list-group-item-action" role="button" data-student-id="' + escapeHtml(row.id) + '" data-student-name="' + escapeHtml(row.name || row.displayName || '') + '">'
              + '<div class="fw-semibold">' + escapeHtml(row.name || row.displayName || row.id) + '</div>'
              + '<div class="small text-muted font-monospace">' + escapeHtml(row.id) + '</div>'
              + '</li>'
            )).join('');
          }
          results.classList.remove('d-none');
        } catch (err) {
          results.innerHTML = '<li class="list-group-item text-danger">' + escapeHtml(err.message) + '</li>';
          results.classList.remove('d-none');
        }
      }, 250);
    });
    results.addEventListener('click', async (event) => {
      const item = event.target.closest('[data-student-id]');
      if (!item) return;
      const studentId = item.getAttribute('data-student-id');
      const studentName = item.getAttribute('data-student-name') || '';
      const searchModal = getModal('postTrainingSurveyStudentSearchModal');
      if (searchModal) searchModal.hide();
      if (typeof onPick === 'function') {
        await onPick(studentId, studentName);
      } else {
        await openSurveyHubForStudent(studentId, studentName);
      }
    });
  }

  global.postTrainingSurveyComposer = {
    openComposerForStudent,
    submitComposer,
    openViewerStub,
    openPicker,
    openSurveyHubForStudent,
    handleSurveyButtonForStudent,
    bindComposerEvents,
    bindStudentSearchModal
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindComposerEvents);
  } else {
    bindComposerEvents();
  }
})(window);