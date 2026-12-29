import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";

// next-auth can't load under Vitest; only toActionError's mapping is used here.
vi.mock("@/lib/rbac/guard", async () => ({
  ...(await vi.importActual<object>("@/lib/rbac/check")),
  requirePermission: vi.fn(),
}));
import { prisma } from "@/lib/db";
import { loadAuthUser } from "@/lib/rbac/check";
import type { AuthUser } from "@/lib/auth/login";
import { DomainError } from "@/server/errors";
import { toActionError } from "@/server/action";
import {
  createProduct,
  deleteProduct,
  getProduct,
  listProducts,
  setProductAvailability,
  setProductFlags,
  updateProduct,
} from "@/server/catalog/products";
import { productInput, type ProductInput, type VariantInput } from "@/server/catalog/schemas";
import { resetTestDb } from "./reset";

let admin: AuthUser;
let bitesId: number; // seeded taco category
let drinksId: number; // seeded non-taco category

const v = (name: string, pieces: number, price: string, extra: Partial<VariantInput> = {}): VariantInput => ({
  name,
  piecesPerUnit: pieces,
  price,
  costPrice: "0",
  sku: null,
  isActive: true,
  sortOrder: 0,
  ...extra,
});

const tacoVariants = () => [
  v("5 pcs", 5, "100", { costPrice: "40.50", sortOrder: 0 }),
  v("8 pcs", 8, "150", { costPrice: "60", sortOrder: 1 }),
  v("10 pcs", 10, "180", { costPrice: "75", sortOrder: 2 }),
];

function input(name: string, extra: Partial<ProductInput> = {}): ProductInput {
  return {
    categoryId: bitesId,
    name,
    isPopular: false,
    isFeatured: false,
    isAvailable: true,
    sortOrder: 0,
    variants: tacoVariants(),
    ...extra,
  };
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
  bitesId = (await prisma.category.findUniqueOrThrow({ where: { slug: "crispy-bites" } })).id;
  drinksId = (await prisma.category.findUniqueOrThrow({ where: { slug: "drinks" } })).id;
});

afterAll(async () => {
  await resetTestDb();
  await prisma.$disconnect();
});

