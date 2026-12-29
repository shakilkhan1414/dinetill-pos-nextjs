import { describe, expect, it } from "vitest";
import { computeTotals, type PricingSettings } from "@/server/pos/pricing";

const settings: PricingSettings = { taxEnabled: true, taxRate: "5", taxInclusive: false, totalRounding: 0, takeawayChargePerItem: "10.00", serviceChargeRate: "10", deliveryCharge: "60.00" };
const lines = [{ unitPrice: "100.00", quantity: 2 }];
const tenPercent = { type: "PERCENT", value: "10" } as const;

describe("charges by order type", () => {
  it("dine-in pays the service charge on the discounted subtotal", () => {
    expect(computeTotals(lines, tenPercent, settings, "DINE_IN")).toMatchObject({ serviceCharge: "18.00", packagingCharge: "0.00", deliveryCharge: "0.00", taxAmount: "9.00", total: "207.00" });
  });
  it("takeaway pays packaging per item only", () => {
    expect(computeTotals(lines, tenPercent, settings, "TAKEAWAY")).toMatchObject({ serviceCharge: "0.00", packagingCharge: "20.00", deliveryCharge: "0.00", total: "209.00" });
  });
  it("delivery pays packaging and the fee", () => {
    expect(computeTotals(lines, tenPercent, settings, "DELIVERY")).toMatchObject({ serviceCharge: "0.00", packagingCharge: "20.00", deliveryCharge: "60.00", total: "269.00" });
  });
  it("charges nothing extra when nothing is set", () => {
    const none = { ...settings, takeawayChargePerItem: undefined, serviceChargeRate: undefined, deliveryCharge: undefined };
    for (const type of ["DINE_IN", "TAKEAWAY", "DELIVERY"] as const) expect(computeTotals(lines, tenPercent, none, type).total).toBe("189.00");
  });
  it("refuses a service charge above 100%", () => {
    expect(() => computeTotals(lines, tenPercent, { ...settings, serviceChargeRate: "101" }, "DINE_IN")).toThrow(/Service charge/);
  });
});
