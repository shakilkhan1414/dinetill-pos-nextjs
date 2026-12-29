import { Armchair, BarChart3, Boxes, ChefHat, ClipboardList, Contact, LayoutDashboard, ListPlus, type LucideIcon, Percent, Printer, ReceiptText, Settings, ShieldCheck, ShoppingBasket, ShoppingCart, Tags, Users, UtensilsCrossed, Wallet } from "lucide-react";
import type { PermissionKey } from "@/lib/rbac/permissions";

export type NavItem = { href: string; label: string; icon: LucideIcon; permission: PermissionKey };
export type NavGroup = { title: string; items: NavItem[] };

/** Back-office menu. Hiding an item is cosmetic only: every page enforces its permission on the server. */
export const NAV_GROUPS: NavGroup[] = [
  {
    title: "Service",
    items: [
      { href: "/admin", label: "Dashboard", icon: LayoutDashboard, permission: "dashboard.view" },
      { href: "/pos", label: "Till", icon: ShoppingCart, permission: "pos.sell" },
      { href: "/kitchen", label: "Kitchen", icon: ChefHat, permission: "kitchen.view" },
      { href: "/admin/orders", label: "Orders", icon: ReceiptText, permission: "orders.view_all" },
      { href: "/admin/tables", label: "Tables", icon: Armchair, permission: "tables.manage" },
      { href: "/admin/customers", label: "Customers", icon: Contact, permission: "customers.manage" },
    ],
  },
  {
    title: "Menu",
    items: [
      { href: "/admin/products", label: "Products", icon: UtensilsCrossed, permission: "products.manage" },
      { href: "/admin/categories", label: "Categories", icon: Tags, permission: "categories.manage" },
      { href: "/admin/addons", label: "Add-ons", icon: ListPlus, permission: "products.manage" },
      { href: "/admin/stock", label: "Stock", icon: Boxes, permission: "stock.manage" },
      { href: "/admin/campaigns", label: "Campaigns", icon: Percent, permission: "campaigns.manage" },
    ],
  },
  {
    title: "Money",
    items: [
      { href: "/admin/register", label: "Daily cash", icon: Wallet, permission: "register.manage" },
      { href: "/admin/expenses", label: "Expenses", icon: ClipboardList, permission: "expenses.manage" },
      { href: "/admin/purchases", label: "Purchases", icon: ShoppingBasket, permission: "purchases.manage" },
      { href: "/admin/reports", label: "Reports", icon: BarChart3, permission: "reports.sales" },
    ],
  },
  {
    title: "Setup",
    items: [
      { href: "/admin/employees", label: "Employees", icon: Users, permission: "employees.manage" },
      { href: "/admin/roles", label: "Roles", icon: ShieldCheck, permission: "roles.manage" },
      { href: "/admin/printers", label: "Printers", icon: Printer, permission: "printers.manage" },
      { href: "/admin/settings", label: "Settings", icon: Settings, permission: "settings.manage" },
    ],
  },
];

/** The menu a permission set may see; groups left empty are dropped. */
export function visibleNav(permissions: readonly PermissionKey[]): NavGroup[] {
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => permissions.includes(i.permission)) })).filter((g) => g.items.length > 0);
}

/** Phone tab bar: the four pages checked most often; everything else is behind "Menu". */
const QUICK = ["/admin", "/admin/orders", "/admin/products", "/admin/reports"];
export function quickNav(permissions: readonly PermissionKey[]): NavItem[] {
  return visibleNav(permissions).flatMap((g) => g.items).filter((i) => QUICK.includes(i.href));
}

/** `/admin` is active only on itself; other items also on their sub-paths. */
export function isActivePath(pathname: string, href: string): boolean {
  return href === "/admin" ? pathname === "/admin" : pathname === href || pathname.startsWith(`${href}/`);
}
