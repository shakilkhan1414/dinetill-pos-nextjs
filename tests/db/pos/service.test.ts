import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthUser } from "@/lib/auth/login";
import { prisma } from "@/lib/db";
import { ForbiddenError, loadAuthUser } from "@/lib/rbac/check";
import { createModifierGroup, deleteModifierGroup, listModifierGroups, updateModifierGroup } from "@/server/catalog/modifiers";
import { GROUP_NAME_TAKEN } from "@/server/catalog/schemas";
import { createCustomer, deleteCustomer, getCustomer, listCustomers, searchCustomers, updateCustomer } from "@/server/customers/customers";
import { CUSTOMER_MISSING, PHONE_TAKEN } from "@/server/customers/schemas";
import { DomainError } from "@/server/errors";
import { getKitchenBoard, setKitchenItemDone, setKitchenStatus } from "@/server/kitchen/kitchen";
import { refundOrder } from "@/server/orders/refunds";
import { addItems, cancelOrder, getOrder, placeOrder, removeItem, updateItem, updateOrderDetails } from "@/server/pos/orders";
import { payOrder } from "@/server/pos/payments";
import type { PlaceOrderInput } from "@/server/pos/schemas";
import { openShift } from "@/server/pos/shifts";
import { updateSettings } from "@/server/settings/settings";
import { changeStock, countLowStock, listMovements, listStock, setStockTracking } from "@/server/stock/stock";
import { STOCK_NOT_COUNTED } from "@/server/stock/schemas";
import { createTable, createTables, deleteTable, listFloor, listTables, updateTable } from "@/server/tables/tables";
import { TABLE_BUSY, TABLE_NAME_TAKEN } from "@/server/tables/schemas";
import { canSell } from "../fixtures/actors";
import { resetTestDb } from "../reset";

/** Dine-in, delivery, add-ons, stock, customers and the kitchen screen, end to end against the database. */

const NOW = new Date("2033-05-10T06:00:00Z");

let admin: AuthUser;
let manager: AuthUser;
let cashier: AuthUser;
let cook: AuthUser;
let wings: number;
let coke: number;
let sprite: number;
let burger: number;

