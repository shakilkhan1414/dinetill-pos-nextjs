import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import { prisma } from "@/lib/db";
import { customRange, dhakaDayRange, presetRange } from "@/lib/dates";
import type { AuthUser } from "@/lib/auth/login";
import { loadAuthUser } from "@/lib/rbac/check";
import { getDashboard, parseRangeParams } from "@/server/analytics/dashboard";
import type { DashboardData, SeriesPoint } from "@/server/analytics/types";
import { createFixtures } from "./fixtures/orders";

// Fixed clock: 2026-12-11 12:00 in Dhaka. Each scenario lives on its own
// Dhaka day in November so assertions are independent of each other.
const NOW = new Date("2026-12-11T06:00:00Z");
const at = (ymd: string, hhmm = "12:00") => new Date(`${ymd}T${hhmm}:00+06:00`);
const day = (ymd: string) => customRange(ymd, ymd);

const fx = createFixtures(prisma);
let admin: AuthUser;
let cashier: AuthUser;
let managerId: number;
const BRANCH2_CODE = `T4B${Date.now()}`;
let branch2Id: number;

// Snapshots taken BEFORE any fixture is inserted. Assertions on global state
// (now-anchored weekly/monthly/yearly series, today's staff and orders) are
// deltas against these, so other rows in the shared test DB cannot break them.
let baseline: DashboardData;
let baselineToday: DashboardData;

/** after − before for one series point (a missing point counts as zero). */
function delta(after: SeriesPoint | undefined, before: SeriesPoint | undefined): SeriesPoint {
  return {
    sales: new Decimal(after?.sales ?? 0).sub(before?.sales ?? 0).toFixed(2),
    orders: (after?.orders ?? 0) - (before?.orders ?? 0),
    pieces: (after?.pieces ?? 0) - (before?.pieces ?? 0),
  };
}

const wings2Coke1 = (refundedQty = 0) => [
  { productSlug: "crispy-chicken-wings", variantName: "5 pcs", quantity: 2, refundedQty, unitCost: "30" },
  { productSlug: "coke-250ml", variantName: "250ml", quantity: 1, unitCost: "25" },
];

beforeAll(async () => {
  admin = (await loadAuthUser(await fx.userId("admin"), prisma))!;
  cashier = (await loadAuthUser(await fx.userId("cashier"), prisma))!;
  managerId = await fx.userId("manager");
  baseline = await getDashboard(prisma, admin, day("2026-11-02"), NOW);
  baselineToday = await getDashboard(prisma, admin, customRange("2026-12-10", "2026-12-11"), NOW);

  // 11-02: plain paid order, 2 × Crispy Chicken Wings 5 pcs @100 + Coke @60.
  await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-02"), items: wings2Coke1() });
  // 11-03: same, 1 wings plate refunded (RF3).
  await fx.order({
    cashierId: cashier.id,
    completedAt: at("2026-11-03"),
    paymentStatus: "PARTIALLY_REFUNDED",
    items: wings2Coke1(1),
  });
  // 11-04: one paid order with discount + tax; a CANCELLED and an UNPAID one (RF4).
  await fx.order({
    cashierId: admin.id,
    completedAt: at("2026-11-04"),
    items: wings2Coke1(),
    orderDiscountAmount: "10",
    taxRate: "5",
    taxAmount: "12.50",
  });
  await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-04", "13:00"), status: "CANCELLED", items: wings2Coke1() });
  await fx.order({
    cashierId: cashier.id,
    completedAt: at("2026-11-04", "14:00"),
    status: "SERVED",
    paymentStatus: "UNPAID",
    items: wings2Coke1(),
  });
  // 11-05: paid by split payment; refund 50, expense 100.
  const f = await fx.order({
    cashierId: cashier.id,
    completedAt: at("2026-11-05"),
    items: wings2Coke1(),
    payments: [
      { method: "CARD", amount: "100" },
      { method: "CASH", amount: "160" },
    ],
  });
  await fx.refund(f.id, "50", at("2026-11-05", "15:00"), managerId);
  await fx.expense("100", at("2026-11-05", "09:00"), admin.id);
  // Excluded from 11-05: a soft-deleted expense, and one at exactly the
  // (exclusive) end of 11-05, i.e. 11-06 00:00 Dhaka.
  await fx.expense("70", at("2026-11-05", "10:00"), admin.id, { deletedAt: at("2026-11-05", "11:00") });
  await fx.expense("40", at("2026-11-06", "00:00"), admin.id);
  // 11-07 order refunded on 11-08: the refund belongs to 11-08.
  const g = await fx.order({ cashierId: cashier.id, completedAt: at("2026-11-07"), items: wings2Coke1() });
  await fx.refund(g.id, "50", at("2026-11-08", "11:00"), managerId);
  // 11-09: a fully refunded order (status/paymentStatus REFUNDED) is still a paid order.
  await fx.order({
    cashierId: cashier.id,
    completedAt: at("2026-11-09"),
    status: "REFUNDED",
    paymentStatus: "REFUNDED",
    items: wings2Coke1(2),
  });
  // Completed at 18:30Z on 12-10 = 00:30 on 12-11 in Dhaka.
  await fx.order({ cashierId: cashier.id, completedAt: new Date("2026-12-10T18:30:00Z"), items: wings2Coke1() });

  // Active staff "today" (Dhaka 2026-12-11): cashier has an open register and
  // is clocked in (one person), manager is clocked in, admin clocked out.
  await fx.openSession(cashier.id, at("2026-12-11", "09:00"));

  // A second branch with one of everything on 11-05 and "today"; none of it
  // may leak into MAIN. Admin is clocked out in MAIN, so admin's open session
  // in branch 2 would raise MAIN's activeEmployees if branch scoping broke.
  const b2 = await fx.branch(BRANCH2_CODE);
  branch2Id = b2.branchId;
  const h = await fx.order({
    branchId: branch2Id,
    cashierId: cashier.id,
    completedAt: at("2026-11-05", "13:00"),
    items: wings2Coke1(),
  });
  await fx.refund(h.id, "30", at("2026-11-05", "14:00"), managerId, branch2Id);
  await fx.expense("500", at("2026-11-05", "09:30"), admin.id, { branchId: branch2Id });
  await fx.openSession(admin.id, at("2026-12-11", "09:00"), branch2Id);
});

