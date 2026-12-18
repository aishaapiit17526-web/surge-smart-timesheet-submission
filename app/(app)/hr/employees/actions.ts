"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { SystemRole } from "@/generated/prisma/enums";
import { getSelfChangeError } from "@/lib/employees";
import { requireRole } from "@/lib/permissions";
import {
  readEmployeeForm,
  validateEmployee,
  type EmployeeFieldErrors,
  type EmployeeFormState,
  type EmployeeFormValues,
} from "@/lib/validation/employee";
import {
  createEmployee,
  findTakenFields,
  setEmployeeActive,
  updateEmployee,
} from "@/server/employees";

/*
 * Every action checks the HR role again on the server: the form, the
 * hidden fields and the bound ids are never trusted on their own.
 */

function failed(
  previous: EmployeeFormState,
  values: EmployeeFormValues,
  errors: EmployeeFieldErrors,
): EmployeeFormState {
  return { attempt: previous.attempt + 1, values, errors };
}

/**
 * The form didn't pass validation. Also check the fields that did (a taken
 * number or email, HR removing their own role), so every problem is shown
 * at once and HR can fix them all in one go.
 */
async function invalid(
  previous: EmployeeFormState,
  values: EmployeeFormValues,
  parsed: { errors: EmployeeFieldErrors; valid: Partial<EmployeeFormValues> },
  edit?: { actorId: string; employeeId: string },
): Promise<EmployeeFormState> {
  const taken = await findTakenFields(
    { employeeNo: parsed.valid.employeeNo, email: parsed.valid.email },
    edit?.employeeId,
  );
  const ownRole =
    edit && parsed.valid.systemRole
      ? getSelfChangeError(edit.actorId, edit.employeeId, {
          systemRole: parsed.valid.systemRole as SystemRole,
        })
      : null;

  return failed(previous, values, {
    ...parsed.errors,
    ...taken,
    ...(ownRole ? { systemRole: ownRole } : {}),
  });
}

/** Clears the cached employee pages, so lists and forms show the change */
function refreshEmployeePages() {
  revalidatePath("/hr/employees", "layout");
}

export async function createEmployeeAction(
  previous: EmployeeFormState,
  formData: FormData,
): Promise<EmployeeFormState> {
  const actor = await requireRole(SystemRole.HR);

  const values = readEmployeeForm(formData);
  const parsed = validateEmployee(values);
  if (!parsed.success) return invalid(previous, values, parsed);

  const result = await createEmployee(actor, parsed.data);
  if (!result.ok) {
    return "errors" in result
      ? failed(previous, values, result.errors)
      : notFound();
  }

  refreshEmployeePages();
  redirect(`/hr/employees?added=${result.employeeId}`);
}

/** Bound to the employee's id on the server by the edit page */
export async function updateEmployeeAction(
  employeeId: string,
  previous: EmployeeFormState,
  formData: FormData,
): Promise<EmployeeFormState> {
  const actor = await requireRole(SystemRole.HR);

  const values = readEmployeeForm(formData);
  const parsed = validateEmployee(values);
  if (!parsed.success) {
    return invalid(previous, values, parsed, {
      actorId: actor.id,
      employeeId,
    });
  }

  const result = await updateEmployee(actor, employeeId, parsed.data);
  if (!result.ok) {
    return "errors" in result
      ? failed(previous, values, result.errors)
      : notFound();
  }

  refreshEmployeePages();
  redirect(`/hr/employees?saved=${employeeId}`);
}

export interface ActiveFormState {
  error: string | null;
}

/**
 * Deactivates (active = false) or reactivates an employee. Both arguments
 * are bound on the server by the edit page. (The form's previous state and
 * data that React also passes aren't needed.)
 */
export async function setEmployeeActiveAction(
  employeeId: string,
  active: boolean,
): Promise<ActiveFormState> {
  const actor = await requireRole(SystemRole.HR);

  const result = await setEmployeeActive(actor, employeeId, active);
  if (!result.ok) {
    if ("notFound" in result) notFound();
    return { error: result.error };
  }

  refreshEmployeePages();
  return { error: null };
}
