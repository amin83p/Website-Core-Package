'use strict';

const schoolDataService = require('./schoolDataService');
const sessionStatusPolicyService = require('./sessionStatusPolicyService');
const attendanceMatrixMetricsService = require('./attendanceMatrixMetricsService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { classifyTimeBand, normalizeDateOnly, TIME_BAND } = require('./finalStatementTimeBandService');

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
  const { ATTENDANCE_STATUS, normalizeStatus, normalizeAttendanceTimingFields, isAbsenceExcused } = attendanceMatrixMetricsService;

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
      const status = normalizeStatus(rosterRow?.status, '');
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
  loadAttendanceMonthsForBand,
  buildMonthlyAttendanceForBand
};