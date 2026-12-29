import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { prisma } from "@/lib/db";
import { ForbiddenError, loadAuthUser } from "@/lib/rbac/check";
import type { AuthUser } from "@/lib/auth/login";
import { DomainError } from "@/server/errors";
import { refundOrder } from "@/server/orders/refunds";
import { placeOrder } from "@/server/pos/orders";
import { payOrder } from "@/server/pos/payments";
import { getOpenShift, openShift } from "@/server/pos/shifts";
import { getSessionReport } from "@/server/register/report";
import {
  closeShift,
  createRegister,
  listMyShifts,
  listRegistersAdmin,
  listSessions,
  renameRegister,
  setRegisterActive,
} from "@/server/register/sessions";
import { recordCashMovement } from "@/server/register/transactions";
import { canSell } from "../fixtures/actors";
import { resetTestDb } from "../reset";
/**
 * Cash register: the binding expected-cash formula end to end (RF3), shift
 * close (RF1), cash movements, reports and
 * register admin. Own test DB: reset + seeded before and after.
 */

const NOW = new Date("2034-08-01T05:00:00Z");

let admin: AuthUser;
let seller: AuthUser; // MANAGER who may also sell
let refunder: AuthUser; // MANAGER: refunds the seller's sale on their own shift
let cashier: AuthUser; // CASHIER
let cashier2: AuthUser; // CASHIER
let regA: number;
let regB: number;
let regC: number;
let regD: number;
let wings5: number;
let coke: number;
let categoryId: number;

async function makeUser(prefix: string, role: string): Promise<AuthUser> {
  const roleId = (await prisma.role.findFirstOrThrow({ where: { name: role } })).id;
  const branchId = (await prisma.branch.findUniqueOrThrow({ where: { code: "MAIN" } })).id;
  const u = await prisma.user.create({
    data: { username: `${prefix}-${randomUUID().slice(0, 8)}`, passwordHash: "x", name: `Reg ${prefix}`, roleId, branchId },
  });
  return (await loadAuthUser(u.id, prisma))!;
}

async function rejection(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => null,
    (e: unknown) => e,
  );
}

async function expectDomainError(p: Promise<unknown>, message: string | RegExp) {
  const err = await rejection(p);
  expect(err).toBeInstanceOf(DomainError);
  if (typeof message === "string") expect((err as DomainError).message).toBe(message);
  else expect((err as DomainError).message).toMatch(message);
}

const close = (u: AuthUser, sessionId: number, countedBalance: string, idempotencyKey = randomUUID()) =>
  closeShift(prisma, u, { sessionId, countedBalance, idempotencyKey }, NOW);

const move = (u: AuthUser, type: "DEPOSIT" | "WITHDRAWAL", amount: string, idempotencyKey = randomUUID()) =>
  recordCashMovement(prisma, u, { type, amount, reason: "Test movement", idempotencyKey }, NOW);

/** A cash expense booked on a session the way the expenses service does (Task 1 owns that service). */
async function cashExpense(sessionId: number, u: AuthUser, amount: string) {
  const e = await prisma.expense.create({
    data: { branchId: u.branchId, categoryId, amount, date: NOW, paymentMethod: "CASH", paidFromRegister: true, createdById: u.id },
  });
  await prisma.cashRegisterTransaction.create({
    data: { sessionId, type: "CASH_EXPENSE", amount, expenseId: e.id, userId: u.id, createdAt: NOW },
  });
  return e.id;
}

async function sale(u: AuthUser, cashTendered: string) {
  const placed = await placeOrder(
    prisma,
    u,
    { idempotencyKey: randomUUID(), orderType: "TAKEAWAY", items: [{ variantId: wings5, quantity: 2 }, { variantId: coke, quantity: 1 }] },
    NOW,
  );
  const paid = await payOrder(prisma, u, { orderId: placed.id, paymentIdempotencyKey: randomUUID(), tenders: [{ method: "CASH", amount: cashTendered }] }, NOW);
  return paid.order;
}

