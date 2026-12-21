/*
 * Copying an earlier week and adding tasks to a week, against a real
 * PostgreSQL database (server/timesheet/copy-week.ts). Runs only when
 * CALENDAR_TEST_DATABASE_URL points at an ISOLATED, already-migrated test
 * database. Its people, projects, tasks and timesheets use a random tag and
 * are removed afterwards. The weeks (Mar 2031) are synthetic.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { GridWeek } from "@/lib/timesheet/grid";
import {
  CALENDAR_DB_URL,
  createCalendarFixture,
  type CalendarFixture,
} from "./helpers/calendar-db";

const LAST = "2031-03-03";
const WEEK = "2031-03-10";
/** Friday 14 Mar 2031, 18:00 in Colombo */
const NOW = new Date("2031-03-14T12:30:00Z");
const dbDate = (date: string) => new Date(`${date}T00:00:00Z`);

describe.skipIf(!CALENDAR_DB_URL)("copying an earlier week (database)", () => {
  let fx: CalendarFixture;
  let svc: typeof import("@/server/timesheet/copy-week");
  let load: typeof import("@/lib/timesheet/load-grid").loadTimesheetGrid;
  const tasks: Record<string, string> = {};

  /** Copies both tasks and all hours of the week made in beforeEach */
  const everything = () => ({
    weekStart: WEEK,
    taskIds: [tasks.login, tasks.report],
    hours: true,
    cells: 3,
    totalHours: 9,
  });

  async function sheet(weekStart: string, key = "dev") {
    return fx.db.timesheet.findFirst({
      where: { employeeId: fx.ids[key], weekStart: dbDate(weekStart) },
      include: { entries: { include: { notes: true } }, tasks: true },
    });
  }

  /** The week as My timesheet loads it */
  async function loadWeek(key = "dev"): Promise<GridWeek> {
    const { weeks } = await load(fx.ids[key], WEEK);
    return weeks.find((week) => week.weekStart === WEEK)!;
  }
  const rowIds = (week: GridWeek) =>
    week.groups.flatMap((group) => group.rows.map((row) => row.id));

  beforeAll(async () => {
    fx = await createCalendarFixture();
    svc = await import("@/server/timesheet/copy-week");
    load = (await import("@/lib/timesheet/load-grid")).loadTimesheetGrid;
    for (const [key, project] of [
      ["login", "alpha"],
      ["report", "bravo"],
      ["spare", "alpha"],
    ]) {
      const task = await fx.db.projectTask.create({
        data: { projectId: fx.ids[project], title: `${key} ${fx.tag}` },
      });
      tasks[key] = task.id;
    }
  });

  beforeEach(async () => {
    await fx.db.projectTask.updateMany({
      where: { id: { in: Object.values(tasks) } },
      data: { isActive: true },
    });
    await fx.db.timesheet.deleteMany({
      where: { employeeId: { in: [fx.ids.dev, fx.ids.outsider] } },
    });
    // Last week: 4 h and 2 h on two tasks and 3 h of Admin, 9 h in all
    await fx.db.timesheet.create({
      data: {
        employeeId: fx.ids.dev,
        weekStart: dbDate(LAST),
        entries: {
          create: [
            {
              taskId: tasks.login,
              projectId: fx.ids.alpha,
              date: dbDate("2031-03-03"),
              hours: 4,
              title: "login",
              description: "4 h: Form",
              notes: { create: { hours: 4, text: "Form", position: 0 } },
            },
            {
              taskId: tasks.report,
              projectId: fx.ids.bravo,
              date: dbDate("2031-03-04"),
              hours: 2,
              title: "report",
              description: "",
            },
            {
              category: "ADMIN",
              date: dbDate("2031-03-05"),
              hours: 3,
              title: "Admin",
              description: "",
            },
          ],
        },
      },
    });
  });

  afterAll(async () => {
    if (!fx) return;
    const people = Object.entries(fx.ids)
      .filter(([k]) => !["dept", "otherDept", "alpha", "bravo"].includes(k))
      .map(([, v]) => v);
    await fx.db.timesheet.deleteMany({ where: { employeeId: { in: people } } });
    await fx.db.projectTask.deleteMany({
      where: { projectId: { in: [fx.ids.alpha, fx.ids.bravo] } },
    });
    await fx.cleanup();
  });

  it("copies the tasks and hours to the same weekdays, without notes", async () => {
    expect(await svc.copyWeek(fx.ids.dev, everything(), NOW)).toEqual({
      ok: true,
    });

    const saved = (await sheet(WEEK))!;
    expect(saved.entries).toHaveLength(3);
    const login = saved.entries.find((entry) => entry.taskId === tasks.login)!;
    expect(login).toMatchObject({
      projectId: fx.ids.alpha,
      category: null,
      date: dbDate("2031-03-10"),
      title: `login ${fx.tag}`,
      description: "",
      source: "MANUAL",
      notes: [],
    });
    expect(Number(login.hours)).toBe(4);
    expect(
      saved.entries.find((entry) => entry.category === "ADMIN"),
    ).toMatchObject({
      projectId: null,
      date: dbDate("2031-03-12"),
      title: "Admin",
    });
  });

  it("keeps copied tasks as rows after loading again, even without hours", async () => {
    const input = { ...everything(), hours: false, cells: 0, totalHours: 0 };
    expect(await svc.copyWeek(fx.ids.dev, input, NOW)).toEqual({ ok: true });

    expect((await sheet(WEEK))!.entries).toHaveLength(0);
    expect(rowIds(await loadWeek())).toEqual(
      expect.arrayContaining([`task:${tasks.login}`, `task:${tasks.report}`]),
    );
    // An empty row goes when its task is closed
    await fx.db.projectTask.update({
      where: { id: tasks.login },
      data: { isActive: false },
    });
    expect(rowIds(await loadWeek())).not.toContain(`task:${tasks.login}`);
  });

  it("can't copy another person's week", async () => {
    const result = await svc.copyWeek(fx.ids.outsider, everything(), NOW);
    expect(result.ok).toBe(false);
    expect(await sheet(WEEK, "outsider")).toBeNull();
    expect(await sheet(WEEK)).toBeNull();
  });

  it("refuses submitted and approved weeks", async () => {
    for (const status of ["SUBMITTED", "APPROVED"] as const) {
      await fx.db.timesheet.deleteMany({
        where: { employeeId: fx.ids.dev, weekStart: dbDate(WEEK) },
      });
      await fx.db.timesheet.create({
        data: { employeeId: fx.ids.dev, weekStart: dbDate(WEEK), status },
      });
      const word = status === "APPROVED" ? "approved" : "submitted";
      const refused = {
        ok: false,
        error: `This week has been ${word}, so its time can't be changed.`,
      };
      expect(await svc.copyWeek(fx.ids.dev, everything(), NOW)).toEqual(
        refused,
      );
      expect(
        await svc.addWeekTask(
          fx.ids.dev,
          { weekStart: WEEK, taskId: tasks.spare },
          NOW,
        ),
      ).toEqual(refused);
      expect(await sheet(WEEK)).toMatchObject({ entries: [], tasks: [] });
    }
  });

  it("saves nothing when the earlier week changed since the preview", async () => {
    await fx.db.timesheetEntry.updateMany({
      where: { taskId: tasks.report, timesheet: { employeeId: fx.ids.dev } },
      data: { hours: 5 },
    });
    expect(await svc.copyWeek(fx.ids.dev, everything(), NOW)).toEqual({
      ok: false,
      error:
        "This timesheet changed since you opened it. Reload the page to see the latest version.",
    });
    expect(await sheet(WEEK)).toBeNull();
  });

  it("makes no duplicates when two copies are sent at once", async () => {
    const results = await Promise.all([
      svc.copyWeek(fx.ids.dev, everything(), NOW),
      svc.copyWeek(fx.ids.dev, everything(), NOW),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    const saved = (await sheet(WEEK))!;
    expect(saved.entries).toHaveLength(3);
    expect(saved.tasks).toHaveLength(2);
  });

  it("checks the values it is given", async () => {
    for (const wrong of [
      { weekStart: "2031-03-11" },
      { weekStart: "2031-03-17" },
      { taskIds: [tasks.login, tasks.login] },
      { taskIds: [], cells: 0 },
      { cells: 1.5 },
      { totalHours: Number.NaN },
    ]) {
      const result = await svc.copyWeek(
        fx.ids.dev,
        { ...everything(), ...wrong },
        NOW,
      );
      expect(result.ok, JSON.stringify(wrong)).toBe(false);
    }
    expect(await sheet(WEEK)).toBeNull();
  });

  it("keeps a task added by hand, once, and only from the person's projects", async () => {
    const input = { weekStart: WEEK, taskId: tasks.spare };
    expect(await svc.addWeekTask(fx.ids.dev, input, NOW)).toEqual({ ok: true });
    expect(await svc.addWeekTask(fx.ids.dev, input, NOW)).toEqual({ ok: true });
    expect((await sheet(WEEK))!.tasks).toHaveLength(1);
    expect(rowIds(await loadWeek())).toContain(`task:${tasks.spare}`);

    expect(await svc.addWeekTask(fx.ids.outsider, input, NOW)).toEqual({
      ok: false,
      error: "This task isn't on one of your projects.",
    });
    expect(await sheet(WEEK, "outsider")).toBeNull();
  });
});
