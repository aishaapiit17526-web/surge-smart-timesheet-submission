/*
 * The personalised Calendar heading, e.g.
 *   "Thursday, 17 December"
 *   "3 commitments today, Sachini."
 * Callers pass only active commitments (declined and cancelled excluded).
 */

export function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? "";
}

export function commitmentCountLine(
  count: number,
  fullName: string,
  isToday: boolean,
): string {
  const name = firstName(fullName);
  const when = isToday ? "today" : "on this day";
  if (count === 0) return `No commitments ${when}, ${name}.`;
  if (count === 1) return `1 commitment ${when}, ${name}.`;
  return `${count} commitments ${when}, ${name}.`;
}
