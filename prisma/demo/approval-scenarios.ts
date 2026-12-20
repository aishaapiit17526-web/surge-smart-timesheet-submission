/*
 * Timesheet approval demo scenarios, shared by `npm run seed:approvals` and
 * `npm run seed:demo`. Every step goes through the app's own workflow
 * (server/timesheet-approvals/workflow.ts), so routing, history and
 * notifications are exactly what real submissions produce.
 *
 * Scenario timesheets have ids "demo-appr-<key>-...". A scenario whose key
 * already exists (any week) is skipped, so re-running adds nothing even on
 * another day. Weeks that already have a timesheet are never touched.
 */
import type { SystemRole } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  TIME_ZONE,
  addDays,
  durationHours,
  localDateTime,
  mondayOf,
  weekRangeLabel,
} from "@/lib/timesheet/week";
import {
  approveSteps,
  correctReturnedEntry,
  requestChanges,
  resubmitCorrections,
  submitForApproval,
} from "@/server/timesheet-approvals/workflow";

export const APPR_PREFIX = "demo-appr-";
/** Resolved at run time to the head of Human Resources (whoever it is) */
export const HR_HEAD = "@HR_HEAD";
/** Resolved at run time to the IT admin account (the team seed's, or the demo one) */
export const IT_ADMIN = "@IT_ADMIN";

export type Row = {
  project: string | null;
  day: number;
  start: string;
  end: string;
  title: string;
  note?: string;
};
export type Step =
  | { do: "approve"; by: string; scope: string }
  | { do: "changes"; by: string; scope: string; entry: number; reason: string }
  | { do: "correct"; entry: number; end: string; note: string }
  | { do: "resubmit"; message: string };
export interface Scenario {
  key: string;
  title: string;
  employeeNo: string;
  weeksAgo: number;
  rows: Row[];
  steps: Step[];
  /** Leave as a draft for a live demo (the newest logged day is left empty) */
  draft?: boolean;
}

/** Rows for Mon-Fri with the same plan each day */
export function everyDay(plan: Omit<Row, "day">[]): Row[] {
  return [0, 1, 2, 3, 4].flatMap((day) => plan.map((row) => ({ ...row, day })));
}

const EDU_AM = { project: "EDU", start: "09:00", end: "12:30", title: "EduTrack course catalogue", note: "Filters and paging" };
const FIT_PM = { project: "FIT", start: "13:30", end: "16:30", title: "FitPulse class booking", note: "Booking API and tests" };
const QA_EDU = { ...EDU_AM, title: "EduTrack regression tests" };
const QA_FIT = { ...FIT_PM, title: "FitPulse test plan" };

