import bcrypt from "bcryptjs";
import type { PrismaClient } from "../src/generated/prisma/client";
import { PERMISSIONS, ROLE_PERMISSIONS, type SystemRoleName } from "../src/lib/rbac/permissions";

const BCRYPT_COST = 12;

const ROLE_DESCRIPTIONS: Record<SystemRoleName, string> = {
  SUPER_ADMIN: "Full access",
  MANAGER: "Runs the shop day to day",
  CASHIER: "Takes orders at the counter",
};

// Dev-only demo credentials. The production seed (seed-prod.ts) refuses to run
// while any of these accounts still has its demo password.
export const DEMO_USERS = [
  { username: "admin", password: "Admin@12345", name: "Admin", role: "SUPER_ADMIN", maxDiscountPercent: 100, designation: "Owner" },
  { username: "manager", password: "Manager@12345", name: "Manager", role: "MANAGER", maxDiscountPercent: 10, designation: "Manager" },
  { username: "cashier", password: "Cashier@12345", name: "Cashier", role: "CASHIER", maxDiscountPercent: 5, designation: "Cashier" },
] as const;

// Catalog snapshot taken from the live database (categories and products with their prices).
const CATEGORIES = [
  { name: "Veg Momo", slug: "veg-momo", sortOrder: 0, isMomo: true },
  { name: "Chicken Momo", slug: "chicken-momo", sortOrder: 10, isMomo: true },
  { name: "Chicken Cheese Momo", slug: "chicken-cheese-momo", sortOrder: 20, isMomo: true },
  { name: "Naga Chicken Momo", slug: "naga-chicken-momo", sortOrder: 30, isMomo: true },
  { name: "Chicken Corn Cheese Momo", slug: "chicken-corn-cheese-momo", sortOrder: 40, isMomo: true },
  { name: "Drinks", slug: "drinks", sortOrder: 50, isMomo: false },
];

