/**
 * Past weeks on the new timesheet grid for Sachini Rajapaksha (SG-006), so
 * My timesheet has history to show: hours per task per day, notes, an
 * overtime day, approved weeks, one waiting for approval and one sent back.
 *
 *   npm run seed:grid-weeks                     dry run: reads only, writes nothing
 *   npm run seed:grid-weeks -- --apply          adds the weeks
 *   npm run seed:grid-weeks -- --cleanup --apply  removes what it added
 *
 * Weeks are counted back from this week, so it works on any day. A week
 * that only has old calendar time from the team seed is replaced; a week
 * that already has grid time is left alone. Every submit and decision goes
 * through the app's own approval workflow, like a real one. Work emails set
 * through HR are not touched. Never run it on a shared or live database.
 */
import "dotenv/config";
import type { SystemRole } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { notesSummary, type CellNote, type InternalCategory } from "@/lib/timesheet/grid";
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

const PREFIX = "demo-grid-";
const EMPLOYEE_NO = "SG-006";
const args = new Set(process.argv.slice(2).map((a) => a.replace(/^--/, "")));
const APPLY = args.has("apply");

/** A row: a task by its Jira key or title, or an internal category */
type Row = {
  task?: string;
  category?: InternalCategory;
  /** Mon-Fri hours, 0 = empty */
  hours: [number, number, number, number, number];
  /** Notes by day (0 = Monday) */
  notes?: Record<number, CellNote[]>;
};

type Week = {
  weeksAgo: number;
  /** approved, waiting (only Internal approved), or sent back */
  outcome: "approved" | "waiting" | "changes";
  rows: Row[];
  /** For "changes": the cell the Project Manager sends back */
  sendBack?: { task: string; day: number; reason: string };
};

const SETUP = "EduTrack project set-up";

const WEEKS: Week[] = [
  {
    weeksAgo: 1,
    outcome: "changes",
    rows: [
      { task: "EDU-1", hours: [3, 3, 2, 3, 3], notes: { 0: [{ hours: 3, text: "Error messages for each field" }] } },
      {
        task: "EDU-6",
        hours: [4, 4, 4, 6.5, 4],
        notes: { 3: [{ hours: 2, text: "Score summary layout" }] },
      },
      { category: "MEETING", hours: [1, 1, 2, 1, 1], notes: { 2: [{ hours: 2, text: "Sprint review and planning" }] } },
    ],
    sendBack: {
      task: "EDU-6",
      day: 3,
      reason:
        "6.5 h on the quiz result page on Thursday is a lot. Please add a note on what took longer, or move hours to the right task.",
    },
  },
  {
    weeksAgo: 2,
    outcome: "waiting",
    rows: [
      { task: "EDU-6", hours: [6, 6, 5, 6, 4], notes: { 0: [{ hours: 6, text: "Quiz result API and page" }] } },
      { category: "MEETING", hours: [1, 1, 2, 1, 1] },
      { category: "TRAINING", hours: [1, 1, 1, 1, 3], notes: { 4: [{ hours: 3, text: "Accessibility course" }] } },
    ],
  },
  {
    weeksAgo: 3,
    outcome: "approved",
    rows: [
      { task: "EDU-1", hours: [4, 4, 3, 0, 0], notes: { 2: [{ hours: 3, text: "Unit tests for the form rules" }] } },
      { task: "EDU-6", hours: [3, 3, 4, 7, 7] },
      { category: "MEETING", hours: [1, 1, 1, 1, 1] },
    ],
  },
  {
    weeksAgo: 4,
    outcome: "approved",
    rows: [
      {
        task: "EDU-1",
        hours: [5, 6, 6, 8.5, 5],
        notes: {
          3: [
            { hours: 6, text: "Validation rules" },
            { hours: 2.5, text: "Late fix for the login bug before the release" },
          ],
        },
      },
      { category: "MEETING", hours: [2, 1, 1, 1.5, 2] },
      { category: "ADMIN", hours: [1, 1, 1, 0, 1] },
    ],
  },
  {
    weeksAgo: 5,
    outcome: "approved",
    rows: [
      { task: SETUP, hours: [6, 6, 5, 6, 6], notes: { 0: [{ hours: 6, text: "Repo, CI and local set-up" }] } },
      { category: "MEETING", hours: [1, 1, 2, 1, 1], notes: { 2: [{ hours: 2, text: "Project kick-off" }] } },
      { category: "TRAINING", hours: [1, 1, 1, 1, 1] },
    ],
  },
];

