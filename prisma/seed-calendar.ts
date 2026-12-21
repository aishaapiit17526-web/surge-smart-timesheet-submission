/*
 * Calendar DEMONSTRATION data for each developer's OWN database.
 *
 *   npm run seed:calendar                         dry run: reads only, writes nothing
 *   npm run seed:calendar -- --apply              adds the demo commitments
 *   npm run seed:calendar -- --cleanup            dry run of the removal
 *   npm run seed:calendar -- --cleanup --apply    removes everything this script added
 *   npm run seed:calendar -- --refresh --apply    removes, then adds again for the current week
 *
 * Run the team seed first (`npx prisma db seed`): this script uses its people,
 * departments, projects and project teams, and adds Calendar rows only.
 *
 * - All data is fictional. Every row this script adds has an id starting with
 *   "demo-cal-", so it can be found and removed again. Nothing else is ever
 *   changed or deleted: no employees, departments, projects, assignments,
 *   timesheets or commitments that people created in the app.
 * - People and projects are found by employee number, project code and
 *   department name. No database id is hardcoded.
 * - Authority, eligibility, validation and reminder times use the Calendar's own
 *   code (lib/calendar, server/calendar/scope.ts), so the data follows the same
 *   rules as the app. Anything the current data does not allow is skipped and
 *   reported, never forced.
 * - Safe to run many times: ids are deterministic, and a commitment that is
 *   already there is left alone (with its participants, reminders and
 *   notifications). Use --refresh to rebuild it for the current week.
 * - Weeks follow the Timesheet sample data in prisma/seed.ts: the demonstration
 *   week is the current week (Asia/Colombo), plus the week before and the two
 *   weeks after. --week=YYYY-MM-DD pins another Monday (2026-12-14 reproduces
 *   the original demonstration dataset).
 * - Refuses production (NODE_ENV=production or VERCEL). Writing to a database
 *   that is not on this computer needs --target=<endpoint id>, which the dry
 *   run prints, to confirm it is your own development database.
 *
 * Other options: --report=file.md (full preview), --holidays=YYYY-MM-DD,...
 * (more days to keep free), --company-grant (see COMPANY_ORGANISER), --now=ISO.
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  canCreate,
  dhMayAssign,
  isProjectManagerOf,
  type ActorContext,
  type Category,
} from "@/lib/calendar/permissions";
import { DEFAULT_KIND, type CommitmentKind } from "@/lib/calendar/kinds";
import { reminderFireAt } from "@/lib/calendar/reminders";
import {
  addDaysToKey,
  colomboDateKey,
  colomboLocalToUtc,
  formatColomboTime,
  formatShortDate,
  formatShortDateTime,
  formatTimeRange,
  type DateKey,
} from "@/lib/calendar/time";
import { validateCommitment } from "@/lib/calendar/validation";
import {
  TIME_ZONE,
  isValidDate,
  localDateTime,
  mondayOf,
} from "@/lib/timesheet/week";
import { eligiblePeople } from "@/server/calendar/scope";

/* ───────────────────────────── arguments and safety ───────────────────────────── */

const KNOWN_FLAGS = [
  "apply",
  "cleanup",
  "refresh",
  "week",
  "now",
  "holidays",
  "report",
  "target",
  "company-grant",
  "help",
];
const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, "").split("=");
    return [k, v.length ? v.join("=") : "true"] as const;
  }),
);
function refuse(message: string): never {
  console.error(`REFUSED: ${message}`);
  process.exit(1);
}
if (args.has("help")) {
  console.log(
    "Usage: npm run seed:calendar -- [--apply] [--cleanup | --refresh] [--week=YYYY-MM-DD] [--report=file.md] [--target=<endpoint id>] [--company-grant] [--holidays=YYYY-MM-DD,...]",
  );
  process.exit(0);
}
const unknown = [...args.keys()].filter((k) => !KNOWN_FLAGS.includes(k));
if (unknown.length) refuse(`unknown option(s): ${unknown.join(", ")}`);

const APPLY = args.has("apply");
const CLEANUP = args.has("cleanup");
const REFRESH = args.has("refresh");
const COMPANY_GRANT = args.has("company-grant");
if (CLEANUP && REFRESH) refuse("use either --cleanup or --refresh.");
const NOW = args.has("now") ? new Date(args.get("now")!) : new Date();
if (Number.isNaN(NOW.getTime())) refuse("--now is not a valid date.");

if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
  refuse("development-only script (production environment detected).");
}
if (!process.env.DATABASE_URL) {
  refuse("DATABASE_URL is not set. Put your own database in .env first.");
}
let dbUrl: URL;
try {
  dbUrl = new URL(process.env.DATABASE_URL);
} catch {
  refuse("DATABASE_URL is not a valid connection string.");
}
const isLocal = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(
  dbUrl.hostname,
);
/** First label of the host, e.g. Neon's "ep-quiet-sun-123456" (not a secret). */
const endpoint = dbUrl.hostname.split(".")[0].replace(/-pooler$/, "");
const targetHint = isLocal ? "" : ` --target=${endpoint}`;
if (APPLY && !isLocal && args.get("target") !== endpoint) {
  refuse(
    `writing needs confirmation that this is your own development database.\n` +
      `  DATABASE_URL points at endpoint "${endpoint}".\n` +
      `  If that is YOUR development branch (never the shared or production one), run again with --target=${endpoint}`,
  );
}

const PREFIX = "demo-cal-";
const GRANT_PREFIX = `${PREFIX}grant-`;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/* ───────────────────────────── dates ───────────────────────────── */

// Same anchor as the Timesheet sample data in prisma/seed.ts: the Monday of
// the current Asia/Colombo week ("weeksAgo 0").
const { today: TODAY } = localDateTime(TIME_ZONE, NOW);
const WEEK_ARG = args.get("week");
if (WEEK_ARG && (!isValidDate(WEEK_ARG) || mondayOf(WEEK_ARG) !== WEEK_ARG)) {
  refuse("--week must be a Monday, written YYYY-MM-DD.");
}
const BASE: DateKey = WEEK_ARG ?? mondayOf(TODAY);
const HOLIDAYS = new Map<DateKey, string>();
for (const y of new Set([
  +BASE.slice(0, 4),
  +addDaysToKey(BASE, 21).slice(0, 4),
]))
  HOLIDAYS.set(`${y}-12-25`, "Christmas Day");
for (const d of (args.get("holidays") ?? "").split(",").filter(Boolean)) {
  if (!isValidDate(d)) refuse(`--holidays: ${d} is not a YYYY-MM-DD date.`);
  HOLIDAYS.set(d, "Holiday (from --holidays)");
}
/** History starts two weeks before the base week: nothing is dated earlier. */
const TIMELINE_START = colomboLocalToUtc(addDaysToKey(BASE, -14), "09:00");

type Week = -1 | 0 | 1 | 2;
type Day = 1 | 2 | 3 | 4 | 5;
interface At {
  w: Week;
  d: Day;
  t: string;
}
const dateOf = (w: Week, d: Day): DateKey => addDaysToKey(BASE, w * 7 + d - 1);
const instant = (a: At) => colomboLocalToUtc(dateOf(a.w, a.d), a.t);

/* ───────────────────────────── people (team seed, prisma/seed.ts) ───────────────────────────── */

const DL = "SG-001"; // Dilini Wickramasinghe, HR Executive (Human Resources has no head)
const RU = "SG-002"; // Ruwan Perera, Head of Technology
const TH = "SG-003"; // Tharushi Silva, Project Manager, EduTrack (EDU)
const DI = "SG-004"; // Dinuka Abeysekara, Project Manager, FitPulse (FIT)
const NA = "SG-005"; // Nadeesha Fernando, Head of Design
const SR = "SG-006"; // Sachini Rajapaksha, Software Engineer, EDU Frontend Developer
const KJ = "SG-007"; // Kavindu Jayasuriya, Software Engineer, EDU Backend Developer
const HS = "SG-008"; // Hiruni Senanayake, QA Engineer, EDU
const PW = "SG-009"; // Pasan Wijesinghe, Software Engineer, FIT Full-stack Developer
const NP = "SG-010"; // Nimesha Perera, QA Engineer, FIT QA Engineer
const IM = "SG-011"; // Imesh Fernando, Software Engineer (no project)
const RS = "SG-012"; // Ravindu Silva, DevOps Engineer (no project)
const IG = "SG-013"; // Ishara Gunawardena, UI/UX Designer, Design (no project)

/**
 * Company commitments need an active CalendarCompanyGrant (only an IT Admin can
 * grant one). Without it the four company events are skipped. --company-grant
 * adds a demo grant for this person, recorded as given by the database's first
 * active IT Admin; with no IT Admin it adds nothing.
 */
const COMPANY_ORGANISER = DL;

/* ───────────────────────────── the plan ───────────────────────────── */

type Scope = "EDU" | "FIT" | "Technology" | "Design";
type Change =
  | {
      type: "rescheduled";
      from: { w: Week; d: Day; s: string; e: string };
      at: At;
    }
  | { type: "updated"; at: At; before: { location: string } }
  | { type: "cancelled"; at: At };
interface Item {
  key: string;
  cat: Category;
  scope?: Scope;
  org: string;
  w: Week;
  d: Day;
  s: string;
  e: string;
  title: string;
  about: string;
  objective?: string;
  outcome?: string;
  location?: string;
  /** Employee numbers, "ALL" (whole company) or "GROUP" (whole project team) */
  with?: readonly string[] | "ALL" | "GROUP";
  /** false: the organiser coordinates without attending */
  self?: boolean;
  declined?: readonly string[];
  pending?: readonly string[];
  rem: readonly number[];
  created?: At;
  change?: Change;
}

const ROOM = "Meeting room – Colombo office";
const TEAMS = "Microsoft Teams";
const CLIENT_CALL = "Microsoft Teams (client call)";
const STUDIO = "Design studio";
const ENG = "Engineering area";
const HR_OFFICE = "HR office";
const DEMO_EVENT = "Fictional demonstration event.";

