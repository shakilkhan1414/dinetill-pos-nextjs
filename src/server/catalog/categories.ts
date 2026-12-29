import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { assertPermission } from "@/lib/rbac/check";
import { slugify } from "@/lib/slug";
import { DomainError } from "@/server/errors";
import {
  CATEGORY_HAS_PRODUCTS,
  CATEGORY_LIST_STALE,
  CATEGORY_NAME_TAKEN,
  CATEGORY_NOT_FOUND,
  categoryInput,
  type CategoryInput,
} from "./schemas";

export type Db = PrismaClient | Prisma.TransactionClient;

export type CategoryRow = {
  id: number;
  name: string;
  slug: string;
  countsPieces: boolean;
  isActive: boolean;
  sortOrder: number;
  image: string | null;
  productCount: number;
};


const rowSelect = {
  id: true,
  name: true,
  slug: true,
  countsPieces: true,
  isActive: true,
  sortOrder: true,
  image: true,
  _count: { select: { products: { where: { deletedAt: null } } } },
} satisfies Prisma.CategorySelect;

type SelectedRow = Prisma.CategoryGetPayload<{ select: typeof rowSelect }>;

function toRow({ _count, ...c }: SelectedRow): CategoryRow {
  return { ...c, productCount: _count.products };
}

/** Runs `fn` in a transaction, or directly when `db` already is one. */
function inTx<T>(db: Db, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return "$transaction" in db ? db.$transaction(fn) : fn(db);
}

async function findLive(tx: Prisma.TransactionClient, id: number) {
  const c = await tx.category.findFirst({ where: { id, deletedAt: null } });
  if (!c) throw new DomainError(CATEGORY_NOT_FOUND);
  return c;
}

/** Name uniqueness among non-deleted categories; case-insensitive via the utf8mb4_unicode_ci collation. */
async function assertNameFree(tx: Prisma.TransactionClient, name: string, exceptId?: number) {
  const clash = await tx.category.findFirst({
    where: { name, deletedAt: null, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash) throw new DomainError(CATEGORY_NAME_TAKEN, "name");
}

/** `base`, or `base-2`, `base-3`… — checked against every row (soft-deleted ones carry renamed slugs). */
async function uniqueSlug(tx: Prisma.TransactionClient, name: string, exceptId?: number): Promise<string> {
  const base = slugify(name);
  const taken = new Set(
    (
      await tx.category.findMany({
        where: { slug: { startsWith: base }, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
        select: { slug: true },
      })
    ).map((c) => c.slug.toLowerCase()),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Non-deleted categories ordered by sortOrder, name. Inactive ones only with `includeInactive`. */
export async function listCategories(db: Db, opts: { includeInactive?: boolean } = {}): Promise<CategoryRow[]> {
  const rows = await db.category.findMany({
    where: { deletedAt: null, ...(opts.includeInactive ? {} : { isActive: true }) },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: rowSelect,
  });
  return rows.map(toRow);
}

export async function createCategory(db: Db, user: AuthUser, input: CategoryInput): Promise<CategoryRow> {
  assertPermission(user, "categories.manage");
  const data = categoryInput.parse(input);
  return inTx(db, async (tx) => {
    await assertNameFree(tx, data.name);
    const slug = await uniqueSlug(tx, data.name);
    const created = await tx.category.create({
      data: { ...data, image: data.image ?? null, slug },
      select: rowSelect,
    });
    const row = toRow(created);
    return row;
  });
}

export async function updateCategory(db: Db, user: AuthUser, id: number, input: CategoryInput): Promise<CategoryRow> {
  assertPermission(user, "categories.manage");
  const data = categoryInput.parse(input);
  return inTx(db, async (tx) => {
    const before = await findLive(tx, id);
    await assertNameFree(tx, data.name, id);
    const slug = slugify(data.name) === slugify(before.name) ? before.slug : await uniqueSlug(tx, data.name, id);
    const updated = await tx.category.update({
      where: { id },
      data: {
        name: data.name,
        slug,
        countsPieces: data.countsPieces,
        isActive: data.isActive,
        sortOrder: data.sortOrder,
        ...(data.image !== undefined ? { image: data.image } : {}),
      },
      select: rowSelect,
    });
    const row = toRow(updated);
    return row;
  });
}

export async function setCategoryActive(db: Db, user: AuthUser, id: number, active: boolean): Promise<CategoryRow> {
  assertPermission(user, "categories.manage");
  return inTx(db, async (tx) => {
    await findLive(tx, id);
    const row = toRow(await tx.category.update({ where: { id }, data: { isActive: active }, select: rowSelect }));
    return row;
  });
}

/** Soft delete: sets `deletedAt` and frees the slug. Refused while non-deleted products remain. */
export async function deleteCategory(db: Db, user: AuthUser, id: number): Promise<void> {
  assertPermission(user, "categories.manage");
  await inTx(db, async (tx) => {
    const before = await findLive(tx, id);
    const products = await tx.product.count({ where: { categoryId: id, deletedAt: null } });
    if (products > 0) throw new DomainError(CATEGORY_HAS_PRODUCTS);
    await tx.category.update({
      where: { id },
      data: { deletedAt: new Date(), slug: `${before.slug}--deleted-${id}` },
    });
  });
}

/** `ids` must list every non-deleted category exactly once; sortOrder becomes index × 10. */
export async function reorderCategories(db: Db, user: AuthUser, ids: number[]): Promise<void> {
  assertPermission(user, "categories.manage");
  await inTx(db, async (tx) => {
    const live = await tx.category.findMany({ where: { deletedAt: null }, select: { id: true, sortOrder: true } });
    const liveIds = new Set(live.map((c) => c.id));
    if (new Set(ids).size !== ids.length || ids.length !== liveIds.size || !ids.every((id) => liveIds.has(id))) {
      throw new DomainError(CATEGORY_LIST_STALE);
    }
    const before = Object.fromEntries(live.map((c) => [c.id, c.sortOrder]));
    for (const [i, id] of ids.entries()) {
      if (before[id] !== i * 10) await tx.category.update({ where: { id }, data: { sortOrder: i * 10 } });
    }
  });
}
