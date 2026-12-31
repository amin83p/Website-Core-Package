(function (global) {
  'use strict';

  const PERIOD_START_TIME = Object.freeze({
    AM: '09:00',
    PM: '13:00',
    EVENING: '17:00'
  });

  function installMasterScheduleGroupClassSessionGeneration(deps) {
    if (!deps || typeof deps !== 'object') return;

    function clean(value) {
      return String(value || '').trim();
    }

    function scheduleCalendarCore() {
      return global.SessionCalendarCore || deps.scheduleCalendarCore || null;
    }

    function addMonthsIso(isoDate, months) {
      const core = scheduleCalendarCore();
      if (core && typeof core.addMonthsIso === 'function') {
        return core.addMonthsIso(isoDate, months);
      }
      const match = clean(isoDate).match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!match) return '';
      const year = Number(match[1]);
      const month = Number(match[2]) - 1;
      const day = Number(match[3]);
      const date = new Date(Date.UTC(year, month + Number(months || 0), day));
      return date.toISOString().slice(0, 10);
    }

    function addOneHourToTime24(time24) {
      const token = clean(time24);
      const match = token.match(/^(\d{1,2}):(\d{2})/);
      if (!match) return '';
      let hours = Number.parseInt(match[1], 10);
      const minutes = Number.parseInt(match[2], 10);
      if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return '';
      hours = (hours + 1) % 24;
      return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
    }

    function resolveDefaultStartDate(result, context) {
      return clean(context?.startDate)
        || clean(result?.cycleStartDate)
        || clean(document.getElementById('masterScheduleViewerConfig')?.dataset?.orgToday)
        || new Date().toISOString().slice(0, 10);
    }

    function resolveStartTime24(context) {
      const period = clean(context?.period).toUpperCase();
      return PERIOD_START_TIME[period] || '13:00';
    }

    function shouldOfferSessionGeneration(result, context) {
      if (result?.isGroupClass !== true && Number(context?.studentCount || result?.studentCount || 0) < 2) {
        return false;
      }
      if (context?.promptSessionGeneration === false) return false;
      if (deps.canDragCreateSessions !== true) return false;
      const person = typeof deps.activeSchedulePerson === 'function' ? deps.activeSchedulePerson() : null;
      return Boolean(clean(person?.id));
    }

    async function promptGenerateSessions(classLabel) {
      const label = clean(classLabel) || 'this class';
      if (typeof deps.uiConfirm === 'function') {
        return deps.uiConfirm(
          `Open Session Creator for <strong>${label}</strong> to plan sessions for the next 6 months?`,
          'Create sessions for class?',
          {
            icon: 'info',
            confirmText: 'Create sessions',
            cancelText: 'Not now',
            confirmClass: 'btn-primary btn-md'
          }
        );
      }
      return global.confirm(`Open Session Creator to plan sessions for the next 6 months for ${label}?`);
    }

    function buildClassMetaFromCreateResult(result) {
      const classId = clean(result?.classId || result?.id);
      return {
        classId,
        classLabel: clean(result?.title) || classId,
        title: clean(result?.title) || classId,
        registrationMode: clean(result?.registrationMode),
        cycleStartDate: clean(result?.cycleStartDate),
        cycleEndDate: clean(result?.cycleEndDate),
        lifecycle: {
          registrationMode: clean(result?.registrationMode),
          cycleStartDate: clean(result?.cycleStartDate),
          cycleEndDate: clean(result?.cycleEndDate)
        }
      };
    }

    function startGroupClassSessionGeneration(result, context) {
      const openSessionCreator = global.openMasterScheduleSessionCreatorModal;
      if (typeof openSessionCreator !== 'function') return;
      const meta = buildClassMetaFromCreateResult(result);
      const classId = clean(meta.classId);
      if (!classId) return;
      const startDate = resolveDefaultStartDate(result, context);
      const endDate = addMonthsIso(startDate, 6);
      const startTime24 = resolveStartTime24(context);
      const label = clean(meta.title) || classId;
      void openSessionCreator({
        knownClass: {
          classId,
          label,
          startTime24,
          endTime24: addOneHourToTime24(startTime24)
        },
        setupDefaults: {
          startDate,
          endDate,
          weekdays: Array.isArray(context?.weekdays) ? context.weekdays : [1, 2, 3, 4],
          skipHolidays: context?.skipHolidays !== false
        }
      });
    }

    async function offerGroupClassSessionGeneration(result, context) {
      if (!shouldOfferSessionGeneration(result, context)) {
        if (typeof deps.uiAlert === 'function') {
          await deps.uiAlert(result?.message || 'Class created.', 'Success', { icon: 'success' });
        }
        return;
      }
      const classLabel = clean(result?.title || result?.classId);
      const accepted = await promptGenerateSessions(classLabel);
      if (!accepted) {
        if (typeof deps.syncScheduleActiveClassChipAfterStaging === 'function') {
          const person = deps.activeSchedulePerson();
          deps.syncScheduleActiveClassChipAfterStaging(person?.id, buildClassMetaFromCreateResult(result));
        }
        if (typeof deps.setScheduleActiveClassFilter === 'function') {
          deps.setScheduleActiveClassFilter(clean(result?.classId || result?.id));
        }
        return;
      }
      startGroupClassSessionGeneration(result, context);
    }

    deps.offerGroupClassSessionGeneration = offerGroupClassSessionGeneration;
    global.offerGroupClassSessionGeneration = offerGroupClassSessionGeneration;
  }

  global.installMasterScheduleGroupClassSessionGeneration = installMasterScheduleGroupClassSessionGeneration;
})(typeof window !== 'undefined' ? window : globalThis);