const PLAN: Item[] = [
  /* ── previous week (Timesheet "weeksAgo 1") ── */
  {
    key: "ru-timesheets-1",
    cat: "PERSONAL",
    org: RU,
    w: -1,
    d: 1,
    s: "09:30",
    e: "10:00",
    title: "Review Submitted Timesheets for Approval",
    about:
      "Review last week's submitted timesheets and approve them or return them with comments.",
    rem: [10],
  },
  {
    key: "fit-renewal-flow",
    cat: "PROJECT",
    scope: "FIT",
    org: DI,
    w: -1,
    d: 1,
    s: "14:00",
    e: "15:00",
    title: "FitPulse – Membership Renewal Workflow Discussion",
    about:
      "Walk through how PulseFit Gyms members renew an expiring membership in the app, including reminders before expiry and what happens after a failed renewal.",
    objective:
      "Agree on the renewal steps and the screens the mobile app needs.",
    outcome:
      "An agreed renewal flow, with open questions listed for PulseFit Gyms.",
    location: ROOM,
    with: [PW, NP],
    rem: [15],
  },
  {
    key: "edu-requirements",
    cat: "PROJECT",
    scope: "EDU",
    org: TH,
    w: -1,
    d: 2,
    s: "10:00",
    e: "11:00",
    title: "EduTrack – Brightpath Academy Requirements Clarification",
    about:
      "Clarify the outstanding requirements for course enrolment and student login with Brightpath Academy before the next sprint starts. Client: Brightpath Academy.",
    objective:
      "Confirm scope and priorities for the course listing and login features.",
    outcome:
      "Updated user stories with acceptance criteria agreed by the client.",
    location: CLIENT_CALL,
    with: [SR, KJ],
    rem: [30],
  },
  {
    key: "is-infosec-material",
    cat: "PERSONAL",
    org: RS,
    w: -1,
    d: 2,
    s: "14:00",
    e: "15:30",
    title: "Prepare Information Security Awareness Material",
    about:
      "Prepare the slides and phishing examples for Thursday's information security awareness session.",
    rem: [15],
  },
  {
    key: "fit-profile-api",
    cat: "PROJECT",
    scope: "FIT",
    org: DI,
    w: -1,
    d: 3,
    s: "11:00",
    e: "11:45",
    title: "FitPulse – Member Profile API Review",
    about:
      "Review the proposed endpoints for viewing and editing a member profile, including validation and the error responses used by the mobile app.",
    objective:
      "Confirm the request and response format before development continues.",
    outcome: "An approved API contract and a list of backend changes.",
    location: ENG,
    with: [PW],
    rem: [15],
  },
  {
    key: "design-system",
    cat: "DEPARTMENT",
    scope: "Design",
    org: NA,
    w: -1,
    d: 3,
    s: "14:00",
    e: "15:00",
    title: "Design System Consistency Review",
    about:
      "Compare the EduTrack and FitPulse screens against the shared design system: colours, typography, buttons and form fields.",
    objective: "Find inconsistent components across both products.",
    outcome: "A prioritised list of component fixes for the next sprint.",
    location: STUDIO,
    with: [IG],
    rem: [15],
  },
  {
    key: "tech-pm-progress",
    cat: "DEPARTMENT",
    scope: "Technology",
    org: RU,
    w: -1,
    d: 4,
    s: "10:00",
    e: "11:00",
    title: "Project Manager Progress Review",
    about:
      "Progress check with the EduTrack and FitPulse project managers covering delivery status, risks and client feedback.",
    objective: "Review sprint progress against plan for both client projects.",
    outcome:
      "Agreed actions for delayed work and any escalations for the Head of Technology.",
    location: ROOM,
    with: [TH, DI],
    rem: [15],
  },
  {
    key: "edu-accessibility",
    cat: "PROJECT",
    scope: "EDU",
    org: TH,
    w: -1,
    d: 4,
    s: "14:00",
    e: "15:00",
    title: "EduTrack – Accessibility Review",
    about:
      "Review the course listing and login pages for keyboard navigation, colour contrast and screen-reader labels.",
    objective:
      "Check the pages against the accessibility checklist agreed with Brightpath Academy.",
    outcome: "Accessibility defects logged with severity and owners.",
    location: STUDIO,
    with: [SR, HS],
    rem: [15],
  },
  {
    key: "co-infosec",
    cat: "COMPANY",
    org: COMPANY_ORGANISER,
    w: -1,
    d: 4,
    s: "15:30",
    e: "16:30",
    title: "Information Security Awareness Session",
    about:
      "Company-wide session on recognising phishing emails, handling client data and reporting security incidents, presented with IT Operations.",
    objective: "Refresh everyone on the information security policy.",
    outcome: `Everyone knows how to report suspicious emails and incidents. ${DEMO_EVENT}`,
    location: "Training room and Microsoft Teams",
    with: "ALL",
    declined: [IG],
    pending: [KJ],
    rem: [15, 1440],
  },
  {
    key: "th-client-status",
    cat: "PERSONAL",
    org: TH,
    w: -1,
    d: 5,
    s: "09:30",
    e: "10:15",
    title: "Prepare Weekly Status Update for Brightpath Academy",
    about:
      "Summarise this week's EduTrack progress, open risks and next steps for the client update email.",
    rem: [15],
  },
  {
    key: "ru-priorities-1",
    cat: "PERSONAL",
    org: RU,
    w: -1,
    d: 5,
    s: "16:00",
    e: "16:30",
    title: "Organise Next Week's Priorities",
    about:
      "Review open engineering items and set next week's priorities across EduTrack and FitPulse.",
    rem: [10],
  },

  /* ── demonstration week (the current week, Timesheet "weeksAgo 0") ── */
  {
    key: "tech-resources",
    cat: "DEPARTMENT",
    scope: "Technology",
    org: RU,
    w: 0,
    d: 1,
    s: "10:00",
    e: "10:45",
    title: "Weekly Engineering Resource Allocation",
    about:
      "Weekly check on engineering capacity across EduTrack and FitPulse, including shared developers who work on both projects.",
    objective:
      "Balance developer time between the two client projects this week.",
    outcome:
      "Confirmed allocation for shared team members and any changes to sprint scope.",
    location: ROOM,
    with: [TH, DI],
    rem: [15],
  },
  {
    key: "edu-course-ui",
    cat: "PROJECT",
    scope: "EDU",
    org: TH,
    w: 0,
    d: 1,
    s: "11:30",
    e: "12:15",
    title: "EduTrack – Course Listing UI Review",
    about:
      "Review the course listing screen built last week: filters, course cards and the empty state.",
    objective:
      "Confirm the screen matches the approved design and Brightpath Academy's requirements.",
    outcome:
      "Final UI changes agreed and assigned before the sprint demonstration.",
    location: STUDIO,
    with: [SR, KJ],
    rem: [15],
  },
  {
    // Human Resources has no department head in the team seed, so this HR
    // coordination item is Dilini's own (personal) work block.
    key: "hr-timesheet-check",
    cat: "PERSONAL",
    org: DL,
    w: 0,
    d: 1,
    s: "14:00",
    e: "14:30",
    title: "Weekly Timesheet Compliance Review",
    about:
      "Check which employees have not submitted last week's timesheet and which submitted timesheets are still waiting for approval.",
    objective: "Identify missing or late timesheets.",
    outcome: "Reminders sent to employees and approvers where needed.",
    location: HR_OFFICE,
    rem: [10],
  },
  {
    key: "fit-profile-criteria",
    cat: "PROJECT",
    scope: "FIT",
    org: DI,
    w: 0,
    d: 1,
    s: "15:30",
    e: "16:15",
    title: "FitPulse – Profile Editing Acceptance Criteria Review",
    about:
      "Review the acceptance criteria for editing a member profile, including photo upload, phone number validation and saving changes.",
    objective:
      "Agree testable acceptance criteria for the profile editing stories.",
    outcome: "Acceptance criteria approved by development, QA and design.",
    location: ROOM,
    with: [PW, NP],
    rem: [15],
  },
  {
    key: "fit-payment-failure",
    cat: "PROJECT",
    scope: "FIT",
    org: DI,
    w: 0,
    d: 2,
    s: "10:00",
    e: "11:00",
    title: "FitPulse – Payment Failure Defect Investigation",
    about:
      "Investigate the defect where some membership payments show as failed in the app although the payment gateway confirmed them.",
    objective: "Reproduce the issue and find the root cause.",
    outcome: "Root cause identified and a fix assigned with a target date.",
    location: ENG,
    with: [PW, NP],
    rem: [10],
  },
  {
    key: "is-joiner-laptops",
    cat: "PERSONAL",
    org: RS,
    w: 0,
    d: 2,
    s: "10:00",
    e: "11:30",
    title: "Prepare Laptops and Accounts for January Joiners",
    about:
      "Set up laptops, email accounts and access requests for the employees joining in January.",
    rem: [15],
  },
  {
    key: "edu-login-flow",
    cat: "PROJECT",
    scope: "EDU",
    org: TH,
    w: 0,
    d: 2,
    s: "11:00",
    e: "11:30",
    title: "EduTrack – Student Login Flow Walkthrough",
    about:
      "Walk through the new student login page from sign-in to the course dashboard, including the forgotten-password path.",
    objective: "Check the flow end to end before validation testing starts.",
    outcome: "Agreed fixes for the login page.",
    location: TEAMS,
    with: [SR, KJ],
    rem: [10],
  },
  {
    key: "tech-dependencies",
    cat: "DEPARTMENT",
    scope: "Technology",
    org: RU,
    w: 0,
    d: 2,
    s: "14:00",
    e: "15:00",
    title: "Cross-Project Dependency Review",
    about:
      "Review components and people shared by EduTrack and FitPulse, such as the authentication library and shared developers.",
    objective: "Identify dependencies that could delay either project.",
    outcome: "A dependency list with owners and agreed handling.",
    location: ROOM,
    with: [TH, DI],
    rem: [15],
  },
  {
    key: "di-pull-requests",
    cat: "PERSONAL",
    org: DI,
    w: 0,
    d: 2,
    s: "15:30",
    e: "16:30",
    title: "Review Pending Pull Requests",
    about:
      "Review open FitPulse pull requests, starting with the payment integration changes.",
    rem: [10],
  },
  {
    key: "sa-appointment",
    cat: "PERSONAL",
    org: PW,
    w: 0,
    d: 2,
    s: "15:30",
    e: "16:30",
    title: "Personal Appointment",
    about: "Personal appointment.",
    rem: [30],
  },
  {
    key: "design-prototype",
    cat: "DEPARTMENT",
    scope: "Design",
    org: NA,
    w: 0,
    d: 3,
    s: "10:00",
    e: "11:00",
    title: "Prototype Feedback Session",
    about:
      "Review the latest EduTrack and FitPulse prototypes and the feedback collected from the project teams.",
    objective: "Decide which feedback goes into the next design iteration.",
    outcome: "An updated prototype task list for the design team.",
    location: STUDIO,
    with: [IG],
    rem: [15],
  },
  {
    key: "dl-onboarding-docs",
    cat: "PERSONAL",
    org: DL,
    w: 0,
    d: 3,
    s: "10:00",
    e: "11:30",
    title: "Prepare Employee Onboarding Documents",
    about:
      "Prepare offer letters, policy acknowledgements and the first-week schedule for January joiners.",
    rem: [15],
  },
  {
    key: "edu-login-validation",
    cat: "PROJECT",
    scope: "EDU",
    org: TH,
    w: 0,
    d: 3,
    s: "11:30",
    e: "12:15",
    title: "EduTrack – Student Login Validation Review",
    about:
      "Review the outstanding login validation scenarios identified during sprint testing. Confirm expected behaviour for invalid credentials and agree on the remaining fixes before the client demonstration. Client: Brightpath Academy.",
    objective: "Confirm the expected behaviour for each failed-login scenario.",
    outcome:
      "Finalise acceptance criteria and assign outstanding actions to the relevant project members.",
    location: TEAMS,
    with: [SR, KJ, HS],
    rem: [15],
  },
  {
    key: "edu-sprint-planning",
    cat: "PROJECT",
    scope: "EDU",
    org: TH,
    w: 0,
    d: 3,
    s: "14:00",
    e: "15:00",
    title: "EduTrack – Learning Portal Sprint Planning",
    about:
      "Plan the next EduTrack sprint: student login fixes, course enrolment and the actions from the accessibility review.",
    objective: "Agree the sprint goal and the stories the team commits to.",
    outcome: "Sprint backlog agreed with estimates and owners.",
    location: ROOM,
    with: "GROUP",
    rem: [15],
  },
  {
    key: "an-development",
    cat: "PERSONAL",
    org: DL,
    w: 0,
    d: 3,
    s: "15:00",
    e: "16:30",
    title: "Complete Professional Development Session",
    about: "Online course module on people analytics for HR reporting.",
    rem: [15],
  },
  {
    key: "th-demo-notes",
    cat: "PERSONAL",
    org: TH,
    w: 0,
    d: 4,
    s: "09:30",
    e: "10:30",
    title: "Prepare Client Demonstration Notes",
    about:
      "Prepare the talking points and demo script for the next Brightpath Academy sprint demonstration.",
    rem: [15],
  },
  {
    key: "fit-payment-review",
    cat: "PROJECT",
    scope: "FIT",
    org: DI,
    w: 0,
    d: 4,
    s: "09:30",
    e: "10:30",
    title: "FitPulse – Payment Integration Code Review",
    about:
      "Review the payment integration pull request: gateway callbacks, retry handling and how failed payments are shown to members.",
    objective: "Approve the changes or agree the fixes needed before merging.",
    outcome: "Pull request approved, or returned with a clear list of changes.",
    location: TEAMS,
    with: [PW],
    rem: [10],
    change: {
      type: "updated",
      at: { w: 0, d: 3, t: "16:00" },
      before: { location: ENG },
    },
  },
  {
    key: "ma-accessibility-focus",
    cat: "PERSONAL",
    org: IG,
    w: 0,
    d: 4,
    s: "09:30",
    e: "12:00",
    title: "Focus Time – Course Page Accessibility Updates",
    about:
      "Update the EduTrack course page designs with the actions from the accessibility review.",
    rem: [10],
  },
  {
    key: "hr-onboarding",
    cat: "PERSONAL",
    org: DL,
    w: 0,
    d: 4,
    s: "10:00",
    e: "10:45",
    title: "Employee Onboarding Coordination",
    about:
      "Coordinate the onboarding plan for January joiners with IT Operations and the hiring managers.",
    objective: "Confirm start dates, equipment and first-week sessions.",
    outcome: "A complete onboarding checklist for each new joiner.",
    location: HR_OFFICE,
    rem: [15],
  },
  {
    key: "fit-standup",
    cat: "PROJECT",
    scope: "FIT",
    org: DI,
    w: 0,
    d: 4,
    s: "11:00",
    e: "11:30",
    title: "FitPulse – Daily Stand-up",
    about:
      "Daily stand-up for the FitPulse team: progress since yesterday, today's plan and blockers.",
    objective: "Keep the sprint on track and raise blockers early.",
    outcome: "Each blocker has an owner for follow-up.",
    location: TEAMS,
    with: [PW, NP],
    rem: [10],
  },
  {
    key: "ch-prototype",
    cat: "PERSONAL",
    org: IG,
    w: 0,
    d: 4,
    s: "13:30",
    e: "15:30",
    title: "Prepare FitPulse Prototype for the PulseFit Demonstration",
    about:
      "Update the clickable prototype for the membership renewal and profile editing screens.",
    rem: [15],
  },
  {
    key: "na-design-feedback",
    cat: "PERSONAL",
    org: NA,
    w: 0,
    d: 4,
    s: "14:00",
    e: "15:00",
    title: "Review Design Feedback",
    about:
      "Go through the project managers' comments on the latest EduTrack and FitPulse designs.",
    rem: [15],
  },
  {
    key: "hi-development",
    cat: "PERSONAL",
    org: NP,
    w: 0,
    d: 4,
    s: "14:00",
    e: "15:30",
    title: "Complete Professional Development Session",
    about: "Online training module on mobile test automation.",
    rem: [15],
  },
  {
    key: "tech-delivery-risk",
    cat: "DEPARTMENT",
    scope: "Technology",
    org: RU,
    w: 0,
    d: 4,
    s: "15:00",
    e: "16:00",
    title: "Technical Delivery Risk Assessment",
    about:
      "Assess delivery risks for both client projects before the year-end period, including holiday cover and release dates.",
    objective: "Rate each risk and agree how to reduce it.",
    outcome: "An updated risk register with owners and mitigation actions.",
    location: ROOM,
    with: [TH, DI],
    rem: [15],
    change: {
      type: "rescheduled",
      from: { w: 0, d: 3, s: "15:30", e: "16:30" },
      at: { w: 0, d: 2, t: "16:30" },
    },
  },
  {
    key: "ks-documentation",
    cat: "PERSONAL",
    org: SR,
    w: 0,
    d: 5,
    s: "09:30",
    e: "11:30",
    title: "Focus Time – Technical Documentation",
    about:
      "Document the member profile API and the login validation rules in the project wikis.",
    rem: [10],
  },
  {
    key: "th-sprint-report",
    cat: "PERSONAL",
    org: TH,
    w: 0,
    d: 5,
    s: "09:30",
    e: "10:30",
    title: "Prepare Sprint Progress Report",
    about:
      "Prepare the EduTrack sprint progress report for the Head of Technology and Brightpath Academy.",
    rem: [15],
  },
  {
    key: "design-resources",
    cat: "DEPARTMENT",
    scope: "Design",
    org: NA,
    w: 0,
    d: 5,
    s: "10:00",
    e: "10:45",
    title: "Design Resource Planning",
    about:
      "Plan design work for both client projects over the holiday period and early January.",
    objective: "Match design capacity to project deadlines.",
    outcome: "Design allocation agreed, including leave cover.",
    location: STUDIO,
    with: [IG],
    rem: [10],
  },
  {
    key: "fit-regression",
    cat: "PROJECT",
    scope: "FIT",
    org: DI,
    w: 0,
    d: 5,
    s: "11:00",
    e: "12:30",
    title: "FitPulse – Mobile Application Regression Testing",
    about:
      "Run the regression suite on the Android and iOS test devices after the payment and profile changes.",
    objective:
      "Confirm existing features still work before the next release candidate.",
    outcome: "Regression results recorded and defects logged.",
    location: ENG,
    with: [PW, NP],
    rem: [15],
  },
  {
    key: "edu-demo-prep",
    cat: "PROJECT",
    scope: "EDU",
    org: TH,
    w: 0,
    d: 5,
    s: "14:00",
    e: "14:45",
    title: "EduTrack – Sprint Demonstration Preparation",
    about:
      "Prepare the demo environment and the walkthrough order for the Brightpath Academy sprint demonstration.",
    objective: "Make sure every demo story works on the demo environment.",
    outcome: "Demo script and test accounts ready.",
    location: ROOM,
    with: [SR, KJ, HS],
    rem: [15],
  },
  {
    key: "co-town-hall",
    cat: "COMPANY",
    org: COMPANY_ORGANISER,
    w: 0,
    d: 5,
    s: "15:00",
    e: "16:00",
    title: "Surge Global Monthly Town Hall",
    about:
      "Monthly company update covering project highlights, new joiners and plans for the holiday period.",
    objective: "Share company news and recognise team achievements.",
    outcome: `Everyone knows the priorities and the holiday schedule. ${DEMO_EVENT}`,
    location: "Main hall and Microsoft Teams",
    with: "ALL",
    pending: [IG],
    rem: [15, 1440],
  },
  {
    key: "ru-priorities-0",
    cat: "PERSONAL",
    org: RU,
    w: 0,
    d: 5,
    s: "16:15",
    e: "16:45",
    title: "Organise Next Week's Priorities",
    about:
      "Review open engineering items and set next week's priorities across EduTrack and FitPulse.",
    rem: [10],
  },
  {
    key: "ks-timesheet",
    cat: "PERSONAL",
    org: SR,
    w: 0,
    d: 5,
    s: "16:30",
    e: "16:45",
    title: "Review Weekly Timesheet Before Submission",
    about:
      "Check this week's EduTrack and FitPulse entries and meeting time before submitting the timesheet.",
    rem: [10],
  },
  {
    key: "sa-timesheet",
    cat: "PERSONAL",
    org: PW,
    w: 0,
    d: 5,
    s: "16:30",
    e: "16:45",
    title: "Review Weekly Timesheet Before Submission",
    about:
      "Check this week's FitPulse entries before submitting the timesheet.",
    rem: [10],
  },

  /* ── next week ── */
  {
    key: "ru-timesheets-2",
    cat: "PERSONAL",
    org: RU,
    w: 1,
    d: 1,
    s: "09:15",
    e: "09:45",
    title: "Review Submitted Timesheets for Approval",
    about:
      "Review last week's submitted timesheets and approve them or return them with comments.",
    rem: [10],
  },
  {
    key: "fit-client-demo-prep",
    cat: "PROJECT",
    scope: "FIT",
    org: DI,
    w: 1,
    d: 1,
    s: "11:00",
    e: "11:45",
    title: "FitPulse – PulseFit Gyms Demonstration Preparation",
    about:
      "Prepare the demonstration of the profile editing and membership renewal features for PulseFit Gyms. Client: PulseFit Gyms.",
    objective: "Agree the demo flow and who presents each part.",
    outcome: "Demo plan and test data ready for the client session.",
    location: ROOM,
    with: [PW, NP],
    rem: [15],
    created: { w: 0, d: 4, t: "12:00" },
  },
  {
    key: "fit-retrospective",
    cat: "PROJECT",
    scope: "FIT",
    org: DI,
    w: 1,
    d: 1,
    s: "14:00",
    e: "15:00",
    title: "FitPulse – Sprint Retrospective",
    about:
      "Look back at the sprint: what went well, what slowed the team down and what to change next sprint.",
    objective: "Agree improvements for the next sprint.",
    outcome: "Two or three improvement actions with owners.",
    location: ROOM,
    with: "GROUP",
    declined: [NP],
    rem: [15],
  },
  {
    key: "edu-client-feedback",
    cat: "PROJECT",
    scope: "EDU",
    org: TH,
    w: 1,
    d: 1,
    s: "15:30",
    e: "16:30",
    title: "EduTrack – Brightpath Academy Client Feedback Review",
    about:
      "Review Brightpath Academy's feedback on the sprint demonstration and agree how to handle each item. Client: Brightpath Academy.",
    objective:
      "Sort the client feedback into fixes, changes and future requests.",
    outcome: "A client-approved list of follow-up items for the next sprint.",
    location: CLIENT_CALL,
    with: [SR, KJ],
    pending: [KJ],
    rem: [15],
    created: { w: 0, d: 1, t: "16:00" },
    change: {
      type: "rescheduled",
      from: { w: 1, d: 1, s: "11:00", e: "12:00" },
      at: { w: 0, d: 3, t: "10:00" },
    },
  },
  {
    key: "tech-quality",
    cat: "DEPARTMENT",
    scope: "Technology",
    org: RU,
    w: 1,
    d: 2,
    s: "10:00",
    e: "11:00",
    title: "Engineering Quality Review",
    about:
      "Review code review turnaround, automated test coverage and defects found after release on both client projects.",
    objective: "Spot quality trends across EduTrack and FitPulse.",
    outcome: "Agreed quality targets for January.",
    location: ROOM,
    with: [SR, NP, HS],
    pending: [HS],
    rem: [15],
  },
  {
    key: "edu-uat-prep",
    cat: "PROJECT",
    scope: "EDU",
    org: TH,
    w: 1,
    d: 2,
    s: "11:15",
    e: "12:15",
    title: "EduTrack – User Acceptance Testing Preparation",
    about:
      "Prepare the UAT plan for Brightpath Academy: test scenarios, test accounts and the schedule for the client's testers.",
    objective:
      "Have everything ready for the client's acceptance testing in January.",
    outcome: "UAT plan and test data shared with Brightpath Academy.",
    location: ROOM,
    with: [HS, KJ],
    rem: [15],
  },
  {
    key: "design-accessibility",
    cat: "DEPARTMENT",
    scope: "Design",
    org: NA,
    w: 1,
    d: 2,
    s: "14:00",
    e: "15:30",
    title: "Accessibility and Usability Review",
    about:
      "Workshop reviewing both products against accessibility guidelines and the usability findings from recent testing.",
    objective:
      "Agree design changes that improve accessibility and ease of use.",
    outcome: "Prioritised design changes for EduTrack and FitPulse.",
    location: STUDIO,
    with: [IG],
    rem: [15],
  },
  {
    key: "co-knowledge-sharing",
    cat: "COMPANY",
    org: COMPANY_ORGANISER,
    w: 1,
    d: 2,
    s: "15:45",
    e: "16:45",
    title:
      "Knowledge-Sharing Session: Lessons from the EduTrack Login Redesign",
    about:
      "The EduTrack team shares what they learned redesigning student login: validation rules, accessibility fixes and the testing approach.",
    objective: "Share practices that other project teams can reuse.",
    outcome: `Reusable practices recorded in the knowledge base. ${DEMO_EVENT}`,
    location: "Training room and Microsoft Teams",
    with: [RU, TH, DI, SR, KJ, HS, PW, NP, IM, RS, NA, IG],
    declined: [DI],
    pending: [RU, NA, PW, NP, IM],
    rem: [15, 1440],
  },
  {
    key: "edu-demo-dry-run",
    cat: "PROJECT",
    scope: "EDU",
    org: TH,
    w: 1,
    d: 4,
    s: "10:00",
    e: "11:00",
    title: "EduTrack – Sprint Demonstration Dry Run",
    about:
      "Full rehearsal of the next Brightpath Academy sprint demonstration.",
    objective: "Find problems in the demo before the client sees it.",
    outcome: "A final demo running order.",
    location: ROOM,
    with: [SR, KJ, HS],
    pending: [HS],
    rem: [15],
    created: { w: 0, d: 1, t: "15:00" },
    change: { type: "cancelled", at: { w: 0, d: 5, t: "09:00" } },
  },

  /* ── the week after ── */
  {
    key: "fit-release-readiness",
    cat: "PROJECT",
    scope: "FIT",
    org: RU,
    self: false,
    w: 2,
    d: 1,
    s: "10:00",
    e: "11:00",
    title: "FitPulse – Release Readiness Assessment",
    about:
      "Assess whether the FitPulse release candidate is ready: open defects, regression results, app store submission and the rollback plan. Scheduled by the Head of Technology.",
    objective: "Make a go or no-go recommendation for the release.",
    outcome: "A release decision, with any conditions recorded.",
    location: ROOM,
    with: [DI, PW, NP],
    pending: [PW],
    rem: [30, 1440],
  },
  {
    key: "design-handover",
    cat: "DEPARTMENT",
    scope: "Design",
    org: NA,
    w: 2,
    d: 1,
    s: "14:00",
    e: "15:00",
    title: "Developer Handover Preparation",
    about:
      "Prepare final design files, specifications and assets for developers ahead of the January sprints.",
    objective:
      "Give developers everything they need to build the next screens.",
    outcome: "Handover packages complete for both projects.",
    location: STUDIO,
    with: [IG],
    rem: [15],
  },
  {
    key: "tech-capacity",
    cat: "DEPARTMENT",
    scope: "Technology",
    org: RU,
    w: 2,
    d: 2,
    s: "10:00",
    e: "11:30",
    title: "Next Sprint Capacity Planning",
    about:
      "Workshop to plan January sprint capacity, taking leave, public holidays and shared developers into account.",
    objective: "Confirm realistic sprint capacity for each project.",
    outcome: "A capacity plan for the first January sprints.",
    location: ROOM,
    with: [TH, DI],
    pending: [DI],
    rem: [15, 1440],
  },
  {
    key: "edu-release-readiness",
    cat: "PROJECT",
    scope: "EDU",
    org: TH,
    w: 2,
    d: 2,
    s: "14:00",
    e: "15:00",
    title: "EduTrack – Release Readiness Review",
    about:
      "Review whether the EduTrack release is ready for Brightpath Academy's acceptance testing: open defects, test results and deployment steps.",
    objective: "Confirm the release can move to user acceptance testing.",
    outcome: "Release checklist signed off, or a list of blockers with owners.",
    location: ROOM,
    with: "GROUP",
    pending: [KJ],
    rem: [30, 1440],
  },
  {
    key: "hr-training",
    cat: "PERSONAL",
    org: DL,
    w: 2,
    d: 2,
    s: "14:00",
    e: "14:45",
    title: "Internal Training Coordination",
    about:
      "Plan the internal training calendar for the first quarter, including induction and information security refreshers.",
    objective: "Agree training dates and trainers.",
    outcome: "A first-quarter training calendar ready to publish.",
    location: HR_OFFICE,
    rem: [15],
  },
  {
    key: "fit-post-release",
    cat: "PROJECT",
    scope: "FIT",
    org: DI,
    w: 2,
    d: 3,
    s: "10:00",
    e: "10:45",
    title: "FitPulse – Post-Release Issue Review",
    about:
      "Review issues reported by PulseFit Gyms members after the release and decide which need a hotfix. Client: PulseFit Gyms.",
    objective: "Triage post-release issues by impact.",
    outcome: "A hotfix list agreed with the client contact.",
    location: TEAMS,
    with: [PW, NP],
    pending: [NP],
    rem: [15],
  },
  {
    key: "hr-record-check",
    cat: "PERSONAL",
    org: DL,
    w: 2,
    d: 3,
    s: "11:00",
    e: "12:00",
    title: "Employee Record Verification",
    about:
      "Verify employee records before year end: job titles, departments, employment types and project assignments.",
    objective: "Make sure HR records are accurate for the new year.",
    outcome: "A corrections list sent to the relevant managers.",
    location: HR_OFFICE,
    rem: [15],
  },
  {
    key: "co-year-end",
    cat: "COMPANY",
    org: COMPANY_ORGANISER,
    w: 2,
    d: 3,
    s: "15:30",
    e: "17:00",
    title: "Year-End Employee Gathering",
    about:
      "An informal year-end get-together with light refreshments to celebrate the year's work.",
    objective: "Recognise this year's achievements across all teams.",
    outcome: `A relaxed close to the year for everyone. ${DEMO_EVENT}`,
    location: "Office terrace",
    with: "ALL",
    declined: [HS],
    pending: [RU, NA, PW, KJ, RS, IG],
    rem: [30, 1440],
  },
  {
    key: "dl-january-onboarding",
    cat: "PERSONAL",
    org: DL,
    w: 2,
    d: 4,
    s: "10:00",
    e: "11:00",
    title: "Prepare January Onboarding Schedule",
    about:
      "Finalise the first-week schedule and welcome pack for the January joiners.",
    rem: [15],
  },
  {
    key: "ks-priorities",
    cat: "PERSONAL",
    org: SR,
    w: 2,
    d: 4,
    s: "15:00",
    e: "15:30",
    title: "Organise Next Week's Priorities",
    about:
      "Plan next week's EduTrack and FitPulse tasks after the holiday period.",
    rem: [10],
  },
];

