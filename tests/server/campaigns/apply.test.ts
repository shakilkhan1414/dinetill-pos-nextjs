import Decimal from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import { storedPercent } from "@/server/pos/orders";
import { describe, expect, it } from "vitest";
import { assertManualAllowed, assertSameCampaignPrice } from "@/server/campaigns/apply";
import { CAMPAIGN_PRICE_CHANGED, MANUAL_OFF, type Campaign } from "@/server/campaigns/rules";

const c: Campaign = {
  id: 1,
  name: "Weekend",
  type: "PERCENT",
  value: "10.00",
  allProducts: true,
  productIds: [],
  startsAt: "2026-12-25T00:00:00.000Z",
  endsAt: "2026-12-27T00:00:00.000Z",
  stoppedAt: null,
};
const during = new Date("2026-12-26T00:00:00.000Z");
const after = new Date("2026-12-28T00:00:00.000Z");
const d = (n: number) => new Decimal(n);

describe("assertManualAllowed", () => {
  it("refuses a new or raised manual discount while a campaign runs", () => {
    expect(() => assertManualAllowed([c], during, d(0), d(5))).toThrow(MANUAL_OFF);
  });
  it("allows keeping or lowering a saved discount", () => {
    expect(() => assertManualAllowed([c], during, d(5), d(5))).not.toThrow();
    expect(() => assertManualAllowed([c], during, d(5), d(2))).not.toThrow();
  });
  it("allows manual discounts when no campaign runs", () => {
    expect(() => assertManualAllowed([c], after, d(0), d(5))).not.toThrow();
  });
});

describe("assertSameCampaignPrice", () => {
  const line = { productId: 1, unitPrice: "150.00", campaignUnitDiscount: "15.00" };
  it("allows more of a line while its campaign price still applies", () => {
    expect(() => assertSameCampaignPrice(line, [c], during)).not.toThrow();
  });
  it("refuses more of a discounted line once the campaign has ended", () => {
    expect(() => assertSameCampaignPrice(line, [c], after)).toThrow(CAMPAIGN_PRICE_CHANGED);
  });
  it("leaves plain lines alone when nothing runs", () => {
    expect(() => assertSameCampaignPrice({ ...line, campaignUnitDiscount: "0.00" }, [], after)).not.toThrow();
  });
});

describe("storedPercent", () => {
  it("measures a saved discount against the campaign price", () => {
    const x = (n: number) => new Prisma.Decimal(n);
    const order = { subtotal: x(1000), itemDiscountTotal: x(500), campaignDiscountTotal: x(500), orderDiscountAmount: x(100) };
    expect(storedPercent(order).toFixed(2)).toBe("20.00");
  });
});
