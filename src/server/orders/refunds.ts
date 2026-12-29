import Decimal from "decimal.js";
import type { AuthUser } from "@/lib/auth/login";
import { assertPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { inTx, money, type Db } from "@/server/pos/db";
import { isRetryableTxError, isUniqueViolation, lockOrder, readOrderView, type OrderView } from "@/server/pos/orders";
import { OPEN_SHIFT_FIRST, ORDER_NOT_FOUND } from "@/server/pos/schemas";
import { getOpenShift } from "@/server/pos/shifts";
import {
  checkRefundMethod,
  computeRefundAmounts,
  refundOrderInput,
  RefundRuleError,
  remainingRequest,
  type RefundAmounts,
  type RefundMethod,
  type RefundOrderInput,
} from "./refund-math";

export {
  checkRefundMethod,
  computeRefundAmounts,
  refundableByMethod,
  refundOrderInput,
  remainingRequest,
  type RefundAmounts,
  type RefundOrderInput,
} from "./refund-math";

export const REFUND_NOT_PAID = "Only paid orders can be refunded";
export const REFUND_ALREADY_FULL = "This order is already fully refunded";
export const REFUND_KEY_REUSED = "This refund request was already used for another order";

/** Interactive-transaction timeout for a refund (ms). */
const REFUND_TX_TIMEOUT_MS = 15_000;

export type RefundView = {
  id: number;
  orderId: number;
  invoiceNo: string;
  amount: string;
  method: RefundMethod;
  reason: string;
  createdAt: Date;
  createdById: number;
  createdByName: string;
  items: { orderItemId: number; productName: string; variantName: string; quantity: number; amount: string }[];
};

/**
 * The order after the refund. OrderView for now; the order detail
 * (`getOrderDetail`, orders/queries.ts) is loaded by the caller where needed.
 */
export type RefundOrderResult = { refund: RefundView; order: OrderView };

/** One refund with its order's invoice, staff name and lines (no scoping: callers check the branch). */
export async function readRefundView(db: Db, id: number): Promise<RefundView> {
  const r = await db.refund.findUniqueOrThrow({
    where: { id },
    include: {
      order: { select: { invoiceNo: true } },
      createdBy: { select: { name: true } },
      items: { orderBy: { id: "asc" }, include: { orderItem: { select: { productName: true, variantName: true } } } },
    },
  });
  return {
    id: r.id,
    orderId: r.orderId,
    invoiceNo: r.order.invoiceNo,
    amount: money(r.amount),
    method: r.method,
    reason: r.reason,
    createdAt: r.createdAt,
    createdById: r.createdById,
    createdByName: r.createdBy.name,
    items: r.items.map((i) => ({
      orderItemId: i.orderItemId,
      productName: i.orderItem.productName,
      variantName: i.orderItem.variantName,
      quantity: i.quantity,
      amount: money(i.amount),
    })),
  };
}

/** The result of an earlier refund made with `key`, if any (branch- and order-checked). */
async function existingRefund(db: Db, user: AuthUser, orderId: number, key: unknown): Promise<RefundOrderResult | null> {
  if (typeof key !== "string") return null;
  const r = await db.refund.findUnique({ where: { idempotencyKey: key }, select: { id: true, branchId: true, orderId: true } });
  if (!r) return null;
  if (r.branchId !== user.branchId) throw new DomainError(ORDER_NOT_FOUND);
  if (r.orderId !== orderId) throw new DomainError(REFUND_KEY_REUSED);
  return { refund: await readRefundView(db, r.id), order: await readOrderView(db, r.orderId) };
}

/**
 * Refunds items of a paid order. In one transaction under the order row lock:
 * amounts per computeRefundAmounts (what the customer actually paid; the final
 * refund makes Σ refunds = Order.total), capped per method by what that method
 * paid minus its earlier refunds; Refund + RefundItems, OrderItem.refundedQty,
 * Order.refundedAmount and REFUNDED / PARTIALLY_REFUNDED status; CASH_REFUND on
 * the refunder's open register session (required for CASH). Counted stock is not
 * put back: returned food is thrown away (Stock → Receive when it is resold).
 * Idempotent by `idempotencyKey`: a repeat (or a concurrent duplicate) returns the first refund.
 */
export async function refundOrder(
  db: Db,
  user: AuthUser,
  input: RefundOrderInput,
  now = new Date(),
): Promise<RefundOrderResult> {
  assertPermission(user, "orders.refund");
  const rawId = (input as { orderId?: unknown } | undefined)?.orderId;
  if (typeof rawId !== "number" || !Number.isInteger(rawId) || rawId <= 0) throw new DomainError(ORDER_NOT_FOUND);
  const rawKey = (input as { idempotencyKey?: unknown }).idempotencyKey;
  const findExisting = () => existingRefund(db, user, rawId, rawKey);
  const done = await findExisting();
  if (done) return done;

  const data = refundOrderInput.parse(input);

  const run = () =>
    inTx(
      db,
      async (tx): Promise<RefundOrderResult> => {
        const order = await lockOrder(tx, user, data.orderId, { allowClosed: true });
        // A duplicate that committed while we waited for the lock.
        const raced = await tx.refund.findUnique({
          where: { idempotencyKey: data.idempotencyKey },
          select: { id: true, orderId: true },
        });
        if (raced) {
          if (raced.orderId !== order.id) throw new DomainError(REFUND_KEY_REUSED);
          return { refund: await readRefundView(tx, raced.id), order: await readOrderView(tx, order.id) };
        }

        if (order.status === "CANCELLED" || order.paymentStatus === "UNPAID") throw new DomainError(REFUND_NOT_PAID);
        if (order.paymentStatus === "REFUNDED") throw new DomainError(REFUND_ALREADY_FULL);

        const payments = await tx.payment.findMany({
          where: { orderId: order.id },
          orderBy: { id: "asc" },
          select: { method: true, amount: true },
        });
        const prior = await tx.refund.findMany({ where: { orderId: order.id }, select: { method: true, amount: true } });

        let amounts: RefundAmounts;
        try {
          amounts = computeRefundAmounts(
            order,
            data.fullRefund ? remainingRequest(order) : data.items,
            prior,
          );
        } catch (e) {
          if (e instanceof RefundRuleError) throw new DomainError(e.message, e.field);
          throw e;
        }

        try {
          checkRefundMethod({
            method: data.method,
            amount: amounts.total,
            isFinal: amounts.isFinal,
            orderTotal: order.total,
            payments,
            priorRefunds: prior,
          });
        } catch (e) {
          if (e instanceof RefundRuleError) throw new DomainError(e.message, e.field);
          throw e;
        }

        // Cash leaves the drawer only for a non-zero CASH refund: from the refunder's till, or the one that took the money.
        const movesCash = data.method === "CASH" && new Decimal(amounts.total).gt(0);
        const shift = movesCash ? await getOpenShift(tx, user, { prefer: order.registerSessionId }) : null;
        if (movesCash && !shift) throw new DomainError(OPEN_SHIFT_FIRST);

        const refund = await tx.refund.create({
          data: {
            branchId: order.branchId,
            orderId: order.id,
            amount: amounts.total,
            method: data.method,
            reason: data.reason,
            idempotencyKey: data.idempotencyKey,
            createdById: user.id,
            createdAt: now,
            items: {
              create: amounts.perItem.map((p) => ({
                orderItemId: p.orderItemId,
                quantity: p.quantity,
                amount: p.amount,
                createdAt: now,
              })),
            },
          },
          select: { id: true },
        });

        for (const p of amounts.perItem) {
          await tx.orderItem.update({ where: { id: p.orderItemId }, data: { refundedQty: { increment: p.quantity } } });
        }
        const nextStatus = amounts.isFinal ? "REFUNDED" : "PARTIALLY_REFUNDED";
        await tx.order.update({
          where: { id: order.id },
          data: { refundedAmount: { increment: amounts.total }, paymentStatus: nextStatus, status: nextStatus },
        });

        if (movesCash && shift) {
          await tx.cashRegisterTransaction.create({
            data: {
              sessionId: shift.id,
              type: "CASH_REFUND",
              amount: amounts.total,
              orderId: order.id,
              refundId: refund.id,
              note: `Refund ${order.invoiceNo}`,
              userId: user.id,
              createdAt: now,
            },
          });
        }


        return { refund: await readRefundView(tx, refund.id), order: await readOrderView(tx, order.id) };
      },
      { timeout: REFUND_TX_TIMEOUT_MS },
    );

  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      if (isUniqueViolation(e)) {
        const raced = await findExisting();
        if (raced) return raced;
      }
      // Retrying only makes sense for our own transaction, not inside a caller's.
      if (attempt < 3 && "$transaction" in db && isRetryableTxError(e)) continue;
      throw e;
    }
  }
}
