const schoolDataService = require('./schoolDataService');
const schoolIdentityLookupService = require('./schoolIdentityLookupService');
const classEnrollmentReadService = require('./classEnrollmentReadService');
const attendanceMatrixMetricsService = require('./attendanceMatrixMetricsService');
const matrixRollupService = require('./matrixRollupService');
const attendanceMatrixPolicyModel = require('../../models/school/attendanceMatrixPolicyModel');
const schoolStudentProfileLinkService = require('./schoolStudentProfileLinkService');
const attendanceController = require('../../controllers/school/attendanceController');
const classEnrollmentSessionApplicabilityService = require('./classEnrollmentSessionApplicabilityService');
const studentClaimNumberService = require('./studentClaimNumberService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { runWithConcurrency } = require('../../utils/asyncPool');
const sarExportConfigService = require('./sarExportConfigService');
const studentAttendanceReportClassOrderService = require('./studentAttendanceReportClassOrderService');
const sessionUncompletedNotificationService = require('./sessionUncompletedNotificationService');

function normalizeDateOnly(value = '') {
  const token = String(value || '').trim();
  if (!token) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  const parsed = new Date(token);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

function resolveStudentAttendanceReportEnrollmentStatuses() {
  return classEnrollmentReadService.STUDENT_ATTENDANCE_REPORT_ROSTER_STATUSES;
}

function countSessionsInReportWindow(sessions = [], startDate = '', endDate = '') {
  return studentAttendanceReportClassOrderService.filterSessionsInDateWindow(sessions, startDate, endDate).length;
}

function parseIdList(value = '') {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || '').trim()).filter(Boolean);
  }
  return String(value || '')
    .split(/[,|]/)
    .map((item) => String(item || '').trim())
    .filter(Boolean);
}

