import { loadNonWorkingDays } from "@/lib/timesheet/load-non-working-days";
import { groupByDate } from "@/lib/timesheet/working-days";
import { createCommitment } from "@/server/calendar/commitments";
import { handle, readJson, requireActor } from "@/server/calendar/core";
import {
  myCalendar,
  parseRange,
  teamCalendar,
  type Viewing,
} from "@/server/calendar/queries";

// GET /api/calendar/commitments?from=YYYY-MM-DD&to=YYYY-MM-DD&view=me|project:<id>|department:<id>|organisation|employee:<id>
export async function GET(request: Request) {
  return handle(async () => {
    const actor = await requireActor();
    const url = new URL(request.url);
    const { start, end } = parseRange(
      url.searchParams.get("from"),
      url.searchParams.get("to"),
    );
    // Shared non-working days for the range (not commitments: no participants,
    // invitations or reminders). parseRange has validated both dates.
    const nonWorkingDays = groupByDate(
      await loadNonWorkingDays(
        url.searchParams.get("from")!,
        url.searchParams.get("to")!,
      ),
    );
    const [kind, id = ""] = (url.searchParams.get("view") ?? "me").split(":");
    if (kind === "me")
      return {
        kind,
        items: await myCalendar(actor, start, end),
        nonWorkingDays,
      };
    const viewing = (
      kind === "organisation" ? { kind } : { kind, id }
    ) as Viewing;
    return {
      kind,
      ...(await teamCalendar(actor, viewing, start, end)),
      nonWorkingDays,
    };
  });
}

export async function POST(request: Request) {
  return handle(
    async () => createCommitment(await requireActor(), await readJson(request)),
    201,
  );
}