const sessionRow = (id: number) => prisma.cashRegisterSession.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  await resetTestDb();
  const user = async (username: string) => (await loadAuthUser((await prisma.user.findUniqueOrThrow({ where: { username } })).id, prisma))!;
  admin = await user("admin");
  seller = canSell(await makeUser("seller", "MANAGER"));
  refunder = canSell(await makeUser("refunder", "MANAGER"));
  cashier = await makeUser("cashier", "CASHIER");
  cashier2 = await makeUser("cashier2", "CASHIER");
  const branchId = admin.branchId;
  regA = (await prisma.cashRegister.findFirstOrThrow({ where: { name: "Counter 1" } })).id;
  regB = (await prisma.cashRegister.create({ data: { branchId, name: "Counter B" } })).id;
  regC = (await prisma.cashRegister.create({ data: { branchId, name: "Counter C" } })).id;
  regD = (await prisma.cashRegister.create({ data: { branchId, name: "Counter D" } })).id;
  const variant = async (slug: string, name: string) =>
    (await prisma.productVariant.findFirstOrThrow({ where: { name, product: { slug } } })).id;
  wings5 = await variant("crispy-chicken-wings", "5 pcs");
  coke = await variant("coke-250ml", "250ml");
  categoryId = (await prisma.expenseCategory.findFirstOrThrow({ where: { name: "Other" } })).id;
});

afterAll(async () => {
  await resetTestDb();
});

describe("RF3: expected cash matches the formula to the paisa", () => {
  let sellerSession: number;
  let refunderSession: number;
  let saleOrderId: number;

  it("sale, refund by a different cashier, expense, deposit, withdrawal", async () => {
    sellerSession = (await openShift(prisma, seller, { registerId: regA, openingBalance: "1000.00" }, NOW)).id;
    refunderSession = (await openShift(prisma, refunder, { registerId: regB, openingBalance: "0" }, NOW)).id;

    const order = await sale(seller, "500"); // total 260, change 240 → CASH_SALE 260
    saleOrderId = order.id;
    const cokeItem = order.items.find((i) => i.variantId === coke)!;

    // Refund the Coke (60) — by the refunder: booked on the REFUNDER's session.
    await refundOrder(
      prisma,
      refunder,
      { orderId: order.id, idempotencyKey: randomUUID(), items: [{ orderItemId: cokeItem.id, quantity: 1 }], method: "CASH", reason: "Spilled drink" },
      NOW,
    );

    await cashExpense(sellerSession, seller, "45.50");
    await move(seller, "DEPOSIT", "300");
    await move(seller, "WITHDRAWAL", "75.75");

    const txns = await prisma.cashRegisterTransaction.findMany({ where: { sessionId: sellerSession }, orderBy: { id: "asc" } });
    expect(txns.map((t) => [t.type, t.amount.toFixed(2)])).toEqual([
      ["CASH_SALE", "260.00"],
      ["CASH_EXPENSE", "45.50"],
      ["DEPOSIT", "300.00"],
      ["WITHDRAWAL", "75.75"],
    ]);

    // 1000 + 260 − 45.50 + 300 − 75.75 = 1438.75 (the refund is not here)
    const report = await getSessionReport(prisma, seller, sellerSession);
    expect(report.expectedBalance).toBe("1438.75");
    expect(report.subtotals).toMatchObject({ CASH_SALE: "260.00", CASH_REFUND: "0.00", CASH_EXPENSE: "45.50", DEPOSIT: "300.00", WITHDRAWAL: "75.75" });
    expect(report.transactions.find((t) => t.type === "CASH_SALE")).toMatchObject({ orderId: order.id, invoiceNo: order.invoiceNo });
    expect(report.transactions.some((t) => t.type === "CASH_EXPENSE" && t.expenseId !== null)).toBe(true);

    const refunderReport = await getSessionReport(prisma, refunder, refunderSession);
    expect(refunderReport.expectedBalance).toBe("-60.00");
    expect(refunderReport.transactions).toHaveLength(1);
    expect(refunderReport.transactions[0]).toMatchObject({ type: "CASH_REFUND", orderId: saleOrderId, amount: "60.00" });
    expect(refunderReport.transactions[0].refundId).not.toBeNull();
  });

  it("RF1: close stores a negative difference (short)", async () => {
    const res = await close(seller, sellerSession, "1430");
    expect(res.session).toMatchObject({ expectedBalance: "1438.75", countedBalance: "1430.00", difference: "-8.75" });
  });

  it("RF1: close stores a positive difference (over)", async () => {
    const res = await close(refunder, refunderSession, "0");
    expect(res.session).toMatchObject({ expectedBalance: "-60.00", countedBalance: "0.00", difference: "60.00" });
  });

  it("the closed report shows the stored values", async () => {
    const r = await getSessionReport(prisma, seller, sellerSession);
    expect(r).toMatchObject({ status: "CLOSED", openingBalance: "1000.00", expectedBalance: "1438.75", countedBalance: "1430.00", difference: "-8.75", cashierName: seller.name, closedByName: seller.name });
  });

});

