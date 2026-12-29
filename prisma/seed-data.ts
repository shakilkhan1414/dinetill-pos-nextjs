import * as bcrypt from "@node-rs/bcrypt";
import type { PrismaClient } from "../src/generated/prisma/client";
import { PERMISSIONS, ROLE_PERMISSIONS, type SystemRoleName } from "../src/lib/rbac/permissions";

const BCRYPT_COST = 12;

const ROLE_DESCRIPTIONS: Record<SystemRoleName, string> = {
  SUPER_ADMIN: "Runs the whole back office",
  MANAGER: "Runs the shop day to day",
  CASHIER: "Takes orders at the counter",
  KITCHEN: "Cooks from the kitchen display",
};

// Dev-only demo credentials. The production seed (seed-prod.ts) refuses to run
// while any of these accounts still has its demo password.
export const DEMO_USERS = [
  { username: "admin", password: "Admin@12345", name: "Admin", role: "SUPER_ADMIN", maxDiscountPercent: 100, designation: "Owner" },
  { username: "manager", password: "Manager@12345", name: "Manager", role: "MANAGER", maxDiscountPercent: 10, designation: "Manager" },
  { username: "cashier", password: "Cashier@12345", name: "Cashier", role: "CASHIER", maxDiscountPercent: 5, designation: "Cashier" },
  { username: "kitchen", password: "Kitchen@12345", name: "Kitchen", role: "KITCHEN", maxDiscountPercent: 0, designation: "Cook" },
] as const;

// Starter fast-food menu for development. Categories with countsPieces feed the "pieces sold" figures.
// The DB tests rely on Crispy Chicken Wings, Crispy Beef Bites and Coke 250ml with these prices.
const CATEGORIES = [
  { name: "Burgers", slug: "burgers", sortOrder: 0, countsPieces: true },
  { name: "Fried Chicken", slug: "fried-chicken", sortOrder: 10, countsPieces: true },
  { name: "Crispy Bites", slug: "crispy-bites", sortOrder: 20, countsPieces: true },
  { name: "Pizza", slug: "pizza", sortOrder: 30, countsPieces: false },
  { name: "Wraps & Sandwiches", slug: "wraps-and-sandwiches", sortOrder: 40, countsPieces: true },
  { name: "Fries & Sides", slug: "fries-and-sides", sortOrder: 50, countsPieces: false },
  { name: "Desserts", slug: "desserts", sortOrder: 60, countsPieces: false },
  { name: "Drinks", slug: "drinks", sortOrder: 70, countsPieces: false },
];