/**
 * Commitment kind of each demonstration commitment, from what it is actually
 * for (category and kind are independent). Anything not listed is a MEETING.
 * - REMINDER: short personal prompts for a recurring task, e.g. "Review
 *   Submitted Timesheets for Approval" (approve or return last week's
 *   timesheets). The app has no due date behind it, so it is not a DEADLINE.
 * - FOCUS: individual work time (preparing, reviewing, documenting, testing).
 * - LEARNING: training modules and knowledge-sharing sessions.
 * No demonstration commitment is a DEADLINE or LEAVE. "Personal Appointment"
 * stays MEETING: nothing says it is leave, so it is not classified as LEAVE.
 */
const KINDS: Record<string, CommitmentKind> = {
  "ru-timesheets-1": "REMINDER",
  "ru-timesheets-2": "REMINDER",
  "ks-timesheet": "REMINDER",
  "sa-timesheet": "REMINDER",
  "is-infosec-material": "FOCUS",
  "th-client-status": "FOCUS",
  "ru-priorities-0": "FOCUS",
  "ru-priorities-1": "FOCUS",
  "ks-priorities": "FOCUS",
  "hr-timesheet-check": "FOCUS",
  "is-joiner-laptops": "FOCUS",
  "di-pull-requests": "FOCUS",
  "dl-onboarding-docs": "FOCUS",
  "th-demo-notes": "FOCUS",
  "ma-accessibility-focus": "FOCUS",
  "ch-prototype": "FOCUS",
  "na-design-feedback": "FOCUS",
  "ks-documentation": "FOCUS",
  "th-sprint-report": "FOCUS",
  "hr-training": "FOCUS",
  "hr-record-check": "FOCUS",
  "dl-january-onboarding": "FOCUS",
  "fit-regression": "FOCUS",
  "an-development": "LEARNING",
  "hi-development": "LEARNING",
  "co-infosec": "LEARNING",
  "co-knowledge-sharing": "LEARNING",
};
const kindOf = (i: Item): CommitmentKind => KINDS[i.key] ?? DEFAULT_KIND;

