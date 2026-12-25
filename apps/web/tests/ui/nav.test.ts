import { describe, expect, it } from "vitest";
import { NAV_ITEMS, visibleNavItems } from "@/components/admin/Sidebar";
import { ROLE_PERMISSIONS } from "@/lib/rbac/permissions";
import { requiredPermissionFor } from "@/lib/rbac/routes";

const labels = (role: keyof typeof ROLE_PERMISSIONS) => visibleNavItems(ROLE_PERMISSIONS[role]).map((i) => i.label);

describe("admin navigation", () => {
  it("lists the 14 sections in order", () => {
    expect(NAV_ITEMS.map((i) => i.label)).toEqual([
      "Dashboard", "POS", "Orders", "Expenses", "Purchases", "Daily cash", "Products", "Categories",
      "Campaigns",      "Employees", "Reports", "Printers", "Settings", "Roles",
    ]);
  });

  it("super admin sees every item except POS (the admin does not sell)", () => {
    const sa = labels("SUPER_ADMIN");
    expect(sa).toHaveLength(13);
    expect(sa).not.toContain("POS");
  });

  it("cashier sees only POS", () => {
    expect(labels("CASHIER")).toEqual(["POS"]);
  });

  it("never shows a link the proxy would forbid for that permission set", () => {
    for (const role of Object.keys(ROLE_PERMISSIONS) as (keyof typeof ROLE_PERMISSIONS)[]) {
      for (const item of visibleNavItems(ROLE_PERMISSIONS[role])) {
        const needed = requiredPermissionFor(item.href);
        if (needed) expect(ROLE_PERMISSIONS[role]).toContain(needed);
      }
    }
  });
});
