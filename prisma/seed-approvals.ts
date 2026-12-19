/**
 * Timesheet APPROVAL demonstration data for each developer's OWN database:
 * the 11 approval scenarios on the team seed's people and projects.
 * For the whole organisation (HR, senior management, Marketing, IT and more
 * scenarios) use `npm run seed:demo` instead, which includes these.
 *
 *   npm run seed:approvals                          dry run: reads only, writes nothing
 *   npm run seed:approvals -- --apply               adds the scenarios
 *   npm run seed:approvals -- --cleanup             dry run of the removal
 *   npm run seed:approvals -- --cleanup --apply     removes everything it added
 *
 * Run the team seed first (`npx prisma db seed`). Weeks that already have a
 * timesheet are never touched, the Calendar is never touched, and running it
 * again adds nothing. Never run it against a shared or production database.
 */
import "dotenv/config";
import { prisma } from "@/lib/prisma";
import {
  APPROVAL_SCENARIOS,
  cleanupScenarios,
  ensureApprovalMemberships,
  runScenarios,
} from "./demo/approval-scenarios";

const args = new Set(process.argv.slice(2).map((a) => a.replace(/^--/, "")));
const APPLY = args.has("apply");
const log = (...parts: unknown[]) => console.log(...parts);

async function main() {
  log(APPLY ? "WRITING to" : "DRY RUN (read-only, nothing is written) on", "the database in DATABASE_URL");
  if (args.has("cleanup")) {
    await cleanupScenarios(APPLY, log);
    return;
  }
  if (!(await prisma.project.findUnique({ where: { code: "EDU" } }))) {
    throw new Error("Run the team seed first: npx prisma db seed");
  }
  await ensureApprovalMemberships(APPLY, log);
  const results = await runScenarios(APPROVAL_SCENARIOS, APPLY, log);
  const added = results.filter((r) => r.outcome !== "skipped").length;
  log(APPLY ? `Done: ${added} added, ${results.length - added} skipped.` : `Dry run: ${added} would be added. Add --apply to write.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
