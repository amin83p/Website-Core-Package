'use strict';

const schoolDataService = require('./schoolDataService');
const sessionStatusPolicyService = require('./sessionStatusPolicyService');
const attendanceMatrixMetricsService = require('./attendanceMatrixMetricsService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const {
  classifyTimeBand,
  normalizeDateOnly,
  TIME_BAND,
  ORDERED_BANDS
} = require('./finalStatementTimeBandService');

const ATTENDANCE_PREVIEW_METRICS = [
  { key: 'unexcusedAbsent', label: 'Absent', group: 'unexcusedAbsences' },
  { key: 'acfMorning', label: 'Camera off AM class', group: 'unexcusedAbsences' },
  { key: 'acfAfternoon', label: 'Camera off PM class', group: 'unexcusedAbsences' },
  { key: 'leftEarly', label: 'Left early', group: 'unexcusedAbsences' },
  { key: 'excusedAbsent', label: 'Excused absences', group: 'excusedAbsences' },
  { key: 'unexcusedLate', label: 'Unexcused lates', group: 'unexcusedLates' },
  { key: 'excusedLate', label: 'Excused lates', group: 'excusedLates' }
];

function monthKeyFromDate(dateOnly = '') {
  const token = normalizeDateOnly(dateOnly);
  return token.length >= 7 ? token.slice(0, 7) : '';
}

function emptyMonthCounts() {
  return {
    unexcusedAbsent: 0,
    acfMorning: 0,
    acfAfternoon: 0,
    leftEarly: 0,
    excusedAbsent: 0,
    unexcusedLate: 0,
    excusedLate: 0
  };
}

function buildMonthlyAttendanceForBand({
  classes = [],
  classIds = [],
  personId,
  startDate = '',
  endDate = '',
  statusMap = null
} = {}) {
  const bandStart = normalizeDateOnly(startDate);
  const bandEnd = normalizeDateOnly(endDate);
  const targetPersonId = toPublicId(personId);
  const classIdSet = new Set((Array.isArray(classIds) ? classIds : []).map((id) => toPublicId(id)).filter(Boolean));
  const classRows = (Array.isArray(classes) ? classes : []).filter((row) => classIdSet.has(toPublicId(row?.id)));
  const byMonth = new Map();
  const {
    ATTENDANCE_STATUS,
    normalizeAttendanceStatusForSave,
    normalizeAttendanceTimingFields,
    isAbsenceExcused
  } = attendanceMatrixMetricsService;

  classRows.forEach((classRow) => {
    const classBand = classifyTimeBand(classRow?.title);
    const sessions = Array.isArray(classRow?.sessions) ? classRow.sessions : [];
    sessions.forEach((session) => {
      const sessionDate = normalizeDateOnly(session?.sessionDate || session?.date);
      if (!sessionDate || sessionDate < bandStart || sessionDate > bandEnd) return;
      if (statusMap && sessionStatusPolicyService.shouldExcludeFromAttendanceByMap(statusMap, {
        status: session?.status,
        notes: session?.notes
      })) {
        return;
      }
      const roster = Array.isArray(session?.roster) ? session.roster : [];
      const rosterRow = roster.find((item) => idsEqual(item?.personId, targetPersonId));
      if (!rosterRow) return;
      const rawRosterStatus = rosterRow?.attendance !== undefined ? rosterRow.attendance : rosterRow?.status;
      const status = normalizeAttendanceStatusForSave(rawRosterStatus, '');
      const monthKey = monthKeyFromDate(sessionDate);
      if (!monthKey) return;
      if (!byMonth.has(monthKey)) byMonth.set(monthKey, emptyMonthCounts());
      const bucket = byMonth.get(monthKey);
      const timing = normalizeAttendanceTimingFields(rosterRow);
      const absenceExcused = isAbsenceExcused(rosterRow);

      if (status === ATTENDANCE_STATUS.ABSENT) {
        if (absenceExcused) bucket.excusedAbsent += 1;
        else bucket.unexcusedAbsent += 1;
      } else if (status === ATTENDANCE_STATUS.ACF) {
        if (classBand === TIME_BAND.AFTERNOON) bucket.acfAfternoon += 1;
        else bucket.acfMorning += 1;
      } else if (status === ATTENDANCE_STATUS.EXCUSED) {
        bucket.excusedAbsent += 1;
      } else if (timing.earlyLeaveMinutes > 0) {
        bucket.leftEarly += 1;
      }

      if (timing.lateMinutes > 0 || status === ATTENDANCE_STATUS.LATE) {
        if (timing.lateExcused) bucket.excusedLate += 1;
        else bucket.unexcusedLate += 1;
      }
    });
  });

  return [...byMonth.entries()]
  .sort((left, right) => left[0].localeCompare(right[0]))
  .map(([monthKey, counts]) => ({
    monthKey,
    monthLabel: monthKey,
    ...counts
  }));
}

