const schoolDataService = require('./schoolDataService');
const reportViewService = require('./reportViewService');
const sessionDeliveryTeamService = require('./sessionDeliveryTeamService');
const sessionConductService = require('./sessionConductService');
const reportRosterService = require('./reportRosterService');
const classAttendanceRosterOrderService = require('./classAttendanceRosterOrderService');
const { requireCoreModule } = require('./schoolCoreContracts');
const reportAssignmentSessionUtils = requireCoreModule('MVC/utils/reportAssignmentSessionUtils');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

function parseDateOnly(value) {
  const token = String(value || '').trim();
  if (!token) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  const parsed = new Date(token);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

function instanceRowMatchesSession(row = {}, { sessionId = '', sessionDate = '' } = {}) {
  const cleanSessionId = String(sessionId || '').trim();
  const cleanSessionDate = parseDateOnly(sessionDate);
  if (cleanSessionId && idsEqual(row?.sessionId, cleanSessionId)) return true;
  const rowDate = parseDateOnly(row?.sessionDate);
  return Boolean(cleanSessionDate && rowDate && rowDate === cleanSessionDate);
}

function formatInstanceStatusBadgeClass(status = '', isPending = false) {
  if (isPending) return 'bg-info-subtle text-info-emphasis border';
  const normalized = String(status || '').trim().toLowerCase();
  if (normalized === 'submitted') return 'bg-success';
  if (normalized === 'locked') return 'bg-dark';
  return 'bg-warning text-dark';
}

function buildInstanceHref(row = {}) {
  const assignmentId = toPublicId(row?.assignmentId);
  const assignmentRowId = String(row?.assignmentRowId || '').trim();
  const teacherId = toPublicId(row?.teacherId);
  const studentId = toPublicId(row?.studentId);

  if (row?.isPendingAssignment) {
    const params = new URLSearchParams();
    if (assignmentRowId) params.set('rowId', assignmentRowId);
    if (teacherId) params.set('teacherId', teacherId);
    if (studentId) params.set('studentId', studentId);
    params.set('editor', 'v2');
    return `/school/reports/instances/start/${encodeURIComponent(assignmentId)}?${params.toString()}`;
  }

  const instanceId = toPublicId(row?.id);
  return `/school/reports/instances/edit-v2/${encodeURIComponent(instanceId)}`;
}

const SUBMITTED_REPORT_STATUSES = new Set(['submitted', 'locked']);

function isReportRowSubmitted(row = {}) {
  if (row?.isPendingAssignment) return false;
  return SUBMITTED_REPORT_STATUSES.has(String(row?.status || '').trim().toLowerCase());
}

function isSessionCompletionStatusByMeta(meta = {}) {
  if (!meta || typeof meta !== 'object') return false;
  return meta.isFinal === true
    && meta.makeUpRequired !== true
    && meta.excludeFromAttendance !== true;
}

function mapPendingReportDto(row = {}) {
  return {
    templateTitle: String(row.templateTitle || 'Report').trim(),
    studentName: String(row.studentName || 'Whole class').trim(),
    teacherName: String(row.teacherName || '-').trim(),
    status: String(row.status || 'draft').trim().toLowerCase(),
    statusLabel: String(row.statusLabel || row.status || 'draft').trim(),
    href: String(row.href || '').trim(),
    isPending: Boolean(row.isPending)
  };
}

function mapRowToDto(row = {}, assignmentMap = new Map()) {
  const isPending = Boolean(row?.isPendingAssignment);
  const status = isPending ? 'pending' : String(row?.status || 'draft').trim().toLowerCase();
  const assignment = assignmentMap.get(toPublicId(row?.assignmentId)) || null;
  const scope = assignment
    ? reportAssignmentSessionUtils.inferAssignmentReportScope(assignment)
    : 'class';
  const studentId = toPublicId(row?.studentId);
  const teacherId = toPublicId(row?.teacherId);
  const assignmentId = toPublicId(row?.assignmentId) || '';
  const assignmentRowId = String(row?.assignmentRowId || '').trim();
  const studentTargeted = scope === 'each_student' || scope === 'selected_students';
  const matrixParams = new URLSearchParams();
  if (assignmentRowId) matrixParams.set('assignmentRowId', assignmentRowId);
  if (teacherId) matrixParams.set('teacherId', teacherId);
  const matrixHref = studentTargeted && assignmentId
    ? `/school/reports/instances/matrix/${encodeURIComponent(assignmentId)}?${matrixParams.toString()}`
    : '';
  const matrixGroupKey = [assignmentId, assignmentRowId, teacherId, toPublicId(row?.templateId)].join('|');

  return {
    id: String(row?.id || ''),
    isPending,
    templateTitle: String(row?.templateTitle || row?.templateId || 'Report').trim(),
    studentName: String(row?.studentName || (studentId ? studentId : 'Whole class')).trim(),
    studentId: studentId || '',
    teacherName: String(row?.teacherName || teacherId || '-').trim(),
    teacherId: teacherId || '',
    status,
    statusLabel: status,
    scopeLabel: reportAssignmentSessionUtils.scopeDisplayLabel(scope),
    scope,
    href: buildInstanceHref(row),
    matrixHref,
    matrixGroupKey,
    fillReportsOpenHref: matrixHref,
    fillReportsOpenMode: 'matrix',
    actionLabel: isPending ? 'Start' : 'Open V2',
    assignmentId,
    assignmentRowId,
    conductRequiredBeforeFill: sessionConductService.assignmentRequiresConductBeforeFill(
      assignment || {},
      { assignmentRowId }
    ),
    statusBadgeClass: formatInstanceStatusBadgeClass(status, isPending)
  };
}

function resolveSessionFillReportsOpenHref(groupRows = []) {
  const rows = Array.isArray(groupRows) ? groupRows : [];
  const matrixHref = String(rows.find((row) => row?.matrixHref)?.matrixHref || '').trim();
  if (!matrixHref) {
    return { href: '', openMode: 'none' };
  }
  if (rows.length === 1) {
    const soloHref = String(rows[0]?.href || '').trim();
    if (soloHref) {
      return { href: soloHref, openMode: 'instance' };
    }
  }
  return { href: matrixHref, openMode: 'matrix' };
}

function attachSessionFillReportsOpenMeta(rows = []) {
  const list = Array.isArray(rows) ? rows : [];
  const byGroup = new Map();
  list.forEach((row) => {
    const matrixHref = String(row?.matrixHref || '').trim();
    if (!matrixHref) return;
    const key = String(row?.matrixGroupKey || matrixHref).trim();
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push(row);
  });
  const openByGroup = new Map();
  byGroup.forEach((groupRows, key) => {
    openByGroup.set(key, resolveSessionFillReportsOpenHref(groupRows));
  });
  return list.map((row) => {
    const matrixHref = String(row?.matrixHref || '').trim();
    if (!matrixHref) return { ...row };
    const key = String(row?.matrixGroupKey || matrixHref).trim();
    const open = openByGroup.get(key) || resolveSessionFillReportsOpenHref([row]);
    return {
      ...row,
      fillReportsOpenHref: open.href || matrixHref,
      fillReportsOpenMode: open.openMode || 'matrix'
    };
  });
}

function canViewerSeeSessionReportRow(row = {}, viewerContext = {}) {
  const {
    isReportAdminViewer = false,
    currentUserPersonId = '',
    ownedStudentIds = new Set(),
    ownedStudentPersonIds = new Set(),
    rosterPersonIds = new Set(),
    assignmentMap = new Map(),
    session = null
  } = viewerContext;

  if (isReportAdminViewer) return true;

  if (
    session
    && currentUserPersonId
    && sessionDeliveryTeamService.isPersonSessionEditor(session, currentUserPersonId)
  ) {
    return true;
  }

  const teacherId = toPublicId(row?.teacherId);
  if (teacherId && idsEqual(teacherId, currentUserPersonId)) return true;

  const rowStudentId = toPublicId(row?.studentId);
  if (rowStudentId && idsEqual(rowStudentId, currentUserPersonId)) return true;

  const assignment = assignmentMap.get(toPublicId(row?.assignmentId)) || null;
  if (!assignment) return false;
  const scope = reportAssignmentSessionUtils.inferAssignmentReportScope(assignment);

  if (scope === 'each_student') {
    return ownedStudentPersonIds.has(currentUserPersonId) && rosterPersonIds.has(currentUserPersonId);
  }

  if (scope === 'selected_students') {
    const targets = Array.isArray(assignment?.targetStudentIds) ? assignment.targetStudentIds : [];
    return [...ownedStudentIds].some((studentId) => targets.some((targetId) => idsEqual(targetId, studentId)));
  }

  return false;
}

async function buildSessionReportViewerContext({
  classId,
  sessionRoster = [],
  reqUser,
  isReportAdminViewer = false,
  prefetchedStudents = null
} = {}) {
  const cleanClassId = String(classId || '').trim();
  const currentUserPersonId = String(reqUser?.personId || '').trim();
  const students = Array.isArray(prefetchedStudents)
    ? prefetchedStudents
    : await schoolDataService.fetchAllData('students', {}, reqUser);
  const ownedStudentIds = new Set(
    (Array.isArray(students) ? students : [])
      .filter((row) => idsEqual(row?.personId, currentUserPersonId))
      .map((row) => String(row?.id || '').trim())
      .filter(Boolean)
  );
  const ownedStudentPersonIds = new Set(
    (Array.isArray(students) ? students : [])
      .filter((row) => ownedStudentIds.has(String(row?.id || '').trim()))
      .map((row) => String(row?.personId || '').trim())
      .filter(Boolean)
  );
  const rosterPersonIds = new Set(
    (Array.isArray(sessionRoster) ? sessionRoster : [])
      .map((row) => toPublicId(row?.personId))
      .filter(Boolean)
  );
  const reportAssignments = cleanClassId
    ? await schoolDataService.fetchData('reportAssignments', { classId__eq: cleanClassId }, reqUser)
    : [];
  const assignmentMap = new Map(
    (Array.isArray(reportAssignments) ? reportAssignments : [])
      .map((row) => [toPublicId(row?.id), row])
      .filter(([id]) => Boolean(id))
  );

  return {
    isReportAdminViewer: Boolean(isReportAdminViewer),
    currentUserPersonId,
    ownedStudentIds,
    ownedStudentPersonIds,
    rosterPersonIds,
    assignmentMap
  };
}

async function buildSessionRosterReconciliation({
  classId,
  sessionId,
  sessionDate = '',
  sessionRoster = [],
  reqUser,
  prefetchedStudents = null,
  prefetchedClass = null,
  prefetchedListRows = null,
  prefetchedReportAssignments = null
} = {}) {
  const cleanClassId = String(classId || '').trim();
  const cleanSessionId = String(sessionId || '').trim();
  if (!cleanClassId || !cleanSessionId) return [];

  const sessionContext = { sessionId: cleanSessionId, sessionDate };

  const reportAssignments = Array.isArray(prefetchedReportAssignments)
    ? prefetchedReportAssignments
    : await schoolDataService.fetchData('reportAssignments', { classId__eq: cleanClassId }, reqUser);
  const allRows = Array.isArray(prefetchedListRows)
    ? prefetchedListRows
    : await reportViewService.buildInstanceListRows({
      reqUser,
      sessionFilter: cleanSessionId,
      sessionDateFilter: sessionDate,
      classIds: [cleanClassId],
      prefetchedStudents,
      prefetchedClass
    });

  const sessionRows = (Array.isArray(allRows) ? allRows : [])
    .filter((row) => idsEqual(row?.classId, cleanClassId))
    .filter((row) => instanceRowMatchesSession(row, sessionContext));

  const templateMap = new Map();
  const assignments = (Array.isArray(reportAssignments) ? reportAssignments : [])
    .filter((assignment) => reportAssignmentSessionUtils.reportAssignmentMatchesSession(assignment, {
      classId: cleanClassId,
      sessionId: cleanSessionId,
      sessionDate
    }))
    .filter((assignment) => {
      const scope = reportAssignmentSessionUtils.inferAssignmentReportScope(assignment);
      return scope === 'each_student' || scope === 'selected_students';
    });

  const reconciliation = [];

  for (const assignment of assignments) {
    const assignmentId = toPublicId(assignment?.id);
    if (!assignmentId) continue;
    const templateId = toPublicId(assignment?.templateId);
    let templateTitle = templateId || 'Report';
    if (templateId && !templateMap.has(templateId)) {
      // eslint-disable-next-line no-await-in-loop
      const template = await schoolDataService.getDataById('reportTemplates', templateId, reqUser);
      templateTitle = String(template?.title || templateId).trim();
      templateMap.set(templateId, templateTitle);
    } else if (templateId) {
      templateTitle = templateMap.get(templateId);
    }

    const targetRows = reportAssignmentSessionUtils.getEffectiveTargetRows(assignment)
      .filter((row) => String(row?.status || 'active').trim().toLowerCase() === 'active')
      .filter((row) => instanceRowMatchesSession({
        sessionId: row?.sessionId,
        sessionDate: row?.sessionDate || row?.reportDueDate || row?.dueDate
      }, sessionContext));

    for (const targetRow of targetRows) {
      const assignmentRowId = String(targetRow?.rowId || '').trim();
      const rowExpectedStudentIds = reportRosterService.resolveConfiguredTargetStudentIds(assignment, targetRow);
      if (rowExpectedStudentIds === null) continue;
      const rowExpectedSet = new Set(rowExpectedStudentIds.map((id) => toPublicId(id)).filter(Boolean));
      if (!rowExpectedStudentIds.length) continue;

      const groupInstances = sessionRows.filter((row) => {
        if (!idsEqual(row?.assignmentId, assignmentId)) return false;
        if (assignmentRowId && String(row?.assignmentRowId || '').trim() !== assignmentRowId) return false;
        return Boolean(toPublicId(row?.studentId)) && !row?.isPendingAssignment;
      });

      const instanceStudentIds = new Set(
        groupInstances.map((row) => toPublicId(row?.studentId)).filter(Boolean)
      );
      const orphanedInstances = groupInstances
        .filter((row) => !rowExpectedSet.has(toPublicId(row?.studentId)))
        .map((row) => ({
          instanceId: toPublicId(row?.id),
          studentId: toPublicId(row?.studentId),
          studentName: String(row?.studentName || row?.studentId || '').trim()
        }))
        .filter((row) => Boolean(row.instanceId));

      const missingStudentIds = rowExpectedStudentIds
        .map((id) => toPublicId(id))
        .filter((id) => id && !instanceStudentIds.has(id));

      if (!orphanedInstances.length && !missingStudentIds.length) continue;

      reconciliation.push({
        assignmentId,
        assignmentRowId,
        templateTitle,
        expectedCount: rowExpectedStudentIds.length,
        missingCount: missingStudentIds.length,
        missingStudentIds,
        orphanedInstances
      });
    }
  }

  return reconciliation;
}

function mapSessionReportInstanceRowsFromList({
  listRows = [],
  classId,
  sessionId,
  sessionDate = '',
  viewerContext = {},
  prefetchedStudents = null,
  prefetchedClass = null
} = {}) {
  const cleanClassId = String(classId || '').trim();
  const cleanSessionId = String(sessionId || '').trim();
  const sessionContext = { sessionId: cleanSessionId, sessionDate };
  const resolvedViewerContext = viewerContext && typeof viewerContext === 'object' ? viewerContext : {};

  const sessionMatchedRows = (Array.isArray(listRows) ? listRows : [])
    .filter((row) => idsEqual(row?.classId, cleanClassId))
    .filter((row) => instanceRowMatchesSession(row, sessionContext));
  const visibleRows = sessionMatchedRows
    .filter((row) => canViewerSeeSessionReportRow(row, resolvedViewerContext));

  const classData = prefetchedClass?.classData || prefetchedClass || null;
  const attendanceRosterPersonOrder = classAttendanceRosterOrderService.normalizeAttendanceRosterPersonOrder(
    classData?.attendanceRosterPersonOrder
  );
  const studentRows = Array.isArray(prefetchedStudents) ? prefetchedStudents : [];
  const studentIdToPersonId = new Map(
    studentRows
      .map((row) => [toPublicId(row?.id), toPublicId(row?.personId)])
      .filter(([studentId, personId]) => Boolean(studentId && personId))
  );
  const resolveInstanceRowPersonId = (row) => {
    const studentId = toPublicId(row?.studentId);
    if (!studentId) return '';
    const mapped = studentIdToPersonId.get(studentId);
    if (mapped) return mapped;
    const byPersonId = studentRows.find((studentRow) => idsEqual(studentRow?.personId, studentId));
    if (byPersonId) return toPublicId(byPersonId.personId);
    return studentId;
  };

  const sortedRows = visibleRows
    .map((row) => ({
      ...mapRowToDto(row, resolvedViewerContext.assignmentMap || new Map()),
      personId: resolveInstanceRowPersonId(row)
    }))
    .sort((a, b) => {
      const titleCompare = String(a.templateTitle || '').localeCompare(String(b.templateTitle || ''));
      if (titleCompare) return titleCompare;
      if (attendanceRosterPersonOrder.length) {
        const orderMap = classAttendanceRosterOrderService.buildAttendancePersonOrderMap(attendanceRosterPersonOrder);
        const studentOrder = classAttendanceRosterOrderService.compareByAttendancePersonOrder(
          a,
          b,
          orderMap,
          {
            resolvePersonId: resolveInstanceRowPersonId,
            nameKey: 'studentName'
          }
        );
        if (studentOrder) return studentOrder;
      } else {
        const studentCompare = String(a.studentName || '').localeCompare(String(b.studentName || ''));
        if (studentCompare) return studentCompare;
      }
      return String(a.id || '').localeCompare(String(b.id || ''));
    });
  return attachSessionFillReportsOpenMeta(sortedRows);
}

async function buildSessionReportManageBundle({
  classId,
  sessionId,
  sessionDate = '',
  reqUser,
  viewerContext = null,
  sessionRoster = [],
  prefetchedStudents = null,
  prefetchedClass = null,
  isReportAdminViewer = false,
  onPerfStep = null
} = {}) {
  const cleanClassId = String(classId || '').trim();
  const cleanSessionId = String(sessionId || '').trim();
  if (!cleanClassId || !cleanSessionId) {
    return {
      listRows: [],
      loadedSource: null,
      sessionReportInstanceRows: [],
      sessionRosterReconciliation: [],
      viewerContext: viewerContext || null
    };
  }

  const baseViewerContext = viewerContext || await buildSessionReportViewerContext({
    classId: cleanClassId,
    sessionRoster,
    reqUser,
    isReportAdminViewer,
    prefetchedStudents
  });
  const sessionsForViewer = prefetchedClass?.sessions
    || await schoolDataService.getClassSessions(cleanClassId, reqUser);
  const sessionForViewer = (Array.isArray(sessionsForViewer) ? sessionsForViewer : [])
    .find((row) => idsEqual(row?.sessionId || row?.id, cleanSessionId)) || null;
  const resolvedViewerContext = {
    ...baseViewerContext,
    session: sessionForViewer
  };

  const instanceFilters = reportViewService.buildInstanceScheduleFilters({
    sessionFilter: cleanSessionId,
    sessionDateFilter: sessionDate,
    classIds: [cleanClassId]
  });
  const loadSourceStart = Date.now();
  const loadedSource = await reportViewService.loadReportListSourceData(reqUser, instanceFilters, {
    prefetchedStudents,
    prefetchedClass
  });
  if (typeof onPerfStep === 'function') onPerfStep('loadSource', loadSourceStart);
  const buildRowsStart = Date.now();
  const listRows = await reportViewService.buildInstanceListRows({
    reqUser,
    sessionFilter: cleanSessionId,
    sessionDateFilter: sessionDate,
    classIds: [cleanClassId],
    prefetchedStudents,
    prefetchedClass,
    prefetchedLoaded: loadedSource
  });
  if (typeof onPerfStep === 'function') onPerfStep('buildRows', buildRowsStart);
  const mapRowsStart = Date.now();
  const prefetchedAssignments = Array.isArray(loadedSource?.allAssignments)
    ? loadedSource.allAssignments
    : [...(resolvedViewerContext.assignmentMap || new Map()).values()];
  const sessionReportInstanceRows = mapSessionReportInstanceRowsFromList({
    listRows,
    classId: cleanClassId,
    sessionId: cleanSessionId,
    sessionDate,
    viewerContext: resolvedViewerContext,
    prefetchedStudents,
    prefetchedClass
  });
  if (typeof onPerfStep === 'function') onPerfStep('mapRows', mapRowsStart);
  const reconciliationStart = Date.now();
  const sessionRosterReconciliation = await buildSessionRosterReconciliation({
    classId: cleanClassId,
    sessionId: cleanSessionId,
    sessionDate,
    sessionRoster,
    reqUser,
    prefetchedStudents,
    prefetchedClass,
    prefetchedListRows: listRows,
    prefetchedReportAssignments: prefetchedAssignments
  });
  if (typeof onPerfStep === 'function') onPerfStep('reconciliation', reconciliationStart);

  return {
    listRows,
    loadedSource,
    sessionReportInstanceRows,
    sessionRosterReconciliation,
    viewerContext: resolvedViewerContext
  };
}

async function buildSessionReportInstanceRows({
  classId,
  sessionId,
  sessionDate = '',
  reqUser,
  viewerContext = null,
  sessionRoster = [],
  prefetchedStudents = null,
  prefetchedClass = null,
  prefetchedListRows = null
} = {}) {
  const cleanClassId = String(classId || '').trim();
  const cleanSessionId = String(sessionId || '').trim();
  if (!cleanClassId || !cleanSessionId) return [];

  const baseViewerContext = viewerContext || await buildSessionReportViewerContext({
    classId: cleanClassId,
    sessionRoster,
    reqUser,
    isReportAdminViewer: false,
    prefetchedStudents
  });
  const sessionsForViewer = prefetchedClass?.sessions
    || await schoolDataService.getClassSessions(cleanClassId, reqUser);
  const sessionForViewer = (Array.isArray(sessionsForViewer) ? sessionsForViewer : [])
    .find((row) => idsEqual(row?.sessionId || row?.id, cleanSessionId)) || null;
  const resolvedViewerContext = {
    ...baseViewerContext,
    session: sessionForViewer
  };

  const allRows = Array.isArray(prefetchedListRows)
    ? prefetchedListRows
    : await reportViewService.buildInstanceListRows({
      reqUser,
      sessionFilter: cleanSessionId,
      sessionDateFilter: sessionDate,
      classIds: [cleanClassId],
      prefetchedStudents,
      prefetchedClass
    });
  return mapSessionReportInstanceRowsFromList({
    listRows: allRows,
    classId: cleanClassId,
    sessionId: cleanSessionId,
    sessionDate,
    viewerContext: resolvedViewerContext,
    prefetchedStudents,
    prefetchedClass
  });
}

async function listUnsubmittedSessionReports({
  classId,
  sessionId,
  sessionDate = '',
  reqUser,
  sessionRoster = []
} = {}) {
  const viewerContext = await buildSessionReportViewerContext({
    classId,
    sessionRoster,
    reqUser,
    isReportAdminViewer: true
  });
  const rows = await buildSessionReportInstanceRows({
    classId,
    sessionId,
    sessionDate,
    reqUser,
    viewerContext,
    sessionRoster
  });
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => !isReportRowSubmitted(row))
    .map(mapPendingReportDto);
}

module.exports = {
  parseDateOnly,
  instanceRowMatchesSession,
  formatInstanceStatusBadgeClass,
  canViewerSeeSessionReportRow,
  buildSessionReportViewerContext,
  buildSessionReportManageBundle,
  buildSessionReportInstanceRows,
  buildSessionRosterReconciliation,
  mapSessionReportInstanceRowsFromList,
  mapRowToDto,
  resolveSessionFillReportsOpenHref,
  attachSessionFillReportsOpenMeta,
  isReportRowSubmitted,
  isSessionCompletionStatusByMeta,
  listUnsubmittedSessionReports,
  mapPendingReportDto
};
