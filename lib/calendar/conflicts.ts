/*
 * Strict scheduling conflict rules (pure, no database).
 * One employee may not hold two overlapping active time reservations,
 * whatever the category. Adjacent ranges (one ends when the next starts)
 * are allowed. The server runs this inside the booking transaction; the
 * category filter on screen never affects it.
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
