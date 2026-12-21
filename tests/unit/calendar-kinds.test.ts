import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  COMMITMENT_KINDS,
  DEFAULT_KIND,
  KIND_LABEL,
  isCommitmentKind,
} from "@/lib/calendar/kinds";
import { canCreate, type ActorContext } from "@/lib/calendar/permissions";
import { validateCommitment } from "@/lib/calendar/validation";
import {
  CALENDAR_DB_URL,
  createCalendarFixture,
  type CalendarFixture,
} from "./helpers/calendar-db";

const ok = {
  category: "PERSONAL",
  title: "Plan the week",
  date: "2027-03-02",
  startTime: "09:00",
  endTime: "10:00",
};

describe("commitment kinds (validation)", () => {
  it("lists exactly the six kinds with readable labels", () => {
    expect([...COMMITMENT_KINDS]).toEqual([
      "MEETING",
      "DEADLINE",
      "REMINDER",
      "LEAVE",
      "FOCUS",
      "LEARNING",
    ]);
    expect(KIND_LABEL.FOCUS).toBe("Focus time");
    expect(DEFAULT_KIND).toBe("MEETING");
  });

  it.each(COMMITMENT_KINDS)("accepts %s", (kind) => {
    const r = validateCommitment({ ...ok, kind });
    expect(r.ok && r.value.kind).toBe(kind);
  });

  it.each(["PARTY", "meeting", "", 3, true, {}, ["MEETING"]])(
    "rejects the invalid kind %j",
    (kind) => {
      const r = validateCommitment({ ...ok, kind });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.errors.kind).toBe("Choose a commitment kind.");
      expect(isCommitmentKind(kind)).toBe(false);
    },
  );

  it("defaults a missing or null kind to MEETING (older clients keep working)", () => {
    for (const body of [
      ok,
      { ...ok, kind: undefined },
      { ...ok, kind: null },
    ]) {
      const r = validateCommitment(body);
      expect(r.ok && r.value.kind).toBe("MEETING");
    }
  });

  it("keeps category and kind independent", () => {
    const pairs = [
      ["PERSONAL", "LEARNING"],
      ["PERSONAL", "FOCUS"],
      ["PERSONAL", "LEAVE"],
      ["PROJECT", "DEADLINE"],
      ["DEPARTMENT", "REMINDER"],
      ["COMPANY", "MEETING"],
    ] as const;
    for (const [category, kind] of pairs) {
      const r = validateCommitment({
        ...ok,
        category,
        kind,
        projectId: "p1",
        departmentId: "d1",
        participantIds: ["x1"],
      });
      expect(r.ok).toBe(true);
      if (r.ok)
        expect([r.value.category, r.value.kind]).toEqual([category, kind]);
    }
  });

  it("does not let a kind change who may create a commitment", () => {
    const employee: ActorContext = {
      employeeId: "me",
      departmentId: "eng",
      isActive: true,
      managedProjectIds: [],
      headedDepartmentId: null,
      headedDeptProjectIds: [],
      memberProjectIds: ["p1"],
      hasCompanyAuthority: false,
    };
    // Permissions take the category and scope only; a valid kind never widens them.
    for (const kind of COMMITMENT_KINDS) {
      const r = validateCommitment({
        ...ok,
        category: "PROJECT",
        projectId: "p1",
        participantIds: [],
        kind,
      });
      expect(r.ok).toBe(true);
      expect(canCreate(employee, "PROJECT", "p1").allowed).toBe(false);
      expect(canCreate(employee, "PERSONAL", null).allowed).toBe(true);
    }
  });
});

