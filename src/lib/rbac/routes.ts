import type { PermissionKey } from "./permissions";

/**
 * Route prefix → permission required to open it. Used by the proxy (JWT-only,
 * cosmetic fast path); pages/actions still call `requirePermission`.
 *
 * The proxy reads the JWT snapshot, which can be stale after a role change
 * (cosmetic only). `requirePermission` re-checks the DB and is authoritative.
 */
export const ROUTE_PERMISSIONS: Array<{ prefix: string; permission: PermissionKey }> = [
  { prefix: "/admin", permission: "dashboard.view" },
  { prefix: "/pos", permission: "pos.sell" },
  { prefix: "/kitchen", permission: "kitchen.view" },
  { prefix: "/admin/settings", permission: "settings.manage" },
  { prefix: "/admin/printers", permission: "printers.manage" },
  { prefix: "/admin/employees", permission: "employees.manage" },
  { prefix: "/admin/reports/financial", permission: "reports.financial" },
  { prefix: "/admin/roles", permission: "roles.manage" },
];

const matches = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(prefix + "/");

/** Permission required for `pathname` (longest matching prefix wins), or null if public. */
export function requiredPermissionFor(pathname: string): PermissionKey | null {
  let best: { prefix: string; permission: PermissionKey } | null = null;
  for (const r of ROUTE_PERMISSIONS) {
    if (matches(pathname, r.prefix) && (!best || r.prefix.length > best.prefix.length)) best = r;
  }
  return best?.permission ?? null;
}

/** Page where an account with a temporary password must set its own (open to any signed-in user). */
export const CHANGE_PASSWORD_PATH = "/change-password";

type RouteUser = { permissions: readonly PermissionKey[]; mustChangePassword?: boolean };

/**
 * Where to send a user after login: accounts that must change their password
 * → /change-password, dashboard viewers → /admin, kitchen-only staff → /kitchen,
 * everyone else → /pos.
 */
export function postLoginRedirect(user: RouteUser): "/admin" | "/pos" | "/kitchen" | typeof CHANGE_PASSWORD_PATH {
  if (user.mustChangePassword) return CHANGE_PASSWORD_PATH;
  if (user.permissions.includes("dashboard.view")) return "/admin";
  return user.permissions.includes("kitchen.view") && !user.permissions.includes("pos.sell") ? "/kitchen" : "/pos";
}

/**
 * Proxy decision from the JWT snapshot (cosmetic fast path; pages and actions
 * re-check the DB): redirect target for a guarded path, or null to continue.
 */
export function proxyRedirectFor(pathname: string, search: string, user: RouteUser | undefined): string | null {
  const permission = requiredPermissionFor(pathname);
  if (!permission) return null;
  if (!user) return `/login?${new URLSearchParams({ next: pathname + search })}`;
  if (user.mustChangePassword) return CHANGE_PASSWORD_PATH;
  if (!user.permissions.includes(permission)) return "/forbidden";
  return null;
}
