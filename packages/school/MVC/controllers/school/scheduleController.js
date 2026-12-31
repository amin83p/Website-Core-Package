// MVC/controllers/school/scheduleController.js
const crypto = require('crypto');
const { performance } = require('perf_hooks');

const SCHEDULE_ORG_SCAN_ACCESS_CONTEXT = { scopeId: 'SCP_ORG' };
const { requireCoreModule } = require('../../services/school/schoolCoreContracts');
const { canCreateOrgScopedItem } = requireCoreModule('MVC/utils/orgContextUtils');
const accessService = requireCoreModule('MVC/services/security/index');
const { SECTIONS, OPERATIONS } = require('../../../config/accessConstants');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { resolveOrgTodayFromRequest } = requireCoreModule('MVC/utils/timezoneUtils');
const schoolDataService = require('../../services/school/schoolDataService'); 
const schoolRepositories = require('../../repositories/school');
const schoolIdentityLookupService = require('../../services/school/schoolIdentityLookupService');
const schoolAdminAccessService = require('../../services/school/schoolAdminAccessService');
const scheduleAccessService = require('../../services/school/scheduleAccessService');
const sessionStatusPolicyService = require('../../services/school/sessionStatusPolicyService');
const sessionStudentCaseService = require('../../services/school/sessionStudentCaseService');
const classEnrollmentSessionApplicabilityService = require('../../services/school/classEnrollmentSessionApplicabilityService');
const leaveRequestService = require('../../services/school/leaveRequestService');
const activityService = require('../../services/school/activityService');
const teacherIdentityService = require('../../services/school/teacherIdentityService');
const sessionDeliveryTeamService = require('../../services/school/sessionDeliveryTeamService');
const sessionConflictDetectionService = require('../../services/school/sessionConflictDetectionService');
const sessionNavigationService = require('../../services/school/sessionNavigationService');
const schoolPersonAccessService = require('../../services/school/schoolPersonAccessService');
const classSessionCapacityService = require('../../services/school/classSessionCapacityService');
const scheduleSessionContextService = require('../../services/school/scheduleSessionContextService');
const scheduleViewerPreferencesService = require('../../services/school/scheduleViewerPreferencesService');
const scheduleEnrollStudentsService = require('../../services/school/scheduleEnrollStudentsService');
const scheduleMoveSessionsService = require('../../services/school/scheduleMoveSessionsService');
const scheduleOneOnOneEnrollmentAdjustService = require('../../services/school/scheduleOneOnOneEnrollmentAdjustService');
const scheduleManageEnrollmentService = require('../../services/school/scheduleManageEnrollmentService');
const scheduleMergeSessionsService = require('../../services/school/scheduleMergeSessionsService');
const scheduleTakeOverSessionsService = require('../../services/school/scheduleTakeOverSessionsService');
const scheduleAddCoTeacherService = require('../../services/school/scheduleAddCoTeacherService');
const scheduleStagedCommitService = require('../../services/school/scheduleStagedCommitService');
const { buildMasterScheduleViewerClientConfig } = require('../../services/school/masterScheduleViewerClientConfig');
const masterScheduleSessionCreatorService = require('../../services/school/masterScheduleSessionCreatorService');
const holidayController = require('./holidayController');
const rollingEnrollmentSessionAlignmentService = require('../../services/school/rollingEnrollmentSessionAlignmentService');
const scheduleSessionMutationService = require('../../services/school/scheduleSessionMutationService');
const masterScheduleManageActivitiesService = require('../../services/school/masterScheduleManageActivitiesService');
const sessionManagementService = require('../../services/school/sessionManagementService');
const attendanceMarkAppearancePolicyModel = require('../../models/school/attendanceMarkAppearancePolicyModel');
const schedulePersonNoteModel = require('../../models/school/schedulePersonNoteModel');
const schedulePersonNoteService = require('../../services/school/schedulePersonNoteService');
const scheduleBuildTimingService = require('../../services/school/scheduleBuildTimingService');
const schedulePersonIndexCacheService = require('../../services/school/schedulePersonIndexCacheService');
const schedulePersonPrefetchService = require('../../services/school/schedulePersonPrefetchService');
const timesheetSessionStudentLabelService = require('../../services/school/timesheetSessionStudentLabelService');
const teacherAvailabilityService = require('../../services/school/teacherAvailabilityService');
const programQualifiedTeachersPersistenceService = require('../../services/school/programQualifiedTeachersPersistenceService');
const { buildHubProgramChoicesFromPrograms } = require('../../services/school/programRegistrationChoiceUtils');
const reportAssignmentSessionUtils = requireCoreModule('MVC/utils/reportAssignmentSessionUtils');
const PERIOD_KEYS = Object.freeze(['day', 'week', 'month', 'season', 'year']);
const PERIOD_LABELS = Object.freeze({
    day: 'Daily',
    week: 'Weekly',
    month: 'Monthly',
    season: 'Seasonal',
    year: 'Yearly'
});

const SCHEDULE_CLASS_FETCH_CONCURRENCY = 12;
const DEFAULT_SCHEDULE_SESSION_MANAGEMENT = Object.freeze({
    canDelete: true,
    canChangeDate: true,
    canChangeTime: true,
    canChangeStatus: true
});

function createScheduleBuildContext() {
    return {
        classRowById: new Map(),
        sessionsByClassId: new Map(),
        leaveCache: new Map(),
        enrollmentPeriodsByClassId: new Map()
    };
}

function resolveScheduleBuildContext(accessContext = {}) {
    if (accessContext?.scheduleBuildContext && typeof accessContext.scheduleBuildContext === 'object') {
        return accessContext.scheduleBuildContext;
    }
    const ctx = createScheduleBuildContext();
    if (accessContext && typeof accessContext === 'object') {
        accessContext.scheduleBuildContext = ctx;
    }
    return ctx;
}

function getScheduleOrgListCache(req) {
    if (!req || typeof req !== 'object') return null;
    if (!req._scheduleOrgListCache) {
        req._scheduleOrgListCache = {
            assignments: new Map(),
            templates: new Map()
        };
    }
    return req._scheduleOrgListCache;
}

function buildScheduleAccessContext(req, extra = {}) {
    const base = schoolDataService.buildRouteAccessContext(req);
    return {
        ...base,
        ...(extra && typeof extra === 'object' ? extra : {}),
        scheduleListCache: getScheduleOrgListCache(req)
    };
}

function resolveScheduleDataBackendLabel() {
    return String(process.env.DATA_BACKEND || 'json').trim() || 'json';
}

function createPersonScheduleBuildTimer(label = '') {
    const marks = [];
    const startedAt = performance.now();
    return {
        mark(segmentName) {
            marks.push({ name: String(segmentName || '').trim(), ms: Math.round((performance.now() - startedAt) * 100) / 100 });
        },
        finish(extra = {}) {
            if (!scheduleBuildTimingService.isSchedulePersonBuildTimingEnabled()) return;
            const payload = {
                label: String(label || '').trim(),
                dataBackend: resolveScheduleDataBackendLabel(),
                ...extra,
                segments: marks,
                totalMs: Math.round((performance.now() - startedAt) * 100) / 100
            };
            console.info('[schedule-person-build]', payload);
        }
    };
}

async function runWithConcurrency(items, limit, worker) {
    const list = Array.isArray(items) ? items : [];
    if (!list.length) return [];
    const concurrency = Math.max(1, Math.min(Number(limit) || 1, list.length));
    const results = new Array(list.length);
    let nextIndex = 0;
    async function runWorker() {
        while (nextIndex < list.length) {
            const currentIndex = nextIndex;
            nextIndex += 1;
            results[currentIndex] = await worker(list[currentIndex], currentIndex);
        }
    }
    await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
    return results;
}

function readEmbeddedClassSessions(classRow) {
    return Array.isArray(classRow?.sessions) ? classRow.sessions : null;
}

async function resolveScheduleCapabilitiesForRequest(req, accessOptions = {}) {
    if (req._scheduleViewerCapabilities) return req._scheduleViewerCapabilities;
    const capabilities = await scheduleAccessService.buildScheduleCapabilities(req.user, {
        accessScope: accessOptions.accessScope ?? req?.accessScope ?? '',
        ipAddress: accessOptions.ipAddress ?? req?.ip ?? ''
    });
    req._scheduleViewerCapabilities = capabilities;
    return capabilities;
}

async function getScheduleClientStatusMetaForRequest(req, activeOrgId, options = {}) {
    const cacheKey = `_scheduleClientStatusMeta_${String(activeOrgId || '').trim()}`;
    if (req[cacheKey]) return req[cacheKey];
    const statusMeta = await sessionStatusPolicyService.getClientStatusMeta(activeOrgId || '', options);
    req[cacheKey] = statusMeta;
    return statusMeta;
}

function buildScheduleEventsFingerprint(events = []) {
    const parts = (Array.isArray(events) ? events : [])
        .map((event) => [
            String(event?.eventType || '').trim(),
            String(event?.sessionId || event?.id || '').trim(),
            String(event?.date || '').trim(),
            String(event?.start || '').trim(),
            String(event?.end || '').trim(),
            String(event?.status || '').trim(),
            event?.locked === true || String(event?.locked) === 'true' ? '1' : '0'
        ].join(':'))
        .sort();
    return crypto.createHash('sha256').update(parts.join('|')).digest('hex');
}

async function resolvePersonScheduleRequest(req) {
    const { personId, startDate, endDate, role } = req.query;
    const accessOptions = {
        accessScope: req?.accessScope || '',
        ipAddress: req?.ip || ''
    };
    const capabilities = await resolveScheduleCapabilitiesForRequest(req, accessOptions);
    const { effectivePersonId: lockedOrRequestedPersonId } = await scheduleAccessService.assertCanViewPersonSchedule(
        req.user,
        personId,
        accessOptions,
        capabilities
    );
    const viewerScheduleAccess = scheduleAccessService.toViewerScheduleAccess(capabilities);
    let effectivePersonId = normalizeId(personId) || lockedOrRequestedPersonId;
    let effectiveRole = normalizeScheduleRole(role);

    if (!viewerScheduleAccess.canSelectAnyPerson) {
        effectivePersonId = lockedOrRequestedPersonId;

        const allowedRoles = (Array.isArray(viewerScheduleAccess.availableRoles) ? viewerScheduleAccess.availableRoles : [])
            .map((item) => normalizeScheduleRole(item?.key))
            .filter(Boolean);
        if (!allowedRoles.length) {
            throw new Error('Your user account is not linked to a school student, staff, or teacher profile.');
        }
        if (!effectiveRole && allowedRoles.length === 1) effectiveRole = allowedRoles[0];
        if (!effectiveRole && allowedRoles.length > 1) {
            throw new Error('Select one of your school roles to view this schedule.');
        }
        if (effectiveRole && allowedRoles.length && !allowedRoles.includes(effectiveRole)) {
            throw new Error('You can only view schedule roles attached to your school profile.');
        }
    }

    if (!effectivePersonId || !startDate || !endDate) {
        throw new Error('Person ID, Start Date, and End Date are required.');
    }

    return {
        effectivePersonId: String(effectivePersonId || '').trim(),
        effectiveRole,
        startDate: String(startDate || '').trim(),
        endDate: String(endDate || '').trim(),
        viewerScheduleAccess,
        scheduleCapabilities: capabilities,
        activeOrgId: getActiveScheduleOrgId(req.user)
    };
}
function normalizeId(value) {
    return String(value || '').trim();
}

async function isScheduleAdminViewer(reqUser) {
    return schoolAdminAccessService.isSchedulesAdminViewerAsync(reqUser);
}

