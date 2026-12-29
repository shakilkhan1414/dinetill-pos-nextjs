import Decimal from "decimal.js";
import type { Prisma } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { assertPermission } from "@/lib/rbac/check";
import { slugify } from "@/lib/slug";
import { DomainError } from "@/server/errors";
import type { Db } from "./categories";
import {
  CATEGORY_NOT_FOUND,
  GROUP_NOT_FOUND,
  PRODUCT_NAME_TAKEN,
  PRODUCT_NOT_FOUND,
  PRODUCT_STALE,
  SKU_DUPLICATE,
  productInput,
  type ProductData,
  type ProductInput,
  type VariantData,
} from "./schemas";

export type ProductListRow = {
  id: number;
  name: string;
  slug: string;
  categoryId: number;
  categoryName: string;
  image: string | null;
  countsPieces: boolean;
  isPopular: boolean;
  isFeatured: boolean;
  isAvailable: boolean;
  variantCount: number;
  /** Lowest/highest price of active variants (all variants when none is active), 2dp strings. */
  priceFrom: string;
  priceTo: string;
};

export type VariantDetail = {
  id: number;
  name: string;
  piecesPerUnit: number;
  price: string;
  costPrice: string;
  sku: string | null;
  isActive: boolean;
  sortOrder: number;
};

export type ProductDetail = {
  id: number;
  name: string;
  slug: string;
  categoryId: number;
  categoryName: string;
  description: string | null;
  image: string | null;
  countsPieces: boolean;
  isPopular: boolean;
  isFeatured: boolean;
  isAvailable: boolean;
  prepNote: string | null;
  sortOrder: number;
  /** Non-deleted variants (active and inactive), by sortOrder then id. */
  variants: VariantDetail[];
  /** Add-on groups, in the order they are asked. */
  modifierGroupIds: number[];
};

export type ProductFilter = { search?: string; categoryId?: number; status?: "all" | "available" | "unavailable" };


const liveVariants = {
  where: { deletedAt: null },
  orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
} satisfies Prisma.Product$variantsArgs;

const rowSelect = {
  id: true,
  name: true,
  slug: true,
  categoryId: true,
  image: true,
  countsPieces: true,
  isPopular: true,
  isFeatured: true,
  isAvailable: true,
  category: { select: { name: true } },
  variants: { where: { deletedAt: null }, select: { price: true, isActive: true } },
} satisfies Prisma.ProductSelect;

type SelectedRow = Prisma.ProductGetPayload<{ select: typeof rowSelect }>;

function toRow({ category, variants, ...p }: SelectedRow): ProductListRow {
  const priced = variants.some((v) => v.isActive) ? variants.filter((v) => v.isActive) : variants;
  const prices = priced.map((v) => new Decimal(v.price.toString()));
  const from = prices.length ? Decimal.min(...prices).toFixed(2) : "0.00";
  const to = prices.length ? Decimal.max(...prices).toFixed(2) : "0.00";
  return { ...p, categoryName: category.name, variantCount: variants.length, priceFrom: from, priceTo: to };
}

const money = (d: Prisma.Decimal | Decimal | string) => new Decimal(d.toString()).toFixed(2);

function toVariant(v: {
  id: number;
  name: string;
  piecesPerUnit: number;
  price: Prisma.Decimal;
  costPrice: Prisma.Decimal;
  sku: string | null;
  isActive: boolean;
  sortOrder: number;
}): VariantDetail {
  return {
    id: v.id,
    name: v.name,
    piecesPerUnit: v.piecesPerUnit,
    price: money(v.price),
    costPrice: money(v.costPrice),
    sku: v.sku,
    isActive: v.isActive,
    sortOrder: v.sortOrder,
  };
}

type LiveProduct = Prisma.ProductGetPayload<{ include: { variants: typeof liveVariants; category: true } }>;

function inTx<T>(db: Db, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return "$transaction" in db ? db.$transaction(fn) : fn(db);
}

async function findLive(tx: Prisma.TransactionClient, id: number): Promise<LiveProduct> {
  const p = await tx.product.findFirst({ where: { id, deletedAt: null }, include: { variants: liveVariants, category: true } });
  if (!p) throw new DomainError(PRODUCT_NOT_FOUND);
  return p;
}

async function loadRow(tx: Prisma.TransactionClient, id: number): Promise<ProductListRow> {
  return toRow(await tx.product.findUniqueOrThrow({ where: { id }, select: rowSelect }));
}

async function findCategory(tx: Prisma.TransactionClient, id: number) {
  const c = await tx.category.findFirst({ where: { id, deletedAt: null } });
  if (!c) throw new DomainError(CATEGORY_NOT_FOUND, "categoryId");
  return c;
}