const user = async (username: string) => (await loadAuthUser((await prisma.user.findUniqueOrThrow({ where: { username } })).id, prisma))!;
const variant = async (slug: string) => (await prisma.productVariant.findFirstOrThrow({ where: { product: { slug } }, orderBy: { sortOrder: "asc" } })).id;
const rejection = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);
async function refused(p: Promise<unknown>, message: string | RegExp) {
  const e = await rejection(p);
  expect(e).toBeInstanceOf(DomainError);
  expect((e as DomainError).message).toMatch(message instanceof RegExp ? message : new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
}
const order = (extra: Partial<PlaceOrderInput> = {}): PlaceOrderInput => ({ idempotencyKey: randomUUID(), orderType: "TAKEAWAY", items: [{ variantId: coke, quantity: 1 }], ...extra });
const place = (extra: Partial<PlaceOrderInput> = {}, who = cashier) => placeOrder(prisma, who, order(extra), NOW);
const payCash = (id: number, amount: string) => payOrder(prisma, cashier, { orderId: id, paymentIdempotencyKey: randomUUID(), tenders: [{ method: "CASH", amount }] }, NOW);
const stockOf = async (id: number) => (await prisma.productVariant.findUniqueOrThrow({ where: { id } })).stockQty;
const option = async (group: string, name: string) => (await prisma.modifierOption.findFirstOrThrow({ where: { name, group: { name: group } } })).id;

beforeAll(async () => {
  await resetTestDb();
  [admin, manager, cashier, cook] = await Promise.all(["admin", "manager", "cashier", "kitchen"].map(user));
  wings = (await prisma.productVariant.findFirstOrThrow({ where: { name: "5 pcs", product: { slug: "crispy-chicken-wings" } } })).id;
  coke = await variant("coke-250ml");
  sprite = await variant("sprite-250ml");
  burger = (await prisma.productVariant.findFirstOrThrow({ where: { product: { category: { slug: "burgers" } } }, orderBy: { id: "asc" } })).id;
  const registerId = (await prisma.cashRegister.findFirstOrThrow({ where: { name: "Counter 1" } })).id;
  await openShift(prisma, cashier, { registerId, openingBalance: "0" });
});
afterAll(async () => {
  await resetTestDb();
});

describe("add-ons", () => {
  it("adds the option prices to the unit price and keeps the choice and note on the line", async () => {
    const base = (await prisma.productVariant.findUniqueOrThrow({ where: { id: burger } })).price;
    const modifierIds = [await option("Burger extras", "Extra cheese"), await option("Leave out", "No onion")];
    const o = await place({ items: [{ variantId: burger, quantity: 2, modifierIds, note: "  cut in half " }] });
    expect(o.items[0].unitPrice).toBe(base.plus(30).toFixed(2));
    expect(o.items[0].modifiers.map((m) => [m.name, m.price])).toEqual([["Extra cheese", "30.00"], ["No onion", "0.00"]]);
    expect(o.items[0].note).toBe("cut in half");
    expect(o.total).toBe(base.plus(30).times(2).toFixed(2));
  });

  it("the same item with other add-ons or another note stays a separate line; identical ones merge", async () => {
    const cheese = await option("Burger extras", "Extra cheese");
    const o = await place({ items: [{ variantId: burger, quantity: 1, modifierIds: [cheese] }] });
    await addItems(prisma, cashier, o.id, [{ variantId: burger, quantity: 1, modifierIds: [cheese] }]);
    const after = await addItems(prisma, cashier, o.id, [{ variantId: burger, quantity: 1 }, { variantId: burger, quantity: 1, note: "well done" }]);
    expect(after.items.map((i) => [i.quantity, i.modifiers.length, i.note])).toEqual([[2, 1, null], [1, 0, null], [1, 0, "well done"]]);
  });

  it("refuses an option of another product, and too many or too few choices", async () => {
    await refused(place({ items: [{ variantId: coke, quantity: 1, modifierIds: [await option("Burger extras", "Extra cheese")] }] }), /Coke/);
    await createModifierGroup(prisma, manager, { name: "Size of cup", minSelect: 1, maxSelect: 1, sortOrder: 0, isActive: true, options: [{ name: "Small", price: "0", isActive: true }, { name: "Large", price: "15", isActive: true }] });
    const group = await prisma.modifierGroup.findUniqueOrThrow({ where: { name: "Size of cup" }, include: { options: true } });
    const productId = (await prisma.productVariant.findUniqueOrThrow({ where: { id: coke } })).productId;
    await prisma.productModifierGroup.create({ data: { productId, groupId: group.id } });
    await refused(place(), /Size of cup/);
    await refused(place({ items: [{ variantId: coke, quantity: 1, modifierIds: group.options.map((x) => x.id) }] }), /Size of cup/);
    const large = group.options.find((x) => x.name === "Large")!.id;
    expect((await place({ items: [{ variantId: coke, quantity: 1, modifierIds: [large] }] })).total).toBe("75.00");

    // Editing: rename, reprice, drop one, add one. Past orders keep their copy.
    await refused(createModifierGroup(prisma, manager, { name: "Size of cup", minSelect: 0, maxSelect: 1, sortOrder: 0, isActive: true, options: [{ name: "x", price: "0", isActive: true }] }), GROUP_NAME_TAKEN);
    await updateModifierGroup(prisma, manager, group.id, { name: "Cup", minSelect: 0, maxSelect: 1, sortOrder: 0, isActive: true, options: [{ id: large, name: "Jumbo", price: "20", isActive: true }, { name: "Mini", price: "0", isActive: true }] });
    const row = (await listModifierGroups(prisma, manager)).find((g) => g.id === group.id)!;
    expect(row).toMatchObject({ name: "Cup", products: ["Coke 250ml"] });
    expect(row.options.map((x) => [x.name, x.price])).toEqual([["Jumbo", "20.00"], ["Mini", "0.00"]]);
    await deleteModifierGroup(prisma, manager, group.id);
    expect((await place()).total).toBe("60.00");
    expect(await rejection(listModifierGroups(prisma, cashier))).toBeInstanceOf(ForbiddenError);
  });
});

describe("tables", () => {
  it("creates one or many, refuses duplicate names, and the till sees active ones only", async () => {
    await createTables(prisma, manager, { area: "Garden", prefix: "G", from: 1, count: 3, seats: 2 });
    await createTable(prisma, manager, { name: "VIP", area: "Garden", seats: 8, sortOrder: 9, isActive: false });
    await refused(createTable(prisma, manager, { name: "G2", area: "Garden", seats: 2, sortOrder: 0, isActive: true }), TABLE_NAME_TAKEN);
    await refused(createTables(prisma, manager, { area: "Garden", prefix: "G", from: 3, count: 2, seats: 2 }), "Table G3 already exists");
    const garden = (await listFloor(prisma, cashier)).filter((t) => t.area === "Garden").map((t) => t.name);
    expect(garden).toEqual(["G1", "G2", "G3"]);
    expect(await rejection(listTables(prisma, cashier))).toBeInstanceOf(ForbiddenError);
  });

  it("an order takes its table's name, blocks deleting it, can move, and leaves history when the table goes", async () => {
    const [g1, g2] = await Promise.all(["G1", "G2"].map((name) => prisma.diningTable.findFirstOrThrow({ where: { name } })));
    const o = await place({ orderType: "DINE_IN", tableId: g1.id });
    expect(o).toMatchObject({ tableId: g1.id, tableNo: "G1" });
    expect((await listTables(prisma, manager)).find((t) => t.id === g1.id)).toMatchObject({ openOrders: 1, openTotal: "60.00" });
    await refused(deleteTable(prisma, manager, g1.id), TABLE_BUSY);
    await refused(updateTable(prisma, manager, g1.id, { name: "G1", area: "Garden", seats: 2, sortOrder: 1, isActive: false }), TABLE_BUSY);
    expect(await updateOrderDetails(prisma, cashier, o.id, { orderType: "DINE_IN", tableId: g2.id })).toMatchObject({ tableNo: "G2" });
    await deleteTable(prisma, manager, g1.id);
    await payCash(o.id, "60");
    await deleteTable(prisma, manager, g2.id);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).toMatchObject({ tableId: null, tableNo: "G2" });
    await refused(place({ orderType: "DINE_IN", tableId: g2.id }), /table/i);
  });
});

