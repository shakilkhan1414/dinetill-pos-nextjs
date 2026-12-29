import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { assertWithinLimit, paymentLimit } from "@/server/pos/orders";

describe("assertWithinLimit", () => {
  it("allows a discount up to the cashier's own limit", () => {
    expect(() => assertWithinLimit(new Decimal(5), new Decimal(5))).not.toThrow();
  });
  it("refuses anything above it, with the limit in the message", () => {
    expect(() => assertWithinLimit(new Decimal("5.5"), new Decimal(5))).toThrow("Your discount limit is 5%");
  });
});

describe("paymentLimit", () => {
  const d = (n: string | number) => new Decimal(n);
  const limit = (percent: string, stored: string, changed: boolean, payer = 5, creator = 20) =>
    paymentLimit({ payer: d(payer), creator: d(creator), percent: d(percent), stored: d(stored), changed }).toNumber();

  it("lets a cashier collect a discount a manager already gave", () => {
    expect(limit("10", "10", false)).toBe(20);
  });
  it("lets a cashier lower that discount", () => {
    expect(limit("8", "10", true)).toBe(20);
  });
  it("uses only the payer's own limit when the payer raises the discount", () => {
    expect(limit("12", "10", true)).toBe(5);
  });
  it("keeps a cashier's own order at the cashier's limit after items are removed", () => {
    expect(limit("10", "10", false, 5, 5)).toBe(5);
  });
});