/* ───────────────────────────── helpers ───────────────────────────── */

const digest = (...parts: (string | number)[]) =>
  createHash("sha1").update(parts.join("|")).digest();
/** Deterministic number in [min, max] */
const pick = (min: number, max: number, ...parts: (string | number)[]) =>
  min + (digest(...parts).readUInt32BE(0) % (max - min + 1));
const hid = (kind: string, ...parts: (string | number)[]) =>
  `${PREFIX}${kind}-${digest(kind, ...parts)
    .toString("hex")
    .slice(0, 16)}`;
const cidOf = (key: string) => `${PREFIX}${key}`;
const toMin = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);
const clampPast = (t: number, slackMin: number) =>
  Math.min(t, NOW.getTime() - slackMin * MIN);
const whenText = (s: Date, e: Date) =>
  `${formatShortDateTime(s)} – ${formatTimeRange(s, e, false).split(" – ")[1]}`;

/** Personal testing records that must never be part of the shared demo data. */
const TEST_MARKERS = [
  /test 01/i,
  /\[dev-aisha test\]/i,
  /caltest/i,
  /\(test\)/i,
];

function checkPlan() {
  const keys = new Set<string>();
  const problems: string[] = [];
  for (const key of Object.keys(KINDS))
    if (!PLAN.some((i) => i.key === key))
      problems.push(`${key}: kind given for a commitment that is not planned`);
  const slot = (where: string, d: Day, s: string, e: string) => {
    const [a, b] = [toMin(s), toMin(e)];
    if (d < 1 || d > 5) problems.push(`${where}: weekend`);
    if (a < 9 * 60 || b > 17 * 60 || b <= a)
      problems.push(`${where}: outside 09:00–17:00`);
    if (a < 13 * 60 + 30 && b > 12 * 60 + 30)
      problems.push(`${where}: overlaps lunch`);
  };
  for (const i of PLAN) {
    if (keys.has(i.key) || !/^[a-z0-9-]{1,40}$/.test(i.key))
      problems.push(`${i.key}: bad or duplicate key`);
    keys.add(i.key);
    slot(i.key, i.d, i.s, i.e);
    if (i.change?.type === "rescheduled")
      slot(
        `${i.key} (original)`,
        i.change.from.d,
        i.change.from.s,
        i.change.from.e,
      );
    if ((i.cat === "PERSONAL") !== !i.with)
      problems.push(`${i.key}: personal commitments have no invitees`);
    const people = [
      i.org,
      ...(Array.isArray(i.with) ? (i.with as readonly string[]) : []),
      ...(i.declined ?? []),
      ...(i.pending ?? []),
    ];
    for (const no of people)
      if (!/^SG-\d{3}$/.test(no))
        problems.push(`${i.key}: ${no} is not a team seed employee number`);
    if (Array.isArray(i.with)) {
      const list = i.with as readonly string[];
      if (list.includes(i.org))
        problems.push(`${i.key}: the organiser is listed as an invitee`);
      for (const no of [...(i.declined ?? []), ...(i.pending ?? [])])
        if (!list.includes(no))
          problems.push(`${i.key}: ${no} has a response but is not invited`);
    }
    const text = [i.title, i.about, i.objective, i.outcome, i.location].join(
      " ",
    );
    if (TEST_MARKERS.some((r) => r.test(text)))
      problems.push(`${i.key}: looks like a personal testing record`);
  }
  if (problems.length)
    refuse(`the plan is invalid:\n  ${problems.join("\n  ")}`);
}

/* ───────────────────────────── the data model ───────────────────────────── */

interface Emp {
  id: string;
  no: string;
  name: string;
  title: string;
  role: string;
  deptId: string;
  active: boolean;
}
interface Dept {
  id: string;
  name: string;
  headId: string | null;
}
interface Proj {
  id: string;
  code: string;
  name: string;
  client: string | null;
  deptId: string;
  managerId: string;
  active: boolean;
}
interface Res {
  commitmentId: string;
  employeeId: string;
  start: number;
  end: number;
  title: string;
  category: string;
  existing: boolean;
}
interface ExistingDemo {
  title: string;
  start: number;
  end: number;
  createdById: string;
  status: string;
  people: string[];
}
interface Model {
  byNo: Map<string, Emp>;
  byId: Map<string, Emp>;
  depts: Dept[];
  projs: Proj[];
  asgs: { projectId: string; employeeId: string; role: string | null }[];
  grants: Set<string>;
  demoGrant: boolean;
  itAdmin: Emp | null;
  reservations: Res[];
  existingDemo: Map<string, ExistingDemo>;
}

const WINDOW_START = colomboLocalToUtc(addDaysToKey(BASE, -7), "00:00");
const WINDOW_END = colomboLocalToUtc(addDaysToKey(BASE, 21), "00:00");

