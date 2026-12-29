import { describe, expect, it } from "vitest";
import { campaignInput, campaignStatus, campaignUnitDiscount, dhakaInstant, liveCampaigns, type Campaign } from "@/server/campaigns/rules";
import { computeTotals, discountPercent, PricingError, type PricingSettings } from "@/server/pos/pricing";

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
const fixed40onP1: Campaign = { ...c, id: 2, type: "FIXED", value: "40.00", allProducts: false, productIds: [1] };
const fixed500All: Campaign = { ...c, id: 3, type: "FIXED", value: "500.00" };
const during = new Date("2026-12-26T00:00:00.000Z");
const noTax: PricingSettings = { taxEnabled: false, taxRate: "0", taxInclusive: false, totalRounding: 0 };
const none = { type: "NONE" as const, value: "0" };

describe("campaignUnitDiscount", () => {
  it("takes a percent off the unit price", () => {
    expect(campaignUnitDiscount([c], 1, "150.00", during)).toBe("15.00");
  });
  it("uses the single best campaign, never the sum", () => {
    expect(campaignUnitDiscount([c, fixed40onP1], 1, "150.00", during)).toBe("40.00");
  });
  it("ignores products that are not selected", () => {
    expect(campaignUnitDiscount([fixed40onP1], 2, "150.00", during)).toBe("0.00");
  });
  it("never goes below a free item", () => {
    expect(campaignUnitDiscount([fixed500All], 1, "150.00", during)).toBe("150.00");
  });
});

describe("liveCampaigns", () => {
  it("includes the start instant and excludes the end instant", () => {
    expect(liveCampaigns([c], new Date(c.startsAt))).toHaveLength(1);
    expect(liveCampaigns([c], new Date(c.endsAt))).toHaveLength(0);
  });
  it("drops stopped campaigns", () => {
    expect(liveCampaigns([{ ...c, stoppedAt: c.startsAt }], during)).toHaveLength(0);
  });
});

describe("campaignInput", () => {
  const valid = { name: "Weekend", type: "PERCENT", value: "10", allProducts: true, productIds: [], startsAt: c.startsAt, endsAt: c.endsAt };
  it("accepts a valid campaign", () => {
    expect(campaignInput.safeParse(valid).success).toBe(true);
  });
  it.each([
    { endsAt: c.startsAt },
    { value: "101" },
    { value: "0" },
    { allProducts: false, productIds: [] },
    { name: " " },
  ])("refuses %o", (bad) => {
    expect(campaignInput.safeParse({ ...valid, ...bad }).success).toBe(false);
  });
});

describe("pricing with a campaign", () => {
  const line = { unitPrice: "150.00", quantity: 2, campaignUnitDiscount: "15.00" };
  it("takes the campaign off each unit and reports it separately", () => {
    const t = computeTotals([line], none, noTax);
    expect([t.itemDiscountTotal, t.campaignDiscountTotal, t.total]).toEqual(["30.00", "30.00", "270.00"]);
    expect(t.lines[0]).toMatchObject({ itemDiscount: "0.00", campaignDiscount: "30.00", lineTotal: "270.00" });
  });
  it("does not count the campaign toward discount limits", () => {
    expect(discountPercent(computeTotals([line], none, noTax))).toBe("0.00");
    expect(discountPercent(computeTotals([{ ...line, itemDiscount: "27.00" }], none, noTax))).toBe("10.00");
  });
  it("refuses manual plus campaign above the line amount", () => {
    expect(() => computeTotals([{ ...line, itemDiscount: "280.00" }], none, noTax)).toThrow(PricingError);
  });
});

describe("campaignStatus", () => {
  it.each([
    ["2026-12-24T00:00:00.000Z", null, "Scheduled"],
    ["2026-12-26T00:00:00.000Z", null, "Running"],
    ["2026-12-28T00:00:00.000Z", null, "Ended"],
    ["2026-12-26T00:00:00.000Z", "2026-12-25T12:00:00.000Z", "Stopped"],
  ])("at %s (stopped %s) is %s", (now, stoppedAt, status) => {
    expect(campaignStatus({ ...c, stoppedAt }, new Date(now))).toBe(status);
  });
});

describe("dhakaInstant", () => {
  it("reads the date and time as shop time (UTC+6)", () => {
    expect(dhakaInstant("2026-12-25", "10:30")).toBe("2026-12-25T04:30:00.000Z");
  });
  it("is empty for a missing date or time", () => {
    expect(dhakaInstant("", "10:30")).toBe("");
    expect(dhakaInstant("2026-12-25", "")).toBe("");
  });
});

describe("discount limit on campaign-priced lines", () => {
  it("measures the cashier's discount against the campaign price, not the menu price", () => {
    const half = { unitPrice: "1000.00", quantity: 1, campaignUnitDiscount: "500.00" };
    expect(discountPercent(computeTotals([half], { type: "PERCENT", value: "20" }, noTax))).toBe("20.00");
  });
  it("is zero when the campaign makes everything free", () => {
    const free = { unitPrice: "100.00", quantity: 1, campaignUnitDiscount: "100.00" };
    expect(discountPercent(computeTotals([free], none, noTax))).toBe("0.00");
  });
});
