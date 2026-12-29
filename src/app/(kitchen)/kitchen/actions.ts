"use server";

import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import { getKitchenBoard, setKitchenItemDone, setKitchenStatus, type KitchenBoard } from "@/server/kitchen/kitchen";

/** Kitchen display actions. Changes return the fresh board, so every tap also picks up new orders. */

const PERMISSION = "kitchen.view" as const;
const id = z.number().int().positive();

export async function kitchenBoardAction(): Promise<ActionResult<KitchenBoard>> {
  return runAction({ permission: PERMISSION, schema: z.undefined(), input: undefined, run: (_, user) => getKitchenBoard(prisma, user) });
}

export async function setKitchenStatusAction(input: {
  orderId: number;
  status: "NEW" | "PREPARING" | "READY" | "DONE";
}): Promise<ActionResult<KitchenBoard>> {
  return runAction({
    permission: PERMISSION,
    schema: z.object({ orderId: id, status: z.enum(["NEW", "PREPARING", "READY", "DONE"]) }),
    input,
    run: async ({ orderId, status }, user) => {
      await setKitchenStatus(prisma, user, orderId, status);
      return getKitchenBoard(prisma, user);
    },
  });
}

export async function setKitchenItemDoneAction(input: { orderId: number; itemId: number; done: boolean }): Promise<ActionResult<KitchenBoard>> {
  return runAction({
    permission: PERMISSION,
    schema: z.object({ orderId: id, itemId: id, done: z.boolean() }),
    input,
    run: async ({ orderId, itemId, done }, user) => {
      await setKitchenItemDone(prisma, user, orderId, itemId, done);
      return getKitchenBoard(prisma, user);
    },
  });
}
