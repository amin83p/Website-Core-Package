(function (global) {
  'use strict';

  function normalizeSessionCapacityTypeValue(value) {
    const token = String(value || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (token === 'one_on_one' || token === '1_on_1' || token === 'oneonone') return 'one_on_one';
    return 'group';
  }

  function normalizeTargetSessionCountValue(value) {
    const n = Number.parseInt(String(value || '').trim(), 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function normalizeTargetHoursValue(value) {
    const n = Number.parseFloat(String(value || '').trim());
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function normalizeEnrollmentCapMode(value) {
    const token = String(value || '').trim().toLowerCase();
    if (token === 'hour_cap' || token === 'hours' || token === 'by_hours') return 'hour_cap';
    if (token === 'session_cap' || token === 'sessions' || token === 'by_sessions') return 'session_cap';
    if (token === 'date_window' || token === 'end_date' || token === 'by_end_date') return 'date_window';
    return 'hour_cap';
  }

  function roundEnrollmentHours(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n * 100) / 100;
  }

  function computeDurationHoursFromTimes(startTime, endTime) {
    const start = String(startTime || '').trim();
    const end = String(endTime || '').trim();
    if (!start || !end) return 0;
    const [sh, sm] = start.split(':').map(Number);
    const [eh, em] = end.split(':').map(Number);
    if (![sh, sm, eh, em].every((n) => Number.isFinite(n))) return 0;
    const hours = (eh + em / 60) - (sh + sm / 60);
    return hours > 0 ? roundEnrollmentHours(hours) : 0;
  }

  function resolveSessionDurationHours(session = {}) {
    const stored = Number(session?.durationHours);
    if (Number.isFinite(stored) && stored > 0) return roundEnrollmentHours(stored);
    return computeDurationHoursFromTimes(session.startTime || session.start, session.endTime || session.end);
  }

  function sumSelectedSessionHours(sessions = []) {
    const total = (Array.isArray(sessions) ? sessions : []).reduce(
      (sum, row) => sum + resolveSessionDurationHours(row),
      0
    );
    return roundEnrollmentHours(total);
  }

  function countSelectedSessions(sessions = []) {
    return (Array.isArray(sessions) ? sessions : []).length;
  }

  function applyEnrollmentCapModeToSettings(mode, settings = {}, hints = {}) {
    const capMode = normalizeEnrollmentCapMode(mode || settings.enrollmentCapMode || inferGroupEnrollmentMode(settings));
    const next = { ...settings, enrollmentCapMode: capMode };
    const minHours = roundEnrollmentHours(
      hints.minTargetHours != null
        ? normalizeTargetHoursValue(hints.minTargetHours)
        : normalizeTargetHoursValue(next.minTargetHours)
    );
    const minSessions = normalizeTargetSessionCountValue(
      hints.minSessionCount != null ? hints.minSessionCount : next.minSessionCount
    ) || countSelectedSessions(hints.sessions);
    const defaultEndDate = String(hints.defaultEndDate || next.endDate || '').trim();

    if (capMode === 'hour_cap') {
      next.targetSessionCount = '';
      let targetHours = normalizeTargetHoursValue(next.targetHours);
      if (!targetHours) targetHours = minHours;
      if (minHours > 0 && targetHours < minHours) targetHours = minHours;
      next.targetHours = targetHours > 0 ? String(targetHours) : '';
      next.minTargetHours = minHours;
      if (!String(next.endDate || '').trim() && defaultEndDate) next.endDate = defaultEndDate;
    } else if (capMode === 'session_cap') {
      next.targetHours = '';
      let sessionCount = normalizeTargetSessionCountValue(next.targetSessionCount);
      if (!sessionCount) sessionCount = minSessions > 0 ? minSessions : 1;
      if (minSessions > 0 && sessionCount < minSessions) sessionCount = minSessions;
      next.targetSessionCount = String(sessionCount);
      next.minSessionCount = minSessions;
      if (!String(next.endDate || '').trim() && defaultEndDate) next.endDate = defaultEndDate;
    } else {
      next.targetHours = '';
      next.targetSessionCount = '';
      if (defaultEndDate) next.endDate = defaultEndDate;
    }
    return next;
  }

  function buildMasterScheduleEnrollmentSettings(options = {}) {
    const startDate = String(options.startDate || '').trim();
    const endDate = String(options.endDate || '').trim();
    const sessionCapacityType = normalizeSessionCapacityTypeValue(options.sessionCapacityType);
    const sessions = Array.isArray(options.sessions) ? options.sessions : [];
    const minTargetHours = roundEnrollmentHours(
      options.minTargetHours != null && options.minTargetHours !== ''
        ? normalizeTargetHoursValue(options.minTargetHours)
        : sumSelectedSessionHours(sessions)
    );
    const minSessionCount = countSelectedSessions(sessions)
      || normalizeTargetSessionCountValue(options.sessionCount)
      || 0;
    const enrollmentCapMode = normalizeEnrollmentCapMode(options.enrollmentCapMode || 'hour_cap');
    const base = {
      startDate,
      endDate,
      status: String(options.status || 'active').trim(),
      funderType: String(options.funderType || 'self').trim(),
      funderId: String(options.funderId || 'self').trim(),
      claimNumber: String(options.claimNumber || '').trim(),
      claimNumberId: String(options.claimNumberId || '').trim(),
      reasonStart: String(options.reasonStart || '').trim(),
      targetSessionCount: '',
      targetHours: '',
      minTargetHours,
      minSessionCount,
      sessionCapacityType,
      enrollmentCapMode
    };
    if (enrollmentCapMode === 'session_cap') {
      const sessionDefault = minSessionCount > 0 ? minSessionCount : 1;
      base.targetSessionCount = String(
        normalizeTargetSessionCountValue(options.targetSessionCountOverride) || sessionDefault
      );
    } else if (enrollmentCapMode === 'date_window') {
      base.targetHours = '';
      base.targetSessionCount = '';
    } else {
      let targetHours = normalizeTargetHoursValue(options.targetHoursOverride);
      if (!targetHours) targetHours = minTargetHours;
      if (minTargetHours > 0 && targetHours < minTargetHours) targetHours = minTargetHours;
      base.targetHours = targetHours > 0 ? String(targetHours) : '';
    }
    return applyEnrollmentCapModeToSettings(enrollmentCapMode, base, {
      minTargetHours,
      minSessionCount,
      defaultEndDate: endDate,
      sessions
    });
  }

  function groupEnrollmentSettingsFromEntry(entry = {}) {
    const settings = {
      startDate: String(entry.startDate || '').trim(),
      endDate: String(entry.endDate || '').trim(),
      status: String(entry.status || 'active').trim(),
      funderType: String(entry.funderType || 'self').trim(),
      funderId: String(entry.funderId || 'self').trim(),
      claimNumber: String(entry.claimNumber || '').trim(),
      claimNumberId: String(entry.claimNumberId || '').trim(),
      reasonStart: String(entry.reasonStart || '').trim(),
      targetSessionCount: String(entry.targetSessionCount || '').trim(),
      targetHours: String(entry.targetHours || '').trim(),
      sessionCapacityType: normalizeSessionCapacityTypeValue(entry.sessionCapacityType),
      programId: String(entry.programId || '').trim(),
      programRegistrationId: String(entry.programRegistrationId || '').trim()
    };
    settings.enrollmentCapMode = normalizeEnrollmentCapMode(
      entry.enrollmentCapMode || entry.enrollmentMode || inferGroupEnrollmentMode(settings)
    );
    return settings;
  }

  function inferGroupEnrollmentMode(settings = {}) {
    const explicit = normalizeEnrollmentCapMode(settings.enrollmentCapMode);
    if (settings.enrollmentCapMode) return explicit;
    if (normalizeTargetHoursValue(settings.targetHours) > 0) return 'hour_cap';
    if (normalizeTargetSessionCountValue(settings.targetSessionCount) > 0) return 'session_cap';
    return 'date_window';
  }

  function buildGroupEnginePayload(classId, studentId, settings = {}) {
    const normalized = applyEnrollmentCapModeToSettings(
      settings.enrollmentCapMode || inferGroupEnrollmentMode(settings),
      settings,
      {}
    );
    const enrollmentMode = normalizeEnrollmentCapMode(normalized.enrollmentCapMode || inferGroupEnrollmentMode(normalized));
    const programId = String(normalized.programId || settings.programId || '').trim();
    const programRegistrationId = String(
      normalized.programRegistrationId || settings.programRegistrationId || ''
    ).trim();
    const studentEntry = {
      studentId: String(studentId || '').trim(),
      sessionCapacityType: normalizeSessionCapacityTypeValue(normalized.sessionCapacityType)
    };
    if (programId) studentEntry.programId = programId;
    if (programRegistrationId) studentEntry.programRegistrationId = programRegistrationId;
    const payload = {
      classId: String(classId || '').trim(),
      students: [studentEntry],
      enrollmentMode,
      startDate: normalized.startDate,
      endDate: normalized.endDate,
      status: normalized.status,
      funderType: normalized.funderType,
      funderId: normalized.funderId,
      claimNumberId: normalized.claimNumberId,
      claimNumber: normalized.claimNumber,
      reasonStart: normalized.reasonStart,
      sessionCountPolicy: 'all_non_na',
      sessionCapacityType: normalizeSessionCapacityTypeValue(normalized.sessionCapacityType)
    };
    if (programId) payload.programId = programId;
    if (programRegistrationId) payload.programRegistrationId = programRegistrationId;
    if (enrollmentMode === 'session_cap') {
      payload.targetSessionCount = normalizeTargetSessionCountValue(normalized.targetSessionCount);
    } else if (enrollmentMode === 'hour_cap') {
      payload.targetHours = normalizeTargetHoursValue(normalized.targetHours);
    }
    return payload;
  }

  const api = {
    normalizeSessionCapacityTypeValue,
    normalizeTargetSessionCountValue,
    normalizeTargetHoursValue,
    normalizeEnrollmentCapMode,
    computeDurationHoursFromTimes,
    resolveSessionDurationHours,
    sumSelectedSessionHours,
    countSelectedSessions,
    applyEnrollmentCapModeToSettings,
    buildMasterScheduleEnrollmentSettings,
    groupEnrollmentSettingsFromEntry,
    buildGroupEnginePayload,
    inferGroupEnrollmentMode
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  global.RollingEnrollmentGroupClient = api;
})(typeof window !== 'undefined' ? window : global);