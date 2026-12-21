/*
 * Adding calendar time to a timesheet, against a real PostgreSQL database
 * (server/timesheet/calendar-time.ts). Runs only when
 * CALENDAR_TEST_DATABASE_URL points at an ISOLATED, already-migrated test
 * database. Its people, projects, meetings and timesheets use a random tag
 * and are removed afterwards. The week (3-7 Mar 2031) is synthetic.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CALENDAR_DB_URL,
  createCalendarFixture,
  type CalendarFixture,
} from "./helpers/calendar-db";

const WEEK = "2031-03-03";
/** Friday 7 Mar 2031, 18:00 in Colombo: Monday to Thursday are over */
const NOW = new Date("2031-03-07T12:30:00Z");

/** A Colombo wall-clock time as a UTC instant */
function at(date: string, time: string): Date {
  return new Date(new Date(`${date}T${time}:00Z`).getTime() - 330 * 60_000);
}

describe.skipIf(!CALENDAR_DB_URL)("calendar time on the timesheet (database)", () => {
  let fx: CalendarFixture;
  let svc: typeof import("@/server/timesheet/calendar-time");
  const meeting: Record<string, string> = {};
  const employee = (key: string) =>
    fx.db.employeeProfile.findUniqueOrThrow({ where: { id: fx.ids[key] } });

  async function makeMeeting(
    key: string,
    data: {
      title: string;
      date: string;
      from: string;
      to: string;
      category?: "PROJECT" | "DEPARTMENT" | "COMPANY" | "PERSONAL";
      kind?: "MEETING" | "LEARNING";
      project?: "alpha" | "bravo";
      status?: "ACCEPTED" | "PENDING" | "DECLINED";
    },
  ) {
    const category = data.category ?? (data.project ? "PROJECT" : "DEPARTMENT");
    const c = await fx.db.commitment.create({
      data: {
        title: `${data.title} ${fx.tag}`,
        category,
        kind: data.kind ?? "MEETING",
        startsAt: at(data.date, data.from),
        endsAt: at(data.date, data.to),
        localDate: new Date(`${data.date}T00:00:00Z`),
        projectId: data.project ? fx.ids[data.project] : null,
        departmentId: category === "DEPARTMENT" ? fx.ids.dept : null,
        createdById: fx.ids.pm,
        participants: {
          create: {
            employeeId: fx.ids.dev,
            status: data.status ?? "ACCEPTED",
            addedById: fx.ids.pm,
          },
        },
      },
    });
    meeting[key] = c.id;
  }

  async function cell(where: { date: string; category?: "MEETING" | "TRAINING" | "OTHER"; taskId?: string }) {
    return fx.db.timesheetEntry.findFirst({
      where: {
        timesheet: { employeeId: fx.ids.dev, weekStart: new Date(`${WEEK}T00:00:00Z`) },
        date: new Date(`${where.date}T00:00:00Z`),
        ...(where.taskId ? { taskId: where.taskId } : { category: where.category }),
      },
      include: { notes: { orderBy: { position: "asc" } } },
    });
  }

  beforeAll(async () => {
    fx = await createCalendarFixture();
    svc = await import("@/server/timesheet/calendar-time");
    await makeMeeting("alphaSync", { title: "Alpha sync", date: "2031-03-03", from: "10:00", to: "11:00", project: "alpha" });
    await makeMeeting("alphaReview", { title: "Alpha review", date: "2031-03-04", from: "15:00", to: "15:40", project: "alpha" });
    await makeMeeting("deptMeeting", { title: "Department meeting", date: "2031-03-03", from: "14:00", to: "14:30" });
    await makeMeeting("course", { title: "Security course", date: "2031-03-04", from: "09:00", to: "10:30", kind: "LEARNING" });
    await makeMeeting("wednesday", { title: "Wednesday planning", date: "2031-03-05", from: "11:00", to: "12:00" });
    await makeMeeting("later", { title: "Friday retro", date: "2031-03-07", from: "19:00", to: "20:00" });
    await makeMeeting("declined", { title: "Declined call", date: "2031-03-03", from: "16:00", to: "17:00", status: "DECLINED" });
    await makeMeeting("pending", { title: "Pending demo", date: "2031-03-06", from: "09:00", to: "09:30", status: "PENDING" });

    // Time already on the week: a stand-up note on Monday's Meeting row and
    // a long Wednesday
    const sheet = await fx.db.timesheet.create({
      data: { employeeId: fx.ids.dev, weekStart: new Date(`${WEEK}T00:00:00Z`) },
    });
    await fx.db.timesheetEntry.create({
      data: {
        timesheetId: sheet.id,
        category: "MEETING",
        date: new Date("2031-03-03T00:00:00Z"),
        hours: 1,
        title: "Meeting",
        description: "Stand-ups",
        source: "MANUAL",
        notes: { create: { hours: 1, text: "Stand-ups", position: 0 } },
      },
    });
    await fx.db.timesheetEntry.create({
      data: {
        timesheetId: sheet.id,
        category: "OTHER",
        date: new Date("2031-03-05T00:00:00Z"),
        hours: 11.5,
        title: "Other",
        description: "Release night",
        source: "MANUAL",
      },
    });
  });

  afterAll(async () => {
    if (!fx) return;
    const people = Object.entries(fx.ids)
      .filter(([k]) => !["dept", "otherDept", "alpha", "bravo"].includes(k))
      .map(([, v]) => v);
    await fx.db.timesheet.deleteMany({ where: { employeeId: { in: people } } });
    await fx.db.projectTask.deleteMany({ where: { projectId: { in: [fx.ids.alpha, fx.ids.bravo] } } });
    await fx.cleanup();
  });

  it("adds several meetings at once, each on its own row and linked to its meeting", async () => {
    const dev = await employee("dev");
    const result = await svc.addCalendarTime(
      dev,
      { weekStart: WEEK, commitmentIds: [meeting.alphaSync, meeting.deptMeeting, meeting.course, meeting.pending] },
      NOW,
    );
    expect(result).toEqual({ ok: true });

    const task = await fx.db.projectTask.findFirstOrThrow({
      where: { projectId: fx.ids.alpha, source: "CALENDAR" },
    });
    expect(task.title).toBe("Project meetings");

    const project = await cell({ date: "2031-03-03", taskId: task.id });
    expect(Number(project!.hours)).toBe(1);
    expect(project!.projectId).toBe(fx.ids.alpha);
    expect(project!.notes.map((n) => [Number(n.hours), n.commitmentId, n.scheduleVersion])).toEqual([
      [1, meeting.alphaSync, 1],
    ]);
    expect(project!.notes[0].text).toBe(`Alpha sync ${fx.tag} · 10:00–11:00`);

    // Added after the stand-up note that was already there
    const monday = await cell({ date: "2031-03-03", category: "MEETING" });
    expect(Number(monday!.hours)).toBe(1.5);
    expect(monday!.notes.map((n) => [n.text, n.commitmentId])).toEqual([
      ["Stand-ups", null],
      [`Department meeting ${fx.tag} · 14:00–14:30`, meeting.deptMeeting],
    ]);
    expect(monday!.description).toContain("Stand-ups");
    expect(monday!.description).toContain("Department meeting");

    expect(Number((await cell({ date: "2031-03-04", category: "TRAINING" }))!.hours)).toBe(1.5);
    // A pending invitation can be added when picked
    expect(Number((await cell({ date: "2031-03-06", category: "MEETING" }))!.hours)).toBe(0.5);
  });

  it("uses the same Project meetings task for the project's next meeting", async () => {
    const dev = await employee("dev");
    expect(
      await svc.addCalendarTime(dev, { weekStart: WEEK, commitmentIds: [meeting.alphaReview] }, NOW),
    ).toEqual({ ok: true });
    const tasks = await fx.db.projectTask.findMany({ where: { projectId: fx.ids.alpha, source: "CALENDAR" } });
    expect(tasks).toHaveLength(1);
    // 15:00-15:40 rounds to 45 min
    expect(Number((await cell({ date: "2031-03-04", taskId: tasks[0].id }))!.hours)).toBe(0.75);
  });

  it("adds nothing when one of the meetings can't be added", async () => {
    const dev = await employee("dev");
    const before = await fx.db.timesheetEntryNote.count({ where: { commitmentId: { not: null }, entry: { timesheet: { employeeId: fx.ids.dev } } } });

    const already = await svc.addCalendarTime(dev, { weekStart: WEEK, commitmentIds: [meeting.alphaSync] }, NOW);
    expect(already.ok).toBe(false);

    const notOver = await svc.addCalendarTime(dev, { weekStart: WEEK, commitmentIds: [meeting.later] }, NOW);
    expect(notOver).toMatchObject({ ok: false });
    expect(!notOver.ok && notOver.error).toContain("after it ends at 20:00");

    const declined = await svc.addCalendarTime(dev, { weekStart: WEEK, commitmentIds: [meeting.declined] }, NOW);
    expect(declined.ok).toBe(false);

    // Over 12 hours on Wednesday (11.5 h already there)
    const tooLong = await svc.addCalendarTime(dev, { weekStart: WEEK, commitmentIds: [meeting.wednesday] }, NOW);
    expect(!tooLong.ok && tooLong.error).toContain("12 hours");

    // Someone else's meeting isn't on their calendar
    const dev2 = await employee("dev2");
    const notMine = await svc.addCalendarTime(dev2, { weekStart: WEEK, commitmentIds: [meeting.deptMeeting] }, NOW);
    expect(!notMine.ok && notMine.error).toContain("isn't on your calendar");

    const after = await fx.db.timesheetEntryNote.count({ where: { commitmentId: { not: null }, entry: { timesheet: { employeeId: fx.ids.dev } } } });
    expect(after).toBe(before);
  });

  it("checks the values it is given", async () => {
    const dev = await employee("dev");
    for (const input of [
      { weekStart: "2031-03-04", commitmentIds: [meeting.course] },
      { weekStart: WEEK, commitmentIds: [] },
      { weekStart: WEEK, commitmentIds: [meeting.course, meeting.course] },
      { weekStart: WEEK, commitmentIds: [42] },
    ]) {
      expect((await svc.addCalendarTime(dev, input as never, NOW)).ok).toBe(false);
    }
  });

  it("can't change a week that is in review", async () => {
    const dev = await employee("dev");
    await fx.db.timesheet.updateMany({ where: { employeeId: fx.ids.dev }, data: { status: "SUBMITTED" } });
    try {
      const added = await svc.addCalendarTime(dev, { weekStart: WEEK, commitmentIds: [meeting.alphaReview] }, NOW);
      expect(added.ok).toBe(false);
      const removed = await svc.removeCalendarTime(dev, { weekStart: WEEK, commitmentId: meeting.deptMeeting });
      expect(!removed.ok && removed.error).toContain("in review");
    } finally {
      await fx.db.timesheet.updateMany({ where: { employeeId: fx.ids.dev }, data: { status: "DRAFT" } });
    }
  });

  it("takes a meeting back off, keeping the cell's other notes", async () => {
    const dev = await employee("dev");
    expect(
      await svc.removeCalendarTime(dev, { weekStart: WEEK, commitmentId: meeting.deptMeeting }),
    ).toEqual({ ok: true });
    const monday = await cell({ date: "2031-03-03", category: "MEETING" });
    expect(Number(monday!.hours)).toBe(1);
    expect(monday!.notes.map((n) => n.text)).toEqual(["Stand-ups"]);
    expect(monday!.description).not.toContain("Department meeting");

    // Its only note: the cell goes
    expect(await svc.removeCalendarTime(dev, { weekStart: WEEK, commitmentId: meeting.alphaSync })).toEqual({ ok: true });
    const task = await fx.db.projectTask.findFirstOrThrow({ where: { projectId: fx.ids.alpha, source: "CALENDAR" } });
    expect(await cell({ date: "2031-03-03", taskId: task.id })).toBeNull();

    const again = await svc.removeCalendarTime(dev, { weekStart: WEEK, commitmentId: meeting.alphaSync });
    expect(!again.ok && again.error).toContain("isn't on your timesheet");

    // ...and it can be added again
    expect(
      await svc.addCalendarTime(dev, { weekStart: WEEK, commitmentIds: [meeting.alphaSync, meeting.deptMeeting] }, NOW),
    ).toEqual({ ok: true });
  });
});
