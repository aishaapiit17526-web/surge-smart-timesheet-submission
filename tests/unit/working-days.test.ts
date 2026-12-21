/*
 * Non-working days and weekly targets. Every date and name here is SYNTHETIC
 * test data, not an official Sri Lankan public holiday or Poya day.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { weekOvertime } from "@/lib/timesheet/grid";
import {
  expectedWorkingDays,
  groupByDate,
  isExpectedWorkingDay,
  isSuggestionEligibleDate,
  isWeekend,
  nonWorkingDateSet,
  weeklyTargetHours,
  type NonWorkingDay,
} from "@/lib/timesheet/working-days";
import { CALENDAR_DB_URL } from "./helpers/calendar-db";

// A synthetic week: Mon 2031-03-03 to Sun 2031-03-09
const MON = "2031-03-03";
const day = (date: string, type: NonWorkingDay["type"] = "PUBLIC") => ({
  date,
  name: `Test day ${date} ${type}`,
  type,
});
const target = (days: NonWorkingDay[], weekStart = MON) =>
  weeklyTargetHours(weekStart, nonWorkingDateSet(days));

describe("weekly targets with non-working days", () => {
  it("is 40 hours in a normal week and with an empty holiday table", () => {
    expect(target([])).toBe(40);
    expect(weeklyTargetHours(MON, new Set())).toBe(40);
  });

  it("takes 8 hours off per weekday non-working day", () => {
    expect(target([day("2031-03-04")])).toBe(32);
    expect(target([day("2031-03-04"), day("2031-03-06")])).toBe(24);
  });

  it("counts public, Poya and company days alike", () => {
    expect(target([day("2031-03-05", "PUBLIC")])).toBe(32);
    expect(target([day("2031-03-05", "POYA")])).toBe(32);
    expect(target([day("2031-03-05", "COMPANY")])).toBe(32);
  });

  it("ignores weekend non-working days", () => {
    expect(target([day("2031-03-08"), day("2031-03-09", "POYA")])).toBe(40);
  });

  it("counts a date once when several types fall on it", () => {
    const same = [
      day("2031-03-05", "PUBLIC"),
      day("2031-03-05", "POYA"),
      day("2031-03-05", "COMPANY"),
    ];
    expect(target(same)).toBe(32);
    expect(groupByDate(same)).toEqual([
      {
        date: "2031-03-05",
        names: same.map((d) => d.name),
        types: ["PUBLIC", "POYA", "COMPANY"],
      },
    ]);
    // the same entry twice is also one date
    expect(target([day("2031-03-05"), day("2031-03-05")])).toBe(32);
  });

  it("never goes below zero", () => {
    const all = ["03", "04", "05", "06", "07"].map((d) => day(`2031-03-${d}`));
    expect(target(all)).toBe(0);
    expect(
      target([...all, ...all.map((d) => ({ ...d, type: "POYA" as const }))]),
    ).toBe(0);
  });

  it("only counts days inside the week", () => {
    expect(target([day("2031-03-02"), day("2031-03-10")])).toBe(40);
  });

  it("works across month and year boundaries", () => {
    // Mon 2030-12-30 to Fri 2031-01-03
    const week = "2030-12-30";
    expect(target([day("2030-12-31"), day("2031-01-01")], week)).toBe(24);
    // Mon 2031-03-31 to Fri 2031-04-04
    expect(target([day("2031-04-01", "POYA")], "2031-03-31")).toBe(32);
    expect(
      expectedWorkingDays(week, nonWorkingDateSet([day("2031-01-01")])),
    ).toEqual(["2030-12-30", "2030-12-31", "2031-01-02", "2031-01-03"]);
  });
});

describe("expected working days", () => {
  const off = nonWorkingDateSet([day("2031-03-04", "POYA")]);

  it("are weekdays without a non-working day", () => {
    expect(isWeekend("2031-03-08")).toBe(true);
    expect(isWeekend("2031-03-03")).toBe(false);
    expect(isExpectedWorkingDay("2031-03-03", off)).toBe(true);
    expect(isExpectedWorkingDay("2031-03-04", off)).toBe(false);
    expect(isExpectedWorkingDay("2031-03-08", off)).toBe(false);
    expect(expectedWorkingDays(MON, off)).toEqual([
      "2031-03-03",
      "2031-03-05",
      "2031-03-06",
      "2031-03-07",
    ]);
  });

  it("decide which dates may get automatic suggestions", () => {
    expect(isSuggestionEligibleDate("2031-03-03", off)).toBe(true);
    expect(isSuggestionEligibleDate("2031-03-04", off)).toBe(false);
    expect(isSuggestionEligibleDate("2031-03-09", off)).toBe(false);
    expect(isSuggestionEligibleDate("2031-03-04", new Set())).toBe(true);
  });
});

describe("time logged on a non-working day", () => {
  it("still counts towards the week's hours and overtime uses the lower target", () => {
    // Tuesday is a non-working day (target 32), but 4 hours were logged on it
    const dayTotals = [8, 4, 8, 8, 8];
    const total = dayTotals.reduce((a, b) => a + b, 0);
    expect(total).toBe(36);
    expect(weekOvertime(dayTotals, target([day("2031-03-04")]))).toBe(4);
    // a normal week with the same hours has no overtime
    expect(weekOvertime(dayTotals)).toBe(0);
    expect(weekOvertime(dayTotals, 40)).toBe(0);
  });
});

describe.skipIf(!CALENDAR_DB_URL)("non-working days (database)", () => {
  // Synthetic far-future dates so they cannot clash with real data
  const dates = ["2099-06-01", "2099-06-02"];
  let db: import("@/generated/prisma/client").PrismaClient;
  let load: typeof import("@/lib/timesheet/load-non-working-days");

  beforeAll(async () => {
    process.env.DATABASE_URL = CALENDAR_DB_URL;
    const { PrismaClient } = await import("@/generated/prisma/client");
    const { PrismaPg } = await import("@prisma/adapter-pg");
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: CALENDAR_DB_URL! }),
    });
    load = await import("@/lib/timesheet/load-non-working-days");
  });
  afterAll(async () => {
    if (!db) return;
    await db.nonWorkingDay.deleteMany({
      where: { date: { in: dates.map((d) => new Date(`${d}T00:00:00Z`)) } },
    });
    await db.$disconnect();
  });

  it("stores date-only rows, one per date and type, and loads them by range", async () => {
    const at = (d: string) => new Date(`${d}T00:00:00Z`);
    await db.nonWorkingDay.createMany({
      data: [
        { date: at(dates[0]), name: "Synthetic public day", type: "PUBLIC" },
        { date: at(dates[0]), name: "Synthetic Poya day", type: "POYA" },
        { date: at(dates[1]), name: "Synthetic company day", type: "COMPANY" },
      ],
    });
    await expect(
      db.nonWorkingDay.create({
        data: { date: at(dates[0]), name: "Duplicate", type: "PUBLIC" },
      }),
    ).rejects.toMatchObject({ code: "P2002" });

    const rows = await load.loadNonWorkingDays("2099-06-01", "2099-06-01");
    expect(rows.map((r) => [r.date, r.type])).toEqual([
      ["2099-06-01", "PUBLIC"],
      ["2099-06-01", "POYA"],
    ]);
    // Tue 2099-06-02 is a weekday too: the week of Mon 2099-06-01 loses 16 hours
    const all = await load.loadNonWorkingDays("2099-06-01", "2099-06-07");
    expect(weeklyTargetHours("2099-06-01", nonWorkingDateSet(all))).toBe(24);
    expect(await load.loadNonWorkingDays("2099-07-01", "2099-07-31")).toEqual(
      [],
    );
  });
});
