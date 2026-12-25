/**
 * Empties every application table in the test database so DB tests start from
 * a known state. Never uses `prisma migrate reset` (ruling R7).
 *
 * Hard guard: refuses unless the connection's current database is exactly
 * `momobucks_test` or a per-agent copy `momobucks_test_<suffix>` (lowercase
 * letters/digits, 1-16 chars), so `momobucks` or any other database on the
 * server can never be touched. Parallel runs each point DATABASE_URL_TEST at
 * their own copy so they cannot truncate each other.
 */
export const TEST_DATABASE_NAME = "momobucks_test";

const TEST_DATABASE_PATTERN = /^momobucks_test(?:_[a-z0-9]{1,16})?$/;

export function isTestDatabaseName(name: string | null | undefined): boolean {
  return typeof name === "string" && TEST_DATABASE_PATTERN.test(name);
}

/** Minimal single-connection interface (mariadb Connection satisfies it). */
export interface QueryConn {
  query(sql: string, values?: unknown[]): Promise<unknown>;
}

export async function cleanTestDatabase(conn: QueryConn): Promise<string[]> {
  const rows = (await conn.query("SELECT DATABASE() AS db")) as { db: string | null }[];
  const current = rows[0]?.db ?? null;
  if (!isTestDatabaseName(current)) {
    throw new Error(
      `Refusing to clean database ${JSON.stringify(current)}: only "${TEST_DATABASE_NAME}" or "${TEST_DATABASE_NAME}_<suffix>" may be truncated`,
    );
  }

  const tables = (
    (await conn.query(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name",
    )) as { name: string }[]
  )
    .map((r) => r.name)
    .filter((name) => name.toLowerCase() !== "_prisma_migrations");

  // FOREIGN_KEY_CHECKS is per session — this must be one connection, not a pool.
  await conn.query("SET FOREIGN_KEY_CHECKS = 0");
  try {
    for (const name of tables) {
      await conn.query(`TRUNCATE TABLE \`${name.replace(/`/g, "``")}\``);
    }
  } finally {
    await conn.query("SET FOREIGN_KEY_CHECKS = 1");
  }
  return tables;
}
