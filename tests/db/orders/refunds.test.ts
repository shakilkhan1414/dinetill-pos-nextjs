import { randomUUID } from "node:crypto";
import Decimal from "decimal.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// @/server/action imports the auth guard (next-auth); only toActionError is used here.
vi.mock("@/lib/rbac/guard", async () => {
  const check = await vi.importActual<typeof import("@/lib/rbac/check")>("@/lib/rbac/check");
  return { ...check, requirePermission: vi.fn() };
});

import { prisma } from "@/lib/db";
import { dhakaDayRange } from "@/lib/dates";
import { ForbiddenError, loadAuthUser } from "@/lib/rbac/check";
import type { AuthUser } from "@/lib/auth/login";
import { getDashboard } from "@/server/analytics/dashboard";
import { toActionError } from "@/server/action";
import { DomainError } from "@/server/errors";
import { computeRefundAmounts, refundOrder, type RefundOrderInput } from "@/server/orders/refunds";
import { placeOrder } from "@/server/pos/orders";
import { payOrder } from "@/server/pos/payments";
import { canSell } from "../fixtures/actors";
import { createFixtures } from "../fixtures/orders";

/**
 * Refund service. Shared test DB: everything is created here (own users,
 * register sessions, orders on far-future Dhaka days) and removed by id in
 * afterAll; Inventory is restored by reverting exactly the movements made here.
 */

const DAY = "2034-07-14";
const NOW = new Date(`${DAY}T04:00:00Z`);
const PAY_AT = new Date(`${DAY}T05:00:00Z`);
const REFUND_AT = new Date(`${DAY}T07:00:00Z`);
/** Dashboard scenario day: only the dashboard order lives on it. */
const DASH_DAY = new Date("2034-07-16T06:00:00Z");

const fx = createFixtures(prisma);
const made = { users: [] as number[], orders: [] as number[] };

let admin: AuthUser;
let refunder: AuthUser; // MANAGER role, open shift
let noShift: AuthUser; // MANAGER role, no shift
let cashier: AuthUser; // seeded CASHIER (no orders.refund)
let refunderSession: number;
let wings5: number; // Crispy Chicken Wings 5 pcs (100)
let coke: number; // Coke 250ml (60)

