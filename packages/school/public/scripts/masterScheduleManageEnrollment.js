(function (global) {
  'use strict';

  const EMBED_QUERY = 'smEmbed=1&scheduleEmbed=1&autoValidEnrollment=1';
  const MULTI_CLASS_MESSAGE = 'Select saved sessions from a single class, or clear the selection and choose a class.';

  function installMasterScheduleManageEnrollment(deps) {
    if (!deps || typeof deps !== 'object') return;

    const state = { bound: false };

    function clean(value) {
      return String(value || '').trim();
    }

    function qs(id) {
      return document.getElementById(id);
    }

    function showLoading(message) {
      if (typeof deps.showLoading === 'function') {
        return deps.showLoading({
          title: 'Manage Enrollment',
          note: String(message || 'Opening rolling enrollment…'),
          operation: 'Open rolling enrollment'
        });
      }
      return null;
    }

    function hideLoading(token) {
      if (typeof deps.hideLoading === 'function') {
        deps.hideLoading(token ?? { force: true });
        return;
      }
      if (typeof global.hideLoading === 'function') {
        global.hideLoading(token ?? { force: true });
      }
    }

    function selectionContext() {
      const savedCount = typeof deps.countActiveScheduleSelectedSessions === 'function'
        ? deps.countActiveScheduleSelectedSessions()
        : 0;
      const stagedCount = typeof deps.countActiveDraftSelectedSessions === 'function'
        ? deps.countActiveDraftSelectedSessions()
        : 0;
      if (savedCount > 0 && stagedCount > 0) return { error: 'mixed' };
      if (stagedCount > 0 && savedCount < 1) return { error: 'staged' };
      const events = typeof deps.getSelectedSavedClassSessionEvents === 'function'
        ? deps.getSelectedSavedClassSessionEvents()
        : [];
      if (!Array.isArray(events) || events.length < 1) return { error: 'insufficient' };
      return {
        sessions: events.map((ev) => ({
          sessionId: clean(ev?.sessionId || ev?.id),
          classId: clean(ev?.classId),
          date: clean(ev?.date)
        })).filter((row) => row.sessionId && row.classId)
      };
    }

    function resolveSingleClassId(sessions) {
      const ids = new Set();
      (Array.isArray(sessions) ? sessions : []).forEach((row) => {
        const classId = clean(row?.classId);
        if (classId) ids.add(classId);
      });
      if (!ids.size) return '';
      if (ids.size > 1) return null;
      return [...ids][0];
    }

    function buildRollingEnrollmentEmbedUrl(classId, options) {
      const id = clean(classId);
      if (!id) return '';
      const opts = options && typeof options === 'object' ? options : {};
      let query = EMBED_QUERY;
      if (opts.autoNewEnrollment === true) {
        query += '&autoNewEnrollment=1';
      }
      const programId = clean(opts.programId);
      if (programId) {
        query += `&programId=${encodeURIComponent(programId)}`;
      }
      return `/school/classes/${encodeURIComponent(id)}/rolling-enrollment?${query}`;
    }

    function setEmbedLoadingVisible(visible) {
      const loading = qs('scheduleRollingEnrollmentEmbedLoading');
      if (!loading) return;
      loading.classList.toggle('is-hidden', !visible);
    }

    function clearEmbedFrame() {
      const frame = qs('scheduleRollingEnrollmentEmbedFrame');
      if (!frame) return;
      frame.onload = null;
      frame.removeAttribute('src');
    }

    function openRollingEnrollmentEmbed(classId, title, options) {
      const opts = options && typeof options === 'object' ? options : {};
      const url = buildRollingEnrollmentEmbedUrl(classId, opts);
      const modalEl = qs('scheduleRollingEnrollmentEmbedModal');
      const frame = qs('scheduleRollingEnrollmentEmbedFrame');
      const titleEl = qs('scheduleRollingEnrollmentEmbedModalLabel');
      if (!url || !modalEl || !frame) return Promise.resolve();

      if (titleEl) {
        const defaultTitle = opts.autoNewEnrollment === true ? 'Enroll Student' : 'Rolling enrollment';
        titleEl.textContent = clean(title) || defaultTitle;
      }

      const loadingNote = opts.autoNewEnrollment === true
        ? 'Opening new enrollment…'
        : 'Opening rolling enrollment…';
      const loadingToken = showLoading(loadingNote);
      setEmbedLoadingVisible(true);
      clearEmbedFrame();

      return new Promise((resolve) => {
        const finishOpen = () => {
          setEmbedLoadingVisible(false);
          hideLoading(loadingToken);
          resolve();
        };
        frame.onload = () => {
          frame.onload = null;
          finishOpen();
        };
        deps.showBootstrapModal?.(modalEl);
        frame.src = url;
      });
    }

    async function startManageEnrollmentFromClass() {
      const openPicker = typeof deps.openScheduleClassPickerForEnroll === 'function'
        ? deps.openScheduleClassPickerForEnroll
        : null;
      if (!openPicker) {
        await deps.uiAlert?.('Class picker is unavailable.', 'Manage Enrollment', { icon: 'warning' });
        return;
      }
      openPicker({
        flowLabel: 'Manage Enrollment',
        title: 'Choose class',
        subtitle: 'Choose a class to open rolling enrollment.',
        onClassPicked: async (classMeta) => {
          const classId = clean(classMeta?.classId);
          const classTitle = clean(classMeta?.title || classMeta?.classTitle || classMeta?.name);
          if (!classId) {
            await deps.uiAlert?.('Class is required.', 'Manage Enrollment', { icon: 'warning' });
            return;
          }
          try {
            await openRollingEnrollmentEmbed(classId, classTitle || 'Rolling enrollment');
          } catch (error) {
            await deps.uiAlert?.(error.message || 'Unable to open rolling enrollment.', 'Manage Enrollment', { icon: 'warning' });
          }
        }
      });
    }

    async function openManageFlow() {
      const ctx = selectionContext();
      if (ctx.error === 'mixed') {
        await deps.uiAlert?.('Clear staged session selections before managing saved enrollments.', 'Manage Enrollment', { icon: 'info' });
        return;
      }
      if (ctx.error === 'staged') {
        await deps.uiAlert?.('Save staged sessions before managing enrollments.', 'Manage Enrollment', { icon: 'info' });
        return;
      }
      if (ctx.error === 'insufficient' || !ctx.sessions?.length) {
        await startManageEnrollmentFromClass();
        return;
      }

      const classId = resolveSingleClassId(ctx.sessions);
      if (classId === null) {
        await deps.uiAlert?.(MULTI_CLASS_MESSAGE, 'Manage Enrollment', { icon: 'info' });
        return;
      }
      if (!classId) {
        await deps.uiAlert?.('Select at least one saved class session.', 'Manage Enrollment', { icon: 'info' });
        return;
      }

      try {
        await openRollingEnrollmentEmbed(classId, 'Rolling enrollment');
      } catch (error) {
        await deps.uiAlert?.(error.message || 'Unable to open rolling enrollment.', 'Manage Enrollment', { icon: 'warning' });
      }
    }

    function bindOnce() {
      if (state.bound) return;
      state.bound = true;

      const modalEl = qs('scheduleRollingEnrollmentEmbedModal');
      modalEl?.addEventListener('hidden.bs.modal', () => {
        clearEmbedFrame();
        if (typeof deps.refreshScheduleAfterEnrollmentChange === 'function') {
          void Promise.resolve(deps.refreshScheduleAfterEnrollmentChange()).catch(() => {});
        }
      });
    }

    bindOnce();
    deps.bindManageEnrollmentRail?.(openManageFlow);

    global.openMasterScheduleRollingEnrollmentEmbed = (classId, embedTitle, embedOptions) => {
      return openRollingEnrollmentEmbed(classId, embedTitle, embedOptions);
    };
  }

  global.installMasterScheduleManageEnrollment = installMasterScheduleManageEnrollment;
})(typeof window !== 'undefined' ? window : global);