/** Case-insensitive (column collation) among non-deleted products. */
async function assertNameFree(tx: Prisma.TransactionClient, name: string, exceptId?: number) {
  const clash = await tx.product.findFirst({
    where: { name, deletedAt: null, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash) throw new DomainError(PRODUCT_NAME_TAKEN, "name");
}

/** SKUs are globally unique; soft-deleted variants release theirs (set to null). */
async function assertSkusFree(tx: Prisma.TransactionClient, variants: VariantData[], productId?: number) {
  const skus = variants.map((v) => v.sku).filter((s): s is string => !!s);
  if (!skus.length) return;
  const clashes = await tx.productVariant.findMany({
    where: { sku: { in: skus }, ...(productId ? { NOT: { productId } } : {}) },
    select: { sku: true },
  });
  if (!clashes.length) return;
  const taken = new Set(clashes.map((c) => c.sku!.toLowerCase()));
  const i = variants.findIndex((v) => v.sku && taken.has(v.sku.toLowerCase()));
  throw new DomainError(SKU_DUPLICATE, `variants.${i}.sku`);
}

async function uniqueSlug(tx: Prisma.TransactionClient, name: string, exceptId?: number): Promise<string> {
  const base = slugify(name);
  const taken = new Set(
    (
      await tx.product.findMany({
        where: { slug: { startsWith: base }, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
        select: { slug: true },
      })
    ).map((p) => p.slug.toLowerCase()),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

const variantData = (v: VariantData) => ({
  name: v.name,
  piecesPerUnit: v.piecesPerUnit,
  price: v.price,
  costPrice: v.costPrice,
  sku: v.sku ?? null,
  isActive: v.isActive,
  sortOrder: v.sortOrder,
});

function productData(data: ProductData, countsPieces: boolean) {
  return {
    categoryId: data.categoryId,
    name: data.name,
    description: data.description ?? null,
    countsPieces,
    isPopular: data.isPopular,
    isFeatured: data.isFeatured,
    isAvailable: data.isAvailable,
    prepNote: data.prepNote ?? null,
    sortOrder: data.sortOrder,
  };
}

/** Replaces the product's add-on groups (undefined = leave them). */
async function setModifierGroups(tx: Prisma.TransactionClient, productId: number, groupIds: number[] | undefined) {
  if (!groupIds) return;
  const ids = [...new Set(groupIds)];
  if ((await tx.modifierGroup.count({ where: { id: { in: ids } } })) !== ids.length) throw new DomainError(GROUP_NOT_FOUND, "modifierGroupIds");
  await tx.productModifierGroup.deleteMany({ where: { productId } });
  await tx.productModifierGroup.createMany({ data: ids.map((groupId, sortOrder) => ({ productId, groupId, sortOrder })) });
}

/* ------------------------------------------------------------------ reads */

/** Non-deleted products, by category order, product order, name. */
export async function listProducts(db: Db, filter: ProductFilter = {}): Promise<ProductListRow[]> {
  const search = filter.search?.trim();
  const rows = await db.product.findMany({
    where: {
      deletedAt: null,
      ...(search ? { name: { contains: search } } : {}),
      ...(filter.categoryId ? { categoryId: filter.categoryId } : {}),
      ...(filter.status === "available" ? { isAvailable: true } : filter.status === "unavailable" ? { isAvailable: false } : {}),
    },
    orderBy: [{ category: { sortOrder: "asc" } }, { sortOrder: "asc" }, { name: "asc" }],
    select: rowSelect,
  });
  return rows.map(toRow);
}

export async function getProduct(db: Db, id: number): Promise<ProductDetail | null> {
  const p = await db.product.findFirst({
    where: { id, deletedAt: null },
    include: {
      variants: liveVariants,
      category: { select: { name: true } },
      modifierGroups: { orderBy: [{ sortOrder: "asc" }, { groupId: "asc" }], select: { groupId: true } },
    },
  });
  if (!p) return null;
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    categoryId: p.categoryId,
    categoryName: p.category.name,
    description: p.description,
    image: p.image,
    countsPieces: p.countsPieces,
    isPopular: p.isPopular,
    isFeatured: p.isFeatured,
    isAvailable: p.isAvailable,
    prepNote: p.prepNote,
    sortOrder: p.sortOrder,
    variants: p.variants.map(toVariant),
    modifierGroupIds: p.modifierGroups.map((g) => g.groupId),
  };
}

/* -------------------------------------------------------------- mutations */

export async function createProduct(db: Db, user: AuthUser, input: ProductInput): Promise<ProductListRow> {
  assertPermission(user, "products.manage");
  const data = productInput.parse(input);
  return inTx(db, async (tx) => {
    const category = await findCategory(tx, data.categoryId);
    await assertNameFree(tx, data.name);
    await assertSkusFree(tx, data.variants);
    const slug = await uniqueSlug(tx, data.name);
    const created = await tx.product.create({
      data: {
        ...productData(data, data.countsPieces ?? category.countsPieces),
        slug,
        image: data.image ?? null,
        variants: { create: data.variants.map(variantData) },
      },
    });
    await setModifierGroups(tx, created.id, data.modifierGroupIds);
    return loadRow(tx, created.id);
  });
}

/**
 * Saves the product and reconciles its variants in one transaction: variants
 * with an `id` are updated, those without are created, and live variants
 * missing from the input are soft-deleted (name renamed, SKU released).
 * Historical OrderItems are snapshots and are never touched.
 */
export async function updateProduct(db: Db, user: AuthUser, id: number, input: ProductInput): Promise<ProductListRow> {
  assertPermission(user, "products.manage");
  const data = productInput.parse(input);
  return inTx(db, async (tx) => {
    const before = await findLive(tx, id);
    const category = data.categoryId === before.categoryId ? before.category : await findCategory(tx, data.categoryId);
    await assertNameFree(tx, data.name, id);

    const existing = new Map(before.variants.map((v) => [v.id, v]));
    const keptIds = new Set<number>();
    for (const v of data.variants) {
      if (v.id === undefined) continue;
      if (!existing.has(v.id) || keptIds.has(v.id)) throw new DomainError(PRODUCT_STALE);
      keptIds.add(v.id);
    }
    await assertSkusFree(tx, data.variants, id);

    const slug = slugify(data.name) === slugify(before.name) ? before.slug : await uniqueSlug(tx, data.name, id);
    await tx.product.update({
      where: { id },
      data: {
        ...productData(data, data.countsPieces ?? (data.categoryId !== before.categoryId ? category.countsPieces : before.countsPieces)),
        slug,
        ...(data.image !== undefined ? { image: data.image } : {}),
      },
    });

    const now = new Date();
    // 1. Soft-delete removed variants first, freeing their names and SKUs.
    for (const old of before.variants) {
      if (keptIds.has(old.id)) continue;
      await tx.productVariant.update({
        where: { id: old.id },
        data: { deletedAt: now, name: `${old.name}--deleted-${old.id}`, sku: null },
      });
    }
    // 2. Park renamed / re-SKU'd variants so swaps within one save don't hit the unique keys.
    for (const v of data.variants) {
      const old = v.id === undefined ? undefined : existing.get(v.id);
      if (!old) continue;
      const renamed = old.name !== v.name;
      const reSku = old.sku !== (v.sku ?? null);
      if (renamed || reSku) {
        await tx.productVariant.update({
          where: { id: old.id },
          data: { ...(renamed ? { name: `~${old.id}~${old.name}`.slice(0, 191) } : {}), ...(reSku ? { sku: null } : {}) },
        });
      }
    }
    // 3. Apply updates and creates.
    for (const v of data.variants) {
      const old = v.id === undefined ? undefined : existing.get(v.id);
      if (!old) {
        await tx.productVariant.create({ data: { ...variantData(v), productId: id } });
        continue;
      }
      await tx.productVariant.update({ where: { id: old.id }, data: variantData(v) });
    }

    await setModifierGroups(tx, id, data.modifierGroupIds);
    return loadRow(tx, id);
  });
}

export async function setProductAvailability(db: Db, user: AuthUser, id: number, available: boolean): Promise<ProductListRow> {
  assertPermission(user, "products.manage");
  return inTx(db, async (tx) => {
    await findLive(tx, id);
    await tx.product.update({ where: { id }, data: { isAvailable: available } });
    return loadRow(tx, id);
  });
}

export async function setProductFlags(
  db: Db,
  user: AuthUser,
  id: number,
  flags: { isPopular?: boolean; isFeatured?: boolean },
): Promise<ProductListRow> {
  assertPermission(user, "products.manage");
  return inTx(db, async (tx) => {
    await findLive(tx, id);
    const data = {
      ...(flags.isPopular !== undefined ? { isPopular: flags.isPopular } : {}),
      ...(flags.isFeatured !== undefined ? { isFeatured: flags.isFeatured } : {}),
    };
    await tx.product.update({ where: { id }, data });
    return loadRow(tx, id);
  });
}

/** Soft delete: product slug and variant names renamed, variant SKUs released. Past orders keep their snapshots. */
export async function deleteProduct(db: Db, user: AuthUser, id: number): Promise<void> {
  assertPermission(user, "products.manage");
  await inTx(db, async (tx) => {
    const before = await findLive(tx, id);
    const now = new Date();
    for (const v of before.variants) {
      await tx.productVariant.update({
        where: { id: v.id },
        data: { deletedAt: now, name: `${v.name}--deleted-${v.id}`, sku: null },
      });
    }
    await tx.product.update({ where: { id }, data: { deletedAt: now, slug: `${before.slug}--deleted-${id}` } });
  });
}