/** Reads everything the plan depends on. With ignoreDemo, as if cleanup had run. */
async function loadModel(ignoreDemo: boolean): Promise<Model> {
  const [emps, depts, projs, asgs, grants, parts, demo] = await Promise.all([
    prisma.employeeProfile.findMany({
      select: {
        id: true,
        employeeNo: true,
        fullName: true,
        jobTitle: true,
        systemRole: true,
        departmentId: true,
        isActive: true,
      },
    }),
    prisma.department.findMany({
      select: { id: true, name: true, headId: true },
    }),
    prisma.project.findMany({
      select: {
        id: true,
        code: true,
        name: true,
        clientName: true,
        departmentId: true,
        managerId: true,
        isActive: true,
      },
    }),
    prisma.projectAssignment.findMany({
      select: { projectId: true, employeeId: true, projectRole: true },
    }),
    prisma.calendarCompanyGrant.findMany({
      where: { revokedAt: null },
      select: { id: true, employeeId: true },
    }),
    prisma.commitmentParticipant.findMany({
      where: {
        removedAt: null,
        status: { not: "DECLINED" },
        commitment: {
          status: "ACTIVE",
          startsAt: { lt: WINDOW_END },
          endsAt: { gt: WINDOW_START },
          OR: [{ allDay: false }, { reservesWholeDay: true }],
        },
      },
      select: {
        employeeId: true,
        commitment: {
          select: {
            id: true,
            startsAt: true,
            endsAt: true,
            title: true,
            category: true,
          },
        },
      },
    }),
    prisma.commitment.findMany({
      where: { id: { startsWith: PREFIX } },
      select: {
        id: true,
        title: true,
        startsAt: true,
        endsAt: true,
        createdById: true,
        status: true,
        participants: {
          where: { removedAt: null },
          select: { employeeId: true },
        },
      },
    }),
  ]);
  const activeGrants = grants.filter(
    (g) => !(ignoreDemo && g.id.startsWith(GRANT_PREFIX)),
  );
  const m: Model = {
    byNo: new Map(),
    byId: new Map(),
    depts: depts.map((d) => ({ id: d.id, name: d.name, headId: d.headId })),
    projs: projs.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      client: p.clientName,
      deptId: p.departmentId,
      managerId: p.managerId,
      active: p.isActive,
    })),
    asgs: asgs.map((a) => ({
      projectId: a.projectId,
      employeeId: a.employeeId,
      role: a.projectRole,
    })),
    grants: new Set(activeGrants.map((g) => g.employeeId)),
    demoGrant: activeGrants.some((g) => g.id.startsWith(GRANT_PREFIX)),
    itAdmin: null,
    reservations: parts
      .filter((p) => !(ignoreDemo && p.commitment.id.startsWith(PREFIX)))
      .map((p) => ({
        commitmentId: p.commitment.id,
        employeeId: p.employeeId,
        start: p.commitment.startsAt.getTime(),
        end: p.commitment.endsAt.getTime(),
        title: p.commitment.title,
        category: p.commitment.category,
        existing: !p.commitment.id.startsWith(PREFIX),
      })),
    existingDemo: new Map(
      ignoreDemo
        ? []
        : demo.map((d) => [
            d.id,
            {
              title: d.title,
              start: d.startsAt.getTime(),
              end: d.endsAt.getTime(),
              createdById: d.createdById,
              status: d.status,
              people: d.participants.map((p) => p.employeeId).sort(),
            },
          ]),
    ),
  };
  for (const e of emps) {
    const emp: Emp = {
      id: e.id,
      no: e.employeeNo,
      name: e.fullName,
      title: e.jobTitle,
      role: e.systemRole,
      deptId: e.departmentId,
      active: e.isActive,
    };
    m.byNo.set(emp.no, emp);
    m.byId.set(emp.id, emp);
  }
  m.itAdmin =
    [...m.byId.values()]
      .filter((e) => e.role === "IT_ADMIN" && e.active)
      .sort((a, b) => a.no.localeCompare(b.no))[0] ?? null;
  return m;
}

/** --company-grant, in memory: returns what applying would do. */
function planCompanyGrant(m: Model): string[] {
  const organiser = m.byNo.get(COMPANY_ORGANISER);
  if (!organiser || !organiser.active) return [];
  if (m.grants.has(organiser.id)) return [];
  if (!COMPANY_GRANT)
    return [
      `${organiser.name} (${COMPANY_ORGANISER}) has no company commitment authority, so the company events are skipped. Add --company-grant to give a demo grant (needs an active IT Admin as the grantor).`,
    ];
  if (!m.itAdmin)
    return [
      `--company-grant: there is no active IT Admin to record as the grantor, so no grant is added and the company events are skipped.`,
    ];
  m.grants.add(organiser.id);
  m.demoGrant = true;
  return [
    `--company-grant: a demo grant for ${organiser.name}, granted by ${m.itAdmin.name} (${m.itAdmin.no}).`,
  ];
}

function actorOf(m: Model, e: Emp): ActorContext {
  const headed = m.depts.find((d) => d.headId === e.id) ?? null;
  const active = m.projs.filter((p) => p.active);
  return {
    employeeId: e.id,
    departmentId: e.deptId,
    isActive: e.active,
    managedProjectIds: active
      .filter((p) => p.managerId === e.id)
      .map((p) => p.id),
    headedDepartmentId: headed?.id ?? null,
    headedDeptProjectIds: headed
      ? active.filter((p) => p.deptId === headed.id).map((p) => p.id)
      : [],
    memberProjectIds: m.asgs
      .filter(
        (a) =>
          a.employeeId === e.id && active.some((p) => p.id === a.projectId),
      )
      .map((a) => a.projectId),
    hasCompanyAuthority: m.grants.has(e.id),
  };
}

/** Same rules as eligiblePeople() in server/calendar/scope.ts, on the in-memory model. */
function eligibleIds(
  m: Model,
  actor: ActorContext,
  cat: Category,
  scopeId: string | null,
): string[] {
  const active = (id: string) => m.byId.get(id)?.active === true;
  if (cat === "PROJECT" && scopeId) {
    const p = m.projs.find((x) => x.id === scopeId);
    if (!p || !p.active) return [];
    const people = m.asgs
      .filter((a) => a.projectId === p.id && active(a.employeeId))
      .map((a) => a.employeeId);
    if (active(p.managerId) && !people.includes(p.managerId))
      people.push(p.managerId);
    if (isProjectManagerOf(actor, p.id)) return people;
    const facts = {
      id: p.id,
      departmentId: p.deptId,
      managerId: p.managerId,
      isActive: p.active,
    };
    return people.filter((id) =>
      dhMayAssign(actor, facts, {
        employeeId: id,
        departmentId: m.byId.get(id)!.deptId,
      }),
    );
  }
  if (cat === "DEPARTMENT" && scopeId)
    return [...m.byId.values()]
      .filter((e) => e.active && e.deptId === scopeId)
      .map((e) => e.id);
  if (cat === "COMPANY")
    return [...m.byId.values()].filter((e) => e.active).map((e) => e.id);
  return [];
}

/** Creator (while authorised) and the project's PM: who hears about responses. */
function managersOf(
  m: Model,
  cat: Category,
  creator: Emp,
  proj: Proj | null,
  deptId: string | null,
): string[] {
  const ids = new Set<string>();
  if (proj?.active && m.byId.get(proj.managerId)?.active)
    ids.add(proj.managerId);
  const headOf = m.depts.find((d) => d.headId === creator.id)?.id ?? null;
  const ok =
    cat === "COMPANY"
      ? m.grants.has(creator.id)
      : cat === "DEPARTMENT"
        ? headOf === deptId
        : cat === "PROJECT"
          ? !!proj?.active &&
            (proj.managerId === creator.id || headOf === proj.deptId)
          : false;
  if (ok && creator.active) ids.add(creator.id);
  return [...ids];
}

/* ───────────────────────────── building one commitment ───────────────────────────── */

type PStatus = "PENDING" | "ACCEPTED" | "DECLINED";
type NType =
  | "ASSIGNED"
  | "ACCEPTED"
  | "DECLINED"
  | "REMINDER"
  | "RESCHEDULED"
  | "UPDATED"
  | "CANCELLED";
interface Note {
  id: string;
  recipientId: string;
  type: NType;
  title: string;
  body: string;
  dedupeKey: string | null;
  createdAt: Date;
  readAt: Date | null;
}
interface Built {
  item: Item;
  id: string;
  org: Emp;
  scopeId: string | null;
  scopeLabel: string;
  proj: Proj | null;
  start: Date;
  end: Date;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  status: "ACTIVE" | "CANCELLED";
  cancelledAt: Date | null;
  updatedById: string | null;
  location: string | null;
  description: string;
  wholeGroup: boolean;
  includeSelf: boolean;
  attendees: {
    emp: Emp;
    organiser: boolean;
    status: PStatus;
    respondedAt: Date | null;
  }[];
  rules: {
    id: string;
    offset: number;
    scope: "SHARED" | "INDIVIDUAL";
    employeeId: string | null;
  }[];
  occurrences: {
    id: string;
    employeeId: string;
    fireAt: Date;
    status: "SCHEDULED" | "DELIVERED";
    deliveredAt: Date | null;
  }[];
  notes: Note[];
  dropped: string[];
}
type BuildResult =
  { ok: true; b: Built } | { ok: false; key: string; reason: string };

