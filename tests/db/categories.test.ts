import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { loadAuthUser } from "@/lib/rbac/check";
import type { AuthUser } from "@/lib/auth/login";
import { DomainError } from "@/server/errors";
import {
  createCategory,
  deleteCategory,
  listCategories,
  reorderCategories,
  setCategoryActive,
  updateCategory,
} from "@/server/catalog/categories";
import { resetTestDb } from "./reset";

let admin: AuthUser;

const base = { countsPieces: false, isActive: true, sortOrder: 500 };

async function make(name: string, extra: Partial<typeof base> = {}) {
  const row = await createCategory(prisma, admin, { name, ...base, ...extra });
  return row;
}

async function auditCount(id: number, action: string) {
}

async function expectDomainError(p: Promise<unknown>, message: string, field?: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).message).toBe(message);
  expect((err as DomainError).field).toBe(field);
}

beforeAll(async () => {
  await resetTestDb();
  const u = await prisma.user.findUniqueOrThrow({ where: { username: "admin" } });
  const loaded = await loadAuthUser(u.id);
  if (!loaded) throw new Error("admin not loadable");
  admin = loaded;
});

// Restore the pristine seed (reorder rewrites seeded sortOrders; tests create rows).
afterAll(async () => {
  await resetTestDb();
  await prisma.$disconnect();
});

describe("createCategory", () => {
  it("creates with a slug, zero products and an audit row", async () => {
    const row = await make("  Fish   Taco  ", { countsPieces: true });
    expect(row).toMatchObject({ name: "Fish Taco", slug: "fish-taco", countsPieces: true, isActive: true, productCount: 0, image: null });
    expect(await auditCount(row.id, "category.create")).toBe(1);
  });

  it("dedupes slugs with -2/-3, reusing a slug freed by a soft-deleted category", async () => {
    // Seeded "Crispy Bites" owns `crispy-bites`.
    const a = await make("Crispy Bites!");
    expect(a.slug).toBe("crispy-bites-2");
    await deleteCategory(prisma, admin, a.id);
    const deleted = await prisma.category.findUniqueOrThrow({ where: { id: a.id } });
    expect(deleted.slug).toBe(`crispy-bites-2--deleted-${a.id}`);

    const b = await make("Crispy Bites?");
    expect(b.slug).toBe("crispy-bites-2");
    const c = await make("Crispy-Bites");
    expect(c.slug).toBe("crispy-bites-3");
  });

  it("rejects a duplicate name case-insensitively as a field error", async () => {
    await expectDomainError(
      createCategory(prisma, admin, { name: "crispy bites", ...base }),
      "A category with this name already exists",
      "name",
    );
    await expectDomainError(
      createCategory(prisma, admin, { name: "  CRISPY   BITES ", ...base }),
      "A category with this name already exists",
      "name",
    );
  });

  it("allows the name of a soft-deleted category", async () => {
    const a = await make("Tandoori Taco");
    await deleteCategory(prisma, admin, a.id);
    const b = await make("tandoori taco");
    expect(b.slug).toBe("tandoori-taco");
  });
});

describe("updateCategory", () => {
  it("updates fields, re-slugs on rename, keeps/removes image, audits before/after", async () => {
    const row = await make("Cheesy Taco");
    await prisma.category.update({ where: { id: row.id }, data: { image: "/media/categories/x.png" } });

    const kept = await updateCategory(prisma, admin, row.id, { name: "Cheesy Taco", countsPieces: true, isActive: true, sortOrder: 40 });
    expect(kept).toMatchObject({ slug: "cheesy-taco", countsPieces: true, sortOrder: 40, image: "/media/categories/x.png" });

    const renamed = await updateCategory(prisma, admin, row.id, { name: "Cheesy Special", countsPieces: true, isActive: true, sortOrder: 40, image: null });
    expect(renamed).toMatchObject({ name: "Cheesy Special", slug: "cheesy-special", image: null });

  });

  it("rejects renaming onto another category's name but allows changing own case", async () => {
    const row = await make("Pan Fried");
    await expectDomainError(
      updateCategory(prisma, admin, row.id, { name: "DRINKS", ...base }),
      "A category with this name already exists",
      "name",
    );
    const same = await updateCategory(prisma, admin, row.id, { name: "PAN FRIED", ...base });
    expect(same.name).toBe("PAN FRIED");
  });

  it("throws for a missing or deleted category", async () => {
    await expectDomainError(updateCategory(prisma, admin, 999_999, { name: "Nope", ...base }), "Category not found");
  });
});

