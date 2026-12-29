import type { PrismaClient } from "@/generated/prisma/client";
import type { AuthUser } from "./login";
import { loadAuthUser } from "@/lib/rbac/check";
import { sessionTimeoutMinutes } from "./session-timeout";

/** How long a JWT's user/permissions snapshot is trusted before re-reading the DB. */
export const TOKEN_REFRESH_MS = 60_000;

/**
 * `sv` = the account's `sessionVersion` when the token was issued. It is never
 * updated afterwards, so a bump in the DB revokes the token for good.
 */
export type AuthTokenFields = { authUser?: AuthUser; refreshedAt?: number; signedInAt?: number; sv?: number };

/** A token's session version; tokens issued before `sv` existed count as 0. */
export function tokenSessionVersion(token: { sv?: unknown } | null | undefined): number {
  const sv = token?.sv;
  return typeof sv === "number" && Number.isInteger(sv) ? sv : 0;
}

/**
 * The user behind a decoded session (Auth.js `auth()` result), re-read from
 * the DB: null without a session, when the user is gone / inactive / deleted,
 * or when its `sessionVersion` differs from the token's `sv` (revoked). Core of
 * `getSessionUser`; kept Auth.js-free so it is testable.
 */
export async function sessionUserFrom(
  session: { authUser?: { id: number }; sv?: unknown } | null | undefined,
  db?: PrismaClient,
): Promise<AuthUser | null> {
  const id = session?.authUser?.id;
  if (id === undefined) return null;
  return loadAuthUser(id, db, { sessionVersion: tokenSessionVersion(session) });
}

/**
 * jwt-callback core:
 * - returns null (Auth.js drops the session) once the session is older than the
 *   branch's `sessionTimeoutMinutes`, counted from sign-in (`signedInAt`; only
 *   this setting is cached per process for 60 s);
 * - returns the token unchanged while fresh, re-loads the user from the DB when
 *   `refreshedAt` is older than 60 s, and returns null when the user is gone,
 *   inactive, deleted or its `sessionVersion` no longer matches `sv`.
 * The 60 s snapshot only feeds the proxy (cosmetic). Session validity is
 * re-checked against the DB on every guarded request by `getSessionUser`.
 * Tokens issued before `signedInAt` existed get it stamped on their next refresh.
 */
export async function refreshAuthToken<T extends AuthTokenFields>(
  token: T,
  now: number = Date.now(),
  db?: PrismaClient,
): Promise<T | null> {
  if (!token.authUser) return null;
  if (token.signedInAt !== undefined) {
    const minutes = await sessionTimeoutMinutes(token.authUser.branchId, db, now);
    if (now - token.signedInAt > minutes * 60_000) return null;
  }
  if (token.refreshedAt !== undefined && now - token.refreshedAt < TOKEN_REFRESH_MS) return token;
  const fresh = await loadAuthUser(token.authUser.id, db, { sessionVersion: tokenSessionVersion(token) });
  if (!fresh) return null;
  return { ...token, authUser: fresh, refreshedAt: now, signedInAt: token.signedInAt ?? now };
}
