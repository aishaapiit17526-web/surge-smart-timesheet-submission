/*
 * DEMONSTRATION data for calendar auto-fill on My timesheet, for each
 * developer's OWN database.
 *
 *   npm run seed:calendar-autofill                         dry run: reads only, writes nothing
 *   npm run seed:calendar-autofill -- --apply              adds the demo activities and weeks
 *   npm run seed:calendar-autofill -- --cleanup --apply    removes everything this script added
 *   npm run seed:calendar-autofill -- --refresh --apply    removes, then adds again for this week
 *
 * Run the team seed first (`npx prisma db seed`): its people and projects are
 * found by employee number and project code. All data is fictional.
 *
 * - Every row it adds has an id starting with "demo-autofill-". Nothing else
 *   is changed or deleted. A week that already has a timesheet is left alone.
 * - Safe to run many times: what is already there is skipped.
 * - Dates follow the current week (Asia/Colombo): this week, and the three
 *   weeks before it.
 * - Hours, edits, submissions and decisions go through the app's own code.
 * - Refuses production (NODE_ENV=production or VERCEL). Writing to a database
 *   that is not on this computer needs --target=<endpoint id>, which the dry
 *   run prints, to confirm it is your own development database.
 */
import "dotenv/config";
import type {
  CommitmentCategory,
  CommitmentKind,
  EmployeeProfile,
  ParticipantStatus,
} from "@/generated/prisma/client";
import type { WorkCategory } from "@/lib/calendar/kinds";
import { prisma } from "@/lib/prisma";
import { colomboDayBounds, colomboLocalToUtc } from "@/lib/calendar/time";
import {
  TIME_ZONE,
  addDays,
  localDateTime,
  mondayOf,
  weekRangeLabel,
} from "@/lib/timesheet/week";
import {
  approveSteps,
  requestChanges,
  submitForApproval,
} from "@/server/timesheet-approvals/workflow";
import { decideCalendarItem, syncCalendarWeek } from "@/server/timesheet/calendar-time";
import { saveDraftCell } from "@/server/timesheet/save-cell";

const PREFIX = "demo-autofill-";
const DEVELOPER = "SG-007"; // Kavindu Jayasuriya, on EduTrack and (for the demo) FitPulse
const TESTER = "SG-010"; // Nimesha Perera, on FitPulse

/* ───────────────────────────── arguments and safety ───────────────────────────── */

function refuse(message: string): never {
  console.error(`REFUSED: ${message}`);
  process.exit(1);
}
const args = new Map(
  process.argv.slice(2).map((a) => {
    const [key, value] = a.replace(/^--/, "").split("=");
    return [key, value ?? "true"] as const;
  }),
);
const unknown = [...args.keys()].filter(
  (key) => !["apply", "cleanup", "refresh", "target"].includes(key),
);
if (unknown.length) refuse(`unknown option(s): ${unknown.join(", ")}`);
const APPLY = args.has("apply");
const CLEANUP = args.has("cleanup");
const REFRESH = args.has("refresh");
if (CLEANUP && REFRESH) refuse("use either --cleanup or --refresh.");
if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
  refuse("development-only script (production environment detected).");
}
let host = "";
try {
  host = new URL(process.env.DATABASE_URL ?? "").hostname;
} catch {
  refuse("DATABASE_URL is not set, or is not a valid connection string.");
}
const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(host);
/** First label of the host, e.g. Neon's "ep-quiet-sun-123456" (not a secret) */
const endpoint = host.split(".")[0].replace(/-pooler$/, "");
if (APPLY && !isLocal && args.get("target") !== endpoint) {
  refuse(
    `writing needs confirmation that this is your own development database.\n` +
      `  DATABASE_URL points at endpoint "${endpoint}".\n` +
      `  If that is YOUR development branch (never the shared or production one), run again with --target=${endpoint}`,
  );
}

/* ───────────────────────────── the plan ───────────────────────────── */

const NOW = new Date();
const THIS_WEEK = mondayOf(localDateTime(TIME_ZONE, NOW).today);
const toDbDate = (date: string) => new Date(`${date}T00:00:00Z`);

