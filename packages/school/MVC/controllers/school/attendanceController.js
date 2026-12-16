// MVC/controllers/school/attendanceController.js
const schoolDataService = require('../../services/school/schoolDataService');
const schoolIdentityLookupService = require('../../services/school/schoolIdentityLookupService');
const { requireCoreModule } = require('../../services/school/schoolCoreContracts');
const { idsEqual } = requireCoreModule('MVC/utils/idAdapter');
const { resolveOrgTodayFromRequest, resolveOrgTodayFromContext } = requireCoreModule('MVC/utils/timezoneUtils');
const chatRepository = requireCoreModule('MVC/repositories/chatRepository');
const socketService = requireCoreModule('MVC/services/socketService'); // IMPORT SOCKET SERVICE
const sessionStatusPolicyService = require('../../services/school/sessionStatusPolicyService');
const sessionAttendanceEditAccessService = require('../../services/school/sessionAttendanceEditAccessService');
const sessionAccessPolicyModel = require('../../models/school/sessionAccessPolicyModel');
const sessionNavigationService = require('../../services/school/sessionNavigationService');
const classEnrollmentReadService = require('../../services/school/classEnrollmentReadService');
const classEnrollmentSessionApplicabilityService = require('../../services/school/classEnrollmentSessionApplicabilityService');
const leaveRequestService = require('../../services/school/leaveRequestService');
const attendanceMatrixMetricsService = require('../../services/school/attendanceMatrixMetricsService');
const attendanceExcelExportService = require('../../services/school/attendanceExcelExportService');
const attendanceMatrixPolicyModel = require('../../models/school/attendanceMatrixPolicyModel');
const attendanceMarkAppearancePolicyModel = require('../../models/school/attendanceMarkAppearancePolicyModel');
const attendanceMarkAppearanceService = require('../../services/school/attendanceMarkAppearanceService');
const schoolStudentProfileLinkService = require('../../services/school/schoolStudentProfileLinkService');
const schoolStudentMgmtEmbedService = require('../../services/school/schoolStudentMgmtEmbedService');
const schoolFileService = require('../../services/school/schoolFileService');
const accessService = requireCoreModule('MVC/services/security/index');
const { SECTIONS, OPERATIONS } = require('../../../config/accessConstants');
const adminAuthorityService = requireCoreModule('MVC/services/adminAuthorityService');
const schoolAdminAccessService = require('../../services/school/schoolAdminAccessService');
const schoolRecordAccessService = require('../../services/school/schoolRecordAccessService');
const matrixWindowService = require('../../services/school/matrixWindowService');
const matrixRollupService = require('../../services/school/matrixRollupService');
const studentAttendanceReportPolicyModel = require('../../models/school/studentAttendanceReportPolicyModel');
const studentAttendanceReportPolicyService = require('../../services/school/studentAttendanceReportPolicyService');
const enrollmentSessionMarksService = require('../../services/school/enrollmentSessionMarksService');
const classSessionCapacityService = require('../../services/school/classSessionCapacityService');
const rollingEnrollmentWorkspaceService = require('../../services/school/rollingEnrollmentWorkspaceService');
const attendanceChangeLogService = require('../../services/school/attendanceChangeLogService');
const { toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const {
    getAttendanceAccessForRequest,
    userCanMarkAttendanceExcused
} = require('../../services/school/attendanceMatrixAccessService');
const attendanceAccessService = require('../../services/school/attendanceAccessService');
const attendanceExcuseReasonPolicyModel = require('../../models/school/attendanceExcuseReasonPolicyModel');
const reportFunderDocxService = require('../../services/school/reportFunderDocxService');
const schoolSemiMonthlyReportByFunderService = require('../../services/school/schoolSemiMonthlyReportByFunderService');
const sessionManagementService = require('../../services/school/sessionManagementService');
const classAttendanceRosterOrderService = require('../../services/school/classAttendanceRosterOrderService');
const attendanceOperationPolicyService = require('../../services/school/attendanceOperationPolicyService');
const attendanceEnrollmentNaLockService = require('../../services/school/attendanceEnrollmentNaLockService');
const attendanceNaMarkingAccessService = require('../../services/school/attendanceNaMarkingAccessService');
const attendanceMentionChatService = require('../../services/school/attendanceMentionChatService');
const sessionAttendanceTimingDetailService = require('../../services/school/sessionAttendanceTimingDetailService');
const schoolRollingEnrollmentAccessService = require('../../services/school/schoolRollingEnrollmentAccessService');
const rollingEnrollmentFunderService = require('../../services/school/rollingEnrollmentFunderService');

function buildAttendanceRouteAccessContext(req) {
    return schoolDataService.buildRouteAccessContext(req);
}

async function resolveAttendanceAccessForRequest(req) {
    if (req._attendanceAccess) return req._attendanceAccess;
    const access = await getAttendanceAccessForRequest(req.user, req.ip);
    req._attendanceAccess = access;
    return access;
}

function assertAttendanceAccess(access, flagName, message) {
    if (!access?.[flagName]) {
        const error = new Error(message || 'You do not have permission for this attendance action.');
        error.statusCode = 403;
        throw error;
    }
}

function resolveSessionDateFromRequest(req) {
    return sessionNavigationService.normalizeSessionDate(
        req?.query?.sessionDate
        || req?.body?.sessionDate
        || req?.body?.date
        || ''
    );
}

function findAttendanceSessionIndex(sessions, sessionId, sessionDate = '') {
    return sessionNavigationService.findSessionIndexInList(sessions, sessionId, sessionDate);
}

async function getAttendanceClassOrThrow(req, classId) {
    const accessContext = buildAttendanceRouteAccessContext(req);
    const classData = await schoolDataService.getDataById('classes', classId, req.user, accessContext);
    if (!classData) {
        throw new Error(schoolRecordAccessService.CLASS_ACCESS_DENIED);
    }
    return classData;
}

function resolveClassTeacherName(classData = {}) {
    const instructors = Array.isArray(classData?.instructors) ? classData.instructors : [];
    const primary = instructors.find((row) => row && (row.primary === true || row.isPrimary === true))
        || instructors[0]
        || null;
    return String(primary?.name || primary?.displayName || '').trim();
}

function readPersonEmail(person = {}) {
    const emails = Array.isArray(person?.contact?.emails) ? person.contact.emails : [];
    return String(
        person?.contact?.email
        || person?.contact?.primaryEmail
        || person?.email
        || emails[0]?.email
        || ''
    ).trim();
}

function readUserEmail(user = {}) {
    return String(user?.email || user?.identity?.email || user?.profile?.email || '').trim();
}

function normalizeCommentMentions(mentions = []) {
    return (Array.isArray(mentions) ? mentions : [])
        .map((mention) => ({
            id: String(mention?.id || mention?.userId || '').trim(),
            name: String(mention?.name || mention?.displayName || '').trim(),
            email: String(mention?.email || '').trim()
        }))
        .filter((mention) => mention.id);
}

function buildUserContactLookup(users = []) {
    const byId = new Map();
    (Array.isArray(users) ? users : []).forEach((user) => {
        const id = String(user?.id || user?.userId || '').trim();
        if (!id) return;
        byId.set(id, {
            name: String(user?.displayName || user?.name || user?.username || '').trim(),
            email: readUserEmail(user)
        });
    });
    return byId;
}

function enrichAttendanceComments(comments = [], userById = new Map()) {
    return (Array.isArray(comments) ? comments : []).map((comment) => {
        if (!comment || typeof comment === 'string') return comment;
        const authorId = String(comment.authorId || '').trim();
        const lookup = authorId ? userById.get(authorId) : null;
        const mentions = normalizeCommentMentions(comment.mentions).map((mention) => {
            const mentionLookup = userById.get(mention.id);
            return {
                ...mention,
                name: mention.name || mentionLookup?.name || '',
                email: mention.email || mentionLookup?.email || ''
            };
        });
        return {
            ...comment,
            authorName: String(comment.authorName || lookup?.name || '').trim(),
            authorEmail: String(comment.authorEmail || lookup?.email || '').trim(),
            mentions
        };
    });
}

function getLatestClbLevelEntry(studentRecord = {}) {
    const history = Array.isArray(studentRecord?.clbLevelHistory) ? studentRecord.clbLevelHistory : [];
    return [...history].sort((a, b) => {
        const dateCmp = String(b?.recordedAt || '').localeCompare(String(a?.recordedAt || ''));
        if (dateCmp !== 0) return dateCmp;
        return String(b?.id || '').localeCompare(String(a?.id || ''));
    })[0] || null;
}

function resolveEnrollmentDatesForPerson({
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
    if (!matches.length) {
        return { enrollmentStartDate: '', enrollmentEndDate: '', funderType: '', funderId: '' };
    }

    const ws = normalizeDateOnly(windowStart) || '0000-01-01';
    const we = normalizeDateOnly(windowEnd) || '9999-12-31';
    const overlapping = matches.filter((row) => {
        const start = normalizeDateOnly(row?.startDate);
        if (!start) return false;
        const effectiveEnd = classEnrollmentSessionApplicabilityService.periodEffectiveEndDate(row) || '9999-12-31';
        return start <= we && effectiveEnd >= ws;
    });
    const pool = (overlapping.length ? overlapping : matches).slice().sort((a, b) => (
        String(b?.startDate || '').localeCompare(String(a?.startDate || ''))
    ));
    const chosen = pool[0] || null;
    if (!chosen) return { enrollmentStartDate: '', enrollmentEndDate: '', funderType: '', funderId: '' };

    const enrollmentStartDate = normalizeDateOnly(chosen.startDate);
    const rawEnd = normalizeDateOnly(chosen.endDate)
        || normalizeDateOnly(chosen.completionDate);
    const enrollmentEndDate = rawEnd && rawEnd !== '9999-12-31' ? rawEnd : '';
    return {
        enrollmentStartDate,
        enrollmentEndDate,
        funderType: String(chosen.funderType || '').trim(),
        funderId: String(chosen.funderId || '').trim()
    };
}

function resolveClbMapsForStudent(studentRecord = null) {
    const latest = getLatestClbLevelEntry(studentRecord || {});
    if (!latest) {
        return { clbCurrent: {}, clbGoal: {} };
    }
    return {
        clbCurrent: latest.current && typeof latest.current === 'object' ? latest.current : {},
        clbGoal: latest.goal && typeof latest.goal === 'object' ? latest.goal : {}
    };
}

function normalizeDateOnly(value) {
    const token = String(value || '').trim();
    if (!token) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
    const parsed = new Date(token);
    if (Number.isNaN(parsed.getTime())) return '';
    return parsed.toISOString().slice(0, 10);
}

async function assertAttendanceMatrixSessionEditable(req, classData, session) {
    const access = await resolveAttendanceAccessForRequest(req);
    const isSessionLocked = session.locked === true || String(session.locked) === 'true';
    const canOverride = Boolean(access.canOverrideSessionLock);
    if (isSessionLocked && !canOverride) {
        throw new Error('This session is locked and cannot be edited. Please contact an administrator.');
    }

    const canOverrideAttendanceEdit = canOverride || Boolean(access.canOverrideSessionLock);
    await sessionAttendanceEditAccessService.assertSessionAttendanceEditable({
        orgId: String(classData?.orgId || req.user?.activeOrgId || '').trim(),
        session,
        orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || '',
        canOverride: canOverrideAttendanceEdit
    });

    const statusMap = await sessionStatusPolicyService.getStatusMap(
        String(classData?.orgId || req.user?.activeOrgId || '').trim(),
        { includeInactive: true }
    );
    if (sessionStatusPolicyService.shouldForceNotApplicableAttendanceByMap(statusMap, {
        status: session?.status,
        notes: session?.notes
    })) {
        throw new Error('This original session is inactive because its status requires a make-up session. Attendance cannot be changed from the matrix. Create or open the make-up session instead.');
    }
}

function resolveDateWindow({ sessions = [], startDate = '', endDate = '', orgToday = '' } = {}) {
    const sessionDates = (Array.isArray(sessions) ? sessions : [])
        .map((row) => normalizeDateOnly(row?.date))
        .filter(Boolean)
        .sort();
    const fallbackToday = resolveOrgTodayFromContext({ orgToday });
    const start = normalizeDateOnly(startDate) || sessionDates[0] || fallbackToday;
    const end = normalizeDateOnly(endDate) || sessionDates[sessionDates.length - 1] || start;
    return { start, end };
}

function historicalRosterPeriodOverlapsWindow(period, windowStart, windowEnd) {
    const status = String(period?.status || '').trim().toLowerCase();
    const historical = classEnrollmentReadService.HISTORICAL_ROLLING_ROSTER_STATUSES.includes(status);
    const withdrawnScheduledClose = status === 'withdrawn'
        && classEnrollmentSessionApplicabilityService.isManualScheduledCloseForAttendance(period);
    if (!historical && !withdrawnScheduledClose) return false;
    const start = normalizeDateOnly(period?.startDate);
    const end = classEnrollmentSessionApplicabilityService.periodEffectiveEndDate(period) || '9999-12-31';
    const ws = normalizeDateOnly(windowStart);
    const we = normalizeDateOnly(windowEnd);
    if (!start || !ws || !we) return false;
    return start <= we && end >= ws;
}

function historicalRosterPeriodCoversDate(period, sessionDate) {
    const date = normalizeDateOnly(sessionDate);
    if (!date) return false;
    return historicalRosterPeriodOverlapsWindow(period, date, date);
}

function buildAttendanceApplicabilityKey(personId, sessionId) {
    return String(personId || '').trim() + '::' + String(sessionId || '').trim();
}

function isRollingEnrollmentClass(classData = {}) {
    return String(classData?.registrationMode || '').trim().toLowerCase() === 'rolling';
}

async function resolveAttendanceEnrollmentWindow({ classData, session, studentPersonId, reqUser }) {
    if (!isRollingEnrollmentClass(classData)) {
        return { withinEnrollmentWindow: true, reason: '', periodId: '' };
    }

    const [periodRows, students] = await Promise.all([
        schoolDataService.getClassEnrollmentPeriodsByClassId(classData.id, reqUser),
        schoolDataService.fetchAllData('students', {}, reqUser)
    ]);
    const studentToPersonMap = new Map(
        (Array.isArray(students) ? students : [])
            .map((row) => [String(row?.id || '').trim(), String(row?.personId || '').trim()])
            .filter(([studentId, personId]) => studentId && personId)
    );
    return classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentWindowForPerson({
        periodRows: Array.isArray(periodRows) ? periodRows : [],
        studentToPersonMap,
        personId: studentPersonId,
        session,
        activeOrgId: String(classData?.orgId || reqUser?.activeOrgId || '').trim(),
        allowedStatuses: classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES
    });
}

async function assertAttendanceEnrollmentWindow({ classData, session, studentPersonId, reqUser }) {
    const enrollmentWindow = await resolveAttendanceEnrollmentWindow({
        classData,
        session,
        studentPersonId,
        reqUser
    });
    if (enrollmentWindow.withinEnrollmentWindow) return enrollmentWindow;
    const sessionDate = normalizeDateOnly(session?.date) || 'this session date';
    throw new Error(`Attendance cannot be updated because this student was not enrolled in the class on ${sessionDate}.`);
}

async function assertRollingCapacityOneBeforeRosterAdd({
    classData,
    session,
    studentPersonId,
    reqUser
}) {
    if (!classSessionCapacityService.isRollingCapacityOneClass(classData)) return;
    const activeOrgId = toPublicId(classData?.orgId || reqUser?.activeOrgId || '');
    const [periodRows, students, statusMap] = await Promise.all([
        schoolDataService.getClassEnrollmentPeriodsByClassId(classData?.id, reqUser),
        schoolDataService.fetchAllData('students', {}, reqUser),
        sessionStatusPolicyService.getStatusMap(activeOrgId, { includeInactive: true })
    ]);
    const studentToPersonMap = rollingEnrollmentWorkspaceService.buildStudentToPersonMap(students, activeOrgId);
    let excludeStudentId = '';
    for (const [studentId, personId] of studentToPersonMap.entries()) {
        if (idsEqual(personId, studentPersonId)) {
            excludeStudentId = studentId;
            break;
        }
    }
    const forceNotApplicableSessionKeys = sessionStatusPolicyService.buildForceNotApplicableAttendanceSessionKeys(
        statusMap,
        [session]
    );
    rollingEnrollmentWorkspaceService.assertSessionHasCapacityForStudent({
        classData,
        session,
        periodRows: Array.isArray(periodRows) ? periodRows : [],
        studentToPersonMap,
        statusMap,
        forceNotApplicableSessionKeys,
        excludeStudentId,
        activeOrgId
    });
}

async function assertEnrollmentLockedAttendanceEditable(req, {
    classData,
    session,
    studentPersonId,
    nextAttendance,
    priorAttendance,
    nextRow = null,
    attendanceAccess: attendanceAccessOverride
}) {
    const attendanceAccess = attendanceAccessOverride || await resolveAttendanceAccessForRequest(req);
    const periodRows = await schoolDataService.getClassEnrollmentPeriodsByClassId(classData?.id, req.user);
    const existingRosterRecord = session.roster?.find((r) => idsEqual(r.personId, studentPersonId)) || null;
    const prior = priorAttendance !== undefined
        ? priorAttendance
        : existingRosterRecord?.attendance;
    attendanceEnrollmentNaLockService.assertCanLeaveEnrollmentNaLock({
        attendanceAccess,
        periodRows,
        classData,
        session,
        personId: studentPersonId,
        rosterRow: existingRosterRecord,
        nextAttendance: nextAttendance !== undefined ? nextAttendance : prior,
        priorAttendance: prior,
        nextRow: nextRow || {
            ...(existingRosterRecord || {}),
            attendance: nextAttendance !== undefined ? nextAttendance : prior
        }
    });
}

function isActiveAttendanceClass(row = {}) {
    const status = String(row?.status || '').trim().toLowerCase();
    return status === 'active';
}

function classBelongsToActiveOrg(row = {}, activeOrgId = '') {
    const scopedOrgId = String(activeOrgId || '').trim();
    if (!scopedOrgId) return true;
    const rowOrgId = String(row?.orgId || row?.organizationId || row?.schoolOrgId || '').trim();
    if (!rowOrgId) return true;
    return idsEqual(rowOrgId, scopedOrgId);
}

async function resolveAttendanceMarkAppearanceForRequest(req) {
    const activeOrgId = String(req.user?.activeOrgId || '').trim();
    if (!activeOrgId) {
        return attendanceMarkAppearanceService.resolvePolicy(attendanceMarkAppearanceService.DEFAULT_POLICY);
    }
    return attendanceMarkAppearancePolicyModel.getPolicyForOrg(activeOrgId);
}

async function showAttendancePage(req, res) {
    try {
        const attendanceAccess = await resolveAttendanceAccessForRequest(req);
        assertAttendanceAccess(
            attendanceAccess,
            'canOpenMatrix',
            'You do not have permission to open the Attendance Matrix.'
        );
        const {
            canEditRoster: canEditAttendanceRoster,
            canUploadFiles,
            canExportExcel,
            canPrintMatrix,
            canViewRollups,
            canViewChangeHistory,
            canMarkExcused: canMarkAttendanceExcused,
            canEditStudentRosterNote,
            canEditExcuseReference,
            canOverrideSessionLock,
            isAttendanceAdminViewer,
            canViewRosterFields
        } = attendanceAccess;

        const q = req.query || {};
        const initialClassId = String(q.classId || '').trim();
        const initialStartDate = String(q.startDate || '').trim();
        const initialEndDate = String(q.endDate || '').trim();
        const initialStudentId = String(q.studentId || '').trim();
        const initialSessionId = String(q.sessionId || '').trim();
        const initialSessionDate = String(q.sessionDate || '').trim();
        const initialCommentId = String(q.commentId || '').trim();
        const initialOpenNote = ['1', 'true', 'yes', 'on'].includes(String(q.openNote || '').trim().toLowerCase());
        const initialStudentName = String(q.studentName || '').trim();
        const initialRange = String(q.range || '').trim();
        let initialClassName = String(q.className || '').trim();
        if (initialClassId && !initialClassName) {
            try {
                const classRow = await schoolDataService.getDataById(
                    'classes',
                    initialClassId,
                    req.user,
                    buildAttendanceRouteAccessContext(req)
                );
                if (classRow?.title) initialClassName = String(classRow.title).trim();
            } catch (e) {
                /* leave name empty */
            }
        }

        const attendanceMarkAppearanceResolved = await resolveAttendanceMarkAppearanceForRequest(req);
        const parsePositiveLimit = (value) => {
            const n = Number(value);
            return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
        };
        const attendanceActionLimits = {
            maxAttempts: parsePositiveLimit(req.accessLimits?.maxAttempts),
            maxTimeMinutes: parsePositiveLimit(req.accessLimits?.maxTimeMinutes),
            maxVolumeKB: parsePositiveLimit(req.accessLimits?.maxVolumeKB)
        };

        const canOpenRollingEnrollment = await schoolRollingEnrollmentAccessService.canAccessRollingEnrollment(req.user);
        const activeOrgId = String(req.user?.activeOrgId || '').trim();
        const attendanceExcuseReasonPolicy = activeOrgId
            ? await attendanceExcuseReasonPolicyModel.getPolicyForOrg(activeOrgId)
            : { reasons: [] };
        const attendanceExcuseReasons = Array.isArray(attendanceExcuseReasonPolicy?.reasons)
            ? attendanceExcuseReasonPolicy.reasons
            : [];
        const canManageAttendanceExcuseReasons = attendanceAccessService.canManageExcuseReasonCatalog(attendanceAccess);
        const naMarkingPolicyForMatrix = await attendanceNaMarkingAccessService.loadNaMarkingPolicyForOrg(activeOrgId);
        const canMarkManualNa = await attendanceNaMarkingAccessService.canMarkManualNa({
            reqUser: req.user,
            ipAddress: req.ip,
            policy: naMarkingPolicyForMatrix
        });

        res.render('school/attendance/attendanceViewer', {
            title: 'Attendance Matrix',
            includeModal: true,
            includePrintManager: true,
            user: req.user,
            actionStateId: req.actionStateId,
            tableName: 'Attendance_Matrix',
            canEditAttendanceRoster,
            canMarkManualNa: Boolean(canMarkManualNa),
            isAttendanceAdminViewer,
            canMarkAttendanceExcused,
            canEditStudentRosterNote,
            canEditExcuseReference,
            canOverrideSessionLock,
            canUploadFiles,
            canExportExcel,
            canPrintMatrix,
            canViewRollups,
            canViewChangeHistory,
            canViewRosterFields,
            canShowEnrollmentClaims: Boolean(canMarkAttendanceExcused),
            showAttendanceAccessAlert: Boolean(attendanceAccess.canOpenMatrix && !attendanceAccess.canViewRosterFields),
            attendanceMarkAppearanceResolved,
            initialClassId,
            initialClassName,
            initialStartDate,
            initialEndDate,
            initialStudentId,
            initialSessionId,
            initialSessionDate,
            initialCommentId,
            initialOpenNote,
            initialStudentName,
            initialRange,
            attendanceActionLimits,
            canOpenRollingEnrollment,
            attendanceExcuseReasons,
            canManageAttendanceExcuseReasons,
            allAttendanceStatuses: attendanceMatrixMetricsService.ALL_ATTENDANCE_STATUSES_ORDERED,
            attendanceStatusMeta: attendanceMatrixMetricsService.ATTENDANCE_STATUS_META
        });
    } catch (error) {
        res.status(500).render('error', { title: 'Error', message: error.message, user: req.user });
    }
}

async function listActiveAttendanceClasses(req, res) {
    try {
        const attendanceAccess = await resolveAttendanceAccessForRequest(req);
        assertAttendanceAccess(
            attendanceAccess,
            'canViewRosterFields',
            'You need SCHOOL_ATTENDANCES READ_ALL access to load attendance classes.'
        );
        const activeOrgId = String(req.user?.activeOrgId || '').trim();
        const routeAccessContext = buildAttendanceRouteAccessContext(req);
        const classes = await schoolDataService.fetchAllData('classes', {}, req.user, routeAccessContext);
        const items = (Array.isArray(classes) ? classes : [])
            .filter((row) => classBelongsToActiveOrg(row, activeOrgId))
            .filter(isActiveAttendanceClass)
            .map((row) => ({
                id: String(row?.id || '').trim(),
                classId: String(row?.id || '').trim(),
                title: String(row?.title || row?.name || row?.id || '').trim(),
                name: String(row?.title || row?.name || row?.id || '').trim(),
                status: String(row?.status || '').trim(),
                orgId: String(row?.orgId || '').trim(),
                registrationMode: String(row?.registrationMode || '').trim(),
                cycleNo: row?.cycleNo || ''
            }))
            .filter((row) => row.id)
            .sort((a, b) => String(a.title || a.id).localeCompare(String(b.title || b.id)));

        res.json({
            status: 'success',
            items,
            data: items,
            total: items.length
        });
    } catch (error) {
        res.status(400).json({ status: 'error', message: error.message });
    }
}

async function buildSessionAttendanceEditAccessBySessionId(sessions = [], {
    orgId = '',
    orgTimeZone = 'UTC',
    statusMap = null
} = {}) {
    const orgKey = String(orgId || '').trim();
    const policy = await sessionAccessPolicyModel.getPolicyForOrg(orgKey);
    const periodByDate = new Map();
    const accessBySessionId = new Map();
    const uniqueSessions = [];
    const seenSessionIds = new Set();
    (Array.isArray(sessions) ? sessions : []).forEach((session) => {
        const sessionId = String(session?.sessionId || session?.id || '').trim();
        if (!sessionId || seenSessionIds.has(sessionId)) return;
        seenSessionIds.add(sessionId);
        uniqueSessions.push(session);
    });

    await Promise.all(uniqueSessions.map(async (session) => {
        const sessionId = String(session?.sessionId || session?.id || '').trim();
        const dateKey = String(session?.date || '').trim();
        let timesheetPeriod = periodByDate.get(dateKey);
        if (timesheetPeriod === undefined) {
            timesheetPeriod = await sessionAttendanceEditAccessService.findTimesheetPeriodForSessionDate(orgKey, dateKey);
            periodByDate.set(dateKey, timesheetPeriod);
        }
        const access = await sessionAttendanceEditAccessService.resolveSessionSectionEditAccess({
            orgId: orgKey,
            session,
            policy,
            orgTimeZone,
            timesheetPeriod,
            statusMap,
            target: 'attendance'
        });
        accessBySessionId.set(sessionId, access);
    }));

    return accessBySessionId;
}

function resolveMatrixAttendanceEditLocked(editAccess, { canEditRoster = false, canOverrideAttendanceEdit = false } = {}) {
    if (!canEditRoster) return true;
    if (!editAccess || editAccess.editable) return false;
    return !canOverrideAttendanceEdit;
}

function buildAttendanceMatrixRecordForSession(stu, ses, context = {}) {
    const {
        rosterMaps,
        classData,
        orgPolicyCatalog,
        attendancePolicy,
        enabledAttendanceStatuses,
        getApplicabilityForSession,
        getEnrollmentWindowForSession,
        forceNotApplicableSessionKeys,
        userContactById,
        rollingPeriodRows,
        classId,
        registrationMode
    } = context;

    const rosterRecordRaw = matrixWindowService.rosterRecordForSession(rosterMaps, ses, stu.personId);
    const rosterRecord = rosterRecordRaw
        ? attendanceMatrixMetricsService.normalizeLegacyAbsenceExcusedRecord(rosterRecordRaw)
        : null;
    const sessionLocked = ses.locked === true || String(ses.locked) === 'true';
    const sessionKey = String(ses?.sessionId || ses?.id || '').trim();
    const attendanceEditAccess = context.sessionAttendanceEditBySessionId?.get(sessionKey) || null;
    const attendanceEditLocked = resolveMatrixAttendanceEditLocked(attendanceEditAccess, {
        canEditRoster: Boolean(context.canEditRoster),
        canOverrideAttendanceEdit: Boolean(context.canOverrideAttendanceEdit)
    });
    const applicabilityState = getApplicabilityForSession(stu, ses);
    const enrollmentWindow = getEnrollmentWindowForSession(stu, ses);
    const withinEnrollmentWindow = enrollmentWindow.withinEnrollmentWindow === true;
    const forceNotApplicable = forceNotApplicableSessionKeys.has(String(ses?.sessionId || ses?.id || '').trim())
        || forceNotApplicableSessionKeys.has(String(ses?.date || '').trim());
    const expectedForSession = withinEnrollmentWindow && !forceNotApplicable && Boolean(applicabilityState.expected);
    const hasApprovedLeave = applicabilityState.reason === 'approved_leave';
    let status = !withinEnrollmentWindow
        ? attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
        : (forceNotApplicable
        ? attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
        : (rosterRecord
            ? attendanceMatrixMetricsService.normalizeAttendanceStatusForSave(rosterRecord.attendance, '')
            : (expectedForSession ? '' : attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE)));
    let applicability = !withinEnrollmentWindow
        ? 'not_enrolled'
        : (forceNotApplicable ? 'makeup_required' : (rosterRecord ? 'manual' : (expectedForSession ? 'expected_missing' : (applicabilityState.reason || 'not_enrolled'))));
    if (withinEnrollmentWindow && !forceNotApplicable && hasApprovedLeave && (!rosterRecord || attendanceMatrixMetricsService.isAbsentLikeStatus(status))) {
        status = attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE;
        applicability = 'approved_leave';
    } else if (withinEnrollmentWindow && !forceNotApplicable && status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE && rosterRecord) {
        applicability = 'manual_not_applicable';
    }
    const scheduledMinutes = attendanceMatrixMetricsService.scheduledMinutesFromSession(
        ses,
        attendancePolicy.scheduledMinutes
    );
    const record = {
        sessionId: ses.sessionId,
        date: ses.date,
        status,
        applicability,
        expectedForSession,
        withinEnrollmentWindow,
        enrollmentWindowReason: withinEnrollmentWindow ? '' : enrollmentWindow.reason,
        hasApprovedLeave,
        lateMinutes: status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE ? 0 : (rosterRecord?.lateMinutes || 0),
        earlyLeaveMinutes: status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE ? 0 : (rosterRecord?.earlyLeaveMinutes || 0),
        attendanceArrivalTime: status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
            ? ''
            : String(rosterRecord?.attendanceArrivalTime || '').trim(),
        attendanceLeaveTime: status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
            ? ''
            : String(rosterRecord?.attendanceLeaveTime || '').trim(),
        breakLateMinutes: status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
            ? 0
            : Math.max(0, Math.floor(Number(rosterRecord?.breakLateMinutes) || 0)),
        breakEarlyLeaveMinutes: status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
            ? 0
            : Math.max(0, Math.floor(Number(rosterRecord?.breakEarlyLeaveMinutes) || 0)),
        lateExcused: status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
            ? false
            : Boolean(attendanceMatrixMetricsService.normalizeAttendanceTimingFields(rosterRecord).lateExcused),
        earlyLeaveExcused: status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
            ? false
            : Boolean(attendanceMatrixMetricsService.normalizeAttendanceTimingFields(rosterRecord).earlyLeaveExcused),
        absenceExcused: status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
            ? false
            : Boolean(attendanceMatrixMetricsService.normalizeAbsenceExcusedFields(rosterRecord).absenceExcused),
        excuseRef: rosterRecord?.excuseRef || '',
        excuseAttachment: rosterRecord?.excuseAttachment || null,
        teacherNotes: (rosterRecord?.notes) || ses.notes || '',
        rosterStudentNotes: rosterRecord?.notes || '',
        sessionLevelNote: ses.notes || '',
        sessionLocked,
        attendanceEditLocked,
        attendanceEditDeadlineDateKey: attendanceEditAccess?.deadlineDateKey || '',
        comments: enrichAttendanceComments(rosterRecord?.comments || [], userContactById),
        scheduledMinutes
    };
    const recordPolicy = attendanceMatrixMetricsService.resolvePolicyForScheduledMinutes(
        classData,
        orgPolicyCatalog,
        scheduledMinutes
    );
    const ruled = attendanceMatrixMetricsService.applyAttendanceMatrixRosterRules(
        {
            attendance: record.status,
            lateMinutes: record.lateMinutes,
            earlyLeaveMinutes: record.earlyLeaveMinutes,
            lateExcused: record.lateExcused,
            earlyLeaveExcused: record.earlyLeaveExcused,
            absenceExcused: record.absenceExcused
        },
        recordPolicy,
        enabledAttendanceStatuses
    );
    record.status = attendanceMatrixMetricsService.coerceAttendanceStatusToEnabled(
        ruled.attendance,
        enabledAttendanceStatuses
    );
    record.lateMinutes = ruled.lateMinutes;
    record.earlyLeaveMinutes = ruled.earlyLeaveMinutes;
    record.lateExcused = ruled.lateExcused;
    record.earlyLeaveExcused = ruled.earlyLeaveExcused;
    record.absenceExcused = ruled.absenceExcused;
    record.status = attendanceMatrixMetricsService.resolveEffectiveAttendanceStatus(
        record,
        recordPolicy,
        enabledAttendanceStatuses
    );
    record.enrollmentNaLock = false;
    if (registrationMode === 'rolling'
        && record.status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
        && rosterRecord) {
        record.enrollmentNaLock = attendanceEnrollmentNaLockService.isEnrollmentNaLockActive({
            periodRows: rollingPeriodRows,
            classId,
            session: ses,
            personId: stu.personId,
            rosterRow: rosterRecord
        });
    }
    return record;
}

async function buildAttendanceMatrixPayload(req, options = {}) {
        const query = req?.query && typeof req.query === 'object' ? req.query : {};
        let { classId, startDate, endDate } = query;
        if (!classId) throw new Error('Class ID is required.');

        const attendanceAccess = await resolveAttendanceAccessForRequest(req);
        assertAttendanceAccess(
            attendanceAccess,
            'canViewRosterFields',
            'You need SCHOOL_ATTENDANCES READ_ALL access to view attendance fields.'
        );

        const scopeId = attendanceAccess.readAllScopeId || attendanceAccess.updateScopeId || attendanceAccess.readScopeId;
        const policyWindow = attendanceOperationPolicyService.resolveAttendanceDateWindow(
            scopeId,
            resolveOrgTodayFromRequest(req)
        );
        const clampedWindow = attendanceOperationPolicyService.clampDateWindow(startDate, endDate, policyWindow);
        startDate = clampedWindow.startDate;
        endDate = clampedWindow.endDate;

        const routeAccessContext = buildAttendanceRouteAccessContext(req);
        const classData = await getAttendanceClassOrThrow(req, classId);
        
        const allSessions = await schoolDataService.getClassSessions(classId, req.user, routeAccessContext);

        const statusMap = await sessionStatusPolicyService.getStatusMap(classData?.orgId || req.user?.activeOrgId || '', {
            includeInactive: true
        });
        const filteredSessions = [];
        (allSessions || []).forEach((sessionRow) => {
            if (sessionStatusPolicyService.shouldExcludeFromAttendanceByMap(statusMap, {
                status: sessionRow?.status,
                notes: sessionRow?.notes
            })) return;
            if (startDate && sessionRow.date < startDate) return;
            if (endDate && sessionRow.date > endDate) return;
            filteredSessions.push(sessionRow);
        });
        filteredSessions.sort((a, b) => new Date(a.date) - new Date(b.date));

        const [persons, students, taggableUsersPayload] = await Promise.all([
            schoolIdentityLookupService.listSchoolPersonRecords({
                reqUser: req.user,
                requireSchoolRole: false,
                query: { limit: 1000 }
            }).then((payload) => payload.allRows || payload.rows || []),
            schoolDataService.fetchAllData('students', {}, req.user),
            schoolIdentityLookupService.listTaggableUsers({
                reqUser: req.user,
                query: { limit: 1000 }
            }).catch(() => ({ allRows: [], rows: [] }))
        ]);
        const userContactById = buildUserContactLookup(
            taggableUsersPayload.allRows || taggableUsersPayload.rows || []
        );

        const studentToPersonMap = new Map(
            (Array.isArray(students) ? students : [])
                .map((row) => [String(row?.id || '').trim(), String(row?.personId || '').trim()])
                .filter(([studentId, personId]) => studentId && personId)
        );

        const activeOrgId = String(req.user?.activeOrgId || classData?.orgId || '').trim();
        const forceNotApplicableSessionKeys = sessionStatusPolicyService.buildForceNotApplicableAttendanceSessionKeys(statusMap, filteredSessions);
        const sessionDates = filteredSessions.map((row) => String(row?.date || '').trim()).filter(Boolean);
        const enrollmentSnapshot = await classEnrollmentReadService.listActiveStudentIdsForClass({
            classId: classData.id,
            classItem: classData,
            reqUser: req.user,
            activeOrgId,
            sessionDates,
            startDate: String(startDate || '').trim(),
            endDate: String(endDate || '').trim(),
            // Attendance Matrix should use historical rolling rosters for matching session/date windows.
            canonicalStatuses: ['active']
        });
        const registrationMode = String(classData?.registrationMode || '').trim().toLowerCase();
        const activePersonIds = new Set();
        let rollingApplicability = null;
        const enrollmentPeriodRows = await schoolDataService.getClassEnrollmentPeriodsByClassId(classData.id, req.user)
            .then((rows) => (Array.isArray(rows) ? rows : []))
            .catch(() => []);
        let rollingPeriodRows = [];

        if (registrationMode === 'rolling') {
            rollingPeriodRows = enrollmentPeriodRows;
            rollingApplicability = await classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentApplicabilityWithLeaves({
                sessions: filteredSessions,
                periodRows: rollingPeriodRows,
                studentToPersonMap,
                activeOrgId,
                orgId: classData?.orgId || activeOrgId,
                reqUser: req.user,
                allowedStatuses: classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES,
                forceNotApplicableSessionKeys
            });
            const rollingRoster = await classEnrollmentReadService.listPersonIdsOverlappingEnrollmentWindow({
                classId: classData.id,
                classItem: classData,
                reqUser: req.user,
                activeOrgId,
                sessionDates,
                startDate: String(startDate || '').trim(),
                endDate: String(endDate || '').trim(),
                canonicalStatuses: Array.from(classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES),
                studentToPersonMap
            });
            rollingRoster.personIds.forEach((personId) => activePersonIds.add(String(personId || '').trim()));
        } else {
            const studentIds = enrollmentSnapshot.studentIds instanceof Set
                ? enrollmentSnapshot.studentIds
                : new Set();
            studentIds.forEach((id) => {
                const studentId = String(id || '').trim();
                if (!studentId) return;
                activePersonIds.add(String(studentToPersonMap.get(studentId) || studentId).trim());
            });
        }

        const personToStudentMap = schoolStudentProfileLinkService.buildPersonIdToStudentRecordIdMap(students, activeOrgId);
        const studentsById = new Map(
            (Array.isArray(students) ? students : [])
                .map((row) => [String(row?.id || '').trim(), row])
                .filter(([id]) => id)
        );
        const exportWindowStart = String(startDate || '').trim() || (sessionDates[0] || '');
        const exportWindowEnd = String(endDate || '').trim() || (sessionDates[sessionDates.length - 1] || '');
        const personById = new Map(
            (Array.isArray(persons) ? persons : [])
                .map((row) => [String(row?.id || '').trim(), row])
                .filter(([id]) => id)
        );
        const rosterNicknamesByPerson = classAttendanceRosterOrderService.normalizeAttendanceRosterNicknames(
            classData?.attendanceRosterNicknames
        );
        const activeFunders = activeOrgId
            ? await reportFunderDocxService.loadActiveFunderOptions(req.user, activeOrgId).catch(() => [])
            : [];
        const funderLabelById = new Map(
            (Array.isArray(activeFunders) ? activeFunders : []).map((row) => [
                String(row?.id || '').trim(),
                String(row?.label || row?.id || '').trim()
            ]).filter(([id]) => id)
        );
        funderLabelById.set(
            String(reportFunderDocxService.SELF_FUNDER_KEY || 'self').trim() || 'self',
            'Self Fund'
        );

        let studentList = Array.from(activePersonIds).map(uid => {
            const person = personById.get(String(uid || '').trim());
            const firstName = String(person?.name?.first || '').trim();
            const lastName = String(person?.name?.last || '').trim();
            const legalName = person
                ? (classAttendanceRosterOrderService.readPersonLegalName(person)
                  || `${firstName} ${lastName}`.trim()
                  || `Person ${uid}`)
                : `Person ${uid}`;
            const name = legalName;
            const studentRecordId = schoolStudentProfileLinkService.resolveStudentRecordId({
                personId: uid,
                personToStudentMap
            });
            const studentRecord = studentsById.get(String(studentRecordId || '').trim()) || null;
            const { enrollmentStartDate, enrollmentEndDate, funderType, funderId } = resolveEnrollmentDatesForPerson({
                periodRows: enrollmentPeriodRows,
                studentToPersonMap,
                personId: uid,
                studentRecordId,
                windowStart: exportWindowStart,
                windowEnd: exportWindowEnd
            });
            const { clbCurrent, clbGoal } = resolveClbMapsForStudent(studentRecord);
            return {
                personId: uid,
                name,
                legalName,
                rosterNickname: String(rosterNicknamesByPerson[uid] || '').trim(),
                firstName,
                lastName,
                email: readPersonEmail(person || {}),
                studentRecordId,
                enrollmentStartDate,
                enrollmentEndDate,
                funderType,
                funderId,
                funderLabel: rollingEnrollmentFunderService.resolveEnrollmentFunderLabel(
                    { funderType, funderId },
                    funderLabelById
                ),
                clbCurrent,
                clbGoal
            };
        });
        studentList.sort((a, b) => a.name.localeCompare(b.name));

        const parseIdFilterSet = (value) => {
            if (value === undefined || value === null || value === '') return null;
            return new Set(String(value).split(',').map((token) => token.trim()).filter(Boolean));
        };
        const sessionIdFilter = parseIdFilterSet(options.filterSessionIds);
        const personIdFilter = parseIdFilterSet(options.filterPersonIds);
        let matrixStudentList = studentList;
        let matrixSessions = filteredSessions;
        if (sessionIdFilter) {
            matrixSessions = filteredSessions.filter((ses) =>
                sessionIdFilter.has(String(ses?.sessionId || ses?.id || '').trim())
            );
        }
        if (personIdFilter) {
            matrixStudentList = studentList.filter((stu) =>
                personIdFilter.has(String(stu?.personId || '').trim())
            );
        }

        const attendancePolicyOrgId = String(req.user?.activeOrgId || classData?.orgId || '').trim();
        const [orgPolicyLayer, orgPolicyCatalog] = await Promise.all([
            attendanceMatrixPolicyModel.getPolicyForOrg(attendancePolicyOrgId),
            attendanceMatrixPolicyModel.getPolicyCatalogForOrg(attendancePolicyOrgId)
        ]);
        const attendancePolicy = attendanceMatrixMetricsService.resolvePolicy(classData, orgPolicyLayer);
        const enabledAttendanceStatuses = attendanceMatrixMetricsService.resolveEnabledAttendanceStatuses(classData);

        const getApplicabilityForSession = (stu, ses) => {
            if (registrationMode !== 'rolling') return { expected: true, reason: 'date_window' };
            return classEnrollmentSessionApplicabilityService.getApplicabilityState(
                rollingApplicability?.stateByKey,
                stu.personId,
                ses,
                ses?.sessionId || ses?.id
            ) || { expected: false, reason: 'not_enrolled' };
        };
        const enrollmentWindowStateByKey = new Map();
        const getEnrollmentWindowForSession = (stu, ses) => {
            if (registrationMode !== 'rolling') return { withinEnrollmentWindow: true, reason: '', periodId: '' };
            const key = buildAttendanceApplicabilityKey(stu.personId, ses?.sessionId || ses?.id);
            if (!enrollmentWindowStateByKey.has(key)) {
                enrollmentWindowStateByKey.set(key, classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentWindowForPerson({
                    periodRows: rollingPeriodRows,
                    studentToPersonMap,
                    personId: stu.personId,
                    session: ses,
                    activeOrgId,
                    allowedStatuses: classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES
                }));
            }
            return enrollmentWindowStateByKey.get(key);
        };

        const windowParams = options.windowParams || matrixWindowService.parseMatrixWindowQuery(query);
        const effectiveApplyWindow = options.applyWindow !== false && windowParams.applyWindow;
        const buildPlan = matrixWindowService.planAttendanceMatrixBuild(
            matrixStudentList.length,
            matrixSessions.length,
            { ...windowParams, applyWindow: effectiveApplyWindow }
        );
        const buildStudentList = matrixStudentList.slice(buildPlan.studentStart, buildPlan.studentEnd);
        const buildSessions = matrixSessions.slice(buildPlan.sessionStart, buildPlan.sessionEnd);
        const windowRosterMaps = matrixWindowService.buildRosterLookupMaps(buildSessions);
        const fullRosterMaps = matrixWindowService.buildRosterLookupMaps(matrixSessions);
        const orgIdForPolicies = String(classData?.orgId || activeOrgId).trim();
        const orgTimeZoneForPolicies = req.orgTimeZone || req.user?.activeOrgTimeZone || '';
        const [canOverrideClassAdmin, sessionAttendanceEditBySessionId] = await Promise.all([
            adminAuthorityService.isAdminForRequestAsync(
                req.user,
                SECTIONS.SCHOOL_CLASSES,
                OPERATIONS.UPDATE,
                { section: { id: SECTIONS.SCHOOL_CLASSES } }
            ),
            buildSessionAttendanceEditAccessBySessionId(matrixSessions, {
                orgId: orgIdForPolicies,
                orgTimeZone: orgTimeZoneForPolicies,
                statusMap
            })
        ]);
        const canOverrideAttendanceEdit = Boolean(
            canOverrideClassAdmin || attendanceAccess.canOverrideSessionLock
        );
        const recordBuildContext = {
            classData,
            orgPolicyCatalog,
            attendancePolicy,
            enabledAttendanceStatuses,
            getApplicabilityForSession,
            getEnrollmentWindowForSession,
            forceNotApplicableSessionKeys,
            userContactById,
            rollingPeriodRows,
            classId: classData.id,
            registrationMode,
            sessionAttendanceEditBySessionId,
            canEditRoster: Boolean(attendanceAccess.canEditRoster),
            canOverrideAttendanceEdit
        };

        const matrix = buildStudentList.map((stu) => {
            const records = buildSessions.map((ses) => buildAttendanceMatrixRecordForSession(stu, ses, {
                ...recordBuildContext,
                rosterMaps: windowRosterMaps
            }));
            const rollupRecords = matrixSessions.map((ses) => buildAttendanceMatrixRecordForSession(stu, ses, {
                ...recordBuildContext,
                rosterMaps: fullRosterMaps
            }));
            return { ...stu, records, _rollupRecords: rollupRecords };
        });

        const payload = {
            classId: classId,
            className: classData.title,
            teacherName: resolveClassTeacherName(classData),
            registrationMode: registrationMode === 'rolling' ? 'rolling' : 'term_based',
            startDate: String(startDate || '').trim(),
            endDate: String(endDate || '').trim(),
            sessions: buildSessions.map((s) => ({
                id: s.sessionId,
                date: s.date,
                status: s.status,
                startTime: String(s.startTime || '').trim(),
                endTime: String(s.endTime || '').trim()
            })),
            matrix,
            enabledAttendanceStatuses,
            enrollmentSource: registrationMode === 'rolling'
                ? 'canonical_active_only_rolling'
                : String(enrollmentSnapshot?.source || 'legacy'),
            enrollmentUsedFallback: Boolean(enrollmentSnapshot?.usedFallback),
            window: buildPlan.window,
            accessDateWindow: policyWindow,
            rosterNicknames: classAttendanceRosterOrderService.normalizeAttendanceRosterNicknames(
                classData?.attendanceRosterNicknames
            )
        };

        if (options.retainExportSessions) {
            payload.exportSessions = matrixSessions;
            payload.classDataForExport = classData;
        }

        const rolledUp = matrixRollupService.recomputeAttendanceMatrixRollups(payload, {
            classData,
            orgPolicyCatalog
        });
        const filtered = attendanceOperationPolicyService.filterMatrixPayloadForScope(rolledUp, attendanceAccess);
        if (options.retainExportSessions) {
            filtered.exportSessions = matrixSessions;
            filtered.classDataForExport = classData;
        }
        return filtered;
}

async function getAttendanceData(req, res) {
    try {
        const payload = await buildAttendanceMatrixPayload(req, {
            filterSessionIds: req.query?.sessionIds,
            filterPersonIds: req.query?.personIds
        });
        res.json({
            status: 'success',
            ...payload
        });
    } catch (error) {
        res.status(400).json({ status: 'error', message: error.message });
    }
}

async function exportAttendanceExcel(req, res) {
    try {
        const attendanceAccess = await resolveAttendanceAccessForRequest(req);
        assertAttendanceAccess(attendanceAccess, 'canExportExcel', 'You do not have permission to export attendance.');
        const payload = await buildAttendanceMatrixPayload(req, {
            applyWindow: false,
            filterSessionIds: req.query?.sessionIds,
            filterPersonIds: req.query?.personIds
        });
        const classData = await getAttendanceClassOrThrow(req, payload.classId);
        const orgPolicyCatalog = await attendanceMatrixPolicyModel.getPolicyCatalogForOrg(
            String(req.user?.activeOrgId || classData?.orgId || '').trim()
        );
        const filteredPayload = matrixRollupService.recomputeAttendanceMatrixRollups(payload, {
            classData,
            orgPolicyCatalog
        });
        const { buffer, filename } = await attendanceExcelExportService.buildAttendanceExcelWorkbook(filteredPayload);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('Content-Length', buffer.length);
        return res.status(200).send(buffer);
    } catch (error) {
        const wantsJson = String(req.headers.accept || '').includes('application/json')
            || String(req.headers['x-ajax-request'] || '') === 'true';
        if (wantsJson) {
            return res.status(400).json({ status: 'error', message: error.message });
        }
        return res.status(400).send(error.message || 'Unable to export attendance Excel.');
    }
}

function normalizeExportClassBodyEntry(entry = {}) {
    const classId = String(entry?.classId || '').trim();
    if (!classId) return null;
    const personIds = entry?.personIds != null
        ? (Array.isArray(entry.personIds) ? entry.personIds : String(entry.personIds).split(','))
        : null;
    const sessionIds = entry?.sessionIds != null
        ? (Array.isArray(entry.sessionIds) ? entry.sessionIds : String(entry.sessionIds).split(','))
        : null;
    return {
        classId,
        personIds: personIds
            ? personIds.map((id) => String(id || '').trim()).filter(Boolean)
            : null,
        sessionIds: sessionIds
            ? sessionIds.map((id) => String(id || '').trim()).filter(Boolean)
            : null
    };
}

async function exportAttendanceExcelCustom(req, res) {
    try {
        const attendanceAccess = await resolveAttendanceAccessForRequest(req);
        assertAttendanceAccess(attendanceAccess, 'canExportExcel', 'You do not have permission to export attendance.');
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const startDate = String(body.startDate || '').trim();
        const endDate = String(body.endDate || '').trim();
        const classEntries = (Array.isArray(body.classes) ? body.classes : [])
            .map((entry) => normalizeExportClassBodyEntry(entry))
            .filter(Boolean);
        if (!classEntries.length) {
            throw new Error('At least one class is required.');
        }

        const exportPayloads = [];
        for (const entry of classEntries) {
            const syntheticReq = {
                ...req,
                query: {
                    classId: entry.classId,
                    startDate,
                    endDate
                }
            };
            if (entry.personIds?.length) {
                syntheticReq.query.personIds = entry.personIds.join(',');
            }
            if (entry.sessionIds?.length) {
                syntheticReq.query.sessionIds = entry.sessionIds.join(',');
            }

            const payload = await buildAttendanceMatrixPayload(syntheticReq, {
                applyWindow: false,
                filterSessionIds: entry.sessionIds,
                filterPersonIds: entry.personIds
            });
            const classData = await getAttendanceClassOrThrow(req, entry.classId);
            const orgPolicyCatalog = await attendanceMatrixPolicyModel.getPolicyCatalogForOrg(
                String(req.user?.activeOrgId || classData?.orgId || '').trim()
            );
            const filteredPayload = matrixRollupService.recomputeAttendanceMatrixRollups(payload, {
                classData,
                orgPolicyCatalog
            });
            exportPayloads.push(filteredPayload);
        }

        const { buffer, filename } = await attendanceExcelExportService.buildAttendanceMultiClassExcelWorkbook(
            exportPayloads,
            { startDate, endDate }
        );
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('Content-Length', buffer.length);
        return res.status(200).send(buffer);
    } catch (error) {
        const wantsJson = String(req.headers.accept || '').includes('application/json')
            || String(req.headers['x-ajax-request'] || '') === 'true';
        if (wantsJson) {
            return res.status(400).json({ status: 'error', message: error.message });
        }
        return res.status(400).send(error.message || 'Unable to export custom attendance Excel.');
    }
}

async function postAttendanceRollups(req, res) {
    try {
        const attendanceAccess = await resolveAttendanceAccessForRequest(req);
        assertAttendanceAccess(attendanceAccess, 'canViewRollups', 'You do not have permission to view attendance rollups.');
        const classId = String(req.body?.classId || req.query?.classId || '').trim();
        if (!classId) throw new Error('Class ID is required.');
        const startDate = String(req.body?.startDate || req.query?.startDate || '').trim();
        const endDate = String(req.body?.endDate || req.query?.endDate || '').trim();
        const personIdsRaw = req.body?.personIds;
        const personIdFilter = personIdsRaw == null
            ? null
            : new Set(
                (Array.isArray(personIdsRaw) ? personIdsRaw : String(personIdsRaw).split(','))
                    .map((id) => String(id || '').trim())
                    .filter(Boolean)
            );

        const rollupReq = {
            ...req,
            query: {
                ...(req.query && typeof req.query === 'object' ? req.query : {}),
                classId,
                startDate,
                endDate
            }
        };
        const payload = await buildAttendanceMatrixPayload(rollupReq, { applyWindow: false });
        const rollups = {};
        (Array.isArray(payload?.matrix) ? payload.matrix : []).forEach((row) => {
            const personId = String(row?.personId || '').trim();
            if (!personId || !row?.summary) return;
            if (personIdFilter && !personIdFilter.has(personId)) return;
            rollups[personId] = row.summary;
        });
        return res.json({ status: 'success', rollups });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

// --- Interactive Comment Engine with Chat Integration ---
async function addAttendanceComment(req, res) {
    try {
        const attendanceAccess = await resolveAttendanceAccessForRequest(req);
        assertAttendanceAccess(attendanceAccess, 'canEditRoster', 'You do not have permission to add attendance comments.');
        const { classId, sessionId, studentPersonId, text, mentions, attachment } = req.body;
        if (!classId || !sessionId || !studentPersonId || !text) throw new Error('Missing required fields.');

        const accessContext = buildAttendanceRouteAccessContext(req);
        const classData = await getAttendanceClassOrThrow(req, classId);
        const sessions = await schoolDataService.getClassSessions(classId, req.user, accessContext);
        const sessionIndex = findAttendanceSessionIndex(sessions, sessionId, resolveSessionDateFromRequest(req));
        if (sessionIndex === -1) throw new Error('Session not found.');

        const session = sessions[sessionIndex];
        await assertAttendanceMatrixSessionEditable(req, classData, session);
        const canOverrideAttendanceEdit = await adminAuthorityService.isAdminForRequestAsync(
            req.user,
            SECTIONS.SCHOOL_ATTENDANCES,
            OPERATIONS.UPDATE,
            { section: { id: SECTIONS.SCHOOL_ATTENDANCES } }
        );
        await sessionManagementService.assertSessionOperationAllowed({
            classId,
            sessionId,
            session,
            classData,
            allSessions: sessions,
            reqUser: req.user,
            source: 'attendance_matrix',
            operation: sessionManagementService.SESSION_OPERATIONS.SAVE_ATTENDANCE,
            orgId: classData?.orgId,
            orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || '',
            canOverride: canOverrideAttendanceEdit
        });
        await assertAttendanceEnrollmentWindow({
            classData,
            session,
            studentPersonId,
            reqUser: req.user
        });
        await assertEnrollmentLockedAttendanceEditable(req, {
            classData,
            session,
            studentPersonId,
            attendanceAccess
        });

        if (!session.roster) session.roster = [];
        
        let rosterRecord = session.roster.find(r => idsEqual(r.personId, studentPersonId));
        
        if (!rosterRecord) {
            await assertRollingCapacityOneBeforeRosterAdd({
                classData,
                session,
                studentPersonId,
                reqUser: req.user
            });
            rosterRecord = { personId: studentPersonId, attendance: 'present', notes: '', comments: [] };
            session.roster.push(rosterRecord);
        }

        if (!rosterRecord.comments) rosterRecord.comments = [];

        const normalizedMentions = normalizeCommentMentions(mentions);
        const newComment = {
            id: 'cmt_' + Date.now(),
            authorId: req.user.id,
            authorName: req.user.identity?.displayName || req.user.name || req.user.username || 'Admin',
            authorEmail: readUserEmail(req.user),
            text: text.trim(),
            timestamp: new Date().toISOString(),
            mentions: normalizedMentions,
            attachment: attachment && typeof attachment === 'object' ? attachment : null
        };

        rosterRecord.comments.push(newComment);
        await schoolDataService.saveClassSessions(classId, sessions, req.user, accessContext);

        // =========================================================================
        // NEW: AUTOMATIC CHAT MESSAGE ENGINE
        // =========================================================================
        if (normalizedMentions.length > 0) {
            const className = classData ? classData.title : 'a class';
            let studentName = '';
            try {
                const person = await schoolDataService.getDataById(
                    'persons',
                    studentPersonId,
                    req.user,
                    accessContext
                );
                studentName = String(person?.displayName || person?.name || person?.fullName || '').trim();
            } catch (_) {
                /* optional display label for deep link */
            }
            const noteLink = attendanceMentionChatService.buildOpenAttendanceNoteHref({
                classId,
                studentPersonId,
                sessionId,
                sessionDate: session.date,
                commentId: newComment.id,
                studentName
            });
            const escapeHtml = (value) => String(value || '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
            const safeClassName = escapeHtml(className);
            const safeNoteText = escapeHtml(text.trim());
            const chatMsgContent = [
                '<i class="bi bi-pin-map-fill text-primary"></i> <strong>System Message:</strong>',
                `I mentioned you in an attendance note for <strong>${safeClassName}</strong> (Date: ${session.date}):`,
                '<br><br>',
                '<div style="border-left: 3px solid #0d6efd; padding-left: 10px; color: #6c757d; font-style: italic;">',
                `"${safeNoteText}"`,
                '</div>',
                '<br>',
                `<a href="${noteLink}" target="_blank" rel="noopener" class="text-decoration-none fw-bold">`,
                '<i class="bi bi-box-arrow-up-right"></i> Open Specific Note',
                '</a>'
            ].join('\n');

            for (const mention of normalizedMentions) {
                try {
                    // FIX 1: Strictly convert IDs to Strings to prevent "Unknown User" and duplicate chat bugs!
                    const authorIdStr = String(req.user.id);
                    const targetIdStr = String(mention.id);

                    // FIX 2: Get or create a direct conversation.
                    // Because the IDs are now Strings, chatModel will successfully find the existing chat!
                    const conv = await chatRepository.create({ userIds: [authorIdStr, targetIdStr] });

                    // FIX 3: Save the message to the chat database using the author's exact ID
                    const savedMsg = await chatRepository.addMessage(conv.id, authorIdStr, chatMsgContent.trim(), 'system', null);

                    // Broadcast the message in real-time via Socket.io
                    try {
                        const io = socketService.getIo();
                        io.to(conv.id).emit('new_message', {
                            convId: conv.id,
                            message: savedMsg
                        });
                    } catch (socketErr) {
                        // Ignore socket errors (e.g., if the user is currently offline)
                    }
                } catch (chatErr) {
                    console.error(`Failed to send chat message to ${mention.id}:`, chatErr);
                }
            }
        }
        // =========================================================================

        res.json({ status: 'success', message: 'Note added successfully.', comment: newComment });
    } catch (error) {
        res.status(400).json({ status: 'error', message: error.message });
    }
}

async function uploadAttendanceFile(req, res) {
    try {
        const attendanceAccess = await resolveAttendanceAccessForRequest(req);
        assertAttendanceAccess(attendanceAccess, 'canUploadFiles', 'You do not have permission to upload attendance files.');
        const classId = String(req.body?.classId || '').trim();
        const sessionId = String(req.body?.sessionId || '').trim();
        const studentPersonId = String(req.body?.studentPersonId || '').trim();
        const kind = String(req.body?.kind || 'attendance').trim() || 'attendance';
        if (!classId || !sessionId) throw new Error('classId and sessionId are required.');
        if (!req.file) throw new Error('No file was uploaded.');

        const accessContext = buildAttendanceRouteAccessContext(req);
        const classData = await getAttendanceClassOrThrow(req, classId);
        const sessions = await schoolDataService.getClassSessions(classId, req.user, accessContext);
        const session = (Array.isArray(sessions) ? sessions : []).find((row) => idsEqual(row?.sessionId, sessionId));
        if (!session) throw new Error('Session not found.');
        if (studentPersonId) {
            await assertAttendanceEnrollmentWindow({
                classData,
                session,
                studentPersonId,
                reqUser: req.user
            });
        }

        const file = schoolFileService.normalizeUploadedFile(req.file, {
            kind,
            classId,
            sessionId,
            studentPersonId,
            uploadedBy: req.user?.id
        });

        return res.json({ status: 'success', message: 'File uploaded.', file });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function updateAttendanceRosterCell(req, res) {
    try {
        const attendanceAccess = await resolveAttendanceAccessForRequest(req);
        assertAttendanceAccess(attendanceAccess, 'canEditRoster', 'You do not have permission to edit attendance.');
        const classId = String(req.body?.classId || '').trim();
        const sessionId = String(req.body?.sessionId || '').trim();
        const studentPersonId = String(req.body?.studentPersonId || '').trim();
        if (!classId || !sessionId || !studentPersonId) {
            throw new Error('classId, sessionId, and studentPersonId are required.');
        }

        const routeAccessContext = buildAttendanceRouteAccessContext(req);
        const classData = await getAttendanceClassOrThrow(req, classId);

        const sessions = await schoolDataService.getClassSessions(classId, req.user, routeAccessContext);
        const sessionIndex = findAttendanceSessionIndex(sessions, sessionId, resolveSessionDateFromRequest(req));
        if (sessionIndex === -1) throw new Error('Session not found.');

        const session = sessions[sessionIndex];
        await assertAttendanceMatrixSessionEditable(req, classData, session);
        const canOverrideAttendanceEdit = await adminAuthorityService.isAdminForRequestAsync(
            req.user,
            SECTIONS.SCHOOL_ATTENDANCES,
            OPERATIONS.UPDATE,
            { section: { id: SECTIONS.SCHOOL_ATTENDANCES } }
        );
        await sessionManagementService.assertSessionOperationAllowed({
            classId,
            sessionId,
            session,
            classData,
            allSessions: sessions,
            reqUser: req.user,
            source: 'attendance_matrix',
            operation: sessionManagementService.SESSION_OPERATIONS.SAVE_ATTENDANCE,
            orgId: classData?.orgId,
            orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || '',
            canOverride: canOverrideAttendanceEdit
        });
        await assertAttendanceEnrollmentWindow({
            classData,
            session,
            studentPersonId,
            reqUser: req.user
        });

        const existingRosterRecord = session.roster?.find((r) => idsEqual(r.personId, studentPersonId)) || null;
        const previousAttendance = existingRosterRecord?.attendance;
        const parseNonNegIntForLock = (v) => {
            const n = Number(v);
            return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
        };
        const attendanceProvided = req.body != null && Object.prototype.hasOwnProperty.call(req.body, 'attendance');
        const nextRowFromRequest = {
            ...(existingRosterRecord || {}),
            attendance: attendanceProvided ? req.body.attendance : previousAttendance,
            lateMinutes: req.body?.lateMinutes !== undefined
                ? parseNonNegIntForLock(req.body.lateMinutes)
                : existingRosterRecord?.lateMinutes,
            earlyLeaveMinutes: req.body?.earlyLeaveMinutes !== undefined
                ? parseNonNegIntForLock(req.body.earlyLeaveMinutes)
                : existingRosterRecord?.earlyLeaveMinutes,
            lateExcused: req.body?.lateExcused !== undefined
                ? attendanceMatrixMetricsService.normalizeAttendanceTimingExcuseFlag(req.body?.lateExcused)
                : existingRosterRecord?.lateExcused,
            earlyLeaveExcused: req.body?.earlyLeaveExcused !== undefined
                ? attendanceMatrixMetricsService.normalizeAttendanceTimingExcuseFlag(req.body?.earlyLeaveExcused)
                : existingRosterRecord?.earlyLeaveExcused
        };
        await assertEnrollmentLockedAttendanceEditable(req, {
            classData,
            session,
            studentPersonId,
            priorAttendance: previousAttendance,
            nextAttendance: attendanceProvided ? req.body.attendance : previousAttendance,
            nextRow: nextRowFromRequest,
            attendanceAccess
        });
        if (attendanceProvided && attendanceNaMarkingAccessService.isManualNaStatusChange({
            priorStatus: previousAttendance,
            nextStatus: req.body.attendance
        })) {
            const naMarkingPolicy = await attendanceNaMarkingAccessService.loadNaMarkingPolicyForOrg(
                classData?.orgId || req.user?.activeOrgId
            );
            await attendanceNaMarkingAccessService.assertCanMarkManualNa({
                reqUser: req.user,
                ipAddress: req.ip,
                policy: naMarkingPolicy
            });
        }
        const previousSnapshot = attendanceChangeLogService.rosterAttendanceSnapshot(existingRosterRecord || {});
        const savedExcuseState = {
            lateExcused: Boolean(attendanceMatrixMetricsService.normalizeAttendanceTimingFields(existingRosterRecord).lateExcused),
            earlyLeaveExcused: Boolean(attendanceMatrixMetricsService.normalizeAttendanceTimingFields(existingRosterRecord).earlyLeaveExcused),
            absenceExcused: Boolean(attendanceMatrixMetricsService.normalizeAbsenceExcusedFields(existingRosterRecord).absenceExcused),
            excuseRef: String(existingRosterRecord?.excuseRef || '').trim(),
            excuseAttachment: existingRosterRecord?.excuseAttachment && typeof existingRosterRecord.excuseAttachment === 'object'
                ? existingRosterRecord.excuseAttachment
                : null
        };
        const canMarkAttendanceExcused = Boolean(attendanceAccess.canMarkExcused);
        const canEditExcuseReference = Boolean(attendanceAccess.canEditExcuseReference);
        const canEditStudentRosterNote = Boolean(attendanceAccess.canEditStudentRosterNote);
        const canEditExcuseText = canMarkAttendanceExcused || canEditExcuseReference;
        const enabledAttendanceStatuses = attendanceMatrixMetricsService.resolveEnabledAttendanceStatuses(classData);
        const normalizedAttendance = attendanceProvided
            ? attendanceMatrixMetricsService.assertAttendanceStatusAllowedForSave({
                status: req.body.attendance,
                enabledStatuses: enabledAttendanceStatuses,
                previousStatus: previousAttendance,
                allowSystemNotApplicable: true
            })
            : attendanceMatrixMetricsService.normalizeAttendanceStatusForSave(previousAttendance, '');

        if (!session.roster) session.roster = [];
        let rosterRecord = session.roster.find((r) => idsEqual(r.personId, studentPersonId));
        if (!rosterRecord) {
            await assertRollingCapacityOneBeforeRosterAdd({
                classData,
                session,
                studentPersonId,
                reqUser: req.user
            });
            rosterRecord = { personId: studentPersonId, attendance: normalizedAttendance, notes: '', comments: [] };
            session.roster.push(rosterRecord);
        }

        if (attendanceProvided || !existingRosterRecord) {
            rosterRecord.attendance = normalizedAttendance;
        }

        const parseNonNegInt = (v) => {
            const n = Number(v);
            return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
        };
        const sessionScheduledMinutesForTiming = attendanceMatrixMetricsService.scheduledMinutesFromSession(
            session,
            attendanceMatrixPolicyModel.DEFAULT_POLICY.scheduledMinutes
        );
        const timingIncoming = {};
        if (req.body?.attendanceArrivalTime !== undefined) {
            timingIncoming.attendanceArrivalTime = String(req.body.attendanceArrivalTime || '').trim();
        }
        if (req.body?.attendanceLeaveTime !== undefined) {
            timingIncoming.attendanceLeaveTime = String(req.body.attendanceLeaveTime || '').trim();
        }
        if (req.body?.breakLateMinutes !== undefined) {
            timingIncoming.breakLateMinutes = parseNonNegInt(req.body.breakLateMinutes);
        }
        if (req.body?.breakEarlyLeaveMinutes !== undefined) {
            timingIncoming.breakEarlyLeaveMinutes = parseNonNegInt(req.body.breakEarlyLeaveMinutes);
        }
        if (req.body?.lateMinutes !== undefined) {
            timingIncoming.lateMinutes = parseNonNegInt(req.body.lateMinutes);
        }
        if (req.body?.earlyLeaveMinutes !== undefined) {
            timingIncoming.earlyLeaveMinutes = parseNonNegInt(req.body.earlyLeaveMinutes);
        }
        Object.assign(
            rosterRecord,
            sessionAttendanceTimingDetailService.resolveAttendanceTimingFieldsForSave(
                timingIncoming,
                existingRosterRecord || {},
                session,
                sessionScheduledMinutesForTiming
            )
        );
        if (canMarkAttendanceExcused) {
            if (req.body?.lateExcused !== undefined) {
                rosterRecord.lateExcused = attendanceMatrixMetricsService.normalizeAttendanceTimingExcuseFlag(req.body.lateExcused);
            }
            if (req.body?.earlyLeaveExcused !== undefined) {
                rosterRecord.earlyLeaveExcused = attendanceMatrixMetricsService.normalizeAttendanceTimingExcuseFlag(req.body.earlyLeaveExcused);
            }
            if (req.body?.absenceExcused !== undefined) {
                rosterRecord.absenceExcused = attendanceMatrixMetricsService.normalizeAttendanceTimingExcuseFlag(req.body.absenceExcused);
            }
        } else {
            rosterRecord.lateExcused = savedExcuseState.lateExcused;
            rosterRecord.earlyLeaveExcused = savedExcuseState.earlyLeaveExcused;
            rosterRecord.absenceExcused = savedExcuseState.absenceExcused;
        }
        if (canEditExcuseText) {
            if (req.body?.excuseRef !== undefined) {
                rosterRecord.excuseRef = String(req.body.excuseRef || '').trim();
            }
            if (req.body?.excuseAttachment !== undefined) {
                const incomingAttachment = req.body.excuseAttachment && typeof req.body.excuseAttachment === 'object'
                    ? req.body.excuseAttachment
                    : null;
                if (!incomingAttachment && savedExcuseState.excuseAttachment) {
                    assertAttendanceAccess(
                        attendanceAccess,
                        'canDeleteFiles',
                        'You do not have permission to delete attendance files.'
                    );
                }
                rosterRecord.excuseAttachment = incomingAttachment;
            }
        } else {
            if (req.body?.excuseRef !== undefined) {
                const nextExcuseRef = String(req.body.excuseRef || '').trim();
                if (nextExcuseRef !== savedExcuseState.excuseRef) {
                    assertAttendanceAccess(
                        attendanceAccess,
                        'canEditExcuseReference',
                        'You do not have permission to edit excuse reference notes.'
                    );
                }
            }
            if (req.body?.excuseAttachment !== undefined) {
                const incomingAttachment = req.body.excuseAttachment && typeof req.body.excuseAttachment === 'object'
                    ? req.body.excuseAttachment
                    : null;
                const hadAttachment = Boolean(savedExcuseState.excuseAttachment);
                if (incomingAttachment !== savedExcuseState.excuseAttachment && (incomingAttachment || hadAttachment)) {
                    assertAttendanceAccess(
                        attendanceAccess,
                        'canEditExcuseReference',
                        'You do not have permission to edit excuse reference files.'
                    );
                }
            }
            rosterRecord.excuseRef = savedExcuseState.excuseRef;
            rosterRecord.excuseAttachment = savedExcuseState.excuseAttachment;
        }
        if (req.body?.notes !== undefined) {
            const nextNotes = String(req.body.notes || '').trim();
            const prevNotes = String(existingRosterRecord?.notes || '').trim();
            if (nextNotes !== prevNotes) {
                assertAttendanceAccess(
                    attendanceAccess,
                    'canEditStudentRosterNote',
                    'You do not have permission to edit student roster notes.'
                );
            }
            rosterRecord.notes = canEditStudentRosterNote ? nextNotes : prevNotes;
        }
        if (!rosterRecord.comments) rosterRecord.comments = [];

        const orgPolicyCatalogCell = await attendanceMatrixPolicyModel.getPolicyCatalogForOrg(classData?.orgId || '');
        const sessionScheduledMinutes = attendanceMatrixMetricsService.scheduledMinutesFromSession(
            session,
            attendanceMatrixPolicyModel.DEFAULT_POLICY.scheduledMinutes
        );
        const orgPolicyLayerCell = attendanceMatrixMetricsService.pickOrgPolicyLayerForMinutes(
            orgPolicyCatalogCell,
            sessionScheduledMinutes
        );
        const matrixPolicyCell = attendanceMatrixMetricsService.resolvePolicy(classData, orgPolicyLayerCell);
        Object.assign(
            rosterRecord,
            attendanceMatrixMetricsService.applyAttendanceMatrixRosterRules(
                rosterRecord,
                matrixPolicyCell,
                enabledAttendanceStatuses
            )
        );
        rosterRecord.attendance = attendanceMatrixMetricsService.coerceAttendanceStatusToEnabled(
            rosterRecord.attendance,
            enabledAttendanceStatuses
        );
        const priorUnmarked = attendanceMatrixMetricsService.isUnmarkedAttendanceStatus(previousAttendance);
        const explicitUnmark = attendanceProvided
            && attendanceMatrixMetricsService.isUnmarkedAttendanceStatus(req.body.attendance);
        if (explicitUnmark || (priorUnmarked && !attendanceProvided)) {
            const timingTotals = attendanceMatrixMetricsService.normalizeAttendanceTimingFields(rosterRecord);
            if ((timingTotals.lateMinutes || 0) === 0 && (timingTotals.earlyLeaveMinutes || 0) === 0
                && attendanceMatrixMetricsService.isAbsentLikeStatus(rosterRecord.attendance)) {
                rosterRecord.attendance = '';
            }
        }

        await schoolDataService.saveClassSessions(classId, sessions, req.user, routeAccessContext);

        const rosterChanges = attendanceChangeLogService.diffRosterAttendanceChanges(
            [{
                personId: studentPersonId,
                attendance: previousSnapshot.status,
                lateMinutes: previousSnapshot.lateMinutes,
                earlyLeaveMinutes: previousSnapshot.earlyLeaveMinutes,
                lateExcused: previousSnapshot.lateExcused,
                earlyLeaveExcused: previousSnapshot.earlyLeaveExcused,
                absenceExcused: previousSnapshot.absenceExcused
            }],
            [rosterRecord]
        );
        if (rosterChanges.length) {
            await attendanceChangeLogService.appendChanges({
                orgId: classData?.orgId || req.user?.activeOrgId || '',
                classId,
                sessionId,
                sessionDate: String(session?.date || '').trim(),
                source: 'matrix_cell',
                changes: rosterChanges,
                reqUser: req.user
            });
        }

        await classEnrollmentSessionApplicabilityService.recomputeSessionCappedEnrollmentCompletionsForClass({
            classData,
            sessions,
            reqUser: req.user,
            activeOrgId: classData?.orgId || req.user?.activeOrgId || ''
        });
        const indexService = require('../../services/school/schoolIndexService');
        await indexService.rebuildIndexesForClass(classId);

        return res.json({
            status: 'success',
            message: 'Attendance updated.',
            record: {
                attendance: rosterRecord.attendance,
                lateMinutes: rosterRecord.lateMinutes || 0,
                earlyLeaveMinutes: rosterRecord.earlyLeaveMinutes || 0,
                attendanceArrivalTime: String(rosterRecord.attendanceArrivalTime || '').trim(),
                attendanceLeaveTime: String(rosterRecord.attendanceLeaveTime || '').trim(),
                breakLateMinutes: Math.max(0, Math.floor(Number(rosterRecord.breakLateMinutes) || 0)),
                breakEarlyLeaveMinutes: Math.max(0, Math.floor(Number(rosterRecord.breakEarlyLeaveMinutes) || 0)),
                lateExcused: Boolean(rosterRecord.lateExcused),
                earlyLeaveExcused: Boolean(rosterRecord.earlyLeaveExcused),
                absenceExcused: Boolean(rosterRecord.absenceExcused),
                excuseRef: rosterRecord.excuseRef || '',
                excuseAttachment: rosterRecord.excuseAttachment || null,
                notes: rosterRecord.notes || ''
            }
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function showStudentAttendanceReportPage(req, res) {
    try {
        const reportAccess = await attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip);
        const attendanceAccess = await resolveAttendanceAccessForRequest(req);
        const canExportAttendanceExcel = Boolean(attendanceAccess.canExportExcel);
        const {
            canEditRoster: canEditAttendanceRoster,
            canMarkExcused: canMarkAttendanceExcused,
            canEditStudentRosterNote,
            canEditExcuseReference,
            canOverrideSessionLock
        } = attendanceAccess;
        const q = req.query || {};
        const initialStartDate = String(q.startDate || '').trim();
        const initialEndDate = String(q.endDate || '').trim();
        const initialStudentIds = parseIdListParam(q.studentIds || q.personIds || '');
        let initialStudents = [];
        if (initialStudentIds.length) {
            const studentAttendanceReportService = require('../../services/school/studentAttendanceReportService');
            initialStudents = await studentAttendanceReportService.resolveSelectedStudents(req, initialStudentIds);
        }
        const activeOrgId = String(req.user?.activeOrgId || '').trim();
        const attendanceExcuseReasonPolicy = activeOrgId
            ? await attendanceExcuseReasonPolicyModel.getPolicyForOrg(activeOrgId)
            : { reasons: [] };
        const attendanceExcuseReasons = Array.isArray(attendanceExcuseReasonPolicy?.reasons)
            ? attendanceExcuseReasonPolicy.reasons
            : [];
        const canManageAttendanceExcuseReasons = attendanceAccessService.canManageExcuseReasonCatalog(attendanceAccess);
        const naMarkingPolicyForReport = await attendanceNaMarkingAccessService.loadNaMarkingPolicyForOrg(activeOrgId);
        const canMarkManualNa = await attendanceNaMarkingAccessService.canMarkManualNa({
            reqUser: req.user,
            ipAddress: req.ip,
            policy: naMarkingPolicyForReport
        });
        const policy = studentAttendanceReportPolicyService.resolvePolicy(activeOrgId
            ? await studentAttendanceReportPolicyModel.getPolicyForOrg(activeOrgId)
            : {});
        const attendanceMarkAppearanceResolved = await resolveAttendanceMarkAppearanceForRequest(req);
        const reportTemplate = policy.reportTemplateId
            ? await schoolDataService.getDataById('reportTemplates', policy.reportTemplateId, req.user)
            : null;
        const activeFunders = activeOrgId
            ? await reportFunderDocxService.loadActiveFunderOptions(req.user, activeOrgId).catch(() => [])
            : [];
        const funderPickerOptions = reportFunderDocxService.buildFunderPickerOptions(activeFunders);
        const overallReportTemplateLabels = [];
        for (const overallTemplateId of policy.overallReportTemplateIds || []) {
            // eslint-disable-next-line no-await-in-loop
            const overallTemplate = await schoolDataService.getDataById('overallReportTemplates', overallTemplateId, req.user);
            overallReportTemplateLabels.push({
                id: overallTemplateId,
                label: studentAttendanceReportPolicyService.formatTemplateLabel(
                    overallTemplate,
                    overallTemplateId
                )
            });
        }
        const canOpenRollingEnrollment = await schoolRollingEnrollmentAccessService.canAccessRollingEnrollment(req.user);

        const sarRenderLocals = {
            title: 'Student Attendance Report',
            includeModal: true,
            user: req.user,
            actionStateId: req.actionStateId,
            tableName: 'Student_Attendance_Report',
            attendanceMarkAppearanceResolved,
            initialStartDate,
            initialEndDate,
            initialStudentIds,
            initialStudents,
            canGenerateReport: Boolean(reportAccess.canGenerateReport && policy.reportTemplateId),
            canExportReport: Boolean(reportAccess.canExportReport),
            canExportAttendanceExcel,
            canOpenReport: Boolean(reportAccess.canOpenReport),
            canEditAttendanceRoster: Boolean(canEditAttendanceRoster),
            canMarkManualNa: Boolean(canMarkManualNa),
            canMarkAttendanceExcused: Boolean(canMarkAttendanceExcused),
            canShowEnrollmentClaims: Boolean(canMarkAttendanceExcused),
            canEditStudentRosterNote: Boolean(canEditStudentRosterNote),
            canEditExcuseReference: Boolean(canEditExcuseReference),
            canOverrideSessionLock: Boolean(canOverrideSessionLock),
            attendanceExcuseReasons,
            canManageAttendanceExcuseReasons,
            reportTemplateLabel: studentAttendanceReportPolicyService.formatTemplateLabel(
                reportTemplate,
                policy.reportTemplateId
            ),
            overallReportTemplateLabel: overallReportTemplateLabels[0]?.label || '',
            overallReportTemplateLabels,
            funderPickerOptions,
            canOpenRollingEnrollment
        };
        res.render('school/attendance/studentAttendanceReportViewer', {
            ...sarRenderLocals,
            ...schoolStudentMgmtEmbedService.embedRenderLocals(req, sarRenderLocals)
        });
    } catch (error) {
        res.status(500).render('error', { title: 'Error', message: error.message, user: req.user });
    }
}

async function getFunderStudentSelection(req, res) {
    try {
        const payload = await schoolSemiMonthlyReportByFunderService.buildFunderStudentSelectionPayload(req);
        return res.json({
            status: 'success',
            ...payload
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Could not load students for funder.'
        });
    }
}

async function generateStudentAttendanceReport(req, res) {
    try {
        const reportAccess = await attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip);
        if (!reportAccess.canGenerateReport) {
            return res.status(403).json({
                status: 'error',
                message: 'You do not have permission to generate student attendance reports.'
            });
        }
        const studentAttendanceReportGenerationService = require('../../services/school/studentAttendanceReportGenerationService');
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const fauxReq = {
            user: req.user,
            query: {
                startDate: body.startDate || req.query?.startDate,
                endDate: body.endDate || req.query?.endDate,
                studentIds: body.studentIds || req.query?.studentIds
            }
        };
        const result = await studentAttendanceReportGenerationService.generateStudentAttendanceReports(fauxReq);
        res.setHeader('Content-Type', result.contentType || 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${String(result.fileName || 'student_attendance_report').replace(/"/g, '')}"`);
        return res.send(result.buffer);
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Could not generate student attendance report.'
        });
    }
}

async function getStudentAttendanceReportData(req, res) {
    try {
        const studentAttendanceReportService = require('../../services/school/studentAttendanceReportService');
        const payload = await studentAttendanceReportService.buildStudentAttendanceReportPayload(req);
        res.json({
            status: 'success',
            ...payload
        });
    } catch (error) {
        res.status(400).json({ status: 'error', message: error.message });
    }
}

async function startStudentAttendanceReportDataJob(req, res) {
    try {
        const reportAccess = await attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip);
        if (!reportAccess.canOpenReport) {
            return res.status(403).json({
                status: 'error',
                message: 'You do not have permission to view student attendance reports.'
            });
        }
        const studentAttendanceReportService = require('../../services/school/studentAttendanceReportService');
        const sarExportJobService = require('../../services/school/sarExportJobService');
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const fauxReq = {
            user: req.user,
            query: {
                startDate: body.startDate || req.query?.startDate,
                endDate: body.endDate || req.query?.endDate,
                studentIds: body.studentIds || req.query?.studentIds
            }
        };
        const job = sarExportJobService.createJob({
            userId: req.user?.id || req.user?.userId,
            activeOrgId: req.user?.activeOrgId,
            jobType: 'report',
            totalItems: 0
        });
        sarExportJobService.startJob(job.id, async (runningJob) => {
            const reportPayload = await studentAttendanceReportService.buildStudentAttendanceReportPayload(fauxReq, {
                onProgress: ({ processed, total, phase }) => {
                    sarExportJobService.updateJobProgress(runningJob.id, {
                        processedItems: processed,
                        totalItems: total,
                        phase: phase || 'classMatrix'
                    });
                }
            });
            return { reportPayload };
        });
        return res.status(202).json({
            status: 'accepted',
            async: true,
            job: sarExportJobService.toPublicJob(job),
            pollUrl: `/school/attendances/report/api/report-jobs/${job.id}`
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Could not start report load.'
        });
    }
}

async function getStudentAttendanceReportExportPlan(req, res) {
    try {
        const reportAccess = await attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip);
        if (!reportAccess.canExportReport) {
            return res.status(403).json({
                status: 'error',
                message: 'You do not have permission to export student attendance reports.'
            });
        }
        const studentAttendanceReportGenerationService = require('../../services/school/studentAttendanceReportGenerationService');
        const q = req.query || {};
        const fauxReq = {
            user: req.user,
            query: {
                startDate: q.startDate,
                endDate: q.endDate,
                studentIds: q.studentIds || q.personIds
            }
        };
        const plan = await studentAttendanceReportGenerationService.buildStudentAttendanceReportExportPlan(fauxReq);
        return res.json({ status: 'success', plan });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Could not build student attendance export plan.'
        });
    }
}

async function getStudentAttendanceOverallSlots(req, res) {
    try {
        const reportAccess = await attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip);
        if (!reportAccess.canOpenReport) {
            return res.status(403).json({
                status: 'error',
                message: 'You do not have permission to view this student attendance report.'
            });
        }
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const personId = String(body.personId || req.query?.personId || '').trim();
        const studentIds = String(body.studentIds || personId || '').trim();
        if (!personId) {
            return res.status(400).json({ status: 'error', message: 'Select a student first.' });
        }
        const studentAttendanceReportGenerationService = require('../../services/school/studentAttendanceReportGenerationService');
        const fauxReq = {
            user: req.user,
            query: {
                startDate: body.startDate || req.query?.startDate,
                endDate: body.endDate || req.query?.endDate,
                studentIds
            }
        };
        const preview = await studentAttendanceReportGenerationService.previewOverallClassSlots(fauxReq, personId);
        return res.json({ status: 'success', preview });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Could not build the class slots.'
        });
    }
}

async function exportStudentAttendanceReportExcel(req, res) {
    try {
        const reportAccess = await attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip);
        const attendanceAccess = await resolveAttendanceAccessForRequest(req);
        if (!reportAccess.canExportReport && !attendanceAccess.canExportExcel) {
            return res.status(403).json({
                status: 'error',
                message: 'You do not have permission to export student attendance Excel.'
            });
        }
        const personId = String(req.query?.personId || '').trim();
        const startDate = String(req.query?.startDate || '').trim();
        const endDate = String(req.query?.endDate || '').trim();
        const sheetLayoutRaw = String(req.query?.sheetLayout || '').trim();
        const exportTemplateRaw = String(req.query?.exportTemplate || '').trim();
        const includeTeacherNameRaw = String(req.query?.includeTeacherName || '').trim();
        const studentAttendanceReportExcelExportService = require('../../services/school/studentAttendanceReportExcelExportService');
        const attendanceExcelExportService = require('../../services/school/attendanceExcelExportService');
        const sheetLayout = attendanceExcelExportService.normalizeStudentExcelSheetLayout(sheetLayoutRaw);
        const exportTemplate = attendanceExcelExportService.normalizeStudentExcelExportTemplate(exportTemplateRaw);
        const { buffer, filename } = await studentAttendanceReportExcelExportService.buildStudentAttendanceReportExcelExport(req, {
            personId,
            startDate,
            endDate,
            sheetLayout,
            exportTemplate,
            includeTeacherName: includeTeacherNameRaw
        });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('Content-Length', buffer.length);
        return res.status(200).send(buffer);
    } catch (error) {
        const wantsJson = String(req.headers.accept || '').includes('application/json')
            || String(req.headers['x-ajax-request'] || '') === 'true';
        if (wantsJson) {
            return res.status(Number(error?.statusCode) || 400).json({ status: 'error', message: error.message });
        }
        return res.status(Number(error?.statusCode) || 400).send(error.message || 'Unable to export student attendance Excel.');
    }
}

function buildStudentAttendanceReportExportFauxReq(req) {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    return {
        user: req.user,
        body,
        query: {
            startDate: body.startDate || req.query?.startDate,
            endDate: body.endDate || req.query?.endDate,
            studentIds: body.studentIds || req.query?.studentIds
        }
    };
}

function shouldRunSarExportAsync(body = {}, targetCount = 0) {
    const sarExportConfigService = require('../../services/school/sarExportConfigService');
    const asyncFlag = String(body.async || body.asyncExport || '').trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(asyncFlag)) return true;
    if (['0', 'false', 'no', 'off'].includes(asyncFlag)) return false;
    return targetCount >= sarExportConfigService.getAsyncExportMinTargets();
}

async function exportStudentAttendanceRawSnapshot(req, res) {
    try {
        const reportAccess = await attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip);
        if (!reportAccess.canExportReport) {
            return res.status(403).json({
                status: 'error',
                message: 'You do not have permission to export student attendance reports.'
            });
        }
        const sarRawSnapshotService = require('../../services/school/sarRawSnapshotService');
        const fauxReq = buildStudentAttendanceReportExportFauxReq(req);
        const snapshot = await sarRawSnapshotService.buildSarRawSnapshot(fauxReq);
        const file = sarRawSnapshotService.snapshotToDownloadBuffer(snapshot);
        res.setHeader('Content-Type', file.contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${String(file.fileName).replace(/"/g, '')}"`);
        res.setHeader('Content-Length', String(file.buffer.length));
        return res.send(file.buffer);
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Could not export attendance snapshot.'
        });
    }
}

async function postLocalExportTemplates(req, res) {
    try {
        const reportAccess = await attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip);
        if (!reportAccess.canExportReport) {
            return res.status(403).json({
                status: 'error',
                message: 'You do not have permission to export student attendance reports.'
            });
        }
        const sarLocalExportTemplatesService = require('../../services/school/sarLocalExportTemplatesService');
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const pack = body.snapshot
            ? await sarLocalExportTemplatesService.fetchLocalExportTemplatesForSnapshot(req, body.snapshot)
            : await sarLocalExportTemplatesService.fetchLocalExportTemplates(req, body);
        return res.json({ status: 'success', ...pack });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Could not load DOCX templates.'
        });
    }
}

async function prepareLocalExportFromSnapshot(req, res) {
    try {
        const reportAccess = await attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip);
        if (!reportAccess.canExportReport) {
            return res.status(403).json({
                status: 'error',
                message: 'You do not have permission to export student attendance reports.'
            });
        }
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const snapshot = body.snapshot;
        const targets = body.targets;
        const docxTemplates = body.docxTemplates || body.templates || {};
        const mergeMode = body.mergeMode || body.bundleMode || '';
        const sarSnapshotLocalPrepareService = require('../../services/school/sarSnapshotLocalPrepareService');
        const bundle = await sarSnapshotLocalPrepareService.prepareVirtualBundleFromSnapshot(snapshot, targets, {
            reqUser: req.user,
            docxTemplates,
            mergeMode
        });
        return res.json({ status: 'success', bundle });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Could not prepare local export from snapshot.'
        });
    }
}

async function exportStudentAttendanceRenderBundle(req, res) {
    try {
        const reportAccess = await attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip);
        if (!reportAccess.canExportReport) {
            return res.status(403).json({
                status: 'error',
                message: 'You do not have permission to export student attendance reports.'
            });
        }
        const sarLocalRenderBundleService = require('../../services/school/sarLocalRenderBundleService');
        const fauxReq = buildStudentAttendanceReportExportFauxReq(req);
        const result = await sarLocalRenderBundleService.buildSarLocalRenderBundleZip(fauxReq);
        const buffer = Buffer.isBuffer(result.buffer)
            ? result.buffer
            : Buffer.from(result.buffer || []);
        if (!buffer.length) {
            throw new Error('Render bundle completed but no file data was produced.');
        }
        res.setHeader('Content-Type', result.contentType || 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="${String(result.fileName || 'student_attendance_render_bundle.sarbundle.zip').replace(/"/g, '')}"`);
        res.setHeader('Content-Length', String(buffer.length));
        return res.send(buffer);
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Could not build the local render bundle.'
        });
    }
}

