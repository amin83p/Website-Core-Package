# Manage Session performance audit

Reference for how **Manage Session** loads data on first paint and where optimizations apply.

## Entry points

- Route: `GET /school/classes/:classId/sessions/:sessionId`
- Controller: `packages/school/MVC/controllers/school/classController.js` (`manageSession`)
- View: `packages/school/MVC/views/school/class/sessionManager.ejs`

## Targeted loads (query-scoped)

| Data | Mechanism |
|------|-----------|
| Class sessions | Embedded on class via `getDataById('classes')` |
| Report instances | `classId__eq` + `sessionId__eq` via `loadReportListSourceData` |
| Report assignments (class) | `classId__eq` |
| Student cases | `classId__eq` + `sessionId__eq` |
| Conduct lock | Reuses prefetched report bundle when available |

## Wide loads (filter in app)

| Data | Mitigation |
|------|------------|
| All students / persons (roster) | `loadSessionRosterIdentityData` scopes when possible |
| Subjects | Curriculum subject ids only in `manageSession` |
| Report templates / teachers | Id batch in scoped `loadReportListSourceData` |
| Teaching outline | Lazy on curriculum tab |

## Dev timing

`logManageSessionStep` logs step timings and row counts when `NODE_ENV=development` or integration variable `MANAGE_SESSION_PERF` is `1` / `true` (App Defaults → Integration Variables).

## Client deferral and lazy tabs

When `deferSessionReportsPanelLoad` (and related flags) are set from `manageSession`, the view ships lightweight nav hints (`sessionReportNavSummary`, book/case summaries, gradebook activity count) so sidebar badges match reality without painting full panels.

- **`runLazyPanelLoad`** — shared global `showLoading` overlay plus in-panel placeholder while a tab’s data loads (reports, gradebook, cases, book coverage, conduct prefill, curriculum).
- **Reports first open** — `sessionReportPanelBootstrap` from the server report bundle; `hydrateSessionReportsFromBootstrap()` fills the table without a `report-instances` XHR unless bootstrap is missing.
- **Assign before opening Reports** — modal `onSuccess` sets `sessionReportsPanelHydrated` and renders rows; bootstrap hydrate skips when state is already populated (avoids stale overwrite).
- **Reports refresh** — `GET .../report-instances` with `includeSkillCoverage` default **off**; skill gate loads via **Check gradebook skills** or refresh with `includeSkillCoverage=1`.

## Conduct report lock

- **Load (`manageSession`)** — Builds `submittedConductLockPersonIds` via `buildEffectiveConductLockPersonIdSet` (prefetched report bundle when available). May call `reconcileStaleConductLockFieldsOnSession` on GET to clear roster lock fields that no longer match a submitted report (writes only when stale fields are found).
- **Save session** — Roster merge uses `session: originalSession` for the same lock set; locked conduct fields are preserved server-side.
- **Save conduct** — `POST .../conduct` uses `assertCanEditRosterConduct` with the effective lock set.
- **Client** — Initial lock IDs come from the page render. `GET .../report-instances` and assign-report responses include `submittedConductLockPersonIds` / `hasReportLinkedConductLocked`; the client updates `#sessionReportConductLockBanner` and re-renders conduct rows without a full reload.

## Gradebook activity save (tiered)

- **New activity** (modal **Add activity**, not edit) calls `POST .../gradebooks/save` immediately via `persistSessionGradebooks()` in `sessionManager.ejs`.
- **Make-up pick** persists through `POST .../gradebooks/makeup-from` (already on server; no extra gradebook dirty flag).
- **Scores, comments, edit activity, delete, period-log roster tweaks** set `gradebookDirty` via `scheduleGradebookPersist()` / `markSessionGradebookPendingSave()` — no debounced API (avoids action-state churn).
- Deferred gradebook edits persist on **Save session** (full payload) or `flushPendingGradebookEdits()` before `refreshSessionReportInstances` (opening or refreshing **Session reports**).
- Section autosave still omits gradebooks (`isSessionAutosaveDirty()`).

## Class conduct section auto-save

- Optional and report class conduct ratings call `POST .../conduct` via `persistSessionConduct()` (debounced inline edits, modal **Save**, or **Save and close**).
- Merged optional + report roster rows are sent together; report `ready` is set when the report conduct step is complete.

## Book coverage and student cases

- Book coverage entries and student case modals already persist through their dedicated APIs (`book-covering-reports/entries`, case save URLs); no **Save session** dependency.

## Tests

`packages/school/test/manage-session-performance.test.js`, `manage-session-roster-identity.test.js`, `session-conduct-report-lock.test.js`, and `manage-session-conduct-lock-wiring.test.js` guard bundle loader, prefetch patterns, lazy-tab helpers, conduct-lock wiring, and gradebook persist hooks.

```bash
node --test packages/school/test/manage-session-performance.test.js packages/school/test/manage-session-roster-identity.test.js packages/school/test/session-conduct-report-lock.test.js packages/school/test/manage-session-conduct-lock-wiring.test.js
```

### Manual QA matrix (smoke)

| # | Scenario | Expect |
|---|----------|--------|
| 1 | Load page (attendance) | Badges OK; no `report-instances` on load |
| 2 | Open each lazy tab once | Loader + content |
| 3 | Reports first open | Bootstrap table; no long wait |
| 4 | Reports refresh | API updates table; skill scan only with coverage flag |
| 5 | Check gradebook skills | Coverage alert + fill gating |
| 6 | Assign report before Reports tab | New instance after tab open |
| 7 | Assign after tab open | Table + conduct sync |
| 8–12 | Book, cases, conduct, save, `MANAGE_SESSION_PERF` | Unchanged from pre-perf behavior |
| 13 | Submit a linked report (same tab session) | Refresh reports → conduct lock banner/rows update without Ctrl+F5 |
| 14 | Reopen submitted report (if permitted) | After refresh, lock clears for affected students when server allows |
| 15 | Save session with report-locked conduct | Server preserves locked ratings; no `session is not defined` error |
| 16 | Open manage session with stale draft lock fields | Stale lock fields cleared on load when report is not submitted |
| 17 | Add gradebook activity via modal | Reload page → activity still listed without clicking **Save session** |
| 18 | Add make-up gradebook activity | Same persistence as row 17; failed gradebook save shows error and **Save session** can retry |