afterAll(async () => {
  await fx.cleanup();
  await prisma.$disconnect();
});

describe("getDashboard KPIs", () => {
  it("counts a paid order: total 260, 10 pieces", async () => {
    const d = await getDashboard(prisma, admin, day("2026-11-02"), NOW);
    expect(d.kpis.totalSales).toBe("260.00");
    expect(d.kpis.orders).toBe(1);
    expect(d.kpis.piecesSold).toBe(10);
    expect(d.kpis.avgOrderValue).toBe("260.00");
    expect(d.kpis.discounts).toBe("0.00");
    expect(d.kpis.tax).toBe("0.00");
    expect(d.kpis.refunds).toBe("0.00");
    expect(d.kpis.netSales).toBe("260.00");
    expect(d.bestSellingItem).toEqual({ name: "Crispy Chicken Wings", pieces: 10 });
    expect(d.bestCategory).toEqual({ name: "Crispy Bites", sales: "200.00" });
  });

  it("RF3: 2 × 5 pcs with 1 refunded counts 5 pieces", async () => {
    const d = await getDashboard(prisma, admin, day("2026-11-03"), NOW);
    expect(d.kpis.piecesSold).toBe(5);
    expect(d.series.byProduct.find((p) => p.name === "Crispy Chicken Wings")).toMatchObject({ quantity: 1, pieces: 5 });
  });

  it("RF4: cancelled and unpaid orders never count", async () => {
    const d = await getDashboard(prisma, admin, day("2026-11-04"), NOW);
    expect(d.kpis.orders).toBe(1);
    expect(d.kpis.totalSales).toBe("262.50");
    expect(d.kpis.piecesSold).toBe(10);
    expect(d.kpis.avgOrderValue).toBe("262.50");
    expect(d.kpis.discounts).toBe("10.00");
    expect(d.kpis.tax).toBe("12.50");
    expect(d.kpis.netSales).toBe("250.00");
    expect(d.recentOrders).toHaveLength(1);
    expect(d.series.byEmployee).toEqual([{ userId: admin.id, name: "Admin", orders: 1, sales: "262.50", pieces: 10 }]);
  });

  it("a REFUNDED order is still in the paid set (refunded pieces excluded)", async () => {
    const d = await getDashboard(prisma, admin, day("2026-11-09"), NOW);
    expect(d.kpis).toMatchObject({ orders: 1, totalSales: "260.00", piecesSold: 0 });
    expect(d.recentOrders).toHaveLength(1);
  });

  it("refunds subtract in the period the refund happened", async () => {
    const d = await getDashboard(prisma, admin, day("2026-11-05"), NOW);
    expect(d.kpis.refunds).toBe("50.00");
    expect(d.kpis.netSales).toBe("210.00");
  });

  it("a refund on the day after its order counts on the refund day only", async () => {
    const d7 = await getDashboard(prisma, admin, day("2026-11-07"), NOW);
    expect(d7.kpis).toMatchObject({ totalSales: "260.00", orders: 1, refunds: "0.00", netSales: "260.00" });
    const d8 = await getDashboard(prisma, admin, day("2026-11-08"), NOW);
    expect(d8.kpis).toMatchObject({ totalSales: "0.00", orders: 0, refunds: "50.00", netSales: "-50.00" });
  });

  it("financial KPIs: estimatedProfit = netSales − cogs − purchases − expenses (admin)", async () => {
    const d = await getDashboard(prisma, admin, day("2026-11-05"), NOW);
    expect(d.kpis.cogs).toBe("85.00");
    expect(d.kpis.expenses).toBe("100.00");
    expect(d.kpis.estimatedProfit).toBe("25.00");
  });

  it("soft-deleted and out-of-range expenses are excluded", async () => {
    const d5 = await getDashboard(prisma, admin, day("2026-11-05"), NOW);
    expect(d5.kpis.expenses).toBe("100.00"); // not 170 (deleted 70) nor 140 (11-06 00:00)
    const d6 = await getDashboard(prisma, admin, day("2026-11-06"), NOW);
    expect(d6.kpis.expenses).toBe("40.00");
  });

  it("second-branch data never leaks into MAIN", async () => {
    const d = await getDashboard(prisma, admin, day("2026-11-05"), NOW);
    expect(d.kpis).toEqual({
      totalSales: "260.00",
      orders: 1,
      piecesSold: 10,
      netSales: "210.00",
      discounts: "0.00",
      tax: "0.00",
      refunds: "50.00",
      avgOrderValue: "260.00",
      expenses: "100.00",
      purchases: "0.00",
      cogs: "85.00",
      estimatedProfit: "25.00",
    });
    expect(d.recentOrders).toHaveLength(1);
    // Sanity: the branch-2 fixtures are real and visible to a branch-2 user.
    const other = await getDashboard(prisma, { ...admin, branchId: branch2Id }, day("2026-11-05"), NOW);
    expect(other.kpis).toMatchObject({
      orders: 1,
      totalSales: "260.00",
      refunds: "30.00",
      expenses: "500.00",
    });
  });

  it("cashier gets no financial keys", async () => {
    const d = await getDashboard(prisma, cashier, day("2026-11-05"), NOW);
    expect(d.kpis.totalSales).toBe("260.00");
    expect("estimatedProfit" in d.kpis).toBe(false);
    expect("cogs" in d.kpis).toBe(false);
    expect("expenses" in d.kpis).toBe(false);
    expect("wastageCost" in d.kpis).toBe(false);
  });

  it("an order completed 2026-12-10T18:30Z falls on Dhaka 2026-12-11", async () => {
    const both = await getDashboard(prisma, admin, customRange("2026-12-10", "2026-12-11"), NOW);
    expect(both.series.daily.map((p) => p.date)).toEqual(["2026-12-10", "2026-12-11"]);
    expect(delta(both.series.daily[0], baselineToday.series.daily[0])).toEqual({ sales: "0.00", orders: 0, pieces: 0 });
    expect(delta(both.series.daily[1], baselineToday.series.daily[1])).toEqual({ sales: "260.00", orders: 1, pieces: 10 });
    const d11 = await getDashboard(prisma, admin, dhakaDayRange(new Date("2026-12-11T00:00:00+06:00")), NOW);
    expect(d11.kpis.orders - baselineToday.series.daily[1].orders).toBe(1);
  });

  it("empty range is all zeros / null, never fake", async () => {
    const d = await getDashboard(prisma, admin, day("2026-10-01"), NOW);
    expect(d.kpis).toMatchObject({ totalSales: "0.00", orders: 0, piecesSold: 0, avgOrderValue: "0.00", netSales: "0.00" });
    expect(d.bestSellingItem).toBeNull();
    expect(d.bestCategory).toBeNull();
    expect(d.recentOrders).toEqual([]);
    expect(d.series.byCategory).toEqual([]);
  });
});

