import { describe, expect, it } from "vitest";
import {
  buildRefundInput,
  initialRefundForm,
  isEverything,
  refundEverything,
  refundFormErrors,
  refundMethodOptions,
  refundPreview,
  selectedLines,
  setQuantity,
  type RefundFormOrder,
} from "@/components/orders/refund-form";
import { refundOrderInput } from "@/server/orders/refund-math";

/** 3 × 60 + 1 × 100 = 280 less a 10 discount = 270; paid 200 CASH + 70 BKASH. */
const order: RefundFormOrder = {
  id: 7,
  total: "270.00",
  items: [
    { id: 1, quantity: 3, refundedQty: 0, lineTotal: "180.00" },
    { id: 2, quantity: 1, refundedQty: 0, lineTotal: "100.00" },
  ],
  refunds: [],
  refundableByMethod: [
    { method: "CASH", remaining: "200.00" },
    { method: "BKASH", remaining: "70.00" },
  ],
};

const KEY = "0b6a9d2e-4c1f-4f7a-9a51-1f2d3c4b5a69";

describe("refund form helper", () => {
  it("starts empty: nothing selected, first method with money left, stock return off", () => {
    const s = initialRefundForm(order);
    expect(s).toEqual({ quantities: { 1: 0, 2: 0 }, method: "CASH", reason: "" });
    expect(selectedLines(s)).toEqual([]);
    expect(refundPreview(order, s)).toBeNull();
  });

  it("steppers clamp to 0..remaining (already refunded units excluded)", () => {
    const partly: RefundFormOrder = { ...order, items: [{ ...order.items[0], refundedQty: 2 }, order.items[1]] };
    let s = initialRefundForm(partly);
    s = setQuantity(partly, s, 1, 5);
    expect(s.quantities[1]).toBe(1);
    s = setQuantity(partly, s, 1, -3);
    expect(s.quantities[1]).toBe(0);
    s = setQuantity(partly, s, 99, 1);
    expect(s.quantities).toEqual({ 1: 0, 2: 0 });
  });

  it("live preview uses what the customer paid per unit", () => {
    const s = setQuantity(order, initialRefundForm(order), 1, 1);
    expect(refundPreview(order, s)).toEqual({ total: "57.86", perItem: { 1: "57.86" }, isFinal: false, error: null });
  });

  it("'Refund everything' selects every remaining unit and previews the full order total", () => {
    const s = refundEverything(order, initialRefundForm(order));
    expect(s.quantities).toEqual({ 1: 3, 2: 1 });
    expect(isEverything(order, s)).toBe(true);
    const p = refundPreview(order, s)!;
    expect(p.total).toBe("270.00");
    expect(p.isFinal).toBe(true);
  });

  it("preview flags a method that cannot cover the amount", () => {
    const s = { ...setQuantity(order, initialRefundForm(order), 2, 1), method: "BKASH" as const };
    const p = refundPreview(order, s)!;
    expect(p.total).toBe("96.43");
    expect(p.error).toBe("BKASH can refund at most ৳70.00 on this order — choose another method");
  });

  it("method options: only the order's methods with money left (any paid method for a ৳0 refund)", () => {
    const spent: RefundFormOrder = {
      ...order,
      refundableByMethod: [
        { method: "CASH", remaining: "200.00" },
        { method: "BKASH", remaining: "0.00" },
      ],
    };
    expect(refundMethodOptions(spent).map((m) => m.method)).toEqual(["CASH"]);
    expect(refundMethodOptions(spent, "0.00").map((m) => m.method)).toEqual(["CASH", "BKASH"]);
    expect(initialRefundForm({ ...order, refundableByMethod: [] }).method).toBe("");
  });

  it("a comped order (৳0, no payments) can be refunded by any method", () => {
    const comped: RefundFormOrder = {
      id: 8,
      total: "0.00",
      items: [{ id: 5, quantity: 2, refundedQty: 0, lineTotal: "0.00" }],
      refunds: [],
      refundableByMethod: [],
    };
    expect(refundMethodOptions(comped, "0.00")).toEqual([
      { method: "CASH", remaining: "0.00" },
      { method: "CARD", remaining: "0.00" },
      { method: "BKASH", remaining: "0.00" },
      { method: "NAGAD", remaining: "0.00" },
      { method: "ROCKET", remaining: "0.00" },
    ]);
    const s = { ...refundEverything(comped, initialRefundForm(comped)), reason: "Staff meal" };
    expect(s.method).toBe("CASH");
    expect(refundPreview(comped, s)).toEqual({ total: "0.00", perItem: { 5: "0.00" }, isFinal: true, error: null });
    expect(refundFormErrors(comped, s)).toEqual({});
    expect(refundOrderInput.safeParse(buildRefundInput(comped, s, KEY)).success).toBe(true);
  });

  it("validates items, method and reason", () => {
    expect(refundFormErrors(order, { ...initialRefundForm(order), method: "", reason: " a " })).toEqual({
      items: "Choose at least one item to refund",
      method: "Choose a refund method",
      reason: "Reason must be at least 3 characters",
    });
    const ok = { ...setQuantity(order, initialRefundForm(order), 1, 1), reason: "Cold food" };
    expect(refundFormErrors(order, ok)).toEqual({});
    expect(refundFormErrors(order, { ...ok, method: "BKASH", quantities: { 1: 3, 2: 0 } })).toEqual({
      method: "BKASH can refund at most ৳70.00 on this order — choose another method",
    });
  });

  it("builds the service input with the dialog's idempotency key", () => {
    const s = { ...setQuantity(order, initialRefundForm(order), 2, 1), reason: "  Wrong order  " };
    const input = buildRefundInput(order, s, KEY);
    expect(input).toEqual({
      orderId: 7,
      idempotencyKey: KEY,
      items: [{ orderItemId: 2, quantity: 1 }],
      method: "CASH",
      reason: "Wrong order",
    });
    expect(refundOrderInput.safeParse(input).success).toBe(true);

    const all = buildRefundInput(order, { ...refundEverything(order, s), method: "CASH" }, KEY);
    expect(all.fullRefund).toBe(true);
    expect(all.items).toEqual([
      { orderItemId: 1, quantity: 3 },
      { orderItemId: 2, quantity: 1 },
    ]);
  });
});
