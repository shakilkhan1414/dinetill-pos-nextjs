import {
  ClipboardList,
  LayoutDashboard,
  type LucideIcon,
  Percent,
  Printer,
  ReceiptText,
  Settings,
  ShieldCheck,
  ShoppingBasket,
  ShoppingCart,
  Tags,
  TrendingUp,
  UtensilsCrossed,
  Users,
  Wallet,
} from "lucide-react";
import type { PermissionKey } from "@/lib/rbac/permissions";
import NavLink from "./NavLink";

export type NavItem = { href: string; label: string; icon: LucideIcon; permission: PermissionKey };

/**
 * Admin navigation. Later phases add the pages behind these links. Hiding an
 * item is cosmetic only — every page enforces its permission server-side.
 */
export const NAV_ITEMS: NavItem[] = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard, permission: "dashboard.view" },
  { href: "/pos", label: "POS", icon: ShoppingCart, permission: "pos.sell" },
  { href: "/admin/orders", label: "Orders", icon: ReceiptText, permission: "orders.view_all" },
  { href: "/admin/expenses", label: "Expenses", icon: ClipboardList, permission: "expenses.manage" },
  { href: "/admin/purchases", label: "Purchases", icon: ShoppingBasket, permission: "purchases.manage" },
  { href: "/admin/register", label: "Daily cash", icon: Wallet, permission: "register.manage" },
  { href: "/admin/products", label: "Products", icon: UtensilsCrossed, permission: "products.manage" },
  { href: "/admin/categories", label: "Categories", icon: Tags, permission: "categories.manage" },
  { href: "/admin/campaigns", label: "Campaigns", icon: Percent, permission: "campaigns.manage" },
  { href: "/admin/employees", label: "Employees", icon: Users, permission: "employees.manage" },
  { href: "/admin/reports", label: "Reports", icon: TrendingUp, permission: "reports.sales" },
  { href: "/admin/printers", label: "Printers", icon: Printer, permission: "printers.manage" },
  { href: "/admin/settings", label: "Settings", icon: Settings, permission: "settings.manage" },
  { href: "/admin/roles", label: "Roles", icon: ShieldCheck, permission: "roles.manage" },
];

/** Nav items the given permission set may see, in menu order. */
export function visibleNavItems(permissions: readonly PermissionKey[]): NavItem[] {
  return NAV_ITEMS.filter((item) => permissions.includes(item.permission));
}

/**
 * Server component: icons render here (functions can't cross into client
 * components); NavLink only adds active-state highlighting.
 */
export default function Sidebar({ permissions }: { permissions: readonly PermissionKey[] }) {
  return (
    <nav aria-label="Admin">
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 2 }}>
        {visibleNavItems(permissions).map(({ href, label, icon: Icon }) => (
          <li key={href}>
            <NavLink href={href} label={label} icon={<Icon size={19} strokeWidth={1.9} />} />
          </li>
        ))}
      </ul>
    </nav>
  );
}
