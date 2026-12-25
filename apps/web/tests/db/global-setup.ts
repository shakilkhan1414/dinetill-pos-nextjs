import { execSync } from "node:child_process";
import path from "node:path";
import { createConnection } from "mariadb";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../../src/generated/prisma/client";
import { runSeed } from "../../prisma/seed-data";
import { cleanTestDatabase, isTestDatabaseName, TEST_DATABASE_NAME } from "./clean-test-db";

/**
 * DB test setup (ruling R7): apply pending migrations to the test DB
 * (non-destructive `migrate deploy`), then truncate every application table.
 */
export default async function setup() {
  const url = process.env.DATABASE_URL_TEST;
  if (!url) throw new Error("DATABASE_URL_TEST is not set (see apps/web/.env.example)");
  const parsed = new URL(url);
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!isTestDatabaseName(dbName)) {
    throw new Error(`DATABASE_URL_TEST must point at "${TEST_DATABASE_NAME}" or "${TEST_DATABASE_NAME}_<suffix>", got "${dbName}"`);
  }

  execSync("npx prisma migrate deploy", {
    cwd: path.resolve(import.meta.dirname, "../.."),
    env: { ...process.env, DATABASE_URL: url },
    stdio: "inherit",
  });

  const conn = await createConnection({
    host: parsed.hostname,
    port: Number(parsed.port || 3306),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password) || undefined,
    database: dbName,
  });
  try {
    await cleanTestDatabase(conn);
  } finally {
    await conn.end();
  }

  // Ruling R3: seed the freshly truncated test DB so auth/RBAC tests have users.
  const prisma = new PrismaClient({ adapter: new PrismaMariaDb(url) });
  try {
    await runSeed(prisma);
  } finally {
    await prisma.$disconnect();
  }
}