describe("RF1: close is single and idempotent", () => {
  it("double close → second refused; same key replays", async () => {
    const s = (await openShift(prisma, cashier, { registerId: regC, openingBalance: "200" }, NOW)).id;
    const key = randomUUID();
    const first = await close(cashier, s, "190", key);
    expect(first.session.difference).toBe("-10.00");
    const replay = await close(cashier, s, "999", key);
    expect(replay.session).toEqual(first.session);
    await expectDomainError(close(cashier, s, "200"), "This day is already closed");
    expect((await sessionRow(s)).countedBalance?.toFixed(2)).toBe("190.00");
  });

  it("a close key used for another shift is refused", async () => {
    const s1 = (await openShift(prisma, cashier, { registerId: regC, openingBalance: "0" }, NOW)).id;
    const key = randomUUID();
    await close(cashier, s1, "0", key);
    const s2 = (await openShift(prisma, cashier, { registerId: regC, openingBalance: "0" }, NOW)).id;
    await expectDomainError(close(cashier, s2, "0", key), "This close request was already used for another day");
    expect((await sessionRow(s2)).status).toBe("OPEN");
    await close(cashier, s2, "0");
  });

  it("owner and manager closing concurrently → exactly one close", async () => {
    const s = (await openShift(prisma, cashier, { registerId: regC, openingBalance: "50" }, NOW)).id;
    const settled = await Promise.allSettled([close(cashier, s, "50"), close(seller, s, "40")]);
    expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = settled.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(DomainError);
  });

  it("a cash sale racing the close is either counted or refused, never booked to a closed shift", async () => {
    for (let i = 0; i < 3; i++) {
      const s = (await openShift(prisma, seller, { registerId: regA, openingBalance: "100" }, NOW)).id;
      const placed = await placeOrder(prisma, seller, { idempotencyKey: randomUUID(), orderType: "TAKEAWAY", items: [{ variantId: coke, quantity: 1 }] }, NOW);
      const [pay] = await Promise.allSettled([
        payOrder(prisma, seller, { orderId: placed.id, paymentIdempotencyKey: randomUUID(), tenders: [{ method: "CASH", amount: "60" }] }, NOW),
        close(seller, s, "160"),
      ]);
      const row = await sessionRow(s);
      expect(row.status).toBe("CLOSED");
      const txns = await prisma.cashRegisterTransaction.findMany({ where: { sessionId: s } });
      const { computeExpected } = await import("@/server/register/schemas");
      expect(row.expectedBalance?.toFixed(2)).toBe(computeExpected("100", txns));
      expect((await getSessionReport(prisma, seller, s)).expectedMismatch).toBe(false);
      if (pay.status === "rejected") expect((pay.reason as Error).message).toBe("Start your day at the till first");
    }
  });

  it("cashier cannot close another's shift; a manager can (closedBy = manager)", async () => {
    const s = (await openShift(prisma, cashier, { registerId: regC, openingBalance: "10" }, NOW)).id;
    expect(await rejection(close(cashier2, s, "10"))).toBeInstanceOf(ForbiddenError);
    expect((await sessionRow(s)).status).toBe("OPEN");
    const res = await close(seller, s, "10");
    expect(res.session.difference).toBe("0.00");
    expect((await sessionRow(s)).closedById).toBe(seller.id);
  });

  it("close warns about the cashier's unpaid open orders but still closes", async () => {
    const s = (await openShift(prisma, cashier, { registerId: regC, openingBalance: "0" }, NOW)).id;
    const placed = await placeOrder(prisma, cashier, { idempotencyKey: randomUUID(), orderType: "TAKEAWAY", items: [{ variantId: coke, quantity: 1 }] }, NOW);
    const res = await close(cashier, s, "0");
    expect(res.session.status).toBe("CLOSED");
    expect(res.unpaidOrders.map((o) => o.id)).toContain(placed.id);
  });

  it("rejects bad input and unknown / other-branch sessions", async () => {
    expect(await rejection(close(cashier, 1, "-5"))).toBeInstanceOf(ZodError);
    await expectDomainError(close(admin, 99_999_999, "0"), "Day not found");
  });
});

