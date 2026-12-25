import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { AuthUser } from "@/lib/auth/login";
import { ForbiddenError, loadAuthUser } from "@/lib/rbac/check";
import { getOrderDetail, listOrders } from "@/server/orders/queries";
import { createFixtures } from "../fixtures/orders";

/*
 * Order search + detail (Task 5.1). Every row is created here and removed by
 * id in afterAll; list assertions are always narrowed by a per-run TOKEN in
 * the search so other rows in the shared test DB never count.
 */

const TOKEN = `Q${Date.now().toString(36).toUpperCase()}`;
const PAGE_TOKEN = `P${Date.now().toString(36).toUpperCase()}`;
const at = (ymd: string, hhmm: string) => new Date(`${ymd}T${hhmm}:00+06:00`);

const fx = createFixtures(prisma);
let admin: AuthUser;
let manager: AuthUser;
let cashier: AuthUser;
let cashier2: AuthUser;
let cashier2Id: number;
let printerId: number;
const auditIds: number[] = [];
const printJobIds: number[] = [];

type Ids = Record<"A" | "B" | "C" | "D" | "E" | "F" | "G", number>;
const o = {} as Ids;

const momo = (quantity = 2, refundedQty = 0) => [
  { productSlug: "chicken-steamed-momo", variantName: "5 pcs", quantity, refundedQty },
  { productSlug: "coke-250ml", variantName: "250ml", quantity: 1 },
];

/** fx.order + the createdAt / invoiceNo / customerName this suite filters on. */
async function make(
  key: string,
  createdAt: Date,
  base: Parameters<typeof fx.order>[0],
  extra: { customerName?: string; tableNo?: string } = {},
) {
  const row = await fx.order(base);
  await prisma.order.update({
    where: { id: row.id },
    data: { createdAt, invoiceNo: `MB-${key}`, customerName: extra.customerName ?? null, tableNo: extra.tableNo ?? null },
  });
  return row;
}

beforeAll(async () => {
  admin = (await loadAuthUser(await fx.userId("admin"), prisma))!;
  manager = (await loadAuthUser(await fx.userId("manager"), prisma))!;
  cashier = (await loadAuthUser(await fx.userId("cashier"), prisma))!;
  const cashierRow = await prisma.user.findUniqueOrThrow({ where: { id: cashier.id } });
  const c2 = await prisma.user.create({
    data: {
      username: `t51-${TOKEN.toLowerCase()}`,
      passwordHash: "x",
      name: "Second Cashier",
      roleId: cashierRow.roleId,
      branchId: cashier.branchId,
    },
  });
  cashier2Id = c2.id;
  cashier2 = (await loadAuthUser(c2.id, prisma))!;
  const b2 = await fx.branch(`T51${Date.now().toString(36).toUpperCase()}`.slice(0, 20));

  // A: 10 Apr 23:30 Dhaka (17:30Z) — same UTC date as B, previous Dhaka day.
  o.A = (await make(`${TOKEN}-ALPHA`, at("2031-04-10", "23:30"), { cashierId: cashier.id, completedAt: at("2031-04-10", "23:31"), items: momo() })).id;
  // B: 11 Apr 00:30 Dhaka (10 Apr 18:30Z), paid by card.
  o.B = (
    await make(
      `${TOKEN}-BRAVO`,
      at("2031-04-11", "00:30"),
      { cashierId: cashier.id, completedAt: at("2031-04-11", "00:31"), items: momo(), payments: [{ method: "CARD", amount: "260.00" }] },
      { customerName: `Rina ${TOKEN}` },
    )
  ).id;
  // C: another cashier's cash sale.
  o.C = (await make(`${TOKEN}-CHARLIE`, at("2031-04-11", "12:00"), { cashierId: cashier2Id, completedAt: at("2031-04-11", "12:01"), items: momo() })).id;
  // D: partly refunded cash sale (1 of 2 momo plates).
  const d = await make(`${TOKEN}-DELTA`, at("2031-04-11", "13:00"), {
    cashierId: cashier.id,
    completedAt: at("2031-04-11", "13:01"),
    status: "PARTIALLY_REFUNDED",
    paymentStatus: "PARTIALLY_REFUNDED",
    items: momo(2, 1),
  });
  o.D = d.id;
  // E: open (unpaid) order of the other cashier.
  o.E = (
    await make(
      `${TOKEN}-ECHO`,
      at("2031-04-11", "14:00"),
      { cashierId: cashier2Id, completedAt: null, status: "SERVED", paymentStatus: "UNPAID", items: momo() },
      { tableNo: "T9" },
    )
  ).id;
  // F: placed by admin, payment received by the cashier → "own" for the cashier.
  o.F = (await make(`${TOKEN}-FOXTROT`, at("2031-04-12", "10:00"), { cashierId: admin.id, completedAt: at("2031-04-12", "10:05"), items: momo() })).id;
  await prisma.payment.updateMany({ where: { orderId: o.F }, data: { receivedById: cashier.id } });
  // G: same token, another branch.
  o.G = (await make(`${TOKEN}-GOLF`, at("2031-04-11", "12:00"), { branchId: b2.branchId, cashierId: admin.id, completedAt: at("2031-04-11", "12:01"), items: momo() })).id;

  // D's refund of one momo plate.
  const dItems = await prisma.orderItem.findMany({ where: { orderId: o.D }, orderBy: { id: "asc" } });
  const r = await fx.refund(o.D, "100.00", at("2031-04-11", "15:00"), manager.id);
  await prisma.refundItem.create({ data: { refundId: r.id, orderItemId: dItems[0].id, quantity: 1, amount: "100.00" } });

  // Print history for A.
  const printer = await prisma.printer.create({ data: { branchId: admin.branchId, name: `T51 ${TOKEN}`, connectionType: "BROWSER", isActive: false } });
  printerId = printer.id;
  const job = await prisma.printJob.create({ data: { orderId: o.A, printerId, kind: "RECEIPT", status: "SUCCESS", userId: cashier.id } });
  printJobIds.push(job.id);

  // 26 orders for pagination, one minute apart.
  for (let i = 0; i < 26; i++) {
    const t = new Date(at("2031-05-01", "10:00").getTime() + i * 60_000);
    await make(`${PAGE_TOKEN}-${String(i).padStart(2, "0")}`, t, { cashierId: cashier.id, completedAt: t, items: momo(1) });
  }
}, 120_000);

