import { describe, expect, it } from "vitest";
import { createPurchaseInput, lineTotalOf, parsePurchasesUrl, purchasesUrlParams } from "@/server/purchases/schemas";

const KEY = "3b1d0f0e-8f0a-4a4e-9a52-1d2f6f3a9c11";
const line = { name: "  Chicken ", quantity: "5", unit: "KG", unitPrice: "240" };

describe("createPurchaseInput", () => {
  it("normalises lines and defaults to cash", () => {
    const r = createPurchaseInput.parse({ idempotencyKey: KEY, date: "2026-12-18", items: [line] });
    expect(r.paymentMethod).toBe("CASH");
    expect(r.items[0]).toEqual({ name: "Chicken", quantity: "5.000", unit: "kg", unitPrice: "240.00" });
  });

  it("needs at least one item with a name, quantity > 0 and a valid price", () => {
    const base = { idempotencyKey: KEY, date: "2026-12-18" };
    expect(createPurchaseInput.safeParse({ ...base, items: [] }).success).toBe(false);
    expect(createPurchaseInput.safeParse({ ...base, items: [{ ...line, name: " " }] }).success).toBe(false);
    expect(createPurchaseInput.safeParse({ ...base, items: [{ ...line, quantity: "0" }] }).success).toBe(false);
    expect(createPurchaseInput.safeParse({ ...base, items: [{ ...line, unitPrice: "1.234" }] }).success).toBe(false);
    expect(createPurchaseInput.safeParse({ ...base, items: [{ ...line, unitPrice: "-5" }] }).success).toBe(false);
  });

  it("rejects an impossible date", () => {
    expect(createPurchaseInput.safeParse({ idempotencyKey: KEY, date: "2026-02-30", items: [line] }).success).toBe(false);
  });
});

describe("lineTotalOf", () => {
  it("multiplies and rounds half up to 2dp", () => {
    expect(lineTotalOf("2.5", "40").toFixed(2)).toBe("100.00");
    expect(lineTotalOf("0.333", "10").toFixed(2)).toBe("3.33");
    expect(lineTotalOf("0.5", "0.05").toFixed(2)).toBe("0.03");
  });
});

describe("purchases url state", () => {
  it("round-trips and ignores junk", () => {
    const s = parsePurchasesUrl({ q: " oil ", from: "2026-12-10", to: "2026-12-01", page: "3", size: "50" });
    expect(s).toEqual({ search: "oil", from: "2026-12-01", to: "2026-12-10", page: 3, pageSize: 50 });
    expect(purchasesUrlParams(s)).toEqual({ q: "oil", from: "2026-12-01", to: "2026-12-10", page: "3", size: "50" });
    expect(parsePurchasesUrl({ from: "nope", page: "-1", size: "7" })).toEqual({ search: "", from: null, to: null, page: 1, pageSize: 25 });
  });
});
