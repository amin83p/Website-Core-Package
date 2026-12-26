# Master Schedule performance and cleanup review

25 December 2026 · baseline `73a51dc0` · audit only

**Fix the two correctness gaps first.** Changing the dates quickly can leave the previous range on screen. An assignment on a later target row can be missing from the restrictions returned by on-screen management. Both affect how safely we can batch requests. The largest measured opportunity is the repeated lookup of book coverage reports.

The earlier [load audit](school-master-schedule-audit-2026-12.md) correctly identifies two improvements already in place. A management-only build skips labels and calendar decoration. A targeted refresh skips normal class discovery, report event assembly, leave event assembly and activity event assembly. Both paths still perform substantial work.

## What was checked

- Reviewed the 62 route registrations in `MVC/routes/scheduleRoutes.js`, traced the main read and mutation paths, and inspected the admin and self-service views, shared calendar, global comparison and the Hub consumer. Paths below are relative to `packages/school` unless marked repository root. Controller means `MVC/controllers/school/scheduleController.js`. Viewer means `public/scripts/masterScheduleViewer.js`. Service files live in `MVC/services/school`.
- Ran the schedule builder and session management code with synthetic classes and instrumented data adapters. Counts are calls at the indicated service boundaries. Network times, database round trips, production volumes and user-visible speedups were not measured.
- Rendered the admin EJS with all feature flags enabled in headless Chromium. Used the actual calendar scripts, Bootstrap, a stubbed outer page shell and mocked API replies. Instrumented viewer functions in memory. Checked static files served by localhost separately. No authenticated workload, live database writes or real session changes were performed.

## Reproduced correctness issues

### 1. Late replies overwrite the selected range

**Evidence.** In Chromium, request A for 21 December was held while request B for 1 March completed for the same person. When A finished, the stored schedule fingerprint changed from March back to December. The handler assigns events, status, classes and selected role in that same block. Management flags and poll replies have separate paths with a similar risk.

**Where.** Viewer lines 7064–7101, 9160–9239 and 9285–9393. The state is keyed by person. A single loading person and a single timing object are shared across requests.

**Change.** Give each person's load a sequence number and capture the role and effective dates before asynchronous work. Accept data, errors, edit flags, poll results and loading cleanup only for the current request. Cancel superseded reads where possible. Preserve independent background tabs. Keep edit controls disabled until the matching permissions arrive. Display a retry message for failed permissions without discarding a valid read-only calendar.

**Verify.** Reverse response order for range, role, refresh and management toggles. Close a tab mid-load. A late failure must not clear newer events. Loading another person must still work.

### 2. Report blockers depend on which other sessions are in the batch

**Evidence.** A synthetic active assignment had top-level session S1 and two active targets S1 and S2. With a data adapter honoring the current query, checking S2 alone produced `hasReportAssignments = false`. Checking S1 and S2 together or reading the class produced `true` for S2. Session-linked and date-based targets are both supported by the matcher. The initial top-level session filter can discard the assignment before matching. This proves inconsistent activity detection. Final write guards were not bypassed or tested against live records.

**Where.** `MVC/models/school/reportAssignmentModel.js` around line 656, `sessionManagementService.js` lines 184–225, 281–344 and 1237–1245, and repository-root `MVC/utils/reportAssignmentSessionUtils.js` lines 74–89.

**Change.** First add a failing test for S2 alone. Load the relevant active assignments by class and scope, including nested and legacy targets. Index active target rows by session and date using the existing match rules. Count a matching assignment once per session. Preserve the class and organization checks and avoid arbitrary truncation. Test scoped, full-class and bulk-delete preview results against one another, including inactive rows and multiple sessions on the same date. Keep all write-time checks.

## Where the work goes

### On-screen management and single-session refresh

The fixture used one teacher, 12 rolling classes, five scheduled sessions per class, a teacher present on every session and no matching activity or book reports. The first two rows used nine classes outside the selected week. The last row put all 12 classes inside it. Counts below cover only the four activity sources.

| Build | Sessions returned | Case, instance and assignment calls combined | Class book queries | Broad book reads | Total |
|---|---:|---:|---:|---:|---:|
| Management flags | 15 | 45 | 3 | 30 | 78 |
| Refresh one session in a class with five in range | 1 | 15 | 1 | 10 | 26 |
| Management flags | 60 | 180 | 12 | 120 | 312 |

