/*
 * Booking conflicts are warnings an authorised organiser can book over.
 * Runs against an isolated test database only (CALENDAR_TEST_DATABASE_URL);
 * see tests/unit/helpers/calendar-db.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CALENDAR_DB_URL,
  createCalendarFixture,
  type CalendarFixture,
} from "./helpers/calendar-db";

describe.skipIf(!CALENDAR_DB_URL)("booking conflicts (database)", () => {
  let f: CalendarFixture;
  let svc: typeof import("@/server/calendar/commitments");
  let core: typeof import("@/server/calendar/core");
  let dayNo = 100;

  beforeAll(async () => {
    f = await createCalendarFixture();
    svc = await import("@/server/calendar/commitments");
    core = await import("@/server/calendar/core");
  });
  afterAll(async () => f && (await f.cleanup()));

  /** A project booking body on `date`, by default 10:00-11:00. */
  const alpha = (
    date: string,
    who: string[],
    o: Record<string, unknown> = {},
  ) => ({
    category: "PROJECT",
    projectId: f.ids.alpha,
    title: `Alpha ${f.tag} ${date} ${o.startTime ?? "10:00"}`,
    date,
    startTime: "10:00",
    endTime: "11:00",
    participantIds: who.map((k) => f.ids[k]),
    ...o,
  });
  const personal = (
    date: string,
    title: string,
    o: Record<string, unknown> = {},
  ) => ({
    category: "PERSONAL",
    title,
    date,
    startTime: "10:00",
    endTime: "11:00",
    ...o,
  });
  const count = (where: object) => f.db.commitment.count({ where });
  const overrideAudits = (entityId: string) =>
    f.db.auditLog.findMany({
      where: { entityId, action: "CALENDAR_CONFLICT_OVERRIDDEN" },
    });
  const fail = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as InstanceType<typeof core.CalendarError>;
    }
    throw new Error("expected the call to fail");
  };

  it("books as before when nobody is busy (adjacent times are fine)", async () => {
    const date = f.day(dayNo++);
    const pm = await f.actor("pm");
    await svc.createCommitment(pm, alpha(date, ["dev"]));
    // 11:00-12:00 touches 10:00-11:00 but does not overlap
    const { id } = await svc.createCommitment(
      pm,
      alpha(date, ["dev"], { startTime: "11:00", endTime: "12:00" }),
    );
    expect(id).toBeTruthy();
    expect(await overrideAudits(id)).toHaveLength(0);
  });

  it("warns with 409, names and times, and masks titles the organiser may not see", async () => {
    const date = f.day(dayNo++);
    // dev is busy with a private personal commitment; qa with a project
    // commitment the PM organised (so its title is visible to the PM)
    await svc.createCommitment(
      await f.actor("dev"),
      personal(date, "Doctor visit"),
    );
    const pm = await f.actor("pm");
    await svc.createCommitment(
      pm,
      alpha(date, ["qa"], { title: "Visible review" }),
    );
    const before = await count({ createdById: f.ids.pm });

    const e = await fail(
      svc.createCommitment(
        pm,
        alpha(date, ["dev", "qa"], { startTime: "10:30", endTime: "11:30" }),
      ),
    );
    expect(e).toBeInstanceOf(core.CalendarError);
    expect(e.status).toBe(409);
    expect(e.code).toBe("booking_conflict");
    expect(e.extra.canOverride).toBe(true);
    const byName = Object.fromEntries(
      e.extra.conflicts!.map((c) => [c.employeeId, c]),
    );
    // the PM attends their own earlier booking too, so they are busy as well
    expect(Object.keys(byName).sort()).toEqual(
      [f.ids.dev, f.ids.qa, f.ids.pm].sort(),
    );
    expect(byName[f.ids.pm]).toMatchObject({
      employeeName: "You",
      label: "Visible review",
    });
    expect(byName[f.ids.dev]).toMatchObject({
      employeeName: `Dev ${f.tag}`,
      label: "Busy",
    });
    expect(byName[f.ids.qa]).toMatchObject({ label: "Visible review" });
    expect(byName[f.ids.dev].start).toMatch(/T04:30:00.000Z$/); // 10:00 Colombo
    // Nothing private leaks: only these fields, no description or participants
    expect(Object.keys(byName[f.ids.dev]).sort()).toEqual([
      "employeeId",
      "employeeName",
      "end",
      "label",
      "start",
    ]);
    expect(JSON.stringify(e.extra)).not.toContain("Doctor");
    // Nothing was created
    expect(await count({ createdById: f.ids.pm })).toBe(before);

    // The route handler turns it into an HTTP 409 with the same body
    const response = await core.handle(async () => {
      throw e;
    });
    expect(response.status).toBe(409);
    const json = await response.json();
    expect(json).toMatchObject({
      error: "booking_conflict",
      canOverride: true,
    });
    expect(json.conflicts).toHaveLength(3);
  });

  it("books anyway for the authorised organiser, audits it once and notifies once", async () => {
    const date = f.day(dayNo++);
    await svc.createCommitment(
      await f.actor("dev"),
      personal(date, "Private thing"),
    );
    const pm = await f.actor("pm");
    const body = alpha(date, ["dev", "qa"], { allowConflicts: true });
    const { id } = await svc.createCommitment(pm, body);
    const audits = await overrideAudits(id);
    expect(audits).toHaveLength(1);
    expect(audits[0].actorId).toBe(f.ids.pm);
    expect(audits[0].details).toMatchObject({
      on: "create",
      conflictCount: 1,
      conflicts: [{ employeeId: f.ids.dev }],
    });
    expect(JSON.stringify(audits[0].details)).not.toContain("Private");
    const notes = await f.db.calendarNotification.count({
      where: { commitmentId: id, type: "ASSIGNED" },
    });
    expect(notes).toBe(2);

    // Repeated "Book anyway" (double click, two tabs): same booking, no extra rows
    const again = await Promise.all([
      svc.createCommitment(pm, body),
      svc.createCommitment(pm, body),
    ]);
    expect(again.map((r) => r.id)).toEqual([id, id]);
    expect(await count({ createdById: f.ids.pm, title: body.title })).toBe(1);
    expect(
      await f.db.calendarNotification.count({
        where: { commitmentId: id, type: "ASSIGNED" },
      }),
    ).toBe(2);
    expect(await overrideAudits(id)).toHaveLength(1);
  });

  it("does not record an override when there was no conflict", async () => {
    const date = f.day(dayNo++);
    const { id } = await svc.createCommitment(
      await f.actor("pm"),
      alpha(date, ["qa"], { allowConflicts: true }),
    );
    expect(await overrideAudits(id)).toHaveLength(0);
  });

  it("warns on reschedule, lets the organiser override, and ignores the commitment's own time", async () => {
    const date = f.day(dayNo++);
    const pm = await f.actor("pm");
    const body = alpha(date, ["dev2"], {
      startTime: "09:00",
      endTime: "10:00",
    });
    const { id } = await svc.createCommitment(pm, body);
    // Moving within its own time is not a conflict with itself
    const self = await svc.updateCommitment(pm, id, {
      ...body,
      startTime: "09:15",
      endTime: "10:15",
    });
    expect(self.changed).toEqual(["schedule"]);

    await svc.createCommitment(
      await f.actor("dev2"),
      personal(date, "Busy block", { startTime: "13:30", endTime: "15:00" }),
    );
    const moved = { ...body, startTime: "14:00", endTime: "15:00" };
    const e = await fail(svc.updateCommitment(pm, id, moved));
    expect([e.status, e.code, e.extra.canOverride]).toEqual([
      409,
      "booking_conflict",
      true,
    ]);
    let row = await f.db.commitment.findUniqueOrThrow({ where: { id } });
    expect(row.startsAt.toISOString()).toMatch(/T03:45:00.000Z$/); // still 09:15

    await svc.updateCommitment(pm, id, { ...moved, allowConflicts: true });
    row = await f.db.commitment.findUniqueOrThrow({ where: { id } });
    expect(row.startsAt.toISOString()).toMatch(/T08:30:00.000Z$/); // 14:00
    const audits = await overrideAudits(id);
    expect(audits).toHaveLength(1);
    expect(audits[0].details).toMatchObject({
      on: "reschedule",
      conflictCount: 1,
    });
  });

  it("never lets allowConflicts bypass permissions or validation", async () => {
    const date = f.day(dayNo++);
    const pm = await f.actor("pm");
    const { id } = await svc.createCommitment(pm, alpha(date, ["dev"]));
    await svc.createCommitment(
      pm,
      alpha(date, ["qa"], { startTime: "14:00", endTime: "15:00" }),
    );
    const dev = await f.actor("dev");
    // A team member cannot create project commitments, override or not
    expect(
      (
        await fail(
          svc.createCommitment(
            dev,
            alpha(date, ["qa"], { allowConflicts: true }),
          ),
        )
      ).status,
    ).toBe(403);
    // An ordinary participant cannot reschedule (and so cannot override)
    expect(
      (
        await fail(
          svc.updateCommitment(dev, id, {
            ...alpha(date, ["dev"]),
            startTime: "14:00",
            endTime: "15:00",
            allowConflicts: true,
          }),
        )
      ).status,
    ).toBe(403);
    // Someone outside the project cannot be added by overriding
    expect(
      (
        await fail(
          svc.createCommitment(
            pm,
            alpha(date, ["outsider"], {
              allowConflicts: true,
              startTime: "16:00",
              endTime: "16:30",
            }),
          ),
        )
      ).status,
    ).toBe(403);
    // Other validation still runs
    expect(
      (
        await fail(
          svc.createCommitment(
            pm,
            alpha(date, ["qa"], { allowConflicts: true, title: "" }),
          ),
        )
      ).status,
    ).toBe(422);
    const row = await f.db.commitment.findUniqueOrThrow({ where: { id } });
    expect(row.startsAt.toISOString()).toMatch(/T04:30:00.000Z$/);
  });

  it("rejects allowConflicts values that are not true or false", async () => {
    const date = f.day(dayNo++);
    const pm = await f.actor("pm");
    const before = await count({ createdById: f.ids.pm });
    for (const allowConflicts of ["true", 1, null, {}]) {
      const e = await fail(
        svc.createCommitment(pm, alpha(date, ["qa"], { allowConflicts })),
      );
      expect(e.status).toBe(422);
      expect(e.extra.fieldErrors?.allowConflicts).toBeTruthy();
    }
    expect(await count({ createdById: f.ids.pm })).toBe(before);
  });

  it("keeps re-accepting strict (no override for participants)", async () => {
    const date = f.day(dayNo++);
    const pm = await f.actor("pm");
    const qa = await f.actor("qa");
    const { id } = await svc.createCommitment(pm, alpha(date, ["qa"]));
    await svc.respond(qa, id, { response: "DECLINED" });
    await svc.createCommitment(qa, personal(date, "Took the slot"));
    const e = await fail(
      svc.respond(qa, id, { response: "ACCEPTED", allowConflicts: true }),
    );
    expect([e.status, e.code, e.extra.canOverride]).toEqual([
      409,
      "booking_conflict",
      false,
    ]);
  });
});
