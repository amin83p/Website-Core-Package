# School timeline integration

One shared **axis timeline UI** (load modal, date range, event-type checkboxes, legend, fullscreen track) for student file history, post-training surveys, and future school modules. Each module supplies its own **load-options** and **timeline** APIs and defines which **source keys** appear in the picker.

Student file partials and `studentFileTimelineClient.js` expose globals `SchoolTimeline` and `StudentFileTimeline` (student-specific alias).

## Include on any EJS page

```ejs
<style>
<%- include('school/studentFileTimeline/partials/styles') %>
</style>
<%- include('school/studentFileTimeline/partials/assets') %>
<script>
  SchoolTimeline.configure({ apiBase: '/school/student-timeline/api' });
  SchoolTimeline.init();
</script>
```

## Open for a student (Student File Management)

```javascript
StudentFileTimeline.openForStudent({
  studentId: 'STU-…',
  studentName: 'Display name',
  restoreLastPrefs: false
});
```

Or equivalently:

```javascript
SchoolTimeline.open({
  subjectId: 'STU-…',
  subjectLabel: 'Display name',
  title: 'Student timeline',
  loadModalTitle: 'Load student timeline',
  prefsKey: 'student-STU-…'
});
```

Default URLs: `/school/student-timeline/api/students/:id/timeline/load-options` and `…/timeline`.

## Open for a post-training survey

```javascript
SchoolTimeline.open({
  subjectId: surveyId,
  subjectLabel: 'Student name · PTS-…',
  loadOptionsUrl: '/school/post-training-surveys/api/' + encodeURIComponent(surveyId) + '/timeline/load-options',
  timelineBaseUrl: '/school/post-training-surveys/api/' + encodeURIComponent(surveyId) + '/timeline',
  title: 'Survey timeline',
  loadModalTitle: 'Load survey timeline',
  prefsKey: 'pts-survey-' + surveyId
});
```

Survey source keys: `creation`, `modifications`, `notes`, `status_changes`, `assignee`.

## API contract

**Load options:** `{ status: 'success', loadOptions: { fullRange, sources: [{ key, label }], countsBySource } }`

**Timeline:** `GET …/timeline?startDate=&endDate=&sources=key1,key2` → `{ status: 'success', timeline: { subject, range, events, meta, truncated } }`

Axis events use `date` (YYYY-MM-DD), `source`, `label`, optional `tooltipLines`, and `action: { kind: 'noop' }` when not clickable.

## Student file canonical routes

| Method | Path |
|--------|------|
| GET | `/school/student-timeline/api/students/:studentId/timeline/load-options` |
| GET | `/school/student-timeline/api/students/:studentId/timeline` |

Legacy aliases: `/school/student-management/api/students/:studentId/timeline*`.

## Adding a new module

1. Map domain events to axis events in a service (reuse `schoolTimelineShared.js` for date/source filtering).
2. Expose `GET …/timeline/load-options` and `GET …/timeline` with the contract above.
3. Include student file timeline partials on the page and call `SchoolTimeline.open({ loadOptionsUrl, timelineBaseUrl, … })`.
4. Add CSS swatches in `studentFileTimeline/partials/styles.ejs` for new `source` keys if needed.

See also the older note at [student-file-timeline-integration.md](./student-file-timeline-integration.md) for student-only routes and access.