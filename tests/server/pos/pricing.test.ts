import { describe, expect, it } from "vitest";
import {
  PricingError,
  computeTotals,
  discountPercent,
  settlePayments,
  type PricingSettings,
} from "@/server/pos/pricing";

const base: PricingSettings = { taxEnabled: false, taxRate: "0", taxInclusive: false, totalRounding: 1 };
const lines = [
  { unitPrice: "100.00", quantity: 2 },
  { unitPrice: "120.00", quantity: 1 },
];
const none = { type: "NONE" as const, value: "0" };

describe("computeTotals", () => {
  it("sums lines with no discount/tax", () => {
    const t = computeTotals(lines, none, base);
    expect(t.total).toBe("320.00");
    expect(t.subtotal).toBe("320.00");
    expect(t.grossTotal).toBe("320.00");
    expect(t.lines.map((l) => l.lineTotal)).toEqual(["200.00", "120.00"]);
    expect(t.taxAmount).toBe("0.00");
    expect(t.roundingAdjustment).toBe("0.00");
  });
  it("tax exclusive adds tax", () => {
    const t = computeTotals(lines, none, { ...base, taxEnabled: true, taxRate: "5" });
    expect(t.taxAmount).toBe("16.00");
    expect(t.total).toBe("336.00");
  });
  it("tax inclusive extracts tax, total unchanged", () => {
    const t = computeTotals(lines, none, { ...base, taxEnabled: true, taxRate: "5", taxInclusive: true });
    expect(t.taxAmount).toBe("15.24");
    expect(t.total).toBe("320.00");
  });
  it("tax disabled ignores rate", () => {
    const t = computeTotals(lines, none, { ...base, taxEnabled: false, taxRate: "5" });
    expect(t.taxAmount).toBe("0.00");
    expect(t.total).toBe("320.00");
  });
  it("tax applies on post-discount base", () => {
    const t = computeTotals(lines, { type: "PERCENT", value: "10" }, { ...base, taxEnabled: true, taxRate: "5" });
    expect(t.taxAmount).toBe("14.40");
    expect(t.total).toBe("302.00");
  });
  it("PERCENT discount", () => {
    const t = computeTotals(lines, { type: "PERCENT", value: "10" }, base);
    expect(t.orderDiscountAmount).toBe("32.00");
    expect(t.total).toBe("288.00");
  });
  it("FIXED discount", () => {
    const t = computeTotals(lines, { type: "FIXED", value: "50" }, base);
    expect(t.orderDiscountAmount).toBe("50.00");
    expect(t.total).toBe("270.00");
  });
  it("item discount", () => {
    const t = computeTotals([lines[0], { ...lines[1], itemDiscount: "20" }], none, base);
    expect(t.subtotal).toBe("300.00");
    expect(t.itemDiscountTotal).toBe("20.00");
    expect(t.lines[1]).toEqual({ gross: "120.00", itemDiscount: "20.00", lineTotal: "100.00" });
  });
  it("rounding 1 on 321.40", () => {
    const t = computeTotals([{ unitPrice: "321.40", quantity: 1 }], none, base);
    expect(t.total).toBe("321.00");
    expect(t.roundingAdjustment).toBe("-0.40");
  });
  it("rounding 1 half up", () => {
    const t = computeTotals([{ unitPrice: "321.50", quantity: 1 }], none, base);
    expect(t.total).toBe("322.00");
    expect(t.roundingAdjustment).toBe("0.50");
  });
  it("rounding 5 on 322.50", () => {
    const t = computeTotals([{ unitPrice: "322.50", quantity: 1 }], none, { ...base, totalRounding: 5 });
    expect(t.total).toBe("325.00");
    expect(t.roundingAdjustment).toBe("2.50");
  });
  it("rounding 0 keeps cents", () => {
    const t = computeTotals([{ unitPrice: "321.47", quantity: 1 }], none, { ...base, totalRounding: 0 });
    expect(t.total).toBe("321.47");
    expect(t.roundingAdjustment).toBe("0.00");
  });
  it("rounding applies after tax", () => {
    const t = computeTotals([{ unitPrice: "99.00", quantity: 1 }], none, {
      ...base, taxEnabled: true, taxRate: "5", totalRounding: 1,
    });
    expect(t.taxAmount).toBe("4.95");
    expect(t.total).toBe("104.00");
    expect(t.roundingAdjustment).toBe("0.05");
  });
  it("fully discounted gives 0.00", () => {
    const t = computeTotals(lines, { type: "PERCENT", value: "100" }, base);
    expect(t.total).toBe("0.00");
    const f = computeTotals(lines, { type: "FIXED", value: "320" }, base);
    expect(f.total).toBe("0.00");
  });
  it("empty cart is zero", () => {
    expect(computeTotals([], none, base).total).toBe("0.00");
  });
  it("rejects invalid input", () => {
    expect(() => computeTotals([{ ...lines[0], itemDiscount: "201" }], none, base)).toThrow(PricingError);
    expect(() => computeTotals(lines, { type: "FIXED", value: "400" }, base)).toThrow(PricingError);
    expect(() => computeTotals(lines, { type: "PERCENT", value: "101" }, base)).toThrow(PricingError);
    expect(() => computeTotals(lines, { type: "PERCENT", value: "-1" }, base)).toThrow(PricingError);
    expect(() => computeTotals(lines, { type: "FIXED", value: "-5" }, base)).toThrow(PricingError);
    expect(() => computeTotals([{ unitPrice: "-1", quantity: 1 }], none, base)).toThrow(PricingError);
    expect(() => computeTotals([{ unitPrice: "10", quantity: 0 }], none, base)).toThrow(PricingError);
    expect(() => computeTotals([{ unitPrice: "10", quantity: 1.5 }], none, base)).toThrow(PricingError);
    expect(() => computeTotals([{ ...lines[0], itemDiscount: "-1" }], none, base)).toThrow(PricingError);
    expect(() => computeTotals([{ unitPrice: "abc", quantity: 1 }], none, base)).toThrow(PricingError);
    expect(() => computeTotals(lines, none, { ...base, taxEnabled: true, taxRate: "-1" })).toThrow(PricingError);
  });
});