/** The original 11 scenarios (seed:approvals) */
export const APPROVAL_SCENARIOS: Scenario[] = [
  { key: "s01", title: "Single-project employee awaiting PM approval", employeeNo: "SG-009", weeksAgo: 1,
    rows: everyDay([{ project: "FIT", start: "09:00", end: "12:30", title: "FitPulse member profile" }, { project: "FIT", start: "13:30", end: "17:00", title: "FitPulse member profile", note: "Profile photo upload" }]), steps: [] },
  { key: "s02", title: "Multi-project employee awaiting two PM approvals", employeeNo: "SG-007", weeksAgo: 1, rows: everyDay([EDU_AM, FIT_PM]), steps: [] },
  { key: "s03", title: "Partially approved (FitPulse approved, EduTrack pending)", employeeNo: "SG-010", weeksAgo: 1, rows: everyDay([QA_EDU, QA_FIT]),
    steps: [{ do: "approve", by: "SG-004", scope: "FIT" }] },
  { key: "s04", title: "Changes requested on one entry", employeeNo: "SG-007", weeksAgo: 2, rows: everyDay([EDU_AM, FIT_PM]),
    steps: [
      { do: "approve", by: "SG-004", scope: "FIT" },
      { do: "changes", by: "SG-003", scope: "EDU", entry: 4, reason: "Wednesday's EduTrack time looks like the sprint review. Please log it under the meeting, with what you presented." },
    ] },
  { key: "s05", title: "Resubmitted after a correction (EduTrack approval kept)", employeeNo: "SG-010", weeksAgo: 2, rows: everyDay([QA_EDU, QA_FIT]),
    steps: [
      { do: "approve", by: "SG-003", scope: "EDU" },
      { do: "changes", by: "SG-004", scope: "FIT", entry: 3, reason: "Tuesday afternoon was the client demo, which ended at 15:30. Please correct the end time." },
      { do: "correct", entry: 3, end: "15:30", note: "Client demo of the test plan, ended 15:30" },
      { do: "resubmit", message: "Corrected Tuesday's end time." },
    ] },
  { key: "s06", title: "Awaiting the Department Head's final review", employeeNo: "SG-007", weeksAgo: 3, rows: everyDay([EDU_AM, FIT_PM]),
    steps: [{ do: "approve", by: "SG-003", scope: "EDU" }, { do: "approve", by: "SG-004", scope: "FIT" }] },
  { key: "s07", title: "Fully approved and locked", employeeNo: "SG-009", weeksAgo: 2,
    rows: everyDay([{ project: "FIT", start: "09:00", end: "12:30", title: "FitPulse payments" }, { project: "FIT", start: "13:30", end: "17:00", title: "FitPulse payments", note: "Card retry flow" }]),
    steps: [{ do: "approve", by: "SG-004", scope: "FIT" }] },
  { key: "s08", title: "More than 10 hours in one day across two projects", employeeNo: "SG-010", weeksAgo: 3,
    rows: [
      ...everyDay([QA_EDU, QA_FIT]).filter((r) => r.day !== 1),
      { project: "EDU", day: 1, start: "07:30", end: "12:30", title: "EduTrack release testing", note: "Release candidate 2.3" },
      { project: "EDU", day: 1, start: "13:30", end: "15:30", title: "EduTrack release testing", note: "Sign-off checklist" },
      { project: "FIT", day: 1, start: "15:30", end: "20:30", title: "FitPulse hotfix verification", note: "Payment hotfix, late deploy" },
    ], steps: [] },
  { key: "s09", title: "Overdue review of internal (non-project) work", employeeNo: "SG-012", weeksAgo: 2,
    rows: everyDay([{ project: null, start: "09:00", end: "12:30", title: "Build server maintenance" }, { project: null, start: "13:30", end: "17:00", title: "Cloud cost review", note: "Monthly report" }]), steps: [] },
  { key: "s10", title: "PM submitting their own project hours", employeeNo: "SG-004", weeksAgo: 5,
    rows: everyDay([{ project: "FIT", start: "09:00", end: "12:30", title: "FitPulse sprint planning", note: "Backlog and estimates" }, { project: "FIT", start: "13:30", end: "16:00", title: "FitPulse client check-in", note: "Weekly status" }]), steps: [] },
  { key: "s11", title: "PM of EduTrack and Business Analyst on FitPulse", employeeNo: "SG-003", weeksAgo: 5,
    rows: everyDay([{ project: "EDU", start: "09:00", end: "12:30", title: "EduTrack delivery management", note: "Stand-ups and planning" }, { project: "FIT", start: "13:30", end: "16:00", title: "FitPulse requirements", note: "Membership tiers analysis" }]),
    steps: [{ do: "approve", by: "SG-004", scope: "FIT" }] },
];

const internalDay = (am: string, pm: string, note?: string) =>
  everyDay([
    { project: null, start: "09:00", end: "12:30", title: am },
    { project: null, start: "13:30", end: "17:00", title: pm, note },
  ]);

