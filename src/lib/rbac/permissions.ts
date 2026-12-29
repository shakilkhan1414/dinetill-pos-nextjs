/** Permission catalog. Checks are always enforced server-side. */
export const PERMISSIONS = [
  "dashboard.view",
  "pos.sell",
  "pos.discount",
  "orders.view_own",
  "orders.view_all",
  "orders.modify",
  "orders.cancel",
  "orders.refund",
  "kitchen.view",
  "tables.manage",
  "customers.manage",
  "categories.manage",
  "products.manage",
  "campaigns.manage",
  "stock.manage",
  "expenses.manage",
  "purchases.manage",
  "expenses.delete",
  "register.manage",
  "employees.manage",
  "roles.manage",
  "reports.sales",
  "reports.financial",
  "printers.manage",
  "settings.manage",
] as const;

export type PermissionKey = (typeof PERMISSIONS)[number];

export type SystemRoleName = "SUPER_ADMIN" | "MANAGER" | "CASHIER" | "KITCHEN";

/** Floor staff: a manager (who is not an admin) may create and manage these accounts. */
export const FLOOR_ROLES: readonly string[] = ["CASHIER", "KITCHEN"] satisfies SystemRoleName[];

export const ROLE_PERMISSIONS: Record<SystemRoleName, PermissionKey[]> = {
  // The admin runs the back office only: every permission except selling at the till (pos.sell).
  SUPER_ADMIN: PERMISSIONS.filter((k) => k !== "pos.sell"),
  // Runs the shop day to day but never sells (only the cashier sells): discount approval, refunds, menu, stock, tables, customers, campaigns, purchases, expenses, staff and sales reports.
  // No printers/settings/roles and no financial (profit & loss) reports — those stay with the owner.
  MANAGER: [
    "dashboard.view",
    "pos.discount",
    "orders.view_own",
    "orders.view_all",
    "orders.modify",
    "orders.cancel",
    "orders.refund",
    "kitchen.view",
    "tables.manage",
    "customers.manage",
    "categories.manage",
    "products.manage",
    "campaigns.manage",
    "stock.manage",
    "expenses.manage",
    "purchases.manage",
    "register.manage",
    "employees.manage",
    "reports.sales",
  ],
  CASHIER: ["pos.sell", "pos.discount", "orders.view_own"],
  KITCHEN: ["kitchen.view"],
};
