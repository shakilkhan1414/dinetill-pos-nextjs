import { auth } from "@/lib/auth/config";
import type { AuthUser } from "@/lib/auth/login";
import { sessionUserFrom } from "@/lib/auth/token";
import type { PermissionKey } from "./permissions";
import { assertAnyPermission, assertPermission } from "./check";

export {
  ForbiddenError,
  PasswordChangeRequiredError,
  UnauthorizedError,
  assertAnyPermission,
  assertPermission,
  hasPermission,
  loadAuthUser,
} from "./check";

/**
 * Current user, re-read from the DB on every call (authoritative: inactive or
 * deleted users, role changes and revoked sessions — `sessionVersion` differs
 * from the token's `sv` — take effect on the very next request, regardless of
 * the JWT snapshot). Includes `mustChangePassword`; permission checks refuse
 * such users, callers that bypass them (change-password) must handle it.
 */
export async function getSessionUser(): Promise<AuthUser | null> {
  return sessionUserFrom(await auth());
}

/** Throws UnauthorizedError (401) / ForbiddenError (403); returns the user otherwise. */
export async function requirePermission(p: PermissionKey): Promise<AuthUser> {
  return assertPermission(await getSessionUser(), p);
}

/** Like requirePermission, but any one of `ps` is enough. */
export async function requireAnyPermission(ps: readonly PermissionKey[]): Promise<AuthUser> {
  return assertAnyPermission(await getSessionUser(), ps);
}
