import { describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { createCampaign } from "@/server/campaigns/campaigns";
import { campaignUnitDiscount, type Campaign } from "@/server/campaigns/rules";
import type { Db } from "@/server/pos/db";

const WATER = 5;
const allButWater: Campaign = {
  id: 1,
  name: "All but water",
  type: "PERCENT",
  value: "10.00",
  allProducts: true,
  productIds: [WATER],
  startsAt: "2026-12-25T00:00:00.000Z",
  endsAt: "2026-12-27T00:00:00.000Z",
  stoppedAt: null,
};
const during = new Date("2026-12-26T00:00:00.000Z");

describe("all items except some", () => {
  it("skips the excepted items and discounts the rest", () => {
    expect(campaignUnitDiscount([allButWater], WATER, "20.00", during)).toBe("0.00");
    expect(campaignUnitDiscount([allButWater], 7, "100.00", during)).toBe("10.00");
  });

  it("saves the excepted items with the campaign", async () => {
    let saved: unknown;
    const db = {
      discountCampaign: {
        create: async ({ data }: { data: { products: { create: unknown } } }) => {
          saved = data.products.create;
          return { ...data, id: 1, value: new Prisma.Decimal("10"), stoppedAt: null, products: [] };
        },
      },
    } as unknown as Db;
    const admin = { id: 1, branchId: 1, permissions: ["campaigns.manage"] } as unknown as AuthUser;
    const { name, type, value, allProducts, productIds, startsAt, endsAt } = allButWater;
    await createCampaign(db, admin, { name, type, value, allProducts, productIds, startsAt, endsAt });
    expect(saved).toEqual([{ productId: WATER }]);
  });
});