describe("my shifts", () => {
  it("lists only own shifts and hides figures until closed", async () => {
    const s = (await openShift(prisma, cashier2, { registerId: regD, openingBalance: "50" }, NOW)).id;
    await move(cashier2, "DEPOSIT", "20");
    let mine = await listMyShifts(prisma, cashier2);
    const open = mine.rows.find((r) => r.id === s)!;
    expect(open.status).toBe("OPEN");
    expect(open.expectedBalance).toBeNull();
    expect(open.countedBalance).toBeNull();
    expect(open.difference).toBeNull();
    expect(mine.rows.every((r) => r.id === s || r.status === "CLOSED")).toBe(true);
    await close(cashier2, s, "65");
    mine = await listMyShifts(prisma, cashier2);
    const closed = mine.rows.find((r) => r.id === s)!;
    expect([closed.expectedBalance, closed.countedBalance, closed.difference]).toEqual(["70.00", "65.00", "-5.00"]);
    // another cashier's shift never leaks into cashier A's list
    const theirs = (await openShift(prisma, refunder, { registerId: regC, openingBalance: "5" }, NOW)).id;
    expect((await listMyShifts(prisma, cashier2)).rows.some((r) => r.id === theirs)).toBe(false);
    expect((await listMyShifts(prisma, refunder)).rows.some((r) => r.id === s)).toBe(false);
    await close(refunder, theirs, "5");
    // a manager asking for "my shifts" still only gets their own
    const other = await listMyShifts(prisma, admin);
    expect(other.rows.find((r) => r.id === s)).toBeUndefined();
  });
});

describe("cash movements", () => {
  it("need an open shift", async () => {
    await expectDomainError(move(cashier2, "DEPOSIT", "10"), "Start your day at the till first");
  });

  it("cashier withdrawal over the expected balance is refused; manager may", async () => {
    const s = (await openShift(prisma, cashier2, { registerId: regD, openingBalance: "100" }, NOW)).id;
    await expectDomainError(move(cashier2, "WITHDRAWAL", "100.01"), "That is more than is in the drawer");
    const key = randomUUID();
    const ok = await move(cashier2, "WITHDRAWAL", "100", key);
    expect(ok.expectedBalance).toBeNull();
    expect((await move(cashier2, "WITHDRAWAL", "100", key)).expectedBalance).toBeNull(); // replay hides it too
    await close(cashier2, s, "0");

    const m = (await openShift(prisma, refunder, { registerId: regD, openingBalance: "10" }, NOW)).id;
    const over = await move(refunder, "WITHDRAWAL", "25");
    expect(over.expectedBalance).toBe("-15.00");
    await close(refunder, m, "0");
  });


  it("rejects amount ≤ 0 and short reasons", async () => {
    expect(await rejection(move(cashier2, "DEPOSIT", "0"))).toBeInstanceOf(ZodError);
    expect(
      await rejection(recordCashMovement(prisma, cashier2, { type: "DEPOSIT", amount: "1", reason: "x", idempotencyKey: randomUUID() }, NOW)),
    ).toBeInstanceOf(ZodError);
  });
});

