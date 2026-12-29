import Decimal from "decimal.js";
import {
  checkRefundMethod,
  computeRefundAmounts,
  REFUND_METHODS,
  REFUND_NOTHING_SELECTED,
  RefundRuleError,
  type RefundMethod,
  type RefundOrderInput,
  type RefundRequestLine,
} from "@/server/orders/refund-math";

/**
 * Pure state + rules behind the refund dialog: quantity steppers, "Refund
 * everything", the live amount preview (the same `computeRefundAmounts` /
 * `checkRefundMethod` the server runs) and the service input. The server stays
 * the authority; this only shows the cashier what will happen.
 */

/** What the dialog needs of an order (an `OrderDetail` fits). */
export type RefundFormOrder = {
  id: number;
  total: string;
  items: { id: number; quantity: number; refundedQty: number; lineTotal: string }[];
  refunds: { method: RefundMethod; amount: string }[];
  refundableByMethod: { method: RefundMethod; remaining: string }[];
};

export type RefundFormState = {
  /** Units to refund per order item id (0 = not refunded). */
  quantities: Record<number, number>;
  method: RefundMethod | "";
  reason: string;
};

export type RefundPreview = {
  total: string;
  /** Amount per selected order item id. */
  perItem: Record<number, string>;
  /** Nothing is left to refund afterwards. */
  isFinal: boolean;
  /** Why the server would refuse this (quantities or method), else null. */
  error: string | null;
};

export const METHOD_REQUIRED = "Choose a refund method";
export const REASON_TOO_SHORT = "Reason must be at least 3 characters";
export const REASON_TOO_LONG = "Reason must be at most 500 characters";

const remainingOf = (order: RefundFormOrder, id: number) => {
  const i = order.items.find((x) => x.id === id);
  return i ? Math.max(0, i.quantity - i.refundedQty) : 0;
};

/**
 * Methods the refund can go back by: the order's methods with money left. A ৳0
 * refund may use any paid method, or any method at all when nothing was paid
 * (a fully comped order) — the server allows a zero refund with any method.
 */
export function refundMethodOptions(order: RefundFormOrder, amount?: string): { method: RefundMethod; remaining: string }[] {
  if (amount !== undefined && new Decimal(amount).isZero()) {
    if (order.refundableByMethod.length > 0) return order.refundableByMethod;
    return REFUND_METHODS.map((method) => ({ method, remaining: "0.00" }));
  }
  return order.refundableByMethod.filter((m) => new Decimal(m.remaining).gt(0));
}

export function initialRefundForm(order: RefundFormOrder): RefundFormState {
  return {
    quantities: Object.fromEntries(order.items.map((i) => [i.id, 0])),
    method: refundMethodOptions(order, new Decimal(order.total).isZero() ? "0.00" : undefined)[0]?.method ?? "",
    reason: "",
  };
}

/** Sets one line's quantity, clamped to 0..remaining; unknown items are ignored. */
export function setQuantity(order: RefundFormOrder, state: RefundFormState, orderItemId: number, quantity: number): RefundFormState {
  if (!order.items.some((i) => i.id === orderItemId)) return state;
  const q = Math.max(0, Math.min(remainingOf(order, orderItemId), Math.floor(Number.isFinite(quantity) ? quantity : 0)));
  return { ...state, quantities: { ...state.quantities, [orderItemId]: q } };
}

/** Every remaining unit of every line. */
export function refundEverything(order: RefundFormOrder, state: RefundFormState): RefundFormState {
  return { ...state, quantities: Object.fromEntries(order.items.map((i) => [i.id, remainingOf(order, i.id)])) };
}

/** The selected lines (quantity ≥ 1), in the order's line order. */
export function selectedLines(state: RefundFormState): RefundRequestLine[] {
  return Object.entries(state.quantities)
    .map(([id, q]) => ({ orderItemId: Number(id), quantity: q }))
    .filter((l) => l.quantity > 0);
}

/** True when every remaining unit is selected (and something is left). */
export function isEverything(order: RefundFormOrder, state: RefundFormState): boolean {
  const left = order.items.filter((i) => remainingOf(order, i.id) > 0);
  return left.length > 0 && left.every((i) => (state.quantities[i.id] ?? 0) === remainingOf(order, i.id));
}

/** Live amounts for the current selection; null when nothing is selected. */
export function refundPreview(order: RefundFormOrder, state: RefundFormState): RefundPreview | null {
  const lines = selectedLines(state);
  if (lines.length === 0) return null;
  let amounts;
  try {
    amounts = computeRefundAmounts(order, lines, order.refunds);
  } catch (e) {
    if (e instanceof RefundRuleError) return { total: "0.00", perItem: {}, isFinal: false, error: e.message };
    throw e;
  }
  let error: string | null = null;
  if (state.method) {
    try {
      checkRefundMethod({
        method: state.method,
        amount: amounts.total,
        isFinal: amounts.isFinal,
        orderTotal: order.total,
        // Paid per method = what is left now + what was refunded by it before.
        payments: paidByMethod(order),
        priorRefunds: order.refunds,
      });
    } catch (e) {
      if (!(e instanceof RefundRuleError)) throw e;
      error = e.message;
    }
  }
  return {
    total: amounts.total,
    perItem: Object.fromEntries(amounts.perItem.map((p) => [p.orderItemId, p.amount])),
    isFinal: amounts.isFinal,
    error,
  };
}

/** Rebuilds "paid by method" from the per-method remaining and the earlier refunds. */
function paidByMethod(order: RefundFormOrder): { method: RefundMethod; amount: string }[] {
  return order.refundableByMethod.map((m) => {
    const refunded = order.refunds.filter((r) => r.method === m.method).reduce((s, r) => s.plus(r.amount), new Decimal(0));
    return { method: m.method, amount: refunded.plus(m.remaining).toFixed(2) };
  });
}

/** Field errors before submitting (items / method / reason); empty when the form can be sent. */
export function refundFormErrors(order: RefundFormOrder, state: RefundFormState): Record<string, string> {
  const errors: Record<string, string> = {};
  const preview = refundPreview(order, state);
  if (!preview) errors.items = REFUND_NOTHING_SELECTED;
  if (!state.method) errors.method = METHOD_REQUIRED;
  const reason = state.reason.trim();
  if (reason.length < 3) errors.reason = REASON_TOO_SHORT;
  else if (reason.length > 500) errors.reason = REASON_TOO_LONG;
  if (preview?.error) {
    // computeRefundAmounts problems belong to the items, checkRefundMethod's to the method.
    if (Object.keys(preview.perItem).length === 0) errors.items = preview.error;
    else if (state.method) errors.method = preview.error;
  }
  return errors;
}

/** The `refundOrder` input; `idempotencyKey` is minted once per dialog open and reused on retry. */
export function buildRefundInput(order: RefundFormOrder, state: RefundFormState, idempotencyKey: string): RefundOrderInput {
  const input: RefundOrderInput = {
    orderId: order.id,
    idempotencyKey,
    items: selectedLines(state),
    method: state.method as RefundMethod,
    reason: state.reason.trim(),
  };
  if (isEverything(order, state)) input.fullRefund = true;
  return input;
}
