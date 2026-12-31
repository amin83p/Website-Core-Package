'use strict';

(function attachActivityWorkSessionScheduleUtils(root) {
  function normalizeClockTime(value) {
    const token = String(value || '').trim();
    if (!token) return '';
    const match = token.match(/^(\d{1,2}):(\d{2})/);
    if (!match) return '';
    const hh = String(Math.max(0, Math.min(23, Number(match[1] || 0)))).padStart(2, '0');
    const mm = String(Math.max(0, Math.min(59, Number(match[2] || 0)))).padStart(2, '0');
    return `${hh}:${mm}`;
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

  function addDaysIso(iso, days) {
    const parts = String(iso || '').split('-').map(Number);
    if (parts.length !== 3 || !parts.every(Number.isFinite)) return '';
    const date = new Date(parts[0], parts[1] - 1, parts[2]);
    date.setDate(date.getDate() + Number(days || 0));
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function addDurationToTime(startTime, durationHours) {
    const start = clockToMinutes(startTime);
    if (start === null || !Number.isFinite(Number(durationHours))) return '';
    const end = start + Math.round(Number(durationHours) * 60);
    return minutesToClock(end);
  }

  function normalizeWeekdays(weekdays) {
    const set = new Set();
    (Array.isArray(weekdays) ? weekdays : []).forEach((value) => {
      const num = Number(value);
      if (Number.isInteger(num) && num >= 0 && num <= 6) set.add(num);
    });
    return [...set].sort((a, b) => a - b);
  }

  function normalizeStageLimitMode(value) {
    const mode = String(value || 'count').trim();
    if (mode === 'throughDate' || mode === 'weeks') return mode;
    return 'count';
  }

  function clampStageWeekCount(value) {
    return Math.max(1, Math.min(52, Math.round(Number(value) || 4)));
  }

  function resolveStageRangeEndFromOptions(options, anchorDate) {
    const limitMode = normalizeStageLimitMode(options.limitMode);
    if (limitMode === 'throughDate') {
      return String(options.throughDate || options.endDate || '').trim();
    }
    if (limitMode === 'weeks') {
      const weeks = clampStageWeekCount(options.weekCount);
      return addDaysIso(anchorDate, (weeks * 7) - 1);
    }
    return '';
  }

  function listTargetDatesFromStageSchedule(options) {
    const anchorDate = String(options.startDate || options.anchorDate || '').trim();
    const limitMode = normalizeStageLimitMode(options.limitMode);
    const weekdays = normalizeWeekdays(options.weekdays);
    const blocked = options.holidays instanceof Set ? options.holidays : new Set();
    const exceptions = options.exceptions instanceof Set ? options.exceptions : new Set();
    const skipHolidays = options.skipHolidays !== false;
    const startTime = normalizeClockTime(options.startTime);
    const durationHours = Number(options.durationHours || 0);
    if (!anchorDate || !weekdays.length || !startTime || !(durationHours > 0)) return [];

    const endTime = addDurationToTime(startTime, durationHours);
    const reqEnd = normalizeClockTime(options.reqEndTime) || endTime;
    const maxCount = Math.max(1, Math.min(72, Math.round(Number(options.count || 4))));
    let rangeEnd = resolveStageRangeEndFromOptions(options, anchorDate);
    if ((limitMode === 'throughDate' || limitMode === 'weeks') && !rangeEnd) {
      return [];
    }
    if (limitMode === 'count' && !rangeEnd) {
      const weeksSpan = Math.max(2, Math.ceil(maxCount / Math.max(1, weekdays.length)) + 1);
      rangeEnd = addDaysIso(anchorDate, weeksSpan * 7 + 14);
    }
    if (rangeEnd < anchorDate) return [];

    const dates = [];
    let cursor = anchorDate;
    while (cursor && cursor <= rangeEnd) {
      if (limitMode === 'count' && dates.length >= maxCount) break;
      const date = parseLocalDateToken(cursor);
      const dow = date ? date.getDay() : -1;
      const blockedDay = skipHolidays && blocked.has(cursor);
      const exceptionDay = exceptions.has(cursor);
      if (weekdays.includes(dow) && !blockedDay && !exceptionDay) {
        dates.push({
          date: cursor,
          startTime,
          endTime: reqEnd,
          durationHours: calculateDurationHours(startTime, reqEnd) || durationHours
        });
      }
      cursor = addDaysIso(cursor, 1);
    }
    if (limitMode === 'count' && dates.length > maxCount) {
      return dates.slice(0, maxCount);
    }
    return dates;
  }

  function entryStatusRank(entry) {
    const status = String(entry?.status || 'posted').trim().toLowerCase();
    if (status === 'posted') return 0;
    if (status === 'draft') return 1;
    return 9;
  }

  function listEligibleEntriesOnDate(entries, dateToken, options) {
    const personId = String(options.personId || '').trim();
  const allowedStatuses = options.allowedStatuses instanceof Set
      ? options.allowedStatuses
      : new Set(['posted', 'draft']);
    return (Array.isArray(entries) ? entries : [])
      .map((entry, entryIndex) => ({ entry, entryIndex }))
      .filter(({ entry }) => String(entry?.date || '').trim() === dateToken)
      .filter(({ entry, entryIndex }) => {
        const status = String(entry?.status || 'posted').trim().toLowerCase();
        if (!allowedStatuses.has(status)) return false;
        if (typeof options.isEntryLocked === 'function' && options.isEntryLocked(entry)) return false;
        if (personAlreadyOnEntry(entry, personId)) return false;
        if (typeof options.canAssignPerson === 'function'
          && !options.canAssignPerson(entry, entryIndex, personId)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const rank = entryStatusRank(a.entry) - entryStatusRank(b.entry);
        if (rank !== 0) return rank;
        const idA = String(a.entry?.entryId || '').trim();
        const idB = String(b.entry?.entryId || '').trim();
        return idA.localeCompare(idB);
      });
  }

  function pickEligibleEntryOnDate(entries, dateToken, options) {
    return listEligibleEntriesOnDate(entries, dateToken, options)[0] || null;
  }

  function pickBestEntryForAssigneeOnDate(entries, dateToken, slotStart, slotEnd, options) {
    const reqStart = normalizeClockTime(slotStart);
    const reqEnd = normalizeClockTime(slotEnd);
    const candidates = listEligibleEntriesOnDate(entries, dateToken, options);
    for (const candidate of candidates) {
      const { entry } = candidate;
      const extended = extendEntryTimes(entry?.startTime, entry?.endTime, reqStart, reqEnd);
      if (extended.valid) return { ...candidate, extended };
    }
    return null;
  }

  function planPersonAssigneeToActivitySchedule(entries, options) {
    const list = Array.isArray(entries) ? entries : [];
    const personId = String(options.personId || options.assignee?.personId || '').trim();
    const personName = String(options.personName || options.assignee?.personName || personId).trim();
    const reqStart = normalizeClockTime(options.reqStartTime);
    const reqEnd = normalizeClockTime(options.reqEndTime);
    const assigneePaid = options.assigneePaid !== false;
    const targetDates = Array.isArray(options.targetDates) && options.targetDates.length
      ? options.targetDates
      : listTargetDatesFromStageSchedule(options);
    const allowedStatuses = options.allowedStatuses instanceof Set
      ? options.allowedStatuses
      : new Set(['posted', 'draft']);
    const assigneeTemplate = {
      ...(options.assignee && typeof options.assignee === 'object' ? options.assignee : {}),
      personId,
      personName: personName || personId,
      paid: assigneePaid,
      paidHoursMode: options.paidHoursMode || 'auto',
      status: 'attended',
      role: options.role || 'participant',
      roles: options.roles || ['participant']
    };

    const rows = [];
    const patches = [];
    const creates = [];

    targetDates.forEach((slot, slotIndex) => {
      const dateToken = String(slot?.date || slot || '').trim();
      const slotStart = normalizeClockTime(slot?.startTime) || reqStart;
      const slotEnd = normalizeClockTime(slot?.endTime) || reqEnd;
      const baseRow = {
        slotIndex,
        date: dateToken,
        title: String(options.defaultEntryTitle || 'Work session').trim(),
        outcome: 'skipped',
        changeType: 'skipped',
        skipReason: '',
        entryIndex: null,
        entryId: '',
        status: 'draft',
        timeBefore: { start: '', end: '' },
        timeAfter: { start: slotStart, end: slotEnd },
        addedAssignees: [],
        skippedAssignees: []
      };

      if (!dateToken || !slotStart || !slotEnd || calculateDurationHours(slotStart, slotEnd) <= 0) {
        baseRow.skipReason = 'Invalid date or time';
        rows.push(baseRow);
        return;
      }
      if (!personId) {
        baseRow.skipReason = 'Missing person';
        rows.push(baseRow);
        return;
      }

      const pickOptions = {
        personId,
        allowedStatuses,
        isEntryLocked: options.isEntryLocked,
        canAssignPerson: options.canAssignPerson
      };
      const pickedWithExtend = pickBestEntryForAssigneeOnDate(list, dateToken, slotStart, slotEnd, pickOptions);

      const assigneeRow = {
        ...assigneeTemplate,
        personId,
        personName: personName || personId,
        startTime: slotStart,
        endTime: slotEnd,
        paidHours: assigneeTemplate.paidHoursMode === 'manual'
          ? assigneeTemplate.paidHours
          : calculateDurationHours(slotStart, slotEnd)
      };

      if (pickedWithExtend) {
        const { entry, entryIndex, extended } = pickedWithExtend;
        baseRow.entryIndex = entryIndex;
        baseRow.entryId = String(entry?.entryId || '').trim();
        baseRow.title = String(entry?.title || baseRow.title).trim() || baseRow.title;
        baseRow.status = String(entry?.status || 'posted').trim().toLowerCase();
        baseRow.timeBefore = {
          start: normalizeClockTime(entry?.startTime),
          end: normalizeClockTime(entry?.endTime)
        };
        baseRow.timeAfter = { start: extended.startTime, end: extended.endTime };
        baseRow.outcome = 'updated';
        baseRow.changeType = 'updated';
        baseRow.addedAssignees.push({ personId, personName: assigneeRow.personName });
        rows.push(baseRow);
        patches.push({
          entryIndex,
          entryId: baseRow.entryId,
          date: dateToken,
          startTime: extended.startTime,
          endTime: extended.endTime,
          durationHours: extended.durationHours,
          assigneesToAdd: [assigneeRow]
        });
        return;
      }

      baseRow.outcome = 'created';
      baseRow.changeType = 'created';
      baseRow.status = String(options.newEntryStatus || 'draft').trim().toLowerCase();
      baseRow.addedAssignees.push({ personId, personName: assigneeRow.personName });
      rows.push(baseRow);
      creates.push({
        slotIndex,
        date: dateToken,
        title: String(options.defaultEntryTitle || 'Work session').trim() || 'Work session',
        status: baseRow.status,
        startTime: slotStart,
        endTime: slotEnd,
        durationHours: calculateDurationHours(slotStart, slotEnd),
        assignees: [assigneeRow]
      });
    });

    const included = rows.filter((row) => row.outcome === 'updated' || row.outcome === 'created');
    return {
      summary: {
        targetDates: targetDates.length,
        created: creates.length,
        updated: patches.length,
        skipped: rows.filter((row) => row.outcome === 'skipped').length,
        included: included.length
      },
      rows,
      patches,
      creates
    };
  }

  function applyAssigneePlan(entries, plan) {
    let list = Array.isArray(entries) ? entries.slice() : [];
    list = applyAssigneePatches(list, plan?.patches);
    (Array.isArray(plan?.creates) ? plan.creates : []).forEach((create) => {
      list.push({
        entryId: String(create.entryId || '').trim(),
        title: create.title || 'Work session',
        date: create.date,
        startTime: create.startTime,
        endTime: create.endTime,
        durationHours: create.durationHours,
        status: create.status || 'draft',
        assignees: Array.isArray(create.assignees) ? create.assignees.slice() : [],
        location: create.location || '',
        notes: create.notes || ''
      });
    });
    return list;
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
    planPersonAssigneeToActivitySchedule,
    listTargetDatesFromStageSchedule,
    addDurationToTime,
    applyAssigneePlan,
    applyAssigneePatches,
    personAlreadyOnEntry,
    listEligibleEntriesOnDate,
    pickBestEntryForAssigneeOnDate
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.ActivityWorkSessionScheduleUtils = api;
}(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : global));