type VariantSeed = { name: string; pieces: number; price: string };
type ProductSeed = { name: string; slug: string; category: string; isPopular?: boolean; variants: VariantSeed[] };
const PRODUCTS: ProductSeed[] = [
  { name: "Classic Beef Burger", slug: "classic-beef-burger", category: "burgers", isPopular: true, variants: [{ name: "Single", pieces: 1, price: "180" }, { name: "Double", pieces: 1, price: "280" }] },
  { name: "Beef Cheese Burger", slug: "beef-cheese-burger", category: "burgers", isPopular: true, variants: [{ name: "Single", pieces: 1, price: "210" }, { name: "Double", pieces: 1, price: "320" }] },
  { name: "Crispy Chicken Burger", slug: "crispy-chicken-burger", category: "burgers", isPopular: true, variants: [{ name: "Regular", pieces: 1, price: "170" }] },
  { name: "Grilled Chicken Burger", slug: "grilled-chicken-burger", category: "burgers", variants: [{ name: "Regular", pieces: 1, price: "190" }] },
  { name: "BBQ Beef Burger", slug: "bbq-beef-burger", category: "burgers", variants: [{ name: "Regular", pieces: 1, price: "240" }] },
  { name: "Veggie Burger", slug: "veggie-burger", category: "burgers", variants: [{ name: "Regular", pieces: 1, price: "140" }] },
  { name: "Crispy Fried Chicken", slug: "crispy-fried-chicken", category: "fried-chicken", isPopular: true, variants: [{ name: "1 pc", pieces: 1, price: "110" }, { name: "2 pcs", pieces: 2, price: "210" }, { name: "4 pcs", pieces: 4, price: "400" }, { name: "8 pcs", pieces: 8, price: "780" }] },
  { name: "Spicy Fried Chicken", slug: "spicy-fried-chicken", category: "fried-chicken", variants: [{ name: "1 pc", pieces: 1, price: "120" }, { name: "2 pcs", pieces: 2, price: "230" }, { name: "4 pcs", pieces: 4, price: "440" }] },
  { name: "Chicken Strips", slug: "chicken-strips", category: "fried-chicken", variants: [{ name: "3 pcs", pieces: 3, price: "160" }, { name: "5 pcs", pieces: 5, price: "250" }] },
  { name: "Crispy Chicken Wings", slug: "crispy-chicken-wings", category: "crispy-bites", isPopular: true, variants: [{ name: "5 pcs", pieces: 5, price: "100" }, { name: "8 pcs", pieces: 8, price: "150" }, { name: "10 pcs", pieces: 10, price: "180" }] },
  { name: "Crispy Beef Bites", slug: "crispy-beef-bites", category: "crispy-bites", variants: [{ name: "5 pcs", pieces: 5, price: "135" }, { name: "8 pcs", pieces: 8, price: "200" }, { name: "10 pcs", pieces: 10, price: "240" }] },
  { name: "Chicken Nuggets", slug: "chicken-nuggets", category: "crispy-bites", variants: [{ name: "6 pcs", pieces: 6, price: "130" }, { name: "9 pcs", pieces: 9, price: "185" }, { name: "12 pcs", pieces: 12, price: "240" }] },
  { name: "Mozzarella Sticks", slug: "mozzarella-sticks", category: "crispy-bites", variants: [{ name: "4 pcs", pieces: 4, price: "150" }, { name: "6 pcs", pieces: 6, price: "215" }] },
  { name: "Onion Rings", slug: "onion-rings", category: "crispy-bites", variants: [{ name: "6 pcs", pieces: 6, price: "90" }, { name: "10 pcs", pieces: 10, price: "140" }] },
  { name: "Margherita Pizza", slug: "margherita-pizza", category: "pizza", variants: [{ name: "8\"", pieces: 0, price: "320" }, { name: "12\"", pieces: 0, price: "560" }] },
  { name: "Chicken Pepperoni Pizza", slug: "chicken-pepperoni-pizza", category: "pizza", isPopular: true, variants: [{ name: "8\"", pieces: 0, price: "420" }, { name: "12\"", pieces: 0, price: "720" }] },
  { name: "BBQ Chicken Pizza", slug: "bbq-chicken-pizza", category: "pizza", variants: [{ name: "8\"", pieces: 0, price: "440" }, { name: "12\"", pieces: 0, price: "750" }] },
  { name: "Crispy Chicken Wrap", slug: "crispy-chicken-wrap", category: "wraps-and-sandwiches", variants: [{ name: "Regular", pieces: 1, price: "160" }] },
  { name: "Beef Shawarma Wrap", slug: "beef-shawarma-wrap", category: "wraps-and-sandwiches", variants: [{ name: "Regular", pieces: 1, price: "180" }] },
  { name: "Chicken Club Sandwich", slug: "chicken-club-sandwich", category: "wraps-and-sandwiches", variants: [{ name: "Regular", pieces: 1, price: "190" }] },
  { name: "French Fries", slug: "french-fries", category: "fries-and-sides", isPopular: true, variants: [{ name: "Regular", pieces: 0, price: "80" }, { name: "Large", pieces: 0, price: "120" }] },
  { name: "Loaded Cheese Fries", slug: "loaded-cheese-fries", category: "fries-and-sides", variants: [{ name: "Regular", pieces: 0, price: "170" }] },
  { name: "Potato Wedges", slug: "potato-wedges", category: "fries-and-sides", variants: [{ name: "Regular", pieces: 0, price: "110" }] },
  { name: "Coleslaw", slug: "coleslaw", category: "fries-and-sides", variants: [{ name: "Regular", pieces: 0, price: "60" }] },
  { name: "Soft Serve Cone", slug: "soft-serve-cone", category: "desserts", variants: [{ name: "Regular", pieces: 0, price: "50" }] },
  { name: "Chocolate Sundae", slug: "chocolate-sundae", category: "desserts", variants: [{ name: "Regular", pieces: 0, price: "120" }] },
  { name: "Chocolate Brownie", slug: "chocolate-brownie", category: "desserts", variants: [{ name: "Regular", pieces: 0, price: "100" }] },
  { name: "Coke 250ml", slug: "coke-250ml", category: "drinks", isPopular: true, variants: [{ name: "250ml", pieces: 0, price: "60" }] },
  { name: "Sprite 250ml", slug: "sprite-250ml", category: "drinks", variants: [{ name: "250ml", pieces: 0, price: "60" }] },
  { name: "Water", slug: "water", category: "drinks", variants: [{ name: "500ml", pieces: 0, price: "20" }] },
  { name: "Iced Lemon Tea", slug: "iced-lemon-tea", category: "drinks", variants: [{ name: "Regular", pieces: 0, price: "80" }] },
  { name: "Chocolate Milkshake", slug: "chocolate-milkshake", category: "drinks", variants: [{ name: "Regular", pieces: 0, price: "160" }] },
  { name: "Coffee", slug: "coffee", category: "drinks", variants: [{ name: "Regular", pieces: 0, price: "90" }] },
];

