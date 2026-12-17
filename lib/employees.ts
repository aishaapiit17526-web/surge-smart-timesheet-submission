import type { EmploymentType, SystemRole } from "@/generated/prisma/enums";

/*
 * Employee rules and labels shared by the HR pages, the server code and the
 * tests. Plain functions only (no database), so they're easy to test and
 * safe to use in client components.
 */

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

export const ROLE_LABELS: Record<SystemRole, string> = {
  EMPLOYEE: "Employee",
  PROJECT_MANAGER: "Project manager",
  DEPARTMENT_HEAD: "Department Head",
  HR: "HR",
  IT_ADMIN: "IT admin",
};

/** Roles HR can pick in the form, in display order */
export const SELECTABLE_ROLES: readonly SystemRole[] = [
  "EMPLOYEE",
  "DEPARTMENT_HEAD",
  "HR",
  "IT_ADMIN",
];

/**
 * The role options for the form. Project manager isn't offered, but someone
 * who already has it keeps it as an option, so saving never changes it.
 */
export function getRoleOptions(current?: SystemRole): SystemRole[] {
  return current && !SELECTABLE_ROLES.includes(current)
    ? [...SELECTABLE_ROLES, current]
    : [...SELECTABLE_ROLES];
}

export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  FULL_TIME: "Full-time",
  PART_TIME: "Part-time",
  CONTRACT: "Contract",
};

export const EMPLOYMENT_TYPES: readonly EmploymentType[] = [
  "FULL_TIME",
  "PART_TIME",
  "CONTRACT",
];

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export type EmployeeStatus = "active" | "not-signed-in" | "deactivated";

export const EMPLOYEE_STATUSES: readonly EmployeeStatus[] = [
  "active",
  "not-signed-in",
  "deactivated",
];

export const STATUS_LABELS: Record<EmployeeStatus, string> = {
  active: "Active",
  "not-signed-in": "Not signed in yet",
  deactivated: "Deactivated",
};

export function isEmployeeStatus(value: unknown): value is EmployeeStatus {
  return EMPLOYEE_STATUSES.includes(value as EmployeeStatus);
}

/**
 * Deactivated wins over everything. Otherwise the person is Active once their
 * Microsoft account is linked (first sign-in), and Not signed in yet before.
 */
export function getEmployeeStatus(employee: {
  isActive: boolean;
  userId: string | null;
}): EmployeeStatus {
  if (!employee.isActive) return "deactivated";
  return employee.userId ? "active" : "not-signed-in";
}

// ---------------------------------------------------------------------------
// Employee numbers
// ---------------------------------------------------------------------------

/** SG- followed by exactly three digits, e.g. SG-009 */
export const EMPLOYEE_NO_PATTERN = /^SG-\d{3}$/;

const MAX_EMPLOYEE_NO = 999;

function formatEmployeeNo(number: number): string {
  return `SG-${String(number).padStart(3, "0")}`;
}

/**
 * The number to suggest for a new employee: one after the highest SG-### in
 * use, so numbers keep going up (SG-001, SG-002, SG-005 -> SG-006). Gaps are
 * only reused once SG-999 is taken. Returns null when every number is used.
 */
