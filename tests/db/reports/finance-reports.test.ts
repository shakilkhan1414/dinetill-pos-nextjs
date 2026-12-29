import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { customRange, type DateRange } from "@/lib/dates";
import type { AuthUser } from "@/lib/auth/login";
import { ForbiddenError, loadAuthUser } from "@/lib/rbac/check";
import { getDashboard } from "@/server/analytics/dashboard";
import { openShift } from "@/server/pos/shifts";
import { closeShift } from "@/server/register/sessions";
import { getSessionReport } from "@/server/register/report";
import { getReport, listReports, type ReportParams, type ReportResult } from "@/server/reports/framework";
import "@/server/reports/finance-reports";
import { reportToCsv } from "@/server/reports/export/csv";
import { createFixtures } from "../fixtures/orders";
import { canSell } from "../fixtures/actors";
import { resetTestDb } from "../reset";

/*
 * Finance reports: profit & loss (RF1: equals the dashboard's estimated profit),
 * expenses, cash register (expected = stored expectedBalance), and financial
 * gating (RF2: a MANAGER gets no profit/difference cells; P&L is forbidden).
 */

const NOW = new Date("2026-12-11T06:00:00Z");
const at = (ymd: string, hhmm = "12:00") => new Date(`${ymd}T${hhmm}:00+06:00`);
const day = (ymd: string) => customRange(ymd, ymd);
const fx = createFixtures(prisma);

let admin: AuthUser;
let manager: AuthUser;
let cashier: AuthUser;
let closedSessionId: number;
let openSessionId: number;

const wings2Coke1 = (refundedQty = 0) => [
  { productSlug: "crispy-chicken-wings", variantName: "5 pcs", quantity: 2, refundedQty, unitCost: "30" },
  { productSlug: "coke-250ml", variantName: "250ml", quantity: 1, unitCost: "25" },
];

const params = (range: DateRange, extra?: Record<string, string>, more: Partial<ReportParams> = {}): ReportParams => ({
  range,
  page: 1,
  pageSize: 100,
  extra,
  ...more,
});

async function run(slug: string, user: AuthUser, p: ReportParams): Promise<ReportResult> {
  const def = getReport(slug);
  if (!def) throw new Error(`report ${slug} not registered`);
  return def.run(prisma, user, p);
}

const load = async (u: string) => (await loadAuthUser(await fx.userId(u), prisma))!;

async function categoryId(name: string) {
  return (await prisma.expenseCategory.findUniqueOrThrow({ where: { name } })).id;
}