describe("getDashboard series and widgets", () => {
  it("daily series zero-fills missing days", async () => {
    const d = await getDashboard(prisma, admin, customRange("2026-11-01", "2026-11-06"), NOW);
    expect(d.series.daily).toEqual([
      { date: "2026-11-01", sales: "0.00", orders: 0, pieces: 0 },
      { date: "2026-11-02", sales: "260.00", orders: 1, pieces: 10 },
      { date: "2026-11-03", sales: "260.00", orders: 1, pieces: 5 },
      { date: "2026-11-04", sales: "262.50", orders: 1, pieces: 10 },
      { date: "2026-11-05", sales: "260.00", orders: 1, pieces: 10 },
      { date: "2026-11-06", sales: "0.00", orders: 0, pieces: 0 },
    ]);
    expect(d.range).toEqual({ start: "2026-10-31T18:00:00.000Z", end: "2026-11-06T18:00:00.000Z" });
  });

  it("weekly (12 weeks, Saturday start), monthly (12) and yearly series", async () => {
    const d = await getDashboard(prisma, admin, day("2026-11-02"), NOW);
    const week = (x: DashboardData, start: string) => x.series.weekly.find((w) => w.start === start);
    const month = (x: DashboardData, m: string) => x.series.monthly.find((p) => p.month === m);
    const year = (x: DashboardData, y: string) => x.series.yearly.find((p) => p.year === y);

    expect(d.series.weekly).toHaveLength(12);
    expect(d.series.weekly[0].start).toBe("2026-09-19");
    expect(d.series.weekly.at(-1)!.start).toBe("2026-12-05");
    expect(delta(week(d, "2026-12-05"), week(baseline, "2026-12-05"))).toEqual({ sales: "260.00", orders: 1, pieces: 10 });
    // Sat 10-31 week holds 11-02..11-05; Sat 11-07 week holds 11-07 and the REFUNDED 11-09 order.
    expect(delta(week(d, "2026-10-31"), week(baseline, "2026-10-31"))).toEqual({ sales: "1042.50", orders: 4, pieces: 35 });
    expect(delta(week(d, "2026-11-07"), week(baseline, "2026-11-07"))).toEqual({ sales: "520.00", orders: 2, pieces: 10 });

    expect(d.series.monthly).toHaveLength(12);
    expect(d.series.monthly[0].month).toBe("2026-01");
    expect(d.series.monthly.at(-1)!.month).toBe("2026-12");
    expect(delta(month(d, "2026-12"), month(baseline, "2026-12"))).toEqual({ sales: "260.00", orders: 1, pieces: 10 });
    expect(delta(month(d, "2026-11"), month(baseline, "2026-11"))).toEqual({ sales: "1562.50", orders: 6, pieces: 45 });
    expect(delta(month(d, "2026-10"), month(baseline, "2026-10"))).toEqual({ sales: "0.00", orders: 0, pieces: 0 });

    // MAIN only: the branch-2 order (260) is not in the year.
    expect(delta(year(d, "2026"), year(baseline, "2026"))).toEqual({ sales: "1822.50", orders: 7, pieces: 55 });
  });

  it("byCategory, byProduct, byPaymentMethod, byEmployee", async () => {
    const d = await getDashboard(prisma, admin, customRange("2026-11-01", "2026-11-06"), NOW);
    expect(d.series.byCategory).toEqual([
      { name: "Crispy Bites", sales: "800.00", pieces: 35 },
      { name: "Drinks", sales: "240.00", pieces: 0 },
    ]);
    expect(d.series.byProduct).toEqual([
      { name: "Crispy Chicken Wings", sales: "800.00", quantity: 7, pieces: 35 },
      { name: "Coke 250ml", sales: "240.00", quantity: 4, pieces: 0 },
    ]);
    expect(d.series.byPaymentMethod).toEqual([
      { method: "CASH", amount: "942.50", count: 4 },
      { method: "CARD", amount: "100.00", count: 1 },
    ]);
    expect(d.series.byEmployee).toEqual([
      { userId: cashier.id, name: "Cashier", orders: 3, sales: "780.00", pieces: 25 },
      { userId: admin.id, name: "Admin", orders: 1, sales: "262.50", pieces: 10 },
    ]);
  });

  it("recentOrders: newest first with payment methods", async () => {
    const d = await getDashboard(prisma, admin, customRange("2026-11-01", "2026-11-06"), NOW);
    expect(d.recentOrders).toHaveLength(4);
    expect(d.recentOrders[0]).toMatchObject({ total: "260.00", cashierName: "Cashier", completedAt: at("2026-11-05").toISOString() });
    expect(d.recentOrders[0].paymentMethods.sort()).toEqual(["CARD", "CASH"]);
    expect(d.recentOrders[0].invoiceNo).toMatch(/^T4-/);
    expect(d.recentOrders.at(-1)!.completedAt).toBe(at("2026-11-02").toISOString());
  });

});