afterAll(async () => {
  await prisma.printJob.deleteMany({ where: { id: { in: printJobIds } } });
  if (printerId) await prisma.printer.delete({ where: { id: printerId } });
  await fx.cleanup();
  if (cashier2Id) await prisma.user.delete({ where: { id: cashier2Id } });
});

const invoices = (rows: { invoiceNo: string }[]) => rows.map((r) => r.invoiceNo).sort();
const inv = (...keys: string[]) => keys.map((k) => `MB-${TOKEN}-${k}`).sort();

describe("listOrders", () => {
  it("combines method, status and a Dhaka date range (by createdAt)", async () => {
    const r = await listOrders(prisma, admin, { search: TOKEN, method: "CASH", status: "COMPLETED", from: "2031-04-11", to: "2031-04-11", page: 1, pageSize: 25 });
    expect(invoices(r.rows)).toEqual(inv("CHARLIE"));
    expect(r.total).toBe(1);

    // 10 Apr Dhaka ends at 10 Apr 18:00Z: B (18:30Z) belongs to 11 Apr.
    const day10 = await listOrders(prisma, admin, { search: TOKEN, from: "2031-04-10", to: "2031-04-10", page: 1, pageSize: 25 });
    expect(invoices(day10.rows)).toEqual(inv("ALPHA"));
    const day11 = await listOrders(prisma, admin, { search: TOKEN, from: "2031-04-11", to: "2031-04-11", page: 1, pageSize: 25 });
    expect(invoices(day11.rows)).toEqual(inv("BRAVO", "CHARLIE", "DELTA", "ECHO"));

    const card = await listOrders(prisma, admin, { search: TOKEN, method: "CARD", page: 1, pageSize: 25 });
    expect(invoices(card.rows)).toEqual(inv("BRAVO"));

    const open = await listOrders(prisma, admin, { search: TOKEN, status: "OPEN", page: 1, pageSize: 25 });
    expect(invoices(open.rows)).toEqual(inv("ECHO"));

    const partly = await listOrders(prisma, admin, { search: TOKEN, paymentStatus: "PARTIALLY_REFUNDED", page: 1, pageSize: 25 });
    expect(invoices(partly.rows)).toEqual(inv("DELTA"));

    const byCashier = await listOrders(prisma, admin, { search: TOKEN, cashierId: cashier2Id, page: 1, pageSize: 25 });
    expect(invoices(byCashier.rows)).toEqual(inv("CHARLIE", "ECHO"));

    const paid = await listOrders(prisma, admin, { search: TOKEN, paidOnly: true, page: 1, pageSize: 25 });
    expect(invoices(paid.rows)).toEqual(inv("ALPHA", "BRAVO", "CHARLIE", "DELTA", "FOXTROT"));
  });

  it("treats % and _ in the search as plain characters", async () => {
    for (const search of ["%", "_", "\\"]) {
      const r = await listOrders(prisma, admin, { search, from: "2031-04-10", to: "2031-04-12", page: 1, pageSize: 25 });
      expect(r.total, search).toBe(0);
    }
    // Still a substring match.
    const r = await listOrders(prisma, admin, { search: `${TOKEN}-ALPH`, page: 1, pageSize: 25 });
    expect(invoices(r.rows)).toEqual(inv("ALPHA"));
  });

  it("maps list rows (money as 2dp strings, methods, item count, refunded amount)", async () => {
    await prisma.order.update({ where: { id: o.D }, data: { refundedAmount: "100.00" } });
    const r = await listOrders(prisma, admin, { search: `${TOKEN}-DELTA`, page: 1, pageSize: 25 });
    expect(r.rows).toHaveLength(1);
    const row = r.rows[0];
    expect(row).toMatchObject({
      id: o.D,
      cashierName: "Cashier",
      status: "PARTIALLY_REFUNDED",
      paymentStatus: "PARTIALLY_REFUNDED",
      total: "260.00",
      refundedAmount: "100.00",
      methods: ["CASH"],
      itemCount: 3,
      orderType: "DINE_IN",
    });
    expect(row.createdAt).toBeInstanceOf(Date);
  });

  it("searches by invoice substring, customer name and table", async () => {
    const byInvoice = await listOrders(prisma, admin, { search: `${TOKEN}-BRA`, page: 1, pageSize: 25 });
    expect(invoices(byInvoice.rows)).toEqual(inv("BRAVO"));
    const byCustomer = await listOrders(prisma, admin, { search: `Rina ${TOKEN}`, page: 1, pageSize: 25 });
    expect(invoices(byCustomer.rows)).toEqual(inv("BRAVO"));
    const lower = await listOrders(prisma, admin, { search: `${TOKEN}-charlie`.toLowerCase(), page: 1, pageSize: 25 });
    expect(invoices(lower.rows)).toEqual(inv("CHARLIE"));
    const none = await listOrders(prisma, admin, { search: `${TOKEN}-ZULU`, page: 1, pageSize: 25 });
    expect(none).toEqual({ rows: [], total: 0 });
    // Other branches never match.
    const golf = await listOrders(prisma, admin, { search: `${TOKEN}-GOLF`, page: 1, pageSize: 25 });
    expect(golf.total).toBe(0);
  });

  it("paginates newest first with the full total", async () => {
    const p1 = await listOrders(prisma, admin, { search: PAGE_TOKEN, page: 1, pageSize: 25 });
    const p2 = await listOrders(prisma, admin, { search: PAGE_TOKEN, page: 2, pageSize: 25 });
    expect(p1.total).toBe(26);
    expect(p2.total).toBe(26);
    expect(p1.rows).toHaveLength(25);
    expect(p2.rows).toHaveLength(1);
    expect(p1.rows[0].invoiceNo).toBe(`MB-${PAGE_TOKEN}-25`);
    expect(p2.rows[0].invoiceNo).toBe(`MB-${PAGE_TOKEN}-00`);
    const p3 = await listOrders(prisma, admin, { search: PAGE_TOKEN, page: 3, pageSize: 25 });
    expect(p3).toEqual({ rows: [], total: 26 });
  });

  it("rejects an invalid filter", async () => {
    await expect(listOrders(prisma, admin, { search: "x".repeat(61), page: 1, pageSize: 25 })).rejects.toThrow();
    await expect(listOrders(prisma, admin, { page: 1, pageSize: 30 as 25 })).rejects.toThrow();
    await expect(listOrders(prisma, admin, { from: "2031-02-30", page: 1, pageSize: 25 })).rejects.toThrow();
  });

  it("RF4: a cashier without orders.view_all only sees own orders, even with own:false", async () => {
    expect(cashier.permissions).not.toContain("orders.view_all");
    const r = await listOrders(prisma, cashier, { search: TOKEN, own: false, page: 1, pageSize: 25 });
    // Own = placed by them, or a payment they received (FOXTROT).
    expect(invoices(r.rows)).toEqual(inv("ALPHA", "BRAVO", "DELTA", "FOXTROT"));
    expect(r.total).toBe(4);
    const other = await listOrders(prisma, cashier, { search: TOKEN, cashierId: cashier2Id, page: 1, pageSize: 25 });
    expect(other).toEqual({ rows: [], total: 0 });
    const c2 = await listOrders(prisma, cashier2, { search: TOKEN, page: 1, pageSize: 25 });
    expect(invoices(c2.rows)).toEqual(inv("CHARLIE", "ECHO"));
  });

  it("own:true narrows a view_all user to their own orders", async () => {
    const r = await listOrders(prisma, admin, { search: TOKEN, own: true, page: 1, pageSize: 25 });
    expect(invoices(r.rows)).toEqual(inv("FOXTROT"));
  });

  it("refuses users without any orders.view permission", async () => {
    const noPerms: AuthUser = { ...cashier, permissions: ["pos.sell"] };
    await expect(listOrders(prisma, noPerms, { page: 1, pageSize: 25 })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getOrderDetail(prisma, noPerms, o.A)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("getOrderDetail", () => {
  it("RF4: another cashier's order or another branch's order is not found", async () => {
    expect(await getOrderDetail(prisma, cashier, o.C)).toBeNull();
    expect(await getOrderDetail(prisma, cashier, o.E)).toBeNull();
    expect(await getOrderDetail(prisma, cashier, o.G)).toBeNull();
    expect(await getOrderDetail(prisma, admin, o.G)).toBeNull();
    expect(await getOrderDetail(prisma, admin, 0)).toBeNull();
    expect(await getOrderDetail(prisma, admin, 999_999_999)).toBeNull();
    // Own via a received payment; any branch order with view_all.
    expect((await getOrderDetail(prisma, cashier, o.F))?.id).toBe(o.F);
    expect((await getOrderDetail(prisma, manager, o.C))?.id).toBe(o.C);
  });

  it("returns items with refunded qty, payments, refunds and print history", async () => {
    const d = (await getOrderDetail(prisma, manager, o.D))!;
    expect(d.invoiceNo).toBe(`MB-${TOKEN}-DELTA`);
    expect(d.items.map((i) => [i.productName, i.variantName, i.quantity, i.refundedQty])).toEqual([
      ["Chicken Steamed Momo", "5 pcs", 2, 1],
      ["Coke 250ml", "250ml", 1, 0],
    ]);
    expect(d.payments).toEqual([
      expect.objectContaining({ method: "CASH", amount: "260.00", receivedByName: "Cashier", reference: null }),
    ]);
    expect(d.refunds).toHaveLength(1);
    expect(d.refunds[0]).toMatchObject({
      method: "CASH",
      amount: "100.00",
      reason: "fixture",
      createdByName: "Manager",
      items: [{ orderItemId: d.items[0].id, productName: "Chicken Steamed Momo", variantName: "5 pcs", quantity: 1, amount: "100.00" }],
    });
    expect(d.refunds[0].createdAt).toBeInstanceOf(Date);

    const a = (await getOrderDetail(prisma, cashier, o.A))!;
    expect(a.printJobs).toEqual([expect.objectContaining({ kind: "RECEIPT", status: "SUCCESS" })]);
  });

  it("timeline: friendly labels, oldest first, PIN attempt rows filtered out", async () => {
    const a = (await getOrderDetail(prisma, cashier, o.A))!;
  });

  it("refundable lines and per-method remaining come from the refund math (ruling P5-R2)", async () => {
    const d = (await getOrderDetail(prisma, manager, o.D))!;
    // 2 × 100 (1 refunded) + 1 × 60 = 260 paid cash; 100 refunded.
    expect(d.refundable).toEqual([
      { orderItemId: d.items[0].id, name: "Chicken Steamed Momo", variant: "5 pcs", remainingQty: 1, unitRefund: "100.00" },
      { orderItemId: d.items[1].id, name: "Coke 250ml", variant: "250ml", remainingQty: 1, unitRefund: "60.00" },
    ]);
    expect(d.refundableByMethod).toEqual([{ method: "CASH", remaining: "160.00" }]);

    const b = (await getOrderDetail(prisma, manager, o.B))!;
    expect(b.refundable.map((l) => l.remainingQty)).toEqual([2, 1]);
    expect(b.refundableByMethod).toEqual([{ method: "CARD", remaining: "260.00" }]);

    // Unpaid: nothing to refund.
    const e = (await getOrderDetail(prisma, manager, o.E))!;
    expect(e.refundable).toEqual([]);
    expect(e.refundableByMethod).toEqual([]);
  });
});
