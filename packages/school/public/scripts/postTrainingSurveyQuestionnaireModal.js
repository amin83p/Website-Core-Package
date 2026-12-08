'use strict';

(function (global) {
  const API_BASE = '/school/post-training-surveys/api/questionnaire';

  const state = {
    version: 0,
    questions: [],
    selectedIndex: -1
  };

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function newId() {
    return `PTS-Q-${Math.random().toString(36).slice(2, 10).toUpperCase()}${Date.now().toString(36).slice(-4).toUpperCase()}`;
  }

  function answerTypeLabel(type) {
    const map = {
      rating_10: 'Rating 1–10',
      yes_no: 'Yes / No',
      single_choice: 'Single choice',
      text: 'Free text'
    };
    return map[type] || type;
  }

  function defaultQuestion() {
    return {
      id: newId(),
      sortOrder: state.questions.length,
      prompt: '',
      answerType: 'rating_10',
      options: [],
      commentRule: null
    };
  }

  async function fetchJson(url, options) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(options && options.headers ? options.headers : {})
      },
      ...options
    });
    let data = {};
    try {
      data = await res.json();
    } catch (_) {
      data = {};
    }
    if (!res.ok || data.status === 'error') {
      throw new Error(data.message || `Request failed (${res.status})`);
    }
    return data;
  }

  function selectedQuestion() {
    if (state.selectedIndex < 0 || state.selectedIndex >= state.questions.length) return null;
    return state.questions[state.selectedIndex];
  }

  function selectiveOptionsForQuestion(q) {
    if (!q) return [];
    if (q.answerType === 'yes_no') {
      return [
        { value: 'yes', label: 'Yes' },
        { value: 'no', label: 'No' }
      ];
    }
    return Array.isArray(q.options) ? q.options : [];
  }

  function syncList() {
    const body = $('ptsQnrListBody');
    const versionLabel = $('ptsQnrVersionLabel');
    if (versionLabel) versionLabel.textContent = state.version ? `(version ${state.version})` : '(not saved yet)';
    if (!body) return;
    if (!state.questions.length) {
      body.innerHTML = '<div class="text-muted small">No questions yet. Click <strong>Add question</strong> to begin.</div>';
      return;
    }
    body.innerHTML = state.questions.map((row, index) => {
      const active = index === state.selectedIndex ? ' active' : '';
      const prompt = escapeHtml(row.prompt || 'Untitled question');
      const type = escapeHtml(answerTypeLabel(row.answerType));
      return `<button type="button" class="pts-qnr-list-item${active}" data-index="${index}"><div class="flex-grow-1 text-start"><div class="fw-semibold">${prompt}</div><div class="small text-muted">${type}</div></div><span class="badge text-bg-light">#${index + 1}</span></button>`;
    }).join('');
    body.querySelectorAll('.pts-qnr-list-item').forEach((el) => {
      el.addEventListener('click', () => {
        commitEditorToSelected();
        state.selectedIndex = Number.parseInt(el.getAttribute('data-index'), 10);
        renderEditor();
        syncList();
      });
    });
  }

  function commitEditorToSelected() {
    const q = selectedQuestion();
    if (!q) return;
    q.prompt = String($('ptsQnrPrompt')?.value || '').trim();
    q.answerType = String($('ptsQnrAnswerType')?.value || 'rating_10');
    if (q.answerType === 'yes_no') {
      q.options = [
        { value: 'yes', label: 'Yes' },
        { value: 'no', label: 'No' }
      ];
    } else if (q.answerType === 'single_choice') {
      const rows = [];
      document.querySelectorAll('#ptsQnrOptionsList .pts-qnr-option-row').forEach((row) => {
        const label = String(row.querySelector('[data-opt-label]')?.value || '').trim();
        const value = String(row.querySelector('[data-opt-value]')?.value || label).trim().toLowerCase();
        if (label && value) rows.push({ value, label });
      });
      q.options = rows;
    } else {
      q.options = [];
    }
    const commentEnabled = $('ptsQnrCommentEnabled')?.checked === true;
    const mode = String($('ptsQnrCommentMode')?.value || 'optional');
    if (commentEnabled && q.answerType === 'rating_10') {
      const conditionType = String($('ptsQnrRatingConditionType')?.value || 'rating_lt');
      const ratingThreshold = Number.parseInt(String($('ptsQnrRatingThreshold')?.value || ''), 10);
      q.commentRule = {
        enabled: true,
        mode,
        conditionType,
        ratingThreshold: Number.isFinite(ratingThreshold) ? ratingThreshold : 7
      };
    } else if (commentEnabled && (q.answerType === 'yes_no' || q.answerType === 'single_choice')) {
      const whenValues = [];
      document.querySelectorAll('#ptsQnrCommentWhenValues input[type="checkbox"]:checked').forEach((input) => {
        whenValues.push(String(input.value || '').trim());
      });
      q.commentRule = {
        enabled: true,
        whenValues,
        mode,
        conditionType: 'answer_in'
      };
    } else {
      q.commentRule = null;
    }
  }

  function renderOptionsEditor(q) {
    const list = $('ptsQnrOptionsList');
    if (!list) return;
    const options = q.answerType === 'single_choice' && Array.isArray(q.options) && q.options.length
      ? q.options
      : [{ value: 'option_a', label: '' }, { value: 'option_b', label: '' }];
    list.innerHTML = options.map((opt, index) => `
      <div class="pts-qnr-option-row">
        <input type="text" class="form-control form-control-sm" data-opt-label placeholder="Label" value="${escapeHtml(opt.label)}">
        <input type="text" class="form-control form-control-sm" data-opt-value placeholder="Value" value="${escapeHtml(opt.value)}">
        <button type="button" class="btn btn-sm btn-outline-danger" data-remove-opt="${index}"><i class="bi bi-x"></i></button>
      </div>
    `).join('');
    list.querySelectorAll('[data-remove-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.closest('.pts-qnr-option-row')?.remove();
      });
    });
  }

  function renderCommentRuleEditor(q) {
    const wrap = $('ptsQnrCommentRuleWrap');
    const whenWrap = $('ptsQnrCommentWhenWrap');
    const enabled = $('ptsQnrCommentEnabled');
    const valuesEl = $('ptsQnrCommentWhenValues');
    const selectiveWrap = $('ptsQnrSelectiveConditionWrap');
    const ratingWrap = $('ptsQnrRatingConditionWrap');
    const isText = q.answerType === 'text';
    const isSelective = q.answerType === 'yes_no' || q.answerType === 'single_choice';
    const isRating = q.answerType === 'rating_10';
    if (wrap) wrap.classList.toggle('d-none', isText);
    if (isText) return;
    const rule = q.commentRule && q.commentRule.enabled ? q.commentRule : null;
    if (enabled) enabled.checked = Boolean(rule);
    if (whenWrap) whenWrap.classList.toggle('d-none', !enabled?.checked);
    if (selectiveWrap) selectiveWrap.classList.toggle('d-none', !isSelective);
    if (ratingWrap) ratingWrap.classList.toggle('d-none', !isRating);
    const options = selectiveOptionsForQuestion(q);
    if (valuesEl && isSelective) {
      const selected = new Set(rule?.whenValues || []);
      valuesEl.innerHTML = options.map((opt) => {
        const id = `ptsQnrWhen_${escapeHtml(opt.value)}`;
        return `<div class="form-check">
          <input class="form-check-input" type="checkbox" value="${escapeHtml(opt.value)}" id="${id}"${selected.has(opt.value) ? ' checked' : ''}>
          <label class="form-check-label" for="${id}">${escapeHtml(opt.label)}</label>
        </div>`;
      }).join('');
    }
    if (isRating) {
      const typeEl = $('ptsQnrRatingConditionType');
      const thresholdEl = $('ptsQnrRatingThreshold');
      if (typeEl) typeEl.value = rule?.conditionType || 'rating_lt';
      if (thresholdEl) thresholdEl.value = String(rule?.ratingThreshold != null ? rule.ratingThreshold : 7);
    }
    const modeEl = $('ptsQnrCommentMode');
    if (modeEl) modeEl.value = rule?.mode === 'mandatory' ? 'mandatory' : 'optional';
  }

  function renderEditor() {
    const q = selectedQuestion();
    const panel = $('ptsQnrEditorPanel');
    if (!panel) return;
    if (!q) {
      panel.classList.add('opacity-50');
      panel.querySelectorAll('input, textarea, select, button').forEach((el) => { el.disabled = true; });
      return;
    }
    panel.classList.remove('opacity-50');
    panel.querySelectorAll('input, textarea, select, button').forEach((el) => { el.disabled = false; });
    if ($('ptsQnrPrompt')) $('ptsQnrPrompt').value = q.prompt || '';
    if ($('ptsQnrAnswerType')) $('ptsQnrAnswerType').value = q.answerType || 'rating_10';
    const optionsWrap = $('ptsQnrOptionsWrap');
    if (optionsWrap) optionsWrap.classList.toggle('d-none', q.answerType !== 'single_choice');
    renderOptionsEditor(q);
    renderCommentRuleEditor(q);
  }

  function loadQuestionsFromServer(questionnaire) {
    state.version = Number(questionnaire?.version) || 0;
    state.questions = (Array.isArray(questionnaire?.questions) ? questionnaire.questions : []).map((row, index) => ({
      id: row.id || newId(),
      sortOrder: index,
      prompt: row.prompt || '',
      answerType: row.answerType || 'rating_10',
      options: Array.isArray(row.options) ? row.options.map((opt) => ({ ...opt })) : [],
      commentRule: row.commentRule ? { ...row.commentRule, whenValues: [...(row.commentRule.whenValues || [])] } : null
    }));
    state.selectedIndex = state.questions.length ? 0 : -1;
    syncList();
    renderEditor();
  }

  async function loadFromApi() {
    const data = await fetchJson(API_BASE);
    loadQuestionsFromServer(data.questionnaire || {});
  }

  async function saveAll() {
    commitEditorToSelected();
    const questions = state.questions.map((row, index) => ({
      id: row.id,
      sortOrder: index,
      prompt: row.prompt,
      answerType: row.answerType,
      options: row.options,
      commentRule: row.commentRule
    }));
    const hide = global.showLoading
      ? global.showLoading({ title: 'Post Training Survey', operation: 'Save', note: 'Saving survey questions…' })
      : null;
    try {
      const saveRes = await fetch(API_BASE, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ questions })
      });
      let data = {};
      try { data = await saveRes.json(); } catch (_) { data = {}; }
      if (!saveRes.ok || data.status === 'error' || data.status === 'access_required') {
        throw new Error(data.message || `Request failed (${saveRes.status})`);
      }
      loadQuestionsFromServer(data.questionnaire || {});
      if (global.showMessageModal) {
        await global.showMessageModal({
          title: 'Survey questions',
          icon: 'success',
          message: 'Questions saved.',
          buttons: [{ text: 'OK', class: 'btn-primary' }]
        });
      }
    } finally {
      if (typeof hide === 'function') hide();
    }
  }

  function bindEditorEvents() {
    $('ptsQnrAnswerType')?.addEventListener('change', () => {
      const q = selectedQuestion();
      if (!q) return;
      q.answerType = String($('ptsQnrAnswerType').value || 'rating_10');
      if (q.answerType === 'yes_no') {
        q.options = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];
      }
      renderEditor();
    });
    $('ptsQnrCommentEnabled')?.addEventListener('change', () => {
      const whenWrap = $('ptsQnrCommentWhenWrap');
      if (whenWrap) whenWrap.classList.toggle('d-none', !$('ptsQnrCommentEnabled').checked);
    });
    $('ptsQnrAddOptionBtn')?.addEventListener('click', () => {
      const list = $('ptsQnrOptionsList');
      if (!list) return;
      const row = document.createElement('div');
      row.className = 'pts-qnr-option-row';
      row.innerHTML = '<input type="text" class="form-control form-control-sm" data-opt-label placeholder="Label"><input type="text" class="form-control form-control-sm" data-opt-value placeholder="Value"><button type="button" class="btn btn-sm btn-outline-danger"><i class="bi bi-x"></i></button>';
      row.querySelector('button')?.addEventListener('click', () => row.remove());
      list.appendChild(row);
    });
    $('ptsQnrAddBtn')?.addEventListener('click', () => {
      commitEditorToSelected();
      state.questions.push(defaultQuestion());
      state.selectedIndex = state.questions.length - 1;
      syncList();
      renderEditor();
    });
    $('ptsQnrRemoveBtn')?.addEventListener('click', () => {
      if (state.selectedIndex < 0) return;
      state.questions.splice(state.selectedIndex, 1);
      state.selectedIndex = Math.min(state.selectedIndex, state.questions.length - 1);
      syncList();
      renderEditor();
    });
    $('ptsQnrMoveUpBtn')?.addEventListener('click', () => {
      const i = state.selectedIndex;
      if (i <= 0) return;
      commitEditorToSelected();
      const tmp = state.questions[i - 1];
      state.questions[i - 1] = state.questions[i];
      state.questions[i] = tmp;
      state.selectedIndex = i - 1;
      syncList();
      renderEditor();
    });
    $('ptsQnrMoveDownBtn')?.addEventListener('click', () => {
      const i = state.selectedIndex;
      if (i < 0 || i >= state.questions.length - 1) return;
      commitEditorToSelected();
      const tmp = state.questions[i + 1];
      state.questions[i + 1] = state.questions[i];
      state.questions[i] = tmp;
      state.selectedIndex = i + 1;
      syncList();
      renderEditor();
    });
    $('ptsQnrSaveAllBtn')?.addEventListener('click', () => {
      void saveAll().catch((err) => {
        if (global.showMessageModal) {
          void global.showMessageModal({ title: 'Survey questions', icon: 'error', message: err.message, buttons: [{ text: 'OK', class: 'btn-danger' }] });
        } else {
          console.error(err);
        }
      });
    });
  }

  function openModal() {
    const el = $('postTrainingSurveyQuestionnaireModal');
    if (!el || !global.bootstrap?.Modal) return;
    if (global.SchoolModalStack?.mountModalToBody) global.SchoolModalStack.mountModalToBody(el);
    const instance = global.bootstrap.Modal.getOrCreateInstance(el);
    instance.show();
    void loadFromApi().catch((err) => {
      if (global.showMessageModal) {
        void global.showMessageModal({ title: 'Survey questions', icon: 'error', message: err.message, buttons: [{ text: 'OK', class: 'btn-danger' }] });
      }
    });
  }

  function init() {
    bindEditorEvents();
    $('btnPtsSurveyQuestions')?.addEventListener('click', openModal);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  global.postTrainingSurveyQuestionnaireModal = { open: openModal, loadFromApi };
})(typeof window !== 'undefined' ? window : globalThis);