async function exportStudentAttendanceReport(req, res) {
    try {
        const reportAccess = await attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip);
        if (!reportAccess.canExportReport) {
            return res.status(403).json({
                status: 'error',
                message: 'You do not have permission to export student attendance reports.'
            });
        }
        const studentAttendanceReportGenerationService = require('../../services/school/studentAttendanceReportGenerationService');
        const sarExportJobService = require('../../services/school/sarExportJobService');
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const fauxReq = buildStudentAttendanceReportExportFauxReq(req);
        const targets = studentAttendanceReportGenerationService.parseTargets(body.targets);

        if (shouldRunSarExportAsync(body, targets.length)) {
            const job = sarExportJobService.createJob({
                userId: req.user?.id || req.user?.userId,
                activeOrgId: req.user?.activeOrgId,
                jobType: 'export',
                totalItems: targets.length
            });
            sarExportJobService.startJob(job.id, (runningJob) =>
                studentAttendanceReportGenerationService.exportStudentAttendanceReportSelections(fauxReq, {
                    jobId: runningJob.id,
                    onProgress: ({ processed, total, phase }) => {
                        sarExportJobService.updateJobProgress(runningJob.id, {
                            processedItems: processed,
                            totalItems: total,
                            phase: phase || 'export'
                        });
                    }
                })
            );
            return res.status(202).json({
                status: 'accepted',
                async: true,
                job: sarExportJobService.toPublicJob(job),
                pollUrl: `/school/attendances/report/api/report-jobs/${job.id}`
            });
        }

        const result = await studentAttendanceReportGenerationService.exportStudentAttendanceReportSelections(fauxReq);
        const buffer = Buffer.isBuffer(result.buffer)
            ? result.buffer
            : Buffer.from(result.buffer || []);
        if (!buffer.length) {
            throw new Error('Export completed but no file data was produced.');
        }
        const contentType = String(result.contentType || '').toLowerCase();
        const fileName = String(result.fileName || '').toLowerCase();
        if (contentType.includes('wordprocessingml') || fileName.endsWith('.docx')) {
            const reportDocxRenderService = require('../../services/school/reportDocxRenderService');
            reportDocxRenderService.assertValidDocxPackage(buffer, result.fileName || 'SAR export');
        }
        res.setHeader('Content-Type', result.contentType || 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${String(result.fileName || 'student_attendance_export').replace(/"/g, '')}"`);
        res.setHeader('Content-Length', String(buffer.length));
        return res.send(buffer);
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Could not export student attendance reports.'
        });
    }
}

async function getStudentAttendanceReportExportJob(req, res) {
    try {
        const reportAccess = await attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip);
        const sarExportJobService = require('../../services/school/sarExportJobService');
        const jobId = String(req.params?.jobId || '').trim();
        const job = sarExportJobService.getJobForUser(jobId, req.user);
        if (job.jobType === 'report') {
            if (!reportAccess.canOpenReport) {
                return res.status(403).json({
                    status: 'error',
                    message: 'You do not have permission to view student attendance reports.'
                });
            }
            const reportPayload = job.status === 'complete'
                ? sarExportJobService.getJobResultPayload(job)
                : null;
            return res.json({
                status: 'success',
                job: sarExportJobService.toPublicJob(job),
                downloadUrl: '',
                reportPayload: reportPayload ? { status: 'success', ...reportPayload } : null
            });
        }
        if (!reportAccess.canExportReport) {
            return res.status(403).json({
                status: 'error',
                message: 'You do not have permission to export student attendance reports.'
            });
        }
        return res.json({
            status: 'success',
            job: sarExportJobService.toPublicJob(job),
            downloadUrl: job.status === 'complete'
                ? `/school/attendances/report/api/report-jobs/${job.id}/download`
                : ''
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Could not load export job status.'
        });
    }
}

async function downloadStudentAttendanceReportExportJob(req, res) {
    try {
        const reportAccess = await attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip);
        if (!reportAccess.canExportReport) {
            return res.status(403).json({
                status: 'error',
                message: 'You do not have permission to export student attendance reports.'
            });
        }
        const sarExportJobService = require('../../services/school/sarExportJobService');
        const jobId = String(req.params?.jobId || '').trim();
        const job = sarExportJobService.getJobForUser(jobId, req.user);
        const buffer = sarExportJobService.readJobFile(job);
        res.setHeader('Content-Type', job.contentType || 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${String(job.fileName || 'student_attendance_export').replace(/"/g, '')}"`);
        res.setHeader('Content-Length', String(buffer.length));
        return res.send(buffer);
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Could not download export job.'
        });
    }
}