type VariantSeed = { name: string; pieces: number; price: string };
type ProductSeed = { name: string; slug: string; category: string; isPopular?: boolean; variants: VariantSeed[] };
const PRODUCTS: ProductSeed[] = [
  { name: "Veg Steam Momo", slug: "veg-steam-momo", category: "veg-momo", isPopular: true, variants: [{ name: "5 pcs", pieces: 5, price: "100" }] },
  { name: "Veg Fried Momo", slug: "veg-fried-momo", category: "veg-momo", variants: [{ name: "5 pcs", pieces: 5, price: "105" }] },
  { name: "Veg Crispy Momo", slug: "veg-crispy-momo", category: "veg-momo", variants: [{ name: "5 pcs", pieces: 5, price: "115" }] },
  { name: "Veg Classic Pan Fried Momo", slug: "veg-classic-pan-fried-momo", category: "veg-momo", variants: [{ name: "5 pcs", pieces: 5, price: "130" }] },
  { name: "Veg Shezwan Pan Fried Momo", slug: "veg-shezwan-pan-fried-momo", category: "veg-momo", variants: [{ name: "5 pcs", pieces: 5, price: "145" }] },
  { name: "Veg BBQ Pan Fried Momo", slug: "veg-bbq-pan-fried-momo", category: "veg-momo", variants: [{ name: "5 pcs", pieces: 5, price: "150" }] },
  { name: "Veg Molten Cheese Momo", slug: "veg-molten-cheese-momo", category: "veg-momo", variants: [{ name: "5 pcs", pieces: 5, price: "190" }] },
  { name: "Chicken Steam Momo", slug: "chicken-steam-momo", category: "chicken-momo", isPopular: true, variants: [{ name: "5 pcs", pieces: 5, price: "110" }] },
  { name: "Chicken Fried Momo", slug: "chicken-fried-momo", category: "chicken-momo", variants: [{ name: "5 pcs", pieces: 5, price: "135" }] },
  { name: "Chicken Crispy Momo", slug: "chicken-crispy-momo", category: "chicken-momo", variants: [{ name: "5 pcs", pieces: 5, price: "155" }] },
  { name: "Chicken Classic Pan Fried Momo", slug: "chicken-classic-pan-fried-momo", category: "chicken-momo", variants: [{ name: "5 pcs", pieces: 5, price: "170" }] },
  { name: "Chicken Shezwan Pan Fried Momo", slug: "chicken-shezwan-pan-fried-momo", category: "chicken-momo", variants: [{ name: "5 pcs", pieces: 5, price: "195" }] },
  { name: "Chicken BBQ Pan Fried Momo", slug: "chicken-bbq-pan-fried-momo", category: "chicken-momo", variants: [{ name: "5 pcs", pieces: 5, price: "200" }] },
  { name: "Chicken Molten Cheese Momo", slug: "chicken-molten-cheese-momo", category: "chicken-momo", variants: [{ name: "5 pcs", pieces: 5, price: "245" }] },
  { name: "Chicken Cheese Steam Momo", slug: "chicken-cheese-steam-momo", category: "chicken-cheese-momo", isPopular: true, variants: [{ name: "5 pcs", pieces: 5, price: "140" }] },
  { name: "Chicken Cheese Fried Momo", slug: "chicken-cheese-fried-momo", category: "chicken-cheese-momo", variants: [{ name: "5 pcs", pieces: 5, price: "175" }] },
  { name: "Chicken Cheese Crispy Momo", slug: "chicken-cheese-crispy-momo", category: "chicken-cheese-momo", variants: [{ name: "5 pcs", pieces: 5, price: "205" }] },
  { name: "Chicken Cheese Classic Pan Fried Momo", slug: "chicken-cheese-classic-pan-fried-momo", category: "chicken-cheese-momo", variants: [{ name: "5 pcs", pieces: 5, price: "220" }] },
  { name: "Chicken Cheese Shezwan Pan Fried Momo", slug: "chicken-cheese-shezwan-pan-fried-momo", category: "chicken-cheese-momo", variants: [{ name: "5 pcs", pieces: 5, price: "250" }] },
  { name: "Chicken Cheese BBQ Pan Fried Momo", slug: "chicken-cheese-bbq-pan-fried-momo", category: "chicken-cheese-momo", variants: [{ name: "5 pcs", pieces: 5, price: "255" }] },
  { name: "Chicken Cheese Molten Cheese Momo", slug: "chicken-cheese-molten-cheese-momo", category: "chicken-cheese-momo", variants: [{ name: "5 pcs", pieces: 5, price: "270" }] },
  { name: "Naga Chicken Steam Momo", slug: "naga-chicken-steam-momo", category: "naga-chicken-momo", isPopular: true, variants: [{ name: "5 pcs", pieces: 5, price: "120" }] },
  { name: "Naga Chicken Fried Momo", slug: "naga-chicken-fried-momo", category: "naga-chicken-momo", variants: [{ name: "5 pcs", pieces: 5, price: "160" }] },
  { name: "Naga Chicken Crispy Momo", slug: "naga-chicken-crispy-momo", category: "naga-chicken-momo", variants: [{ name: "5 pcs", pieces: 5, price: "180" }] },
  { name: "Naga Chicken Classic Pan Fried Momo", slug: "naga-chicken-classic-pan-fried-momo", category: "naga-chicken-momo", variants: [{ name: "5 pcs", pieces: 5, price: "210" }] },
  { name: "Naga Chicken Shezwan Pan Fried Momo", slug: "naga-chicken-shezwan-pan-fried-momo", category: "naga-chicken-momo", variants: [{ name: "5 pcs", pieces: 5, price: "225" }] },
  { name: "Naga Chicken BBQ Pan Fried Momo", slug: "naga-chicken-bbq-pan-fried-momo", category: "naga-chicken-momo", variants: [{ name: "5 pcs", pieces: 5, price: "230" }] },
  { name: "Naga Chicken Molten Cheese Momo", slug: "naga-chicken-molten-cheese-momo", category: "naga-chicken-momo", variants: [{ name: "5 pcs", pieces: 5, price: "260" }] },
  { name: "Chicken Corn Cheese Steam Momo", slug: "chicken-corn-cheese-steam-momo", category: "chicken-corn-cheese-momo", isPopular: true, variants: [{ name: "5 pcs", pieces: 5, price: "125" }] },
  { name: "Chicken Corn Cheese Fried Momo", slug: "chicken-corn-cheese-fried-momo", category: "chicken-corn-cheese-momo", variants: [{ name: "5 pcs", pieces: 5, price: "165" }] },
  { name: "Chicken Corn Cheese Crispy Momo", slug: "chicken-corn-cheese-crispy-momo", category: "chicken-corn-cheese-momo", variants: [{ name: "5 pcs", pieces: 5, price: "185" }] },
  { name: "Chicken Corn Cheese Classic Pan Fried Momo", slug: "chicken-corn-cheese-classic-pan-fried-momo", category: "chicken-corn-cheese-momo", variants: [{ name: "5 pcs", pieces: 5, price: "215" }] },
  { name: "Chicken Corn Cheese Shezwan Pan Fried Momo", slug: "chicken-corn-cheese-shezwan-pan-fried-momo", category: "chicken-corn-cheese-momo", variants: [{ name: "5 pcs", pieces: 5, price: "235" }] },
  { name: "Chicken Corn Cheese BBQ Pan Fried Momo", slug: "chicken-corn-cheese-bbq-pan-fried-momo", category: "chicken-corn-cheese-momo", variants: [{ name: "5 pcs", pieces: 5, price: "240" }] },
  { name: "Chicken Corn Cheese Molten Cheese Momo", slug: "chicken-corn-cheese-molten-cheese-momo", category: "chicken-corn-cheese-momo", variants: [{ name: "5 pcs", pieces: 5, price: "265" }] },
  { name: "Water", slug: "water", category: "drinks", variants: [{ name: "500ml", pieces: 0, price: "20" }] },
  { name: "Soft Drink", slug: "soft-drink", category: "drinks", variants: [{ name: "250ml", pieces: 0, price: "25" }] },
];