function normalizeTime(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const match = raw.match(/^(\d{1,2}):(\d{2})/);
    if (!match) return raw;
    const hour = Math.max(0, Math.min(23, Number(match[1]) || 0));
    const minute = Math.max(0, Math.min(59, Number(match[2]) || 0));
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function parseDateOrToday(value) {
    const raw = String(value || '').trim();
    if (!raw) return new Date();
    const parsed = new Date(`${raw}T00:00:00`);
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function toIsoDate(dateObj) {
    const year = dateObj.getFullYear();
    const month = String(dateObj.getMonth() + 1).padStart(2, '0');
    const day = String(dateObj.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function addDays(dateObj, days) {
    const next = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
    next.setDate(next.getDate() + days);
    return next;
}

function buildRangeLabel(startIso, endIso) {
    if (!startIso || !endIso) return '';
    if (startIso === endIso) return startIso;
    return `${startIso} -> ${endIso}`;
}

function buildPeriodRanges(anchorDate) {
    const anchor = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate());

    const dayStart = new Date(anchor);
    const dayEnd = new Date(anchor);

    const weekOffset = (anchor.getDay() + 6) % 7;
    const weekStart = addDays(anchor, -weekOffset);
    const weekEnd = addDays(weekStart, 6);

    const monthStart = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const monthEnd = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);

    const seasonStartMonth = Math.floor(anchor.getMonth() / 3) * 3;
    const seasonStart = new Date(anchor.getFullYear(), seasonStartMonth, 1);
    const seasonEnd = new Date(anchor.getFullYear(), seasonStartMonth + 3, 0);

    const yearStart = new Date(anchor.getFullYear(), 0, 1);
    const yearEnd = new Date(anchor.getFullYear(), 11, 31);

    const ranges = {
        day: { start: toIsoDate(dayStart), end: toIsoDate(dayEnd) },
        week: { start: toIsoDate(weekStart), end: toIsoDate(weekEnd) },
        month: { start: toIsoDate(monthStart), end: toIsoDate(monthEnd) },
        season: { start: toIsoDate(seasonStart), end: toIsoDate(seasonEnd) },
        year: { start: toIsoDate(yearStart), end: toIsoDate(yearEnd) }
    };

    PERIOD_KEYS.forEach((key) => {
        ranges[key].label = buildRangeLabel(ranges[key].start, ranges[key].end);
    });

    return ranges;
}

function normalizePeriod(value) {
    const key = String(value || '').trim().toLowerCase();
    return PERIOD_KEYS.includes(key) ? key : 'week';
}

function wantsSessionsWithCasesOnly(query = {}) {
    return ['1', 'true', 'yes', 'on'].includes(String(query?.hasCases || '').trim().toLowerCase());
}

function filterEventsWithCasesIfRequested(events, query = {}) {
    if (!wantsSessionsWithCasesOnly(query)) return Array.isArray(events) ? events : [];
    return (Array.isArray(events) ? events : []).filter((event) => {
        if (String(event?.eventType || '').trim().toLowerCase() === 'report_task') return true;
        return event?.caseSummary?.hasCases === true;
    });
}

async function buildReportAssignmentListScope(reqUser, accessContext = {}, listScope = {}) {
    const scope = { ...(listScope && typeof listScope === 'object' ? listScope : {}) };
    const scopeMode = String(scope?.scopeMode || '').trim();
    const scopedPersonId = normalizeId(scope?.personId);
    if (scopeMode !== 'assignment' || !scopedPersonId) return scope;
    const teachers = await schoolDataService.fetchAllData('teachers', { personId__eq: scopedPersonId }, reqUser, accessContext);
    scope.delivererAliasIds = (Array.isArray(teachers) ? teachers : [])
        .map((row) => normalizeId(row?.id))
        .filter(Boolean);
    return scope;
}

function buildReportTemplateListScope(activeOrgId, listScope = {}) {
    const orgId = normalizeId(activeOrgId);
    if (orgId) {
        return {
            ...(listScope && typeof listScope === 'object' ? listScope : {}),
            activeOrgId: orgId,
            scopeMode: 'orgWide',
            canViewAll: false
        };
    }
    return listScope && typeof listScope === 'object' ? listScope : {};
}

function isReadableReportTitle(value) {
    const text = String(value || '').trim();
    return Boolean(text) && !/^\d+$/.test(text);
}

function resolveReportTemplateTitle(templateMap, templateId) {
    const key = normalizeId(templateId);
    if (!key) return 'Report';
    const direct = String(templateMap.get(key) || '').trim();
    if (isReadableReportTitle(direct)) return direct;
    if (templateMap instanceof Map) {
        for (const [id, title] of templateMap.entries()) {
            if (idsEqual(id, key)) {
                const resolved = String(title || '').trim();
                if (isReadableReportTitle(resolved)) return resolved;
            }
        }
    }
    return 'Report';
}

async function enrichReportTemplateTitleMap(templateTitleMap, assignments = [], scope = {}) {
    const map = templateTitleMap instanceof Map ? templateTitleMap : new Map();
    const needed = new Set();
    (Array.isArray(assignments) ? assignments : []).forEach((assignment) => {
        const templateId = normalizeId(assignment?.templateId);
        if (!templateId) return;
        if (!isReadableReportTitle(map.get(templateId))) {
            needed.add(templateId);
        }
    });
    if (!needed.size) return map;
    const rows = await schoolRepositories.reportTemplates.list({
        query: { id__in: [...needed].join(','), limit: 0 },
        projection: { id: 1, title: 1, orgId: 1 },
        scope
    }).catch(() => []);
    for (const row of rows || []) {
        const id = normalizeId(row?.id);
        const title = String(row?.title || '').trim();
        if (needed.has(id) && isReadableReportTitle(title)) map.set(id, title);
    }
    return map;
}

function isTeacherAssignedOnReportAssignment(assignment, personId, teacherPersonMap = new Map()) {
    const normalizedPersonId = normalizeId(personId);
    if (!normalizedPersonId) return false;
    const aliases = new Set(
        teacherIdentityService.collectTeacherRecordIdsForPerson(normalizedPersonId, teacherPersonMap)
            .map((id) => normalizeId(id))
            .filter(Boolean)
    );
    const teacherIds = Array.isArray(assignment?.teacherIds)
        ? assignment.teacherIds.map((id) => normalizeId(id)).filter(Boolean)
        : [];
    return teacherIds.some((id) => aliases.has(id));
}

function parseTimeToMinutes(value) {
    const normalized = normalizeTime(value);
    if (!normalized || !normalized.includes(':')) return null;
    const [h, m] = normalized.split(':');
    const hour = Number(h);
    const minute = Number(m);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
    return (hour * 60) + minute;
}

function computeDurationHours(session) {
    const explicit = Number(session?.durationHours);
    if (Number.isFinite(explicit) && explicit > 0) return explicit;

    const startMinutes = parseTimeToMinutes(session?.startTime);
    const endMinutes = parseTimeToMinutes(session?.endTime);
    if (startMinutes == null || endMinutes == null || endMinutes <= startMinutes) return 0;
    return Number(((endMinutes - startMinutes) / 60).toFixed(2));
}

function resolveClassSessionSchedulePolicy(
    statusMap,
    session,
    { teacherAssigned = false, viewerIsPreviousTeacher = false } = {}
) {
    const makeUpRequired = sessionStatusPolicyService.isMakeUpRequiredByMap(statusMap, {
        status: session?.status,
        notes: session?.notes
    });
    const excludedFromTeacherIndex = sessionStatusPolicyService.shouldExcludeFromTeacherIndexByMap(statusMap, {
        status: session?.status,
        notes: session?.notes
    });
    const excludedFromStudentIndex = sessionStatusPolicyService.shouldExcludeFromStudentIndexByMap(statusMap, {
        status: session?.status,
        notes: session?.notes
    });
    const teacherVisible = Boolean(teacherAssigned) && (makeUpRequired || !excludedFromTeacherIndex);
    const scheduleDisplayOnly = teacherVisible && makeUpRequired;

    return {
        makeUpRequired,
        teacherVisible,
        studentVisible: !excludedFromStudentIndex,
        scheduleDisplayOnly,
        countsTowardHours: !scheduleDisplayOnly,
        blocksConflicts: !scheduleDisplayOnly && viewerIsPreviousTeacher !== true
    };
}

function resolveClassSessionScheduleHours(statusMap, session, scheduledDuration, schedulePolicy) {
    const safeScheduled = Number(scheduledDuration);
    if (!Number.isFinite(safeScheduled) || safeScheduled <= 0) {
        return { duration: 0, countsTowardHours: false, timesheetHours: 0 };
    }
    if (!schedulePolicy?.scheduleDisplayOnly) {
        return {
            duration: safeScheduled,
            countsTowardHours: true,
            timesheetHours: safeScheduled
        };
    }
    const timesheetHours = sessionStatusPolicyService.calculateTimesheetHoursByMap(statusMap, {
        status: session?.status,
        notes: session?.notes || '',
        durationHours: safeScheduled,
        session
    });
    return {
        duration: timesheetHours,
        countsTowardHours: timesheetHours > 0,
        timesheetHours
    };
}

function doesScheduleEventCountTowardHours(event) {
    return event?.countsTowardHours !== false;
}

function doesScheduleEventBlockConflicts(event) {
    return event?.scheduleDisplayOnly !== true && event?.blocksConflicts !== false;
}

function inferAssignmentTargetType(assignment) {
    const explicit = String(assignment?.targetType || '').trim().toLowerCase();
    if (explicit === 'date') return 'date';
    if (explicit === 'session') return 'session';
    return String(assignment?.sessionId || '').trim() ? 'session' : 'date';
}

function inferAssignmentReportScope(assignment) {
    const explicit = String(assignment?.reportScope || '').trim().toLowerCase();
    if (['class', 'each_student', 'selected_students'].includes(explicit)) return explicit;
    return 'class';
}

function resolveAssignmentTargetDate(assignment) {
    const targetType = inferAssignmentTargetType(assignment);
    if (targetType === 'session') return String(assignment?.sessionDate || assignment?.dueDate || '').trim();
    return String(assignment?.dueDate || assignment?.sessionDate || '').trim();
}

function normalizeTaskWindowTime(value) {
    const normalized = normalizeTime(value);
    if (!normalized || !/^\d{2}:\d{2}$/.test(normalized)) return '';
    return normalized;
}

function resolveAssignmentTimeWindow(assignment, classSessionsById = new Map()) {
    const fromAssignmentStart = normalizeTaskWindowTime(assignment?.taskStartTime);
    const fromAssignmentEnd = normalizeTaskWindowTime(assignment?.taskEndTime);
    if (fromAssignmentStart && fromAssignmentEnd && fromAssignmentStart < fromAssignmentEnd) {
        return { start: fromAssignmentStart, end: fromAssignmentEnd };
    }

    const classId = normalizeId(assignment?.classId);
    const sessionId = normalizeId(assignment?.sessionId);
    if (!classId || !sessionId) return { start: '', end: '' };
    const classSessions = classSessionsById.get(classId) || [];
    const session = classSessions.find((row) => normalizeId(row?.sessionId) === sessionId) || null;
    const start = normalizeTaskWindowTime(session?.startTime);
    const end = normalizeTaskWindowTime(session?.endTime);
    if (!start || !end || start >= end) return { start: '', end: '' };
    return { start, end };
}

function normalizeSessionStatus(session) {
    return sessionStatusPolicyService.normalizeSessionStatus(session?.status, session?.notes);
}

const SCHEDULE_ROLE_META = Object.freeze({
    student: Object.freeze({ key: 'student', label: 'Student', dataKey: 'students', roleToken: 'school_student' }),
    teacher: Object.freeze({ key: 'teacher', label: 'Teacher', dataKey: 'teachers', roleToken: 'school_teacher' }),
    staff: Object.freeze({ key: 'staff', label: 'Staff', dataKey: 'staff', roleToken: 'school_staff' }),
});

function normalizeScheduleRole(value) {
    const normalized = String(value || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
    if (!normalized) return '';
    if (normalized === 'school_student' || normalized === 'student' || normalized === 'students' || normalized.endsWith('school_student') || normalized.includes('school_student')) return 'student';
    if (normalized === 'school_teacher' || normalized === 'teacher' || normalized === 'teachers' || normalized.endsWith('school_teacher') || normalized.includes('school_teacher')) return 'teacher';
    if (normalized === 'school_staff' || normalized === 'staff' || normalized === 'staffs' || normalized.endsWith('school_staff') || normalized.includes('school_staff')) return 'staff';
    return normalized;
}

const SCHEDULE_SCHOOL_ROLE_LABELS = Object.freeze({
    teacher: 'Teacher',
    student: 'Student',
    staff: 'Staff'
});

function schoolRoleDisplayLabel(roleToken = '') {
    return SCHEDULE_SCHOOL_ROLE_LABELS[normalizeScheduleRole(roleToken)] || '';
}

function getScheduleEventHourCategoryLabels(event = {}) {
    if (isApprovedLeaveScheduleEvent(event)) return ['Approved Leave'];

    const schoolRoles = new Set();
    const roleSources = [
        ...(Array.isArray(event?.roles) ? event.roles : []),
        event?.role,
        event?.roleLabel
    ];
    roleSources.forEach((value) => {
        String(value || '')
            .split('/')
            .map((part) => part.trim())
            .filter(Boolean)
            .forEach((part) => {
                const label = schoolRoleDisplayLabel(part);
                if (label) schoolRoles.add(label);
            });
    });
    if (schoolRoles.size) return [...schoolRoles];

    const labels = [];
    [event?.roleLabel, event?.role].forEach((value) => {
        String(value || '')
            .split('/')
            .map((part) => part.trim())
            .filter(Boolean)
            .forEach((label) => {
                if (label && !labels.includes(label)) labels.push(label);
            });
    });
    return labels.length ? labels : ['Schedule'];
}

function isApprovedLeaveScheduleEvent(event) {
    return [
        event?.eventType,
        event?.targetType,
        event?.status,
        event?.role,
        event?.roleLabel,
    ].some((value) => {
        const normalized = String(value || '').trim().toLowerCase();
        return normalized === 'leave_request'
            || normalized === 'approved_leave'
            || normalized === 'approved_leave_snapshot'
            || normalized === 'leave';
    });
}

function scheduleEventMatchesRole(event, requestedRole) {
    const role = normalizeScheduleRole(requestedRole);
    if (!role) return true;
    const candidates = [
        event?.role,
        event?.roleLabel,
        event?.targetRole,
        event?.schoolRole,
        event?.requesterRole,
        ...(Array.isArray(event?.roles) ? event.roles : []),
    ].map(normalizeScheduleRole).filter(Boolean);
    return candidates.includes(role);
}

function filterScheduleEventsForRole(events, requestedRole) {
    const role = normalizeScheduleRole(requestedRole);
    if (!role) return Array.isArray(events) ? events : [];
    return (Array.isArray(events) ? events : []).filter((event) => scheduleEventMatchesRole(event, role));
}

function getActiveScheduleOrgId(reqUser = {}) {
    return normalizeId(
        reqUser.activeOrgId
        || reqUser.activeOrganizationId
        || reqUser.currentOrgId
        || reqUser.currentOrganizationId
        || reqUser.selectedOrgId
        || reqUser.orgId
        || reqUser.organizationId
        || reqUser.activeOrg?.id
        || reqUser.organization?.id
    );
}

function getUserPersonId(reqUser = {}) {
    return normalizeId(
        reqUser.personId
        || reqUser.person?.id
        || reqUser.person?._id
        || reqUser.profile?.personId
        || reqUser.account?.personId
    );
}

async function listSchoolPersonRecords(reqUser, { personIds, q = '', query = {}, requireSchoolRole = false, allowedSchoolRoles = [] } = {}) {
    const payload = await schoolIdentityLookupService.listSchoolPersonRecords({
        reqUser,
        personIds,
        q,
        query,
        requireSchoolRole,
        allowedSchoolRoles
    });
    return payload?.allRows || payload?.rows || [];
}

async function getSchoolPersonRecordById(personId, reqUser) {
    const normalizedPersonId = normalizeId(personId);
    if (!normalizedPersonId) return null;
    try {
        const { requireCoreModule } = require('../../services/school/schoolCoreContracts');
        const dataService = requireCoreModule('MVC/services/dataService');
        const row = await dataService.getDataById('persons', normalizedPersonId, reqUser, {
            enrichment: { includeSchoolRoles: false }
        });
        if (row) {
            return {
                ...row,
                id: normalizeId(row.id || row.personId || normalizedPersonId)
            };
        }
    } catch (_) {}
    const persons = await listSchoolPersonRecords(reqUser, {
        personIds: [normalizedPersonId]
    }).catch(() => []);
    return (Array.isArray(persons) ? persons : []).find((row) => idsEqual(row?.id, normalizedPersonId) || idsEqual(row?._id, normalizedPersonId)) || null;
}

function rowBelongsToActiveOrg(row = {}, activeOrgId = '') {
    const orgId = normalizeId(activeOrgId);
    if (!orgId) return true;
    const rowOrgIds = [
        row.orgId,
        row.organizationId,
        row.organizationID,
        row.orgID,
        row.schoolOrgId,
        row.activeOrgId,
    ].map(normalizeId).filter(Boolean);
    if (!rowOrgIds.length) return true;
    return rowOrgIds.some((rowOrgId) => idsEqual(rowOrgId, orgId));
}

function isActiveSchoolIdentityRow(row = {}) {
    const status = String(row.status || row.state || '').trim().toLowerCase();
    return !['archived', 'deleted', 'inactive', 'disabled', 'removed'].includes(status);
}

function addScheduleRoleOption(roleMap, roleKey, source = 'backend') {
    const normalized = normalizeScheduleRole(roleKey);
    const meta = SCHEDULE_ROLE_META[normalized];
    if (!meta || roleMap.has(normalized)) return;
    roleMap.set(normalized, { key: meta.key, label: meta.label, source });
}

async function buildScheduleViewerAccess(reqUser = {}, options = {}) {
    return scheduleAccessService.buildScheduleViewerAccess(reqUser, options);
}

async function buildScheduleRoleOptionsForPerson({ personId, activeOrgId, reqUser, students, teachers, staffRows, persons, accessContext = {} } = {}) {
    const normalizedPersonId = normalizeId(personId);
    const roleMap = new Map();
    if (!normalizedPersonId) return [];

    try {
        const [studentRows, teacherRows, staffList] = (students || teachers || staffRows)
            ? [students || [], teachers || [], staffRows || []]
            : await Promise.all([
                schoolDataService.fetchAllData('students', { personId__eq: normalizedPersonId }, reqUser, accessContext),
                schoolDataService.fetchAllData('teachers', { personId__eq: normalizedPersonId }, reqUser, accessContext),
                schoolDataService.fetchAllData('staff', { personId__eq: normalizedPersonId }, reqUser, accessContext),
            ]);

        [
            { key: 'student', rows: studentRows },
            { key: 'teacher', rows: teacherRows },
            { key: 'staff', rows: staffList },
        ].forEach(({ key, rows }) => {
            const hasLinkedRow = (Array.isArray(rows) ? rows : []).some((row) => (
                idsEqual(row?.personId, normalizedPersonId)
                && rowBelongsToActiveOrg(row, activeOrgId)
                && isActiveSchoolIdentityRow(row)
            ));
            if (hasLinkedRow) addScheduleRoleOption(roleMap, key, 'school-record');
        });
    } catch (error) {
        // Role discovery should improve the admin filter, not block schedule viewing.
    }

    try {
        const personList = Array.isArray(persons)
            ? persons
            : await listSchoolPersonRecords(reqUser, { personIds: [normalizedPersonId] });
        const person = (Array.isArray(personList) ? personList : []).find((row) => idsEqual(row?.id, normalizedPersonId) || idsEqual(row?._id, normalizedPersonId))
            || await getSchoolPersonRecordById(normalizedPersonId, reqUser);
        const orgRoles = person ? extractPersonRolesInOrg(person, activeOrgId) : [];
        (Array.isArray(orgRoles) ? orgRoles : []).forEach((roleToken) => {
            const role = normalizeScheduleRole(roleToken);
            if (SCHEDULE_ROLE_META[role]) addScheduleRoleOption(roleMap, role, 'person-role');
        });
    } catch (error) {
        // Ignore display/profile role lookup failures; school-owned rows above are authoritative enough.
    }

    return Array.from(roleMap.values());
}

function getPersonSearchText(person, roleOptions = []) {
    return [
        person?.id,
        person?._id,
        person?.displayName,
        person?.fullName,
        person?.name?.first,
        person?.name?.middle,
        person?.name?.last,
        person?.contact?.email,
        person?.contact?.primaryEmail,
        ...(Array.isArray(roleOptions) ? roleOptions.map((role) => role?.label || role?.key) : []),
    ].map((value) => String(value || '').trim().toLowerCase()).filter(Boolean).join(' ');
}

async function buildSchoolSchedulePersonPickerRows({ activeOrgId, reqUser, accessContext = {}, includeAccounts = false }) {
    // Include all identity aliases used by rowBelongsToActiveOrg and active-state checks.
    const identityContext = {
        ...accessContext,
        projection: {
            id: 1, personId: 1, status: 1, state: 1, orgId: 1, organizationId: 1,
            organizationID: 1, orgID: 1, schoolOrgId: 1, activeOrgId: 1
        }
    };
    const [students, teachers, staffRows, persons, accounts] = await Promise.all([
        schoolDataService.fetchAllData('students', {}, reqUser, identityContext),
        schoolDataService.fetchAllData('teachers', {}, reqUser, identityContext),
        schoolDataService.fetchAllData('staff', {}, reqUser, identityContext),
        listSchoolPersonRecords(reqUser, { query: { limit: 1000 } }),
        includeAccounts ? schoolIdentityLookupService.listSchoolUsers({ reqUser, requireSchoolPerson: false }) : null,
    ]);

    const roleMapByPersonId = new Map();
    const addRole = (personId, roleKey, source) => {
        const normalizedPersonId = normalizeId(personId);
        if (!normalizedPersonId) return;
        if (!roleMapByPersonId.has(normalizedPersonId)) roleMapByPersonId.set(normalizedPersonId, new Map());
        addScheduleRoleOption(roleMapByPersonId.get(normalizedPersonId), roleKey, source);
    };

    [
        { key: 'student', rows: students },
        { key: 'teacher', rows: teachers },
        { key: 'staff', rows: staffRows },
    ].forEach(({ key, rows }) => {
        (Array.isArray(rows) ? rows : []).forEach((row) => {
            if (!rowBelongsToActiveOrg(row, activeOrgId) || !isActiveSchoolIdentityRow(row)) return;
            addRole(row?.personId, key, 'school-record');
        });
    });

    (Array.isArray(persons) ? persons : []).forEach((person) => {
        const personId = normalizeId(person?.id || person?._id);
        if (!personId) return;
        extractPersonRolesInOrg(person, activeOrgId).forEach((roleToken) => {
            const role = normalizeScheduleRole(roleToken);
            if (SCHEDULE_ROLE_META[role]) addRole(personId, role, 'person-role');
        });
    });

    const personMap = new Map((Array.isArray(persons) ? persons : []).map((person) => [normalizeId(person?.id || person?._id), person]));

    // Accounts are a directory filter, never an additional schedule role.
    const accountPeople = new Set();
    for (const account of accounts?.allRows || []) {
        const id = normalizeId(account.personId);
        if (!id || !personMap.has(id)) continue;
        accountPeople.add(id);
        if (!roleMapByPersonId.has(id)) roleMapByPersonId.set(id, new Map());
    }
    return Array.from(roleMapByPersonId.entries()).map(([personId, rolesForPerson]) => {
        const person = personMap.get(personId) || { id: personId };
        const availableRoles = Array.from(rolesForPerson.values());
        const displayName = buildPersonDisplayName(person, personId);
        return {
            id: personId,
            personId,
            firstName: person?.name?.first || '',
            middleName: person?.name?.middle || '',
            lastName: person?.name?.last || '',
            displayName,
            name: displayName,
            email: person?.contact?.email || person?.contact?.primaryEmail || '',
            availableRoles,
            roles: availableRoles.map((role) => role.key),
            roleLabels: availableRoles.map((role) => role.label),
            hasAccount: accountPeople.has(personId),
            searchText: getPersonSearchText(person, availableRoles),
        };
    }).sort((a, b) => String(a.displayName || a.id).localeCompare(String(b.displayName || b.id)));
}

const { buildTeacherPersonMap, resolveTeacherPersonId } = teacherIdentityService;
const resolveLinkedPersonId = resolveTeacherPersonId;

function collectClassIdsFromTeacherIndex(teacherIndex, personId, teacherPersonMap = new Map()) {
    const classIds = new Set();
    const keys = teacherIdentityService.collectTeacherRecordIdsForPerson(personId, teacherPersonMap);
    const indexRoot = teacherIndex && typeof teacherIndex === 'object' && !Array.isArray(teacherIndex)
        ? teacherIndex
        : {};
    keys.forEach((key) => {
        const byDate = indexRoot[key];
        if (!byDate || typeof byDate !== 'object') return;
        Object.values(byDate).forEach((entries) => {
            (Array.isArray(entries) ? entries : []).forEach((entry) => {
                const classId = normalizeId(entry?.classId);
                if (classId) classIds.add(classId);
            });
        });
    });
    return classIds;
}

function collectClassIdsFromTeacherIndexForRange(
    teacherIndex,
    personId,
    teacherPersonMap = new Map(),
    startDate = '',
    endDate = ''
) {
    const classIds = new Set();
    const rangeStart = normalizeDateOnly(startDate);
    const rangeEnd = normalizeDateOnly(endDate);
    const keys = teacherIdentityService.collectTeacherRecordIdsForPerson(personId, teacherPersonMap);
    const indexRoot = teacherIndex && typeof teacherIndex === 'object' && !Array.isArray(teacherIndex)
        ? teacherIndex
        : {};
    keys.forEach((key) => {
        const byDate = indexRoot[key];
        if (!byDate || typeof byDate !== 'object') return;
        Object.entries(byDate).forEach(([dateKey, entries]) => {
            const sessionDate = normalizeDateOnly(dateKey);
            if (!sessionDate) return;
            if (rangeStart && sessionDate < rangeStart) return;
            if (rangeEnd && sessionDate > rangeEnd) return;
            (Array.isArray(entries) ? entries : []).forEach((entry) => {
                const classId = normalizeId(entry?.classId);
                if (classId) classIds.add(classId);
            });
        });
    });
    return classIds;
}

function hasInstructorMatchWithTeacherLink(classRow, personId, teacherPersonMap = new Map()) {
    const normalizedPersonId = normalizeId(personId);
    const instructors = Array.isArray(classRow?.instructors) ? classRow.instructors : [];
    return instructors.some((inst) => {
        const linkedPersonId = resolveLinkedPersonId(inst?.personId, teacherPersonMap);
        return linkedPersonId && idsEqual(linkedPersonId, normalizedPersonId);
    });
}

function hasSessionDeliveryMatch(classRow, personId, teacherPersonMap = new Map(), startDate = '', endDate = '') {
    const rangeStart = normalizeDateOnly(startDate);
    const rangeEnd = normalizeDateOnly(endDate);
    const sessions = Array.isArray(classRow?.sessions) ? classRow.sessions : [];
    return sessions.some((session) => {
        const sessionDate = normalizeDateOnly(session?.date);
        if (rangeStart || rangeEnd) {
            if (!sessionDate) return false;
            if (rangeStart && sessionDate < rangeStart) return false;
            if (rangeEnd && sessionDate > rangeEnd) return false;
        }
        return sessionDeliveryTeamService.isPersonOnSessionDelivery(session, personId, teacherPersonMap);
    });
}

function shouldUseOrgScopeDeliveryClassDiscovery(accessContext = {}, reqUser = {}) {
    const scopeId = String(
        accessContext?.scopeId
        || reqUser?.accessScope
        || ''
    ).trim();
    return Boolean(scopeId && scopeId !== 'SCP_ORG');
}

function collectClassIdsWithSessionDeliveryInRange(
    classRows = [],
    personId,
    teacherPersonMap = new Map(),
    startDate = '',
    endDate = '',
    { activeOrgId = '' } = {}
) {
    const classIds = new Set();
    (Array.isArray(classRows) ? classRows : []).forEach((classRow) => {
        if (activeOrgId && !idsEqual(classRow?.orgId, activeOrgId)) return;
        const classId = normalizeId(classRow?.id);
        if (!classId) return;
        if (hasSessionDeliveryMatch(classRow, personId, teacherPersonMap, startDate, endDate)) {
            classIds.add(classId);
        }
    });
    return classIds;
}

function appendScheduleDiscoveryClassRows({
    classRows = [],
    candidateClassIds,
    classMap,
    normalizedPersonId,
    teacherPersonMap,
    studentClassIds,
    startDate,
    endDate,
    activeOrgId
} = {}) {
    const seen = new Set();
    let added = 0;
    (Array.isArray(classRows) ? classRows : []).forEach((classRow) => {
        if (activeOrgId && !idsEqual(classRow?.orgId, activeOrgId)) return;
        const classId = normalizeId(classRow?.id);
        if (!classId || seen.has(classId)) return;
        seen.add(classId);
        const relevant = hasInstructorMatchWithTeacherLink(classRow, normalizedPersonId, teacherPersonMap)
            || studentClassIds.has(classId)
            || hasSessionDeliveryMatch(classRow, normalizedPersonId, teacherPersonMap, startDate, endDate);
        if (!relevant) return;
        const wasNew = !candidateClassIds.has(classId);
        candidateClassIds.add(classId);
        if (!classMap.has(classId)) classMap.set(classId, classRow);
        if (wasNew) added += 1;
    });
    return added;
}

async function loadScheduleSubjectClassRowsFromCache(accessContext, cacheKey, loader) {
    if (!accessContext || typeof accessContext !== 'object') return loader();
    if (!accessContext.scheduleSubjectClassRowsCache) {
        accessContext.scheduleSubjectClassRowsCache = new Map();
    }
    if (accessContext.scheduleSubjectClassRowsCache.has(cacheKey)) {
        return accessContext.scheduleSubjectClassRowsCache.get(cacheKey);
    }
    const rows = await loader();
    accessContext.scheduleSubjectClassRowsCache.set(cacheKey, rows);
    return rows;
}

async function seedScheduleCandidatesWhenIndexEmpty({
    candidateClassIds,
    classMap,
    normalizedPersonId,
    teacherPersonMap,
    studentClassIds,
    startDate,
    endDate,
    reqUser,
    accessContext,
    activeOrgId,
    useOrgScanAccess = false,
    personTeacherRows = [],
    listScope = {}
} = {}) {
    if (candidateClassIds.size > 0) return 0;
    const instructorRows = await schedulePersonPrefetchService.listInstructorClassesForSchedulePerson({
        subjectPersonId: normalizedPersonId,
        activeOrgId,
        teacherRows: personTeacherRows,
        listScope,
        reqUser
    });
    let discoveryRows = [...instructorRows];
    const needsSubjectDeliveryRows = useOrgScanAccess
        || (Array.isArray(personTeacherRows) ? personTeacherRows : []).length > 0;
    if (needsSubjectDeliveryRows) {
        const deliveryCacheKey = `org-classes:${activeOrgId}`;
        const orgScopedClasses = await loadScheduleSubjectClassRowsFromCache(
            accessContext,
            deliveryCacheKey,
            () => schoolDataService.fetchAllData('classes', {}, reqUser, SCHEDULE_ORG_SCAN_ACCESS_CONTEXT)
        );
        (Array.isArray(orgScopedClasses) ? orgScopedClasses : []).forEach((classRow) => {
            if (activeOrgId && !idsEqual(classRow?.orgId, activeOrgId)) return;
            if (hasSessionDeliveryMatch(classRow, normalizedPersonId, teacherPersonMap, startDate, endDate)) {
                discoveryRows.push(classRow);
            }
        });
    }
    let added = appendScheduleDiscoveryClassRows({
        classRows: discoveryRows,
        candidateClassIds,
        classMap,
        normalizedPersonId,
        teacherPersonMap,
        studentClassIds,
        startDate,
        endDate,
        activeOrgId
    });
    if (added === 0 && candidateClassIds.size === 0) {
        const scanContext = useOrgScanAccess ? SCHEDULE_ORG_SCAN_ACCESS_CONTEXT : accessContext;
        const cacheKey = scanContext?.scopeId === SCHEDULE_ORG_SCAN_ACCESS_CONTEXT.scopeId
            ? `org-classes:${activeOrgId}`
            : `scoped-classes:${activeOrgId}:${String(scanContext?.scopeId || '')}`;
        const orgRows = await loadScheduleSubjectClassRowsFromCache(accessContext, cacheKey, () => (
            schoolDataService.fetchAllData('classes', {}, reqUser, scanContext)
        ));
        added = appendScheduleDiscoveryClassRows({
            classRows: orgRows,
            candidateClassIds,
            classMap,
            normalizedPersonId,
            teacherPersonMap,
            studentClassIds,
            startDate,
            endDate,
            activeOrgId
        });
    }
    return added;
}

async function getClassSessionsForScheduleScan(classId, reqUser, accessContext, { allowOrgScopeFallback = false, classRow = null, buildContext = null } = {}) {
    const normalizedClassId = normalizeId(classId);
    if (buildContext?.sessionsByClassId?.has(normalizedClassId)) {
        return buildContext.sessionsByClassId.get(normalizedClassId);
    }
    const embedded = classRow ? readEmbeddedClassSessions(classRow) : null;
    if (embedded) {
        if (buildContext?.sessionsByClassId) buildContext.sessionsByClassId.set(normalizedClassId, embedded);
        return embedded;
    }
    const scopedSessions = await schoolDataService.getClassSessions(classId, reqUser, accessContext);
    let sessions = scopedSessions;
    if (!sessions.length && allowOrgScopeFallback) {
        sessions = await schoolDataService.getClassSessions(classId, reqUser, SCHEDULE_ORG_SCAN_ACCESS_CONTEXT);
    }
    if (buildContext?.sessionsByClassId) {
        buildContext.sessionsByClassId.set(normalizedClassId, Array.isArray(sessions) ? sessions : []);
    }
    return sessions;
}

async function resolveClassSessionsForScheduleScan(classId, classDef, reqUser, accessContext, { allowOrgScopeFallback = false, buildContext = null } = {}) {
    const embedded = classDef ? readEmbeddedClassSessions(classDef) : null;
    if (embedded) {
        const normalizedClassId = normalizeId(classId);
        if (buildContext?.sessionsByClassId) buildContext.sessionsByClassId.set(normalizedClassId, embedded);
        return embedded;
    }
    return getClassSessionsForScheduleScan(classId, reqUser, accessContext, { allowOrgScopeFallback, classRow: classDef, buildContext });
}

async function hydrateClassMapForScheduleCandidates({
    candidateClassIds,
    classMap,
    reqUser,
    accessContext,
    orgScopeFallbackClassIds = new Set(),
    buildContext = null
}) {
    const missingIds = [...candidateClassIds].filter((classId) => !classMap.has(classId));
    if (!missingIds.length) return [];
    const rows = await runWithConcurrency(missingIds, SCHEDULE_CLASS_FETCH_CONCURRENCY, async (classId) => {
        const allowOrgScopeFallback = orgScopeFallbackClassIds.has(classId);
        const classRow = await getClassRowForScheduleScan(classId, reqUser, accessContext, { allowOrgScopeFallback, buildContext });
        return { classId, classRow: classRow || null };
    });
    const droppedClassIds = [];
    rows.forEach((entry) => {
        const classId = normalizeId(entry?.classId);
        if (!classId) return;
        if (entry?.classRow) {
            classMap.set(classId, entry.classRow);
        } else {
            droppedClassIds.push(classId);
        }
    });
    return droppedClassIds;
}

async function getClassRowForScheduleScan(classId, reqUser, accessContext, { allowOrgScopeFallback = false, buildContext = null } = {}) {
    const normalizedClassId = normalizeId(classId);
    if (buildContext?.classRowById?.has(normalizedClassId)) {
        return buildContext.classRowById.get(normalizedClassId);
    }
    let scopedRow = await schoolDataService.getDataById('classes', classId, reqUser, accessContext);
    if (!scopedRow && allowOrgScopeFallback) {
        scopedRow = await schoolDataService.getDataById('classes', classId, reqUser, SCHEDULE_ORG_SCAN_ACCESS_CONTEXT);
    }
    if (scopedRow && buildContext?.classRowById) {
        buildContext.classRowById.set(normalizedClassId, scopedRow);
    }
    return scopedRow;
}

async function getClassEnrollmentPeriodsForScheduleScan({
    classId,
    classRow = null,
    reqUser,
    accessContext,
    candidateClassIds = null,
    buildContext = null
} = {}) {
    const normalizedClassId = normalizeId(classId);
    if (!normalizedClassId) return [];
    const cache = buildContext?.enrollmentPeriodsByClassId;
    const cached = cache?.get(normalizedClassId);
    if (Array.isArray(cached)) {
        return cached;
    }
    let rows = await schoolDataService.getClassEnrollmentPeriodsByClassId(
        normalizedClassId,
        reqUser,
        accessContext
    );
    rows = Array.isArray(rows) ? rows : [];
    const mayUseOrgScope = (
        !rows.length
        && accessContext?.scopeId !== SCHEDULE_ORG_SCAN_ACCESS_CONTEXT.scopeId
        && candidateClassIds instanceof Set
        && candidateClassIds.has(normalizedClassId)
    );
    if (mayUseOrgScope) {
        const orgRows = await schoolDataService.getClassEnrollmentPeriodsByClassId(
            normalizedClassId,
            reqUser,
            SCHEDULE_ORG_SCAN_ACCESS_CONTEXT
        );
        rows = Array.isArray(orgRows) ? orgRows : [];
    }
    if (cache) {
        cache.set(normalizedClassId, rows);
    }
    return rows;
}

async function expandScheduleCandidateClassIdsForMergeLinks({
    candidateClassIds,
    classMap = new Map(),
    reqUser,
    accessContext = {},
    orgScopeFallbackClassIds = null,
    buildContext = null
} = {}) {
    const addedByMerge = new Set();
    if (!candidateClassIds || candidateClassIds.size === 0) return addedByMerge;
    const pending = [...candidateClassIds];
    const visited = new Set();
    while (pending.length) {
        const classId = normalizeId(pending.pop());
        if (!classId || visited.has(classId)) continue;
        visited.add(classId);
        const allowOrgScopeFallback = Boolean(
            orgScopeFallbackClassIds && orgScopeFallbackClassIds.has(classId)
        );
        const classDef = classMap.get(classId) || null;
        // eslint-disable-next-line no-await-in-loop
        const sessions = await resolveClassSessionsForScheduleScan(classId, classDef, reqUser, accessContext, {
            allowOrgScopeFallback,
            buildContext
        });
        for (const session of sessions || []) {
            const partnerClassId = normalizeId(session?.merged?.partnerClassId);
            const linkedClassId = normalizeId(session?.mergedPartner?.linkedClassId);
            [partnerClassId, linkedClassId].forEach((linkedId) => {
                if (!linkedId) return;
                if (!candidateClassIds.has(linkedId)) addedByMerge.add(linkedId);
                candidateClassIds.add(linkedId);
                if (!visited.has(linkedId)) pending.push(linkedId);
            });
        }
    }
    return addedByMerge;
}

function buildPersonDisplayName(person, fallbackId = '') {
    return schoolPersonAccessService.formatPersonName(person, fallbackId || person?.id || '');
}

function isOpaqueDisplayLabel(label, ...candidateIds) {
    const cleaned = String(label || '').trim();
    if (!cleaned) return true;
    const candidates = candidateIds.map((id) => normalizeId(id)).filter(Boolean);
    return candidates.some((id) => idsEqual(cleaned, id));
}

function isSyntheticScheduleEntityLabel(label) {
    const cleaned = String(label || '').trim();
    if (!cleaned) return true;
    if (/^CEP-/i.test(cleaned)) return true;
    if (/^SES[-_]/i.test(cleaned)) return true;
    if (/^CLS[-_]/i.test(cleaned)) return true;
    if (/^STU[-_]/i.test(cleaned) && /\d/.test(cleaned)) return true;
    return false;
}

function isEnrollmentPeriodRow(entry = {}) {
    return Boolean(
        normalizeId(entry?.classId)
        && normalizeId(entry?.studentId)
        && (entry?.startDate || entry?.endDate)
    );
}

function isNumericOnlyLabel(label) {
    return /^[0-9]+$/.test(String(label || '').trim());
}

function resolveReadableStudentLabel(name, studentId = '', personId = '', personNameById = new Map()) {
    const fromPerson = personId ? String(personNameById.get(normalizeId(personId)) || '').trim() : '';
    const direct = String(name || '').trim();
    const directUsable = direct
        && !isSyntheticScheduleEntityLabel(direct)
        && !isOpaqueDisplayLabel(direct, studentId, personId)
        && !isNumericOnlyLabel(direct);
    if (fromPerson && !isOpaqueDisplayLabel(fromPerson, studentId, personId)) {
        if (!directUsable) return fromPerson;
    }
    if (directUsable) return direct;
    if (fromPerson && !isOpaqueDisplayLabel(fromPerson, studentId, personId)) return fromPerson;
    return '';
}

async function buildSchedulePersonNameById({
    reqUser,
    students = [],
    persons = [],
    enrollmentPeriods = [],
    classes = [],
    extraPersonIds = []
} = {}) {
    const personNameById = new Map(
        (Array.isArray(persons) ? persons : [])
            .map((person) => [normalizeId(person?.id || person?._id), buildPersonDisplayName(person, '')])
            .filter(([id, name]) => Boolean(id && name && !isOpaqueDisplayLabel(name, id)))
    );

    const personIds = new Set();
    const addPersonId = (value) => {
        const id = normalizeId(value);
        if (id) personIds.add(id);
    };

    (Array.isArray(students) ? students : []).forEach((student) => addPersonId(student?.personId));
    (Array.isArray(enrollmentPeriods) ? enrollmentPeriods : []).forEach((row) => addPersonId(row?.personId));
    (Array.isArray(classes) ? classes : []).forEach((classRow) => {
        (Array.isArray(classRow?.enrollment?.students) ? classRow.enrollment.students : []).forEach((entry) => {
            addPersonId(entry?.personId);
        });
    });
    (Array.isArray(extraPersonIds) ? extraPersonIds : []).forEach((personId) => addPersonId(personId));

    const missingPersonIds = [...personIds].filter((personId) => {
        const existing = personNameById.get(personId);
        return !existing || isOpaqueDisplayLabel(existing, personId);
    });

    if (missingPersonIds.length) {
        const personById = await schoolPersonAccessService.buildPersonByIdMap({
            reqUser,
            namesOnly: true,
            personIds: missingPersonIds
        });
        missingPersonIds.forEach((personId) => {
            const person = personById.get(personId);
            const name = schoolPersonAccessService.formatPersonName(person, '');
            if (name && !isOpaqueDisplayLabel(name, personId)) {
                personNameById.set(personId, name);
            }
        });
    }

    const unresolvedPersonIds = [...personIds].filter((personId) => {
        const existing = personNameById.get(personId);
        return !existing || isOpaqueDisplayLabel(existing, personId);
    });
    if (unresolvedPersonIds.length) {
        await runWithConcurrency(unresolvedPersonIds, SCHEDULE_CLASS_FETCH_CONCURRENCY, async (personId) => {
            let person = await getSchoolPersonRecordById(personId, reqUser);
            if (!person) {
                try {
                    person = await schoolDataService.getDataById(
                        'persons',
                        personId,
                        reqUser,
                        SCHEDULE_ORG_SCAN_ACCESS_CONTEXT
                    );
                } catch (_error) {
                    person = null;
                }
            }
            const name = buildPersonDisplayName(person, '');
            if (name && !isOpaqueDisplayLabel(name, personId) && !isSyntheticScheduleEntityLabel(name)) {
                personNameById.set(personId, name);
            }
        });
    }

    return personNameById;
}

function buildStudentDisplayName(student, personNameById = new Map(), fallbackId = '', studentNameByStudentId = new Map()) {
    const studentId = normalizeId(student?.id || student?._id || fallbackId);
    const personId = normalizeId(student?.personId || student?.person?.id || student?.person?._id);
    const mappedStudentName = studentId ? String(studentNameByStudentId.get(studentId) || '').trim() : '';
    if (
        mappedStudentName
        && !isNumericOnlyLabel(mappedStudentName)
        && !isOpaqueDisplayLabel(mappedStudentName, studentId, personId)
    ) {
        return mappedStudentName;
    }
    const personName = personId ? String(personNameById.get(personId) || '').trim() : '';
    if (personName && !isOpaqueDisplayLabel(personName, studentId, personId)) return personName;
    const studentName = buildPersonDisplayName(student, '');
    if (studentName) return studentName;
    const fromParts = `${student?.firstName || ''} ${student?.lastName || ''}`.trim();
    if (fromParts) return fromParts;
    return '';
}

function resolveEnrollmentStudentRowDisplayName(entry = {}) {
    if (!entry || typeof entry !== 'object') return '';
    const direct = String(
        entry.studentName
        || entry.displayName
        || entry.fullName
        || entry.name
        || ''
    ).trim();
    if (direct && direct !== '[object Object]' && !isSyntheticScheduleEntityLabel(direct)) return direct;
    const fromParts = `${entry.firstName || entry.name?.first || ''} ${entry.lastName || entry.name?.last || ''}`.trim();
    if (fromParts && !isSyntheticScheduleEntityLabel(fromParts)) return fromParts;
    if (isEnrollmentPeriodRow(entry)) return '';
    const personFallback = buildPersonDisplayName(entry, '');
    return isSyntheticScheduleEntityLabel(personFallback) ? '' : personFallback;
}

function enrichStudentNameMaps({
    students = [],
    classes = [],
    enrollmentPeriods = [],
    personNameById = new Map(),
    studentNameByStudentId = new Map()
} = {}) {
    (Array.isArray(classes) ? classes : []).forEach((classRow) => {
        (Array.isArray(classRow?.enrollment?.students) ? classRow.enrollment.students : []).forEach((entry) => {
            const name = resolveEnrollmentStudentRowDisplayName(entry);
            if (!name) return;
            const studentId = normalizeId(entry?.studentId || entry?.id || entry?._id);
            const personId = normalizeId(entry?.personId);
            if (studentId) studentNameByStudentId.set(studentId, name);
            if (personId) personNameById.set(personId, name);
        });
    });
    (Array.isArray(enrollmentPeriods) ? enrollmentPeriods : []).forEach((row) => {
        const name = resolveEnrollmentStudentRowDisplayName(row);
        const studentId = normalizeId(row?.studentId);
        const personId = normalizeId(row?.personId);
        if (name && !isSyntheticScheduleEntityLabel(name) && !isOpaqueDisplayLabel(name, studentId, personId)) {
            if (studentId) studentNameByStudentId.set(studentId, name);
            if (personId) personNameById.set(personId, name);
        } else if (personId && personNameById.has(personId) && studentId) {
            studentNameByStudentId.set(studentId, personNameById.get(personId));
        }
    });
    (Array.isArray(students) ? students : []).forEach((student) => {
        const studentId = normalizeId(student?.id || student?._id);
        const personId = normalizeId(student?.personId);
        const name = buildStudentDisplayName(student, personNameById, studentId, studentNameByStudentId);
        if (studentId && name) studentNameByStudentId.set(studentId, name);
        if (personId && name) personNameById.set(personId, name);
    });
}

function resolveStudentNameFromSessionRoster(session = {}, soloStudent = {}) {
    const roster = Array.isArray(session?.roster) ? session.roster : [];
    const candidateIds = [
        soloStudent?.soloStudentPersonId,
        soloStudent?.soloStudentId
    ].map((value) => normalizeId(value)).filter(Boolean);
    if (!candidateIds.length) return '';
    const row = roster.find((entry) => {
        const rowId = normalizeId(entry?.personId || entry?.studentId || entry?.id);
        return rowId && candidateIds.some((candidateId) => idsEqual(rowId, candidateId));
    });
    return resolveEnrollmentStudentRowDisplayName(row);
}

function resolveSoloStudentFromSessionRoster(session = {}) {
    const roster = (Array.isArray(session?.roster) ? session.roster : []).filter(Boolean);
    if (!roster.length) return null;
    const row = roster.length === 1
        ? roster[0]
        : roster.find((entry) => {
            const name = resolveEnrollmentStudentRowDisplayName(entry);
            return name && !isSyntheticScheduleEntityLabel(name);
        });
    if (!row) return null;
    return normalizeSoloStudentIdentity({
        soloStudentId: normalizeId(row?.studentId || row?.id),
        soloStudentPersonId: normalizeId(row?.personId),
        soloStudentName: resolveEnrollmentStudentRowDisplayName(row)
    });
}

function normalizeSoloStudentIdentity(candidate) {
    if (!candidate || typeof candidate !== 'object') return null;
    const soloStudentId = normalizeId(candidate.soloStudentId);
    const soloStudentPersonId = normalizeId(candidate.soloStudentPersonId);
    let soloStudentName = String(candidate.soloStudentName || '').trim();
    if (isSyntheticScheduleEntityLabel(soloStudentName)) soloStudentName = '';
    if (!soloStudentId && !soloStudentPersonId && !soloStudentName) return null;
    return {
        soloStudentId,
        soloStudentPersonId,
        soloStudentName
    };
}

function attachSoloStudentPersonIdFromMap(soloStudentForName, scheduleStudentToPersonMap) {
    const base = normalizeSoloStudentIdentity(soloStudentForName);
    if (!base || base.soloStudentPersonId || !base.soloStudentId) return base;
    const personId = normalizeId(scheduleStudentToPersonMap.get(base.soloStudentId));
    if (!personId) return base;
    return normalizeSoloStudentIdentity({
        ...base,
        soloStudentPersonId: personId
    });
}

function resolveSoloStudentFromRollingApplicability({
    session = {},
    sessionId = '',
    rollingApplicability = null,
    scheduleStudentToPersonMap = new Map()
} = {}) {
    if (!rollingApplicability?.stateByKey) return null;
    const candidates = rollingApplicability.personIds instanceof Set
        ? rollingApplicability.personIds
        : new Set();
    const expectedPersonIds = new Set();
    candidates.forEach((personId) => {
        const normalizedPersonId = normalizeId(personId);
        if (!normalizedPersonId) return;
        const state = classEnrollmentSessionApplicabilityService.getApplicabilityState(
            rollingApplicability.stateByKey,
            normalizedPersonId,
            session,
            sessionId
        );
        if (state?.expected === true) expectedPersonIds.add(normalizedPersonId);
    });
    if (expectedPersonIds.size !== 1) return null;
    return mergeSoloStudentWithExpectedEnrollmentPerson(
        null,
        expectedPersonIds,
        scheduleStudentToPersonMap
    );
}

function mergeSoloStudentWithExpectedEnrollmentPerson(
    soloStudentForName,
    expectedPersonIds,
    scheduleStudentToPersonMap
) {
    if (!(expectedPersonIds instanceof Set) || expectedPersonIds.size < 1) {
        return normalizeSoloStudentIdentity(soloStudentForName);
    }
    const onlyPersonId = normalizeId(Array.from(expectedPersonIds)[0]);
    if (!onlyPersonId) return normalizeSoloStudentIdentity(soloStudentForName);
    const base = normalizeSoloStudentIdentity(soloStudentForName) || {
        soloStudentId: '',
        soloStudentPersonId: '',
        soloStudentName: ''
    };
    if (normalizeId(base.soloStudentPersonId)) return base;
    let soloStudentId = normalizeId(base.soloStudentId);
    if (!soloStudentId) {
        scheduleStudentToPersonMap.forEach((personId, studentId) => {
            if (!soloStudentId && idsEqual(personId, onlyPersonId)) {
                soloStudentId = normalizeId(studentId);
            }
        });
    }
    return normalizeSoloStudentIdentity({
        soloStudentId,
        soloStudentPersonId: onlyPersonId,
        soloStudentName: base.soloStudentName || ''
    });
}

async function ensureSchedulePersonNameInMap(personId, personNameById, reqUser, buildContext = null) {
    const normalizedPersonId = normalizeId(personId);
    if (!normalizedPersonId) return;
    const existing = String(personNameById.get(normalizedPersonId) || '').trim();
    if (existing && !isOpaqueDisplayLabel(existing, normalizedPersonId)) return;
    if (buildContext?.schedulePersonNamesResolved instanceof Set) {
        if (buildContext.schedulePersonNamesResolved.has(normalizedPersonId)) return;
        buildContext.schedulePersonNamesResolved.add(normalizedPersonId);
    } else if (buildContext) {
        buildContext.schedulePersonNamesResolved = new Set([normalizedPersonId]);
    }
    let person = await getSchoolPersonRecordById(normalizedPersonId, reqUser);
    if (!person) {
        try {
            person = await schoolDataService.getDataById(
                'persons',
                normalizedPersonId,
                reqUser,
                SCHEDULE_ORG_SCAN_ACCESS_CONTEXT
            );
        } catch (_error) {
            person = null;
        }
    }
    const name = buildPersonDisplayName(person, '');
    if (name && !isOpaqueDisplayLabel(name, normalizedPersonId) && !isSyntheticScheduleEntityLabel(name)) {
        personNameById.set(normalizedPersonId, name);
    }
}

function buildSoloStudentResolver({
    students = [],
    persons = [],
    enrollmentPeriods = [],
    classes = [],
    activeOrgId = '',
    personNameByIdSeed = null
} = {}) {
    const personNameById = new Map();
    if (personNameByIdSeed instanceof Map) {
        personNameByIdSeed.forEach((name, id) => {
            const personId = normalizeId(id);
            const label = String(name || '').trim();
            if (personId && label && !isOpaqueDisplayLabel(label, personId)) {
                personNameById.set(personId, label);
            }
        });
    }
    (Array.isArray(persons) ? persons : [])
        .forEach((person) => {
            const id = normalizeId(person?.id || person?._id);
            const name = buildPersonDisplayName(person, '');
            if (id && name && !isOpaqueDisplayLabel(name, id) && !personNameById.has(id)) {
                personNameById.set(id, name);
            }
        });
    const studentNameByStudentId = new Map();
    enrichStudentNameMaps({
        students,
        classes,
        enrollmentPeriods,
        personNameById,
        studentNameByStudentId
    });
    const studentById = new Map(
        (Array.isArray(students) ? students : [])
            .map((student) => [normalizeId(student?.id || student?._id), student])
            .filter(([id]) => Boolean(id))
    );
    const coreResolver = classSessionCapacityService.buildSoloStudentResolver({
        students,
        enrollmentPeriods,
        classes,
        activeOrgId,
        normalizeId,
        normalizeDateOnly
    });

    return function resolveSoloStudentForSession(classRow = {}, sessionDate = '') {
        const result = coreResolver(classRow, sessionDate);
        if (!result) return null;
        const studentId = normalizeId(result.soloStudentId);
        const student = studentById.get(studentId) || { id: studentId };
        const studentPersonId = normalizeId(result.soloStudentPersonId || student?.personId);
        const enrollmentRow = (Array.isArray(classRow?.enrollment?.students) ? classRow.enrollment.students : [])
            .find((entry) => idsEqual(entry?.studentId || entry?.id || entry?._id, studentId));
        const enrollmentName = resolveEnrollmentStudentRowDisplayName(enrollmentRow);
        const studentName = resolveReadableStudentLabel(
            buildStudentDisplayName(student, personNameById, studentId, studentNameByStudentId) || enrollmentName,
            studentId,
            studentPersonId,
            personNameById
        );
        return {
            soloStudentId: studentId,
            soloStudentPersonId: studentPersonId,
            soloStudentName: studentName
        };
    };
}

function extractPersonRolesInOrg(person, orgId) {
    const activeOrgId = normalizeId(orgId);
    const memberships = Array.isArray(person?.organizations) ? person.organizations : [];
    const roles = new Set();

    memberships.forEach((org) => {
        if (activeOrgId && !idsEqual(org?.orgId, activeOrgId)) return;
        const memberStatus = String(org?.memberStatus || 'active').trim().toLowerCase();
        if (memberStatus && memberStatus !== 'active') return;
        const rawRoles = Array.isArray(org?.roles)
            ? org.roles
            : (org?.role ? [org.role] : []);
        rawRoles.forEach((role) => {
            const normalized = String(role || '').trim().toLowerCase();
            if (normalized) roles.add(normalized);
        });
    });

    return [...roles];
}

function sortEventsChronologically(events) {
    events.sort((a, b) => {
        const aDate = new Date(`${a.date}T${a.start || '00:00'}`);
        const bDate = new Date(`${b.date}T${b.start || '00:00'}`);
        return aDate - bDate;
    });
}

function normalizeClassRegistrationMode(value) {
    return String(value || '').trim().toLowerCase() === 'rolling' ? 'rolling' : 'term_based';
}

function buildClassLifecycleSnapshot(classRow) {
    const row = classRow || {};
    const registrationMode = normalizeClassRegistrationMode(row.registrationMode);
    const parsedCycleNo = Number.parseInt(String(row.cycleNo || '').trim(), 10);
    const cycleNo = Number.isFinite(parsedCycleNo) && parsedCycleNo > 0 ? parsedCycleNo : 1;
    return {
        registrationMode,
        cycleNo,
        cycleGroupId: normalizeId(row.cycleGroupId),
        cycleStartDate: String(row.cycleStartDate || '').trim(),
        cycleEndDate: String(row.cycleEndDate || '').trim(),
        isClosedForNewEnrollment: row.isClosedForNewEnrollment === true || String(row.isClosedForNewEnrollment || '').trim().toLowerCase() === 'true',
        previousClassId: normalizeId(row.previousClassId),
        nextClassId: normalizeId(row.nextClassId)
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

function scheduleEnrollmentAllowedStatuses(registrationMode = '') {
    const mode = String(registrationMode || '').trim().toLowerCase();
    return mode === 'rolling'
        ? classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES
        : classEnrollmentSessionApplicabilityService.OPEN_OR_HISTORICAL_STATUSES;
}

function enrollmentPeriodOverlapsScheduleRange(period = {}, rangeStart = '', rangeEnd = '') {
    const status = String(period?.status || '').trim().toLowerCase();
    const visible = classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES.has(status)
        || classEnrollmentSessionApplicabilityService.OPEN_OR_HISTORICAL_STATUSES.has(status);
    if (!visible) return false;
    const start = normalizeDateOnly(period?.startDate);
    const end = classEnrollmentSessionApplicabilityService.periodEffectiveEndDate(period);
    const rangeStartNorm = normalizeDateOnly(rangeStart);
    const rangeEndNorm = normalizeDateOnly(rangeEnd);
    if (!rangeStartNorm || !rangeEndNorm) return false;
    return (!start || start <= rangeEndNorm) && (!end || end >= rangeStartNorm);
}

/** Match attendance/SAR eligibility: historical enrollment windows still show schedule sessions. */
function isEnrollmentPeriodEligibleForScheduleSession({
    period = {},
    sessionDate = '',
    session = null,
    classRow = null,
    activeOrgId = '',
    studentToPersonMap = new Map(),
    personId = ''
} = {}) {
    if (activeOrgId && !idsEqual(period?.orgId, activeOrgId)) return false;

    const registrationMode = String(classRow?.registrationMode || '').trim().toLowerCase();
    const allowedStatuses = scheduleEnrollmentAllowedStatuses(registrationMode);
    const status = String(period?.status || '').trim().toLowerCase();
    if (!allowedStatuses.has(status)) return false;

    const normalizedSessionDate = normalizeDateOnly(sessionDate);
    if (!normalizedSessionDate) return false;

    if (registrationMode === 'rolling') {
        const sessionRef = session && normalizeDateOnly(session?.date) === normalizedSessionDate
            ? session
            : { date: normalizedSessionDate };
        const window = classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentWindowForPerson({
            periodRows: [period],
            studentToPersonMap,
            personId,
            session: sessionRef,
            activeOrgId,
            allowedStatuses
        });
        return Boolean(window?.withinEnrollmentWindow);
    }

    return classEnrollmentSessionApplicabilityService.periodCoversSession(
        period,
        { date: normalizedSessionDate },
        { honorCompletion: true }
    );
}

function isAllowedSessionEmbeddedReportOverlap(leftEvent, rightEvent) {
    const aType = String(leftEvent?.eventType || '').trim().toLowerCase();
    const bType = String(rightEvent?.eventType || '').trim().toLowerCase();

    // Explicitly marked report tasks are treated as intentionally permitted overlap.
    if (aType === 'report_task' && Boolean(leftEvent?.conflictPermitted)) return true;
    if (bType === 'report_task' && Boolean(rightEvent?.conflictPermitted)) return true;

    const hasReportTask = aType === 'report_task' || bType === 'report_task';
    const hasClassSession = aType === 'class_session' || bType === 'class_session';
    if (!hasReportTask || !hasClassSession) return false;

    const reportEvent = aType === 'report_task' ? leftEvent : rightEvent;
    const sessionEvent = aType === 'class_session' ? leftEvent : rightEvent;
    const targetType = String(reportEvent?.targetType || '').trim().toLowerCase();
    if (targetType !== 'session') return false;

    const sameDate = String(reportEvent?.date || '') === String(sessionEvent?.date || '');
    const sameClass = idsEqual(reportEvent?.classId, sessionEvent?.classId);
    if (!sameDate || !sameClass) return false;

    const reportSessionId = normalizeId(reportEvent?.sourceSessionId);
    const sessionId = normalizeId(sessionEvent?.sessionId);
    if (reportSessionId && sessionId) return reportSessionId === sessionId;

    return true;
}

function isAllowedMergedSessionOverlap(leftEvent, rightEvent) {
    const aType = String(leftEvent?.eventType || '').trim().toLowerCase();
    const bType = String(rightEvent?.eventType || '').trim().toLowerCase();
    if (aType !== 'class_session' || bType !== 'class_session') return false;

    const sessionA = {
        sessionId: leftEvent?.sessionId,
        id: leftEvent?.sessionId,
        merged: leftEvent?.merged,
        mergedPartner: leftEvent?.mergedPartner
    };
    const sessionB = {
        sessionId: rightEvent?.sessionId,
        id: rightEvent?.sessionId,
        merged: rightEvent?.merged,
        mergedPartner: rightEvent?.mergedPartner
    };
    // Lazy require avoids circular dependency:
    // scheduleController -> sessionMergeService -> sessionConflictDetectionService -> scheduleController
    const sessionMergeService = require('../../services/school/sessionMergeService');
    return sessionMergeService.areMergeLinkedSessions(
        sessionA,
        leftEvent?.classId,
        sessionB,
        rightEvent?.classId
    );
}

function markOverlappingEvents(events, { samePersonOnly = false } = {}) {
    const list = Array.isArray(events) ? events : [];
    list.forEach((event) => {
        if (event && typeof event === 'object') event.hasOverlap = false;
    });

    for (let i = 0; i < list.length - 1; i += 1) {
        const current = list[i];
        if (!doesScheduleEventBlockConflicts(current)) continue;
        const currentStart = parseTimeToMinutes(current?.start);
        const currentEnd = parseTimeToMinutes(current?.end);
        if (currentStart == null || currentEnd == null || currentEnd <= currentStart) continue;

        for (let j = i + 1; j < list.length; j += 1) {
            const next = list[j];
            if (current?.date !== next?.date) break;
            const nextStart = parseTimeToMinutes(next?.start);
            const nextEnd = parseTimeToMinutes(next?.end);
            if (nextStart == null || nextEnd == null || nextEnd <= nextStart) continue;
            if (nextStart >= currentEnd) break;
            if (samePersonOnly && !idsEqual(current?.personId, next?.personId)) continue;
            if (!doesScheduleEventBlockConflicts(next)) continue;
            if (isAllowedSessionEmbeddedReportOverlap(current, next)) continue;
            if (isAllowedMergedSessionOverlap(current, next)) continue;

            current.hasOverlap = true;
            next.hasOverlap = true;
        }
    }
}

async function attachCaseSummariesToSessionEvents(events, reqUser) {
    const sessionRefs = (Array.isArray(events) ? events : [])
        .filter((event) => String(event?.eventType || '').trim().toLowerCase() === 'class_session')
        .filter((event) => normalizeId(event?.classId) && normalizeId(event?.sessionId))
        .map((event) => ({ classId: event.classId, sessionId: event.sessionId }));
    if (!sessionRefs.length) return events;

    const caseSummaries = await sessionStudentCaseService.listSessionCaseSummaries({ sessionRefs, reqUser });
    return (Array.isArray(events) ? events : []).map((event) => {
        if (String(event?.eventType || '').trim().toLowerCase() !== 'class_session') return event;
        const key = sessionStudentCaseService.getSessionCaseSummaryKey(event.classId, event.sessionId);
        const caseSummary = caseSummaries.get(key) || null;
        return caseSummary ? { ...event, caseSummary } : event;
    });
}

function filterEventsByRange(events, range) {
    if (!range?.start || !range?.end) return [];
    return events.filter((event) => event.date >= range.start && event.date <= range.end);
}

function buildReportDetailUrl({ assignment, personId, role }) {
    const assignmentId = normalizeId(assignment?.id);
    if (!assignmentId) return '';

    const params = new URLSearchParams();
    params.set('assignmentId', assignmentId);
    if (assignment?.assignmentRowId) params.set('assignmentRowId', normalizeId(assignment.assignmentRowId));
    if (assignment?.sessionId) params.set('sessionId', normalizeId(assignment.sessionId));
    const assignmentDate = normalizeId(assignment?.sessionDate || assignment?.dueDate || '');
    if (assignmentDate) params.set('sessionDate', assignmentDate);
    if (role === 'Student') {
        params.set('studentId', normalizeId(personId));
    } else {
        params.set('teacherId', normalizeId(personId));
    }
    params.set('autoOpenSingle', '1');
    return `/school/reports/instances?${params.toString()}`;
}

async function appendReportEventsForPerson({
    events,
    assignments,
    templateMap,
    personId,
    personOrgRoles,
    startDate,
    endDate,
    classMap,
    classSessionsById,
    studentClassIds,
    linkedStudentIds = [],
    reqUser,
    isStudentActiveOnDate = null,
    teacherPersonMap = new Map()
}) {
    const normalizedPersonId = normalizeId(personId);
    if (!normalizedPersonId) return;
    const isLikelyStaffOnly = personOrgRoles.includes('school_staff') && !personOrgRoles.includes('school_teacher');

    const expandedAssignments = [];
    for (const assignment of (Array.isArray(assignments) ? assignments : [])) {
        const targetRows = reportAssignmentSessionUtils.getEffectiveTargetRows(assignment);
        (targetRows.length ? targetRows : [{}]).forEach((targetRow) => {
            expandedAssignments.push(reportAssignmentSessionUtils.applyTargetRow(assignment, targetRow));
        });
    }

    for (const assignment of expandedAssignments) {
        const status = String(assignment?.status || '').trim().toLowerCase();
        if (status !== 'active') continue;

        let isTeacherAssigned = isTeacherAssignedOnReportAssignment(assignment, normalizedPersonId, teacherPersonMap);

        const classId = normalizeId(assignment?.classId);
        const classRow = classMap.get(classId) || null;
        let classSessions = classSessionsById.get(classId) || null;
        if (!classSessions && classId) {
            // eslint-disable-next-line no-await-in-loop
            classSessions = await schoolDataService.getClassSessions(classId, reqUser);
            classSessionsById.set(classId, Array.isArray(classSessions) ? classSessions : []);
        }
        classSessions = classSessionsById.get(classId) || [];
        const reportScope = inferAssignmentReportScope(assignment);

        let date = resolveAssignmentTargetDate(assignment);
        if (!date) {
            const sourceSessionId = normalizeId(assignment?.sessionId);
            if (sourceSessionId) {
                const matchedSession = classSessions.find((row) => normalizeId(row?.sessionId) === sourceSessionId) || null;
                date = normalizeId(matchedSession?.date);
            }
        }
        if (!date || date < startDate || date > endDate) continue;

        if (!isTeacherAssigned) {
            const sourceSessionIdForEditor = normalizeId(assignment?.sessionId);
            const matchedSessionForEditor = sourceSessionIdForEditor
                ? classSessions.find((row) => normalizeId(row?.sessionId || row?.id) === sourceSessionIdForEditor)
                : null;
            if (
                matchedSessionForEditor
                && sessionDeliveryTeamService.isPersonSessionEditor(
                    matchedSessionForEditor,
                    normalizedPersonId,
                    teacherPersonMap
                )
            ) {
                isTeacherAssigned = true;
            }
        }

        let isStudentAssigned = false;
        if (reportScope === 'selected_students') {
            const selectedStudents = Array.isArray(assignment?.targetStudentIds)
                ? assignment.targetStudentIds.map((id) => normalizeId(id)).filter(Boolean)
                : [];
            const linked = Array.isArray(linkedStudentIds) ? linkedStudentIds : [];
            const selectedMatch = linked.some((sid) => selectedStudents.some((t) => idsEqual(t, sid)));
            if (selectedMatch) {
                if (typeof isStudentActiveOnDate === 'function') {
                    // eslint-disable-next-line no-await-in-loop
                    isStudentAssigned = await isStudentActiveOnDate({
                        classId,
                        classRow,
                        sessions: classSessions,
                        sessionDate: date
                    });
                } else {
                    isStudentAssigned = true;
                }
            }
        } else if (reportScope === 'each_student') {
            if (typeof isStudentActiveOnDate === 'function') {
                // eslint-disable-next-line no-await-in-loop
                isStudentAssigned = await isStudentActiveOnDate({
                    classId,
                    classRow,
                    sessions: classSessions,
                    sessionDate: date
                });
            } else {
                isStudentAssigned = studentClassIds.has(classId);
            }
        }

        if (!isTeacherAssigned && !isStudentAssigned) continue;

        const window = resolveAssignmentTimeWindow(assignment, classSessionsById);
        if (!window.start || !window.end) continue;

        const windowDurationHours = Number((((parseTimeToMinutes(window.end) || 0) - (parseTimeToMinutes(window.start) || 0)) / 60).toFixed(2));
        let durationHoursForEvent = 0;
        if (assignment?.timesheetReflection === true) {
            if (isTeacherAssigned) {
                const alloc = Number(assignment?.allocatedHours);
                if (Number.isFinite(alloc) && alloc > 0) {
                    durationHoursForEvent = Number(alloc.toFixed(2));
                }
            } else {
                durationHoursForEvent = windowDurationHours;
            }
        }

        const templateTitle = resolveReportTemplateTitle(templateMap, assignment?.templateId);
        const classTitle = String(classRow?.title || '').trim() || 'Class';
        const classLifecycle = buildClassLifecycleSnapshot(classRow);
        const role = isTeacherAssigned ? (isLikelyStaffOnly ? 'Staff' : 'Teacher') : 'Student';
        const roleLabel = role;
        const eventTargetKey = normalizeId(assignment?.assignmentRowId) || normalizeId(assignment?.sessionId) || normalizeId(assignment?.dueDate) || date;
        const eventId = `RPT-${normalizeId(assignment?.id)}-${eventTargetKey}-${role.toLowerCase()}-${normalizedPersonId}`;

        events.push({
            id: eventId,
            sessionId: '',
            sourceSessionId: normalizeId(assignment?.sessionId),
            targetType: inferAssignmentTargetType(assignment),
            conflictPermitted: Boolean(assignment?.conflictPermitted),
            assignmentId: normalizeId(assignment?.id),
            personId: normalizedPersonId,
            date,
            start: window.start,
            end: window.end,
            classId,
            className: `${classTitle} | Report: ${templateTitle}`,
            reportTemplateTitle: templateTitle,
            classLifecycle,
            duration: durationHoursForEvent,
            status: 'scheduled',
            locked: false,
            roles: [role],
            roleLabel,
            hasOverlap: false,
            eventType: 'report_task',
            detailsUrl: buildReportDetailUrl({ assignment, personId: normalizedPersonId, role })
        });
    }
}

function summarizeEvents(events, statusMeta = []) {
    const statusCounts = {};
    const knownCodes = new Set(
        (Array.isArray(statusMeta) ? statusMeta : [])
            .map((row) => sessionStatusPolicyService.normalizeStatusCode(row?.code))
            .filter(Boolean)
    );
    knownCodes.forEach((code) => { statusCounts[code] = 0; });
    statusCounts.other = 0;

    let totalHours = 0;
    for (const event of events) {
        if (doesScheduleEventCountTowardHours(event)) {
            totalHours += Number(event?.duration || 0);
        }
        const status = sessionStatusPolicyService.normalizeStatusCode(event?.status || '');
        if (status && Object.prototype.hasOwnProperty.call(statusCounts, status)) {
            statusCounts[status] += 1;
        } else {
            statusCounts.other += 1;
        }
    }

    return {
        sessionCount: events.length,
        totalHours: Number(totalHours.toFixed(2)),
        statusCounts
    };
}

function summarizeTimesheetHoursForEvents(events, statusMap) {
    const list = Array.isArray(events) ? events : [];
    let totalTimesheetHours = 0;
    let overlapCount = 0;

    for (const event of list) {
        if (event?.hasOverlap) overlapCount += 1;

        if (!doesScheduleEventCountTowardHours(event)) {
            continue;
        }

        if (isApprovedLeaveScheduleEvent(event)) {
            continue;
        }

        const eventType = String(event?.eventType || '').trim().toLowerCase();
        if (eventType === 'class_session' || (!eventType && event?.sessionId)) {
            const explicitTimesheetHours = Number(event?.timesheetHours);
            if (Number.isFinite(explicitTimesheetHours)) {
                totalTimesheetHours += explicitTimesheetHours;
            } else {
                const durationHours = event?.scheduleDisplayOnly === true
                    ? Number(event?.scheduledDuration ?? event?.duration ?? 0)
                    : Number(event?.duration || 0);
                totalTimesheetHours += sessionStatusPolicyService.calculateTimesheetHoursByMap(statusMap, {
                    status: event?.status,
                    notes: event?.notes || '',
                    durationHours,
                    session: event
                });
            }
        } else {
            totalTimesheetHours += Number(event?.timesheetHours ?? event?.duration ?? 0);
        }
    }

    return {
        totalTimesheetHours: Number(totalTimesheetHours.toFixed(2)),
        eventCount: list.length,
        overlapCount
    };
}

async function getPersonById(personId, reqUser) {
    return getSchoolPersonRecordById(personId, reqUser);
}

function normalizeScheduleTargetSessionRefs(sessionRefs = []) {
    return (Array.isArray(sessionRefs) ? sessionRefs : [])
        .map((row) => ({
            classId: normalizeId(row?.classId),
            sessionId: normalizeId(row?.sessionId || row?.id),
            date: normalizeDateOnly(row?.date || row?.sessionDate)
        }))
        .filter((row) => row.classId && row.sessionId);
}

function scheduleTargetSessionRefMatches(targetRefs, { classId = '', sessionId = '', date = '' } = {}) {
    const normalizedClassId = normalizeId(classId);
    const normalizedSessionId = normalizeId(sessionId);
    const normalizedDate = normalizeDateOnly(date);
    if (!normalizedClassId || !normalizedSessionId) return false;
    return targetRefs.some((ref) => {
        if (!idsEqual(ref.classId, normalizedClassId) || !idsEqual(ref.sessionId, normalizedSessionId)) return false;
        if (ref.date && normalizedDate && ref.date !== normalizedDate) return false;
        return true;
    });
}

async function buildEventsForPersonAndRange({
    personId,
    startDate,
    endDate,
    reqUser,
    activeOrgId,
    statusMap = null,
    accessContext = {},
    skipEnrichment = false,
    versionOnly = false,
    includeSessionManagement = false,
    sessionManagementOnly = false,
    targetSessionRefs = null,
    orgTimeZone = '',
    includeDraftActivityEntries = false
}) {
    const buildTimer = createPersonScheduleBuildTimer(`${normalizeId(personId)}:${startDate}:${endDate}`);
    const buildContext = resolveScheduleBuildContext(accessContext);
    const listScope = scheduleAccessService.resolveListScope(reqUser, accessContext);
    const normalizedPersonIdInput = normalizeId(personId);
    const personTeachers = await schoolDataService.fetchAllData(
        'teachers',
        { personId__eq: normalizedPersonIdInput },
        reqUser,
        accessContext
    ).catch(() => []);
    let teacherPersonMap = buildTeacherPersonMap(personTeachers);
    const normalizedPersonId = resolveLinkedPersonId(personId, teacherPersonMap);
    const hadScheduleIndexCache = Boolean(accessContext?.scheduleIndexCache);
    const [, personStudents] = await Promise.all([
        schedulePersonIndexCacheService.ensureScheduleIndexCache(accessContext),
        schoolDataService.fetchAllData(
            'students',
            { personId__eq: normalizedPersonId },
            reqUser,
            accessContext
        ).catch(() => [])
    ]);
    const indexViews = schedulePersonIndexCacheService.buildSchedulePersonIndexViews(
        normalizedPersonId,
        teacherPersonMap,
        accessContext
    );
    const studentIndex = indexViews.studentIndexView;
    const teacherIndex = indexViews.teacherIndexView;
    buildTimer.mark('indexesAndScopedIdentity');
    const allTeachers = Array.isArray(personTeachers) ? personTeachers : [];
    const allStudents = Array.isArray(personStudents) ? personStudents : [];
    const subjectPersonScope = schedulePersonPrefetchService.buildScheduleSubjectPersonScope(
        listScope,
        normalizedPersonId,
        allTeachers
    );
    const effectiveStatusMap = statusMap instanceof Map
        ? statusMap
        : await sessionStatusPolicyService.getStatusMap(activeOrgId || '', { includeInactive: true });
    const classMap = new Map();
    const classSessionsById = new Map();
    let allAssignments = [];
    let templateTitleMap = new Map();
    buildContext.scheduleFetchMetrics = {
        indexCacheHit: hadScheduleIndexCache,
        studentIndexKeys: indexViews.studentKeyCount,
        teacherIndexKeys: indexViews.teacherKeyCount,
        assignmentCount: 0,
        templateCount: 0,
        activityCount: 0,
        classesFetchedCount: 0
    };

    const person = await getSchoolPersonRecordById(normalizedPersonId, reqUser);
    const personName = buildPersonDisplayName(person, normalizedPersonId);
    const personOrgRoles = extractPersonRolesInOrg(person, activeOrgId);
    const instructorRoleLabel =
        personOrgRoles.includes('school_staff') && !personOrgRoles.includes('school_teacher')
            ? 'Staff'
            : 'Teacher';

    const studentClassIds = new Set(
        [
            ...(studentIndex?.[normalizedPersonId]?.enrolled || []),
            ...(studentIndex?.[normalizedPersonId]?.waitlisted || [])
        ]
            .map((id) => normalizeId(id))
            .filter(Boolean)
    );
    const linkedStudentIds = (Array.isArray(allStudents) ? allStudents : [])
        .filter((row) => idsEqual(row?.personId, normalizedPersonId))
        .map((row) => normalizeId(row?.id))
        .filter(Boolean);

    const canonicalPeriodsByStudent = new Map();
    if (linkedStudentIds.length) {
        const canonicalRowsByStudent = await Promise.all(linkedStudentIds.map(async (studentId) => {
            const rows = await schoolDataService.getClassEnrollmentPeriodsByStudentId(studentId, reqUser, {
                scope: listScope
            });
            return {
                studentId,
                rows: (Array.isArray(rows) ? rows : [])
                    .filter((row) => !activeOrgId || idsEqual(row?.orgId, activeOrgId))
            };
        }));

        canonicalRowsByStudent.forEach(({ studentId, rows }) => {
            canonicalPeriodsByStudent.set(studentId, rows);
            rows.forEach((row) => {
                const classId = normalizeId(row?.classId);
                if (!classId) return;
                if (enrollmentPeriodOverlapsScheduleRange(row, startDate, endDate)) {
                    studentClassIds.add(classId);
                }
            });
        });
    }

    const allEnrollmentPeriods = [];
    canonicalPeriodsByStudent.forEach((rows) => {
        (Array.isArray(rows) ? rows : []).forEach((row) => allEnrollmentPeriods.push(row));
    });

    const scheduleStudentToPersonMap = new Map();
    if (normalizedPersonId) {
        linkedStudentIds.forEach((studentId) => {
            const sid = normalizeId(studentId);
            if (sid) scheduleStudentToPersonMap.set(sid, normalizedPersonId);
        });
        allStudents.forEach((row) => {
            const sid = normalizeId(row?.id);
            const pid = normalizeId(row?.personId);
            if (sid && pid) scheduleStudentToPersonMap.set(sid, pid);
        });
    }

    const studentActiveCache = new Map();
    const isStudentActiveOnDate = async ({
        classId = '',
        classRow = null,
        sessions = [],
        sessionDate = '',
        session = null
    } = {}) => {
        const normalizedClassId = normalizeId(classId);
        const normalizedDate = normalizeDateOnly(sessionDate);
        if (!normalizedClassId || !normalizedDate) return false;

        const sessionRef = session && normalizeDateOnly(session?.date) === normalizedDate
            ? session
            : null;
        const sessionIdForCache = normalizeId(sessionRef?.sessionId || sessionRef?.id);
        const cacheKey = sessionIdForCache
            ? `${normalizedClassId}::${normalizedDate}::${sessionIdForCache}`
            : `${normalizedClassId}::${normalizedDate}`;
        if (studentActiveCache.has(cacheKey)) return studentActiveCache.get(cacheKey);

        const sessionOnDate = sessionRef || (Array.isArray(sessions) ? sessions : []).find(
            (row) => normalizeDateOnly(row?.date) === normalizedDate
        );
        const classDef = classRow || classMap.get(normalizedClassId) || null;

        let isActive = false;
        if (linkedStudentIds.length) {
            for (const studentId of linkedStudentIds) {
                let periodRows = canonicalPeriodsByStudent.get(studentId) || [];
                periodRows = periodRows.filter((row) => idsEqual(row?.classId, normalizedClassId));
                if (!periodRows.length) {
                    // eslint-disable-next-line no-await-in-loop
                    const fetched = await getClassEnrollmentPeriodsForScheduleScan({
                        classId: normalizedClassId,
                        classRow: classDef,
                        reqUser,
                        accessContext,
                        candidateClassIds,
                        buildContext
                    });
                    periodRows = (Array.isArray(fetched) ? fetched : [])
                        .filter((row) => idsEqual(row?.studentId, studentId));
                }
                if (periodRows.some((period) => isEnrollmentPeriodEligibleForScheduleSession({
                    period,
                    sessionDate: normalizedDate,
                    session: sessionOnDate,
                    classRow: classDef,
                    activeOrgId,
                    studentToPersonMap: scheduleStudentToPersonMap,
                    personId: normalizedPersonId
                }))) {
                    isActive = true;
                    break;
                }
            }
        } else {
            isActive = studentClassIds.has(normalizedClassId);
        }

        const indexFallbackHit = !isActive && !linkedStudentIds.length && studentClassIds.has(normalizedClassId);
        if (indexFallbackHit) {
            isActive = true;
        }

        studentActiveCache.set(cacheKey, isActive);
        return isActive;
    };

    const normalizedTargetSessionRefs = normalizeScheduleTargetSessionRefs(targetSessionRefs);
    const targetedSessionRefresh = normalizedTargetSessionRefs.length > 0 && !sessionManagementOnly;

    const candidateClassIds = new Set();
    const sessionDeliveryOnlyClassIds = new Set();
    let teacherIndexClassIds = [];

    if (targetedSessionRefresh) {
        normalizedTargetSessionRefs.forEach((ref) => {
            if (ref.classId) candidateClassIds.add(ref.classId);
        });
    } else {
        studentClassIds.forEach((id) => candidateClassIds.add(id));
        collectClassIdsFromTeacherIndex(teacherIndex, normalizedPersonId, teacherPersonMap)
            .forEach((classId) => candidateClassIds.add(classId));

        teacherIndexClassIds = collectClassIdsFromTeacherIndexForRange(
            teacherIndex,
            normalizedPersonId,
            teacherPersonMap,
            startDate,
            endDate
        );
        teacherIndexClassIds.forEach((classId) => candidateClassIds.add(classId));
    }

    let orgDeliveryClassIds = new Set();
    if (!targetedSessionRefresh && shouldUseOrgScopeDeliveryClassDiscovery(accessContext, reqUser)) {
        const seedClassIds = new Set([...studentClassIds, ...teacherIndexClassIds]);
        seedClassIds.forEach((classId) => candidateClassIds.add(classId));
        const deliveryScopeFallback = new Set([...teacherIndexClassIds]);
        let deliveryScanRows = [];
        if (seedClassIds.size) {
            await hydrateClassMapForScheduleCandidates({
                candidateClassIds: seedClassIds,
                classMap,
                reqUser,
                accessContext,
                orgScopeFallbackClassIds: deliveryScopeFallback,
                buildContext
            });
            deliveryScanRows = [...seedClassIds]
                .map((classId) => classMap.get(classId))
                .filter(Boolean);
        } else {
            const orgScopedClasses = await loadScheduleSubjectClassRowsFromCache(
                accessContext, `org-classes:${activeOrgId}`,
                () => schoolDataService.fetchAllData('classes', {}, reqUser, SCHEDULE_ORG_SCAN_ACCESS_CONTEXT)
            );
            deliveryScanRows = (Array.isArray(orgScopedClasses) ? orgScopedClasses : []).filter((classRow) => {
                if (activeOrgId && !idsEqual(classRow?.orgId, activeOrgId)) return false;
                return hasInstructorMatchWithTeacherLink(classRow, normalizedPersonId, teacherPersonMap)
                    || hasSessionDeliveryMatch(classRow, normalizedPersonId, teacherPersonMap, startDate, endDate);
            });
        }
        orgDeliveryClassIds = collectClassIdsWithSessionDeliveryInRange(
            deliveryScanRows,
            normalizedPersonId,
            teacherPersonMap,
            startDate,
            endDate,
            { activeOrgId }
        );
        orgDeliveryClassIds.forEach((classId) => {
            candidateClassIds.add(classId);
            if (
                !hasInstructorMatchWithTeacherLink(classMap.get(classId), normalizedPersonId, teacherPersonMap)
                && !studentClassIds.has(classId)
            ) {
                sessionDeliveryOnlyClassIds.add(classId);
            }
        });
        if (!seedClassIds.size) {
            deliveryScanRows.forEach((classRow) => {
                const classId = normalizeId(classRow?.id);
                if (!classId) return;
                if (hasInstructorMatchWithTeacherLink(classRow, normalizedPersonId, teacherPersonMap)) {
                    candidateClassIds.add(classId);
                }
            });
        }
    }

    if (!targetedSessionRefresh) {
        await seedScheduleCandidatesWhenIndexEmpty({
            candidateClassIds,
            classMap,
            normalizedPersonId,
            teacherPersonMap,
            studentClassIds,
            startDate,
            endDate,
            reqUser,
            accessContext,
            activeOrgId,
            useOrgScanAccess: shouldUseOrgScopeDeliveryClassDiscovery(accessContext, reqUser),
            personTeacherRows: allTeachers,
            listScope
        });
    }

    if (!targetedSessionRefresh) {
        candidateClassIds.forEach((classId) => {
            const classRow = classMap.get(classId);
            if (!classRow) return;
            if (
                hasSessionDeliveryMatch(classRow, normalizedPersonId, teacherPersonMap, startDate, endDate)
                && !hasInstructorMatchWithTeacherLink(classRow, normalizedPersonId, teacherPersonMap)
                && !studentClassIds.has(classId)
            ) {
                sessionDeliveryOnlyClassIds.add(classId);
            }
        });
    }

    const orgScopeFallbackClassIds = new Set([
        ...teacherIndexClassIds,
        ...sessionDeliveryOnlyClassIds
    ]);
    let droppedClassIds = await hydrateClassMapForScheduleCandidates({
        candidateClassIds,
        classMap,
        reqUser,
        accessContext,
        orgScopeFallbackClassIds,
        buildContext
    });
    droppedClassIds.forEach((classId) => candidateClassIds.delete(classId));

    if (!targetedSessionRefresh) {
        const discoveredFromHydrated = new Set();
        classMap.forEach((classRow) => {
            const classId = normalizeId(classRow?.id);
            if (!classId || candidateClassIds.has(classId)) return;
            if (
                hasInstructorMatchWithTeacherLink(classRow, normalizedPersonId, teacherPersonMap)
                || studentClassIds.has(classId)
                || hasSessionDeliveryMatch(classRow, normalizedPersonId, teacherPersonMap, startDate, endDate)
            ) {
                discoveredFromHydrated.add(classId);
                candidateClassIds.add(classId);
                if (
                    hasSessionDeliveryMatch(classRow, normalizedPersonId, teacherPersonMap, startDate, endDate)
                    && !hasInstructorMatchWithTeacherLink(classRow, normalizedPersonId, teacherPersonMap)
                    && !studentClassIds.has(classId)
                ) {
                    sessionDeliveryOnlyClassIds.add(classId);
                    orgScopeFallbackClassIds.add(classId);
                }
            }
        });
        if (discoveredFromHydrated.size) {
            const moreDropped = await hydrateClassMapForScheduleCandidates({
                candidateClassIds,
                classMap,
                reqUser,
                accessContext,
                orgScopeFallbackClassIds,
                buildContext
            });
            moreDropped.forEach((classId) => candidateClassIds.delete(classId));
        }
    }

    buildTimer.mark('candidateDiscovery');

    const mergeLinkedClassIds = await expandScheduleCandidateClassIdsForMergeLinks({
        candidateClassIds,
        classMap,
        reqUser,
        accessContext,
        orgScopeFallbackClassIds,
        buildContext
    });
    mergeLinkedClassIds.forEach((classId) => orgScopeFallbackClassIds.add(classId));
    droppedClassIds = await hydrateClassMapForScheduleCandidates({
        candidateClassIds,
        classMap,
        reqUser,
        accessContext,
        orgScopeFallbackClassIds,
        buildContext
    });
    droppedClassIds.forEach((classId) => candidateClassIds.delete(classId));
    buildTimer.mark('classHydration');

    if (!sessionManagementOnly && !targetedSessionRefresh) {
        const assignmentListScope = listScope?.scopeMode === 'assignment'
            && idsEqual(listScope.personId, normalizedPersonIdInput)
            ? { ...listScope, delivererAliasIds: allTeachers.map(row => normalizeId(row?.id)).filter(Boolean) }
            : await buildReportAssignmentListScope(reqUser, accessContext, listScope);
        allAssignments = await schedulePersonPrefetchService.listReportAssignmentsForPersonSchedule({
            classIds: [...candidateClassIds],
            assignmentListScope,
            subjectPersonScope,
            accessContext,
            startDate,
            endDate
        });
        const orgScopedAssignments = (Array.isArray(allAssignments) ? allAssignments : []).filter((row) => {
            if (!activeOrgId) return true;
            return idsEqual(row?.orgId, activeOrgId);
        });
        if (!versionOnly) templateTitleMap = await enrichReportTemplateTitleMap(
            schedulePersonPrefetchService.buildTemplateTitleMapSeed(orgScopedAssignments),
            orgScopedAssignments,
            buildReportTemplateListScope(activeOrgId, listScope)
        );
        if (buildContext.scheduleFetchMetrics) {
            buildContext.scheduleFetchMetrics.assignmentCount = orgScopedAssignments.length;
            buildContext.scheduleFetchMetrics.templateCount = templateTitleMap.size;
        }
    }
    buildTimer.mark('reportAssignmentsScoped');

    const scheduleSessionMgmtStatusMap = includeSessionManagement && effectiveStatusMap instanceof Map
        ? effectiveStatusMap
        : null;
    let scheduleSessionMgmtCanRevertCompleted = null;
    if (includeSessionManagement) {
        scheduleSessionMgmtCanRevertCompleted = await schoolAdminAccessService.canRevertCompletedSessionStatusAsync(reqUser);
    }

    // Keep full ledgers for relevant classes, including reports due without a session this week.
    const reportClassIds = new Set(allAssignments.map(row => normalizeId(row?.classId)));
    const classIdsToScan = [...(candidateClassIds.size ? candidateClassIds : classMap.keys())].filter(id => {
        const sessions = classMap.get(id)?.sessions;
        return !Array.isArray(sessions) || !sessions.length || reportClassIds.has(id)
            || sessions.some(row => normalizeId(row?.date) >= startDate && normalizeId(row?.date) <= endDate);
    });
    const labelClasses = classIdsToScan.map(id => classMap.get(id)).filter(Boolean);

  const sessionManagementFastPath = Boolean(sessionManagementOnly && includeSessionManagement);
  let scheduleEnrollmentPeriods = [...allEnrollmentPeriods];
  let scheduleStudentsForLabels = Array.isArray(allStudents) ? [...allStudents] : [];
  let schedulePersonNameById = new Map();
  let resolveSoloStudentForSession = () => null;
  let departmentCodeById = new Map();

  if (!sessionManagementFastPath && !versionOnly) {
    const scheduleEnrollmentPeriodKeys = new Set(
        scheduleEnrollmentPeriods.map((row) => normalizeId(row?.id)).filter(Boolean)
    );
    await runWithConcurrency(classIdsToScan, SCHEDULE_CLASS_FETCH_CONCURRENCY, async (classId) => {
        const normalizedClassId = normalizeId(classId);
        if (!normalizedClassId) return;
        const rows = await getClassEnrollmentPeriodsForScheduleScan({
            classId: normalizedClassId,
            classRow: classMap.get(normalizedClassId) || null,
            reqUser,
            accessContext,
            candidateClassIds,
            buildContext
        });
        (Array.isArray(rows) ? rows : []).forEach((row) => {
            const periodId = normalizeId(row?.id);
            if (periodId && scheduleEnrollmentPeriodKeys.has(periodId)) return;
            if (periodId) scheduleEnrollmentPeriodKeys.add(periodId);
            scheduleEnrollmentPeriods.push(row);
        });
    });

    const scheduleStudentIdsForLabels = new Set();
    scheduleEnrollmentPeriods.forEach((row) => {
        const studentId = normalizeId(row?.studentId);
        if (studentId) scheduleStudentIdsForLabels.add(studentId);
    });
    labelClasses.forEach((classRow) => {
        (Array.isArray(classRow?.enrollment?.students) ? classRow.enrollment.students : []).forEach((entry) => {
            const studentId = normalizeId(entry?.studentId || entry?.id || entry?._id);
            if (studentId) scheduleStudentIdsForLabels.add(studentId);
        });
    });

    const scheduleLabelPersonIds = new Set();
    await runWithConcurrency(classIdsToScan, SCHEDULE_CLASS_FETCH_CONCURRENCY, async (classId) => {
        const classDef = classMap.get(classId) || null;
        if (classSessionCapacityService.resolveClassMaxCapacity(classDef) !== 1) return;
        const sessions = await resolveClassSessionsForScheduleScan(classId, classDef, reqUser, accessContext, {
            allowOrgScopeFallback: orgScopeFallbackClassIds.has(classId),
            buildContext
        });
        (Array.isArray(sessions) ? sessions : []).forEach((session) => {
            (Array.isArray(session?.roster) ? session.roster : []).forEach((entry) => {
                const personId = normalizeId(entry?.personId);
                const studentId = normalizeId(entry?.studentId || entry?.id);
                if (personId) scheduleLabelPersonIds.add(personId);
                if (studentId) scheduleStudentIdsForLabels.add(studentId);
            });
        });
    });
    const knownScheduleStudentIds = new Set(
        scheduleStudentsForLabels.map(row => normalizeId(row?.id || row?._id)).filter(Boolean)
    );
    async function fetchMissingStudents(context) {
        const missing = [...scheduleStudentIdsForLabels].filter(id => !knownScheduleStudentIds.has(id));
        if (!missing.length) return;
        const rows = await schoolDataService.fetchAllData('students', { id__in: missing.join(',') }, reqUser, context);
        for (const row of rows || []) {
            const id = normalizeId(row?.id || row?._id);
            if (!scheduleStudentIdsForLabels.has(id) || knownScheduleStudentIds.has(id)) continue;
            knownScheduleStudentIds.add(id);
            scheduleStudentsForLabels.push(row);
        }
    }
    try {
        await fetchMissingStudents(accessContext);
        if (candidateClassIds.size && accessContext?.scopeId !== SCHEDULE_ORG_SCAN_ACCESS_CONTEXT.scopeId) {
            await fetchMissingStudents(SCHEDULE_ORG_SCAN_ACCESS_CONTEXT);
        }
    } catch (error) {
        // Labels are optional. Never broaden scope following a failed read.
        console.warn('Schedule student labels unavailable', error.message);
    }

    scheduleEnrollmentPeriods.forEach((row) => {
        const studentId = normalizeId(row?.studentId);
        const personId = normalizeId(row?.personId);
        if (studentId && personId) scheduleStudentToPersonMap.set(studentId, personId);
    });
    scheduleStudentsForLabels.forEach((row) => {
        const studentId = normalizeId(row?.id || row?._id);
        const personId = normalizeId(row?.personId);
        if (studentId && personId) scheduleStudentToPersonMap.set(studentId, personId);
    });

    schedulePersonNameById = await buildSchedulePersonNameById({
        reqUser,
        students: scheduleStudentsForLabels,
        persons: [person].filter(Boolean),
        enrollmentPeriods: scheduleEnrollmentPeriods,
        classes: labelClasses,
        extraPersonIds: [...scheduleLabelPersonIds]
    });
    resolveSoloStudentForSession = buildSoloStudentResolver({
        students: scheduleStudentsForLabels,
        persons: [person].filter(Boolean),
        enrollmentPeriods: scheduleEnrollmentPeriods,
        classes: labelClasses,
        activeOrgId,
        personNameByIdSeed: schedulePersonNameById
    });

    if (labelClasses.length && !buildContext.departmentRows) {
        buildContext.departmentRows = await schoolDataService.fetchAllData('departments', {}, reqUser, accessContext);
    }
    const departmentRows = buildContext.departmentRows || [];
    departmentCodeById = timesheetSessionStudentLabelService.buildDepartmentCodeMap(departmentRows);
  }

    const events = [];

    const labelStudentsById = new Map(scheduleStudentsForLabels.map(row => [normalizeId(row.id || row._id), row]));
    const classScanResults = await runWithConcurrency(classIdsToScan, SCHEDULE_CLASS_FETCH_CONCURRENCY, async (classId) => {
        const classDef = classMap.get(classId) || null;
        const classHasInstructor = hasInstructorMatchWithTeacherLink(classDef, normalizedPersonId, teacherPersonMap);
        const sessions = await resolveClassSessionsForScheduleScan(classId, classDef, reqUser, accessContext, {
            allowOrgScopeFallback: orgScopeFallbackClassIds.has(classId),
            buildContext
        });
        const normalizedSessions = Array.isArray(sessions) ? sessions : [];
        const classEvents = [];
        let rollingApplicability = null;
        if (
            !sessionManagementFastPath && !versionOnly
            && classSessionCapacityService.getClassRegistrationModeKey(classDef) === 'rolling'
        ) {
            const applicabilityByClass = await classSessionCapacityService.buildRollingApplicabilityByClassId([classDef], {
                sessionsByClassId: new Map([[String(classDef?.id || classId).trim(), normalizedSessions]]),
                periodRowsByClassId: buildContext.enrollmentPeriodsByClassId,
                studentToPersonMap: scheduleStudentToPersonMap,
                statusMap: effectiveStatusMap,
                leaveCache: buildContext.leaveCache,
                activeOrgId,
                reqUser
            });
            rollingApplicability = applicabilityByClass.get(String(classDef?.id || classId).trim()) || null;
        }
        const inRangeSessions = normalizedSessions.filter((session) => {
            const date = normalizeId(session?.date);
            return date && date >= startDate && date <= endDate && (
                !targetedSessionRefresh || scheduleTargetSessionRefMatches(normalizedTargetSessionRefs, {
                    classId, sessionId: normalizeId(session?.sessionId || session?.id), date
                })
            );
        });
        let managementFlagsBySessionId = null;
        if (includeSessionManagement) {
            if (inRangeSessions.length) {
                const inRangeSessionIds = inRangeSessions
                    .map((session) => normalizeId(session?.sessionId || session?.id))
                    .filter(Boolean);
                managementFlagsBySessionId = await sessionManagementService.buildSessionManagementFlagsForClassSessions({
                    classId,
                    classData: classDef,
                    sessions: inRangeSessions,
                    allSessions: normalizedSessions,
                    sessionIds: inRangeSessionIds,
                    reqUser,
                    source: 'master_schedule',
                    accessContext,
                    orgId: activeOrgId,
                    orgTimeZone: orgTimeZone || reqUser?.activeOrgTimeZone || '',
                    statusMap: scheduleSessionMgmtStatusMap,
                    canRevertCompletedStatus: scheduleSessionMgmtCanRevertCompleted
                });
            } else {
                managementFlagsBySessionId = new Map();
            }
        }

        for (const session of inRangeSessions) {
            const sessionDate = normalizeId(session?.date);
            const deliveredBy = resolveLinkedPersonId(session?.delivery?.deliveredBy, teacherPersonMap);
            const sessionCoTeachers = sessionDeliveryTeamService.getSessionCoTeachers(session);
            const coTeacherEntry = sessionDeliveryTeamService.findCoTeacherEntry(
                session,
                normalizedPersonId,
                teacherPersonMap
            );
            const isOnDeliveryTeam = sessionDeliveryTeamService.isPersonOnSessionDelivery(
                session,
                normalizedPersonId,
                teacherPersonMap
            );
            const teacherAssigned = (
                deliveredBy || sessionCoTeachers.length
                    ? isOnDeliveryTeam
                    : classHasInstructor
            );
            const viewerIsPreviousTeacher = sessionConflictDetectionService.isSessionConflictExcludedForPerson(
                session,
                normalizedPersonId,
                teacherPersonMap
            );
            const schedulePolicy = resolveClassSessionSchedulePolicy(effectiveStatusMap, session, {
                teacherAssigned,
                viewerIsPreviousTeacher
            });
            const isInstructorEvent = schedulePolicy.teacherVisible;
            const sessionId = normalizeId(session?.sessionId || session?.id);
            let isStudentEvent = schedulePolicy.studentVisible && (await isStudentActiveOnDate({
                classId,
                classRow: classDef,
                sessions,
                sessionDate,
                session
            }));
            if (isStudentEvent
                && classSessionCapacityService.getClassRegistrationModeKey(classDef) === 'rolling'
                && classSessionCapacityService.resolveClassMaxCapacity(classDef) === 1
                && rollingApplicability) {
                const viewerExpectedPersonIds = classSessionCapacityService.resolveSessionEnrollmentPersonIds({
                    classData: classDef,
                    session,
                    studentToPersonMap: scheduleStudentToPersonMap,
                    statusMap: effectiveStatusMap,
                    rollingApplicability
                });
                if (!viewerExpectedPersonIds.has(normalizeId(normalizedPersonId))) {
                    isStudentEvent = false;
                }
            }
            if (!isInstructorEvent && !isStudentEvent) continue;

            const roles = [];
            if (isInstructorEvent) roles.push(instructorRoleLabel);
            if (isStudentEvent) roles.push('Student');
            if (!roles.length) roles.push('Participant');
            const eventId = sessionId || `${classId}-${sessionDate}-${normalizeTime(session?.startTime) || '00:00'}`;
            if (versionOnly) {
                classEvents.push({
                    id: eventId, sessionId, classId, date: sessionDate, roles, roleLabel: roles.join(' / '), eventType: 'class_session',
                    start: normalizeTime(session?.startTime), end: normalizeTime(session?.endTime),
                    status: normalizeSessionStatus(session),
                    locked: session?.locked === true || String(session?.locked) === 'true'
                });
                continue;
            }
            if (sessionManagementFastPath) {
                classEvents.push({
                    id: eventId,
                    sessionId,
                    classId,
                    date: sessionDate,
                    eventType: 'class_session',
                    roles,
                    roleLabel: roles.join(' / '),
                    sessionManagement: managementFlagsBySessionId?.get(sessionId)
                        || { ...DEFAULT_SCHEDULE_SESSION_MANAGEMENT }
                });
                continue;
            }
            const className = classDef?.title || classDef?.name || `Class ${classId}`;
            const classLifecycle = buildClassLifecycleSnapshot(classDef);
            const scheduledDuration = computeDurationHours(session);
            const scheduleHours = resolveClassSessionScheduleHours(
                effectiveStatusMap,
                session,
                scheduledDuration,
                schedulePolicy
            );
            const detailsUrl = sessionId
                ? sessionNavigationService.buildManageSessionHref(classId, { sessionId, date: sessionDate })
                : '';
            const expectedPersonIds = classSessionCapacityService.resolveSessionEnrollmentPersonIds({
                classData: classDef,
                session,
                studentToPersonMap: scheduleStudentToPersonMap,
                statusMap: effectiveStatusMap,
                rollingApplicability
            });
            const hasExpectedEnrollment = expectedPersonIds.size > 0;
            const viewerExpectedOnSession = expectedPersonIds.has(normalizeId(normalizedPersonId));
            const classMaxCapacity = classSessionCapacityService.resolveClassMaxCapacity(classDef);
            const classIsOneOnOne = classMaxCapacity === 1;
            const soloStudentResolved = resolveSoloStudentForSession(classDef, sessionDate);
            let soloStudentApplicable = soloStudentResolved;
            if (soloStudentApplicable && rollingApplicability) {
                const expectedOnSession = Array.from(expectedPersonIds).some((personId) => (
                    idsEqual(personId, soloStudentApplicable.soloStudentPersonId)
                ));
                if (!expectedOnSession) soloStudentApplicable = null;
            }
            let soloStudentForName = normalizeSoloStudentIdentity(soloStudentApplicable);
            if (!soloStudentForName && !rollingApplicability) {
                soloStudentForName = normalizeSoloStudentIdentity(soloStudentResolved);
            }
            if (classIsOneOnOne && expectedPersonIds.size === 1) {
                const onlyExpectedPersonId = normalizeId(Array.from(expectedPersonIds)[0]);
                const currentPersonId = normalizeId(soloStudentForName?.soloStudentPersonId);
                if (currentPersonId && !idsEqual(currentPersonId, onlyExpectedPersonId)) {
                    soloStudentForName = null;
                }
            }
            if (!soloStudentForName && classIsOneOnOne && expectedPersonIds.size >= 1) {
                soloStudentForName = mergeSoloStudentWithExpectedEnrollmentPerson(
                    null,
                    expectedPersonIds,
                    scheduleStudentToPersonMap
                );
            }
            if (!soloStudentForName && classIsOneOnOne) {
                soloStudentForName = resolveSoloStudentFromSessionRoster(session);
            }
            if (!soloStudentForName && classIsOneOnOne && isStudentEvent) {
                let soloStudentId = '';
                (Array.isArray(linkedStudentIds) ? linkedStudentIds : []).forEach((studentId) => {
                    if (soloStudentId) return;
                    const personId = scheduleStudentToPersonMap.get(normalizeId(studentId));
                    if (idsEqual(personId, normalizedPersonId)) {
                        soloStudentId = normalizeId(studentId);
                    }
                });
                if (!soloStudentId && studentClassIds.has(classId) && linkedStudentIds.length === 1) {
                    soloStudentId = normalizeId(linkedStudentIds[0]);
                }
                soloStudentForName = normalizeSoloStudentIdentity({
                    soloStudentId,
                    soloStudentPersonId: normalizedPersonId,
                    soloStudentName: ''
                });
            }
            if (!soloStudentForName && classIsOneOnOne) {
                const enrollmentStudents = (Array.isArray(classDef?.enrollment?.students)
                    ? classDef.enrollment.students
                    : [])
                    .map((entry) => normalizeSoloStudentIdentity({
                        soloStudentId: normalizeId(entry?.studentId || entry?.id || entry?._id),
                        soloStudentPersonId: normalizeId(entry?.personId),
                        soloStudentName: resolveEnrollmentStudentRowDisplayName(entry)
                    }))
                    .filter(Boolean);
                if (enrollmentStudents.length === 1) {
                    soloStudentForName = enrollmentStudents[0];
                }
            }
            if (classIsOneOnOne) {
                soloStudentForName = attachSoloStudentPersonIdFromMap(
                    soloStudentForName,
                    scheduleStudentToPersonMap
                );
                soloStudentForName = mergeSoloStudentWithExpectedEnrollmentPerson(
                    soloStudentForName,
                    expectedPersonIds,
                    scheduleStudentToPersonMap
                );
            }
            if (classIsOneOnOne && rollingApplicability) {
                const applicabilitySolo = resolveSoloStudentFromRollingApplicability({
                    session,
                    sessionId,
                    rollingApplicability,
                    scheduleStudentToPersonMap
                });
                if (applicabilitySolo) {
                    soloStudentForName = applicabilitySolo;
                } else if (expectedPersonIds.size > 1) {
                    const rosterSolo = resolveSoloStudentFromSessionRoster(session);
                    const rosterPersonId = normalizeId(rosterSolo?.soloStudentPersonId);
                    soloStudentForName = (rosterPersonId && expectedPersonIds.has(rosterPersonId))
                        ? rosterSolo
                        : null;
                }
            }
            if (soloStudentForName?.soloStudentPersonId) {
                // eslint-disable-next-line no-await-in-loop
                await ensureSchedulePersonNameInMap(
                    soloStudentForName.soloStudentPersonId,
                    schedulePersonNameById,
                    reqUser,
                    buildContext
                );
            }
            let resolvedSoloStudentName = soloStudentForName
                ? resolveReadableStudentLabel(
                    soloStudentForName.soloStudentName || resolveStudentNameFromSessionRoster(session, soloStudentForName) || '',
                    soloStudentForName.soloStudentId,
                    soloStudentForName.soloStudentPersonId,
                    schedulePersonNameById
                )
                : '';
            if (!resolvedSoloStudentName && soloStudentForName?.soloStudentId) {
                const studentRow = labelStudentsById.get(normalizeId(soloStudentForName.soloStudentId));
                if (studentRow) {
                    resolvedSoloStudentName = resolveReadableStudentLabel(
                        buildStudentDisplayName(
                            studentRow,
                            schedulePersonNameById,
                            soloStudentForName.soloStudentId,
                            new Map()
                        ),
                        soloStudentForName.soloStudentId,
                        soloStudentForName.soloStudentPersonId,
                        schedulePersonNameById
                    );
                }
            }
            if (isSyntheticScheduleEntityLabel(resolvedSoloStudentName)) {
                resolvedSoloStudentName = '';
            }
            if (!resolvedSoloStudentName && soloStudentForName?.soloStudentPersonId) {
                const personLabel = String(schedulePersonNameById.get(soloStudentForName.soloStudentPersonId) || '').trim();
                if (
                    personLabel
                    && !isSyntheticScheduleEntityLabel(personLabel)
                    && !isOpaqueDisplayLabel(personLabel, soloStudentForName.soloStudentPersonId)
                ) {
                    resolvedSoloStudentName = personLabel;
                }
            }

            classEvents.push({
                id: eventId,
                sessionId,
                sourceSessionId: '',
                targetType: 'session',
                conflictPermitted: false,
                personId: normalizedPersonId,
                date: sessionDate,
                start: normalizeTime(session?.startTime),
                end: normalizeTime(session?.endTime),
                classId,
                className: String(className || '').trim() || `Class ${classId}`,
                departmentCode: timesheetSessionStudentLabelService.resolveDepartmentCode(classDef, departmentCodeById),
                departmentName: String(classDef?.deliveryDepartmentName || '').trim(),
                classLifecycle,
                duration: scheduleHours.duration,
                scheduledDuration,
                timesheetHours: scheduleHours.timesheetHours,
                makeUpRequired: schedulePolicy.makeUpRequired,
                scheduleDisplayOnly: schedulePolicy.scheduleDisplayOnly,
                countsTowardHours: scheduleHours.countsTowardHours,
                blocksConflicts: schedulePolicy.blocksConflicts,
                status: normalizeSessionStatus(session),
                locked: session?.locked === true || String(session?.locked) === 'true',
                roles,
                roleLabel: roles.join(' / '),
                hasOverlap: false,
                eventType: 'class_session',
                detailsUrl,
                hasExpectedEnrollment,
                viewerExpectedOnSession,
                classMaxCapacity,
                isOneOnOneClass: classIsOneOnOne,
                soloStudentId: soloStudentForName?.soloStudentId || '',
                soloStudentPersonId: soloStudentForName?.soloStudentPersonId || '',
                soloStudentName: resolvedSoloStudentName,
                singleStudentName: resolvedSoloStudentName,
                merged: session?.merged && typeof session.merged === 'object' ? { ...session.merged } : null,
                mergedPartner: session?.mergedPartner && typeof session.mergedPartner === 'object' ? { ...session.mergedPartner } : null,
                sessionManagement: includeSessionManagement
                    ? (managementFlagsBySessionId.get(sessionId) || { ...DEFAULT_SCHEDULE_SESSION_MANAGEMENT })
                    : { ...DEFAULT_SCHEDULE_SESSION_MANAGEMENT },
                mainTeacherId: deliveredBy || '',
                mainTeacherName: String(session?.delivery?.deliveredByName || '').trim()
                    || (deliveredBy ? String(schedulePersonNameById.get(deliveredBy) || '').trim() : ''),
                hasCoTeachers: sessionCoTeachers.length > 0,
                coTeacherCount: sessionCoTeachers.length,
                coTeachers: sessionCoTeachers.map((row) => ({
                    personId: String(row?.personId || ''),
                    name: String(row?.name || ''),
                    roleLabel: String(row?.roleLabel || ''),
                    canEdit: row?.canEdit === true,
                    paid: row?.paid !== false,
                    paidHours: row?.paid === false ? 0 : (row?.paidHours ?? null)
                })),
                viewerIsSessionCoTeacher: Boolean(coTeacherEntry),
                viewerCoTeacherPaid: coTeacherEntry ? coTeacherEntry.paid !== false : null
            });
        }
        return { classId, sessions: normalizedSessions, events: classEvents };
    });
    classScanResults.forEach((result) => {
        if (!result?.classId) return;
        classSessionsById.set(result.classId, Array.isArray(result.sessions) ? result.sessions : []);
        (Array.isArray(result.events) ? result.events : []).forEach((event) => events.push(event));
    });
    buildTimer.mark('classSessionScan');

    if (sessionManagementOnly) {
        sortEventsChronologically(events);
        buildTimer.finish({
            personId: normalizedPersonId,
            startDate,
            endDate,
            candidateClassCount: candidateClassIds.size,
            classIdsToScan: classIdsToScan.length,
            eventCount: events.length,
            skipEnrichment: true,
            includeSessionManagement: true,
            sessionManagementOnly: true,
            sessionManagementFastPath: true,
            ...(buildContext.scheduleFetchMetrics && typeof buildContext.scheduleFetchMetrics === 'object'
                ? buildContext.scheduleFetchMetrics
                : {})
        });
        return { events, personName, personOrgRoles, allStudents, allTeachers, person, activeClasses: [] };
    }

    if (targetedSessionRefresh) {
        sortEventsChronologically(events);
        buildTimer.finish({
            personId: normalizedPersonId,
            startDate,
            endDate,
            candidateClassCount: candidateClassIds.size,
            classIdsToScan: classIdsToScan.length,
            eventCount: events.length,
            skipEnrichment,
            includeSessionManagement,
            targetedSessionRefresh: true,
            ...(buildContext.scheduleFetchMetrics && typeof buildContext.scheduleFetchMetrics === 'object'
                ? buildContext.scheduleFetchMetrics
                : {})
        });
        return { events, personName, personOrgRoles, allStudents, allTeachers, person, activeClasses: [] };
    }

    await appendReportEventsForPerson({
        events,
        assignments: (Array.isArray(allAssignments) ? allAssignments : []).filter((row) => {
            if (!activeOrgId) return true;
            return idsEqual(row?.orgId, activeOrgId);
        }),
        templateMap: templateTitleMap,
        personId: normalizedPersonId,
        personOrgRoles,
        startDate,
        endDate,
        classMap,
        classSessionsById,
        studentClassIds,
        linkedStudentIds,
        reqUser,
        isStudentActiveOnDate,
        teacherPersonMap
    });

    const approvedLeaveEvents = await leaveRequestService.getApprovedLeaveEventsForPerson({
        leaveCache: buildContext.leaveCache,
        orgId: activeOrgId,
        personId: normalizedPersonId,
        startDate,
        endDate,
        reqUser
    });
    events.push(...approvedLeaveEvents);

    const activityEvents = await activityService.getScheduleEventsForPerson({
        versionOnly,
        orgId: activeOrgId,
        personId: normalizedPersonId,
        startDate,
        endDate,
        reqUser,
        accessContext,
        subjectPersonScope,
        includeDraftEntries: includeDraftActivityEntries === true
    });
    if (buildContext.scheduleFetchMetrics) {
        buildContext.scheduleFetchMetrics.activityCount = Array.isArray(activityEvents) ? activityEvents.length : 0;
        buildContext.scheduleFetchMetrics.classesFetchedCount = buildContext.classRowById.size;
    }
    events.push(...activityEvents);

    if (!skipEnrichment) {
        buildTimer.mark('preCaseEnrichment');
        events.splice(0, events.length, ...await attachCaseSummariesToSessionEvents(events, reqUser));
        buildTimer.mark('caseEnrichment');
    }
    sortEventsChronologically(events);
    if (!skipEnrichment) {
        markOverlappingEvents(events);
        buildTimer.mark('overlapMarking');
    }

    if (versionOnly) return { events, personName };
    const classIdsWithSessionsInRange = collectClassIdsWithSessionsInEvents(events);
    const activeClasses = buildActiveClassesForSchedulePerson(classMap, classIdsWithSessionsInRange, departmentCodeById);

    buildTimer.finish({
        personId: normalizedPersonId,
        startDate,
        endDate,
        candidateClassCount: candidateClassIds.size,
        classIdsToScan: classIdsToScan.length,
        eventCount: events.length,
        skipEnrichment,
        includeSessionManagement,
        ...(buildContext.scheduleFetchMetrics && typeof buildContext.scheduleFetchMetrics === 'object'
            ? buildContext.scheduleFetchMetrics
            : {})
    });

    return { events, personName, personOrgRoles, allStudents, allTeachers, person, activeClasses };
}

async function buildPersonScheduleEventsForSessions({
    personId,
    startDate,
    endDate,
    role = '',
    sessionRefs = [],
    reqUser,
    accessContext = {},
    includeSessionManagement = false,
    skipEnrichment = true
} = {}) {
    const activeOrgId = getActiveScheduleOrgId(reqUser);
    const statusMap = await sessionStatusPolicyService.getStatusMap(activeOrgId || '', { includeInactive: true });
    const refs = normalizeScheduleTargetSessionRefs(sessionRefs);
    const personResult = await buildEventsForPersonAndRange({
        personId,
        startDate,
        endDate,
        reqUser,
        activeOrgId,
        statusMap,
        accessContext,
        skipEnrichment,
        includeSessionManagement,
        targetSessionRefs: refs
    });
    if (!refs.length) {
        return {
            events: [],
            fingerprint: ''
        };
    }
    const events = filterScheduleEventsForRole(personResult?.events || [], role);
    return {
        events,
        fingerprint: ''
    };
}

async function getScheduleHolidayDatesInRange(req, res) {
    return holidayController.listHolidaysInRange(req, res);
}

async function showMySchedulePage(req, res) {
    try {
        const isAdminViewer = await isScheduleAdminViewer(req.user);
        const queryPersonId = normalizeId(req.query.personId);
        const queryPersonName = String(req.query.personName || '').trim();

        let selfPersonId = '';
        let selfPersonName = '';

        if (!isAdminViewer) {
            selfPersonId = normalizeId(req.user?.personId);
            if (!selfPersonId) {
                throw new Error('Your account is not linked to a person profile. Contact an administrator.');
            }
            const person = await getPersonById(selfPersonId, req.user);
            selfPersonName = buildPersonDisplayName(person, selfPersonId);
        }

        let prefillPersonId = '';
        let prefillPersonName = '';
        if (isAdminViewer && queryPersonId) {
            const selectedPerson = await getPersonById(queryPersonId, req.user);
            prefillPersonId = queryPersonId;
            prefillPersonName = queryPersonName || buildPersonDisplayName(selectedPerson, queryPersonId);
        } else if (!isAdminViewer) {
            prefillPersonId = selfPersonId;
            prefillPersonName = selfPersonName;
        }

        res.render('school/schedule/mySchedule', {
            title: 'Schedule Overview',
            includeModal: true,
            user: req.user,
            isAdminViewer,
            selfPersonId,
            selfPersonName,
            prefillPersonId,
            prefillPersonName
        });
    } catch (error) {
        res.status(500).render('error', { title: 'Error', error, message: error.message, user: req.user });
    }
}

async function getMyScheduleData(req, res) {
    try {
        const isAdminViewer = await isScheduleAdminViewer(req.user);
        const requestedPersonId = normalizeId(req.query.personId);
        const selfPersonId = getUserPersonId(req.user);
        const targetPersonId = isAdminViewer ? requestedPersonId : selfPersonId;

        if (!targetPersonId) {
            if (isAdminViewer) throw new Error('Select a person to view schedule.');
            throw new Error('Your user account is not linked to a person profile.');
        }
        if (!isAdminViewer && requestedPersonId && !idsEqual(requestedPersonId, selfPersonId)) {
            throw new Error('You can only view your own schedule.');
        }

        const period = normalizePeriod(req.query.period);
        const anchorDate = parseDateOrToday(req.query.anchorDate);
        const ranges = buildPeriodRanges(anchorDate);
        const selectedRange = ranges[period];
        const wantsCaseFilter = wantsSessionsWithCasesOnly(req.query);

        const activeOrgId = normalizeId(req.user?.activeOrgId);
        const statusMeta = await sessionStatusPolicyService.getClientStatusMeta(activeOrgId || '', { includeInactive: true });
        const statusMap = sessionStatusPolicyService.getStatusMetaMap(statusMeta);
        const result = await buildEventsForPersonAndRange({
            personId: targetPersonId,
            startDate: selectedRange.start,
            endDate: selectedRange.end,
            reqUser: req.user,
            activeOrgId,
            statusMap,
            accessContext: buildScheduleAccessContext(req),
            skipEnrichment: !wantsCaseFilter,
            includeSessionManagement: false,
            orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || ''
        });

        const builtEvents = result.events || [];
        const totalsByPeriod = {};
        PERIOD_KEYS.forEach((key) => {
            const periodEvents = key === period
                ? filterEventsWithCasesIfRequested(filterEventsByRange(builtEvents, ranges[key]), req.query)
                : [];
            totalsByPeriod[key] = {
                period: key,
                periodLabel: PERIOD_LABELS[key] || key,
                rangeLabel: ranges[key].label,
                ...summarizeEvents(periodEvents, statusMeta)
            };
        });

        const selectedEvents = filterEventsWithCasesIfRequested(filterEventsByRange(builtEvents, selectedRange), req.query).map((event) => ({
            ...event,
            detailsUrl: String(event?.detailsUrl || '').trim() || (
                event.sessionId
                    ? `/school/classes/${encodeURIComponent(event.classId)}/sessions/${encodeURIComponent(event.sessionId)}`
                    : ''
            )
        }));
        const selectedSummary = summarizeEvents(selectedEvents, statusMeta);


        res.json({
            status: 'success',
            person: {
                id: targetPersonId,
                name: result.personName || targetPersonId,
                orgRoles: result.personOrgRoles || []
            },
            period,
            periodLabel: PERIOD_LABELS[period] || period,
            anchorDate: toIsoDate(anchorDate),
            statusMeta,
            selectedRange,
            ranges,
            totalsByPeriod,
            selectedSummary,
            events: selectedEvents
        });
    } catch (error) {
        res.status(400).json({ status: 'error', message: error.message });
    }
}

async function resolveScheduleViewerAccessContext(req) {
    const scheduleCapabilities = await scheduleAccessService.buildScheduleCapabilities(req.user, {
        accessScope: req.accessScope || '',
        ipAddress: req.ip || ''
    });
    const viewerScheduleAccess = scheduleAccessService.toViewerScheduleAccess(scheduleCapabilities);
    return { scheduleCapabilities, viewerScheduleAccess };
}

async function requireMasterScheduleCreateClassFromTemplate(req, res, next) {
    try {
        const { viewerScheduleAccess } = await resolveScheduleViewerAccessContext(req);
        const allowed = await resolveScheduleClassCreateFromTemplateForViewer(req, viewerScheduleAccess);
        if (!allowed) {
            return res.status(403).json({
                status: 'access_required',
                message: 'You do not have permission to create classes from the Master Schedule.'
            });
        }
        return next();
    } catch (error) {
        return res.status(500).json({ status: 'error', message: error.message || 'Access check failed.' });
    }
}

async function resolveScheduleClassCreateFromTemplateForViewer(req, viewerScheduleAccess = {}) {
    if (await canCreateOrgScopedItem(req.user, { scopeLabel: 'classes' })) {
        return true;
    }
    if (viewerScheduleAccess.canSelectAnyPerson !== true) {
        return false;
    }
    const activeOrgId = String(req.user?.activeOrgId || '').trim();
    if (!activeOrgId || activeOrgId.toUpperCase() === 'SYSTEM') {
        return false;
    }
    try {
        const access = await accessService.evaluateAccess({
            user: req.user,
            sectionId: SECTIONS.SCHOOL_CLASSES,
            operationId: OPERATIONS.CREATE,
            ipAddress: req.ip || ''
        });
        return access?.allowed === true;
    } catch (_) {
        return false;
    }
}

async function showSchedulePage(req, res) {
    try {
        const { personId, personName, date } = req.query;
        const { scheduleCapabilities, viewerScheduleAccess } = await resolveScheduleViewerAccessContext(req);
        const safePersonId = viewerScheduleAccess.canSelectAnyPerson ? (personId || '') : (viewerScheduleAccess.lockedPersonId || '');
        const safePersonName = viewerScheduleAccess.canSelectAnyPerson ? (personName || '') : (viewerScheduleAccess.lockedPersonName || '');
        const activeOrgId = String(req.user?.activeOrgId || '').trim();
        const attendanceMarkAppearanceResolved = activeOrgId
            ? await attendanceMarkAppearancePolicyModel.getPolicyForOrg(activeOrgId)
            : { marks: [] };
        const userId = String(req.user?.id || '').trim();
        const initialScheduleViewerPrefs = userId
            ? await scheduleViewerPreferencesService.getPreferences(userId, {
                reqUser: req.user,
                access: viewerScheduleAccess
            })
            : scheduleViewerPreferencesService.emptyPreferences();

        const canCreateClasses = await resolveScheduleClassCreateFromTemplateForViewer(req, viewerScheduleAccess);
        const masterScheduleViewerClientConfig = buildMasterScheduleViewerClientConfig({
            scheduleCapabilities,
            viewerScheduleAccess,
            initialScheduleViewerPrefs,
            canCreateClassFromTemplate: canCreateClasses
        });

        const scheduleView = viewerScheduleAccess.canSelectAnyPerson
            ? 'school/schedule/personScheduleAdmin'
            : 'school/schedule/personScheduleSelf';
        const adminViewer = viewerScheduleAccess.canSelectAnyPerson;
        masterScheduleViewerClientConfig.orgTimeZone = req.orgTimeZone || req.user?.activeOrgTimeZone || '';
        res.render(scheduleView, {
            htmlClass: 'schedule-master-schedule-page ' + (adminViewer ? 'schedule-master-admin-viewer' : 'schedule-master-self-viewer app-page-width-full'),
            postModalCss: ['/styles/schedule-viewer.css', '/styles/session-calendar.css',
                ...(adminViewer ? ['/styles/schedule-viewer-admin.css'] : [])],
            includeGenericPicker: adminViewer,
            title: 'Master Schedule Viewer',
            includeModal: true,
            includePrintManager: true,
            user: req.user,
            prefillId: safePersonId,
            prefillName: safePersonName,
            prefillDate: date || '',
            viewerScheduleAccess,
            scheduleCapabilities,
            attendanceMarkAppearanceResolved,
            initialScheduleViewerPrefs,
            masterScheduleViewerClientConfig,
            includeClassCreateFromTemplateModal: canCreateClasses
        });
    } catch (error) {
        res.status(500).render('error', { title: 'Error', error, message: error.message, user: req.user });
    }
}

async function getScheduleViewerPreferences(req, res) {
    try {
        const userId = String(req.user?.id || '').trim();
        if (!userId) {
            return res.status(401).json({ status: 'error', message: 'Authentication required.' });
        }
        const { viewerScheduleAccess } = await resolveScheduleViewerAccessContext(req);
        const preferences = await scheduleViewerPreferencesService.getPreferences(userId, {
            reqUser: req.user,
            access: viewerScheduleAccess
        });
        return res.json({ status: 'success', preferences });
    } catch (error) {
        return res.status(500).json({
            status: 'error',
            message: error.message || 'Failed to load schedule viewer preferences.'
        });
    }
}

async function assertMasterScheduleAdminViewer(req) {
    const { viewerScheduleAccess } = await resolveScheduleViewerAccessContext(req);
    if (!viewerScheduleAccess.canSelectAnyPerson) {
        throw new Error('Master schedule admin access is required.');
    }
    return viewerScheduleAccess;
}

async function getPersonScheduleNote(req, res) {
    try {
        await assertMasterScheduleAdminViewer(req);
        const personId = schedulePersonNoteService.normalizePersonId(req.query?.personId);
        if (!personId) {
            return res.status(400).json({ status: 'error', message: 'Person is required.' });
        }
        const activeOrgId = getActiveScheduleOrgId(req.user);
        const note = await schedulePersonNoteModel.getNoteForPerson(activeOrgId, personId);
        return res.json({ status: 'success', note });
    } catch (error) {
        const status = String(error.message || '').includes('admin access') ? 403 : 500;
        return res.status(status).json({
            status: 'error',
            message: error.message || 'Failed to load schedule note.'
        });
    }
}

async function savePersonScheduleNote(req, res) {
    try {
        await assertMasterScheduleAdminViewer(req);
        const payload = (req.body && typeof req.body === 'object') ? req.body : {};
        const personId = schedulePersonNoteService.normalizePersonId(payload.personId);
        if (!personId) {
            return res.status(400).json({ status: 'error', message: 'Person is required.' });
        }
        const activeOrgId = getActiveScheduleOrgId(req.user);
        const auditUserId = String(req.user?.id || '').trim() || 'system';
        const note = await schedulePersonNoteModel.saveNoteForPerson(
            activeOrgId,
            personId,
            payload.note,
            auditUserId
        );
        return res.json({
            status: 'success',
            message: 'Schedule note saved.',
            note
        });
    } catch (error) {
        const message = error.message || 'Failed to save schedule note.';
        const status = String(message).includes('admin access') ? 403
            : (String(message).includes('cannot exceed') ? 400 : 500);
        return res.status(status).json({ status: 'error', message });
    }
}

async function saveScheduleViewerPreferences(req, res) {
    try {
        const userId = String(req.user?.id || '').trim();
        if (!userId) {
            return res.status(401).json({ status: 'error', message: 'Authentication required.' });
        }
        const payload = (req.body && typeof req.body === 'object') ? req.body : {};
        const { viewerScheduleAccess } = await resolveScheduleViewerAccessContext(req);
        const preferences = await scheduleViewerPreferencesService.savePreferences(
            userId,
            payload,
            req.user || userId,
            {
                reqUser: req.user,
                access: viewerScheduleAccess
            }
        );
        return res.json({
            status: 'success',
            message: 'Workspace saved.',
            preferences
        });
    } catch (error) {
        return res.status(500).json({
            status: 'error',
            message: error.message || 'Failed to save schedule viewer preferences.'
        });
    }
}

/**
 * Full person schedule for a date range.
 * Query `includeSessionManagement=1` is deprecated for Master Schedule (use GET person-schedule-session-management).
 * Still supported when the caller has session-edit capabilities for legacy single-request clients.
 */
async function getPersonSchedule(req, res) {
    try {
        if (typeof res.set === 'function') {
            res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.set('Pragma', 'no-cache');
            res.set('Expires', '0');
        }
        const requestStartedAt = performance.now();
        const {
            effectivePersonId,
            effectiveRole,
            startDate,
            endDate,
            viewerScheduleAccess,
            activeOrgId
        } = await resolvePersonScheduleRequest(req);

        const minimalEnrichment = String(req.query?.enrichment || '').trim().toLowerCase() === 'minimal';
        const scheduleCapabilities = await resolveScheduleCapabilitiesForRequest(req, {
            accessScope: req?.accessScope || '',
            ipAddress: req?.ip || ''
        });
        const sessionMgmtRequested = String(req.query?.includeSessionManagement || '').trim() === '1';
        const includeSessionManagement = sessionMgmtRequested && (
            scheduleCapabilities.canDragCreateSessions === true
            || scheduleCapabilities.canDeleteClassSessions === true
            || scheduleCapabilities.canAssignSessionReports === true
        );
        const routeAccessContext = buildScheduleAccessContext(req);
        const statusMeta = await getScheduleClientStatusMetaForRequest(req, activeOrgId || '', { includeInactive: true });
        const statusMap = sessionStatusPolicyService.getStatusMetaMap(statusMeta);
        const personResult = await buildEventsForPersonAndRange({
            personId: effectivePersonId,
            startDate,
            endDate,
            reqUser: req.user,
            activeOrgId,
            statusMap,
            accessContext: routeAccessContext,
            skipEnrichment: minimalEnrichment,
            includeSessionManagement,
            includeDraftActivityEntries: scheduleCapabilities.canManageActivityAssignees === true,
            orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || ''
        });

        const availableRoles = viewerScheduleAccess.canSelectAnyPerson
            ? await buildScheduleRoleOptionsForPerson({
                personId: effectivePersonId,
                activeOrgId,
                reqUser: req.user,
                students: personResult?.allStudents,
                teachers: personResult?.allTeachers,
                persons: personResult?.person ? [personResult.person] : [],
                accessContext: routeAccessContext
            })
            : (Array.isArray(viewerScheduleAccess.availableRoles) ? viewerScheduleAccess.availableRoles : []);

        const roleFilteredEvents = filterScheduleEventsForRole(personResult?.events, effectiveRole);
        const filteredEvents = filterEventsWithCasesIfRequested(
            roleFilteredEvents,
            req.query
        );

        const fingerprint = buildScheduleEventsFingerprint(filteredEvents);
        const events = filteredEvents.map((event) => {
            const isLeaveEvent = isApprovedLeaveScheduleEvent(event);
            const mapped = {
                ...event,
                role: isLeaveEvent ? 'Leave' : (event?.roles?.[0] || event?.role || 'Participant'),
                hourCategoryLabels: getScheduleEventHourCategoryLabels(event),
                detailsUrl: String(event?.detailsUrl || '').trim() || (
                    event.sessionId
                        ? `/school/classes/${encodeURIComponent(event.classId)}/sessions/${encodeURIComponent(event.sessionId)}`
                        : ''
                )
            };
            return mapped;
        });

        const activeClasses = Array.isArray(personResult?.activeClasses) ? personResult.activeClasses : [];

        if (scheduleBuildTimingService.isSchedulePersonBuildTimingEnabled()) {
            console.info('[schedule-person-schedule-api]', {
                personId: effectivePersonId,
                startDate,
                endDate,
                eventCount: events.length,
                minimalEnrichment,
                includeSessionManagement,
                dataBackend: resolveScheduleDataBackendLabel(),
                durationMs: Math.round((performance.now() - requestStartedAt) * 100) / 100
            });
        }

        res.json({
            status: 'success',
            events,
            statusMeta,
            viewerScheduleAccess,
            availableRoles,
            selectedRole: effectiveRole,
            fingerprint,
            activeClasses,
            enrichment: minimalEnrichment ? 'minimal' : 'full'
        });
    } catch (error) {
        res.status(400).json({ status: 'error', message: error.message });
    }
}

async function getPersonScheduleSessionManagement(req, res) {
    try {
        if (typeof res.set === 'function') {
            res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.set('Pragma', 'no-cache');
            res.set('Expires', '0');
        }
        const requestStartedAt = performance.now();
        const {
            effectivePersonId,
            effectiveRole,
            startDate,
            endDate,
            activeOrgId
        } = await resolvePersonScheduleRequest(req);

        const scheduleCapabilities = await resolveScheduleCapabilitiesForRequest(req, {
            accessScope: req?.accessScope || '',
            ipAddress: req?.ip || ''
        });
        const canLoadSessionManagement = (
            scheduleCapabilities.canDragCreateSessions === true
            || scheduleCapabilities.canDeleteClassSessions === true
            || scheduleCapabilities.canAssignSessionReports === true
        );
        if (!canLoadSessionManagement) {
            return res.status(403).json({
                status: 'error',
                message: 'You do not have permission to load session edit rules.'
            });
        }

        const routeAccessContext = buildScheduleAccessContext(req);
        const statusMeta = await getScheduleClientStatusMetaForRequest(req, activeOrgId || '', { includeInactive: true });
        const statusMap = sessionStatusPolicyService.getStatusMetaMap(statusMeta);
        const personResult = await buildEventsForPersonAndRange({
            personId: effectivePersonId,
            startDate,
            endDate,
            reqUser: req.user,
            activeOrgId,
            statusMap,
            accessContext: routeAccessContext,
            skipEnrichment: true,
            includeSessionManagement: true,
            sessionManagementOnly: true,
            orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || ''
        });

        const roleFilteredEvents = filterScheduleEventsForRole(personResult?.events || [], effectiveRole);
        const flags = [];
        roleFilteredEvents.forEach((event) => {
            if (!event?.classId || !event?.sessionId) return;
            if (String(event?.eventType || '').trim() && event.eventType !== 'class_session') return;
            flags.push({
                classId: event.classId,
                sessionId: event.sessionId,
                date: event.date || '',
                sessionManagement: event.sessionManagement || { ...DEFAULT_SCHEDULE_SESSION_MANAGEMENT }
            });
        });

        if (scheduleBuildTimingService.isSchedulePersonBuildTimingEnabled()) {
            console.info('[schedule-person-session-management-api]', {
                personId: effectivePersonId,
                startDate,
                endDate,
                flagCount: flags.length,
                dataBackend: resolveScheduleDataBackendLabel(),
                durationMs: Math.round((performance.now() - requestStartedAt) * 100) / 100
            });
        }

        return res.json({
            status: 'success',
            flags,
            selectedRole: effectiveRole
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function getPersonScheduleVersion(req, res) {
    try {
        if (typeof res.set === 'function') {
            res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.set('Pragma', 'no-cache');
            res.set('Expires', '0');
        }
        const {
            effectivePersonId,
            effectiveRole,
            startDate,
            endDate,
            activeOrgId
        } = await resolvePersonScheduleRequest(req);

        const statusMap = await sessionStatusPolicyService.getStatusMap(activeOrgId || '', { includeInactive: true });
        const personResult = await buildEventsForPersonAndRange({
            personId: effectivePersonId,
            startDate,
            endDate,
            reqUser: req.user,
            activeOrgId,
            statusMap,
            accessContext: buildScheduleAccessContext(req),
            skipEnrichment: true,
            versionOnly: true,
            includeSessionManagement: false,
            orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || ''
        });

        const events = filterEventsWithCasesIfRequested(
            filterScheduleEventsForRole(personResult?.events, effectiveRole),
            req.query
        );
        const fingerprint = buildScheduleEventsFingerprint(events);

        res.json({ status: 'success', fingerprint, eventCount: events.length });
    } catch (error) {
        res.status(400).json({ status: 'error', message: error.message });
    }
}

async function pickerSchoolSchedulePersons(req, res) {
    try {
        const { viewerScheduleAccess } = await resolveScheduleViewerAccessContext(req);
        if (!viewerScheduleAccess.canSelectAnyPerson) {
            return res.status(403).json({ status: 'error', message: 'Person selection is unavailable.' });
        }
        const recent = req.query.view === 'recent';
        const chips = recent || req.query.view === 'chips';
        const activeOrgId = getActiveScheduleOrgId(req.user);
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const q = String(req.query.q || req.query.search || '').trim().toLowerCase();
        const roleFilter = normalizeScheduleRole(req.query.role);
        const page = Math.max(1, Number(req.query.page || 1) || 1);
        const pageSize = Math.max(1, Math.min(100, Number(req.query.pageSize || req.query.limit || 25) || 25));
        const recentIds = recent ? [...new Set([].concat(req.query.personId || []).map(normalizeId).filter(Boolean))].slice(0, 10) : [];
        if (chips) {
            res.set('Cache-Control', 'private, no-store');
            if (recent ? !recentIds.length : (q.match(/\p{L}/gu) || []).length < 3) {
                return res.json({ status: 'success', items: [], total: 0, page, pageSize });
            }
        }
        const rows = await buildSchoolSchedulePersonPickerRows({ activeOrgId, reqUser: req.user, accessContext, includeAccounts: chips || roleFilter === 'user' });
        const filtered = rows
            .filter(row => !recent || recentIds.includes(row.personId))
            .filter((row) => roleFilter === 'user' ? row.hasAccount : !roleFilter || row.roles.includes(roleFilter))
            .filter(row => !q || (chips ? row.displayName.toLowerCase() : row.searchText).includes(q));
        if (recent) filtered.sort((a, b) => recentIds.indexOf(a.personId) - recentIds.indexOf(b.personId));
        const start = (page - 1) * pageSize;
        const items = filtered.slice(start, start + pageSize).map(({ searchText, hasAccount, ...row }) =>
            chips ? { personId: row.personId, displayName: row.displayName, availableRoles: row.availableRoles, hasAccount } : row);
        if (chips) {
            return res.json({ status: 'success', items, total: filtered.length, page, pageSize });
        }
        const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
        const pagination = {
            page,
            currentPage: page,
            limit: pageSize,
            pageSize,
            totalItems: filtered.length,
            totalPages
        };
        res.json({
            status: 'success',
            items,
            data: items,
            results: items,
            total: filtered.length,
            page,
            pageSize,
            totalPages,
            pagination
        });
    } catch (error) {
        res.status(400).json({ status: 'error', message: error.message });
    }
}

async function listActiveTeacherSchedulePersons(req, res) {
    try {
        const { viewerScheduleAccess } = await resolveScheduleViewerAccessContext(req);
        if (!viewerScheduleAccess.canSelectAnyPerson) {
            return res.status(403).json({ status: 'error', message: 'Teacher selection is unavailable.' });
        }
        const activeOrgId = getActiveScheduleOrgId(req.user);
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const [teachers, persons] = await Promise.all([
            schoolDataService.fetchAllData('teachers', {}, req.user, accessContext),
            listSchoolPersonRecords(req.user, { query: { limit: 1000 } }),
        ]);

        const personMap = new Map((Array.isArray(persons) ? persons : [])
            .map((person) => [normalizeId(person?.id || person?._id), person]));
        const seenPersonIds = new Set();
        const items = [];

        (Array.isArray(teachers) ? teachers : []).forEach((teacher) => {
            if (!rowBelongsToActiveOrg(teacher, activeOrgId) || !isActiveSchoolIdentityRow(teacher)) return;
            const personId = normalizeId(teacher?.personId);
            if (!personId || seenPersonIds.has(personId)) return;
            seenPersonIds.add(personId);

            const person = personMap.get(personId) || { id: personId };
            const displayName = buildPersonDisplayName(person, personId);
            const availableRoles = [{ key: 'teacher', label: 'Teacher', source: 'school-record' }];
            items.push({
                id: personId,
                personId,
                teacherId: normalizeId(teacher?.id),
                firstName: person?.name?.first || teacher?.firstName || '',
                middleName: person?.name?.middle || '',
                lastName: person?.name?.last || teacher?.lastName || '',
                displayName,
                name: displayName,
                availableRoles,
                roles: ['teacher'],
                roleLabels: ['Teacher'],
                selectedRole: 'teacher'
            });
        });

        items.sort((a, b) => String(a.displayName || a.id).localeCompare(String(b.displayName || b.id)));
        const pagination = {
            page: 1,
            currentPage: 1,
            limit: items.length,
            pageSize: items.length,
            totalItems: items.length,
            totalPages: 1
        };

        res.json({
            status: 'success',
            items,
            data: items,
            results: items,
            total: items.length,
            pagination
        });
    } catch (error) {
        res.status(400).json({ status: 'error', message: error.message });
    }
}

async function showGlobalSchedulePage(req, res) {
    res.render('school/schedule/globalSchedule', {
        title: 'Global Schedule Comparison',
        includeModal: true,
        user: req.user,
        tableName: 'Global_Schedule_Comparison'
    });
}

async function getGlobalSchedule(req, res) {
    try {
        const { personIds, personRoles, startDate, endDate } = req.query;
        if (!personIds || !startDate || !endDate) throw new Error('Person IDs, Start Date, and End Date are required.');
        const activeOrgId = normalizeId(req.user?.activeOrgId);
        const statusMeta = await sessionStatusPolicyService.getClientStatusMeta(activeOrgId || '', { includeInactive: true });
        const statusMap = sessionStatusPolicyService.getStatusMetaMap(statusMeta);

        const pIdArray = String(personIds || '').split(',').map((id) => id.trim()).filter(Boolean);
        const roleArray = String(personRoles || '').split(',').map((role) => role.trim());
        const selections = pIdArray.map((personId, index) => ({
            personId,
            role: normalizeScheduleRole(roleArray[index] || '')
        }));

        let events = [];
        const personSummaries = [];

        const comparisonAccess = buildScheduleAccessContext(req);
        await schedulePersonIndexCacheService.ensureScheduleIndexCache(comparisonAccess);
        const leaveCache = new Map();
        for (let selectionIndex = 0; selectionIndex < selections.length; selectionIndex += 1) {
            const { personId, role } = selections[selectionIndex];
            // eslint-disable-next-line no-await-in-loop
            const result = await buildEventsForPersonAndRange({
                personId,
                startDate: String(startDate || '').trim(),
                endDate: String(endDate || '').trim(),
                reqUser: req.user,
                activeOrgId,
                statusMap,
                accessContext: {
                    ...comparisonAccess,
                    scheduleBuildContext: { ...createScheduleBuildContext(), leaveCache }
                },
                skipEnrichment: true,
                includeSessionManagement: false,
                orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || ''
            });
            const personName = String(result?.personName || personId).trim() || personId;
            let personEvents = Array.isArray(result?.events) ? result.events : [];
            if (role) {
                personEvents = filterScheduleEventsForRole(personEvents, role);
            }
            personEvents = filterEventsWithCasesIfRequested(personEvents, req.query);
            personEvents = personEvents.map((event) => ({
                ...event,
                personId: normalizeId(event?.personId || personId),
                personName,
                selectionIndex,
                selectionRole: role,
                role: event?.roles?.[0] || event?.role || 'Participant'
            }));

            personSummaries.push({
                personId: normalizeId(personId),
                personName,
                role,
                ...summarizeTimesheetHoursForEvents(personEvents, statusMap)
            });
            events.push(...personEvents);
        }

        events.sort((a, b) => {
            const dateA = new Date(`${a.date}T${a.start || '00:00'}`);
            const dateB = new Date(`${b.date}T${b.start || '00:00'}`);
            return dateA - dateB;
        });

        // Overlap detection only flags blocking events owned by the same person.
        markOverlappingEvents(events, { samePersonOnly: true });

        for (let i = 0; i < personSummaries.length; i += 1) {
            const selectionEvents = events.filter((event) => event.selectionIndex === i);
            const refreshed = summarizeTimesheetHoursForEvents(selectionEvents, statusMap);
            personSummaries[i].totalTimesheetHours = refreshed.totalTimesheetHours;
            personSummaries[i].eventCount = refreshed.eventCount;
            personSummaries[i].overlapCount = refreshed.overlapCount;
        }

        res.json({ status: 'success', events, statusMeta, personSummaries });
    } catch (error) {
        res.status(400).json({ status: 'error', message: error.message });
    }
}

function isUserInstructorOnClass(classData, personId) {
    const pid = normalizeId(personId);
    if (!pid) return false;
    const rows = Array.isArray(classData?.instructors) ? classData.instructors : [];
    return rows.some((row) => (
        idsEqual(row?.personId, pid)
        && String(row?.status || 'active').trim().toLowerCase() !== 'inactive'
    ));
}

function isActiveClassForSchedulePicker(classRow = {}) {
    const status = String(classRow?.status || '').trim().toLowerCase();
    return status === 'active';
}

function formatScheduleClassAllowedProgramLabel(programId, programTerms = []) {
    const pid = toPublicId(programId);
    if (!pid) return '';
    const matches = (Array.isArray(programTerms) ? programTerms : [])
        .filter((row) => idsEqual(row?.programId, pid));
    if (!matches.length) return '';
    const name = String(matches[0]?.programName || '').trim();
    if (!name) return '';
    const termNames = [...new Set(matches
        .map((row) => String(row?.termName || '').trim())
        .filter(Boolean))];
    if (!termNames.length) return `${name} — Any term`;
    if (termNames.length === 1) return `${name} — ${termNames[0]}`;
    return name;
}

function buildScheduleClassPickerItem(classRow = {}, departmentCodeById = new Map()) {
    const programTerms = Array.isArray(classRow?.allowedProgramTerms) ? classRow.allowedProgramTerms : [];
    const programTerm = programTerms[0] || null;
    const allowedProgramIds = [];
    const allowedProgramLabels = [];
    programTerms.forEach((row) => {
        const programId = toPublicId(row?.programId);
        if (programId && !allowedProgramIds.some((id) => idsEqual(id, programId))) {
            allowedProgramIds.push(programId);
            const label = formatScheduleClassAllowedProgramLabel(programId, programTerms);
            if (label) allowedProgramLabels.push(label);
        }
    });
    const allowedProgramTermsForPicker = programTerms.map((row) => ({
        programId: toPublicId(row?.programId),
        termId: toPublicId(row?.termId)
    })).filter((row) => row.programId);
    const subject = Array.isArray(classRow?.curriculum?.subjects) ? classRow.curriculum.subjects[0] : null;
    const termLabel = [programTerm?.termCode, programTerm?.termName].filter(Boolean).join(' - ');
    const lifecycle = buildClassLifecycleSnapshot(classRow);
    return {
        id: normalizeId(classRow?.id),
        title: String(classRow?.title || classRow?.name || '').trim() || normalizeId(classRow?.id),
        code: String(classRow?.code || subject?.code || '').trim(),
        status: String(classRow?.status || '').trim(),
        programName: String(programTerm?.programName || '').trim(),
        allowedProgramIds,
        allowedProgramLabels,
        allowedProgramTerms: allowedProgramTermsForPicker,
        termLabel: String(termLabel || '').trim(),
        departmentCode: timesheetSessionStudentLabelService.resolveDepartmentCode(classRow, departmentCodeById),
        departmentName: String(classRow?.deliveryDepartmentName || '').trim(),
        registrationMode: lifecycle.registrationMode,
        maxCapacity: classSessionCapacityService.resolveClassMaxCapacity(classRow),
        lifecycle,
        cycleStartDate: lifecycle.cycleStartDate,
        cycleEndDate: lifecycle.cycleEndDate
    };
}

function collectClassIdsWithSessionsInEvents(events = []) {
    const ids = new Set();
    (Array.isArray(events) ? events : []).forEach((event) => {
        if (String(event?.eventType || '').trim() !== 'class_session') return;
        const classId = normalizeId(event?.classId);
        if (classId) ids.add(classId);
    });
    return ids;
}

function buildActiveClassesForSchedulePerson(classMap = new Map(), candidateClassIds = new Set(), departmentCodeById = new Map()) {
    const items = [];
    const ids = candidateClassIds instanceof Set ? [...candidateClassIds] : (Array.isArray(candidateClassIds) ? candidateClassIds : []);
    ids.forEach((classId) => {
        const normalizedId = normalizeId(classId);
        if (!normalizedId) return;
        const row = classMap.get(normalizedId);
        if (!row || !isActiveClassForSchedulePicker(row)) return;
        const item = buildScheduleClassPickerItem(row, departmentCodeById);
        if (item.id) items.push(item);
    });
    items.sort((a, b) => String(a.title || a.id).localeCompare(String(b.title || b.id), undefined, { sensitivity: 'base' }));
    return items;
}

async function listInstructorClassesForSchedule(req, res) {
    try {
        const personId = normalizeId(req.query.personId);
        if (!personId) throw new Error('personId is required.');
        const activeOrgId = getActiveScheduleOrgId(req.user);
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const classes = await schoolDataService.fetchAllData('classes', {}, req.user, accessContext);
        const departmentRows = await schoolDataService.fetchAllData('departments', {}, req.user, accessContext);
        const departmentCodeById = timesheetSessionStudentLabelService.buildDepartmentCodeMap(departmentRows);
        const items = (Array.isArray(classes) ? classes : [])
            .filter((row) => isActiveClassForSchedulePicker(row))
            .filter((row) => !activeOrgId || idsEqual(row?.orgId, activeOrgId) || idsEqual(row?.organizationId, activeOrgId))
            .filter((row) => isUserInstructorOnClass(row, personId))
            .map((row) => buildScheduleClassPickerItem(row, departmentCodeById))
            .filter((row) => Boolean(row.id))
            .sort((a, b) => String(a.title || a.id).localeCompare(String(b.title || b.id), undefined, { sensitivity: 'base' }));

        res.json({ status: 'success', items });
    } catch (error) {
        res.status(400).json({ status: 'error', message: error.message });
    }
}

async function getSessionAttendanceList(req, res) {
    try {
        const classId = String(req.query?.classId || '').trim();
        const sessionId = String(req.query?.sessionId || '').trim();
        const payload = await scheduleSessionContextService.buildSessionAttendanceList({
            classId,
            sessionId,
            reqUser: req.user
        });
        res.json({ status: 'success', ...payload });
    } catch (error) {
        res.status(400).json({ status: 'error', message: error.message });
    }
}

async function getSessionEnrollmentList(req, res) {
    try {
        const classId = String(req.query?.classId || '').trim();
        const sessionId = String(req.query?.sessionId || '').trim();
        const asOfDate = String(req.query?.asOfDate || '').trim();
        const useCurrentDate = ['1', 'true', 'yes', 'on'].includes(String(req.query?.useCurrentDate || '').trim().toLowerCase());
        const payload = await scheduleSessionContextService.buildSessionEnrollmentList({
            classId,
            sessionId,
            reqUser: req.user,
            asOfDate: useCurrentDate ? resolveOrgTodayFromRequest(req) : asOfDate
        });
        res.json({ status: 'success', ...payload });
    } catch (error) {
        res.status(400).json({ status: 'error', message: error.message });
    }
}

async function postCommitStagedSessions(req, res) {
    try {
        const classId = normalizeId(req.body?.classId);
        const personId = normalizeId(req.body?.personId);
        if (!classId) throw new Error('classId is required.');
        if (!personId) throw new Error('personId is required.');

        const { accessContext, classData } = await scheduleStagedCommitService.assertMasterScheduleStagedCommitAccess(req, {
            classId,
            personId
        });

        const pendingStagedSessions = rollingEnrollmentSessionAlignmentService.parsePendingStagedSessions(req.body);
        if (!pendingStagedSessions.length) {
            throw new Error('No staged sessions to save.');
        }

        await scheduleStagedCommitService.precheckStagedSessionsForCommit({
            classData,
            personId,
            pendingStagedSessions,
            reqUser: req.user
        });

        const appendResult = await scheduleStagedCommitService.commitStagedSessionsToClass({
            classData,
            pendingStagedSessions,
            extendCycleEndDate: false,
            reqUser: req.user
        });

        const createdSessions = Array.isArray(appendResult.createdSessions) ? appendResult.createdSessions : [];
        const sessionDates = [
            ...createdSessions.map((row) => normalizeDateOnly(row?.date)).filter(Boolean),
            ...pendingStagedSessions.map((row) => normalizeDateOnly(row?.date)).filter(Boolean)
        ];
        let startDate = normalizeDateOnly(req.body?.startDate)
            || (sessionDates.length ? sessionDates.reduce((min, date) => (date < min ? date : min)) : '');
        let endDate = normalizeDateOnly(req.body?.endDate)
            || (sessionDates.length ? sessionDates.reduce((max, date) => (date > max ? date : max)) : '');
        if (sessionDates.length) {
            const minSessionDate = sessionDates.reduce((min, date) => (date < min ? date : min));
            const maxSessionDate = sessionDates.reduce((max, date) => (date > max ? date : max));
            if (!startDate || minSessionDate < startDate) startDate = minSessionDate;
            if (!endDate || maxSessionDate > endDate) endDate = maxSessionDate;
        }
        const role = normalizeScheduleRole(req.body?.role || '');
        let commitEvents = [];
        let fingerprint = '';
        if (createdSessions.length && startDate && endDate) {
            const built = await buildPersonScheduleEventsForSessions({
                personId,
                startDate,
                endDate,
                role,
                sessionRefs: createdSessions.map((row) => ({
                    classId,
                    sessionId: row?.sessionId || row?.id,
                    date: row?.date
                })),
                reqUser: req.user,
                accessContext
            });
            commitEvents = built.events || [];
            fingerprint = built.fingerprint || '';
        }

        const cycleNote = appendResult.cycleEndDateExtended
            ? ` Cycle end date extended from ${appendResult.previousCycleEndDate || 'not set'} to ${appendResult.newCycleEndDate}.`
            : '';
        return res.json({
            status: 'success',
            message: appendResult.createdCount
                ? `${appendResult.createdCount} session(s) saved to the class schedule.${cycleNote}`
                : 'No new sessions were saved (dates may already exist).',
            data: {
                createdCount: appendResult.createdCount,
                createdSessions,
                sessionIdRemap: Array.isArray(appendResult.sessionIdRemap) ? appendResult.sessionIdRemap : [],
                events: commitEvents,
                fingerprint,
                cycleEndDateExtended: appendResult.cycleEndDateExtended === true,
                previousCycleEndDate: appendResult.previousCycleEndDate || '',
                newCycleEndDate: appendResult.newCycleEndDate || ''
            }
        });
    } catch (error) {
        return res.status(400).json({
            status: 'error',
            step: error?.step || 'saveSessions',
            message: error.message || 'Unable to save staged sessions.',
            remediation: error?.remediation || '',
            issues: Array.isArray(error?.issues) ? error.issues : []
        });
    }
}

async function postCommitStagedSessionsPrecheck(req, res) {
    try {
        const classId = normalizeId(req.body?.classId);
        const personId = normalizeId(req.body?.personId);
        if (!classId) throw new Error('classId is required.');
        if (!personId) throw new Error('personId is required.');

        const { classData } = await scheduleStagedCommitService.assertMasterScheduleStagedCommitAccess(req, {
            classId,
            personId
        });
        const pendingStagedSessions = rollingEnrollmentSessionAlignmentService.parsePendingStagedSessions(req.body);
        await scheduleStagedCommitService.precheckStagedSessionsForCommit({
            classData,
            personId,
            pendingStagedSessions,
            reqUser: req.user
        });
        return res.json({ status: 'success', message: 'No staged session conflicts detected.' });
    } catch (error) {
        return res.status(400).json({
            status: 'error',
            step: error?.step || 'sessionConflicts',
            message: error.message || 'Staged session conflict check failed.',
            remediation: error?.remediation || '',
            issues: Array.isArray(error?.issues) ? error.issues : []
        });
    }
}

async function postValidatePendingEnrollmentsCommit(req, res) {
    try {
        const classId = normalizeId(req.body?.classId);
        const personId = normalizeId(req.body?.personId);
        if (!classId) throw new Error('classId is required.');
        const { classData, accessContext } = await scheduleStagedCommitService
            .assertMasterScheduleStagedCommitAccess(req, { classId, personId });

        const pendingEnrollments = scheduleEnrollStudentsService.parsePendingEnrollmentsFromBody(req.body);
        if (!pendingEnrollments.length) {
            throw new Error('No pending enrollments to validate.');
        }

        const pendingStagedSessions = Array.isArray(req.body?.pendingStagedSessions)
            ? req.body.pendingStagedSessions
            : [];
        const phase = String(req.body?.phase || 'all').trim().toLowerCase();
        const { buildRollingEnrollmentEngineHooks } = require('./classRollingEnrollmentController');
        const engineHooks = buildRollingEnrollmentEngineHooks(req, classData);

        if (phase === 'programregistration' || phase === 'all') {
            const programResult = await scheduleEnrollStudentsService.validatePendingEnrollmentsProgramRegistration({
                classData,
                pendingEnrollments,
                reqUser: req.user,
                accessContext
            });
            if (!programResult.ok) {
                return res.status(400).json({
                    status: 'error',
                    step: 'programRegistration',
                    message: 'Program registration does not meet class cycle rules for one or more students. No sessions were saved.',
                    remediation: 'Review each student\'s details below, correct program registration dates or the class cycle, then retry Save staged work.',
                    issues: programResult.issues || []
                });
            }
        }
        if (phase === 'classenrollment' || phase === 'all') {
            const enrollmentResult = await scheduleEnrollStudentsService.validatePendingEnrollmentsClassEnrollment({
                classData,
                pendingEnrollments,
                reqUser: req.user,
                accessContext,
                pendingStagedSessions
            });
            if (!enrollmentResult.ok) {
                return res.status(400).json({
                    status: 'error',
                    step: 'classEnrollment',
                    message: 'Class enrollment rules or session checks failed for one or more students. No sessions were saved.',
                    remediation: 'Review each student\'s details below, update the enrollment draft or sessions, then retry Save staged work.',
                    issues: enrollmentResult.issues || []
                });
            }
        }
        if (phase === 'preflight' || phase === 'all') {
            const preflightResult = await scheduleEnrollStudentsService.validatePendingEnrollmentsRollingPreflight({
                classData,
                pendingEnrollments,
                reqUser: req.user,
                hooks: engineHooks,
                pendingStagedSessions
            });
            if (!preflightResult.ok) {
                const preflightIssues = preflightResult.issues || [];
                const sessionConflictOnly = preflightIssues.length > 0
                    && preflightIssues.every((row) => String(row?.code || '').trim() === 'session_conflict');
                return res.status(400).json({
                    status: 'error',
                    step: 'preflight',
                    message: 'Enrollment preflight failed for one or more students.',
                    remediation: sessionConflictOnly
                        ? 'Resolve the schedule overlaps listed for each student, then retry Save staged work.'
                        : 'Fix program registration, cycle dates, and enrollment rules before saving sessions.',
                    issues: preflightIssues,
                    warnings: preflightResult.warnings || []
                });
            }
            return res.json({
                status: 'success',
                message: phase === 'all' ? 'Pending enrollments validated.' : 'Enrollment preflight passed.',
                data: { warnings: preflightResult.warnings || [] }
            });
        }

        return res.json({ status: 'success', message: 'Pending enrollments validated.' });
    } catch (error) {
        return res.status(400).json({
            status: 'error',
            step: error?.step || 'programRegistration',
            message: error.message || 'Unable to validate pending enrollments.',
            remediation: error?.remediation || '',
            issues: Array.isArray(error?.issues) ? error.issues : []
        });
    }
}

async function postExecutePendingEnrollmentsCommit(req, res) {
    try {
        const classId = normalizeId(req.body?.classId);
        const personId = normalizeId(req.body?.personId);
        if (!classId) throw new Error('classId is required.');
        await scheduleStagedCommitService.assertMasterScheduleStagedCommitAccess(req, { classId, personId });

        const accessContext = schoolDataService.buildRouteAccessContext(req);
        let classData = await schoolDataService.getDataById('classes', classId, req.user, accessContext);
        if (!classData) throw new Error('Class not found.');

        const pendingEnrollments = scheduleEnrollStudentsService.parsePendingEnrollmentsFromBody(req.body);
        if (!pendingEnrollments.length) {
            throw new Error('No pending enrollments to apply.');
        }

        const pendingStagedSessions = Array.isArray(req.body?.pendingStagedSessions)
            ? req.body.pendingStagedSessions
            : [];
        const { buildRollingEnrollmentEngineHooks } = require('./classRollingEnrollmentController');
        const validation = await scheduleEnrollStudentsService.validatePendingEnrollmentsForCommit({
            classData,
            pendingEnrollments,
            reqUser: req.user,
            accessContext,
            hooks: buildRollingEnrollmentEngineHooks(req, classData),
            pendingStagedSessions
        });
        if (!validation.ok) {
            return res.status(400).json({
                status: 'error',
                step: validation.step || 'classEnrollment',
                message: 'Enrollment validation failed before apply.',
                remediation: 'Fix the reported issues and retry.',
                issues: validation.issues || []
            });
        }

        await scheduleEnrollStudentsService.executePendingEnrollmentsForCommit({
            classData,
            pendingEnrollments,
            reqUser: req.user,
            req,
            buildEngineHooks: buildRollingEnrollmentEngineHooks
        });

        return res.json({
            status: 'success',
            message: `${pendingEnrollments.length} enrollment(s) applied.`,
            data: { appliedCount: pendingEnrollments.length }
        });
    } catch (error) {
        return res.status(400).json({
            status: 'error',
            step: error?.step || 'applyEnrollment',
            message: error.message || 'Unable to apply pending enrollments.',
            remediation: error?.remediation || '',
            issues: Array.isArray(error?.issues) ? error.issues : []
        });
    }
}

async function postMoveSessionsPreview(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const sessionIds = scheduleMoveSessionsService.parseSelectedSessionIds(req.body || {});
        const preview = await scheduleMoveSessionsService.buildMovePreview({
            classId: req.body?.classId,
            targetClassId: req.body?.targetClassId,
            startTime: req.body?.startTime,
            sessionIds,
            targetEnrollmentStartDate: req.body?.targetEnrollmentStartDate,
            reqUser: req.user,
            accessContext
        });
        return res.json({ status: 'success', data: preview });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message || 'Unable to preview the session move.' });
    }
}

async function postOneOnOneEnrollmentScope(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const data = await scheduleOneOnOneEnrollmentAdjustService.buildEnrollmentScopePayload({
            classId: req.body?.classId,
            sessionId: req.body?.sessionId,
            reqUser: req.user,
            accessContext
        });
        return res.json({ status: 'success', data });
    } catch (error) {
        return res.status(400).json({
            status: 'error',
            message: error.message || 'Unable to resolve one-on-one enrollment scope.'
        });
    }
}

async function runOneOnOneEnrollmentShift(req, res, operation) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const capabilities = await scheduleAccessService.buildScheduleCapabilities(req.user, { accessContext, ipAddress: req.ip });
        if (!capabilities.canDragCreateSessions) {
            return res.status(403).json({ status: 'error', message: 'You do not have permission to adjust sessions from Master Schedule.' });
        }
        const data = await operation({
            ...req.body,
            anchorSessionId: req.body?.anchorSessionId || req.body?.sessionId,
            canDeleteSessions: capabilities.canDeleteClassSessions,
            reqUser: req.user,
            accessContext
        });
        return res.json({ status: 'success', data });
    } catch (error) {
        return res.status(Number(error.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Unable to adjust the enrollment schedule.',
            data: error.preview
        });
    }
}

async function postOneOnOneEnrollmentShiftStartPreview(req, res) {
    return runOneOnOneEnrollmentShift(req, res, scheduleOneOnOneEnrollmentAdjustService.buildShiftStartPreview);
}

async function postOneOnOneEnrollmentShiftStartApply(req, res) {
    return runOneOnOneEnrollmentShift(req, res, scheduleOneOnOneEnrollmentAdjustService.applyShiftStart);
}

async function runOneOnOneEnrollmentTransfer(req, res, operation) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const capabilities = await scheduleAccessService.buildScheduleCapabilities(req.user, { accessContext, ipAddress: req.ip });
        if (!capabilities.canDragCreateSessions) {
            return res.status(403).json({ status: 'error', message: 'You do not have permission to adjust sessions from Master Schedule.' });
        }
        const data = await operation({
            ...req.body,
            studentLabel: req.body?.studentLabel,
            reqUser: req.user,
            req,
            accessContext
        });
        return res.json({ status: 'success', data });
    } catch (error) {
        return res.status(Number(error.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Unable to transfer the enrollment.',
            data: error.preview
        });
    }
}

async function postOneOnOneEnrollmentTransferPreview(req, res) {
    return runOneOnOneEnrollmentTransfer(req, res, scheduleOneOnOneEnrollmentAdjustService.buildTransferPreview);
}

async function postOneOnOneEnrollmentTransferApply(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const capabilities = await scheduleAccessService.buildScheduleCapabilities(req.user, { accessContext, ipAddress: req.ip });
        if (!capabilities.canDragCreateSessions) {
            return res.status(403).json({ status: 'error', message: 'You do not have permission to adjust sessions from Master Schedule.' });
        }
        const data = await scheduleOneOnOneEnrollmentAdjustService.applyTransfer({
            ...req.body,
            studentLabel: req.body?.studentLabel,
            previewHash: req.body?.previewHash,
            reqUser: req.user,
            req,
            accessContext
        });
        return res.json({
            status: 'success',
            message: 'Sessions and enrollments were moved.',
            data
        });
    } catch (error) {
        return res.status(Number(error.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Unable to transfer the enrollment.',
            data: error.preview,
            blockers: error.preview?.blockers || []
        });
    }
}

