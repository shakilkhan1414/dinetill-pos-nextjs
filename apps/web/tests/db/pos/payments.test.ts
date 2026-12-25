import { randomUUID } from "node:crypto";
import Decimal from "decimal.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { dhakaDayRange } from "@/lib/dates";
import { loadAuthUser } from "@/lib/rbac/check";
import type { AuthUser } from "@/lib/auth/login";
import { getDashboard } from "@/server/analytics/dashboard";
import { DomainError } from "@/server/errors";
import { cancelOrder, placeOrder, setOrderStatus } from "@/server/pos/orders";
import { payOrder, type PayOrderInput } from "@/server/pos/payments";
import type { PlaceOrderInput } from "@/server/pos/schemas";
import { openShift } from "@/server/pos/shifts";
import { resetTestDb } from "../reset";

/** Far-future Dhaka days so invoice numbers / dashboard days are isolated. */
const NOW = new Date("2031-04-20T06:00:00Z");
const PAY_AT = new Date("2031-04-20T08:30:00Z");
const DASH_DAY = new Date("2031-04-22T06:00:00Z");

let admin: AuthUser;
let manager: AuthUser;
let cashier: AuthUser;
let steamed5: number; // Chicken Steamed Momo 5 pcs (100, recipe)
let soup: number; // Chicken Soup 1 bowl (120, no recipe)
let coke: number; // Coke 250ml (60, no recipe)
let cashierSession: number;
let managerSession: number;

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

async function expectDomainError(p: Promise<unknown>, message: string | RegExp, field?: string): Promise<DomainError> {
  const err = await rejection(p);
  expect(err).toBeInstanceOf(DomainError);
  if (typeof message === "string") expect((err as DomainError).message).toBe(message);
  else expect((err as DomainError).message).toMatch(message);
  if (field !== undefined) expect((err as DomainError).field).toBe(field);
  return err as DomainError;
}

/** 2 × Chicken Steamed 5 pcs + 1 Coke = 260. */
const order260 = (extra: Partial<PlaceOrderInput> = {}): PlaceOrderInput => ({
  idempotencyKey: randomUUID(),
  orderType: "DINE_IN",
  tableNo: "T9",
  items: [
    { variantId: steamed5, quantity: 2 },
    { variantId: coke, quantity: 1 },
  ],
  ...extra,
});

const pay = (orderId: number, extra: Partial<PayOrderInput> = {}): PayOrderInput => ({
  orderId,
  paymentIdempotencyKey: randomUUID(),
  tenders: [{ method: "CASH", amount: "300" }],
  ...extra,
});

async function counts(orderId: number) {
}

beforeAll(async () => {
  await resetTestDb();
  admin = await user("admin");
  manager = await user("manager");
  cashier = await user("cashier");
  steamed5 = await variantId("chicken-steamed-momo", "5 pcs");
  soup = await variantId("chicken-soup", "1 bowl");
  coke = await variantId("coke-250ml", "250ml");
  const registerId = (await prisma.cashRegister.findFirstOrThrow({ where: { name: "Counter 1" } })).id;
  cashierSession = (await openShift(prisma, cashier, { registerId, openingBalance: "500" })).id;
  // One OPEN shift per register: the manager works a second counter.
  const second = await prisma.cashRegister.create({ data: { branchId: manager.branchId, name: "Counter 2" } });
  managerSession = (await openShift(prisma, manager, { registerId: second.id, openingBalance: "0" })).id;
});

afterAll(async () => {
  // Restores the seeded state: drops orders, payments, stock movements,
  // register sessions/transactions and the Inventory/costPrice changes made here.
  await resetTestDb();
});