describe("discountPercent", () => {
  it("item 20 + order 30 on gross 320 = 15.63", () => {
    const t = computeTotals([lines[0], { ...lines[1], itemDiscount: "20" }], { type: "FIXED", value: "30" }, base);
    expect(t.orderDiscountAmount).toBe("30.00");
    expect(discountPercent(t)).toBe("15.63");
  });
  it("0.00 when gross is 0", () => {
    expect(discountPercent(computeTotals([], none, base))).toBe("0.00");
  });
});

describe("settlePayments", () => {
  it("split bKash + cash with change", () => {
    const r = settlePayments("320.00", [
      { method: "BKASH", amount: "200", reference: "TX1" },
      { method: "CASH", amount: "150" },
    ]);
    expect(r.payments).toEqual([
      { method: "BKASH", amount: "200.00", reference: "TX1" },
      { method: "CASH", amount: "120.00" },
    ]);
    expect(r.changeAmount).toBe("30.00");
    expect(r.paidAmount).toBe("350.00");
  });
  it("applies non-cash first even if cash listed first", () => {
    const r = settlePayments("320.00", [
      { method: "CASH", amount: "150" },
      { method: "CARD", amount: "200" },
    ]);
    expect(r.payments.map((p) => p.method)).toEqual(["CARD", "CASH"]);
    expect(r.payments[1].amount).toBe("120.00");
  });
  it("exact cash has no change", () => {
    const r = settlePayments("320.00", [{ method: "CASH", amount: "320" }]);
    expect(r.changeAmount).toBe("0.00");
    expect(r.paidAmount).toBe("320.00");
  });
  it("merges multiple cash tenders", () => {
    const r = settlePayments("320.00", [
      { method: "CASH", amount: "200" },
      { method: "CASH", amount: "150" },
    ]);
    expect(r.payments).toEqual([{ method: "CASH", amount: "320.00" }]);
    expect(r.changeAmount).toBe("30.00");
  });
  it("rejects non-cash over due", () => {
    expect(() => settlePayments("320.00", [{ method: "CARD", amount: "400" }])).toThrow(
      "Card/mobile amount is more than the amount due",
    );
    expect(() =>
      settlePayments("320.00", [
        { method: "CARD", amount: "200" },
        { method: "BKASH", amount: "150" },
      ]),
    ).toThrow(PricingError);
  });
  it("rejects underpayment", () => {
    expect(() => settlePayments("320.00", [{ method: "CASH", amount: "300" }])).toThrow(
      "Amount paid is less than the total",
    );
    expect(() => settlePayments("320.00", [])).toThrow(PricingError);
  });
  it("drops zero tenders and rejects negatives", () => {
    const r = settlePayments("320.00", [
      { method: "CARD", amount: "0" },
      { method: "CASH", amount: "320" },
    ]);
    expect(r.payments).toEqual([{ method: "CASH", amount: "320.00" }]);
    expect(() => settlePayments("320.00", [{ method: "CASH", amount: "-5" }])).toThrow(PricingError);
    expect(() => settlePayments("320.00", [{ method: "CASH", amount: "x" }])).toThrow(PricingError);
  });
  it("zero total with no tenders is valid", () => {
    const r = settlePayments("0.00", []);
    expect(r).toEqual({ payments: [], paidAmount: "0.00", changeAmount: "0.00" });
  });
  it("rejects cash when total is zero or already covered", () => {
    const msg = "No cash needed — the bill is already covered";
    expect(() => settlePayments("0.00", [{ method: "CASH", amount: "50" }])).toThrow(msg);
    expect(() =>
      settlePayments("320.00", [
        { method: "CARD", amount: "320" },
        { method: "CASH", amount: "10" },
      ]),
    ).toThrow(msg);
    const r = settlePayments("320.00", [
      { method: "CARD", amount: "320" },
      { method: "CASH", amount: "0" },
    ]);
    expect(r.changeAmount).toBe("0.00");
  });
  it("all non-cash exact settles", () => {
    const r = settlePayments("320.00", [
      { method: "CARD", amount: "100" },
      { method: "NAGAD", amount: "220" },
    ]);
    expect(r.paidAmount).toBe("320.00");
    expect(r.changeAmount).toBe("0.00");
  });
});