async function runOneOnOneEnrollmentDelete(req, res, operation) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const capabilities = await scheduleAccessService.buildScheduleCapabilities(req.user, { accessContext, ipAddress: req.ip });
        if (!capabilities.canDeleteClassSessions) {
            return res.status(403).json({ status: 'error', message: 'You do not have permission to delete class sessions.' });
        }
        const data = await operation({
            ...req.body,
            anchorSessionId: req.body?.anchorSessionId || req.body?.sessionId,
            canDeleteSessions: capabilities.canDeleteClassSessions,
            reqUser: req.user,
            accessContext
        });
        return res.json({ status: 'success', data });
    } catch (error) {
        return res.status(Number(error.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Unable to delete the enrollment.',
            data: error.preview
        });
    }
}

async function postOneOnOneEnrollmentDeletePreview(req, res) {
    return runOneOnOneEnrollmentDelete(req, res, scheduleOneOnOneEnrollmentAdjustService.buildEnrollmentDeletePreview);
}

async function postOneOnOneEnrollmentDeleteApply(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const capabilities = await scheduleAccessService.buildScheduleCapabilities(req.user, { accessContext, ipAddress: req.ip });
        if (!capabilities.canDeleteClassSessions) {
            return res.status(403).json({ status: 'error', message: 'You do not have permission to delete class sessions.' });
        }
        const data = await scheduleOneOnOneEnrollmentAdjustService.applyEnrollmentDelete({
            ...req.body,
            anchorSessionId: req.body?.anchorSessionId || req.body?.sessionId,
            confirmed: req.body?.confirmed === true || String(req.body?.confirmed || '').trim() === '1',
            previewHash: req.body?.previewHash,
            canDeleteSessions: capabilities.canDeleteClassSessions,
            reqUser: req.user,
            accessContext
        });
        return res.json({ status: 'success', data });
    } catch (error) {
        return res.status(Number(error.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Unable to delete the enrollment.',
            data: error.preview
        });
    }
}