describe("payOrder — cash", () => {
  it("pays 260 with 300 cash: change 40, CASH 260, COMPLETED/PAID, register CASH_SALE on the payer's session", async () => {
    const placed = await placeOrder(prisma, cashier, order260(), NOW);
    const res = await payOrder(prisma, manager, pay(placed.id), PAY_AT);

    expect(res.changeAmount).toBe("40.00");
    expect(res.order.status).toBe("COMPLETED");
    expect(res.order.paymentStatus).toBe("PAID");
    expect(res.order.total).toBe("260.00");
    expect(res.order.paidAmount).toBe("300.00");
    expect(res.order.changeAmount).toBe("40.00");
    expect(res.order.payments.map((p) => [p.method, p.amount])).toEqual([["CASH", "260.00"]]);

    const row = await prisma.order.findUniqueOrThrow({ where: { id: placed.id }, include: { payments: true } });
    expect(row.completedAt?.toISOString()).toBe(PAY_AT.toISOString());
    expect(row.registerSessionId).toBe(managerSession);
    expect(row.cashierId).toBe(cashier.id);
    expect(row.payments).toHaveLength(1);
    expect(row.payments[0].receivedById).toBe(manager.id);
    expect(row.payments[0].receivedAt.toISOString()).toBe(PAY_AT.toISOString());

    const txns = await prisma.cashRegisterTransaction.findMany({ where: { orderId: placed.id } });
    expect(txns).toHaveLength(1);
    expect(txns[0]).toMatchObject({ type: "CASH_SALE", sessionId: managerSession, userId: manager.id });
    expect(txns[0].amount.toFixed(2)).toBe("260.00");

  });

  it("RF3: splits 320 as bKash 200 + cash 150 → bKash 200, cash 120, change 30, Σ = total", async () => {
    const placed = await placeOrder(
      prisma,
      cashier,
      order260({ items: [{ variantId: steamed5, quantity: 2 }, { variantId: soup, quantity: 1 }] }),
      NOW,
    );
    expect(placed.total).toBe("320.00");
    const res = await payOrder(
      prisma,
      cashier,
      pay(placed.id, {
        tenders: [
          { method: "BKASH", amount: "200", reference: "TX123" },
          { method: "CASH", amount: "150" },
        ],
      }),
      PAY_AT,
    );
    expect(res.changeAmount).toBe("30.00");
    expect(res.order.paidAmount).toBe("350.00");
    const payments = await prisma.payment.findMany({ where: { orderId: placed.id }, orderBy: { id: "asc" } });
    expect(payments.map((p) => [p.method, p.amount.toFixed(2), p.reference])).toEqual([
      ["BKASH", "200.00", "TX123"],
      ["CASH", "120.00", null],
    ]);
    const sum = payments.reduce((s, p) => s.plus(p.amount.toString()), new Decimal(0));
    expect(sum.toFixed(2)).toBe(res.order.total);
    const txn = await prisma.cashRegisterTransaction.findFirstOrThrow({ where: { orderId: placed.id } });
    expect(txn.amount.toFixed(2)).toBe("120.00");
    expect(txn.sessionId).toBe(cashierSession);
  });

  it("records no register transaction for a fully non-cash payment", async () => {
    const placed = await placeOrder(prisma, cashier, order260(), NOW);
    await payOrder(prisma, cashier, pay(placed.id, { tenders: [{ method: "CARD", amount: "260" }] }), PAY_AT);
    expect(await prisma.cashRegisterTransaction.count({ where: { orderId: placed.id } })).toBe(0);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: placed.id } });
    expect(row.registerSessionId).toBe(cashierSession);
  });

  it("rejects underpayment and non-cash overpayment without writing anything", async () => {
    const placed = await placeOrder(prisma, cashier, order260(), NOW);
    await expectDomainError(
      payOrder(prisma, cashier, pay(placed.id, { tenders: [{ method: "CASH", amount: "200" }] }), PAY_AT),
      "Amount paid is less than the total",
      "tenders",
    );
    await expectDomainError(
      payOrder(prisma, cashier, pay(placed.id, { tenders: [{ method: "BKASH", amount: "300" }] }), PAY_AT),
      /more than the amount due/,
      "tenders",
    );
    expect(await counts(placed.id)).toEqual({ payments: 0, movements: 0, registerTxns: 0, audits: 0 });
    const row = await prisma.order.findUniqueOrThrow({ where: { id: placed.id } });
    expect(row.paymentStatus).toBe("UNPAID");
  });
});

