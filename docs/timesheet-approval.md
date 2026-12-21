# Timesheet approval and review (Sprint 01)

An employee submits a week **once**. The app works out who must review it from
the projects the hours were logged to, and the week is locked when every
required review is approved. Source of the rules: *Surge Timesheet Approval
Hierarchy* (proposed rules, for team and client review).

## Business rules

| # | Submitted by | Work in the week | First review | Final review |
|---|---|---|---|---|
| 1 | Employee | One project | That project's PM | PM (no Department Head step) |
| 2 | Employee | Several projects | Each project's PM, in parallel | Home Department Head |
| 3 | Employee | Several projects, same PM | Same PM, one decision per project | Home Department Head |
| 4 | Employee | Projects in other departments | Each project's PM | Employee's **home** Department Head |
| 5 | Employee | Internal / non-project | Home Department Head | Same (one decision) |
| 6 | PM | Their own project | Home Department Head | Same (one decision) |
| 7 | PM | Several own projects | Home Department Head, each project | Same (no extra final step) |
| 8 | PM on A, developer on B | Both | A: Department Head · B: B's PM | Department Head (decides A and the final review in **one** decision) |
| 9 | Department Head | Own week | Designated senior reviewer | Same (one decision) |
| 10 | HR employee | Own week | HR Department Head | Same |
| 11 | HR Department Head | Own week | Designated senior reviewer | Same |

How the code applies them (`lib/timesheet/approval-routing.ts`, one pure function):

1. Each project's hours → that project's PM; hours with no project → the home Department Head.
2. Nobody reviews their own hours: a PM's own project → their home Department Head; a Department Head's week → the senior reviewer configured for their department.
3. The home Department Head then reviews the whole week, unless the week is one project only (rule 1).
4. When one person would review every step, there is no separate final step (one decision).
5. A missing, deactivated or unconfigured reviewer is **never skipped or auto-approved**: the step keeps an `issue` ("Missing reviewer") that the employee, the final reviewer and HR can see, and the employee can choose *Check routing* after it is fixed.

Authority comes from records, not job titles: PM = `Project.managerId`, Department Head = `Department.headId`, senior reviewer = `TimesheetSeniorReviewer`. It is checked again at every decision, so a replaced PM can no longer approve.

**Recall.** The employee can take a submitted week back with *Recall*, without a confirmation, only while all of these are true (`canRecall` in `lib/timesheet/approval-status.ts`, used by both the server check and the page):

1. It is their own week, and its status is `SUBMITTED`.
2. No reviewer has acted. One approval or change request ends it, even when other reviews are still pending. Every `TimesheetReview` row counts, `SUPERSEDED` ones too.
3. It isn't a submission after a reviewer sent it back: the week has no `TimesheetEntryReturn` row, and wasn't last submitted from `REJECTED`.

A recalled week is a draft again: it leaves the reviewers' inbox and sidebar count, its review steps are `SUPERSEDED`, the reviewers who had it pending get a notification, and the history shows *Recalled the week*. The time entries don't change. `submissionVersion` stays as it is, so a reviewer's open page can't approve the draft, and the next submission has a higher version, opens every review again and restarts the overdue clock. That week can be recalled again. *Resubmitted* is shown only after a reviewer requested changes, not after a recall.

**HR (proposed refinement).** The original backlog had HR review every timesheet. This proposal has HR review only *policy exceptions*. Both are one setting in `lib/timesheet/approval-rules.ts`: `hrReview: "EXCEPTIONS_ONLY" | "EVERY_TIMESHEET"`. No exception policy has been approved yet, so `hrExceptionDailyHours` is `null` (off). Switching either on adds an HR step that any active HR employee except the submitter can decide, and it must be approved before the final review.

**Other configurable rules** (same file): long working day > **10 h** recorded in a day across all projects (a warning, never an automatic rejection); a review is **overdue** after **2 working days** — a *proposed default*, not an approved deadline; reason for changes ≥ 10 characters; 20 rows per inbox page.

## Screens