async function postManageEnrollmentsList(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const sessions = scheduleManageEnrollmentService.parseSelectedSessions(req.body || {});
        const data = await scheduleManageEnrollmentService.buildManageEnrollmentList({
            sessions,
            reqUser: req.user,
            accessContext
        });
        return res.json({
            status: 'success',
            data,
            actionStateId: req.actionStateId || res.getHeader?.('x-action-state-id') || ''
        });
    } catch (error) {
        return res.status(400).json({
            status: 'error',
            message: error.message || 'Unable to list enrollments for the selected sessions.'
        });
    }
}

async function getManageEnrollmentFunderOptions(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const data = await scheduleManageEnrollmentService.listFunderOptionsForClass({
            classId: req.query?.classId,
            reqUser: req.user,
            accessContext
        });
        return res.json({
            status: 'success',
            data,
            actionStateId: req.actionStateId || res.getHeader?.('x-action-state-id') || ''
        });
    } catch (error) {
        return res.status(400).json({
            status: 'error',
            message: error.message || 'Unable to load funder options.'
        });
    }
}

async function postMoveSessionsApply(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const sessionIds = scheduleMoveSessionsService.parseSelectedSessionIds(req.body || {});
        const { buildRollingEnrollmentEngineHooks } = require('./classRollingEnrollmentController');
        const result = await scheduleMoveSessionsService.applyMoveSessions({
            classId: req.body?.classId,
            targetClassId: req.body?.targetClassId,
            startTime: req.body?.startTime,
            sessionIds,
            targetEnrollmentStartDate: req.body?.targetEnrollmentStartDate,
            previewHash: req.body?.previewHash,
            reqUser: req.user,
            req,
            accessContext,
            buildEngineHooks: buildRollingEnrollmentEngineHooks
        });
        return res.json({
            status: 'success',
            message: 'Sessions and enrollments were moved.',
            data: result
        });
    } catch (error) {
        return res.status(400).json({
            status: 'error',
            message: error.message || 'Unable to move sessions.',
            blockers: error.preview?.blockers || []
        });
    }
}