function parseIdListParam(value = '') {
    if (Array.isArray(value)) {
        return value.map((item) => String(item || '').trim()).filter(Boolean);
    }
    return String(value || '')
        .split(/[,|]/)
        .map((item) => String(item || '').trim())
        .filter(Boolean);
}

async function getAttendanceChangeLog(req, res) {
    try {
        const attendanceAccess = await resolveAttendanceAccessForRequest(req);
        assertAttendanceAccess(attendanceAccess, 'canViewChangeHistory', 'You do not have permission to view attendance change history.');
        const classId = String(req.query?.classId || '').trim();
        const sessionId = String(req.query?.sessionId || '').trim();
        const studentPersonId = String(req.query?.studentPersonId || '').trim();
        if (!classId || !sessionId || !studentPersonId) {
            throw new Error('classId, sessionId, and studentPersonId are required.');
        }

        const classData = await getAttendanceClassOrThrow(req, classId);
        const markPolicy = await resolveAttendanceMarkAppearanceForRequest(req);
        const entries = await attendanceChangeLogService.listForCell({
            classId,
            sessionId,
            studentPersonId,
            markPolicy
        }, {
            reqUser: req.user,
            accessContext: buildAttendanceRouteAccessContext(req)
        });

        return res.json({ status: 'success', entries });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function getAttendanceExcuseReasons(req, res) {
    try {
        const attendanceAccess = await resolveAttendanceAccessForRequest(req);
        const canViewFromSessions = await accessService.evaluateAccess({
            user: req.user,
            sectionId: SECTIONS.SCHOOL_SESSIONS,
            operationId: OPERATIONS.READ_ALL,
            ipAddress: req.ip
        }).then((row) => row?.allowed === true).catch(() => false);
        if (!attendanceAccess.canViewRosterFields && !canViewFromSessions) {
            const error = new Error('You do not have permission to view attendance excuse reasons.');
            error.statusCode = 403;
            throw error;
        }
        const activeOrgId = String(req.user?.activeOrgId || '').trim();
        if (!activeOrgId) throw new Error('Active organization is required.');
        const policy = await attendanceExcuseReasonPolicyModel.getPolicyForOrg(activeOrgId);
        const reasons = Array.isArray(policy?.reasons) ? policy.reasons : [];
        return res.json({
            status: 'success',
            reasons,
            canManage: attendanceAccessService.canManageExcuseReasonCatalog(attendanceAccess)
        });
    } catch (error) {
        const status = error.statusCode || 400;
        return res.status(status).json({ status: 'error', message: error.message });
    }
}

async function saveAttendanceExcuseReasons(req, res) {
    try {
        const attendanceAccess = await resolveAttendanceAccessForRequest(req);
        if (!attendanceAccessService.canManageExcuseReasonCatalog(attendanceAccess)) {
            const error = new Error('You do not have permission to manage excuse reasons.');
            error.statusCode = 403;
            throw error;
        }
        const activeOrgId = String(req.user?.activeOrgId || '').trim();
        if (!activeOrgId) throw new Error('Active organization is required.');
        const raw = req.body?.reasons;
        const patch = { reasons: Array.isArray(raw) ? raw : [] };
        const saved = await attendanceExcuseReasonPolicyModel.savePolicyForOrg(
            activeOrgId,
            patch,
            req.user?.id || req.user?._id || 'system'
        );
        return res.json({
            status: 'success',
            reasons: Array.isArray(saved?.reasons) ? saved.reasons : [],
            usesCustomList: saved?.usesCustomList === true
        });
    } catch (error) {
        const status = error.statusCode || 400;
        return res.status(status).json({ status: 'error', message: error.message });
    }
}

async function queryAttendanceChangeLogs(req, res) {
    try {
        const attendanceAccess = await resolveAttendanceAccessForRequest(req);
        assertAttendanceAccess(attendanceAccess, 'canViewChangeHistory', 'You do not have permission to view attendance change history.');
        const classId = String(req.body?.classId || '').trim();
        const startDate = String(req.body?.startDate || '').trim();
        const endDate = String(req.body?.endDate || '').trim();
        const cells = Array.isArray(req.body?.cells) ? req.body.cells : [];
        if (!classId) throw new Error('classId is required.');
        if (!cells.length) throw new Error('cells are required.');

        await getAttendanceClassOrThrow(req, classId);
        const markPolicy = await resolveAttendanceMarkAppearanceForRequest(req);
        const entriesByCell = await attendanceChangeLogService.listForCells({
            classId,
            startDate,
            endDate,
            cells,
            markPolicy
        }, {
            reqUser: req.user,
            accessContext: buildAttendanceRouteAccessContext(req)
        });

        return res.json({ status: 'success', entriesByCell });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

module.exports = {
    showAttendancePage,
    showStudentAttendanceReportPage,
    generateStudentAttendanceReport,
    getStudentAttendanceReportExportPlan,
    getStudentAttendanceOverallSlots,
    exportStudentAttendanceReport,
    exportStudentAttendanceRenderBundle,
    exportStudentAttendanceRawSnapshot,
    postLocalExportTemplates,
    prepareLocalExportFromSnapshot,
    getStudentAttendanceReportExportJob,
    downloadStudentAttendanceReportExportJob,
    exportStudentAttendanceReportExcel,
    listActiveAttendanceClasses,
    buildAttendanceMatrixPayload,
    getAttendanceData,
    getStudentAttendanceReportData,
    startStudentAttendanceReportDataJob,
    getFunderStudentSelection,
    postAttendanceRollups,
    exportAttendanceExcel,
    exportAttendanceExcelCustom,
    uploadAttendanceFile,
    addAttendanceComment,
    updateAttendanceRosterCell,
    getAttendanceChangeLog,
    queryAttendanceChangeLogs,
    getAttendanceExcuseReasons,
    saveAttendanceExcuseReasons
};
