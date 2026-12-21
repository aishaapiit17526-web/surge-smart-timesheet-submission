/*
 * Commitment participation follows project membership and employee status.
 * Runs against an isolated test database only (CALENDAR_TEST_DATABASE_URL);
 * see tests/unit/helpers/calendar-db.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CALENDAR_DB_URL,
  createCalendarFixture,
  type CalendarFixture,
} from "./helpers/calendar-db";

describe.skipIf(!CALENDAR_DB_URL)("membership clean-up (database)", () => {
  let f: CalendarFixture;
  let svc: typeof import("@/server/calendar/commitments");
  let membership: typeof import("@/server/calendar/membership");
  let projects: typeof import("@/server/projects");
  let employees: typeof import("@/server/employees");
  let dayNo = 60;

  beforeAll(async () => {
    f = await createCalendarFixture();
    svc = await import("@/server/calendar/commitments");
    membership = await import("@/server/calendar/membership");
    projects = await import("@/server/projects");
    employees = await import("@/server/employees");
  });
  afterAll(async () => f && (await f.cleanup()));

  /** A future commitment on its own day (no clashes between tests). */
  async function book(
    organiser: string,
    o: Record<string, unknown>,
    who: string[],
  ) {
    const { id } = await svc.createCommitment(await f.actor(organiser), {
      title: `Test ${dayNo}`,
      date: f.day(dayNo++),
      startTime: "10:00",
      endTime: "11:00",
      participantIds: who.map((k) => f.ids[k]),
      reminderOffsets: [60],
      ...o,
    });
    return id;
  }
  const project = (key: "alpha" | "bravo") => ({
    category: "PROJECT",
    projectId: f.ids[key],
  });

  /** A commitment that already ended (written directly: the app refuses past bookings). */
  async function pastCommitment(projectKey: "alpha" | "bravo", who: string[]) {
    const startsAt = new Date(Date.now() - 3 * 86_400_000);
    const c = await f.db.commitment.create({
      data: {
        category: "PROJECT",
        projectId: f.ids[projectKey],
        title: `Past ${f.tag}`,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
        localDate: new Date(startsAt.toISOString().slice(0, 10)),
        createdById: f.ids.pm,
        participants: {
          create: who.map((k) => ({
            employeeId: f.ids[k],
            status: "ACCEPTED" as const,
            addedById: f.ids.pm,
          })),
        },
      },
    });
    return c.id;
  }

  const participation = (commitmentId: string, key: string) =>
    f.db.commitmentParticipant.findUniqueOrThrow({
      where: {
        commitmentId_employeeId: { commitmentId, employeeId: f.ids[key] },
      },
    });
  const scheduled = (commitmentId: string, key: string) =>
    f.db.reminderOccurrence.count({
      where: { commitmentId, employeeId: f.ids[key], status: "SCHEDULED" },
    });
  const removedNotes = (key: string, commitmentTitle: string) =>
    f.db.calendarNotification.count({
      where: {
        recipientId: f.ids[key],
        type: "REMOVED",
        title: `Removed from ${commitmentTitle}`,
      },
    });
  const audits = (commitmentId: string, action: string) =>
    f.db.auditLog.count({
      where: { entityId: commitmentId, action: `CALENDAR_${action}` },
    });
  const titleOf = async (id: string) =>
    (await f.db.commitment.findUniqueOrThrow({ where: { id } })).title;

  it("removing a project member releases only their upcoming commitments on that project", async () => {
    const alpha = await book("pm", project("alpha"), ["dev", "qa"]);
    const bravo = await book("pm2", project("bravo"), ["dev"]);
    const past = await pastCommitment("alpha", ["dev"]);
    expect(await scheduled(alpha, "dev")).toBe(1);
    const qaReminders = await scheduled(alpha, "qa");

    const head = await f.db.employeeProfile.findUniqueOrThrow({
      where: { id: f.ids.head },
    });
    const viewer = await projects.getProjectViewer(head);
    expect(
      await projects.removeProjectMember(viewer, f.ids.alpha, f.ids.dev),
    ).toEqual({ ok: true });

    // Removed from the upcoming Alpha commitment, in the same transaction
    expect((await participation(alpha, "dev")).removedAt).not.toBeNull();
    expect(await scheduled(alpha, "dev")).toBe(0);
    expect(await removedNotes("dev", await titleOf(alpha))).toBe(1);
    expect(
      await audits(alpha, "PARTICIPANT_REMOVED_PROJECT_MEMBERSHIP_ENDED"),
    ).toBe(1);
    // Other participants, other projects and history are untouched
    expect((await participation(alpha, "qa")).removedAt).toBeNull();
    expect(await scheduled(alpha, "qa")).toBe(qaReminders);
    expect((await participation(bravo, "dev")).removedAt).toBeNull();
    expect(await scheduled(bravo, "dev")).toBe(1);
    expect((await participation(past, "dev")).removedAt).toBeNull();

    // Running the clean-up again changes nothing and adds nothing
    const again = await membership.onProjectMembershipEnded({
      projectId: f.ids.alpha,
      employeeId: f.ids.dev,
      actorId: f.ids.head,
    });
    expect(again).toEqual({ removedFrom: 0 });
    expect(await removedNotes("dev", await titleOf(alpha))).toBe(1);
    expect(
      await audits(alpha, "PARTICIPANT_REMOVED_PROJECT_MEMBERSHIP_ENDED"),
    ).toBe(1);

    // Back on the team for the next tests
    await f.db.projectAssignment.create({
      data: {
        projectId: f.ids.alpha,
        employeeId: f.ids.dev,
        assignedById: f.ids.head,
      },
    });
  });

  it("a replaced project manager leaves the project's upcoming commitments", async () => {
    // pm2 manages Bravo and is not a Bravo team member
    const bravo = await book("head", project("bravo"), ["pm2", "dev"]);
    await f.db.$transaction(async (tx) => {
      await tx.project.update({
        where: { id: f.ids.bravo },
        data: { managerId: f.ids.pm },
      });
      await membership.onProjectManagerChanged(
        {
          projectId: f.ids.bravo,
          previousManagerId: f.ids.pm2,
          actorId: f.ids.head,
        },
        tx,
      );
    });
    expect((await participation(bravo, "pm2")).removedAt).not.toBeNull();
    expect(await scheduled(bravo, "pm2")).toBe(0);
    expect(await removedNotes("pm2", await titleOf(bravo))).toBe(1);
    expect((await participation(bravo, "dev")).removedAt).toBeNull();
  });

  it("an outgoing manager who is still on the team keeps their commitments", async () => {
    // pm now manages Bravo and is also a Bravo team member
    const bravo = await book("head", project("bravo"), ["pm", "dev"]);
    await f.db.$transaction(async (tx) => {
      await tx.project.update({
        where: { id: f.ids.bravo },
        data: { managerId: f.ids.pm2 },
      });
      const r = await membership.onProjectManagerChanged(
        {
          projectId: f.ids.bravo,
          previousManagerId: f.ids.pm,
          actorId: f.ids.head,
        },
        tx,
      );
      expect(r).toEqual({ removedFrom: 0 });
    });
    expect((await participation(bravo, "pm")).removedAt).toBeNull();
    expect(await scheduled(bravo, "pm")).toBe(1);
  });

  it("deactivating an employee removes them from upcoming commitments in every category", async () => {
    await f.db.calendarCompanyGrant.create({
      data: { employeeId: f.ids.head, grantedById: f.ids.head },
    });
    const company = await book(
      "head",
      { category: "COMPANY", participantIds: [f.ids.dev2, f.ids.qa] },
      [],
    );
    const department = await book(
      "head",
      { category: "DEPARTMENT", departmentId: f.ids.dept },
      ["dev2", "qa"],
    );
    const proj = await book("pm", project("alpha"), ["dev2", "qa"]);
    const own = await book("dev2", { category: "PERSONAL" }, []);
    const past = await pastCommitment("alpha", ["dev2"]);
    const qaBefore = await Promise.all(
      [company, department, proj].map((id) => scheduled(id, "qa")),
    );
    const pastNotes = await f.db.calendarNotification.count({
      where: { recipientId: f.ids.dev2 },
    });

    const result = await employees.setEmployeeActive(
      { id: f.ids.hr },
      f.ids.dev2,
      false,
    );
    expect(result).toEqual({ ok: true });

    for (const id of [company, department, proj]) {
      expect((await participation(id, "dev2")).removedAt).not.toBeNull();
      expect(await scheduled(id, "dev2")).toBe(0);
      expect(await removedNotes("dev2", await titleOf(id))).toBe(1);
      expect(await audits(id, "PARTICIPANT_REMOVED_EMPLOYEE_DEACTIVATED")).toBe(
        1,
      );
      // other participants keep their attendance and reminders
      expect((await participation(id, "qa")).removedAt).toBeNull();
    }
    expect(
      await Promise.all(
        [company, department, proj].map((id) => scheduled(id, "qa")),
      ),
    ).toEqual(qaBefore);
    // their own commitment and past ones stay as they were
    const mine = await participation(own, "dev2");
    expect(mine.removedAt).toBeNull();
    expect(await scheduled(own, "dev2")).toBe(1);
    expect((await participation(past, "dev2")).removedAt).toBeNull();
    expect(
      await f.db.calendarNotification.count({
        where: { recipientId: f.ids.dev2 },
      }),
    ).toBe(pastNotes + 3);

    // Duplicate execution: no new rows, notifications or audit entries
    const updatedAt = (await participation(proj, "dev2")).removedAt;
    expect(
      await membership.onEmployeeDeactivated({
        employeeId: f.ids.dev2,
        actorId: f.ids.hr,
      }),
    ).toEqual({ removedFrom: 0 });
    expect(
      await employees.setEmployeeActive({ id: f.ids.hr }, f.ids.dev2, false),
    ).toEqual({ ok: true });
    expect((await participation(proj, "dev2")).removedAt).toEqual(updatedAt);
    expect(
      await f.db.calendarNotification.count({
        where: { recipientId: f.ids.dev2 },
      }),
    ).toBe(pastNotes + 3);
    expect(await audits(proj, "PARTICIPANT_REMOVED_EMPLOYEE_DEACTIVATED")).toBe(
      1,
    );
  });

  it("does nothing for an employee who is active", async () => {
    const id = await book("pm", project("alpha"), ["qa"]);
    expect(
      await membership.onEmployeeDeactivated({
        employeeId: f.ids.qa,
        actorId: f.ids.hr,
      }),
    ).toEqual({ removedFrom: 0 });
    expect((await participation(id, "qa")).removedAt).toBeNull();
  });

  it("rolls the clean-up back with the deactivation", async () => {
    const id = await book("pm", project("alpha"), ["qa"]);
    await expect(
      f.db.$transaction(async (tx) => {
        await tx.employeeProfile.update({
          where: { id: f.ids.qa },
          data: { isActive: false },
        });
        const r = await membership.onEmployeeDeactivated(
          { employeeId: f.ids.qa, actorId: f.ids.hr },
          tx,
        );
        expect(r.removedFrom).toBeGreaterThan(0);
        throw new Error("deactivation failed later");
      }),
    ).rejects.toThrow("deactivation failed later");
    const qa = await f.db.employeeProfile.findUniqueOrThrow({
      where: { id: f.ids.qa },
    });
    expect(qa.isActive).toBe(true);
    expect((await participation(id, "qa")).removedAt).toBeNull();
    expect(await scheduled(id, "qa")).toBe(1);
    expect(await removedNotes("qa", await titleOf(id))).toBe(0);
    expect(await audits(id, "PARTICIPANT_REMOVED_EMPLOYEE_DEACTIVATED")).toBe(
      0,
    );
  });
});