async function postMergeSessionsPreview(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const sessions = scheduleMergeSessionsService.parseSelectedSessions(req.body || {});
        const preview = await scheduleMergeSessionsService.buildMergePreview({
            mergingTeacherId: req.body?.teacherId || req.body?.mergingTeacherId,
            sessions,
            reqUser: req.user,
            accessContext
        });
        return res.json({ status: 'success', data: preview });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            code: error?.code || '',
            message: error.message || 'Unable to preview the session merge.'
        });
    }
}

async function postMergeSessionsApply(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const sessions = scheduleMergeSessionsService.parseSelectedSessions(req.body || {});
        const result = await scheduleMergeSessionsService.applyMergeSessions({
            mergingTeacherId: req.body?.teacherId || req.body?.mergingTeacherId,
            sessions,
            previewHash: req.body?.previewHash,
            reqUser: req.user,
            accessContext
        });
        return res.json({
            status: 'success',
            message: 'Sessions were merged.',
            data: result
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            code: error?.code || '',
            message: error.message || 'Unable to merge sessions.',
            blockers: error.preview?.blockers || []
        });
    }
}

async function postTakeOverSessionsPreview(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const sessions = scheduleTakeOverSessionsService.parseSelectedSessions(req.body || {});
        const preview = await scheduleTakeOverSessionsService.buildTakeOverPreview({
            teacherId: req.body?.teacherId,
            sessions,
            reqUser: req.user,
            accessContext
        });
        return res.json({ status: 'success', data: preview });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            code: error?.code || '',
            message: error.message || 'Unable to preview the session take over.'
        });
    }
}

