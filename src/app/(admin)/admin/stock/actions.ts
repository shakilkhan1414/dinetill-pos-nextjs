"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import { stockChangeInput, stockTrackingInput, type StockChangeInput, type StockTrackingInput } from "@/server/stock/schemas";
import { changeStock, listMovements, setStockTracking, type StockMovementRow } from "@/server/stock/stock";

const PERMISSION = "stock.manage" as const;

function done(result: ActionResult<void>): ActionResult<void> {
  if (result.ok) revalidatePath("/admin/stock");
  return result;
}

/** Idempotent by `idempotencyKey`: a retry after a timeout doesn't count the delivery twice. */
export async function changeStockAction(input: StockChangeInput): Promise<ActionResult<void>> {
  return done(await runAction({ permission: PERMISSION, schema: stockChangeInput, input, run: (d, user) => changeStock(prisma, user, d) }));
}

export async function setStockTrackingAction(input: StockTrackingInput): Promise<ActionResult<void>> {
  return done(await runAction({ permission: PERMISSION, schema: stockTrackingInput, input, run: (d, user) => setStockTracking(prisma, user, d) }));
}

export async function listMovementsAction(input: { variantId: number }): Promise<ActionResult<StockMovementRow[]>> {
  return runAction({
    permission: PERMISSION,
    schema: z.object({ variantId: z.number().int().positive() }),
    input,
    run: ({ variantId }, user) => listMovements(prisma, user, variantId),
  });
}
