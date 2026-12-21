/*
 * Scheduling conflict rules (pure, no database).
 * Two overlapping active time reservations for one employee are a conflict,
 * whatever the category. Adjacent ranges (one ends when the next starts)
 * are not. The server checks inside the booking transaction; the category
 * filter on screen never affects it. A conflict on create or reschedule is a
 * warning: the organiser (or a manager of the commitment) may book anyway
 * with an explicit override, which is audited. Re-accepting and adding
 * participants stay strict.
 */

export type ParticipantStatus = "PENDING" | "ACCEPTED" | "DECLINED";
export type CommitmentStatus = "ACTIVE" | "CANCELLED";

export interface Reservation {
  commitmentId: string;
  employeeId: string;
  start: Date;
  end: Date;
  /** Timed commitments always block; all-day ones only with "Reserve the whole day". */
  blocksTime: boolean;
  participantStatus: ParticipantStatus;
  commitmentStatus: CommitmentStatus;
}

/** Timed commitments reserve time; all-day ones only when "Reserve the whole day" is on. */
export function commitmentBlocksTime(
  allDay: boolean,
  reservesWholeDay: boolean,
) {
  return !allDay || reservesWholeDay;
}

/** A conflict as reported to the organiser: never includes titles or details. */
export interface Conflict {
  employeeId: string;
  commitmentId: string;
  start: Date;
  end: Date;
}

/** Half-open ranges [start, end): touching ends do not overlap. */
export function rangesOverlap(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

/** Pending and accepted assignments on active commitments reserve time. */
export function reservesTime(
  reservation: Pick<
    Reservation,
    "blocksTime" | "participantStatus" | "commitmentStatus"
  >,
): boolean {
  if (reservation.commitmentStatus !== "ACTIVE") return false;
  if (reservation.participantStatus === "DECLINED") return false;
  return reservation.blocksTime;
}

export interface Candidate {
  start: Date;
  end: Date;
  blocksTime: boolean;
  /** Everyone who would hold the reservation, including an attending organiser. */
  employeeIds: readonly string[];
  /** When editing or re-accepting, the commitment's own rows are ignored. */
  excludeCommitmentId?: string;
}

/**
 * Every existing reservation that collides with the candidate. An empty
 * result means the booking may proceed; any result rejects the whole booking.
 */
export function findConflicts(
  candidate: Candidate,
  existing: readonly Reservation[],
): Conflict[] {
  if (!candidate.blocksTime) return [];

  const people = new Set(candidate.employeeIds);
  const conflicts: Conflict[] = [];

  for (const reservation of existing) {
    if (!people.has(reservation.employeeId)) continue;
    if (reservation.commitmentId === candidate.excludeCommitmentId) continue;
    if (!reservesTime(reservation)) continue;
    if (
      rangesOverlap(
        candidate.start,
        candidate.end,
        reservation.start,
        reservation.end,
      )
    ) {
      conflicts.push({
        employeeId: reservation.employeeId,
        commitmentId: reservation.commitmentId,
        start: reservation.start,
        end: reservation.end,
      });
    }
  }

  return conflicts;
}

/** Rejects duplicate participants (same employee listed twice). */
export function hasDuplicateParticipants(employeeIds: readonly string[]) {
  return new Set(employeeIds).size !== employeeIds.length;
}

/* ───────────────────── warnings and authorised overrides ───────────────────── */

/** Stable error code for a booking that clashes with existing commitments (HTTP 409). */
export const CONFLICT_ERROR_CODE = "booking_conflict";

/** A clash as the API reports it: the title only when the viewer may see it. */
export interface ConflictNotice {
  employeeId: string;
  employeeName: string;
  start: string;
  end: string;
  /** The commitment's title, or "Busy" when the viewer may not see it. */
  label: string;
}

/**
 * `allowConflicts` must be absent or a real boolean: strings, numbers and
 * null are rejected, so nothing but an explicit `true` books over a clash.
 */
export function parseAllowConflicts(
  value: unknown,
): { ok: true; value: boolean } | { ok: false } {
  if (value === undefined) return { ok: true, value: false };
  if (typeof value === "boolean") return { ok: true, value };
  return { ok: false };
}

/** What an override audit entry keeps: who was busy and when (no titles). */
export function overrideAuditDetails(
  conflicts: readonly Pick<ConflictNotice, "employeeId" | "start" | "end">[],
) {
  return {
    conflictCount: conflicts.length,
    conflicts: conflicts.map((c) => ({
      employeeId: c.employeeId,
      start: c.start,
      end: c.end,
    })),
  };
}

/** "Kamal Perera is busy at this time." / "You are busy at this time." / "3 people are busy at this time." */
export function conflictHeadline(
  conflicts: readonly Pick<ConflictNotice, "employeeId" | "employeeName">[],
): string {
  const people = [...new Map(conflicts.map((c) => [c.employeeId, c])).values()];
  if (people.length === 1)
    return people[0].employeeName === "You"
      ? "You are busy at this time."
      : `${people[0].employeeName} is busy at this time.`;
  return `${people.length} people are busy at this time.`;
}
