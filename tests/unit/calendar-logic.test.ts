import { describe, expect, it } from "vitest";
import {
  CONFLICT_ERROR_CODE,
  conflictHeadline,
  findConflicts,
  hasDuplicateParticipants,
  overrideAuditDetails,
  parseAllowConflicts,
  type Reservation,
} from "../../lib/calendar/conflicts";
import {
  availableQuickReminders,
  canScheduleReminders,
  checkReminder,
  customToMinutes,
  DEFAULT_DURATION,
  describeOffset,
  durationToMinutes,
  participantFireTimes,
  reminderFireAt,
} from "../../lib/calendar/reminders";
import {
  colomboDateKey,
  colomboLocalToUtc,
  isValidRange,
  monthGridKeys,
  shiftPeriod,
  workWeekKeys,
} from "../../lib/calendar/time";

const at = (key: string, time: string) => colomboLocalToUtc(key, time);

function reservation(
  overrides: Partial<Reservation> & Pick<Reservation, "start" | "end">,
): Reservation {
  return {
    commitmentId: "c1",
    employeeId: "e1",
    blocksTime: true,
    participantStatus: "ACCEPTED",
    commitmentStatus: "ACTIVE",
    ...overrides,
  };
}

describe("calendar time", () => {
  it("stores Colombo local time as UTC", () => {
    expect(at("2026-12-17", "09:00").toISOString()).toBe(
      "2026-12-17T03:30:00.000Z",
    );
  });

  it("keeps the Colombo date across UTC midnight", () => {
    expect(colomboDateKey(new Date("2026-12-16T20:00:00Z"))).toBe("2026-12-17");
    expect(colomboDateKey(new Date("2026-12-16T18:29:00Z"))).toBe("2026-12-16");
  });

  it("requires end after start", () => {
    expect(
      isValidRange(at("2026-12-17", "10:00"), at("2026-12-17", "10:00")),
    ).toBe(false);
    expect(
      isValidRange(at("2026-12-17", "10:00"), at("2026-12-17", "10:15")),
    ).toBe(true);
  });

  it("builds a Monday to Friday work week", () => {
    expect(workWeekKeys("2026-12-20")).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
    ]);
  });

  it("builds whole-week month grids", () => {
    const grid = monthGridKeys("2026-12-17");
    expect(grid[0]).toBe("2026-11-30");
    expect(grid.length % 7).toBe(0);
    expect(grid).toContain("2026-12-31");
  });

  it("moves between periods and clamps month ends", () => {
    expect(shiftPeriod("2026-12-18", "workweek", 1)).toBe("2026-12-25");
    expect(shiftPeriod("2027-01-31", "month", 1)).toBe("2027-02-28");
    expect(shiftPeriod("2026-12-31", "day", 1)).toBe("2027-01-01");
  });
});

