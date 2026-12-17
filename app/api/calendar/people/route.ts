import { canCreate, type Category } from "@/lib/calendar/permissions";
import { CalendarError, handle, requireActor } from "@/server/calendar/core";
import { eligiblePeople } from "@/server/calendar/scope";

// GET /api/calendar/people?category=PROJECT&scopeId=<id>: who the caller may assign.
export async function GET(request: Request) {
  return handle(async () => {
    const actor = await requireActor();
    const url = new URL(request.url);
    const category = url.searchParams.get("category") as Category;
    const scopeId = url.searchParams.get("scopeId");
    if (
      category === "PERSONAL" ||
      !canCreate(actor, category, scopeId).allowed
    ) {
      throw new CalendarError(
        403,
        "not_authorised",
        "You cannot assign people in this scope.",
      );
    }
    const people = await eligiblePeople(actor, category, scopeId);
    return {
      people: people.map(({ id, fullName, jobTitle, projectRole }) => ({
        id,
        fullName,
        jobTitle,
        projectRole,
      })),
    };
  });
}
