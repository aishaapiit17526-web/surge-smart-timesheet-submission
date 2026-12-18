import { handle, requireActor } from "@/server/calendar/core";
import { calendarScopes } from "@/server/calendar/queries";

export async function GET() {
  return handle(async () => calendarScopes(await requireActor()));
}
