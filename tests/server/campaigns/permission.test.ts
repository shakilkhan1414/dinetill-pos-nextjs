import { describe, expect, it } from "vitest";
import { visibleNav } from "@/components/admin/nav";
import type { AuthUser } from "@/lib/auth/login";
import { ForbiddenError } from "@/lib/rbac/check";
import { ROLE_PERMISSIONS } from "@/lib/rbac/permissions";
import { createCampaign, stopCampaign } from "@/server/campaigns/campaigns";
import type { Db } from "@/server/pos/db";

const productsOnly = { id: 1, branchId: 1, permissions: ["dashboard.view", "products.manage"] } as unknown as AuthUser;
const db = {} as Db; // refused before any query

describe("campaigns.manage", () => {
  it("belongs to the admin and the manager, not the cashier", () => {
    expect(ROLE_PERMISSIONS.SUPER_ADMIN).toContain("campaigns.manage");
    expect(ROLE_PERMISSIONS.MANAGER).toContain("campaigns.manage");
    expect(ROLE_PERMISSIONS.CASHIER).not.toContain("campaigns.manage");
  });
  it("alone decides who sees the Campaigns link", () => {
    const labels = (p: Parameters<typeof visibleNav>[0]) => visibleNav(p).flatMap((g) => g.items).map((i) => i.label);
    expect(labels(["products.manage"])).not.toContain("Campaigns");
    expect(labels(["campaigns.manage"])).toContain("Campaigns");
  });
  it("is required to create or stop a campaign", async () => {
    await expect(createCampaign(db, productsOnly, {} as never)).rejects.toThrow(ForbiddenError);
    await expect(stopCampaign(db, productsOnly, 1)).rejects.toThrow(ForbiddenError);
  });
});