describe("createProduct", () => {
  it("creates a product with 3 variants and a 100–180 price range", async () => {
    const p = await createProduct(prisma, admin, input("  Crispy   Veg Bites "));
    expect(p).toMatchObject({ name: "Crispy Veg Bites", slug: "crispy-veg-bites", variantCount: 3 });
    expect(p.priceFrom).toBe("100.00");
    expect(p.priceTo).toBe("180.00");

    const detail = await getProduct(prisma, p.id);
    expect(detail?.variants.map((x) => [x.name, x.piecesPerUnit, x.price, x.costPrice])).toEqual([
      ["5 pcs", 5, "100.00", "40.50"],
      ["8 pcs", 8, "150.00", "60.00"],
      ["10 pcs", 10, "180.00", "75.00"],
    ]);
  });

  it("update keeps an countsPieces override unless the category changes", async () => {
    const drinkVariants = () => [v("Regular", 0, "50")];
    const p = await createProduct(prisma, admin, input("Override Item", { categoryId: drinksId, countsPieces: true, variants: drinkVariants() }));
    expect(p.countsPieces).toBe(true);
    const same = await updateProduct(prisma, admin, p.id, input("Override Item", { categoryId: drinksId, variants: drinkVariants() }));
    expect(same.countsPieces).toBe(true);
    const q = await createProduct(prisma, admin, input("Default Item"));
    expect(q.countsPieces).toBe(true);
    const moved = await updateProduct(prisma, admin, q.id, input("Default Item", { categoryId: drinksId, variants: drinkVariants() }));
    expect(moved.countsPieces).toBe(false);
  });

  it("inherits countsPieces from the category when omitted, honours an explicit value", async () => {
    const taco = await createProduct(prisma, admin, input("Mushroom Taco"));
    expect(taco.countsPieces).toBe(true);
    const drink = await createProduct(prisma, admin, input("Lemon Soda", { categoryId: drinksId, variants: [v("Regular", 0, "50")] }));
    expect(drink.countsPieces).toBe(false);
    const forced = await createProduct(prisma, admin, input("Taco Chutney Jar", { countsPieces: false }));
    expect(forced.countsPieces).toBe(false);
  });

  it("rejects duplicate variant names (case-insensitive) with a Zod error on the variant", async () => {
    const bad = input("Dup Variant Taco", { variants: [v("5 pcs", 5, "100"), v("5 PCS ", 5, "110")] });
    const parsed = productInput.safeParse(bad);
    expect(parsed.success).toBe(false);
    const err = await createProduct(prisma, admin, bad).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ZodError);
    expect(toActionError(err).fieldErrors?.["variants.1.name"]).toMatch(/unique/i);
  });

  it("validates prices: > 0, ≤ 99999.99, at most 2 decimals; cost ≥ 0", async () => {
    for (const price of ["0", "-1", "100000", "10.555", "abc"]) {
      expect(productInput.safeParse(input("X Taco", { variants: [v("5 pcs", 5, price)] })).success).toBe(false);
    }
    expect(productInput.safeParse(input("X Taco", { variants: [v("5 pcs", 5, "99999.99")] })).success).toBe(true);
    expect(productInput.safeParse(input("X Taco", { variants: [v("5 pcs", 5, "1", { costPrice: "-1" })] })).success).toBe(false);
    expect(productInput.safeParse(input("X Taco", { variants: [] })).success).toBe(false);
  });

  it("duplicate product name (case-insensitive) → DomainError on name; a soft-deleted name is reusable", async () => {
    await expectDomainError(
      createProduct(prisma, admin, input("crispy CHICKEN wings")),
      "A product with this name already exists",
      "name",
    );
    const gone = await createProduct(prisma, admin, input("Fish Special"));
    await deleteProduct(prisma, admin, gone.id);
    const again = await createProduct(prisma, admin, input("fish special"));
    expect(again.slug).toBe("fish-special");
  });

  it("duplicate SKU → field error on variants.<i>.sku (DB clash and within input)", async () => {
    await createProduct(prisma, admin, input("Sku Taco A", { variants: [v("5 pcs", 5, "100", { sku: "SKU-T3-A" })] }));
    await expectDomainError(
      createProduct(prisma, admin, input("Sku Taco B", { variants: [v("5 pcs", 5, "100"), v("8 pcs", 8, "150", { sku: "sku-t3-a" })] })),
      "This SKU is already in use",
      "variants.1.sku",
    );
    const parsed = productInput.safeParse(
      input("Sku Taco C", { variants: [v("5 pcs", 5, "100", { sku: "SKU-Z" }), v("8 pcs", 8, "150", { sku: "sku-z" })] }),
    );
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0].path).toEqual(["variants", 1, "sku"]);
  });

  it("refuses an unknown category as a field error", async () => {
    await expectDomainError(createProduct(prisma, admin, input("Lost Taco", { categoryId: 999_999 })), "Category not found", "categoryId");
  });
});