function build(m: Model, i: Item): BuildResult {
  const fail = (reason: string): BuildResult => ({
    ok: false,
    key: i.key,
    reason,
  });
  const org = m.byNo.get(i.org);
  if (!org) return fail(`organiser ${i.org} does not exist`);
  if (!org.active) return fail(`organiser ${i.org} is inactive`);
  const actor = actorOf(m, org);
  let scopeId: string | null = null;
  let proj: Proj | null = null;
  let scopeLabel = "Private";
  if (i.cat === "PROJECT") {
    proj = m.projs.find((p) => p.code === i.scope) ?? null;
    if (!proj) return fail(`project ${i.scope} not found`);
    scopeId = proj.id;
    scopeLabel = `${proj.name}${proj.client ? ` (${proj.client})` : ""}`;
  } else if (i.cat === "DEPARTMENT") {
    const d = m.depts.find((x) => x.name === i.scope);
    if (!d) return fail(`department ${i.scope} not found`);
    scopeId = d.id;
    scopeLabel = `${d.name} department`;
  } else if (i.cat === "COMPANY") scopeLabel = "Company-wide";
  const decision = canCreate(actor, i.cat, scopeId);
  if (!decision.allowed)
    return fail(
      `${org.name} may not create ${i.cat.toLowerCase()} commitments here (${decision.reason})`,
    );

  // Participants, checked like createCommitment()
  const dropped: string[] = [];
  const eligible =
    i.cat === "PERSONAL" ? [] : eligibleIds(m, actor, i.cat, scopeId);
  const wholeGroup = i.with === "ALL" || i.with === "GROUP";
  let chosen: string[] = [];
  if (wholeGroup) chosen = eligible.filter((id) => id !== org.id);
  else if (Array.isArray(i.with)) {
    for (const no of i.with as readonly string[]) {
      const e = m.byNo.get(no);
      // Missing, inactive or no longer on the team: leave them out, keep the rest
      if (!e || !e.active || !eligible.includes(e.id)) {
        dropped.push(e ? `${e.name} (${no})` : no);
        continue;
      }
      chosen.push(e.id);
    }
  }
  const selfEligible =
    eligible.includes(org.id) ||
    (i.cat === "DEPARTMENT" && actor.headedDepartmentId === scopeId);
  const includeSelf =
    i.cat === "PERSONAL" || (i.self !== false && selfEligible);
  if (i.cat !== "PERSONAL" && chosen.length === 0)
    return fail(
      `no eligible invitees${dropped.length ? ` (not eligible: ${dropped.join(", ")})` : ""}`,
    );

  // Schedule and field validation through the app's own validator
  const date = dateOf(i.w, i.d);
  if (HOLIDAYS.has(date) && i.change?.type !== "cancelled")
    return fail(`${date} is ${HOLIDAYS.get(date)}`);
  const description = [
    i.about,
    i.objective && `Objective: ${i.objective}`,
    i.outcome && `Expected outcome: ${i.outcome}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const parsed = validateCommitment({
    category: i.cat,
    kind: kindOf(i),
    projectId: i.cat === "PROJECT" ? scopeId : null,
    departmentId: i.cat === "DEPARTMENT" ? scopeId : null,
    title: i.title,
    description,
    location: i.location ?? null,
    meetingUrl: null,
    date,
    startTime: i.s,
    endTime: i.e,
    allDay: false,
    reservesWholeDay: false,
    participantIds: chosen,
    wholeGroup,
    includeMyself: includeSelf,
    reminderOffsets: [...i.rem],
  });
  if (!parsed.ok) return fail(`invalid: ${JSON.stringify(parsed.errors)}`);
  const start = colomboLocalToUtc(date, i.s);
  const end = colomboLocalToUtc(date, i.e);

  // Timeline: created some days before; changes and responses after; nothing after "now"
  const leadDays =
    i.cat === "PERSONAL"
      ? pick(1, 2, i.key, "lead")
      : i.cat === "COMPANY"
        ? pick(5, 7, i.key, "lead")
        : pick(3, 6, i.key, "lead");
  const natural = i.created
    ? instant(i.created).getTime()
    : start.getTime() - leadDays * DAY - pick(0, 300, i.key, "min") * MIN;
  const createdAt = new Date(
    Math.max(
      TIMELINE_START.getTime() + HOUR,
      clampPast(natural, pick(60, 1800, i.key, "now")),
    ),
  );
  const ch = i.change;
  const changeAt = ch
    ? new Date(
        Math.max(
          createdAt.getTime() + 30 * MIN,
          clampPast(instant(ch.at).getTime(), 20),
        ),
      )
    : null;
  const firstStart =
    ch?.type === "rescheduled"
      ? colomboLocalToUtc(dateOf(ch.from.w, ch.from.d), ch.from.s)
      : start;
  const firstEnd =
    ch?.type === "rescheduled"
      ? colomboLocalToUtc(dateOf(ch.from.w, ch.from.d), ch.from.e)
      : end;
  if (changeAt && changeAt.getTime() >= firstStart.getTime())
    return fail("the change would happen after the meeting started");
  const status = ch?.type === "cancelled" ? "CANCELLED" : "ACTIVE";
  const id = cidOf(i.key);
  const notes: Note[] = [];
  const recentlyRead = (at: Date, afterMin: number) =>
    at.getTime() < NOW.getTime() - DAY
      ? new Date(Math.min(at.getTime() + afterMin * MIN, NOW.getTime() - MIN))
      : null;
  const note = (
    recipientId: string,
    type: NType,
    title: string,
    body: string,
    at: Date,
    readAt: Date | null,
    dedupeKey: string | null = null,
    seq: string | number = 0,
  ) =>
    notes.push({
      id: hid("n", id, type, recipientId, seq),
      recipientId,
      type,
      title: title.slice(0, 300),
      body: body.slice(0, 1000),
      dedupeKey,
      createdAt: at,
      readAt,
    });

  const attendees: Built["attendees"] = [];
  if (includeSelf)
    attendees.push({
      emp: org,
      organiser: true,
      status: "ACCEPTED",
      respondedAt: createdAt,
    });
  const managers =
    i.cat === "PERSONAL"
      ? []
      : managersOf(
          m,
          i.cat,
          org,
          proj,
          i.cat === "DEPARTMENT" ? scopeId : null,
        );
  const respond = (
    e: Emp,
    response: "ACCEPTED" | "DECLINED",
    after: Date,
    s: Date,
    en: Date,
    seq: number,
  ) => {
    const limit = Math.min(s.getTime() - 5 * MIN, NOW.getTime() - 5 * MIN);
    const at = new Date(
      Math.max(
        after.getTime() + 5 * MIN,
        Math.min(after.getTime() + pick(20, 1200, id, e.no, seq) * MIN, limit),
      ),
    );
    for (const r of managers.filter((x) => x !== e.id))
      note(
        r,
        response,
        `${e.name} ${response === "ACCEPTED" ? "accepted" : "declined"}`,
        `${i.title} on ${whenText(s, en)}.`,
        at,
        recentlyRead(at, 180),
        null,
        `${seq}:${e.id}`, // one notification per responder
      );
    return at;
  };
  for (const eid of chosen) {
    const e = m.byId.get(eid)!;
    const final: PStatus = i.declined?.includes(e.no)
      ? "DECLINED"
      : i.pending?.includes(e.no)
        ? "PENDING"
        : "ACCEPTED";
    let respondedAt: Date | null = null;
    let lastAt = createdAt;
    if (ch?.type === "rescheduled" && final !== "PENDING")
      lastAt = respond(e, "ACCEPTED", createdAt, firstStart, firstEnd, 1);
    if (ch?.type === "rescheduled") lastAt = changeAt!;
    if (final !== "PENDING")
      respondedAt = respond(e, final, lastAt, start, end, 2);
    attendees.push({ emp: e, organiser: false, status: final, respondedAt });
    const assignedRead =
      respondedAt && (!ch || ch.type !== "rescheduled")
        ? respondedAt
        : recentlyRead(createdAt, 240);
    note(
      e.id,
      "ASSIGNED",
      `New commitment: ${i.title}`,
      `${org.name} added you to ${i.title} on ${whenText(firstStart, firstEnd)}. Please accept or decline.`,
      createdAt,
      assignedRead,
    );
  }
  if (ch && changeAt) {
    for (const a of attendees.filter((x) => !x.organiser)) {
      if (ch.type === "rescheduled")
        note(
          a.emp.id,
          "RESCHEDULED",
          `Rescheduled: ${i.title}`,
          `Now ${whenText(start, end)}. Please confirm whether you can attend.`,
          changeAt,
          a.respondedAt ?? recentlyRead(changeAt, 120),
        );
      if (ch.type === "updated")
        note(
          a.emp.id,
          "UPDATED",
          `Updated: ${i.title}`,
          `${org.name} updated the details. Your response is unchanged.`,
          changeAt,
          recentlyRead(changeAt, 120),
        );
      if (ch.type === "cancelled")
        note(
          a.emp.id,
          "CANCELLED",
          `Cancelled: ${i.title}`,
          `${i.title} on ${whenText(start, end)} has been cancelled. The time is free again.`,
          changeAt,
          recentlyRead(changeAt, 60),
        );
    }
  }

  // Reminders: rules, then occurrences per attending person (like syncOccurrences)
  const personal = i.cat === "PERSONAL";
  const rules = i.rem.map((offset) => ({
    id: hid("r", id, offset),
    offset,
    scope: (personal ? "INDIVIDUAL" : "SHARED") as "SHARED" | "INDIVIDUAL",
    employeeId: personal ? org.id : null,
  }));
  const occurrences: Built["occurrences"] = [];
  if (status === "ACTIVE") {
    const scheduledFrom = (
      changeAt && ch?.type === "rescheduled" ? changeAt : createdAt
    ).getTime();
    for (const a of attendees.filter((x) => x.status !== "DECLINED")) {
      const times = new Set(
        i.rem
          .map((o) =>
            reminderFireAt(
              { allDay: false, start, dateKey: date },
              o,
            ).getTime(),
          )
          .filter((t) => t > scheduledFrom),
      );
      for (const t of [...times].sort((a, b) => a - b)) {
        const fireAt = new Date(t);
        const oid = hid("o", id, a.emp.id, t);
        const delivered = t <= NOW.getTime();
        occurrences.push({
          id: oid,
          employeeId: a.emp.id,
          fireAt,
          status: delivered ? "DELIVERED" : "SCHEDULED",
          deliveredAt: delivered ? fireAt : null,
        });
        if (delivered)
          note(
            a.emp.id,
            "REMINDER",
            `Reminder: ${i.title}`,
            `Starts ${formatShortDateTime(start)} (${formatTimeRange(start, end, false)}).`,
            fireAt,
            recentlyRead(fireAt, 10),
            `reminder:${oid}`,
            t,
          );
      }
    }
  }
  return {
    ok: true,
    b: {
      item: i,
      id,
      org,
      scopeId,
      scopeLabel,
      proj,
      start,
      end,
      createdAt,
      updatedAt: changeAt ?? createdAt,
      version: ch?.type === "rescheduled" ? 2 : 1,
      status,
      cancelledAt: ch?.type === "cancelled" ? changeAt : null,
      updatedById: ch ? org.id : null,
      location: i.location ?? null,
      description,
      wholeGroup,
      includeSelf,
      attendees,
      rules,
      occurrences,
      notes,
      dropped,
    },
  };
}

/** In-memory conflict check, the same overlap rule as the Calendar (adjacent times are fine). */
function conflicts(m: Model, b: Built): string[] {
  if (b.status !== "ACTIVE") return [];
  const [s, e] = [b.start.getTime(), b.end.getTime()];
  return b.attendees.flatMap((a) =>
    m.reservations
      .filter(
        (r) =>
          r.employeeId === a.emp.id &&
          r.commitmentId !== b.id &&
          r.start < e &&
          r.end > s,
      )
      .map(
        (r) =>
          `${a.emp.name} is busy (${formatColomboTime(new Date(r.start))}–${formatColomboTime(new Date(r.end))}, ${r.existing ? "existing commitment" : r.title})`,
      ),
  );
}

/** Whether a demo commitment already in the database matches the plan. */
function stateOf(m: Model, b: Built): "new" | "current" | "outdated" {
  const x = m.existingDemo.get(b.id);
  if (!x) return "new";
  const people = b.attendees.map((a) => a.emp.id).sort();
  return x.title === b.item.title &&
    x.start === b.start.getTime() &&
    x.end === b.end.getTime() &&
    x.createdById === b.org.id &&
    x.status === b.status &&
    x.people.join() === people.join()
    ? "current"
    : "outdated";
}

/* ───────────────────────────── writing ───────────────────────────── */

type Tx = Prisma.TransactionClient;

async function applyCompanyGrant(m: Model) {
  const organiser = m.byNo.get(COMPANY_ORGANISER);
  if (!COMPANY_GRANT || !organiser || !m.itAdmin) return;
  await prisma.$transaction(async (tx) => {
    const has = await tx.calendarCompanyGrant.findFirst({
      where: { employeeId: organiser.id, revokedAt: null },
    });
    if (has) return;
    await tx.calendarCompanyGrant.create({
      data: {
        id: `${GRANT_PREFIX}${COMPANY_ORGANISER.toLowerCase()}`,
        employeeId: organiser.id,
        grantedById: m.itAdmin!.id,
        grantedAt: TIMELINE_START,
      },
    });
  });
}

/** Builds the Actor exactly as requireActor() does, from the database. */
async function loadActor(tx: Tx, e: Emp) {
  const [managed, headed, assignments, grant] = await Promise.all([
    tx.project.findMany({
      where: { managerId: e.id, isActive: true },
      select: { id: true },
    }),
    tx.department.findUnique({
      where: { headId: e.id },
      select: {
        id: true,
        projects: { where: { isActive: true }, select: { id: true } },
      },
    }),
    tx.projectAssignment.findMany({
      where: { employeeId: e.id, project: { isActive: true } },
      select: { projectId: true },
    }),
    tx.calendarCompanyGrant.findFirst({
      where: { employeeId: e.id, revokedAt: null },
      select: { id: true },
    }),
  ]);
  const row = await tx.employeeProfile.findUniqueOrThrow({
    where: { id: e.id },
    select: {
      fullName: true,
      systemRole: true,
      departmentId: true,
      isActive: true,
    },
  });
  return {
    employeeId: e.id,
    fullName: row.fullName,
    systemRole: row.systemRole,
    departmentId: row.departmentId,
    isActive: row.isActive,
    managedProjectIds: managed.map((p) => p.id),
    headedDepartmentId: headed?.id ?? null,
    headedDeptProjectIds: headed?.projects.map((p) => p.id) ?? [],
    memberProjectIds: assignments.map((a) => a.projectId),
    hasCompanyAuthority: !!grant,
  };
}

/**
 * Demo commitments added before kinds existed are all MEETING (the migration
 * default). Sets the planned kind on those demo rows only ("demo-cal-" ids),
 * and only while they are still MEETING, so running it again changes nothing.
 */
async function classifyExisting(apply: boolean): Promise<number> {
  let count = 0;
  for (const [key, kind] of Object.entries(KINDS)) {
    const where = { id: cidOf(key), kind: DEFAULT_KIND };
    count += apply
      ? (await prisma.commitment.updateMany({ where, data: { kind } })).count
      : await prisma.commitment.count({ where });
  }
  return count;
}

async function write(b: Built): Promise<"created" | "exists"> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        if (
          await tx.commitment.findUnique({
            where: { id: b.id },
            select: { id: true },
          })
        )
          return "exists";
        const ids = b.attendees.map((a) => a.emp.id);
        for (const id of [...new Set(ids)].sort())
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"calendar:" + id}))`;
        // Re-check authority and eligibility against the database with the app's own code
        const actor = await loadActor(tx, b.org);
        const decision = canCreate(actor, b.item.cat, b.scopeId);
        if (!decision.allowed)
          throw new Error(`${b.item.key}: not authorised (${decision.reason})`);
        if (b.item.cat !== "PERSONAL") {
          const eligible = new Set(
            (await eligiblePeople(actor, b.item.cat, b.scopeId, tx)).map(
              (p) => p.id,
            ),
          );
          const bad = b.attendees.filter(
            (a) => !a.organiser && !eligible.has(a.emp.id),
          );
          if (bad.length)
            throw new Error(
              `${b.item.key}: not eligible: ${bad.map((a) => a.emp.name).join(", ")}`,
            );
        }
        if (b.status === "ACTIVE") {
          const clash = await tx.commitmentParticipant.findFirst({
            where: {
              employeeId: {
                in: b.attendees
                  .filter((a) => a.status !== "DECLINED")
                  .map((a) => a.emp.id),
              },
              removedAt: null,
              status: { not: "DECLINED" },
              commitment: {
                status: "ACTIVE",
                startsAt: { lt: b.end },
                endsAt: { gt: b.start },
                OR: [{ allDay: false }, { reservesWholeDay: true }],
              },
            },
            select: { employee: { select: { fullName: true } } },
          });
          if (clash)
            throw new Error(
              `${b.item.key}: ${clash.employee.fullName} is already booked at that time`,
            );
        }
        await tx.commitment.create({
          data: {
            id: b.id,
            category: b.item.cat,
            kind: kindOf(b.item),
            title: b.item.title,
            description: b.description,
            location: b.location,
            meetingUrl: null,
            allDay: false,
            reservesWholeDay: false,
            startsAt: b.start,
            endsAt: b.end,
            localDate: new Date(`${colomboDateKey(b.start)}T00:00:00.000Z`),
            status: b.status,
            projectId: b.item.cat === "PROJECT" ? b.scopeId : null,
            departmentId: b.item.cat === "DEPARTMENT" ? b.scopeId : null,
            createdById: b.org.id,
            updatedById: b.updatedById,
            cancelledById: b.cancelledAt ? b.org.id : null,
            cancelledAt: b.cancelledAt,
            scheduleVersion: b.version,
            createdAt: b.createdAt,
            updatedAt: b.updatedAt,
          },
        });
        await tx.commitmentParticipant.createMany({
          data: b.attendees.map((a) => ({
            id: hid("p", b.id, a.emp.id),
            commitmentId: b.id,
            employeeId: a.emp.id,
            status: a.status,
            isOrganiser: a.organiser,
            respondedAt: a.respondedAt,
            addedById: b.org.id,
            addedAt: b.createdAt,
          })),
        });
        await tx.reminderRule.createMany({
          data: b.rules.map((r) => ({
            id: r.id,
            commitmentId: b.id,
            scope: r.scope,
            employeeId: r.employeeId,
            offsetMinutes: r.offset,
            createdById: b.org.id,
            createdAt: b.createdAt,
          })),
        });
        if (b.occurrences.length)
          await tx.reminderOccurrence.createMany({
            data: b.occurrences.map((o) => ({
              id: o.id,
              commitmentId: b.id,
              employeeId: o.employeeId,
              fireAt: o.fireAt,
              scheduleVersion: b.version,
              status: o.status,
              deliveredAt: o.deliveredAt,
              createdAt: b.createdAt,
            })),
          });
        if (b.notes.length)
          await tx.calendarNotification.createMany({
            data: b.notes.map((n) => ({
              id: n.id,
              recipientId: n.recipientId,
              type: n.type,
              commitmentId: b.id,
              title: n.title,
              body: n.body,
              dedupeKey: n.dedupeKey,
              readAt: n.readAt,
              createdAt: n.createdAt,
            })),
          });
        return "created";
      },
      { maxWait: 10_000, timeout: 30_000 },
    );
  } catch (error) {
    // Another run created it at the same moment: the primary key stopped a duplicate.
    if ((error as { code?: string }).code === "P2002") return "exists";
    throw error;
  }
}

