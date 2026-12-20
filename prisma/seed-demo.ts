/**
 * FULL-SYSTEM DEMONSTRATION data for each developer's OWN database.
 *
 *   npm run seed:demo                         dry run: reads only, shows what would change
 *   npm run seed:demo -- --apply              adds everything below (safe to repeat)
 *   npm run seed:demo -- --verify             read-only checks + routing matrix + inbox counts
 *   npm run seed:demo -- --refresh --apply    resets the approval scenarios to their starting
 *                                             state (e.g. before a presentation); people,
 *                                             projects and the Calendar are kept
 *   npm run seed:demo -- --cleanup            dry run of the removal
 *   npm run seed:demo -- --cleanup --apply    removes only what seed:demo / seed:approvals added
 *
 * With --apply, in order (each step skips what already exists):
 *   1. the team seed (prisma/seed.ts), only if its people/projects are missing
 *   2. the Calendar demo seed (prisma/seed-calendar.ts), only if it never ran
 *   3. the demo organisation (prisma/demo/organisation.ts)
 *   4. the approval scenarios (prisma/demo/approval-scenarios.ts), made with
 *      the app's own approval workflow
 *   5. a few HR, senior management, Marketing and IT calendar commitments
 *
 * Never resets, truncates or deletes existing records; never changes a
 * record it didn't create (except giving a head-less department a head,
 * which cleanup undoes). Never run it against a shared or production database.
 */
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { prisma } from "@/lib/prisma";
import { planApprovalRoute, type RoutingInput } from "@/lib/timesheet/approval-routing";
import { REVIEWER_ROLE_LABELS } from "@/lib/timesheet/approval-rules";
import { approvalNavInfo } from "@/server/timesheet-approvals/queries";
import {
  APPROVAL_SCENARIOS,
  ORGANISATION_SCENARIOS,
  cleanupScenarios,
  ensureApprovalMemberships,
  runScenarios,
} from "./demo/approval-scenarios";
import { cleanupOrganisation, ensureCalendar, ensureOrganisation } from "./demo/organisation";

const args = new Set(process.argv.slice(2).map((a) => a.replace(/^--/, "")));
const APPLY = args.has("apply");
const log = (...parts: unknown[]) => console.log(...parts);
const section = (title: string) => log(`\n== ${title}`);

function runSeed(script: string, extra: string[] = []) {
  const result = spawnSync("npx", ["tsx", script, ...extra], { stdio: "inherit", shell: true });
  if (result.status !== 0) throw new Error(`${script} failed`);
}

async function counts() {
  const people = await prisma.employeeProfile.findMany({ select: { systemRole: true, isActive: true, department: { select: { name: true } } } });
  const tally = (key: (p: (typeof people)[number]) => string) =>
    Object.fromEntries(
      Object.entries(
        people.reduce<Record<string, number>>((acc, p) => ((acc[key(p)] = (acc[key(p)] ?? 0) + 1), acc), {}),
      ).sort(),
    );
  return {
    employees: people.length,
    active: people.filter((p) => p.isActive).length,
    byRole: tally((p) => p.systemRole),
    byDepartment: tally((p) => p.department.name),
    projects: await prisma.project.count(),
    timesheets: await prisma.timesheet.count(),
    commitments: await prisma.commitment.count(),
  };
}

/** Who would review a week of each person's usual work (all their projects + internal) */
async function routingMatrix() {
  const people = await prisma.employeeProfile.findMany({
    where: { isActive: true },
    orderBy: { employeeNo: "asc" },
    include: {
      department: { include: { head: true, timesheetSeniorReviewer: { include: { reviewer: true } } } },
      assignments: { where: { project: { isActive: true } }, include: { project: { include: { manager: true } } } },
      managedProjects: { where: { isActive: true }, include: { manager: true } },
    },
  });
  const hr = people.filter((p) => p.systemRole === "HR").map((p) => p.id);
  const rows: { employee: string; projects: string; route: string; problems: string }[] = [];
  for (const p of people) {
    const projects = new Map<string, RoutingInput["projects"][number]>();
    for (const project of [...p.assignments.map((a) => a.project), ...p.managedProjects]) {
      projects.set(project.id, { id: project.id, name: project.code, manager: { id: project.manager.id, name: project.manager.fullName, isActive: project.manager.isActive } });
    }
    const head = p.department.head;
    const senior = p.department.timesheetSeniorReviewer?.reviewer;
    const steps = planApprovalRoute({
      submitter: { id: p.id, name: p.fullName },
      department: { id: p.departmentId, name: p.department.name, head: head ? { id: head.id, name: head.fullName, isActive: head.isActive } : null },
      seniorReviewer: senior ? { id: senior.id, name: senior.fullName, isActive: senior.isActive } : null,
      projects: [...projects.values()],
      hasInternalHours: true,
      dailyHours: {},
      hrReviewerIds: hr,
    });
    const nameOf = (id: string | null) => people.find((x) => x.id === id)?.employeeNo ?? "—";
    rows.push({
      employee: `${p.employeeNo} ${p.fullName}`,
      projects: [...projects.values()].map((x) => x.name).join(",") || "(none)",
      route: steps
        .map((s) => `${s.scopeKey.startsWith("project:") ? projects.get(s.projectId!)?.name : s.scopeKey}→${nameOf(s.reviewerId)} (${REVIEWER_ROLE_LABELS[s.reviewerRole]})`)
        .join("; "),
      problems: [
        ...steps.filter((s) => s.reviewerId === p.id).map(() => "SELF-APPROVAL"),
        ...steps.filter((s) => s.issue).map((s) => s.issue!),
      ].join(" "),
    });
  }
  return rows;
}

