import { connection } from "next/server";
import { checkHealth } from "@/server/health";

/**
 * GET /api/health — public liveness/readiness probe for monitoring and the
 * deploy scripts (scripts/deploy/status.ps1, update.ps1).
 * 200 `{ ok: true, version, db: "up", time }` when a `SELECT 1` succeeds
 * within 3 s, otherwise 503 with `ok: false, db: "down"`. Never returns error
 * text, hosts or credentials, and never throws. No session needed (the proxy
 * skips /api); it reveals nothing but the app version.
 */
export async function GET(): Promise<Response> {
  // Always per request (never prerendered); outside the try like other routes.
  await connection();
  const health = await checkHealth(async () => {
    // Imported lazily: a missing/broken DATABASE_URL makes the import throw,
    // which must become "db down", not a 500.
    const { prisma } = await import("@/lib/db");
    return prisma.$queryRaw`SELECT 1`;
  });
  return Response.json(health, {
    status: health.ok ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
