const schoolDataService = require('./schoolDataService');
const schoolIdentityLookupService = require('./schoolIdentityLookupService');
const { requireCoreModule } = require('./schoolCoreContracts');
const dataServiceGlobal = requireCoreModule('MVC/services/dataService');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const sessionStatusPolicyService = require('./sessionStatusPolicyService');
const leaveRequestService = require('./leaveRequestService');
const classEnrollmentReadService = require('./classEnrollmentReadService');
const classEnrollmentSessionApplicabilityService = require('./classEnrollmentSessionApplicabilityService');
const reportRuleEngineService = require('./reportRuleEngineService');
const attendanceMatrixMetricsService = require('./attendanceMatrixMetricsService');
const attendanceMatrixPolicyModel = require('../../models/school/attendanceMatrixPolicyModel');
const {
  getPrefillValue,
  normalizePrefillKey,
  stableValueToken
} = require('./reportPrefillKeyUtils');
const gradebookSkillCatalogService = require('./gradebookSkillCatalogService');
const gradebookWeightService = require('./gradebookWeightService');
const reportFunderDocxService = require('./reportFunderDocxService');
const studentClaimNumberService = require('./studentClaimNumberService');
const sessionGradebookMakeupService = require('./sessionGradebookMakeupService');
const reportExportBatchCacheService = require('./reportExportBatchCacheService');
const studentPunctualityMetricsService = require('./studentPunctualityMetricsService');
const reportAssignmentModel = require('../../models/school/reportAssignmentModel');

const STUDENT_PHONE_TYPES = Object.freeze(['mobile', 'home', 'work', 'other']);
const STUDENT_PHONE_TYPE_LABELS = Object.freeze({
  mobile: 'Mobile',
  home: 'Home',
  work: 'Work',
  other: 'Other'
});
const DOCUMENTED_STUDENT_PHONE_SLOTS = 5;
const STUDENT_PHONE_PREFILL_KEY_PATTERNS = Object.freeze([
  /^student_phone_\d+$/,
  /^student_phone_\d+_label$/,
  /^student_phone_\d+_type$/,
  /^student_phone_\d+_(area|part_a|part_b)$/,
  /^student_phone_(mobile|home|work|other)$/,
  /^student_phone_(mobile|home|work|other)_label$/
]);

/**
 * PREFILL_CATALOG - Curated list of template variable keys available for report prefill.
 * 
 * KEY BEHAVIOR & SCOPE:
 * - `common`: Available for all report types (class-scope and each-student-scope)
 * - `classOnly`: Behave differently depending on assignment.reportScope:
 *     * class-scope reports: Aggregate counts (e.g., class_attendance_present = total present count)
 *     * each-student-scope reports: Student-specific metrics (e.g., class_attendance_present = Attendance Matrix % for that student).
 *       Prefer binding form fields to student_attendance_span_percent; class_attendance_present is a legacy/export mirror on each-student reports.
 * - `studentOnly`: Only available for each-student-scope reports; populated for target student
 * - `gradebookPeriodClass` / `gradebookPeriodStudent`: Period-based grade aggregates
 * - `gradebookPeriodSkillsClass` / `gradebookPeriodSkillsStudent`: Per-skill grade aggregates in report period
 * - `examPeriodClass` / `examPeriodStudent`: Period-based exam stats
 * 
 * CRITICAL NOTES:
 * - Attendance Matrix percent excludes unmarked sessions by default; N/A is excluded
 * - All keys must be produced by buildPrefillSnapshot(); audit test verifies this
 * - Keys are validated at template save-time via validateTemplatePrefillKeys()
 * - Type conversion applied at runtime (checkbox to boolean, number to finite)
 * - Braced keys {{key}} normalized to bare keys at save time
 */
const OVERALL_ATTENDANCE_DAY_COUNT = 31;

function formatOverallAttendanceDayIndex(dayNo) {
  return String(dayNo).padStart(2, '0');
}

function buildOverallAttendanceDayCatalogEntries() {
  const rows = [];
  for (let dayNo = 1; dayNo <= OVERALL_ATTENDANCE_DAY_COUNT; dayNo += 1) {
    const suffix = formatOverallAttendanceDayIndex(dayNo);
    rows.push(
      Object.freeze({
        key: `attendance_day_${suffix}`,
        label: `Attendance Day ${dayNo}`,
        description: `Fixed overall-attendance row ${dayNo} day number.`
      }),
      Object.freeze({
        key: `attendance_presence_${suffix}`,
        label: `Attendance Presence ${dayNo}`,
        description: `Y/N presence value for fixed overall-attendance row ${dayNo}.`
      }),
      Object.freeze({
        key: `attendance_note_${suffix}`,
        label: `Attendance Note ${dayNo}`,
        description: `Readable attendance note for fixed overall-attendance row ${dayNo}.`
      })
    );
  }
  return rows;
}

const PREFILL_CATALOG = Object.freeze({
  common: Object.freeze([
    Object.freeze({ key: 'teacher_id', label: 'Teacher ID', description: 'Teacher person id assigned to this report instance.' }),
    Object.freeze({ key: 'teacher_name', label: 'Teacher Name', description: 'Teacher full name when available.' }),
    Object.freeze({ key: 'class_id', label: 'Class ID', description: 'Class identifier.' }),
    Object.freeze({ key: 'class_name', label: 'Class Name', description: 'Class title.' }),
    Object.freeze({ key: 'report_org_id', label: 'Report Organization ID', description: 'Organization id used for this report context.' }),
    Object.freeze({ key: 'report_org_name', label: 'Report Organization Name', description: 'Organization name used for this report context.' }),
    Object.freeze({ key: 'report_date', label: 'Report Date', description: 'Current date when report is generated/refreshed.' }),
    Object.freeze({ key: 'report_period_start_date', label: 'Report Period Start Date', description: 'Start date for report period-based calculations.' }),
    Object.freeze({ key: 'report_period_due_date', label: 'Report Period Due Date', description: 'End date for report period-based calculations.' }),
    Object.freeze({ key: 'report_period_days', label: 'Report Period Days', description: 'Total number of days in report period (inclusive).' }),
    Object.freeze({ key: 'report_period_month_name', label: 'Report Period Month Name', description: 'Month name for the report period start date (for WCB attendance forms).' }),
    Object.freeze({ key: 'session_id', label: 'Session ID', description: 'Selected session id (if available).' }),
    Object.freeze({ key: 'session_date', label: 'Session Date', description: 'Selected session date.' }),
    Object.freeze({ key: 'session_start_time', label: 'Session Start Time', description: 'Selected session start time.' }),
    Object.freeze({ key: 'session_end_time', label: 'Session End Time', description: 'Selected session end time.' })
  ]),
  classOnly: Object.freeze([
    Object.freeze({ key: 'class_attendance_total', label: 'Class Attendance Total', description: 'Class session roster count, or report-period session count for each-student reports.' }),
    Object.freeze({ key: 'class_attendance_present', label: 'Class Attendance Present', description: 'Class present count, or Attendance Matrix percent for each-student report periods.' }),
    Object.freeze({ key: 'class_attendance_late', label: 'Class Attendance Late', description: 'Class late count, or report-period late count for each-student reports.' }),
    Object.freeze({ key: 'class_attendance_excused', label: 'Class Attendance Excused', description: 'Class excused count, or report-period excused count for each-student reports.' }),
    Object.freeze({ key: 'class_attendance_absent', label: 'Class Attendance Absent', description: 'Class absent-like count (absent + ACF), or missing/absent report-period session count for each-student reports.' }),
    Object.freeze({ key: 'class_attendance_acf', label: 'Class Attendance ACF', description: 'Class Absent Camera Off (ACF) count. Also included in class_attendance_absent.' }),
    Object.freeze({ key: 'class_attendance_na', label: 'Class Attendance N/A', description: 'Class not-applicable count, or report-period N/A count for each-student reports.' }),
    Object.freeze({ key: 'class_attendance_span_sessions', label: 'Class Attendance Span Sessions', description: 'Number of sessions in the report period.' }),
    Object.freeze({ key: 'class_attendance_span_unique_students', label: 'Class Attendance Span Unique Students', description: 'Unique students observed across sessions in the report period.' }),
    Object.freeze({ key: 'class_attendance_span_total', label: 'Class Attendance Span Total', description: 'Total attendance rows across sessions in the report period.' }),
    Object.freeze({ key: 'class_attendance_span_present', label: 'Class Attendance Span Present', description: 'Present count across report-period sessions.' }),
    Object.freeze({ key: 'class_attendance_span_late', label: 'Class Attendance Span Late', description: 'Late count across report-period sessions.' }),
    Object.freeze({ key: 'class_attendance_span_excused', label: 'Class Attendance Span Excused', description: 'Excused count across report-period sessions.' }),
    Object.freeze({ key: 'class_attendance_span_absent', label: 'Class Attendance Span Absent', description: 'Absent-like count (absent + ACF) across report-period sessions.' }),
    Object.freeze({ key: 'class_attendance_span_acf', label: 'Class Attendance Span ACF', description: 'Absent Camera Off (ACF) count across report-period sessions. Also included in class_attendance_span_absent.' }),
    Object.freeze({ key: 'class_attendance_span_na', label: 'Class Attendance Span N/A', description: 'Not-applicable count across report-period sessions, excluded from attendance percent.' }),
    Object.freeze({ key: 'class_attendance_span_percent', label: 'Class Attendance Span Percent', description: 'Computed attendance percentage across report-period sessions.' })
  ]),
  gradebookPeriodClass: Object.freeze([
    Object.freeze({ key: 'class_gradebook_period_sessions_count', label: 'Class Gradebook Period Sessions', description: 'Sessions in the report period (excludes sessions excluded from attendance matrix policy).' }),
    Object.freeze({ key: 'class_gradebook_period_activity_count', label: 'Class Gradebook Period Activities', description: 'Gradebook + quiz + in-session assignment columns in that period.' }),
    Object.freeze({ key: 'class_gradebook_period_avg_percent', label: 'Class Gradebook Period Avg %', description: 'Weighted average percent: sum of earned points divided by sum of activity total points (included, scored, non-absent cells).' }),
    Object.freeze({ key: 'class_gradebook_period_points_earned', label: 'Class Gradebook Period Points Earned', description: 'Sum of raw scores (non-absent, numeric) for counted activities.' }),
    Object.freeze({ key: 'class_gradebook_period_points_possible', label: 'Class Gradebook Period Points Possible', description: 'Sum of max points for those cells.' })
  ]),
  examPeriodClass: Object.freeze([
    Object.freeze({ key: 'class_exam_period_assignment_count', label: 'Class Exam Period Assignments', description: 'Exam assignments for this class with window overlapping report period.' }),
    Object.freeze({ key: 'class_exam_period_graded_count', label: 'Class Exam Period Graded', description: 'Graded assignments in that set.' }),
    Object.freeze({ key: 'class_exam_period_submitted_count', label: 'Class Exam Period Submitted', description: 'Submitted, auto-submitted, or graded in that set.' }),
    Object.freeze({ key: 'class_exam_period_avg_percent', label: 'Class Exam Period Avg %', description: 'Average percentageComputed for submitted/auto-submitted/graded rows (numeric).' })
  ]),
  studentOnly: Object.freeze([
    Object.freeze({ key: 'student_id', label: 'Student ID', description: 'Student person id for student-target reports.' }),
    Object.freeze({ key: 'student_record_id', label: 'Student Record ID', description: 'Student record id from school/student registry.' }),
    Object.freeze({ key: 'student_local_id', label: 'Student Local ID', description: 'Student local id in the organization/school.' }),
    Object.freeze({ key: 'student_org_id', label: 'Student Org ID', description: 'Organization id on the student registry record.' }),
    Object.freeze({ key: 'student_org_name', label: 'Student Org Name', description: 'Organization name on the student registry record.' }),
    Object.freeze({ key: 'student_org_member_role', label: 'Student Org Member Role', description: 'Role of the student in the organization membership list.' }),
    Object.freeze({ key: 'student_org_member_status', label: 'Student Org Member Status', description: 'Membership status of the student in the organization.' }),
    Object.freeze({ key: 'student_first_name', label: 'Student First Name', description: 'Student first name from person profile.' }),
    Object.freeze({ key: 'student_middle_name', label: 'Student Middle Name', description: 'Student middle name from person profile.' }),
    Object.freeze({ key: 'student_last_name', label: 'Student Last Name', description: 'Student last name from person profile.' }),
    Object.freeze({ key: 'student_full_name', label: 'Student Full Name', description: 'Student full name from person profile.' }),
    Object.freeze({ key: 'student_names_initial', label: 'Student Names Initial', description: 'Middle initial when present; otherwise first and last name initials (for WCB PDF Initial field).' }),
    Object.freeze({ key: 'student_full_name_initial', label: 'Student Full Name Initial', description: 'Initials from student full name (first letter of each word).' }),
    Object.freeze({ key: 'student_preferred_name', label: 'Student Preferred Name', description: 'Student preferred display name.' }),
    Object.freeze({ key: 'student_active', label: 'Student Active', description: 'Whether student person profile is active.' }),
    Object.freeze({ key: 'student_gender', label: 'Student Gender', description: 'Student gender from person profile.' }),
    Object.freeze({ key: 'student_date_of_birth', label: 'Student Date Of Birth', description: 'Student date of birth from person profile.' }),
    Object.freeze({ key: 'student_email', label: 'Student Email', description: 'Primary student email address.' }),
    Object.freeze({ key: 'student_phone', label: 'Student Phone', description: 'Primary student phone number.' }),
    ...buildStudentPhoneCatalogEntries(),
    Object.freeze({ key: 'student_avatar_url', label: 'Student Avatar URL', description: 'Avatar/profile image URL on person record.' }),
    Object.freeze({ key: 'student_person_notes', label: 'Student Person Notes', description: 'Notes from person profile.' }),
    Object.freeze({ key: 'student_address_line1', label: 'Student Address Line 1', description: 'Student address line 1.' }),
    Object.freeze({ key: 'student_address_line2', label: 'Student Address Line 2', description: 'Student address line 2.' }),
    Object.freeze({ key: 'student_city', label: 'Student City', description: 'Student city.' }),
    Object.freeze({ key: 'student_province', label: 'Student Province', description: 'Student province/state.' }),
    Object.freeze({ key: 'student_postal_code', label: 'Student Postal Code', description: 'Student postal/zip code.' }),
    Object.freeze({ key: 'student_country', label: 'Student Country', description: 'Student country.' }),
    Object.freeze({ key: 'student_enrollment_date', label: 'Student Enrollment Date', description: 'Enrollment date from student registry.' }),
    Object.freeze({ key: 'student_country_of_origin', label: 'Student Country Of Origin', description: 'Student country of origin from school registry.' }),
    Object.freeze({ key: 'student_fee_category', label: 'Student Fee Category', description: 'Student fee category from school registry.' }),
    Object.freeze({ key: 'student_academic_status', label: 'Student Academic Status', description: 'Student academic status from school registry.' }),
    Object.freeze({ key: 'student_sending_organization', label: 'Student Sending Organization', description: 'Sending organization from student registry.' }),
    Object.freeze({ key: 'student_funder_organization', label: 'Student Funder Organization', description: 'Funder organization from student registry.' }),
    Object.freeze({ key: 'student_funder_account_id', label: 'Student Funder Account ID', description: 'Funder account id from student registry.' }),
    Object.freeze({ key: 'student_student_account_id', label: 'Student Account ID', description: 'Student account id from student registry.' }),
    Object.freeze({ key: 'student_id_at_funder', label: 'Student ID At Funder', description: 'Student id at funder from student registry, or enrollment claim number when set on the overlapping enrollment period.' }),
    Object.freeze({ key: 'enrollment_claim_number', label: 'Enrollment Claim Number', description: 'Claim number from the class enrollment period overlapping the report window.' }),
    Object.freeze({ key: 'student_self_fund', label: 'Student Self Fund', description: 'Whether student is self funded.' }),
    Object.freeze({ key: 'student_funder_note', label: 'Student Funder Note', description: 'Funder note from student registry.' }),
    Object.freeze({ key: 'student_record_notes', label: 'Student Record Notes', description: 'Notes from student registry record.' }),
    Object.freeze({ key: 'student_attendance_total_sessions', label: 'Student Attendance Total Sessions', description: 'Total tracked sessions for this student.' }),
    Object.freeze({ key: 'student_attendance_present', label: 'Student Attendance Present', description: 'Present session count for this student within the report period (each-student reports).' }),
    Object.freeze({ key: 'student_attendance_late', label: 'Student Attendance Late', description: 'Count of late sessions for this student.' }),
    Object.freeze({ key: 'student_attendance_excused', label: 'Student Attendance Excused', description: 'Count of excused sessions for this student.' }),
    Object.freeze({ key: 'student_attendance_absent', label: 'Student Attendance Absent', description: 'Count of absent-like sessions (absent + ACF) for this student.' }),
    Object.freeze({ key: 'student_attendance_acf', label: 'Student Attendance ACF', description: 'Count of Absent Camera Off (ACF) sessions for this student. Also included in student_attendance_absent.' }),
    Object.freeze({ key: 'student_attendance_na', label: 'Student Attendance N/A', description: 'Count of not-applicable sessions for this student.' }),
    Object.freeze({ key: 'student_attendance_percent', label: 'Student Attendance Percent', description: 'Computed attendance percentage.' }),
    Object.freeze({ key: 'student_late_minutes', label: 'Student Late Minutes', description: 'Accumulated late minutes for this student.' }),
    Object.freeze({ key: 'student_early_leave_minutes', label: 'Student Early Leave Minutes', description: 'Accumulated early-leave minutes for this student.' }),
    Object.freeze({ key: 'student_late_excused_sessions', label: 'Student Late Excused Sessions', description: 'Sessions where late-arrival minutes were marked excused.' }),
    Object.freeze({ key: 'student_late_excused_minutes', label: 'Student Late Excused Minutes', description: 'Late-arrival minutes marked excused.' }),
    Object.freeze({ key: 'student_early_leave_excused_sessions', label: 'Student Early Leave Excused Sessions', description: 'Sessions where early-leave minutes were marked excused.' }),
    Object.freeze({ key: 'student_early_leave_excused_minutes', label: 'Student Early Leave Excused Minutes', description: 'Early-leave minutes marked excused.' }),
    Object.freeze({ key: 'student_attendance_span_total_sessions', label: 'Student Attendance Span Total Sessions', description: 'Total sessions for this student within report period.' }),
    Object.freeze({ key: 'student_attendance_span_present', label: 'Student Attendance Span Present', description: 'Present count for this student within report period.' }),
    Object.freeze({ key: 'student_attendance_span_late', label: 'Student Attendance Span Late', description: 'Late count for this student within report period.' }),
    Object.freeze({ key: 'student_attendance_span_excused', label: 'Student Attendance Span Excused', description: 'Excused count for this student within report period.' }),
    Object.freeze({ key: 'student_attendance_span_absent', label: 'Student Attendance Span Absent', description: 'Absent-like count (absent + ACF) for this student within report period.' }),
    Object.freeze({ key: 'student_attendance_span_acf', label: 'Student Attendance Span ACF', description: 'Absent Camera Off (ACF) count for this student within report period. Also included in student_attendance_span_absent.' }),
    Object.freeze({ key: 'student_attendance_span_na', label: 'Student Attendance Span N/A', description: 'Not-applicable count for this student within report period, excluded from attendance percent.' }),
    Object.freeze({ key: 'student_attendance_span_percent', label: 'Student Attendance Span Percent', description: 'Attendance percentage for this student within report period.' }),
    Object.freeze({ key: 'student_attendance_span_late_minutes', label: 'Student Attendance Span Late Minutes', description: 'Late minutes for this student within report period.' }),
    Object.freeze({ key: 'student_attendance_span_early_leave_minutes', label: 'Student Attendance Span Early Leave Minutes', description: 'Early-leave minutes for this student within report period.' }),
    Object.freeze({ key: 'student_attendance_span_late_excused_sessions', label: 'Student Attendance Span Late Excused Sessions', description: 'Report-period sessions where late-arrival minutes were marked excused.' }),
    Object.freeze({ key: 'student_attendance_span_late_excused_minutes', label: 'Student Attendance Span Late Excused Minutes', description: 'Report-period late-arrival minutes marked excused.' }),
    Object.freeze({ key: 'student_attendance_span_early_leave_excused_sessions', label: 'Student Attendance Span Early Leave Excused Sessions', description: 'Report-period sessions where early-leave minutes were marked excused.' }),
    Object.freeze({ key: 'student_attendance_span_early_leave_excused_minutes', label: 'Student Attendance Span Early Leave Excused Minutes', description: 'Report-period early-leave minutes marked excused.' }),
    Object.freeze({ key: 'student_punctuality_span_attended_sessions', label: 'Student Punctuality Span Attended Sessions', description: 'Attended sessions used for punctuality within report period.' }),
    Object.freeze({ key: 'student_punctuality_span_on_time_sessions', label: 'Student Punctuality Span On-Time Sessions', description: 'Attended sessions with no late arrival and no left-early minutes within report period.' }),
    Object.freeze({ key: 'student_punctuality_span_late_sessions', label: 'Student Punctuality Span Late Sessions', description: 'Attended sessions with late-arrival minutes within report period.' }),
    Object.freeze({ key: 'student_punctuality_span_left_early_sessions', label: 'Student Punctuality Span Left-Early Sessions', description: 'Attended sessions with left-early minutes within report period.' }),
    Object.freeze({ key: 'student_punctuality_span_late_minutes', label: 'Student Punctuality Span Late Minutes', description: 'Total late-arrival minutes across attended sessions within report period.' }),
    Object.freeze({ key: 'student_punctuality_span_left_early_minutes', label: 'Student Punctuality Span Left-Early Minutes', description: 'Total left-early minutes across attended sessions within report period.' }),
    Object.freeze({ key: 'student_punctuality_span_late_excused_sessions', label: 'Student Punctuality Span Late Excused Sessions', description: 'Attended sessions with excused late-arrival minutes within report period.' }),
    Object.freeze({ key: 'student_punctuality_span_late_excused_minutes', label: 'Student Punctuality Span Late Excused Minutes', description: 'Excused late-arrival minutes within report period.' }),
    Object.freeze({ key: 'student_punctuality_span_left_early_excused_sessions', label: 'Student Punctuality Span Left-Early Excused Sessions', description: 'Attended sessions with excused left-early minutes within report period.' }),
    Object.freeze({ key: 'student_punctuality_span_left_early_excused_minutes', label: 'Student Punctuality Span Left-Early Excused Minutes', description: 'Excused left-early minutes within report period.' }),
    Object.freeze({ key: 'student_punctuality_span_total_issue_sessions', label: 'Student Punctuality Span Total Issue Sessions', description: 'Attended sessions with either late-arrival or left-early minutes within report period.' }),
    Object.freeze({ key: 'student_punctuality_span_percent', label: 'Student Punctuality Span Percent', description: 'On-time percentage across attended sessions within report period.' }),
    Object.freeze({ key: 'student_punctuality_span_label', label: 'Student Punctuality Span Label', description: 'Readable punctuality label for the report period.' }),
    Object.freeze({ key: 'student_session_rating_span_rated_sessions', label: 'Student Session Rating Span Rated Sessions', description: 'Attended sessions used for session rating averages within report period.' }),
    Object.freeze({ key: 'student_session_rating_span_class_effort_percent', label: 'Student Session Rating Span Class Effort %', description: 'Average class effort rating across attended sessions within report period.' }),
    Object.freeze({ key: 'student_session_rating_span_class_participation_percent', label: 'Student Session Rating Span Class Participation %', description: 'Average class participation rating across attended sessions within report period.' }),
    Object.freeze({ key: 'student_session_rating_span_respects_teachers_percent', label: 'Student Session Rating Span Respects The Teachers %', description: 'Average respects-the-teachers rating across attended sessions within report period.' }),
    Object.freeze({ key: 'student_session_rating_span_respects_students_percent', label: 'Student Session Rating Span Treats Other Students With Respect %', description: 'Average treats-other-students-with-respect rating across attended sessions within report period.' }),
    ...buildOverallAttendanceDayCatalogEntries(),
    Object.freeze({ key: 'CLB_goal_listening', label: 'CLB Goal Listening', description: 'CLB goal for listening from the latest student profile history entry on or before the report due date.' }),
    Object.freeze({ key: 'CLB_goal_speaking', label: 'CLB Goal Speaking', description: 'CLB goal for speaking from the latest student profile history entry on or before the report due date.' }),
    Object.freeze({ key: 'CLB_goal_reading', label: 'CLB Goal Reading', description: 'CLB goal for reading from the latest student profile history entry on or before the report due date.' }),
    Object.freeze({ key: 'CLB_goal_writing', label: 'CLB Goal Writing', description: 'CLB goal for writing from the latest student profile history entry on or before the report due date.' }),
    Object.freeze({ key: 'CLB_current_listening', label: 'CLB Current Listening', description: 'Current CLB level for listening from the latest student profile history entry on or before the report due date.' }),
    Object.freeze({ key: 'CLB_current_speaking', label: 'CLB Current Speaking', description: 'Current CLB level for speaking from the latest student profile history entry on or before the report due date.' }),
    Object.freeze({ key: 'CLB_current_reading', label: 'CLB Current Reading', description: 'Current CLB level for reading from the latest student profile history entry on or before the report due date.' }),
    Object.freeze({ key: 'CLB_current_writing', label: 'CLB Current Writing', description: 'Current CLB level for writing from the latest student profile history entry on or before the report due date.' }),
    Object.freeze({ key: 'CLB_latest_recorded_at', label: 'CLB Latest Recorded Date', description: 'Recorded date of the latest CLB history entry on or before the report due date.' }),
    Object.freeze({ key: 'CLB_latest_result_recorded_at', label: 'CLB Latest Result Recorded Date', description: 'Result recorded date on that CLB history entry (use with report_period_due_date to decide whether CLB_result_* values were known for the report period).' }),
    Object.freeze({ key: 'CLB_result_listening', label: 'CLB Result Listening', description: 'CLB result for listening from the latest student profile history entry on or before the report due date.' }),
    Object.freeze({ key: 'CLB_result_speaking', label: 'CLB Result Speaking', description: 'CLB result for speaking from the latest student profile history entry on or before the report due date.' }),
    Object.freeze({ key: 'CLB_result_reading', label: 'CLB Result Reading', description: 'CLB result for reading from the latest student profile history entry on or before the report due date.' }),
    Object.freeze({ key: 'CLB_result_writing', label: 'CLB Result Writing', description: 'CLB result for writing from the latest student profile history entry on or before the report due date.' })
  ]),
  gradebookPeriodStudent: Object.freeze([
    Object.freeze({ key: 'student_gradebook_period_activity_count', label: 'Student Gradebook Period Activities', description: 'Include-in-grade activities in period where student not absent and has a score.' }),
    Object.freeze({ key: 'student_gradebook_period_avg_percent', label: 'Student Gradebook Period Avg %', description: 'Weighted average percent: earned points divided by possible points on included activities (not absent).' }),
    Object.freeze({ key: 'student_gradebook_period_points_earned', label: 'Student Gradebook Period Points Earned', description: 'Sum of raw scores.' }),
    Object.freeze({ key: 'student_gradebook_period_points_possible', label: 'Student Gradebook Period Points Possible', description: 'Sum of activity totals.' })
  ]),
  examPeriodStudent: Object.freeze([
    Object.freeze({ key: 'student_exam_period_assignment_count', label: 'Student Exam Period Assignments', description: 'This student\'s exam rows overlapping report period.' }),
    Object.freeze({ key: 'student_exam_period_graded_count', label: 'Student Exam Period Graded', description: 'Graded count in period.' }),
    Object.freeze({ key: 'student_exam_period_avg_percent', label: 'Student Exam Period Avg %', description: 'Average percentage (submitted, auto-submitted, or graded).' }),
    Object.freeze({ key: 'student_exam_period_total_score', label: 'Student Exam Period Total Score', description: 'Sum of scoreComputed.' }),
    Object.freeze({ key: 'student_exam_period_total_max_score', label: 'Student Exam Period Total Max Score', description: 'Sum of maxScoreComputed.' })
  ])
});

