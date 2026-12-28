# Student File Timeline integration

The student file timeline is part of the shared **School timeline** UI. For surveys and other modules, see [school-timeline-integration.md](./school-timeline-integration.md).

Canonical student APIs live under `/school/student-timeline`.

## Include on any EJS page

1. Load styles (inside your page `<style>` block or a shared stylesheet partial):

   ```ejs
   <%- include('school/studentFileTimeline/partials/styles') %>
   ```

2. Include timeline modals and scripts (before your init snippet):

   ```ejs
   <%- include('school/studentFileTimeline/partials/assets') %>
   ```

   `assets.ejs` loads `hubStudentTimelineLayoutBalance.js`, then `studentFileTimelineClient.js`, and includes the timeline modals.

3. Initialize once per page:

   ```html
   <script>
     StudentFileTimeline.configure({ apiBase: '/school/student-timeline/api' });
     StudentFileTimeline.init();
   </script>
   ```

## Open the timeline for a student

```javascript
StudentFileTimeline.openForStudent({
  studentId: 'STU-…',
  studentName: 'Display name',
  restoreLastPrefs: false // set true to reopen load modal with last range/sources
});
```

## API (canonical)

| Method | Path |
|--------|------|
| GET | `/school/student-timeline/` — standalone search page |
| GET | `/school/student-timeline/api/students/:studentId/timeline/load-options` |
| GET | `/school/student-timeline/api/students/:studentId/timeline` |

Legacy aliases remain on `/school/student-management/api/students/:studentId/timeline*` for bookmarks and existing integrations.

## Access

Timeline routes require `SCHOOL_STUDENTS` with `READ_ALL`, consistent with student profile APIs.

## Student File Management

The hub includes the same partials and delegates the **Timeline** quick action to `StudentFileTimeline.openForStudent` using the active profile. Header toolbar (second row, top right): `/school/student-timeline`.