type Scope = "EDU" | "FIT" | "Technology" | "private" | "work" | "unmarked";
interface Activity {
  key: string;
  who: string;
  weeksAgo: number;
  /** 0 = Monday */
  day: number;
  from: string;
  to: string;
  title: string;
  scope: Scope;
  kind?: CommitmentKind;
  /** Personal work: its activity category, and the project it is for */
  work?: [WorkCategory, "EDU"?];
  where?: string;
  status?: ParticipantStatus;
  cancelled?: boolean;
  allDay?: boolean;
}

const ROOM = "Meeting Room 2, Level 4";
const ONLINE = "Microsoft Teams";

/** One developer's normal week, with every case auto-fill has to handle */
function developerWeek(weeksAgo: number): Activity[] {
  const a = (
    key: string,
    day: number,
    from: string,
    to: string,
    title: string,
    scope: Scope,
    extra: Partial<Activity> = {},
  ): Activity => ({ key, who: DEVELOPER, weeksAgo, day, from, to, title, scope, ...extra });
  return [
    // A repeating meeting: every day is its own commitment
    ...[0, 1, 2, 3, 4].map((day) =>
      a(`standup-${day}`, day, "09:00", "09:15", "EduTrack – Daily Stand-up", "EDU", {
        where: ONLINE,
        // Declined on Thursday
        ...(day === 3 ? { status: "DECLINED" as const } : {}),
      }),
    ),
    a("planning", 0, "10:00", "11:30", "EduTrack – Sprint Planning", "EDU", { where: ROOM }),
    // Personal work the person planned for a project: goes to Development
    a("dev-focus", 0, "15:30", "17:30", "EduTrack Development Focus", "work", {
      kind: "FOCUS",
      work: ["FOCUS", "EDU"],
      where: "Desk",
    }),
    a("tech-sync", 0, "14:00", "15:00", "Technology Department Sync", "Technology", { where: ONLINE }),
    // Two projects at the same time from 10:30 to 11:00: the person chooses
    a("api-design", 1, "10:00", "11:00", "FitPulse – API Design Review", "FIT", { where: ROOM }),
    a("bug-triage", 1, "10:30", "11:30", "EduTrack – Bug Triage", "EDU", { where: ONLINE }),
    a("dentist", 1, "15:00", "16:00", "Dental appointment", "private"),
    // Both on Meeting: 09:30 to 11:00 counts once, 1 h 30 min
    a("guild", 2, "09:30", "10:30", "Backend Guild", "Technology", { where: ONLINE }),
    a("release", 2, "10:00", "11:00", "Release Readiness Check", "Technology", { where: ROOM }),
    a("training", 2, "13:30", "16:00", "Secure Coding Workshop", "Technology", {
      kind: "LEARNING",
      where: "Training Room, Level 2",
    }),
    a("focus", 3, "09:30", "11:30", "Focus Time – Enrolment API", "EDU", { kind: "FOCUS" }),
    a("fit-review", 3, "14:00", "15:00", "FitPulse – Sprint Review", "FIT", { cancelled: true }),
    a("study", 3, "15:00", "16:30", "Study: PostgreSQL Indexing Course", "work", {
      kind: "LEARNING",
      work: ["LEARNING"],
    }),
    a("rehearsal", 4, "10:00", "11:00", "EduTrack – Client Demo Rehearsal", "EDU", {
      where: ROOM,
      status: "PENDING",
    }),
    a("docs", 4, "13:30", "15:00", "Focus Time – Technical Documentation", "work", {
      kind: "FOCUS",
      work: ["DOCUMENTATION", "EDU"],
    }),
    a("invoice", 4, "16:00", "16:15", "Hand in the travel claim", "unmarked", { kind: "REMINDER" }),
    a("gym", 4, "17:30", "18:30", "Gym", "unmarked"),
    ...[0, 1, 2, 3, 4].map((day) => a(`lunch-${day}`, day, "12:30", "13:30", "Lunch", "private")),
  ];
}