function buildStudentPhoneCatalogEntries() {
  const entries = [
    Object.freeze({
      key: 'student_phones',
      label: 'Student Phones',
      description: 'Array of {type, label, number, isPrimary} for all phones on the student person profile.'
    }),
    Object.freeze({
      key: 'student_phones_list',
      label: 'Student Phones List',
      description: 'Readable list like "Mobile: 555-0100; Home: 555-0200".'
    })
  ];
  for (let slot = 1; slot <= DOCUMENTED_STUDENT_PHONE_SLOTS; slot += 1) {
    entries.push(Object.freeze({
      key: `student_phone_${slot}`,
      label: `Student Phone ${slot}`,
      description: `Phone number ${slot} from the person profile (by saved order).`
    }));
    entries.push(Object.freeze({
      key: `student_phone_${slot}_label`,
      label: `Student Phone ${slot} Label`,
      description: `Label for phone ${slot} (Mobile, Home, Work, Other).`
    }));
    entries.push(Object.freeze({
      key: `student_phone_${slot}_type`,
      label: `Student Phone ${slot} Type`,
      description: `Raw type token for phone ${slot} (mobile, home, work, other).`
    }));
  }
  STUDENT_PHONE_TYPES.forEach((type) => {
    const label = STUDENT_PHONE_TYPE_LABELS[type] || type;
    entries.push(Object.freeze({
      key: `student_phone_${type}`,
      label: `Student ${label} Phone`,
      description: `First ${label.toLowerCase()} phone number on the person profile.`
    }));
    entries.push(Object.freeze({
      key: `student_phone_${type}_label`,
      label: `Student ${label} Phone Label`,
      description: `Label for the first ${label.toLowerCase()} phone (usually "${label}").`
    }));
  });
  return entries;
}

function buildGradebookSkillPrefillCatalogEntries() {
  const classEntries = [];
  const studentEntries = [];
  const metrics = [
    {
      suffix: 'activity_count',
      label: 'Activities',
      classDescription: 'Scored gradebook cells tagged with this skill in the report period.',
      studentDescription: 'Gradebook activities tagged with this skill where the student has a counted score.'
    },
    {
      suffix: 'avg_percent',
      label: 'Avg %',
      classDescription: 'Mean percentage over scored, non-absent cells for this skill.',
      studentDescription: 'Average percent on counted activities for this skill.'
    },
    {
      suffix: 'min_percent',
      label: 'Min %',
      classDescription: 'Minimum percentage among scored cells for this skill.',
      studentDescription: 'Minimum percentage among counted activities for this skill.'
    },
    {
      suffix: 'max_percent',
      label: 'Max %',
      classDescription: 'Maximum percentage among scored cells for this skill.',
      studentDescription: 'Maximum percentage among counted activities for this skill.'
    },
    {
      suffix: 'points_earned',
      label: 'Points Earned',
      classDescription: 'Sum of raw scores for this skill in the report period.',
      studentDescription: 'Sum of raw scores for this skill.'
    },
    {
      suffix: 'points_possible',
      label: 'Points Possible',
      classDescription: 'Sum of max points for scored cells tagged with this skill.',
      studentDescription: 'Sum of max points for counted activities tagged with this skill.'
    }
  ];
  gradebookSkillCatalogService.listGradebookSkills().forEach((skill) => {
    metrics.forEach((metric) => {
      classEntries.push(Object.freeze({
        key: `class_gradebook_skill_${skill.id}_${metric.suffix}`,
        label: `Class ${skill.label} ${metric.label}`,
        description: metric.classDescription
      }));
      studentEntries.push(Object.freeze({
        key: `student_gradebook_skill_${skill.id}_${metric.suffix}`,
        label: `Student ${skill.label} ${metric.label}`,
        description: metric.studentDescription
      }));
    });
  });
  return {
    gradebookPeriodSkillsClass: Object.freeze(classEntries),
    gradebookPeriodSkillsStudent: Object.freeze(studentEntries)
  };
}

const SKILL_PREFILL_CATALOG = buildGradebookSkillPrefillCatalogEntries();

const PREFILL_CATALOG_WITH_SKILLS = Object.freeze({
  ...PREFILL_CATALOG,
  gradebookPeriodSkillsClass: SKILL_PREFILL_CATALOG.gradebookPeriodSkillsClass,
  gradebookPeriodSkillsStudent: SKILL_PREFILL_CATALOG.gradebookPeriodSkillsStudent
});

function toDateOnly(value) {
  const d = value ? new Date(value) : new Date();
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function normalizeNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function parseDateOnlyToUtcDay(value) {
  const raw = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return NaN;
  return Date.parse(`${raw}T00:00:00.000Z`);
}

function normalizeDateRange(startDate, dueDate) {
  const startClean = String(startDate || '').trim();
  const dueClean = String(dueDate || '').trim();
  const startTs = parseDateOnlyToUtcDay(startClean);
  const dueTs = parseDateOnlyToUtcDay(dueClean);

  if (!Number.isFinite(startTs) && !Number.isFinite(dueTs)) {
    return { startDate: '', dueDate: '' };
  }
  if (!Number.isFinite(startTs)) {
    return { startDate: dueClean, dueDate: dueClean };
  }
  if (!Number.isFinite(dueTs)) {
    return { startDate: startClean, dueDate: startClean };
  }
  if (startTs <= dueTs) return { startDate: startClean, dueDate: dueClean };
  return { startDate: dueClean, dueDate: startClean };
}

function getRangeDaysInclusive(startDate, dueDate) {
  const startTs = parseDateOnlyToUtcDay(startDate);
  const dueTs = parseDateOnlyToUtcDay(dueDate);
  if (!Number.isFinite(startTs) || !Number.isFinite(dueTs)) return 0;
  return Math.floor((dueTs - startTs) / 86400000) + 1;
}

function filterSessionsByDateRange(sessions, startDate, dueDate) {
  const rows = Array.isArray(sessions) ? sessions : [];
  const startTs = parseDateOnlyToUtcDay(String(startDate || '').trim());
  const dueTs = parseDateOnlyToUtcDay(String(dueDate || '').trim());
  if (!Number.isFinite(startTs) || !Number.isFinite(dueTs)) return rows;
  return rows.filter((session) => {
    const dateTs = parseDateOnlyToUtcDay(String(session?.date || '').trim());
    return Number.isFinite(dateTs) && dateTs >= startTs && dateTs <= dueTs;
  });
}

function buildSessionMetricKey(session = {}) {
  return String(session?.sessionId || session?.id || session?.date || '').trim();
}

function enrollmentPeriodCoversSession(period = {}, session = {}) {
  const status = String(period?.status || '').trim().toLowerCase();
  const allowed = new Set(
    (classEnrollmentReadService.STUDENT_ATTENDANCE_REPORT_ROSTER_STATUSES || [])
      .map((value) => String(value || '').trim().toLowerCase())
      .filter(Boolean)
  );
  if (!allowed.has(status)) return false;
  return classEnrollmentSessionApplicabilityService.periodCoversSession(
    period,
    session,
    { honorCompletion: true }
  );
}

function enrollmentPeriodCoversSessionForPrefill(period = {}, session = {}, classData = {}) {
  const status = String(period?.status || '').trim().toLowerCase();
  const allowed = new Set(
    (classEnrollmentReadService.getAssignmentPickerRosterStatusesForClass(classData) || [])
      .map((value) => String(value || '').trim().toLowerCase())
      .filter(Boolean)
  );
  if (!allowed.has(status)) return false;
  return classEnrollmentSessionApplicabilityService.periodCoversSession(
    period,
    session,
    { honorCompletion: true }
  );
}

function applyMarkedAttendanceExpectedSessions({
  sessionRows = [],
  targetPersonId,
  expectedSessionIds = new Set(),
  notApplicableSessionIds = new Set(),
  neverPromoteSessionIds = null
} = {}) {
  const target = toPublicId(targetPersonId);
  if (!target) return;
  const blockedPromotions = neverPromoteSessionIds instanceof Set ? neverPromoteSessionIds : null;
  (Array.isArray(sessionRows) ? sessionRows : []).forEach((session) => {
    const key = buildSessionMetricKey(session);
    if (!key) return;
    if (blockedPromotions && blockedPromotions.has(key)) return;
    const roster = Array.isArray(session?.roster) ? session.roster : [];
    const row = roster.find((item) => idsEqual(item?.personId, target));
    if (!row) return;
    const status = attendanceMatrixMetricsService.normalizeStatus(
      row?.attendance,
      attendanceMatrixMetricsService.ATTENDANCE_STATUS.ABSENT
    );
    if (attendanceMatrixMetricsService.isUnmarkedAttendanceStatus(status)) return;
    if (status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE) return;
    expectedSessionIds.add(key);
    notApplicableSessionIds.delete(key);
  });
}

async function buildStudentAttendanceApplicabilityContext({ classData, sessions, studentRecord, studentPersonId, reqUser, orgId }) {
  const targetPersonId = toPublicId(studentPersonId);
  const sessionRows = Array.isArray(sessions) ? sessions : [];
  const notApplicableSessionIds = new Set();
  const expectedSessionIds = new Set(sessionRows.map(buildSessionMetricKey).filter(Boolean));
  if (!targetPersonId || !sessionRows.length) return { notApplicableSessionIds, expectedSessionIds };

  const statusMapForApplicability = await sessionStatusPolicyService.getStatusMap(orgId || classData?.orgId || reqUser?.activeOrgId || '', { includeInactive: true });
  const forceNotApplicableSessionIds = sessionStatusPolicyService.buildForceNotApplicableAttendanceSessionKeys(statusMapForApplicability, sessionRows);
  forceNotApplicableSessionIds.forEach((key) => notApplicableSessionIds.add(key));

  const registrationMode = String(classData?.registrationMode || '').trim().toLowerCase();
  if (registrationMode === 'rolling') {
    expectedSessionIds.clear();
    const enrollmentWindowExcludedSessionIds = new Set();
    const periods = await schoolDataService.getClassEnrollmentPeriodsByClassId(classData?.id || '', reqUser);
    const studentToPersonMap = new Map([[toPublicId(studentRecord?.id), targetPersonId]].filter(([studentId, personId]) => studentId && personId));
    const rollingWindowOpts = {
      periodRows: periods,
      studentToPersonMap,
      personId: targetPersonId,
      activeOrgId: orgId || classData?.orgId || reqUser?.activeOrgId || '',
      allowedStatuses: classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES
    };
    sessionRows.forEach((session) => {
      const key = buildSessionMetricKey(session);
      if (!key) return;
      const enrollmentWindow = classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentWindowForPerson({
        ...rollingWindowOpts,
        session
      });
      if (enrollmentWindow.withinEnrollmentWindow) return;
      enrollmentWindowExcludedSessionIds.add(key);
      notApplicableSessionIds.add(key);
      expectedSessionIds.delete(key);
    });
    const applicability = await classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentApplicabilityWithLeaves({
      sessions: sessionRows,
      periodRows: periods,
      studentToPersonMap,
      activeOrgId: orgId || classData?.orgId || reqUser?.activeOrgId || '',
      orgId: orgId || classData?.orgId || reqUser?.activeOrgId || '',
      reqUser,
      allowedStatuses: classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES,
      forceNotApplicableSessionKeys: forceNotApplicableSessionIds
    });
    sessionRows.forEach((session) => {
      const key = buildSessionMetricKey(session);
      if (!key) return;
      if (enrollmentWindowExcludedSessionIds.has(key)) return;
      const state = classEnrollmentSessionApplicabilityService.getApplicabilityState(
        applicability.stateByKey,
        targetPersonId,
        session,
        session?.sessionId || session?.id
      );
      if (state?.expected) expectedSessionIds.add(key);
      else notApplicableSessionIds.add(key);
    });
    applyMarkedAttendanceExpectedSessions({
      sessionRows,
      targetPersonId,
      expectedSessionIds,
      notApplicableSessionIds,
      neverPromoteSessionIds: enrollmentWindowExcludedSessionIds
    });
    return { notApplicableSessionIds, expectedSessionIds };
  }

  const periods = await schoolDataService.getClassEnrollmentPeriodsByClassId(classData?.id || '', reqUser);
  const studentRecordId = toPublicId(studentRecord?.id);
  const studentPeriods = (Array.isArray(periods) ? periods : []).filter((row) => idsEqual(row?.studentId, studentRecordId));
  expectedSessionIds.clear();
  sessionRows.forEach((session) => {
    const key = buildSessionMetricKey(session);
    if (!key) return;
    if (forceNotApplicableSessionIds.has(key)) {
      notApplicableSessionIds.add(key);
      return;
    }
    const covered = studentPeriods.some((period) => enrollmentPeriodCoversSessionForPrefill(period, session, classData));
    if (covered) expectedSessionIds.add(key);
    else notApplicableSessionIds.add(key);
  });

  const leaveConflicts = await leaveRequestService.findApprovedLeaveConflicts({
    orgId,
    reqUser,
    windows: sessionRows.map((session) => ({
      sessionIndex: buildSessionMetricKey(session),
      personId: targetPersonId,
      date: session?.date,
      startTime: session?.startTime,
      endTime: session?.endTime
    })).filter((row) => row.sessionIndex && row.date)
  });
  leaveConflicts.forEach((row) => {
    const key = String(row?.sessionIndex || '').trim();
    if (key) {
      notApplicableSessionIds.add(key);
      expectedSessionIds.delete(key);
    }
  });

  applyMarkedAttendanceExpectedSessions({
    sessionRows,
    targetPersonId,
    expectedSessionIds,
    notApplicableSessionIds
  });

  return { notApplicableSessionIds, expectedSessionIds };
}

function incrementAttendanceStatusCount(summary, status, rosterRow = null) {
  if (attendanceMatrixMetricsService.isUnmarkedAttendanceStatus(status)) return;
  const record = rosterRow
    ? attendanceMatrixMetricsService.normalizeLegacyAbsenceExcusedRecord(rosterRow)
    : null;
  const absenceExcused = record && attendanceMatrixMetricsService.isAbsenceExcused(record);
  const st = attendanceMatrixMetricsService.normalizeStatus(
    status,
    attendanceMatrixMetricsService.ATTENDANCE_STATUS.ABSENT
  );
  if (st === attendanceMatrixMetricsService.ATTENDANCE_STATUS.PRESENT) {
    summary.present += 1;
    return;
  }
  if (st === attendanceMatrixMetricsService.ATTENDANCE_STATUS.LATE) {
    summary.late += 1;
    return;
  }
  if (st === attendanceMatrixMetricsService.ATTENDANCE_STATUS.EXCUSED || absenceExcused) {
    summary.excused += 1;
    if (st === attendanceMatrixMetricsService.ATTENDANCE_STATUS.ACF) summary.acf += 1;
    return;
  }
  if (st === attendanceMatrixMetricsService.ATTENDANCE_STATUS.ACF) {
    summary.acf += 1;
    summary.absent += 1;
    return;
  }
  summary.absent += 1;
}

function buildClassAttendanceSummary(session, statusMap = null) {
  const roster = Array.isArray(session?.roster) ? session.roster : [];
  const summary = {
    total: 0,
    present: 0,
    late: 0,
    excused: 0,
    absent: 0,
    acf: 0,
    notApplicable: 0
  };

  const forceNotApplicable = sessionForcesNotApplicableAttendance(session, statusMap);
  roster.forEach((row) => {
    const status = forceNotApplicable
      ? attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
      : attendanceMatrixMetricsService.normalizeStatus(row?.attendance, attendanceMatrixMetricsService.ATTENDANCE_STATUS.ABSENT);
    if (status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE) {
      summary.notApplicable += 1;
      return;
    }
    summary.total += 1;
    incrementAttendanceStatusCount(summary, status, row);
  });

  return summary;
}

async function buildStudentAttendanceSummary(sessions, studentId, statusMap = null, options = {}) {
  const out = {
    totalSessions: 0,
    present: 0,
    late: 0,
    excused: 0,
    absent: 0,
    acf: 0,
    notApplicable: 0,
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
    lateExcusedSessions: 0,
    lateExcusedMinutes: 0,
    earlyLeaveExcusedSessions: 0,
    earlyLeaveExcusedMinutes: 0
  };

  const target = toPublicId(studentId);
  if (!target) return out;
  const effectiveStatusMap = statusMap instanceof Map ? statusMap : new Map();
  const countMissingAsAbsent = options?.countMissingAsAbsent === true;
  const notApplicableSessionIds = options?.notApplicableSessionIds instanceof Set ? options.notApplicableSessionIds : new Set();
  const expectedSessionIds = options?.expectedSessionIds instanceof Set ? options.expectedSessionIds : null;
  const classData = options?.classData && typeof options.classData === 'object' ? options.classData : {};
  const orgPolicyLayer = options?.orgPolicyLayer && typeof options.orgPolicyLayer === 'object' ? options.orgPolicyLayer : {};
  const matrixPolicy = attendanceMatrixMetricsService.resolvePolicy(classData, orgPolicyLayer);
  const enabledAttendanceStatuses = attendanceMatrixMetricsService.resolveEnabledAttendanceStatuses(classData);
  const matrixRecords = [];

  sessions.forEach((session) => {
    if (sessionStatusPolicyService.shouldExcludeFromAttendanceByMap(effectiveStatusMap, {
      status: session?.status,
      notes: session?.notes
    })) return;
    const roster = Array.isArray(session?.roster) ? session.roster : [];
    const sessionKey = buildSessionMetricKey(session);
    const derivedNotApplicable = sessionKey && notApplicableSessionIds.has(sessionKey);
    const expectedForSession = !expectedSessionIds || !sessionKey || expectedSessionIds.has(sessionKey);
    const row = roster.find((item) => idsEqual(item?.personId, target));
    const rawStatus = resolveEffectiveAttendanceStatus({
      session,
      rosterRow: row,
      statusMap: effectiveStatusMap,
      derivedNotApplicable,
      expectedForSession
    });
    const scheduledMinutes = attendanceMatrixMetricsService.scheduledMinutesFromSession(
      session,
      matrixPolicy.scheduledMinutes
    );
    const status = attendanceMatrixMetricsService.resolveEffectiveAttendanceStatus({
      status: rawStatus,
      lateMinutes: row?.lateMinutes || 0,
      earlyLeaveMinutes: row?.earlyLeaveMinutes || 0
    }, matrixPolicy, enabledAttendanceStatuses);
    if (attendanceMatrixMetricsService.isUnmarkedAttendanceStatus(status)) {
      if (countMissingAsAbsent) {
        out.totalSessions += 1;
        out.absent += 1;
      }
      return;
    }
    if (!row && status !== attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE && !countMissingAsAbsent) return;
    if (status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE) {
      out.notApplicable += 1;
      matrixRecords.push({
        status,
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
        lateExcused: false,
        earlyLeaveExcused: false,
        scheduledMinutes
      });
      return;
    }

    out.totalSessions += 1;
    incrementAttendanceStatusCount(out, status, row);

    const timing = attendanceMatrixMetricsService.normalizeAttendanceTimingFields(row);
    out.lateMinutes += timing.lateMinutes;
    out.earlyLeaveMinutes += timing.earlyLeaveMinutes;
    if (timing.lateExcused) {
      out.lateExcusedSessions += 1;
      out.lateExcusedMinutes += timing.lateMinutes;
    }
    if (timing.earlyLeaveExcused) {
      out.earlyLeaveExcusedSessions += 1;
      out.earlyLeaveExcusedMinutes += timing.earlyLeaveMinutes;
    }
    const absentFields = attendanceMatrixMetricsService.normalizeAbsenceExcusedFields(
      attendanceMatrixMetricsService.normalizeLegacyAbsenceExcusedRecord(row || {})
    );
    matrixRecords.push({
      status,
      lateMinutes: timing.lateMinutes,
      earlyLeaveMinutes: timing.earlyLeaveMinutes,
      lateExcused: timing.lateExcused,
      earlyLeaveExcused: timing.earlyLeaveExcused,
      absenceExcused: absentFields.absenceExcused,
      scheduledMinutes
    });
  });

  const matrixSummary = attendanceMatrixMetricsService.computeStudentMatrixSummary(matrixRecords, classData, orgPolicyLayer);
  out.attendancePercent = Number.isFinite(Number(matrixSummary.performancePercent))
    ? Number(matrixSummary.performancePercent)
    : 0;
  out.matrixDisqualifiedSessionCount = Number(matrixSummary.disqualifiedSessionCount || 0);

  return out;
}

function buildStudentPunctualitySummary(sessions, studentId, statusMap = null, options = {}) {
  return studentPunctualityMetricsService.buildStudentPunctualityFromSessions(
    sessions,
    studentId,
    statusMap,
    options
  );
}

function normalizeSessionRatingPercent(value, fallback = 100) {
  if (value === null || value === undefined || value === '') return null;
  const token = String(value).trim().toLowerCase();
  if (token === 'n/a' || token === 'na') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) {
    if (fallback === null || fallback === undefined) return null;
    const fallbackNumber = Number(fallback);
    if (!Number.isFinite(fallbackNumber)) return null;
    return Math.max(0, Math.min(100, Math.round(fallbackNumber * 100) / 100));
  }
  return Math.max(0, Math.min(100, Math.round(n * 100) / 100));
}

function averageSessionRating(values) {
  const rows = (Array.isArray(values) ? values : [])
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value));
  if (!rows.length) return 'N/A';
  return Number((rows.reduce((sum, value) => sum + value, 0) / rows.length).toFixed(2));
}

function buildStudentSessionRatingSummary(sessions, studentId, statusMap = null, options = {}) {
  const ratings = {
    classEffort: [],
    classParticipation: [],
    respectsTeachers: [],
    respectsStudents: []
  };

  const target = toPublicId(studentId);
  if (!target) {
    return {
      ratedSessions: 0,
      classEffortPercent: 'N/A',
      classParticipationPercent: 'N/A',
      respectsTeachersPercent: 'N/A',
      respectsStudentsPercent: 'N/A'
    };
  }

  const effectiveStatusMap = statusMap instanceof Map ? statusMap : new Map();
  const classData = options?.classData && typeof options.classData === 'object' ? options.classData : {};
  const orgPolicyLayer = options?.orgPolicyLayer && typeof options.orgPolicyLayer === 'object' ? options.orgPolicyLayer : {};
  const matrixPolicy = attendanceMatrixMetricsService.resolvePolicy(classData, orgPolicyLayer);
  const enabledAttendanceStatuses = attendanceMatrixMetricsService.resolveEnabledAttendanceStatuses(classData);
  (Array.isArray(sessions) ? sessions : []).forEach((session) => {
    if (sessionStatusPolicyService.shouldExcludeFromAttendanceByMap(effectiveStatusMap, {
      status: session?.status,
      notes: session?.notes
    })) return;
    if (sessionForcesNotApplicableAttendance(session, effectiveStatusMap)) return;
    const roster = Array.isArray(session?.roster) ? session.roster : [];
    const row = roster.find((item) => idsEqual(item?.personId, target));
    if (!row) return;

    const normalized = attendanceMatrixMetricsService.applyAttendanceMatrixRosterRules(
      row,
      matrixPolicy,
      enabledAttendanceStatuses
    );
    const status = String(normalized?.attendance || '').trim().toLowerCase();
    const hasSavedSessionConduct = Boolean(row?.conductSavedAt)
      || ['classEffortPercent', 'classParticipationPercent', 'respectsTeachersPercent', 'respectsStudentsPercent']
        .some((key) => normalizeSessionRatingPercent(row?.[key], null) !== null);
    // Allow unmarked attendance: Step 1 conduct is often saved before attendance is marked.
    // When class conduct was saved for this session, include ratings even if attendance is absent/excused
    // so Fill Reports matches the Class Conduct step (conduct is not attendance-gated after save).
    const attendanceEligible = status === 'present'
      || status === 'late'
      || status === ''
      || hasSavedSessionConduct;
    if (!attendanceEligible) {
      return;
    }

    const pushIfRated = (bucket, raw) => {
      const value = normalizeSessionRatingPercent(raw, null);
      if (value === null) return;
      bucket.push(value);
    };
    pushIfRated(ratings.classEffort, row?.classEffortPercent);
    pushIfRated(ratings.classParticipation, row?.classParticipationPercent);
    pushIfRated(ratings.respectsTeachers, row?.respectsTeachersPercent);
    pushIfRated(ratings.respectsStudents, row?.respectsStudentsPercent);
  });

  const ratedSessions = Math.max(
    ratings.classEffort.length,
    ratings.classParticipation.length,
    ratings.respectsTeachers.length,
    ratings.respectsStudents.length
  );

  return {
    ratedSessions,
    classEffortPercent: averageSessionRating(ratings.classEffort),
    classParticipationPercent: averageSessionRating(ratings.classParticipation),
    respectsTeachersPercent: averageSessionRating(ratings.respectsTeachers),
    respectsStudentsPercent: averageSessionRating(ratings.respectsStudents)
  };
}

function toPrintableValue(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    if (value.length && value.every((item) => item && typeof item === 'object' && Object.prototype.hasOwnProperty.call(item, 'number'))) {
      return formatStudentPhonesList(value);
    }
    return value.join(', ');
  }
  try {
    return JSON.stringify(value);
  } catch (_) {
    return String(value);
  }
}

function isVisualOnlyField(field) {
  const type = String(field?.type || '').trim().toLowerCase();
  return type === 'section' || type === 'subheader' || type === 'row_break';
}

async function buildClassAttendanceSpanSummary(sessions, statusMap = null, options = {}) {
  const out = {
    sessionCount: 0,
    uniqueStudents: 0,
    total: 0,
    present: 0,
    late: 0,
    excused: 0,
    absent: 0,
    acf: 0,
    notApplicable: 0,
    attendancePercent: 0
  };
  const uniqueStudents = new Set();
  const effectiveStatusMap = statusMap instanceof Map ? statusMap : new Map();
  const classData = options?.classData && typeof options.classData === 'object' ? options.classData : {};
  const orgPolicyLayer = options?.orgPolicyLayer && typeof options.orgPolicyLayer === 'object' ? options.orgPolicyLayer : {};
  const matrixPolicy = attendanceMatrixMetricsService.resolvePolicy(classData, orgPolicyLayer);
  const matrixRecords = [];

  (Array.isArray(sessions) ? sessions : []).forEach((session) => {
    if (sessionStatusPolicyService.shouldExcludeFromAttendanceByMap(effectiveStatusMap, {
      status: session?.status,
      notes: session?.notes
    })) return;
    out.sessionCount += 1;
    const roster = Array.isArray(session?.roster) ? session.roster : [];
    const forceNotApplicable = sessionForcesNotApplicableAttendance(session, effectiveStatusMap);
    const scheduledMinutes = attendanceMatrixMetricsService.scheduledMinutesFromSession(
      session,
      matrixPolicy.scheduledMinutes
    );
    roster.forEach((row) => {
      const personId = String(row?.personId || '').trim();
      if (personId) uniqueStudents.add(personId);
      const status = forceNotApplicable
        ? attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
        : attendanceMatrixMetricsService.normalizeStatus(row?.attendance, attendanceMatrixMetricsService.ATTENDANCE_STATUS.ABSENT);
      if (status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE) {
        out.notApplicable += 1;
        matrixRecords.push({
          status,
          lateMinutes: 0,
          earlyLeaveMinutes: 0,
          lateExcused: false,
          earlyLeaveExcused: false,
          scheduledMinutes
        });
        return;
      }
      out.total += 1;
      incrementAttendanceStatusCount(out, status, row);
      const timing = attendanceMatrixMetricsService.normalizeAttendanceTimingFields(row);
      const absentFields = attendanceMatrixMetricsService.normalizeAbsenceExcusedFields(
        attendanceMatrixMetricsService.normalizeLegacyAbsenceExcusedRecord(row || {})
      );
      matrixRecords.push({
        status,
        lateMinutes: timing.lateMinutes,
        earlyLeaveMinutes: timing.earlyLeaveMinutes,
        lateExcused: timing.lateExcused,
        earlyLeaveExcused: timing.earlyLeaveExcused,
        absenceExcused: absentFields.absenceExcused,
        scheduledMinutes
      });
    });
  });

  out.uniqueStudents = uniqueStudents.size;
  const spanPercent = attendanceMatrixMetricsService.computeRosterAttendancePercent(
    matrixRecords,
    classData,
    orgPolicyLayer
  );
  out.attendancePercent = spanPercent == null ? 0 : Number(spanPercent);
  return out;
}

