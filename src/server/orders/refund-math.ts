import Decimal from "decimal.js";
import { roundMoney } from "@/lib/money";
import { paymentMethodLabel } from "@/lib/receipt/documents";
import { z } from "zod";

/**
 * Pure refund math + input schema (no DB / Node / Next imports): shared by the
 * authoritative refund service and the client refund-dialog preview.
 * All amounts in/out are 2dp strings, rounded half up.
 */

export const REFUND_METHODS = ["CASH", "CARD", "BKASH", "NAGAD", "ROCKET"] as const;
export type RefundMethod = (typeof REFUND_METHODS)[number];

export const REFUND_NOTHING_SELECTED = "Choose at least one item to refund";
export const REFUND_ITEM_NOT_FOUND = "This item is not part of the order";
export const REFUND_DUPLICATE_ITEM = "Each item can be listed only once";
export const REFUND_NOTHING_LEFT = "Nothing is left to refund on this order";

export const refundOrderInput = z.object({
  orderId: z.number().int().positive(),
  idempotencyKey: z.uuid("Invalid request key"),
  items: z
    .array(
      z.object({
        orderItemId: z.number().int().positive(),
        quantity: z
          .number({ error: "Quantity must be a number" })
          .int("Quantity must be a whole number")
          .min(1, "Quantity must be at least 1"),
      }),
    )
    .max(100, "Too many items")
    .default([]),
  /** All remaining quantities of every item (any `items` are ignored). */
  fullRefund: z.boolean().optional(),
  method: z.enum(REFUND_METHODS, { error: "Choose a refund method" }),
  reason: z
    .string({ error: "Reason is required" })
    .transform((s) => s.trim())
    .pipe(z.string().min(3, "Reason must be at least 3 characters").max(500, "Reason must be at most 500 characters")),
});
export type RefundOrderInput = z.input<typeof refundOrderInput>;

/** Expected validation failure of a refund request; the message is safe to show. */
export class RefundRuleError extends Error {
  constructor(
    message: string,
    public field?: string,
  ) {
    super(message);
    this.name = "RefundRuleError";
  }
}

type Num = Decimal.Value | { toString(): string };
const d = (v: Num) => new Decimal(typeof v === "object" && !(v instanceof Decimal) ? v.toString() : v);

export type RefundOrderLine = { id: number; quantity: number; refundedQty: number; lineTotal: Num };
export type RefundOrder = { total: Num; items: RefundOrderLine[] };
export type RefundRequestLine = { orderItemId: number; quantity: number };
export type RefundAmounts = {
  perItem: { orderItemId: number; quantity: number; amount: string }[];
  total: string;
  /** True when this refund leaves nothing refundable on the order. */
  isFinal: boolean;
};

/** Every line's remaining quantity (lines with nothing left are omitted): a full refund request. */
export function remainingRequest(order: RefundOrder): RefundRequestLine[] {
  return order.items
    .filter((i) => i.quantity - i.refundedQty > 0)
    .map((i) => ({ orderItemId: i.id, quantity: i.quantity - i.refundedQty }));
}

/** Amount the customer actually paid per unit of `line`: lineTotal / Σ lineTotal × total / quantity (unrounded). */
function exactShare(line: RefundOrderLine, sumLines: Decimal, total: Decimal, qty: number): Decimal {
  if (sumLines.isZero() || line.quantity === 0) return new Decimal(0);
  return d(line.lineTotal).mul(total).mul(qty).div(sumLines.mul(line.quantity));
}

/**
 * Refund amounts for `request` against `order` (all its items with their
 * current `refundedQty`) given the amounts of earlier refunds.
 * - per item: round2(lineTotal / Σ lineTotal × Order.total × qty / originalQty)
 *   (includes the order discount, tax and rounding share);
 * - final refund (nothing refundable afterwards): total = Order.total − Σ earlier
 *   refunds, so all refunds add up to the order total exactly; the difference
 *   lands on the last line;
 * - never more than what is left (Order.total − Σ earlier refunds).
 * Throws RefundRuleError for an empty request, unknown or duplicate items and
 * quantities outside 1..remaining.
 */
