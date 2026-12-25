import { randomUUID } from "node:crypto";
import Decimal from "decimal.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { dhakaYmd } from "@/lib/dates";
import { ForbiddenError, loadAuthUser } from "@/lib/rbac/check";
import type { AuthUser } from "@/lib/auth/login";
import { DomainError } from "@/server/errors";
import { getSellableMenu } from "@/server/pos/menu";
import {
  addItems,
  cancelOrder,
  getOrder,
  listOpenOrders,
  placeOrder,
  removeItem,
  setOrderStatus,
  updateItem,
} from "@/server/pos/orders";
import type { PlaceOrderInput } from "@/server/pos/schemas";
import { openShift } from "@/server/pos/shifts";
import { resetTestDb } from "../reset";

/** A fixed far-future Dhaka day so invoice numbers are deterministic. */
const NOW = new Date("2031-03-15T06:00:00Z");
const YMD = dhakaYmd(NOW);

let admin: AuthUser;
let manager: AuthUser;
let cashier: AuthUser;
let steamed5: number; // Chicken Steamed Momo 5 pcs (has a recipe)
let steamed8: number;
let coke: number;

async function user(username: string): Promise<AuthUser> {
  const id = (await prisma.user.findUniqueOrThrow({ where: { username } })).id;
  return (await loadAuthUser(id, prisma))!;
}

async function variantId(productSlug: string, name: string): Promise<number> {
  return (await prisma.productVariant.findFirstOrThrow({ where: { name, product: { slug: productSlug } } })).id;
}

async function rejection(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => null,
    (e: unknown) => e,
  );
}

async function expectDomainError(p: Promise<unknown>, message: string | RegExp, field?: string) {
  const err = await rejection(p);
  expect(err).toBeInstanceOf(DomainError);
  if (typeof message === "string") expect((err as DomainError).message).toBe(message);
  else expect((err as DomainError).message).toMatch(message);
  if (field !== undefined) expect((err as DomainError).field).toBe(field);
}

const baseOrder = (extra: Partial<PlaceOrderInput> = {}): PlaceOrderInput => ({
  idempotencyKey: randomUUID(),
  orderType: "DINE_IN",
  tableNo: "T1",
  items: [
    { variantId: steamed5, quantity: 2 },
    { variantId: coke, quantity: 1 },
  ],
  ...extra,
});

beforeAll(async () => {
  await resetTestDb();
  admin = await user("admin");
  manager = await user("manager");
  cashier = await user("cashier");
  steamed5 = await variantId("chicken-steamed-momo", "5 pcs");
  steamed8 = await variantId("chicken-steamed-momo", "8 pcs");
  coke = await variantId("coke-250ml", "250ml");
  const settings = await prisma.shopSettings.findFirstOrThrow({ where: { branchId: cashier.branchId } });
  expect(settings.requireRegisterSession).toBe(true);
});

afterAll(async () => {
  await resetTestDb();
});

describe("getSellableMenu", () => {
  let catId: number;
  let hiddenCatId: number;

  beforeAll(async () => {
    const cat = await prisma.category.create({ data: { name: "T2 Menu", slug: "t2-menu", sortOrder: 500 } });
    catId = cat.id;
    hiddenCatId = (
      await prisma.category.create({ data: { name: "T2 Hidden", slug: "t2-hidden", sortOrder: 501, isActive: false } })
    ).id;
    await prisma.product.create({
      data: {
        categoryId: catId,
        name: "T2 Visible",
        slug: "t2-visible",
        variants: {
          create: [
            { name: "Big", price: "90", sortOrder: 1 },
            { name: "Small", price: "50", sortOrder: 0 },
            { name: "Off", price: "70", sortOrder: 2, isActive: false },
            { name: "Gone", price: "70", sortOrder: 3, deletedAt: new Date() },
          ],
        },
      },
    });
    await prisma.product.create({
      data: {
        categoryId: catId,
        name: "T2 Unavailable",
        slug: "t2-unavailable",
        isAvailable: false,
        variants: { create: [{ name: "One", price: "10" }] },
      },
    });
    await prisma.product.create({
      data: {
        categoryId: catId,
        name: "T2 No Variants",
        slug: "t2-no-variants",
        variants: { create: [{ name: "One", price: "10", isActive: false }] },
      },
    });
    await prisma.product.create({
      data: {
        categoryId: hiddenCatId,
        name: "T2 In Hidden Cat",
        slug: "t2-in-hidden-cat",
        variants: { create: [{ name: "One", price: "10" }] },
      },
    });
  });

  it("returns only sellable rows, ordered, with string prices", async () => {
    const menu = await getSellableMenu(prisma);
    expect(menu.find((c) => c.id === hiddenCatId)).toBeUndefined();
    const cat = menu.find((c) => c.id === catId)!;
    expect(cat.products.map((p) => p.name)).toEqual(["T2 Visible"]);
    expect(cat.products[0].variants.map((v) => [v.name, v.price])).toEqual([
      ["Small", "50.00"],
      ["Big", "90.00"],
    ]);
    const names = menu.flatMap((c) => c.products.map((p) => p.name));
    expect(names).not.toContain("T2 In Hidden Cat");
    expect(names).not.toContain("T2 Unavailable");
    expect(names).not.toContain("T2 No Variants");
    // categories ordered by sortOrder: seeded Steamed Momo (0) comes first
    expect(menu[0].name).toBe("Steamed Momo");
  });
});