/** Add-on groups and the categories whose products ask them. None is required, and the products the DB tests sell have none. */
const MODIFIER_GROUPS = [
  { name: "Burger extras", min: 0, max: 5, categories: ["burgers"], options: [["Extra cheese", "30"], ["Fried egg", "25"], ["Beef bacon", "60"], ["Jalapeños", "20"], ["Extra patty", "110"]] },
  { name: "Leave out", min: 0, max: 4, categories: ["burgers", "wraps-and-sandwiches"], options: [["No onion", "0"], ["No tomato", "0"], ["No mayo", "0"], ["No pickles", "0"]] },
  { name: "Spice level", min: 0, max: 1, categories: ["fried-chicken"], options: [["Mild", "0"], ["Medium", "0"], ["Extra hot", "0"]] },
  { name: "Pizza toppings", min: 0, max: 5, categories: ["pizza"], options: [["Extra cheese", "80"], ["Mushrooms", "50"], ["Black olives", "50"], ["Chicken", "90"]] },
  { name: "Dips", min: 0, max: 3, categories: ["fried-chicken", "fries-and-sides"], options: [["Garlic mayo", "20"], ["BBQ sauce", "20"], ["Cheese sauce", "40"]] },
];

/** Bottled drinks are counted; everything cooked to order is not. */
const COUNTED: Record<string, { quantity: number; lowStockAt: number }> = {
  "sprite-250ml": { quantity: 48, lowStockAt: 12 },
  water: { quantity: 96, lowStockAt: 24 },
};

const TABLES = [
  { area: "Main hall", prefix: "T", count: 8, seats: 4 },
  { area: "Rooftop", prefix: "R", count: 4, seats: 6 },
];