/** Counts (and with --apply deletes) only rows this script created, plus app notifications about them. */
async function cleanup(write: boolean) {
  const demo = (
    await prisma.commitment.findMany({
      where: { id: { startsWith: PREFIX } },
      select: { id: true },
    })
  ).map((c) => c.id);
  const byDemo = { commitmentId: { in: demo } };
  const notesWhere = {
    OR: [{ id: { startsWith: PREFIX } }, byDemo],
  };
  const counts = {
    commitments: demo.length,
    participants: await prisma.commitmentParticipant.count({ where: byDemo }),
    reminderRules: await prisma.reminderRule.count({ where: byDemo }),
    reminderOccurrences: await prisma.reminderOccurrence.count({
      where: byDemo,
    }),
    notifications: await prisma.calendarNotification.count({
      where: notesWhere,
    }),
    companyGrants: await prisma.calendarCompanyGrant.count({
      where: { id: { startsWith: GRANT_PREFIX } },
    }),
  };
  console.log(
    `${write ? "Removing" : "Would remove"} (demo rows only): ${Object.entries(
      counts,
    )
      .map(([k, v]) => `${v} ${k}`)
      .join(", ")}.`,
  );
  if (!write) return counts;
  await prisma.$transaction([
    prisma.calendarNotification.deleteMany({ where: notesWhere }),
    prisma.reminderOccurrence.deleteMany({ where: byDemo }),
    prisma.reminderRule.deleteMany({ where: byDemo }),
    prisma.commitmentParticipant.deleteMany({ where: byDemo }),
    prisma.commitment.deleteMany({ where: { id: { in: demo } } }),
    prisma.calendarCompanyGrant.deleteMany({
      where: { id: { startsWith: GRANT_PREFIX } },
    }),
  ]);
  return counts;
}

