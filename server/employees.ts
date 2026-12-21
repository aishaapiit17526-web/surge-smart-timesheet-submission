import { Prisma } from "@/generated/prisma/client";
import {
  EMPLOYEE_AUDIT_ACTIONS,
  EMPLOYEE_AUDIT_ENTITY,
  getEmployeeChanges,
  getEmployeeStatus,
  getSelfChangeError,
  nextEmployeeNo,
  type EmployeeSnapshot,
  type EmployeeStatus,
} from "@/lib/employees";
import { prisma } from "@/lib/prisma";
import { onEmployeeDeactivated } from "@/server/calendar/membership";
import type {
  EmployeeFieldErrors,
  EmployeeInput,
} from "@/lib/validation/employee";

/*
 * Database code for HR's employee pages. Callers must check the HR role
 * first (the server actions do). Employees are never deleted: HR deactivates
 * them instead, and every change is written to the audit log in the same
 * transaction as the change itself.
 */

type Db = Prisma.TransactionClient;

/** The signed-in HR person making the change */
export interface Actor {
  id: string;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface EmployeeFilters {
  /** Part of a name or employee number, any case */
  search?: string;
  departmentId?: string;
  status?: EmployeeStatus;
}

const STATUS_WHERE: Record<EmployeeStatus, Prisma.EmployeeProfileWhereInput> = {
  active: { isActive: true, userId: { not: null } },
  "not-signed-in": { isActive: true, userId: null },
  deactivated: { isActive: false },
};

/** Employees matching the filters, sorted by employee number */
export async function listEmployees(filters: EmployeeFilters = {}) {
  const search = filters.search?.trim();
  const where: Prisma.EmployeeProfileWhereInput = {
    ...(search
      ? {
          OR: [
            { fullName: { contains: search, mode: "insensitive" } },
            { employeeNo: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
    ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
    ...(filters.status ? STATUS_WHERE[filters.status] : {}),
  };

  const employees = await prisma.employeeProfile.findMany({
    where,
    orderBy: { employeeNo: "asc" },
    select: {
      id: true,
      employeeNo: true,
      fullName: true,
      email: true,
      jobTitle: true,
      systemRole: true,
      isActive: true,
      userId: true,
      department: { select: { name: true } },
    },
  });

  return employees.map(({ userId, isActive, department, ...employee }) => ({
    ...employee,
    department: department.name,
    status: getEmployeeStatus({ isActive, userId }),
  }));
}

export type EmployeeListItem = Awaited<
  ReturnType<typeof listEmployees>
>[number];

export async function listDepartments() {
  return prisma.department.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
}

/** One employee for the edit page, or null if the id doesn't exist */
export async function getEmployee(id: string) {
  const employee = await prisma.employeeProfile.findUnique({
    where: { id },
    select: {
      id: true,
      employeeNo: true,
      fullName: true,
      email: true,
      jobTitle: true,
      departmentId: true,
      systemRole: true,
      employmentType: true,
      isActive: true,
      userId: true,
    },
  });
  if (!employee) return null;

  const { userId, ...rest } = employee;
  return {
    ...rest,
    isLinked: userId !== null,
    status: getEmployeeStatus(employee),
  };
}

/** The employee's history, newest first */
export async function getEmployeeHistory(id: string) {
  return prisma.auditLog.findMany({
    where: { entityType: EMPLOYEE_AUDIT_ENTITY, entityId: id },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      action: true,
      details: true,
      createdAt: true,
      actor: { select: { fullName: true } },
    },
  });
}

/** The number to suggest on the Add employee form, e.g. "SG-009" */
export async function getNextEmployeeNo(): Promise<string | null> {
  const employees = await prisma.employeeProfile.findMany({
    select: { employeeNo: true },
  });
  return nextEmployeeNo(employees.map((employee) => employee.employeeNo));
}

// ---------------------------------------------------------------------------
// Checks shared by create and update
// ---------------------------------------------------------------------------

/**
 * Errors for an employee number or email that already belongs to someone
 * else. Leave a field out to skip it. `excludeId` is the employee being
 * edited.
 */
async function findDuplicates(
  db: Db,
  fields: { employeeNo?: string; email?: string },
  excludeId?: string,
): Promise<EmployeeFieldErrors> {
  const { employeeNo, email } = fields;
  const matches: Prisma.EmployeeProfileWhereInput[] = [];
  if (employeeNo) matches.push({ employeeNo });
  if (email) matches.push({ email: { equals: email, mode: "insensitive" } });
  if (matches.length === 0) return {};

  const others = await db.employeeProfile.findMany({
    where: {
      OR: matches,
      ...(excludeId ? { NOT: { id: excludeId } } : {}),
    },
    select: { fullName: true, employeeNo: true, email: true },
  });

  const errors: EmployeeFieldErrors = {};
  for (const other of others) {
    if (employeeNo && other.employeeNo === employeeNo) {
      errors.employeeNo = `This employee number already belongs to ${other.fullName}.`;
    }
    if (email && other.email.toLowerCase() === email.toLowerCase()) {
      errors.email = `This email already belongs to ${other.fullName} (${other.employeeNo}).`;
    }
  }
  return errors;
}

/**
 * For a form that failed validation: also report a taken number or email
 * straight away, so HR can fix everything in one go.
 */
export async function findTakenFields(
  fields: { employeeNo?: string; email?: string },
  excludeId?: string,
): Promise<EmployeeFieldErrors> {
  return findDuplicates(prisma, fields, excludeId);
}

/**
 * Field errors for a taken employee number or email, or an unknown
 * department. `excludeId` is the employee being edited.
 */
async function findInputErrors(
  db: Db,
  input: EmployeeInput,
  excludeId?: string,
): Promise<{ errors: EmployeeFieldErrors; departmentName: string | null }> {
  const [duplicates, department] = await Promise.all([
    findDuplicates(db, input, excludeId),
    db.department.findUnique({
      where: { id: input.departmentId },
      select: { name: true },
    }),
  ]);

  const errors: EmployeeFieldErrors = { ...duplicates };
  if (!department) errors.departmentId = "Choose a department.";

  return { errors, departmentName: department?.name ?? null };
}

/**
 * The sign-in account (if any) to link to a profile with this email: one
 * that already exists for the email and isn't linked to anyone else. New
 * people have none; they're linked on their first Microsoft sign-in.
 */
async function findUserToLink(
  db: Db,
  email: string,
  employeeId?: string,
): Promise<string | null> {
  const user = await db.user.findFirst({
    where: {
      email: { equals: email, mode: "insensitive" },
      OR: [
        { employee: { is: null } },
        ...(employeeId ? [{ employee: { is: { id: employeeId } } }] : []),
      ],
    },
    select: { id: true },
  });
  return user?.id ?? null;
}

function isUniqueConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

/** When two people save at the same moment, the database catches the duplicate */
async function explainConflict(
  input: EmployeeInput,
  excludeId?: string,
): Promise<EmployeeFieldErrors> {
  const { errors } = await findInputErrors(prisma, input, excludeId);
  return Object.keys(errors).length > 0
    ? errors
    : { employeeNo: "Something changed while saving. Please try again." };
}

function toProfileData(input: EmployeeInput) {
  return {
    fullName: input.fullName,
    employeeNo: input.employeeNo,
    email: input.email,
    jobTitle: input.jobTitle,
    departmentId: input.departmentId,
    systemRole: input.systemRole,
    employmentType: input.employmentType,
  };
}

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

export type SaveResult =
  | { ok: true; employeeId: string }
  | { ok: false; errors: EmployeeFieldErrors }
  | { ok: false; notFound: true };

export async function createEmployee(
  actor: Actor,
  input: EmployeeInput,
): Promise<SaveResult> {
  try {
    return await prisma.$transaction(async (tx): Promise<SaveResult> => {
      const { errors } = await findInputErrors(tx, input);
      if (Object.keys(errors).length > 0) return { ok: false, errors };

      const employee = await tx.employeeProfile.create({
        data: {
          ...toProfileData(input),
          userId: await findUserToLink(tx, input.email),
        },
        select: { id: true },
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: EMPLOYEE_AUDIT_ACTIONS.created,
          entityType: EMPLOYEE_AUDIT_ENTITY,
          entityId: employee.id,
          details: {
            employeeNo: input.employeeNo,
            fullName: input.fullName,
          },
        },
      });

      return { ok: true, employeeId: employee.id };
    });
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
    return { ok: false, errors: await explainConflict(input) };
  }
}

export async function updateEmployee(
  actor: Actor,
  id: string,
  input: EmployeeInput,
): Promise<SaveResult> {
  const selfError = getSelfChangeError(actor.id, id, {
    systemRole: input.systemRole,
  });
  if (selfError) return { ok: false, errors: { systemRole: selfError } };

  try {
    return await prisma.$transaction(async (tx): Promise<SaveResult> => {
      const current = await tx.employeeProfile.findUnique({
        where: { id },
        include: { department: { select: { name: true } } },
      });
      if (!current) return { ok: false, notFound: true };

      const { errors, departmentName } = await findInputErrors(tx, input, id);
      if (Object.keys(errors).length > 0 || departmentName === null) {
        return { ok: false, errors };
      }

      const before: EmployeeSnapshot = {
        ...current,
        department: current.department.name,
      };
      const after: EmployeeSnapshot = { ...input, department: departmentName };
      const changes = getEmployeeChanges(before, after);
      if (changes.length === 0) return { ok: true, employeeId: id };

      // A new work email means a different Microsoft account. Unlink the old
      // one, so it can no longer sign in (the layout checks the link on every
      // request), and link an existing account for the new email, if any.
      const emailChanged = current.email !== input.email;

      await tx.employeeProfile.update({
        where: { id },
        data: {
          ...toProfileData(input),
          ...(emailChanged && {
            userId: await findUserToLink(tx, input.email, id),
          }),
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: EMPLOYEE_AUDIT_ACTIONS.updated,
          entityType: EMPLOYEE_AUDIT_ENTITY,
          entityId: id,
          details: { changes: changes.map((change) => ({ ...change })) },
        },
      });

      return { ok: true, employeeId: id };
    });
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
    return { ok: false, errors: await explainConflict(input, id) };
  }
}

export type ActiveResult =
  { ok: true } | { ok: false; error: string } | { ok: false; notFound: true };

/** Deactivates (active = false) or reactivates an employee */
export async function setEmployeeActive(
  actor: Actor,
  id: string,
  active: boolean,
): Promise<ActiveResult> {
  const selfError = getSelfChangeError(actor.id, id, { isActive: active });
  if (selfError) return { ok: false, error: selfError };

  return prisma.$transaction(async (tx): Promise<ActiveResult> => {
    const current = await tx.employeeProfile.findUnique({
      where: { id },
      select: { isActive: true },
    });
    if (!current) return { ok: false, notFound: true };
    // Already done (e.g. a second click): nothing to change or record
    if (current.isActive === active) return { ok: true };

    await tx.employeeProfile.update({
      where: { id },
      data: { isActive: active },
    });
    // Same transaction: a deactivated employee leaves upcoming commitments
    if (!active)
      await onEmployeeDeactivated({ employeeId: id, actorId: actor.id }, tx);

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: active
          ? EMPLOYEE_AUDIT_ACTIONS.reactivated
          : EMPLOYEE_AUDIT_ACTIONS.deactivated,
        entityType: EMPLOYEE_AUDIT_ENTITY,
        entityId: id,
      },
    });

    return { ok: true };
  });
}
