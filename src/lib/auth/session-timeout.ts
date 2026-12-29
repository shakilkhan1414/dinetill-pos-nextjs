import type { PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";

/** Default and bounds of ShopSettings.sessionTimeoutMinutes. */
export const DEFAULT_SESSION_MINUTES = 720;
export const MIN_SESSION_MINUTES = 15;
export const MAX_SESSION_MINUTES = 10080;
/** How long a branch's session length is cached per process. */
export const SESSION_SETTING_TTL_MS = 60_000;

const cache = new Map<number, { minutes: number; at: number }>();

const clamp = (n: number) =>
  Number.isInteger(n) ? Math.min(MAX_SESSION_MINUTES, Math.max(MIN_SESSION_MINUTES, n)) : DEFAULT_SESSION_MINUTES;

/**
 * The branch's session length in minutes (ShopSettings.sessionTimeoutMinutes),
 * cached per process for 60 s. Falls back to 720 when the row is missing or the
 * DB read fails (a settings hiccup must not sign everyone out).
 */
export async function sessionTimeoutMinutes(branchId: number, db: PrismaClient = prisma, now: number = Date.now()): Promise<number> {
  const hit = cache.get(branchId);
  if (hit && now - hit.at < SESSION_SETTING_TTL_MS) return hit.minutes;
  let minutes = DEFAULT_SESSION_MINUTES;
  try {
    const s = await db.shopSettings.findUnique({ where: { branchId }, select: { sessionTimeoutMinutes: true } });
    minutes = clamp(s?.sessionTimeoutMinutes ?? DEFAULT_SESSION_MINUTES);
  } catch (e) {
    console.error("[auth] could not read the session length; using the default", e);
    if (hit) return hit.minutes;
  }
  cache.set(branchId, { minutes, at: now });
  return minutes;
}

/** Drops the cached value (called after the settings panel saves, so this process applies it at once). */
export function clearSessionTimeoutCache(): void {
  cache.clear();
}
