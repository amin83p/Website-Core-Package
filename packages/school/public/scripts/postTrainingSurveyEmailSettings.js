(function initPostTrainingSurveyEmailSettings(global) {
  'use strict';

  const form = document.getElementById('postTrainingSurveyEmailSettingsForm');
  if (!form) return;

  const enabledInput = document.getElementById('postTrainingSurveyAuthenticationEnabled');
  const fieldInputs = [...document.querySelectorAll('.post-training-survey-auth-field')];
  const fieldsPanel = document.getElementById('postTrainingSurveyAuthenticationFieldsPanel');
  const errorEl = document.getElementById('postTrainingSurveyEmailSettingsError');
  const successEl = document.getElementById('postTrainingSurveyEmailSettingsSuccess');
  const saveButton = document.getElementById('btnSavePostTrainingSurveyEmailSettings');

  function csrfToken() {
    return document.querySelector('meta[name="csrf-token"]')?.content
      || document.querySelector('input[name="_csrf"]')?.value
      || '';
  }

  function setMessage(element, message) {
    if (!element) return;
    element.textContent = message || '';
    element.classList.toggle('d-none', !message);
  }

  function syncFieldsState() {
    const enabled = Boolean(enabledInput?.checked);
    if (fieldsPanel) fieldsPanel.classList.toggle('opacity-50', !enabled);
    fieldInputs.forEach((input) => {
      if (input.disabled && input.dataset.readOnly === '1') return;
      input.disabled = !enabled;
    });
  }

  enabledInput?.addEventListener('change', syncFieldsState);
  syncFieldsState();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setMessage(errorEl, '');
    setMessage(successEl, '');
    if (saveButton) saveButton.disabled = true;
    const fields = enabledInput?.checked
      ? fieldInputs.filter((input) => input.checked).map((input) => input.value)
      : [];
    const body = {
      validityDays: document.getElementById('postTrainingSurveyValidityDays')?.value || '',
      authentication: {
        enabled: Boolean(enabledInput?.checked),
        fields
      }
    };
    const actionStateId = form.querySelector('input[name="actionStateId"]')?.value || '';
    try {
      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Ajax-Request': 'true',
        'CSRF-Token': csrfToken(),
        'X-CSRF-Token': csrfToken()
      };
      if (actionStateId) headers['X-Action-State-Id'] = actionStateId;
      const response = await fetch('/school/settings/post-training-survey-email-settings', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify(body)
      });
      const data = await response.json().catch(() => ({}));
      const nextActionStateId = response.headers.get('X-Action-State-Id') || response.headers.get('x-action-state-id') || '';
      if (nextActionStateId && actionStateId) {
        const stateInput = form.querySelector('input[name="actionStateId"]');
        if (stateInput) stateInput.value = nextActionStateId;
      }
      if (!response.ok) throw new Error(data.message || 'Failed to save Post Training Survey email settings.');
      setMessage(successEl, data.message || 'Post Training Survey email settings were updated.');
    } catch (requestError) {
      setMessage(errorEl, requestError.message || 'Failed to save Post Training Survey email settings.');
    } finally {
      if (saveButton) saveButton.disabled = false;
    }
  });

  global.PostTrainingSurveyEmailSettings = { syncFieldsState };
})(window);
