# Master schedule load — debugging slow loads

Use this runbook when the Master Schedule viewer feels slow (e.g. one week for one teacher takes tens of seconds or minutes). It separates **server build time**, **API round trips**, and **browser render time**.

## Person-scoped vs org-wide reads

Each `GET /api/person-schedule` builds **one** person’s events. The browser still requests **one person at a time** (unless the workspace loads several people you added).

| Data | Scoped to selected person at DB? |
|------|-----------------------------------|
| Students / teachers rows | Yes — `personId__eq` |
| Enrollment periods | Yes — per linked `studentId` |
| Class rows / sessions | Per **candidate class IDs** for that person (not whole org table) |
| Student / teacher **index** | **One request cache per HTTP request**; only that person’s index **keys** are used (full blob may still load once from JSON/Mongo) |
| Report assignments | Yes — `classId__in` candidate set + date filter; not full org list |
| Report template titles | Lazy — only templates referenced by those assignments |
| Activities | Yes — repository scope includes **subject** `personId` (assignee), not full org scan |
| Leave snapshots | Yes — `personId` |
| Session student cases | Yes — per `classId` batch |
| Person picker (`/api/school-person-picker`) | **No** — loads all identities (admin search only) |

When timing is on, `[schedule-person-build]` also includes `assignmentCount`, `templateCount`, `activityCount`, `classesFetchedCount`, `teacherIndexKeys`, and `studentIndexKeys`.

## 1. Enable server segment timing

1. **System Settings → Application defaults → Integration Variables**
2. Add or set:
   - **Key:** `SCHEDULE_PERSON_BUILD_TIMING`
   - **Value:** `1` (or `true`)
3. Save application settings and **restart the Node process** (settings cache is loaded at runtime; restart avoids ambiguity on local dev).
4. Optional env fallback: `SCHEDULE_PERSON_BUILD_TIMING=1` in the shell before `npm start` — integration variable wins when set in settings.

With timing on, each person-schedule build logs to the **server console**:

| Log prefix | When |
|------------|------|
| `[schedule-person-build]` | End of `buildEventsForPersonAndRange` |
| `[schedule-person-schedule-api]` | End of `GET /school/schedules/api/person-schedule` |

### Read `[schedule-person-build]`

Important fields:

| Field | Meaning |
|-------|---------|
| `totalMs` | Full server build for that person + date range |
| `dataBackend` | `json` or `mongo` |
| `candidateClassCount` / `classIdsToScan` | How many classes were considered / scanned |
| `eventCount` | Events returned for the range |
| `skipEnrichment` | `true` when client sent `enrichment=minimal` |
| `includeSessionManagement` | `true` when edit governance ran (expensive) |
| `sessionManagementOnly` / `sessionManagementFastPath` | Second-step manage API; fast path skips departments and label enrichment |
| `targetedSessionRefresh` | `targetSessionRefs` partial refresh (schedule-viewer/refresh-sessions) |
| `segments[]` | Cumulative ms at each phase (see below) |

**Segment names** (cumulative from start of build):

1. `indexesAndScopedIdentity` — index cache + person students/teachers (no full assignment/template prefetch)
2. `candidateDiscovery` — class IDs from index slices; delivery discovery hydrates **seed classes only** (no `fetchAllData('classes', {})` org scan)
3. `classHydration` — candidate class documents + merge-link expansion
4. `reportAssignmentsScoped` — assignments for candidate `classId__in` only
5. `classSessionScan` — per-class sessions + optional session-management flags
6. `preCaseEnrichment` / `caseEnrichment` / `overlapMarking` — only when **not** minimal enrichment

**Typical bottlenecks:**

| Symptom | Likely phase | What to check |
|---------|----------------|---------------|
| `indexesAndScopedIdentity` dominates | Large org | Assignment/template list size; `DATA_BACKEND`; disk vs Mongo |
| `candidateDiscovery` very high | Scoped (non–org-wide) user | `fetchAllData('classes')` delivery discovery |
| `classSessionScan` dominates | Many classes / huge session arrays | `classIdsToScan`; class docs with thousands of embedded sessions |
| `includeSessionManagement: true` | Editor/admin capabilities | Confirm request URL has `includeSessionManagement=1` only when needed |
| `caseEnrichment` high | Full enrichment | Client should send `enrichment=minimal` on first load |