/** A shorter week for the tester */
function testerWeek(weeksAgo: number): Activity[] {
  const a = (key: string, day: number, from: string, to: string, title: string, scope: Scope, extra: Partial<Activity> = {}): Activity => ({
    key, who: TESTER, weeksAgo, day, from, to, title, scope, ...extra,
  });
  return [
    a("t-planning", 0, "10:00", "11:00", "FitPulse – Test Planning", "FIT", { where: ROOM }),
    a("t-regression", 1, "09:30", "11:00", "FitPulse – Regression Review", "FIT", { where: ONLINE }),
    a("t-dept", 2, "14:00", "15:00", "Quality Community Meeting", "Technology", { where: ONLINE }),
    a("t-course", 3, "14:00", "16:00", "Study: Mobile Test Automation", "work", { kind: "LEARNING" }),
    a("t-doctor", 4, "09:00", "10:00", "Doctor", "private"),
  ];
}

const ACTIVITIES: Activity[] = [
  ...[0, 1, 2, 3].flatMap(developerWeek),
  ...[0, 1, 2].flatMap(testerWeek),
];

/* ───────────────────────────── adding it ───────────────────────────── */

async function loadPeople() {
  const people = await prisma.employeeProfile.findMany({
    where: { employeeNo: { in: [DEVELOPER, TESTER] }, isActive: true },
    include: { department: { select: { id: true, headId: true } } },
  });
  const projects = await prisma.project.findMany({
    where: { code: { in: ["EDU", "FIT"] }, isActive: true },
    select: { id: true, code: true, name: true, managerId: true },
  });
  const person = (no: string) =>
    people.find((p) => p.employeeNo === no) ??
    refuse(`${no} isn't in this database. Run the team seed first: npx prisma db seed`);
  const project = (code: string) =>
    projects.find((p) => p.code === code) ??
    refuse(`project ${code} isn't in this database. Run the team seed first: npx prisma db seed`);
  return { developer: person(DEVELOPER), tester: person(TESTER), edu: project("EDU"), fit: project("FIT") };
}
type Base = Awaited<ReturnType<typeof loadPeople>>;

const activityId = (a: Activity) => `${PREFIX}${a.who}-${addDays(THIS_WEEK, -7 * a.weeksAgo)}-${a.key}`;

async function addActivities({ developer, tester, edu, fit }: Base) {
  let added = 0;
  for (const a of ACTIVITIES) {
    const id = activityId(a);
    if (await prisma.commitment.findUnique({ where: { id }, select: { id: true } })) continue;
    added += 1;
    if (!APPLY) continue;
    const me = a.who === DEVELOPER ? developer : tester;
    const project = a.scope === "EDU" ? edu : a.scope === "FIT" ? fit : null;
    const category: CommitmentCategory = project
      ? "PROJECT"
      : a.scope === "Technology"
        ? "DEPARTMENT"
        : "PERSONAL";
    const isPersonal = category === "PERSONAL";
    const organiser = project?.managerId ?? (isPersonal ? me.id : (me.department.headId ?? me.id));
    const date = addDays(THIS_WEEK, -7 * a.weeksAgo + a.day);
    const day = colomboDayBounds(date);
    await prisma.commitment.create({
      data: {
        id,
        category,
        kind: a.kind ?? "MEETING",
        countsAsWork: a.scope === "work" ? true : a.scope === "private" ? false : null,
        workCategory: a.work?.[0] ?? null,
        workProjectId: a.work?.[1] ? edu.id : null,
        title: a.title,
        location: a.where ?? null,
        allDay: a.allDay ?? false,
        startsAt: a.allDay ? day.start : colomboLocalToUtc(date, a.from),
        endsAt: a.allDay ? day.end : colomboLocalToUtc(date, a.to),
        localDate: toDbDate(date),
        projectId: project?.id ?? null,
        departmentId: category === "DEPARTMENT" ? me.departmentId : null,
        createdById: organiser,
        ...(a.cancelled
          ? { status: "CANCELLED" as const, cancelledById: organiser, cancelledAt: NOW }
          : {}),
        participants: {
          create: {
            id: `${id}-p`,
            employeeId: me.id,
            status: a.status ?? "ACCEPTED",
            isOrganiser: organiser === me.id,
            respondedAt: a.status === "PENDING" ? null : NOW,
            addedById: organiser,
          },
        },
      },
    });
  }
  console.log(`${APPLY ? "added" : "would add"} ${added} calendar activities (${ACTIVITIES.length - added} already there)`);
}

