import type { Prisma } from "@/generated/prisma/client";
import { lockTimesheet } from "@/server/timesheet-approvals/workflow";

/**
 * The person's timesheet for a week, made when there is none yet, and locked
 * until the transaction ends. Safe when two requests make the same week at
 * once: Prisma's upsert can fail then, inserting with "skip duplicates"
 * can't. Server only.
 */
export async function lockWeek(
  tx: Prisma.TransactionClient,
  employeeId: string,
  weekStart: string,
) {
  const key = { employeeId, weekStart: new Date(`${weekStart}T00:00:00Z`) };
  await tx.timesheet.createMany({ data: [key], skipDuplicates: true });
  const where = { employeeId_weekStart: key };
  const { id } = await tx.timesheet.findUniqueOrThrow({ where, select: { id: true } });
  await lockTimesheet(tx, id);
  return tx.timesheet.findUniqueOrThrow({ where: { id }, select: { id: true, status: true } });
}
