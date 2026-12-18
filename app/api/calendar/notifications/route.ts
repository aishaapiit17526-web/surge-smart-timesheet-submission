import { handle, readJson, requireActor } from "@/server/calendar/core";
import {
  listNotifications,
  markNotifications,
} from "@/server/calendar/queries";
import { deliverDueReminders } from "@/server/calendar/reminders";

// GET ?limit=20&before=<iso>&unread=1. Delivers this employee's due reminders
// first (sign-in / page load / 60-second poll), then returns the inbox.
export async function GET(request: Request) {
  return handle(async () => {
    const actor = await requireActor();
    await deliverDueReminders(actor.employeeId);
    const url = new URL(request.url);
    return listNotifications(actor, {
      limit: Number(url.searchParams.get("limit") ?? 20) || 20,
      before: url.searchParams.get("before") ?? undefined,
      unreadOnly: url.searchParams.get("unread") === "1",
    });
  });
}

// POST { ids: string[] } or { all: true }: mark as read (own notifications only).
export async function POST(request: Request) {
  return handle(async () =>
    markNotifications(await requireActor(), await readJson(request)),
  );
}
