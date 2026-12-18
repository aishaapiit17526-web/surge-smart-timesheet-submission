import { handle, readJson, requireActor } from "@/server/calendar/core";
import { changeGrant, listGrants } from "@/server/calendar/grants";

// IT Admin only (checked on the server). No admin page this sprint.
export async function GET() {
  return handle(async () => listGrants(await requireActor()));
}

// POST { employeeId, action: "grant" | "revoke" }
export async function POST(request: Request) {
  return handle(async () =>
    changeGrant(await requireActor(), await readJson(request)),
  );
}
