import { z } from "zod";
import { prisma } from "@/lib/db";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { PermissionKey } from "@/lib/rbac/permissions";
import { canonicalIp, ipBucket, proxyTrustFromEnv } from "./client-ip";
import { hashPassword, normalizeUsername, verifyPassword } from "./password";

export type AuthUser = {
  id: number;
  username: string;
  name: string;
  role: string;
  branchId: number;
  permissions: PermissionKey[];
  /** Temporary password: every permission check refuses until it is changed. */
  mustChangePassword?: boolean;
};

export type AuthResult =
  | { ok: true; user: AuthUser; sessionVersion: number }
  | { ok: false; error: "INVALID_CREDENTIALS" | "LOCKED" };

/** Failed attempts per username (within the window, since its last success) that lock it. */
export const MAX_FAILURES = 5;
/**
 * Failed attempts from one IP bucket (IPv4 address / IPv6 /64, any usernames)
 * within the window after which further WRONG passwords from it are answered
 * LOCKED (ruling P9-R5). Enforced only behind a trusted proxy (TRUST_PROXY),
 * never for UNKNOWN_IP, never against a correct password, never locks accounts.
 */
export const MAX_IP_FAILURES = 20;
export const WINDOW_MS = 15 * 60_000;

const inputSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(256),
  ip: z.string().max(45),
});

// Lazily-built real cost-12 hash, compared when the user is unknown so
// response time does not reveal whether a username exists.
let dummyHash: Promise<string> | undefined;
export const getDummyHash = () => (dummyHash ??= hashPassword("dummy-password-for-timing"));

const INVALID = { ok: false, error: "INVALID_CREDENTIALS" } as const;
const LOCKED = { ok: false, error: "LOCKED" } as const;

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Failures for `username` within the window, since its last success. Applies
 * to every username (known, unknown, inactive) so LOCKED does not reveal
 * whether an account exists. Rejections made while locked are NOT recorded,
 * so they never count toward the next window.
 */
export async function countUsernameFailures(db: Db, username: string, now: Date): Promise<number> {
  const lastSuccess = await db.loginAttempt.findFirst({
    where: { username, success: true, createdAt: { lte: now } },
    orderBy: { createdAt: "desc" },
  });
  const windowStart = new Date(now.getTime() - WINDOW_MS);
  const since = lastSuccess && lastSuccess.createdAt > windowStart ? lastSuccess.createdAt : windowStart;
  return db.loginAttempt.count({
    where: { username, success: false, createdAt: { gt: since, lte: now } },
  });
}

/**
 * Failures from the bucket of `ip` within the window (a success does not reset
 * it: an attacker could sign in to their own account). 0 for UNKNOWN_IP.
 */
export async function countIpFailures(db: Db, ip: string, now: Date): Promise<number> {
  const bucket = ipBucket(ip);
  if (!bucket) return 0;
  return db.loginAttempt.count({
    where: { ip: bucket, success: false, createdAt: { gt: new Date(now.getTime() - WINDOW_MS), lte: now } },
  });
}

/** Per-username lock: `lockedUntil` in the future or MAX_FAILURES recent failures. */
export async function isUsernameLocked(db: Db, username: string, now: Date, lockedUntil?: Date | null): Promise<boolean> {
  if (lockedUntil && lockedUntil > now) return true;
  return (await countUsernameFailures(db, username, now)) >= MAX_FAILURES;
}

/** Per-IP block; only when `enforce` (trusted proxy) and the address is known. */
export async function isIpBlocked(db: Db, ip: string, now: Date, enforce: boolean): Promise<boolean> {
  if (!enforce) return false;
  return (await countIpFailures(db, ip, now)) >= MAX_IP_FAILURES;
}

/**
 * Records a failed attempt and updates the account's counter / lock (only the
 * per-username rule locks an account; the per-IP rule never does).
 */
export async function recordLoginFailure(
  db: Db,
  input: { username: string; ip: string; userId?: number | null },
  now: Date,
): Promise<void> {
  await db.loginAttempt.create({ data: { username: input.username, ip: input.ip, success: false, createdAt: now } });
  if (input.userId == null) return;
  const failures = await countUsernameFailures(db, input.username, now);
  await db.user.update({ where: { id: input.userId }, data: { failedLoginCount: failures } });
  if (failures >= MAX_FAILURES) {
    // Atomic conditional set; a failure never clears an existing lock.
    await db.user.updateMany({
      where: { id: input.userId, OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] },
      data: { lockedUntil: new Date(now.getTime() + WINDOW_MS) },
    });
  }
}

/**
 * Credentials check with throttling:
 * - per-username lock (always): LOCKED, also for a correct password;
 * - per-IP block (only with `enforceIpBlock`, default TRUST_PROXY=true): a
 *   WRONG password from a blocked bucket is answered LOCKED (and still
 *   recorded, so the per-username lock keeps capping guesses); a correct
 *   password still signs in, so a shared NAT address cannot lock the owner out.
 * Exactly one bcrypt compare on every path.
 */
export async function authorizeCredentials(
  input: { username: string; password: string; ip: string },
  now: Date = new Date(),
  db: PrismaClient = prisma,
  opts: { enforceIpBlock?: boolean } = {},
): Promise<AuthResult> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const username = normalizeUsername(parsed.data.username);
  const { password } = parsed.data;
  const ip = canonicalIp(parsed.data.ip);
  const enforceIp = opts.enforceIpBlock ?? proxyTrustFromEnv().trustProxy;

  const user = await db.user.findUnique({
    where: { username },
    include: { role: { include: { permissions: { include: { permission: true } } } } },
  });
  const eligible = !!user && user.isActive && !user.deletedAt;

  const [locked, ipBlocked] = await Promise.all([
    isUsernameLocked(db, username, now, user?.lockedUntil),
    isIpBlocked(db, ip, now, enforceIp),
  ]);

  // Exactly one bcrypt compare on every path (timing-equalised).
  const valid = await verifyPassword(password, eligible ? user.passwordHash : await getDummyHash());

  if (locked) return LOCKED;

  if (eligible && valid) {
    // Re-check after the slow compare: concurrent guesses may have locked it.
    if (await isUsernameLocked(db, username, now)) return LOCKED;
    await db.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.loginAttempt.create({ data: { username, ip, success: true, createdAt: now } });
      await tx.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
      });
    });
    return {
      ok: true,
      sessionVersion: user.sessionVersion,
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role.name,
        branchId: user.branchId,
        permissions: user.role.permissions.map((rp) => rp.permission.key as PermissionKey),
        mustChangePassword: user.mustChangePassword,
      },
    };
  }

  await recordLoginFailure(db, { username, ip, userId: user?.id ?? null }, now);
  return ipBlocked ? LOCKED : INVALID;
}