async function postTakeOverSessionsApply(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const sessions = scheduleTakeOverSessionsService.parseSelectedSessions(req.body || {});
        const result = await scheduleTakeOverSessionsService.applyTakeOverSessions({
            teacherId: req.body?.teacherId,
            sessions,
            previewHash: req.body?.previewHash,
            reqUser: req.user,
            accessContext
        });
        return res.json({
            status: 'success',
            message: 'Sessions were taken over.',
            data: result
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            code: error?.code || '',
            message: error.message || 'Unable to take over sessions.',
            blockers: error.preview?.blockers || []
        });
    }
}

async function postUndoTakeOverSessionsPreview(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const sessions = scheduleTakeOverSessionsService.parseSelectedSessions(req.body || {});
        const preview = await scheduleTakeOverSessionsService.buildUndoTakeOverPreview({
            sessions,
            reqUser: req.user,
            accessContext
        });
        return res.json({ status: 'success', data: preview });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            code: error?.code || '',
            message: error.message || 'Unable to preview undo take over.'
        });
    }
}

async function postUndoTakeOverSessionsApply(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const sessions = scheduleTakeOverSessionsService.parseSelectedSessions(req.body || {});
        const result = await scheduleTakeOverSessionsService.applyUndoTakeOver({
            sessions,
            previewHash: req.body?.previewHash,
            reqUser: req.user,
            accessContext
        });
        return res.json({
            status: 'success',
            message: 'Take over was undone.',
            data: result
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            code: error?.code || '',
            message: error.message || 'Unable to undo take over.',
            blockers: error.preview?.blockers || []
        });
    }
}