beforeAll(async () => {
  await resetTestDb();
  admin = await load("admin");
  manager = await load("manager");
  cashier = await load("cashier");

  // Same scenario as the dashboard test (11-02 .. 11-09).
  await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-02"), items: wings2Coke1() });
  await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-03"), paymentStatus: "PARTIALLY_REFUNDED", items: wings2Coke1(1) });
  await fx.order({ cashierId: admin.id, completedAt: at("2026-11-04"), items: wings2Coke1(), orderDiscountAmount: "10", taxRate: "5", taxAmount: "12.50" });
  await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-04", "13:00"), status: "CANCELLED", items: wings2Coke1() });
  await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-04", "14:00"), status: "SERVED", paymentStatus: "UNPAID", items: wings2Coke1() });
  const f = await fx.order({
    cashierId: cashier.id,
    completedAt: at("2026-11-05"),
    items: wings2Coke1(),
    payments: [
      { method: "CARD", amount: "100" },
      { method: "CASH", amount: "160" },
    ],
  });
  await fx.refund(f.id, "50", at("2026-11-05", "15:00"), manager.id);
  await fx.expense("100", at("2026-11-05", "09:00"), admin.id);
  await fx.expense("70", at("2026-11-05", "10:00"), admin.id, { deletedAt: at("2026-11-05", "11:00") });
  await fx.expense("40", at("2026-11-06", "00:00"), admin.id);
  const g = await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-07"), items: wings2Coke1() });
  await fx.refund(g.id, "50", at("2026-11-08", "11:00"), manager.id);
  await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-09"), status: "REFUNDED", paymentStatus: "REFUNDED", items: wings2Coke1(2) });
  // October: one order late on 10-31 Dhaka (month grouping).
  await fx.order({ cashierId: cashier.id, completedAt: new Date("2026-10-31T17:30:00Z"), items: wings2Coke1() });

  // An ingredient purchase on 11-05: counted in profit & loss as Purchases, separately from expenses.
  await prisma.purchase.create({
    data: {
      branchId: admin.branchId,
      purchaseDate: new Date("2026-11-05T00:00:00Z"),
      total: "30",
      paymentMethod: "CASH",
      createdById: admin.id,
      items: { create: [{ name: "Onion", quantity: "2", unit: "kg", unitPrice: "15", lineTotal: "30" }] },
    },
  });

  // Expenses report scenario on 11-20: three categories, receipt, from register, a card one.
  await prisma.expense.create({
    data: { branchId: admin.branchId, categoryId: await categoryId("Shop rent"), amount: "5000", date: at("2026-11-20", "09:00"), paymentMethod: "BKASH", note: "November rent", attachment: "receipts/rent.pdf", createdById: admin.id },
  });
  await prisma.expense.create({
    data: { branchId: admin.branchId, categoryId: await categoryId("Gas"), amount: "300.50", date: at("2026-11-20", "10:00"), paymentMethod: "CASH", paidFromRegister: true, createdById: manager.id },
  });
  await prisma.expense.create({
    data: { branchId: admin.branchId, categoryId: await categoryId("Gas"), amount: "199.50", date: at("2026-11-20", "11:00"), paymentMethod: "CARD", createdById: manager.id },
  });
  await prisma.expense.create({
    data: { branchId: admin.branchId, categoryId: await categoryId("Other"), amount: "10", date: at("2026-11-20", "12:00"), createdById: admin.id, deletedAt: at("2026-11-20", "13:00") },
  });

  // Cash register on 11-25: a closed shift (cashier) and an open one (manager, second register).
  const counter1 = await prisma.cashRegister.findFirstOrThrow({ where: { branchId: admin.branchId, name: "Counter 1" } });
  const counter2 = await prisma.cashRegister.create({ data: { branchId: admin.branchId, name: "Counter 2" } });
  closedSessionId = (await openShift(prisma, cashier, { registerId: counter1.id, openingBalance: "1000" }, at("2026-11-25", "09:00"))).id;
  const txn = (sessionId: number, userId: number, type: "CASH_SALE" | "CASH_REFUND" | "CASH_EXPENSE" | "CASH_PURCHASE" | "DEPOSIT" | "WITHDRAWAL", amount: string) =>
    prisma.cashRegisterTransaction.create({ data: { sessionId, type, amount, userId, createdAt: at("2026-11-25", "10:00") } });
  await txn(closedSessionId, cashier.id, "CASH_SALE", "260");
  await txn(closedSessionId, cashier.id, "CASH_SALE", "125.50");
  await txn(closedSessionId, cashier.id, "CASH_REFUND", "50");
  await txn(closedSessionId, cashier.id, "CASH_EXPENSE", "100");
  await txn(closedSessionId, cashier.id, "CASH_PURCHASE", "30");
  await txn(closedSessionId, cashier.id, "DEPOSIT", "500");
  await txn(closedSessionId, cashier.id, "WITHDRAWAL", "200");
  await closeShift(prisma, cashier, { sessionId: closedSessionId, countedBalance: "1495.00", idempotencyKey: randomUUID() }, at("2026-11-25", "21:00"));
  openSessionId = (await openShift(prisma, canSell(manager), { registerId: counter2.id, openingBalance: "200" }, at("2026-11-25", "15:00"))).id;
  await txn(openSessionId, manager.id, "CASH_SALE", "80");
  // Opened outside the range: not listed.
  await openShift(prisma, canSell(admin), { registerId: counter1.id, openingBalance: "5" }, at("2026-11-26", "09:00"));
});

afterAll(async () => {
  await resetTestDb();
});