async function addTasks({ developer, tester, edu, fit }: Base) {
  // The developer works on both projects
  const key = { projectId: fit.id, employeeId: developer.id };
  await prisma.projectAssignment.upsert({
    where: { projectId_employeeId: key },
    update: {},
    create: {
      ...key,
      id: `${PREFIX}${DEVELOPER}-FIT`,
      assignedById: fit.managerId ?? developer.id,
      projectRole: "Backend Developer",
    },
  });
  const make = async (id: string, projectId: string, title: string, employee: EmployeeProfile, by: string | null) =>
    prisma.projectTask.upsert({
      where: { id: `${PREFIX}${id}` },
      update: {},
      create: {
        id: `${PREFIX}${id}`,
        projectId,
        title,
        status: "In Progress",
        source: "MANUAL",
        assigneeId: employee.id,
        createdById: by ?? employee.id,
      },
    });
  return {
    enrolment: await make("task-enrolment", edu.id, "Course enrolment API", developer, edu.managerId),
    renewal: await make("task-renewal", fit.id, "Membership renewal API", developer, fit.managerId),
    testing: await make("task-testing", fit.id, "Payment regression tests", tester, fit.managerId),
  };
}

type Task = { id: string; projectId: string; title: string };

/**
 * Makes one demo week with the app's own code. Returns null when the person
 * already has a timesheet for that week, which is then left alone.
 */
async function startWeek(employee: EmployeeProfile, weeksAgo: number) {
  const weekStart = addDays(THIS_WEEK, -7 * weeksAgo);
  const label = `${employee.fullName}, ${weekRangeLabel(weekStart)}`;
  const key = { employeeId: employee.id, weekStart: toDbDate(weekStart) };
  const existing = await prisma.timesheet.findUnique({ where: { employeeId_weekStart: key } });
  if (existing) {
    console.log(`skip ${label}: already has a timesheet`);
    return null;
  }
  console.log(`${APPLY ? "add" : "would add"} ${label}`);
  if (!APPLY) return null;
  const id = `${PREFIX}${employee.employeeNo}-${weekStart}`;
  await prisma.timesheet.create({ data: { ...key, id } });
  must(await syncCalendarWeek(employee, weekStart, NOW), label);

  const save = async (
    day: number,
    row: Task | "MEETING" | "OTHER",
    hours: number,
    notes: { hours: number; text: string }[] = [],
  ) => {
    const isTask = typeof row !== "string";
    must(
      await saveDraftCell(
        employee.id,
        {
          weekStart,
          date: addDays(weekStart, day),
          row: {
            taskId: isTask ? row.id : null,
            category: isTask ? null : row,
            projectId: isTask ? row.projectId : null,
            title: isTask ? row.title : row === "MEETING" ? "Meeting" : "Other",
            source: "MANUAL",
          },
          hours,
          notes: notes.map((note) => ({ ...note, commitmentId: null })),
        },
        NOW,
      ),
      label,
    );
  };
  /** Fills the days up to 7 hours with work on a task */
  const fillUp = async (row: Task) => {
    for (let day = 0; day < 5; day++) {
      const entries = await prisma.timesheetEntry.findMany({
        where: { timesheetId: id, date: toDbDate(addDays(weekStart, day)) },
        select: { hours: true, taskId: true },
      });
      if (entries.some((entry) => entry.taskId === row.id)) continue;
      const left = 7 - entries.reduce((sum, entry) => sum + Number(entry.hours ?? 0), 0);
      if (left > 0) await save(day, row, left);
    }
  };
  return { id, weekStart, label, employee, save, fillUp };
}
type Week = NonNullable<Awaited<ReturnType<typeof startWeek>>>;

