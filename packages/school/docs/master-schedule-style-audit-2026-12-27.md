# Master Schedule design audit and rollout plan

27 December 2026 · Repository revision `2ce901da` · Proposal for review

**Updated plan for review.** Admins open a two-week schedule with a one-week option and selectable name chips. Regular users only see their own features. Class and work sessions share colors defined in Session Status.

The [first design preview](./master-schedule-design-preview.html) and its screenshots predate this revision. They illustrate spacing, typography and dialog styling. The single-week admin grid, sample colors by class type and People dropdown will change. The role switch belongs only to the standalone demo. No application changes are included in this plan.

## Recommendation

**Keep one calendar design across the app.** Improve the existing shared styles in place. A session, selected date, time axis, menu or dialog should look and behave the same wherever it appears. Roles determine available actions and information. Only the space occupied by page controls, such as the admin rail, needs page-specific layout.

The first change users should notice is a clearer schedule. Put the date and the selected person above the grid, reduce the weight of surrounding controls, and give sessions a predictable reading order. The first engineering priority is to fix ambiguous picker ownership and late style discovery. Then make optional admin tools cheaper to open and maintain.

### What the audit found

| Priority | Evidence | Consequence and decision |
| --- | --- | --- |
| 1 | The fully enabled admin sample contains 33 Bootstrap modals, 8 custom dialogs and 4 static menus. Its modal headers use 10 distinct class combinations. | Standardize the header, body, footer, actions and focus behavior once. Apply them to every family in the inventory below. |
| 1 | Enabling impersonation on that sample renders 15 duplicate IDs from the generic picker. Ten modal roots lack an explicit name in the rendered markup. | Give the picker a single owner. Link each dialog to its visible heading. Add tests covering permission combinations. |
| 1 | Two or three raw stylesheet links occur inside the rendered body. The viewer applies its role and width classes late in JavaScript. | Discover shared CSS in the head and render the layout classes server-side. Verify width on first paint and after initialization. |
| 2 | The full admin page references 36 local scripts totaling 332,048 estimated gzip bytes. Its three schedule styles total 29,783 estimated gzip bytes. | Keep common calendar CSS available immediately. Defer expensive optional workflows, starting with the largest scripts, and measure first use. |
| 2 | Both roles wrap filters and the calendar in separate Bootstrap cards. Action buttons, tab colors, card shadows, status treatments and popup styles have several owners. | Give the grid visual priority, use a flat toolbar, reserve shadow for overlays, and preserve meaningful state colors. |

## Evidence and boundaries

I traced the routes, controller, layout, partials, stylesheets, client renderers, UI helpers and relevant tests. I rendered both EJS branches with synthetic locals and parsed the resulting markup in Chrome without running application scripts. The counts below exclude global layout controls unless stated. They describe what the templates emit before data loads. They do not measure a signed-in production session, actual transfer size, rendering time or unused CSS.

### Entry points and shared consumers

