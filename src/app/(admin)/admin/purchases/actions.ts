"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import { createPurchase, deletePurchase, type PurchaseView } from "@/server/purchases/purchases";
import { createPurchaseInput } from "@/server/purchases/schemas";

const PATH = "/admin/purchases";

export async function createPurchaseAction(input: z.input<typeof createPurchaseInput>): Promise<ActionResult<PurchaseView>> {
  const result = await runAction({
    permission: "purchases.manage",
    schema: z.custom<z.input<typeof createPurchaseInput>>((v) => typeof v === "object" && v !== null, "Invalid purchase"),
    input,
    run: (data, user) => createPurchase(prisma, user, data),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function deletePurchaseAction(input: { id: number }): Promise<ActionResult<null>> {
  const result = await runAction({
    permission: "purchases.manage",
    schema: z.object({ id: z.number().int().positive() }),
    input,
    run: async ({ id }, user) => {
      await deletePurchase(prisma, user, id);
      return null;
    },
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}