describe("parseRangeParams", () => {
  it("custom 2026-12-01..2026-12-10", () => {
    expect(parseRangeParams({ preset: "custom", from: "2026-12-01", to: "2026-12-10" }, NOW, 6)).toEqual({
      preset: "custom",
      range: customRange("2026-12-01", "2026-12-10"),
    });
  });

  it("defaults to today", () => {
    expect(parseRangeParams({}, NOW, 6)).toEqual({ preset: "today", range: presetRange("today", NOW) });
  });

  it("accepts presets, honouring week start", () => {
    expect(parseRangeParams({ preset: "this_week" }, NOW, 0)).toEqual({
      preset: "this_week",
      range: presetRange("this_week", NOW, 0),
    });
    expect(parseRangeParams({ preset: "last_month" }, NOW, 6).preset).toBe("last_month");
  });

  it.each([
    [{ preset: "bogus" }],
    [{ preset: "custom" }],
    [{ preset: "custom", from: "2026-12-10", to: "2026-12-01" }],
    [{ preset: "custom", from: "2026-02-30", to: "2026-03-01" }],
    [{ preset: "custom", from: "12/01/2026", to: "2026-12-10" }],
    [{ preset: "custom", from: "2025-01-01", to: "2026-12-10" }],
  ])("invalid %j falls back to today", (params) => {
    expect(parseRangeParams(params, NOW, 6)).toEqual({ preset: "today", range: presetRange("today", NOW) });
  });

  it("allows a 366-day custom span", () => {
    expect(parseRangeParams({ preset: "custom", from: "2025-12-10", to: "2026-12-10" }, NOW, 6).preset).toBe("custom");
    expect(parseRangeParams({ preset: "custom", from: "2025-12-09", to: "2026-12-10" }, NOW, 6).preset).toBe("today");
  });
});