describe("profit-loss", () => {
  it("day 11-05: net 210, COGS 85, purchases 30, expenses 100, profit −5", async () => {
    const r = await run("profit-loss", admin, params(day("2026-11-05")));
    expect(r.rows).toEqual([
      {
        period: "2026-11-05",
        orders: 1,
        grossSales: "260.00",
        tax: "0.00",
        refunds: "50.00",
        netSales: "210.00",
        cogs: "85.00",
        purchases: "30.00",
        expenses: "100.00",
        profit: "-5.00",
      },
    ]);
    expect(r.totals).toMatchObject({ period: "Total", netSales: "210.00", profit: "-5.00" });
    expect(r.notes?.some((n) => /purchases = ingredients/i.test(n))).toBe(true);
  });

  it.each([
    ["2026-11-05", "2026-11-05"],
    ["2026-11-01", "2026-11-09"],
    ["2026-11-04", "2026-11-08"],
    ["2026-10-25", "2026-11-30"],
  ])("RF1: totals equal the dashboard KPIs for %s..%s", async (from, to) => {
    const range = customRange(from, to);
    const dash = await getDashboard(prisma, admin, range, NOW);
    for (const groupBy of ["day", "month"]) {
      const r = await run("profit-loss", admin, params(range, { groupBy }, { pageSize: "all" }));
      expect(r.totals).toMatchObject({ orders: dash.kpis.orders, grossSales: dash.kpis.totalSales, expenses: dash.kpis.expenses, profit: dash.kpis.estimatedProfit });
    }
  });

  it("zero-fills days; a refund the day after its sale counts on the refund day", async () => {
    const r = await run("profit-loss", admin, params(customRange("2026-11-06", "2026-11-08")));
    expect(r.rows.map((x) => [x.period, x.netSales, x.expenses, x.profit])).toEqual([
      ["2026-11-06", "0.00", "40.00", "-40.00"],
      ["2026-11-07", "260.00", "0.00", "175.00"],
      ["2026-11-08", "-50.00", "0.00", "-50.00"],
    ]);
  });

  it("month grouping: Dhaka months (10-31 23:30 Dhaka is October)", async () => {
    const r = await run("profit-loss", admin, params(customRange("2026-10-25", "2026-11-30"), { groupBy: "month" }));
    expect(r.rows.map((x) => x.period)).toEqual(["2026-10", "2026-11"]);
    expect(r.rows[0]).toMatchObject({ orders: 1, grossSales: "260.00", cogs: "85.00", profit: "175.00" });
    expect(r.total).toBe(2);
  });

  it("RF2: forbidden without reports.financial and hidden from the manager's list", async () => {
    await expect(run("profit-loss", manager, params(day("2026-11-05")))).rejects.toBeInstanceOf(ForbiddenError);
    expect(listReports(manager).map((d) => d.slug)).not.toContain("profit-loss");
    expect(listReports(admin).map((d) => d.slug)).toContain("profit-loss");
  });
});