describe("one OPEN session per register", () => {
  it("opening on a register another user has open → DomainError naming them", async () => {
    const s = (await openShift(prisma, cashier, { registerId: regC, openingBalance: "0" }, NOW)).id;
    await expectDomainError(openShift(prisma, cashier2, { registerId: regC, openingBalance: "0" }, NOW), new RegExp(`Counter C.*${cashier.name}`));
    expect(await getOpenShift(prisma, cashier2)).toBeNull();
    await close(cashier, s, "0");
  });

  it("two users opening the same register concurrently → exactly one", async () => {
    const settled = await Promise.allSettled([
      openShift(prisma, cashier, { registerId: regC, openingBalance: "0" }, NOW),
      openShift(prisma, cashier2, { registerId: regC, openingBalance: "0" }, NOW),
    ]);
    expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.cashRegisterSession.count({ where: { registerId: regC, status: "OPEN" } })).toBe(1);
    const open = await prisma.cashRegisterSession.findFirstOrThrow({ where: { registerId: regC, status: "OPEN" } });
    await close(admin, open.id, "0");
  });
});

describe("whose drawer the cash goes to", () => {
  const pay = (u: AuthUser, id: number) => payOrder(prisma, u, { orderId: id, paymentIdempotencyKey: randomUUID(), tenders: [{ method: "CASH", amount: "60" }] }, NOW);
  const order = (u: AuthUser) => placeOrder(prisma, u, { idempotencyKey: randomUUID(), orderType: "TAKEAWAY", items: [{ variantId: coke, quantity: 1 }] }, NOW);
  const sessionOf = async (orderId: number) => (await prisma.cashRegisterTransaction.findFirstOrThrow({ where: { orderId, type: "CASH_SALE" } })).sessionId;

  it("several tills: each cashier's sales land in their own drawer; someone without one must start a day", async () => {
    const a = (await openShift(prisma, cashier, { registerId: regC, openingBalance: "0" }, NOW)).id;
    const b = (await openShift(prisma, cashier2, { registerId: regD, openingBalance: "0" }, NOW)).id;
    const first = await order(cashier);
    await pay(cashier, first.id); // the other till was opened last
    expect(await sessionOf(first.id)).toBe(a);
    const second = await order(cashier2);
    await pay(cashier2, second.id);
    expect(await sessionOf(second.id)).toBe(b);
    expect(await getOpenShift(prisma, seller)).toBeNull();
    await expectDomainError(order(seller), "Start your day at the till first");

    // A manager without a till refunds from the till that took the money.
    const manager: AuthUser = { ...refunder, permissions: refunder.permissions.filter((p) => p !== "pos.sell") };
    const item = (await prisma.orderItem.findFirstOrThrow({ where: { orderId: first.id } })).id;
    await refundOrder(prisma, manager, { orderId: first.id, idempotencyKey: randomUUID(), items: [{ orderItemId: item, quantity: 1 }], method: "CASH", reason: "Flat drink" }, NOW);
    expect((await prisma.cashRegisterTransaction.findFirstOrThrow({ where: { orderId: first.id, type: "CASH_REFUND" } })).sessionId).toBe(a);
    await close(cashier, a, "0");
    await close(cashier2, b, "60");
  });

  it("one till: a second cashier shares it, may move cash and end the day", async () => {
    await prisma.cashRegister.updateMany({ where: { id: { not: regC } }, data: { isActive: false } });
    try {
      const s = (await openShift(prisma, cashier, { registerId: regC, openingBalance: "100" }, NOW)).id;
      expect((await getOpenShift(prisma, cashier2))!.id).toBe(s);
      const o = await order(cashier2);
      await pay(cashier2, o.id);
      await move(cashier2, "DEPOSIT", "40");
      const key = randomUUID();
      const done = await close(cashier2, s, "200", key);
      expect(done.session).toMatchObject({ expectedBalance: "200.00", difference: "0.00", closedByName: cashier2.name });
      expect((await close(cashier2, s, "200", key)).session).toEqual(done.session);
      expect(await rejection(getSessionReport(prisma, cashier2, s))).toBeInstanceOf(ForbiddenError);
    } finally {
      await prisma.cashRegister.updateMany({ where: { id: { in: [regA, regB, regD] } }, data: { isActive: true } });
    }
  });
});