/** The whole-organisation scenarios (seed:demo), needing the demo organisation */
export const ORGANISATION_SCENARIOS: Scenario[] = [
  { key: "s12", title: "HR Executive's internal HR week, waiting for the HR Department Head", employeeNo: "SG-001", weeksAgo: 6,
    rows: internalDay("Recruitment: shortlisting and interviews", "New-joiner onboarding", "Induction for three engineers"), steps: [] },
  { key: "s13", title: "HR Executive's week approved and locked by the HR Department Head", employeeNo: "SG-203", weeksAgo: 1,
    rows: internalDay("Leave records and attendance", "Employee engagement survey", "Survey questions and rollout"),
    steps: [{ do: "approve", by: HR_HEAD, scope: "internal" }] },
  { key: "s14", title: "HR Executive's week returned for a correction", employeeNo: "SG-203", weeksAgo: 2,
    rows: internalDay("Payroll reconciliation", "Benefits enquiries", "Medical insurance claims"),
    steps: [{ do: "changes", by: HR_HEAD, scope: "internal", entry: 2, reason: "Tuesday's payroll reconciliation duplicates Monday's. Please describe what was different, or move it to the benefits work." }] },
  { key: "s15", title: "HR Department Head's own week, waiting for the senior reviewer", employeeNo: HR_HEAD, weeksAgo: 1,
    rows: internalDay("HR leadership: policy and headcount planning", "Grievance and performance reviews", "Quarterly review cycle"), steps: [] },
  { key: "s16", title: "Department Head's own week, waiting for the senior reviewer", employeeNo: "SG-002", weeksAgo: 6,
    rows: internalDay("Technology department planning", "Architecture and hiring reviews", "Two senior engineer interviews"), steps: [] },
  { key: "s17", title: "Department Head who is also a PM: week approved by the senior reviewer", employeeNo: "SG-005", weeksAgo: 6,
    rows: everyDay([
      { project: "BRAND", start: "09:00", end: "12:30", title: "Brand refresh: logo and colour system", note: "Workshop outcomes" },
      { project: null, start: "13:30", end: "16:30", title: "Design team one-to-ones", note: "Monthly check-ins" },
    ]),
    steps: [{ do: "approve", by: "SG-201", scope: "final" }] },
  { key: "s18", title: "Senior manager's own week: no approved reviewer (routing issue)", employeeNo: "SG-201", weeksAgo: 1,
    rows: internalDay("Operations review with department heads", "Client escalations and budgets", "Quarterly budget review"), steps: [] },
  { key: "s19", title: "Project manager deactivated: missing reviewer", employeeNo: "SG-009", weeksAgo: 3,
    rows: everyDay([
      { project: "FIT", start: "09:00", end: "12:30", title: "FitPulse notifications", note: "Push notification settings" },
      { project: "TEA", start: "13:30", end: "16:30", title: "Ceylon Tea portal support", note: "Order export fix" },
    ]), steps: [] },
  { key: "s20", title: "Project and internal work: PM approved, Department Head's final review open", employeeNo: "SG-011", weeksAgo: 1,
    rows: everyDay([
      { project: "CRM", start: "09:00", end: "12:30", title: "CRM loyalty points sync", note: "Points API mapping" },
      { project: null, start: "13:30", end: "16:00", title: "Internal training: secure coding", note: "OWASP Top 10 course" },
    ]),
    steps: [{ do: "approve", by: "SG-004", scope: "CRM" }] },
  { key: "s21", title: "Three projects; the same PM decides two of them separately", employeeNo: "SG-010", weeksAgo: 4,
    rows: everyDay([
      { project: "EDU", start: "09:00", end: "11:00", title: "EduTrack regression tests" },
      { project: "FIT", start: "11:00", end: "12:30", title: "FitPulse smoke tests" },
      { project: "CRM", start: "13:30", end: "17:00", title: "CRM integration test cases", note: "Loyalty and returns" },
    ]),
    steps: [{ do: "approve", by: "SG-003", scope: "EDU" }, { do: "approve", by: "SG-004", scope: "FIT" }] },
  { key: "s22", title: "Designer working across departments (Marketing and Design projects)", employeeNo: "SG-013", weeksAgo: 5,
    rows: everyDay([
      { project: "CAMP", start: "09:00", end: "12:30", title: "Campaign landing page design", note: "Hero and sign-up flow" },
      { project: "BRAND", start: "13:30", end: "16:30", title: "Brand guidelines", note: "Typography and icon set" },
    ]), steps: [] },
  { key: "s23", title: "Marketing executive's single-project week, waiting for the PM", employeeNo: "SG-208", weeksAgo: 0,
    rows: everyDay([
      { project: "CAMP", start: "09:00", end: "12:30", title: "Campaign content calendar", note: "Social posts for launch week" },
      { project: "CAMP", start: "13:30", end: "16:30", title: "Influencer outreach", note: "Shortlist and briefs" },
    ]), steps: [] },
  { key: "s24", title: "Marketing executive's week approved and locked", employeeNo: "SG-208", weeksAgo: 1,
    rows: everyDay([
      { project: "CAMP", start: "09:00", end: "12:30", title: "Audience research", note: "Gym member personas" },
      { project: "CAMP", start: "13:30", end: "16:30", title: "Ad copy drafts", note: "Three variants for A/B test" },
    ]),
    steps: [{ do: "approve", by: "SG-207", scope: "CAMP" }] },
  { key: "s25", title: "Marketing PM's own project hours, waiting for the Head of Marketing", employeeNo: "SG-207", weeksAgo: 0,
    rows: everyDay([
      { project: "CAMP", start: "09:00", end: "12:30", title: "Campaign planning and budget", note: "Media plan sign-off" },
      { project: "CAMP", start: "13:30", end: "15:30", title: "PulseFit client meeting", note: "Weekly status" },
    ]), steps: [] },
  { key: "s26", title: "PM submitting internal departmental work only", employeeNo: "SG-003", weeksAgo: 6,
    rows: internalDay("PMO: delivery process update", "Interview panel for project coordinators", "Two interviews"), steps: [] },
  { key: "s27", title: "System administrator's internal week, approved by the Head of IT Operations", employeeNo: IT_ADMIN, weeksAgo: 1,
    rows: internalDay("Laptop patching and Intune policies", "Access reviews", "Quarterly access recertification"),
    steps: [{ do: "approve", by: "SG-204", scope: "internal" }] },
  { key: "s28", title: "IT support engineer's week, waiting for the Head of IT Operations", employeeNo: "SG-209", weeksAgo: 0,
    rows: internalDay("Service desk tickets", "Meeting room AV setup", "Board room screen replaced"), steps: [] },
  { key: "s29", title: "Long day across two projects (EduTrack and CRM)", employeeNo: "SG-008", weeksAgo: 5,
    rows: [
      ...everyDay([
        { project: "EDU", start: "09:00", end: "12:30", title: "EduTrack accessibility testing" },
        { project: "CRM", start: "13:30", end: "17:00", title: "CRM requirements workshop notes", note: "Returns process" },
      ]).filter((r) => r.day !== 2),
      { project: "EDU", day: 2, start: "08:00", end: "12:30", title: "EduTrack release night prep", note: "Test data reset" },
      { project: "CRM", day: 2, start: "13:30", end: "20:00", title: "CRM go-live rehearsal", note: "Cut-over checklist" },
    ], steps: [] },
  // Live demo: drafts to finish and submit in front of the audience
  { key: "d01", title: "LIVE: two-project draft to submit (Kavindu)", employeeNo: "SG-007", weeksAgo: 0, draft: true, rows: everyDay([EDU_AM, FIT_PM]), steps: [] },
  { key: "d02", title: "LIVE: HR Executive's draft to submit (Malsha)", employeeNo: "SG-203", weeksAgo: 0, draft: true,
    rows: internalDay("Recruitment coordination", "Training calendar for January", "Vendor quotes"), steps: [] },
  { key: "d03", title: "LIVE: HR Department Head's draft to submit", employeeNo: HR_HEAD, weeksAgo: 0, draft: true,
    rows: internalDay("HR budget and headcount plan", "Policy review: leave and overtime"), steps: [] },
];

