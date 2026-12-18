# Master Schedule data-load audit (December 2026)

Companion to [school-master-schedule-load-debug.md](./school-master-schedule-load-debug.md). This document records audit findings, the API × fetch matrix, scoped-read review, index notes, dead/legacy code, and remediation status.

## Executive summary

| Finding | Severity | Status |
|---------|----------|--------|
| On-screen manage triggered a second full person-schedule build (labels, departments, event DTOs) before returning flags | P0 | **Fixed** — `sessionManagementFastPath` in `buildEventsForPersonAndRange` |
| `POST schedule-viewer/refresh-sessions` still calls full `buildPersonScheduleEventsForSessions` with governance | P1 | **Fixed** — `targetSessionRefs` / `targetedSessionRefresh` |
| Org-scoped users may hit `fetchAllData('classes', {})` for delivery discovery | P1 | Documented; verify with timing when `scopeId !== SCP_ORG` |
| Index cache loads full student/teacher index blob once per request | P2 | By design; keys used are person-scoped |
| Unused client `SCHEDULE_SESSION_MANAGEMENT_POLICY_API` | P2 | **Removed** |
| Legacy `includeSessionManagement=1` on `GET person-schedule` | P2 | Documented; Master Schedule client does not use it |

## Phase A — Baseline measurements

### How to reproduce

1. Set integration variable `SCHEDULE_PERSON_BUILD_TIMING=1` and restart Node (see debug runbook).
2. Private browser window → Master Schedule → one teacher, one week → **Load**.
3. Enable **on-screen manage** (capabilities required).
4. Copy server lines `[schedule-person-build]` (twice) and `[schedule-person-session-management-api]`, plus Network TTFB for `person-schedule` and `person-schedule-session-management`.

### What to compare

| Request | Expected log flags |
|---------|-------------------|
| `GET person-schedule?enrichment=minimal` | `skipEnrichment: true`, `includeSessionManagement: false` |
| `GET person-schedule-session-management` | `sessionManagementOnly: true`, `sessionManagementFastPath: true`, `includeSessionManagement: true` |

**Before P0 (historical):** Second build duplicated `classSessionScan` work including `buildSchedulePersonNameById`, `fetchAllData('departments')`, and full calendar event assembly; `totalMs` was often similar to the first load.

**After P0:** Second build should show `sessionManagementFastPath: true` and typically lower `totalMs` than minimal load on the same fixture (same `classIdsToScan`, fewer segment costs before `classSessionScan`; inside scan, minimal stubs only). Sum(load + manage) should drop versus pre-fix.

### Fixture sample (automated)

`packages/school/test/schedule-session-management-fast-path.integration.test.js` with `SCHEDULE_PERSON_BUILD_TIMING=1`, one class, one week, json backend:

| Build | `totalMs` | `classIdsToScan` | `eventCount` | Flags |
|-------|-----------|------------------|--------------|-------|
| `skipEnrichment` minimal load | 21.24 | 1 | 1 | `includeSessionManagement: false` |
| `sessionManagementOnly` (post-P0) | 30.32 | 1 | 1 | `sessionManagementFastPath: true` |

`classSessionScan` segment: **16.58 ms** (minimal) vs **29.98 ms** (manage — includes `buildSessionManagementFlagsForClassSessions` mock). Pre-P0, the manage build also paid for departments + `buildSchedulePersonNameById` + full event DTO assembly on top of a similar scan.

### Measurement template (production / staging)

**Deploy checklist:** Ship commits with `sessionManagementFastPath` and `targetedSessionRefresh`, set `SCHEDULE_PERSON_BUILD_TIMING=1` on staging (or short window in prod), restart Node, run one teacher + one week load + on-screen manage, then set timing back to `0`.

Fill on your environment (json vs mongo):

| Step | `totalMs` | `classIdsToScan` | `eventCount` / `flagCount` | Notes |
|------|-----------|------------------|----------------------------|--------|
| Load `person-schedule` | _pending deploy_ | | | Expect `includeSessionManagement: false` |
| On-screen manage (post-P0) | _pending deploy_ | | | Expect `sessionManagementFastPath: true` |
| POST refresh-sessions (1 ref) | _pending deploy_ | 1 typical | | Expect `targetedSessionRefresh: true` |
| Chip “Loaded in …” | _pending deploy_ | — | | Client-only |

## Phase B — API × fetch matrix

| Trigger | Client function | Route | `buildEventsForPersonAndRange` flags | Major data reads |
|---------|-----------------|-------|--------------------------------------|------------------|
| Load schedule | `loadSchedulePerson` → `fetchPersonSchedule` | `GET /api/person-schedule` | `skipEnrichment: true` (minimal), `includeSessionManagement: false` | Index cache, scoped students/teachers, candidate class hydration, scoped assignments + templates (minimal path skips case enrichment) |
| On-screen manage ON | `fetchSessionManagementFlagsForPerson` | `GET /api/person-schedule-session-management` | `sessionManagementOnly: true`, `includeSessionManagement: true`, fast path | Same discovery/hydration as load; **no** departments/label students; per-class session scan + `buildSessionManagementFlagsForClassSessions` with `sessionIds: inRangeSessionIds` |
| Manage already on at load | `loadSchedulePerson` chains SM fetch | Both APIs above | As rows above | Two builds unless flags cached in `sessionManagementLoadedByPersonId` |
| Tab switch + manage on | Person tab handler ~9130 | SM API if not cached | Same as manage ON | Per-person cache |
| Partial UI refresh | `fetchScheduleViewerSessionRefresh` | `POST /api/schedule-viewer/refresh-sessions` | `targetSessionRefs` on build, `includeSessionManagement: true` | Hydrates ref `classId`s only; skips reports/leave/activities; fingerprint omitted (client keeps prior or polls version) |
| Staging / enroll | `masterScheduleViewerStaging.js`, enroll modules | enroll/commit APIs | Not `buildEventsForPersonAndRange` | Separate slice |
| Person picker | Picker modal | `GET /api/school-person-picker` | N/A | **Org-wide** identity list |
| Staleness poll | Background | `GET /api/person-schedule-version` | `includeSessionManagement: false` | Lightweight fingerprint build |
| Holidays | `loadSchedulePerson` | `GET /api/holiday-dates` | N/A | Serialized before person-schedule |

