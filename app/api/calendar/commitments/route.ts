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
    const [kind, id = ""] = (url.searchParams.get("view") ?? "me").split(":");
    if (kind === "me")
      return { kind, items: await myCalendar(actor, start, end) };
    const viewing = (
      kind === "organisation" ? { kind } : { kind, id }
    ) as Viewing;
    return { kind, ...(await teamCalendar(actor, viewing, start, end)) };
  });
}

export async function POST(request: Request) {
  return handle(
    async () => createCommitment(await requireActor(), await readJson(request)),
    201,
  );
}
