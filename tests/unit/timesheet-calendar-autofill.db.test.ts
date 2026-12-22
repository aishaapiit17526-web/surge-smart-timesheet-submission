/*
 * Calendar auto-fill against a real PostgreSQL database
 * (server/timesheet/calendar-time.ts). Runs only when
 * CALENDAR_TEST_DATABASE_URL points at an ISOLATED, already-migrated test
 * database. Its people, projects, meetings and timesheets use a random tag
 * and are removed afterwards. The week (3-7 Mar 2031) is synthetic, and
 * every test starts with an empty calendar and no timesheet.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CALENDAR_DB_URL, createCalendarFixture, type CalendarFixture } from "./helpers/calendar-db";

const WEEK = "2031-03-03";
const [MON, TUE, WED, THU, FRI] = ["03", "04", "05", "06", "07"].map((d) => `2031-03-${d}`);
/** Friday 7 Mar 2031, 18:00 in Colombo */
const NOW = new Date("2031-03-07T12:30:00Z");

/** A Colombo wall-clock time as a UTC instant */
const at = (date: string, time: string) =>
  new Date(new Date(`${date}T${time}:00Z`).getTime() - 330 * 60_000);
const dbDate = (date: string) => new Date(`${date}T00:00:00Z`);

describe.skipIf(!CALENDAR_DB_URL)("calendar auto-fill (database)", () => {
  let fx: CalendarFixture;
  let svc: typeof import("@/server/timesheet/calendar-time");
  let cells: typeof import("@/server/timesheet/save-cell");
  let wf: typeof import("@/server/timesheet-approvals/workflow");
  let queries: typeof import("@/server/timesheet-approvals/queries");
  let loader: typeof import("@/lib/timesheet/load-calendar-week");
  let calendar: typeof import("@/server/calendar/commitments");
  let queriesOf: typeof import("@/server/calendar/queries");
  let grid: typeof import("@/lib/timesheet/load-grid");

  const people = () =>
    Object.entries(fx.ids)
      .filter(([k]) => !["dept", "otherDept", "alpha", "bravo"].includes(k))
      .map(([, v]) => v);
  const employee = (key: string) =>
    fx.db.employeeProfile.findUniqueOrThrow({ where: { id: fx.ids[key] } });

  async function make(
    title: string,
    date: string,
    from: string,
    to: string,
    data: {
      project?: "alpha" | "bravo";
      personal?: boolean | null;
      kind?: "MEETING" | "LEARNING" | "FOCUS";
      status?: "ACCEPTED" | "PENDING" | "DECLINED";
      who?: string;
    } = {},
  ) {
    const isPersonal = data.personal !== undefined;
    const who = fx.ids[data.who ?? "dev"];
    const { id } = await fx.db.commitment.create({
      data: {
        title: `${title} ${fx.tag}`,
        category: isPersonal ? "PERSONAL" : data.project ? "PROJECT" : "DEPARTMENT",
        kind: data.kind ?? "MEETING",
        countsAsWork: data.personal ?? null,
        startsAt: at(date, from),
        endsAt: at(date, to),
        localDate: dbDate(date),
        projectId: data.project ? fx.ids[data.project] : null,
        departmentId: !isPersonal && !data.project ? fx.ids.dept : null,
        createdById: isPersonal ? who : fx.ids.pm,
        participants: {
          create: {
            employeeId: who,
            status: data.status ?? "ACCEPTED",
            isOrganiser: isPersonal,
            addedById: fx.ids.pm,
          },
        },
      },
    });
    return id;
  }
  const move = (id: string, date: string, from: string, to: string) =>
    fx.db.commitment.update({
      where: { id },
      data: {
        startsAt: at(date, from),
        endsAt: at(date, to),
        localDate: dbDate(date),
        scheduleVersion: { increment: 1 },
      },
    });

  const sync = async (now = NOW, who = "dev") => {
    expect(await svc.syncCalendarWeek(await employee(who), WEEK, now)).toEqual({ ok: true });
  };
  const sheet = (who = "dev") =>
    fx.db.timesheet.findUnique({
      where: { employeeId_weekStart: { employeeId: fx.ids[who], weekStart: dbDate(WEEK) } },
    });
  const entries = (who = "dev") =>
    fx.db.timesheetEntry.findMany({
      where: { timesheet: { employeeId: fx.ids[who], weekStart: dbDate(WEEK) } },
      include: { notes: true, task: true },
      orderBy: [{ date: "asc" }, { title: "asc" }],
    });
  /** "Mon Meeting 1.5" for each saved cell */
  const summary = async (who = "dev") =>
    (await entries(who)).map(
      (e) => `${e.date.toISOString().slice(8, 10)} ${e.title} ${Number(e.hours)}`,
    );
  const view = async (now = NOW) =>
    (await loader.loadCalendarWeeks(await employee("dev"), [WEEK], now))[WEEK];
  const decide = async (commitmentId: string, choice: "include" | "remove" | "notAttended") =>
    svc.decideCalendarItem(await employee("dev"), { weekStart: WEEK, commitmentId, choice }, NOW);
  const review = async (
    date: string,
    choice: "calendar" | "keep" | "restore",
    calendar: number,
  ) =>
    svc.reviewCalendarCell(
      await employee("dev"),
      { weekStart: WEEK, date, row: { category: "MEETING" }, choice, calendar },
      NOW,
    );
  const save = (
    date: string,
    hours: number,
    notes: { hours: number; text: string }[] = [],
    category: "MEETING" | "OTHER" = "MEETING",
  ) =>
    cells.saveDraftCell(fx.ids.dev, {
      weekStart: WEEK,
      date,
      row: {
        taskId: null,
        category,
        projectId: null,
        title: category === "MEETING" ? "Meeting" : "Other",
        source: "MANUAL",
      },
      hours,
      notes: notes.map((note) => ({ ...note, commitmentId: null })),
    });
  /** Fills every day up to 7 h, so the week can be submitted */
  async function fillWeek() {
    for (const date of [MON, TUE, WED, THU, FRI]) {
      const day = (await entries()).filter((e) => e.date.toISOString().startsWith(date));
      const left = 7 - day.reduce((sum, e) => sum + Number(e.hours), 0);
      if (left > 0) expect(await save(date, left, [], "OTHER")).toEqual({ ok: true });
    }
  }
  const submit = () => wf.submitForApproval(fx.db, fx.ids.dev, WEEK, NOW);

  beforeAll(async () => {
    fx = await createCalendarFixture();
    svc = await import("@/server/timesheet/calendar-time");
    cells = await import("@/server/timesheet/save-cell");
    wf = await import("@/server/timesheet-approvals/workflow");
    queries = await import("@/server/timesheet-approvals/queries");
    loader = await import("@/lib/timesheet/load-calendar-week");
    calendar = await import("@/server/calendar/commitments");
    queriesOf = await import("@/server/calendar/queries");
    grid = await import("@/lib/timesheet/load-grid");
  });

  afterEach(async () => {
    if (!fx) return;
    await fx.db.timesheet.deleteMany({ where: { employeeId: { in: people() } } });
    await fx.db.projectTask.deleteMany({
      where: { projectId: { in: [fx.ids.alpha, fx.ids.bravo] } },
    });
    await fx.db.commitment.deleteMany({
      where: { participants: { some: { employeeId: { in: people() } } } },
    });
  });

  afterAll(async () => {
    if (fx) await fx.cleanup();
  });

  it("fills a new week: each activity on its own project or category", async () => {
    await make("Alpha sync", MON, "10:00", "11:00", { project: "alpha" });
    await make("Bravo sync", MON, "11:00", "11:40", { project: "bravo" });
    await make("Department meeting", MON, "14:00", "14:30");
    await make("Security course", TUE, "09:00", "10:30", { kind: "LEARNING" });
    await make("Study for certificate", TUE, "14:00", "16:00", { personal: true, kind: "LEARNING" });
    await make("Dentist", TUE, "16:00", "17:00", { personal: false });
    await make("Lunch with family", TUE, "12:00", "13:00", { personal: null });
    await make("Declined call", WED, "10:00", "11:00", { status: "DECLINED" });
    await make("Unanswered demo", WED, "11:00", "12:00", { status: "PENDING" });
    await make("Friday retro", FRI, "19:00", "20:00", { project: "alpha" });
    await sync();

    expect(await summary()).toEqual([
      "03 Meeting 0.5",
      "03 Project meetings 0.75",
      "03 Project meetings 1",
      "04 Training 3.5",
      "05 Meeting 1",
    ].sort((a, b) => a.localeCompare(b)));
    const saved = await entries();
    expect(saved.every((e) => e.source === "CALENDAR" && !e.editedByUser)).toBe(true);
    const projects = saved.filter((e) => e.projectId).map((e) => [e.projectId, Number(e.hours)]);
    expect(projects).toContainEqual([fx.ids.alpha, 1]);
    expect(projects).toContainEqual([fx.ids.bravo, 0.75]);
    expect((await sheet())!.status).toBe("DRAFT");
    // Titles are only suggested: nothing is written for reviewers to read
    expect(saved.every((e) => e.description === "" && e.notes.length === 0)).toBe(true);

    expect(await view()).toMatchObject({ added: { activities: 6, hours: 6.75 }, adjusted: 0, reviews: [] });
    // The grid shows the same hours, marked as from the calendar
    const { weeks } = await grid.loadTimesheetGrid(fx.ids.dev, WEEK);
    const shown = weeks[0].groups.flatMap((g) => g.rows).flatMap((r) => r.cells);
    expect(shown.reduce((sum, c) => sum + c.hours, 0)).toBe(6.75);
    expect(shown.filter((c) => c.calendar)).toHaveLength(5);
  });

  it("makes no timesheet when the calendar has nothing to count", async () => {
    await make("Lunch", MON, "12:00", "13:00", { personal: null });
    await sync();
    expect(await sheet()).toBeNull();
  });

  it("changes nothing when it runs again, or many times at once", async () => {
    await make("Alpha sync", MON, "10:00", "11:00", { project: "alpha" });
    await make("Department meeting", MON, "14:00", "14:30");
    await Promise.all(Array.from({ length: 6 }, () => sync()));
    const first = await entries();
    expect(first).toHaveLength(2);
    expect(await fx.db.projectTask.count({ where: { projectId: fx.ids.alpha, source: "CALENDAR" } })).toBe(1);
    const items = () =>
      fx.db.timesheetCalendarItem.findMany({
        where: { timesheet: { employeeId: fx.ids.dev } },
        orderBy: { id: "asc" },
      });
    const rows = await items();
    expect(rows).toHaveLength(2);
    await sync();
    expect(await entries()).toEqual(first);
    // Not even the "synced at" time: the second run only read
    expect(await items()).toEqual(rows);
  });

  it("follows the calendar in hours nobody has touched", async () => {
    const id = await make("Planning", MON, "10:00", "11:00");
    await sync();
    await move(id, MON, "10:00", "12:00");
    await sync();
    expect(await summary()).toEqual(["03 Meeting 2"]);
    await move(id, TUE, "09:00", "10:00");
    await sync();
    expect(await summary()).toEqual(["04 Meeting 1"]);
    await make("Extra", TUE, "10:00", "10:30");
    await sync();
    expect(await summary()).toEqual(["04 Meeting 1.5"]);
    await fx.db.commitmentParticipant.updateMany({
      where: { commitmentId: id },
      data: { status: "DECLINED" },
    });
    await sync();
    expect(await summary()).toEqual(["04 Meeting 0.5"]);
    await fx.db.commitment.updateMany({
      where: { title: { startsWith: "Extra" }, createdById: fx.ids.pm },
      data: { status: "CANCELLED", cancelledAt: NOW },
    });
    await sync();
    expect(await summary()).toEqual([]);
  });

  it("keeps the person's hours, and asks when the calendar changes under them", async () => {
    const id = await make("Planning", MON, "10:00", "11:00");
    await sync();
    expect(await save(MON, 2)).toEqual({ ok: true });
    await sync();
    expect(await summary()).toEqual(["03 Meeting 2"]);
    expect((await view()).reviews).toEqual([]);
    expect((await view()).adjusted).toBe(1);

    await move(id, MON, "10:00", "11:30");
    await sync();
    expect(await summary()).toEqual(["03 Meeting 2"]);
    expect((await view()).reviews).toMatchObject([
      { before: 1, calendar: 1.5, hours: 2, after: 2.5, manual: false },
    ]);

    // An answer to something that has changed again is refused
    expect((await review(MON, "calendar", 1)).ok).toBe(false);
    expect(await review(MON, "keep", 1.5)).toEqual({ ok: true });
    expect((await view()).reviews).toEqual([]);
    expect(await summary()).toEqual(["03 Meeting 2"]);

    await move(id, MON, "10:00", "12:00");
    expect(await review(MON, "calendar", 2)).toEqual({ ok: true });
    expect(await summary()).toEqual(["03 Meeting 2.5"]);

    expect(await review(MON, "restore", 2)).toEqual({ ok: true });
    expect(await summary()).toEqual(["03 Meeting 2"]);
    expect((await entries())[0].editedByUser).toBe(false);

    await save(MON, 3);
    await fx.db.commitment.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: NOW } });
    await sync();
    expect(await summary()).toEqual(["03 Meeting 3"]);
    expect((await view()).reviews).toMatchObject([{ calendar: 0, after: 1 }]);
    expect(await review(MON, "calendar", 0)).toEqual({ ok: true });
    expect(await summary()).toEqual(["03 Meeting 1"]);
  });

  it("never changes hours entered by hand; the person can add the calendar's", async () => {
    expect(await save(MON, 1, [{ hours: 1, text: "Stand-ups" }])).toEqual({ ok: true });
    await make("Planning", MON, "10:00", "10:30");
    await sync();
    const [entry] = await entries();
    expect([entry.source, Number(entry.hours), entry.description]).toEqual(["MANUAL", 1, "1 h: Stand-ups"]);
    expect((await view()).reviews).toMatchObject([{ manual: true, before: 0, calendar: 0.5, after: 1.5 }]);
    expect(await review(MON, "calendar", 0.5)).toEqual({ ok: true });
    const [after] = await entries();
    expect(Number(after.hours)).toBe(1.5);
    expect(after.notes.map((note) => note.text)).toEqual(["Stand-ups"]);
    await sync();
    expect((await view()).reviews).toEqual([]);
  });

  it("keeps notes on hours from the calendar, and doesn't shrink below them", async () => {
    const id = await make("Planning", MON, "10:00", "11:00");
    await sync();
    expect(await save(MON, 1, [{ hours: 1, text: "Planned sprint 12" }])).toEqual({ ok: true });
    expect((await entries())[0].editedByUser).toBe(false);
    await move(id, MON, "10:00", "11:30");
    await sync();
    expect(await summary()).toEqual(["03 Meeting 1.5"]);
    await move(id, MON, "10:00", "10:30");
    await sync();
    const [entry] = await entries();
    expect(Number(entry.hours)).toBe(1.5);
    expect(entry.notes.map((note) => note.text)).toEqual(["Planned sprint 12"]);
    const result = await review(MON, "calendar", 0.5);
    expect(!result.ok && result.error).toContain("Your notes on this day add up to 1 h");
  });

  it("removes an activity from the timesheet only, and puts it back", async () => {
    const id = await make("Planning", MON, "10:00", "11:00");
    await make("Review", MON, "11:00", "11:30");
    await sync();
    expect(await decide(id, "remove")).toEqual({ ok: true });
    await sync();
    expect(await summary()).toEqual(["03 Meeting 0.5"]);
    expect((await fx.db.commitment.findUniqueOrThrow({ where: { id } })).status).toBe("ACTIVE");
    expect((await view()).items.map((item) => item.state)).toEqual(["removed", "counted"]);
    expect(await decide(id, "include")).toEqual({ ok: true });
    expect(await summary()).toEqual(["03 Meeting 1.5"]);
    expect(await decide(id, "notAttended")).toEqual({ ok: true });
    expect(await summary()).toEqual(["03 Meeting 0.5"]);
  });

  it("adds an unanswered invitation, until the person says they weren't there", async () => {
    const id = await make("Demo", MON, "10:00", "11:00", { status: "PENDING" });
    await sync();
    expect(await summary()).toEqual(["03 Meeting 1"]);
    expect(await decide(id, "notAttended")).toEqual({ ok: true });
    expect(await summary()).toEqual([]);
  });

  it("doesn't fill in a cell again after the person cleared it", async () => {
    const id = await make("Planning", MON, "10:00", "11:00");
    await sync();
    expect(await save(MON, 0)).toEqual({ ok: true });
    await sync();
    expect(await summary()).toEqual([]);
    expect((await view()).items[0].state).toBe("removed");
    expect(await decide(id, "include")).toEqual({ ok: true });
    expect(await summary()).toEqual(["03 Meeting 1"]);
  });

  it("charges neither project for shared time until the person chooses", async () => {
    const a = await make("Alpha sync", MON, "09:00", "10:00", { project: "alpha" });
    const b = await make("Bravo sync", MON, "09:30", "10:30", { project: "bravo" });
    await sync();
    const hours = async () =>
      Object.fromEntries((await entries()).map((e) => [e.projectId, Number(e.hours)]));
    expect(await hours()).toEqual({ [fx.ids.alpha]: 0.5, [fx.ids.bravo]: 0.5 });
    expect((await view()).overlaps).toHaveLength(1);

    const choose = async (commitmentId: string, overIds: string[]) =>
      svc.chooseOverlap(await employee("dev"), { weekStart: WEEK, date: MON, commitmentId, overIds }, NOW);
    expect((await choose(a, ["someone-elses"])).ok).toBe(false);
    expect(await choose(b, [a])).toEqual({ ok: true });
    await sync();
    expect(await hours()).toEqual({ [fx.ids.alpha]: 0.5, [fx.ids.bravo]: 1 });
    expect((await view()).overlaps).toEqual([]);
  });

  it("stops at 12 hours a day and says what didn't fit", async () => {
    await save(MON, 11, [], "OTHER");
    await make("Long workshop", MON, "14:00", "16:00");
    await sync();
    expect(await summary()).toEqual(["03 Meeting 1", "03 Other 11"]);
    expect((await view()).held).toEqual([{ date: MON, hours: 1, rowLabel: "Meeting" }]);
    await save(MON, 9, [], "OTHER");
    await sync();
    expect(await summary()).toEqual(["03 Meeting 2", "03 Other 9"]);
    expect((await view()).held).toEqual([]);
  });

  it("only adds what is over, and fills in the rest later", async () => {
    await make("Morning", FRI, "09:00", "10:00");
    await make("Evening", FRI, "17:30", "18:30");
    await sync();
    expect(await summary()).toEqual(["07 Meeting 1"]);
    await sync(new Date("2031-03-07T13:00:00Z"));
    expect(await summary()).toEqual(["07 Meeting 2"]);
  });

  it("only lets people change their own calendar time", async () => {
    const mine = await make("Planning", MON, "10:00", "11:00");
    const theirs = await make("Their call", MON, "10:00", "11:00", { who: "dev2" });
    const secret = await make("Their therapy", TUE, "10:00", "11:00", { who: "dev2", personal: false });
    await sync();
    expect((await decide(theirs, "remove")).ok).toBe(false);
    expect(
      (await svc.classifyPersonalItem(
        await employee("dev"),
        { weekStart: WEEK, commitmentId: secret, countsAsWork: true },
        NOW,
      )).ok,
    ).toBe(false);
    expect((await fx.db.commitment.findUniqueOrThrow({ where: { id: secret } })).countsAsWork).toBe(false);
    // Nor a shared one that isn't personal
    expect(
      (await svc.classifyPersonalItem(
        await employee("dev"),
        { weekStart: WEEK, commitmentId: mine, countsAsWork: true },
        NOW,
      )).ok,
    ).toBe(false);
    expect(await sheet("dev2")).toBeNull();
    expect(JSON.stringify(await view())).not.toContain("therapy");
  });

  it("counts a personal commitment as soon as its owner marks it as work", async () => {
    const id = await make("Read the ADR", MON, "10:00", "11:00", { personal: null, kind: "FOCUS" });
    await sync();
    expect(await summary()).toEqual([]);
    const mark = async (countsAsWork: boolean) =>
      svc.classifyPersonalItem(await employee("dev"), { weekStart: WEEK, commitmentId: id, countsAsWork }, NOW);
    expect(await mark(true)).toEqual({ ok: true });
    expect(await summary()).toEqual(["03 Other 1"]);
    expect(await mark(false)).toEqual({ ok: true });
    expect(await summary()).toEqual([]);
  });

  it("fills in personal work by category and project, and follows an edit of finished work", async () => {
    const dev = await fx.actor("dev");
    const { id } = await calendar.createCommitment(dev, {
      category: "PERSONAL", kind: "FOCUS", title: `Secret refactor ${fx.tag}`,
      date: MON, startTime: "09:00", endTime: "11:00",
      countsAsWork: true, workCategory: "FOCUS", workProjectId: fx.ids.alpha,
    });
    await make("Alpha sync", MON, "11:00", "12:00", { project: "alpha" });
    await sync();
    expect((await summary()).sort()).toEqual(["03 Development 2", "03 Project meetings 1"]);
    expect((await entries()).every((e) => e.projectId === fx.ids.alpha)).toBe(true);
    // Running it again, or at once, makes no second task or cell
    await Promise.all([sync(), sync()]);
    expect(await entries()).toHaveLength(2);
    expect(await fx.db.projectTask.count({ where: { projectId: fx.ids.alpha, workCategory: "FOCUS" } })).toBe(1);
    expect((await view()).items.map((item) => item.canEdit)).toEqual([true, false]);

    // The manager sees hours on Development, never the commitment
    await expect(queriesOf.commitmentDetail(await fx.actor("pm"), id)).rejects.toMatchObject({ status: 404 });
    await expect(
      calendar.updateCommitment(await fx.actor("pm"), id, { title: "x" }),
    ).rejects.toMatchObject({ status: 404 });

    const edit = { title: "Notes", date: MON, startTime: "09:00", endTime: "10:30" };
    await calendar.updateCommitment(dev, id, { ...edit, workCategory: "DOCUMENTATION" });
    await sync();
    expect((await summary()).sort()).toEqual(["03 Documentation 1.5", "03 Project meetings 1"]);
    // Without a project it goes to the Internal row
    await calendar.updateCommitment(dev, id, { ...edit, workProjectId: null });
    await sync();
    expect((await entries()).find((e) => e.title === "Documentation")).toMatchObject({
      category: "DOCUMENTATION", projectId: null,
    });
    // Private: gone, and the category isn't kept
    await calendar.updateCommitment(dev, id, { ...edit, countsAsWork: false });
    await sync();
    expect(await summary()).toEqual(["03 Project meetings 1"]);
    expect(await fx.db.commitment.findUniqueOrThrow({ where: { id } })).toMatchObject({
      countsAsWork: false, workCategory: null, workProjectId: null,
    });
  });

  it("refuses a project that isn't the person's, on create and edit", async () => {
    // qa works on Alpha only
    const qa = await fx.actor("qa");
    const body = {
      category: "PERSONAL", kind: "FOCUS", title: `Tests ${fx.tag}`,
      date: TUE, startTime: "09:00", endTime: "10:00",
      countsAsWork: true, workCategory: "TESTING",
    };
    const refusal = { status: 422, extra: { fieldErrors: { workProjectId: expect.any(String) } } };
    await expect(
      calendar.createCommitment(qa, { ...body, workProjectId: fx.ids.bravo }),
    ).rejects.toMatchObject(refusal);
    const { id } = await calendar.createCommitment(qa, { ...body, workProjectId: fx.ids.alpha });
    await expect(
      calendar.updateCommitment(qa, id, { ...body, workProjectId: fx.ids.bravo }),
    ).rejects.toMatchObject(refusal);
    const scopes = await queriesOf.calendarScopes(qa);
    expect(scopes.workProjects.map((p) => p.id)).toEqual([fx.ids.alpha]);
  });

  it("lets people correct the time of their own finished work, but not book new work in the past", async () => {
    const dev = await fx.actor("dev");
    const id = await make("Past work", "2025-03-03", "09:00", "10:00", { personal: true, kind: "FOCUS" });
    const past = { title: "Past work", date: "2025-03-03", startTime: "09:00", endTime: "11:00" };
    await calendar.updateCommitment(dev, id, past);
    expect((await fx.db.commitment.findUniqueOrThrow({ where: { id } })).endsAt).toEqual(at("2025-03-03", "11:00"));
    await expect(
      calendar.createCommitment(dev, { ...past, category: "PERSONAL", kind: "FOCUS" }),
    ).rejects.toMatchObject({ status: 422 });
    // Other people have answered a shared one, so it can't move to the past
    const shared = await make("Past meeting", "2025-03-04", "09:00", "10:00", { project: "alpha" });
    await expect(
      calendar.updateCommitment(await fx.actor("pm"), shared, { ...past, date: "2025-03-04" }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("checks the values it is given", async () => {
    const dev = await employee("dev");
    for (const week of ["2031-03-04", "2031-03-10", "2030-01-07", "x", null]) {
      expect((await svc.syncCalendarWeek(dev, week as never, NOW)).ok).toBe(false);
    }
    for (const input of [null, {}, { weekStart: WEEK, commitmentId: "x", choice: "toString" }]) {
      expect((await svc.decideCalendarItem(dev, input as never, NOW)).ok).toBe(false);
    }
    expect((await svc.chooseOverlap(dev, { weekStart: WEEK, date: MON, commitmentId: "a", overIds: [] }, NOW)).ok).toBe(false);
    expect((await review("2031-03-08", "keep", 1)).ok).toBe(false);
  });

  it("submits the filled-in hours, then leaves the week alone", async () => {
    const alpha = await make("Alpha sync", MON, "10:00", "11:00", { project: "alpha" });
    const study = await make("Secret study topic", TUE, "10:00", "11:00", { personal: true, kind: "LEARNING" });
    await sync();
    await fillWeek();
    expect((await submit()).ok).toBe(true);
    const id = (await sheet())!.id;
    const before = await entries();

    // The calendar changes afterwards: the submitted hours don't
    await move(alpha, MON, "10:00", "13:00");
    await make("Late addition", WED, "09:00", "10:00");
    await sync();
    expect(await entries()).toEqual(before);
    expect((await decide(alpha, "remove")).ok).toBe(false);
    const wanted = await save(MON, 4);
    expect(!wanted.ok && wanted.error).toContain("in review");
    const locked = await view();
    expect(locked.items.find((item) => item.id === alpha)).toMatchObject({ state: "counted", countedMinutes: 60 });
    expect(locked.items.filter((item) => item.state === "notAdded")).toHaveLength(1);
    expect(locked.reviews).toEqual([]);

    // The project's manager reviews its meeting hours, and sees no titles
    const steps = await fx.db.timesheetReview.findMany({ where: { timesheetId: id } });
    expect(steps.find((s) => s.scopeKey === `project:${fx.ids.alpha}`)?.reviewerId).toBe(fx.ids.pm);
    for (const key of ["pm", "head"]) {
      const reviewer = await employee(key);
      const detail = await queries.getReviewDetail(reviewer, id, NOW);
      if (key === "pm") expect(detail).not.toBeNull();
      const text = JSON.stringify(detail);
      expect(text).not.toContain("Secret study");
      expect(text).not.toContain("Alpha sync");
      expect(text).not.toContain(study);
    }
    const mine = (await queries.getReviewDetail(await employee("pm"), id, NOW))!.entries;
    expect(mine.find((e) => e.projectId === fx.ids.alpha)).toMatchObject({
      hours: 1, calendarHours: 1, source: "Calendar", edited: false,
    });

    // Approved: still locked
    for (let round = 0; round < 3; round++) {
      const { status, submissionVersion } = (await sheet())!;
      if (status === "APPROVED") break;
      for (const step of await fx.db.timesheetReview.findMany({ where: { timesheetId: id, status: "PENDING" } })) {
        await wf.approveSteps(
          fx.db,
          await fx.db.employeeProfile.findUniqueOrThrow({ where: { id: step.reviewerId! } }),
          { timesheetId: id, submissionVersion, steps: [{ id: step.id, version: step.version }] },
          "",
          NOW,
        );
      }
    }
    expect((await sheet())!.status).toBe("APPROVED");
    await sync();
    expect(await entries()).toEqual(before);
    expect((await save(MON, 4)).ok).toBe(false);
    expect((await decide(alpha, "remove")).ok).toBe(false);
  });

  it("catches up after the week is recalled or sent back", async () => {
    const id = await make("Planning", MON, "10:00", "11:00");
    await sync();
    await save(TUE, 1);
    await fillWeek();
    expect((await submit()).ok).toBe(true);
    await move(id, MON, "10:00", "10:30");
    const { id: timesheetId, submissionVersion } = (await sheet())!;
    expect((await wf.recallTimesheet(fx.db, fx.ids.dev, timesheetId, submissionVersion, NOW)).ok).toBe(true);
    await sync();
    expect(await summary()).toContain("03 Meeting 0.5");
    expect(await summary()).toContain("04 Meeting 1");

    await fx.db.timesheet.update({ where: { id: timesheetId }, data: { status: "REJECTED" } });
    await save(MON, 0.75);
    await move(id, MON, "10:00", "11:00");
    await sync();
    // The correction stays; the change is only offered
    expect(await summary()).toContain("03 Meeting 0.75");
    expect((await view()).reviews).toMatchObject([{ calendar: 1, hours: 0.75 }]);
  });

  it("doesn't let filling in, saving and submitting overwrite each other", async () => {
    await make("Planning", MON, "10:00", "11:00");
    await save(MON, 7, [], "OTHER");
    await fillWeek();
    const dev = await employee("dev");
    const results = await Promise.all([
      svc.syncCalendarWeek(dev, WEEK, NOW),
      submit(),
      save(TUE, 8, [], "OTHER"),
      svc.syncCalendarWeek(dev, WEEK, NOW),
    ]);
    expect(results[1].ok).toBe(true);
    const saved = await entries();
    const submitted = await fx.db.auditLog.findFirstOrThrow({
      where: { action: "TIMESHEET_SUBMITTED", entityId: (await sheet())!.id },
    });
    // Whatever order they ran in, nothing changed after submitting
    expect(saved.every((e) => e.updatedAt <= submitted.createdAt || e.updatedAt.getTime() - submitted.createdAt.getTime() < 5)).toBe(true);
    expect(saved.filter((e) => e.category === "MEETING").length).toBeLessThanOrEqual(1);
  });

  it("takes over hours from the older 'Add to timesheet' without counting them twice", async () => {
    const id = await make("Planning", MON, "10:00", "11:00");
    await fx.db.timesheet.create({
      data: {
        employeeId: fx.ids.dev,
        weekStart: dbDate(WEEK),
        entries: {
          create: {
            category: "MEETING", date: dbDate(MON), hours: 1.5, title: "Meeting",
            description: "x", source: "MANUAL",
            notes: {
              create: [
                { hours: 0.5, text: "Stand-up", position: 0 },
                { hours: 1, text: "Planning", position: 1, commitmentId: id, scheduleVersion: 1 },
              ],
            },
          },
        },
      },
    });
    expect((await view()).reviews).toEqual([]);
    await sync();
    expect(await summary()).toEqual(["03 Meeting 1.5"]);
    expect((await view()).reviews).toEqual([]);
    expect(await decide(id, "remove")).toEqual({ ok: true });
    await sync();
    const [entry] = await entries();
    expect(Number(entry.hours)).toBe(0.5);
    expect(entry.notes.map((note) => note.text)).toEqual(["Stand-up"]);
  });

  it("keeps an audit trail of decisions with ids only", async () => {
    const id = await make("Planning", MON, "10:00", "11:00");
    await sync();
    await save(MON, 2);
    await decide(id, "remove");
    const log = await fx.db.auditLog.findMany({
      where: { entityId: (await sheet())!.id },
      orderBy: { createdAt: "asc" },
    });
    expect(log.map((row) => row.action)).toEqual(["CALENDAR_TIME_EDITED", "CALENDAR_TIME_REMOVED"]);
    expect(log[0].details).toMatchObject({ before: 1, after: 2, calendar: 1 });
    expect(JSON.stringify(log)).not.toContain("Planning");
  });
});
