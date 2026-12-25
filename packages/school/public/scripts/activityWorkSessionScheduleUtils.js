'use strict';

(function attachActivityWorkSessionScheduleUtils(root) {
  function normalizeClockTime(value) {
    const text = String(value || '').trim();
    return /^\d{2}:\d{2}$/.test(text) ? text : '';
  }

  function clockToMinutes(value) {
    const token = normalizeClockTime(value);
    if (!token) return null;
    const parts = token.split(':').map(Number);
    if (parts.length < 2 || !parts.every(Number.isFinite)) return null;
    return (parts[0] * 60) + parts[1];
  }

  function minutesToClock(totalMinutes) {
    if (!Number.isFinite(totalMinutes)) return '';
    const normalized = ((totalMinutes % (24 * 60)) + (24 * 60)) % (24 * 60);
    const hours = Math.floor(normalized / 60);
    const minutes = normalized % 60;
    return String(hours).padStart(2, '0') + ':' + String(minutes).padStart(2, '0');
  }

  function calculateDurationHours(startTime, endTime) {
    const start = clockToMinutes(startTime);
    const end = clockToMinutes(endTime);
    if (start === null || end === null || end <= start) return 0;
    return Number(((end - start) / 60).toFixed(2));
  }

  function parseLocalDateToken(token) {
    const parts = String(token || '').split('-').map(Number);
    if (parts.length !== 3 || !parts.every(Number.isFinite)) return null;
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function extendEntryTimes(entryStart, entryEnd, reqStart, reqEnd) {
    const startMinutes = [clockToMinutes(entryStart), clockToMinutes(reqStart)].filter((v) => v !== null);
    const endMinutes = [clockToMinutes(entryEnd), clockToMinutes(reqEnd)].filter((v) => v !== null);
    const newStart = startMinutes.length ? Math.min(...startMinutes) : clockToMinutes(reqStart);
    const newEnd = endMinutes.length ? Math.max(...endMinutes) : clockToMinutes(reqEnd);
    if (newStart === null || newEnd === null || newEnd <= newStart) {
      return { valid: false, startTime: '', endTime: '', durationHours: 0, extended: false };
    }
    const startTime = minutesToClock(newStart);
    const endTime = minutesToClock(newEnd);
    const priorStart = normalizeClockTime(entryStart) || startTime;
    const priorEnd = normalizeClockTime(entryEnd) || endTime;
    return {
      valid: true,
      startTime,
      endTime,
      durationHours: calculateDurationHours(startTime, endTime),
      extended: startTime !== priorStart || endTime !== priorEnd
    };
  }

  function entryMatchesSchedule(entry, options) {
    if (typeof options.isBlankEntry === 'function' && options.isBlankEntry(entry)) {
      return { matches: false, reason: 'Blank work session' };
    }
    const dateToken = String(entry?.date || '').trim();
    if (!dateToken) return { matches: false, reason: 'Missing date' };
    const startDate = String(options.startDate || '').trim();
    const endDate = String(options.endDate || '').trim();
    if (startDate && dateToken < startDate) return { matches: false, reason: 'Before start date' };
    if (endDate && dateToken > endDate) return { matches: false, reason: 'After end date' };

    const weekdays = Array.isArray(options.weekdays) ? options.weekdays : [];
    if (weekdays.length) {
      const date = parseLocalDateToken(dateToken);
      if (!date || !weekdays.includes(date.getDay())) {
        return { matches: false, reason: 'Weekday not selected' };
      }
    }

    const exceptions = options.exceptions instanceof Set ? options.exceptions : new Set();
    if (exceptions.has(dateToken)) return { matches: false, reason: 'Exception date' };

    const holidays = options.holidays instanceof Set ? options.holidays : new Set();
    if (options.skipHolidays && holidays.has(dateToken)) {
      return { matches: false, reason: 'School holiday' };
    }

    const status = String(entry?.status || 'posted').trim().toLowerCase();
    const allowedStatuses = options.allowedStatuses instanceof Set ? options.allowedStatuses : new Set(['posted']);
    if (!allowedStatuses.has(status)) return { matches: false, reason: 'Status not selected' };

    if (typeof options.isEntryLocked === 'function' && options.isEntryLocked(entry)) {
      return { matches: false, reason: 'Timesheet locked' };
    }

    return { matches: true, reason: '' };
  }

  function personAlreadyOnEntry(entry, personId) {
    const token = String(personId || '').trim();
    if (!token) return false;
    return (Array.isArray(entry?.assignees) ? entry.assignees : []).some((row) => (
      String(row?.personId || row?.id || '').trim() === token
    ));
  }

  function planAssigneesToExistingEntries(entries, options) {
    const list = Array.isArray(entries) ? entries : [];
    const assignees = Array.isArray(options.assignees) ? options.assignees : [];
    const reqStart = normalizeClockTime(options.reqStartTime);
    const reqEnd = normalizeClockTime(options.reqEndTime);
    const rows = [];
    const patches = [];
    let assigneesAdded = 0;

    list.forEach((entry, entryIndex) => {
      const match = entryMatchesSchedule(entry, options);
      const baseRow = {
        entryIndex,
        entryId: String(entry?.entryId || entry?.id || '').trim(),
        date: String(entry?.date || '').trim(),
        title: String(entry?.title || '').trim() || 'Work session',
        status: String(entry?.status || 'posted').trim().toLowerCase(),
        timeBefore: {
          start: normalizeClockTime(entry?.startTime),
          end: normalizeClockTime(entry?.endTime)
        },
        timeAfter: {
          start: normalizeClockTime(entry?.startTime),
          end: normalizeClockTime(entry?.endTime)
        },
        addedAssignees: [],
        skippedAssignees: [],
        outcome: 'skipped',
        skipReason: match.reason || ''
      };

      if (!match.matches) {
        rows.push(baseRow);
        return;
      }

      if (!assignees.length) {
        baseRow.skipReason = 'No assignees selected';
        rows.push(baseRow);
        return;
      }

      const extended = extendEntryTimes(entry?.startTime, entry?.endTime, reqStart, reqEnd);
      if (!extended.valid) {
        baseRow.skipReason = 'Invalid time range after extension';
        rows.push(baseRow);
        return;
      }

      baseRow.timeAfter = { start: extended.startTime, end: extended.endTime };
      const assigneesToAdd = [];

      assignees.forEach((template) => {
        const personId = String(template?.personId || template?.id || '').trim();
        const personName = String(template?.personName || '').trim();
        if (!personId) return;
        if (typeof options.canAssignPerson === 'function'
          && !options.canAssignPerson(entry, entryIndex, personId)) {
          baseRow.skippedAssignees.push({ personId, personName, reason: 'Scope or exclusion' });
          return;
        }
        if (personAlreadyOnEntry(entry, personId)) {
          baseRow.skippedAssignees.push({ personId, personName, reason: 'Already assigned' });
          return;
        }
        const nextAssignee = {
          ...template,
          personId,
          personName: personName || personId,
          startTime: reqStart || extended.startTime,
          endTime: reqEnd || extended.endTime,
          paidHours: template.paidHoursMode === 'manual'
            ? template.paidHours
            : calculateDurationHours(reqStart || extended.startTime, reqEnd || extended.endTime),
          paidHoursMode: template.paidHoursMode || 'auto'
        };
        assigneesToAdd.push(nextAssignee);
        baseRow.addedAssignees.push({ personId, personName: nextAssignee.personName });
        assigneesAdded += 1;
      });

      if (!assigneesToAdd.length) {
        baseRow.outcome = 'no_assignees_added';
        baseRow.skipReason = 'All selected people skipped';
        rows.push(baseRow);
        return;
      }

      baseRow.outcome = 'updated';
      baseRow.skipReason = '';
      rows.push(baseRow);
      patches.push({
        entryIndex,
        startTime: extended.startTime,
        endTime: extended.endTime,
        durationHours: extended.durationHours,
        assigneesToAdd
      });
    });

    const updated = patches.length;
    const skipped = rows.filter((row) => row.outcome === 'skipped').length;
    const noChange = rows.filter((row) => row.outcome === 'no_assignees_added').length;

    return {
      summary: {
        scanned: list.length,
        updated,
        skipped,
        noChange,
        assigneesAdded
      },
      rows,
      patches
    };
  }

  function applyAssigneePatches(entries, patches) {
    const list = Array.isArray(entries) ? entries : [];
    (Array.isArray(patches) ? patches : []).forEach((patch) => {
      const index = Number(patch?.entryIndex);
      if (!Number.isInteger(index) || !list[index]) return;
      const entry = list[index];
      if (patch.startTime) entry.startTime = patch.startTime;
      if (patch.endTime) entry.endTime = patch.endTime;
      if (patch.durationHours !== undefined && patch.durationHours !== '') {
        entry.durationHours = patch.durationHours;
      }
      const prior = Array.isArray(entry.assignees) ? entry.assignees : [];
      entry.assignees = prior.concat(Array.isArray(patch.assigneesToAdd) ? patch.assigneesToAdd : []);
    });
    return list;
  }

  const api = {
    normalizeClockTime,
    calculateDurationHours,
    extendEntryTimes,
    entryMatchesSchedule,
    planAssigneesToExistingEntries,
    applyAssigneePatches,
    personAlreadyOnEntry
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.ActivityWorkSessionScheduleUtils = api;
}(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : global));