(function initPostTrainingSurveyDeliveryDefaultsSettings(global) {
  'use strict';

  const form = document.getElementById('postTrainingSurveyDeliveryDefaultsForm');
  if (!form) return;

  const saveButton = document.getElementById('btnSavePostTrainingSurveyDeliveryDefaults');
  const jsonInput = document.getElementById('postTrainingSurveyDeliveryDefaultsJson');
  const CHANNEL_ORDER = ['email', 'phone', 'in_person'];
  let baselineSnapshot = '';

  function csrfToken() {
    return document.querySelector('meta[name="csrf-token"]')?.content
      || document.querySelector('input[name="_csrf"]')?.value
      || '';
  }

  function showMessage(icon, message) {
    return global.showMessageModal({ title: 'Post Training Survey delivery defaults', icon, message, html: false });
  }

  function readDeliveryMethodsFromForm() {
    return CHANNEL_ORDER.map((channel, sortOrder) => {
      const enabledEl = document.getElementById(`ptsDeliveryDefault_${channel}_enabled`);
      const attemptsEl = document.getElementById(`ptsDeliveryDefault_${channel}_attempts`);
      const maxAttempts = Number(attemptsEl?.value);
      return {
        channel,
        enabled: Boolean(enabledEl?.checked),
        maxAttempts: Number.isFinite(maxAttempts) && maxAttempts >= 0 ? Math.min(99, Math.round(maxAttempts)) : 0,
        sortOrder
      };
    });
  }

  const assigneeSelect = document.getElementById('ptsDeliveryDefaultAssignee');

  function readDefaultAssigneePersonId() {
    return String(assigneeSelect?.value || '').trim();
  }

  function snapshotFormState(methods) {
    return JSON.stringify({
      deliveryMethods: methods,
      defaultAssigneePersonId: readDefaultAssigneePersonId()
    });
  }

  function syncDirtyState() {
    if (!saveButton) return;
    const current = snapshotFormState(readDeliveryMethodsFromForm());
    saveButton.disabled = current === baselineSnapshot;
  }

  function applyPolicyToForm(policy) {
    const rows = Array.isArray(policy?.deliveryMethods) ? policy.deliveryMethods : [];
    const byChannel = new Map(rows.map((row) => [String(row.channel || ''), row]));
    CHANNEL_ORDER.forEach((channel, sortOrder) => {
      const row = byChannel.get(channel) || { enabled: true, maxAttempts: 0, sortOrder };
      const enabledEl = document.getElementById(`ptsDeliveryDefault_${channel}_enabled`);
      const attemptsEl = document.getElementById(`ptsDeliveryDefault_${channel}_attempts`);
      if (enabledEl) enabledEl.checked = row.enabled !== false;
      if (attemptsEl) attemptsEl.value = String(row.maxAttempts ?? 0);
    });
    if (assigneeSelect) assigneeSelect.value = String(policy?.defaultAssigneePersonId || '').trim();
    baselineSnapshot = snapshotFormState(readDeliveryMethodsFromForm());
    syncDirtyState();
  }

  function bindChangeTracking() {
    form.querySelectorAll('.pts-delivery-default-enabled, .pts-delivery-default-attempts').forEach((el) => {
      el.addEventListener('input', syncDirtyState);
      el.addEventListener('change', syncDirtyState);
    });
    assigneeSelect?.addEventListener('change', syncDirtyState);
  }

  baselineSnapshot = snapshotFormState(readDeliveryMethodsFromForm());
  bindChangeTracking();
  syncDirtyState();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (saveButton?.disabled) return;
    const deliveryMethods = readDeliveryMethodsFromForm();
    if (!deliveryMethods.some((row) => row.enabled)) {
      await showMessage('warning', 'Enable at least one delivery method.');
      return;
    }
    if (saveButton) saveButton.disabled = true;
    const body = {
      deliveryMethods,
      defaultAssigneePersonId: readDefaultAssigneePersonId()
    };
    const actionStateId = form.querySelector('input[name="actionStateId"]')?.value || '';
    let focusAfterSave = saveButton;
    try {
      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Ajax-Request': 'true',
        'CSRF-Token': csrfToken(),
        'X-CSRF-Token': csrfToken()
      };
      if (actionStateId) headers['X-Action-State-Id'] = actionStateId;
      const response = await fetch('/school/settings/post-training-survey-delivery-defaults', {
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
      if (!response.ok || data.status !== 'success') throw new Error(data.message || 'Failed to save delivery defaults.');
      applyPolicyToForm(data.policy || { deliveryMethods });
      await showMessage('success', data.message || 'Delivery defaults were updated.');
    } catch (requestError) {
      await showMessage('error', requestError.message || 'Failed to save delivery defaults.');
      syncDirtyState();
    } finally {
      focusAfterSave?.focus();
    }
  });

  async function reloadFromServer() {
    try {
      const response = await fetch('/school/settings/post-training-survey-delivery-defaults', {
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'same-origin'
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.status === 'success' && data.policy) {
        applyPolicyToForm(data.policy);
      }
    } catch (_) { /* initial EJS values remain */ }
  }

  global.PostTrainingSurveyDeliveryDefaultsSettings = {
    syncDirtyState,
    applyPolicyToForm,
    reloadFromServer
  };
})(window);