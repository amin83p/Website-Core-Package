(function initPostTrainingSurveyEmailSettings(global) {
  'use strict';

  const form = document.getElementById('postTrainingSurveyEmailSettingsForm');
  if (!form) return;

  const enabledInput = document.getElementById('postTrainingSurveyAuthenticationEnabled');
  const fieldInputs = [...document.querySelectorAll('.post-training-survey-auth-field')];
  const fieldsPanel = document.getElementById('postTrainingSurveyAuthenticationFieldsPanel');
  const minimumInput = document.getElementById('postTrainingSurveyMinimumSwagAverageMark');
  const saveButton = document.getElementById('btnSavePostTrainingSurveyEmailSettings');

  function csrfToken() {
    return document.querySelector('meta[name="csrf-token"]')?.content
      || document.querySelector('input[name="_csrf"]')?.value
      || '';
  }

  function showMessage(icon, message) {
    return global.showMessageModal({ title: 'Post Training Survey settings', icon, message, html: false });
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
    event.stopPropagation();
    if (saveButton?.disabled) return;
    if (saveButton) saveButton.disabled = true;
    const fields = enabledInput?.checked
      ? fieldInputs.filter((input) => input.checked).map((input) => input.value)
      : [];
    const body = {
      validityDays: document.getElementById('postTrainingSurveyValidityDays')?.value || '',
      minimumSwagAverageMark: minimumInput?.value,
      authentication: {
        enabled: Boolean(enabledInput?.checked),
        fields
      }
    };
    const actionStateId = form.querySelector('input[name="actionStateId"]')?.value || '';
    let focusAfterSave = saveButton;
    try {
      if (minimumInput && !minimumInput.validity.valid) {
        focusAfterSave = minimumInput;
        throw new Error('Enter a SWAG minimum from 1 to 10 with up to one decimal place.');
      }
      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Ajax-Request': 'true',
        'CSRF-Token': csrfToken(),
        'X-CSRF-Token': csrfToken()
      };
      if (actionStateId) headers['X-Action-State-Id'] = actionStateId;
      const settingsApiUrl = String(form.dataset.settingsApiUrl || '/school/settings/post-training-survey-email-settings').trim();
      const response = await fetch(settingsApiUrl, {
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
      if (!response.ok || data.status !== 'success') throw new Error(data.message || 'Failed to save Post Training Survey email settings.');
      await showMessage('success', data.message || 'Post Training Survey email settings were updated.');
    } catch (requestError) {
      await showMessage('error', requestError.message || 'Failed to save Post Training Survey email settings.');
    } finally {
      if (saveButton) saveButton.disabled = false;
      focusAfterSave?.focus();
    }
  });

  global.PostTrainingSurveyEmailSettings = { syncFieldsState };
})(window);