async function verify() {
  section("Routing matrix (a week with all of a person's projects + internal work)");
  const matrix = await routingMatrix();
  console.table(matrix);
  const selfApproval = matrix.filter((r) => r.problems.includes("SELF-APPROVAL"));

  section("Senior reviewer chain (must never come back to the same person)");
  const configs = await prisma.timesheetSeniorReviewer.findMany({ include: { department: { include: { head: true } }, reviewer: true } });
  const cycles: string[] = [];
  for (const c of configs) {
    // Follow reviewer -> their department's senior reviewer -> ... until it ends or repeats
    const seen = new Set([c.department.headId]);
    let current: string | null = c.reviewerId;
    while (current) {
      if (seen.has(current)) {
        cycles.push(c.department.name);
        break;
      }
      seen.add(current);
      const dept: { timesheetSeniorReviewer: { reviewerId: string } | null } | null = await prisma.department.findFirst({ where: { headId: current }, select: { timesheetSeniorReviewer: { select: { reviewerId: true } } } });
      current = dept?.timesheetSeniorReviewer?.reviewerId ?? null;
    }
    log(`Head of ${c.department.name} (${c.department.head?.fullName ?? "none"}) -> ${c.reviewer.fullName}`);
  }

  section("Approvals inbox counts (sidebar badge) vs pending review steps");
  const pending = await prisma.timesheetReview.findMany({
    where: { status: "PENDING", issue: null, timesheet: { status: "SUBMITTED" } },
    select: { timesheetId: true, reviewerId: true, reviewerRole: true, timesheet: { select: { employeeId: true } } },
  });
  const people = await prisma.employeeProfile.findMany({ where: { isActive: true }, orderBy: { employeeNo: "asc" } });
  const mismatches: string[] = [];
  const table: Record<string, { pending: number; badge: number }> = {};
  for (const person of people) {
    const expected = new Set(
      pending
        .filter((s) => s.timesheet.employeeId !== person.id && (s.reviewerId === person.id || (s.reviewerId === null && s.reviewerRole === "HR" && person.systemRole === "HR")))
        .map((s) => s.timesheetId),
    ).size;
    const nav = await approvalNavInfo(person);
    if (expected > 0 || nav.pending > 0) table[`${person.employeeNo} ${person.fullName}`] = { pending: expected, badge: nav.pending };
    if (expected !== nav.pending) mismatches.push(person.employeeNo);
  }
  console.table(table);
  const [{ count: ownSteps }] = await prisma.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS count FROM "TimesheetReview" r JOIN "Timesheet" t ON t.id = r."timesheetId" WHERE r."reviewerId" = t."employeeId"`;

  section("Result");
  log(`self-approval in routing: ${selfApproval.length} · review steps assigned to their own submitter: ${ownSteps} · senior-review cycles: ${cycles.length} · badge mismatches: ${mismatches.length}`);
  if (selfApproval.length || ownSteps || cycles.length || mismatches.length) process.exitCode = 1;
}

async function main() {
  log(APPLY ? "WRITING to" : "DRY RUN (read-only, nothing is written) on", "the database in DATABASE_URL");

  if (args.has("verify")) return verify();

  if (args.has("refresh")) {
    section("Refresh: approval scenarios back to their starting state");
    await cleanupScenarios(APPLY, log);
    if (!APPLY) {
      log("Dry run: add --apply to reset and re-create them.");
      return;
    }
  } else if (args.has("cleanup")) {
    await cleanupScenarios(APPLY, log);
    const { kept } = await cleanupOrganisation(APPLY, log);
    for (const item of kept) log(`kept ${item}`);
    log(APPLY ? "Done. The team seed and Calendar demo data are untouched (npm run seed:calendar -- --cleanup removes the latter)." : "Dry run: add --apply to remove.");
    return;
  }

  const before = await counts();
  section("Before");
  log(before);

  section("1. Team seed");
  const hasTeam = Boolean(await prisma.project.findUnique({ where: { code: "EDU" } })) && Boolean(await prisma.employeeProfile.findUnique({ where: { employeeNo: "SG-013" } }));
  if (hasTeam) log("present: skipped");
  else if (APPLY) runSeed("prisma/seed.ts");
  else log("missing: would run npx prisma db seed");

  section("2. Calendar demo seed");
  const hasCalendar = (await prisma.commitment.count({ where: { id: { startsWith: "demo-cal-" } } })) > 0;
  if (hasCalendar) log("present: skipped (existing commitments are never changed)");
  else if (APPLY) runSeed("prisma/seed-calendar.ts", ["--apply"]);
  else log("missing: would run npm run seed:calendar -- --apply");

  section("3. Demo organisation");
  const org = await ensureOrganisation(APPLY, log);
  log({ created: org.created, alreadyThere: org.kept });
  for (const note of org.notes) log(`note: ${note}`);

  section("4. Approval scenarios");
  await ensureApprovalMemberships(APPLY, log);
  const results = await runScenarios([...APPROVAL_SCENARIOS, ...ORGANISATION_SCENARIOS], APPLY, log);

  section("5. Calendar commitments for HR, senior management, Marketing and IT");
  const calendar = await ensureCalendar(APPLY, log);
  log(calendar);

  section("Summary");
  console.table(results.map((r) => ({ key: r.key, scenario: r.title, employee: r.employee, week: r.week, result: r.reason ? `${r.outcome}: ${r.reason}` : r.outcome })));
  if (APPLY) {
    const after = await counts();
    log("After:", after);
    log(`Created: ${after.employees - before.employees} employees, ${after.projects - before.projects} projects, ${after.timesheets - before.timesheets} timesheets, ${after.commitments - before.commitments} commitments.`);
    log("Next: npm run seed:demo -- --verify");
  } else {
    log("Dry run finished: nothing was written. Add --apply to write.");
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