describe("payOrder — idempotency (RF1)", () => {

  it("concurrent double-pay with the same key (Promise.all) → exactly one payment set", async () => {
    const placed = await placeOrder(prisma, cashier, order260(), NOW);
    const input = pay(placed.id);
    const results = await Promise.all([
      payOrder(prisma, cashier, input, PAY_AT),
      payOrder(prisma, cashier, input, PAY_AT),
      payOrder(prisma, cashier, input, PAY_AT),
    ]);
    for (const r of results) {
      expect(r.order.paymentStatus).toBe("PAID");
      expect(r.changeAmount).toBe("40.00");
    }
    expect(await counts(placed.id)).toEqual({ payments: 1, movements: 6, registerTxns: 1, audits: 1 });
  });

  it("concurrent pays with different keys → one wins, the other is 'already paid'", async () => {
    const placed = await placeOrder(prisma, cashier, order260(), NOW);
    const settled = await Promise.allSettled([
      payOrder(prisma, cashier, pay(placed.id), PAY_AT),
      payOrder(prisma, manager, pay(placed.id), PAY_AT),
    ]);
    const ok = settled.filter((s) => s.status === "fulfilled");
    const bad = settled.filter((s): s is PromiseRejectedResult => s.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(bad[0].reason).toBeInstanceOf(DomainError);
    expect((bad[0].reason as DomainError).message).toBe("This order is already paid");
    expect(await counts(placed.id)).toEqual({ payments: 1, movements: 6, registerTxns: 1, audits: 1 });
  });

  it("refuses a key already used for another order", async () => {
    const a = await placeOrder(prisma, cashier, order260(), NOW);
    const b = await placeOrder(prisma, cashier, order260(), NOW);
    const input = pay(a.id);
    await payOrder(prisma, cashier, input, PAY_AT);
    await expectDomainError(payOrder(prisma, cashier, { ...input, orderId: b.id }, PAY_AT), /already used/);
    expect(await prisma.payment.count({ where: { orderId: b.id } })).toBe(0);
  });
});

describe("payOrder — stock and unit cost", () => {

  it("falls back to costPrice when every recipe ingredient has avgCost 0 (and reads soft-deleted variants)", async () => {
    await prisma.productVariant.update({ where: { id: steamed5 }, data: { costPrice: "41.25" } });
    const placed = await placeOrder(prisma, cashier, order260(), NOW);
    // Soft-delete Coke after placing: the cost snapshot must still read its costPrice.
    await prisma.productVariant.update({ where: { id: coke }, data: { deletedAt: new Date() } });
    try {
      await payOrder(prisma, cashier, pay(placed.id), PAY_AT);
    } finally {
      await prisma.productVariant.update({ where: { id: coke }, data: { deletedAt: null } });
    }
    const items = await prisma.orderItem.findMany({ where: { orderId: placed.id } });
    expect(items.find((i) => i.variantId === steamed5)!.unitCost.toFixed(2)).toBe("41.25");
    expect(items.find((i) => i.variantId === coke)!.unitCost.toFixed(2)).toBe("22.50");
  });
});

describe("payOrder — discount limit (RF4)", () => {
  const tenTimes = { type: "PERCENT" as const, value: "10" };

  it("cashier 10% above their 5% limit → DomainError on discount, nothing written", async () => {
    const placed = await placeOrder(prisma, cashier, order260(), NOW);
    await expectDomainError(
      payOrder(prisma, cashier, pay(placed.id, { orderDiscount: tenTimes, tenders: [{ method: "CASH", amount: "234" }] }), PAY_AT),
      "Your discount limit is 5%",
      "discount",
    );
    const row = await prisma.order.findUniqueOrThrow({ where: { id: placed.id } });
    expect(row.paymentStatus).toBe("UNPAID");
    expect(row.orderDiscountType).toBe("NONE");
    expect(row.total.toFixed(2)).toBe("260.00");
    expect(await counts(placed.id)).toEqual({ payments: 0, movements: 0, registerTxns: 0, audits: 0 });
  });

  it("a cashier may collect a discount the order's creator was allowed to give", async () => {
    // Manager (limit 20) places with 10%; the cashier (limit 5) collects it re-sending the same discount.
    const placed = await placeOrder(prisma, manager, order260({ orderDiscount: tenTimes }), NOW);
    expect(placed.total).toBe("234.00");
    const res = await payOrder(
      prisma,
      cashier,
      pay(placed.id, { orderDiscount: { type: "PERCENT", value: "10.00" }, tenders: [{ method: "CASH", amount: "234" }] }),
      PAY_AT,
    );
    expect(res.order.total).toBe("234.00");
  });

  it("within the cashier's own limit (5%) the payment goes through", async () => {
    const placed = await placeOrder(prisma, cashier, order260(), NOW);
    const res = await payOrder(
      prisma,
      cashier,
      pay(placed.id, { orderDiscount: { type: "FIXED", value: "13" }, tenders: [{ method: "CASH", amount: "247" }] }),
      PAY_AT,
    );
    expect(res.order.total).toBe("247.00");
  });
});

describe("payOrder — guards", () => {
  it("RF5: payer without an open shift → 'Open your shift first'", async () => {
    const placed = await placeOrder(prisma, cashier, order260(), NOW);
    await expectDomainError(payOrder(prisma, admin, pay(placed.id), PAY_AT), "Open your shift first");
    expect(await counts(placed.id)).toEqual({ payments: 0, movements: 0, registerTxns: 0, audits: 0 });
  });

  it("paying a cancelled order → DomainError", async () => {
    const placed = await placeOrder(prisma, cashier, order260(), NOW);
    await setOrderStatus(prisma, cashier, placed.id, "PREPARING"); // a PENDING order is deleted on cancel
    await cancelOrder(prisma, manager, placed.id, { reason: "Customer left" }, NOW);
    await expectDomainError(payOrder(prisma, cashier, pay(placed.id), PAY_AT), "This order is already closed");
    expect(await prisma.payment.count({ where: { orderId: placed.id } })).toBe(0);
  });

  it("an order of another branch is not found", async () => {
    const placed = await placeOrder(prisma, cashier, order260(), NOW);
    const other = { ...cashier, branchId: cashier.branchId + 999 };
    await expectDomainError(payOrder(prisma, other, pay(placed.id), PAY_AT), "Order not found");
  });

  it("a non-numeric orderId is a DomainError, not a crash", async () => {
    for (const orderId of ["12", null, 1.5, -3] as unknown[]) {
      await expectDomainError(payOrder(prisma, cashier, { ...pay(1), orderId } as unknown as PayOrderInput, PAY_AT), "Order not found");
    }
  });
});

describe("Phase 2 dashboard contract", () => {
  it("shows the paid order on its Dhaka day: totalSales = order total, momoPieces = 10", async () => {
    const placed = await placeOrder(prisma, cashier, order260(), DASH_DAY);
    const res = await payOrder(prisma, cashier, pay(placed.id), DASH_DAY);
    const d = await getDashboard(prisma, admin, dhakaDayRange(DASH_DAY), DASH_DAY);
    expect(d.kpis.totalSales).toBe(res.order.total);
    expect(d.kpis.totalSales).toBe("260.00");
    expect(d.kpis.orders).toBe(1);
    expect(d.kpis.momoPieces).toBe(10);
  });
});
