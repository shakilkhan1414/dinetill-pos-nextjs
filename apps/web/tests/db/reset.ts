import { createConnection } from "mariadb";
import { prisma } from "@/lib/db";
import { runSeed } from "../../prisma/seed-data";
import { cleanTestDatabase } from "./clean-test-db";

/**
 * Truncate the test DB (guarded: refuses anything but momobucks_test) and
 * re-seed it, so a test file can start from, or restore, the known seeded state.
 */
export async function resetTestDb(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const parsed = new URL(url);
  const conn = await createConnection({
    host: parsed.hostname,
    port: Number(parsed.port || 3306),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password) || undefined,
    database: decodeURIComponent(parsed.pathname.replace(/^\//, "")),
  });
  try {
    await cleanTestDatabase(conn);
  } finally {
    await conn.end();
  }
  await runSeed(prisma);
}