describe("getDashboard ranges that are not whole Dhaka days", () => {
  // Day-aligned ranges sum their series from the all-time per-day groups;
  // any other range queries its own bounds. 11-05 has one paid order at 12:00.
  it("employees and daily follow the exact bounds", async () => {
    const whole = await getDashboard(prisma, admin, day("2026-11-05"), NOW);
    const around = await getDashboard(prisma, admin, { start: at("2026-11-05", "11:00"), end: at("2026-11-05", "13:00") }, NOW);
    expect(around.series.byEmployee).toEqual(whole.series.byEmployee);
    expect(around.series.daily).toEqual([]);
    const after = await getDashboard(prisma, admin, { start: at("2026-11-05", "12:30"), end: at("2026-11-06", "00:00") }, NOW);
    expect(after.series.byEmployee).toEqual([]);
    expect(after.kpis.orders).toBe(0);
  });
});

describe("getDashboard unpaid open orders", () => {
  // Own branch, so the figures are exact and independent of the shared test DB.
  it("is zero / null when the branch has no unpaid order (paid orders do not count)", async () => {
    const b = await fx.branch(`T4U${Date.now()}`);
    await fx.order({ branchId: b.branchId, cashierId: cashier.id, completedAt: at("2026-11-05"), items: wings2Coke1() });
    const d = await getDashboard(prisma, { ...admin, branchId: b.branchId }, day("2026-11-05"), NOW);
    expect(d.openOrders).toEqual({ count: 0, total: "0.00", oldestOpenedAt: null });
  });

  it("counts and sums unpaid non-cancelled orders of any date, excluding cancelled, paid and other branches", async () => {
    const b = await fx.branch(`T4V${Date.now()}`);
    const unpaid = { cashierId: cashier.id, completedAt: null, paymentStatus: "UNPAID" as const, branchId: b.branchId };
    const open1 = await fx.order({ ...unpaid, status: "PENDING", items: wings2Coke1() }); // 260.00
    await fx.order({ ...unpaid, status: "SERVED", items: wings2Coke1() }); // 260.00
    await fx.order({ ...unpaid, status: "CANCELLED", items: wings2Coke1() });
    await fx.order({ branchId: b.branchId, cashierId: cashier.id, completedAt: at("2026-11-05"), items: wings2Coke1() });
    // Another branch's unpaid order must not leak in.
    await fx.order({ ...unpaid, branchId: branch2Id, status: "PENDING", items: wings2Coke1() });
    const user = { ...admin, branchId: b.branchId };
    const before = await getDashboard(prisma, user, day("2026-11-05"), NOW);
    expect(before.openOrders.count).toBe(2);
    expect(before.openOrders.total).toBe("520.00");
    expect(before.openOrders.oldestOpenedAt).toBe(
      (await prisma.order.findUniqueOrThrow({ where: { id: open1.id }, select: { createdAt: true } })).createdAt.toISOString(),
    );
    // Not range-filtered, and never counted as sales.
    const other = await getDashboard(prisma, user, day("2026-01-01"), NOW);
    expect(other.openOrders).toEqual(before.openOrders);
    expect(before.kpis.orders).toBe(1);
    expect(before.kpis.totalSales).toBe("260.00");
  });
});
