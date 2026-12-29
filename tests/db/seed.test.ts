import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as bcrypt from "@node-rs/bcrypt";
import { prisma } from "@/lib/db";
import { ROLE_PERMISSIONS } from "@/lib/rbac/permissions";
import { runSeed } from "../../prisma/seed-data";
import { resetTestDb } from "./reset";

const SYSTEM_ROLES = ["CASHIER", "KITCHEN", "MANAGER", "SUPER_ADMIN"];
const SEEDED_USERNAMES = ["admin", "cashier", "kitchen", "manager"];

// Start from a known state regardless of which DB test file ran before.
beforeAll(async () => {
  await resetTestDb();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function counts() {
  const [products, variants, categories, users, modifierGroups, tables, printers, permissions] = await Promise.all([
    prisma.product.count(),
    prisma.productVariant.count(),
    prisma.category.count(),
    prisma.user.count(),
    prisma.modifierGroup.count(),
    prisma.diningTable.count(),
    prisma.printer.count(),
    prisma.rolePermission.count(),
  ]);
  return { products, variants, categories, users, modifierGroups, tables, printers, permissions };
}

describe("runSeed", { timeout: 60_000 }, () => {
  it("is idempotent and seeds the RBAC + sample data", async () => {
    await runSeed(prisma);
    const first = await counts();
    const ordersBefore = await prisma.order.count();
    await runSeed(prisma);
    await runSeed(prisma);
    expect(await counts()).toEqual(first);
    expect(first.modifierGroups).toBeGreaterThan(0);
    expect(first.tables).toBeGreaterThan(0);
    expect((await prisma.role.findMany({ where: { isSystem: true } })).map((r) => r.name).sort()).toEqual(SYSTEM_ROLES);
    expect((await prisma.user.findMany()).map((u) => u.username).sort()).toEqual(SEEDED_USERNAMES);
    expect(await prisma.order.count()).toBe(ordersBefore);
    expect(await prisma.branch.count({ where: { code: "MAIN" } })).toBe(1);
  });

  it("gives the cashier exactly the CASHIER permissions", async () => {
    const role = await prisma.role.findUniqueOrThrow({
      where: { name: "CASHIER" },
      include: { permissions: { include: { permission: true } } },
    });
    expect(role.permissions.map((p) => p.permission.key).sort()).toEqual(
      [...ROLE_PERMISSIONS.CASHIER].sort(),
    );
    const admin = await prisma.role.findUniqueOrThrow({
      where: { name: "SUPER_ADMIN" },
      include: { permissions: true },
    });
    expect(admin.permissions).toHaveLength(ROLE_PERMISSIONS.SUPER_ADMIN.length);
  });

  it("seeds the expected values", async () => {
    const variant = await prisma.productVariant.findFirstOrThrow({
      where: { name: "5 pcs", product: { slug: "crispy-chicken-wings" } },
      include: { product: true },
    });
    expect(variant.product.name).toBe("Crispy Chicken Wings");
    expect(variant.price.toString()).toBe("100");
    expect(await prisma.category.count({ where: { deletedAt: null } })).toBeGreaterThanOrEqual(6);

    const printer = await prisma.printer.findFirstOrThrow({ where: { isDefault: true } });
    expect(printer.paperWidthMm).toBe(80);
    expect(printer.charsPerLine).toBe(48);

    const settings = await prisma.shopSettings.findFirstOrThrow();
    expect(settings.receiptFooter).toBe("THANK YOU!\nPLEASE VISIT AGAIN");
  });

  it("never resets an edited role on re-run, but always gives SUPER_ADMIN every permission", async () => {
    const perm = async (key: string) => (await prisma.permission.findUniqueOrThrow({ where: { key } })).id;
    const cashier = await prisma.role.findUniqueOrThrow({ where: { name: "CASHIER" } });
    const superAdmin = await prisma.role.findUniqueOrThrow({ where: { name: "SUPER_ADMIN" } });
    // Edit CASHIER: drop pos.discount, add settings.manage. Strip a grant from SUPER_ADMIN.
    await prisma.rolePermission.delete({ where: { roleId_permissionId: { roleId: cashier.id, permissionId: await perm("pos.discount") } } });
    await prisma.rolePermission.create({ data: { roleId: cashier.id, permissionId: await perm("settings.manage") } });
    await prisma.rolePermission.delete({ where: { roleId_permissionId: { roleId: superAdmin.id, permissionId: await perm("roles.manage") } } });
    await prisma.role.update({ where: { id: cashier.id }, data: { description: "Edited" } });

    await runSeed(prisma);

    const keys = async (roleId: number) =>
      (await prisma.rolePermission.findMany({ where: { roleId }, include: { permission: true } })).map((rp) => rp.permission.key).sort();
    const expectedCashier = [...ROLE_PERMISSIONS.CASHIER.filter((k) => k !== "pos.discount"), "settings.manage"].sort();
    expect(await keys(cashier.id)).toEqual(expectedCashier);
    expect(await keys(superAdmin.id)).toEqual([...ROLE_PERMISSIONS.SUPER_ADMIN].sort());
    expect((await prisma.role.findUniqueOrThrow({ where: { id: cashier.id } })).description).toBe("Edited");

    await resetTestDb(); // back to the seeded state for the tests below
  });

  it("creates a missing system role with its default permissions", async () => {
    const cashierRole = await prisma.role.findUniqueOrThrow({ where: { name: "CASHIER" } });
    // Free the role so it can be removed (the seeded cashier user references it).
    const tmp = await prisma.role.create({ data: { name: "TMP_SEED_TEST" } });
    await prisma.user.updateMany({ where: { roleId: cashierRole.id }, data: { roleId: tmp.id } });
    await prisma.role.delete({ where: { id: cashierRole.id } });

    await runSeed(prisma);

    const recreated = await prisma.role.findUniqueOrThrow({
      where: { name: "CASHIER" },
      include: { permissions: { include: { permission: true } } },
    });
    expect(recreated.isSystem).toBe(true);
    expect(recreated.permissions.map((p) => p.permission.key).sort()).toEqual([...ROLE_PERMISSIONS.CASHIER].sort());
    await resetTestDb();
  });

  it("stores hashed credentials", async () => {
    const admin = await prisma.user.findUniqueOrThrow({ where: { username: "admin" } });
    expect(await bcrypt.compare("Admin@12345", admin.passwordHash)).toBe(true);
  });
});