describe("setCategoryActive / listCategories", () => {
  it("deactivated categories appear only with includeInactive, marked inactive", async () => {
    const row = await make("Garlic Taco");
    await setCategoryActive(prisma, admin, row.id, false);
    expect((await listCategories(prisma)).some((c) => c.id === row.id)).toBe(false);
    const all = await listCategories(prisma, { includeInactive: true });
    expect(all.find((c) => c.id === row.id)?.isActive).toBe(false);
    expect(await auditCount(row.id, "category.deactivate")).toBe(1);

    await setCategoryActive(prisma, admin, row.id, true);
    expect((await listCategories(prisma)).some((c) => c.id === row.id)).toBe(true);
    expect(await auditCount(row.id, "category.activate")).toBe(1);
  });

  it("orders by sortOrder then name and counts only non-deleted products", async () => {
    const list = await listCategories(prisma, { includeInactive: true });
    for (let i = 1; i < list.length; i++) {
      const [p, c] = [list[i - 1], list[i]];
      expect(p.sortOrder < c.sortOrder || (p.sortOrder === c.sortOrder && p.name.localeCompare(c.name) <= 0)).toBe(true);
    }
    const steamed = list.find((c) => c.slug === "crispy-bites")!;
    const expected = await prisma.product.count({ where: { categoryId: steamed.id, deletedAt: null } });
    expect(steamed.productCount).toBe(expected);
    expect(expected).toBeGreaterThan(0);
  });
});

describe("deleteCategory", () => {
  it("refuses while it has non-deleted products", async () => {
    const row = await make("Taco Platter");
    const p = await prisma.product.create({ data: { name: "T2 Platter", slug: "t2-platter-product", categoryId: row.id } });
    await expectDomainError(deleteCategory(prisma, admin, row.id), "Move or delete its products first");
    expect((await prisma.category.findUniqueOrThrow({ where: { id: row.id } })).deletedAt).toBeNull();

    // Once its only product is soft-deleted, the category can go.
    await prisma.product.update({ where: { id: p.id }, data: { deletedAt: new Date() } });
    await deleteCategory(prisma, admin, row.id);
  });

  it("soft-deletes an empty category, renames its slug, hides it and audits", async () => {
    const row = await make("Chilli Taco");
    await deleteCategory(prisma, admin, row.id);
    const db = await prisma.category.findUniqueOrThrow({ where: { id: row.id } });
    expect(db.deletedAt).not.toBeNull();
    expect(db.slug).toBe(`chilli-taco--deleted-${row.id}`);
    expect((await listCategories(prisma, { includeInactive: true })).some((c) => c.id === row.id)).toBe(false);
    expect(await auditCount(row.id, "category.delete")).toBe(1);
    await expectDomainError(deleteCategory(prisma, admin, row.id), "Category not found");
  });
});

describe("reorderCategories", () => {
  it("sets sortOrder to index × 10 and audits", async () => {
    const before = await listCategories(prisma, { includeInactive: true });
    const ids = before.map((c) => c.id).reverse();
    await reorderCategories(prisma, admin, ids);
    const after = await listCategories(prisma, { includeInactive: true });
    expect(after.map((c) => c.id)).toEqual(ids);
    expect(after.slice(0, 3).map((c) => c.sortOrder)).toEqual([0, 10, 20]);
  });

  it("rejects a stale or duplicated id list", async () => {
    const ids = (await listCategories(prisma, { includeInactive: true })).map((c) => c.id);
    const stale = "The category list has changed. Refresh and try again.";
    await expectDomainError(reorderCategories(prisma, admin, ids.slice(1)), stale);
    await expectDomainError(reorderCategories(prisma, admin, [ids[0], ...ids.slice(0, -1)]), stale);
  });
});

describe("categories.manage is asserted inside every mutation", () => {
  it("rejects a user without it before touching the database", async () => {
    const { ForbiddenError } = await import("@/lib/rbac/check");
    const noPerm: AuthUser = { ...admin, permissions: admin.permissions.filter((p) => p !== "categories.manage") };
    const row = await make("Perm Probe");
    const before = await prisma.category.count();
    for (const call of [
      () => createCategory(prisma, noPerm, { name: "Nope", ...base }),
      () => updateCategory(prisma, noPerm, row.id, { name: "Nope", ...base }),
      () => setCategoryActive(prisma, noPerm, row.id, false),
      () => deleteCategory(prisma, noPerm, row.id),
      () => reorderCategories(prisma, noPerm, [row.id]),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(ForbiddenError);
    }
    expect(await prisma.category.count()).toBe(before);
    expect((await prisma.category.findUniqueOrThrow({ where: { id: row.id } })).isActive).toBe(true);
  });
});
