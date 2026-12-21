/*
 * Input validation for Calendar requests (pure). Never trust the client:
 * every route handler runs these before touching the database.
 */

import {
  DEFAULT_KIND,
  isCommitmentKind,
  isTimeSpent,
  isWorkCategory,
  type CommitmentKind,
  type WorkCategory,
} from "./kinds";
import { CATEGORIES, type Category } from "./permissions";
import { isValidDuration, minutesToDuration } from "./reminders";
import {
  colomboDayBounds,
  colomboLocalToUtc,
  isDateKey,
  isValidRange,
  type DateKey,
} from "./time";

export const LIMITS = {
  title: 200,
  description: 4000,
  location: 300,
  meetingUrl: 1000,
  participants: 500,
  reminders: 10,
} as const;

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export type FieldErrors = Record<string, string>;
export type Result<T> =
  { ok: true; value: T } | { ok: false; errors: FieldErrors };

export interface CommitmentInput {
  category: Category;
  /** What the activity is; MEETING when the request does not say. */
  kind: CommitmentKind;
  /**
   * Personal commitments only: true = work, so the timesheet counts it;
   * false = private; null = not said (treated as private).
   */
  countsAsWork: boolean | null;
  /** Personal work only: what it was (null = go by the kind) and for which project */
  workCategory: WorkCategory | null;
  workProjectId: string | null;
  projectId: string | null;
  departmentId: string | null;
  title: string;
  description: string | null;
  location: string | null;
  meetingUrl: string | null;
  date: DateKey;
  startTime: string | null;
  endTime: string | null;
  allDay: boolean;
  reservesWholeDay: boolean;
  /** Organisational only */
  participantIds: string[];
  wholeGroup: boolean;
  includeMyself: boolean;
  /** Shared (organisational) or own (personal) reminder offsets in minutes */
  reminderOffsets: number[];
}

export interface Schedule {
  startsAt: Date;
  endsAt: Date;
  localDate: DateKey;
  allDay: boolean;
  reservesWholeDay: boolean;
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optional(
  value: unknown,
  max: number,
  field: string,
  errors: FieldErrors,
) {
  const text = str(value);
  if (!text) return null;
  if (text.length > max) errors[field] = `Use ${max} characters or fewer.`;
  return text;
}

/** Only https links, no embedded credentials. */
export function safeMeetingUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !!url.hostname
    );
  } catch {
    return false;
  }
}

export function isId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

export function validateOffsets(
  value: unknown,
  errors: FieldErrors,
  field = "reminders",
): number[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > LIMITS.reminders) {
    errors[field] = `Add up to ${LIMITS.reminders} reminders.`;
    return [];
  }
  const offsets: number[] = [];
  for (const raw of value) {
    const n = Number(raw);
    if (!Number.isInteger(n) || !isValidDuration(minutesToDuration(n))) {
      errors[field] = "A reminder must be between 1 minute and 30 days before.";
      return [];
    }
    if (offsets.includes(n)) {
      errors[field] = "That reminder is already set.";
      return [];
    }
    offsets.push(n);
  }
  return offsets;
}

/** Builds the stored schedule from date + times (Asia/Colombo). */
export function toSchedule(
  date: DateKey,
  allDay: boolean,
  reservesWholeDay: boolean,
  startTime: string | null,
  endTime: string | null,
): Result<Schedule> {
  if (!isDateKey(date))
    return { ok: false, errors: { date: "Choose a valid date." } };
  if (allDay) {
    const { start, end } = colomboDayBounds(date);
    return {
      ok: true,
      value: {
        startsAt: start,
        endsAt: end,
        localDate: date,
        allDay,
        reservesWholeDay,
      },
    };
  }
  const errors: FieldErrors = {};
  if (!startTime || !TIME.test(startTime))
    errors.startTime = "Choose a start time.";
  if (!endTime || !TIME.test(endTime)) errors.endTime = "Choose an end time.";
  if (Object.keys(errors).length) return { ok: false, errors };
  const startsAt = colomboLocalToUtc(date, startTime!);
  const endsAt = colomboLocalToUtc(date, endTime!);
  if (!isValidRange(startsAt, endsAt)) {
    return {
      ok: false,
      errors: { endTime: "End time must be later than start time." },
    };
  }
  return {
    ok: true,
    value: {
      startsAt,
      endsAt,
      localDate: date,
      allDay: false,
      reservesWholeDay: false,
    },
  };
}