/** Demo team memberships the original scenarios need */
export const APPROVAL_MEMBERSHIPS = [
  { employeeNo: "SG-007", project: "FIT", role: "Backend Developer" },
  { employeeNo: "SG-010", project: "EDU", role: "QA Engineer" },
  { employeeNo: "SG-003", project: "FIT", role: "Business Analyst" },
];

export type Log = (...parts: unknown[]) => void;

export async function hrHeadNo(): Promise<string | null> {
  const hr = await prisma.department.findUnique({
    where: { name: "Human Resources" },
    select: { head: { select: { employeeNo: true } } },
  });
  return hr?.head?.employeeNo ?? null;
}

export async function ensureApprovalMemberships(apply: boolean, log: Log) {
  for (const m of APPROVAL_MEMBERSHIPS) {
    const [employee, project] = await Promise.all([
      prisma.employeeProfile.findUnique({ where: { employeeNo: m.employeeNo } }),
      prisma.project.findUnique({ where: { code: m.project } }),
    ]);
    if (!employee || !project) continue;
    const exists = await prisma.projectAssignment.findUnique({
      where: { projectId_employeeId: { projectId: project.id, employeeId: employee.id } },
    });
    log(`${exists ? "keep" : apply ? "add " : "would add"} membership ${m.employeeNo} -> ${m.project} (${m.role})`);
    if (!exists && apply) {
      await prisma.projectAssignment.create({
        data: {
          id: `${APPR_PREFIX}member-${m.employeeNo}-${m.project}`,
          projectId: project.id,
          employeeId: employee.id,
          assignedById: project.managerId,
          projectRole: m.role,
          roleSetAt: new Date(),
        },
      });
    }
  }
}

/** Tags the notifications the workflow just made, so cleanup can find them */
async function tagNotifications(since: Date, scenario: string) {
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
      data: { dedupeKey: `${APPR_PREFIX}${scenario}-${index}-${note.id}` },
    });
  }
}

