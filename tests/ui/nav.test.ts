import { describe, expect, it } from "vitest";
import { NAV_GROUPS, quickNav, visibleNav } from "@/components/admin/nav";
import { ROLE_PERMISSIONS } from "@/lib/rbac/permissions";
import { requiredPermissionFor } from "@/lib/rbac/routes";

type Role = keyof typeof ROLE_PERMISSIONS;
const items = (role: Role) => visibleNav(ROLE_PERMISSIONS[role]).flatMap((g) => g.items);
const labels = (role: Role) => items(role).map((i) => i.label);

describe("admin navigation", () => {
  it("lists the sections in order, each page once", () => {
    expect(NAV_GROUPS.map((g) => [g.title, g.items.map((i) => i.label)])).toEqual([
      ["Service", ["Dashboard", "Till", "Kitchen", "Orders", "Tables", "Customers"]],
      ["Menu", ["Products", "Categories", "Add-ons", "Stock", "Campaigns"]],
      ["Money", ["Daily cash", "Expenses", "Purchases", "Reports"]],
      ["Setup", ["Employees", "Roles", "Printers", "Settings"]],
    ]);
    const hrefs = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href));
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("super admin sees every item except the till (the admin does not sell)", () => {
    const all = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.label));
    expect(labels("SUPER_ADMIN")).toEqual(all.filter((l) => l !== "Till"));
  });

  it("cashier sees only the till, kitchen staff only the kitchen", () => {
    expect(labels("CASHIER")).toEqual(["Till"]);
    expect(labels("KITCHEN")).toEqual(["Kitchen"]);
  });

  it("offers the phone tab bar only pages the menu has too", () => {
    expect(quickNav(ROLE_PERMISSIONS.SUPER_ADMIN)).toHaveLength(4);
    expect(quickNav(ROLE_PERMISSIONS.CASHIER)).toEqual([]);
  });

  it("never shows a link the proxy would forbid for that permission set", () => {
    for (const role of Object.keys(ROLE_PERMISSIONS) as Role[]) {
      for (const item of items(role)) {
        const needed = requiredPermissionFor(item.href);
        if (needed) expect(ROLE_PERMISSIONS[role]).toContain(needed);
      }
    }
  });
});