describe("reports and lists", () => {
  it("cashier sees only own sessions and reports; manager sees all", async () => {
    const own = await listSessions(prisma, cashier, { userId: seller.id });
    expect(own.rows.length).toBeGreaterThan(0);
    expect(own.rows.every((r) => r.userId === cashier.id)).toBe(true);
    const all = await listSessions(prisma, seller, { registerId: regD, status: "CLOSED" });
    expect(all.rows.every((r) => r.registerId === regD && r.status === "CLOSED")).toBe(true);
    expect(new Set(all.rows.map((r) => r.userId)).size).toBeGreaterThan(1);
    const sellerSession = (await prisma.cashRegisterSession.findFirstOrThrow({ where: { userId: seller.id } })).id;
    expect(await rejection(getSessionReport(prisma, cashier, sellerSession))).toBeInstanceOf(ForbiddenError);
  });

  it("lists by Dhaka date and shows a live expected balance for open shifts", async () => {
    const s = (await openShift(prisma, cashier2, { registerId: regD, openingBalance: "20" }, NOW)).id;
    await move(cashier2, "DEPOSIT", "5");
    const res = await listSessions(prisma, seller, { status: "OPEN", from: "2034-08-01", to: "2034-08-01" });
    expect(res.rows.find((r) => r.id === s)).toMatchObject({ expectedBalance: "25.00", countedBalance: null, difference: null });
    expect((await listSessions(prisma, seller, { from: "2034-08-02", to: "2034-08-03" })).total).toBe(0);
    await close(cashier2, s, "25");
  });
});

describe("registers admin", () => {
  it("needs register.manage", async () => {
    expect(await rejection(createRegister(prisma, cashier, { name: "Nope" }))).toBeInstanceOf(ForbiddenError);
  });

  it("create, rename (unique per branch), deactivate (not with an open shift)", async () => {
    const r = await createRegister(prisma, seller, { name: "  Counter   Z " });
    expect(r.name).toBe("Counter Z");
    await expectDomainError(createRegister(prisma, seller, { name: "Counter B" }), "A till with this name already exists");
    await expectDomainError(renameRegister(prisma, seller, { id: r.id, name: "Counter B" }), "A till with this name already exists");
    expect((await renameRegister(prisma, seller, { id: r.id, name: "Counter Y" })).name).toBe("Counter Y");

    const s = (await openShift(prisma, cashier, { registerId: r.id, openingBalance: "0" }, NOW)).id;
    await expectDomainError(setRegisterActive(prisma, seller, { id: r.id, isActive: false }), "This till is open. End its day first.");
    await close(cashier, s, "0");
    expect((await setRegisterActive(prisma, seller, { id: r.id, isActive: false })).isActive).toBe(false);
    await expectDomainError(openShift(prisma, cashier, { registerId: r.id, openingBalance: "0" }, NOW), "Till not found");
    const list = await listRegistersAdmin(prisma, seller);
    expect(list.find((x) => x.id === r.id)).toMatchObject({ isActive: false, openSession: null });
    expect(list.find((x) => x.id === regA)).toBeDefined();
  });
});
