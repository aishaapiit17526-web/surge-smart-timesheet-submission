import { respond } from "@/server/calendar/commitments";
import { handle, readJson, requireActor } from "@/server/calendar/core";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return handle(async () =>
    respond(await requireActor(), (await params).id, await readJson(request)),
  );
}
