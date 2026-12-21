/*
 * Non-working days (public holidays, Poya days, company holidays) for the
 * Calendar and the Timesheet's weekly targets.
 *   npm run seed:holidays              dry run: reads only, writes nothing
 *   npm run seed:holidays -- --apply   adds or updates the days listed below
 *
 * TODO(HR): HR must verify and approve the official Sri Lankan public
 * holidays, Poya days and applicable company holidays for 2026 and 2027
 * before population. Add only dates from the official, HR-approved list.
 * Do NOT fill this list from memory or from unofficial sources.
 *
 * Until then NON_WORKING_DAYS is intentionally empty, and running this script
 * changes nothing: every weekday stays a working day (40-hour weeks).
 *
 * - Safe to run many times: each day is matched on (date, type) and created
 *   or has its name updated. Nothing is ever deleted; remove a wrong day in
 *   the database by hand after HR confirms it.
 * - The same date may appear once per type (e.g. a Poya day that is also a
 *   public holiday); the Timesheet still counts that date once.
 * - Refuses production (NODE_ENV=production or VERCEL).
 */
import "dotenv/config";
import { prisma } from "@/lib/prisma";
import { isValidDate } from "@/lib/timesheet/week";
import {
  NON_WORKING_DAY_TYPES,
  type NonWorkingDay,
} from "@/lib/timesheet/working-days";

// Format: { date: "YYYY-MM-DD", name: "Official name", type: "PUBLIC" | "POYA" | "COMPANY" }
// Empty until HR supplies the verified, approved dates (see the TODO above).
const NON_WORKING_DAYS: NonWorkingDay[] = [];

/** Problems with the list itself (bad dates, unknown types, repeats). */
function checkList(days: NonWorkingDay[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const d of days) {
    const key = `${d.date}|${d.type}`;
    if (!isValidDate(d.date)) problems.push(`${d.date}: not a YYYY-MM-DD date`);
    if (!NON_WORKING_DAY_TYPES.includes(d.type))
      problems.push(`${d.date}: unknown type ${d.type}`);
    if (!d.name.trim() || d.name.length > 200)
      problems.push(`${d.date}: the name must be 1 to 200 characters`);
    if (seen.has(key)) problems.push(`${d.date}: ${d.type} is listed twice`);
    seen.add(key);
  }
  return problems;
}

async function main() {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
    console.error("REFUSED: never run the holiday seed in production.");
    process.exitCode = 1;
    return;
  }
  const apply = process.argv.includes("--apply");
  const problems = checkList(NON_WORKING_DAYS);
  if (problems.length) {
    console.error(`REFUSED: fix the list first:\n  ${problems.join("\n  ")}`);
    process.exitCode = 1;
    return;
  }
  if (NON_WORKING_DAYS.length === 0) {
    console.log(
      "No non-working days listed yet: HR must verify and approve the official dates first (see the TODO in prisma/seed-holidays.ts). Nothing to do.",
    );
    return;
  }

  let created = 0;
  let renamed = 0;
  for (const d of NON_WORKING_DAYS) {
    const where = {
      date_type: { date: new Date(`${d.date}T00:00:00Z`), type: d.type },
    };
    const existing = await prisma.nonWorkingDay.findUnique({ where });
    if (existing && existing.name === d.name) continue;
    if (apply) {
      await prisma.nonWorkingDay.upsert({
        where,
        create: { ...where.date_type, name: d.name },
        update: { name: d.name },
      });
    }
    if (existing) renamed += 1;
    else created += 1;
  }
  console.log(
    `${apply ? "Added" : "Would add"} ${created} and ${apply ? "renamed" : "would rename"} ${renamed} of ${NON_WORKING_DAYS.length} non-working days.${apply ? "" : " To write: npm run seed:holidays -- --apply"}`,
  );
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
