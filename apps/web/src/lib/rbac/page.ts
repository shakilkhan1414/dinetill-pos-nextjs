import { cache } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import type { AuthUser } from "@/lib/auth/login";
import { getSessionUser, hasPermission } from "./guard";
import type { PermissionKey } from "./permissions";
import { CHANGE_PASSWORD_PATH } from "./routes";

/**
 * Current user for Server Components, memoised per request so a layout and its
 * page share one DB lookup. `connection()` marks the read as request-time first
 * (Auth.js touches crypto.getRandomValues, which Cache Components rejects
 * during prerendering).
 */
export const currentUser = cache(async (): Promise<AuthUser | null> => {
  await connection();
  return getSessionUser();
});

/**
 * Server-side page guard (the proxy is only a JWT fast path). Signed out or
 * revoked session → /login?next=…, temporary password → /change-password,
 * missing permission → /forbidden, otherwise the fresh user.
 */
export async function requirePageUser(permission: PermissionKey, nextPath: string): Promise<AuthUser> {
  const user = await currentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  if (user.mustChangePassword) redirect(CHANGE_PASSWORD_PATH);
  if (!hasPermission(user, permission)) redirect("/forbidden");
  return user;
}