describe("strict amount parsing", () => {
  const bad = ["1e5", "0x10", "0b11", "10.005", "-0", "-5", "+5", "NaN", "Infinity", "1,000", ".5", "5."];
  it.each(bad)("rejects %j in every money field", (v) => {
    expect(() => computeTotals([{ unitPrice: v, quantity: 1 }], none, base)).toThrow(
      "Unit price is not a valid amount",
    );
    expect(() => computeTotals([{ unitPrice: "10", quantity: 1, itemDiscount: v }], none, base)).toThrow(PricingError);
    expect(() => computeTotals(lines, { type: "FIXED", value: v }, base)).toThrow(PricingError);
    expect(() => computeTotals(lines, { type: "PERCENT", value: v }, base)).toThrow(PricingError);
    expect(() => computeTotals(lines, none, { ...base, taxEnabled: true, taxRate: v })).toThrow(PricingError);
    expect(() => settlePayments("320.00", [{ method: "CARD", amount: v }])).toThrow(
      "Payment amount is not a valid amount",
    );
  });
  it("accepts trimmed input", () => {
    expect(computeTotals([{ unitPrice: " 10 ", quantity: 1 }], none, base).total).toBe("10.00");
    expect(settlePayments("10.00", [{ method: "CASH", amount: " 10 " }]).paidAmount).toBe("10.00");
  });
  it("allows 2dp percent and rate, caps tax rate at 100", () => {
    expect(computeTotals(lines, { type: "PERCENT", value: "12.5" }, base).orderDiscountAmount).toBe("40.00");
    expect(computeTotals(lines, none, { ...base, taxEnabled: true, taxRate: "7.25" }).taxAmount).toBe("23.20");
    expect(() => computeTotals(lines, none, { ...base, taxEnabled: true, taxRate: "100.01" })).toThrow(PricingError);
    expect(computeTotals(lines, none, { ...base, taxEnabled: true, taxRate: "100" }).taxAmount).toBe("320.00");
  });
  it("rejects unknown discount type", () => {
    expect(() => computeTotals(lines, { type: "BOGUS" as never, value: "1" }, base)).toThrow(PricingError);
  });
});

describe("takeaway service charge", () => {
  const rate = { ...base, takeawayChargePerItem: "10.00" };
  // 3 items (quantity 2 + 1) → 3 × 10 = 30
  it("adds rate × item quantity for takeaway", () => {
    const t = computeTotals(lines, none, rate, "TAKEAWAY");
    expect(t.packagingCharge).toBe("30.00");
    expect(t.total).toBe("350.00");
    expect(t.subtotal).toBe("320.00");
  });
  it("is not charged for dine-in, or when the rate is 0 / unset", () => {
    expect(computeTotals(lines, none, rate, "DINE_IN").packagingCharge).toBe("0.00");
    expect(computeTotals(lines, none, rate).total).toBe("320.00");
    expect(computeTotals(lines, none, base, "TAKEAWAY").packagingCharge).toBe("0.00");
  });
  it("is added after tax and is not discounted", () => {
    const t = computeTotals(lines, { type: "PERCENT", value: "10" }, { ...rate, taxEnabled: true, taxRate: "5" }, "TAKEAWAY");
    // 320 − 32 = 288; VAT 5% = 14.40; + 30 packaging = 332.40 → rounded to 332
    expect(t.orderDiscountAmount).toBe("32.00");
    expect(t.taxAmount).toBe("14.40");
    expect(t.packagingCharge).toBe("30.00");
    expect(t.total).toBe("332.00");
    expect(t.roundingAdjustment).toBe("-0.40");
  });
  it("rejects an invalid rate", () => {
    expect(() => computeTotals(lines, none, { ...base, takeawayChargePerItem: "-1" }, "TAKEAWAY")).toThrow(PricingError);
  });
});