/** Rows this script owns that are in the database now (also proves there are no duplicates). */
async function databaseCounts() {
  const byDemo = { commitmentId: { startsWith: PREFIX } };
  const [commitments, participants, rules, occurrences, notifications, dup] =
    await Promise.all([
      prisma.commitment.count({ where: { id: { startsWith: PREFIX } } }),
      prisma.commitmentParticipant.count({ where: byDemo }),
      prisma.reminderRule.count({ where: byDemo }),
      prisma.reminderOccurrence.count({ where: byDemo }),
      prisma.calendarNotification.count({ where: byDemo }),
      prisma.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM (
          SELECT 1 FROM "Commitment"
          WHERE id LIKE 'demo-cal-%'
          GROUP BY title, "startsAt", "createdById"
          HAVING count(*) > 1
        ) d`,
    ]);
  return {
    commitments,
    participants,
    rules,
    occurrences,
    notifications,
    duplicateCommitments: Number(dup[0]?.n ?? 0),
  };
}

/* ───────────────────────────── Timesheet cross-check (read-only) ───────────────────────────── */

interface TsWeek {
  no: string;
  weekStart: DateKey;
  status: string;
  entries: number;
  outlook: { date: DateKey; start: string; end: string; title: string }[];
}

/** The Timesheet sample weeks of the same people in the same weeks, if the Timesheet tables are up to date. */
async function loadTimesheets(): Promise<TsWeek[] | string> {
  try {
    const rows = await prisma.timesheet.findMany({
      where: {
        weekStart: {
          in: [addDaysToKey(BASE, -7), BASE].map(
            (d) => new Date(`${d}T00:00:00.000Z`),
          ),
        },
      },
      select: {
        weekStart: true,
        status: true,
        employee: { select: { employeeNo: true } },
        entries: {
          select: {
            date: true,
            startTime: true,
            endTime: true,
            title: true,
            source: true,
          },
        },
      },
    });
    return rows.map((r) => ({
      no: r.employee.employeeNo,
      weekStart: r.weekStart.toISOString().slice(0, 10),
      status: r.status,
      entries: r.entries.length,
      outlook: r.entries
        .filter((e) => e.source === "OUTLOOK" && e.startTime && e.endTime)
        .map((e) => ({
          date: e.date.toISOString().slice(0, 10),
          start: e.startTime!,
          end: e.endTime!,
          title: e.title,
        }))
        .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)),
    }));
  } catch {
    return "Timesheet tables could not be read (is the database on the team's latest migrations?).";
  }
}

/* ───────────────────────────── preview report ───────────────────────────── */

const deptName = (m: Model, id: string) =>
  m.depts.find((d) => d.id === id)?.name ?? "?";

function report(
  m: Model,
  built: Built[],
  skipped: { key: string; reason: string }[],
  notes: string[],
  timesheets: TsWeek[] | string,
): string {
  const L: string[] = [];
  const people = [...m.byId.values()].sort((a, b) => a.no.localeCompare(b.no));
  const roleOf = (e: Emp) => {
    const parts = [e.role];
    const d = m.depts.find((x) => x.headId === e.id);
    if (d) parts.push(`head of ${d.name}`);
    for (const p of m.projs.filter((x) => x.managerId === e.id))
      parts.push(`PM ${p.code}`);
    if (m.grants.has(e.id)) parts.push("company grant");
    return parts.join(", ");
  };
  L.push(`# Calendar demonstration data – dry-run preview`, "");
  L.push(
    `Weeks from ${addDaysToKey(BASE, -7)} to ${addDaysToKey(BASE, 18)} (demonstration week ${BASE}${WEEK_ARG ? ", from --week" : ", the current week, as in the Timesheet sample data"}). Computed for ${formatShortDateTime(NOW)} Colombo time. Nothing was written.`,
    "",
  );
  L.push(
    "## 1. Employees and roles (read from the database)",
    "",
    "| No. | Name | Job title | Department | Calendar authority | Status |",
    "|---|---|---|---|---|---|",
  );
  for (const e of people)
    L.push(
      `| ${e.no} | ${e.name} | ${e.title} | ${deptName(m, e.deptId)} | ${roleOf(e)} | ${e.active ? "Active" : "Inactive"} |`,
    );
  L.push(
    "",
    "## 2. Departments and projects",
    "",
    "| Department | Head | Members |",
    "|---|---|---|",
  );
  for (const d of m.depts)
    L.push(
      `| ${d.name} | ${d.headId ? m.byId.get(d.headId)?.name : "none"} | ${people.filter((e) => e.deptId === d.id).length} |`,
    );
  L.push(
    "",
    "| Project | Client | Department | Project manager | Team | Status |",
    "|---|---|---|---|---|---|",
  );
  for (const p of m.projs)
    L.push(
      `| ${p.code} – ${p.name} | ${p.client ?? "-"} | ${deptName(m, p.deptId)} | ${m.byId.get(p.managerId)?.name} | ${m.asgs
        .filter((a) => a.projectId === p.id && a.employeeId !== p.managerId)
        .map(
          (a) =>
            `${m.byId.get(a.employeeId)?.name} (${a.role ?? "role not set"})`,
        )
        .join(", ")} | ${p.active ? "Active" : "Inactive"} |`,
    );
  L.push("", "## 3. Notes", "");
  for (const n of notes) L.push(`- ${n}`);
  if (!notes.length) L.push("- None.");
  if (skipped.length) {
    L.push("", "### Skipped commitments", "");
    for (const s of skipped) L.push(`- \`${s.key}\`: ${s.reason}`);
  }
  const byCat = (c: string) => built.filter((b) => b.item.cat === c).length;
  L.push(
    "",
    "## 4. Commitments by category",
    "",
    "| Category | Count |",
    "|---|---|",
  );
  for (const c of ["PERSONAL", "PROJECT", "DEPARTMENT", "COMPANY"])
    L.push(`| ${c} | ${byCat(c)} |`);
  L.push(
    `| **Total** | **${built.length}** (${built.filter((b) => b.status === "CANCELLED").length} cancelled, ${built.filter((b) => b.version > 1).length} rescheduled, ${built.filter((b) => b.item.change?.type === "updated").length} updated) |`,
  );
  const inWeek = (b: Built, w: number) =>
    b.start.getTime() >=
      colomboLocalToUtc(addDaysToKey(BASE, w * 7), "00:00").getTime() &&
    b.start.getTime() <
      colomboLocalToUtc(addDaysToKey(BASE, w * 7 + 7), "00:00").getTime();
  L.push(
    "",
    "## 5. Commitments by employee",
    "",
    "| Employee | Organises | Attends (4 weeks) | Attends (demo week) | Declined | Pending |",
    "|---|---|---|---|---|---|",
  );
  for (const e of people.filter((x) => x.active)) {
    const att = built.flatMap((b) =>
      b.attendees.filter((a) => a.emp.id === e.id).map((a) => ({ b, a })),
    );
    L.push(
      `| ${e.name} | ${built.filter((b) => b.org.id === e.id).length} | ${att.filter((x) => x.a.status !== "DECLINED").length} | ${att.filter((x) => x.a.status !== "DECLINED" && inWeek(x.b, 0)).length} | ${att.filter((x) => x.a.status === "DECLINED").length} | ${att.filter((x) => x.a.status === "PENDING").length} |`,
    );
  }
  L.push(
    "",
    `## 6. Demonstration week, Monday to Friday (${addDaysToKey(BASE, 0)} to ${addDaysToKey(BASE, 4)})`,
    "",
    "Times are Asia/Colombo. ★ = organiser, (pending) / (declined) = invitation status, ✕ = cancelled, 🔒 = private personal commitment.",
    "",
  );
  for (const e of people.filter((x) => x.active)) {
    L.push(
      `### ${e.name} – ${e.title}, ${deptName(m, e.deptId)}`,
      "",
      "| Day | Commitments |",
      "|---|---|",
    );
    for (let d = 0; d < 5; d++) {
      const key = addDaysToKey(BASE, d);
      const rows = built
        .filter((b) => colomboDateKey(b.start) === key)
        .flatMap((b) =>
          b.attendees.filter((a) => a.emp.id === e.id).map((a) => ({ b, a })),
        )
        .sort((x, y) => x.b.start.getTime() - y.b.start.getTime())
        .map(
          ({ b, a }) =>
            `${formatColomboTime(b.start)}–${formatColomboTime(b.end)} ${b.item.cat === "PERSONAL" ? "🔒 " : ""}${b.status === "CANCELLED" ? "✕ " : ""}${b.item.title}${a.organiser ? " ★" : ""}${a.status !== "ACCEPTED" ? ` (${a.status.toLowerCase()})` : ""}`,
        );
      const existing = m.reservations
        .filter(
          (r) =>
            r.existing &&
            r.employeeId === e.id &&
            colomboDateKey(new Date(r.start)) === key,
        )
        .map(
          (r) =>
            `${formatColomboTime(new Date(r.start))}–${formatColomboTime(new Date(r.end))} existing ${r.category === "PERSONAL" ? "personal commitment (kept)" : `"${r.title}" (kept)`}`,
        );
      L.push(
        `| ${formatShortDate(colomboLocalToUtc(key, "12:00"))} | ${[...existing, ...rows].join("<br>") || "Free for focused work"} |`,
      );
    }
    L.push("");
  }
  const notesAll = built.flatMap((b) => b.notes);
  const occ = built.flatMap((b) => b.occurrences);
  L.push(
    "## 7. Reminders and notifications",
    "",
    "| Notification type | Total | Read | Unread |",
    "|---|---|---|---|",
  );
  for (const t of [
    "ASSIGNED",
    "ACCEPTED",
    "DECLINED",
    "RESCHEDULED",
    "UPDATED",
    "CANCELLED",
    "REMINDER",
  ]) {
    const n = notesAll.filter((x) => x.type === t);
    L.push(
      `| ${t} | ${n.length} | ${n.filter((x) => x.readAt).length} | ${n.filter((x) => !x.readAt).length} |`,
    );
  }
  L.push(
    `| **Total** | **${notesAll.length}** | ${notesAll.filter((x) => x.readAt).length} | ${notesAll.filter((x) => !x.readAt).length} |`,
    "",
  );
  const offsets = new Map<number, number>();
  for (const b of built)
    for (const r of b.rules)
      offsets.set(r.offset, (offsets.get(r.offset) ?? 0) + 1);
  L.push(
    `Reminder rules: ${[...offsets]
      .sort((a, b) => a[0] - b[0])
      .map(([o, c]) => `${o === 1440 ? "1 day" : `${o} min`} × ${c}`)
      .join(", ")}.`,
    `Reminder deliveries: ${occ.filter((o) => o.status === "DELIVERED").length} already delivered (before now), ${occ.filter((o) => o.status === "SCHEDULED").length} scheduled for later. Declined people and cancelled commitments get none.`,
    "",
  );
  L.push("## 8. Timesheet cross-check (same people, same weeks)", "");
  if (typeof timesheets === "string") L.push(timesheets, "");
  else if (!timesheets.length)
    L.push(
      "No Timesheet sample weeks found for these weeks. Run `npx prisma db seed` first to see both together.",
      "",
    );
  else {
    L.push(
      "Outlook rows in the Timesheet are logged meeting time. An overlap with a commitment is listed so it can be checked; nothing is changed.",
      "",
      "| Employee | Week | Timesheet | Entries | Outlook meetings | Overlapping commitments |",
      "|---|---|---|---|---|---|",
    );
    for (const t of [...timesheets].sort((a, b) =>
      (a.no + a.weekStart).localeCompare(b.no + b.weekStart),
    )) {
      const e = m.byNo.get(t.no);
      const overlaps = t.outlook.flatMap((o) => {
        const [s, en] = [
          colomboLocalToUtc(o.date, o.start).getTime(),
          colomboLocalToUtc(o.date, o.end).getTime(),
        ];
        return built
          .filter(
            (b) =>
              b.status === "ACTIVE" &&
              b.start.getTime() < en &&
              b.end.getTime() > s &&
              b.attendees.some(
                (a) => a.emp.no === t.no && a.status !== "DECLINED",
              ),
          )
          .map((b) => `${o.date} ${b.item.title} vs "${o.title}"`);
      });
      L.push(
        `| ${e?.name ?? t.no} | ${t.weekStart} | ${t.status} | ${t.entries} | ${t.outlook.map((o) => `${o.date} ${o.start}–${o.end} ${o.title}`).join("<br>") || "-"} | ${overlaps.join("<br>") || "none"} |`,
      );
    }
    L.push("");
  }
  L.push(
    "## Appendix – all commitments",
    "",
    "| Date | Time | Title | Category | Scope | Organiser | Invitees |",
    "|---|---|---|---|---|---|---|",
  );
  for (const b of [...built].sort(
    (x, y) => x.start.getTime() - y.start.getTime(),
  )) {
    const inv = b.attendees
      .filter((a) => !a.organiser)
      .map(
        (a) =>
          `${a.emp.name}${a.status !== "ACCEPTED" ? ` (${a.status.toLowerCase()})` : ""}`,
      )
      .join(", ");
    L.push(
      `| ${formatShortDate(b.start)} | ${formatTimeRange(b.start, b.end, false)} | ${b.status === "CANCELLED" ? "✕ " : ""}${b.item.title}${b.version > 1 ? " (rescheduled)" : ""}${b.item.change?.type === "updated" ? " (updated)" : ""} | ${b.item.cat} | ${b.scopeLabel} | ${b.org.name}${b.includeSelf ? "" : " (not attending)"} | ${b.item.cat === "PERSONAL" ? "private" : inv} |`,
    );
  }
  return L.join("\n") + "\n";
}

/* ───────────────────────────── main ───────────────────────────── */

async function plan(m: Model) {
  const notes = planCompanyGrant(m);
  const built: Built[] = [];
  const skipped: { key: string; reason: string }[] = [];
  for (const item of PLAN) {
    const r = build(m, item);
    if (!r.ok) {
      skipped.push({ key: r.key, reason: r.reason });
      continue;
    }
    const clash = conflicts(m, r.b);
    if (clash.length) {
      skipped.push({ key: item.key, reason: `conflict: ${clash.join("; ")}` });
      continue;
    }
    if (r.b.dropped.length)
      notes.push(
        `\`${item.key}\`: left out (not on the team or inactive): ${r.b.dropped.join(", ")}`,
      );
    built.push(r.b);
    if (r.b.status === "ACTIVE")
      for (const a of r.b.attendees.filter((x) => x.status !== "DECLINED"))
        m.reservations.push({
          commitmentId: r.b.id,
          employeeId: a.emp.id,
          start: r.b.start.getTime(),
          end: r.b.end.getTime(),
          title: item.title,
          category: item.cat,
          existing: false,
        });
  }
  // Every generated row needs its own id, or a duplicate would be refused mid-write.
  const rowIds = built.flatMap((b) => [
    ...b.attendees.map((a) => hid("p", b.id, a.emp.id)),
    ...b.rules.map((r) => r.id),
    ...b.occurrences.map((o) => o.id),
    ...b.notes.map((n) => n.id),
  ]);
  if (new Set(rowIds).size !== rowIds.length)
    refuse("the plan generates duplicate row ids.");
  return { built, skipped, notes };
}

async function main() {
  checkPlan();
  const mode = APPLY ? "WRITING" : "DRY RUN (read-only, nothing is written)";
  const action = CLEANUP ? "cleanup" : REFRESH ? "refresh" : "seed";
  console.log(
    `Calendar demo ${action}: ${mode}. Database: ${isLocal ? "local" : `endpoint ${endpoint}`}. Demonstration week: ${BASE} to ${addDaysToKey(BASE, 4)}.`,
  );
  if (CLEANUP) {
    await cleanup(APPLY);
    if (APPLY) console.log("Left in the database:", await databaseCounts());
    else
      console.log(
        `To remove them: npm run seed:calendar -- --cleanup --apply${targetHint}`,
      );
    return;
  }
  if (REFRESH && APPLY) await cleanup(true);
  const m = await loadModel(REFRESH);
  if (REFRESH && !APPLY) await cleanup(false);
  const { built, skipped, notes } = await plan(m);
  const state = new Map(built.map((b) => [b.id, stateOf(m, b)]));
  const count = (s: string) =>
    [...state.values()].filter((x) => x === s).length;
  const byCat = ["PERSONAL", "PROJECT", "DEPARTMENT", "COMPANY"]
    .map(
      (c) =>
        `${built.filter((b) => b.item.cat === c).length} ${c.toLowerCase()}`,
    )
    .join(", ");
  console.log(
    `Planned: ${built.length} of ${PLAN.length} commitments (${byCat}); skipped: ${skipped.length}.`,
  );
  if (!APPLY) {
    const toClassify = await classifyExisting(false);
    if (toClassify)
      console.log(
        `Would set the commitment kind on ${toClassify} existing demo commitments (still MEETING from before kinds existed).`,
      );
  }
  const fresh = built.filter((b) => state.get(b.id) === "new");
  const occ = fresh.flatMap((b) => b.occurrences);
  console.log(
    `${APPLY ? "Adding" : "Would add"}: ${fresh.length} commitments, ${fresh.reduce((n, b) => n + b.attendees.length, 0)} participants, ${fresh.reduce((n, b) => n + b.rules.length, 0)} reminder rules, ${occ.length} reminder deliveries (${occ.filter((o) => o.status === "DELIVERED").length} delivered), ${fresh.reduce((n, b) => n + b.notes.length, 0)} notifications.`,
  );
  console.log(
    `Already in the database: ${count("current")} up to date${count("outdated") ? `, ${count("outdated")} from an older run or another week (kept; use --refresh to rebuild)` : ""}.`,
  );
  for (const s of skipped) console.log(`  skipped ${s.key}: ${s.reason}`);
  for (const n of notes) console.log(`  note: ${n.replace(/`/g, "")}`);
  if (args.has("report")) {
    writeFileSync(
      args.get("report")!,
      report(m, built, skipped, notes, await loadTimesheets()),
      "utf8",
    );
    console.log(`Preview written to ${args.get("report")}`);
  }
  if (!APPLY) {
    console.log(
      `Nothing was written. To write: npm run seed:calendar -- ${REFRESH ? "--refresh " : ""}--apply${targetHint}`,
    );
    return;
  }
  if (m.demoGrant) await applyCompanyGrant(m);
  let created = 0;
  for (const b of fresh) if ((await write(b)) === "created") created += 1;
  console.log(
    `Created ${created} commitments; ${built.length - created} were already there.`,
  );
  const classified = await classifyExisting(true);
  if (classified)
    console.log(
      `Set the commitment kind on ${classified} existing demo commitments.`,
    );
  console.log("Demo rows in the database now:", await databaseCounts());
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
