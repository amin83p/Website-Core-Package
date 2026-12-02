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

## Tests

`packages/school/test/manage-session-performance.test.js` and `manage-session-roster-identity.test.js` guard bundle loader, prefetch patterns, lazy-tab helpers, and bootstrap/assign ordering.

```bash
node --test packages/school/test/manage-session-performance.test.js packages/school/test/manage-session-roster-identity.test.js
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