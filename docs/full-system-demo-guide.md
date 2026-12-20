# Full-system demo guide

A complete, fictional organisation for presenting Surge Smart Timesheet end to
end: every role, the approval hierarchy (`docs/timesheet-approval.md`), the
Calendar and HR. All names, IDs and emails are fictional.

## 1. Set up (your own development database only)

```powershell
npx prisma migrate deploy
npm run seed:demo                     # dry run: lists what would be added
npm run seed:demo -- --apply          # team seed + Calendar demo (only if missing) + organisation + scenarios
npm run seed:demo -- --verify         # routing matrix, senior-review chain, inbox counts (read-only)
npm run dev                           # with ENABLE_DEV_LOGIN=true in your .env
```

Open **http://localhost:3000/dev/sign-in** (or your dev port). Search by name or
employee ID, or filter by department or role.

**Before every presentation** (resets only the demo timesheet scenarios, so the
live drafts and pending reviews are fresh; people, projects and the Calendar
are kept):

```powershell
npm run seed:demo -- --refresh --apply
```

To remove everything the demo seed added: `npm run seed:demo -- --cleanup --apply`.
It never touches the team seed, the Calendar demo commitments, or anything
created in the app (such records are kept and listed).

Weeks below are relative to the day the seed ran ("this week" = the week of the
seed run, "1 week ago" = the week before, ...). The seed's summary table prints
the exact dates. Seeded on Sat 19 Dec 2026: this week = 14–18 Dec, 1 wk = 7–11
Dec, 2 wks = 30 Nov–4 Dec, 3 wks = 23–27 Nov, 4 wks = 16–20 Nov, 5 wks = 9–13
Nov, 6 wks = 2–6 Nov.

## 2. Department hierarchy

| Department | Head (authority from Department.headId) | Head's own week reviewed by | Members |
|---|---|---|---|
| Executive Office | SG-201 Anura Jayawardena (COO) | **Nobody yet — unresolved business decision** | 1 |
| Technology | SG-002 Ruwan Perera | SG-201 (senior reviewer) | 11 (incl. deactivated SG-210) |
| Design | SG-005 Nadeesha Fernando | SG-201 | 2 |
| Human Resources | SG-014 Kavin Silve* | SG-201 | 3 |
| IT Operations | SG-204 Chathura Rathnayake | SG-201 | 3 |
| Marketing | SG-206 Dulani Karunaratne | SG-201 | 3 |

