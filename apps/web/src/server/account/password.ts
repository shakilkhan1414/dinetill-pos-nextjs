import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { canonicalIp, proxyTrustFromEnv } from "@/lib/auth/client-ip";
import { isIpBlocked, isUsernameLocked, recordLoginFailure } from "@/lib/auth/login";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { canChangeOwnPassword, ForbiddenError, UnauthorizedError } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { passwordMinLength } from "@/server/employees/employees";
import { validatePassword } from "@/server/employees/passwords";
import { SAME_PASSWORD, TOO_MANY_ATTEMPTS, WRONG_CURRENT_PASSWORD } from "./schemas";

/**
 * The signed-in user replaces their own password. Needs no permission (an
 * account with `mustChangePassword` must be able to call it), only a live
 * session user — the caller passes the `getSessionUser()` result.
 *
 * - Throttled like login: refused while the username is locked; a wrong
 *   current password is recorded as a failed login attempt (counts toward the
 *   username lock and the IP bucket) and answered with a generic message (the
 *   lockout message when the IP is blocked behind a trusted proxy).
 * - The new password follows `validatePassword` (settings minimum, ≤ 72 bytes)
 *   and must differ from the current one.
 * - Clears `mustChangePassword` and bumps `sessionVersion`, which ends every
 *   session of the account including the current one (the caller signs out).
 */
export async function changeOwnPassword(
  db: PrismaClient,
  user: AuthUser,
  input: { current: string; next: string },
  opts: { ip: string; now?: Date; enforceIpBlock?: boolean },
): Promise<void> {
  if (!canChangeOwnPassword(user.role)) throw new ForbiddenError("Ask the admin to reset your password.");
  const now = opts.now ?? new Date();
  const row = await db.user.findUnique({
    where: { id: user.id },
    select: { id: true, username: true, branchId: true, passwordHash: true, isActive: true, deletedAt: true, lockedUntil: true, sessionVersion: true },
  });
  if (!row || !row.isActive || row.deletedAt) throw new UnauthorizedError();
  if (typeof input.current !== "string" || typeof input.next !== "string") throw new DomainError(WRONG_CURRENT_PASSWORD, "current");

  const ip = canonicalIp(opts.ip);
  if (await isUsernameLocked(db, row.username, now, row.lockedUntil)) throw new DomainError(TOO_MANY_ATTEMPTS);
  const ipBlocked = await isIpBlocked(db, ip, now, opts.enforceIpBlock ?? proxyTrustFromEnv().trustProxy);
  if (input.current.length > 256 || !(await verifyPassword(input.current, row.passwordHash))) {
    await recordLoginFailure(db, { username: row.username, ip, userId: row.id }, now);
    throw ipBlocked ? new DomainError(TOO_MANY_ATTEMPTS) : new DomainError(WRONG_CURRENT_PASSWORD, "current");
  }

  const pwError = validatePassword(input.next, await passwordMinLength(db, row.branchId));
  if (pwError) throw new DomainError(pwError, "next");
  if (input.next === input.current) throw new DomainError(SAME_PASSWORD, "next");

  const passwordHash = await hashPassword(input.next);
  await db.$transaction(async (tx: Prisma.TransactionClient) => {
    // Conditional on the version read above: a concurrent change/revocation wins.
    const done = await tx.user.updateMany({
      where: { id: row.id, sessionVersion: row.sessionVersion, isActive: true, deletedAt: null },
      data: { passwordHash, mustChangePassword: false, sessionVersion: { increment: 1 }, failedLoginCount: 0, lockedUntil: null },
    });
    if (done.count !== 1) throw new UnauthorizedError();
  });
}