function parseMonthParts(monthKey = '') {
  const token = String(monthKey || '').trim();
  const match = token.match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]) };
}

function listMonthKeysInRange(startDate = '', endDate = '') {
  const start = normalizeDateOnly(startDate);
  const end = normalizeDateOnly(endDate);
  if (!start || !end || end < start) return [];
  const startKey = monthKeyFromDate(start);
  const endKey = monthKeyFromDate(end);
  if (!startKey || !endKey) return [];
  const startParts = parseMonthParts(startKey);
  const endParts = parseMonthParts(endKey);
  if (!startParts || !endParts) return [];

  const months = [];
  let year = startParts.year;
  let month = startParts.month;
  while (year < endParts.year || (year === endParts.year && month <= endParts.month)) {
    months.push(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

function bandKeyFromSummary(band = {}) {
  return String(band?.band || '').trim().toLowerCase();
}

function isPreviewBandKey(key = '') {
  const token = String(key || '').trim().toLowerCase();
  return token === TIME_BAND.MORNING
    || token === TIME_BAND.AFTERNOON
    || token === TIME_BAND.EVENING;
}

function emptyMonthCellsForBands(activeBands = []) {
  const cells = {};
  (Array.isArray(activeBands) ? activeBands : []).forEach((bandKey) => {
    cells[bandKey] = emptyMonthCounts();
  });
  return cells;
}

function buildAttendancePreview({ bands = [], dateSpan = {} } = {}) {
  const bandRows = Array.isArray(bands) ? bands : [];
  const activeBands = ORDERED_BANDS.filter((bandKey) => {
    const summary = bandRows.find((row) => bandKeyFromSummary(row) === bandKey);
    return summary && Number(summary.enrollmentCount) > 0;
  });

  const months = listMonthKeysInRange(dateSpan.startDate, dateSpan.endDate).map((monthKey) => ({
    monthKey,
    monthLabel: monthKey
  }));

  const cells = {};
  months.forEach(({ monthKey }) => {
    cells[monthKey] = emptyMonthCellsForBands(activeBands);
  });

  bandRows.forEach((band) => {
    const bandKey = bandKeyFromSummary(band);
    if (!isPreviewBandKey(bandKey) || !activeBands.includes(bandKey)) return;
    const monthRows = Array.isArray(band.attendanceMonths) ? band.attendanceMonths : [];
    monthRows.forEach((row) => {
      const monthKey = String(row?.monthKey || row?.monthLabel || '').trim();
      if (!monthKey || !cells[monthKey]) return;
      const bucket = cells[monthKey][bandKey];
      if (!bucket) return;
      ATTENDANCE_PREVIEW_METRICS.forEach(({ key }) => {
        bucket[key] = Number(row?.[key]) || 0;
      });
    });
  });

  return {
    activeBands,
    months,
    metrics: ATTENDANCE_PREVIEW_METRICS,
    cells
  };
}

async function loadAttendanceMonthsForBand(options = {}) {
  const activeOrgId = toPublicId(options.activeOrgId);
  const statusMap = options.statusMap
    || await sessionStatusPolicyService.getStatusMap(activeOrgId, { includeInactive: true });
  let classes = options.classes;
  if (!Array.isArray(classes)) {
    const all = await schoolDataService.fetchAllData('classes', {}, options.reqUser);
    const classIdSet = new Set((options.classIds || []).map((id) => toPublicId(id)).filter(Boolean));
    classes = (Array.isArray(all) ? all : []).filter((row) => classIdSet.has(toPublicId(row?.id)));
  }
  return buildMonthlyAttendanceForBand({
    classes,
    classIds: options.classIds,
    personId: options.personId,
    startDate: options.startDate,
    endDate: options.endDate,
    statusMap
  });
}

module.exports = {
  ATTENDANCE_PREVIEW_METRICS,
  loadAttendanceMonthsForBand,
  buildMonthlyAttendanceForBand,
  listMonthKeysInRange,
  buildAttendancePreview
};