export function computeRefundAmounts(
  order: RefundOrder,
  request: RefundRequestLine[],
  priorRefunds: { amount: Num }[],
): RefundAmounts {
  if (request.length === 0) throw new RefundRuleError(REFUND_NOTHING_SELECTED, "items");
  const byId = new Map(order.items.map((i) => [i.id, i]));
  const seen = new Set<number>();
  const total = d(order.total);
  const sumLines = order.items.reduce((s, i) => s.plus(d(i.lineTotal)), new Decimal(0));
  const prior = priorRefunds.reduce((s, r) => s.plus(d(r.amount)), new Decimal(0));
  const left = Decimal.max(total.minus(prior), 0);
  if (order.items.every((i) => i.quantity - i.refundedQty <= 0)) throw new RefundRuleError(REFUND_NOTHING_LEFT);

  const perItem: { orderItemId: number; quantity: number; amount: Decimal }[] = [];
  for (const r of request) {
    const line = byId.get(r.orderItemId);
    if (!line) throw new RefundRuleError(REFUND_ITEM_NOT_FOUND, "items");
    if (seen.has(line.id)) throw new RefundRuleError(REFUND_DUPLICATE_ITEM, "items");
    seen.add(line.id);
    const remaining = line.quantity - line.refundedQty;
    if (!Number.isInteger(r.quantity) || r.quantity < 1) {
      throw new RefundRuleError("Quantity must be at least 1", "items");
    }
    if (r.quantity > remaining) {
      throw new RefundRuleError(
        remaining === 0
          ? "This item is already fully refunded"
          : `Only ${remaining} of this item can still be refunded`,
        "items",
      );
    }
    perItem.push({ orderItemId: line.id, quantity: r.quantity, amount: roundMoney(exactShare(line, sumLines, total, r.quantity)) });
  }

  const isFinal = order.items.every((i) => {
    const req = request.find((r) => r.orderItemId === i.id)?.quantity ?? 0;
    return i.quantity - i.refundedQty - req === 0;
  });
  let sum = perItem.reduce((s, p) => s.plus(p.amount), new Decimal(0));
  const target = isFinal ? left : Decimal.min(sum, left);
  if (!sum.eq(target)) {
    // Spread the difference from the last line backwards, never below zero.
    let diff = target.minus(sum);
    for (let k = perItem.length - 1; k >= 0 && !diff.isZero(); k--) {
      const next = Decimal.max(perItem[k].amount.plus(diff), 0);
      diff = diff.minus(next.minus(perItem[k].amount));
      perItem[k].amount = next;
    }
    sum = perItem.reduce((s, p) => s.plus(p.amount), new Decimal(0));
  }
  return {
    perItem: perItem.map((p) => ({ orderItemId: p.orderItemId, quantity: p.quantity, amount: p.amount.toFixed(2) })),
    total: sum.toFixed(2),
    isFinal,
  };
}

/**
 * How far a FINAL refund may exceed what its method has left (ruling P5-R6):
 * the final refund absorbs the order's rounding residue, which can land on a
 * method whose earlier refunds were rounded down (e.g. 100.00 paid 33.33 BKASH
 * + 66.67 CASH over three 30.00 lines).
 */
export const FINAL_RESIDUE_ALLOWANCE = "0.05";

export const refundMethodNotPaid = (m: RefundMethod) => `This order was not paid by ${paymentMethodLabel(m)}. Choose another method.`;
export const refundMethodExceeded = (m: RefundMethod, remaining: string) =>
  `${paymentMethodLabel(m)} can refund at most ৳${remaining} on this order. Choose another method.`;

/**
 * Checks `amount` against what `method` paid minus its earlier refunds:
 * - a 0.00 refund (e.g. a fully comped order with no payments) is allowed with any method;
 * - otherwise the order must have been paid by `method`;
 * - a non-final refund may not exceed the method's remaining;
 * - a final refund may exceed it by up to FINAL_RESIDUE_ALLOWANCE, provided
 *   Σ all refunds stays ≤ Order.total.
 * Returns the overage used (residueAllowance, "0.00" when none); throws RefundRuleError.
 */
export function checkRefundMethod(opts: {
  method: RefundMethod;
  amount: Num;
  isFinal: boolean;
  orderTotal: Num;
  payments: { method: RefundMethod; amount: Num }[];
  priorRefunds: { method: RefundMethod; amount: Num }[];
}): { residueAllowance: string } {
  const amount = d(opts.amount);
  if (amount.isZero()) return { residueAllowance: "0.00" };
  const byMethod = refundableByMethod(opts.payments, opts.priorRefunds).find((m) => m.method === opts.method);
  if (!byMethod) throw new RefundRuleError(refundMethodNotPaid(opts.method), "method");
  const over = amount.minus(byMethod.remaining);
  if (over.lte(0)) return { residueAllowance: "0.00" };
  const priorSum = opts.priorRefunds.reduce((s, r) => s.plus(d(r.amount)), new Decimal(0));
  const withinTotal = priorSum.plus(amount).lte(d(opts.orderTotal));
  if (opts.isFinal && over.lte(FINAL_RESIDUE_ALLOWANCE) && withinTotal) {
    return { residueAllowance: over.toFixed(2) };
  }
  throw new RefundRuleError(refundMethodExceeded(opts.method, byMethod.remaining), "method");
}

/**
 * Per payment method: what was paid by it minus earlier refunds by it (never
 * below zero), in the order the methods were first paid.
 */
export function refundableByMethod(
  payments: { method: RefundMethod; amount: Num }[],
  priorRefunds: { method: RefundMethod; amount: Num }[],
): { method: RefundMethod; remaining: string }[] {
  const paid = new Map<RefundMethod, Decimal>();
  for (const p of payments) paid.set(p.method, (paid.get(p.method) ?? new Decimal(0)).plus(d(p.amount)));
  for (const r of priorRefunds) {
    if (paid.has(r.method)) paid.set(r.method, paid.get(r.method)!.minus(d(r.amount)));
  }
  return [...paid.entries()].map(([method, v]) => ({ method, remaining: Decimal.max(v, 0).toFixed(2) }));
}
