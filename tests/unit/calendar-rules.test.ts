import { describe, expect, it } from "vitest";
import {
  commitmentBlocksTime,
  findConflicts,
  parseAllowConflicts,
  type Reservation,
} from "@/lib/calendar/conflicts";
import {
  canCreate,
  canManage,
  canViewDetails,
  dhMayAssign,
  showAddButton,
  type ActorContext,
  type CommitmentFacts,
} from "@/lib/calendar/permissions";
import { participantFireTimes, reminderFireAt } from "@/lib/calendar/reminders";
import {
  colomboDayBounds,
  colomboLocalToUtc,
  formatColomboTime,
  formatShortDateTime,
} from "@/lib/calendar/time";
import { safeMeetingUrl, validateCommitment } from "@/lib/calendar/validation";

const actor = (o: Partial<ActorContext> = {}): ActorContext => ({
  employeeId: "me",
  departmentId: "eng",
  isActive: true,
  managedProjectIds: [],
  headedDepartmentId: null,
  headedDeptProjectIds: [],
  memberProjectIds: [],
  hasCompanyAuthority: false,
  ...o,
});
const employee = actor();
const pm = actor({ managedProjectIds: ["edu"], memberProjectIds: ["fit"] });
const dh = actor({
  headedDepartmentId: "eng",
  headedDeptProjectIds: ["edu", "fit"],
});
const leader = actor({ hasCompanyAuthority: true });

const project = {
  id: "edu",
  departmentId: "eng",
  managerId: "pm1",
  isActive: true,
};
const facts = (o: Partial<CommitmentFacts>): CommitmentFacts => ({
  category: "PROJECT",
  projectId: "edu",
  departmentId: null,
  createdById: "pm1",
  participants: [],
  project,
  ...o,
});

describe("creation permissions", () => {
  it("lets every active employee create personal commitments", () => {
    expect(canCreate(employee, "PERSONAL", null).allowed).toBe(true);
    expect(
      canCreate(actor({ isActive: false }), "PERSONAL", null).allowed,
    ).toBe(false);
  });
  it("limits PM authority to their own projects (multiple project roles)", () => {
    expect(canCreate(pm, "PROJECT", "edu").allowed).toBe(true);
    expect(canCreate(pm, "PROJECT", "fit").allowed).toBe(false); // ordinary member of fit
  });
  it("lets a DH manage projects of their department (Option A) and their own department only", () => {
    expect(canCreate(dh, "PROJECT", "fit").allowed).toBe(true);
    expect(canCreate(dh, "DEPARTMENT", "eng").allowed).toBe(true);
    expect(canCreate(dh, "DEPARTMENT", "hr").allowed).toBe(false);
  });
  it("requires an explicit grant for company commitments", () => {
    expect(canCreate(dh, "COMPANY", null).allowed).toBe(false);
    expect(canCreate(leader, "COMPANY", null).allowed).toBe(true);
  });
});

describe("contextual Add Commitment button", () => {
  it("is hidden for All Commitments", () => {
    expect(showAddButton(leader, "ALL", { kind: "me" })).toBe(false);
  });
  it("shows Personal only on my own calendar", () => {
    expect(showAddButton(employee, "PERSONAL", { kind: "me" })).toBe(true);
    expect(showAddButton(pm, "PERSONAL", { kind: "project", id: "edu" })).toBe(
      false,
    );
  });
  it("follows category and scope", () => {
    expect(showAddButton(employee, "PROJECT", { kind: "me" })).toBe(false);
    expect(showAddButton(pm, "PROJECT", { kind: "project", id: "edu" })).toBe(
      true,
    );
    expect(showAddButton(pm, "PROJECT", { kind: "project", id: "fit" })).toBe(
      false,
    );
    expect(showAddButton(pm, "COMPANY", { kind: "me" })).toBe(false);
    expect(showAddButton(leader, "COMPANY", { kind: "organisation" })).toBe(
      true,
    );
    expect(
      showAddButton(dh, "DEPARTMENT", { kind: "department", id: "eng" }),
    ).toBe(true);
  });
});