## 2. Browser: network waterfall

1. Open **DevTools → Network**, preserve log.
2. Load Master Schedule: pick person, week range, **Load**.
3. Record timings for:

| Request | Role |
|---------|------|
| `GET .../api/holiday-dates?...` | Runs before person-schedule (serialized in `loadSchedulePerson`) |
| `GET .../api/person-schedule?...` | Main payload |
| `GET .../api/person-schedule-version?...` | Background poll (~60s); ignore during first load |

Check **person-schedule** query string:

- `enrichment=minimal` — expected on normal load (faster).
- `includeSessionManagement=1` — legacy full reload only; Master Schedule now loads edit rules via `GET .../api/person-schedule-session-management` after the schedule is on screen (scoped to the visible date range).

Compare **Waiting (TTFB)** on `person-schedule` to server `durationMs` in `[schedule-person-schedule-api]`. They should be close; if TTFB ≈ totalMs, slowness is **server-side build**.

## 3. Browser: client “Loaded in …” chip

The viewer shows **Loaded in X s** on the active person chip (stopwatch). That measures **from start of `loadSchedulePerson` through calendar render** (includes holidays fetch + person-schedule + DOM paint).

| Observation | Interpretation |
|-------------|----------------|
| Server `totalMs` ~10s, chip ~120s | **Client render** or main-thread work (large event count, week grid mode) |
| Server `totalMs` ~120s, chip ~125s | **Server build** is the problem |
| Chip ≫ person-schedule TTFB | Extra time in holidays, JSON parse, or render |

In DevTools **Console**, you can inspect last load duration:

```js
// If schedule state is exposed on window for debugging, or set a breakpoint after load in masterScheduleViewer.js
// scheduleState.loadDurationMsByPersonId[<personId>]
```

## 4. Reproduce one clean load

1. Set integration variable timing **on**, restart app.
2. Open Master Schedule in a **private/incognito** window (avoids stale workspace polling noise).
3. One teacher person, **one week** dates, click Load.
4. Copy server log line `[schedule-person-build]` + Network timing for `person-schedule`.
5. Note `classIdsToScan` and `eventCount`.

## 5. Local dev checklist (2+ minute loads)

- [ ] `DATA_BACKEND` — mongo vs json; compare `dataBackend` in logs.
- [ ] Teacher has **many** candidate classes (index + delivery discovery).
- [ ] User has **assignment scope** (`scopeId !== SCP_ORG`) → full class table scans more likely.
- [ ] **On-screen manage** → second request `person-schedule-session-management` (not `includeSessionManagement=1` on initial load).
- [ ] **Legacy** `includeSessionManagement=1` on `person-schedule` still forces full build + governance on one request (avoid on Master Schedule).
- [ ] **Not** minimal enrichment → missing `enrichment=minimal` on request.
- [ ] **Huge** `person-schedule` response (MB JSON) → slow parse + render.
- [ ] Antivirus / OneDrive scanning `data/school` JSON (Windows local json backend).

## 6. Turn timing off

Set `SCHEDULE_PERSON_BUILD_TIMING` to `0` or remove the integration row and restart.

## Audit report

December 2026 audit (API matrix, scoped reads, remediation): [school-master-schedule-audit-2026-12.md](./school-master-schedule-audit-2026-12.md).

## Related code

- Build: `packages/school/MVC/controllers/school/scheduleController.js` (`buildEventsForPersonAndRange`, `createPersonScheduleBuildTimer`)
- Timing flag: `packages/school/MVC/services/school/scheduleBuildTimingService.js`
- Client load: `packages/school/public/scripts/masterScheduleViewer.js` (`loadSchedulePerson`, `completeScheduleLoadTiming`)
- Registry: `config/integrationVariableRegistry.js` (key `SCHEDULE_PERSON_BUILD_TIMING`)