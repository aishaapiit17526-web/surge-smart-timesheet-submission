import { setReminders } from "@/server/calendar/commitments";
import { handle, readJson, requireActor } from "@/server/calendar/core";

// PUT { scope: "shared" | "mine", offsets: number[] } replaces that reminder set.
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return handle(async () =>
    setReminders(
      await requireActor(),
      (await params).id,
      await readJson(request),
    ),
  );
}
