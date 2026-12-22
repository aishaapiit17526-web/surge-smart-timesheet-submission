# Calendar auto-fill on My timesheet

When an employee opens an editable week (Draft, or Returned as a whole), the
server adds the time of calendar activities that have already ended. Nothing is
submitted or approved automatically, and all hours stay editable.

## What counts

| Calendar activity | Goes to |
| --- | --- |
| Project meeting | The project's "Project meetings" row, reviewed by its project manager |
| Project focus time | The project's "Development" row |
| Project learning | Training |
| Department or company meeting | Meeting |
| Department or company learning | Training |
| Other focus time | Other |
| Personal work with an associated project | That project's row for the activity category, e.g. Focus time → "Development" |
| Personal work without a project | The Internal row: Meeting, Training, Research, Documentation or Other |

Not counted: private and unmarked personal activities, declined, cancelled,
deadlines, reminders, leave, and anything that hasn't ended yet. An invitation
counts even if it was never answered; the employee can mark it as not attended.
An all-day activity waits until the employee says it counts.
Titles are never used to decide.

A new personal commitment is work unless its owner picks **Private, not work**
(or Deadline, Reminder or Leave) as the activity category. Personal commitments
from before this was asked stay uncounted until the owner marks them. The server
only accepts an associated project the person can log time to.

## How hours are worked out

1. Activities are split at midnight, Asia/Colombo.
2. Overlapping minutes are counted once. If the activities belong to different
   rows, the employee chooses where the shared time goes.
3. Each cell's minutes are added up, then rounded to the nearest 15 minutes
   (at least 15).
4. A day holds at most 12 hours. Time that doesn't fit is shown as a warning
   and never dropped silently.

The grid covers Monday to Friday, so weekend activities are listed but not
added.

## Edits and changes in the calendar

- Untouched calendar hours follow the calendar.
- Hours the employee changed are kept. If the calendar changes later, the cell
  asks the employee to use the new time or keep theirs.
- Hand-entered hours are never changed.
- Removing an activity, or marking it as not attended, leaves the calendar
  itself alone and can be undone.
- Submitted and approved weeks are never changed. When a reviewer sends back
  single entries, the week stays submitted, so auto-fill stays off there too.

The calendar icon in a cell shows which commitments its hours came from. The
pencil there opens the calendar's own "Edit commitment" form; the hours follow
when it is saved. Only people who may change a commitment on the Calendar page
can change it here. The owner may correct the time of finished personal work;
shared commitments still can't be moved to the past.

Titles are private to the employee. A reviewer sees hours marked "Calendar",
and a title only if the employee added it as a note.

## Where the code is

| Part | File |
| --- | --- |
| Rules and calculation (no database) | `lib/timesheet/calendar-autofill.ts` |
| Reading a week | `lib/timesheet/load-calendar-week.ts` |
| Sync and the employee's choices | `server/timesheet/calendar-time.ts` |
| Screen | `app/(app)/timesheet/` |
| Tables | `TimesheetCalendarItem`, `TimesheetEntry.calendarHours`, `Commitment.countsAsWork`, `workCategory` and `workProjectId`, `ProjectTask.workCategory` |

`TimesheetCalendarItem` has one row per timesheet, activity and day (unique in
the database). Every write takes the timesheet's lock first, so refreshing or
opening two tabs can't add the same time twice.

## Demo data

For your own development database only, after `npx prisma db seed`:

```powershell
npm run seed:calendar-autofill
npm run seed:calendar-autofill -- --apply
```

The first command only shows what would be added. On Neon, add
`--target=ep-your-endpoint-id`, which the first command prints. Use
`--refresh --apply` to move the demo to the current week, and
`--cleanup --apply` to remove it. Only rows whose id starts with
`demo-autofill-` are ever removed, plus what hangs from those rows.

| Sign in as | Week | Shows |
| --- | --- | --- |
| SG-007 Kavindu Jayasuriya | This week | Activities only: hours fill in as they end |
| | Last week | Draft: a changed cell to review, an overlap between two projects, private, declined, cancelled and not attended activities |
| | 2 weeks ago | Submitted, one entry sent back |
| | 3 weeks ago | Approved and locked |
| SG-010 Nimesha Perera | Last week | Returned, with corrections |
| | 2 weeks ago | Submitted, waiting for review |

Reviewers: SG-003 Tharushi (EduTrack), SG-004 Dinuka (FitPulse) and SG-002
Ruwan (Department Head).

## Tests

```powershell
npx vitest run tests/unit/timesheet-calendar-autofill.test.ts
```

The database tests (`timesheet-calendar-autofill.db.test.ts`) run when
`CALENDAR_TEST_DATABASE_URL` points at a separate, migrated test database.
