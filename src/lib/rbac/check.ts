import { prisma } from "@/lib/db";
import type { PrismaClient } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { FLOOR_ROLES, type PermissionKey } from "./permissions";

/**
 * Session-independent RBAC helpers (no Auth.js import, so they are unit
 * testable). `guard.ts` re-exports these alongside the `auth()`-based guards.
 */

export class UnauthorizedError extends Error {
  readonly status = 401;
  constructor(message = "Unauthorized") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends Error {
  readonly status = 403;
  constructor(message = "Forbidden") {
    super(message);
    this.name = "ForbiddenError";
  }
}

/**
 * 403 for an account that still has to replace its temporary password: every
 * permission check refuses until it is changed. Only the change-password and
 * sign-out actions work, and they do not go through assertPermission.
 */
export class PasswordChangeRequiredError extends ForbiddenError {
  constructor() {
    super("Change your password before continuing.");
    this.name = "PasswordChangeRequiredError";
  }
}

/** Cashiers and kitchen staff (shared devices) cannot change their own password: only an admin resets it (Employees → Reset password). */
export const canChangeOwnPassword = (role: string): boolean => !FLOOR_ROLES.includes(role);

/** True when `user`'s role holds `p` (pure role check; assertPermission also enforces mustChangePassword). */
export function hasPermission(user: AuthUser, p: PermissionKey): boolean {
  return user.permissions.includes(p);
}

/**
 * Throws 401 without a user, 403 while the account must change its password
 * or lacks the permission; otherwise returns the user.
 */
export function assertPermission(user: AuthUser | null, p: PermissionKey): AuthUser {
  if (!user) throw new UnauthorizedError();
  if (user.mustChangePassword) throw new PasswordChangeRequiredError();
  if (!hasPermission(user, p)) throw new ForbiddenError();
  return user;
}

/** Like assertPermission, but any one of `ps` is enough. */
export function assertAnyPermission(user: AuthUser | null, ps: readonly PermissionKey[]): AuthUser {
  if (!user) throw new UnauthorizedError();
  if (user.mustChangePassword) throw new PasswordChangeRequiredError();
  if (!ps.some((p) => hasPermission(user, p))) throw new ForbiddenError();
  return user;
}

/**
 * Fresh user + role permissions from the DB; null when missing, inactive or
 * soft-deleted. With `opts.sessionVersion` (the token's `sv`; callers pass 0
 * for tokens issued before it existed) it is also null once the account's
 * `sessionVersion` differs, i.e. the session was revoked by a password or role
 * change, deactivation or delete.
 */
export async function loadAuthUser(
  userId: number,
  db: PrismaClient = prisma,
  opts: { sessionVersion?: number } = {},
): Promise<AuthUser | null> {
  if (!Number.isInteger(userId)) return null;
  const user = await db.user.findUnique({
    where: { id: userId },
    include: { role: { include: { permissions: { include: { permission: true } } } } },
  });
  if (!user || !user.isActive || user.deletedAt) return null;
  if (opts.sessionVersion !== undefined && user.sessionVersion !== opts.sessionVersion) return null;
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role.name,
    branchId: user.branchId,
    permissions: user.role.permissions.map((rp) => rp.permission.key as PermissionKey),
    mustChangePassword: user.mustChangePassword,
  };
}
