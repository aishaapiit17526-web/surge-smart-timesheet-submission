import {
  addParticipants,
  removeParticipant,
} from "@/server/calendar/commitments";
import {
  CalendarError,
  handle,
  readJson,
  requireActor,
} from "@/server/calendar/core";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Ctx) {
  return handle(async () =>
    addParticipants(
      await requireActor(),
      (await params).id,
      await readJson(request),
    ),
  );
}

// DELETE /api/calendar/commitments/<id>/participants?employeeId=<id>
export async function DELETE(request: Request, { params }: Ctx) {
  return handle(async () => {
    const employeeId = new URL(request.url).searchParams.get("employeeId");
    if (!employeeId)
      throw new CalendarError(422, "invalid", "Choose a participant.");
    return removeParticipant(
      await requireActor(),
      (await params).id,
      employeeId,
    );
  });
}