1. **Resolve book coverage once per class.** `sessionManagementService.js:258–370,1020–1049` retrieves a capped class list and then filters by ID. On a miss, `bookCoveringReportService.js:311–346` loads the accessible collection. A miss with a teacher can load it again in `findDuplicateReport` at line 84. Fetch complete scoped class records with only required fields. Index exact session links and unlinked daily reports by class and period. Preserve teacher preference, fallback order and duplicate matching. An empty, successful lookup can be reused. A failed or truncated lookup cannot establish that editing is safe. Exercise a daily report without a session ID and a match beyond the old cap.
2. **Batch by class.** The chunks of eight in `prefetchClassSessionActivityData` limit concurrency but still run three requests per session. Use class plus session IDs for cases and instances, and the broader target-aware assignment lookup above. Keep a per-session index of counts and blockers. The fixture's design target is four bounded source reads per class, or 48 for 12 classes, before any necessary pagination. This estimate assumes a single query per source per class.
3. **Filter the sessions needing flags earlier.** Controller lines 2766–2809 compute flags for all in-range sessions before matching the requested references. Intersect first, retaining the full class ledger for merge, structural, timesheet and enrollment checks. Do not narrow the assignment lookup to top-level session IDs. Match the original and new results for every permission flag, blocker and count.

### Loading one person and polling for changes

With nine historical classes and three in range, 15 visible events still caused 12 class reads, 24 enrollment-period reads, 12 individual student reads, 12 status-map requests, 60 person/session leave windows, 13 leave-list calls, two department list calls and one person-directory lookup without an ID filter. The same counts occurred with all 60 events visible. A status service may serve a cached value internally.

| Area | Observation and recommended change |
|---|---|
| Class discovery | Controller 902–951, 1048–1118, 2359–2545. The all-date index and range index both seed candidates. With no matching classes the fixture requested the full class list twice for organization scope and three times for department scope, plus the instructor query. Share identical reads within the request. Preserve delivery-only teachers, co-teachers, merged links, enrollment visibility and reports due in the window even when the class has no session that week. |
| Index documents | `schedulePersonIndexCacheService.js:10–46` and `schoolDataService.js:144–158` load both full index documents before slicing by person. Share a per-request cache across comparison selections and measure document sizes. Allow targeted refresh to skip index work only when identity, student visibility and link expansion remain correct. |
| Rolling enrollment | Controller 1194–1232, 2593–2610 and 2752–2764 fetch periods before `classSessionCapacityService.js:243–277` fetches them again. Pass the same validated periods, status map and student map into applicability. Cache successful empty results after scope fallback. Preserve earlier sessions that consume enrollment hours or session counts. |
| Leave | `classEnrollmentSessionApplicabilityService.js:572–615` builds people × session windows. `leaveRequestService.js:847–885,910–920` lists records before filtering approved snapshots. Reuse approved snapshots within an authorized request and index by organization, person and overlapping dates. Include the historical range needed by rolling balances. Preserve active approval, cancellation and replacement semantics. |
| Names and labels | Controller 1321–1395, 2625–2739 and 2979. Combine enrollment and roster student IDs, bulk read missing IDs, then use the existing names-only person lookup with membership and status checks. Preserve missing-name fallbacks, nicknames, record/person aliases and scope-sensitive retries. Build maps for repeated lookups. |
| Activities and reports | `activityService.js:616–630,1143–1167` enriches the scoped list before filtering by posted entry, person and date. Filter before enrichment while preserving legacy activity shapes. Share departments only for identical scopes. `schedulePersonPrefetchService.js:59–95` filters dates after a 10,000-row limit. Controller 408–429 fetches templates individually. Use projected, complete reads, batch titles, and check rows beyond the cap. |
| Automatic checks | Viewer 1650, 6935–6964 and 7056–7101. The visible active tab checks every 60 seconds when enabled and eligible. Controller 3748–3784 builds the minimal schedule again to compute a fingerprint. Reuse a fresh full-load fingerprint first. Then compare a lightweight version path with the current fingerprint at lines 202–215. Include reports, activities, leave, locks and role filtering. Avoid treating a partial refresh as a full-range fingerprint. |
| Other viewers | Controller 840–899, 3789–3879 and 3899–3975, `scheduleAccessService.js:253–269` and `scheduleSessionContextService.js:40–73`. The picker, locked viewer and attendance/enrollment dialogs load broad identity lists. Global comparison builds people sequentially with fresh access contexts. Scope identity queries to the subject or roster and share invariant inputs per request. Keep result order, labels and role isolation. The Hub also calls the person endpoint. |