async function postAddCoTeacherPreview(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const sessions = scheduleAddCoTeacherService.parseSelectedSessions(req.body || {});
        const preview = await scheduleAddCoTeacherService.buildAddCoTeacherPreview({
            teacherId: req.body?.teacherId,
            sessions,
            paid: req.body?.paid,
            paidHours: req.body?.paidHours,
            action: req.body?.action,
            reqUser: req.user,
            accessContext
        });
        return res.json({ status: 'success', data: preview });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            code: error?.code || '',
            message: error.message || 'Unable to preview the co-teacher.'
        });
    }
}

async function postAddCoTeacherApply(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const sessions = scheduleAddCoTeacherService.parseSelectedSessions(req.body || {});
        const result = await scheduleAddCoTeacherService.applyAddCoTeacher({
            teacherId: req.body?.teacherId,
            sessions,
            paid: req.body?.paid,
            paidHours: req.body?.paidHours,
            action: req.body?.action,
            previewHash: req.body?.previewHash,
            reqUser: req.user,
            accessContext
        });
        const message = result.change === 'remove'
            ? 'Co-teacher was removed.'
            : (result.change === 'update' ? 'Co-teacher was updated.' : 'Co-teacher was added.');
        return res.json({
            status: 'success',
            message,
            data: result
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            code: error?.code || '',
            message: error.message || 'Unable to add a co-teacher.',
            blockers: error.preview?.blockers || []
        });
    }
}

async function getEnrollStudentsProgramChoices(req, res) {
    try {
        const activeOrgId = getActiveScheduleOrgId(req.user);
        if (!activeOrgId) {
            return res.status(400).json({ status: 'error', message: 'Active organization is required.' });
        }
        const programs = await schoolDataService.fetchAllData('programs', {}, req.user);
        const programChoices = buildHubProgramChoicesFromPrograms(programs, activeOrgId);
        return res.json({ status: 'success', programChoices });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error?.message || 'Unable to load programs.'
        });
    }
}

async function postEnrollStudentsPrepare(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const { sessionMode, sessions } = scheduleEnrollStudentsService.parseSessionsFromBody(req.body || {});
        const payload = await scheduleEnrollStudentsService.prepareEnrollStudents({
            classId: req.body?.classId,
            sessionMode,
            sessions,
            startDate: req.body?.startDate,
            endDate: req.body?.endDate,
            reqUser: req.user,
            accessContext
        });
        return res.json({ status: 'success', data: payload, actionStateId: req.actionStateId || '' });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message || 'Unable to prepare Enroll Students.' });
    }
}

async function postEnrollStudentsOneOnOneStagingEval(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const payload = await scheduleEnrollStudentsService.evaluateOneOnOnePostEnrollStaging({
            classId: req.body?.classId,
            studentId: req.body?.studentId,
            startDate: req.body?.startDate,
            endDate: req.body?.endDate,
            targetHours: req.body?.targetHours,
            targetSessionCount: req.body?.targetSessionCount,
            periodId: req.body?.periodId,
            reqUser: req.user,
            accessContext
        });
        return res.json({ status: 'success', data: payload, actionStateId: req.actionStateId || '' });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message || 'Unable to evaluate session staging.' });
    }
}

async function postEnrollStudentsAttachSessions(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const sessionIds = Array.isArray(req.body?.sessionIds) ? req.body.sessionIds : [];
        const payload = await scheduleEnrollStudentsService.attachSessionsToEnrollmentPeriod({
            classId: req.body?.classId,
            studentId: req.body?.studentId,
            periodId: req.body?.periodId,
            sessionIds,
            reqUser: req.user,
            accessContext
        });
        return res.json({ status: 'success', data: payload, actionStateId: req.actionStateId || '' });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message || 'Unable to attach sessions to enrollment.' });
    }
}

async function postEnrollStudentsSessionCapacityCheck(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const { sessionMode, sessions } = scheduleEnrollStudentsService.parseSessionsFromBody(req.body || {});
        const classId = req.body?.classId || sessions[0]?.classId;
        const classData = await schoolDataService.getDataById('classes', classId, req.user, accessContext);
        if (!classData) throw new Error('Class not found.');
        const result = await scheduleEnrollStudentsService.checkOneOnOneSessionOccupancy({
            classData,
            sessions,
            sessionMode,
            reqUser: req.user
        });
        return res.json({ status: 'success', data: result, actionStateId: req.actionStateId || '' });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message || 'Unable to evaluate session capacity.' });
    }
}

async function postEnrollStudentsStudentPickerExclusions(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const classId = req.body?.classId;
        const startDate = scheduleEnrollStudentsService.normalizeDateOnly(req.body?.startDate);
        const endDate = scheduleEnrollStudentsService.normalizeDateOnly(req.body?.endDate);
        const classData = await schoolDataService.getDataById('classes', classId, req.user, accessContext);
        if (!classData) throw new Error('Class not found.');
        const excludeStudentIds = await scheduleEnrollStudentsService.listStudentPickerExclusions({
            classData,
            startDate,
            endDate,
            reqUser: req.user,
            activeOrgId: req.user?.activeOrgId
        });
        return res.json({ status: 'success', excludeStudentIds, actionStateId: req.actionStateId || '' });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message || 'Unable to load student exclusions.' });
    }
}

async function postEnrollStudentsProgramRegistrations(req, res) {
    try {
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const studentIds = Array.isArray(req.body?.studentIds) ? req.body.studentIds : [];
        const payload = await scheduleEnrollStudentsService.buildProgramRegistrationRows({
            classId: req.body?.classId,
            studentIds,
            firstSessionDate: req.body?.firstSessionDate,
            reqUser: req.user,
            accessContext
        });
        return res.json({ status: 'success', data: payload, actionStateId: req.actionStateId || '' });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message || 'Unable to load program registrations.' });
    }
}

async function postEnrollStudentsProgramRegistrationFinalize(req, res) {
    try {
        const result = await scheduleEnrollStudentsService.finalizeProgramRegistration({
            classId: req.body?.classId,
            studentId: req.body?.studentId,
            programId: req.body?.programId,
            registrationDate: req.body?.registrationDate || req.body?.effectiveDate,
            note: req.body?.note,
            reqUser: req.user,
            req
        });
        const ok = result.status === 'registered';
        return res.status(ok ? 200 : 400).json({ status: ok ? 'success' : 'error', data: result, message: result.message });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message || 'Unable to finalize program registration.' });
    }
}