## Phase C — Scoped vs unscoped reads

Evidence from code review (confirm with `[schedule-person-build]` segments on your fixture):

| Read | Scoped? | Location / notes |
|------|---------|------------------|
| `teachers` / `students` for person | Yes | `personId__eq` at start of `buildEventsForPersonAndRange` |
| Candidate classes | Per person index + enrollment periods + delivery discovery | `candidateDiscovery` / `classHydration` segments |
| `fetchAllData('classes', {})` | **Org-wide** when `shouldUseOrgScopeDeliveryClassDiscovery` | `scopeId !== 'SCP_ORG'` — see `scheduleController.js` |
| Report assignments | `classId__in` candidate set | Skipped entirely on `sessionManagementFastPath` |
| Session activity for flags | Per class; **chunked by session id** when `inRangeSessionIds` passed | `sessionManagementService.prefetchClassSessionActivityData` lines 312–334; master schedule passes `sessionIds` from in-range sessions |
| Unscoped fallback in prefetch | Only if `sessionIds` omitted | Up to 10k rows per entity per class (lines 336–340) — **not** used on master schedule SM path when in-range sessions exist |
| `scheduleIndexCache` | One blob per HTTP request | Only person’s index keys consumed |
| Departments | Org list via `fetchAllData('departments')` | **Skipped** on session management fast path |

## Phase D — Indexes (candidates only where profiling justifies)

Do **not** add indexes until Phase A segments or Mongo `explain` implicate a query.

| Area | Query pattern | Candidate (mongo production) |
|------|---------------|------------------------------|
| Students / teachers | `personId__eq` | Compound `{ orgId, personId }` if list scans dominate `indexesAndScopedIdentity` |
| Enrollment periods | By `studentId` / `classId` during scan | `{ classId, studentId }` or service-specific keys |
| Session activity | `classId__eq` + session filters | `{ orgId, classId }` on cases/instances/assignments |
| School schedule indexes | Teacher/student class maps | Rebuild on class save; stale index → extra discovery work |

For `DATA_BACKEND=json`, watch disk I/O on `data/school` (documented in debug runbook).

### Org-scoped delivery discovery (P1 profile)

When `accessContext.scopeId` (or user `accessScope`) is **not** `SCP_ORG`, `shouldUseOrgScopeDeliveryClassDiscovery` is true. If the person’s index seed set is empty, the build may call `fetchAllData('classes', {}, …)` ([`scheduleController.js`](../MVC/controllers/school/scheduleController.js) ~2367–2377 and `seedScheduleCandidatesWhenIndexEmpty` ~1097–1102).

**How to compare:**

1. Timing on (`SCHEDULE_PERSON_BUILD_TIMING=1`).
2. Same teacher + week, two accounts: org-wide scope vs assignment-scoped (`scopeId !== SCP_ORG`).
3. Compare `[schedule-person-build]` → `candidateDiscovery` ms and `classesFetchedCount`.

**Mitigation (only if hot):** Ensure `listInstructorClassesForSchedulePerson` returns rows before org scan; avoid full-table `classes` fetch when teacher rows exist. **Targeted refresh** (`targetSessionRefs`) bypasses this path entirely for partial UI updates.

## Phase E — Dead / legacy code (confirmed)

| Item | Location | Disposition |
|------|----------|-------------|
| `SCHEDULE_SESSION_MANAGEMENT_POLICY_API` | Was `masterScheduleViewer.js` | **Removed** — no references in repo |
| `includeSessionManagement=1` on `GET person-schedule` | `getPersonSchedule` | **Legacy** — gated on edit capabilities; client test forbids on master load |
| `sessionManagementOnly` after full event loop | Was misleading | **Mitigated** — fast path returns after minimal scan |
| Debug checklist “includeSessionManagement=1” for edit | `school-master-schedule-load-debug.md` | **Updated** to two-step manage flow |
| `postScheduleViewerRefreshSessions` full rebuild | `scheduleController.js` | **Fixed** — uses `targetSessionRefs` |

Grep regressions: `school-schedule-fetch-performance.test.js`, `schedule-person-scoped-fetch.test.js`, `schedule-session-management-fast-path.test.js`, `school-schedule-access.test.js`.

## Remediation backlog

| Priority | Work | Files | Status |
|----------|------|-------|--------|
| P0 | Session management fast path | `scheduleController.js` | **Done** |
| P1 | Narrow refresh-sessions to requested `sessionRefs` without full person rebuild | `scheduleController.js`, tests | **Done** |
| P2 | Deprecate/document `includeSessionManagement` on person-schedule for external callers | `scheduleController.js`, docs | **Done** (JSDoc; no other repo callers besides tests) |
| P2 | Remove unused policy API constant | `masterScheduleViewer.js` | **Done** |
| P3 | Data-driven Mongo indexes | ops / repository layer | Awaiting profiles |

## Related tests

```bash
node --test packages/school/test/schedule-session-management-fast-path.test.js
node --test packages/school/test/schedule-viewer-refresh-targeted.test.js
node --test packages/school/test/school-schedule-fetch-performance.test.js
node --test packages/school/test/schedule-person-scoped-fetch.test.js
```