| Screen | Where |
|---|---|
| 01 Approvals inbox | Sidebar **Time approvals** (`/approvals`) for reviewers only, badge = weeks waiting on you. Tabs *Waiting on me / Waiting on others / Done*, search, project, week, status, sort, clear filters, pages, bulk approval. |
| 02 PM review | `/approvals/<id>`: their project's entries in full (date, times, duration, title, description, source, edited/sent-back/corrected flags); other work as **daily totals only**; days over 10 h highlighted; approve per project or all; request changes; their decisions and history. |
| 03 Department Head review | Same page, full view: project breakdown with PMs, statuses, approved hours and share of the week; internal hours; daily distribution; the week against My timesheet's existing 40 h target. Final approval is disabled (with the reason) until the steps before it are approved. Planned hours are not shown: no allocation data exists yet. |
| 04 Employee progress | My timesheet: *Submit timesheet* asks first, then the page shows **Submitted** (or **Approved**) with **Recall** beside it while no reviewer has acted. Inside each submitted week: parallel project reviews, final review, who must act next, decisions with time and feedback. `?week=YYYY-MM-DD` opens a week (used by notifications). |
| 05 Changes and resubmission | Reviewer picks the entries and gives a reason. Only those entries unlock (*Changes requested* panel: change or remove, previous vs now). Resubmitting reopens only the reviews whose entries changed; the final review runs again after them. |
| 06 History | On the review page and in My timesheet: actor, role at the time, time, scope, action, previous → new status, comment. PMs see only events for their projects. |

Notifications reuse the app's existing in-app store (`CalendarNotification`, shown in the Calendar bell and list) with six new types and a `linkPath` so a click opens the review or the week. No email. `TIMESHEET_RECALLED` opens the inbox (`/approvals`), because the review page can't be opened while a week is a draft. For the same reason, the reviewers' older *Timesheet to review* notification for a recalled week opens a page that says not found, until the week is submitted again.

## Architecture