describe("updateProduct", () => {
  it("removing a variant soft-deletes it with a renamed name and hides it; re-adding the name works", async () => {
    const p = await createProduct(prisma, admin, input("Pork Taco"));
    const d = (await getProduct(prisma, p.id))!;
    const [five, eight, ten] = d.variants;

    await updateProduct(prisma, admin, p.id, input("Pork Taco", { variants: [{ ...eight }, { ...ten }] }));
    const removed = await prisma.productVariant.findUniqueOrThrow({ where: { id: five.id } });
    expect(removed.deletedAt).not.toBeNull();
    expect(removed.name).toBe(`5 pcs--deleted-${five.id}`);
    const after = (await getProduct(prisma, p.id))!;
    expect(after.variants.map((x) => x.id)).toEqual([eight.id, ten.id]);

    const readded = await updateProduct(
      prisma,
      admin,
      p.id,
      input("Pork Taco", { variants: [v("5 pcs", 5, "90"), { ...eight }, { ...ten }] }),
    );
    expect(readded.variantCount).toBe(3);
    expect(readded.priceFrom).toBe("90.00");
  });

  it("a price or cost change is saved on the changed sizes only", async () => {
    const p = await createProduct(prisma, admin, input("Tuna Taco"));
    const d = (await getProduct(prisma, p.id))!;
    const [five, eight, ten] = d.variants;
    await updateProduct(
      prisma,
      admin,
      p.id,
      input("Tuna Taco", { variants: [{ ...five, price: "110.00" }, { ...eight, costPrice: "65" }, { ...ten }] }),
    );
    const after = (await getProduct(prisma, p.id))!.variants;
    expect(after.map((x) => [x.id, x.price, x.costPrice])).toEqual([
      [five.id, "110.00", five.costPrice],
      [eight.id, eight.price, "65.00"],
      [ten.id, ten.price, ten.costPrice],
    ]);
  });

  it("swapping two variant names and SKUs in one save works", async () => {
    const p = await createProduct(
      prisma,
      admin,
      input("Swap Taco", { variants: [v("Small", 5, "100", { sku: "SW-1" }), v("Large", 10, "180", { sku: "SW-2" })] }),
    );
    const [a, b] = (await getProduct(prisma, p.id))!.variants;
    await updateProduct(
      prisma,
      admin,
      p.id,
      input("Swap Taco", { variants: [{ ...a, name: "Large", sku: "SW-2" }, { ...b, name: "Small", sku: "SW-1" }] }),
    );
    const after = (await getProduct(prisma, p.id))!.variants;
    expect(after.map((x) => [x.id, x.name, x.sku])).toEqual([
      [a.id, "Large", "SW-2"],
      [b.id, "Small", "SW-1"],
    ]);
  });

  it("rejects a variant id that belongs to another product", async () => {
    const p = await createProduct(prisma, admin, input("Owner Taco"));
    const other = (await getProduct(prisma, (await listProducts(prisma, { search: "Crispy Chicken Wings" }))[0].id))!;
    await expectDomainError(
      updateProduct(prisma, admin, p.id, input("Owner Taco", { variants: [{ ...other.variants[0] }] })),
      "This product has changed. Refresh and try again.",
    );
  });

  it("renaming onto another product's name is refused", async () => {
    const p = await createProduct(prisma, admin, input("Rename Taco"));
    await expectDomainError(updateProduct(prisma, admin, p.id, input("Crispy Chicken Wings")), "A product with this name already exists", "name");
  });

  // Review Focus 2: prices on history never move.
  it("editing a variant price leaves existing OrderItem snapshots unchanged", async () => {
    const p = await createProduct(prisma, admin, input("History Taco"));
    const d = (await getProduct(prisma, p.id))!;
    const five = d.variants[0];
    const branch = await prisma.branch.findUniqueOrThrow({ where: { code: "MAIN" } });
    const cashier = await prisma.user.findUniqueOrThrow({ where: { username: "cashier" } });
    const tag = randomUUID().slice(0, 8);
    const order = await prisma.order.create({
      data: {
        branchId: branch.id,
        cashierId: cashier.id,
        invoiceNo: `DT-T3-${tag}`,
        idempotencyKey: `t3-${randomUUID()}`,
        status: "COMPLETED",
        paymentStatus: "PAID",
        subtotal: "200.00",
        total: "200.00",
        paidAmount: "200.00",
        completedAt: new Date(),
        items: {
          create: {
            productId: p.id,
            variantId: five.id,
            productName: "History Taco",
            variantName: "5 pcs",
            categoryId: bitesId,
            categoryName: "Crispy Bites",
            countsPieces: true,
            piecesPerUnit: 5,
            unitPrice: "100.00",
            unitCost: "40.50",
            quantity: 2,
            lineTotal: "200.00",
          },
        },
      },
      include: { items: true },
    });
    try {
      await updateProduct(
        prisma,
        admin,
        p.id,
        input("History Taco", { variants: d.variants.map((x, i) => (i === 0 ? { ...x, price: "125.00", costPrice: "50" } : { ...x })) }),
      );
      expect((await getProduct(prisma, p.id))!.variants[0].price).toBe("125.00");
      const item = await prisma.orderItem.findUniqueOrThrow({ where: { id: order.items[0].id } });
      expect(item.unitPrice.toFixed(2)).toBe("100.00");
      expect(item.unitCost.toFixed(2)).toBe("40.50");
      expect(item.lineTotal.toFixed(2)).toBe("200.00");
      expect(item.variantName).toBe("5 pcs");
      const o = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
      expect(o.total.toFixed(2)).toBe("200.00");
    } finally {
      await prisma.order.delete({ where: { id: order.id } });
    }
  });
});