\* In a database where no HR head exists, the seed adds **SG-202 Shanika Herath**
instead. If someone in HR already has the Department Head role (as SG-014 does
in Aisha's database), the seed links that person and doesn't create SG-202.

**IT admin:** the team seed now provides **SG-014 Imran Hashim** (System
Administrator, IT Operations), so the demo seed reuses him and doesn't create
SG-205 Lahiru Bandara. SG-205 is only added where no IT admin exists.

**Employee number clash in Aisha's database:** SG-014 there is Kavin Silve
(created in the app), but the team seed uses SG-014 for Imran Hashim and
updates existing employees by employee number. Don't run `npx prisma db seed`
on that database until Kavin has another employee number, or Kavin becomes
Imran Hashim. (`npm run seed:demo` only runs the team seed when it is missing.)

Projects: **EDU** EduTrack Learning Portal (Technology, PM SG-003) · **FIT**
FitPulse Member App (Technology, PM SG-004) · **CRM** Lanka Retail CRM
Integration (Technology, PM SG-004) · **CAMP** PulseFit Launch Campaign
(Marketing, PM SG-207) · **BRAND** Surge Brand Refresh (Design, PM SG-005, a
Department Head) · **TEA** Ceylon Tea Traders Portal (Technology, PM SG-210,
**deactivated**).

## 3. Account directory

| ID | Name | Dept | Job title | System role | Projects | Reports to | Timesheet approved by | Demonstrates | Week to open |
|---|---|---|---|---|---|---|---|---|---|
| SG-201 | Anura Jayawardena | Executive Office | Chief Operating Officer | Department head | — | — | **Unresolved** (routing issue) | Senior reviewer inbox: HR head and Head of Technology waiting; Nadeesha approved (Done). Own week shows *Missing reviewer* | Approvals; own week 1 wk |
| SG-002 | Ruwan Perera | Technology | Head of Technology | Department head | — | SG-201 | SG-201 | Final reviews, internal work, a PM's own hours, combined decision (Tharushi), overdue, routing issue in *Waiting on others* | Approvals; own week 6 wks |
| SG-005 | Nadeesha Fernando | Design | Head of Design | Department head | PM: BRAND | SG-201 | SG-201 | Department Head who is also a PM; cross-department final review (Ishara) | Approvals; own week 6 wks (approved) |
| SG-014 | Kavin Silve | Human Resources | Department Head of HR | Department head | — | SG-201 | SG-201 | HR head reviewing HR staff; own week to the senior reviewer | Approvals; own: 1 wk + this week (live) |
| SG-204 | Chathura Rathnayake | IT Operations | Head of IT Operations | Department head | — | SG-201 | SG-201 | Reviews IT staff (Nuwan pending, Lahiru done) | Approvals |
| SG-206 | Dulani Karunaratne | Marketing | Head of Marketing | Department head | — | SG-201 | SG-201 | Reviews the Marketing PM's own project hours | Approvals |
| SG-003 | Tharushi Silva | Technology | Project Manager | Project manager | PM: EDU; Business Analyst on FIT | SG-002 | FIT→SG-004; own EDU and internal→SG-002 | PM review privacy; PM working on another project; PM internal-only week | Approvals; own 5 and 6 wks |
| SG-004 | Dinuka Abeysekara | Technology | Project Manager | Project manager | PM: FIT, CRM | SG-002 | SG-002 (own projects) | PM of several projects; same PM deciding two projects separately (Nimesha); own project hours | Approvals; own 5 wks |
| SG-207 | Sanjeewa Kumara | Marketing | Marketing Project Manager | Project manager | PM: CAMP | SG-206 | SG-206 | PM of one project; cross-department reviewee (Ishara) | Approvals; own this week |
| SG-001 | Dilini Wickramasinghe | Human Resources | HR Executive | HR | — | SG-014 | SG-014 | HR employee submission; **HR oversight** of routing issues (*Waiting on others*) | Own 6 wks; Approvals |
| SG-203 | Malsha Gunasekara | Human Resources | HR Executive | HR | — | SG-014 | SG-014 | Approved (1 wk), returned for correction (2 wks), **live** draft (this week) | This week; 2 wks |
| SG-014 / SG-205 | Imran Hashim (team seed) or Lahiru Bandara (demo, only if no IT admin exists) | IT Operations | System Administrator | IT admin | — | SG-204 | SG-204 | Admin account with **no** approval rights (no Time approvals item) | 1 wk (approved) |
| SG-006 | Sachini Rajapaksha | Technology | Software Engineer | Employee | EDU (Frontend), CAMP (Frontend) | SG-002 | Tharushi / Sanjeewa, then SG-002 | Calendar (team-seed weeks), cross-department team | This week (draft) |
| SG-007 | Kavindu Jayasuriya | Technology | Software Engineer | Employee | EDU, FIT (Backend) | SG-002 | SG-003 + SG-004, then SG-002 | **Live** two-project flow; returned and resubmitted history | This week (live draft) |
| SG-008 | Hiruni Senanayake | Technology | QA Engineer | Employee | EDU (role not set), CRM (Business Analyst) | SG-002 | SG-003 + SG-004, then SG-002 | Long working day across two projects | 5 wks |
| SG-009 | Pasan Wijesinghe | Technology | Software Engineer | Employee | FIT, TEA | SG-002 | SG-004; TEA: **missing reviewer** | One project (1 wk), locked week (2 wks), deactivated PM (3 wks) | 1, 2, 3 wks |
| SG-010 | Nimesha Perera | Technology | QA Engineer | Employee | EDU, FIT, CRM | SG-002 | SG-003 + SG-004, then SG-002 | **Three projects**; resubmitted (2 wks); long day (3 wks) | 4 wks |
| SG-011 | Imesh Fernando | Technology | Software Engineer | Employee | CRM | SG-002 | SG-004 + SG-002 | Project **and** internal work | 1 wk |
| SG-012 | Ravindu Silva | Technology | DevOps Engineer | Employee | none | SG-002 | SG-002 | Internal work only; no project assignment; overdue | 2 wks |
| SG-013 | Ishara Gunawardena | Design | UI/UX Designer | Employee | BRAND, CAMP | SG-005 | SG-005 (BRAND) + SG-207 (CAMP), then SG-005 | Working across departments | 5 wks |
| SG-208 | Thilini Wijeratne | Marketing | Digital Marketing Executive | Employee | CAMP | SG-206 | SG-207 (final) | Single project: pending (this week), locked (1 wk) | This week |
| SG-209 | Nuwan Pathirana | IT Operations | IT Support Engineer | Employee | none | SG-204 | SG-204 | Internal IT work | This week |
| SG-210 | Pradeep Gamage | Technology | Project Manager | Project manager | PM: TEA | — | — | **Deactivated**: can't sign in; makes TEA a missing-reviewer case | — |

## 4. Approval routing matrix

Produced by `npm run seed:demo -- --verify` (a week with all of a person's
projects plus internal work). "final" = the consolidated review.

| Submitted by | Route |
|---|---|
| Employee, one project (Thilini) | CAMP → PM; PM is final |
| Employee, two or three projects (Kavindu, Nimesha) | each project → its PM in parallel → home Department Head |
| Employee, project + internal (Imesh) | CRM → PM; internal → Department Head; Department Head's final review covers internal in one decision |
| Employee across departments (Ishara) | CAMP → Marketing PM; BRAND → Design PM; final → **home** Department Head (Design) |
| Internal only (Ravindu, Nuwan, Dilini, Malsha) | home Department Head |
| PM, own projects (Dinuka) | home Department Head, one decision |
| PM on A, team member on B (Tharushi) | A → Department Head; B → B's PM; Department Head decides A and the final review together |
| Department Head (Ruwan, Nadeesha, Kavin, Chathura, Dulani) | designated senior reviewer SG-201 |
| HR Executive (Dilini, Malsha) | HR Department Head |
| HR Department Head (Kavin) | senior reviewer SG-201 |
| Senior manager (Anura) | **no approved rule → routing issue, never auto-approved** |
| Any step whose reviewer is deactivated or missing (TEA) | routing issue shown to the employee, the final reviewer and HR |

Verified: no self-approval, no review step assigned to its own submitter, no
cycle in the senior-reviewer chain, every inbox badge equals the pending reviews.

## 5. Scenarios created

| Key | Scenario | Who | Week |
|---|---|---|---|
| s01 | Single project, waiting for the PM | Pasan | 1 wk |
| s02 | Two projects, two PMs | Kavindu | 1 wk |
| s03 | Partially approved | Nimesha | 1 wk |
| s04 | Changes requested on one entry | Kavindu | 2 wks |
| s05 | Resubmitted, unchanged approval kept | Nimesha | 2 wks |
| s06 | Waiting for the Department Head | Kavindu | 3 wks |
| s07 | Approved and locked | Pasan | 2 wks |
| s08 | Long day across projects | Nimesha | 3 wks |
| s09 | Overdue internal review | Ravindu | 2 wks |
| s10 | PM's own project hours | Dinuka | 5 wks |
| s11 | PM on EDU, analyst on FIT | Tharushi | 5 wks |
| s12 | HR Executive, waiting for the HR head | Dilini | 6 wks |
| s13 | HR Executive, approved by the HR head | Malsha | 1 wk |
| s14 | HR Executive, returned for correction | Malsha | 2 wks |
| s15 | HR head's own week, waiting for the senior reviewer | Kavin | 1 wk |
| s16 | Department Head's own week, waiting for the senior reviewer | Ruwan | 6 wks |
| s17 | Department Head who is a PM, approved by the senior reviewer | Nadeesha | 6 wks |
| s18 | Senior manager's own week: routing issue | Anura | 1 wk |
| s19 | Deactivated PM: missing reviewer | Pasan | 3 wks |
| s20 | Project + internal, final review open | Imesh | 1 wk |
| s21 | Three projects, same PM decides two separately | Nimesha | 4 wks |
| s22 | Across departments | Ishara | 5 wks |
| s23 / s24 | Marketing executive: pending / locked | Thilini | this week / 1 wk |
| s25 | Marketing PM's own hours | Sanjeewa | this week |
| s26 | PM internal work only | Tharushi | 6 wks |
| s27 / s28 | IT admin locked / IT support pending | Lahiru / Nuwan | 1 wk / this week |
| s29 | Long day, EDU + CRM | Hiruni | 5 wks |
| d01–d03 | **Live drafts** (last day left empty) | Kavindu, Malsha, HR head | this week |

Calendar: the Calendar demo seed's commitments (59 on a team-seed database) are untouched. Added for next week: HR
policy review and payroll cut-off (HR department, HR head organiser, HR staff
invited), PulseFit campaign kickoff (CAMP project), patch window planning (IT
Operations), two personal items for the COO. Invitees get Calendar
notifications.

## 6. Presentation sequence

Run `npm run seed:demo -- --refresh --apply` first. Sign in from `/dev/sign-in`.

1. **Kavindu (SG-007)** → *Calendar*: his project and team commitments.
2. *My timesheet* → this week's draft: add the last day's time with **Project** = EduTrack.
3. Submit for approval → *Approval progress* shows EduTrack (Tharushi) and FitPulse (Dinuka) in parallel, then the Department Head.
4. **Tharushi (SG-003)** → *Time approvals* (badge) → Kavindu → only EduTrack details; FitPulse appears only as daily totals → **Approve project hours**.
5. **Dinuka (SG-004)** → Kavindu → **Request changes: FitPulse**, tick one entry, give a reason.
6. **Kavindu** → the bell/notification or *My timesheet* → *Changes requested* panel → **Change** the entry → **Resubmit corrections** (EduTrack stays approved).
7. **Dinuka** → the week shows *Resubmitted* and the corrected entry with its previous values → approve.
8. **Ruwan (SG-002)** → *Whole week (final review)* → project breakdown, PM decisions → **Approve and finalize**.
9. **Kavindu** → the week is *Approved and locked*; history lists every step.
10. **Malsha (SG-203)** → this week's HR draft → submit → *Waiting on Kavin Silve (Department Head)*.
11. **Kavin (SG-014)** → *Time approvals*: Malsha (fresh) and Dilini (overdue) → approve Malsha (or select it and use *Approve selected*).
12. **Kavin** → *My timesheet* → submit his own week → *Waiting on Anura Jayawardena (Senior reviewer)*.
13. **Anura (SG-201)** → Kavin's week → **Approve and finalize**. Show *Done* (Nadeesha) and his own week's *Missing reviewer* issue (unresolved decision).
14. **Dilini (SG-001)** → *Time approvals* → *Waiting on others*: routing issues (Anura's week, Pasan's deactivated PM) as HR oversight.
15. Notifications: any account's Calendar bell lists the approval notifications; each opens the review or the week.

Extra stops if time allows: Nimesha's three-project week (Dinuka approves FIT and CRM separately), Ishara's cross-department week (Nadeesha), Lahiru (IT admin) has no *Time approvals* item, Hiruni's long day (excluded from bulk approval).

## 7. Outstanding business decisions

1. **Who reviews the senior manager's (COO's) own timesheet?** No approved rule; it shows a routing issue and is never auto-approved.
2. **HR exceptions**: HR reviews only policy exceptions, but no exception policy is approved yet (`hrExceptionDailyHours` is off). Confirm with the client, or switch to `EVERY_TIMESHEET` (original backlog).
3. **Overdue deadline**: 2 working days is a proposed default.
4. **Escalation of a PM's own project hours** goes to the PM's *home* Department Head; confirm vs the project's department head.
5. **Setting Department Heads and senior reviewers**: the HR Employees form gives a person the Department Head *role* but doesn't make them the department's head (`Department.headId`), and there is no screen for senior reviewers. The demo seed sets both; a real admin flow is needed.
6. **Marketing project roles**: the project-role list has no marketing roles, so Thilini's role on CAMP is *Role not set*.