const EXPENSE_CATEGORIES = [
  "Shop rent", "Electricity", "Gas", "Water", "Salary", "Transportation", "Maintenance", "Packaging (non-stock)", "Other",
];

/** Throws when NODE_ENV is production: the dev seed creates demo users with known passwords. */
export function assertDevSeedAllowed(nodeEnv: string | undefined = process.env.NODE_ENV): void {
  if (nodeEnv === "production") {
    throw new Error(
      "Refusing to run the development seed with NODE_ENV=production (it creates demo users with known passwords). Use `npm run db:seed:prod`.",
    );
  }
}

/**
 * Idempotent base data shared by the dev and production seeds: permissions,
 * system roles (an existing role's grants are never touched, except
 * SUPER_ADMIN which is reconciled to the full catalog), the MAIN branch and
 * its ShopSettings defaults, expense categories and the first register.
 */
export async function seedFoundation(prisma: PrismaClient): Promise<{ branchId: number; roleIds: Map<string, number> }> {
  // Permissions + roles
  const permissionIds = new Map<string, number>();
  for (const key of PERMISSIONS) {
    const p = await prisma.permission.upsert({ where: { key }, update: {}, create: { key } });
    permissionIds.set(key, p.id);
  }
  // Roles are edited in the back office (Roles page), so a re-run never touches
  // an existing role's grants: a missing system role is created with its
  // defaults, an existing one is left alone. SUPER_ADMIN is the exception: it
  // is read-only in the UI and always reconciled to the full catalog, so the
  // owner can never be locked out (and new permission keys reach it).
  const roleIds = new Map<string, number>();
  for (const name of Object.keys(ROLE_PERMISSIONS) as SystemRoleName[]) {
    const existing = await prisma.role.findUnique({ where: { name }, select: { id: true, isSystem: true } });
    let roleId: number;
    if (existing) {
      roleId = existing.id;
      if (!existing.isSystem) await prisma.role.update({ where: { id: roleId }, data: { isSystem: true } });
    } else {
      const role = await prisma.role.create({ data: { name, isSystem: true, description: ROLE_DESCRIPTIONS[name] } });
      roleId = role.id;
    }
    roleIds.set(name, roleId);
    if (existing && name !== "SUPER_ADMIN") continue;
    const wanted = ROLE_PERMISSIONS[name].map((k) => permissionIds.get(k)!);
    if (name === "SUPER_ADMIN") {
      await prisma.rolePermission.deleteMany({ where: { roleId, permissionId: { notIn: wanted } } });
    }
    await prisma.rolePermission.createMany({
      data: wanted.map((permissionId) => ({ roleId, permissionId })),
      skipDuplicates: true,
    });
  }

  // Branch + settings
  const branch = await prisma.branch.upsert({
    where: { code: "MAIN" },
    update: {},
    create: { code: "MAIN", name: "Momobucks Main" },
  });
  const branchId = branch.id;
  await prisma.shopSettings.upsert({
    where: { branchId },
    update: {},
    create: {
      branchId,
      shopName: "MOMOBUCKS",
      tagline: "Your Authentic Momo Destination",
      invoicePrefix: "MB",
      invoicePadding: 3,
      taxEnabled: false,
      taxRate: "0",
      receiptFooter: "THANK YOU!\nVISIT MOMOBUCKS AGAIN\nwww.momobucks.com",
      printCurrencyLabel: "Tk",
      timezone: "Asia/Dhaka",
    },
  });

  for (const name of EXPENSE_CATEGORIES) {
    await prisma.expenseCategory.upsert({ where: { name }, update: {}, create: { name } });
  }

  await prisma.cashRegister.upsert({
    where: { branchId_name: { branchId, name: "Counter 1" } },
    update: {},
    create: { branchId, name: "Counter 1" },
  });

  return { branchId, roleIds };
}