describe("listProducts / flags / availability / delete", () => {
  it("search 'chick' finds Crispy Chicken Wings; category and status filters apply", async () => {
    const found = await listProducts(prisma, { search: "chick" });
    const csm = found.find((r) => r.name === "Crispy Chicken Wings");
    expect(csm).toMatchObject({ categoryName: "Crispy Bites", countsPieces: true, variantCount: 3, priceFrom: "100.00", priceTo: "180.00" });
    expect(found.every((r) => r.name.toLowerCase().includes("chick"))).toBe(true);

    const drinks = await listProducts(prisma, { categoryId: drinksId });
    expect(drinks.length).toBeGreaterThan(0);
    expect(drinks.every((r) => r.categoryId === drinksId)).toBe(true);

    await setProductAvailability(prisma, admin, csm!.id, false);
    expect((await listProducts(prisma, { status: "unavailable" })).map((r) => r.id)).toContain(csm!.id);
    expect((await listProducts(prisma, { status: "available" })).map((r) => r.id)).not.toContain(csm!.id);
    const all = await listProducts(prisma, { status: "all" });
    expect(all.find((r) => r.id === csm!.id)?.isAvailable).toBe(false);
    await setProductAvailability(prisma, admin, csm!.id, true);
  });

  it("setProductFlags toggles popular/featured independently", async () => {
    const p = await createProduct(prisma, admin, input("Flag Taco"));
    const a = await setProductFlags(prisma, admin, p.id, { isPopular: true });
    expect(a).toMatchObject({ isPopular: true, isFeatured: false });
    const b = await setProductFlags(prisma, admin, p.id, { isFeatured: true });
    expect(b).toMatchObject({ isPopular: true, isFeatured: true });
  });

  it("price range ignores inactive variants unless none are active", async () => {
    const p = await createProduct(
      prisma,
      admin,
      input("Range Taco", { variants: [v("5 pcs", 5, "100", { isActive: false }), v("8 pcs", 8, "150"), v("10 pcs", 10, "180")] }),
    );
    expect([p.priceFrom, p.priceTo, p.variantCount]).toEqual(["150.00", "180.00", 3]);
  });

  it("deleteProduct soft-deletes product + variants, hides it everywhere", async () => {
    const p = await createProduct(prisma, admin, input("Chicken Delete Taco", { variants: [v("5 pcs", 5, "100", { sku: "DEL-T3" })] }));
    expect((await listProducts(prisma, { search: "chick" })).some((r) => r.id === p.id)).toBe(true);
    await deleteProduct(prisma, admin, p.id);
    expect((await listProducts(prisma, { search: "chick" })).some((r) => r.id === p.id)).toBe(false);
    expect((await listProducts(prisma, { status: "all" })).some((r) => r.id === p.id)).toBe(false);
    expect(await getProduct(prisma, p.id)).toBeNull();
    const row = await prisma.product.findUniqueOrThrow({ where: { id: p.id }, include: { variants: true } });
    expect(row.deletedAt).not.toBeNull();
    expect(row.slug).toBe(`chicken-delete-taco--deleted-${p.id}`);
    expect(row.variants[0].deletedAt).not.toBeNull();
    expect(row.variants[0].name).toBe(`5 pcs--deleted-${row.variants[0].id}`);
    expect(row.variants[0].sku).toBeNull(); // SKU freed for reuse
    await expectDomainError(deleteProduct(prisma, admin, p.id), "Product not found");
    // the SKU can be reused
    await createProduct(prisma, admin, input("Sku Reuse Taco", { variants: [v("5 pcs", 5, "100", { sku: "DEL-T3" })] }));
  });
});

describe("products.manage is asserted inside every mutation", () => {
  it("rejects a user without it before touching the database", async () => {
    const { ForbiddenError } = await import("@/lib/rbac/check");
    const noPerm: AuthUser = { ...admin, permissions: admin.permissions.filter((p) => p !== "products.manage") };
    const p = await createProduct(prisma, admin, input("Perm Probe Taco"));
    const before = await prisma.product.count();
    for (const call of [
      () => createProduct(prisma, noPerm, input("Nope Taco")),
      () => updateProduct(prisma, noPerm, p.id, input("Nope Taco")),
      () => setProductAvailability(prisma, noPerm, p.id, false),
      () => setProductFlags(prisma, noPerm, p.id, { isPopular: true }),
      () => deleteProduct(prisma, noPerm, p.id),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(ForbiddenError);
    }
    expect(await prisma.product.count()).toBe(before);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).name).toBe("Perm Probe Taco");
  });
});
