import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { customRange, type DateRange } from "@/lib/dates";
import type { AuthUser } from "@/lib/auth/login";
import { ForbiddenError, loadAuthUser } from "@/lib/rbac/check";
import { getDashboard } from "@/server/analytics/dashboard";
import { getEmployeePerformance } from "@/server/employees/performance";
import { getReport, type ReportParams, type ReportResult } from "@/server/reports/framework";
import { REFUND_TYPE } from "@/server/reports/ops-reports";
import { createFixtures } from "../fixtures/orders";
import { resetTestDb } from "../reset";

/*
 * Operations reports: employee sales (= performance / dashboard), inventory
 * (dashboard low-stock rule), stock wastage (WASTAGE only), refunds &
 * cancellations (partial refunds + cancellations), and RF2 gating.
 */

const NOW = new Date("2026-12-11T06:00:00Z");
const at = (ymd: string, hhmm = "12:00") => new Date(`${ymd}T${hhmm}:00+06:00`);
const day = (ymd: string) => customRange(ymd, ymd);
const fx = createFixtures(prisma);
const RANGE = customRange("2026-11-02", "2026-11-04");
const FINANCIAL_KEYS = ["cashDifference", "avgCost", "stockValue", "cost", "difference", "profit", "cogs"];

let admin: AuthUser;
let manager: AuthUser;
let cashier: AuthUser;
let partialInvoice: string;
let fullInvoice: string;
let cancelledInvoice: string;