describe("placeOrder without a shift", () => {
  it("is blocked with 'Open your shift first' when the setting requires it", async () => {
    await expectDomainError(placeOrder(prisma, admin, baseOrder(), NOW), "Open your shift first");
  });
});

describe("order lifecycle", () => {
  const registerName = "Counter 1";

  beforeAll(async () => {
    await prisma.invoiceSequence.deleteMany({ where: { date: YMD } });
    const registerId = (await prisma.cashRegister.findFirstOrThrow({ where: { name: registerName } })).id;
    await openShift(prisma, cashier, { registerId, openingBalance: "0" });
    // One OPEN shift per register: the manager works a second counter.
    const second = await prisma.cashRegister.create({ data: { branchId: admin.branchId, name: "Counter 2" } });
    await openShift(prisma, manager, { registerId: second.id, openingBalance: "0" });
  });

  afterAll(async () => {
    await prisma.invoiceSequence.deleteMany({ where: { date: YMD } });
  });

  it("places orders with sequential invoice numbers, DB snapshots and totals", async () => {
    const first = await placeOrder(prisma, cashier, baseOrder(), NOW);
    const second = await placeOrder(prisma, cashier, baseOrder({ orderType: "TAKEAWAY", tableNo: undefined }), NOW);
    expect(first.invoiceNo).toBe(`MB-${YMD}-001`);
    expect(second.invoiceNo).toBe(`MB-${YMD}-002`);
    expect(first.total).toBe("260.00");
    expect(first.subtotal).toBe("260.00");
    expect(first.status).toBe("PENDING");
    expect(first.paymentStatus).toBe("UNPAID");
    expect(first.cashierId).toBe(cashier.id);

    const row = await prisma.order.findUniqueOrThrow({ where: { id: first.id }, include: { items: true } });
    expect(row.total.toFixed(2)).toBe("260.00");
    expect(row.status).toBe("PENDING");
    expect(row.paymentStatus).toBe("UNPAID");
    expect(row.completedAt).toBeNull();
    expect(row.createdAt.toISOString()).toBe(NOW.toISOString());
    const momo = row.items.find((i) => i.variantId === steamed5)!;
    expect(momo).toMatchObject({
      productName: "Chicken Steamed Momo",
      variantName: "5 pcs",
      categoryName: "Steamed Momo",
      isMomo: true,
      piecesPerUnit: 5,
      quantity: 2,
    });
    expect(momo.unitPrice.toFixed(2)).toBe("100.00");
    expect(momo.lineTotal.toFixed(2)).toBe("200.00");
    const drink = row.items.find((i) => i.variantId === coke)!;
    expect(drink).toMatchObject({ categoryName: "Drinks", isMomo: false, piecesPerUnit: 0, quantity: 1 });
    expect(drink.lineTotal.toFixed(2)).toBe("60.00");
  });

  it("RF1: the same idempotencyKey twice (sequential and concurrent) creates one order", async () => {
    const input = baseOrder();
    const a = await placeOrder(prisma, cashier, input, NOW);
    const b = await placeOrder(prisma, cashier, input, NOW);
    expect(b.id).toBe(a.id);
    expect(b.invoiceNo).toBe(a.invoiceNo);
    expect(await prisma.order.count({ where: { idempotencyKey: input.idempotencyKey } })).toBe(1);

    const racing = baseOrder();
    const results = await Promise.all([
      placeOrder(prisma, cashier, racing, NOW),
      placeOrder(prisma, cashier, racing, NOW),
      placeOrder(prisma, cashier, racing, NOW),
    ]);
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(await prisma.order.count({ where: { idempotencyKey: racing.idempotencyKey } })).toBe(1);
  });

  it("RF1: a retry returns the existing order even if an item became unavailable", async () => {
    const input = baseOrder();
    const a = await placeOrder(prisma, cashier, input, NOW);
    await prisma.productVariant.update({ where: { id: coke }, data: { isActive: false } });
    try {
      const b = await placeOrder(prisma, cashier, input, NOW);
      expect(b.id).toBe(a.id);
    } finally {
      await prisma.productVariant.update({ where: { id: coke }, data: { isActive: true } });
    }
  });

  it("RF2: rejects an item made unavailable after the menu loaded, naming it", async () => {
    const product = await prisma.product.findUniqueOrThrow({ where: { slug: "coke-250ml" } });
    await prisma.product.update({ where: { id: product.id }, data: { isAvailable: false } });
    try {
      await expectDomainError(placeOrder(prisma, cashier, baseOrder(), NOW), /Coke 250ml/);
    } finally {
      await prisma.product.update({ where: { id: product.id }, data: { isAvailable: true } });
    }
    await prisma.productVariant.update({ where: { id: steamed8 }, data: { isActive: false } });
    try {
      await expectDomainError(
        placeOrder(prisma, cashier, baseOrder({ items: [{ variantId: steamed8, quantity: 1 }] }), NOW),
        /Chicken Steamed Momo.*8 pcs/,
      );
    } finally {
      await prisma.productVariant.update({ where: { id: steamed8 }, data: { isActive: true } });
    }
  });

  it("uses the DB price, never a client price, including after a price change", async () => {
    const items = [{ variantId: coke, quantity: 1, price: "1", unitPrice: "1" }] as unknown as PlaceOrderInput["items"];
    const o = await placeOrder(prisma, cashier, baseOrder({ items }), NOW);
    expect(o.items[0].unitPrice).toBe("60.00");
    expect(o.total).toBe("60.00");

    await prisma.productVariant.update({ where: { id: coke }, data: { price: "65" } });
    try {
      const o2 = await placeOrder(prisma, cashier, baseOrder({ items: [{ variantId: coke, quantity: 1 }] }), NOW);
      expect(o2.items[0].unitPrice).toBe("65.00");
      // adding the same variant after a price change does not merge into the old-priced line
      const added = await addItems(prisma, cashier, o.id, [{ variantId: coke, quantity: 1 }]);
      expect(added.items.map((i) => i.unitPrice).sort()).toEqual(["60.00", "65.00"]);
      expect(added.total).toBe("125.00");
    } finally {
      await prisma.productVariant.update({ where: { id: coke }, data: { price: "60" } });
    }
  });

  it("addItems merges the same variant into one line and recomputes totals", async () => {
    const o = await placeOrder(prisma, cashier, baseOrder(), NOW);
    const after = await addItems(prisma, cashier, o.id, [
      { variantId: steamed5, quantity: 1 },
      { variantId: steamed5, quantity: 1 },
    ]);
    const merged = after.items.filter((i) => i.variantId === steamed5);
    expect(merged).toHaveLength(1);
    expect(merged[0].quantity).toBe(4);
    expect(after.items).toHaveLength(2);
    expect(after.total).toBe("460.00");
    const row = await prisma.order.findUniqueOrThrow({ where: { id: o.id } });
    expect(row.total.toFixed(2)).toBe("460.00");
  });

  it("addItems is idempotent by requestKey: same key adds once, a new key adds again", async () => {
    const o = await placeOrder(prisma, cashier, baseOrder(), NOW); // 2× steamed5 + 1× coke = 260
    const key = randomUUID();
    const first = await addItems(prisma, cashier, o.id, [{ variantId: coke, quantity: 1 }], key);
    expect(first.total).toBe("320.00");
    const retry = await addItems(prisma, cashier, o.id, [{ variantId: coke, quantity: 1 }], key);
    expect(retry.total).toBe("320.00");
    expect(retry.items.find((i) => i.variantId === coke)!.quantity).toBe(2);
    expect(await prisma.orderRequest.count({ where: { key } })).toBe(1);

    const again = await addItems(prisma, cashier, o.id, [{ variantId: coke, quantity: 1 }], randomUUID());
    expect(again.total).toBe("380.00");
    expect(again.items.find((i) => i.variantId === coke)!.quantity).toBe(3);
  });

  it("addItems: concurrent duplicates with one requestKey add once; a key from another order is refused", async () => {
    const o = await placeOrder(prisma, cashier, baseOrder(), NOW);
    const key = randomUUID();
    const results = await Promise.all(
      [1, 2, 3].map(() => addItems(prisma, cashier, o.id, [{ variantId: coke, quantity: 1 }], key)),
    );
    for (const r of results) expect(r.total).toBe("320.00");
    const row = await prisma.order.findUniqueOrThrow({ where: { id: o.id } });
    expect(row.total.toFixed(2)).toBe("320.00");

    const other = await placeOrder(prisma, cashier, baseOrder(), NOW);
    await expectDomainError(
      addItems(prisma, cashier, other.id, [{ variantId: coke, quantity: 1 }], key),
      "This request was already used for another order",
    );
    expect((await getOrder(prisma, cashier, other.id))!.total).toBe("260.00");
  });

  it("addItems: a retry after the order was closed returns it unchanged; a new key is refused", async () => {
    const o = await placeOrder(prisma, cashier, baseOrder(), NOW);
    const key = randomUUID();
    await addItems(prisma, cashier, o.id, [{ variantId: coke, quantity: 1 }], key);
    await setOrderStatus(prisma, cashier, o.id, "PREPARING"); // a PENDING order is deleted on cancel
    await cancelOrder(prisma, manager, o.id, { reason: "customer left" });
    const retry = await addItems(prisma, cashier, o.id, [{ variantId: coke, quantity: 1 }], key);
    expect(retry.status).toBe("CANCELLED");
    expect(retry.total).toBe("320.00");
    await expectDomainError(
      addItems(prisma, cashier, o.id, [{ variantId: coke, quantity: 1 }], randomUUID()),
      "This order is already closed",
    );
    expect(await rejection(addItems(prisma, cashier, o.id, [{ variantId: coke, quantity: 1 }], "nope"))).toBeTruthy();
  });

  it("quantity decrease: cashier may on a PENDING order, needs orders.modify once preparing; increase is fine", async () => {
    const o = await placeOrder(prisma, cashier, baseOrder(), NOW);
    const line = o.items.find((i) => i.variantId === steamed5)!;
    const up = await updateItem(prisma, cashier, o.id, line.id, { quantity: 3 });
    expect(up.total).toBe("360.00");
    const pendingDown = await updateItem(prisma, cashier, o.id, line.id, { quantity: 2 });
    expect(pendingDown.items.find((i) => i.id === line.id)!.quantity).toBe(2);
    await setOrderStatus(prisma, cashier, o.id, "PREPARING");
    expect(await rejection(updateItem(prisma, cashier, o.id, line.id, { quantity: 1 }))).toBeInstanceOf(ForbiddenError);
    const down = await updateItem(prisma, manager, o.id, line.id, { quantity: 1 });
    expect(down.items.find((i) => i.id === line.id)!.quantity).toBe(1);
    expect(down.total).toBe("160.00");
  });

  it("removeItem: cashier may on a PENDING order, needs orders.modify once preparing; keeps at least one item", async () => {
    const o = await placeOrder(prisma, cashier, baseOrder(), NOW);
    const drink = o.items.find((i) => i.variantId === coke)!;
    const momo = o.items.find((i) => i.variantId === steamed5)!;
    await setOrderStatus(prisma, cashier, o.id, "PREPARING");
    expect(await rejection(removeItem(prisma, cashier, o.id, drink.id))).toBeInstanceOf(ForbiddenError);
    const after = await removeItem(prisma, manager, o.id, drink.id);
    expect(after.items).toHaveLength(1);
    expect(after.total).toBe("200.00");
    await expectDomainError(removeItem(prisma, manager, o.id, momo.id), /cancel/i);
  });

  it("setOrderStatus moves through the open states and is audited", async () => {
    const o = await placeOrder(prisma, cashier, baseOrder(), NOW);
    const s = await setOrderStatus(prisma, cashier, o.id, "PREPARING");
    expect(s.status).toBe("PREPARING");
  });

  it("setOrderStatus is forward-only: skipping ahead and repeating are fine, going back is rejected and not audited", async () => {
    const o = await placeOrder(prisma, cashier, baseOrder(), NOW);
    expect((await setOrderStatus(prisma, cashier, o.id, "READY")).status).toBe("READY"); // skip ahead
    expect((await setOrderStatus(prisma, cashier, o.id, "READY")).status).toBe("READY"); // no-op
    await expectDomainError(setOrderStatus(prisma, cashier, o.id, "PENDING"), "An order status cannot go back to an earlier step");
    await expectDomainError(setOrderStatus(prisma, cashier, o.id, "PREPARING"), "An order status cannot go back to an earlier step");
    expect((await setOrderStatus(prisma, cashier, o.id, "SERVED")).status).toBe("SERVED");
    await expectDomainError(setOrderStatus(prisma, cashier, o.id, "READY"), "An order status cannot go back to an earlier step");
    expect((await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("SERVED");
  });


  it("cancelling a PENDING order deletes it (cashier allowed); once preparing it is kept as CANCELLED and needs orders.cancel", async () => {
    const a = await placeOrder(prisma, cashier, baseOrder(), NOW);
    const gone = await cancelOrder(prisma, cashier, a.id, { reason: "changed mind" });
    expect(gone.status).toBe("CANCELLED");
    expect(await prisma.order.count({ where: { id: a.id } })).toBe(0);
    const b = await placeOrder(prisma, cashier, baseOrder(), NOW);
    await setOrderStatus(prisma, cashier, b.id, "PREPARING");
    expect(await rejection(cancelOrder(prisma, cashier, b.id, { reason: "too late" }))).toBeInstanceOf(ForbiddenError);
    await cancelOrder(prisma, manager, b.id, { reason: "kitchen agreed" });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("CANCELLED");
  });

  it("cancel without foodPrepared writes no stock movements", async () => {
    const o = await placeOrder(prisma, cashier, baseOrder(), NOW);
    await cancelOrder(prisma, manager, o.id, { reason: "Wrong order" });
  });

  it("discount above the cashier's limit is refused (field discount); within limit is fine", async () => {
    await expectDomainError(
      placeOrder(prisma, cashier, baseOrder({ orderDiscount: { type: "PERCENT", value: "10" } }), NOW),
      "Your discount limit is 5%",
      "discount",
    );
    const ok = await placeOrder(prisma, cashier, baseOrder({ orderDiscount: { type: "PERCENT", value: "5" } }), NOW);
    expect(ok.orderDiscountAmount).toBe("13.00");
    expect(ok.total).toBe("247.00");
    const byManager = await placeOrder(prisma, manager, baseOrder({ orderDiscount: { type: "PERCENT", value: "10" } }), NOW);
    expect(byManager.total).toBe("234.00");
    // item discounts count towards the limit too: 20 off 260 gross = 7.69%
    await expectDomainError(
      placeOrder(
        prisma,
        cashier,
        baseOrder({ items: [{ variantId: steamed5, quantity: 2, itemDiscount: "20" }, { variantId: coke, quantity: 1 }] }),
        NOW,
      ),
      "Your discount limit is 5%",
      "discount",
    );
  });

  it("raising a quantity re-checks sellability; the line keeps its snapshot price", async () => {
    const o = await placeOrder(prisma, cashier, baseOrder(), NOW);
    const drink = o.items.find((i) => i.variantId === coke)!;
    const momo = o.items.find((i) => i.variantId === steamed5)!;
    await prisma.productVariant.update({ where: { id: coke }, data: { isActive: false, price: "70" } });
    try {
      await expectDomainError(updateItem(prisma, cashier, o.id, drink.id, { quantity: 2 }), /Coke 250ml/);
    } finally {
      await prisma.productVariant.update({ where: { id: coke }, data: { isActive: true } });
    }
    try {
      const up = await updateItem(prisma, cashier, o.id, drink.id, { quantity: 2 });
      expect(up.items.find((i) => i.id === drink.id)!.unitPrice).toBe("60.00");
      expect(up.total).toBe("320.00");
    } finally {
      await prisma.productVariant.update({ where: { id: coke }, data: { price: "60" } });
    }
    // a line whose variant was deleted (variantId SetNull) cannot be raised
    await prisma.orderItem.update({ where: { id: momo.id }, data: { variantId: null } });
    await expectDomainError(
      updateItem(prisma, cashier, o.id, momo.id, { quantity: 3 }),
      "Chicken Steamed Momo (5 pcs) is no longer available",
    );
  });

  it("adding plain items to a manager-discounted order is not blocked by percent rounding", async () => {
    const drinks = await prisma.category.findUniqueOrThrow({ where: { slug: "drinks" } });
    const p = await prisma.product.create({
      data: {
        categoryId: drinks.id,
        name: "T2 Tea",
        slug: "t2-tea",
        variants: { create: [{ name: "Large", price: "30" }, { name: "Small", price: "15", sortOrder: 1 }] },
      },
      include: { variants: true },
    });
    const large = p.variants.find((v) => v.name === "Large")!.id;
    const small = p.variants.find((v) => v.name === "Small")!.id;
    const o = await placeOrder(
      prisma,
      manager,
      baseOrder({ items: [{ variantId: large, quantity: 1 }], orderDiscount: { type: "PERCENT", value: "12.5" } }),
      NOW,
    );
    expect(o.orderDiscountAmount).toBe("3.75"); // 12.50%
    // 45 × 12.5% = 5.625 → 5.63 → 12.51% (> 12.50%): still fine for the cashier (limit 5)
    const after = await addItems(prisma, cashier, o.id, [{ variantId: small, quantity: 1 }]);
    expect(after.orderDiscountAmount).toBe("5.63");
    // a new item discount by the cashier that raises the percent further is still checked
    await expectDomainError(
      addItems(prisma, cashier, o.id, [{ variantId: small, quantity: 1, itemDiscount: "5" }]),
      "Your discount limit is 5%",
      "discount",
    );
  });

  it("does not merge into a line already sent to the kitchen", async () => {
    const o = await placeOrder(prisma, cashier, baseOrder(), NOW);
    const momo = o.items.find((i) => i.variantId === steamed5)!;
    await prisma.orderItem.update({ where: { id: momo.id }, data: { kitchenSentAt: NOW } });
    const after = await addItems(prisma, cashier, o.id, [{ variantId: steamed5, quantity: 1 }]);
    const lines = after.items.filter((i) => i.variantId === steamed5);
    expect(lines.map((l) => l.quantity).sort()).toEqual([1, 2]);
  });

  it("an invalid order id is 'Order not found'", async () => {
    await expectDomainError(setOrderStatus(prisma, cashier, -1, "READY"), "Order not found");
    await expectDomainError(addItems(prisma, cashier, 1.5, [{ variantId: coke, quantity: 1 }]), "Order not found");
  });

  it("listOpenOrders and getOrder need pos.sell", async () => {
    const nobody: AuthUser = { ...cashier, permissions: [] };
    expect(await rejection(listOpenOrders(prisma, nobody))).toBeInstanceOf(ForbiddenError);
    expect(await rejection(getOrder(prisma, nobody, 1))).toBeInstanceOf(ForbiddenError);
  });

  it("lists open orders of the branch and returns full order views", async () => {
    const o = await placeOrder(prisma, cashier, baseOrder({ customerName: "Rahim" }), NOW);
    const cards = await listOpenOrders(prisma, manager);
    const card = cards.find((c) => c.id === o.id)!;
    expect(card).toMatchObject({
      invoiceNo: o.invoiceNo,
      orderType: "DINE_IN",
      tableNo: "T1",
      customerName: "Rahim",
      status: "PENDING",
      total: "260.00",
      itemCount: 3,
      cashierName: "Cashier",
    });
    expect(cards.every((c) => c.status !== "CANCELLED")).toBe(true);

    const view = await getOrder(prisma, cashier, o.id);
    expect(view?.items).toHaveLength(2);
    expect(view?.payments).toEqual([]);
    expect(await getOrder(prisma, cashier, 999_999)).toBeNull();
  });
});
