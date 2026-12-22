"use client";
// Thin client for /api/calendar. The server re-checks everything; nothing here is trusted.
import type { CommitmentKind, WorkCategory } from "@/lib/calendar/kinds";
import type { Category } from "@/lib/calendar/permissions";

export type { Category, CommitmentKind };
export type Filter = Category | "ALL";
export type ViewMode = "day" | "workweek" | "month";

export interface Item {
  id: string | null;
  busy: boolean;
  category: Category | null;
  /** Absent on Busy blocks. */
  kind?: CommitmentKind;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  reservesWholeDay: boolean;
  scopeName: string | null;
  myStatus?: "PENDING" | "ACCEPTED" | "DECLINED";
  isOrganiser?: boolean;
  /** team views: whose row */
  personName?: string;
}

/** A public holiday, Poya day or company holiday (not a commitment). */
export interface NonWorkingDate {
  date: string;
  names: string[];
  types: ("PUBLIC" | "POYA" | "COMPANY")[];
}

export interface Scopes {
  me: { id: string; fullName: string; jobTitle: string };
  viewing: {
    kind: "me" | "project" | "department" | "organisation";
    id?: string;
    label: string;
  }[];
  create: {
    PERSONAL: boolean;
    PROJECT: { id: string; name: string }[];
    DEPARTMENT: { id: string; name: string }[];
    COMPANY: boolean;
  };
  /** Projects the person's own work can be for */
  workProjects: { id: string; name: string }[];
  isItAdmin: boolean;
}

export interface Reminder {
  offsetMinutes: number;
  label: string;
  fireAt: string;
  sent: boolean;
  passed: boolean;
}

export interface Detail {
  id: string;
  category: Category;
  kind: CommitmentKind;
  /** Personal ones: true = work, false = private, null = never asked */
  countsAsWork: boolean | null;
  /** Personal work: what it was (null = go by the kind) and for which project */
  workCategory: WorkCategory | null;
  workProject: { id: string; name: string } | null;
  status: "ACTIVE" | "CANCELLED";
  title: string;
  description: string | null;
  location: string | null;
  meetingUrl: string | null;
  start: string;
  end: string;
  localDate: string;
  allDay: boolean;
  reservesWholeDay: boolean;
  scope: { kind: string; id: string; name: string } | null;
  organiser: string;
  participantCount: number;
  participants: {
    id: string;
    fullName: string;
    jobTitle: string;
    status: string;
    isOrganiser: boolean;
  }[];
  hiddenParticipantCount: number;
  me: {
    status: "PENDING" | "ACCEPTED" | "DECLINED";
    isOrganiser: boolean;
  } | null;
  sharedReminders: Reminder[];
  myReminders: Reminder[];
  permissions: {
    canManage: boolean;
    readOnlyReason: string | null;
    canRespond: boolean;
    canEditOwnReminders: boolean;
    canEditShared: boolean;
  };
}

export interface Conflict {
  employeeId: string;
  employeeName: string;
  start: string;
  end: string;
  label: string;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fieldErrors: Record<string, string> = {},
    public conflicts: Conflict[] = [],
    /** Booking conflict on create/reschedule that the caller may book over */
    public canOverride = false,
  ) {
    super(message);
  }
}

export async function api<T>(
  path: string,
  init?: RequestInit & { json?: unknown },
): Promise<T> {
  const response = await fetch(`/api/calendar${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
    cache: "no-store",
    credentials: "same-origin",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(
      response.status,
      data.error ?? "error",
      data.message ?? "Something went wrong.",
      data.fieldErrors,
      data.conflicts,
      data.canOverride === true,
    );
  }
  return data as T;
}

export const CATEGORY_LABEL: Record<Category, string> = {
  COMPANY: "Company",
  DEPARTMENT: "Department",
  PROJECT: "Project",
  PERSONAL: "Personal",
};

export const FILTERS: { value: Filter; label: string }[] = [
  { value: "ALL", label: "All Commitments" },
  { value: "COMPANY", label: "Company Commitments" },
  { value: "DEPARTMENT", label: "Department Commitments" },
  { value: "PROJECT", label: "Project Commitments" },
  { value: "PERSONAL", label: "Personal Commitments" },
];