export function validateCommitment(body: unknown): Result<CommitmentInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  const errors: FieldErrors = {};

  const category = b.category as Category;
  if (!CATEGORIES.includes(category))
    errors.category = "Choose a commitment type.";

  // Missing kind keeps older clients working (MEETING); anything else must be a known kind.
  let kind: CommitmentKind = DEFAULT_KIND;
  if (b.kind !== undefined && b.kind !== null) {
    if (isCommitmentKind(b.kind)) kind = b.kind;
    else errors.kind = "Choose a commitment kind.";
  }

  let countsAsWork: boolean | null = null;
  if (b.countsAsWork !== undefined && b.countsAsWork !== null) {
    if (typeof b.countsAsWork !== "boolean")
      errors.countsAsWork = "Choose Private or Work.";
    else if (category === "PERSONAL" && isTimeSpent(kind))
      countsAsWork = b.countsAsWork;
  }
  // Private commitments never keep a category or a project
  let workCategory: WorkCategory | null = null;
  let workProjectId: string | null = null;
  if (countsAsWork === true) {
    if (isWorkCategory(b.workCategory)) workCategory = b.workCategory;
    else if (b.workCategory != null)
      errors.workCategory = "Choose an activity category.";
    if (isId(b.workProjectId)) workProjectId = b.workProjectId;
    else if (b.workProjectId != null && b.workProjectId !== "")
      errors.workProjectId = "Choose a project from the list.";
  }

  const title = str(b.title);
  if (!title) errors.title = "Enter a title.";
  else if (title.length > LIMITS.title)
    errors.title = `Use ${LIMITS.title} characters or fewer.`;

  const description = optional(
    b.description,
    LIMITS.description,
    "description",
    errors,
  );
  const location = optional(b.location, LIMITS.location, "location", errors);
  const meetingUrl = optional(
    b.meetingUrl,
    LIMITS.meetingUrl,
    "meetingUrl",
    errors,
  );
  if (meetingUrl && !errors.meetingUrl && !safeMeetingUrl(meetingUrl)) {
    errors.meetingUrl = "Enter a secure link starting with https://";
  }

  const allDay = b.allDay === true;
  const reservesWholeDay = allDay && b.reservesWholeDay === true;
  const date = str(b.date);
  const schedule = toSchedule(
    date,
    allDay,
    reservesWholeDay,
    str(b.startTime) || null,
    str(b.endTime) || null,
  );
  if (!schedule.ok) Object.assign(errors, schedule.errors);

  const projectId =
    category === "PROJECT" ? (isId(b.projectId) ? b.projectId : null) : null;
  const departmentId =
    category === "DEPARTMENT"
      ? isId(b.departmentId)
        ? b.departmentId
        : null
      : null;
  if (category === "PROJECT" && !projectId)
    errors.projectId = "Choose a project.";
  if (category === "DEPARTMENT" && !departmentId)
    errors.departmentId = "Choose a department.";

  let participantIds: string[] = [];
  const wholeGroup = category !== "PERSONAL" && b.wholeGroup === true;
  const includeMyself =
    category === "PERSONAL" ? true : b.includeMyself !== false;
  if (category !== "PERSONAL" && !wholeGroup) {
    const raw = b.participantIds;
    if (
      !Array.isArray(raw) ||
      raw.length > LIMITS.participants ||
      !raw.every(isId)
    ) {
      errors.participantIds = "Choose valid participants.";
    } else if (new Set(raw).size !== raw.length) {
      errors.participantIds = "Each person can only be added once.";
    } else {
      participantIds = raw as string[];
    }
  }

  const reminderOffsets = validateOffsets(b.reminderOffsets, errors);

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      category,
      kind,
      countsAsWork,
      workCategory,
      workProjectId,
      projectId,
      departmentId,
      title,
      description,
      location,
      meetingUrl,
      date,
      startTime: allDay ? null : str(b.startTime),
      endTime: allDay ? null : str(b.endTime),
      allDay,
      reservesWholeDay,
      participantIds,
      wholeGroup,
      includeMyself,
      reminderOffsets,
    },
  };
}
