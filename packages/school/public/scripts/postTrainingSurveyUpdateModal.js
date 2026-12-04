'use strict';

(function (global) {
  const API_BASE = '/school/post-training-surveys/api';

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toDatetimeLocalValue(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (!Number.isFinite(d.getTime())) return '';
    return [
      d.getFullYear(),
      pad2(d.getMonth() + 1),
      pad2(d.getDate())
    ].join('-') + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function fromDatetimeLocalValue(value) {
    const raw = String(value || '').trim();
    if (!raw) return new Date().toISOString();
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) return new Date().toISOString();
    return new Date(ms).toISOString();
  }

  function readSelectedChannel() {
    const checked = document.querySelector('input[name="ptsUpdateChannel"]:checked');
    return checked ? String(checked.value || '').trim() : '';
  }

  function emphasizeOutcomeButton(status) {
    const token = String(status || '').toLowerCase();
    const map = {
      in_progress: 'ptsUpdateSaveInProgress',
      completed: 'ptsUpdateSaveCompleted',
      closed: 'ptsUpdateSaveClosed'
    };
    document.querySelectorAll('.pts-update-outcome-btn').forEach((btn) => {
      btn.classList.remove('active', 'btn-warning', 'btn-success', 'btn-secondary');
      if (btn.classList.contains('btn-outline-warning')) btn.classList.add('btn-outline-warning');
      if (btn.classList.contains('btn-outline-success')) btn.classList.add('btn-outline-success');
      if (btn.classList.contains('btn-outline-secondary')) btn.classList.add('btn-outline-secondary');
    });
    const id = map[token];
    const btn = id ? document.getElementById(id) : null;
    if (!btn) return;
    btn.classList.add('active');
    if (token === 'in_progress') {
      btn.classList.remove('btn-outline-warning');
      btn.classList.add('btn-warning');
    } else if (token === 'completed') {
      btn.classList.remove('btn-outline-success');
      btn.classList.add('btn-success');
    } else if (token === 'closed') {
      btn.classList.remove('btn-outline-secondary');
      btn.classList.add('btn-secondary');
    }
  }

  function getModalInstance() {
    const el = document.getElementById('postTrainingSurveyUpdateModal');
    if (!el || !global.bootstrap?.Modal) return null;
    return global.bootstrap.Modal.getOrCreateInstance(el, { backdrop: 'static', focus: true });
  }

  /**
   * @param {object} ctx
   * @param {string} ctx.surveyId
   * @param {string} [ctx.surveyStatus]
   * @param {boolean} [ctx.canEditTimestamp]
   * @param {() => string} [ctx.getActionStateId]
   * @param {(msg: string, type?: string) => Promise<void>} [ctx.showToast]
   * @param {(label: string, detail?: string) => (() => void)} [ctx.beginOperation]
   * @param {(survey: object) => void} [ctx.onSuccess]
   */
  function openSurveyUpdateModal(ctx) {
    const cfg = ctx && typeof ctx === 'object' ? ctx : {};
    const surveyId = String(cfg.surveyId || '').trim();
    if (!surveyId) return;
    const recordedEl = document.getElementById('ptsUpdateRecordedAt');
    const notesEl = document.getElementById('ptsUpdateNotes');
    const hintEl = document.getElementById('ptsUpdateRecordedAtHint');
    if (recordedEl) {
      recordedEl.value = toDatetimeLocalValue(new Date().toISOString());
      const canEdit = cfg.canEditTimestamp === true;
      recordedEl.readOnly = !canEdit;
      recordedEl.disabled = false;
      if (hintEl) {
        hintEl.textContent = canEdit
          ? 'Administrators can adjust when this outreach was recorded.'
          : 'Timestamp is set automatically for assignees.';
      }
    }
    if (notesEl) notesEl.value = '';
    const emailRadio = document.getElementById('ptsUpdateChannelEmail');
    if (emailRadio) emailRadio.checked = true;
    emphasizeOutcomeButton(cfg.surveyStatus || 'in_progress');
    const modalEl = document.getElementById('postTrainingSurveyUpdateModal');
    if (modalEl) modalEl._ptsSurveyUpdateCtx = cfg;
    const modal = getModalInstance();
    modal?.show();
  }

  async function submitUpdate(outcome) {
    const modalEl = document.getElementById('postTrainingSurveyUpdateModal');
    const cfg = modalEl?._ptsSurveyUpdateCtx || {};
    const surveyId = String(cfg.surveyId || '').trim();
    const channel = readSelectedChannel();
    const notes = String(document.getElementById('ptsUpdateNotes')?.value || '').trim();
    const showToast = typeof cfg.showToast === 'function'
      ? cfg.showToast
      : async (msg) => { global.alert(msg); };
    const beginOperation = typeof cfg.beginOperation === 'function'
      ? cfg.beginOperation
      : () => () => {};
    if (!surveyId) return;
    if (!channel) {
      await showToast('Select an update type (email, phone, or meeting).', 'warning');
      return;
    }
    if (!notes) {
      await showToast('Notes are required for a survey update.', 'warning');
      return;
    }
    const endOp = beginOperation('Save update', 'Saving survey update…');
    const buttons = document.querySelectorAll('.pts-update-outcome-btn');
    buttons.forEach((btn) => { btn.disabled = true; });
    try {
      const payload = {
        updateChannel: channel,
        notes,
        outcome: String(outcome || 'in_progress').trim(),
        recordedAt: fromDatetimeLocalValue(document.getElementById('ptsUpdateRecordedAt')?.value),
        actionStateId: typeof cfg.getActionStateId === 'function' ? cfg.getActionStateId() : ''
      };
      const res = await fetch(API_BASE + '/' + encodeURIComponent(surveyId) + '/updates', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-AJAX-Request': 'true'
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status !== 'success') {
        throw new Error(data.message || 'Unable to save survey update.');
      }
      getModalInstance()?.hide();
      if (typeof cfg.onSuccess === 'function') {
        cfg.onSuccess(data.survey);
      } else {
        global.location.reload();
      }
    } catch (err) {
      await showToast(err.message || 'Unable to save survey update.', 'danger');
    } finally {
      endOp();
      buttons.forEach((btn) => { btn.disabled = false; });
    }
  }

  function installSurveyUpdateModal() {
    document.getElementById('ptsUpdateSaveInProgress')?.addEventListener('click', () => {
      void submitUpdate('in_progress');
    });
    document.getElementById('ptsUpdateSaveCompleted')?.addEventListener('click', () => {
      void submitUpdate('completed');
    });
    document.getElementById('ptsUpdateSaveClosed')?.addEventListener('click', () => {
      void submitUpdate('closed');
    });
  }

  global.postTrainingSurveyUpdateModal = {
    install: installSurveyUpdateModal,
    open: openSurveyUpdateModal,
    emphasizeOutcomeButton
  };
})(typeof window !== 'undefined' ? window : globalThis);