export function nextEmployeeNo(existing: readonly string[]): string | null {
  const used = new Set<number>();
  for (const employeeNo of existing) {
    const match = /^SG-(\d{3})$/i.exec(employeeNo.trim());
    if (match) used.add(Number(match[1]));
  }

  const highest = Math.max(0, ...used);
  if (highest < MAX_EMPLOYEE_NO) return formatEmployeeNo(highest + 1);

  for (let number = 1; number <= MAX_EMPLOYEE_NO; number++) {
    if (!used.has(number)) return formatEmployeeNo(number);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Changes HR can't make to their own profile
// ---------------------------------------------------------------------------

export const SELF_DEACTIVATE_ERROR = "You can't deactivate your own account.";
export const SELF_ROLE_ERROR =
  "You can't remove your own HR role. Ask another HR person to change it.";

/**
 * Stops HR locking themselves out. Returns the reason the change isn't
 * allowed, or null when it's fine (including any change to someone else).
 */
export function getSelfChangeError(
  actorId: string,
  employeeId: string,
  change: { systemRole?: SystemRole; isActive?: boolean },
): string | null {
  if (actorId !== employeeId) return null;
  if (change.isActive === false) return SELF_DEACTIVATE_ERROR;
  if (change.systemRole !== undefined && change.systemRole !== "HR") {
    return SELF_ROLE_ERROR;
  }
  return null;
}

// ---------------------------------------------------------------------------
// History (audit log)
// ---------------------------------------------------------------------------

export const EMPLOYEE_AUDIT_ENTITY = "EmployeeProfile";

export const EMPLOYEE_AUDIT_ACTIONS = {
  created: "EMPLOYEE_CREATED",
  updated: "EMPLOYEE_UPDATED",
  deactivated: "EMPLOYEE_DEACTIVATED",
  reactivated: "EMPLOYEE_REACTIVATED",
} as const;

/** The fields HR edits, as stored in the history (department by name) */
export interface EmployeeSnapshot {
  fullName: string;
  employeeNo: string;
  email: string;
  jobTitle: string;
  department: string;
  systemRole: SystemRole;
  employmentType: EmploymentType;
}

export type EmployeeChangeField = keyof EmployeeSnapshot;

export interface EmployeeChange {
  field: EmployeeChangeField;
  from: string;
  to: string;
}

const CHANGE_FIELDS: readonly EmployeeChangeField[] = [
  "fullName",
  "employeeNo",
  "email",
  "jobTitle",
  "department",
  "systemRole",
  "employmentType",
];

const CHANGE_LABELS: Record<EmployeeChangeField, string> = {
  fullName: "Name",
  employeeNo: "Employee number",
  email: "Work email",
  jobTitle: "Job title",
  department: "Department",
  systemRole: "Role",
  employmentType: "Employment type",
};

/** What changed between two versions of a profile, in form order */
export function getEmployeeChanges(
  before: EmployeeSnapshot,
  after: EmployeeSnapshot,
): EmployeeChange[] {
  return CHANGE_FIELDS.filter((field) => before[field] !== after[field]).map(
    (field) => ({ field, from: before[field], to: after[field] }),
  );
}

function displayValue(field: EmployeeChangeField, value: string): string {
  if (field === "systemRole") {
    return ROLE_LABELS[value as SystemRole] ?? value;
  }
  if (field === "employmentType") {
    return EMPLOYMENT_TYPE_LABELS[value as EmploymentType] ?? value;
  }
  return value;
}

/** "Role changed to IT admin" */
export function describeChange(change: EmployeeChange): string {
  return `${CHANGE_LABELS[change.field]} changed to ${displayValue(change.field, change.to)}`;
}

/** Reads the changes saved in an audit entry's details, ignoring anything unexpected */
export function readChanges(details: unknown): EmployeeChange[] {
  if (typeof details !== "object" || details === null) return [];
  const changes = (details as { changes?: unknown }).changes;
  if (!Array.isArray(changes)) return [];

  return changes.filter(
    (change): change is EmployeeChange =>
      typeof change === "object" &&
      change !== null &&
      CHANGE_FIELDS.includes(change.field) &&
      typeof change.from === "string" &&
      typeof change.to === "string",
  );
}

/** The lines shown for one history entry, e.g. ["Added"] or ["Role changed to HR"] */
export function describeHistoryEntry(
  action: string,
  details: unknown,
): string[] {
  switch (action) {
    case EMPLOYEE_AUDIT_ACTIONS.created:
      return ["Added"];
    case EMPLOYEE_AUDIT_ACTIONS.deactivated:
      return ["Deactivated"];
    case EMPLOYEE_AUDIT_ACTIONS.reactivated:
      return ["Reactivated"];
    case EMPLOYEE_AUDIT_ACTIONS.updated: {
      const lines = readChanges(details).map(describeChange);
      return lines.length > 0 ? lines : ["Details updated"];
    }
    default:
      return [action];
  }
}

/*
 * Times are shown in the company's time zone, so they read the same for
 * everyone whatever time zone the server runs in.
 */
export const COMPANY_TIME_ZONE = "Asia/Colombo";

/** "17 Dec, 09:15", with the year added for earlier years ("17 Dec 2025, 09:15") */
export function formatHistoryTime(date: Date, now: Date = new Date()): string {
  const year = (value: Date) =>
    new Intl.DateTimeFormat("en-GB", {
      year: "numeric",
      timeZone: COMPANY_TIME_ZONE,
    }).format(value);

  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: year(date) === year(now) ? undefined : "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: COMPANY_TIME_ZONE,
  }).format(date);
}