function buildDateRangeDays(startDate = '', endDate = '') {
  const start = normalizeDateOnly(startDate);
  const end = normalizeDateOnly(endDate);
  if (!start || !end || end < start) return [];
  const days = [];
  const cursor = new Date(`${start}T00:00:00`);
  const endDateObj = new Date(`${end}T00:00:00`);
  while (cursor <= endDateObj) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

function isActiveAttendanceClass(row = {}) {
  return String(row?.status || '').trim().toLowerCase() === 'active';
}

function classBelongsToActiveOrg(row = {}, activeOrgId = '') {
  const scopedOrgId = String(activeOrgId || '').trim();
  if (!scopedOrgId) return true;
  const rowOrgId = String(row?.orgId || row?.organizationId || row?.schoolOrgId || '').trim();
  if (!rowOrgId) return true;
  return idsEqual(rowOrgId, scopedOrgId);
}

function resolveAttendanceClassDisplayName(classRow = {}, classId = '') {
  const id = String(classId || classRow?.id || '').trim();
  return String(
    classRow?.title
    || classRow?.name
    || classRow?.className
    || classRow?.classLabel
    || id
  ).trim() || id;
}

function registrationModeKeyFromClassRow(classRow = {}) {
  return String(classRow?.registrationMode || '').trim().toLowerCase() === 'rolling'
    ? 'rolling'
    : 'term_based';
}

function recordHasNotes(record = {}) {
  const comments = Array.isArray(record?.comments) ? record.comments : [];
  return Boolean(
    comments.length
    || String(record?.rosterStudentNotes || '').trim()
    || String(record?.excuseRef || '').trim()
  );
}

function countStatusBreakdown(records = []) {
  const { ATTENDANCE_STATUS, isAbsenceExcused, normalizeStatus } = attendanceMatrixMetricsService;
  const counts = {
    present: 0,
    late: 0,
    excused: 0,
    absent: 0,
    acf: 0,
    notApplicable: 0,
    unmarked: 0
  };
  (Array.isArray(records) ? records : []).forEach((record) => {
    const status = normalizeStatus(record?.status, '');
    if (!status) {
      counts.unmarked += 1;
      return;
    }
    if (status === ATTENDANCE_STATUS.PRESENT) counts.present += 1;
    else if (status === ATTENDANCE_STATUS.LATE) counts.late += 1;
    else if (status === ATTENDANCE_STATUS.EXCUSED || isAbsenceExcused(record)) counts.excused += 1;
    else if (status === ATTENDANCE_STATUS.ABSENT) counts.absent += 1;
    else if (status === ATTENDANCE_STATUS.ACF) counts.acf += 1;
    else if (status === ATTENDANCE_STATUS.NOT_APPLICABLE) counts.notApplicable += 1;
  });
  return counts;
}

function countMonitoringAttendance(records, excuseMarksVisible) {
  const { ATTENDANCE_STATUS, isAbsenceExcused, normalizeAttendanceTimingFields, normalizeStatus } = attendanceMatrixMetricsService;
  const counts = {
    present: 0, late: 0, lateExcused: 0, leftEarly: 0, leftEarlyExcused: 0,
    absent: 0, absentExcused: 0, acf: 0, acfExcused: 0, notApplicable: 0, unmarked: 0
  };
  for (const record of records) {
    const status = normalizeStatus(record?.status, '');
    switch (status) {
      case ATTENDANCE_STATUS.PRESENT:
      case ATTENDANCE_STATUS.LATE: {
        const timing = normalizeAttendanceTimingFields(record);
        if (status === ATTENDANCE_STATUS.PRESENT) counts.present += 1;
        if (record.expectedForSession !== true) break;
        if (timing.lateMinutes > 0 || (status === ATTENDANCE_STATUS.LATE && timing.earlyLeaveMinutes === 0)) counts.late += 1;
        if (timing.lateExcused) counts.lateExcused += 1;
        if (timing.earlyLeaveMinutes > 0) counts.leftEarly += 1;
        if (timing.earlyLeaveExcused) counts.leftEarlyExcused += 1;
        break;
      }
      case ATTENDANCE_STATUS.EXCUSED:
      case ATTENDANCE_STATUS.ABSENT:
        counts.absent += 1;
        if (status === ATTENDANCE_STATUS.EXCUSED || isAbsenceExcused(record)) counts.absentExcused += 1;
        break;
      case ATTENDANCE_STATUS.ACF:
        counts.acf += 1;
        if (isAbsenceExcused(record)) counts.acfExcused += 1;
        break;
      case ATTENDANCE_STATUS.NOT_APPLICABLE:
        counts.notApplicable += 1;
        break;
      case '':
        counts.unmarked += 1;
        break;
    }
  }
  if (excuseMarksVisible === false) {
    counts.lateExcused = null;
    counts.leftEarlyExcused = null;
    counts.absentExcused = null;
    counts.acfExcused = null;
  }
  return counts;
}

function serializeAttendanceComment(comment = {}) {
  if (!comment) return null;
  if (typeof comment === 'string') {
    return {
      authorName: '',
      authorEmail: '',
      text: String(comment).trim(),
      timestamp: '',
      mentions: [],
      attachment: null
    };
  }
  if (typeof comment !== 'object') return null;
  return {
    authorName: String(comment.authorName || '').trim(),
    authorEmail: String(comment.authorEmail || '').trim(),
    text: String(comment.text || comment.body || '').trim(),
    timestamp: String(comment.timestamp || comment.createdAt || comment.createDateTime || '').trim(),
    mentions: (Array.isArray(comment.mentions) ? comment.mentions : []).map((mention) => ({
      id: String(mention?.id || '').trim(),
      name: String(mention?.name || '').trim(),
      email: String(mention?.email || '').trim()
    })).filter((mention) => mention.id || mention.name),
    attachment: comment.attachment && typeof comment.attachment === 'object' ? comment.attachment : null
  };
}

function serializeAttendanceAttachment(attachment = null) {
  if (!attachment || typeof attachment !== 'object') return null;
  return {
    name: String(attachment.name || attachment.originalName || '').trim(),
    url: String(
      attachment.dataUrl
      || attachment.url
      || attachment.uploadUrl
      || attachment.storagePath
      || attachment.path
      || ''
    ).trim()
  };
}

function buildClassDayCells(days = [], rollupRecords = []) {
  const recordByDate = new Map();
  (Array.isArray(rollupRecords) ? rollupRecords : []).forEach((record) => {
    const date = normalizeDateOnly(record?.date);
    if (!date || recordByDate.has(date)) return;
    recordByDate.set(date, record);
  });

  return days.map((date) => {
    const record = recordByDate.get(date) || null;
    if (!record) {
      return {
        date,
        hasSession: false,
        sessionId: '',
        status: '',
        notesExist: false
      };
    }
    const sessionId = String(record?.sessionId || '').trim();
    const comments = (Array.isArray(record?.comments) ? record.comments : [])
      .map((comment) => serializeAttendanceComment(comment))
      .filter(Boolean);
    return {
      date,
      hasSession: true,
      sessionId,
      status: String(record?.status || '').trim(),
      applicability: String(record?.applicability || '').trim(),
      withinEnrollmentWindow: record?.withinEnrollmentWindow !== false,
      enrollmentWindowReason: String(record?.enrollmentWindowReason || '').trim(),
      hasApprovedLeave: Boolean(record?.hasApprovedLeave),
      expectedForSession: record?.expectedForSession !== false,
      lateMinutes: Number(record?.lateMinutes) || 0,
      earlyLeaveMinutes: Number(record?.earlyLeaveMinutes) || 0,
      attendanceArrivalTime: String(record?.attendanceArrivalTime || '').trim(),
      attendanceLeaveTime: String(record?.attendanceLeaveTime || '').trim(),
      breakLateMinutes: Math.max(0, Math.floor(Number(record?.breakLateMinutes) || 0)),
      breakEarlyLeaveMinutes: Math.max(0, Math.floor(Number(record?.breakEarlyLeaveMinutes) || 0)),
      lateExcused: Boolean(record?.lateExcused),
      earlyLeaveExcused: Boolean(record?.earlyLeaveExcused),
      absenceExcused: Boolean(record?.absenceExcused),
      excuseRef: String(record?.excuseRef || '').trim(),
      excuseAttachment: serializeAttendanceAttachment(record?.excuseAttachment),
      rosterStudentNotes: String(record?.rosterStudentNotes || '').trim(),
      sessionLocked: Boolean(record?.sessionLocked),
      attendanceEditLocked: Boolean(record?.attendanceEditLocked),
      enrollmentNaLock: Boolean(record?.enrollmentNaLock),
      scheduledMinutes: Number(record?.scheduledMinutes) || 0,
      comments,
      notesExist: recordHasNotes(record)
    };
  });
}

function initStudentRow({ personId, name, studentRecordId }) {
  return {
    personId,
    studentRecordId,
    name,
    summary: {
      present: 0,
      late: 0,
      excused: 0,
      absent: 0,
      acf: 0,
      notApplicable: 0,
      rollupPercent: null,
      notesExist: false
    },
    classes: [],
    _rollupRecords: []
  };
}

function computeAttendanceRollupSummary(rollupRecords = [], classData = {}, orgPolicyCatalog = {}) {
  const personId = 'rollup';
  const rollups = matrixRollupService.summarizeAttendanceRollupsForStudents(
    [{ personId, _rollupRecords: rollupRecords }],
    { classData, orgPolicyCatalog }
  );
  return rollups[personId] || attendanceMatrixMetricsService.computeStudentMatrixSummary(
    rollupRecords,
    classData,
    orgPolicyCatalog
  );
}

function finalizeStudentSummary(studentRow = {}, orgPolicyCatalog = {}, { summaryOnly = false } = {}) {
  const rollupRecords = Array.isArray(studentRow._rollupRecords) ? studentRow._rollupRecords : [];
  const matrixSummary = computeAttendanceRollupSummary(rollupRecords, {}, orgPolicyCatalog);
  if (summaryOnly) {
    return {
      studentRecordId: studentRow.studentRecordId,
      name: studentRow.name,
      counts: countMonitoringAttendance(rollupRecords, studentRow.excuseMarksVisible),
      attendancePercent: matrixSummary.performancePercent,
      eligibleSessions: matrixSummary.totalEligibleSessions,
      attendanceCredit: (matrixSummary.performancePercentRaw || 0) * matrixSummary.totalEligibleSessions / 100
    };
  }
  const breakdown = countStatusBreakdown(rollupRecords);
  studentRow.summary = {
    present: breakdown.present,
    late: breakdown.late,
    excused: breakdown.excused,
    absent: breakdown.absent,
    acf: breakdown.acf,
    notApplicable: breakdown.notApplicable,
    rollupPercent: matrixSummary.performancePercent,
    totalPresentSessions: matrixSummary.totalPresentSessions,
    totalAbsentSessions: matrixSummary.totalAbsentSessions,
    totalNotApplicableSessions: matrixSummary.totalNotApplicableSessions,
    notesExist: rollupRecords.some((record) => recordHasNotes(record))
  };
  delete studentRow._rollupRecords;
  studentRow.classes = studentAttendanceReportClassOrderService.sortStudentAttendanceReportClasses(studentRow.classes);
  return studentRow;
}

async function resolveSelectedStudents(req, studentIds = [], { orgStudentRecordsOnly = false } = {}) {
  const routeAccessContext = schoolDataService.buildRouteAccessContext(req);
  const students = await schoolDataService.fetchAllData('students', {}, req.user, routeAccessContext);
  const studentRows = (Array.isArray(students) ? students : []).filter((student) => (
    !orgStudentRecordsOnly || idsEqual(student.orgId, req.user?.activeOrgId)
  ));
  const studentById = new Map(
    studentRows.map((row) => [String(row?.id || '').trim(), row]).filter(([id]) => id)
  );
  const personToStudentMap = schoolStudentProfileLinkService.buildPersonIdToStudentRecordIdMap(
    studentRows,
    String(req.user?.activeOrgId || '').trim()
  );

  const persons = await schoolIdentityLookupService.listSchoolPersonRecords({
    reqUser: req.user,
    requireSchoolRole: false,
    query: { limit: 2000 }
  }).then((payload) => payload.allRows || payload.rows || []);
  const personById = new Map(
    (Array.isArray(persons) ? persons : [])
      .map((row) => [String(row?.id || '').trim(), row])
      .filter(([id]) => id)
  );

  const selected = [];
  const seenPersonIds = new Set();
  studentIds.forEach((rawId) => {
    const token = String(rawId || '').trim();
    if (!token) return;
    let studentRecord = studentById.get(token) || null;
    let personId = '';
    if (studentRecord) {
      personId = String(studentRecord?.personId || '').trim();
    } else if (!orgStudentRecordsOnly && personById.has(token)) {
      personId = token;
      const studentRecordId = schoolStudentProfileLinkService.resolveStudentRecordId({
        personId,
        personToStudentMap
      });
      studentRecord = studentById.get(String(studentRecordId || '').trim()) || null;
    }
    if (!personId) return;
    if (seenPersonIds.has(personId)) return;
    seenPersonIds.add(personId);
    const person = personById.get(personId) || {};
    const firstName = String(person?.name?.first || studentRecord?.firstName || '').trim();
    const lastName = String(person?.name?.last || studentRecord?.lastName || '').trim();
    const name = `${firstName} ${lastName}`.trim() || String(person?.displayName || token).trim();
    selected.push({
      personId,
      studentRecordId: String(studentRecord?.id || personToStudentMap.get(personId) || '').trim(),
      name,
      ...(orgStudentRecordsOnly ? { publicIdLabel: String(studentRecord.customStudentId || studentRecord.id) } : {})
    });
  });
  return selected;
}

async function buildStudentAttendanceReportPayload(req, options = {}) {
  const summaryOnly = options.summaryOnly === true;
  const query = req?.query && typeof req.query === 'object' ? req.query : {};
  const startDate = normalizeDateOnly(query.startDate || options.startDate);
  const endDate = normalizeDateOnly(query.endDate || options.endDate);
  const studentIds = parseIdList(query.studentIds || query.personIds || options.studentIds);

  if (!startDate || !endDate) {
    throw new Error('Start date and end date are required.');
  }
  if (endDate < startDate) {
    throw new Error('End date must be on or after start date.');
  }
  if (!studentIds.length) {
    throw new Error('Select at least one student.');
  }

  const days = summaryOnly ? [] : buildDateRangeDays(startDate, endDate);
  const activeOrgId = String(req.user?.activeOrgId || '').trim();
  const routeAccessContext = schoolDataService.buildRouteAccessContext(req);
  const selectedStudents = await resolveSelectedStudents(req, studentIds, { orgStudentRecordsOnly: summaryOnly });
  if (!selectedStudents.length) {
    if (summaryOnly) return { students: [] };
    throw new Error('No matching students were found for the current selection.');
  }

  const selectedStudentIdSet = new Set(
    selectedStudents.map((row) => String(row.studentRecordId || '').trim()).filter(Boolean)
  );
  const selectedPersonIdSet = new Set(selectedStudents.map((row) => row.personId));
  const studentMap = new Map(
    selectedStudents.map((row) => [row.personId, initStudentRow(row)])
  );

  const classes = await schoolDataService.fetchAllData('classes', {}, req.user, routeAccessContext);
  const activeClasses = (Array.isArray(classes) ? classes : [])
    .filter((row) => classBelongsToActiveOrg(row, activeOrgId))
    .filter(isActiveAttendanceClass);

  const orgPolicyCatalog = await attendanceMatrixPolicyModel.getPolicyCatalogForOrg(activeOrgId);
  const canonicalStatuses = resolveStudentAttendanceReportEnrollmentStatuses();

  const { matchesByClassId } = await classEnrollmentReadService.listClassStudentMatchesForReportWindow({
    reqUser: req.user,
    activeOrgId,
    startDate,
    endDate,
    selectedStudentRecordIds: [...selectedStudentIdSet],
    canonicalStatuses
  });

  const classRowById = new Map(
    activeClasses.map((classRow) => [String(classRow?.id || '').trim(), classRow])
  );

  const matrixJobs = [];
  matchesByClassId.forEach((matchedStudentIdSet, classId) => {
    const classRow = classRowById.get(classId);
    if (!classRow) return;
    const matchedStudentIds = [...matchedStudentIdSet].filter((studentId) => selectedStudentIdSet.has(studentId));
    if (!matchedStudentIds.length) return;
    const matchedPersonIds = selectedStudents
      .filter((row) => matchedStudentIds.includes(String(row.studentRecordId || '').trim()))
      .map((row) => row.personId)
      .filter((personId) => selectedPersonIdSet.has(personId));
    if (!matchedPersonIds.length) return;
    matrixJobs.push({ classRow, classId, matchedPersonIds });
  });

  const matrixConcurrency = sarExportConfigService.getExportConcurrency();
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const matrixTotal = matrixJobs.length;
  let matrixProcessed = 0;
  if (onProgress) {
    onProgress({ processed: 0, total: matrixTotal, phase: 'classMatrix' });
  }

  const classMatrixPayloadsByClassId = {};
  const matrixResults = await runWithConcurrency(matrixJobs, matrixConcurrency, async (job) => {
    try {
      const query = { classId: job.classId, startDate, endDate };
      const matrixReq = typeof options.buildMatrixRequest === 'function'
        ? options.buildMatrixRequest(req.user, query)
        : { user: req.user, query };
      const payload = await attendanceController.buildAttendanceMatrixPayload(matrixReq, {
        applyWindow: false,
        filterPersonIds: job.matchedPersonIds.join(','),
        retainExportSessions: Boolean(options.retainClassPayloads)
      });
      if (options.retainClassPayloads) {
        const exportSessions = Array.isArray(payload?.exportSessions) ? payload.exportSessions : [];
        classMatrixPayloadsByClassId[job.classId] = {
          classData: payload?.classDataForExport || job.classRow,
          sessions: exportSessions.length
            ? exportSessions
            : (Array.isArray(payload?.sessions) ? payload.sessions : []),
          matrixPayload: payload
        };
      }
      return { ...job, payload };
    } finally {
      matrixProcessed += 1;
      if (onProgress) {
        onProgress({ processed: matrixProcessed, total: matrixTotal, phase: 'classMatrix' });
      }
    }
  });

  matrixResults.forEach(({ classRow, payload }) => {
    const matrixRows = Array.isArray(payload?.matrix) ? payload.matrix : [];
    matrixRows.forEach((matrixRow) => {
      const personId = String(matrixRow?.personId || '').trim();
      if (!personId || !studentMap.has(personId)) return;
      const studentRow = studentMap.get(personId);
      const rollupRecords = Array.isArray(matrixRow._rollupRecords) && matrixRow._rollupRecords.length
        ? matrixRow._rollupRecords
        : (Array.isArray(matrixRow.records) ? matrixRow.records : []);
      studentRow._rollupRecords.push(...rollupRecords);
      if (summaryOnly) {
        if (rollupRecords.length && payload.fieldVisibility?.showExcuseMarks === false) studentRow.excuseMarksVisible = false;
        return;
      }
      const classRollupSummary = matrixRow.summary && typeof matrixRow.summary === 'object'
        ? matrixRow.summary
        : computeAttendanceRollupSummary(rollupRecords, classRow, orgPolicyCatalog);
      const classEntry = {
        classId: payload.classId,
        className: payload.className,
        registrationMode: payload.registrationMode || registrationModeKeyFromClassRow(classRow),
        teacherName: payload.teacherName || '',
        teacherId: String(classRow?.instructors?.[0]?.personId || classRow?.instructors?.[0]?.id || '').trim(),
        summary: classRollupSummary,
        fieldVisibility: payload.fieldVisibility && typeof payload.fieldVisibility === 'object'
          ? payload.fieldVisibility
          : null,
        days: buildClassDayCells(days, rollupRecords)
      };
      const matrixSessions = Array.isArray(payload?.sessions) ? payload.sessions : [];
      const sessionCountInWindow = countSessionsInReportWindow(matrixSessions, startDate, endDate);
      if (sessionCountInWindow === 0) return;
      studentRow.classes.push(classEntry);
    });
  });
  const students = [...studentMap.values()].map((row) => finalizeStudentSummary(row, orgPolicyCatalog, { summaryOnly }));
  const rankByStudentId = new Map();
  studentIds.forEach((studentId, index) => {
    const key = String(studentId || '').trim();
    if (key) rankByStudentId.set(key, index);
  });
  students.sort((a, b) => {
    const aKey = String(a.studentRecordId || '').trim();
    const bKey = String(b.studentRecordId || '').trim();
    const aRank = rankByStudentId.has(aKey)
      ? rankByStudentId.get(aKey)
      : rankByStudentId.get(String(a.personId || '').trim());
    const bRank = rankByStudentId.has(bKey)
      ? rankByStudentId.get(bKey)
      : rankByStudentId.get(String(b.personId || '').trim());
    const aIndex = Number.isFinite(Number(aRank)) ? Number(aRank) : 9999;
    const bIndex = Number.isFinite(Number(bRank)) ? Number(bRank) : 9999;
    if (aIndex !== bIndex) return aIndex - bIndex;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });

  const result = {
    startDate,
    endDate,
    days,
    students,
    enabledAttendanceStatuses: attendanceMatrixMetricsService.ALL_ATTENDANCE_STATUSES_ORDERED
  };
  if (options.retainClassPayloads) {
    result.classMatrixPayloadsByClassId = classMatrixPayloadsByClassId;
  }
  return result;
}

async function collectStudentClassMatrixPayloadsForExport(req, options = {}) {
  const personId = String(options.personId || '').trim();
  const startDate = normalizeDateOnly(options.startDate);
  const endDate = normalizeDateOnly(options.endDate);

  if (!personId) {
    throw new Error('Student is required.');
  }
  if (!startDate || !endDate) {
    throw new Error('Start date and end date are required.');
  }
  if (endDate < startDate) {
    throw new Error('End date must be on or after start date.');
  }

  const selectedStudents = await resolveSelectedStudents(req, [personId]);
  if (!selectedStudents.length) {
    throw new Error('No matching student was found for the current selection.');
  }
  const student = selectedStudents[0];
  const studentRecordId = String(student.studentRecordId || '').trim();
  const resolvedPersonId = String(student.personId || '').trim();
  if (!resolvedPersonId) {
    throw new Error('No matching student was found for the current selection.');
  }

  const activeOrgId = String(req.user?.activeOrgId || '').trim();
  const routeAccessContext = schoolDataService.buildRouteAccessContext(req);
  const classes = await schoolDataService.fetchAllData('classes', {}, req.user, routeAccessContext);
  const activeClasses = (Array.isArray(classes) ? classes : [])
    .filter((row) => classBelongsToActiveOrg(row, activeOrgId))
    .filter(isActiveAttendanceClass);

  const orgPolicyCatalog = await attendanceMatrixPolicyModel.getPolicyCatalogForOrg(activeOrgId);
  const entries = [];

  for (const classRow of activeClasses) {
    const classId = String(classRow?.id || '').trim();
    if (!classId) continue;

    const enrollmentSnapshot = await classEnrollmentReadService.listActiveStudentIdsForClass({
      classId,
      classItem: classRow,
      reqUser: req.user,
      activeOrgId,
      startDate,
      endDate,
      canonicalStatuses: classEnrollmentReadService.getReportRosterStatusesForClass(classRow)
    });
    const enrolledStudentIds = enrollmentSnapshot.studentIds instanceof Set
      ? enrollmentSnapshot.studentIds
      : new Set();
    if (!studentRecordId || !enrolledStudentIds.has(studentRecordId)) continue;

    const matrixReq = {
      user: req.user,
      query: {
        classId,
        startDate,
        endDate
      }
    };
    const payload = await attendanceController.buildAttendanceMatrixPayload(matrixReq, {
      applyWindow: false,
      filterPersonIds: resolvedPersonId
    });
    const filteredPayload = matrixRollupService.recomputeAttendanceMatrixRollups(payload, {
      classData: classRow,
      orgPolicyCatalog
    });
    const sessions = Array.isArray(filteredPayload?.sessions) ? filteredPayload.sessions : [];
    const matrix = Array.isArray(filteredPayload?.matrix) ? filteredPayload.matrix : [];
    if (!sessions.length || !matrix.length) continue;

    const className = String(filteredPayload.className || resolveAttendanceClassDisplayName(classRow, classId)).trim();
    const entry = {
      classId,
      className,
      payload: {
        ...filteredPayload,
        classDataForExport: classRow,
        orgPolicyCatalog
      }
    };
    studentAttendanceReportClassOrderService.attachScheduleSortFields(entry, sessions, {
      startDate,
      endDate
    });
    entries.push(entry);
  }

  studentAttendanceReportClassOrderService.sortStudentAttendanceReportClasses(entries);

  return {
    student,
    startDate,
    endDate,
    orgPolicyCatalog,
    entries
  };
}

function buildStudentToPersonMap(students = []) {
  const map = new Map();
  (Array.isArray(students) ? students : []).forEach((row) => {
    const studentRecordId = String(row?.studentRecordId || row?.id || '').trim();
    const personId = String(row?.personId || row?.userId || '').trim();
    if (studentRecordId && personId) {
      map.set(studentRecordId, personId);
    }
  });
  return map;
}

function resolveClaimNumbersForEnrollmentPeriods({
  periodRows = [],
  studentToPersonMap,
  personId = '',
  studentRecordId = '',
  windowStart = '',
  windowEnd = ''
} = {}) {
  const targetPersonId = String(personId || '').trim();
  const targetStudentId = String(studentRecordId || '').trim();
  const matches = (Array.isArray(periodRows) ? periodRows : []).filter((row) => {
    const sid = String(row?.studentId || '').trim();
    if (!sid) return false;
    if (targetStudentId && sid === targetStudentId) return true;
    const mappedPerson = String(studentToPersonMap?.get(sid) || '').trim();
    return (mappedPerson && mappedPerson === targetPersonId) || sid === targetPersonId;
  });
  if (!matches.length) return [];

  const ws = normalizeDateOnly(windowStart) || '0000-01-01';
  const we = normalizeDateOnly(windowEnd) || '9999-12-31';
  const overlapping = matches.filter((row) => {
    const start = normalizeDateOnly(row?.startDate);
    if (!start) return false;
    const effectiveEnd = classEnrollmentSessionApplicabilityService.periodEffectiveEndDate(row) || '9999-12-31';
    return start <= we && effectiveEnd >= ws;
  });
  const pool = overlapping.length ? overlapping : matches;
  const numbers = new Set();
  pool.forEach((row) => {
    const num = String(row?.claimNumber || row?.claimSelectToken || '').trim();
    if (num) numbers.add(num);
  });
  return Array.from(numbers).sort();
}

function resolveClaimEntriesForEnrollmentPeriods({
  periodRows = [],
  studentToPersonMap,
  personId = '',
  studentRecordId = '',
  windowStart = '',
  windowEnd = '',
  student = null,
  requireOverlap = false
} = {}) {
  const targetPersonId = String(personId || '').trim();
  const targetStudentId = String(studentRecordId || '').trim();
  const matches = (Array.isArray(periodRows) ? periodRows : []).filter((row) => {
    const sid = String(row?.studentId || '').trim();
    if (!sid) return false;
    if (targetStudentId && sid === targetStudentId) return true;
    const mappedPerson = String(studentToPersonMap?.get(sid) || '').trim();
    return (mappedPerson && mappedPerson === targetPersonId) || sid === targetPersonId;
  });
  if (!matches.length) return [];

  const ws = normalizeDateOnly(windowStart) || '0000-01-01';
  const we = normalizeDateOnly(windowEnd) || '9999-12-31';
  const overlapping = matches.filter((row) => {
    const start = normalizeDateOnly(row?.startDate);
    if (!start) return false;
    const effectiveEnd = classEnrollmentSessionApplicabilityService.periodEffectiveEndDate(row) || '9999-12-31';
    return start <= we && effectiveEnd >= ws;
  });
  const pool = requireOverlap || overlapping.length ? overlapping : matches;
  const entriesByKey = new Map();

  pool.forEach((row) => {
    const claimNumberId = String(row?.claimNumberId || '').trim();
    const legacyNumber = String(row?.claimNumber || row?.claimSelectToken || '').trim();
    let number = legacyNumber;
    let label = '';
    if (claimNumberId && student) {
      const resolved = studentClaimNumberService.resolveClaimFromStudent(student, claimNumberId);
      if (resolved) {
        number = String(resolved.number || legacyNumber || '').trim();
        label = String(resolved.label || '').trim();
      }
    } else if (legacyNumber && student) {
      const matched = studentClaimNumberService.findClaimByNumber(student, legacyNumber);
      if (matched) {
        number = String(matched.number || legacyNumber).trim();
        label = String(matched.label || '').trim();
      }
    }
    if (!number && !claimNumberId) return;
    const key = number ? `${number}\u0000${label}` : claimNumberId;
    if (!key) return;
    entriesByKey.set(key, { number, label });
  });

  return Array.from(entriesByKey.values())
    .filter((entry) => String(entry?.number || '').trim())
    .sort((a, b) => String(a.number).localeCompare(String(b.number)));
}

function formatClaimNumberEntryDisplay(entry = {}) {
  const number = String(entry?.number || entry || '').trim();
  const label = entry && typeof entry === 'object' ? String(entry.label || '').trim() : '';
  if (!number) return '';
  return label ? `${number} ${label}` : number;
}

function formatClaimNumbersDisplay(claimNumbers = []) {
  const labelsByNumber = new Map();
  (Array.isArray(claimNumbers) ? claimNumbers : []).forEach((item) => {
    const number = String(item?.number || (typeof item === 'string' ? item : '') || '').trim();
    const label = item && typeof item === 'object' ? String(item.label || '').trim() : '';
    if (!number) return;
    if (!labelsByNumber.has(number)) labelsByNumber.set(number, new Set());
    if (label) labelsByNumber.get(number).add(label);
  });
  const list = Array.from(labelsByNumber.entries())
    .map(([number, labels]) => {
      const labelText = Array.from(labels).sort((a, b) => a.localeCompare(b)).join(' / ');
      return labelText ? `${number} ${labelText}` : number;
    })
    .sort((a, b) => a.localeCompare(b));
  if (!list.length) return '';
  if (list.length === 1) return list[0];
  return list.join(', ');
}

function resolveOfficialClaimGroupKey(claimEntries = []) {
  const numbers = (Array.isArray(claimEntries) ? claimEntries : [])
    .map((item) => String(item?.number || (typeof item === 'string' ? item : '') || '').trim())
    .filter(Boolean);
  return [...new Set(numbers)].sort((a, b) => a.localeCompare(b)).join('\u0001');
}

function formatOfficialClaimHeaderLine(claimNumbers = []) {
  const entries = (Array.isArray(claimNumbers) ? claimNumbers : [])
    .map((item) => ({
      number: String(item?.number || item || '').trim(),
      label: item && typeof item === 'object' ? String(item.label || '').trim() : ''
    }))
    .filter((entry) => entry.number);
  if (!entries.length) return '';
  const numbersByLabel = new Map();
  entries.forEach((entry) => {
    const labelKey = entry.label || '';
    if (!numbersByLabel.has(labelKey)) numbersByLabel.set(labelKey, new Set());
    numbersByLabel.get(labelKey).add(entry.number);
  });
  const parts = [];
  numbersByLabel.forEach((numbers, label) => {
    const nums = Array.from(numbers).sort((a, b) => a.localeCompare(b)).join(', ');
    if (label) parts.push(`${label} Claim Number: ${nums}`);
    else parts.push(`Claim Number: ${nums}`);
  });
  return parts.sort((a, b) => a.localeCompare(b)).join('; ');
}

function buildUnionSessionDatesFromExportEntries(entries = []) {
  const dates = new Set();
  (Array.isArray(entries) ? entries : []).forEach((entry) => {
    const sessions = Array.isArray(entry?.payload?.sessions) ? entry.payload.sessions : [];
    sessions.forEach((session) => {
      const date = normalizeDateOnly(session?.date);
      if (date) dates.add(date);
    });
  });
  return Array.from(dates).sort();
}

function buildClassSessionDateSet(payload = {}) {
  const set = new Set();
  const sessions = Array.isArray(payload?.sessions) ? payload.sessions : [];
  sessions.forEach((session) => {
    const date = normalizeDateOnly(session?.date);
    if (date) set.add(date);
  });
  return set;
}

function buildEnrollmentSessionDetails(sessionDates, { periodRows = [], ...enrollment }, range) {
  const enrolledSessionDateSet = new Set();
  const enrollmentBoundariesByDate = new Map();
  const dates = [...sessionDates].sort();

  const addBoundary = (sessionDate, kind, boundaryDate) => {
    if (boundaryDate < range.startDate || boundaryDate > range.endDate || boundaryDate === '9999-12-31') return;
    if (!enrollmentBoundariesByDate.has(sessionDate)) {
      enrollmentBoundariesByDate.set(sessionDate, { starts: new Set(), ends: new Set() });
    }
    enrollmentBoundariesByDate.get(sessionDate)[kind].add(boundaryDate);
  };

  for (const period of periodRows) {
    const startDate = normalizeDateOnly(period?.startDate);
    const window = classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentWindowForPerson({
      ...enrollment,
      periodRows: [period],
      session: { date: startDate }
    });
    if (!window.withinEnrollmentWindow) continue;

    const endDate = classEnrollmentSessionApplicabilityService.periodEffectiveEndDate(period);
    const periodSessions = dates.filter((date) => startDate <= date && date <= endDate);
    if (!periodSessions.length) continue;

    periodSessions.forEach((date) => enrolledSessionDateSet.add(date));
    addBoundary(periodSessions[0], 'starts', startDate);
    addBoundary(periodSessions.at(-1), 'ends', endDate);
  }

  return { enrolledSessionDateSet, enrollmentBoundariesByDate };
}

function buildRecordsByDateFromMatrixPayload(payload = {}) {
  const matrix = Array.isArray(payload?.matrix) ? payload.matrix : [];
  const studentRow = matrix[0] || {};
  const records = Array.isArray(studentRow._rollupRecords) && studentRow._rollupRecords.length
    ? studentRow._rollupRecords
    : (Array.isArray(studentRow.records) ? studentRow.records : []);
  const sessions = Array.isArray(payload?.sessions) ? payload.sessions : [];
  const recordBySessionId = new Map(
    records.map((record) => [String(record?.sessionId || '').trim(), record])
  );
  const map = new Map();
  sessions.forEach((session, sessionIdx) => {
    const date = normalizeDateOnly(session?.date);
    if (!date) return;
    const record = recordBySessionId.get(String(session?.id || session?.sessionId || '').trim())
      || records[sessionIdx]
      || {};
    map.set(date, record);
  });
  return map;
}

function buildSessionsByDateFromMatrixPayload(payload = {}) {
  const sessions = Array.isArray(payload?.sessions) ? payload.sessions : [];
  const map = new Map();
  sessions.forEach((session) => {
    const date = normalizeDateOnly(session?.date);
    if (!date) return;
    map.set(date, {
      date,
      startTime: String(session?.startTime || '').trim(),
      endTime: String(session?.endTime || '').trim()
    });
  });
  return map;
}

async function buildOfficialStudentAttendanceExportModel(req, options = {}) {
  const collected = await collectStudentClassMatrixPayloadsForExport(req, options);
  const entries = Array.isArray(collected.entries) ? collected.entries : [];
  if (!entries.length) {
    const error = new Error('No attendance to export for this student in the selected range.');
    error.statusCode = 400;
    throw error;
  }

  const studentRecordId = String(collected.student?.studentRecordId || '').trim();
  const resolvedPersonId = String(collected.student?.personId || '').trim();
  const students = await schoolDataService.fetchAllData('students', {}, req.user);
  const studentToPersonMap = buildStudentToPersonMap(students);
  const studentProfile = studentRecordId
    ? await schoolDataService.getDataById('students', studentRecordId, req.user).catch(() => null)
    : null;
  const claimStudent = studentProfile || collected.student || null;

  const unionSessionDates = buildUnionSessionDatesFromExportEntries(entries);
  const orgPolicyCatalog = collected.orgPolicyCatalog || entries[0]?.payload?.orgPolicyCatalog || {};
  const headerClaimEntriesByKey = new Map();
  const classRows = [];
  const historicalEnrollmentStatuses = new Set(classEnrollmentReadService.STUDENT_ATTENDANCE_REPORT_ROSTER_STATUSES);

  for (const entry of entries) {
    const payload = entry?.payload && typeof entry.payload === 'object' ? entry.payload : {};
    const matrix = Array.isArray(payload.matrix) ? payload.matrix : [];
    const studentRow = matrix[0] || {};
    const periodRows = await schoolDataService.getClassEnrollmentPeriodsByClassId(entry.classId, req.user)
      .then((rows) => (Array.isArray(rows) ? rows : []))
      .catch((error) => {
        if (options.includeEnrollmentSessionDates) throw error;
        return [];
      });
    const claimEntries = resolveClaimEntriesForEnrollmentPeriods({
      periodRows,
      studentToPersonMap,
      personId: resolvedPersonId,
      studentRecordId,
      windowStart: collected.startDate,
      windowEnd: collected.endDate,
      student: claimStudent,
      requireOverlap: options.requireOverlappingClaims
    });
    claimEntries.forEach((claimEntry) => {
      const key = String(claimEntry?.number || '').trim();
      if (key) headerClaimEntriesByKey.set(key, claimEntry);
    });

    const classRow = {
      classId: entry.classId,
      className: entry.className,
      teacherName: String(payload.teacherName || '').trim(),
      claimNumbers: claimEntries.map((row) => row.number),
      claimHeaderDisplay: formatOfficialClaimHeaderLine(claimEntries),
      claimGroupKey: resolveOfficialClaimGroupKey(claimEntries),
      sessionDateSet: buildClassSessionDateSet(payload),
      sessionsByDate: buildSessionsByDateFromMatrixPayload(payload),
      recordsByDate: buildRecordsByDateFromMatrixPayload(payload),
      classDataForExport: payload.classDataForExport || {},
      orgPolicyCatalog: payload.orgPolicyCatalog || orgPolicyCatalog,
      studentRow
    };
    if (options.includeEnrollmentSessionDates) {
      Object.assign(classRow, buildEnrollmentSessionDetails(classRow.sessionDateSet, {
        periodRows,
        studentToPersonMap,
        personId: resolvedPersonId,
        activeOrgId: String(req.user?.activeOrgId || classRow.classDataForExport.orgId || '').trim(),
        allowedStatuses: payload.registrationMode === 'rolling'
          ? classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES
          : historicalEnrollmentStatuses
      }, { startDate: collected.startDate, endDate: collected.endDate }));
    }
    classRows.push(classRow);
  }

  const firstPayload = entries[0]?.payload || {};
  const enabledAttendanceStatuses = firstPayload.enabledAttendanceStatuses
    || attendanceMatrixMetricsService.ALL_ATTENDANCE_STATUSES_ORDERED;

  return {
    student: collected.student,
    startDate: collected.startDate,
    endDate: collected.endDate,
    enabledAttendanceStatuses,
    unionSessionDates,
    claimNumbersDisplay: formatClaimNumbersDisplay(Array.from(headerClaimEntriesByKey.values())),
    claimHeaderDisplay: formatOfficialClaimHeaderLine(Array.from(headerClaimEntriesByKey.values())),
    orgPolicyCatalog,
    classRows
  };
}

function formatLocalDateYmd(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getWeekStartKeyForDate(dateToken = '') {
  const normalized = normalizeDateOnly(dateToken);
  if (!normalized) return '';
  const d = new Date(`${normalized}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  const dayOfWeek = d.getDay() || 7;
  const monday = new Date(d);
  monday.setDate(d.getDate() - (dayOfWeek - 1));
  return formatLocalDateYmd(monday);
}

function buildWeekBoundaryFlagsForDays(visibleDays = []) {
  const days = Array.isArray(visibleDays) ? visibleDays : [];
  const weekKeys = days.map((day) => getWeekStartKeyForDate(day));
  return days.map((_, index) => {
    if (index <= 0) return false;
    return weekKeys[index] !== weekKeys[index - 1];
  });
}

function filterReportDaysWithSessionForStudent(student = {}, allDays = [], options = {}) {
  const days = Array.isArray(allDays) ? allDays : [];
  if (!options.hideDaysWithoutSession) {
    return days.slice();
  }
  const sessionDates = new Set();
  (Array.isArray(student?.classes) ? student.classes : []).forEach((classRow) => {
    (Array.isArray(classRow?.days) ? classRow.days : []).forEach((cell) => {
      if (!cell?.hasSession) return;
      const date = normalizeDateOnly(cell.date);
      if (date) sessionDates.add(date);
    });
  });
  return days.filter((day) => sessionDates.has(normalizeDateOnly(day)));
}

function normalizeTargetClassIdSet(raw) {
  if (raw instanceof Set) {
    return new Set([...raw].map((id) => String(id || '').trim()).filter(Boolean));
  }
  return new Set(parseIdList(raw));
}

async function buildStudentAttendanceReportExportContextPayload(req, options = {}) {
  const query = req?.query && typeof req.query === 'object' ? req.query : {};
  const startDate = normalizeDateOnly(query.startDate || options.startDate);
  const endDate = normalizeDateOnly(query.endDate || options.endDate);
  const studentIds = parseIdList(query.studentIds || query.personIds || options.studentIds);
  const targetClassIds = normalizeTargetClassIdSet(options.targetClassIds);

  if (!startDate || !endDate) {
    throw new Error('Start date and end date are required.');
  }
  if (endDate < startDate) {
    throw new Error('End date must be on or after start date.');
  }
  if (!studentIds.length) {
    throw new Error('Select at least one student.');
  }

  const days = buildDateRangeDays(startDate, endDate);
  const activeOrgId = String(req.user?.activeOrgId || '').trim();
  const routeAccessContext = schoolDataService.buildRouteAccessContext(req);
  const selectedStudents = await resolveSelectedStudents(req, studentIds);
  if (!selectedStudents.length) {
    throw new Error('No matching students were found for the current selection.');
  }

  const selectedStudentIdSet = new Set(
    selectedStudents.map((row) => String(row.studentRecordId || '').trim()).filter(Boolean)
  );
  const studentMap = new Map(
    selectedStudents.map((row) => [row.personId, initStudentRow(row)])
  );

  const classes = await schoolDataService.fetchAllData('classes', {}, req.user, routeAccessContext);
  const activeClasses = (Array.isArray(classes) ? classes : [])
    .filter((row) => classBelongsToActiveOrg(row, activeOrgId))
    .filter(isActiveAttendanceClass);

  const orgPolicyCatalog = await attendanceMatrixPolicyModel.getPolicyCatalogForOrg(activeOrgId);
  const canonicalStatuses = resolveStudentAttendanceReportEnrollmentStatuses();
  const emptyDayCells = buildClassDayCells(days, []);

  const useEnrollmentClassIndex = options.useEnrollmentClassIndex !== false;
  let classMatches = [];

  if (useEnrollmentClassIndex) {
    const { matchesByClassId } = await classEnrollmentReadService.listClassStudentMatchesForReportWindow({
      reqUser: req.user,
      activeOrgId,
      startDate,
      endDate,
      selectedStudentRecordIds: [...selectedStudentIdSet],
      canonicalStatuses
    });
    const classRowById = new Map(
      activeClasses.map((classRow) => [String(classRow?.id || '').trim(), classRow])
    );
    matchesByClassId.forEach((matchedStudentIds, classId) => {
      if (targetClassIds.size && !targetClassIds.has(classId)) return;
      const classRow = classRowById.get(classId);
      if (!classRow) return;
      classMatches.push({
        classRow,
        classId,
        matchedStudentIds: [...matchedStudentIds]
      });
    });
  } else {
    const classesToScan = activeClasses.filter((classRow) => {
      const classId = String(classRow?.id || '').trim();
      if (!classId) return false;
      if (targetClassIds.size && !targetClassIds.has(classId)) return false;
      return true;
    });

    await runWithConcurrency(classesToScan, 6, async (classRow) => {
      const classId = String(classRow?.id || '').trim();
      const enrollmentSnapshot = await classEnrollmentReadService.listActiveStudentIdsForClass({
        classId,
        classItem: classRow,
        reqUser: req.user,
        activeOrgId,
        startDate,
        endDate,
        canonicalStatuses: classEnrollmentReadService.getReportRosterStatusesForClass(classRow)
      });
      const enrolledStudentIds = enrollmentSnapshot.studentIds instanceof Set
        ? enrollmentSnapshot.studentIds
        : new Set();
      const matchedStudentIds = [...selectedStudentIdSet].filter((studentId) => enrolledStudentIds.has(studentId));
      if (!matchedStudentIds.length) return;
      classMatches.push({ classRow, classId, matchedStudentIds });
    });
  }

  const sessionsByClassId = new Map();
  const uniqueClassMatches = [];
  const seenClassIdsForSessions = new Set();
  classMatches.forEach((match) => {
    const classId = String(match?.classId || '').trim();
    if (!classId || seenClassIdsForSessions.has(classId)) return;
    seenClassIdsForSessions.add(classId);
    uniqueClassMatches.push(match);
  });
  await runWithConcurrency(uniqueClassMatches, 6, async (match) => {
    const classId = String(match?.classId || '').trim();
    if (!classId) return;
    const sessions = await sessionUncompletedNotificationService.listClassSessions(match.classRow, req.user);
    sessionsByClassId.set(
      classId,
      studentAttendanceReportClassOrderService.filterSessionsInDateWindow(sessions, startDate, endDate)
    );
  });

  classMatches.forEach(({ classRow, classId, matchedStudentIds }) => {
    matchedStudentIds.forEach((studentRecordId) => {
      const personId = selectedStudents
        .find((row) => String(row.studentRecordId || '').trim() === studentRecordId)?.personId;
      if (!personId || !studentMap.has(personId)) return;
      const studentRow = studentMap.get(personId);
      const teacherId = String(classRow?.instructors?.[0]?.personId || classRow?.instructors?.[0]?.id || '').trim();
      const sessionCountInWindow = countSessionsInReportWindow(
        sessionsByClassId.get(classId) || [],
        startDate,
        endDate
      );
      if (!sessionCountInWindow) return;
      const classEntry = {
        classId,
        className: resolveAttendanceClassDisplayName(classRow, classId),
        registrationMode: registrationModeKeyFromClassRow(classRow),
        teacherName: String(classRow?.teacherName || '').trim(),
        teacherId,
        summary: {
          present: 0,
          late: 0,
          excused: 0,
          absent: 0,
          acf: 0,
          notApplicable: 0,
          rollupPercent: null,
          notesExist: false
        },
        days: emptyDayCells
      };
      studentAttendanceReportClassOrderService.attachScheduleSortFields(
        classEntry,
        sessionsByClassId.get(classId) || [],
        { startDate, endDate }
      );
      studentRow.classes.push(classEntry);
    });
  });

  const students = [...studentMap.values()].map((row) => finalizeStudentSummary(row, orgPolicyCatalog));
  const rankByStudentId = new Map();
  studentIds.forEach((studentId, index) => {
    const key = String(studentId || '').trim();
    if (key) rankByStudentId.set(key, index);
  });
  students.sort((a, b) => {
    const aKey = String(a.studentRecordId || '').trim();
    const bKey = String(b.studentRecordId || '').trim();
    const aRank = rankByStudentId.has(aKey)
      ? rankByStudentId.get(aKey)
      : rankByStudentId.get(String(a.personId || '').trim());
    const bRank = rankByStudentId.has(bKey)
      ? rankByStudentId.get(bKey)
      : rankByStudentId.get(String(b.personId || '').trim());
    const aIndex = Number.isFinite(Number(aRank)) ? Number(aRank) : 9999;
    const bIndex = Number.isFinite(Number(bRank)) ? Number(bRank) : 9999;
    if (aIndex !== bIndex) return aIndex - bIndex;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });

  return {
    startDate,
    endDate,
    days,
    students,
    enabledAttendanceStatuses: attendanceMatrixMetricsService.ALL_ATTENDANCE_STATUSES_ORDERED
  };
}

module.exports = {
  buildDateRangeDays,
  buildClassDayCells,
  buildStudentAttendanceReportPayload,
  buildStudentAttendanceReportExportContextPayload,
  collectStudentClassMatrixPayloadsForExport,
  buildOfficialStudentAttendanceExportModel,
  buildEnrollmentSessionDetails,
  buildUnionSessionDatesFromExportEntries,
  buildSessionsByDateFromMatrixPayload,
  resolveClaimNumbersForEnrollmentPeriods,
  resolveClaimEntriesForEnrollmentPeriods,
  formatClaimNumberEntryDisplay,
  formatClaimNumbersDisplay,
  formatOfficialClaimHeaderLine,
  resolveOfficialClaimGroupKey,
  resolveSelectedStudents,
  filterReportDaysWithSessionForStudent,
  getWeekStartKeyForDate,
  buildWeekBoundaryFlagsForDays
};
