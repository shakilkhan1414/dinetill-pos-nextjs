import { describe, expect, it, vi } from "vitest";
import { cleanTestDatabase, TEST_DATABASE_NAME } from "../db/clean-test-db";

function fakeConn(dbName: string | null, tables: string[] = []) {
  const query = vi.fn(async (sql: string): Promise<unknown> => {
    if (/SELECT DATABASE\(\)/i.test(sql)) return [{ db: dbName }];
    if (/information_schema\.tables/i.test(sql)) return tables.map((t) => ({ name: t }));
    return { affectedRows: 0 };
  });
  return { query };
}

describe("cleanTestDatabase guard", () => {
  it("targets momobucks_test", () => {
    expect(TEST_DATABASE_NAME).toBe("momobucks_test");
  });

  it.each(["momobucks", "momobucks_test2", "MOMOBUCKS_TEST", "momobucks_test_", "momobucks_test_A", "momobucks_test_a;drop", "cv-build", "", null])(
    "refuses to run when SELECT DATABASE() returns %j, and changes nothing",
    async (name) => {
      const conn = fakeConn(name, ["order", "user"]);
      await expect(cleanTestDatabase(conn)).rejects.toThrow(/refus/i);
      const sqls = conn.query.mock.calls.map((c) => c[0] as string);
      expect(sqls.some((s) => /TRUNCATE|FOREIGN_KEY_CHECKS/i.test(s))).toBe(false);
    },
  );

  it.each(["momobucks_test_a", "momobucks_test_p6t2"])("accepts the per-agent copy %s", async (name) => {
    const conn = fakeConn(name, ["order"]);
    await expect(cleanTestDatabase(conn)).resolves.toEqual(["order"]);
  });

  it("truncates every table except _prisma_migrations with FK checks disabled, then re-enables them", async () => {
    const conn = fakeConn("momobucks_test", ["order", "orderitem", "_prisma_migrations", "user"]);
    await cleanTestDatabase(conn);
    const sqls = conn.query.mock.calls.map((c) => c[0] as string);
    const truncates = sqls.filter((s) => /^TRUNCATE/i.test(s));
    expect(truncates).toEqual([
      "TRUNCATE TABLE `order`",
      "TRUNCATE TABLE `orderitem`",
      "TRUNCATE TABLE `user`",
    ]);
    const off = sqls.indexOf("SET FOREIGN_KEY_CHECKS = 0");
    const on = sqls.lastIndexOf("SET FOREIGN_KEY_CHECKS = 1");
    expect(off).toBeGreaterThan(-1);
    expect(off).toBeLessThan(sqls.indexOf(truncates[0]));
    expect(on).toBeGreaterThan(sqls.indexOf(truncates[2]));
  });

  it("re-enables FK checks even if a TRUNCATE fails", async () => {
    const conn = fakeConn("momobucks_test", ["order"]);
    conn.query.mockImplementation(async (sql: string) => {
      if (/SELECT DATABASE\(\)/i.test(sql)) return [{ db: "momobucks_test" }];
      if (/information_schema/i.test(sql)) return [{ name: "order" }];
      if (/^TRUNCATE/i.test(sql)) throw new Error("boom");
      return {};
    });
    await expect(cleanTestDatabase(conn)).rejects.toThrow("boom");
    expect(conn.query.mock.calls.at(-1)?.[0]).toBe("SET FOREIGN_KEY_CHECKS = 1");
  });
});