The controller already caches capabilities and status metadata on the request. Keep those caches. The repository declares relevant class/session indexes in `config/mongoIndexes.js`. First measure actual query counts and examined documents on staging. A new index alone cannot remove repeated requests or make a top-level session field cover a nested target.

## Browser and save workflow

| Chromium exercise | Holiday requests | Person loads | Version checks | Calls to refreshScheduleActiveView |
|---|---:|---:|---:|---:|
| Load All, three people, same range, no holidays | 3 | 3 | 0 | 6 |
| Apply removal to those three loaded people, one explicitly affected | 5 | 4 | 3 | 10 |

These are function and HTTP counts using successful empty calendar responses. Refresh calls can display loading or empty states. They do not all imply a full grid paint.

- **Refresh once.** Viewer 3016–3111 reloads loaded people after removal, reloads explicitly affected people again and requests a version for each touched person. Build a single refresh plan per person. Reuse the returned fingerprint only on successful full loads. Track partial success per person. One successful patch should not conceal an empty response for a different person. Account for transfers away from the old teacher, removed dates, changed report markers and updates outside the viewport.
- **Share the holiday request.** Viewer 1734–1752 only reuses a nonempty set. Cache successful empty results and in-flight requests by effective calendar range and organization. The collector in `sessionEnrollmentCalendarModal.js:3050` must distinguish a network error from a valid empty range. The current load timer starts after holidays at Viewer 9319–9320. Measure from click to usable grid and separately to edit-ready state.
- **Reduce redraws.** Viewer 9049–9135, 9160–9238 and 9285–9441 refreshes before and after each load. Update background tab indicators without rebuilding the active grid. Consolidate final paint and layout. Bound concurrency only after fixing stale responses. Preserve selection, drafts, scroll position, responsive range padding and drag handles.
- **Staged saves.** `masterScheduleDraftSaveOrchestrator.js:310–327` sends three sequential validations of the same body. Controller 4258–4353 already supports `phase=all` and returns warnings. Reuse the class returned by `scheduleStagedCommitService.js:24–45` where scope matches. Preserve error steps, all-class preflight, warning confirmation, final conflict checks, ID remapping and recovery after a partial failure. Keep the final reload until state reconciliation is tested.
- **Edits and transfers.** `schoolDataService.js:564` fetches the class again to return sessions and validates unique IDs. Review repeated reads in `scheduleSessionMutationService.js:98–120,293–364`, `scheduleManageEnrollmentService.js:110–131,216–255`, co-teacher line 376 and takeover line 378. Reuse only the same scoped snapshot, retaining validation. Move, merge, takeover, co-teaching and one-on-one apply actions need fresh state after preview. Keep conflict checks, completed-session restrictions, timesheet locks, enrollment windows, audit fields, rollback and index updates. Avoid parallelizing dependent writes.

### Assets

The full-capability admin fixture referenced 32 script tags totaling 1,754,785 raw bytes, about 337,220 bytes when independently gzip-compressed. It excludes shared outer layout assets. The Master Schedule scripts contributed 1,156,331 raw bytes. These are file sizes, not observed transfer times. Pilot on-demand loading with an independent dialog, preserving initialization order, trigger permissions and first-open error handling. Keep calendar, draft recovery and core editing dependencies available at startup.

The local server returned the root `public/styles/schedule-viewer.css` and `public/styles/session-calendar.css`. Both differ from their package copies. The first is 92,926 versus 103,464 bytes. Differences cover fortnight sizing, off-day styling and enrollment calendar controls. Verify asset precedence in deployment and compare both views visually before consolidating. Do not delete a stylesheet based on the filename alone.

## Dead-code inventory

A lexical scope scan and repository search found 34 private function declarations with no reads in their defining scope and one identifier occurrence in that file. Removing the following 32 declarations in a disposable copy removed 414 lines of declarations, saving 17,677 raw client bytes, about 3,145 gzip bytes. The browser exercise returned the same counts and the same tests failed. Treat these as maintenance candidates. Their removal alone has limited performance impact.