export interface ScenarioResult {
  key: string;
  title: string;
  employee: string;
  week: string;
  outcome: "added" | "would add" | "skipped";
  reason?: string;
}

export async function runScenarios(
  scenarios: Scenario[],
  apply: boolean,
  log: Log,
): Promise<ScenarioResult[]> {
  const people = new Map(
    (
      await prisma.employeeProfile.findMany({
        select: { id: true, employeeNo: true, fullName: true, systemRole: true, isActive: true },
      })
    ).map((p) => [p.employeeNo, p]),
  );
  const projects = new Map(
    (await prisma.project.findMany({ select: { id: true, code: true } })).map((p) => [p.code, p.id]),
  );
  const hrHead = await hrHeadNo();
  const itAdmin =
    (await prisma.employeeProfile.findFirst({ where: { systemRole: "IT_ADMIN", isActive: true }, orderBy: { employeeNo: "asc" }, select: { employeeNo: true } }))?.employeeNo ?? null;
  const resolve = (token: string) => (token === HR_HEAD ? hrHead : token === IT_ADMIN ? itAdmin : token);

  const now = new Date();
  const today = localDateTime(TIME_ZONE, now).today;
  const thisMonday = mondayOf(today);
  const results: ScenarioResult[] = [];

  for (const scenario of scenarios) {
    const employeeNo = resolve(scenario.employeeNo);
    const employee = employeeNo ? people.get(employeeNo) : undefined;
    const weekStart = addDays(thisMonday, -7 * scenario.weeksAgo);
    const base = { key: scenario.key, title: scenario.title, week: weekRangeLabel(weekStart) };
    const skip = (reason: string) => {
      results.push({ ...base, employee: employee?.fullName ?? scenario.employeeNo, outcome: "skipped", reason });
      log(`skip ${scenario.key} ${scenario.title}: ${reason}`);
    };

    if (await prisma.timesheet.findFirst({ where: { id: { startsWith: `${APPR_PREFIX}${scenario.key}-` } }, select: { id: true } })) {
      skip("already added");
      continue;
    }
    if (!employee?.isActive) {
      skip(`no active employee ${employeeNo ?? "(HR Department Head not set)"}`);
      continue;
    }
    const missingProject = scenario.rows.find((r) => r.project && !projects.has(r.project));
    const missingActor = scenario.steps.find(
      (s) => (s.do === "approve" || s.do === "changes") && !people.get(resolve(s.by) ?? ""),
    );
    if (missingProject || missingActor) {
      skip(`needs ${missingProject ? `project ${missingProject.project}` : "a reviewer"} (run seed:demo)`);
      continue;
    }
    if (
      await prisma.timesheet.findUnique({
        where: { employeeId_weekStart: { employeeId: employee.id, weekStart: new Date(`${weekStart}T00:00:00Z`) } },
        select: { id: true },
      })
    ) {
      skip(`${employee.fullName} already has a timesheet for ${weekStart}`);
      continue;
    }

    // Only days that have passed can hold time. A live-demo draft leaves the
    // newest of those days empty for the presenter.
    let days = [0, 1, 2, 3, 4].filter((d) => addDays(weekStart, d) < today);
    if (scenario.draft) days = days.slice(0, -1);
    const rows = scenario.rows.filter((r) => days.includes(r.day));
    if (rows.length === 0) {
      skip("no past days in that week yet");
      continue;
    }
    results.push({ ...base, employee: employee.fullName, outcome: apply ? "added" : "would add" });
    log(`${apply ? "add " : "would add"} ${scenario.key} ${scenario.title}: ${employee.fullName}, ${weekRangeLabel(weekStart)}`);
    if (!apply) continue;

    const since = new Date();
    const timesheetId = `${APPR_PREFIX}${scenario.key}-${employee.employeeNo}-${weekStart}`;
    await prisma.timesheet.create({
      data: { id: timesheetId, employeeId: employee.id, weekStart: new Date(`${weekStart}T00:00:00Z`) },
    });
    const entryIds = new Map<number, string>();
    for (const [index, row] of scenario.rows.entries()) {
      if (!days.includes(row.day)) continue;
      const id = `${timesheetId}-e${index}`;
      entryIds.set(index, id);
      await prisma.timesheetEntry.create({
        data: {
          id,
          timesheetId,
          projectId: row.project ? projects.get(row.project)! : null,
          date: new Date(`${addDays(weekStart, row.day)}T00:00:00Z`),
          startTime: row.start,
          endTime: row.end,
          hours: durationHours(row.start, row.end),
          title: row.title,
          description: row.note ?? "",
        },
      });
    }
    if (scenario.draft) continue;

    // Friday 17:30 Sri Lanka time (never in the future), then one decision
    // a day after it, never later than now
    const latest = now.getTime() - 30 * 60_000;
    let clock = new Date(Math.min(new Date(`${addDays(weekStart, 4)}T12:00:00Z`).getTime(), latest - 3_600_000));
    const tick = () =>
      (clock = new Date(Math.min(clock.getTime() + 26 * 3_600_000, Math.max(clock.getTime() + 60_000, latest))));
    const submitted = await submitForApproval(prisma, employee.id, weekStart, clock);
    if (!submitted.ok) throw new Error(`${scenario.key}: ${submitted.error}`);

    for (const step of scenario.steps) {
      tick();
      const reviews = await prisma.timesheetReview.findMany({ where: { timesheetId } });
      const timesheet = await prisma.timesheet.findUniqueOrThrow({ where: { id: timesheetId } });
      const scopeKey = (scope: string) =>
        scope === "internal" || scope === "final" || scope === "hr" ? scope : `project:${projects.get(scope)}`;
      if (step.do === "approve" || step.do === "changes") {
        const actor = people.get(resolve(step.by)!)!;
        const review = reviews.find((r) => r.scopeKey === scopeKey(step.scope));
        if (!review) throw new Error(`${scenario.key}: no ${step.scope} review`);
        const target = {
          timesheetId,
          submissionVersion: timesheet.submissionVersion,
          steps: [{ id: review.id, version: review.version }],
        };
        const who = { id: actor.id, systemRole: actor.systemRole as SystemRole };
        const result =
          step.do === "approve"
            ? await approveSteps(prisma, who, target, "", clock)
            : await requestChanges(prisma, who, target, step.reason, [entryIds.get(step.entry)!], clock);
        if (!result.ok) throw new Error(`${scenario.key}: ${result.error}`);
      } else if (step.do === "correct") {
        const row = scenario.rows[step.entry];
        const result = await correctReturnedEntry(
          prisma,
          employee.id,
          entryIds.get(step.entry)!,
          {
            date: addDays(weekStart, row.day),
            start: row.start,
            end: step.end,
            title: row.title,
            note: step.note,
            projectId: row.project ? projects.get(row.project)! : null,
          },
          clock,
        );
        if (!result.ok) throw new Error(`${scenario.key}: ${result.error}`);
      } else {
        const result = await resubmitCorrections(prisma, employee.id, timesheetId, timesheet.submissionVersion, step.message, clock);
        if (!result.ok) throw new Error(`${scenario.key}: ${result.error}`);
      }
    }
    await tagNotifications(since, scenario.key);
  }
  return results;
}

