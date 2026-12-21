/*
 * Timesheet notes that came from the calendar keep a link to their
 * commitment. Saving a cell replaces all of its notes, so the links have to
 * be carried over from the notes that were already saved. A link is only
 * ever kept, never made, here: the browser can't attach a note to a
 * commitment by sending its id. Plain functions, no database.
 */

/** A note as it is saved: the link fields are null for ordinary notes */
export interface LinkedNote {
  hours: number;
  text: string;
  commitmentId: string | null;
  scheduleVersion: number | null;
}

/**
 * The submitted notes, each with the link it had before, if any. A submitted
 * note keeps a link only when one of the saved notes had that commitment
 * (each saved link is used once). Any other id is dropped.
 */
export function keepCalendarLinks(
  submitted: { hours: number; text: string; commitmentId?: string | null }[],
  saved: { commitmentId: string | null; scheduleVersion: number | null }[],
): LinkedNote[] {
  const available = new Map<string, number | null>();
  for (const note of saved) {
    if (note.commitmentId) available.set(note.commitmentId, note.scheduleVersion);
  }
  return submitted.map((note) => {
    const id = typeof note.commitmentId === "string" ? note.commitmentId : null;
    if (id && available.has(id)) {
      const scheduleVersion = available.get(id) ?? null;
      available.delete(id);
      return { hours: note.hours, text: note.text, commitmentId: id, scheduleVersion };
    }
    return { hours: note.hours, text: note.text, commitmentId: null, scheduleVersion: null };
  });
}