async function makeUser(prefix: string, role: string): Promise<AuthUser> {
  const roleId = (await prisma.role.findFirstOrThrow({ where: { name: role } })).id;
  const u = await prisma.user.create({
    data: {
      username: `${prefix}-${randomUUID().slice(0, 8)}`,
      passwordHash: "x",
      name: `Refund test ${prefix}`,
      roleId,
      branchId: await fx.mainBranchId(),
    },
  });
  made.users.push(u.id);
  return (await loadAuthUser(u.id, prisma))!;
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

async function expectDomainError(p: Promise<unknown>, message: string | RegExp): Promise<DomainError> {
  const err = await rejection(p);
  expect(err).toBeInstanceOf(DomainError);
  if (typeof message === "string") expect((err as DomainError).message).toBe(message);
  else expect((err as DomainError).message).toMatch(message);
  return err as DomainError;
}

/** 2 × Crispy Chicken Wings 5 pcs + 1 Coke = 260, paid (default all CASH) by the refunder. */
async function paidOrder260(
  tenders: { method: "CASH" | "BKASH" | "CARD"; amount: string }[] = [{ method: "CASH", amount: "260" }],
  at: { placed: Date; paid: Date } = { placed: NOW, paid: PAY_AT },
) {
  const placed = await placeOrder(
    prisma,
    refunder,
    {
      idempotencyKey: randomUUID(),
      orderType: "TAKEAWAY",
      items: [
        { variantId: wings5, quantity: 2 },
        { variantId: coke, quantity: 1 },
      ],
    },
    at.placed,
  );
  made.orders.push(placed.id);
  const paid = await payOrder(prisma, refunder, { orderId: placed.id, paymentIdempotencyKey: randomUUID(), tenders }, at.paid);
  const wingsItem = paid.order.items.find((i) => i.variantId === wings5)!;
  const cokeItem = paid.order.items.find((i) => i.variantId === coke)!;
  return { id: paid.order.id, wingsItem: wingsItem.id, cokeItem: cokeItem.id };
}

const input = (orderId: number, extra: Partial<RefundOrderInput> = {}): RefundOrderInput => ({
  orderId,
  idempotencyKey: randomUUID(),
  items: [],
  method: "CASH",
  reason: "Customer changed mind",
  ...extra,
});

beforeAll(async () => {
  admin = (await loadAuthUser((await prisma.user.findUniqueOrThrow({ where: { username: "admin" } })).id, prisma))!;
  cashier = (await loadAuthUser((await prisma.user.findUniqueOrThrow({ where: { username: "cashier" } })).id, prisma))!;
  refunder = canSell(await makeUser("rf2-mgr", "MANAGER"));
  noShift = canSell(await makeUser("rf2-nosh", "MANAGER"));
  wings5 = await variantId("crispy-chicken-wings", "5 pcs");
  coke = await variantId("coke-250ml", "250ml");
  refunderSession = (await fx.openSession(refunder.id, new Date(`${DAY}T03:00:00Z`))).id;
});

afterAll(async () => {
  const orderIds = [...made.orders, ...fx.ids.orders];
  await prisma.cashRegisterTransaction.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.refund.deleteMany({ where: { orderId: { in: orderIds } } }); // cascades RefundItems
  await prisma.printJob.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.orderRequest.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  await fx.cleanup(); // fixture orders/sessions
  await prisma.user.deleteMany({ where: { id: { in: made.users } } });
});

/* ------------------------------------------------------------ pure math */

describe("computeRefundAmounts (pure)", () => {
  const order = {
    total: "270.00",
    items: [
      { id: 1, quantity: 3, refundedQty: 0, lineTotal: "180.00" }, // 3 × 60
      { id: 2, quantity: 1, refundedQty: 0, lineTotal: "100.00" },
    ],
  };

  it("per unit = lineTotal / Σ lineTotal × total, rounded half up", () => {
    const r = computeRefundAmounts(order, [{ orderItemId: 1, quantity: 1 }], []);
    expect(r).toEqual({ perItem: [{ orderItemId: 1, quantity: 1, amount: "57.86" }], total: "57.86", isFinal: false });
  });

  it("the final refund makes Σ refunds = order total exactly", () => {
    const after = (refunded: [number, number]) => ({
      ...order,
      items: [
        { ...order.items[0], refundedQty: refunded[0] },
        { ...order.items[1], refundedQty: refunded[1] },
      ],
    });
    const a = computeRefundAmounts(order, [{ orderItemId: 1, quantity: 1 }], []);
    const b = computeRefundAmounts(after([1, 0]), [{ orderItemId: 1, quantity: 1 }], [{ amount: a.total }]);
    const c = computeRefundAmounts(after([2, 0]), [{ orderItemId: 2, quantity: 1 }], [{ amount: a.total }, { amount: b.total }]);
    expect([a.total, b.total, c.total]).toEqual(["57.86", "57.86", "96.43"]);
    const d = computeRefundAmounts(after([2, 1]), [{ orderItemId: 1, quantity: 1 }], [a, b, c].map((x) => ({ amount: x.total })));
    expect(d.isFinal).toBe(true);
    expect(d.total).toBe("57.85");
    const sum = [a, b, c, d].reduce((s, x) => s.plus(x.total), new Decimal(0));
    expect(sum.toFixed(2)).toBe("270.00");
  });

  it("rejects quantities over the remaining and unknown/duplicate items", () => {
    expect(() => computeRefundAmounts(order, [{ orderItemId: 2, quantity: 2 }], [])).toThrow(/Only 1/);
    expect(() => computeRefundAmounts(order, [{ orderItemId: 9, quantity: 1 }], [])).toThrow(/not part of the order/);
    expect(() =>
      computeRefundAmounts(order, [{ orderItemId: 1, quantity: 1 }, { orderItemId: 1, quantity: 1 }], []),
    ).toThrow(/only once/);
    expect(() => computeRefundAmounts(order, [], [])).toThrow(/at least one item/);
  });
});

/* ------------------------------------------------------------ service */

describe("refundOrder", () => {
  it("RF3: partial then final refund — proportional amount, statuses, register, Σ = total", async () => {
    const o = await paidOrder260();

    const first = await refundOrder(
      prisma,
      refunder,
      input(o.id, { items: [{ orderItemId: o.wingsItem, quantity: 1 }] }),
      REFUND_AT,
    );
    expect(first.refund.amount).toBe("100.00");
    expect(first.refund.method).toBe("CASH");
    expect(first.refund.items).toEqual([expect.objectContaining({ orderItemId: o.wingsItem, quantity: 1, amount: "100.00" })]);
    expect(first.order.status).toBe("PARTIALLY_REFUNDED");
    expect(first.order.paymentStatus).toBe("PARTIALLY_REFUNDED");

    let row = await prisma.order.findUniqueOrThrow({ where: { id: o.id }, include: { items: true } });
    expect(row.refundedAmount.toFixed(2)).toBe("100.00");
    expect(row.items.find((i) => i.id === o.wingsItem)!.refundedQty).toBe(1);
    const cashOut = await prisma.cashRegisterTransaction.findMany({ where: { refundId: first.refund.id } });
    expect(cashOut).toHaveLength(1);
    expect(cashOut[0]).toMatchObject({ type: "CASH_REFUND", sessionId: refunderSession, orderId: o.id, userId: refunder.id });
    expect(cashOut[0].amount.toFixed(2)).toBe("100.00");

    const rest = await refundOrder(prisma, refunder, input(o.id, { fullRefund: true }), REFUND_AT);
    expect(rest.refund.amount).toBe("160.00");
    expect(rest.order.status).toBe("REFUNDED");
    expect(rest.order.paymentStatus).toBe("REFUNDED");
    const refunds = await prisma.refund.findMany({ where: { orderId: o.id } });
    expect(refunds.reduce((s, r) => s.plus(r.amount.toString()), new Decimal(0)).toFixed(2)).toBe("260.00");
    row = await prisma.order.findUniqueOrThrow({ where: { id: o.id }, include: { items: true } });
    expect(row.refundedAmount.toFixed(2)).toBe("260.00");
    expect(row.items.every((i) => i.refundedQty === i.quantity)).toBe(true);

    // Nothing left: any further refund is refused.
    await expectDomainError(
      refundOrder(prisma, refunder, input(o.id, { fullRefund: true }), REFUND_AT),
      "This order is already fully refunded",
    );
  });

  it("includes the order discount share (10% off)", async () => {
    const f = await fx.order({
      cashierId: refunder.id,
      completedAt: PAY_AT,
      items: [
        { productSlug: "crispy-chicken-wings", variantName: "5 pcs", quantity: 2 },
        { productSlug: "coke-250ml", variantName: "250ml", quantity: 1 },
      ],
      orderDiscountAmount: "26.00",
    });
    expect(f.total.toFixed(2)).toBe("234.00");
    const steamed = f.items.find((i) => i.variantId === wings5)!;
    const r = await refundOrder(
      prisma,
      refunder,
      input(f.id, { items: [{ orderItemId: steamed.id, quantity: 1 }] }),
      REFUND_AT,
    );
    expect(r.refund.amount).toBe("90.00");
    // This order's stock was never deducted (stockDeductedAt null): nothing goes back.
    const rest = await refundOrder(prisma, refunder, input(f.id, { fullRefund: true }), REFUND_AT);
    expect(rest.refund.amount).toBe("144.00");
    expect(rest.order.status).toBe("REFUNDED");
  });

  it("RF1: the same idempotencyKey (sequential and concurrent) creates one refund, one register txn, one stock return", async () => {
    const o = await paidOrder260();
    const req = input(o.id, { items: [{ orderItemId: o.wingsItem, quantity: 1 }] });

    const results = await Promise.all([1, 2, 3].map(() => refundOrder(prisma, refunder, req, REFUND_AT)));
    const again = await refundOrder(prisma, refunder, req, REFUND_AT);
    const ids = new Set([...results, again].map((r) => r.refund.id));
    expect(ids.size).toBe(1);
    const [refundId] = [...ids];

    expect(await prisma.refund.count({ where: { orderId: o.id } })).toBe(1);
    expect(await prisma.cashRegisterTransaction.count({ where: { refundId } })).toBe(1);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: o.id }, include: { items: true } });
    expect(row.items.find((i) => i.id === o.wingsItem)!.refundedQty).toBe(1);
    expect(row.refundedAmount.toFixed(2)).toBe("100.00");

    // The key belongs to this order: reusing it for another order is refused.
    const other = await paidOrder260();
    await expectDomainError(
      refundOrder(prisma, refunder, { ...req, orderId: other.id }, REFUND_AT),
      /already used for another order/,
    );
  });

  it("RF2: concurrent different refunds can never exceed the remaining quantity", async () => {
    const o = await paidOrder260();
    const settled = await Promise.allSettled(
      [1, 2].map(() =>
        refundOrder(prisma, refunder, input(o.id, { items: [{ orderItemId: o.cokeItem, quantity: 1 }] }), REFUND_AT),
      ),
    );
    expect(settled.filter((s) => s.status === "fulfilled")).toHaveLength(1);
    const failed = settled.find((s) => s.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(DomainError);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: o.id }, include: { items: true } });
    expect(row.items.find((i) => i.id === o.cokeItem)!.refundedQty).toBe(1);
    expect(await prisma.refund.count({ where: { orderId: o.id } })).toBe(1);
  });

  it("RF2: quantity over the remaining is refused", async () => {
    const o = await paidOrder260();
    await expectDomainError(
      refundOrder(prisma, refunder, input(o.id, { items: [{ orderItemId: o.wingsItem, quantity: 3 }] }), REFUND_AT),
      "Only 2 of this item can still be refunded",
    );
    await refundOrder(prisma, refunder, input(o.id, { items: [{ orderItemId: o.wingsItem, quantity: 2 }] }), REFUND_AT);
    await expectDomainError(
      refundOrder(prisma, refunder, input(o.id, { items: [{ orderItemId: o.wingsItem, quantity: 1 }] }), REFUND_AT),
      "This item is already fully refunded",
    );
    expect(await prisma.refund.count({ where: { orderId: o.id } })).toBe(1);
  });

  it("RF2: a BKASH refund above what BKASH paid is refused, suggesting another method", async () => {
    // 260 = 160 CASH + 100 BKASH.
    const o = await paidOrder260([
      { method: "CASH", amount: "160" },
      { method: "BKASH", amount: "100" },
    ]);
    // 2 steamed = 200 > 100 BKASH.
    await expectDomainError(
      refundOrder(prisma, refunder, input(o.id, { method: "BKASH", items: [{ orderItemId: o.wingsItem, quantity: 2 }] }), REFUND_AT),
      /bKash.*100\.00.*another method/,
    );
    // 1 steamed = 100 fits BKASH exactly; then BKASH has nothing left.
    const ok = await refundOrder(
      prisma,
      noShift, // non-cash refunds need no register shift
      input(o.id, { method: "BKASH", items: [{ orderItemId: o.wingsItem, quantity: 1 }] }),
      REFUND_AT,
    );
    expect(ok.refund.amount).toBe("100.00");
    expect(await prisma.cashRegisterTransaction.count({ where: { refundId: ok.refund.id } })).toBe(0);
    await expectDomainError(
      refundOrder(prisma, refunder, input(o.id, { method: "BKASH", items: [{ orderItemId: o.cokeItem, quantity: 1 }] }), REFUND_AT),
      /bKash.*0\.00.*another method/,
    );
    // A method the order was not paid with.
    await expectDomainError(
      refundOrder(prisma, refunder, input(o.id, { method: "CARD", items: [{ orderItemId: o.cokeItem, quantity: 1 }] }), REFUND_AT),
      /not paid by Card/,
    );
    expect(await prisma.refund.count({ where: { orderId: o.id } })).toBe(1);
  });


  it("with several tills, a cash refund by someone who sells needs their own open day", async () => {
    const o = await paidOrder260();
    const second = await prisma.cashRegister.create({ data: { branchId: noShift.branchId, name: `Second ${randomUUID().slice(0, 6)}` } });
    await expectDomainError(
      refundOrder(prisma, noShift, input(o.id, { items: [{ orderItemId: o.cokeItem, quantity: 1 }] }), REFUND_AT),
      "Start your day at the till first",
    );
    await prisma.cashRegister.delete({ where: { id: second.id } });
    expect(await prisma.refund.count({ where: { orderId: o.id } })).toBe(0);
  });

  it("a cashier without orders.refund is forbidden", async () => {
    const o = await paidOrder260();
    const err = await rejection(
      refundOrder(prisma, cashier, input(o.id, { items: [{ orderItemId: o.cokeItem, quantity: 1 }] }), REFUND_AT),
    );
    expect(err).toBeInstanceOf(ForbiddenError);
    expect(await prisma.refund.count({ where: { orderId: o.id } })).toBe(0);
  });

  it("an unpaid order cannot be refunded", async () => {
    const placed = await placeOrder(
      prisma,
      refunder,
      { idempotencyKey: randomUUID(), orderType: "TAKEAWAY", items: [{ variantId: coke, quantity: 1 }] },
      NOW,
    );
    made.orders.push(placed.id);
    await expectDomainError(
      refundOrder(prisma, refunder, input(placed.id, { items: [{ orderItemId: placed.items[0].id, quantity: 1 }] }), REFUND_AT),
      "Only paid orders can be refunded",
    );
  });

  it("an order of another branch is not found", async () => {
    const o = await paidOrder260();
    const other = await fx.branch(`RF2${randomUUID().slice(0, 4)}`);
    await expectDomainError(
      refundOrder(prisma, { ...refunder, branchId: other.branchId }, input(o.id, { fullRefund: true }), REFUND_AT),
      "Order not found",
    );
  });

  it("invalid input is refused (reason too short)", async () => {
    const o = await paidOrder260();
    const err = await rejection(
      refundOrder(prisma, refunder, input(o.id, { reason: "x", fullRefund: true }), REFUND_AT),
    );
    // runAction maps it to field errors for the form.
    expect(toActionError(err)).toEqual({
      ok: false,
      error: "Please check the highlighted fields.",
      fieldErrors: { reason: "Reason must be at least 3 characters" },
    });
    // Business-rule failures carry their field too.
    const methodErr = await rejection(
      refundOrder(prisma, refunder, input(o.id, { method: "CARD", fullRefund: true }), REFUND_AT),
    );
    expect(toActionError(methodErr)).toEqual({
      ok: false,
      error: "This order was not paid by Card. Choose another method.",
      fieldErrors: { method: "This order was not paid by Card. Choose another method." },
    });
    expect(await prisma.refund.count({ where: { orderId: o.id } })).toBe(0);
  });

  /** Three Coke lines discounted to 30.00 each + 10.00 tax = 100.00 (1/3 shares do not divide evenly). */
  const threeThirties = (payments: { method: "CASH" | "BKASH"; amount: string }[]) =>
    fx.order({
      cashierId: refunder.id,
      completedAt: PAY_AT,
      items: [1, 2, 3].map(() => ({
        productSlug: "coke-250ml",
        variantName: "250ml",
        quantity: 1,
        itemDiscountAmount: "30.00",
      })),
      taxRate: "11.11",
      taxAmount: "10.00",
      payments,
    });

  it("P5-R6: a final refund may absorb up to ৳0.05 of rounding residue over its method's remaining", async () => {
    const f = await threeThirties([
      { method: "BKASH", amount: "33.33" },
      { method: "CASH", amount: "66.67" },
    ]);
    expect(f.total.toFixed(2)).toBe("100.00");
    const [a, b, c] = f.items.map((i) => i.id);
    const r1 = await refundOrder(prisma, refunder, input(f.id, { items: [{ orderItemId: a, quantity: 1 }] }), REFUND_AT);
    const r2 = await refundOrder(prisma, refunder, input(f.id, { items: [{ orderItemId: b, quantity: 1 }] }), REFUND_AT);
    expect([r1.refund.amount, r2.refund.amount]).toEqual(["33.33", "33.33"]);

    // CASH has 0.01 left: 33.34 is far beyond the allowance.
    await expectDomainError(
      refundOrder(prisma, refunder, input(f.id, { items: [{ orderItemId: c, quantity: 1 }] }), REFUND_AT),
      /Cash can refund at most ৳0\.01/,
    );
    // BKASH has 33.33 left: the final 33.34 is 0.01 over — allowed, recorded in the audit.
    const last = await refundOrder(
      prisma,
      refunder,
      input(f.id, { method: "BKASH", items: [{ orderItemId: c, quantity: 1 }] }),
      REFUND_AT,
    );
    expect(last.refund.amount).toBe("33.34");
    expect(last.order.status).toBe("REFUNDED");
    const refunds = await prisma.refund.findMany({ where: { orderId: f.id } });
    expect(refunds.reduce((s, r) => s.plus(r.amount.toString()), new Decimal(0)).toFixed(2)).toBe("100.00");
  });

  it("P5-R6: a non-final refund keeps the strict per-method cap", async () => {
    const f = await threeThirties([
      { method: "BKASH", amount: "33.32" },
      { method: "CASH", amount: "66.68" },
    ]);
    await expectDomainError(
      refundOrder(prisma, refunder, input(f.id, { method: "BKASH", items: [{ orderItemId: f.items[0].id, quantity: 1 }] }), REFUND_AT),
      /bKash can refund at most ৳33\.32/,
    );
  });

  it("a non-even total: several partial refunds then a final add up to the total exactly", async () => {
    // One line of 3 Cokes at 30.00 each (90.00) + 10.00 tax = 100.00, all cash.
    const f = await fx.order({
      cashierId: refunder.id,
      completedAt: PAY_AT,
      items: [{ productSlug: "coke-250ml", variantName: "250ml", quantity: 3, itemDiscountAmount: "90.00" }],
      taxRate: "11.11",
      taxAmount: "10.00",
    });
    expect(f.total.toFixed(2)).toBe("100.00");
    const line = f.items[0].id;
    const amounts: string[] = [];
    for (let k = 0; k < 3; k++) {
      const r = await refundOrder(prisma, refunder, input(f.id, { items: [{ orderItemId: line, quantity: 1 }] }), REFUND_AT);
      amounts.push(r.refund.amount);
      expect(r.order.status).toBe(k < 2 ? "PARTIALLY_REFUNDED" : "REFUNDED");
    }
    expect(amounts).toEqual(["33.33", "33.33", "33.34"]);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: f.id }, include: { items: true } });
    expect(row.refundedAmount.toFixed(2)).toBe("100.00");
    expect(row.paymentStatus).toBe("REFUNDED");
    expect(row.items[0].refundedQty).toBe(3);
  });


  it("getDashboard on the refund day shows the refund and the reduced pieces", async () => {
    const placedAt = new Date(DASH_DAY.getTime() - 60 * 60_000);
    const o = await paidOrder260(undefined, { placed: placedAt, paid: DASH_DAY });
    const before = await getDashboard(prisma, admin, dhakaDayRange(DASH_DAY), DASH_DAY);
    expect(before.kpis.piecesSold).toBe(10);
    expect(before.kpis.refunds).toBe("0.00");

    await refundOrder(
      prisma,
      refunder,
      input(o.id, { items: [{ orderItemId: o.wingsItem, quantity: 1 }] }),
      new Date(DASH_DAY.getTime() + 30 * 60_000),
    );
    const d = await getDashboard(prisma, admin, dhakaDayRange(DASH_DAY), DASH_DAY);
    expect(d.kpis.totalSales).toBe("260.00");
    expect(d.kpis.orders).toBe(1);
    expect(d.kpis.refunds).toBe("100.00");
    expect(d.kpis.netSales).toBe("160.00");
    expect(d.kpis.piecesSold).toBe(5);
  });
});