function filterPeriodSessionsForGradeMetrics(sessions, startDate, dueDate, statusMap) {
  const rangeFiltered = filterSessionsByDateRange(sessions, startDate, dueDate);
  const effectiveMap = statusMap instanceof Map ? statusMap : new Map();
  return rangeFiltered.filter((sessionRow) => !sessionStatusPolicyService.shouldExcludeFromAttendanceByMap(effectiveMap, {
    status: sessionRow?.status,
    notes: sessionRow?.notes
  }));
}

function utcIsoToDateOnly(iso) {
  const s = String(iso || '').trim();
  if (!s) return '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function ymdRangesOverlap(aStart, aEnd, bStart, bEnd) {
  if (!aStart || !aEnd || !bStart || !bEnd) return false;
  return aStart <= bEnd && aEnd >= bStart;
}

function getScoreFromScoresMap(scores, personId) {
  if (!scores || typeof scores !== 'object') return null;
  const pid = String(personId);
  let v = scores[pid];
  if (v === undefined) v = scores[personId];
  if (v === '' || v === undefined) return null;
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function rosterAttendanceLower(session, personId) {
  const roster = Array.isArray(session?.roster) ? session.roster : [];
  const row = roster.find((item) => idsEqual(item?.personId, personId));
  return attendanceMatrixMetricsService.normalizeStatus(row?.attendance, attendanceMatrixMetricsService.ATTENDANCE_STATUS.ABSENT);
}

function collectPeriodGradeColumns(periodSessions) {
  const cols = [];
  (Array.isArray(periodSessions) ? periodSessions : []).forEach((ses) => {
    (Array.isArray(ses.gradebooks) ? ses.gradebooks : []).forEach((gb) => {
      if (!sessionGradebookMakeupService.isOriginalGradebookActivity(gb)) return;
      const skills = gradebookSkillCatalogService.normalizeGradebookSkillIds(
        gb?.skills || gradebookSkillCatalogService.matchSkillIdsFromLegacyText(gb?.skillFocus)
      );
      cols.push({
        id: String(gb?.id || '').trim() || `gb_${cols.length}`,
        session: ses,
        sourceKind: 'gradebook',
        totalScore: Number(gb?.totalScore) || 0,
        weight: gradebookWeightService.resolveActivityWeight(gb),
        includeInCalc: gb?.includeInGradeCalculation !== false,
        includeInGradeCalculation: gb?.includeInGradeCalculation !== false,
        periodPerformanceLog: Boolean(gb?.periodPerformanceLog),
        scores: gb?.scores,
        skills
      });
    });
    (Array.isArray(ses.quizzes) ? ses.quizzes : []).forEach((q) => {
      cols.push({
        session: ses,
        sourceKind: 'quiz',
        totalScore: Number(q?.totalScore) || 0,
        includeInCalc: q?.includeInGradeCalculation !== false,
        scores: q?.scores,
        skills: []
      });
    });
    (Array.isArray(ses.assignments) ? ses.assignments : []).forEach((a) => {
      cols.push({
        session: ses,
        sourceKind: 'assignment',
        totalScore: Number(a?.totalScore) || 0,
        includeInCalc: a?.includeInGradeCalculation !== false,
        scores: a?.scores,
        skills: []
      });
    });
  });
  return cols;
}

function averageRounded(arr) {
  if (!arr.length) return 0;
  return Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100;
}

function percentFromEarnedPossible(earned, possible) {
  const p = Number(possible);
  if (!Number.isFinite(p) || p <= 0) return 0;
  const e = Number(earned);
  if (!Number.isFinite(e)) return 0;
  return Math.round((e / p) * 1000) / 10;
}

function minRounded(arr) {
  if (!arr.length) return 0;
  return Math.min(...arr);
}

function maxRounded(arr) {
  if (!arr.length) return 0;
  return Math.max(...arr);
}

function gradebookSkillShareCount(col = {}) {
  const count = Array.isArray(col.skills) ? col.skills.length : 0;
  return count > 0 ? count : 1;
}

function computeStudentSkillAvgFromBucket(bucket) {
  const entries = Array.isArray(bucket?.studentGradeEntries) ? bucket.studentGradeEntries : [];
  if (!entries.length) return null;
  return gradebookWeightService.computeWeightedAveragePercent(
    entries.map((entry) => ({
      weight: entry.weight,
      totalScore: 100,
      includeInGradeCalculation: true
    })),
    (_activity, index) => ({
      skip: false,
      score: entries[index].percent,
      totalScore: 100
    })
  );
}

function resolveGradebookSkillAvgPercent(weightedAvg, bucket, audience = 'student') {
  if (audience === 'student') {
    const fromStudentActivities = computeStudentSkillAvgFromBucket(bucket);
    if (fromStudentActivities != null && Number.isFinite(Number(fromStudentActivities))) {
      return fromStudentActivities;
    }
  } else if (weightedAvg != null && Number.isFinite(Number(weightedAvg))) {
    return weightedAvg;
  }
  const percents = audience === 'class'
    ? (Array.isArray(bucket?.classPercents) ? bucket.classPercents : [])
    : (Array.isArray(bucket?.studentPercents) ? bucket.studentPercents : []);
  if (percents.length) {
    return averageRounded(percents);
  }
  const earned = audience === 'class' ? bucket?.classEarned : bucket?.studentEarned;
  const possible = audience === 'class' ? bucket?.classPossible : bucket?.studentPossible;
  return percentFromEarnedPossible(earned, possible);
}

function computeReportPeriodGradebookSkillStats(periodSessions, studentPersonId, statusMap = null) {
  const skills = gradebookSkillCatalogService.listGradebookSkills();
  const buckets = new Map();
  skills.forEach((skill) => {
    buckets.set(skill.id, {
      classPercents: [],
      studentPercents: [],
      classEarned: 0,
      classPossible: 0,
      studentEarned: 0,
      studentPossible: 0,
      studentActivityCount: 0,
      studentGradeEntries: []
    });
  });

  const cols = collectPeriodGradeColumns(periodSessions)
    .filter((col) => col.sourceKind === 'gradebook' && Array.isArray(col.skills) && col.skills.length);
  const targetStudent = toPublicId(studentPersonId);
  const effectiveStatusMap = statusMap instanceof Map ? statusMap : new Map();

  cols.forEach((col) => {
    const ses = col.session;
    const roster = Array.isArray(ses?.roster) ? ses.roster : [];
    roster.forEach((r) => {
      const pid = toPublicId(r?.personId);
      if (!pid) return;
      const resolved = resolveGradebookColumnScore(col, pid, effectiveStatusMap, periodSessions);
      const total = col.totalScore > 0 ? col.totalScore : 0;
      if (!col.includeInCalc || resolved.skip || total <= 0) return;
      const rawValue = Number(resolved.score);
      const pct = Math.round((rawValue / total) * 1000) / 10;
      const skillShare = gradebookSkillShareCount(col);
      const earnedShare = rawValue / skillShare;
      const possibleShare = total / skillShare;

      col.skills.forEach((skillId) => {
        const bucket = buckets.get(skillId);
        if (!bucket) return;
        bucket.classPercents.push(pct);
        bucket.classEarned += earnedShare;
        bucket.classPossible += possibleShare;
        if (targetStudent && idsEqual(pid, targetStudent)) {
          bucket.studentActivityCount += 1;
          bucket.studentPercents.push(pct);
          bucket.studentEarned += earnedShare;
          bucket.studentPossible += possibleShare;
          bucket.studentGradeEntries.push({
            colId: col.id,
            percent: pct,
            weight: gradebookWeightService.resolveActivityWeight(col)
          });
        }
      });
    });
  });

  const flatMap = {};
  const skillRows = [];
  skills.forEach((skill) => {
    const bucket = buckets.get(skill.id);
    const skillCols = cols.filter((col) => col.includeInCalc && Array.isArray(col.skills) && col.skills.includes(skill.id));
    const studentAvg = targetStudent ? computeStudentSkillAvgFromBucket(bucket) : null;
    const classAvg = gradebookWeightService.computeWeightedAveragePercent(
      skillCols,
      (col) => {
        const pct = computeGradebookColumnClassPercent(col, statusMap);
        if (pct == null) return { skip: true };
        return { score: pct, totalScore: 100 };
      }
    );
    flatMap[`class_gradebook_skill_${skill.id}_activity_count`] = skillCols.length;
    const resolvedClassAvg = resolveGradebookSkillAvgPercent(classAvg, bucket, 'class');
    const resolvedStudentAvg = resolveGradebookSkillAvgPercent(studentAvg, bucket, 'student');
    flatMap[`class_gradebook_skill_${skill.id}_avg_percent`] = resolvedClassAvg;
    flatMap[`class_gradebook_skill_${skill.id}_min_percent`] = minRounded(bucket.classPercents);
    flatMap[`class_gradebook_skill_${skill.id}_max_percent`] = maxRounded(bucket.classPercents);
    flatMap[`class_gradebook_skill_${skill.id}_points_earned`] = Math.round(bucket.classEarned * 100) / 100;
    flatMap[`class_gradebook_skill_${skill.id}_points_possible`] = Math.round(bucket.classPossible * 100) / 100;
    flatMap[`student_gradebook_skill_${skill.id}_activity_count`] = bucket.studentActivityCount;
    flatMap[`student_gradebook_skill_${skill.id}_avg_percent`] = resolvedStudentAvg;
    flatMap[`student_gradebook_skill_${skill.id}_min_percent`] = minRounded(bucket.studentPercents);
    flatMap[`student_gradebook_skill_${skill.id}_max_percent`] = maxRounded(bucket.studentPercents);
    flatMap[`student_gradebook_skill_${skill.id}_points_earned`] = Math.round(bucket.studentEarned * 100) / 100;
    flatMap[`student_gradebook_skill_${skill.id}_points_possible`] = Math.round(bucket.studentPossible * 100) / 100;
    skillRows.push({
      skill_id: skill.id,
      skill_name: skill.label,
      activity_count: bucket.studentActivityCount,
      avg_percent: resolvedStudentAvg,
      min_percent: minRounded(bucket.studentPercents),
      max_percent: maxRounded(bucket.studentPercents),
      points_earned: Math.round(bucket.studentEarned * 100) / 100,
      points_possible: Math.round(bucket.studentPossible * 100) / 100
    });
  });

  return { ...flatMap, skillRows };
}

function gradebookScoreBlockedByAttendance(col, att) {
  if (Boolean(col?.periodPerformanceLog)) return false;
  return attendanceMatrixMetricsService.isAbsentLikeStatus(att)
    || att === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE;
}

function resolveGradebookColumnScore(col, personId, statusMap = null, periodSessions = null) {
  const ses = col?.session;
  const pid = toPublicId(personId);
  if (!ses || !pid) return { skip: true };
  const effectiveStatusMap = statusMap instanceof Map ? statusMap : new Map();
  const forceNotApplicable = sessionForcesNotApplicableAttendance(ses, effectiveStatusMap);
  const att = forceNotApplicable
    ? attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
    : rosterAttendanceLower(ses, pid);
  const total = Number(col.totalScore) > 0 ? Number(col.totalScore) : 0;
  if (gradebookScoreBlockedByAttendance(col, att)) {
    if (col.sourceKind === 'gradebook' && Array.isArray(periodSessions)) {
      const overlay = sessionGradebookMakeupService.resolveEffectiveGradebookScoreForStudent({
        allSessions: periodSessions,
        sourceSessionId: ses?.sessionId || ses?.id,
        sourceGradebookId: col.id,
        personId: pid,
        sourceSessionAttendance: att
      });
      if (overlay != null && total > 0) {
        return { skip: false, score: overlay, totalScore: total };
      }
    }
    return { skip: true };
  }
  const raw = getScoreFromScoresMap(col.scores, pid);
  if (raw == null || total <= 0) return { skip: true };
  return { skip: false, score: raw, totalScore: total };
}

function resolveGradebookColumnScoreForSkillAverage(col, personId, statusMap = null, periodSessions = null) {
  const resolved = resolveGradebookColumnScore(col, personId, statusMap, periodSessions);
  if (!resolved.skip) return resolved;
  const ses = col?.session;
  const pid = toPublicId(personId);
  if (!ses || !pid) return { skip: true };
  if (Boolean(col?.periodPerformanceLog)) return { skip: true };
  const effectiveStatusMap = statusMap instanceof Map ? statusMap : new Map();
  const forceNotApplicable = sessionForcesNotApplicableAttendance(ses, effectiveStatusMap);
  const att = forceNotApplicable
    ? attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
    : rosterAttendanceLower(ses, pid);
  const total = Number(col.totalScore) > 0 ? Number(col.totalScore) : 0;
  if (!gradebookScoreBlockedByAttendance(col, att) || total <= 0) return { skip: true };
  const raw = getScoreFromScoresMap(col.scores, pid);
  if (raw != null) return { skip: true };
  return { skip: false, score: 0, totalScore: total };
}

function computeGradebookColumnClassPercent(col, statusMap = null) {
  const ses = col?.session;
  const roster = Array.isArray(ses?.roster) ? ses.roster : [];
  let earned = 0;
  let possible = 0;
  roster.forEach((r) => {
    const resolved = resolveGradebookColumnScore(col, r?.personId, statusMap);
    if (resolved.skip) return;
    earned += Number(resolved.score);
    possible += Number(resolved.totalScore);
  });
  if (!possible) return null;
  return gradebookWeightService.activityPercent(earned, possible);
}

function computeReportPeriodGradebookStats(periodSessions, studentPersonId, statusMap = null) {
  const gradebookCols = collectPeriodGradeColumns(periodSessions)
    .filter((col) => col.sourceKind === 'gradebook' && col.includeInCalc);
  const targetStudent = toPublicId(studentPersonId);
  let studentActivitySlots = 0;
  let studentEarned = 0;
  let studentPossible = 0;
  let classEarned = 0;
  let classPossible = 0;

  gradebookCols.forEach((col) => {
    const ses = col.session;
    const roster = Array.isArray(ses?.roster) ? ses.roster : [];
    roster.forEach((r) => {
      const pid = toPublicId(r?.personId);
      if (!pid) return;
      const resolved = resolveGradebookColumnScore(col, pid, statusMap, periodSessions);
      if (resolved.skip) return;
      classEarned += Number(resolved.score);
      classPossible += Number(resolved.totalScore);
      if (targetStudent && idsEqual(pid, targetStudent)) {
        studentActivitySlots += 1;
        studentEarned += Number(resolved.score);
        studentPossible += Number(resolved.totalScore);
      }
    });
  });

  const studentAvg = targetStudent
    ? gradebookWeightService.computeWeightedAveragePercent(
      gradebookCols,
      (col) => resolveGradebookColumnScore(col, targetStudent, statusMap, periodSessions)
    )
    : null;

  const classAvg = gradebookWeightService.computeWeightedAveragePercent(
    gradebookCols,
    (col) => {
      const pct = computeGradebookColumnClassPercent(col, statusMap);
      if (pct == null) return { skip: true };
      return { score: pct, totalScore: 100 };
    }
  );

  return {
    class_gradebook_period_sessions_count: Array.isArray(periodSessions) ? periodSessions.length : 0,
    class_gradebook_period_activity_count: gradebookCols.length,
    class_gradebook_period_avg_percent: classAvg != null ? classAvg : percentFromEarnedPossible(classEarned, classPossible),
    class_gradebook_period_points_earned: Math.round(classEarned * 100) / 100,
    class_gradebook_period_points_possible: Math.round(classPossible * 100) / 100,
    student_gradebook_period_activity_count: studentActivitySlots,
    student_gradebook_period_avg_percent: studentAvg != null ? studentAvg : percentFromEarnedPossible(studentEarned, studentPossible),
    student_gradebook_period_points_earned: Math.round(studentEarned * 100) / 100,
    student_gradebook_period_points_possible: Math.round(studentPossible * 100) / 100
  };
}

function computeReportPeriodExamStats(examRows, classOrgId, periodStart, periodEnd, studentRecordId) {
  const pStart = String(periodStart || '').trim();
  const pEnd = String(periodEnd || '').trim();
  const orgOk = (row) => !classOrgId || idsEqual(row?.orgId, classOrgId);
  const inPeriod = (row) => {
    const wStart = utcIsoToDateOnly(row?.startWindowUtc);
    const wEnd = utcIsoToDateOnly(row?.endWindowUtc);
    return ymdRangesOverlap(wStart, wEnd, pStart, pEnd);
  };
  const notCancelled = (row) => !['cancelled', 'archived'].includes(String(row?.status || '').trim().toLowerCase());

  const classFiltered = (Array.isArray(examRows) ? examRows : []).filter((row) => orgOk(row) && notCancelled(row) && inPeriod(row));
  const studentFiltered = studentRecordId
    ? classFiltered.filter((row) => idsEqual(row?.studentId, studentRecordId))
    : [];

  const classPercents = [];
  let classGraded = 0;
  let classSubmitted = 0;
  const submittedLike = (st) => st === 'submitted' || st === 'graded' || st === 'auto_submitted';
  const scoredLike = (st) => st === 'graded' || st === 'auto_submitted' || st === 'submitted';

  classFiltered.forEach((row) => {
    const st = String(row?.status || '').trim().toLowerCase();
    if (st === 'graded') classGraded += 1;
    if (submittedLike(st)) {
      classSubmitted += 1;
      const p = Number(row?.percentageComputed);
      if (Number.isFinite(p)) classPercents.push(p);
    }
  });

  const studentPercents = [];
  let studentGraded = 0;
  let scoreSum = 0;
  let maxSum = 0;
  studentFiltered.forEach((row) => {
    const st = String(row?.status || '').trim().toLowerCase();
    if (st === 'graded') studentGraded += 1;
    if (submittedLike(st)) {
      const p = Number(row?.percentageComputed);
      if (Number.isFinite(p)) studentPercents.push(p);
    }
    if (scoredLike(st)) {
      const sc = Number(row?.scoreComputed);
      const mx = Number(row?.maxScoreComputed);
      if (Number.isFinite(sc)) scoreSum += sc;
      if (Number.isFinite(mx)) maxSum += mx;
    }
  });

  return {
    class_exam_period_assignment_count: classFiltered.length,
    class_exam_period_graded_count: classGraded,
    class_exam_period_submitted_count: classSubmitted,
    class_exam_period_avg_percent: averageRounded(classPercents),
    student_exam_period_assignment_count: studentFiltered.length,
    student_exam_period_graded_count: studentGraded,
    student_exam_period_avg_percent: averageRounded(studentPercents),
    student_exam_period_total_score: Math.round(scoreSum * 100) / 100,
    student_exam_period_total_max_score: Math.round(maxSum * 100) / 100
  };
}

function getPreferredOrgName(org) {
  if (!org || typeof org !== 'object') return '';
  return String(org?.identity?.displayName || org?.name || org?.identity?.legalName || org?.id || '').trim();
}

function firstNonEmpty(...values) {
  for (const value of values) {
    const clean = String(value || '').trim();
    if (clean) return clean;
  }
  return '';
}

function getPersonNameParts(person) {
  if (!person || typeof person !== 'object') {
    return { first: '', middle: '', last: '', preferred: '', full: '' };
  }
  const directName = typeof person.name === 'string' ? person.name : '';
  const first = firstNonEmpty(person?.name?.first, person?.firstName, person?.first_name);
  const middle = firstNonEmpty(person?.name?.middle, person?.middleName, person?.middle_name);
  const last = firstNonEmpty(person?.name?.last, person?.lastName, person?.last_name);
  const preferred = firstNonEmpty(person?.name?.preferred, person?.preferredName, person?.preferred_name);
  const full = [first, last].filter(Boolean).join(' ').trim() || preferred || String(directName || '').trim();
  return { first, middle, last, preferred, full };
}

function buildNameInitials(fullName) {
  const text = fullName === undefined || fullName === null ? '' : String(fullName);
  const matches = text.match(/\b\w/g);
  return matches ? matches.join('') : '';
}

function buildStudentNamesInitial(nameParts = {}) {
  const middle = String(nameParts?.middle || '').trim();
  if (middle) {
    return middle.length === 1 ? middle.toUpperCase() : middle.charAt(0).toUpperCase();
  }
  const first = String(nameParts?.first || '').trim();
  const last = String(nameParts?.last || '').trim();
  return [first, last]
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

function formatReportPeriodMonthName(dateStr) {
  const raw = String(dateStr || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
  const parsed = new Date(`${raw}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleDateString('en-US', { month: 'long' });
}

function splitNorthAmericanPhoneParts(number) {
  const digits = String(number || '').replace(/\D/g, '');
  let area = '';
  let local = digits;
  if (digits.length === 11 && digits[0] === '1') {
    area = digits.slice(1, 4);
    local = digits.slice(4);
  } else if (digits.length === 10) {
    area = digits.slice(0, 3);
    local = digits.slice(3);
  }
  const partA = local.length >= 3 ? local.slice(0, 3) : local;
  const partB = local.length > 3 ? local.slice(3) : '';
  return { area, part_a: partA, part_b: partB };
}

function getPersonDisplayName(person, fallback = '') {
  const parts = getPersonNameParts(person);
  return firstNonEmpty(parts.preferred, parts.full, fallback);
}

function getPrimaryEmailFromPerson(person) {
  if (!person || typeof person !== 'object') return '';
  if (person?.contact?.email) return String(person.contact.email).trim();
  const emails = Array.isArray(person?.contact?.emails) ? person.contact.emails : [];
  const primary = emails.find((item) => item?.isPrimary && item?.email);
  const first = primary || emails[0];
  return String(first?.email || '').trim();
}

function normalizeStudentPhoneType(type) {
  const token = String(type || 'other').trim().toLowerCase();
  return STUDENT_PHONE_TYPES.includes(token) ? token : 'other';
}

function normalizeStudentPhoneLabel(type) {
  return STUDENT_PHONE_TYPE_LABELS[normalizeStudentPhoneType(type)] || 'Phone';
}

function getPhonesFromPerson(person) {
  const phones = Array.isArray(person?.contact?.phones) ? person.contact.phones : [];
  return phones
    .map((row) => {
      const number = String(row?.number || '').trim();
      if (!number) return null;
      const type = normalizeStudentPhoneType(row?.type);
      return {
        type,
        label: normalizeStudentPhoneLabel(type),
        number,
        isPrimary: row?.isPrimary === true
      };
    })
    .filter(Boolean);
}

function formatStudentPhonesList(phones) {
  const list = Array.isArray(phones) ? phones : [];
  return list
    .map((row) => {
      if (!row || typeof row !== 'object') return '';
      const number = String(row.number || '').trim();
      if (!number) return '';
      const label = String(row.label || normalizeStudentPhoneLabel(row.type)).trim() || 'Phone';
      return `${label}: ${number}`;
    })
    .filter(Boolean)
    .join('; ');
}

function buildStudentPhonePrefillFields(person) {
  const phones = getPhonesFromPerson(person);
  const out = {
    student_phone: getPrimaryPhoneFromPerson(person),
    student_phones: phones,
    student_phones_list: formatStudentPhonesList(phones)
  };
  for (let slot = 1; slot <= DOCUMENTED_STUDENT_PHONE_SLOTS; slot += 1) {
    const phone = phones[slot - 1] || null;
    out[`student_phone_${slot}`] = phone ? phone.number : '';
    out[`student_phone_${slot}_label`] = phone ? phone.label : '';
    out[`student_phone_${slot}_type`] = phone ? phone.type : '';
    const split = splitNorthAmericanPhoneParts(phone?.number || '');
    out[`student_phone_${slot}_area`] = split.area;
    out[`student_phone_${slot}_part_a`] = split.part_a;
    out[`student_phone_${slot}_part_b`] = split.part_b;
  }
  STUDENT_PHONE_TYPES.forEach((type) => {
    const match = phones.find((row) => row.type === type);
    out[`student_phone_${type}`] = match ? match.number : '';
    out[`student_phone_${type}_label`] = match ? match.label : '';
  });
  phones.forEach((phone, index) => {
    const slot = index + 1;
    if (slot <= DOCUMENTED_STUDENT_PHONE_SLOTS) return;
    out[`student_phone_${slot}`] = phone.number;
    out[`student_phone_${slot}_label`] = phone.label;
    out[`student_phone_${slot}_type`] = phone.type;
  });
  return out;
}

function getPrimaryPhoneFromPerson(person) {
  const phones = getPhonesFromPerson(person);
  const primary = phones.find((item) => item.isPrimary);
  return String((primary || phones[0])?.number || '').trim();
}

function getAddressFromPerson(person) {
  const fromSingle = person?.address && typeof person.address === 'object' ? person.address : null;
  if (fromSingle) return fromSingle;
  const fromArray = Array.isArray(person?.addresses) && person.addresses.length ? person.addresses[0] : null;
  return fromArray && typeof fromArray === 'object' ? fromArray : {};
}

function findOrgMembership(person, orgId) {
  const memberships = Array.isArray(person?.organizations) ? person.organizations : [];
  const target = toPublicId(orgId);
  if (!target) return null;
  return memberships.find((row) => idsEqual(row?.orgId, target)) || null;
}

function resolveReportPeriod(assignment, session) {
  const explicitStart = String(assignment?.reportStartDate || '').trim();
  const explicitDue = String(assignment?.reportDueDate || '').trim();
  const fallbackStart = String(assignment?.sessionDate || session?.date || assignment?.dueDate || '').trim();
  const fallbackDue = String(assignment?.dueDate || assignment?.sessionDate || session?.date || '').trim();
  return normalizeDateRange(explicitStart || fallbackStart, explicitDue || fallbackDue);
}

function buildPersonMap(persons = []) {
  const map = new Map();
  (Array.isArray(persons) ? persons : []).forEach((person) => {
    const id = toPublicId(person?.id);
    if (!id) return;
    map.set(id, person);
  });
  return map;
}

function buildRosterNameMap(sessions = []) {
  const map = new Map();
  (Array.isArray(sessions) ? sessions : []).forEach((session) => {
    (Array.isArray(session?.roster) ? session.roster : []).forEach((row) => {
      const personId = toPublicId(row?.personId);
      const name = String(row?.name || row?.studentName || '').trim();
      if (personId && name && !map.has(personId)) map.set(personId, name);
    });
  });
  return map;
}

function buildStudentRecordMaps(students = []) {
  const byPersonId = new Map();
  const personByStudentRecordId = new Map();
  (Array.isArray(students) ? students : []).forEach((row) => {
    const personId = toPublicId(row?.personId);
    const studentRecordId = toPublicId(row?.id);
    if (personId && !byPersonId.has(personId)) byPersonId.set(personId, row);
    if (studentRecordId && personId) personByStudentRecordId.set(studentRecordId, personId);
  });
  return { byPersonId, personByStudentRecordId };
}

function sessionForcesNotApplicableAttendance(session, statusMap) {
  const effectiveStatusMap = statusMap instanceof Map ? statusMap : new Map();
  return sessionStatusPolicyService.shouldForceNotApplicableAttendanceByMap(effectiveStatusMap, {
    status: session?.status,
    notes: session?.notes
  });
}

function resolveEffectiveAttendanceStatus({ session, rosterRow, statusMap, derivedNotApplicable = false, expectedForSession = true } = {}) {
  if (sessionForcesNotApplicableAttendance(session, statusMap) || derivedNotApplicable || !expectedForSession) {
    return attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE;
  }
  if (rosterRow) {
    if (attendanceMatrixMetricsService.isUnmarkedAttendanceStatus(rosterRow?.attendance)) {
      return '';
    }
    return attendanceMatrixMetricsService.normalizeStatus(
      rosterRow?.attendance,
      attendanceMatrixMetricsService.ATTENDANCE_STATUS.ABSENT
    );
  }
  if (expectedForSession) {
    return '';
  }
  return attendanceMatrixMetricsService.ATTENDANCE_STATUS.ABSENT;
}

function sortAttendancePrefillSessions(sessions = []) {
  return [...(Array.isArray(sessions) ? sessions : [])].sort((a, b) => {
    const dateA = String(a?.date || '');
    const dateB = String(b?.date || '');
    if (dateA !== dateB) return dateA.localeCompare(dateB);
    const startA = String(a?.startTime || '');
    const startB = String(b?.startTime || '');
    if (startA !== startB) return startA.localeCompare(startB);
    return String(a?.sessionId || a?.id || '').localeCompare(String(b?.sessionId || b?.id || ''));
  });
}

function buildReportMonthDateForDay(reportStartDate, dayNo) {
  const start = String(reportStartDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return '';
  const day = Number(dayNo);
  if (!Number.isInteger(day) || day < 1 || day > OVERALL_ATTENDANCE_DAY_COUNT) return '';
  const candidate = `${start.slice(0, 8)}${String(day).padStart(2, '0')}`;
  const parsed = parseDateOnlyToUtcDay(candidate);
  if (!Number.isFinite(parsed)) return '';
  return toDateOnly(new Date(parsed)) === candidate ? candidate : '';
}

function isDateWithinRange(dateKey, startDate, dueDate) {
  const dateTs = parseDateOnlyToUtcDay(dateKey);
  const startTs = parseDateOnlyToUtcDay(startDate);
  const dueTs = parseDateOnlyToUtcDay(dueDate);
  return Number.isFinite(dateTs)
    && Number.isFinite(startTs)
    && Number.isFinite(dueTs)
    && dateTs >= startTs
    && dateTs <= dueTs;
}

function formatOverallAttendanceLateNote(timing = {}) {
  return `Late${timing?.lateExcused ? ' Excused' : ''}`;
}

function formatOverallAttendanceLeftEarlyNote(timing = {}) {
  return `Left Early${timing?.earlyLeaveExcused ? ' Excused' : ''}`;
}

function buildOverallAttendanceNote(status, timing = {}) {
  const { ATTENDANCE_STATUS } = attendanceMatrixMetricsService;
  if (status === ATTENDANCE_STATUS.NOT_APPLICABLE) return '';
  if (attendanceMatrixMetricsService.isUnmarkedAttendanceStatus(status)) return 'Not Marked';

  const lateMinutes = Number(timing?.lateMinutes || 0);
  const earlyLeaveMinutes = Number(timing?.earlyLeaveMinutes || 0);
  const hasLate = lateMinutes > 0 || (status === ATTENDANCE_STATUS.LATE && earlyLeaveMinutes <= 0);
  const hasEarly = earlyLeaveMinutes > 0;

  if (hasLate && hasEarly) {
    return `${formatOverallAttendanceLateNote(timing)} - ${formatOverallAttendanceLeftEarlyNote(timing)}`;
  }
  if (hasLate) return formatOverallAttendanceLateNote(timing);
  if (hasEarly) return formatOverallAttendanceLeftEarlyNote(timing);

  if (timing?.absenceExcused && attendanceMatrixMetricsService.isAbsentLikeStatus(status)) {
    if (status === ATTENDANCE_STATUS.ACF) return 'Absent Camera Off Excused';
    return 'Absent Excused';
  }
  if (status === ATTENDANCE_STATUS.EXCUSED) return 'Absent Excused';
  if (status === ATTENDANCE_STATUS.ACF) return 'Absent Camera Off';
  if (status === ATTENDANCE_STATUS.ABSENT) return 'Absent';
  if (status === ATTENDANCE_STATUS.PRESENT || status === ATTENDANCE_STATUS.LATE) return 'Present';
  return '';
}

function buildOverallAttendanceDayPrefill({ sessions, studentPersonId, statusMap, applicability, reportPeriod } = {}) {
  const out = {};
  const sortedSessions = sortAttendancePrefillSessions(sessions);
  const sessionsByDate = new Map();
  sortedSessions.forEach((session) => {
    const dateKey = String(session?.date || '').trim();
    if (!dateKey) return;
    if (!sessionsByDate.has(dateKey)) sessionsByDate.set(dateKey, []);
    sessionsByDate.get(dateKey).push(session);
  });
  const expectedSessionIds = applicability?.expectedSessionIds instanceof Set ? applicability.expectedSessionIds : null;
  const notApplicableSessionIds = applicability?.notApplicableSessionIds instanceof Set ? applicability.notApplicableSessionIds : null;
  const startDate = String(reportPeriod?.startDate || '').trim();
  const dueDate = String(reportPeriod?.dueDate || '').trim();

  for (let dayNo = 1; dayNo <= OVERALL_ATTENDANCE_DAY_COUNT; dayNo += 1) {
    const suffix = formatOverallAttendanceDayIndex(dayNo);
    const dateKey = buildReportMonthDateForDay(startDate, dayNo);
    const inReportRange = isDateWithinRange(dateKey, startDate, dueDate);
    const daySessions = inReportRange ? (sessionsByDate.get(dateKey) || []) : [];
    const sessionEntries = daySessions.map((session) => {
      const sessionKey = buildSessionMetricKey(session);
      const roster = Array.isArray(session?.roster) ? session.roster : [];
      const rosterRow = studentPersonId ? roster.find((row) => idsEqual(row?.personId, studentPersonId)) : null;
      const expectedForSession = !expectedSessionIds || !sessionKey || expectedSessionIds.has(sessionKey);
      const derivedNotApplicable = Boolean(sessionKey && notApplicableSessionIds && notApplicableSessionIds.has(sessionKey));
      const status = resolveEffectiveAttendanceStatus({
        session,
        rosterRow,
        statusMap,
        derivedNotApplicable,
        expectedForSession
      });
      return {
        status,
        timing: status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
          ? { lateMinutes: 0, earlyLeaveMinutes: 0, lateExcused: false, earlyLeaveExcused: false, absenceExcused: false }
          : {
            ...attendanceMatrixMetricsService.normalizeAttendanceTimingFields(rosterRow),
            ...attendanceMatrixMetricsService.normalizeAbsenceExcusedFields(
              attendanceMatrixMetricsService.normalizeLegacyAbsenceExcusedRecord(rosterRow || {})
            )
          }
      };
    });
    const applicableEntries = sessionEntries.filter(
      (entry) => entry.status !== attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
    );
    const selectedEntry = applicableEntries.find(
      (entry) => !attendanceMatrixMetricsService.isUnmarkedAttendanceStatus(entry.status)
    ) || applicableEntries[0] || null;
    const present = selectedEntry?.status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.PRESENT
      || selectedEntry?.status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.LATE;

    out[`attendance_day_${suffix}`] = dayNo;
    if (!inReportRange) {
      out[`attendance_presence_${suffix}`] = 'X';
      out[`attendance_note_${suffix}`] = '';
    } else if (!selectedEntry || selectedEntry.status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE) {
      out[`attendance_presence_${suffix}`] = 'X';
      out[`attendance_note_${suffix}`] = 'No Class';
    } else if (attendanceMatrixMetricsService.isUnmarkedAttendanceStatus(selectedEntry.status)) {
      out[`attendance_presence_${suffix}`] = '*';
      out[`attendance_note_${suffix}`] = 'Not Marked';
    } else {
      out[`attendance_presence_${suffix}`] = present ? 'Y' : 'N';
      out[`attendance_note_${suffix}`] = buildOverallAttendanceNote(selectedEntry.status, selectedEntry.timing);
    }
  }

  return out;
}

function attendanceStatusDetails(statusValue, rosterRow = null) {
  if (attendanceMatrixMetricsService.isUnmarkedAttendanceStatus(statusValue)) {
    return { status: '', label: 'Not Marked' };
  }
  const record = rosterRow
    ? attendanceMatrixMetricsService.normalizeLegacyAbsenceExcusedRecord(rosterRow)
    : null;
  const status = attendanceMatrixMetricsService.normalizeStatus(
    statusValue,
    attendanceMatrixMetricsService.ATTENDANCE_STATUS.ABSENT
  );
  const absenceExcused = record && attendanceMatrixMetricsService.isAbsenceExcused(record);
  if (status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE) {
    return { status, label: 'N/A' };
  }
  if (status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.PRESENT) return { status, label: 'Present' };
  if (status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.LATE) return { status, label: 'Late' };
  if (status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.EXCUSED || absenceExcused) {
    if (status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.ACF) {
      return { status, label: 'Absent Camera Off (Excused)' };
    }
    return { status: attendanceMatrixMetricsService.ATTENDANCE_STATUS.ABSENT, label: 'Absent Excused' };
  }
  if (status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.ACF) {
    return { status, label: 'Absent Camera Off' };
  }
  return { status: attendanceMatrixMetricsService.ATTENDANCE_STATUS.ABSENT, label: 'Absent' };
}

function sessionIncludedForAttendance(session, statusMap) {
  const effectiveStatusMap = statusMap instanceof Map ? statusMap : new Map();
  return !sessionStatusPolicyService.shouldExcludeFromAttendanceByMap(effectiveStatusMap, {
    status: session?.status,
    notes: session?.notes
  });
}

function buildStudentCollectionRow({ personId, person, studentRecord, rosterNameMap, attendanceSummary, index }) {
  const nameParts = getPersonNameParts(person);
  const fallbackName = rosterNameMap?.get(personId) || personId;
  const displayName = getPersonDisplayName(person, fallbackName) || fallbackName;
  const fullName = nameParts.full || displayName;
  return {
    student_no: index + 1,
    student_id: personId,
    student_person_id: personId,
    student_record_id: String(studentRecord?.id || ''),
    student_local_id: String(studentRecord?.localId || ''),
    student_first_name: nameParts.first,
    student_middle_name: nameParts.middle,
    student_last_name: nameParts.last,
    student_full_name: fullName,
    student_full_name_initial: buildNameInitials(fullName),
    student_preferred_name: nameParts.preferred || displayName,
    student_display_name: displayName,
    student_attendance_span_total_sessions: attendanceSummary.totalSessions,
    student_attendance_span_present: attendanceSummary.present,
    student_attendance_span_late: attendanceSummary.late,
    student_attendance_span_excused: attendanceSummary.excused,
    student_attendance_span_absent: attendanceSummary.absent,
    student_attendance_span_acf: attendanceSummary.acf || 0,
    student_attendance_span_na: attendanceSummary.notApplicable,
    student_attendance_span_percent: attendanceSummary.attendancePercent,
    student_attendance_span_late_minutes: attendanceSummary.lateMinutes,
    student_attendance_span_early_leave_minutes: attendanceSummary.earlyLeaveMinutes,
    student_attendance_span_late_excused_sessions: attendanceSummary.lateExcusedSessions || 0,
    student_attendance_span_late_excused_minutes: attendanceSummary.lateExcusedMinutes || 0,
    student_attendance_span_early_leave_excused_sessions: attendanceSummary.earlyLeaveExcusedSessions || 0,
    student_attendance_span_early_leave_excused_minutes: attendanceSummary.earlyLeaveExcusedMinutes || 0
  };
}

function buildSessionCollectionRow(session, index, statusMap = null, options = {}) {
  const summary = buildClassAttendanceSummary(session, statusMap);
  const classData = options?.classData && typeof options.classData === 'object' ? options.classData : {};
  const orgPolicyLayer = options?.orgPolicyLayer && typeof options.orgPolicyLayer === 'object' ? options.orgPolicyLayer : {};
  const matrixPolicy = attendanceMatrixMetricsService.resolvePolicy(classData, orgPolicyLayer);
  const forceNotApplicable = sessionForcesNotApplicableAttendance(session, statusMap);
  const scheduledMinutes = attendanceMatrixMetricsService.scheduledMinutesFromSession(
    session,
    matrixPolicy.scheduledMinutes
  );
  const rosterRecords = (Array.isArray(session?.roster) ? session.roster : []).map((row) => {
    const status = forceNotApplicable
      ? attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
      : attendanceMatrixMetricsService.normalizeStatus(
        row?.attendance,
        attendanceMatrixMetricsService.ATTENDANCE_STATUS.ABSENT
      );
    const timing = status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
      ? { lateMinutes: 0, earlyLeaveMinutes: 0, lateExcused: false, earlyLeaveExcused: false }
      : attendanceMatrixMetricsService.normalizeAttendanceTimingFields(row);
    return {
      status,
      lateMinutes: timing.lateMinutes,
      earlyLeaveMinutes: timing.earlyLeaveMinutes,
      lateExcused: timing.lateExcused,
      earlyLeaveExcused: timing.earlyLeaveExcused,
      scheduledMinutes
    };
  });
  const percent = attendanceMatrixMetricsService.computeRosterAttendancePercent(
    rosterRecords,
    classData,
    orgPolicyLayer
  );
  return {
    session_no: index + 1,
    session_id: String(session?.sessionId || session?.id || ''),
    session_date: String(session?.date || ''),
    session_start_time: String(session?.startTime || ''),
    session_end_time: String(session?.endTime || ''),
    session_status: String(session?.status || ''),
    session_attendance_total: summary.total,
    session_attendance_present: summary.present,
    session_attendance_late: summary.late,
    session_attendance_excused: summary.excused,
    session_attendance_absent: summary.absent,
    session_attendance_acf: summary.acf || 0,
    session_attendance_na: summary.notApplicable,
    session_attendance_percent: percent == null ? 0 : Number(percent)
  };
}

function isScopedSelectedStudentReport(assignment = {}, instance = {}) {
  const scope = String(assignment?.reportScope || '').toLowerCase();
  if (scope !== 'selected_students') return false;
  if (toPublicId(instance?.studentId)) return true;
  const ids = Array.isArray(assignment?.targetStudentIds) ? assignment.targetStudentIds : [];
  return ids.length > 0 && ids.length <= 32;
}

async function loadReportStudentsAndPersons({ assignment, instance, reqUser, dataCache = null }) {
  if (dataCache || isScopedSelectedStudentReport(assignment, instance)) {
    const { students, persons } = await reportExportBatchCacheService.ensureStudentsAndPersons(dataCache, reqUser);
    if (!isScopedSelectedStudentReport(assignment, instance)) {
      return { students, persons };
    }
    const targetPersonIds = new Set();
    const instancePersonId = toPublicId(instance?.studentId);
    if (instancePersonId) targetPersonIds.add(instancePersonId);
    (Array.isArray(assignment?.targetStudentIds) ? assignment.targetStudentIds : []).forEach((id) => {
      const personId = toPublicId(id);
      if (personId) targetPersonIds.add(personId);
    });
    const studentMaps = buildStudentRecordMaps(students);
    const filteredStudents = students.filter((row) => targetPersonIds.has(toPublicId(row?.personId)));
    const filteredPersons = persons.filter((row) => targetPersonIds.has(toPublicId(row?.id)));
    targetPersonIds.forEach((personId) => {
      if (filteredPersons.some((row) => toPublicId(row?.id) === personId)) return;
      const studentRecord = studentMaps.byPersonId.get(personId);
      if (studentRecord) filteredStudents.push(studentRecord);
    });
    return {
      students: filteredStudents.length ? filteredStudents : students,
      persons: filteredPersons.length ? filteredPersons : persons
    };
  }

  const [students, personsPayload] = await Promise.all([
    schoolDataService.fetchAllData('students', {}, reqUser),
    schoolIdentityLookupService.listSchoolPersonRecords({
      reqUser,
      requireSchoolRole: false,
      query: { limit: 5000 }
    })
  ]);
  return {
    students: Array.isArray(students) ? students : [],
    persons: personsPayload?.allRows || personsPayload?.rows || []
  };
}

async function resolveReportCollectionStudentIds({ assignment, instance, classData, periodSessions, students, reqUser, reportPeriod }) {
  const instanceStudentId = toPublicId(instance?.studentId);
  if (instanceStudentId) return [instanceStudentId];

  const scope = String(assignment?.reportScope || '').trim().toLowerCase();
  if (scope === 'selected_students') {
    return [...new Set((Array.isArray(assignment?.targetStudentIds) ? assignment.targetStudentIds : [])
      .map((id) => toPublicId(id))
      .filter(Boolean))];
  }
  if (scope === 'each_student') return [];

  const classId = toPublicId(classData?.id || assignment?.classId);
  const { personByStudentRecordId } = buildStudentRecordMaps(students);
  const snapshot = classId
    ? await classEnrollmentReadService.listActiveStudentIdsForClass({
      classId,
      classItem: classData,
      reqUser,
      activeOrgId: classData?.orgId || assignment?.orgId || reqUser?.activeOrgId || '',
      sessionDates: (Array.isArray(periodSessions) ? periodSessions : []).map((row) => String(row?.date || '').trim()).filter(Boolean),
      startDate: reportPeriod?.startDate || '',
      endDate: reportPeriod?.dueDate || '',
      canonicalStatuses: classEnrollmentReadService.getReportRosterStatusesForClass(classData)
    })
    : null;
  const fromEnrollment = snapshot?.studentIds instanceof Set ? [...snapshot.studentIds] : [];
  const resolved = fromEnrollment
    .map((studentId) => personByStudentRecordId.get(toPublicId(studentId)))
    .filter(Boolean);
  if (resolved.length) return [...new Set(resolved)];

  const fromRoster = [];
  (Array.isArray(periodSessions) ? periodSessions : []).forEach((session) => {
    (Array.isArray(session?.roster) ? session.roster : []).forEach((row) => {
      const personId = toPublicId(row?.personId);
      if (personId) fromRoster.push(personId);
    });
  });
  return [...new Set(fromRoster)];
}

async function buildReportDocxCollections({ instance, assignment, reqUser, dataCache = null }) {
  const classId = toPublicId(assignment?.classId || instance?.classId);
  let classData = null;
  let allSessionsRaw = [];
  if (classId) {
    const bundle = await reportExportBatchCacheService.getOrLoadClassBundle(dataCache, classId, reqUser);
    classData = bundle.classData;
    allSessionsRaw = bundle.sessions;
  }
  const { students, persons } = await loadReportStudentsAndPersons({
    assignment,
    instance,
    reqUser,
    dataCache
  });

  const allSessions = Array.isArray(allSessionsRaw) ? allSessionsRaw : [];
  const selectedSession = allSessions.find((row) => idsEqual(row?.sessionId, assignment?.sessionId || instance?.sessionId)) ||
    allSessions.find((row) => String(row?.date || '') === String(assignment?.sessionDate || instance?.sessionDate || '')) ||
    null;
  const reportPeriod = resolveReportPeriod(assignment || instance || {}, selectedSession);
  const statusMap = await sessionStatusPolicyService.getStatusMap(
    toPublicId(classData?.orgId || assignment?.orgId || reqUser?.activeOrgId || ''),
    { includeInactive: true }
  );
  const orgPolicyLayer = await attendanceMatrixPolicyModel.getPolicyForOrg(
    toPublicId(classData?.orgId || assignment?.orgId || reqUser?.activeOrgId || '')
  );
  const periodSessions = filterSessionsByDateRange(allSessions, reportPeriod.startDate, reportPeriod.dueDate)
    .filter((session) => sessionIncludedForAttendance(session, statusMap))
    .sort((a, b) => `${String(a?.date || '')}T${String(a?.startTime || '00:00')}`.localeCompare(`${String(b?.date || '')}T${String(b?.startTime || '00:00')}`));
  const periodSessionsGrade = filterPeriodSessionsForGradeMetrics(allSessions, reportPeriod.startDate, reportPeriod.dueDate, statusMap);
  const rosterNameMap = buildRosterNameMap(periodSessions);
  const personMap = buildPersonMap(persons);
  const studentMaps = buildStudentRecordMaps(students);
  const targetStudentIds = await resolveReportCollectionStudentIds({
    assignment,
    instance,
    classData,
    periodSessions,
    students,
    reqUser,
    reportPeriod
  });

  const studentContexts = [];
  for (const personId of targetStudentIds) {
    const studentRecord = studentMaps.byPersonId.get(personId) || null;
    // eslint-disable-next-line no-await-in-loop
    const applicability = await buildStudentAttendanceApplicabilityContext({
      classData,
      sessions: periodSessions,
      studentRecord,
      studentPersonId: personId,
      reqUser,
      orgId: toPublicId(classData?.orgId || assignment?.orgId || reqUser?.activeOrgId || '')
    });
    // eslint-disable-next-line no-await-in-loop
    const attendanceSummary = await buildStudentAttendanceSummary(periodSessions, personId, statusMap, {
      countMissingAsAbsent: true,
      classData,
      orgPolicyLayer,
      ...applicability
    });
    studentContexts.push({
      personId,
      studentRecord,
      person: personMap.get(personId) || null,
      applicability,
      attendanceSummary
    });
  }

  const studentRows = studentContexts.map((context, index) => buildStudentCollectionRow({
    ...context,
    rosterNameMap,
    index
  }));
  const sessionRows = periodSessions.map((session, index) => buildSessionCollectionRow(session, index, statusMap, {
    classData,
    orgPolicyLayer
  }));
  const attendanceRows = [];
  studentContexts.forEach((context, studentIndex) => {
    periodSessions.forEach((session, sessionIndex) => {
      const sessionKey = buildSessionMetricKey(session);
      const roster = Array.isArray(session?.roster) ? session.roster : [];
      const rosterRow = roster.find((row) => idsEqual(row?.personId, context.personId));
      const derivedNotApplicable = sessionKey && context.applicability?.notApplicableSessionIds instanceof Set && context.applicability.notApplicableSessionIds.has(sessionKey);
      const expectedSessionIds = context.applicability?.expectedSessionIds instanceof Set ? context.applicability.expectedSessionIds : null;
      const expectedForSession = !expectedSessionIds || !sessionKey || expectedSessionIds.has(sessionKey);
      const statusSource = resolveEffectiveAttendanceStatus({
        session,
        rosterRow,
        statusMap,
        derivedNotApplicable,
        expectedForSession
      });
      const statusDetails = attendanceStatusDetails(statusSource, rosterRow);
      const studentRow = studentRows[studentIndex] || {};
      const timing = statusDetails.status === attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
        ? { lateMinutes: 0, earlyLeaveMinutes: 0, lateExcused: false, earlyLeaveExcused: false }
        : attendanceMatrixMetricsService.normalizeAttendanceTimingFields(rosterRow);
      attendanceRows.push({
        row_no: attendanceRows.length + 1,
        student_no: studentIndex + 1,
        session_no: sessionIndex + 1,
        student_id: context.personId,
        student_person_id: context.personId,
        student_full_name: studentRow.student_full_name || context.personId,
        student_display_name: studentRow.student_display_name || studentRow.student_full_name || context.personId,
        session_id: String(session?.sessionId || session?.id || ''),
        session_date: String(session?.date || ''),
        session_start_time: String(session?.startTime || ''),
        session_end_time: String(session?.endTime || ''),
        attendance_status: statusDetails.status,
        attendance_status_label: statusDetails.label,
        attendance_late_minutes: timing.lateMinutes,
        attendance_early_leave_minutes: timing.earlyLeaveMinutes,
        attendance_late_excused: timing.lateExcused,
        attendance_early_leave_excused: timing.earlyLeaveExcused
      });
    });
  });

  const gradebookSkillRows = [];
  studentContexts.forEach((context, studentIndex) => {
    const skillStats = computeReportPeriodGradebookSkillStats(periodSessionsGrade, context.personId, statusMap);
    const studentRow = studentRows[studentIndex] || {};
    (skillStats.skillRows || []).forEach((row) => {
      gradebookSkillRows.push({
        row_no: gradebookSkillRows.length + 1,
        student_no: studentIndex + 1,
        student_id: context.personId,
        student_person_id: context.personId,
        student_full_name: studentRow.student_full_name || context.personId,
        student_display_name: studentRow.student_display_name || studentRow.student_full_name || context.personId,
        skill_id: row.skill_id,
        skill_name: row.skill_name,
        activity_count: row.activity_count,
        avg_percent: row.avg_percent,
        min_percent: row.min_percent,
        max_percent: row.max_percent,
        points_earned: row.points_earned,
        points_possible: row.points_possible
      });
    });
  });

  const studentClbEntries = [];
  studentContexts.forEach((context, studentIndex) => {
    const studentRow = studentRows[studentIndex] || {};
    getSortedClbLevelHistory(context.studentRecord, { asOfDate: reportPeriod.dueDate }).forEach((entry, entryIndex) => {
      studentClbEntries.push({
        row_no: studentClbEntries.length + 1,
        student_no: studentIndex + 1,
        clb_entry_no: entryIndex + 1,
        student_id: context.personId,
        student_person_id: context.personId,
        student_full_name: studentRow.student_full_name || context.personId,
        student_display_name: studentRow.student_display_name || studentRow.student_full_name || context.personId,
        clb_entry_id: String(entry?.id || ''),
        clb_recorded_at: String(entry?.recordedAt || ''),
        clb_result_recorded_at: String(entry?.resultRecordedAt || ''),
        clb_is_latest: entryIndex === 0,
        clb_goal_listening: String(entry?.goal?.listening || ''),
        clb_goal_speaking: String(entry?.goal?.speaking || ''),
        clb_goal_reading: String(entry?.goal?.reading || ''),
        clb_goal_writing: String(entry?.goal?.writing || ''),
        clb_current_listening: String(entry?.current?.listening || ''),
        clb_current_speaking: String(entry?.current?.speaking || ''),
        clb_current_reading: String(entry?.current?.reading || ''),
        clb_current_writing: String(entry?.current?.writing || ''),
        clb_result_listening: String(entry?.result?.listening || ''),
        clb_result_speaking: String(entry?.result?.speaking || ''),
        clb_result_reading: String(entry?.result?.reading || ''),
        clb_result_writing: String(entry?.result?.writing || ''),
        clb_note: String(entry?.note || '').trim(),
        clb_evaluation_type: String(entry?.evaluationType || 'referral').trim(),
        clb_evaluation_teacher_id: String(entry?.evaluationTeacherId || '').trim(),
        clb_evaluation_teacher_label: String(entry?.evaluationTeacherLabel || '').trim()
      });
    });
  });

  return {
    students: studentRows,
    attendance_sessions: sessionRows,
    student_attendance_rows: attendanceRows,
    gradebook_skill_rows: gradebookSkillRows,
    student_clb_entries: studentClbEntries
  };
}

function resolveClbAsOfDate(options = {}) {
  const raw = String(options?.asOfDate || options?.asOfDueDate || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  return toDateOnly(raw);
}

function clbEntryOnOrBeforeDate(entry, asOfDate = '') {
  const asOfTs = parseDateOnlyToUtcDay(asOfDate);
  if (!Number.isFinite(asOfTs)) return true;
  const entryTs = parseDateOnlyToUtcDay(String(entry?.recordedAt || '').trim());
  return Number.isFinite(entryTs) && entryTs <= asOfTs;
}

function getSortedClbLevelHistory(studentRecord = {}, options = {}) {
  const history = Array.isArray(studentRecord?.clbLevelHistory) ? studentRecord.clbLevelHistory : [];
  const asOfDate = resolveClbAsOfDate(options);
  const filtered = asOfDate
    ? history.filter((entry) => clbEntryOnOrBeforeDate(entry, asOfDate))
    : history;
  return [...filtered].sort((a, b) => {
    const dateCmp = String(b?.recordedAt || '').localeCompare(String(a?.recordedAt || ''));
    if (dateCmp !== 0) return dateCmp;
    return String(b?.id || '').localeCompare(String(a?.id || ''));
  });
}

function getLatestClbLevelEntry(studentRecord = {}, options = {}) {
  const sorted = getSortedClbLevelHistory(studentRecord, options);
  return sorted[0] || null;
}

const PREFILL_COMPUTE_BUNDLE = Object.freeze({
  CORE: 'core',
  CLASS_SESSION_ATTENDANCE: 'classSessionAttendance',
  CLASS_ATTENDANCE_SPAN: 'classAttendanceSpan',
  STUDENT_SESSION_ATTENDANCE: 'studentSessionAttendance',
  STUDENT_ATTENDANCE_SPAN: 'studentAttendanceSpan',
  STUDENT_PUNCTUALITY_SPAN: 'studentPunctualitySpan',
  STUDENT_SESSION_RATING_SPAN: 'studentSessionRatingSpan',
  OVERALL_ATTENDANCE_DAYS: 'overallAttendanceDays',
  GRADEBOOK_PERIOD: 'gradebookPeriod',
  GRADEBOOK_SKILLS: 'gradebookSkills',
  EXAM_PERIOD: 'examPeriod',
  STUDENT_IDENTITY: 'studentIdentity',
  STUDENT_RECORD: 'studentRecord',
  ENROLLMENT_CLAIM: 'enrollmentClaim',
  CLB: 'clb',
  STUDENT_ORG_MEMBERSHIP: 'studentOrgMembership'
});

const ALL_PREFILL_COMPUTE_BUNDLES = new Set(Object.values(PREFILL_COMPUTE_BUNDLE));

let prefillKeyBundleLookupCache = null;

function classifyStudentOnlyPrefillKeyToBundle(rawKey = '') {
  const token = normalizeSnapshotKey(rawKey).toLowerCase();
  if (!token) return PREFILL_COMPUTE_BUNDLE.STUDENT_IDENTITY;
  if (/^attendance_day_\d{2}$/.test(token) || /^attendance_presence_\d{2}$/.test(token) || /^attendance_note_\d{2}$/.test(token)) {
    return PREFILL_COMPUTE_BUNDLE.OVERALL_ATTENDANCE_DAYS;
  }
  if (token.startsWith('student_attendance_span_')) return PREFILL_COMPUTE_BUNDLE.STUDENT_ATTENDANCE_SPAN;
  if (token.startsWith('student_punctuality_span_')) return PREFILL_COMPUTE_BUNDLE.STUDENT_PUNCTUALITY_SPAN;
  if (token.startsWith('student_session_rating_span_')) return PREFILL_COMPUTE_BUNDLE.STUDENT_SESSION_RATING_SPAN;
  if (token.startsWith('student_attendance_') || token.startsWith('student_late_') || token.startsWith('student_early_leave_')) {
    return PREFILL_COMPUTE_BUNDLE.STUDENT_SESSION_ATTENDANCE;
  }
  if (token === 'enrollment_claim_number' || token === 'student_id_at_funder') {
    return PREFILL_COMPUTE_BUNDLE.ENROLLMENT_CLAIM;
  }
  if (token.startsWith('clb_')) return PREFILL_COMPUTE_BUNDLE.CLB;
  if (token === 'student_org_member_role' || token === 'student_org_member_status') {
    return PREFILL_COMPUTE_BUNDLE.STUDENT_ORG_MEMBERSHIP;
  }
  if (token === 'student_record_id' || token === 'student_local_id' || token.startsWith('student_enrollment_')
    || token.startsWith('student_country_of_') || token.startsWith('student_fee_') || token.startsWith('student_academic_')
    || token.startsWith('student_sending_') || token.startsWith('student_funder_') || token === 'student_student_account_id'
    || token === 'student_self_fund' || token === 'student_record_notes' || token === 'student_funder_note') {
    return PREFILL_COMPUTE_BUNDLE.STUDENT_RECORD;
  }
  return PREFILL_COMPUTE_BUNDLE.STUDENT_IDENTITY;
}

function getPrefillKeyBundleLookup() {
  if (prefillKeyBundleLookupCache) return prefillKeyBundleLookupCache;
  const map = new Map();
  const catalog = getPrefillCatalog();
  const staticGroupBundles = {
    common: PREFILL_COMPUTE_BUNDLE.CORE,
    gradebookPeriodClass: PREFILL_COMPUTE_BUNDLE.GRADEBOOK_PERIOD,
    gradebookPeriodStudent: PREFILL_COMPUTE_BUNDLE.GRADEBOOK_PERIOD,
    gradebookPeriodSkillsClass: PREFILL_COMPUTE_BUNDLE.GRADEBOOK_SKILLS,
    gradebookPeriodSkillsStudent: PREFILL_COMPUTE_BUNDLE.GRADEBOOK_SKILLS,
    examPeriodClass: PREFILL_COMPUTE_BUNDLE.EXAM_PERIOD,
    examPeriodStudent: PREFILL_COMPUTE_BUNDLE.EXAM_PERIOD
  };
  Object.entries(catalog).forEach(([groupName, rows]) => {
    (Array.isArray(rows) ? rows : []).forEach((row) => {
      const key = normalizeSnapshotKey(row?.key || '');
      if (!key) return;
      let bundle = staticGroupBundles[groupName];
      if (groupName === 'classOnly') {
        bundle = key.includes('_span_')
          ? PREFILL_COMPUTE_BUNDLE.CLASS_ATTENDANCE_SPAN
          : PREFILL_COMPUTE_BUNDLE.CLASS_SESSION_ATTENDANCE;
      } else if (groupName === 'studentOnly') {
        bundle = classifyStudentOnlyPrefillKeyToBundle(key);
      }
      map.set(key.toLowerCase(), bundle || PREFILL_COMPUTE_BUNDLE.CORE);
    });
  });
  prefillKeyBundleLookupCache = map;
  return map;
}

function normalizeRequiredKeySet(requiredKeys = null) {
  if (requiredKeys instanceof Set) {
    const out = new Set();
    requiredKeys.forEach((rawKey) => {
      const key = normalizeSnapshotKey(rawKey);
      if (key) out.add(key);
    });
    return out.size ? out : null;
  }
  if (Array.isArray(requiredKeys) && requiredKeys.length) {
    const out = new Set();
    requiredKeys.forEach((rawKey) => {
      const key = normalizeSnapshotKey(rawKey);
      if (key) out.add(key);
    });
    return out.size ? out : null;
  }
  return null;
}

function resolvePrefillBundlesForKeys(requiredKeySet = null) {
  if (!requiredKeySet || !requiredKeySet.size) {
    return new Set(ALL_PREFILL_COMPUTE_BUNDLES);
  }
  const bundles = new Set([PREFILL_COMPUTE_BUNDLE.CORE]);
  const lookup = getPrefillKeyBundleLookup();
  requiredKeySet.forEach((rawKey) => {
    const key = normalizeSnapshotKey(rawKey);
    if (!key) return;
    const mapped = lookup.get(key.toLowerCase());
    if (mapped) {
      bundles.add(mapped);
      return;
    }
    if (isKnownPrefillKey(key)) {
      bundles.add(PREFILL_COMPUTE_BUNDLE.CORE);
      return;
    }
    bundles.add(PREFILL_COMPUTE_BUNDLE.CORE);
  });
  if ([...requiredKeySet].some((key) => String(key).toLowerCase().startsWith('student_'))) {
    bundles.add(PREFILL_COMPUTE_BUNDLE.STUDENT_IDENTITY);
  }
  return bundles;
}

function resolveTemplateUsedKeys(template) {
  return resolveLegacyTemplateFillKeys(template);
}

function reconcileTemplateSnapshotKeys(template = {}) {
  const usedKeys = resolveTemplateUsedKeys(template);
  const existing = resolveTemplateLockKeys(template);
  const seen = new Set(existing.map((key) => key.toLowerCase()));
  const snapshotKeys = [...existing];
  const addedKeys = [];
  usedKeys.forEach((rawKey) => {
    const key = normalizeSnapshotKey(rawKey);
    if (!key) return;
    const lower = key.toLowerCase();
    if (seen.has(lower)) return;
    seen.add(lower);
    snapshotKeys.push(key);
    addedKeys.push(key);
  });
  return { snapshotKeys, addedKeys };
}

async function buildPrefillSnapshot({
  assignment,
  teacherId = '',
  studentId = '',
  reqUser,
  requiredKeys = null,
  dataCache = null
}) {
  const requiredKeySet = normalizeRequiredKeySet(requiredKeys);
  const bundles = resolvePrefillBundlesForKeys(requiredKeySet);
  const wants = (bundleId) => bundles.has(bundleId);

  const needsStudentsTable = wants(PREFILL_COMPUTE_BUNDLE.STUDENT_RECORD)
    || wants(PREFILL_COMPUTE_BUNDLE.ENROLLMENT_CLAIM)
    || wants(PREFILL_COMPUTE_BUNDLE.CLB)
    || wants(PREFILL_COMPUTE_BUNDLE.EXAM_PERIOD);
  const needsAttendanceWork = wants(PREFILL_COMPUTE_BUNDLE.CLASS_SESSION_ATTENDANCE)
    || wants(PREFILL_COMPUTE_BUNDLE.CLASS_ATTENDANCE_SPAN)
    || wants(PREFILL_COMPUTE_BUNDLE.STUDENT_SESSION_ATTENDANCE)
    || wants(PREFILL_COMPUTE_BUNDLE.STUDENT_ATTENDANCE_SPAN)
    || wants(PREFILL_COMPUTE_BUNDLE.STUDENT_PUNCTUALITY_SPAN)
    || wants(PREFILL_COMPUTE_BUNDLE.STUDENT_SESSION_RATING_SPAN)
    || wants(PREFILL_COMPUTE_BUNDLE.OVERALL_ATTENDANCE_DAYS);

  const classIdForQuery = toPublicId(assignment.classId);
  const classBundle = classIdForQuery
    ? await reportExportBatchCacheService.getOrLoadClassBundle(dataCache, classIdForQuery, reqUser)
    : { classData: null, sessions: [] };
  const classData = classBundle.classData;
  const sessions = classBundle.sessions;
  const [rosterData, organizations] = await Promise.all([
    needsStudentsTable || needsAttendanceWork
      ? loadReportStudentsAndPersons({
        assignment,
        instance: { studentId },
        reqUser,
        dataCache
      })
      : Promise.resolve({ students: [], persons: [] }),
    dataServiceGlobal.fetchData('organizations', {}, reqUser)
  ]);
  const persons = rosterData.persons || [];
  const [students, examAssignmentsForClass, enrollmentPeriodRows] = await Promise.all([
    needsStudentsTable
      ? Promise.resolve(rosterData.students || [])
      : Promise.resolve([]),
    wants(PREFILL_COMPUTE_BUNDLE.EXAM_PERIOD) && classIdForQuery
      ? schoolDataService.fetchData('examAssignments', { classId__eq: classIdForQuery }, reqUser)
      : Promise.resolve([]),
    (wants(PREFILL_COMPUTE_BUNDLE.ENROLLMENT_CLAIM) || wants(PREFILL_COMPUTE_BUNDLE.STUDENT_RECORD)) && classIdForQuery
      ? schoolDataService.getClassEnrollmentPeriodsByClassId(classIdForQuery, reqUser)
      : Promise.resolve([])
  ]);
  const session = sessions.find((row) => idsEqual(row.sessionId, assignment.sessionId)) ||
    sessions.find((row) => String(row.date || '') === String(assignment.sessionDate || '')) ||
    null;

  const personMap = new Map();
  persons.forEach((person) => {
    const id = toPublicId(person?.id);
    if (!id) return;
    personMap.set(id, getPersonDisplayName(person, id));
  });
  const resolvedTeacherId = toPublicId(teacherId || session?.delivery?.deliveredBy || assignment?.teacherIds?.[0]);
  const resolvedTeacherName = personMap.get(resolvedTeacherId) || resolvedTeacherId || '';

  const reportPeriod = resolveReportPeriod(assignment, session);
  const studentPersonId = toPublicId(studentId);
  const studentRecord = students.find((row) => idsEqual(row?.personId, studentPersonId)) || null;
  const studentPerson = persons.find((row) => idsEqual(row?.id, studentPersonId)) || null;
  const studentToPersonMap = new Map();
  (Array.isArray(students) ? students : []).forEach((row) => {
    const sid = toPublicId(row?.id);
    const pid = toPublicId(row?.personId);
    if (sid && pid) studentToPersonMap.set(sid, pid);
  });
  let enrollmentClaimNumber = '';
  const shouldResolveEnrollmentClaim = wants(PREFILL_COMPUTE_BUNDLE.ENROLLMENT_CLAIM)
    || wants(PREFILL_COMPUTE_BUNDLE.STUDENT_RECORD);
  if (shouldResolveEnrollmentClaim) {
    let claimStudentRecord = studentRecord;
    const chosenEnrollmentPeriod = reportFunderDocxService.pickEnrollmentPeriodForReportWindow({
      periodRows: enrollmentPeriodRows,
      studentId: studentRecord?.id,
      personId: studentPersonId,
      studentToPersonMap,
      windowStart: reportPeriod.startDate,
      windowEnd: reportPeriod.dueDate
    });
    if (
      chosenEnrollmentPeriod?.claimNumberId
        && claimStudentRecord
        && !studentClaimNumberService.resolveClaimFromStudent(
          claimStudentRecord,
          chosenEnrollmentPeriod.claimNumberId
        )
    ) {
      const reloadedStudent = await schoolDataService.getDataById(
        'students',
        toPublicId(claimStudentRecord.id),
        reqUser
      );
      if (reloadedStudent) claimStudentRecord = reloadedStudent;
    }
    enrollmentClaimNumber = reportFunderDocxService.resolveEnrollmentClaimNumberForReportPeriod({
      periodRows: enrollmentPeriodRows,
      studentId: claimStudentRecord?.id,
      personId: studentPersonId,
      studentToPersonMap,
      windowStart: reportPeriod.startDate,
      windowEnd: reportPeriod.dueDate,
      studentRecord: claimStudentRecord,
      students
    });
  }
  const reportOrgId = toPublicId(classData?.orgId || assignment?.orgId || studentRecord?.orgId);
  let statusMap = {};
  let orgPolicyLayer = {};
  if (needsAttendanceWork) {
    statusMap = await sessionStatusPolicyService.getStatusMap(reportOrgId || reqUser?.activeOrgId || '', { includeInactive: true });
    orgPolicyLayer = await attendanceMatrixPolicyModel.getPolicyForOrg(reportOrgId || reqUser?.activeOrgId || '');
  }
  const classAttendance = needsAttendanceWork
    ? buildClassAttendanceSummary(session, statusMap)
    : { total: 0, present: 0, late: 0, excused: 0, absent: 0, acf: 0, notApplicable: 0 };
  const periodSessions = filterSessionsByDateRange(sessions, reportPeriod.startDate, reportPeriod.dueDate);
  let allAttendanceApplicabilityContext = {};
  if (needsAttendanceWork && !studentPersonId) {
    allAttendanceApplicabilityContext = await buildStudentAttendanceApplicabilityContext({
      classData,
      sessions,
      studentRecord,
      studentPersonId,
      reqUser,
      orgId: reportOrgId || reqUser?.activeOrgId || ''
    });
  }
  let attendanceApplicabilityContext = {};
  const needsPeriodStudentApplicability = needsAttendanceWork && Boolean(studentPersonId)
    && (wants(PREFILL_COMPUTE_BUNDLE.STUDENT_SESSION_ATTENDANCE)
      || wants(PREFILL_COMPUTE_BUNDLE.STUDENT_ATTENDANCE_SPAN)
      || wants(PREFILL_COMPUTE_BUNDLE.STUDENT_PUNCTUALITY_SPAN)
      || wants(PREFILL_COMPUTE_BUNDLE.OVERALL_ATTENDANCE_DAYS));
  if (needsPeriodStudentApplicability) {
    attendanceApplicabilityContext = await buildStudentAttendanceApplicabilityContext({
      classData,
      sessions: periodSessions,
      studentRecord,
      studentPersonId,
      reqUser,
      orgId: reportOrgId || reqUser?.activeOrgId || ''
    });
  }
  const studentAttendanceSessions = studentPersonId ? periodSessions : sessions;
  const studentAttendanceApplicability = studentPersonId ? attendanceApplicabilityContext : allAttendanceApplicabilityContext;
  const studentAttendance = needsAttendanceWork && wants(PREFILL_COMPUTE_BUNDLE.STUDENT_SESSION_ATTENDANCE)
    ? await buildStudentAttendanceSummary(studentAttendanceSessions, studentId, statusMap, {
      countMissingAsAbsent: Boolean(studentPersonId),
      classData,
      orgPolicyLayer,
      ...studentAttendanceApplicability
    })
    : {
      totalSessions: 0,
      present: 0,
      late: 0,
      excused: 0,
      absent: 0,
      acf: 0,
      notApplicable: 0,
      attendancePercent: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      lateExcusedSessions: 0,
      lateExcusedMinutes: 0,
      earlyLeaveExcusedSessions: 0,
      earlyLeaveExcusedMinutes: 0
    };
  const periodSessionsGrade = wants(PREFILL_COMPUTE_BUNDLE.GRADEBOOK_PERIOD) || wants(PREFILL_COMPUTE_BUNDLE.GRADEBOOK_SKILLS)
    ? filterPeriodSessionsForGradeMetrics(sessions, reportPeriod.startDate, reportPeriod.dueDate, statusMap)
    : [];
  const gradebookPeriodStats = wants(PREFILL_COMPUTE_BUNDLE.GRADEBOOK_PERIOD)
    ? computeReportPeriodGradebookStats(periodSessionsGrade, studentPersonId, statusMap)
    : {};
  const gradebookSkillPeriodStats = wants(PREFILL_COMPUTE_BUNDLE.GRADEBOOK_SKILLS)
    ? computeReportPeriodGradebookSkillStats(periodSessionsGrade, studentPersonId, statusMap)
    : { skillRows: [] };
  const { skillRows: _skillRows, ...gradebookSkillPrefillStats } = gradebookSkillPeriodStats;
  const examRows = Array.isArray(examAssignmentsForClass) ? examAssignmentsForClass : [];
  const examPeriodStats = wants(PREFILL_COMPUTE_BUNDLE.EXAM_PERIOD)
    ? computeReportPeriodExamStats(
      examRows,
      classData?.orgId,
      reportPeriod.startDate,
      reportPeriod.dueDate,
      studentRecord?.id
    )
    : {};
  const classAttendanceSpan = wants(PREFILL_COMPUTE_BUNDLE.CLASS_ATTENDANCE_SPAN)
    ? await buildClassAttendanceSpanSummary(periodSessions, statusMap, {
      classData,
      orgPolicyLayer
    })
    : {
      sessionCount: 0,
      uniqueStudents: 0,
      total: 0,
      present: 0,
      late: 0,
      excused: 0,
      absent: 0,
      acf: 0,
      notApplicable: 0,
      attendancePercent: 0
    };
  const studentAttendanceSpan = wants(PREFILL_COMPUTE_BUNDLE.STUDENT_ATTENDANCE_SPAN)
    ? await buildStudentAttendanceSummary(periodSessions, studentId, statusMap, {
      countMissingAsAbsent: true,
      classData,
      orgPolicyLayer,
      ...attendanceApplicabilityContext
    })
    : {
      totalSessions: 0,
      present: 0,
      late: 0,
      excused: 0,
      absent: 0,
      acf: 0,
      notApplicable: 0,
      attendancePercent: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      lateExcusedSessions: 0,
      lateExcusedMinutes: 0,
      earlyLeaveExcusedSessions: 0,
      earlyLeaveExcusedMinutes: 0
    };
  const studentPunctualitySpan = wants(PREFILL_COMPUTE_BUNDLE.STUDENT_PUNCTUALITY_SPAN)
    ? buildStudentPunctualitySummary(periodSessions, studentId, statusMap, {
      classData,
      orgPolicyLayer,
      notApplicableSessionIds: attendanceApplicabilityContext.notApplicableSessionIds,
      expectedSessionIds: attendanceApplicabilityContext.expectedSessionIds,
      buildSessionMetricKey
    })
    : {
      attendedSessions: 0,
      onTimeSessions: 0,
      lateSessions: 0,
      leftEarlySessions: 0,
      lateMinutes: 0,
      leftEarlyMinutes: 0,
      lateExcusedSessions: 0,
      lateExcusedMinutes: 0,
      leftEarlyExcusedSessions: 0,
      leftEarlyExcusedMinutes: 0,
      totalIssueSessions: 0,
      punctualityPercent: 0,
      punctualityLabel: ''
    };
  const studentSessionRatingSpan = wants(PREFILL_COMPUTE_BUNDLE.STUDENT_SESSION_RATING_SPAN)
    ? buildStudentSessionRatingSummary(periodSessions, studentId, statusMap, {
      classData,
      orgPolicyLayer
    })
    : {
      ratedSessions: 0,
      classEffortPercent: 0,
      classParticipationPercent: 0,
      respectsTeachersPercent: 0,
      respectsStudentsPercent: 0
    };
  const overallAttendanceDayPrefill = wants(PREFILL_COMPUTE_BUNDLE.OVERALL_ATTENDANCE_DAYS)
    ? buildOverallAttendanceDayPrefill({
      sessions: periodSessions,
      studentPersonId,
      statusMap,
      applicability: attendanceApplicabilityContext,
      reportPeriod
    })
    : {};
  const useStudentPrimaryAttendance = Boolean(studentPersonId)
    && (wants(PREFILL_COMPUTE_BUNDLE.STUDENT_ATTENDANCE_SPAN)
      || wants(PREFILL_COMPUTE_BUNDLE.STUDENT_SESSION_ATTENDANCE));
  const primaryAttendance = useStudentPrimaryAttendance
    ? {
      total: studentAttendanceSpan.totalSessions,
      present: studentAttendanceSpan.attendancePercent,
      late: studentAttendanceSpan.late,
      excused: studentAttendanceSpan.excused,
      absent: studentAttendanceSpan.absent,
      acf: studentAttendanceSpan.acf || 0,
      notApplicable: studentAttendanceSpan.notApplicable
    }
    : classAttendance;
  const reportOrg = organizations.find((row) => idsEqual(row?.id, reportOrgId)) || null;
  const studentOrgId = toPublicId(studentRecord?.orgId || reportOrgId);
  const studentOrg = organizations.find((row) => idsEqual(row?.id, studentOrgId)) || null;
  const studentOrgMembership = findOrgMembership(studentPerson, studentOrgId);
  const studentAddress = getAddressFromPerson(studentPerson);
  const studentNameParts = getPersonNameParts(studentPerson);
  const latestClbLevelEntry = wants(PREFILL_COMPUTE_BUNDLE.CLB)
    ? getLatestClbLevelEntry(studentRecord, { asOfDate: reportPeriod.dueDate })
    : null;

  const snapshot = {
    teacher_id: resolvedTeacherId,
    teacher_name: resolvedTeacherName,
    class_id: String(classData?.id || assignment.classId || ''),
    class_name: String(classData?.title || ''),
    report_org_id: reportOrgId,
    report_org_name: getPreferredOrgName(reportOrg),
    report_date: toDateOnly(new Date()),
    report_period_start_date: reportPeriod.startDate,
    report_period_due_date: reportPeriod.dueDate,
    report_period_days: getRangeDaysInclusive(reportPeriod.startDate, reportPeriod.dueDate),
    report_period_month_name: formatReportPeriodMonthName(reportPeriod.startDate),
    session_id: String(session?.sessionId || assignment.sessionId || ''),
    session_date: String(session?.date || assignment.sessionDate || ''),
    session_start_time: String(session?.startTime || ''),
    session_end_time: String(session?.endTime || ''),
    student_id: studentPersonId,
    student_record_id: String(studentRecord?.id || ''),
    student_local_id: String(studentRecord?.localId || ''),
    student_org_id: studentOrgId,
    student_org_name: getPreferredOrgName(studentOrg),
    student_first_name: studentNameParts.first,
    student_middle_name: studentNameParts.middle,
    student_last_name: studentNameParts.last,
    student_full_name: studentNameParts.full,
    student_names_initial: buildStudentNamesInitial(studentNameParts),
    student_full_name_initial: buildNameInitials(studentNameParts.full),
    student_preferred_name: studentNameParts.preferred,
    student_active: studentPerson ? studentPerson?.active === true : '',
    student_gender: String(studentPerson?.demographics?.gender || ''),
    student_date_of_birth: String(studentPerson?.demographics?.dateOfBirth || ''),
    student_email: getPrimaryEmailFromPerson(studentPerson),
    ...buildStudentPhonePrefillFields(studentPerson),
    student_avatar_url: String(studentPerson?.avatarUrl || ''),
    student_person_notes: String(studentPerson?.notes || ''),
    student_address_line1: String(studentAddress?.line1 || ''),
    student_address_line2: String(studentAddress?.line2 || ''),
    student_city: String(studentAddress?.city || ''),
    student_province: String(studentAddress?.province || studentAddress?.state || ''),
    student_postal_code: String(studentAddress?.postalCode || studentAddress?.zipCode || ''),
    student_country: String(studentAddress?.country || ''),
    student_enrollment_date: String(studentRecord?.enrollmentDate || ''),
    student_country_of_origin: String(studentRecord?.countryOfOrigin || ''),
    student_fee_category: String(studentRecord?.feeCategory || ''),
    student_academic_status: String(studentRecord?.academicStatus || ''),
    student_sending_organization: String(studentRecord?.sendingOrganization || ''),
    student_funder_organization: String(studentRecord?.funderOrganization || ''),
    student_funder_account_id: String(studentRecord?.funderAccountId || ''),
    student_student_account_id: String(studentRecord?.studentAccountId || ''),
    enrollment_claim_number: enrollmentClaimNumber,
    student_id_at_funder: enrollmentClaimNumber || String(studentRecord?.studentIdAtFunder || ''),
    student_self_fund: studentRecord ? studentRecord?.selfFund === true : '',
    student_funder_note: String(studentRecord?.funderNote || ''),
    student_record_notes: String(studentRecord?.notes || ''),
    CLB_goal_listening: String(latestClbLevelEntry?.goal?.listening || ''),
    CLB_goal_speaking: String(latestClbLevelEntry?.goal?.speaking || ''),
    CLB_goal_reading: String(latestClbLevelEntry?.goal?.reading || ''),
    CLB_goal_writing: String(latestClbLevelEntry?.goal?.writing || ''),
    CLB_current_listening: String(latestClbLevelEntry?.current?.listening || ''),
    CLB_current_speaking: String(latestClbLevelEntry?.current?.speaking || ''),
    CLB_current_reading: String(latestClbLevelEntry?.current?.reading || ''),
    CLB_current_writing: String(latestClbLevelEntry?.current?.writing || ''),
    CLB_latest_recorded_at: String(latestClbLevelEntry?.recordedAt || ''),
    CLB_latest_result_recorded_at: String(latestClbLevelEntry?.resultRecordedAt || ''),
    CLB_result_listening: String(latestClbLevelEntry?.result?.listening || ''),
    CLB_result_speaking: String(latestClbLevelEntry?.result?.speaking || ''),
    CLB_result_reading: String(latestClbLevelEntry?.result?.reading || ''),
    CLB_result_writing: String(latestClbLevelEntry?.result?.writing || ''),
    class_attendance_total: primaryAttendance.total,
    class_attendance_present: primaryAttendance.present,
    class_attendance_late: primaryAttendance.late,
    class_attendance_excused: primaryAttendance.excused,
    class_attendance_absent: primaryAttendance.absent,
    class_attendance_acf: primaryAttendance.acf || 0,
    class_attendance_na: primaryAttendance.notApplicable || 0,
    class_attendance_span_sessions: classAttendanceSpan.sessionCount,
    class_attendance_span_unique_students: classAttendanceSpan.uniqueStudents,
    class_attendance_span_total: classAttendanceSpan.total,
    class_attendance_span_present: classAttendanceSpan.present,
    class_attendance_span_late: classAttendanceSpan.late,
    class_attendance_span_excused: classAttendanceSpan.excused,
    class_attendance_span_absent: classAttendanceSpan.absent,
    class_attendance_span_acf: classAttendanceSpan.acf || 0,
    class_attendance_span_na: classAttendanceSpan.notApplicable,
    class_attendance_span_percent: classAttendanceSpan.attendancePercent,
    student_attendance_total_sessions: studentAttendance.totalSessions,
    student_attendance_present: studentAttendance.present,
    student_attendance_late: studentAttendance.late,
    student_attendance_excused: studentAttendance.excused,
    student_attendance_absent: studentAttendance.absent,
    student_attendance_acf: studentAttendance.acf || 0,
    student_attendance_na: studentAttendance.notApplicable,
    student_attendance_percent: studentAttendance.attendancePercent,
    student_late_minutes: studentAttendance.lateMinutes,
    student_early_leave_minutes: studentAttendance.earlyLeaveMinutes,
    student_late_excused_sessions: studentAttendance.lateExcusedSessions || 0,
    student_late_excused_minutes: studentAttendance.lateExcusedMinutes || 0,
    student_early_leave_excused_sessions: studentAttendance.earlyLeaveExcusedSessions || 0,
    student_early_leave_excused_minutes: studentAttendance.earlyLeaveExcusedMinutes || 0,
    student_attendance_span_total_sessions: studentAttendanceSpan.totalSessions,
    student_attendance_span_present: studentAttendanceSpan.present,
    student_attendance_span_late: studentAttendanceSpan.late,
    student_attendance_span_excused: studentAttendanceSpan.excused,
    student_attendance_span_absent: studentAttendanceSpan.absent,
    student_attendance_span_acf: studentAttendanceSpan.acf || 0,
    student_attendance_span_na: studentAttendanceSpan.notApplicable,
    student_attendance_span_percent: studentAttendanceSpan.attendancePercent,
    student_attendance_span_late_minutes: studentAttendanceSpan.lateMinutes,
    student_attendance_span_early_leave_minutes: studentAttendanceSpan.earlyLeaveMinutes,
    student_attendance_span_late_excused_sessions: studentAttendanceSpan.lateExcusedSessions || 0,
    student_attendance_span_late_excused_minutes: studentAttendanceSpan.lateExcusedMinutes || 0,
    student_attendance_span_early_leave_excused_sessions: studentAttendanceSpan.earlyLeaveExcusedSessions || 0,
    student_attendance_span_early_leave_excused_minutes: studentAttendanceSpan.earlyLeaveExcusedMinutes || 0,
    student_punctuality_span_attended_sessions: studentPunctualitySpan.attendedSessions,
    student_punctuality_span_on_time_sessions: studentPunctualitySpan.onTimeSessions,
    student_punctuality_span_late_sessions: studentPunctualitySpan.lateSessions,
    student_punctuality_span_left_early_sessions: studentPunctualitySpan.leftEarlySessions,
    student_punctuality_span_late_minutes: studentPunctualitySpan.lateMinutes,
    student_punctuality_span_left_early_minutes: studentPunctualitySpan.leftEarlyMinutes,
    student_punctuality_span_late_excused_sessions: studentPunctualitySpan.lateExcusedSessions || 0,
    student_punctuality_span_late_excused_minutes: studentPunctualitySpan.lateExcusedMinutes || 0,
    student_punctuality_span_left_early_excused_sessions: studentPunctualitySpan.leftEarlyExcusedSessions || 0,
    student_punctuality_span_left_early_excused_minutes: studentPunctualitySpan.leftEarlyExcusedMinutes || 0,
    student_punctuality_span_total_issue_sessions: studentPunctualitySpan.totalIssueSessions,
    student_punctuality_span_percent: studentPunctualitySpan.punctualityPercent,
    student_punctuality_span_label: studentPunctualitySpan.punctualityLabel,
    student_session_rating_span_rated_sessions: studentSessionRatingSpan.ratedSessions,
    student_session_rating_span_class_effort_percent: studentSessionRatingSpan.classEffortPercent,
    student_session_rating_span_class_participation_percent: studentSessionRatingSpan.classParticipationPercent,
    student_session_rating_span_respects_teachers_percent: studentSessionRatingSpan.respectsTeachersPercent,
    student_session_rating_span_respects_students_percent: studentSessionRatingSpan.respectsStudentsPercent,
    student_org_member_role: String(studentOrgMembership?.role || ''),
    student_org_member_status: String(studentOrgMembership?.memberStatus || ''),
    ...overallAttendanceDayPrefill,
    ...gradebookPeriodStats,
    ...gradebookSkillPrefillStats,
    ...examPeriodStats
  };

  if (requiredKeySet) {
    return pickKeySubset(snapshot, requiredKeySet);
  }
  return snapshot;
}

function resolveSnapshotScopeContext(template) {
  const lockKeys = resolveTemplateLockKeys(template);
  if (!lockKeys.length) {
    return { active: false };
  }
  const fillKeySet = resolveTemplateFillKeys(template);
  const placeholderMap = template?.placeholderMap && typeof template.placeholderMap === 'object'
    ? template.placeholderMap
    : {};
  const baseLowerSet = new Set([...fillKeySet].map((key) => String(key).toLowerCase()));
  return {
    active: true,
    fillKeySet,
    baseLowerSet,
    placeholderMap
  };
}

function filterTemplateToSnapshotScope(template, ctx = null) {
  const scope = ctx && ctx.active ? ctx : resolveSnapshotScopeContext(template);
  if (!scope.active) return template;
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  const scopedFields = fields.filter((field) => (
    fieldIsInSnapshotScope(field, scope.baseLowerSet, scope.placeholderMap)
  ));
  return {
    ...template,
    schema: {
      ...(template?.schema && typeof template.schema === 'object' ? template.schema : {}),
      fields: scopedFields
    }
  };
}

/**
 * Snapshot lock keys scope prefill/export fields, but calculated fields must still
 * recompute when their dependency inputs change even if they are not lock keys.
 */
function expandTemplateForSnapshotCalculation(template, ctx = null) {
  const scope = ctx && ctx.active ? ctx : resolveSnapshotScopeContext(template);
  if (!scope.active) return template;
  const scopedTemplate = filterTemplateToSnapshotScope(template, scope);
  const scopedIds = new Set(
    (Array.isArray(scopedTemplate?.schema?.fields) ? scopedTemplate.schema.fields : [])
      .map((field) => String(field?.id || '').trim())
      .filter(Boolean)
  );
  const allFields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  const calculatedFields = allFields.filter((field) => reportRuleEngineService.isCalculatedField(field));
  const dependencyIds = new Set();
  calculatedFields.forEach((field) => {
    const deps = Array.isArray(field?.calculationDependencies) ? field.calculationDependencies : [];
    deps.forEach((depId) => {
      const token = String(depId || '').trim();
      if (token) dependencyIds.add(token);
    });
  });
  const extraFields = allFields.filter((field) => {
    const fieldId = String(field?.id || '').trim();
    if (!fieldId || scopedIds.has(fieldId)) return false;
    if (reportRuleEngineService.isCalculatedField(field)) return true;
    return dependencyIds.has(fieldId);
  });
  if (!extraFields.length) return scopedTemplate;
  return {
    ...scopedTemplate,
    schema: {
      ...(scopedTemplate?.schema && typeof scopedTemplate.schema === 'object' ? scopedTemplate.schema : {}),
      fields: [...(scopedTemplate.schema.fields || []), ...extraFields]
    }
  };
}

function findFieldForSnapshotKey(template, rawKey = '') {
  const key = normalizeSnapshotKey(rawKey);
  if (!key) return null;
  const lower = key.toLowerCase();
  const placeholderMap = template?.placeholderMap && typeof template.placeholderMap === 'object'
    ? template.placeholderMap
    : {};
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  for (const field of fields) {
    if (isVisualOnlyField(field)) continue;
    const fieldId = String(field?.id || '').trim();
    if (fieldId && fieldId.toLowerCase() === lower) return field;
    const canonical = resolveCanonicalSnapshotKeyForField(field, placeholderMap);
    if (canonical?.key && canonical.key.toLowerCase() === lower) return field;
  }
  return null;
}

function stripOutOfScopeMergedAnswers(template, merged, ctx) {
  if (!ctx?.active || !merged || typeof merged !== 'object') return merged;
  const out = {};
  ctx.fillKeySet.forEach((key) => {
    if (Object.prototype.hasOwnProperty.call(merged, key)) {
      out[key] = merged[key];
    }
  });
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  fields.forEach((field) => {
    const fieldId = String(field?.id || '').trim();
    if (!fieldId) return;
    const inScope = fieldIsInSnapshotScope(field, ctx.baseLowerSet, ctx.placeholderMap);
    const calculated = reportRuleEngineService.isCalculatedField(field);
    if (!inScope && !calculated) return;
    if (Object.prototype.hasOwnProperty.call(merged, fieldId)) {
      out[fieldId] = merged[fieldId];
    }
  });
  return out;
}

function resolveTemplateSourceExportKeys(template) {
  const lockKeys = resolveTemplateLockKeys(template);
  if (!lockKeys.length) return null;
  const ctx = resolveSnapshotScopeContext(template);
  const set = new Set();
  ctx.fillKeySet.forEach((key) => {
    const normalized = normalizeSnapshotKey(key);
    if (normalized) set.add(normalized.toLowerCase());
  });
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  fields.forEach((field) => {
    if (!fieldIsInSnapshotScope(field, ctx.baseLowerSet, ctx.placeholderMap)) return;
    const alias = reportRuleEngineService.normalizeDocxAlias(field?.docxAlias);
    if (alias && reportRuleEngineService.DOCX_ALIAS_PATTERN.test(alias)) {
      set.add(alias);
    }
  });
  const snapshotKeyDocxAliases = template?.snapshotKeyDocxAliases && typeof template.snapshotKeyDocxAliases === 'object'
    ? template.snapshotKeyDocxAliases
    : {};
  lockKeys.forEach((lockKey) => {
    const key = normalizeSnapshotKey(lockKey);
    if (!key) return;
    if (findFieldForSnapshotKey(template, key)) return;
    const alias = reportRuleEngineService.normalizeDocxAlias(snapshotKeyDocxAliases[key]);
    if (alias && reportRuleEngineService.DOCX_ALIAS_PATTERN.test(alias)) {
      set.add(alias);
    }
  });
  return set;
}

function resolveAllowedDocxTokens(template) {
  const lockKeys = resolveTemplateLockKeys(template);
  if (!lockKeys.length) return null;
  const ctx = resolveSnapshotScopeContext(template);
  const allowed = new Set();
  lockKeys.forEach((rawKey) => {
    const key = normalizeSnapshotKey(rawKey);
    if (key) allowed.add(key.toLowerCase());
  });
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  fields.forEach((field) => {
    if (!fieldIsInSnapshotScope(field, ctx.baseLowerSet, ctx.placeholderMap)) return;
    const alias = reportRuleEngineService.normalizeDocxAlias(field?.docxAlias);
    if (alias && reportRuleEngineService.DOCX_ALIAS_PATTERN.test(alias)) {
      allowed.add(alias);
    }
  });
  const snapshotKeyDocxAliases = template?.snapshotKeyDocxAliases && typeof template.snapshotKeyDocxAliases === 'object'
    ? template.snapshotKeyDocxAliases
    : {};
  lockKeys.forEach((lockKey) => {
    const key = normalizeSnapshotKey(lockKey);
    if (!key) return;
    if (findFieldForSnapshotKey(template, key)) return;
    const alias = reportRuleEngineService.normalizeDocxAlias(snapshotKeyDocxAliases[key]);
    if (alias && reportRuleEngineService.DOCX_ALIAS_PATTERN.test(alias)) {
      allowed.add(alias);
    }
  });
  return allowed;
}

const SNAPSHOT_COMPLIANCE_ISSUE_CAP = 15;

function buildSnapshotAllowedTokenSummary(template) {
  const allowedSet = resolveAllowedDocxTokens(template);
  if (!allowedSet) {
    return {
      configured: false,
      canonicalKeys: [],
      shortcuts: [],
      allowedSet: null
    };
  }
  const canonicalKeys = resolveTemplateLockKeys(template).map((raw) => normalizeSnapshotKey(raw)).filter(Boolean);
  const canonicalLower = new Set(canonicalKeys.map((key) => key.toLowerCase()));
  const shortcuts = [...allowedSet].filter((token) => !canonicalLower.has(String(token).toLowerCase()));
  return {
    configured: true,
    canonicalKeys,
    shortcuts,
    allowedSet
  };
}

function buildAllowedSampleList(allowedSet, limit = 12) {
  if (!allowedSet || !allowedSet.size) return [];
  return [...allowedSet].slice(0, limit);
}

function formatDocxTokenIssueMessage(token, label, allowedSample = [], customHint = '') {
  const sample = allowedSample.length
    ? ` Allowed examples: ${allowedSample.map((row) => `{{${row}}}`).join(', ')}.`
    : '';
  const hint = customHint || 'Remove it from the Word file, add the key under Lock Snapshot Keys, or use an allowed shortcut.';
  return `{{${token}}} in [${label}] is not allowed. ${hint}${sample}`;
}

function formatPdfFieldMapIssueMessage(sourceKey, pdfFieldName, allowedSample = [], customHint = '') {
  const sample = allowedSample.length
    ? ` Allowed examples: ${allowedSample.join(', ')}.`
    : '';
  const target = pdfFieldName ? ` → ${pdfFieldName}` : '';
  const hint = customHint || `Remove the mapping or add "${sourceKey}" to the snapshot list.`;
  return `PDF Field Map entry "${sourceKey}"${target} is not in Lock Snapshot Keys. ${hint}${sample}`;
}

function formatPdfPlaceholderIssueMessage(token, label, allowedSample = []) {
  return formatDocxTokenIssueMessage(token, label, allowedSample).replace('Word file', 'PDF');
}

async function inspectTemplateDocxSnapshotCompliance(template, { docxTemplate, label = 'DOCX', complianceOptions = {} } = {}) {
  const summary = complianceOptions.allowedSet instanceof Set
    ? {
      configured: complianceOptions.allowedSet.size > 0,
      allowedSet: complianceOptions.allowedSet,
      canonicalKeys: [],
      shortcuts: []
    }
    : buildSnapshotAllowedTokenSummary(template);
  const skipReason = complianceOptions.notConfiguredReason
    || 'Add keys under Lock Snapshot Keys before checking templates.';
  if (!summary.configured) {
    return {
      kind: 'docx',
      ok: true,
      skipped: true,
      label,
      reason: skipReason,
      issues: [],
      allowedSample: [],
      tokensChecked: 0
    };
  }
  if (!docxTemplate?.path) {
    return {
      kind: 'docx',
      ok: false,
      skipped: false,
      label,
      issues: [{
        type: 'missing_file',
        message: `No Word file is available for [${label}]. Choose a file or save the template with an attachment first.`
      }],
      allowedSample: buildAllowedSampleList(summary.allowedSet),
      tokensChecked: 0
    };
  }
  const reportDocxRenderService = require('./reportDocxRenderService');
  const inspection = await reportDocxRenderService.inspectDocxTemplateTokens(docxTemplate);
  const allowedSample = buildAllowedSampleList(summary.allowedSet);
  const issues = [];
  (inspection?.tokens || []).forEach((token) => {
    const normalized = String(token || '').trim().toLowerCase();
    if (!normalized) return;
    if (summary.allowedSet.has(normalized)) return;
    issues.push({
      type: 'token',
      token: normalized,
      message: formatDocxTokenIssueMessage(
        normalized,
        label,
        allowedSample,
        complianceOptions.docxTokenIssueHint
      )
    });
  });
  const tokensChecked = (inspection?.tokens || []).length;
  const capped = issues.slice(0, SNAPSHOT_COMPLIANCE_ISSUE_CAP);
  return {
    kind: 'docx',
    ok: issues.length === 0,
    skipped: false,
    label,
    issues: capped,
    allowedSample,
    tokensChecked,
    totalIssueCount: issues.length
  };
}

async function inspectTemplatePdfSnapshotCompliance(template, { pdfTemplate, label = 'PDF', complianceOptions = {} } = {}) {
  const summary = complianceOptions.allowedSet instanceof Set
    ? {
      configured: complianceOptions.allowedSet.size > 0,
      allowedSet: complianceOptions.allowedSet,
      canonicalKeys: [],
      shortcuts: []
    }
    : buildSnapshotAllowedTokenSummary(template);
  const skipReason = complianceOptions.notConfiguredReason
    || 'Add keys under Lock Snapshot Keys before checking templates.';
  if (!summary.configured) {
    return {
      kind: 'pdf',
      ok: true,
      skipped: true,
      label,
      reason: skipReason,
      issues: [],
      allowedSample: [],
      tokensChecked: 0
    };
  }
  const allowedSample = buildAllowedSampleList(summary.allowedSet);
  const issues = [];
  const pdfFieldMap = template?.pdfFieldMap && typeof template.pdfFieldMap === 'object'
    ? template.pdfFieldMap
    : {};
  Object.entries(pdfFieldMap).forEach(([sourceKey, pdfFieldName]) => {
    const normalized = normalizeSnapshotKey(sourceKey).toLowerCase();
    if (!normalized) return;
    if (summary.allowedSet.has(normalized)) return;
    issues.push({
      type: 'pdf_field_map',
      token: normalized,
      message: formatPdfFieldMapIssueMessage(
        sourceKey,
        String(pdfFieldName || '').trim(),
        allowedSample,
        complianceOptions.pdfFieldMapIssueHint
      )
    });
  });
  let tokensChecked = 0;
  if (pdfTemplate?.path) {
    const reportPdfRenderService = require('./reportPdfRenderService');
    const inspection = await reportPdfRenderService.inspectPdfPlaceholderTokens(pdfTemplate);
    tokensChecked = (inspection?.tokens || []).length;
    (inspection?.tokens || []).forEach((token) => {
      const normalized = String(token || '').trim().toLowerCase();
      if (!normalized) return;
      if (summary.allowedSet.has(normalized)) return;
      issues.push({
        type: 'pdf_placeholder',
        token: normalized,
        message: formatPdfPlaceholderIssueMessage(normalized, label, allowedSample)
      });
    });
  } else if (!issues.length) {
    issues.push({
      type: 'missing_file',
      message: `No PDF file is available for [${label}]. Choose a file or save the template with an attachment first.`
    });
  }
  return {
    kind: 'pdf',
    ok: issues.length === 0,
    skipped: false,
    label,
    issues: issues.slice(0, SNAPSHOT_COMPLIANCE_ISSUE_CAP),
    allowedSample,
    tokensChecked,
    totalIssueCount: issues.length
  };
}

function formatSnapshotComplianceError(results = [], options = {}) {
  const failed = (Array.isArray(results) ? results : []).filter((row) => row && row.ok === false && !row.skipped);
  if (!failed.length) return '';
  const docxRows = [];
  failed.forEach((row) => {
    (row.issues || []).forEach((issue) => {
      if (issue.type === 'token' && issue.token) {
        docxRows.push(`${issue.token} (${row.label})`);
      } else if (issue.message) {
        docxRows.push(issue.message);
      }
    });
  });
  const details = docxRows.slice(0, 12).join('; ');
  const suffix = docxRows.length > 12 ? '…' : '';
  const prefix = options.errorPrefix
    || 'DOCX template uses placeholder tokens that are not listed under Lock Snapshot Keys (or their shortcuts):';
  const suffixHint = options.errorSuffix
    || 'Remove them from the Word file or add the keys to the snapshot section.';
  return `${prefix} ${details}${suffix}. ${suffixHint}`;
}

function parseSnapshotComplianceCheckTarget(rawTarget = '') {
  const token = String(rawTarget || '').trim().toLowerCase();
  if (!token || token === 'all-docx') {
    return { mode: 'all-docx' };
  }
  if (token === 'all-pdf') {
    return { mode: 'all-pdf' };
  }
  const match = token.match(/^(docx|pdf):(default|funder):(.+)$/);
  if (match) {
    return {
      mode: 'single',
      kind: match[1],
      scope: match[2],
      funderKey: match[3]
    };
  }
  const short = token.match(/^(docx|pdf):(default)$/);
  if (short) {
    return { mode: 'single', kind: short[1], scope: 'default', funderKey: '' };
  }
  return { mode: 'all-docx' };
}

async function runTemplateSnapshotComplianceChecks(template, checkTarget = 'all-docx', complianceOptions = {}) {
  const parsed = parseSnapshotComplianceCheckTarget(checkTarget);
  const summary = complianceOptions.allowedSet instanceof Set
    ? {
      configured: complianceOptions.allowedSet.size > 0,
      allowedSet: complianceOptions.allowedSet,
      canonicalKeys: [],
      shortcuts: []
    }
    : buildSnapshotAllowedTokenSummary(template);
  if (!summary.configured) {
    return {
      ok: true,
      snapshotConfigured: false,
      results: [{
        kind: 'info',
        ok: true,
        skipped: true,
        label: complianceOptions.notConfiguredLabel || 'Lock Snapshot Keys',
        reason: complianceOptions.notConfiguredReason
          || 'Add keys under Lock Snapshot Keys before checking templates.',
        issues: [],
        allowedSample: []
      }]
    };
  }

  const inspectOptions = { complianceOptions };
  const results = [];
  const runDocx = parsed.mode === 'all-docx' || (parsed.mode === 'single' && parsed.kind === 'docx');
  const runPdf = parsed.mode === 'all-pdf' || (parsed.mode === 'single' && parsed.kind === 'pdf');

  if (runDocx) {
    const docxTargets = [];
    if (parsed.mode === 'single' && parsed.scope === 'funder') {
      const funderKey = String(parsed.funderKey || '').trim();
      const row = (Array.isArray(template?.docxTemplatesByFunder) ? template.docxTemplatesByFunder : [])
        .find((item) => String(item?.funderKey || '').trim().toLowerCase() === funderKey.toLowerCase());
      if (row?.docxTemplate) {
        docxTargets.push({
          label: String(row.label || row.funderKey || 'funder DOCX').trim(),
          docxTemplate: row.docxTemplate
        });
      }
    } else if (parsed.mode === 'single' && parsed.scope === 'default') {
      docxTargets.push({ label: 'Default DOCX', docxTemplate: template.docxTemplate });
    } else {
      if (template?.docxTemplate?.path) {
        docxTargets.push({ label: 'Default DOCX', docxTemplate: template.docxTemplate });
      }
      (Array.isArray(template?.docxTemplatesByFunder) ? template.docxTemplatesByFunder : []).forEach((row) => {
        if (!row?.docxTemplate?.path) return;
        docxTargets.push({
          label: String(row?.label || row?.funderKey || 'funder DOCX').trim(),
          docxTemplate: row.docxTemplate
        });
      });
    }
    if (!docxTargets.length) {
      results.push({
        kind: 'docx',
        ok: false,
        label: parsed.mode === 'single' ? 'DOCX' : 'Word templates',
        issues: [{
          type: 'missing_file',
          message: 'No Word file is available to check. Choose a file or save the template with an attachment first.'
        }],
        allowedSample: buildAllowedSampleList(summary.allowedSet),
        tokensChecked: 0
      });
    } else {
      for (const target of docxTargets) {
        // eslint-disable-next-line no-await-in-loop
        results.push(await inspectTemplateDocxSnapshotCompliance(template, { ...target, ...inspectOptions }));
      }
    }
  }

  if (runPdf) {
    const pdfTargets = [];
    if (parsed.mode === 'single' && parsed.scope === 'funder') {
      const funderKey = String(parsed.funderKey || '').trim();
      const row = (Array.isArray(template?.pdfTemplatesByFunder) ? template.pdfTemplatesByFunder : [])
        .find((item) => String(item?.funderKey || '').trim().toLowerCase() === funderKey.toLowerCase());
      if (row?.pdfTemplate) {
        pdfTargets.push({
          label: String(row.label || row.funderKey || 'funder PDF').trim(),
          pdfTemplate: row.pdfTemplate
        });
      }
    } else if (parsed.mode === 'single' && parsed.scope === 'default') {
      pdfTargets.push({ label: 'Default PDF', pdfTemplate: template.pdfTemplate });
    } else {
      pdfTargets.push({ label: 'Default PDF', pdfTemplate: template.pdfTemplate });
      (Array.isArray(template?.pdfTemplatesByFunder) ? template.pdfTemplatesByFunder : []).forEach((row) => {
        if (!row?.pdfTemplate?.path) return;
        pdfTargets.push({
          label: String(row?.label || row?.funderKey || 'funder PDF').trim(),
          pdfTemplate: row.pdfTemplate
        });
      });
    }
    if (!pdfTargets.length && parsed.mode !== 'single') {
      results.push(await inspectTemplatePdfSnapshotCompliance(template, {
        label: 'Default PDF',
        pdfTemplate: null,
        ...inspectOptions
      }));
    } else if (!pdfTargets.length) {
      results.push({
        kind: 'pdf',
        ok: false,
        label: 'PDF',
        issues: [{
          type: 'missing_file',
          message: 'No PDF file is available to check. Choose a file or save the template with an attachment first.'
        }],
        allowedSample: buildAllowedSampleList(summary.allowedSet),
        tokensChecked: 0
      });
    } else {
      for (const target of pdfTargets) {
        // eslint-disable-next-line no-await-in-loop
        results.push(await inspectTemplatePdfSnapshotCompliance(template, { ...target, ...inspectOptions }));
      }
    }
  }

  const ok = results.every((row) => row.ok !== false || row.skipped);
  return {
    ok,
    snapshotConfigured: true,
    results
  };
}

async function validateTemplateDocxSnapshotTokens(template) {
  const summary = buildSnapshotAllowedTokenSummary(template);
  if (!summary.configured) return { ok: true, disallowed: [] };

  const docxTargets = [];
  if (template?.docxTemplate?.path) {
    docxTargets.push({ label: 'Default DOCX', docxTemplate: template.docxTemplate });
  }
  (Array.isArray(template?.docxTemplatesByFunder) ? template.docxTemplatesByFunder : []).forEach((row) => {
    if (!row?.docxTemplate?.path) return;
    docxTargets.push({
      label: String(row?.label || row?.funderKey || 'funder DOCX').trim(),
      docxTemplate: row.docxTemplate
    });
  });

  if (!docxTargets.length) {
    return { ok: true, disallowed: [] };
  }

  const results = [];
  for (const target of docxTargets) {
    // eslint-disable-next-line no-await-in-loop
    results.push(await inspectTemplateDocxSnapshotCompliance(template, target));
  }
  const errorText = formatSnapshotComplianceError(results);
  if (errorText) {
    const err = new Error(errorText);
    err.code = 'SNAPSHOT_DOCX_COMPLIANCE';
    err.compliance = {
      ok: false,
      snapshotConfigured: true,
      results: results.filter((row) => row && row.ok === false && !row.skipped)
    };
    throw err;
  }
  return { ok: true, disallowed: [] };
}

function buildReservedDocxTokenSet(template, { excludeFieldId = '', excludeSnapshotKey = '' } = {}) {
  const reserved = new Set();
  const placeholderMap = template?.placeholderMap && typeof template.placeholderMap === 'object'
    ? template.placeholderMap
    : {};
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  const skipId = String(excludeFieldId || '').trim().toLowerCase();
  const skipSnapshotKey = normalizeSnapshotKey(excludeSnapshotKey).toLowerCase();
  fields.forEach((field) => {
    const fieldId = String(field?.id || '').trim();
    if (fieldId && fieldId.toLowerCase() !== skipId) {
      reserved.add(fieldId.toLowerCase());
    }
    const prefillKey = normalizeSnapshotKey(field?.prefillKey || '');
    if (prefillKey) reserved.add(prefillKey.toLowerCase());
    if (fieldId) {
      const token = normalizeSnapshotKey(placeholderMap[fieldId] || '');
      if (token) reserved.add(token.toLowerCase());
    }
    if (fieldId.toLowerCase() === skipId) return;
    const alias = reportRuleEngineService.normalizeDocxAlias(field?.docxAlias);
    if (alias) reserved.add(alias);
  });
  resolveTemplateLockKeys(template).forEach((rawKey) => {
    const key = normalizeSnapshotKey(rawKey);
    if (key) reserved.add(key.toLowerCase());
  });
  const snapshotKeyDocxAliases = template?.snapshotKeyDocxAliases && typeof template.snapshotKeyDocxAliases === 'object'
    ? template.snapshotKeyDocxAliases
    : {};
  Object.entries(snapshotKeyDocxAliases).forEach(([rawKey, rawAlias]) => {
    const key = normalizeSnapshotKey(rawKey);
    if (key && skipSnapshotKey && key.toLowerCase() === skipSnapshotKey) return;
    const alias = reportRuleEngineService.normalizeDocxAlias(rawAlias);
    if (key) reserved.add(key.toLowerCase());
    if (alias) reserved.add(alias);
  });
  return reserved;
}

function assertValidSnapshotShortcut(template, snapshotKey, alias, { excludeFieldId = '', excludeSnapshotKey = '' } = {}) {
  const key = normalizeSnapshotKey(snapshotKey);
  const normalized = reportRuleEngineService.normalizeDocxAlias(alias);
  if (!normalized || !reportRuleEngineService.DOCX_ALIAS_PATTERN.test(normalized)) {
    throw new Error(`Invalid DOCX shortcut for snapshot key "${key || snapshotKey}". Expected a letter followed by lowercase letters or numbers.`);
  }
  const reserved = buildReservedDocxTokenSet(template, { excludeFieldId, excludeSnapshotKey: excludeSnapshotKey || key });
  const field = findFieldForSnapshotKey(template, key);
  if (field?.id) {
    const fieldAlias = reportRuleEngineService.normalizeDocxAlias(field.docxAlias);
    if (fieldAlias === normalized) reserved.delete(normalized);
  }
  if (reserved.has(normalized)) {
    throw new Error(`DOCX shortcut "${normalized}" for snapshot key "${key}" conflicts with another placeholder token or catalog key. Choose a different shortcut.`);
  }
}

function ensureSnapshotDocxShortcuts(template) {
  const lockKeys = resolveTemplateLockKeys(template);
  if (!lockKeys.length) return template;
  if (!template.snapshotKeyDocxAliases || typeof template.snapshotKeyDocxAliases !== 'object') {
    template.snapshotKeyDocxAliases = {};
  }
  lockKeys.forEach((rawKey) => {
    const key = normalizeSnapshotKey(rawKey);
    if (!key) return;
    const field = findFieldForSnapshotKey(template, key);
    if (field && !isVisualOnlyField(field)) {
      let alias = reportRuleEngineService.normalizeDocxAlias(field.docxAlias);
      if (!alias || !reportRuleEngineService.DOCX_ALIAS_PATTERN.test(alias)) {
        const reserved = buildReservedDocxTokenSet(template, { excludeFieldId: field.id });
        alias = reportRuleEngineService.generateDocxAlias(reserved);
        field.docxAlias = alias;
      }
      assertValidSnapshotShortcut(template, key, alias, { excludeFieldId: field.id, excludeSnapshotKey: key });
      return;
    }
    let alias = reportRuleEngineService.normalizeDocxAlias(template.snapshotKeyDocxAliases[key]);
    if (!alias || !reportRuleEngineService.DOCX_ALIAS_PATTERN.test(alias)) {
      const reserved = buildReservedDocxTokenSet(template);
      alias = reportRuleEngineService.generateDocxAlias(reserved);
      template.snapshotKeyDocxAliases[key] = alias;
    }
    assertValidSnapshotShortcut(template, key, alias, { excludeSnapshotKey: key });
  });
  return template;
}

function templateUsesSnapshotScope(template) {
  return resolveTemplateLockKeys(template).length > 0;
}

function resolveSnapshotScopeOptions(template, options = {}) {
  if (options.respectSnapshotKeys === false) return { respectSnapshotKeys: false };
  if (options.respectSnapshotKeys === true) return { respectSnapshotKeys: true };
  return templateUsesSnapshotScope(template) ? { respectSnapshotKeys: true } : { respectSnapshotKeys: false };
}

function resolveSnapshotComputationFieldIds(template) {
  const ctx = resolveSnapshotScopeContext(template);
  if (!ctx.active) return null;
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  return fields
    .filter((field) => field?.id && fieldIsInSnapshotScope(field, ctx.baseLowerSet, ctx.placeholderMap))
    .map((field) => String(field.id));
}

function mergeTemplateData(template, instance, assignment = null, options = {}) {
  const scopeResolved = resolveSnapshotScopeOptions(template, options);
  const respectSnapshotKeys = scopeResolved.respectSnapshotKeys === true;
  const ctx = resolveSnapshotScopeContext(template);
  const useScope = respectSnapshotKeys && ctx.active;
  const prefill = instance?.prefillSnapshot && typeof instance.prefillSnapshot === 'object' ? instance.prefillSnapshot : {};
  const answers = instance?.answers && typeof instance.answers === 'object' ? instance.answers : {};
  const derivedOverrides = instance?.derivedOverrides && typeof instance.derivedOverrides === 'object'
    ? instance.derivedOverrides
    : {};
  const sharedRaw = reportAssignmentModel.resolveSharedAnswersForRow(
    assignment,
    instance?.assignmentRowId || assignment?.assignmentRowId || assignment?.rowId || ''
  );
  const studentTargeted = isStudentTargetedScope(assignment?.reportScope);

  const merged = { ...prefill, ...answers };
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];

  fields.forEach((field) => {
    if (useScope && !fieldIsInSnapshotScope(field, ctx.baseLowerSet, ctx.placeholderMap)) {
      return;
    }
    if (isVisualOnlyField(field) || !field?.id) {
      if (field?.id) delete merged[field.id];
      return;
    }
    if (field.readOnly === true) {
      const resolved = getPrefillValue(prefill, field.prefillKey);
      if (resolved.found) {
        merged[field.id] = resolved.value;
        return;
      }
    }
    const useShared = studentTargeted && field.sharedAcrossStudents === true;
    if (useShared) {
      if (Object.prototype.hasOwnProperty.call(sharedRaw, field.id)) {
        merged[field.id] = sharedRaw[field.id];
        return;
      }
      const sharedFromInstance = answers[field.id];
      const hasSharedFromInstance = sharedFromInstance !== undefined
        && sharedFromInstance !== null
        && String(sharedFromInstance) !== '';
      if (hasSharedFromInstance) {
        merged[field.id] = sharedFromInstance;
        return;
      }
    } else {
      const answerValue = answers[field.id];
      const hasAnswer = answerValue !== undefined && answerValue !== null && String(answerValue) !== '';
      if (hasAnswer && fieldPrefillRefreshOnOpen(template, field) && derivedOverrides[field.id] !== true) {
        const resolvedAuto = getPrefillValue(prefill, field.prefillKey);
        if (resolvedAuto.found) {
          merged[field.id] = resolvedAuto.value;
          return;
        }
      }
      if (hasAnswer) {
        merged[field.id] = answerValue;
        return;
      }
    }
    const resolved = getPrefillValue(prefill, field.prefillKey);
    if (resolved.found) {
      merged[field.id] = resolved.value;
    }
  });

  const templateForCalc = useScope ? expandTemplateForSnapshotCalculation(template, ctx) : template;
  const recalculated = reportRuleEngineService.recomputeCalculatedAnswers({
    template: templateForCalc,
    mergedAnswers: merged,
    prefill
  });
  if (useScope) {
    return stripOutOfScopeMergedAnswers(template, recalculated.answers, ctx);
  }
  return recalculated.answers;
}

/**
 * Split full template answers for persistence: shared field values live on the assignment
 * for student-targeted scopes; class-scope values stay on the instance.
 */
function partitionInstanceSave(template, assignment, fullAnswers) {
  const scope = String(assignment?.reportScope || '').trim().toLowerCase();
  const studentTargeted = isStudentTargetedScope(scope);
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  const studentAnswers = {};
  const sharedAnswers = {};

  fields.forEach((field) => {
    if (isVisualOnlyField(field) || !field?.id) return;
    const val = fullAnswers[field.id];
    if (studentTargeted && field.sharedAcrossStudents === true) {
      sharedAnswers[field.id] = val;
    } else {
      studentAnswers[field.id] = val;
    }
  });

  return { studentAnswers, sharedAnswers };
}

function isStudentTargetedScope(scopeRaw) {
  const scope = String(scopeRaw || '').trim().toLowerCase();
  return scope === 'each_student' || scope === 'selected_students';
}

function expandDocxShortcutPlaceholderTokens(template, placeholders = {}, options = {}) {
  const out = placeholders && typeof placeholders === 'object' ? placeholders : {};
  const scopeResolved = resolveSnapshotScopeOptions(template, options);
  const useScope = scopeResolved.respectSnapshotKeys === true && templateUsesSnapshotScope(template);
  const ctx = useScope ? resolveSnapshotScopeContext(template) : null;
  const valueByCatalogKey = new Map();
  Object.entries(out).forEach(([token, value]) => {
    const catalogKey = normalizeSnapshotKey(normalizePrefillKey(token));
    if (!catalogKey) return;
    valueByCatalogKey.set(catalogKey.toLowerCase(), value);
  });
  const snapshotKeyDocxAliases = template?.snapshotKeyDocxAliases && typeof template.snapshotKeyDocxAliases === 'object'
    ? template.snapshotKeyDocxAliases
    : {};
  Object.entries(snapshotKeyDocxAliases).forEach(([rawKey, rawAlias]) => {
    const catalogKey = normalizeSnapshotKey(rawKey);
    const alias = reportRuleEngineService.normalizeDocxAlias(rawAlias);
    if (!catalogKey || !reportRuleEngineService.DOCX_ALIAS_PATTERN.test(alias)) return;
    if (useScope && ctx && !ctx.baseLowerSet.has(catalogKey.toLowerCase())) return;
    if (!valueByCatalogKey.has(catalogKey.toLowerCase())) return;
    const aliasToken = `{{${alias}}}`;
    const nextVal = valueByCatalogKey.get(catalogKey.toLowerCase());
    if (Object.prototype.hasOwnProperty.call(out, aliasToken)) {
      return;
    }
    out[aliasToken] = nextVal;
  });
  return out;
}

function buildPlaceholderPayloadDetailed(
  template,
  instance,
  assignment = null,
  options = {}
) {
  const opts = options && typeof options === 'object' ? options : {};
  const scopeResolved = resolveSnapshotScopeOptions(template, opts);
  const respectSnapshotKeys = scopeResolved.respectSnapshotKeys === true;
  const applyDocxValueCase = opts.applyDocxValueCase === true;
  const includeFieldIdTokens = opts.includeFieldIdTokens === true;
  const ctx = resolveSnapshotScopeContext(template);
  const useScope = respectSnapshotKeys && ctx.active;
  const merged = mergeTemplateData(template, instance, assignment, scopeResolved);
  const placeholderMap = template?.placeholderMap && typeof template.placeholderMap === 'object'
    ? template.placeholderMap
    : {};
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  const fieldMap = new Map(fields.map((field) => [String(field?.id || ''), field]));
  const prefill = instance?.prefillSnapshot && typeof instance.prefillSnapshot === 'object'
    ? instance.prefillSnapshot
    : {};
  const preparedForExport = reportRuleEngineService.prepareReportAnswersForUI({
    template,
    mergedAnswers: merged,
    prefill
  });
  const exportAnswers = preparedForExport.displayAnswers && typeof preparedForExport.displayAnswers === 'object'
    ? preparedForExport.displayAnswers
    : merged;

  const out = {};
  const conversionDiagnostics = [];
  Object.keys(prefill).forEach((key) => {
    const cleanKey = normalizePrefillKey(key);
    if (!cleanKey) return;
    if (useScope) {
      const lower = cleanKey.toLowerCase();
      const inSet = [...ctx.fillKeySet].some((row) => String(row).toLowerCase() === lower);
      if (!inSet) return;
    }
    out[`{{${cleanKey}}}`] = toPrintableValue(prefill[key]);
  });
  Object.keys(placeholderMap).forEach((fieldId) => {
    const token = String(placeholderMap[fieldId] || '').trim();
    if (!token) return;
    const field = fieldMap.get(String(fieldId || '').trim());
    if (useScope && field && !fieldIsInSnapshotScope(field, ctx.baseLowerSet, ctx.placeholderMap)) {
      return;
    }
    let conversion;
    if (reportRuleEngineService.shouldApplyReadOnlyDisplayConversion(field)) {
      const displayValue = exportAnswers[fieldId];
      const displayMissing = displayValue === undefined || displayValue === null || String(displayValue).trim() === '';
      conversion = displayMissing
        ? reportRuleEngineService.convertFieldValueForExport({
          field,
          value: preparedForExport.calculationAnswers[fieldId],
          answers: preparedForExport.calculationAnswers,
          prefill
        })
        : { value: displayValue, diagnostic: null };
    } else {
      conversion = reportRuleEngineService.convertFieldValueForExport({
        field,
        value: preparedForExport.calculationAnswers[fieldId],
        answers: preparedForExport.calculationAnswers,
        prefill
      });
    }
    const printableValue = toPrintableValue(conversion.value);
    const exportedValue = applyDocxValueCase
      ? reportRuleEngineService.applyExportTextCase(printableValue, field?.exportTextCase)
      : printableValue;
    out[token] = exportedValue;
    if (includeFieldIdTokens && fieldId) {
      out[`{{${fieldId}}}`] = exportedValue;
    }
    const docxAlias = reportRuleEngineService.normalizeDocxAlias(field?.docxAlias);
    if (applyDocxValueCase && reportRuleEngineService.DOCX_ALIAS_PATTERN.test(docxAlias)) {
      out[`{{${docxAlias}}}`] = exportedValue;
    }
    if (conversion.diagnostic) {
      conversionDiagnostics.push({
        ...conversion.diagnostic,
        token
      });
    }
  });
  return { placeholders: out, conversionDiagnostics };
}

function buildDocxPlaceholderPayloadDetailed(template, instance, assignment = null, options = {}) {
  const mergedOptions = {
    applyDocxValueCase: true,
    ...(options && typeof options === 'object' ? options : {})
  };
  const bundle = buildPlaceholderPayloadDetailed(template, instance, assignment, mergedOptions);
  const placeholders = expandDocxShortcutPlaceholderTokens(template, bundle.placeholders, mergedOptions);
  return { placeholders, conversionDiagnostics: bundle.conversionDiagnostics };
}

function buildPdfPlaceholderPayloadDetailed(template, instance, assignment = null, options = {}) {
  return buildPlaceholderPayloadDetailed(template, instance, assignment, {
    applyDocxValueCase: true,
    includeFieldIdTokens: true,
    ...(options && typeof options === 'object' ? options : {})
  });
}

function buildPlaceholderPayload(template, instance, assignment = null) {
  return buildPlaceholderPayloadDetailed(template, instance, assignment).placeholders;
}

function getPrefillCatalog() {
  return {
    common: [...PREFILL_CATALOG_WITH_SKILLS.common],
    classOnly: [...PREFILL_CATALOG_WITH_SKILLS.classOnly],
    gradebookPeriodClass: [...PREFILL_CATALOG_WITH_SKILLS.gradebookPeriodClass],
    gradebookPeriodSkillsClass: [...PREFILL_CATALOG_WITH_SKILLS.gradebookPeriodSkillsClass],
    examPeriodClass: [...PREFILL_CATALOG_WITH_SKILLS.examPeriodClass],
    studentOnly: [...PREFILL_CATALOG_WITH_SKILLS.studentOnly],
    gradebookPeriodStudent: [...PREFILL_CATALOG_WITH_SKILLS.gradebookPeriodStudent],
    gradebookPeriodSkillsStudent: [...PREFILL_CATALOG_WITH_SKILLS.gradebookPeriodSkillsStudent],
    examPeriodStudent: [...PREFILL_CATALOG_WITH_SKILLS.examPeriodStudent]
  };
}

/**
 * validateTemplatePrefillKeys - Validates all prefill keys in template fields against PREFILL_CATALOG whitelist.
 * 
 * PURPOSE: Prevent templates from referencing undefined/non-existent prefill keys.
 * Called at template save-time (reportController.saveTemplate) to catch errors immediately.
 * 
 * KEY FEATURES:
 * - Returns array of invalid field entries (empty array = all valid)
 * - Normalizes braced keys {{key}} before validation
 * - Skips visual-only fields (section, divider) which cannot have prefillKey
 * - Each invalid entry includes: fieldId, label, prefillKey (for user messaging)
 * 
 * @param {Object} templateOrSchema - Full template object or just schema object
 * @returns {Array} Array of {fieldId, label, prefillKey} for invalid keys; empty if all valid
 */
function isKnownPrefillKey(key) {
  const normalized = normalizePrefillKey(key);
  if (!normalized) return false;
  const allowed = new Set(
    Object.values(getPrefillCatalog())
      .flat()
      .map((item) => item.key)
  );
  if (allowed.has(normalized)) return true;
  return STUDENT_PHONE_PREFILL_KEY_PATTERNS.some((pattern) => pattern.test(normalized));
}

function validateTemplatePrefillKeys(templateOrSchema) {
  const schema = templateOrSchema?.schema && typeof templateOrSchema.schema === 'object'
    ? templateOrSchema.schema
    : templateOrSchema;
  const fields = Array.isArray(schema?.fields) ? schema.fields : [];
  const invalid = [];

  fields.forEach((field) => {
    if (isVisualOnlyField(field)) return;
    const key = normalizePrefillKey(field?.prefillKey || '');
    if (!key) return;
    if (isKnownPrefillKey(key)) return;
    invalid.push({
      fieldId: String(field?.id || ''),
      label: String(field?.label || field?.id || ''),
      prefillKey: String(field?.prefillKey || '')
    });
  });

  return invalid;
}

function normalizeSnapshotKey(rawKey = '') {
  return normalizePrefillKey(rawKey);
}

function pickKeySubset(source = {}, keySet) {
  if (!source || typeof source !== 'object') return {};
  if (!keySet || !(keySet instanceof Set) || !keySet.size) return { ...source };
  const out = {};
  const index = new Map();
  Object.keys(source).forEach((key) => {
    index.set(String(key).toLowerCase(), key);
  });
  keySet.forEach((rawKey) => {
    const normalized = normalizeSnapshotKey(rawKey);
    if (!normalized) return;
    if (Object.prototype.hasOwnProperty.call(source, normalized)) {
      out[normalized] = source[normalized];
      return;
    }
    const actual = index.get(normalized.toLowerCase());
    if (actual && Object.prototype.hasOwnProperty.call(source, actual)) {
      out[actual] = source[actual];
    }
  });
  return out;
}

function collectExpressionContextKeys(expression) {
  const keys = new Set();
  const text = String(expression || '');
  const patterns = [
    /\bprefill\.([A-Za-z_][A-Za-z0-9_]*)/g,
    /\banswers\.([A-Za-z_][A-Za-z0-9_]*)/g
  ];
  patterns.forEach((pattern) => {
    let match = pattern.exec(text);
    while (match) {
      keys.add(match[1]);
      match = pattern.exec(text);
    }
  });
  return keys;
}

function isKnownSnapshotKey(template, rawKey = '') {
  const key = normalizeSnapshotKey(rawKey);
  if (!key) return false;
  if (isKnownPrefillKey(key)) return true;
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  if (fields.some((field) => String(field?.id || '').trim().toLowerCase() === key.toLowerCase())) {
    return true;
  }
  const placeholderMap = template?.placeholderMap && typeof template.placeholderMap === 'object'
    ? template.placeholderMap
    : {};
  if (Object.keys(placeholderMap).some((fieldId) => String(fieldId).toLowerCase() === key.toLowerCase())) {
    return true;
  }
  if (Object.values(placeholderMap).some((token) => (
    normalizeSnapshotKey(token).toLowerCase() === key.toLowerCase()
  ))) {
    return true;
  }
  if (fields.some((field) => normalizeSnapshotKey(field?.docxAlias || '').toLowerCase() === key.toLowerCase())) {
    return true;
  }
  const pdfFieldMap = template?.pdfFieldMap && typeof template.pdfFieldMap === 'object'
    ? template.pdfFieldMap
    : {};
  if (Object.keys(pdfFieldMap).some((sourceKey) => String(sourceKey).toLowerCase() === key.toLowerCase())) {
    return true;
  }
  if (Object.values(pdfFieldMap).some((pdfName) => (
    normalizeSnapshotKey(pdfName).toLowerCase() === key.toLowerCase()
  ))) {
    return true;
  }
  return false;
}

function getPrefillCatalogLabel(rawKey = '') {
  const key = normalizeSnapshotKey(rawKey);
  if (!key) return '';
  const rows = Object.values(getPrefillCatalog()).flat();
  const match = rows.find((row) => String(row?.key || '') === key);
  return match ? String(match.label || key).trim() : '';
}

function resolveCanonicalSnapshotKeyForField(field, placeholderMap = {}) {
  if (isVisualOnlyField(field)) return null;
  const fieldId = String(field?.id || '').trim();
  const prefillKey = normalizeSnapshotKey(field?.prefillKey || '');
  if (prefillKey) {
    return { key: prefillKey, origin: 'template_prefill' };
  }
  const rawToken = String(placeholderMap[fieldId] || '').trim();
  let tokenKey = normalizeSnapshotKey(rawToken);
  if (!tokenKey && rawToken) {
    tokenKey = normalizeSnapshotKey(rawToken.replace(/^\{\{\s*/, '').replace(/\s*\}\}$/, ''));
  }
  if (tokenKey) {
    return { key: tokenKey, origin: 'placeholder' };
  }
  if (fieldId) {
    return { key: fieldId, origin: 'template_field' };
  }
  return null;
}

function buildTemplateSnapshotKeySuggestions(template = {}) {
  const placeholderMap = template?.placeholderMap && typeof template.placeholderMap === 'object'
    ? template.placeholderMap
    : {};
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  const fieldById = new Map(
    fields.map((field) => [String(field?.id || '').trim(), field]).filter(([id]) => id)
  );
  const suggestions = [];
  const seen = new Set();

  fields.forEach((field) => {
    if (isVisualOnlyField(field)) return;
    const resolved = resolveCanonicalSnapshotKeyForField(field, placeholderMap);
    if (!resolved?.key) return;
    const { key, origin } = resolved;
    const token = key.toLowerCase();
    if (seen.has(token)) return;
    seen.add(token);
    const fieldLabel = String(field?.label || field?.id || '').trim();
    suggestions.push({
      key,
      label: fieldLabel || getPrefillCatalogLabel(key) || key,
      fieldId: String(field?.id || '').trim(),
      origin
    });
  });

  const pdfFieldMap = template?.pdfFieldMap && typeof template.pdfFieldMap === 'object'
    ? template.pdfFieldMap
    : {};
  Object.keys(pdfFieldMap).forEach((sourceKey) => {
    const key = normalizeSnapshotKey(sourceKey);
    if (!key) return;
    const token = key.toLowerCase();
    if (seen.has(token)) return;
    const linkedField = fieldById.get(key);
    if (linkedField && isVisualOnlyField(linkedField)) return;
    if (linkedField && !isVisualOnlyField(linkedField)) return;
    if (!isKnownPrefillKey(key)) return;
    seen.add(token);
    suggestions.push({
      key,
      label: getPrefillCatalogLabel(key) || key,
      fieldId: '',
      origin: 'pdf_field_map'
    });
  });

  return suggestions.sort((left, right) => (
    String(left.label || '').localeCompare(String(right.label || ''))
    || String(left.key || '').localeCompare(String(right.key || ''))
  ));
}

function resolveSnapshotKeyLabel(template, rawKey = '') {
  const key = normalizeSnapshotKey(rawKey);
  if (!key) return '';
  const fieldLabel = resolveTemplateFieldLabelForPrefillKey(template, key);
  if (fieldLabel) return fieldLabel;
  const labels = template?.snapshotKeyLabels && typeof template.snapshotKeyLabels === 'object'
    ? template.snapshotKeyLabels
    : {};
  if (Object.prototype.hasOwnProperty.call(labels, key) && String(labels[key] ?? '').trim()) {
    return String(labels[key]).trim();
  }
  const lower = key.toLowerCase();
  const stored = Object.entries(labels).find(([labelKey]) => (
    normalizeSnapshotKey(labelKey).toLowerCase() === lower
  ));
  if (stored && String(stored[1] ?? '').trim()) {
    return String(stored[1]).trim();
  }
  const placeholderMap = template?.placeholderMap && typeof template.placeholderMap === 'object'
    ? template.placeholderMap
    : {};
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  for (const field of fields) {
    if (isVisualOnlyField(field)) continue;
    const canonical = resolveCanonicalSnapshotKeyForField(field, placeholderMap);
    if (canonical?.key.toLowerCase() === lower) {
      return String(field?.label || field?.id || getPrefillCatalogLabel(key) || key).trim();
    }
    const fieldId = String(field?.id || '').trim();
    if (fieldId.toLowerCase() === lower) {
      return String(field?.label || fieldId).trim();
    }
  }
  const catalogLabel = getPrefillCatalogLabel(key);
  if (catalogLabel) return catalogLabel;
  return key;
}

function resolveTemplateFieldLabelForPrefillKey(template = {}, rawKey = '') {
  const key = normalizeSnapshotKey(rawKey);
  if (!key) return '';
  const lower = key.toLowerCase();
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  for (const field of fields) {
    if (isVisualOnlyField(field)) continue;
    const prefillKey = normalizeSnapshotKey(normalizePrefillKey(field?.prefillKey || ''));
    if (prefillKey && prefillKey.toLowerCase() === lower) {
      const label = String(field?.label || '').trim();
      if (label) return label;
    }
  }
  return '';
}

function collectFieldExpressionDependencyKeys(field) {
  const deps = new Set();
  if (isVisualOnlyField(field)) return deps;
  reportRuleEngineService.normalizeCalculationDependencies(field?.calculationDependencies || [])
    .forEach((dep) => deps.add(dep));
  const calcRule = field?.calculationRule && typeof field.calculationRule === 'object'
    ? field.calculationRule
    : {};
  const conversionRule = field?.conversionRule && typeof field.conversionRule === 'object'
    ? field.conversionRule
    : {};
  collectExpressionContextKeys(calcRule.expression).forEach((dep) => deps.add(dep));
  collectExpressionContextKeys(conversionRule.expression).forEach((dep) => deps.add(dep));
  return deps;
}

function resolveLegacyTemplateFillKeys(template) {
  const set = new Set();
  buildTemplateSnapshotKeySuggestions(template).forEach((row) => {
    if (row?.key) set.add(row.key);
  });
  collectTemplateScopedPrefillKeys(template).forEach((key) => set.add(key));
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  fields.forEach((field) => {
    collectFieldExpressionDependencyKeys(field).forEach((dep) => set.add(dep));
  });
  return set;
}

function collectTemplateScopedPrefillKeys(template = {}) {
  const keys = new Set();
  const ctx = resolveSnapshotScopeContext(template);
  const placeholderMap = template?.placeholderMap && typeof template.placeholderMap === 'object'
    ? template.placeholderMap
    : {};
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  fields.forEach((field) => {
    if (isVisualOnlyField(field)) return;
    if (ctx.active && !fieldIsInSnapshotScope(field, ctx.baseLowerSet, placeholderMap)) return;
    const prefillKey = normalizeSnapshotKey(normalizePrefillKey(field?.prefillKey || ''));
    if (prefillKey) keys.add(prefillKey);
  });
  return keys;
}

function templateScopedPrefillValuesChanged(prevPrefill = {}, nextPrefill = {}, template = {}) {
  const prev = prevPrefill && typeof prevPrefill === 'object' ? prevPrefill : {};
  const next = nextPrefill && typeof nextPrefill === 'object' ? nextPrefill : {};
  return [...collectTemplateScopedPrefillKeys(template)].some(
    (key) => stableValueToken(prev[key]) !== stableValueToken(next[key])
  );
}

function fieldIsInSnapshotScope(field, baseLowerSet, placeholderMap = {}) {
  const fieldId = String(field?.id || '').trim();
  if (fieldId && baseLowerSet.has(fieldId.toLowerCase())) return true;
  const canonical = resolveCanonicalSnapshotKeyForField(field, placeholderMap);
  if (canonical?.key && baseLowerSet.has(canonical.key.toLowerCase())) return true;
  return false;
}

function resolveTemplateFillKeys(template) {
  const lockKeys = resolveTemplateLockKeys(template);
  if (!lockKeys.length) {
    return resolveLegacyTemplateFillKeys(template);
  }

  const set = new Set();
  lockKeys.forEach((rawKey) => {
    const key = normalizeSnapshotKey(rawKey);
    if (key) set.add(key);
  });
  const baseLowerSet = new Set([...set].map((key) => key.toLowerCase()));
  const placeholderMap = template?.placeholderMap && typeof template.placeholderMap === 'object'
    ? template.placeholderMap
    : {};
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  fields.forEach((field) => {
    if (!fieldIsInSnapshotScope(field, baseLowerSet, placeholderMap)) return;
    const prefillKey = normalizeSnapshotKey(normalizePrefillKey(field?.prefillKey || ''));
    if (prefillKey) set.add(prefillKey);
    collectFieldExpressionDependencyKeys(field).forEach((dep) => set.add(dep));
  });
  return set;
}

function resolveTemplateLockKeys(template) {
  const keys = Array.isArray(template?.snapshotKeys) ? template.snapshotKeys : [];
  const out = [];
  const seen = new Set();
  keys.forEach((rawKey) => {
    const normalized = normalizeSnapshotKey(rawKey);
    if (!normalized) return;
    const token = normalized.toLowerCase();
    if (seen.has(token)) return;
    seen.add(token);
    out.push(normalized);
  });
  return out;
}

function validateTemplateSnapshotKeys(template) {
  const keys = Array.isArray(template?.snapshotKeys) ? template.snapshotKeys : [];
  const invalid = [];
  keys.forEach((rawKey) => {
    const key = String(rawKey || '').trim();
    if (!key) return;
    if (isKnownSnapshotKey(template, key)) return;
    invalid.push({ key: normalizeSnapshotKey(key) || key });
  });
  return invalid;
}

function resolveExportLockSnapshot(instance) {
  if (String(instance?.status || '').toLowerCase() !== 'locked') return null;
  if (!instance.lockSnapshot || typeof instance.lockSnapshot !== 'object') return null;
  return instance.lockSnapshot;
}

function parseReportAuditTimestamp(value) {
  const token = String(value || '').trim();
  if (!token) return NaN;
  const parsed = Date.parse(token);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function resolveSnapshotKeyRefreshOnOpen(template, rawKey = '') {
  const key = normalizeSnapshotKey(rawKey);
  if (!key) return false;
  const map = template?.snapshotKeyRefreshOnOpen && typeof template.snapshotKeyRefreshOnOpen === 'object'
    ? template.snapshotKeyRefreshOnOpen
    : {};
  if (map[key] === true) return true;
  const lower = key.toLowerCase();
  return Object.entries(map).some(([rowKey, flag]) => (
    flag === true && normalizeSnapshotKey(rowKey).toLowerCase() === lower
  ));
}

function pruneTemplateSnapshotKeyRefreshOnOpen(template = {}) {
  const allowed = new Set(
    resolveTemplateLockKeys(template)
      .map((row) => normalizeSnapshotKey(row).toLowerCase())
      .filter(Boolean)
  );
  const source = template?.snapshotKeyRefreshOnOpen && typeof template.snapshotKeyRefreshOnOpen === 'object'
    ? template.snapshotKeyRefreshOnOpen
    : {};
  const out = {};
  Object.entries(source).forEach(([rawKey, flag]) => {
    if (flag !== true) return;
    const key = normalizeSnapshotKey(rawKey);
    if (!key || !allowed.has(key.toLowerCase())) return;
    out[key] = true;
  });
  template.snapshotKeyRefreshOnOpen = out;
  return template;
}

function resolveLiveOnOpenSnapshotKeys(template) {
  return resolveTemplateLockKeys(template).filter((row) => resolveSnapshotKeyRefreshOnOpen(template, row));
}

function instanceHasLiveOnOpenKeys(template) {
  return resolveLiveOnOpenSnapshotKeys(template).length > 0;
}

function fieldPrefillRefreshOnOpen(template, field) {
  if (!field) return false;
  const placeholderMap = template?.placeholderMap && typeof template.placeholderMap === 'object'
    ? template.placeholderMap
    : {};
  const canonical = resolveCanonicalSnapshotKeyForField(field, placeholderMap);
  if (canonical?.key && resolveSnapshotKeyRefreshOnOpen(template, canonical.key)) return true;
  if (field?.prefillKey && resolveSnapshotKeyRefreshOnOpen(template, field.prefillKey)) return true;
  const fieldId = String(field?.id || '').trim();
  if (fieldId && resolveSnapshotKeyRefreshOnOpen(template, fieldId)) return true;
  return false;
}

function fieldIsLiveOnOpen(template, field) {
  return fieldPrefillRefreshOnOpen(template, field);
}

function resolveLiveOnOpenFieldIds(template) {
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  const liveIds = new Set();
  fields.forEach((field) => {
    if (!field?.id || isVisualOnlyField(field)) return;
    if (fieldIsLiveOnOpen(template, field)) {
      liveIds.add(String(field.id));
    }
  });
  let changed = true;
  while (changed) {
    changed = false;
    fields.forEach((field) => {
      if (!field?.id || !reportRuleEngineService.isCalculatedField(field)) return;
      const fieldId = String(field.id);
      if (liveIds.has(fieldId)) return;
      const deps = Array.isArray(field.calculationDependencies) ? field.calculationDependencies : [];
      const dependsOnLive = deps.some((dep) => liveIds.has(String(dep || '').trim()));
      if (dependsOnLive) {
        liveIds.add(fieldId);
        changed = true;
      }
    });
  }
  return [...liveIds];
}

function overlaySharedAcrossStudentsFromLiveMerge(out, liveMerged, template, assignment) {
  if (!isStudentTargetedScope(assignment?.reportScope)) return false;
  let changed = false;
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  fields.forEach((field) => {
    if (field?.sharedAcrossStudents !== true || !field?.id) return;
    if (!Object.prototype.hasOwnProperty.call(liveMerged, field.id)) return;
    const next = liveMerged[field.id];
    if (out[field.id] !== next) changed = true;
    out[field.id] = next;
  });
  return changed;
}

function mergeMergedAnswersWithRenderCache({
  template,
  instance,
  assignment = null,
  cachedMerged = null,
  options = {}
} = {}) {
  const scopeOptions = options.scopeOptions !== undefined
    ? options.scopeOptions
    : (templateUsesSnapshotScope(template) ? { respectSnapshotKeys: true } : {});
  const liveMerged = mergeTemplateData(template, instance, assignment, scopeOptions);
  if (!cachedMerged || typeof cachedMerged !== 'object') {
    return { mergedAnswers: liveMerged, skipRecalculation: false, usedPartialCache: false };
  }

  const liveFieldIds = new Set(resolveLiveOnOpenFieldIds(template));
  const liveKeys = resolveLiveOnOpenSnapshotKeys(template);
  const liveKeyLower = new Set(liveKeys.map((row) => normalizeSnapshotKey(row).toLowerCase()).filter(Boolean));
  const hasLive = liveFieldIds.size > 0 || liveKeyLower.size > 0;
  const ctx = resolveSnapshotScopeContext(template);
  const useScope = scopeOptions.respectSnapshotKeys === true && ctx.active;

  function finalizeBlendedMerge(out, skipRecalculation, usedPartialCache) {
    const sharedOverlayed = overlaySharedAcrossStudentsFromLiveMerge(out, liveMerged, template, assignment);
    if (!sharedOverlayed && skipRecalculation) {
      return { mergedAnswers: out, skipRecalculation: true, usedPartialCache };
    }
    const prefill = instance?.prefillSnapshot && typeof instance.prefillSnapshot === 'object'
      ? instance.prefillSnapshot
      : {};
    const templateForCalc = useScope ? expandTemplateForSnapshotCalculation(template, ctx) : template;
    const recalculated = reportRuleEngineService.recomputeCalculatedAnswers({
      template: templateForCalc,
      mergedAnswers: out,
      prefill
    });
    const mergedAnswers = useScope
      ? stripOutOfScopeMergedAnswers(template, recalculated.answers, ctx)
      : recalculated.answers;
    return {
      mergedAnswers,
      skipRecalculation: sharedOverlayed ? false : skipRecalculation,
      usedPartialCache: sharedOverlayed ? true : usedPartialCache
    };
  }

  if (!hasLive) {
    const out = { ...cachedMerged };
    return finalizeBlendedMerge(out, true, false);
  }

  const out = { ...cachedMerged };

  liveKeys.forEach((rawKey) => {
    const normalized = normalizeSnapshotKey(rawKey);
    if (!normalized) return;
    if (Object.prototype.hasOwnProperty.call(liveMerged, normalized)) {
      out[normalized] = liveMerged[normalized];
    }
    if (Object.prototype.hasOwnProperty.call(liveMerged, rawKey)) {
      out[rawKey] = liveMerged[rawKey];
    }
  });

  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  fields.forEach((field) => {
    const fieldId = String(field?.id || '').trim();
    if (!fieldId) return;
    if (!liveFieldIds.has(fieldId) && !fieldIsLiveOnOpen(template, field)) return;
    if (Object.prototype.hasOwnProperty.call(liveMerged, fieldId)) {
      out[fieldId] = liveMerged[fieldId];
    }
  });

  return finalizeBlendedMerge(out, false, true);
}

/**
 * True when answers/prefill were persisted after the frozen renderCache was captured.
 */
function renderCacheIsStaleAgainstAudit(instance) {
  const capturedAt = parseReportAuditTimestamp(instance?.renderCache?.capturedAt);
  if (!Number.isFinite(capturedAt)) return false;
  const lastDraft = parseReportAuditTimestamp(instance?.audit?.lastDraftSavedAt);
  return Number.isFinite(lastDraft) && lastDraft > capturedAt;
}

/**
 * After the first successful save (audit.firstSavedAt) or prefill replace (prefillRefreshedAt),
 * draft/submitted opens may use persisted renderCache.mergedAnswers instead of recomputing mergeTemplateData.
 */
function isInstanceRenderCacheValid(template, instance) {
  const hasFreezeBaseline = Boolean(
    instance?.audit?.firstSavedAt || instance?.audit?.prefillRefreshedAt
  );
  if (!hasFreezeBaseline) return false;
  const rc = instance.renderCache;
  if (!rc || typeof rc !== 'object' || !rc.mergedAnswers || typeof rc.mergedAnswers !== 'object') {
    return false;
  }
  const tid = String(template?.id || '').trim();
  if (!tid || String(rc.templateId || '').trim() !== tid) return false;
  if (renderCacheIsStaleAgainstAudit(instance)) return false;
  // Intentionally ignore template.version vs renderCache.templateVersion so formula edits
  // do not force a full recalculation on GET; save / Preview Prefill refresh rebuilds cache.
  return true;
}

/**
 * True when the live template was published after the snapshot used for frozen display.
 * For UI notice only; does not invalidate renderCache.
 */
function isTemplateVersionAheadOfRenderCache(template, instance) {
  const rc = instance?.renderCache;
  if (!rc || typeof rc !== 'object') return false;
  const live = Number(template?.version || 1) || 1;
  const cached = Number(rc.templateVersion || 0) || 0;
  return cached > 0 && live > cached;
}

/**
 * True when the instance editor should not auto-refresh prefill or run merge+recalc on GET.
 */
function shouldFreezeReportInstanceOnOpen(template, instance) {
  const status = String(instance?.status || '').toLowerCase();
  if (status === 'locked' || status === 'archived') return false;
  if (!(status === 'draft' || status === 'submitted')) return false;
  return isInstanceRenderCacheValid(template, instance);
}

/**
 * Resolve merged answers for export/matrix: lock snapshot > render cache > live mergeTemplateData.
 */
/**
 * Always run full mergeTemplateData from persisted instance (ignore renderCache shortcut).
 * Use for prefill preview and any path that must reflect stored answers + prefill recomputed.
 */
function mergeTemplateDataLivePersisted(template, instance, assignment = null, options = {}) {
  const scopeOptions = options.scopeOptions !== undefined
    ? options.scopeOptions
    : (templateUsesSnapshotScope(template) ? { respectSnapshotKeys: true } : {});
  return mergeTemplateData(template, instance, assignment, scopeOptions);
}

function resolveInstanceMergedStateForUI({
  template,
  instance,
  assignment = null,
  options = {},
  lockSnapshot = null
} = {}) {
  const scopeOptions = options.scopeOptions !== undefined
    ? options.scopeOptions
    : (templateUsesSnapshotScope(template) ? { respectSnapshotKeys: true } : {});
  const ctx = resolveSnapshotScopeContext(template);
  const resolvedLock = lockSnapshot !== undefined && lockSnapshot !== null
    ? lockSnapshot
    : resolveExportLockSnapshot(instance);

  if (resolvedLock?.mergedAnswers && typeof resolvedLock.mergedAnswers === 'object') {
    const mergedAnswers = ctx.active
      ? stripOutOfScopeMergedAnswers(template, resolvedLock.mergedAnswers, ctx)
      : { ...resolvedLock.mergedAnswers };
    return {
      mergedAnswers,
      skipRecalculation: true,
      displaySource: 'lock',
      usedPartialCache: false
    };
  }

  if (isInstanceRenderCacheValid(template, instance)) {
    const rc = instance.renderCache;
    const blended = mergeMergedAnswersWithRenderCache({
      template,
      instance,
      assignment,
      cachedMerged: rc.mergedAnswers,
      options: { scopeOptions }
    });
    return {
      mergedAnswers: blended.mergedAnswers,
      skipRecalculation: blended.skipRecalculation,
      displaySource: 'cache',
      usedPartialCache: blended.usedPartialCache
    };
  }

  const mergedAnswers = mergeTemplateData(template, instance, assignment, scopeOptions);
  return {
    mergedAnswers,
    skipRecalculation: false,
    displaySource: 'live',
    usedPartialCache: false
  };
}

function resolveInstanceMergedAnswersForDisplay(params = {}) {
  return resolveInstanceMergedStateForUI(params).mergedAnswers;
}

function filterAnswersToSnapshotScope(template, answers = {}) {
  const fieldIds = resolveSnapshotComputationFieldIds(template);
  if (!fieldIds) {
    return answers && typeof answers === 'object' ? { ...answers } : {};
  }
  const out = {};
  fieldIds.forEach((fieldId) => {
    if (Object.prototype.hasOwnProperty.call(answers, fieldId)) {
      out[fieldId] = answers[fieldId];
    }
  });
  return out;
}

function shouldBuildExportCollections(template, format, lockSnapshot) {
  if (lockSnapshot) return false;
  const token = String(format || 'json').trim().toLowerCase();
  if (token === 'json' && templateUsesSnapshotScope(template)) return false;
  return true;
}

async function buildReportInstanceExportPayload({
  template,
  instance,
  assignment = null,
  format = 'json',
  reqUser = null,
  options = {}
} = {}) {
  const token = String(format || 'json').trim().toLowerCase();
  const scopeOptions = templateUsesSnapshotScope(template) ? { respectSnapshotKeys: true } : {};
  const ctx = resolveSnapshotScopeContext(template);
  const lockSnapshot = options.lockSnapshot !== undefined
    ? options.lockSnapshot
    : resolveExportLockSnapshot(instance);
  const fillKeySet = resolveTemplateFillKeys(template);

  let workingInstance = instance;
  const skipPrefillRefresh = Boolean(
    !lockSnapshot
      && reqUser
      && isInstanceRenderCacheValid(template, instance)
      && !instanceHasLiveOnOpenKeys(template)
  );
  if (!lockSnapshot && reqUser && !skipPrefillRefresh) {
    const freshPrefill = await buildPrefillSnapshot({
      assignment,
      teacherId: instance?.teacherId,
      studentId: instance?.studentId,
      reqUser,
      requiredKeys: fillKeySet,
      dataCache: options.dataCache || null
    });
    workingInstance = {
      ...instance,
      prefillSnapshot: freshPrefill
    };
  }

  let mergedAnswers;
  if (lockSnapshot?.mergedAnswers && typeof lockSnapshot.mergedAnswers === 'object') {
    mergedAnswers = ctx.active
      ? stripOutOfScopeMergedAnswers(template, lockSnapshot.mergedAnswers, ctx)
      : { ...lockSnapshot.mergedAnswers };
  } else {
    mergedAnswers = resolveInstanceMergedAnswersForDisplay({
      template,
      instance: workingInstance,
      assignment,
      options: { scopeOptions },
      lockSnapshot
    });
  }

  let placeholderBundle;
  if (lockSnapshot?.placeholders && typeof lockSnapshot.placeholders === 'object') {
    const placeholders = token === 'docx'
      ? expandDocxShortcutPlaceholderTokens(template, lockSnapshot.placeholders, scopeOptions)
      : lockSnapshot.placeholders;
    placeholderBundle = { placeholders, conversionDiagnostics: [] };
  } else if (token === 'docx') {
    placeholderBundle = buildDocxPlaceholderPayloadDetailed(template, workingInstance, assignment, scopeOptions);
  } else if (token === 'pdf') {
    placeholderBundle = buildPdfPlaceholderPayloadDetailed(template, workingInstance, assignment, scopeOptions);
  } else {
    placeholderBundle = buildPlaceholderPayloadDetailed(template, workingInstance, assignment, scopeOptions);
  }

  let collections = {};
  const buildCollections = options.buildCollections !== false
    && shouldBuildExportCollections(template, token, lockSnapshot);
  if (buildCollections) {
    collections = await buildReportDocxCollections({
      template,
      instance,
      assignment,
      reqUser,
      dataCache: options.dataCache || null
    });
  }

  const rawPrefill = workingInstance?.prefillSnapshot && typeof workingInstance.prefillSnapshot === 'object'
    ? workingInstance.prefillSnapshot
    : {};
  const prefillSnapshot = ctx.active
    ? pickKeySubset(rawPrefill, fillKeySet)
    : { ...rawPrefill };

  const rawAnswers = instance?.answers && typeof instance.answers === 'object' ? instance.answers : {};
  const answers = ctx.active
    ? filterAnswersToSnapshotScope(template, rawAnswers)
    : { ...rawAnswers };

  const collectionDiagnostics = Object.fromEntries(
    Object.entries(collections || {}).map(([key, rows]) => [key, { rowCount: Array.isArray(rows) ? rows.length : 0 }])
  );

  return {
    instanceId: instance?.id || '',
    templateId: template?.id || '',
    templateVersion: template?.version,
    status: instance?.status || '',
    placeholders: placeholderBundle.placeholders,
    collections,
    answers,
    mergedAnswers,
    conversionDiagnostics: placeholderBundle.conversionDiagnostics || [],
    collectionDiagnostics,
    assignmentSharedAnswers: reportAssignmentModel.resolveSharedAnswersForRow(
      assignment,
      instance?.assignmentRowId || assignment?.assignmentRowId || assignment?.rowId || ''
    ),
    prefillSnapshot
  };
}

async function buildLockSnapshot({ template, instance, assignment = null, reqUser }) {
  const overallReportService = require('./overallReportService');
  const lockKeys = resolveTemplateLockKeys(template);
  if (!lockKeys.length) {
    throw new Error('Configure lock snapshot keys on the report template before locking.');
  }
  const scopeOptions = templateUsesSnapshotScope(template) ? { respectSnapshotKeys: true } : {};
  let workingInstance = instance;
  if (reqUser && instanceHasLiveOnOpenKeys(template)) {
    const freshPrefill = await buildPrefillSnapshot({
      assignment,
      teacherId: instance?.teacherId,
      studentId: instance?.studentId,
      reqUser,
      requiredKeys: resolveTemplateFillKeys(template)
    });
    workingInstance = {
      ...instance,
      prefillSnapshot: freshPrefill
    };
  }
  const mergedState = resolveInstanceMergedStateForUI({
    template,
    instance: workingInstance,
    assignment,
    options: { scopeOptions }
  });
  const mergedAnswers = mergedState.mergedAnswers;
  const placeholderBundle = buildDocxPlaceholderPayloadDetailed(
    template,
    workingInstance,
    assignment,
    scopeOptions
  );
  const placeholders = placeholderBundle?.placeholders && typeof placeholderBundle.placeholders === 'object'
    ? placeholderBundle.placeholders
    : {};
  const sourceValuesFull = overallReportService.buildSourceValuesFromPlaceholders(template, placeholders);
  const lockKeySet = new Set(lockKeys.map((key) => normalizeSnapshotKey(key)).filter(Boolean));
  const sourceValues = pickKeySubset(sourceValuesFull, lockKeySet);
  const prefill = workingInstance?.prefillSnapshot && typeof workingInstance.prefillSnapshot === 'object'
    ? workingInstance.prefillSnapshot
    : {};
  const keys = {};
  lockKeys.forEach((rawKey) => {
    const key = normalizeSnapshotKey(rawKey);
    if (!key) return;
    if (Object.prototype.hasOwnProperty.call(mergedAnswers, key)) {
      keys[key] = mergedAnswers[key];
      return;
    }
    if (Object.prototype.hasOwnProperty.call(mergedAnswers, rawKey)) {
      keys[key] = mergedAnswers[rawKey];
      return;
    }
    if (Object.prototype.hasOwnProperty.call(sourceValues, key)) {
      keys[key] = sourceValues[key];
      return;
    }
    const resolved = getPrefillValue(prefill, key);
    if (resolved.found) {
      keys[key] = resolved.value;
      return;
    }
    if (Object.prototype.hasOwnProperty.call(placeholders, key)) {
      keys[key] = placeholders[key];
    }
  });

  return {
    templateId: String(template?.id || instance?.templateId || '').trim(),
    templateVersion: Number(instance?.templateVersion || template?.version || 1) || 1,
    capturedAt: new Date().toISOString(),
    keys,
    placeholders: pickKeySubset(placeholders, lockKeySet),
    sourceValues,
    mergedAnswers
  };
}

module.exports = {
  buildStudentSessionRatingSummary,
  computeReportPeriodGradebookSkillStats,
  buildPrefillSnapshot,
  getSortedClbLevelHistory,
  getLatestClbLevelEntry,
  // Runs dependency-aware calculated fields on merged answers.
  recomputeCalculatedAnswers: reportRuleEngineService.recomputeCalculatedAnswers,
  mergeTemplateData,
  isStudentTargetedScope,
  partitionInstanceSave,
  buildPlaceholderPayloadDetailed,
  buildDocxPlaceholderPayloadDetailed,
  buildPdfPlaceholderPayloadDetailed,
  buildPlaceholderPayload,
  buildReportDocxCollections,
  getPrefillCatalog,
  validateTemplatePrefillKeys,
  validateTemplateSnapshotKeys,
  isKnownSnapshotKey,
  isKnownPrefillKey,
  normalizeSnapshotKey,
  pickKeySubset,
  resolveTemplateFillKeys,
  collectTemplateScopedPrefillKeys,
  templateScopedPrefillValuesChanged,
  resolveTemplateUsedKeys,
  reconcileTemplateSnapshotKeys,
  resolvePrefillBundlesForKeys,
  normalizeRequiredKeySet,
  resolveTemplateLockKeys,
  fieldIsInSnapshotScope,
  buildLockSnapshot,
  buildReportInstanceExportPayload,
  resolveExportLockSnapshot,
  filterAnswersToSnapshotScope,
  isInstanceRenderCacheValid,
  isTemplateVersionAheadOfRenderCache,
  shouldFreezeReportInstanceOnOpen,
  resolveSnapshotKeyRefreshOnOpen,
  pruneTemplateSnapshotKeyRefreshOnOpen,
  resolveLiveOnOpenSnapshotKeys,
  resolveLiveOnOpenFieldIds,
  instanceHasLiveOnOpenKeys,
  fieldPrefillRefreshOnOpen,
  fieldIsLiveOnOpen,
  mergeMergedAnswersWithRenderCache,
  resolveInstanceMergedStateForUI,
  resolveInstanceMergedAnswersForDisplay,
  mergeTemplateDataLivePersisted,
  buildTemplateSnapshotKeySuggestions,
  resolveSnapshotKeyLabel,
  resolveCanonicalSnapshotKeyForField,
  resolveSnapshotScopeContext,
  filterTemplateToSnapshotScope,
  expandTemplateForSnapshotCalculation,
  resolveTemplateSourceExportKeys,
  resolveAllowedDocxTokens,
  ensureSnapshotDocxShortcuts,
  validateTemplateDocxSnapshotTokens,
  buildSnapshotAllowedTokenSummary,
  inspectTemplateDocxSnapshotCompliance,
  expandDocxShortcutPlaceholderTokens,
  inspectTemplatePdfSnapshotCompliance,
  runTemplateSnapshotComplianceChecks,
  formatSnapshotComplianceError,
  templateUsesSnapshotScope,
  resolveSnapshotScopeOptions,
  resolveSnapshotComputationFieldIds,
  findFieldForSnapshotKey,
  getPrefillCatalogLabel,
  formatStudentPhonesList,
  normalizePrefillKey,
  buildOverallAttendanceDayPrefill
};