const CATEGORY_TITLES: Record<InternalCategory, string> = {
  MEETING: "Meeting",
  TRAINING: "Training",
  RESEARCH: "Research",
  DOCUMENTATION: "Documentation",
  ADMIN: "Admin",
  OTHER: "Other",
};

async function main() {
  console.log(APPLY ? "WRITING to" : "DRY RUN (nothing is written) on", "the database in DATABASE_URL");

  if (args.has("cleanup")) {
    const ids = (
      await prisma.timesheet.findMany({ where: { id: { startsWith: PREFIX } }, select: { id: true } })
    ).map((t) => t.id);
    console.log(`${APPLY ? "Removing" : "Would remove"} ${ids.length} demo grid weeks`);
    if (APPLY) {
      await prisma.$transaction([
        prisma.auditLog.deleteMany({ where: { entityType: "Timesheet", entityId: { in: ids } } }),
        prisma.calendarNotification.deleteMany({ where: { dedupeKey: { startsWith: PREFIX } } }),
        prisma.timesheet.deleteMany({ where: { id: { in: ids } } }),
      ]);
    }
    return;
  }

  const employee = await prisma.employeeProfile.findUnique({ where: { employeeNo: EMPLOYEE_NO } });
  const project = await prisma.project.findUnique({ where: { code: "EDU" } });
  if (!employee || !project) throw new Error("Run the team seed first: npx prisma db seed");
  const people = new Map(
    (
      await prisma.employeeProfile.findMany({
        where: { isActive: true },
        select: { id: true, systemRole: true },
      })
    ).map((p) => [p.id, p]),
  );
  const anyHr = await prisma.employeeProfile.findFirst({
    where: { systemRole: "HR", isActive: true },
    select: { id: true, systemRole: true },
  });

  // The tasks the rows use: Sachini's Jira issues and one task the PM added
  const tasks = new Map<string, { id: string; source: "JIRA" | "MANUAL"; title: string }>();
  if (APPLY) {
    for (const [key, title] of [
      ["EDU-1", "Login page validation"],
      ["EDU-6", "Quiz result page"],
    ] as const) {
      const task = await prisma.projectTask.upsert({
        where: { projectId_key: { projectId: project.id, key } },
        update: {},
        create: {
          projectId: project.id,
          key,
          title,
          status: "In Progress",
          source: "JIRA",
          assigneeId: employee.id,
          createdById: project.managerId,
        },
      });
      tasks.set(key, { id: task.id, source: "JIRA", title: `${key} ${task.title}` });
    }
    const setup =
      (await prisma.projectTask.findFirst({ where: { projectId: project.id, key: null, title: SETUP } })) ??
      (await prisma.projectTask.create({
        data: {
          projectId: project.id,
          title: SETUP,
          status: "Done",
          source: "MANUAL",
          createdById: project.managerId,
        },
      }));
    tasks.set(SETUP, { id: setup.id, source: "MANUAL", title: SETUP });
  }

  const now = new Date();
  const thisMonday = mondayOf(localDateTime(TIME_ZONE, now).today);

  for (const week of WEEKS) {
    const weekStart = addDays(thisMonday, -7 * week.weeksAgo);
    const label = `${weekRangeLabel(weekStart)} (${week.outcome})`;
    const existing = await prisma.timesheet.findUnique({
      where: { employeeId_weekStart: { employeeId: employee.id, weekStart: new Date(`${weekStart}T00:00:00Z`) } },
      include: { entries: { select: { taskId: true, category: true } } },
    });
    if (existing?.entries.some((e) => e.taskId !== null || e.category !== null)) {
      console.log(`skip ${label}: already has grid time`);
      continue;
    }
    console.log(
      `${APPLY ? "add" : "would add"} ${label}${existing ? " (replaces old calendar time from the team seed)" : ""}`,
    );
    if (!APPLY) continue;

    // Replace the team seed's calendar week (its reviews and returns go with it)
    if (existing) {
      await prisma.$transaction([
        prisma.auditLog.deleteMany({ where: { entityType: "Timesheet", entityId: existing.id } }),
        prisma.timesheet.delete({ where: { id: existing.id } }),
      ]);
    }

    const timesheetId = `${PREFIX}${EMPLOYEE_NO}-${weekStart}`;
    await prisma.timesheet.create({
      data: { id: timesheetId, employeeId: employee.id, weekStart: new Date(`${weekStart}T00:00:00Z`) },
    });
    const cellIds = new Map<string, string>();
    for (const row of week.rows) {
      const task = row.task ? tasks.get(row.task)! : null;
      for (const [day, hours] of row.hours.entries()) {
        if (!hours) continue;
        const notes = row.notes?.[day] ?? [];
        const id = `${timesheetId}-${row.task ?? row.category}-${day}`.replace(/\s+/g, "-");
        cellIds.set(`${row.task ?? row.category}|${day}`, id);
        await prisma.timesheetEntry.create({
          data: {
            id,
            timesheetId,
            projectId: task ? project.id : null,
            taskId: task?.id ?? null,
            category: task ? null : row.category!,
            date: new Date(`${addDays(weekStart, day)}T00:00:00Z`),
            hours,
            title: task ? task.title : CATEGORY_TITLES[row.category!],
            description: notesSummary(notes),
            source: task?.source === "JIRA" ? "JIRA" : "MANUAL",
            notes: {
              create: notes.map((note, position) => ({ hours: note.hours, text: note.text, position })),
            },
          },
        });
      }
    }

    // Submitted Friday 17:30 Sri Lanka time, then one decision a day
    const latest = now.getTime() - 30 * 60_000;
    let clock = new Date(Math.min(new Date(`${addDays(weekStart, 4)}T12:00:00Z`).getTime(), latest - 3_600_000));
    const tick = () =>
      (clock = new Date(Math.min(clock.getTime() + 26 * 3_600_000, Math.max(clock.getTime() + 60_000, latest))));
    const since = new Date();
    const submitted = await submitForApproval(prisma, employee.id, weekStart, clock);
    if (!submitted.ok) throw new Error(`${label}: ${submitted.error}`);

    // Approve review steps until the week is approved (or, for the other
    // outcomes, until only the EduTrack step is left)
    for (let round = 0; round < 8; round++) {
      const timesheet = await prisma.timesheet.findUniqueOrThrow({ where: { id: timesheetId } });
      if (timesheet.status !== "SUBMITTED") break;
      const reviews = await prisma.timesheetReview.findMany({
        where: { timesheetId, status: "PENDING", issue: null },
      });
      const open = reviews.filter((r) => week.outcome === "approved" || r.projectId === null);
      // Not approved: the final review only opens after the EduTrack step
      const next = open.find((r) => r.kind !== "FINAL") ?? (week.outcome === "approved" ? open[0] : undefined);
      if (!next) break;
      const actor = next.reviewerId ? people.get(next.reviewerId) : anyHr;
      if (!actor) throw new Error(`${label}: nobody can approve the ${next.scopeKey} step`);
      tick();
      const result = await approveSteps(
        prisma,
        { id: actor.id, systemRole: actor.systemRole as SystemRole },
        { timesheetId, submissionVersion: timesheet.submissionVersion, steps: [{ id: next.id, version: next.version }] },
        "",
        clock,
      );
      if (!result.ok) throw new Error(`${label}: ${result.error}`);
    }

    if (week.outcome === "changes" && week.sendBack) {
      const timesheet = await prisma.timesheet.findUniqueOrThrow({ where: { id: timesheetId } });
      const review = await prisma.timesheetReview.findFirst({
        where: { timesheetId, projectId: project.id, status: "PENDING" },
      });
      const actor = review?.reviewerId ? people.get(review.reviewerId) : undefined;
      if (!review || !actor) throw new Error(`${label}: no EduTrack review to send back from`);
      tick();
      const result = await requestChanges(
        prisma,
        { id: actor.id, systemRole: actor.systemRole as SystemRole },
        { timesheetId, submissionVersion: timesheet.submissionVersion, steps: [{ id: review.id, version: review.version }] },
        week.sendBack.reason,
        [cellIds.get(`${week.sendBack.task}|${week.sendBack.day}`)!],
        clock,
      );
      if (!result.ok) throw new Error(`${label}: ${result.error}`);
    }

    // Mark the notifications this made, so --cleanup can remove them
    const fresh = await prisma.calendarNotification.findMany({
      where: {
        createdAt: { gte: since },
        dedupeKey: null,
        type: {
          in: [
            "TIMESHEET_SUBMITTED",
            "TIMESHEET_REVIEW_ASSIGNED",
            "TIMESHEET_CHANGES_REQUESTED",
            "TIMESHEET_RESUBMITTED",
            "TIMESHEET_APPROVED",
          ],
        },
      },
      select: { id: true },
    });
    for (const [index, note] of fresh.entries()) {
      await prisma.calendarNotification.update({
        where: { id: note.id },
        data: { dedupeKey: `${PREFIX}${weekStart}-${index}-${note.id}` },
      });
    }
  }
  if (!APPLY) console.log("Nothing was written. Add -- --apply to add these weeks.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