- [Routes](../MVC/routes/scheduleRoutes.js) and [controller](../MVC/controllers/school/scheduleController.js#L3338) serve the viewer at `/school/schedules/` and `/school/schedules/viewer`. `canSelectAnyPerson` selects [self](../MVC/views/school/schedule/personScheduleSelf.ejs) or [admin](../MVC/views/school/schedule/personScheduleAdmin.ejs). Creation, comparison, deletion, reports and enrollment have independent permissions. Keep those checks and the existing handoffs to the separate personal and global pages.
- [Calendar shell](../MVC/views/school/schedule/partials/personScheduleCalendarShell.ejs) owns person tabs, sticky controls, legend, admin rail and `visualDisplayArea`. [Viewer](../public/scripts/masterScheduleViewer.js) builds the toolbar, blocks and interactive states. [Calendar core](../public/scripts/sessionCalendarCore.js) calculates lanes, bounds, sizing and positions. Preserve DOM IDs, data attributes, sticky offsets, overlap calculations, drag hit areas, saved preferences and print references.
- [Attendance](../MVC/views/school/attendance/attendanceViewer.ejs#L275), [Grades](../MVC/views/school/grades/gradesMatrix.ejs#L123) and [Conduct](../MVC/views/school/report/conductMatrix.ejs#L96) also load `schedule-viewer.css`. [Rolling Enrollment](../MVC/views/school/class/rollingEnrollment.ejs#L3043) shares `session-calendar.css` and the calendar engine. Check each screen during every shared change, including the embedded enrollment page. Reuse the same styles for equivalent controls without forcing the viewer's page width or rail onto other screens.

### Stylesheet and tag inventory

[Application layout](../../../MVC/views/layouts/layout.ejs) loads Bootstrap 5.3.3, Bootstrap Icons 1.11.3, [main.css](../../../public/styles/main.css), optional `pageCss` entries and [modal.css](../../../public/styles/modal.css). Current viewer links follow in the body at self lines 19–20 and admin lines 24–26. The schedule links bypass the layout's `staticAssetUrl` helper. Mirrored copies in `public/styles` and `packages/school/public/styles` matched byte for byte. Each URL appears once per applicable render.

| Asset | Raw bytes | Estimated gzip bytes | Main responsibilities |
| --- | ---: | ---: | --- |
| [schedule-viewer.css](../public/styles/schedule-viewer.css) | 106,936 | 15,611 | Viewer widths, filters, tabs, sticky toolbar, session blocks, menus, admin rail and some staging rules |
| [session-calendar.css](../public/styles/session-calendar.css) | 84,651 | 11,745 | Shared calendar and enrollment grids, timelines, lanes, hover states, overlays and modal sizing |
| [schedule-viewer-admin.css](../public/styles/schedule-viewer-admin.css) | 11,941 | 2,427 | Draft save, staged calendar, capacity conflicts and claim numbers |
| main.css | 112,698 | 21,240 | Global layout, controls, dialog surfaces and zoom compensation |
| modal.css | 4,236 | 650 | Shared Bootstrap header, button and footer overrides |

Chrome parsed 609, 483 and 65 style rules respectively in the three schedule files. Across those files, source inspection found 84 `!important` declarations, 92 `box-shadow` declarations and 27 gradient functions. These counts measure authoring complexity. They do not establish how many effects paint simultaneously. Keep grid lines and data-dependent highlights. Remove redundant decoration only after comparing the states that use it.

| Sample | Body bytes | Buttons | Style blocks / styled elements | Modals / custom dialogs / menus | Local script tags | JS bytes / estimated gzip |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Self | 18,094 | 34 | 1 / 0 | 4 / 0 / 2 | 6 | 746,025 / 135,188 |
| Limited admin | 174,473 | 226 | 2 / 20 | 24 / 4 / 3 | 32 | 1,490,638 / 287,481 |
| Full admin | 230,735 | 313 | 3 / 23 | 33 / 8 / 4 | 36 | 1,756,573 / 332,048 |

Self uses one locked teacher. Limited admin adds person selection. Full admin also enables drag creation, loading all schedules, global comparison, deletion, rolling enrollment, report assignment and class creation from a template. A fourth full-layout render adds impersonation. Asset sizes use local file bytes and Node gzip per file. Totals exclude vendor assets, global scripts and scripts fetched on demand. Body size varies with configuration.

### What creates the visual inconsistencies

- `personScheduleSelf.ejs` and `personScheduleAdmin.ejs` use `card`, `shadow-sm`, `bg-white`, padding utilities and several button styles. The shell adds another card. Bootstrap utilities and [modal overrides](../../../public/styles/modal.css#L47) compete with local classes. Change the markup and shared rules together. Adding a final set of global overrides would be fragile.
- The fully enabled sample includes 12,604 bytes of embedded CSS. The attendance appearance partial supplies 865 bytes with empty sample marks. Program picker and teacher availability add 5,396 and 6,343 bytes. Move static styles into reusable external assets. Keep validated organization colors, attendance meanings, chip preferences and calculated geometry dynamic. Replace static inline widths, radii and type sizes with component classes.
- [Viewer startup](../public/scripts/masterScheduleViewer.js#L10882) sets `schedule-master-schedule-page` and the role class. CSS uses 95% width and switches to 90% at 992px, with 97% for narrow self views. Preserve the temporary self width and admin lock without changing stored display settings.
- The [session menu](../public/scripts/masterScheduleViewer.js#L3827) moves to the body. Session and draft menus use a layer of 2200, enrollment uses 2100 and the person color dialog uses 1090. The editor calculates another backdrop layer. [SchoolModalStack](../../../public/scripts/schoolModalStack.js) also raises dialogs above open modals and loading UI. A selector under the calendar container cannot reach every overlay. Put common variables on the document root and shared classes directly on overlay elements. Load those same rules inside the enrollment iframe.

## Proposed design

| Element | Shared rule |
| --- | --- |
| Hierarchy | Use the existing app typeface. Set the page heading at 26–32px, dialog titles at 18px, controls at 14px and dense metadata at 12–13px. Use tabular time figures. |
| Surfaces | White panels on `#F5F8FA`, ink `#182C3D`, secondary text `#52677B`, lines `#DEE6EB` and active teal `#006A61`. Map these values to existing theme variables. Keep a distinct focus outline. |
| Spacing | Use 4, 8, 12, 16 and 24px increments. Use 6px event corners, 8px controls, 12px menus and 16px dialogs. Keep calendar cells flat. |
| Calendar | Lead with session name and time, then room or instructor. Use the configured status background, text and border. Show the status in words or with a labeled icon. Keep full details available for short slots. |
| Toolbar | Keep Previous, Today, Next, the date range and shortcuts together. Give admins a visible **2 weeks / 1 week** control beside the dates. Keep calendar, vertical timeline, horizontal timeline, density, zoom and print controls independent of the time span. |
| User | Show the signed-in person's name, own schedule and permitted personal actions. Preserve their existing date preferences. Omit the admin view, person directory and management controls. |
| Admin | Place a searchable row of name chips above the shared calendar. Keep role filters and existing load actions nearby. Show management mode, draft count, review and save while editing. Preserve direct access to authorized rail actions. |
| Small screens | Let controls wrap in reading order and use 44px touch targets. Offer the compact agenda shown in the preview for reading. Retain the grid for editing and comparison with horizontal scrolling contained inside the schedule. |
| Motion | Keep dates, lanes and sessions stable while scrolling and dragging. Limit motion to short focus, menu and dialog transitions. Honor reduced motion and retain visible static priority markers. |

### Admin date range

The [viewer](../public/scripts/masterScheduleViewer.js#L246) currently infers a fortnight from the selected dates and timeline mode. Make the selected span explicit. Reuse [calendar week calculations](../public/scripts/sessionCalendarCore.js#L638) for Monday boundaries and fortnight blocks.

1. **Open in 2 weeks** on a normal admin visit. Show Monday of the current week through Sunday of the following week in the organization's time zone. A link to a specific date anchors the first week there. Keep intentional custom date ranges and saved shortcuts available.
2. **Switch to 1 week** to focus on the week containing the selected date. With no selection, use the first visible week. Switching back starts a fortnight at that week's Monday. Preserve the active person, role filter, open chips, timeline orientation, zoom, unsaved edits and valid selections.
3. **Navigate by the active span.** Previous and Next move 14 or 7 calendar days. Today returns to the current week and retains the span. Keep the date fields, query bounds, grid, summaries and print range synchronized. Show Custom for an explicitly chosen range outside the presets.
4. **Keep both weeks available on smaller screens.** Mark the week boundary in the full grid. Stack two labeled weeks or group the agenda by week when space is tight. Keep the selected span through resizing and person changes. Load just the requested range and reuse existing data when narrowing it.

### Class and work session colors

The [Session Status form](../MVC/views/school/sessionStatus/sessionStatusForm.ejs#L254) defines background, text and border colors. The [status service](../MVC/services/school/sessionStatusPolicyService.js#L400) already exposes `colorBg`, `colorText` and `colorBorder`. [Class cards](../public/scripts/scheduleCompletionDisplay.js#L147) use this metadata. [Work cards](../public/scripts/scheduleCompletionDisplay.js#L114) use fixed colors and the [work status menu](../public/scripts/masterScheduleViewer.js#L3525) skips the configured styling.

Use one shared lookup by active organization and normalized status code. Apply all three configured values to session cards, status chips, menu choices, details, tooltips, legends and print in both roles. Keep class type as descriptive text. Preserve visible makeup, conflict, draft, selection and completion signals with labels, icons or outlines that leave the status colors intact.

| Record | Color lookup |
| --- | --- |
| Class session | Use its actual Session Status code, including custom codes. Retain colors for historical records with inactive definitions while respecting which statuses can be selected. |
| Work session evaluated by completion | Resolve `completed` or `pending_completion` from the [work event](../MVC/services/school/activityService.js#L1171). |
| Work session evaluated by attendance | Resolve `attended`, `absent`, `excused` or `pending_attendance` for the displayed assignee. |

The [default catalog](../MVC/models/school/sessionStatusModel.js#L11) lacks several work codes. Use an exact match first. For unmatched codes, provide a **Work session colors** mapping in Session Status where the organization can select an existing status as the color source. Show a neutral treatment with the actual work label until a mapping exists. Keep the mapping visual only. Preserve attendance, completion, pay, permissions and allowed transitions.

Reuse the status metadata already supplied with the schedule. Refresh the affected cards and open details after a status update. Invalidate cached colors after settings changes or organization switches. Avoid one request per card.

### People chips and access

- **Find a person.** Show named chips for authorized people with **All, Teachers, Users, Staff and Students** filters and search. The [existing picker](../MVC/controllers/school/scheduleController.js#L800) groups school identities by person. Treat Users as an account filter for people linked to eligible user accounts in the active organization. Keep account membership separate from school roles. Include eligible account holders even if they lack a teaching, staff or student role. Only return people the viewer can access.
- **Switch quickly.** Keep open people visible above the grid. Selecting a name opens or activates its schedule in one action. Deduplicate by person ID across roles. Show the full display name and a short role label, with a secondary identifier for identical names. Search and page additional results on demand. Keep the selected chip visible when the row scrolls.
- **Make the selection obvious.** Use a light outlined pill for inactive names and a filled deep teal pill with white bold text and a checkmark for the active person. Preserve [saved chip colors](../MVC/services/school/scheduleViewerPreferencesService.js#L52) as a small personal accent. Give keyboard focus a distinct ring, expose the active state to assistive technology and keep Close separate from Select. Use the same chip styling in authorized pickers and submenus.
- **Enforce self access on the server.** Use [schedule capabilities and the locked person ID](../MVC/services/school/scheduleAccessService.js#L329) for page rendering, queries, picker results, saved tabs and actions. Regular users get their own name and permitted features only. Exclude admin markup, scripts, directory data and role switches. Ignore stale admin preferences after access changes and reject attempts to request another person's schedule. Check each separate management permission for admins.

### One pattern for all dialogs and menus

Use a common EJS header, body and footer pattern with existing Bootstrap behavior. Give the custom stage panels the same classes and keyboard contract. Put the title and close action in a white header, supporting text inside the body and one clear primary action in the footer. Use a warning sentence and a danger action for destructive choices. Keep the title, cancel action and validation messages visible. Allow the body to scroll independently.

| Size or surface | Intended uses |
| --- | --- |
| Compact, up to 440px | Confirmation, legend, notes and simple selections |
| Standard, up to 640px | Session details, short forms and move or edit actions |
| Wide, up to 960px | Roster, attendance, reports, multi-step enrollment and batch review |
| Workspace, up to 96vw | Comparison and editing calendars, embedded enrollment, complex staging. Keep the existing 1680px calendar cap where applicable. |
| Menu or submenu | Same font, border, radius, shadow, selected check, disabled state and focus ring. Align labels, reserve a consistent icon column, and group destructive actions last. |

A menu must fit the viewport, flip at the edge and stay above its own parent. Support arrows, Home, End, Enter, Escape and keyboard opening without a mouse. Right and Left enter and leave nested menus. Use a back row on small screens. Keep menu focus separate from form focus. Escape closes only the uppermost surface. Return focus to the trigger or a logical successor after deletion. Ensure focus containment, scroll locking and backdrop cleanup work with nested dialogs and browser zoom.

### Coverage checklist

The following groups account for all 33 Bootstrap modal roots and 8 custom dialogs in the full sample. Reuse the same treatments for conditional variants and runtime UI.

| Family | Count | Surfaces |
| --- | ---: | --- |
| Shared session | 4 | Schedule legend, session information, attendance and enrollment |
| Notes and admin staging | 6 | Person note, draft attempt, bulk selection, save draft, class picker and bulk delete |
| Enrollment calendar | 3 | Calendar, deletion review details and calendar legend |
| Reports and pickers | 5 | Report assignment, report student picker, generic picker, claim numbers and program picker |
| Enrollment actions | 6 | Capacity conflict, program registration, queue, pending management, start note and rolling enrollment frame |
| Session and class tools | 6 | Move, one-on-one adjustment, merge, takeover, co-teacher and create from template |
| Teacher availability | 3 | Program availability, day window and qualified teachers |
| Custom enrollment dialogs | 4 | Stage, mark, bulk N/A and time slot |
| Custom editor dialogs | 4 | Draft bulk edit, draft edit, draft move and saved bulk edit |

- **Static menus** include date ranges, session actions, enrollment context and draft context. Exercise both self and admin action lists, selected-session actions, disabled states and the class picker listbox.
- **Generated surfaces** include the status picker, active-class popover, person chip color dialog and session tooltips. Include shared message, confirmation, error, loading, remote-update and print settings dialogs in the review. These are outside the static count above.
- **Naming fixes** apply to `scheduleLegendModal`, `schedulePersonNoteModal`, `sessionEnrollmentCalendarLegendModal`, `genericPickerModal`, `rollingStudentClaimNumbersModal`, `scheduleEnrollCapacityBlockModal`, `scheduleEnrollProgramRegModal`, `scheduleEnrollQueueModal`, `scheduleEnrollPendingManageModal` and `programRegistrationProgramPickerModal`. Add a unique heading ID and `aria-labelledby`, then confirm accessible names after scripts initialize.
- **Picker ownership** belongs in one conditional include. The admin template includes `modal_GenericPicker` and [the layout](../../../MVC/views/layouts/layout.ejs#L141) can include it again for impersonation or student import. Combine these needs in one server flag. Test picker targets, focus and selection for each combination.

## Implementation order and release checks

### 1. Establish the baseline and fix ownership

Before application work, refresh the standalone preview and screenshots for review. Show the two-week admin default, one-week switch, people chips, class and work status colors, and a separate self-only screen. On mobile, show the open status menu with the dialog actions still reachable.

Capture signed-in reference screenshots and network traces with an empty schedule, a typical week, a dense fortnight and overlapping sessions. Include the first open of each complex tool. Exercise self, limited admin, full admin and impersonation. Fix the picker and dialog names. Extend [CSS tests](../test/schedule-viewer-css.test.js) and [viewer tests](../test/schedule-viewer-js.test.js) to inspect the rendered layout, conditional assets and unique IDs. Current source checks can pass even when an included partial adds inline CSS.

### 2. Make first paint predictable

1. Render root layout classes with the controller's existing role decision. Coordinate with the display preference bootstrap. Verify no visible width change or persistent preference write.
2. Register the shared assets once in the layout head, using versioned URLs where available. Preserve the effective order of main, modal, viewer, calendar and optional admin styles. The current `pageCss` loop precedes modal styles. Use an ordered post-modal slot or prove equivalent cascade behavior before moving links. Remove body links in the same change.
3. Keep `schedule-viewer.css` and `session-calendar.css` shared across their consumers. Maintain a single source for each rule and verify served/package parity for all three files. Reserve `schedule-viewer-admin.css` for admin-only layout. Avoid a second calendar theme or an additional viewer-wide override file.

### 3. Apply shared components in small groups

First verify the self-only boundary and authorized account lookup. Then implement the shared status color lookup and work mappings, followed by the admin span selector and people chips. Reuse the same calendar renderer throughout.

Update shared tokens, toolbar, event blocks and matching controls across consumers. Then convert session details, menus and pickers, followed by enrollment, staging, reports and embedded workflows. Verify each group before proceeding. Keep existing event handlers and permissions. Consolidate layer handling around the shared modal helper with an explicit parent for popups. Test the sequence calendar → enrollment → stage → picker → confirmation and the return through each layer.

### 4. Reduce optional work

Review [core scripts](../MVC/views/school/schedule/partials/personScheduleScriptsCore.ejs) and [admin scripts](../MVC/views/school/schedule/partials/personScheduleScriptsAdmin.ejs) in dependency order. The viewer and calendar engine account for 569,137 and 145,370 raw bytes on both branches. Keep rendering, preferences, keyboard handling and first interactions immediately available.

- Check which callers need `classCreateFromTemplateModal.js` when its dialog is absent. Match optional script, markup and style inclusion to the actual permission and entry points.
- Start with enrollment calendar (217,316 bytes), enrollment actions (122,250), one-on-one adjustment (93,366) and report assignment. Evaluate staging (206,947) separately because it shares comparison, drag and draft behavior. Do not delay required setup, draft recovery or unload guards.
- Extend the availability loader pattern in [viewer admin](../public/scripts/masterScheduleViewerAdmin.js). Cache one in-flight promise per feature, load styles before showing the surface, and initialize listeners once. Warm on keyboard focus or pointer intent, show progress on slow opens, and allow retry after failure. Test direct links, rapid double activation and reopened dialogs. Preserve script order for global dependencies.
- Measure again before deferring markup. If hidden forms remain costly, render optional partials on first authorized use with the same server checks. Keep shared calendar rules resident throughout.

### Proposed acceptance targets

| Measure | Baseline | First target |
| --- | --- | --- |
| Schedule CSS, estimated gzip | Self 27,356 B · admin 29,783 B | Stay within 28,000 B and 30,000 B respectively. No duplicate URLs, body stylesheet links or new font requests. |
| Initial local schedule JS, estimated gzip | Self 135,188 B · full admin 332,048 B | Self at or below 136,000 B. Full admin at or below 250,000 B before optional actions. |
| Static CSS in partials | 12,604 B embedded in full sample including dynamic attendance styles | Move fixed picker and availability styles out of HTML. Retain necessary dynamic values. |
| Dialog markup | 10 missing explicit names, 15 duplicate IDs with impersonation | Zero unnamed dialogs and zero duplicate IDs in every fixture. |
| Experience | Signed-in timings pending | No visible width jump, misplaced popups, clipped actions, lost focus or duplicate submissions. |

Run five cold and five warm loads per role with the same browser, data, viewport and throttling. Compare median first paint, time until the first usable calendar, layout shift, transferred bytes and first/repeat tool opening times. Track API wait separately. Reject changes that slow the initial grid or leave users waiting without feedback on first use. If a stage fails, revert that group of component or loading changes together and retain earlier verified improvements.

### Acceptance checks for the revised design

| Scenario | Expected result |
| --- | --- |
| Admin opens on Wednesday 13 January 2027 | The schedule shows 11–24 January with **2 weeks** selected. Select 20 January, switch to **1 week** and see 18–24 January. Next shows 25–31 January. Repeat across a daylight-saving change and a year boundary. |
| Admin changes person or screen size | The selected span stays active. Only the chosen person is highlighted. A slow response for the previous person cannot overwrite the new schedule. Drafts stay associated with the correct person. |
| Admin searches all four groups | Teachers, Users, Staff and Students are each discoverable. A person in multiple groups has one open chip. Verify duplicate names, account-only people, long names, saved colors, keyboard use and touch. |
| Organization edits Session Status | The configured background, text and border appear on class and related work cards across all shared views. Test exact matches, mapped and unmapped work codes, inactive definitions and two organizations with different colors for the same code. |
| Regular user opens the viewer | Only personal features and data are delivered. Verify direct URLs, changed person IDs, picker requests, restored admin tabs and a permission downgrade. A limited admin still sees only authorized actions. |

### Validation record for the original baseline

The checks below cover the original implementation and first preview. The revised acceptance checks remain pending.

- All 118 existing tests passed across 11 schedule viewer, access, preferences, configuration, touch, timeline, drag, staging and week-grid test files.
- The standalone preview was checked in headless Chrome at 320, 390, 768, 941, 1024 and 1440px. Sample session text fit and the document had no horizontal overflow. At 390 and 1440px, role switching, teacher selection, week navigation, session details, status changes, Escape and focus return passed. The desktop Agenda switch was also exercised.
- Before release, check production at the existing 576, 768 and 992px breakpoints, 200% zoom, keyboard only, touch, reduced motion, print, long names, conflicting states and custom attendance colors. Include Attendance, Grades, Conduct, Rolling Enrollment and its iframe. The standalone preview illustrates the visual direction and a subset of interactions. Live rollout and authenticated performance measurement remain future work.
