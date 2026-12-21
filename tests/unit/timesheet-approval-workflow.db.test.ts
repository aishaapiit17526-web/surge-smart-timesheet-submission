/*
 * Approval workflow against a real PostgreSQL database. Runs only when
 * APPROVAL_TEST_DATABASE_URL points at an ISOLATED, already-migrated test
 * database (for example a local `npx prisma dev` server). It adds its own
 * people and projects with a random prefix and removes them afterwards.
 * Never point it at a shared or production database.
 */
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { weekRangeLabel } from "@/lib/timesheet/week";

const URL = process.env.APPROVAL_TEST_DATABASE_URL;

describe.skipIf(!URL)("approval workflow (database)", () => {
  let db: PrismaClient;
  let wf: typeof import("@/server/timesheet-approvals/workflow");
  let q: typeof import("@/server/timesheet-approvals/queries");
  const tag = `t${randomUUID().slice(0, 8)}`;
  const ids: Record<string, string> = {};
  const actor = (key: string, systemRole = "EMPLOYEE") => ({ id: ids[key], systemRole }) as never;
  let week = 0;

  beforeAll(async () => {
    // queries.ts uses the app's shared client, so point it at the test database first
    process.env.DATABASE_URL = URL;
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: URL! }) });
    wf = await import("@/server/timesheet-approvals/workflow");
    q = await import("@/server/timesheet-approvals/queries");

    const department = await db.department.create({ data: { name: `${tag} Tech` } });
    ids.dept = department.id;
    const make = async (key: string, systemRole = "EMPLOYEE") => {
      const p = await db.employeeProfile.create({
        data: {
          employeeNo: `${tag}-${key}`,
          fullName: `${key} ${tag}`,
          email: `${key}.${tag}@example.test`,
          jobTitle: key,
          systemRole: systemRole as never,
          departmentId: department.id,
        },
      });
      ids[key] = p.id;
    };
    await make("head", "DEPARTMENT_HEAD");
    await make("pmA", "PROJECT_MANAGER");
    await make("pmB", "PROJECT_MANAGER");
    await make("dev");
    await make("other");
    await db.department.update({ where: { id: department.id }, data: { headId: ids.head } });
    for (const [key, manager, name] of [
      ["A", "pmA", `Alpha ${tag}`],
      ["B", "pmB", `Bravo ${tag}`],
    ] as const) {
      const project = await db.project.create({
        data: { code: `${tag}${key}`, name, departmentId: department.id, managerId: ids[manager] },
      });
      ids[`project${key}`] = project.id;
    }
  });

  afterAll(async () => {
    if (!db) return;
    const people = ["head", "pmA", "pmB", "dev", "other"].map((k) => ids[k]).filter(Boolean);
    const timesheets = await db.timesheet.findMany({ where: { employeeId: { in: people } }, select: { id: true } });
    await db.auditLog.deleteMany({ where: { entityId: { in: timesheets.map((t) => t.id) } } });
    await db.calendarNotification.deleteMany({ where: { recipientId: { in: people } } });
    await db.timesheet.deleteMany({ where: { employeeId: { in: people } } });
    await db.project.deleteMany({ where: { id: { in: [ids.projectA, ids.projectB] } } });
    await db.department.update({ where: { id: ids.dept }, data: { headId: null } });
    await db.employeeProfile.deleteMany({ where: { id: { in: people } } });
    await db.department.delete({ where: { id: ids.dept } });
    await db.$disconnect();
  });

  /** A week for `who` with entries: [project key | null, day, start, end] */
  async function week_(who: string, rows: [("A" | "B" | null), number, string, string][]) {
    week++;
    const monday = new Date(Date.UTC(2025, 0, 6 + 7 * week));
    const weekStart = monday.toISOString().slice(0, 10);
    const timesheet = await db.timesheet.create({ data: { employeeId: ids[who], weekStart: monday } });
    const entries: string[] = [];
    for (const [project, day, start, end] of rows) {
      const date = new Date(monday.getTime() + day * 86_400_000);
      const [sh, sm] = start.split(":").map(Number);
      const [eh, em] = end.split(":").map(Number);
      const entry = await db.timesheetEntry.create({
        data: {
          timesheetId: timesheet.id,
          projectId: project ? ids[`project${project}`] : null,
          date,
          startTime: start,
          endTime: end,
          hours: (eh * 60 + em - sh * 60 - sm) / 60,
          title: `${project ?? "internal"} work ${tag}`,
          description: `secret detail ${project ?? "internal"}`,
        },
      });
      entries.push(entry.id);
    }
    return { id: timesheet.id, weekStart, entries };
  }

  async function steps(timesheetId: string) {
    const rows = await db.timesheetReview.findMany({ where: { timesheetId } });
    const by = (key: string) => rows.find((r) => r.scopeKey === key)!;
    return {
      rows,
      A: by(`project:${ids.projectA}`),
      B: by(`project:${ids.projectB}`),
      final: by("final"),
      internal: by("internal"),
    };
  }
  const target = async (timesheetId: string, ...reviewIds: string[]) => {
    const t = await db.timesheet.findUniqueOrThrow({ where: { id: timesheetId } });
    const rows = await db.timesheetReview.findMany({ where: { id: { in: reviewIds } } });
    return { timesheetId, submissionVersion: t.submissionVersion, steps: rows.map((r) => ({ id: r.id, version: r.version })) };
  };

  it("single project: the PM's approval is final and locks the week", async () => {
    const w = await week_("dev", [["A", 0, "09:00", "12:00"]]);
    expect((await wf.submitForApproval(db, ids.dev, w.weekStart)).ok).toBe(true);
    const s = await steps(w.id);
    expect(s.rows).toHaveLength(1);
    expect(s.A.reviewerId).toBe(ids.pmA);
    const done = await wf.approveSteps(db, actor("pmA"), await target(w.id, s.A.id), "ok");
    expect(done).toEqual({ ok: true, finalized: true });
    expect((await db.timesheet.findUniqueOrThrow({ where: { id: w.id } })).status).toBe("APPROVED");
    // Locked: nothing can be corrected or resubmitted any more
    const fix = await wf.correctReturnedEntry(db, ids.dev, w.entries[0], {
      date: w.weekStart, start: "09:00", end: "11:00", title: "x", note: "", projectId: ids.projectA,
    });
    expect(fix.ok).toBe(false);
  });

  it("refuses duplicate submissions, even at the same moment", async () => {
    const w = await week_("dev", [["A", 0, "09:00", "12:00"]]);
    const results = await Promise.all([
      wf.submitForApproval(db, ids.dev, w.weekStart),
      wf.submitForApproval(db, ids.dev, w.weekStart),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await db.timesheetReview.count({ where: { timesheetId: w.id } })).toBe(1);
    expect((await db.timesheet.findUniqueOrThrow({ where: { id: w.id } })).submissionVersion).toBe(1);
  });

  it("parallel PM reviews, then the Department Head; no self, no stranger, no stale or double approval", async () => {
    const w = await week_("dev", [["A", 0, "09:00", "12:00"], ["B", 0, "13:30", "17:00"]]);
    await wf.submitForApproval(db, ids.dev, w.weekStart);
    let s = await steps(w.id);
    expect(s.final.status).toBe("WAITING");

    // Self-approval and unauthorized reviewers are refused
    expect((await wf.approveSteps(db, actor("dev"), await target(w.id, s.A.id), "")).ok).toBe(false);
    const stranger = await wf.approveSteps(db, actor("pmB"), await target(w.id, s.A.id), "");
    expect(stranger).toMatchObject({ ok: false, error: expect.stringMatching(/not allowed/) });
    // The final review can't be approved early
    expect((await wf.approveSteps(db, actor("head"), await target(w.id, s.final.id), "")).ok).toBe(false);

    // Two clicks at once: one approval
    const t = await target(w.id, s.A.id);
    const twice = await Promise.all([
      wf.approveSteps(db, actor("pmA"), t, ""),
      wf.approveSteps(db, actor("pmA"), t, ""),
    ]);
    expect(twice.filter((r) => r.ok)).toHaveLength(1);
    // An old version is refused
    expect((await wf.approveSteps(db, actor("pmA"), t, "")).ok).toBe(false);

    await wf.approveSteps(db, actor("pmB"), await target(w.id, s.B.id), "");
    s = await steps(w.id);
    expect(s.final.status).toBe("PENDING");
    expect((await wf.approveSteps(db, actor("head"), await target(w.id, s.final.id), "fine")).ok).toBe(true);
    expect((await db.timesheet.findUniqueOrThrow({ where: { id: w.id } })).status).toBe("APPROVED");
  });

  it("a PM sees full details only for their project, and daily totals for the rest", async () => {
    const w = await week_("dev", [["A", 1, "09:00", "12:00"], ["B", 1, "13:30", "17:00"]]);
    await wf.submitForApproval(db, ids.dev, w.weekStart);
    const detail = await q.getReviewDetail(actor("pmA"), w.id);
    expect(detail?.view).toBe("partial");
    expect(detail?.entries.map((e) => e.id)).toEqual([w.entries[0]]);
    const json = JSON.stringify(detail);
    expect(json).not.toContain(`Bravo ${tag}`);
    expect(json).not.toContain("secret detail B");
    expect(json).not.toContain(w.entries[1]);
    const tuesday = detail!.days[1];
    expect(tuesday).toMatchObject({ reviewed: 3, other: 3.5, total: 6.5 });
    // The final reviewer sees everything; an unrelated person sees nothing
    expect((await q.getReviewDetail(actor("head"), w.id))?.view).toBe("full");
    expect(await q.getReviewDetail(actor("other"), w.id)).toBeNull();
    // Nobody reviews their own week through the review page
    expect(await q.getReviewDetail(actor("dev"), w.id)).toBeNull();
  });

  it("a reviewer sees which notes of an entry came from the calendar", async () => {
    const w = await week_("dev", [["A", 1, "09:00", "11:00"], ["A", 2, "09:00", "10:00"]]);
    const commitment = await db.commitment.create({
      data: {
        title: `Alpha planning ${tag}`,
        category: "PROJECT",
        projectId: ids.projectA,
        startsAt: new Date("2025-01-01T04:00:00Z"),
        endsAt: new Date("2025-01-01T05:00:00Z"),
        localDate: new Date("2025-01-01T00:00:00Z"),
        createdById: ids.pmA,
      },
    });
    try {
      await db.timesheetEntryNote.createMany({
        data: [
          { entryId: w.entries[0], hours: 1, text: "Course page layout", position: 0 },
          { entryId: w.entries[0], hours: 1, text: "Alpha planning · 09:30–10:30", position: 1, commitmentId: commitment.id, scheduleVersion: 1 },
          { entryId: w.entries[1], hours: 1, text: "Bug fixes", position: 0 },
        ],
      });
      await wf.submitForApproval(db, ids.dev, w.weekStart);
      const detail = await q.getReviewDetail(actor("pmA"), w.id);
      const [first, second] = detail!.entries;
      expect(first.calendarHours).toBe(1);
      expect(first.calendarNotes).toEqual([
        { text: "Course page layout", hours: 1, fromCalendar: false },
        { text: "Alpha planning · 09:30–10:30", hours: 1, fromCalendar: true },
      ]);
      // No calendar time: shown as before, from its description
      expect(second.calendarHours).toBe(0);
      expect(second.calendarNotes).toBeNull();
    } finally {
      await db.commitment.delete({ where: { id: commitment.id } });
    }
  });

  it("request changes on one entry: only it unlocks; unaffected approvals survive the resubmission", async () => {
    const w = await week_("dev", [["A", 2, "09:00", "12:00"], ["B", 2, "13:30", "17:00"], ["A", 3, "09:00", "12:00"]]);
    await wf.submitForApproval(db, ids.dev, w.weekStart);
    let s = await steps(w.id);
    await wf.approveSteps(db, actor("pmA"), await target(w.id, s.A.id), "");

    // A reason is required, and only entries of the reviewer's own scope
    expect((await wf.requestChanges(db, actor("pmB"), await target(w.id, s.B.id), "short", [w.entries[1]])).ok).toBe(false);
    expect((await wf.requestChanges(db, actor("pmB"), await target(w.id, s.B.id), "Please fix the end time", [w.entries[0]])).ok).toBe(false);
    expect((await wf.requestChanges(db, actor("pmB"), await target(w.id, s.B.id), "Please fix the end time", [w.entries[1]])).ok).toBe(true);

    s = await steps(w.id);
    expect(s.A.status).toBe("APPROVED"); // partial approval kept
    expect(s.B.status).toBe("CHANGES_REQUESTED");
    expect((await db.timesheet.findUniqueOrThrow({ where: { id: w.id } })).status).toBe("SUBMITTED");

    // A locked (not returned) entry can't be changed, the returned one can
    const input = { date: w.weekStart, start: "09:00", end: "11:00", title: "x", note: "", projectId: ids.projectA };
    expect((await wf.correctReturnedEntry(db, ids.dev, w.entries[0], input)).ok).toBe(false);
    const day2 = new Date(new Date(`${w.weekStart}T00:00:00Z`).getTime() + 2 * 86_400_000).toISOString().slice(0, 10);
    expect(
      (await wf.correctReturnedEntry(db, ids.dev, w.entries[1], { ...input, date: day2, start: "13:30", end: "16:00", projectId: ids.projectB })).ok,
    ).toBe(true);

    const version = (await db.timesheet.findUniqueOrThrow({ where: { id: w.id } })).submissionVersion;
    expect((await wf.resubmitCorrections(db, ids.dev, w.id, version - 1, "")).ok).toBe(false); // stale
    expect((await wf.resubmitCorrections(db, ids.dev, w.id, version, "Fixed")).ok).toBe(true);
    s = await steps(w.id);
    expect(s.A.status).toBe("APPROVED"); // unchanged project keeps its approval
    expect(s.B.status).toBe("PENDING");
    expect(s.final.status).toBe("WAITING");
    expect(await db.timesheetEntryReturn.count({ where: { timesheetId: w.id, resolvedAt: null } })).toBe(0);

    // Moving a returned entry to another project reopens that project's approval
    await wf.requestChanges(db, actor("pmB"), await target(w.id, s.B.id), "This was really Alpha work", [w.entries[1]]);
    await wf.correctReturnedEntry(db, ids.dev, w.entries[1], { ...input, date: day2, start: "13:30", end: "16:00", projectId: ids.projectA });
    const v2 = (await db.timesheet.findUniqueOrThrow({ where: { id: w.id } })).submissionVersion;
    await wf.resubmitCorrections(db, ids.dev, w.id, v2, "Moved to Alpha");
    s = await steps(w.id);
    expect(s.A.status).toBe("PENDING");
    expect(s.B.status).toBe("SUPERSEDED");
    // With one project left, the PM's decision is final again
    expect(s.final.status).toBe("SUPERSEDED");

    const history = await q.loadWeekApprovals(ids.dev, [w.id]);
    const actions = history.get(w.id)!.history.map((e) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining(["Submitted the week", "Approved", "Requested changes", "Corrected an entry", "Resubmitted corrections"]),
    );
  });

  it("recall: only the owner, only the version they saw, and the entries stay as they were", async () => {
    const w = await week_("dev", [["A", 0, "09:00", "12:00"], ["B", 0, "13:30", "17:00"]]);
    await wf.submitForApproval(db, ids.dev, w.weekStart);
    const entries = () => db.timesheetEntry.findMany({ where: { timesheetId: w.id }, orderBy: { id: "asc" } });
    const before = await entries();

    expect(await wf.recallTimesheet(db, ids.other, w.id, 1)).toMatchObject({ ok: false, error: expect.stringMatching(/no longer exists/) });
    expect(await wf.recallTimesheet(db, ids.dev, w.id, 0)).toMatchObject({ ok: false, error: expect.stringMatching(/changed since/) });
    expect((await db.timesheet.findUniqueOrThrow({ where: { id: w.id } })).status).toBe("SUBMITTED");
    expect((await q.loadWeekApprovals(ids.dev, [w.id])).get(w.id)?.canRecall).toBe(true);

    expect(await wf.recallTimesheet(db, ids.dev, w.id, 1)).toEqual({ ok: true });
    expect(await db.timesheet.findUniqueOrThrow({ where: { id: w.id } })).toMatchObject({
      status: "DRAFT", submittedAt: null, submissionVersion: 1,
    });
    expect((await steps(w.id)).rows.every((s) => s.status === "SUPERSEDED" && s.version === 2)).toBe(true);
    expect(await entries()).toEqual(before);
    const log = await db.auditLog.findFirstOrThrow({ where: { entityId: w.id, action: "TIMESHEET_RECALLED" } });
    expect(log).toMatchObject({
      actorId: ids.dev,
      details: { actorRole: "Employee", fromStatus: "SUBMITTED", toStatus: "DRAFT", version: 1 },
    });

    // A second click, or another tab: it is a draft already, and no reviewer did that
    expect(await wf.recallTimesheet(db, ids.dev, w.id, 1)).toMatchObject({ ok: false, error: expect.stringMatching(/changed since/) });
  });

  it("recall: the week leaves the inbox, and a reviewer's open page can't approve it", async () => {
    const w = await week_("dev", [["A", 0, "09:00", "12:00"], ["B", 0, "13:30", "17:00"]]);
    const filters = { tab: "mine", q: "", project: "", week: w.weekStart, status: "", sort: "oldest", page: 1 } as const;
    const inbox = async () => (await q.listInbox(actor("pmA"), filters)).rows.map((row) => row.timesheetId);
    await wf.submitForApproval(db, ids.dev, w.weekStart);
    const open = await target(w.id, (await steps(w.id)).A.id);
    const { pending } = await q.approvalNavInfo(actor("pmA"));
    expect(await inbox()).toEqual([w.id]);

    await wf.recallTimesheet(db, ids.dev, w.id, 1);
    expect(await inbox()).toEqual([]);
    expect((await q.approvalNavInfo(actor("pmA"))).pending).toBe(pending - 1);
    expect(await q.getReviewDetail(actor("pmA"), w.id)).toBeNull();
    expect((await wf.approveSteps(db, actor("pmA"), open, "")).ok).toBe(false);

    // Only the reviewers who had it pending hear about it, not the final reviewer
    const body = `dev ${tag} recalled ${weekRangeLabel(w.weekStart)}. You don't need to review it.`;
    const notes = await db.calendarNotification.findMany({ where: { type: "TIMESHEET_RECALLED", body } });
    expect(notes.map((n) => n.recipientId).sort()).toEqual([ids.pmA, ids.pmB].sort());
    expect(notes[0]).toMatchObject({ title: `Timesheet recalled: dev ${tag}`, linkPath: "/approvals" });

    // Nor after the week was submitted again
    await wf.submitForApproval(db, ids.dev, w.weekStart);
    expect((await wf.approveSteps(db, actor("pmA"), open, "")).ok).toBe(false);
  });

  it("recall, then submit again: every step reopens, the reviewers hear again, and it can be recalled again", async () => {
    const w = await week_("dev", [["A", 0, "09:00", "12:00"], ["B", 0, "13:30", "17:00"]]);
    const first = new Date("2025-06-02T06:00:00Z");
    const second = new Date("2025-06-05T06:00:00Z");
    await wf.submitForApproval(db, ids.dev, w.weekStart, first);
    await wf.recallTimesheet(db, ids.dev, w.id, 1);

    const assigned = () =>
      db.calendarNotification.count({
        where: { type: "TIMESHEET_REVIEW_ASSIGNED", linkPath: `/approvals/${w.id}`, recipientId: { in: [ids.pmA, ids.pmB] } },
      });
    expect(await assigned()).toBe(2);
    expect((await wf.submitForApproval(db, ids.dev, w.weekStart, second)).ok).toBe(true);
    expect(await assigned()).toBe(4);
    const s = await steps(w.id);
    expect([s.A.status, s.B.status, s.final.status]).toEqual(["PENDING", "PENDING", "WAITING"]);
    // The overdue clock starts again
    expect(s.A.activatedAt).toEqual(second);

    // Nobody asked for changes, so it isn't "Resubmitted" and can still be approved in bulk
    expect((await q.getReviewDetail(actor("pmA"), w.id))?.status).toBe("PENDING_PROJECT_REVIEW");
    expect(await q.bulkIneligibility(actor("pmA"), await target(w.id, s.A.id))).toBeNull();
    expect(await wf.recallTimesheet(db, ids.dev, w.id, 2)).toEqual({ ok: true });
  });

  it("recall is refused once a reviewer has acted, also after the corrections are resubmitted", async () => {
    const refused = { ok: false, error: "A reviewer has already acted on this timesheet, so it can't be recalled." };
    const w = await week_("dev", [["A", 0, "09:00", "12:00"], ["B", 0, "13:30", "17:00"]]);
    await wf.submitForApproval(db, ids.dev, w.weekStart);
    let s = await steps(w.id);
    await wf.approveSteps(db, actor("pmA"), await target(w.id, s.A.id), "");
    expect(await wf.recallTimesheet(db, ids.dev, w.id, 1)).toEqual(refused);

    const sent = await week_("dev", [["A", 0, "09:00", "12:00"]]);
    await wf.submitForApproval(db, ids.dev, sent.weekStart);
    s = await steps(sent.id);
    await wf.requestChanges(db, actor("pmA"), await target(sent.id, s.A.id), "Please fix the end time", [sent.entries[0]]);
    expect(await wf.recallTimesheet(db, ids.dev, sent.id, 1)).toEqual(refused);
    expect((await wf.resubmitCorrections(db, ids.dev, sent.id, 1, "")).ok).toBe(true);
    expect(await wf.recallTimesheet(db, ids.dev, sent.id, 2)).toEqual(refused);
    expect((await q.loadWeekApprovals(ids.dev, [sent.id])).get(sent.id)).toMatchObject({ canRecall: false, status: "RESUBMITTED" });

    // Approved and locked
    s = await steps(sent.id);
    await wf.approveSteps(db, actor("pmA"), await target(sent.id, s.A.id), "");
    expect(await wf.recallTimesheet(db, ids.dev, sent.id, 2)).toEqual(refused);
  });

  it("a recall and an approval at the same moment never both succeed", async () => {
    for (let round = 0; round < 5; round++) {
      const w = await week_("dev", [["A", 0, "09:00", "12:00"]]);
      await wf.submitForApproval(db, ids.dev, w.weekStart);
      const t = await target(w.id, (await steps(w.id)).A.id);
      const recall = () => wf.recallTimesheet(db, ids.dev, w.id, 1);
      const approve = () => wf.approveSteps(db, actor("pmA"), t, "");
      // Each gets to go first in some rounds
      const results = await Promise.all(round % 2 ? [recall(), approve()] : [approve(), recall()]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      const { status } = await db.timesheet.findUniqueOrThrow({ where: { id: w.id } });
      const recalled = results[round % 2 ? 0 : 1].ok;
      expect(status).toBe(recalled ? "DRAFT" : "APPROVED");
    }
  });

  it("rule 8: a PM's own project goes to the Department Head, who decides it with the final review at once", async () => {
    const w = await week_("pmA", [["A", 0, "09:00", "12:00"], ["B", 0, "13:30", "16:00"]]);
    await wf.submitForApproval(db, ids.pmA, w.weekStart);
    let s = await steps(w.id);
    expect(s.A.reviewerId).toBe(ids.head);
    expect(s.B.reviewerId).toBe(ids.pmB);
    await wf.approveSteps(db, actor("pmB"), await target(w.id, s.B.id), "");
    s = await steps(w.id);
    expect(s.final.status).toBe("PENDING");
    // One decision: the final review also approves the head's project step
    expect((await wf.approveSteps(db, actor("head"), await target(w.id, s.final.id), "")).ok).toBe(true);
    expect((await db.timesheet.findUniqueOrThrow({ where: { id: w.id } })).status).toBe("APPROVED");
  });

  it("bulk approval re-checks each week and skips long days", async () => {
    const long = await week_("dev", [["A", 0, "07:00", "12:30"], ["A", 0, "13:30", "19:00"]]);
    const fine = await week_("dev", [["A", 0, "09:00", "12:00"]]);
    await wf.submitForApproval(db, ids.dev, long.weekStart);
    await wf.submitForApproval(db, ids.dev, fine.weekStart);
    const sLong = await steps(long.id);
    const sFine = await steps(fine.id);
    expect(await q.bulkIneligibility(actor("pmA"), await target(long.id, sLong.A.id))).toMatch(/warnings/);
    expect(await q.bulkIneligibility(actor("pmA"), await target(fine.id, sFine.A.id))).toBeNull();
    expect(await q.bulkIneligibility(actor("pmB"), await target(fine.id, sFine.A.id))).toBe("Not waiting on you");
  });
});
