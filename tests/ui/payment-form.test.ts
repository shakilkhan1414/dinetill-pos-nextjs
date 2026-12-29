import { describe, expect, it } from "vitest";
import {
  buildPayInput,
  discountChanged,
  keypadPress,
  paymentPreview,
  quickCashOptions,
  type TenderRow,
} from "@/components/pos/payment-form";

const KEY = "11111111-1111-4111-8111-111111111111";

describe("keypadPress", () => {
  const type = (keys: string) => [...keys].reduce((a, k) => keypadPress(a, (k === "<" ? "back" : k) as never), "");
  it("types an amount with at most two decimals", () => {
    expect(type("1250")).toBe("1250");
    expect(type("12.345")).toBe("12.34");
    expect(type(".5")).toBe("0.5");
    expect(type("1..5")).toBe("1.5");
    expect(type("007")).toBe("7");
    expect(type("120<<5")).toBe("15");
    expect(type("<")).toBe("");
  });
});

describe("quickCashOptions", () => {
  it("offers exact, next ৳50, next ৳100, ৳500 and ৳1000 for ৳320", () => {
    expect(quickCashOptions("320.00")).toEqual(["320.00", "350.00", "400.00", "500.00", "1000.00"]);
  });

  it("dedupes when the total is already a round amount", () => {
    expect(quickCashOptions("400.00")).toEqual(["400.00", "500.00", "1000.00"]);
    expect(quickCashOptions("500")).toEqual(["500.00", "1000.00"]);
    expect(quickCashOptions("1000.00")).toEqual(["1000.00"]);
  });

  it("keeps paisa on the exact amount and only offers notes ≥ the total", () => {
    expect(quickCashOptions("320.50")).toEqual(["320.50", "350.00", "400.00", "500.00", "1000.00"]);
    expect(quickCashOptions("1240.00")).toEqual(["1240.00", "1250.00", "1300.00", "1500.00", "2000.00"]);
  });

  it("returns nothing when nothing is due or the amount is invalid", () => {
    expect(quickCashOptions("0.00")).toEqual([]);
    expect(quickCashOptions("abc")).toEqual([]);
  });
});

const row = (id: number, method: TenderRow["method"], amount: string, reference = ""): TenderRow => ({
  id,
  method,
  amount,
  reference,
});

describe("paymentPreview", () => {
  it("shows change for cash over the total", () => {
    expect(paymentPreview("320.00", [row(1, "CASH", "500")])).toMatchObject({
      ok: true,
      paid: "500.00",
      due: "0.00",
      change: "180.00",
      error: null,
    });
  });

  it("split ৳200 bKash + ৳150 cash on ৳320 → change ৳30", () => {
    const p = paymentPreview("320.00", [row(1, "BKASH", "200"), row(2, "CASH", "150")]);
    expect(p).toMatchObject({ ok: true, paid: "350.00", due: "0.00", change: "30.00" });
  });

  it("reports the amount still due without an error while underpaid", () => {
    expect(paymentPreview("320.00", [row(1, "CASH", "200")])).toMatchObject({
      ok: false,
      paid: "200.00",
      due: "120.00",
      change: "0.00",
      error: null,
    });
    expect(paymentPreview("320.00", [row(1, "CASH", "")])).toMatchObject({ ok: false, due: "320.00", error: null });
  });

  it("shows engine errors inline (card over the total, bad amount)", () => {
    expect(paymentPreview("320.00", [row(1, "CARD", "400")]).error).toBe(
      "Card/mobile amount is more than the amount due",
    );
    expect(paymentPreview("320.00", [row(1, "CASH", "12.345")]).error).toBe("Payment amount is not a valid amount");
  });
});

describe("discountChanged / buildPayInput", () => {
  const stored = { type: "NONE" as const, value: "0.00" };

  it("treats an equal discount (any formatting) as unchanged", () => {
    expect(discountChanged(stored, { type: "NONE", value: "0" })).toBe(false);
    expect(discountChanged({ type: "PERCENT", value: "5.00" }, { type: "PERCENT", value: "5" })).toBe(false);
    expect(discountChanged(stored, { type: "PERCENT", value: "5" })).toBe(true);
  });

  it("drops zero rows, trims references and never re-sends an unchanged discount", () => {
    const input = buildPayInput({
      orderId: 7,
      key: KEY,
      rows: [row(1, "BKASH", "200", " TX9 "), row(2, "CASH", "150"), row(3, "CARD", "")],
      stored,
      discount: { type: "NONE", value: "0" },
    });
    expect(input).toEqual({
      orderId: 7,
      paymentIdempotencyKey: KEY,
      tenders: [
        { method: "BKASH", amount: "200", reference: "TX9" },
        { method: "CASH", amount: "150" },
      ],
    });
  });

  it("sends a changed discount", () => {
    const input = buildPayInput({
      orderId: 7,
      key: KEY,
      rows: [row(1, "CASH", "300")],
      stored,
      discount: { type: "PERCENT", value: "10" },
    });
    expect(input.orderDiscount).toEqual({ type: "PERCENT", value: "10" });
  });
});