function must(result: { ok: boolean; error?: string }, label: string) {
  if (!result.ok) throw new Error(`${label}: ${result.error}`);
}

/** Submitted on that week's Friday at 17:30 */
const submittedAt = (week: Week) => colomboLocalToUtc(addDays(week.weekStart, 4), "17:30");

async function submit(week: Week) {
  must(await submitForApproval(prisma, week.employee.id, week.weekStart, submittedAt(week)), week.label);
}

/** The open review steps, and what a decision on one of them needs */
async function openSteps(week: Week) {
  const sheet = await prisma.timesheet.findUniqueOrThrow({ where: { id: week.id } });
  const steps =
    sheet.status === "SUBMITTED"
      ? await prisma.timesheetReview.findMany({ where: { timesheetId: week.id, status: "PENDING", issue: null } })
      : [];
  return Promise.all(
    steps.map(async (step) => ({
      step,
      actor: step.reviewerId
        ? await prisma.employeeProfile.findUniqueOrThrow({ where: { id: step.reviewerId } })
        : null,
      target: {
        timesheetId: week.id,
        submissionVersion: sheet.submissionVersion,
        steps: [{ id: step.id, version: step.version }],
      },
    })),
  );
}

async function approveAll(week: Week) {
  let clock = submittedAt(week).getTime();
  for (let round = 0; round < 8; round++) {
    const next = (await openSteps(week)).find((item) => item.actor);
    if (!next) break;
    clock += 3 * 3_600_000;
    must(await approveSteps(prisma, next.actor!, next.target, "", new Date(clock)), week.label);
  }
}

async function addWeeks(base: Base, tasks: Awaited<ReturnType<typeof addTasks>> | null) {
  const { developer, tester, edu } = base;
  const commitment = (who: string, weeksAgo: number, key: string) =>
    `${PREFIX}${who}-${addDays(THIS_WEEK, -7 * weeksAgo)}-${key}`;

  // 1. Three weeks ago: approved
  const approved = await startWeek(developer, 3);
  if (approved && tasks) {
    await approved.fillUp(tasks.enrolment);
    await submit(approved);
    await approveAll(approved);
  }

  // 2. Two weeks ago: the Project Manager sent one day back
  const returned = await startWeek(developer, 2);
  if (returned && tasks) {
    await returned.save(3, tasks.renewal, 3);
    await returned.fillUp(tasks.enrolment);
    await submit(returned);
    const review = (await openSteps(returned)).find((item) => item.step.projectId === edu.id);
    const entry = await prisma.timesheetEntry.findFirst({
      where: { timesheetId: returned.id, taskId: tasks.enrolment.id },
      orderBy: { date: "asc" },
    });
    if (review?.actor && entry) {
      must(
        await requestChanges(
          prisma,
          review.actor,
          review.target,
          "Please add a note about what you finished on this day.",
          [entry.id],
          new Date(submittedAt(returned).getTime() + 3 * 3_600_000),
        ),
        returned.label,
      );
    }
  }

  // 3. Last week: a draft with the person's own changes, ready to finish
  const draft = await startWeek(developer, 1);
  if (draft && tasks) {
    // Monday's sync took longer: 1 h from the calendar, changed to 1.5 h...
    await draft.save(0, "MEETING", 1.5, [{ hours: 0.5, text: "Followed up on the hosting costs" }]);
    // ...and then the calendar changed as well, so the person is asked
    await prisma.commitment.update({
      where: { id: commitment(DEVELOPER, 1, "tech-sync") },
      data: {
        endsAt: colomboLocalToUtc(draft.weekStart, "15:15"),
        scheduleVersion: { increment: 1 },
      },
    });
    // Friday's stand-up: they weren't there
    must(
      await decideCalendarItem(
        developer,
        {
          weekStart: draft.weekStart,
          commitmentId: commitment(DEVELOPER, 1, "standup-4"),
          choice: "notAttended",
        },
        NOW,
      ),
      draft.label,
    );
    for (const [day, hours] of [[0, 3.5], [1, 3], [2, 2.5], [3, 3], [4, 4]]) {
      await draft.save(day, tasks.enrolment, hours);
    }
    await draft.save(1, tasks.renewal, 2);
  }

  // 4. The tester, two weeks ago: waiting for approval
  const waiting = await startWeek(tester, 2);
  if (waiting && tasks) {
    await waiting.fillUp(tasks.testing);
    await submit(waiting);
  }

  // 5. The tester, last week: sent back as a whole, with corrected hours
  const rejected = await startWeek(tester, 1);
  if (rejected && tasks) {
    await rejected.save(2, "MEETING", 0.75);
    await rejected.fillUp(tasks.testing);
    await prisma.timesheet.update({
      where: { id: rejected.id },
      data: {
        status: "REJECTED",
        submittedAt: submittedAt(rejected),
        decidedAt: new Date(submittedAt(rejected).getTime() + 3 * 3_600_000),
        decidedById: tester.department.headId,
        comment: "Please check the hours on Wednesday and submit again.",
      },
    });
  }
}