describe("expenses", () => {
  it("lists each non-deleted expense with receipt / register flags and category totals", async () => {
    const r = await run("expenses", admin, params(day("2026-11-20")));
    expect(r.total).toBe(3);
    expect(r.rows).toEqual([
      { date: "2026-11-20", category: "Gas", method: "CARD", amount: "199.50", note: null, receipt: "No", paidFromRegister: "No", createdBy: "Manager" },
      { date: "2026-11-20", category: "Gas", method: "CASH", amount: "300.50", note: null, receipt: "No", paidFromRegister: "Yes", createdBy: "Manager" },
      { date: "2026-11-20", category: "Shop rent", method: "BKASH", amount: "5000.00", note: "November rent", receipt: "Yes", paidFromRegister: "No", createdBy: "Admin" },
    ]);
    expect(r.totals).toMatchObject({ amount: "5500.00" });
    expect(r.notes).toContain("By category: Shop rent: 5000.00; Gas: 500.00");
  });

  it("total equals the dashboard expenses KPI; purchases never appear", async () => {
    for (const range of [day("2026-11-05"), customRange("2026-11-01", "2026-11-30")]) {
      const r = await run("expenses", admin, params(range));
      const dash = await getDashboard(prisma, admin, range, NOW);
      expect(r.totals?.amount).toBe(dash.kpis.expenses);
    }
  });

  it("method filter, search and paging", async () => {
    const card = await run("expenses", admin, params(day("2026-11-20"), { method: "CARD" }));
    expect(card.rows.map((x) => x.amount)).toEqual(["199.50"]);
    const gas = await run("expenses", admin, params(day("2026-11-20"), undefined, { search: "gas", pageSize: 25 }));
    expect(gas.total).toBe(2);
    const sorted = await run("expenses", admin, params(day("2026-11-20"), undefined, { sort: { key: "amount", dir: "desc" }, pageSize: 25, page: 1 }));
    expect(sorted.rows.map((x) => x.amount)).toEqual(["5000.00", "300.50", "199.50"]);
  });

  it("an expense stored at Dhaka midnight shows its own Dhaka day in the row and the CSV", async () => {
    // 2026-12-13 Dhaka = 2026-12-12T18:00Z; the ISO instant would print (and render) as 12 Dec.
    const cat = await prisma.expenseCategory.create({ data: { name: "Old supplies--deleted-77" } });
    await prisma.expense.create({
      data: { branchId: admin.branchId, categoryId: cat.id, amount: "42", date: new Date("2026-12-12T18:00:00Z"), paymentMethod: "CASH", createdById: admin.id },
    });
    const r = await run("expenses", admin, params(day("2026-12-13")));
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ date: "2026-12-13", category: "Old supplies", amount: "42.00" });
    expect(r.columns.find((c) => c.key === "date")?.kind).toBe("date");
    const csv = reportToCsv(r);
    expect(csv).toContain("2026-12-13");
    expect(csv).not.toContain("2026-12-12");
    expect(csv).not.toContain("T18:00");
    expect(csv).not.toContain("--deleted-");
    expect(r.notes?.[0]).toBe("By category: Old supplies: 42.00");
    // Not on the Dhaka day before.
    expect((await run("expenses", admin, params(day("2026-12-12")))).total).toBe(0);
  });

  it("totals, count and category breakdown follow the search", async () => {
    const gas = await run("expenses", admin, params(day("2026-11-20"), undefined, { search: "gas", pageSize: 25 }));
    expect(gas.totals).toMatchObject({ category: "2 expenses", amount: "500.00" });
    expect(gas.notes?.[0]).toBe("By category: Gas: 500.00");
    const all = await run("expenses", admin, params(day("2026-11-20"), undefined, { pageSize: 25 }));
    expect(all.totals).toMatchObject({ category: "3 expenses", amount: "5500.00" });
  });

  it("needs expenses.manage (manager yes, cashier no)", async () => {
    await expect(run("expenses", manager, params(day("2026-11-20")))).resolves.toMatchObject({ total: 3 });
    await expect(run("expenses", cashier, params(day("2026-11-20")))).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("cash-register", () => {
  it("per shift: subtotals, expected = the stored expectedBalance, counted and difference", async () => {
    const r = await run("cash-register", admin, params(day("2026-11-25")));
    expect(r.total).toBe(2);
    const closed = r.rows.find((x) => x.status === "Closed")!;
    const stored = await prisma.cashRegisterSession.findUniqueOrThrow({ where: { id: closedSessionId } });
    // 1000 + 385.50 − 50 − 100 − 30 + 500 − 200 = 1505.50; counted 1495 → −10.50
    expect(closed).toEqual({
      register: "Counter 1",
      cashier: "Cashier",
      status: "Closed",
      openedAt: at("2026-11-25", "09:00").toISOString(),
      closedAt: at("2026-11-25", "21:00").toISOString(),
      opening: "1000.00",
      sales: "385.50",
      refunds: "50.00",
      expenses: "100.00",
      purchases: "30.00",
      deposits: "500.00",
      withdrawals: "200.00",
      expected: "1505.50",
      counted: "1495.00",
      difference: "-10.50",
    });
    expect(closed.expected).toBe(stored.expectedBalance!.toFixed(2));
    const report = await getSessionReport(prisma, admin, closedSessionId);
    expect(closed.expected).toBe(report.expectedBalance);
    expect(closed.difference).toBe(report.difference);
  });

  it("an open shift shows the live expected and no count", async () => {
    const r = await run("cash-register", admin, params(day("2026-11-25")));
    const open = r.rows.find((x) => x.status === "Open")!;
    expect(open).toMatchObject({ register: "Counter 2", cashier: "Manager", opening: "200.00", sales: "80.00", expected: "280.00", counted: null, difference: null, closedAt: null });
    expect(r.rows[0].status).toBe("Open"); // newest first
    expect(r.totals).toMatchObject({ expected: "1785.50", sales: "465.50", difference: "-10.50" });
  });

  it("totals follow the search (matching days only)", async () => {
    const r = await run("cash-register", admin, params(day("2026-11-25"), undefined, { search: "counter 1" }));
    expect(r.total).toBe(1);
    expect(r.totals).toMatchObject({ cashier: "1 day", sales: "385.50", expected: "1505.50", counted: "1495.00", difference: "-10.50" });
  });

  it("P8-R4: a manager (register.manage) sees expected, counted and difference like the register page", async () => {
    expect(manager.permissions).toContain("register.manage");
    expect(manager.permissions).not.toContain("reports.financial");
    const r = await run("cash-register", manager, params(day("2026-11-25")));
    expect(r.columns.map((c) => c.key)).toEqual(expect.arrayContaining(["expected", "counted", "difference"]));
    expect(r.rows.find((x) => x.status === "Closed")).toMatchObject({ expected: "1505.50", counted: "1495.00", difference: "-10.50" });
    expect(r.totals).toMatchObject({ expected: "1785.50", counted: "1495.00", difference: "-10.50" });
  });

  it("P8-R4: a user with only reports.sales gets none of expected / counted / difference", async () => {
    const salesOnly: AuthUser = { ...manager, permissions: ["reports.sales"] };
    const r = await run("cash-register", salesOnly, params(day("2026-11-25")));
    const hidden = ["expected", "counted", "difference"];
    const keys = new Set([...r.columns.map((c) => c.key), ...r.rows.flatMap((x) => Object.keys(x)), ...Object.keys(r.totals ?? {})]);
    for (const k of hidden) expect(keys.has(k)).toBe(false);
    expect(r.rows.find((x) => x.status === "Closed")).toMatchObject({ opening: "1000.00", sales: "385.50", withdrawals: "200.00" });
    expect(r.total).toBe(2);
  });
});
