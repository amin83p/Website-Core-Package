'use strict';

(function (global) {
  const API_BASE = '/school/post-training-surveys/api/questionnaire';
  const LIST_MODAL = 'postTrainingSurveyQuestionnaireModal';
  const EDITOR_MODAL = 'postTrainingSurveyQuestionEditorModal';
  const ANSWER_TYPES = {
    rating_10: 'Rating 1–10',
    yes_no: 'Yes / No',
    single_choice: 'Single choice',
    text: 'Free text'
  };
  const YES_NO_OPTIONS = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];

  const state = {
    questionnaire: null,
    loading: false,
    saving: false,
    showingMessage: false,
    editIndex: -1,
    returnFocus: '',
    refreshAfterEdit: false
  };

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function setHidden(id, hidden) {
    $(id).classList.toggle('d-none', hidden);
  }

  async function fetchQuestionnaire(options = {}) {
    const response = await fetch(API_BASE, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      ...options
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || data?.status !== 'success' || !Array.isArray(data.questionnaire?.questions)) {
      const error = new Error(data?.message || `Questionnaire request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return data.questionnaire;
  }

  function updateListControls() {
    const disabled = !state.questionnaire || state.saving;
    $('ptsQnrAddBtn').disabled = disabled;
    $('ptsQnrListBody').querySelectorAll('[data-action]').forEach((button) => { button.disabled = disabled; });
    setHidden('ptsQnrListBusy', !state.loading && !state.saving);
  }

  function renderList() {
    const { questions = [], version } = state.questionnaire || {};
    $('ptsQnrVersionLabel').textContent = state.questionnaire
      ? (version ? `Version ${version}` : 'No saved version')
      : '';
    const rows = questions.map((question, index) => {
      const answerType = escapeHtml(ANSWER_TYPES[question.answerType] || question.answerType);
      return `
      <tr>
        <td class="text-center text-body-secondary">${index + 1}</td>
        <th scope="row" class="fw-normal">
          <div class="pts-qnr-prompt">${escapeHtml(question.prompt)}</div>
          <div class="d-sm-none small text-body-secondary mt-1">${answerType}</div>
        </th>
        <td class="small d-none d-sm-table-cell">${answerType}</td>
        <td>
          <div class="d-flex flex-column flex-sm-row justify-content-end gap-1">
            <button type="button" class="btn btn-sm btn-outline-primary" data-action="edit" data-index="${index}" aria-label="Edit question ${index + 1}"><i class="bi bi-pencil me-1 d-none d-sm-inline" aria-hidden="true"></i>Edit</button>
            <button type="button" class="btn btn-sm btn-outline-danger" data-action="delete" data-index="${index}" data-no-wait="true" aria-label="Delete question ${index + 1}"><i class="bi bi-trash me-1 d-none d-sm-inline" aria-hidden="true"></i>Delete</button>
          </div>
        </td>
      </tr>`;
    });
    $('ptsQnrListBody').innerHTML = rows.join('');
    updateListControls();
  }

  async function loadFromApi() {
    if (!$(LIST_MODAL) || state.loading || state.saving || state.returnFocus || state.showingMessage) return;
    state.loading = true;
    state.questionnaire = null;
    setHidden('ptsQnrRetryBtn', true);
    renderList();

    let loadError;
    try {
      state.questionnaire = await fetchQuestionnaire();
    } catch (error) {
      loadError = error;
    } finally {
      state.loading = false;
      renderList();
    }
    if (loadError) {
      setHidden('ptsQnrRetryBtn', false);
      await showMessage({ icon: 'error', message: loadError.message }, '#ptsQnrRetryBtn');
    }
    return Boolean(state.questionnaire);
  }

  function setSaving(saving) {
    state.saving = saving;
    $('ptsQnrEditorFields').disabled = saving;
    $('ptsQnrEditorSaveBtn').disabled = saving || state.refreshAfterEdit;
    setHidden('ptsQnrEditorBusy', !saving);
    updateListControls();
  }

  async function saveQuestions(questions) {
    setSaving(true);
    try {
      state.questionnaire = await fetchQuestionnaire({
        method: 'PUT',
        body: JSON.stringify({
          expectedVersion: state.questionnaire.version,
          questions: questions.map((question, sortOrder) => ({ ...question, sortOrder }))
        })
      });
      renderList();
    } finally {
      setSaving(false);
    }
  }

  function getModal(id) {
    return global.bootstrap.Modal.getOrCreateInstance($(id));
  }

  function showModal(id) {
    global.SchoolModalStack?.mountModalToBody($(id));
    getModal(id).show();
  }

  async function showMessage(options, focusSelector) {
    const origin = [LIST_MODAL, EDITOR_MODAL].find((id) => $(id).classList.contains('show'));
    const focused = document.activeElement;
    state.showingMessage = true;
    try {
      // Pause the current modal so Bootstrap can move focus to the shared message.
      if (origin) getModal(origin).hide();
      return await global.showMessageModal({ title: 'Survey questions', html: false, ...options });
    } finally {
      state.showingMessage = false;
      if (origin) showModal(origin);
      if (origin === LIST_MODAL && focusSelector) {
        focusList(focusSelector);
      } else {
        const target = origin && focusSelector ? $(origin).querySelector(focusSelector) : focused;
        if (target?.isConnected && !target.disabled) target.focus();
      }
    }
  }

  function showSavedMessage(message, focusSelector) {
    return showMessage({
      icon: 'success',
      message: `${message} Students with the survey open will need to reload.`
    }, focusSelector);
  }

  function rowAction(action, index) {
    return `[data-action="${action}"][data-index="${index}"]`;
  }

  function focusList(selector) {
    const list = $(LIST_MODAL);
    if (!list.classList.contains('show')) return;
    const button = (selector && list.querySelector(selector)) || $('ptsQnrAddBtn');
    (button.disabled ? list : button).focus();
  }

  // Bootstrap handles focus and scroll locking for one visible modal at a time.
  function returnToList() {
    const selector = state.returnFocus;
    state.returnFocus = '';
    showModal(LIST_MODAL);
    focusList(selector);
  }

  function choiceRow(option = {}) {
    return `<div class="pts-qnr-option-row">
      <input type="text" class="form-control" data-choice-label aria-label="Choice label" placeholder="Label" maxlength="200" value="${escapeHtml(option.label)}">
      <input type="text" class="form-control" data-choice-value aria-label="Choice value (optional)" placeholder="Value" maxlength="80" value="${escapeHtml(option.value)}">
      <button type="button" class="btn btn-outline-secondary" data-remove-choice data-no-wait="true" aria-label="Remove choice">&times;</button>
    </div>`;
  }

  function readChoices() {
    return Array.from($('ptsQnrOptionsList').children, (row) => {
      const label = row.querySelector('[data-choice-label]').value.trim();
      const value = (row.querySelector('[data-choice-value]').value.trim() || label).toLowerCase().slice(0, 80);
      return { label, value };
    }).filter((option) => option.label);
  }

  function checkedAnswers() {
    return Array.from($('ptsQnrCommentWhenValues').querySelectorAll('input:checked'), (input) => input.value);
  }

  function updateCommentAnswers(selected = checkedAnswers()) {
    const type = $('ptsQnrAnswerType').value;
    const options = type === 'yes_no' ? YES_NO_OPTIONS : readChoices();
    $('ptsQnrCommentWhenValues').innerHTML = options.map((option, index) => `
      <div class="form-check">
        <input class="form-check-input" type="checkbox" id="ptsQnrWhen${index}" value="${escapeHtml(option.value)}"${selected.includes(option.value) ? ' checked' : ''}>
        <label class="form-check-label" for="ptsQnrWhen${index}">${escapeHtml(option.label)}</label>
      </div>
    `).join('');
    setHidden('ptsQnrSelectiveConditionWrap', type === 'rating_10' || !options.length);
  }

  function updateEditorVisibility() {
    const type = $('ptsQnrAnswerType').value;
    const hasRating = type === 'rating_10';
    const hasCommentRule = type !== 'text' && $('ptsQnrCommentEnabled').checked;
    setHidden('ptsQnrOptionsWrap', type !== 'single_choice');
    setHidden('ptsQnrCommentRuleWrap', type === 'text');
    setHidden('ptsQnrCommentWhenWrap', !hasCommentRule);
    setHidden('ptsQnrRatingConditionWrap', !hasRating);
    $('ptsQnrRatingThreshold').disabled = !hasRating || !hasCommentRule;
  }

  function openEditor(index = -1) {
    if (state.saving || state.returnFocus || !state.questionnaire) return;
    const { questions } = state.questionnaire;
    const question = questions[index];
    const rule = question?.commentRule;
    state.editIndex = index;
    state.returnFocus = question ? rowAction('edit', index) : '#ptsQnrAddBtn';

    $('ptsQnrEditorForm').reset();
    $('ptsQnrEditorTitle').textContent = question ? 'Edit question' : 'Add question';
    $('ptsQnrPrompt').value = question?.prompt || '';
    $('ptsQnrAnswerType').value = question?.answerType || 'rating_10';
    $('ptsQnrPosition').innerHTML = questions.map((_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
    $('ptsQnrPosition').value = String(index + 1);
    setHidden('ptsQnrPositionWrap', !question || questions.length < 2);

    const options = question?.answerType === 'single_choice' ? question.options : [{}, {}];
    $('ptsQnrOptionsList').innerHTML = options.map(choiceRow).join('');
    $('ptsQnrCommentEnabled').checked = Boolean(rule?.enabled);
    $('ptsQnrCommentMode').value = rule?.mode || 'optional';
    if (rule?.ratingThreshold != null) {
      $('ptsQnrRatingConditionType').value = rule.conditionType;
      $('ptsQnrRatingThreshold').value = rule.ratingThreshold;
    }
    updateCommentAnswers(rule?.whenValues || []);
    updateEditorVisibility();

    getModal(LIST_MODAL).hide();
    showModal(EDITOR_MODAL);
    $('ptsQnrPrompt').focus();
  }

  function invalidQuestion(message, focusSelector) {
    const error = new Error(message);
    error.focusSelector = focusSelector;
    return error;
  }

  function readQuestion() {
    const prompt = $('ptsQnrPrompt').value.trim();
    const answerType = $('ptsQnrAnswerType').value;
    const options = answerType === 'single_choice' ? readChoices() : [];
    if (!prompt) throw invalidQuestion('Enter a question.', '#ptsQnrPrompt');
    if (answerType === 'single_choice' && options.length < 2) {
      throw invalidQuestion('Enter at least two choices.', '[data-choice-label], #ptsQnrAddOptionBtn');
    }

    let commentRule = null;
    if (answerType !== 'text' && $('ptsQnrCommentEnabled').checked) {
      const mode = $('ptsQnrCommentMode').value;
      if (answerType === 'rating_10') {
        const ratingThreshold = $('ptsQnrRatingThreshold').valueAsNumber;
        if (!Number.isInteger(ratingThreshold) || ratingThreshold < 1 || ratingThreshold > 10) {
          throw invalidQuestion('Enter a whole-number rating from 1 to 10.', '#ptsQnrRatingThreshold');
        }
        commentRule = {
          enabled: true,
          mode,
          conditionType: $('ptsQnrRatingConditionType').value,
          ratingThreshold
        };
      } else {
        const whenValues = checkedAnswers();
        if (!whenValues.length) {
          throw invalidQuestion('Select at least one answer that asks for a comment.', '#ptsQnrCommentWhenValues input');
        }
        commentRule = { enabled: true, mode, conditionType: 'answer_in', whenValues };
      }
    }

    return { prompt, answerType, options, commentRule };
  }

  async function saveEditorQuestion(event) {
    event.preventDefault();
    event.stopPropagation();
    if (state.saving || state.showingMessage || state.refreshAfterEdit || !state.returnFocus || !state.questionnaire) return;

    let question;
    try {
      question = readQuestion();
    } catch (error) {
      await showMessage({ icon: 'error', message: error.message }, error.focusSelector);
      return;
    }

    const questions = [...state.questionnaire.questions];
    const index = state.editIndex;
    const position = index < 0 ? questions.length : Number($('ptsQnrPosition').value) - 1;
    if (index >= 0) {
      const [previous] = questions.splice(index, 1);
      question.id = previous.id;
    }
    questions.splice(position, 0, question);

    try {
      await saveQuestions(questions);
    } catch (error) {
      state.refreshAfterEdit = error.status === 409;
      $('ptsQnrEditorSaveBtn').disabled = state.refreshAfterEdit;
      await showMessage({
        icon: state.refreshAfterEdit ? 'warning' : 'error',
        message: state.refreshAfterEdit
          ? 'The questions changed while this form was open. Close it to refresh the list.'
          : error.message
      }, state.refreshAfterEdit ? '#ptsQnrEditorForm .modal-footer [data-bs-dismiss]' : '#ptsQnrEditorSaveBtn');
      return;
    }
    state.returnFocus = rowAction('edit', position);
    getModal(EDITOR_MODAL).hide();
    await showSavedMessage(index < 0 ? 'Question added.' : 'Question updated.');
  }

  async function deleteQuestion(index) {
    if (state.saving || state.returnFocus || !state.questionnaire) return;
    const questions = state.questionnaire.questions;
    const question = questions[index];
    if (!question) return;

    const selector = rowAction('delete', index);
    const answer = await showMessage({
      title: 'Delete question?',
      icon: 'warning',
      message: `Delete “${question.prompt}” from the student survey?`,
      buttons: [{ text: 'Cancel', class: 'btn-outline-secondary' }, { text: 'Delete', class: 'btn-danger' }]
    }, selector);
    if (answer !== 'Delete') return;

    try {
      await saveQuestions(questions.filter((_, rowIndex) => rowIndex !== index));
    } catch (error) {
      if (error.status !== 409) {
        await showMessage({ icon: 'error', message: error.message }, selector);
      } else if (await loadFromApi()) {
        await showMessage({
          icon: 'warning',
          message: 'The questions changed. Review the refreshed list.'
        }, '#ptsQnrAddBtn');
      }
      return;
    }
    await showSavedMessage('Question deleted.', rowAction('edit', Math.min(index, questions.length - 2)));
  }

  function openModal() {
    if (!$(LIST_MODAL) || !global.bootstrap?.Modal || state.showingMessage || state.returnFocus || $(LIST_MODAL).classList.contains('show')) return;
    void loadFromApi();
    showModal(LIST_MODAL);
  }

  function init() {
    if (!$(LIST_MODAL)) return;
    [LIST_MODAL, EDITOR_MODAL].forEach((id) => {
      const modal = $(id);
      modal.addEventListener('hide.bs.modal', (event) => {
        if (state.saving) {
          event.preventDefault();
        } else if (modal.contains(document.activeElement)) {
          document.activeElement.blur();
        }
      });
    });
    $(LIST_MODAL).addEventListener('hidden.bs.modal', () => {
      if (!state.showingMessage && !state.returnFocus) $('btnPtsSurveyQuestions')?.focus();
    });
    $(EDITOR_MODAL).addEventListener('hidden.bs.modal', () => {
      if (state.showingMessage) return;
      const refresh = state.refreshAfterEdit;
      state.refreshAfterEdit = false;
      $('ptsQnrEditorSaveBtn').disabled = false;
      returnToList();
      if (refresh) void loadFromApi().then((loaded) => { if (loaded) focusList('#ptsQnrAddBtn'); });
    });
    $('btnPtsSurveyQuestions')?.addEventListener('click', openModal);
    $('ptsQnrRetryBtn').addEventListener('click', async () => {
      if (await loadFromApi()) focusList('#ptsQnrAddBtn');
    });
    $('ptsQnrAddBtn').addEventListener('click', () => openEditor());
    $('ptsQnrListBody').addEventListener('click', (event) => {
      const button = event.target.closest('[data-action]');
      if (!button) return;
      const index = Number(button.dataset.index);
      if (button.dataset.action === 'edit') openEditor(index);
      if (button.dataset.action === 'delete') void deleteQuestion(index);
    });
    $('ptsQnrAnswerType').addEventListener('change', () => {
      updateCommentAnswers([]);
      updateEditorVisibility();
    });
    $('ptsQnrCommentEnabled').addEventListener('change', updateEditorVisibility);
    $('ptsQnrOptionsList').addEventListener('input', () => updateCommentAnswers());
    $('ptsQnrOptionsList').addEventListener('click', (event) => {
      const remove = event.target.closest('[data-remove-choice]');
      if (remove) {
        remove.closest('.pts-qnr-option-row').remove();
        updateCommentAnswers();
        $('ptsQnrAddOptionBtn').focus();
      }
    });
    $('ptsQnrAddOptionBtn').addEventListener('click', () => {
      const list = $('ptsQnrOptionsList');
      list.insertAdjacentHTML('beforeend', choiceRow());
      list.lastElementChild.querySelector('[data-choice-label]').focus();
    });
    $('ptsQnrEditorForm').addEventListener('submit', saveEditorQuestion);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  global.postTrainingSurveyQuestionnaireModal = { open: openModal, loadFromApi };
})(window);
