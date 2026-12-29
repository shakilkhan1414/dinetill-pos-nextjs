import { z } from "zod";
import { PERMISSIONS, type PermissionKey } from "@/lib/rbac/permissions";

/** Shared (client + server) role-editor schemas, messages and the permission catalog by area. */

export const SUPER_ADMIN = "SUPER_ADMIN";
/** Names a custom role may not take (compared ignoring case, spaces, underscores and hyphens). */
export const RESERVED_ROLE_NAMES = ["SUPER_ADMIN", "MANAGER", "CASHIER", "KITCHEN"] as const;

export const ROLE_NOT_FOUND = "Role not found";
export const SUPER_ADMIN_READ_ONLY = "The Super Admin role always has every permission and cannot be changed";
export const SYSTEM_ROLE_RENAME = "Built-in roles cannot be renamed";
export const SYSTEM_ROLE_DELETE = "Built-in roles cannot be deleted";
export const RESERVED_NAME = "This name is reserved for a built-in role";
export const ROLE_NAME_TAKEN = "A role with this name already exists";
export const OWN_ROLES_MANAGE =
  "You cannot remove “Manage roles” from your own role: you would lose access to this page";
export const GRANT_ROLES_MANAGE = "Only a Super Admin can grant “Manage roles”";
export const grantNotHeldMessage = (labels: string[]) =>
  `You can only grant permissions your own role has. Not allowed: ${labels.join(", ")}`;
/** Generic "in use" text for FK races where the exact count is unknown. */
export const ROLE_IN_USE = "This role is assigned to one or more accounts. Move them to another role first.";
export const roleInUseMessage = (n: number) =>
  `This role is assigned to ${n} account${n === 1 ? "" : "s"} (including removed ones). Move them to another role first.`;

export type PermissionArea = "Sales" | "Orders" | "Service" | "Catalog & stock" | "Money" | "People" | "Reports" | "System";

export const PERMISSION_INFO: Record<PermissionKey, { area: PermissionArea; label: string; description: string }> = {
  "dashboard.view": { area: "Sales", label: "View dashboard", description: "Open the back office and see today's KPIs and charts." },
  "pos.sell": { area: "Sales", label: "Sell at the POS", description: "Take orders and payments at the counter." },
  "pos.discount": { area: "Sales", label: "Give discounts", description: "Apply discounts up to the employee's own limit." },
  "orders.view_own": { area: "Orders", label: "See own orders", description: "See orders this user placed or took payment for." },
  "orders.view_all": { area: "Orders", label: "See all orders", description: "Open the Orders page with every order of the branch." },
  "orders.modify": { area: "Orders", label: "Change open orders", description: "Add, change or remove items on unpaid orders." },
  "orders.cancel": { area: "Orders", label: "Cancel orders", description: "Cancel unpaid orders (with a reason)." },
  "orders.refund": {
    area: "Orders",
    label: "Refund orders",
    description: "Refund paid orders.",
  },
  "kitchen.view": { area: "Service", label: "Use the kitchen display", description: "See incoming orders on the kitchen screen and mark them ready." },
  "tables.manage": { area: "Service", label: "Manage tables", description: "Set up dining areas, tables and seats." },
  "customers.manage": { area: "Service", label: "Manage customers", description: "See, edit and remove customers and their order history." },
  "categories.manage": { area: "Catalog & stock", label: "Manage categories", description: "Create, edit, reorder and remove menu categories." },
  "products.manage": { area: "Catalog & stock", label: "Manage products", description: "Create and edit products, sizes, prices and add-ons." },
  "campaigns.manage": { area: "Catalog & stock", label: "Manage campaigns", description: "Create and stop time-limited discount campaigns." },
  "stock.manage": { area: "Catalog & stock", label: "Manage stock", description: "Receive, count and correct stock of counted items." },
  "expenses.manage": { area: "Money", label: "Manage expenses", description: "Record and edit expenses and expense categories." },
  "purchases.manage": { area: "Money", label: "Manage purchases", description: "Record and delete ingredient purchases (onion, oil, sauce, chicken …)." },
  "expenses.delete": { area: "Money", label: "Delete expenses", description: "Permanently remove recorded expenses." },
  "register.manage": { area: "Money", label: "Run the tills", description: "Close and correct days, deposits, withdrawals, and add or rename tills." },
  "employees.manage": { area: "People", label: "Manage employees", description: "Employee records, logins and performance." },
  "roles.manage": {
    area: "People",
    label: "Manage roles",
    description: "Edit roles and permissions, assign any role and raise discount limits. Owner-level access.",
  },
  "reports.sales": { area: "Reports", label: "Sales reports", description: "Sales, product, category, payment and employee reports." },
  "reports.financial": {
    area: "Reports",
    label: "Financial reports",
    description: "Costs, profit, margins, stock value, salaries and cash differences.",
  },
  "printers.manage": { area: "System", label: "Manage printers", description: "Add and configure receipt and kitchen printers." },
  "settings.manage": { area: "System", label: "Shop settings", description: "Shop details, tax, receipts, security and backups." },
};

export const PERMISSION_AREAS: PermissionArea[] = ["Sales", "Orders", "Service", "Catalog & stock", "Money", "People", "Reports", "System"];

/** Catalog keys grouped by area, in catalog order. */
export function permissionsByArea(): { area: PermissionArea; keys: PermissionKey[] }[] {
  return PERMISSION_AREAS.map((area) => ({ area, keys: PERMISSIONS.filter((k) => PERMISSION_INFO[k].area === area) }));
}

const normalise = (s: string) => s.toUpperCase().replace(/[\s_-]+/g, "");
export const isReservedRoleName = (name: string) => RESERVED_ROLE_NAMES.some((r) => normalise(r) === normalise(name));

export const roleName = z
  .string()
  .transform((s) => s.trim().replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(2, "Name must be at least 2 characters")
      .max(40, "Name must be at most 40 characters")
      .regex(/^[A-Za-z0-9][A-Za-z0-9 _-]*$/, "Use letters, numbers, spaces, - and _ only"),
  );

const permissionKeys = z
  .array(z.enum(PERMISSIONS))
  .max(PERMISSIONS.length * 2)
  .transform((ks) => [...new Set(ks)].sort() as PermissionKey[]);

const description = z
  .string()
  .transform((s) => s.trim())
  .pipe(z.string().max(160, "Description must be at most 160 characters"))
  .transform((s) => (s === "" ? null : s))
  .nullable()
  .optional();

export const createRoleInput = z.object({ name: roleName, description, permissionKeys });
export const updateRoleInput = z.object({ name: roleName.optional(), description, permissionKeys });
export type CreateRoleInput = z.input<typeof createRoleInput>;
export type UpdateRoleInput = z.input<typeof updateRoleInput>;

/**
 * Non-blocking warnings for a permission change, shown in the UI before saving
 * (e.g. a CASHIER role that can no longer sell).
 */
export function roleChangeWarnings(role: string, before: readonly string[], after: readonly string[]): string[] {
  const removed = (k: PermissionKey) => before.includes(k) && !after.includes(k);
  const out: string[] = [];
  if (role === "CASHIER" && removed("pos.sell")) out.push("Cashiers will no longer be able to sell at the POS.");
  if (removed("dashboard.view") && !after.includes("pos.sell") && !after.includes("kitchen.view")) {
    out.push("Users with this role will not be able to open the back office or the POS.");
  }
  if (role === "KITCHEN" && removed("kitchen.view")) out.push("Kitchen staff will no longer be able to open the kitchen display.");
  if (removed("roles.manage")) out.push("Users with this role will lose access to roles and permissions.");
  return out;
}
