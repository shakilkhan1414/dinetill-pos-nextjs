"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import { createModifierGroup, deleteModifierGroup, updateModifierGroup } from "@/server/catalog/modifiers";
import { idSchema, modifierGroupInput, type ModifierGroupInput } from "@/server/catalog/schemas";

const PERMISSION = "products.manage" as const;

function done(result: ActionResult<void>): ActionResult<void> {
  if (result.ok) revalidatePath("/admin/addons");
  return result;
}

export async function createModifierGroupAction(input: ModifierGroupInput): Promise<ActionResult<void>> {
  return done(await runAction({ permission: PERMISSION, schema: modifierGroupInput, input, run: (d, user) => createModifierGroup(prisma, user, d) }));
}

export async function updateModifierGroupAction(input: ModifierGroupInput & { id: number }): Promise<ActionResult<void>> {
  return done(
    await runAction({
      permission: PERMISSION,
      schema: z.intersection(modifierGroupInput, z.object({ id: idSchema })),
      input,
      run: ({ id, ...d }, user) => updateModifierGroup(prisma, user, id, d),
    }),
  );
}

export async function deleteModifierGroupAction(input: { id: number }): Promise<ActionResult<void>> {
  return done(
    await runAction({
      permission: PERMISSION,
      schema: z.object({ id: idSchema }),
      input,
      run: ({ id }, user) => deleteModifierGroup(prisma, user, id),
    }),
  );
}
