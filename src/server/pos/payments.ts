import Decimal from "decimal.js";
import type { Prisma, ShopSettings } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/check";
import { assertManualAllowed } from "@/server/campaigns/apply";
import { posCampaigns } from "@/server/campaigns/campaigns";
import { DomainError } from "@/server/errors";
import { inTx, money, type Db, type Tx } from "./db";
import {
  assertWithinLimit,
  discountLimitFor,
  paymentLimit,
  isRetryableTxError,
  isUniqueViolation,
  loadSettings,
  lockOrder,
  readOrderView,
  storedPercent,
  totalsData,
  totalsOrThrow,
  type OrderView,
} from "./orders";
import { discountPercent, PricingError, settlePayments, type OrderDiscount, type Totals } from "./pricing";
import {
  ALREADY_PAID,
  OPEN_SHIFT_FIRST,
  ORDER_CLOSED,
  ORDER_NOT_FOUND,
  PAYMENT_KEY_REUSED,
  payOrderInput,
  type OrderTypeKey,
  type PayOrderInput,
} from "./schemas";
import { getOpenShift } from "./shifts";

export type { PayOrderInput } from "./schemas";
export type PayOrderResult = { order: OrderView; changeAmount: string };

/** Interactive-transaction timeout for payment (ms). */
const PAY_TX_TIMEOUT_MS = 15_000;
/* ------------------------------------------------------- discount planning */

type OrderForPricing = {
  cashierId: number;
  orderType: OrderTypeKey;
  deliveryCharge: Prisma.Decimal;
  items: { unitPrice: Prisma.Decimal; quantity: number; itemDiscountAmount: Prisma.Decimal; campaignUnitDiscount: Prisma.Decimal }[];
  orderDiscountType: "NONE" | "PERCENT" | "FIXED";
  orderDiscountValue: Prisma.Decimal;
  subtotal: Prisma.Decimal;
  itemDiscountTotal: Prisma.Decimal;
  campaignDiscountTotal: Prisma.Decimal;
  orderDiscountAmount: Prisma.Decimal;
};

type DiscountPlan = {
  discount: OrderDiscount;
  totals: Totals;
};

const normalizeDiscount = (d: OrderDiscount): OrderDiscount =>
  d.type === "NONE" ? { type: "NONE", value: "0.00" } : { type: d.type, value: new Decimal(d.value).toFixed(2) };

/**
 * Totals with the final discount and current settings, plus the discount rules:
 * - the effective manual percent must be within the limit (see paymentLimit),
 *   even unchanged: removing items can push a fixed discount above it;
 * - a real change of the order discount (type or value differs from the stored
 *   one) needs `pos.discount`.
 */
async function planDiscount(
  db: Db,
  user: AuthUser,
  order: OrderForPricing,
  s: ShopSettings,
  input: OrderDiscount | undefined,
): Promise<DiscountPlan> {
  const stored = normalizeDiscount({ type: order.orderDiscountType, value: money(order.orderDiscountValue) });
  const requested = input ? normalizeDiscount(input) : stored;
  const changed = requested.type !== stored.type || requested.value !== stored.value;
  const totals = totalsOrThrow(
    order.items.map((i) => ({ unitPrice: money(i.unitPrice), quantity: i.quantity, itemDiscount: money(i.itemDiscountAmount), campaignUnitDiscount: money(i.campaignUnitDiscount) })),
    requested,
    s,
    order.orderType,
    money(order.deliveryCharge),
  );
  const percent = new Decimal(discountPercent(totals));
  const limit = paymentLimit({
    payer: await discountLimitFor(db, user.id),
    creator: await discountLimitFor(db, order.cashierId),
    percent,
    stored: storedPercent(order),
    changed,
  });
  assertWithinLimit(percent, limit);
  if (changed) {
    if (percent.gt(0) && !hasPermission(user, "pos.discount")) {
      throw new ForbiddenError("You are not allowed to give discounts");
    }
    const now = new Date();
    assertManualAllowed(await posCampaigns(db, user.branchId, now), now, storedPercent(order), percent);
  }
  return { discount: requested, totals };
}

/** The result of an earlier payment made with `key`, if any. */
async function existingPayment(db: Db, user: AuthUser, orderId: number, key: unknown): Promise<PayOrderResult | null> {
  if (typeof key !== "string") return null;
  const o = await db.order.findUnique({
    where: { paymentIdempotencyKey: key },
    select: { id: true, branchId: true, changeAmount: true },
  });
  if (!o) return null;
  if (o.branchId !== user.branchId) throw new DomainError(ORDER_NOT_FOUND);
  if (o.id !== orderId) throw new DomainError(PAYMENT_KEY_REUSED);
  return { order: await readOrderView(db, o.id), changeAmount: money(o.changeAmount) };
}

/* ---------------------------------------------------------------- service */

