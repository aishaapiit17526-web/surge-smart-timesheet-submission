import { prisma } from "@/lib/prisma";
import type { NonWorkingDay } from "./working-days";

/**
 * Non-working days from `from` to `to` (inclusive, "YYYY-MM-DD"), in date
 * order. Server only: it talks to the database. An empty table means no
 * holidays, so every weekday is a working day.
 */
export async function loadNonWorkingDays(
  from: string,
  to: string,
): Promise<NonWorkingDay[]> {
  const rows = await prisma.nonWorkingDay.findMany({
    where: {
      date: {
        gte: new Date(`${from}T00:00:00Z`),
        lte: new Date(`${to}T00:00:00Z`),
      },
    },
    orderBy: [{ date: "asc" }, { type: "asc" }],
    select: { date: true, name: true, type: true },
  });
  return rows.map((r) => ({
    date: r.date.toISOString().slice(0, 10),
    name: r.name,
    type: r.type,
  }));
}