/**
 * Throws when the database already has a real (non-demo) super admin, i.e.
 * looks like a production database, unless `force` (`db:seed -- --force-dev`).
 */
export async function assertNotRealDatabase(prisma: PrismaClient, force = false): Promise<void> {
  if (force) return;
  const real = await prisma.user.findFirst({
    where: {
      deletedAt: null,
      role: { name: "SUPER_ADMIN" },
      username: { notIn: DEMO_USERS.map((u) => u.username) },
    },
    select: { username: true },
  });
  if (real) {
    throw new Error(
      `Refusing to run the development seed: the database has a non-demo SUPER_ADMIN ("${real.username}"), so it looks like a real installation. Re-run with --force-dev only if this is a development database.`,
    );
  }
}

/**
 * Idempotent development seed: every write is an upsert on a natural key.
 * Refuses with NODE_ENV=production and on a database with a non-demo super
 * admin (unless `opts.force`).
 */
export async function runSeed(prisma: PrismaClient, opts: { force?: boolean } = {}): Promise<void> {
  assertDevSeedAllowed();
  await assertNotRealDatabase(prisma, opts.force);
  const { branchId, roleIds } = await seedFoundation(prisma);

  // Users + employees
  for (const u of DEMO_USERS) {
    const passwordHash = await bcrypt.hash(u.password, BCRYPT_COST);
    const roleId = roleIds.get(u.role)!;
    const user = await prisma.user.upsert({
      where: { username: u.username },
      update: {}, // never overwrite credentials/state of an existing account
      create: { username: u.username, passwordHash, name: u.name, roleId, branchId },
    });
    await prisma.employee.upsert({
      where: { userId: user.id },
      update: {},
      create: {
        userId: user.id,
        branchId,
        name: u.name,
        designation: u.designation,
        maxDiscountPercent: String(u.maxDiscountPercent),
      },
    });
  }

  // Catalog
  const categoryIds = new Map<string, number>();
  const categoryIsMomo = new Map<string, boolean>();
  for (const c of CATEGORIES) {
    const cat = await prisma.category.upsert({
      where: { slug: c.slug },
      update: {},
      create: { name: c.name, slug: c.slug, isMomo: c.isMomo, sortOrder: c.sortOrder },
    });
    categoryIds.set(c.slug, cat.id);
    categoryIsMomo.set(c.slug, c.isMomo);
  }
  for (const [pi, p] of PRODUCTS.entries()) {
    const product = await prisma.product.upsert({
      where: { slug: p.slug },
      update: {},
      create: {
        name: p.name,
        slug: p.slug,
        categoryId: categoryIds.get(p.category)!,
        isMomo: categoryIsMomo.get(p.category)!,
        isPopular: p.isPopular ?? false,
        sortOrder: pi + 1,
      },
    });
    for (const [vi, v] of p.variants.entries()) {
      await prisma.productVariant.upsert({
        where: { productId_name: { productId: product.id, name: v.name } },
        update: {},
        create: { productId: product.id, name: v.name, piecesPerUnit: v.pieces, price: v.price, sortOrder: vi },
      });
    }
  }

  await prisma.printer.upsert({
    where: { branchId_name: { branchId, name: "Browser (fallback)" } },
    update: {},
    create: {
      branchId,
      name: "Browser (fallback)",
      connectionType: "BROWSER",
      paperWidthMm: 80,
      charsPerLine: 48,
      isDefault: true,
    },
  });
}