const items = (refundedQty = 0) => [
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

function expectNoFinancial(r: ReportResult) {
  expect(r.columns.some((c) => c.financial)).toBe(false);
  const keys = new Set([...r.rows.flatMap((x) => Object.keys(x)), ...Object.keys(r.totals ?? {}), ...r.columns.map((c) => c.key)]);
  for (const k of FINANCIAL_KEYS) expect(keys.has(k)).toBe(false);
}

beforeAll(async () => {
  await resetTestDb();
  admin = await load("admin");
  manager = await load("manager");
  cashier = await load("cashier");

  // Employee sales (same scenario as the performance test).
  const o1 = await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-02"), items: items() });
  partialInvoice = o1.invoiceNo;
  await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-03"), paymentStatus: "PARTIALLY_REFUNDED", items: items(1), orderDiscountAmount: "10" });
  await fx.order({ cashierId: manager.id, completedAt: at("2026-11-03", "23:30"), items: items() });
  const cancelled = await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-04"), status: "CANCELLED", items: items() });
  cancelledInvoice = cancelled.invoiceNo;
  await prisma.order.update({ where: { id: cancelled.id }, data: { cancelledAt: at("2026-11-04"), cancelledById: manager.id, cancelReason: "Customer left" } });
  await fx.order({ cashierId: cashier.id, completedAt: null, paymentStatus: "UNPAID", status: "PENDING", items: items() });
  await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-20"), items: items() });
  await fx.refund(o1.id, "40", at("2026-11-03"), manager.id); // partial (40 of 260)
  const full = await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-03", "10:00"), status: "REFUNDED", paymentStatus: "REFUNDED", items: items(2) });
  fullInvoice = full.invoiceNo;
  const fr = await fx.refund(full.id, "260", at("2026-11-04", "09:00"), cashier.id);
  await prisma.refund.update({ where: { id: fr.id }, data: { approvedById: manager.id, reason: "Wrong order", method: "BKASH" } });
  const s = await fx.openSession(cashier.id, at("2026-11-02", "09:00"));
  await prisma.cashRegisterSession.update({
    where: { id: s.id },
    data: { status: "CLOSED", closedAt: at("2026-11-02", "20:00"), closedById: cashier.id, difference: "-15.50", expectedBalance: "100", countedBalance: "84.50" },
  });

});

afterAll(async () => {
  await resetTestDb();
});

describe("employee-sales", () => {
  it("rows equal getEmployeePerformance and the dashboard byEmployee", async () => {
    const r = await run("employee-sales", admin, params(RANGE));
    const perf = await getEmployeePerformance(prisma, admin, RANGE);
    expect(r.rows).toEqual(
      perf.rows.map((p) => ({
        employee: p.name,
        orders: p.orders,
        sales: p.sales,
        pieces: p.pieces,
        avgOrderValue: p.avgOrderValue,
        discounts: p.discounts,
        refundCount: p.refundCount,
        refundAmount: p.refundAmount,
        cancels: p.voids,
        cashDifference: p.cashDifference,
      })),
    );
    const dash = await getDashboard(prisma, admin, RANGE, NOW);
    expect(r.rows.map((x) => ({ name: x.employee, orders: x.orders, sales: x.sales, pieces: x.pieces }))).toEqual(
      dash.series.byEmployee.map((e) => ({ name: e.name, orders: e.orders, sales: e.sales, pieces: e.pieces })),
    );
    expect(r.totals).toMatchObject({ orders: dash.kpis.orders, sales: dash.kpis.totalSales, pieces: dash.kpis.piecesSold, refundAmount: dash.kpis.refunds });
  });

  it("cashier row: discounts, refunds issued, cancels, cash difference", async () => {
    const r = await run("employee-sales", admin, params(RANGE));
    expect(r.rows.find((x) => x.employee === "Cashier")).toMatchObject({ orders: 3, discounts: "10.00", refundCount: 1, refundAmount: "260.00", cashDifference: "-15.50" });
    expect(r.rows.find((x) => x.employee === "Manager")).toMatchObject({ refundCount: 1, refundAmount: "40.00", cancels: 1 });
  });

  it("RF2: a manager gets no cash difference; works with reports.sales alone", async () => {
    const m = await run("employee-sales", manager, params(RANGE));
    expectNoFinancial(m);
    expect(m.rows.length).toBeGreaterThan(0);
    const salesOnly: AuthUser = { ...manager, permissions: ["reports.sales"] };
    await expect(run("employee-sales", salesOnly, params(RANGE))).resolves.toMatchObject({ total: m.total });
    await expect(run("employee-sales", cashier, params(RANGE))).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("refunds-cancellations", () => {
  it("lists partial and full refunds and cancellations, newest first", async () => {
    const r = await run("refunds-cancellations", manager, params(RANGE));
    expect(r.rows).toEqual([
      { type: REFUND_TYPE.cancel, invoiceNo: cancelledInvoice, date: at("2026-11-04").toISOString(), amount: "260.00", method: "CASH", reason: "Customer left", by: "Manager", approvedBy: null },
      { type: REFUND_TYPE.full, invoiceNo: fullInvoice, date: at("2026-11-04", "09:00").toISOString(), amount: "260.00", method: "BKASH", reason: "Wrong order", by: "Cashier", approvedBy: "Manager" },
      { type: REFUND_TYPE.partial, invoiceNo: partialInvoice, date: at("2026-11-03").toISOString(), amount: "40.00", method: "CASH", reason: "fixture", by: "Manager", approvedBy: null },
    ]);
    const dash = await getDashboard(prisma, admin, RANGE, NOW);
    expect(r.totals?.amount).toBe(dash.kpis.refunds);
    expect(r.notes?.join(" ")).toMatch(/Cancellations: 1 orders worth 260\.00/);
  });

  it("type filter and search", async () => {
    const refunds = await run("refunds-cancellations", manager, params(RANGE, { kind: "refund" }));
    expect(refunds.rows.map((x) => x.type)).toEqual([REFUND_TYPE.full, REFUND_TYPE.partial]);
    const cancels = await run("refunds-cancellations", manager, params(RANGE, { kind: "cancel" }));
    expect(cancels.rows.map((x) => x.invoiceNo)).toEqual([cancelledInvoice]);
    const search = await run("refunds-cancellations", manager, params(RANGE, undefined, { search: "wrong" }));
    expect(search.total).toBe(1);
    // Totals and notes follow the search.
    expect(search.totals).toMatchObject({ amount: "260.00" });
    expect(search.notes?.join(" ")).toMatch(/Refunds: 1, totalling 260\.00.*Cancellations: 0 orders worth 0\.00/);
  });

  it("Full = cumulative refunds up to this one reach the order total (earlier refunds outside the range count)", async () => {
    const o = await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-15", "10:00"), items: items() }); // total 260
    await fx.refund(o.id, "100", at("2026-11-15", "11:00"), manager.id);
    await fx.refund(o.id, "160", at("2026-11-16", "11:00"), manager.id);
    const both = await run("refunds-cancellations", manager, params(customRange("2026-11-15", "2026-11-16"), { kind: "refund" }));
    expect(both.rows.map((x) => [x.amount, x.type])).toEqual([
      ["160.00", REFUND_TYPE.full],
      ["100.00", REFUND_TYPE.partial],
    ]);
    const second = await run("refunds-cancellations", manager, params(day("2026-11-16"), { kind: "refund" }));
    expect(second.rows.map((x) => x.type)).toEqual([REFUND_TYPE.full]);
    const first = await run("refunds-cancellations", manager, params(day("2026-11-15"), { kind: "refund" }));
    expect(first.rows.map((x) => x.type)).toEqual([REFUND_TYPE.partial]);
  });

  it("strips the soft-delete suffix from people's names", async () => {
    const o = await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-17", "10:00"), items: items() });
    const r = await fx.refund(o.id, "10", at("2026-11-17", "11:00"), manager.id);
    const gone = await prisma.user.create({
      data: { username: `gone${Date.now()}#deleted-9`, name: "Gone Person#deleted-9", passwordHash: "x", roleId: (await prisma.role.findUniqueOrThrow({ where: { name: "MANAGER" } })).id, branchId: admin.branchId },
    });
    await prisma.refund.update({ where: { id: r.id }, data: { createdById: gone.id, approvedById: gone.id } });
    const out = await run("refunds-cancellations", manager, params(day("2026-11-17")));
    expect(out.rows[0]).toMatchObject({ by: "Gone Person", approvedBy: "Gone Person" });
  });

  it("cashiers are forbidden", async () => {
    await expect(run("refunds-cancellations", cashier, params(RANGE))).rejects.toBeInstanceOf(ForbiddenError);
  });
});
