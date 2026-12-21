import type { Prisma } from "@/generated/prisma/client";

/**
 * The person emptied a cell the calendar counts towards: its activities come
 * off the timesheet too, or the next sync would fill the cell in again. They
 * stay on the calendar and can be put back. Call it before the entry is
 * deleted, inside the same transaction. Server only.
 */
export async function takeOffCellActivities(
  tx: Prisma.TransactionClient,
  entryId: string,
  now: Date = new Date(),
) {
  await tx.timesheetCalendarItem.updateMany({
    where: { entryId, decision: { in: ["AUTO", "CONFIRMED"] } },
    data: { decision: "REMOVED", decidedAt: now, countedMinutes: 0, overlapMinutes: 0 },
  });
}