describe("charges by order type", () => {
  it("service charge on dine-in only, delivery fee on delivery only, and changing the type re-prices", async () => {
    await updateSettings(prisma, admin, { serviceChargeRate: "10", deliveryCharge: "50" });
    try {
      const items = [{ variantId: wings, quantity: 2 }];
      const dine = await place({ orderType: "DINE_IN", tableNo: "5", items });
      expect(dine).toMatchObject({ serviceCharge: "20.00", deliveryCharge: "0.00", total: "220.00" });
      expect(await place({ items })).toMatchObject({ serviceCharge: "0.00", total: "200.00" });
      const contact = { customerPhone: "01711 223344", deliveryAddress: "House 1, Dhaka" };
      const delivery = await place({ orderType: "DELIVERY", items, ...contact });
      expect(delivery).toMatchObject({ deliveryCharge: "50.00", serviceCharge: "0.00", total: "250.00", customerPhone: "01711223344" });
      expect((await place({ orderType: "DELIVERY", items, ...contact, deliveryCharge: "0" })).total).toBe("200.00");
      expect(await rejection(place({ orderType: "DELIVERY", items }))).toBeTruthy();
      expect((await updateOrderDetails(prisma, cashier, dine.id, { orderType: "TAKEAWAY" })).total).toBe("200.00");
      const paid = await payCash(delivery.id, "250");
      expect(paid.order).toMatchObject({ paymentStatus: "PAID", total: "250.00" });
    } finally {
      await updateSettings(prisma, admin, { serviceChargeRate: "0", deliveryCharge: "0" });
    }
  });
});