describe("Department Head Option A", () => {
  it("may assign the PM from another department and members of their own department only", () => {
    expect(
      dhMayAssign(dh, project, { employeeId: "pm1", departmentId: "design" }),
    ).toBe(true);
    expect(
      dhMayAssign(dh, project, { employeeId: "e1", departmentId: "eng" }),
    ).toBe(true);
    expect(
      dhMayAssign(dh, project, { employeeId: "e2", departmentId: "qa" }),
    ).toBe(false);
  });
  it("manages a commitment when every participant is in scope", () => {
    const c = facts({
      participants: [
        { employeeId: "pm1", departmentId: "design" },
        { employeeId: "e1", departmentId: "eng" },
      ],
    });
    expect(canManage(dh, c)).toEqual({ allowed: true });
  });
  it("is read-only when any participant is outside their authority", () => {
    const c = facts({
      participants: [{ employeeId: "e2", departmentId: "qa" }],
    });
    expect(canManage(dh, c)).toEqual({
      allowed: false,
      reason: "read_only_out_of_scope",
    });
  });
  it("uses PM authority when the DH is also the project's PM", () => {
    const both = actor({ ...dh, managedProjectIds: ["edu"] });
    const c = facts({
      participants: [{ employeeId: "e2", departmentId: "qa" }],
    });
    expect(canManage(both, c).allowed).toBe(true);
  });
});

describe("management and privacy", () => {
  it("lets only the owner manage a personal commitment", () => {
    const c = facts({
      category: "PERSONAL",
      projectId: null,
      project: null,
      createdById: "someone",
    });
    expect(canManage(dh, c)).toEqual({
      allowed: false,
      reason: "personal_owner_only",
    });
    expect(canManage(actor({ employeeId: "someone" }), c).allowed).toBe(true);
  });
  it("lets another authorised manager edit within the same scope", () => {
    expect(canManage(pm, facts({ createdById: "other-manager" })).allowed).toBe(
      true,
    );
  });
  it("never reveals personal details to managers", () => {
    const c = {
      category: "PERSONAL" as const,
      projectId: null,
      departmentId: null,
      createdById: "e1",
    };
    expect(canViewDetails(leader, c, false)).toBe(false);
    expect(canViewDetails(dh, c, false)).toBe(false);
  });
  it("shows unauthorised project commitments as Busy", () => {
    const other = {
      category: "PROJECT" as const,
      projectId: "secret",
      departmentId: null,
      createdById: "x",
    };
    expect(canViewDetails(pm, other, false)).toBe(false);
    expect(canViewDetails(pm, other, true)).toBe(true); // participants always see their own
    expect(canViewDetails(pm, { ...other, projectId: "edu" }, false)).toBe(
      true,
    );
  });
});

describe("all-day reservation", () => {
  const day = colomboDayBounds("2026-12-18");
  const base = {
    commitmentId: "c1",
    employeeId: "e1",
    participantStatus: "PENDING",
    commitmentStatus: "ACTIVE",
  } as const;
  const meeting: Reservation = {
    ...base,
    start: colomboLocalToUtc("2026-12-18", "10:00"),
    end: colomboLocalToUtc("2026-12-18", "11:00"),
    blocksTime: true,
  };

  it("is informational by default and blocks only when Reserve the whole day is on", () => {
    expect(commitmentBlocksTime(true, false)).toBe(false);
    expect(commitmentBlocksTime(true, true)).toBe(true);
    expect(commitmentBlocksTime(false, false)).toBe(true);
  });
  it("a whole-day reservation rejects any timed commitment that day", () => {
    expect(
      findConflicts(
        {
          start: day.start,
          end: day.end,
          blocksTime: true,
          employeeIds: ["e1"],
        },
        [meeting],
      ),
    ).toHaveLength(1);
    expect(
      findConflicts(
        {
          start: day.start,
          end: day.end,
          blocksTime: false,
          employeeIds: ["e1"],
        },
        [meeting],
      ),
    ).toEqual([]);
  });
  it("does not spill into the next Colombo day", () => {
    const next = {
      ...meeting,
      start: colomboLocalToUtc("2026-12-19", "00:00"),
      end: colomboLocalToUtc("2026-12-19", "01:00"),
    };
    expect(
      findConflicts(
        {
          start: day.start,
          end: day.end,
          blocksTime: true,
          employeeIds: ["e1"],
        },
        [next],
      ),
    ).toEqual([]);
  });
  it("uses 9:00 as the reminder anchor (default 1 hour → 8:00)", () => {
    const t = { allDay: true, start: day.start, dateKey: "2026-12-18" };
    expect(formatColomboTime(reminderFireAt(t, 60))).toBe("08:00");
  });
});