/** Counts (and with apply, removes) every scenario timesheet and its history */
export async function cleanupScenarios(apply: boolean, log: Log) {
  const ids = (
    await prisma.timesheet.findMany({ where: { id: { startsWith: APPR_PREFIX } }, select: { id: true } })
  ).map((t) => t.id);
  const counts = {
    timesheets: ids.length,
    auditEvents: await prisma.auditLog.count({ where: { entityType: "Timesheet", entityId: { in: ids } } }),
    notifications: await prisma.calendarNotification.count({ where: { dedupeKey: { startsWith: APPR_PREFIX } } }),
    memberships: await prisma.projectAssignment.count({ where: { id: { startsWith: APPR_PREFIX } } }),
    seniorReviewers: await prisma.timesheetSeniorReviewer.count({ where: { id: { startsWith: APPR_PREFIX } } }),
  };
  log(apply ? "Removing approval scenarios:" : "Would remove approval scenarios:", counts);
  if (!apply) return counts;
  await prisma.$transaction([
    prisma.auditLog.deleteMany({ where: { entityType: "Timesheet", entityId: { in: ids } } }),
    prisma.calendarNotification.deleteMany({ where: { dedupeKey: { startsWith: APPR_PREFIX } } }),
    // Reviews, returns and entries go with their timesheet (ON DELETE CASCADE)
    prisma.timesheet.deleteMany({ where: { id: { in: ids } } }),
    prisma.projectAssignment.deleteMany({ where: { id: { startsWith: APPR_PREFIX } } }),
    prisma.timesheetSeniorReviewer.deleteMany({ where: { id: { startsWith: APPR_PREFIX } } }),
  ]);
  return counts;
}