describe("conflicts", () => {
  const existing = [
    reservation({
      start: at("2026-12-17", "10:00"),
      end: at("2026-12-17", "11:00"),
    }),
  ];
  const candidate = (start: string, end: string, employeeIds = ["e1"]) => ({
    start: at("2026-12-17", start),
    end: at("2026-12-17", end),
    blocksTime: true,
    employeeIds,
  });

  it("rejects an overlap", () => {
    expect(findConflicts(candidate("10:30", "11:30"), existing)).toHaveLength(
      1,
    );
  });

  it("allows adjacent ranges", () => {
    expect(findConflicts(candidate("11:00", "12:00"), existing)).toEqual([]);
    expect(findConflicts(candidate("09:00", "10:00"), existing)).toEqual([]);
  });

  it("lets different employees share a time", () => {
    expect(
      findConflicts(candidate("10:00", "11:00", ["e2"]), existing),
    ).toEqual([]);
  });

  it("counts pending but not declined or cancelled", () => {
    const pending = [{ ...existing[0], participantStatus: "PENDING" as const }];
    const declined = [
      { ...existing[0], participantStatus: "DECLINED" as const },
    ];
    const cancelled = [
      { ...existing[0], commitmentStatus: "CANCELLED" as const },
    ];
    expect(findConflicts(candidate("10:00", "11:00"), pending)).toHaveLength(1);
    expect(findConflicts(candidate("10:00", "11:00"), declined)).toEqual([]);
    expect(findConflicts(candidate("10:00", "11:00"), cancelled)).toEqual([]);
  });

  it("reports every colliding participant of a group booking", () => {
    const two = [
      ...existing,
      reservation({
        employeeId: "e3",
        commitmentId: "c9",
        start: at("2026-12-17", "09:30"),
        end: at("2026-12-17", "10:15"),
      }),
    ];
    const found = findConflicts(candidate("10:00", "10:30", ["e1", "e3"]), two);
    expect(found.map((c) => c.employeeId).sort()).toEqual(["e1", "e3"]);
  });

  it("flags a group booking when any one participant collides", () => {
    expect(
      findConflicts(candidate("10:00", "10:30", ["e2", "e1", "e3"]), existing),
    ).toHaveLength(1);
  });

  it("ignores the commitment being edited or re-accepted", () => {
    expect(
      findConflicts(
        { ...candidate("10:15", "11:15"), excludeCommitmentId: "c1" },
        existing,
      ),
    ).toEqual([]);
  });

  it("returns no titles or details", () => {
    const [conflict] = findConflicts(candidate("10:30", "11:30"), existing);
    expect(Object.keys(conflict).sort()).toEqual([
      "commitmentId",
      "employeeId",
      "end",
      "start",
    ]);
  });

  it("finds duplicate participants", () => {
    expect(hasDuplicateParticipants(["a", "b", "a"])).toBe(true);
    expect(hasDuplicateParticipants(["a", "b"])).toBe(false);
  });
});

describe("reminders", () => {
  const timed = {
    allDay: false,
    start: at("2026-12-17", "10:00"),
    dateKey: "2026-12-17",
  };
  const allDay = {
    allDay: true,
    start: at("2026-12-17", "00:00"),
    dateKey: "2026-12-17",
  };
  const now = at("2026-12-16", "12:00");

  it("defaults the picker to 1 hour", () => {
    expect(durationToMinutes(DEFAULT_DURATION)).toBe(60);
  });

  it("fires one hour before a timed commitment", () => {
    expect(reminderFireAt(timed, 60).getTime()).toBe(
      at("2026-12-17", "09:00").getTime(),
    );
  });

  it("fires at 8:00 AM for an all-day commitment's default reminder", () => {
    expect(reminderFireAt(allDay, 60).getTime()).toBe(
      at("2026-12-17", "08:00").getTime(),
    );
  });

  it("crosses midnight correctly", () => {
    expect(colomboDateKey(reminderFireAt(timed, 11 * 60))).toBe("2026-12-16");
  });

  it("rejects duplicates, past times and invalid values", () => {
    expect(checkReminder(60, [60], timed, now)).toBe("duplicate");
    expect(checkReminder(2 * 1440, [], timed, now)).toBe("in_past");
    expect(checkReminder(0, [], timed, now)).toBe("invalid");
    expect(checkReminder(15, [60], timed, now)).toBeNull();
  });

  it("sends a shared and an individual reminder at the same minute once", () => {
    expect(participantFireTimes(timed, [60, 15], [60, 30], now)).toHaveLength(
      3,
    );
  });

  it("describes offsets in words", () => {
    expect(describeOffset(60)).toBe("1 hour before");
    expect(describeOffset(1440 + 150)).toBe("1 day 2 hours 30 minutes before");
  });
});