- `lib/timesheet/approval-rules.ts` — every business rule and label.
- `lib/timesheet/approval-routing.ts` — who reviews what (pure).
- `lib/timesheet/approval-status.ts` — derived statuses (draft, pending project review, partially approved, changes requested, resubmitted, pending Department Head / senior review, pending HR exception review, routing issue, approved and locked), warnings, overdue, scope fingerprints (pure).
- `server/timesheet-approvals/workflow.ts` — all writes: submit, recall, approve, request changes, correct/remove a returned entry, resubmit, re-route. Each runs in one transaction with a per-timesheet advisory lock, checks the actor's authority, self-approval, state and the submission/step **versions**, so double clicks, two reviewers at once and stale pages are refused. No Next.js imports (the demo seed reuses it).
- `server/timesheet-approvals/queries.ts` — inbox, review page and employee progress. Privacy is applied here: other projects' names, clients and descriptions never reach a PM's browser.
- Server Actions: `app/(app)/approvals/actions.ts`, `app/(app)/timesheet/actions.ts` (validate input, then call the workflow).
- Add time now has a **Project** field (the employee's active projects, or *Internal work*). Existing entries without a project count as internal work.

## Database migration

`prisma/migrations/20261219150000_add_timesheet_approvals` is additive only:
new enums `TimesheetReviewKind`, `TimesheetReviewStatus`, `TimesheetReviewerRole`;
new tables `TimesheetReview` (one row per week and scope, unique `(timesheetId, scopeKey)`),
`TimesheetEntryReturn` (entries sent back, with their previous values) and
`TimesheetSeniorReviewer` (who reviews a Department Head's week);
`Timesheet.submissionVersion INT NOT NULL DEFAULT 0`; `CalendarNotification.linkPath VARCHAR(300) NULL`;
five new `CalendarNotificationType` values. Nothing is dropped or rewritten.

`prisma/migrations/20261221130000_add_timesheet_recalled` adds one more
`CalendarNotificationType` value, `TIMESHEET_RECALLED`. Apply it before using
Recall: without it the reviewers' notification, and so the recall, fails.

Apply it to **your own** development database only:

```powershell
npx prisma migrate deploy
npx prisma generate
```

Existing weeks keep working: drafts and *Sent back* weeks submit through the new routing; weeks submitted before this change show *Submitted* and their owner can choose **Check routing** to send them to reviewers.

## Demo data

```powershell
npx prisma db seed                       # team seed first (if not done)
npm run seed:approvals                   # dry run: shows what it would add
npm run seed:approvals -- --apply        # adds 11 scenarios; running it again adds nothing
npm run seed:approvals -- --cleanup --apply   # removes only what it added
```

It adds weeks only where an employee has none, never touches existing timesheets or the Calendar commitments, and adds three demo team memberships (Kavindu and Nimesha on both projects, Tharushi as Business Analyst on FitPulse). Without a senior reviewer, Department Heads' own weeks show a *Missing reviewer* issue, which is the correct behaviour. For the **whole demo organisation** (senior reviewer, HR head, IT Operations, Marketing, 29 scenarios, live drafts) use `npm run seed:demo` instead: see `docs/full-system-demo-guide.md`.

## Demo walkthrough (dev sign-in, `ENABLE_DEV_LOGIN=true`)

| Sign in as | Shows |
|---|---|
| Tharushi Silva (PM, EduTrack) | Inbox: Nimesha's long-day week (excluded from bulk), Kavindu's and Nimesha's EduTrack hours. Review page: EduTrack entries only, FitPulse as daily totals. Approve, or request changes on an entry. |
| Dinuka Abeysekara (PM, FitPulse) | Pasan's single-project week (approval is final), Nimesha's resubmitted correction (version 2). |
| Ruwan Perera (Head of Technology) | Kavindu's week ready for final review (project breakdown, PM statuses), Ravindu's overdue internal week, Dinuka's own project hours, Tharushi's week (EduTrack + final in one decision). |
| Kavindu Jayasuriya (employee) | My timesheet: week with changes requested (correct, resubmit), partially approved weeks, progress tracker and history. |
| Ruwan or Nadeesha, then Dilini Wickramasinghe (HR) | In My timesheet, an older week the team seed left *Submitted* → **Check routing** → *Missing reviewer* (no senior reviewer set). Dilini's inbox then shows it under *Waiting on others* (HR oversight). HR exception reviews appear when an exception rule is switched on. |

## Tests

- `tests/unit/timesheet-approval-rules.test.ts` — the 11 rules, self-approval, missing reviewers, HR modes, statuses, partial approval, when a week can be recalled, long days, overdue, bulk rules, fingerprints.
- `tests/unit/timesheet-approval-workflow.db.test.ts` — against a real, isolated, migrated database: duplicate submissions, double/stale/unauthorized approvals, final-review gating, privacy of other projects, entry-level corrections, resubmission keeping unchanged approvals, recalling and submitting again, a recall and an approval at the same moment, moving time between projects, rule 8, bulk re-checks. Skipped unless `APPROVAL_TEST_DATABASE_URL` is set (`npx prisma dev` gives a local one).

## Known limitations and assumptions

- **Assumption:** escalation (rules 6-8) goes to the PM's **home** Department Head, which makes rules 6-7 one decision. If the client wants the *project's* department head instead, change `homeHead` in the routing file.
- **Assumption:** a Department Head's whole week (including project hours) goes to the senior reviewer, as rules 9 and 11 say.
- No screen yet to set senior reviewers (`TimesheetSeniorReviewer`); set them with the seed flag or a script. Re-routing is manual (*Check routing*), not automatic, after a reviewer changes.
- No reopening of an approved week (not in this sprint).
- No planned/allocated hours exist in the data model, so planned vs actual isn't shown; the weekly target is My timesheet's existing 40 h constant.
- Entry sources shown are the stored ones (Manual, Jira, GitHub, Outlook). Calendar commitments are not imported as time.
- During corrections, returned entries can be changed or removed; new entries can't be added to a week in review.
- Approval notifications appear in the existing Calendar bell and its unread badge; a separate app-wide notification centre is out of scope.