/** Marks the notifications this run made, so --cleanup can remove them */
async function markNotifications(since: Date, recipients: (string | null)[]) {
  const fresh = await prisma.calendarNotification.findMany({
    where: {
      createdAt: { gte: since },
      dedupeKey: null,
      commitmentId: null,
      recipientId: { in: recipients.filter((id) => id !== null) },
    },
    select: { id: true },
  });
  for (const { id } of fresh) {
    await prisma.calendarNotification.update({ where: { id }, data: { dedupeKey: `${PREFIX}${id}` } });
  }
}

/* ───────────────────────────── removing it ───────────────────────────── */

async function cleanup() {
  const mine = { id: { startsWith: PREFIX } };
  const sheets = await prisma.timesheet.findMany({ where: mine, select: { id: true } });
  const sheetIds = sheets.map((sheet) => sheet.id);
  // A task people logged other hours to stays, with those hours
  const tasks = await prisma.projectTask.findMany({
    where: { ...mine, entries: { every: { timesheetId: { in: sheetIds } } } },
    select: { id: true },
  });
  const activities = await prisma.commitment.count({ where: mine });
  console.log(
    `${APPLY ? "removing" : "would remove"} ${activities} calendar activities, ${sheets.length} timesheets, ${tasks.length} tasks`,
  );
  if (!APPLY) return;
  await prisma.$transaction([
    prisma.calendarNotification.deleteMany({ where: { dedupeKey: { startsWith: PREFIX } } }),
    prisma.auditLog.deleteMany({ where: { entityType: "Timesheet", entityId: { in: sheetIds } } }),
    prisma.timesheet.deleteMany({ where: { id: { in: sheetIds } } }),
    prisma.commitment.deleteMany({ where: mine }),
    prisma.projectTask.deleteMany({ where: { id: { in: tasks.map((task) => task.id) } } }),
    prisma.projectAssignment.deleteMany({ where: mine }),
  ]);
}

async function main() {
  console.log(
    `${APPLY ? "WRITING to" : "DRY RUN (nothing is written) on"} the database in DATABASE_URL${isLocal ? "" : ` (endpoint ${endpoint})`}`,
  );
  if (CLEANUP || REFRESH) await cleanup();
  if (CLEANUP) return;
  const base = await loadPeople();
  const since = new Date();
  // The project first: without it the developer's FitPulse meetings don't count there
  const tasks = APPLY ? await addTasks(base) : null;
  await addActivities(base);
  await addWeeks(base, tasks);
  if (APPLY) {
    const reviewers = [base.edu.managerId, base.fit.managerId, base.developer.department.headId];
    await markNotifications(since, [base.developer.id, base.tester.id, ...reviewers]);
  }
  const suffix = isLocal ? "" : ` --target=${endpoint}`;
  console.log(
    APPLY
      ? `Done. Sign in as ${base.developer.fullName} (${DEVELOPER}) and open My timesheet.`
      : `Nothing was written. Add it with: npm run seed:calendar-autofill -- --apply${suffix}`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