describe("stock", () => {
  it("orders take counted items off, edits and cancels put them back, a refund does not", async () => {
    const start = await stockOf(sprite);
    const o = await place({ items: [{ variantId: sprite, quantity: 3 }, { variantId: coke, quantity: 1 }] });
    expect(await stockOf(sprite)).toBe(start - 3);
    const line = o.items.find((i) => i.variantId === sprite)!;
    await updateItem(prisma, cashier, o.id, line.id, { quantity: 5 });
    expect(await stockOf(sprite)).toBe(start - 5);
    await updateItem(prisma, cashier, o.id, line.id, { quantity: 1 });
    expect(await stockOf(sprite)).toBe(start - 1);
    await removeItem(prisma, cashier, o.id, line.id);
    expect(await stockOf(sprite)).toBe(start);
    await addItems(prisma, cashier, o.id, [{ variantId: sprite, quantity: 2 }]);
    await cancelOrder(prisma, cashier, o.id, {}, NOW);
    expect(await stockOf(sprite)).toBe(start);

    const sold = await place({ items: [{ variantId: sprite, quantity: 1 }] });
    const paid = await payCash(sold.id, "500");
    await refundOrder(prisma, canSell({ ...manager, id: cashier.id }), { orderId: sold.id, idempotencyKey: randomUUID(), items: [{ orderItemId: paid.order.items[0].id, quantity: 1 }], method: "CASH", reason: "Wrong drink" }, NOW);
    expect(await stockOf(sprite)).toBe(start - 1);
  });

  it("never sells more than there is, even from two tills at once", async () => {
    await changeStock(prisma, manager, { variantId: sprite, action: "COUNT", quantity: 1, idempotencyKey: randomUUID() });
    await refused(place({ items: [{ variantId: sprite, quantity: 2 }] }), "Only 1 of Sprite 250ml");
    const both = await Promise.allSettled([place({ items: [{ variantId: sprite, quantity: 1 }] }), place({ items: [{ variantId: sprite, quantity: 1 }] })]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await stockOf(sprite)).toBe(0);
    await refused(place({ items: [{ variantId: sprite, quantity: 1 }] }), /sold out/);
    expect((await countLowStock(prisma, manager))!.out).toBe(1);
    expect(await countLowStock(prisma, cashier)).toBeNull();
  });

  it("delivery, waste and count write the ledger once per request", async () => {
    const key = randomUUID();
    for (let i = 0; i < 2; i++) await changeStock(prisma, manager, { variantId: sprite, action: "RECEIVE", quantity: 24, note: "Weekly", idempotencyKey: key });
    expect(await stockOf(sprite)).toBe(24);
    await changeStock(prisma, manager, { variantId: sprite, action: "WASTE", quantity: 2, idempotencyKey: randomUUID() });
    await refused(changeStock(prisma, manager, { variantId: sprite, action: "WASTE", quantity: 99, idempotencyKey: randomUUID() }), "Only 22");
    await changeStock(prisma, manager, { variantId: sprite, action: "COUNT", quantity: 20, idempotencyKey: randomUUID() });
    const rows = await listMovements(prisma, manager, sprite);
    expect(rows.slice(0, 3).map((r) => [r.type, r.quantity, r.balance])).toEqual([["ADJUST", -2, 20], ["WASTE", -2, 22], ["RECEIVE", 24, 24]]);
    await refused(changeStock(prisma, manager, { variantId: coke, action: "RECEIVE", quantity: 1, idempotencyKey: randomUUID() }), STOCK_NOT_COUNTED);
    await setStockTracking(prisma, manager, { variantId: coke, trackStock: true, lowStockAt: 3 });
    expect((await listStock(prisma, manager)).find((r) => r.variantId === coke)).toMatchObject({ trackStock: true, lowStockAt: 3, quantity: 0 });
    await setStockTracking(prisma, manager, { variantId: coke, trackStock: false, lowStockAt: 0 });
    expect(await rejection(changeStock(prisma, cashier, { variantId: sprite, action: "RECEIVE", quantity: 1, idempotencyKey: randomUUID() }))).toBeInstanceOf(ForbiddenError);
  });
});

