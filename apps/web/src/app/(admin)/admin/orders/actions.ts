"use server";

import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import { getOrderDetail, listOrders, type OrderDetail, type OrderListRow, type OrderListTotals } from "@/server/orders/queries";
import { refundOrder, refundOrderInput, type RefundOrderInput, type RefundView } from "@/server/orders/refunds";
import { orderIdSchema, orderListFilter, type OrderListFilter } from "@/server/orders/schemas";
import { ORDER_NOT_FOUND } from "@/server/pos/schemas";
import { DomainError } from "@/server/errors";

/*
 * Order search/detail actions, shared by /admin/orders and the POS "My sales"
 * drawer. `orders.view_own` is the gate; the service narrows users without
 * `orders.view_all` to their own orders. Reprints go through the POS print
 * actions (`createPrintJobAction` with kind REPRINT / REFUND); cancelling an
 * unpaid order reuses the POS `cancelOrderAction` (`orders.cancel`).
 */

const PERMISSION = "orders.view_own" as const;

export async function listOrdersAction(input: OrderListFilter): Promise<ActionResult<{ rows: OrderListRow[]; total: number; totals: OrderListTotals }>> {
  return runAction({
    permission: PERMISSION,
    schema: orderListFilter,
    input,
    run: (filter, user) => listOrders(prisma, user, filter),
  });
}

export async function getOrderDetailAction(input: { id: number }): Promise<ActionResult<OrderDetail>> {
  return runAction({
    permission: PERMISSION,
    schema: z.object({ id: orderIdSchema }),
    input,
    run: async ({ id }, user) => {
      const detail = await getOrderDetail(prisma, user, id);
      if (!detail) throw new DomainError(ORDER_NOT_FOUND);
      return detail;
    },
  });
}

/**
 * Refunds items of a paid order (`orders.refund`); returns the refund and the
 * refreshed order detail. Retrying with the same idempotencyKey returns the
 * first refund.
 */
export async function refundOrderAction(input: RefundOrderInput): Promise<ActionResult<{ refund: RefundView; order: OrderDetail }>> {
  return runAction({
    permission: "orders.refund",
    schema: refundOrderInput,
    input,
    run: async (data, user) => {
      const { refund } = await refundOrder(prisma, user, data);
      const order = await getOrderDetail(prisma, user, refund.orderId);
      if (!order) throw new DomainError(ORDER_NOT_FOUND);
      return { refund, order };
    },
  });
}
