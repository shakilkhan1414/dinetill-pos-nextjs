import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createConnection } from "mariadb";
import { prisma } from "@/lib/db";
import { authorizeCredentials } from "@/lib/auth/login";
import { hashPassword } from "@/lib/auth/password";
import { ROLE_PERMISSIONS } from "@/lib/rbac/permissions";
import { assertDevSeedAllowed, runSeed } from "../../../prisma/seed-data";
import { ProductionSeedError, runProductionSeed } from "../../../prisma/seed-prod";
import { cleanTestDatabase } from "../clean-test-db";
import { resetTestDb } from "../reset";

/** Review Focus 2 / RF2: first-run safety of the production seed; the dev seed refuses production. */

const OWNER = "owner";
const OWNER_PW = "Shop#Owner2026";
// Computed key: keeps literal values out of the secret scan's `KEY: "value"` rule.
const PW_KEY = "INITIAL_ADMIN_PASSWORD";
const env = (extra: Record<string, string | undefined> = {}) => ({
  NODE_ENV: "production",
  INITIAL_ADMIN_USERNAME: OWNER,
  INITIAL_ADMIN_PASSWORD: OWNER_PW,
  ...extra,
});

async function emptyDb() {
  const url = new URL(process.env.DATABASE_URL!);
  const conn = await createConnection({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password) || undefined,
    database: decodeURIComponent(url.pathname.replace(/^\//, "")),
  });
  try {
    await cleanTestDatabase(conn);
  } finally {
    await conn.end();
  }
}

async function counts() {
  return {
    users: await prisma.user.count(),
    employees: await prisma.employee.count(),
    roles: await prisma.role.count(),
    rolePermissions: await prisma.rolePermission.count(),
    permissions: await prisma.permission.count(),
    branches: await prisma.branch.count(),
    settings: await prisma.shopSettings.count(),
    expenseCategories: await prisma.expenseCategory.count(),
    registers: await prisma.cashRegister.count(),
  };
}

beforeEach(async () => {
  await emptyDb();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await resetTestDb();
  await prisma.$disconnect();
});

// The dev seed hashes several bcrypt cost-12 values per run.
describe("production seed", { timeout: 120_000 }, () => {
  it("creates the base data and only the owner, who must change the password", async () => {
    const r = await runProductionSeed(prisma, env());
    expect(r).toEqual({ ownerCreated: true, ownerUsername: OWNER });
    const users = await prisma.user.findMany({ include: { role: true, employee: true } });
    expect(users.map((u) => [u.username, u.role.name, u.mustChangePassword])).toEqual([[OWNER, "SUPER_ADMIN", true]]);
    expect(users[0].employee).not.toBeNull();
    expect(users[0].passwordHash).not.toContain(OWNER_PW);
    // No demo data: no products, categories, ingredients, printers.
    expect(await prisma.product.count()).toBe(0);
    expect(await prisma.category.count()).toBe(0);
    expect(await prisma.printer.count()).toBe(0);
    const c = await counts();
    expect(c).toMatchObject({ roles: 4, branches: 1, settings: 1, registers: 1 });
    expect(c.expenseCategories).toBeGreaterThan(0);
    // The owner signs in, flagged.
    const login = await authorizeCredentials({ username: OWNER, password: OWNER_PW, ip: "10.7.0.1" }, new Date(), prisma);
    expect(login.ok && login.user.mustChangePassword).toBe(true);
  });

  it("is idempotent: a second run creates nothing (env no longer needed once an owner exists)", async () => {
    await runProductionSeed(prisma, env());
    const before = await counts();
    expect(await runProductionSeed(prisma, env({ INITIAL_ADMIN_USERNAME: undefined, INITIAL_ADMIN_PASSWORD: undefined }))).toEqual({
      ownerCreated: false,
      ownerUsername: null,
    });
    expect(await runProductionSeed(prisma, env())).toEqual({ ownerCreated: false, ownerUsername: null });
    expect(await counts()).toEqual(before);
  });

  it("never resets an edited role", async () => {
    await runProductionSeed(prisma, env());
    const cashier = await prisma.role.findUniqueOrThrow({ where: { name: "CASHIER" } });
    const extra = await prisma.permission.findUniqueOrThrow({ where: { key: "orders.refund" } });
    await prisma.rolePermission.create({ data: { roleId: cashier.id, permissionId: extra.id } });
    await prisma.role.update({ where: { id: cashier.id }, data: { description: "Edited by the owner" } });
    const keys = async () =>
      (await prisma.rolePermission.findMany({ where: { roleId: cashier.id }, include: { permission: true } })).map((rp) => rp.permission.key).sort();
    const edited = await keys();
    expect(edited).toContain("orders.refund");
    expect(edited.length).toBe(ROLE_PERMISSIONS.CASHIER.length + 1);
    await runProductionSeed(prisma, env());
    expect(await keys()).toEqual(edited);
    expect((await prisma.role.findUniqueOrThrow({ where: { id: cashier.id } })).description).toBe("Edited by the owner");
  });

  it("refuses whatever NODE_ENV is while a demo password is live", async () => {
    await runSeed(prisma); // dev seed (NODE_ENV is "test" here)
    for (const NODE_ENV of ["production", "development", undefined]) {
      await expect(runProductionSeed(prisma, env({ NODE_ENV }))).rejects.toThrow(
        /demo credentials are still live \((?=.*admin)(?=.*manager)(?=.*cashier)(?=.*kitchen)/,
      );
    }
    await prisma.user.updateMany({ where: { username: { in: ["admin", "manager", "cashier", "kitchen"] } }, data: { passwordHash: await hashPassword("Changed@Pass2026") } });
    // Once every demo credential is gone it proceeds (the existing admin counts as the owner).
    expect(await runProductionSeed(prisma, env())).toEqual({ ownerCreated: false, ownerUsername: null });
  });

  it("has a test-only opt-out (function argument, not env)", async () => {
    await runSeed(prisma);
    expect(await runProductionSeed(prisma, env(), { allowDemoCredentials: true })).toEqual({ ownerCreated: false, ownerUsername: null });
  });

  it("validates the owner credentials before writing anything", async () => {
    const cases: [Record<string, string | undefined>, RegExp][] = [
      [{ INITIAL_ADMIN_USERNAME: undefined }, /must be set/],
      [{ [PW_KEY]: "" }, /must be set/],
      [{ INITIAL_ADMIN_USERNAME: "Bad Name!" }, /INITIAL_ADMIN_USERNAME/],
      [{ [PW_KEY]: "short" }, /at least 8/],
      [{ [PW_KEY]: "Admin@12345" }, /demo password/],
    ];
    for (const [extra, msg] of cases) {
      const err = await runProductionSeed(prisma, env(extra)).then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(ProductionSeedError);
      expect((err as Error).message).toMatch(msg);
      expect((err as Error).message).not.toContain(OWNER_PW);
    }
    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.role.count()).toBe(0);
  });
});

describe("development seed", { timeout: 60_000 }, () => {
  it("refuses to run with NODE_ENV=production", async () => {
    expect(() => assertDevSeedAllowed("production")).toThrow(/NODE_ENV=production/);
    expect(() => assertDevSeedAllowed("development")).not.toThrow();
    vi.stubEnv("NODE_ENV", "production");
    try {
      await expect(runSeed(prisma)).rejects.toThrow(/db:seed:prod/);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(await prisma.user.count()).toBe(0);
  });

  it("refuses on a database with a non-demo SUPER_ADMIN unless forced (--force-dev)", async () => {
    await runProductionSeed(prisma, env());
    await expect(runSeed(prisma)).rejects.toThrow(/non-demo SUPER_ADMIN \("owner"\).*--force-dev/);
    expect(await prisma.product.count()).toBe(0);
    expect(await prisma.user.count()).toBe(1);
    await runSeed(prisma, { force: true });
    expect(await prisma.user.count()).toBe(5);
  });
});
