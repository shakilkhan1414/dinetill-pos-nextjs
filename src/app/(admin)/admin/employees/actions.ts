"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import {
  createEmployee,
  deleteEmployee,
  setEmployeeActive,
  updateEmployee,
  type EmployeeRow,
} from "@/server/employees/employees";
import { changeRole, createAccount, resetPassword } from "@/server/employees/users";
import {
  accountInput,
  employeeInput,
  employeeUpdateInput,
  idSchema,
  passwordSchema,
} from "@/server/employees/schemas";

const PERMISSION = "employees.manage" as const;
const PATH = "/admin/employees";

/** Revalidates the list (and the profile, when the result carries an employee). */
function done<T>(result: ActionResult<T>): ActionResult<T> {
  if (result.ok) {
    revalidatePath(PATH);
    const id = (result.data as { id?: unknown } | null)?.id;
    if (typeof id === "number") revalidatePath(`${PATH}/${id}`);
  }
  return result;
}

export async function createEmployeeAction(input: unknown): Promise<ActionResult<EmployeeRow>> {
  return done(
    await runAction({
      permission: PERMISSION,
      schema: employeeInput,
      input,
      run: (data, user) => createEmployee(prisma, user, data),
    }),
  );
}

export async function updateEmployeeAction(input: unknown): Promise<ActionResult<EmployeeRow>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: employeeUpdateInput.safeExtend({ id: idSchema }),
    input,
    run: ({ id, ...data }, user) => updateEmployee(prisma, user, id, data),
  });
  return done(result);
}

export async function setEmployeeActiveAction(input: { id: number; active: boolean }): Promise<ActionResult<EmployeeRow>> {
  return done(
    await runAction({
      permission: PERMISSION,
      schema: z.object({ id: idSchema, active: z.boolean() }),
      input,
      run: ({ id, active }, user) => setEmployeeActive(prisma, user, id, active),
    }),
  );
}

export async function deleteEmployeeAction(input: { id: number }): Promise<ActionResult<null>> {
  return done(
    await runAction({
      permission: PERMISSION,
      schema: z.object({ id: idSchema }),
      input,
      run: async ({ id }, user) => {
        await deleteEmployee(prisma, user, id);
        return null;
      },
    }),
  );
}

export async function createAccountAction(input: unknown): Promise<ActionResult<EmployeeRow>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: accountInput.safeExtend({ id: idSchema }),
    input,
    run: ({ id, ...data }, user) => createAccount(prisma, user, id, data),
  });
  return done(result);
}

export async function changeRoleAction(input: { id: number; roleId: number }): Promise<ActionResult<EmployeeRow>> {
  return done(
    await runAction({
      permission: PERMISSION,
      schema: z.object({ id: idSchema, roleId: idSchema }),
      input,
      run: ({ id, roleId }, user) => changeRole(prisma, user, id, roleId),
    }),
  );
}

export async function resetPasswordAction(input: { id: number; password: string }): Promise<ActionResult<EmployeeRow>> {
  return done(
    await runAction({
      permission: PERMISSION,
      schema: z.object({ id: idSchema, password: passwordSchema }),
      input,
      run: ({ id, password }, user) => resetPassword(prisma, user, id, password),
    }),
  );
}

