"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import { createRole, deleteRole, updateRole, type RoleRow } from "@/server/roles/roles";
import { createRoleInput, updateRoleInput } from "@/server/roles/schemas";

const PERMISSION = "roles.manage" as const;
const PATH = "/admin/roles";
const idSchema = z.number().int().positive().max(2_147_483_647);

function done<T>(result: ActionResult<T>): ActionResult<T> {
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function createRoleAction(input: unknown): Promise<ActionResult<RoleRow>> {
  return done(
    await runAction({
      permission: PERMISSION,
      schema: createRoleInput,
      input,
      run: (data, user) => createRole(prisma, user, data),
    }),
  );
}

export async function updateRoleAction(input: unknown): Promise<ActionResult<RoleRow>> {
  return done(
    await runAction({
      permission: PERMISSION,
      schema: updateRoleInput.safeExtend({ id: idSchema }),
      input,
      run: ({ id, ...data }, user) => updateRole(prisma, user, id, data),
    }),
  );
}

export async function deleteRoleAction(input: { id: number }): Promise<ActionResult<null>> {
  return done(
    await runAction({
      permission: PERMISSION,
      schema: z.object({ id: idSchema }),
      input,
      run: async ({ id }, user) => {
        await deleteRole(prisma, user, id);
        return null;
      },
    }),
  );
}