| File | Candidate declarations in that file only |
|---|---|
| `scheduleController.js` | `listReportAssignmentsForScheduleBuild`, `listReportTemplatesForScheduleBuild`, `hasInstructorMatch`, `getScheduleViewerName` |
| `sessionManagementService.js` | `operationUsesStructuralLocks` |
| `masterScheduleCreateClassFromTemplate.js` | `formatScheduleClassPickerMode` |
| `masterScheduleDraftSaveWork.js` | `formatSessionWeekday`, `formatSessionDisplayDate` |
| `masterScheduleEnrollStudents.js` | `openProgramRegistrationStep` |
| `masterScheduleOneOnOneEnrollmentAdjust.js` | `shiftFormsDiffer` |
| `masterScheduleViewer.js` | `bindCollapseToggle`, `appendOneOnOneStudentToCardTitle`, `updateAdminRoleOptions`, `readScheduleOnScreenManageEnabled`, `refreshClassSessionBlocksInViewForRefs`, `bulkSelectRangeEndForProvisionalLoad`, `collectSavedClassSessionsForClassInLoadedRange`, `isSavedSessionBulkContextMenu`, `updateScheduleSelectedSessionControls`, `clearActiveScheduleSessionSelection`, `readScheduleDayWidth`, `buildScheduleLoadedAtChipHtml`, `applyScheduleRange`, `renderSingleDayListView`, `bindScheduleViewbarStickyOffset` |
| `masterScheduleViewerStaging.js` | `readScheduleStageThroughDate`, `syncScheduleStageStartTimeInput`, `formatScheduleClassPickerMode`, `draftEventToStagedSession`, `removeDraftSessionsForClass`, `initScheduleStageModal`, `isScheduleSavedSessionBlock` |

**Hold separately.** Removing `dateExtentsFromEvents` breaks a source assertion in `schedule-session-bulk-select.test.js:120`. Removing `showScheduleStageModal` breaks the modal placement assertion in `school-session-calendar-drag-create.test.js:48`. Replace these checks with behavior tests first. Review source-string dependencies on `applyScheduleRange` and `isSavedSessionBulkContextMenu` before removing them, since failing tests or source slicing can mask a dependency. Keep similarly named live functions in other modules, including Global Comparison and schedule access. Retain API routes, public hooks, the legacy management parameter, and exception classes. A write-only binding can still execute a necessary initializer.

## Verification and rollout

Ran the same 586 tests against the unchanged code and the isolated 32-function cleanup. Both runs had 565 passes and the same 21 failures. Several tests inspect old template locations or source strings. Others concern CSS synchronization, conflict messages, drag and selection behavior, merge controls, make-up visibility and report markers. The make-up URL assertion for example expects a URL without the current session date. Classify each failure before treating the suite as a release gate.

The following zsh command reproduces the test selection from the repository root. Use a disposable workspace with local fixtures.

```sh
node --test packages/school/test/*schedule*.test.js test/schedule-*.test.js \
  test/global-schedule-comparison.test.js test/school-*schedule*.test.js \
  packages/school/test/{school-book-covering,school-session-calendar-*,school-rolling-session-conflicts-staging,session-merge,teacher-program-slot-availability,session-management-service,rolling-enrollment-move,enrollment-move-one-on-one,session-enrollment-partial-mode}.test.js
```

1. Add behavior tests for the two reproduced correctness failures. Establish staging baselines using the [timing runbook](school-master-schedule-load-debug.md). Record request counts, response bytes, database time, median and p95 click-to-visible and click-to-editable times on the same data.
2. Fix target matching and late-response handling independently. Batch management reads and compare every visible session and permission against expected results. Include direct, daily, duplicate and absent book reports, date targets, second targets, failed lookups, archived records and large classes.
3. Reduce duplicate reloads, polling costs and holiday fetches. Verify three-person Load All, fast date switches, a remote change, an active draft, one failed response, a moved session and a removal. Keep remote-change detection enabled.
4. Optimize rolling, identity, activity and leave reads with scoped fixtures. Check admin, locked teacher, co-teacher, student, staff, multiple roles, multiple organizations, holidays, merged sessions, historical hours, leave and report dates on Mongo and JSON.
5. Isolate cleanup, styles and on-demand loading in separate reversible changes. Smoke-test desktop, touch, print, global comparison, the Hub and both schedule views. Exercise enrollment, move, takeover and undo, co-teaching, merge and undo, report assignment, draft recovery, bulk edit, lock rejection, save failure and retry against disposable records.