const CUSTOMERS = [
  { name: "Nadia Rahman", phone: "01700000001", address: "House 12, Road 5, Dhanmondi, Dhaka", note: "Ring the bell twice" },
  { name: "Tanvir Hasan", phone: "01700000002", address: "Flat 4B, Lake View, Gulshan 1, Dhaka", note: null },
  { name: "Farhan Ahmed", phone: "01700000003", address: null, note: "No onion in anything" },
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
    create: { code: "MAIN", name: "Main Branch" },
  });
  const branchId = branch.id;
  await prisma.shopSettings.upsert({
    where: { branchId },
    update: {},
    create: {
      branchId,
      shopName: "DINETILL DINER",
      tagline: "Burgers, Fried Chicken & More",
      invoicePrefix: "DT",
      invoicePadding: 3,
      taxEnabled: false,
      taxRate: "0",
      receiptFooter: "THANK YOU!\nPLEASE VISIT AGAIN",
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
    const passwordHash = await bcrypt.hash(u.password, { cost: BCRYPT_COST });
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
  const categoryCountsPieces = new Map<string, boolean>();
  for (const c of CATEGORIES) {
    const cat = await prisma.category.upsert({
      where: { slug: c.slug },
      update: {},
      create: { name: c.name, slug: c.slug, countsPieces: c.countsPieces, sortOrder: c.sortOrder },
    });
    categoryIds.set(c.slug, cat.id);
    categoryCountsPieces.set(c.slug, c.countsPieces);
  }
  for (const [pi, p] of PRODUCTS.entries()) {
    const product = await prisma.product.upsert({
      where: { slug: p.slug },
      update: {},
      create: {
        name: p.name,
        slug: p.slug,
        categoryId: categoryIds.get(p.category)!,
        countsPieces: categoryCountsPieces.get(p.category)!,
        isPopular: p.isPopular ?? false,
        sortOrder: pi + 1,
      },
    });
    for (const [vi, v] of p.variants.entries()) {
      const stock = COUNTED[p.slug];
      await prisma.productVariant.upsert({
        where: { productId_name: { productId: product.id, name: v.name } },
        update: {},
        create: {
          productId: product.id,
          name: v.name,
          piecesPerUnit: v.pieces,
          price: v.price,
          sortOrder: vi,
          ...(stock
            ? {
                trackStock: true,
                stockQty: stock.quantity,
                lowStockAt: stock.lowStockAt,
                stockMovements: { create: { branchId, type: "RECEIVE", quantity: stock.quantity, balance: stock.quantity, note: "Opening stock" } },
              }
            : {}),
        },
      });
    }
  }

  // Add-ons: a group that exists is left as the shop has edited it.
  for (const [gi, g] of MODIFIER_GROUPS.entries()) {
    if (await prisma.modifierGroup.findUnique({ where: { name: g.name }, select: { id: true } })) continue;
    const products = await prisma.product.findMany({ where: { deletedAt: null, category: { slug: { in: g.categories } } }, select: { id: true } });
    await prisma.modifierGroup.create({
      data: {
        name: g.name,
        minSelect: g.min,
        maxSelect: g.max,
        sortOrder: gi,
        options: { create: g.options.map(([name, price], sortOrder) => ({ name, price, sortOrder })) },
        products: { create: products.map((p) => ({ productId: p.id, sortOrder: gi })) },
      },
    });
  }

  for (const t of TABLES) {
    for (let n = 1; n <= t.count; n++) {
      await prisma.diningTable.upsert({
        where: { branchId_name: { branchId, name: `${t.prefix}${n}` } },
        update: {},
        create: { branchId, name: `${t.prefix}${n}`, area: t.area, seats: t.seats, sortOrder: n },
      });
    }
  }
  for (const c of CUSTOMERS) {
    await prisma.customer.upsert({ where: { branchId_phone: { branchId, phone: c.phone } }, update: {}, create: { ...c, branchId } });
  }

  await prisma.printer.upsert({
    where: { branchId_name: { branchId, name: "Counter printer" } },
    update: {},
    create: {
      branchId,
      name: "Counter printer",
      paperWidthMm: 80,
      charsPerLine: 48,
      isDefault: true,
    },
  });
}