describe("reminder choices", () => {
  // Starts 18 Dec 2026, 10:00 Colombo (04:30 UTC).
  const start = new Date("2026-12-18T04:30:00Z");
  const timed = { allDay: false, start, dateKey: "2026-12-18" };
  const at = (iso: string) => new Date(iso);

  it("offers only choices whose send time is still ahead", () => {
    // 09:40 Colombo: 5, 10 and 15 minutes are ahead; 30 minutes (09:30) is not.
    expect(
      availableQuickReminders(timed, [], at("2026-12-18T04:10:00Z")),
    ).toEqual([5, 10, 15]);
    expect(
      availableQuickReminders(timed, [], at("2026-12-17T04:00:00Z")),
    ).toEqual([5, 10, 15, 30, 60, 180, 1440]);
  });

  it("hides choices that are already set or set by the organizer", () => {
    expect(
      availableQuickReminders(timed, [10, 60], at("2026-12-17T04:00:00Z")),
    ).toEqual([5, 15, 30, 180, 1440]);
  });

  it("allows scheduling only before the start (or 09:00 for all-day)", () => {
    expect(canScheduleReminders(timed, at("2026-12-18T04:28:00Z"))).toBe(true);
    expect(canScheduleReminders(timed, at("2026-12-18T04:29:00Z"))).toBe(false); // 1 minute before
    expect(canScheduleReminders(timed, at("2026-12-18T05:00:00Z"))).toBe(false); // ongoing
    expect(canScheduleReminders(timed, at("2026-12-19T00:00:00Z"))).toBe(false); // ended
    const allDay = { allDay: true, start, dateKey: "2026-12-18" };
    expect(canScheduleReminders(allDay, at("2026-12-18T03:00:00Z"))).toBe(true); // 08:30
    expect(canScheduleReminders(allDay, at("2026-12-18T03:30:00Z"))).toBe(
      false,
    ); // 09:00
  });

  it("converts custom minutes, hours and days within 1 minute to 30 days", () => {
    expect(customToMinutes(45, "minutes")).toBe(45);
    expect(customToMinutes(2, "hours")).toBe(120);
    expect(customToMinutes(3, "days")).toBe(4320);
    expect(customToMinutes(30, "days")).toBe(43200);
    expect(customToMinutes(31, "days")).toBeNull();
    expect(customToMinutes(721, "hours")).toBeNull();
    expect(customToMinutes(0, "minutes")).toBeNull();
    expect(customToMinutes(-5, "minutes")).toBeNull();
    expect(customToMinutes(1.5, "hours")).toBeNull();
    expect(customToMinutes(Number.NaN, "days")).toBeNull();
  });

  it("describes the quick choices", () => {
    expect([5, 60, 180, 1440].map(describeOffset)).toEqual([
      "5 minutes before",
      "1 hour before",
      "3 hours before",
      "1 day before",
    ]);
  });
});

describe("conflict warnings and overrides", () => {
  it("uses one stable error code", () => {
    expect(CONFLICT_ERROR_CODE).toBe("booking_conflict");
  });

  it("accepts only a real boolean allowConflicts", () => {
    expect(parseAllowConflicts(undefined)).toEqual({ ok: true, value: false });
    expect(parseAllowConflicts(false)).toEqual({ ok: true, value: false });
    expect(parseAllowConflicts(true)).toEqual({ ok: true, value: true });
    for (const bad of ["true", "yes", 1, 0, null, {}, [true]])
      expect(parseAllowConflicts(bad)).toEqual({ ok: false });
  });

  it("words the warning for one person, yourself or several people", () => {
    const c = (employeeId: string, employeeName: string) => ({
      employeeId,
      employeeName,
    });
    expect(conflictHeadline([c("k", "Kamal Perera")])).toBe(
      "Kamal Perera is busy at this time.",
    );
    // the same person twice is still one person
    expect(
      conflictHeadline([c("k", "Kamal Perera"), c("k", "Kamal Perera")]),
    ).toBe("Kamal Perera is busy at this time.");
    expect(conflictHeadline([c("me", "You")])).toBe(
      "You are busy at this time.",
    );
    expect(conflictHeadline([c("k", "Kamal"), c("n", "Nimesha")])).toBe(
      "2 people are busy at this time.",
    );
  });

  it("audits who was busy and when, without titles", () => {
    const details = overrideAuditDetails([
      {
        employeeId: "k",
        employeeName: "Kamal",
        start: "2026-12-22T04:30:00.000Z",
        end: "2026-12-22T05:30:00.000Z",
        label: "Private appointment",
      } as never,
    ]);
    expect(details).toEqual({
      conflictCount: 1,
      conflicts: [
        {
          employeeId: "k",
          start: "2026-12-22T04:30:00.000Z",
          end: "2026-12-22T05:30:00.000Z",
        },
      ],
    });
    expect(JSON.stringify(details)).not.toContain("Private");
    expect(JSON.stringify(details)).not.toContain("Kamal");
  });
});