describe.skipIf(!CALENDAR_DB_URL)("commitment kinds (database)", () => {
  let f: CalendarFixture;
  let svc: typeof import("@/server/calendar/commitments");
  let q: typeof import("@/server/calendar/queries");

  beforeAll(async () => {
    f = await createCalendarFixture();
    svc = await import("@/server/calendar/commitments");
    q = await import("@/server/calendar/queries");
  });
  afterAll(async () => f && (await f.cleanup()));

  const personal = (o: Record<string, unknown> = {}) => ({
    category: "PERSONAL",
    title: "Course module",
    date: f.day(40),
    startTime: "09:00",
    endTime: "10:00",
    ...o,
  });

  it("stores the chosen kind on create and returns it in the details", async () => {
    const me = await f.actor("dev");
    const { id } = await svc.createCommitment(
      me,
      personal({ kind: "LEARNING" }),
    );
    expect((await q.commitmentDetail(me, id)).kind).toBe("LEARNING");
  });

  it("creates a MEETING when the request has no kind", async () => {
    const me = await f.actor("dev");
    const { id } = await svc.createCommitment(
      me,
      personal({ startTime: "11:00", endTime: "11:30" }),
    );
    const row = await f.db.commitment.findUniqueOrThrow({ where: { id } });
    expect(row.kind).toBe("MEETING");
  });

  it("rejects an invalid kind with 422 and saves nothing", async () => {
    const me = await f.actor("dev");
    const before = await f.db.commitment.count({
      where: { createdById: me.employeeId },
    });
    await expect(
      svc.createCommitment(
        me,
        personal({ kind: "HOLIDAY", startTime: "13:00", endTime: "14:00" }),
      ),
    ).rejects.toMatchObject({
      status: 422,
      extra: { fieldErrors: { kind: expect.any(String) } },
    });
    expect(
      await f.db.commitment.count({ where: { createdById: me.employeeId } }),
    ).toBe(before);
  });

  it("keeps the kind on edit unless a new one is sent", async () => {
    const me = await f.actor("dev");
    const body = personal({ kind: "FOCUS", date: f.day(41) });
    const { id } = await svc.createCommitment(me, body);
    // Edit without kind (e.g. an older client) or with null: stays FOCUS
    await svc.updateCommitment(me, id, { ...body, kind: null });
    await svc.updateCommitment(me, id, {
      ...body,
      kind: undefined,
      title: "Deep work",
    });
    let row = await f.db.commitment.findUniqueOrThrow({ where: { id } });
    expect([row.kind, row.title]).toEqual(["FOCUS", "Deep work"]);
    // Explicit change
    const r = await svc.updateCommitment(me, id, {
      ...body,
      title: "Deep work",
      kind: "LEAVE",
    });
    expect(r.changed).toEqual(["kind"]);
    row = await f.db.commitment.findUniqueOrThrow({ where: { id } });
    expect(row.kind).toBe("LEAVE");
    // Invalid kind on edit is rejected
    await expect(
      svc.updateCommitment(me, id, { ...body, kind: "nope" }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("keeps a project commitment's category permissions whatever the kind", async () => {
    const pm = await f.actor("pm");
    const dev = await f.actor("dev");
    const body = {
      category: "PROJECT",
      projectId: f.ids.alpha,
      kind: "DEADLINE",
      title: "Release notes due",
      date: f.day(42),
      startTime: "15:00",
      endTime: "15:30",
      participantIds: [f.ids.dev],
    };
    const { id } = await svc.createCommitment(pm, body);
    expect(
      (await f.db.commitment.findUniqueOrThrow({ where: { id } })).kind,
    ).toBe("DEADLINE");
    // A team member still cannot create or edit project commitments
    await expect(
      svc.createCommitment(dev, { ...body, date: f.day(43) }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      svc.updateCommitment(dev, id, { ...body, kind: "MEETING" }),
    ).rejects.toMatchObject({ status: 403 });
    // and nobody else can see or edit another person's personal commitment
    const own = await svc.createCommitment(
      dev,
      personal({ kind: "FOCUS", date: f.day(44) }),
    );
    await expect(
      svc.updateCommitment(
        pm,
        own.id,
        personal({ kind: "MEETING", date: f.day(44) }),
      ),
    ).rejects.toMatchObject({ status: 404 });
  });
});