describe("customers", () => {
  it("one per phone number, found by name or number, with totals net of refunds", async () => {
    const c = await createCustomer(prisma, cashier, { name: " Mina  Das ", phone: "+880 1811-000111", address: "Road 2" });
    expect(c).toMatchObject({ name: "Mina Das" });
    await refused(createCustomer(prisma, cashier, { name: "Other", phone: "01811000111" }), PHONE_TAKEN);
    expect((await searchCustomers(prisma, cashier, "0111")).map((x) => x.id)).toContain(c.id);
    expect((await searchCustomers(prisma, cashier, "mina")).map((x) => x.id)).toEqual([c.id]);

    const o = await place({ customerId: c.id });
    expect(o).toMatchObject({ customerId: c.id, customerName: "Mina Das", customerPhone: c.phone });
    await payCash(o.id, "60");
    expect((await listCustomers(prisma, manager, { search: "mina" })).rows[0]).toMatchObject({ orders: 1, spent: "60.00" });
    expect((await getCustomer(prisma, manager, c.id)).favourites).toEqual([{ name: "Coke 250ml", quantity: 1 }]);
    await updateCustomer(prisma, manager, c.id, { name: "Mina D", phone: c.phone });
    expect((await getCustomer(prisma, manager, c.id)).address).toBeNull();
    expect(await rejection(listCustomers(prisma, cashier))).toBeInstanceOf(ForbiddenError);

    await deleteCustomer(prisma, manager, c.id);
    await refused(getCustomer(prisma, manager, c.id), CUSTOMER_MISSING);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).toMatchObject({ customerId: null, customerName: "Mina Das" });
  });

  it("another branch's customer cannot be used", async () => {
    const branch = await prisma.branch.create({ data: { code: "SVC2", name: "Second" } });
    const foreign = await prisma.customer.create({ data: { branchId: branch.id, name: "Far", phone: "01999999999" } });
    await refused(place({ customerId: foreign.id }), /customer/i);
    await refused(getCustomer(prisma, manager, foreign.id), CUSTOMER_MISSING);
  });
});

describe("kitchen", () => {
  const ticket = async (id: number) => (await getKitchenBoard(prisma, cook, NOW)).active.find((t) => t.id === id);

  it("a paid takeaway still reaches the kitchen, with add-ons and notes", async () => {
    const o = await place({ items: [{ variantId: burger, quantity: 1, modifierIds: [await option("Leave out", "No onion")], note: "for a child" }] });
    await payCash(o.id, "2000");
    const t = (await ticket(o.id))!;
    expect(t).toMatchObject({ kitchenStatus: "NEW", paid: true });
    expect(t.items[0]).toMatchObject({ note: "for a child", done: false });
    expect(t.items[0].modifiers.map((m) => m.name)).toEqual(["No onion"]);
    await setKitchenStatus(prisma, cook, o.id, "DONE", NOW);
    expect(await ticket(o.id)).toBeUndefined();
    expect((await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("COMPLETED");
  });

  it("ticking items moves the ticket and the open order; items added later bring it back", async () => {
    const o = await place({ orderType: "DINE_IN", tableNo: "7", items: [{ variantId: burger, quantity: 1 }, { variantId: wings, quantity: 1 }] });
    await setKitchenItemDone(prisma, cook, o.id, o.items[0].id, true, NOW);
    expect((await ticket(o.id))!.kitchenStatus).toBe("PREPARING");
    expect((await getOrder(prisma, cashier, o.id))!.status).toBe("PREPARING");
    await setKitchenItemDone(prisma, cook, o.id, o.items[1].id, true, NOW);
    expect((await ticket(o.id))!.kitchenStatus).toBe("READY");
    expect((await getOrder(prisma, cashier, o.id))!.status).toBe("READY");
    await addItems(prisma, cashier, o.id, [{ variantId: coke, quantity: 1 }]);
    const t = (await ticket(o.id))!;
    expect(t.kitchenStatus).not.toBe("READY");
    expect(t.items.filter((i) => !i.done).map((i) => i.name)).toEqual(["Coke 250ml"]);
  });

  it("cancelled orders leave the board; only kitchen users see it", async () => {
    const o = await place();
    await cancelOrder(prisma, cashier, o.id, {}, NOW);
    expect(await ticket(o.id)).toBeUndefined();
    expect(await rejection(getKitchenBoard(prisma, cashier, NOW))).toBeInstanceOf(ForbiddenError);
    expect(await rejection(placeOrder(prisma, cook, order(), NOW))).toBeInstanceOf(ForbiddenError);
  });
});
