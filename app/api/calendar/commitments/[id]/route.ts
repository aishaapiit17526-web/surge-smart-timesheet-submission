import {
  cancelCommitment,
  updateCommitment,
} from "@/server/calendar/commitments";
import { handle, readJson, requireActor } from "@/server/calendar/core";
import { commitmentDetail } from "@/server/calendar/queries";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  return handle(async () =>
    commitmentDetail(await requireActor(), (await params).id),
  );
}

export async function PATCH(request: Request, { params }: Ctx) {
  return handle(async () =>
    updateCommitment(
      await requireActor(),
      (await params).id,
      await readJson(request),
    ),
  );
}

/** Personal: delete. Organisational: cancel (the record is kept). */
export async function DELETE(_request: Request, { params }: Ctx) {
  return handle(async () =>
    cancelCommitment(await requireActor(), (await params).id),
  );
}