async function postEnrollStudentsProgramRegistrationsAutoEnsure(req, res) {
    try {
        const studentIds = Array.isArray(req.body?.studentIds) ? req.body.studentIds : [];
        const payload = await scheduleEnrollStudentsService.autoEnsureProgramRegistrationsForStudents({
            classId: req.body?.classId,
            studentIds,
            firstSessionDate: req.body?.firstSessionDate,
            programId: req.body?.programId,
            reqUser: req.user,
            req
        });
        return res.json({
            status: 'success',
            data: payload,
            actionStateId: req.actionStateId || ''
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message || 'Unable to auto-ensure program registrations.' });
    }
}

function parseBulkDeleteSessionsFromBody(body = {}) {
    const classId = normalizeId(body?.classId);
    let raw = body?.sessions ?? body?.sessionTargets ?? [];
    if (typeof raw === 'string') {
        try {
            raw = JSON.parse(raw);
        } catch (_) {
            raw = [];
        }
    }
    const sessions = (Array.isArray(raw) ? raw : [])
        .map((row) => ({
            sessionId: normalizeId(row?.sessionId || row?.id),
            sessionDate: String(row?.sessionDate || row?.date || '').trim()
        }))
        .filter((row) => row.sessionId);
    return { classId, sessions };
}

async function postBulkDeleteSessionsPreview(req, res) {
    try {
        const { classId, sessions } = parseBulkDeleteSessionsFromBody(req.body);
        if (!classId) throw new Error('classId is required.');
        if (!sessions.length) throw new Error('At least one session is required.');

        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const plan = await sessionManagementService.buildBulkSessionDeletePlan({
            classId,
            targets: sessions,
            reqUser: req.user,
            source: 'master_schedule',
            accessContext
        });

        return res.json({
            status: 'success',
            data: plan,
            actionStateId: req.actionStateId || ''
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Unable to preview bulk session delete.'
        });
    }
}

async function postBulkDeleteSessions(req, res) {
    try {
        const { classId, sessions } = parseBulkDeleteSessionsFromBody(req.body);
        if (!classId) throw new Error('classId is required.');
        if (!sessions.length) throw new Error('At least one session is required.');

        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const result = await sessionManagementService.executeBulkSessionDelete({
            classId,
            targets: sessions,
            reqUser: req.user,
            source: 'master_schedule',
            accessContext
        });

        const deletedCount = Number(result?.deletedCount || 0);
        const blockedCount = Array.isArray(result?.blocked) ? result.blocked.length : 0;
        const message = deletedCount
            ? (blockedCount
                ? `${deletedCount} session(s) deleted. ${blockedCount} session(s) could not be deleted.`
                : `${deletedCount} session(s) deleted.`)
            : (blockedCount
                ? 'No sessions were deleted. All selected sessions are blocked.'
                : 'No sessions were deleted.');

        return res.json({
            status: 'success',
            message,
            data: result,
            actionStateId: req.actionStateId || ''
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Unable to delete selected sessions.'
        });
    }
}

async function getSessionManagementPolicy(req, res) {
    try {
        const classId = String(req.query?.classId || '').trim();
        const sessionId = String(req.query?.sessionId || '').trim();
        const sessionDate = String(req.query?.sessionDate || '').trim();
        if (!classId || !sessionId) {
            return res.status(400).json({ status: 'error', message: 'classId and sessionId are required.' });
        }
        const accessContext = schoolDataService.buildRouteAccessContext(req);
        const classData = await schoolDataService.getDataById('classes', classId, req.user, accessContext);
        if (!classData) {
            return res.status(404).json({ status: 'error', message: 'Class not found.' });
        }
        const sessions = await schoolDataService.getClassSessions(classId, req.user, accessContext);
        const session = (Array.isArray(sessions) ? sessions : []).find((row) => {
            if (sessionDate && String(row?.date || '').trim() !== sessionDate) return false;
            return idsEqual(row?.sessionId || row?.id, sessionId);
        }) || (Array.isArray(sessions) ? sessions : []).find((row) => idsEqual(row?.sessionId || row?.id, sessionId));
        if (!session) {
            return res.status(404).json({ status: 'error', message: 'Session not found.' });
        }
        const policy = await sessionManagementService.evaluateSessionManagementPolicy({
            classId,
            sessionId,
            session,
            classData,
            allSessions: sessions,
            reqUser: req.user,
            source: 'master_schedule',
            accessContext
        });
        return res.json({ status: 'success', policy });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Unable to load session management policy.'
        });
    }
}

async function postBulkUpdateClassSessionSchedule(req, res) {
    try {
        const result = await scheduleSessionMutationService.bulkUpdateClassSessionSchedule(req.body || {}, req);
        const updatedCount = Number(result?.updatedCount || 0);
        const message = updatedCount === 1
            ? '1 session schedule updated.'
            : `${updatedCount} session schedules updated.`;
        return res.json({
            status: 'success',
            message,
            data: result,
            actionStateId: req.actionStateId || ''
        });
    } catch (error) {
        if (error?.name === 'SessionOperationBlockedError') {
            return res.status(Number(error?.statusCode) || 409).json({
                status: 'error',
                code: error.code,
                message: error.message,
                blockers: error.blockers || []
            });
        }
        const statusCode = Number(error?.statusCode) || 400;
        return res.status(statusCode).json({
            status: statusCode === 409 ? 'warning' : 'error',
            code: error?.code || '',
            message: error.message || 'Unable to update selected session schedules.',
            data: error?.data || undefined
        });
    }
}

async function postUpdateClassSessionSchedule(req, res) {
    try {
        const result = await scheduleSessionMutationService.updateClassSessionSchedule(req.body || {}, req);
        return res.json({ status: 'success', message: 'Session schedule updated.', session: result.session });
    } catch (error) {
        if (error?.name === 'SessionOperationBlockedError') {
            return res.status(Number(error?.statusCode) || 409).json({
                status: 'error',
                code: error.code,
                message: error.message,
                blockers: error.blockers || []
            });
        }
        const statusCode = Number(error?.statusCode) || 400;
        return res.status(statusCode).json({
            status: statusCode === 409 ? 'warning' : 'error',
            code: error?.code || '',
            message: error.message || 'Unable to update session schedule.',
            data: error?.data || undefined
        });
    }
}

async function postUpdateClassSessionStatus(req, res) {
    try {
        const result = await scheduleSessionMutationService.updateClassSessionStatus(req.body || {}, req);
        return res.json({ status: 'success', message: 'Session status updated.', session: result.session });
    } catch (error) {
        if (error?.name === 'SessionOperationBlockedError') {
            return res.status(Number(error?.statusCode) || 409).json({
                status: 'error',
                code: error.code,
                message: error.message,
                blockers: error.blockers || []
            });
        }
        const statusCode = Number(error?.statusCode) || 400;
        return res.status(statusCode).json({
            status: 'error',
            code: error?.code || '',
            message: error.message || 'Unable to update session status.'
        });
    }
}

async function postUpdateWorkSessionSchedule(req, res) {
    try {
        const result = await scheduleSessionMutationService.updateWorkSessionFromSchedule(req.body || {}, req);
        return res.json({ status: 'success', message: 'Work session updated.', data: result });
    } catch (error) {
        const statusCode = Number(error?.statusCode) || 400;
        return res.status(statusCode).json({
            status: 'error',
            code: error?.code || '',
            message: error.message || 'Unable to update work session.'
        });
    }
}

async function postRelocateWorkSessionAssigneeSchedule(req, res) {
    try {
        const result = await scheduleSessionMutationService.relocateOrUpdateWorkSessionAssigneeFromSchedule(req.body || {}, req);
        return res.json({ status: 'success', message: 'Work session updated.', data: result });
    } catch (error) {
        const statusCode = Number(error?.statusCode) || 400;
        return res.status(statusCode).json({
            status: 'error',
            code: error?.code || '',
            message: error.message || 'Unable to update work session assignee schedule.',
            data: error?.data || null
        });
    }
}

async function postRemoveWorkSessionAssigneeFromSchedule(req, res) {
    try {
        const result = await scheduleSessionMutationService.removeWorkSessionAssigneeFromSchedule(req.body || {}, req);
        return res.json({ status: 'success', message: 'Assignee removed from work session.', data: result });
    } catch (error) {
        const statusCode = Number(error?.statusCode) || 400;
        return res.status(statusCode).json({
            status: 'error',
            code: error?.code || '',
            message: error.message || 'Unable to remove work session assignee.'
        });
    }
}

async function postBulkUpdateWorkSessionAssigneeTiming(req, res) {
    try {
        const result = await scheduleSessionMutationService.bulkUpdateWorkSessionAssigneeTimingFromSchedule(req.body || {}, req);
        return res.json({ status: 'success', message: 'Work session assignees updated.', data: result });
    } catch (error) {
        const statusCode = Number(error?.statusCode) || 400;
        return res.status(statusCode).json({
            status: 'error',
            code: error?.code || '',
            message: error.message || 'Unable to bulk update work session assignees.',
            data: error?.data || null
        });
    }
}

async function getManageActivitiesPersonSummary(req, res) {
    try {
        const personId = normalizeId(req.query?.personId);
        if (!personId) throw new Error('personId is required.');
        const accessContext = buildScheduleAccessContext(req);
        const activeOrgId = String(req.user?.activeOrgId || '').trim();
        const rows = await masterScheduleManageActivitiesService.listPersonActivitySummary({
            personId,
            reqUser: req.user,
            accessContext,
            orgId: activeOrgId
        });
        return res.json({ status: 'success', data: { activities: rows } });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Unable to load activities.'
        });
    }
}

async function getManageActivitiesActivityOptions(req, res) {
    try {
        const accessContext = buildScheduleAccessContext(req);
        const activeOrgId = String(req.user?.activeOrgId || '').trim();
        const activities = await masterScheduleManageActivitiesService.listActivityOptions({
            reqUser: req.user,
            accessContext,
            orgId: activeOrgId
        });
        return res.json({ status: 'success', data: { activities } });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Unable to load activity options.'
        });
    }
}

async function postManageActivitiesAddAssigneePreview(req, res) {
    try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const personId = normalizeId(body.personId);
        const activityId = normalizeId(body.activityId);
        if (!personId || !activityId) throw new Error('personId and activityId are required.');
        const accessContext = buildScheduleAccessContext(req);
        const personName = String(body.personName || '').trim()
            || await masterScheduleManageActivitiesService.resolvePersonDisplayName(personId, req.user);
        const activeOrgId = String(req.user?.activeOrgId || '').trim();
        const result = await masterScheduleManageActivitiesService.previewAddAssignee({
            activityId,
            personId,
            personName,
            assigneePaid: body.assigneePaid !== false,
            schedule: body.schedule || body,
            reqUser: req.user,
            accessContext,
            orgId: activeOrgId
        });
        return res.json({ status: 'success', data: result });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message || 'Unable to preview activity assignees.'
        });
    }
}

async function postManageActivitiesAddAssigneeSaveDraft(req, res) {
    try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const personId = normalizeId(body.personId);
        const activityId = normalizeId(body.activityId);
        if (!personId || !activityId) throw new Error('personId and activityId are required.');
        const accessContext = buildScheduleAccessContext(req);
        const activeOrgId = String(req.user?.activeOrgId || '').trim();
        const personName = String(body.personName || '').trim()
            || await masterScheduleManageActivitiesService.resolvePersonDisplayName(personId, req.user);
        const result = await masterScheduleManageActivitiesService.saveAddAssigneeDraft({
            activityId,
            personId,
            personName,
            assigneePaid: body.assigneePaid !== false,
            schedule: body.schedule || body,
            selectedRowKeys: body.selectedRowKeys,
            forceConflicts: body.forceConflicts,
            reqUser: req.user,
            accessContext,
            orgId: activeOrgId,
            startDate: normalizeDateOnly(body.startDate),
            endDate: normalizeDateOnly(body.endDate)
        });
        return res.json({
            status: 'success',
            message: 'Activity work sessions saved and posted to the schedule.',
            data: result
        });
    } catch (error) {
        const statusCode = Number(error?.statusCode) || 400;
        return res.status(statusCode).json({
            status: 'error',
            code: error?.code || '',
            message: error.message || 'Unable to save draft activity work sessions.',
            data: error?.data || null
        });
    }
}

async function postScheduleViewerRefreshSessions(req, res) {
    try {
        const accessContext = buildScheduleAccessContext(req);
        const personIds = Array.isArray(req.body?.personIds) ? req.body.personIds : [];
        const startDate = normalizeDateOnly(req.body?.startDate);
        const endDate = normalizeDateOnly(req.body?.endDate);
        const sessionRefs = Array.isArray(req.body?.sessionRefs) ? req.body.sessionRefs : [];
        const rolesByPersonId = req.body?.rolesByPersonId && typeof req.body.rolesByPersonId === 'object'
            ? req.body.rolesByPersonId
            : {};
        const defaultRole = normalizeScheduleRole(req.body?.role || '');
        if (!startDate || !endDate) {
            throw new Error('startDate and endDate are required.');
        }
        if (!personIds.length) {
            throw new Error('At least one personId is required.');
        }
        if (!sessionRefs.length) {
            return res.json({ status: 'success', data: { updates: [] } });
        }
        const updates = [];
        for (const rawPersonId of personIds) {
            const personId = normalizeId(rawPersonId);
            if (!personId) continue;
            const role = normalizeScheduleRole(rolesByPersonId[personId] || defaultRole || '');
            const built = await buildPersonScheduleEventsForSessions({
                personId,
                startDate,
                endDate,
                role,
                sessionRefs,
                reqUser: req.user,
                accessContext,
                includeSessionManagement: true,
                skipEnrichment: true
            });
            updates.push({
                personId,
                events: built.events || [],
                fingerprint: built.fingerprint || ''
            });
        }
        return res.json({ status: 'success', data: { updates } });
    } catch (error) {
        return res.status(400).json({
            status: 'error',
            message: error.message || 'Unable to refresh schedule sessions.'
        });
    }
}

async function getMasterScheduleSessionCreatorBootstrap(req, res) {
    try {
        const activeOrgId = getActiveScheduleOrgId(req.user);
        if (!activeOrgId) {
            return res.status(400).json({ status: 'error', message: 'Active organization is required.' });
        }
        const programs = await schoolDataService.fetchAllData('programs', {}, req.user);
        const programChoices = buildHubProgramChoicesFromPrograms(programs, activeOrgId);
        const { classChoices } = await masterScheduleSessionCreatorService.listEligibleClassChoicesForSessionCreator({
            activeOrgId,
            reqUser: req.user
        });
        return res.json({
            status: 'success',
            orgId: activeOrgId,
            programChoices,
            classChoices: Array.isArray(classChoices) ? classChoices : []
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error?.message || 'Unable to load session creator classes.'
        });
    }
}

async function postMasterScheduleSessionCreatorClasses(req, res) {
    try {
        const activeOrgId = getActiveScheduleOrgId(req.user);
        if (!activeOrgId) {
            return res.status(400).json({ status: 'error', message: 'Active organization is required.' });
        }
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const programMeta = Array.isArray(body.programs) ? body.programs : [];
        const requestedClassIds = (Array.isArray(body.classIds) ? body.classIds : [])
            .map((id) => toPublicId(id))
            .filter(Boolean);
        const result = requestedClassIds.length
            ? await masterScheduleSessionCreatorService.listEligibleClassesForClassIds({
                activeOrgId,
                reqUser: req.user,
                startDate: body.startDate,
                endDate: body.endDate,
                classIds: requestedClassIds
            })
            : await masterScheduleSessionCreatorService.listEligibleClassesForPrograms({
                activeOrgId,
                reqUser: req.user,
                startDate: body.startDate,
                endDate: body.endDate,
                programIds: body.programIds,
                programLabelById: new Map(
                    programMeta
                        .map((row) => {
                            const programId = toPublicId(row?.programId || row?.id);
                            const label = String(row?.label || row?.name || '').trim();
                            return programId ? [programId, label || programId] : null;
                        })
                        .filter(Boolean)
                )
            });
        return res.json({ status: 'success', ...result });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error?.message || 'Unable to load classes for session creator.'
        });
    }
}

async function postMasterScheduleSessionCreatorPreflight(req, res) {
    try {
        const activeOrgId = getActiveScheduleOrgId(req.user);
        if (!activeOrgId) {
            return res.status(400).json({ status: 'error', message: 'Active organization is required.' });
        }
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const result = await masterScheduleSessionCreatorService.preflightBulk({
            activeOrgId,
            reqUser: req.user,
            startDate: body.startDate,
            endDate: body.endDate,
            daysOfWeek: body.daysOfWeek,
            classIds: body.classIds,
            programIds: body.programIds,
            skipHolidays: body.skipHolidays,
            classTimes: body.classTimes
        });
        return res.json({ status: 'success', ...result });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error?.message || 'Unable to run session creator preflight.'
        });
    }
}

async function postMasterScheduleSessionCreatorExecute(req, res) {
    try {
        const activeOrgId = getActiveScheduleOrgId(req.user);
        if (!activeOrgId) {
            return res.status(400).json({ status: 'error', message: 'Active organization is required.' });
        }
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const extendCycleEndDate = body.extendCycleEndDate !== false
            && String(body.extendCycleEndDate).toLowerCase() !== 'false';
        const result = await masterScheduleSessionCreatorService.executeBulk({
            activeOrgId,
            reqUser: req.user,
            startDate: body.startDate,
            endDate: body.endDate,
            daysOfWeek: body.daysOfWeek,
            classIds: body.classIds,
            programIds: body.programIds,
            skipHolidays: body.skipHolidays,
            classTimes: body.classTimes,
            extendCycleEndDate
        });
        return res.json({ status: 'success', ...result });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error?.message || 'Unable to create sessions.'
        });
    }
}

async function getTeacherProgramSlotAvailabilityBootstrap(req, res) {
    try {
        const activeOrgId = getActiveScheduleOrgId(req.user);
        if (!activeOrgId) {
            return res.status(400).json({ status: 'error', message: 'Active organization is required.' });
        }
        const programs = await schoolDataService.fetchAllData('programs', {}, req.user);
        const programChoices = buildHubProgramChoicesFromPrograms(programs, activeOrgId);
        const defaultDurationMinutes = teacherAvailabilityService.SLOT_DURATION_DEFAULT_MINUTES;
        const canManageProgramQualifiedTeachers = await programQualifiedTeachersPersistenceService
            .canManageProgramQualifiedTeachers(req.user);
        return res.json({
            status: 'success',
            orgId: activeOrgId,
            programChoices,
            defaultDurationMinutes,
            defaultDayWindowStart: teacherAvailabilityService.SLOT_DAY_WINDOW_DEFAULT_START,
            defaultDayWindowEnd: teacherAvailabilityService.SLOT_DAY_WINDOW_DEFAULT_END,
            canManageProgramQualifiedTeachers
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error?.message || 'Unable to load program choices.'
        });
    }
}

async function getTeacherProgramQualifiedTeachers(req, res) {
    try {
        const activeOrgId = getActiveScheduleOrgId(req.user);
        if (!activeOrgId) {
            return res.status(400).json({ status: 'error', message: 'Active organization is required.' });
        }
        const programId = String(req.query?.programId || '').trim();
        if (!programId) {
            return res.status(400).json({ status: 'error', message: 'programId is required.' });
        }
        let departmentId = String(req.query?.departmentId || '').trim();
        if (!departmentId) {
            const program = await schoolDataService.getDataById('programs', programId, req.user);
            departmentId = String(program?.departmentId || '').trim();
        }
        const items = await programQualifiedTeachersPersistenceService.listQualifiedTeachersForProgram({
            reqUser: req.user,
            orgId: activeOrgId,
            programId,
            departmentId,
            checkStartDate: String(req.query?.checkStartDate || '').trim(),
            checkEndDate: String(req.query?.checkEndDate || '').trim()
        });
        const canManage = await programQualifiedTeachersPersistenceService
            .canManageProgramQualifiedTeachers(req.user);
        return res.json({
            status: 'success',
            programId,
            departmentId,
            canManageProgramQualifiedTeachers: canManage,
            items
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error?.message || 'Unable to load qualified teachers.'
        });
    }
}

async function putTeacherProgramQualifiedTeachers(req, res) {
    try {
        const canManage = await programQualifiedTeachersPersistenceService
            .canManageProgramQualifiedTeachers(req.user);
        if (!canManage) {
            return res.status(403).json({
                status: 'error',
                message: 'You do not have permission to manage program qualified teachers.'
            });
        }
        const activeOrgId = getActiveScheduleOrgId(req.user);
        if (!activeOrgId) {
            return res.status(400).json({ status: 'error', message: 'Active organization is required.' });
        }
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const programId = String(body.programId || '').trim();
        let departmentId = String(body.departmentId || '').trim();
        if (!programId) {
            return res.status(400).json({ status: 'error', message: 'programId is required.' });
        }
        if (!departmentId) {
            const program = await schoolDataService.getDataById('programs', programId, req.user);
            departmentId = String(program?.departmentId || '').trim();
        }
        const result = await programQualifiedTeachersPersistenceService.saveQualifiedTeachersForProgram({
            reqUser: req.user,
            orgId: activeOrgId,
            programId,
            departmentId,
            qualifiedTeachers: body.qualifiedTeachers,
            partialSave: body.partialSave === true
        });
        return res.json({
            status: 'success',
            message: 'Qualified teachers saved.',
            ...result
        });
    } catch (error) {
        const details = Array.isArray(error?.details)
            ? error.details.map((row) => String(row || '').trim()).filter(Boolean)
            : [];
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error?.message || 'Unable to save qualified teachers.',
            errors: details.length ? details : undefined
        });
    }
}

async function postTeacherProgramSlotAvailability(req, res) {
    try {
        const activeOrgId = getActiveScheduleOrgId(req.user);
        if (!activeOrgId) {
            return res.status(400).json({ status: 'error', message: 'Active organization is required.' });
        }
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        let weekdays = body.weekdays;
        if (typeof weekdays === 'string' && weekdays.trim()) {
            try {
                weekdays = JSON.parse(weekdays);
            } catch (_) {
                weekdays = weekdays.split(/[,;\s]+/).filter(Boolean);
            }
        }
        const limitModeRaw = String(body.limitMode || '').trim().toLowerCase();
        const limitMode = limitModeRaw === 'count' ? 'count' : 'endDate';
        const result = await teacherAvailabilityService.evaluateTeachersProgramSlotAvailability({
            orgId: activeOrgId,
            programId: String(body.programId || '').trim(),
            departmentId: String(body.departmentId || '').trim(),
            startDate: String(body.startDate || '').trim(),
            endDate: String(body.endDate || '').trim(),
            limitMode,
            sessionCount: body.sessionCount,
            skipHolidays: body.skipHolidays,
            weekdays,
            startTime: String(body.startTime || '').trim(),
            durationMinutes: body.durationMinutes,
            dayWindowStart: String(body.dayWindowStart || '').trim(),
            dayWindowEnd: String(body.dayWindowEnd || '').trim(),
            reqUser: req.user
        });
        return res.json({ status: 'success', ...result });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error?.message || 'Unable to evaluate teacher availability.'
        });
    }
}

module.exports = {
    showSchedulePage,
    requireMasterScheduleCreateClassFromTemplate,
    getScheduleViewerPreferences,
    saveScheduleViewerPreferences,
    getPersonScheduleNote,
    savePersonScheduleNote,
    showMySchedulePage,
    getMyScheduleData,
    getScheduleHolidayDatesInRange,
    getPersonSchedule,
    getPersonScheduleSessionManagement,
    getPersonScheduleVersion,
    postScheduleViewerRefreshSessions,
    pickerSchoolSchedulePersons,
    listActiveTeacherSchedulePersons,
    getTeacherProgramSlotAvailabilityBootstrap,
    getMasterScheduleSessionCreatorBootstrap,
    postMasterScheduleSessionCreatorClasses,
    postMasterScheduleSessionCreatorPreflight,
    postMasterScheduleSessionCreatorExecute,
    getTeacherProgramQualifiedTeachers,
    putTeacherProgramQualifiedTeachers,
    postTeacherProgramSlotAvailability,
    listInstructorClassesForSchedule,
    getSessionAttendanceList,
    getSessionEnrollmentList,
    postCommitStagedSessions,
    postCommitStagedSessionsPrecheck,
    postValidatePendingEnrollmentsCommit,
    postExecutePendingEnrollmentsCommit,
    getEnrollStudentsProgramChoices,
    postEnrollStudentsPrepare,
    postEnrollStudentsOneOnOneStagingEval,
    postEnrollStudentsAttachSessions,
    postMoveSessionsPreview,
    postMoveSessionsApply,
    postOneOnOneEnrollmentScope,
    postOneOnOneEnrollmentShiftStartPreview,
    postOneOnOneEnrollmentShiftStartApply,
    postOneOnOneEnrollmentTransferPreview,
    postOneOnOneEnrollmentTransferApply,
    postOneOnOneEnrollmentDeletePreview,
    postOneOnOneEnrollmentDeleteApply,
    postManageEnrollmentsList,
    getManageEnrollmentFunderOptions,
    postMergeSessionsPreview,
    postMergeSessionsApply,
    postTakeOverSessionsPreview,
    postTakeOverSessionsApply,
    postUndoTakeOverSessionsPreview,
    postUndoTakeOverSessionsApply,
    postAddCoTeacherPreview,
    postAddCoTeacherApply,
    postEnrollStudentsSessionCapacityCheck,
    postEnrollStudentsStudentPickerExclusions,
    postEnrollStudentsProgramRegistrations,
    postEnrollStudentsProgramRegistrationFinalize,
    postEnrollStudentsProgramRegistrationsAutoEnsure,
    postBulkDeleteSessionsPreview,
    postBulkDeleteSessions,
    getSessionManagementPolicy,
    postBulkUpdateClassSessionSchedule,
    postUpdateClassSessionSchedule,
    postUpdateClassSessionStatus,
    postUpdateWorkSessionSchedule,
    postRelocateWorkSessionAssigneeSchedule,
    postRemoveWorkSessionAssigneeFromSchedule,
    postBulkUpdateWorkSessionAssigneeTiming,
    getManageActivitiesPersonSummary,
    getManageActivitiesActivityOptions,
    postManageActivitiesAddAssigneePreview,
    postManageActivitiesAddAssigneeSaveDraft,
    showGlobalSchedulePage,
    getGlobalSchedule,
    buildScheduleViewerAccess,
    buildSchoolSchedulePersonPickerRows,
    buildReportAssignmentListScope,
    buildReportTemplateListScope,
    enrichReportTemplateTitleMap,
    isReadableReportTitle,
    isTeacherAssignedOnReportAssignment,
    resolveReportTemplateTitle,
    filterEventsWithCasesIfRequested,
    buildEventsForPersonAndRange,
    buildPersonScheduleEventsForSessions,
    buildScheduleEventsFingerprint,
    filterScheduleEventsForRole,
    summarizeEvents,
    summarizeTimesheetHoursForEvents,
    getScheduleEventHourCategoryLabels,
    resolveClassSessionSchedulePolicy,
    resolveClassSessionScheduleHours,
    doesScheduleEventCountTowardHours,
    doesScheduleEventBlockConflicts,
    markOverlappingEvents,
    isAllowedMergedSessionOverlap,
    buildActiveClassesForSchedulePerson,
    collectClassIdsWithSessionsInEvents,
    isActiveClassForSchedulePicker,
    isEnrollmentPeriodEligibleForScheduleSession,
    enrollmentPeriodOverlapsScheduleRange,
    collectClassIdsFromTeacherIndexForRange,
    collectClassIdsFromTeacherIndex,
    collectClassIdsWithSessionDeliveryInRange,
    shouldUseOrgScopeDeliveryClassDiscovery,
    hasSessionDeliveryMatch,
    runWithConcurrency,
    readEmbeddedClassSessions,
    resolveClassSessionsForScheduleScan,
    createPersonScheduleBuildTimer
};