/**
 * Takes payment for an open unpaid order. In one transaction under the order
 * row lock: totals recomputed with the final discount and current settings,
 * applied payments, PAID/COMPLETED, unit-cost snapshot and the cash portion into the paying user's register session.
 * Idempotent by `paymentIdempotencyKey`: a repeat returns the first result.
 */
export async function payOrder(db: Db, user: AuthUser, input: PayOrderInput, now = new Date()): Promise<PayOrderResult> {
  assertPermission(user, "pos.sell");
  const rawId = (input as { orderId?: unknown } | undefined)?.orderId;
  if (typeof rawId !== "number" || !Number.isInteger(rawId) || rawId <= 0) throw new DomainError(ORDER_NOT_FOUND);
  const rawKey = (input as { paymentIdempotencyKey?: unknown }).paymentIdempotencyKey;
  const findExisting = () => existingPayment(db, user, rawId, rawKey);
  const done = await findExisting();
  if (done) return done;

  const data = payOrderInput.parse(input);

  const run = () =>
    inTx(
      db,
      async (tx): Promise<PayOrderResult> => {
        const order = await lockOrder(tx, user, data.orderId, { allowClosed: true });
        if (order.paymentStatus !== "UNPAID") {
          if (order.paymentIdempotencyKey === data.paymentIdempotencyKey) {
            return { order: await readOrderView(tx, order.id), changeAmount: money(order.changeAmount) };
          }
          throw new DomainError(ALREADY_PAID);
        }
        if (order.status === "CANCELLED" || order.status === "COMPLETED") throw new DomainError(ORDER_CLOSED);

        const s = await loadSettings(tx, user.branchId);
        const shift = await getOpenShift(tx, user);
        if (s.requireRegisterSession && !shift) throw new DomainError(OPEN_SHIFT_FIRST);

        // Final discount + totals with current settings (the order may have changed since the pre-flight).
        const plan = await planDiscount(tx, user, order, s, data.orderDiscount);
        const { discount, totals } = plan;

        let settled: ReturnType<typeof settlePayments>;
        try {
          settled = settlePayments(totals.total, data.tenders);
        } catch (e) {
          if (e instanceof PricingError) throw new DomainError(e.message, "tenders");
          throw e;
        }

        // Lines: lineTotal (unchanged unless the stored value drifted) + unit-cost snapshot.
        const costs = await unitCostFor(tx, order.items);
        for (const [k, i] of order.items.entries()) {
          await tx.orderItem.update({
            where: { id: i.id },
            data: { lineTotal: totals.lines[k].lineTotal, unitCost: costs.get(i.id)! },
          });
        }

        await tx.payment.createMany({
          data: settled.payments.map((p) => ({
            orderId: order.id,
            method: p.method,
            amount: p.amount,
            reference: p.reference ?? null,
            receivedById: user.id,
            receivedAt: now,
            createdAt: now,
          })),
        });

        await tx.order.update({
          where: { id: order.id },
          data: {
            ...totalsData(totals, s),
            orderDiscountType: discount.type,
            orderDiscountValue: discount.value,
            paidAmount: settled.paidAmount,
            changeAmount: settled.changeAmount,
            paymentStatus: "PAID",
            status: "COMPLETED",
            completedAt: now,
            registerSessionId: shift?.id ?? null,
            paymentIdempotencyKey: data.paymentIdempotencyKey,
          },
        });

        const cash = settled.payments.find((p) => p.method === "CASH");
        if (cash && shift && !new Decimal(cash.amount).isZero()) {
          await tx.cashRegisterTransaction.create({
            data: {
              sessionId: shift.id,
              type: "CASH_SALE",
              amount: cash.amount,
              orderId: order.id,
              note: `Sale ${order.invoiceNo}`,
              userId: user.id,
              createdAt: now,
            },
          });
        }


        return { order: await readOrderView(tx, order.id), changeAmount: settled.changeAmount };
      },
      { timeout: PAY_TX_TIMEOUT_MS },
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

/**
 * Per-unit cost snapshot per order item id: the variant's current costPrice
 * (soft-deleted variants are still read); items whose variant is gone keep
 * their existing unitCost.
 */
async function unitCostFor(
  tx: Tx,
  items: { id: number; variantId: number | null; unitCost: { toString(): string } }[],
): Promise<Map<number, string>> {
  const variantIds = [...new Set(items.flatMap((i) => (i.variantId === null ? [] : [i.variantId])))];
  const variants = variantIds.length
    ? await tx.productVariant.findMany({ where: { id: { in: variantIds } }, select: { id: true, costPrice: true } })
    : [];
  const costPrice = new Map(variants.map((v) => [v.id, new Decimal(v.costPrice.toString())]));
  return new Map(
    items.map((it) => {
      const fallback = it.variantId === null ? undefined : costPrice.get(it.variantId);
      return [it.id, (fallback ?? new Decimal(it.unitCost.toString())).toFixed(2)];
    }),
  );
}