describe("reminder de-duplication", () => {
  it("collapses a shared and an individual reminder at the same minute", () => {
    const t = {
      allDay: false,
      start: colomboLocalToUtc("2026-12-20", "14:00"),
      dateKey: "2026-12-20",
    };
    const times = participantFireTimes(
      t,
      [60, 30],
      [60],
      colomboLocalToUtc("2026-12-19", "09:00"),
    );
    expect(times.map(formatShortDateTime)).toEqual([
      "Sun 20 Dec, 13:00",
      "Sun 20 Dec, 13:30",
    ]);
  });
});

describe("input validation", () => {
  const ok = {
    category: "PERSONAL",
    title: "Study time",
    date: "2026-12-18",
    startTime: "16:00",
    endTime: "17:00",
  };
  it("accepts a valid personal commitment and ignores participants", () => {
    const r = validateCommitment({ ...ok, participantIds: ["x"] });
    expect(r.ok && r.value.participantIds).toEqual([]);
  });
  it("rejects an end time that is not later than the start", () => {
    const r = validateCommitment({ ...ok, endTime: "16:00" });
    expect(!r.ok && r.errors.endTime).toBeTruthy();
  });
  it("keeps Reserve the whole day off unless chosen, and only for all-day", () => {
    const a = validateCommitment({ ...ok, allDay: true });
    expect(a.ok && a.value.reservesWholeDay).toBe(false);
    const b = validateCommitment({ ...ok, reservesWholeDay: true });
    expect(b.ok && b.value.reservesWholeDay).toBe(false);
  });
  it("rejects duplicate participants and requires a scope", () => {
    const r = validateCommitment({
      ...ok,
      category: "PROJECT",
      participantIds: ["a", "a"],
    });
    expect(!r.ok && r.errors.participantIds).toBeTruthy();
    expect(!r.ok && r.errors.projectId).toBeTruthy();
  });
  it("rejects duplicate reminders", () => {
    const r = validateCommitment({ ...ok, reminderOffsets: [60, 60] });
    expect(!r.ok && r.errors.reminders).toBeTruthy();
  });
  it("only allows safe https meeting links", () => {
    expect(safeMeetingUrl("https://teams.microsoft.com/l/meetup")).toBe(true);
    expect(safeMeetingUrl("http://example.com")).toBe(false);
    expect(safeMeetingUrl("javascript:alert(1)")).toBe(false);
    expect(safeMeetingUrl("https://user:pass@example.com")).toBe(false);
  });
});

describe("booking over a conflict", () => {
  const body = {
    category: "PROJECT",
    projectId: "edu",
    title: "Sprint review",
    date: "2027-01-12",
    startTime: "10:00",
    endTime: "11:00",
    participantIds: ["dev1"],
  };

  it("never widens who may create or manage a commitment", () => {
    // allowConflicts is not a permission: the same rules decide either way
    for (const allow of [true, false]) {
      expect(parseAllowConflicts(allow).ok).toBe(true);
      expect(canCreate(employee, "PROJECT", "edu").allowed).toBe(false);
      expect(canCreate(pm, "PROJECT", "edu").allowed).toBe(true);
      expect(
        canManage(
          employee,
          facts({ participants: [{ employeeId: "me", departmentId: "eng" }] }),
        ).allowed,
      ).toBe(false);
    }
  });

  it("does not skip any other validation", () => {
    const r = validateCommitment({ ...body, allowConflicts: true, title: "" });
    expect(r.ok).toBe(false);
    const late = validateCommitment({
      ...body,
      allowConflicts: true,
      endTime: "09:00",
    });
    expect(late.ok).toBe(false);
    // and is not part of the stored commitment input
    const ok = validateCommitment({ ...body, allowConflicts: true });
    expect(ok.ok && "allowConflicts" in ok.value).toBe(false);
  });
});
