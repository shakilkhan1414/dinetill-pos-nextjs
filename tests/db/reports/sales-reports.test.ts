import Decimal from "decimal.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { customRange } from "@/lib/dates";
import type { AuthUser } from "@/lib/auth/login";
import { ForbiddenError, loadAuthUser } from "@/lib/rbac/check";
import { getDashboard } from "@/server/analytics/dashboard";
import { getReport, listReports, type ReportParams } from "@/server/reports/framework";
import { getItemSalesReport } from "@/server/reports/item-sales";
import {
  categorySales,
  dailySales,
  monthlySales,
  paymentMethods,
  productSales,
  weeklySales,
  yearlySales,
} from "@/server/reports/sales-reports";
import "@/server/reports/registry";
import { createFixtures } from "../fixtures/orders";

// May 2025 days, far from every other fixture day. 2025-05-05 is a Monday.
const at = (ymd: string, hhmm = "12:00") => new Date(`${ymd}T${hhmm}:00+06:00`);
const FROM = "2025-05-05";
const TO = "2025-05-11";
const RANGE = customRange(FROM, TO);
const D_DELETED = "2025-05-20"; // soft-deleted product snapshot, own day

const fx = createFixtures(prisma);
let admin: AuthUser;
let manager: AuthUser;
let cashier: AuthUser;
let mainBranchId: number;
let originalWeekStart: number;

const chicken5 = (quantity: number, refundedQty = 0) => ({ productSlug: "crispy-chicken-wings", variantName: "5 pcs", quantity, refundedQty });
const beef8 = (quantity: number) => ({ productSlug: "crispy-beef-bites", variantName: "8 pcs", quantity });
const coke = (quantity: number) => ({ productSlug: "coke-250ml", variantName: "250ml", quantity });

const params = (p: Partial<ReportParams> = {}): ReportParams => ({ range: RANGE, page: 1, pageSize: 100, ...p });

beforeAll(async () => {
  admin = (await loadAuthUser(await fx.userId("admin"), prisma))!;
  manager = (await loadAuthUser(await fx.userId("manager"), prisma))!;
  cashier = (await loadAuthUser(await fx.userId("cashier"), prisma))!;
  mainBranchId = await fx.mainBranchId();
  originalWeekStart = (await prisma.shopSettings.findUniqueOrThrow({ where: { branchId: mainBranchId } })).weekStartDay;

  // Mon 05-05: A = Chicken ×2 + Coke = 260, split Cash 200 + bKash 60.
  await fx.order({
    cashierId: cashier.id,
    completedAt: at("2025-05-05", "11:00"),
    items: [chicken5(2), coke(1)],
    payments: [
      { method: "CASH", amount: "200.00" },
      { method: "BKASH", amount: "60.00" },
    ],
  });
  // Mon 05-05: B = Beef ×1 (200) − 20 order discount + 9 tax = 189, card.
  await fx.order({
    cashierId: admin.id,
    completedAt: at("2025-05-05", "13:00"),
    items: [beef8(1)],
    orderDiscountAmount: "20.00",
    taxAmount: "9.00",
    payments: [{ method: "CARD", amount: "189.00" }],
  });
  // Excluded: cancelled, unpaid, other branch.
  await fx.order({ cashierId: cashier.id, completedAt: at("2025-05-05", "14:00"), status: "CANCELLED", items: [chicken5(3)] });
  await fx.order({ cashierId: cashier.id, completedAt: at("2025-05-05", "15:00"), status: "SERVED", paymentStatus: "UNPAID", items: [chicken5(3)] });
  const b2 = await fx.branch(`T8A${Date.now()}`);
  await fx.order({ branchId: b2.branchId, cashierId: cashier.id, completedAt: at("2025-05-05", "16:00"), items: [chicken5(7)] });

  // Wed 05-07: Chicken ×2 (1 refunded on Fri 05-09, 100 cash).
  const sale = await fx.order({
    cashierId: cashier.id,
    completedAt: at("2025-05-07"),
    paymentStatus: "PARTIALLY_REFUNDED",
    items: [chicken5(2, 1)],
  });
  await fx.refund(sale.id, "100.00", at("2025-05-09", "10:00"), admin.id, undefined, [
    { orderItemId: sale.items[0].id, quantity: 1, amount: "100.00" },
  ]);

  // Sat 05-10 18:30Z = Sun 05-11 00:30 Dhaka: Beef ×1 = 200 cash.
  await fx.order({ cashierId: cashier.id, completedAt: new Date("2025-05-10T18:30:00Z"), items: [beef8(1)] });

  // Soft-deleted product name kept in an order snapshot.
  const del = await fx.order({ cashierId: cashier.id, completedAt: at(D_DELETED), items: [chicken5(1)] });
  await prisma.orderItem.update({
    where: { id: del.items[0].id },
    data: { productName: "Crispy Chicken Wings--deleted-99", categoryName: "Old Taco--deleted-12" },
  });
});

afterAll(async () => {
  await prisma.shopSettings.update({ where: { branchId: mainBranchId }, data: { weekStartDay: originalWeekStart } });
  await fx.cleanup();
});

describe("registry", () => {
  it("lists every sales report for a manager, in order, and knows item-pieces", () => {
    const slugs = listReports(manager)
      .filter((d) => d.group === "Sales")
      .map((d) => d.slug);
    expect(slugs).toEqual([
      "daily-sales",
      "weekly-sales",
      "monthly-sales",
      "yearly-sales",
      "product-sales",
      "category-sales",
      "item-pieces",
      "payment-methods",
    ]);
    expect(getReport("no-such-report")).toBeUndefined();
  });

  it("refuses a user without reports.sales inside the query layer", async () => {
    await expect(dailySales.run(prisma, { ...manager, permissions: [] }, params())).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("daily-sales", () => {
  it("has one row per Dhaka day with the day's figures", async () => {
    const r = await dailySales.run(prisma, admin, params());
    expect(r.rows.map((x) => x.date)).toEqual(["2025-05-05", "2025-05-06", "2025-05-07", "2025-05-08", "2025-05-09", "2025-05-10", "2025-05-11"]);
    expect(r.rows[0]).toMatchObject({
      orders: 2,
      grossSales: "449.00",
      discounts: "20.00",
      tax: "9.00",
      refunds: "0.00",
      netSales: "440.00",
      avgOrderValue: "224.50",
      piecesSold: 18,
    });
    expect(r.rows[2]).toMatchObject({ orders: 1, grossSales: "200.00", piecesSold: 5 }); // 1 of 2 refunded
    expect(r.rows[4]).toMatchObject({ orders: 0, refunds: "100.00", netSales: "-100.00" });
    expect(r.rows[5]).toMatchObject({ orders: 0 }); // the 00:30 order is on Sunday
    expect(r.rows[6]).toMatchObject({ orders: 1, grossSales: "200.00", piecesSold: 8 });
  });

  it("totals equal the dashboard KPIs for the same range (RF1)", async () => {
    const [r, dash] = await Promise.all([dailySales.run(prisma, admin, params()), getDashboard(prisma, admin, RANGE)]);
    expect(r.totals).toMatchObject({
      orders: dash.kpis.orders,
      netSales: dash.kpis.netSales,
      piecesSold: dash.kpis.piecesSold,
      grossSales: dash.kpis.totalSales,
      discounts: dash.kpis.discounts,
      tax: dash.kpis.tax,
      refunds: dash.kpis.refunds,
      avgOrderValue: dash.kpis.avgOrderValue,
    });
    expect(r.totals).toMatchObject({ orders: 4, netSales: "740.00", piecesSold: 31 });
    // Per day too.
    for (const d of dash.series.daily) {
      const row = r.rows.find((x) => x.date === d.date)!;
      expect([row.orders, row.grossSales, row.piecesSold]).toEqual([d.orders, d.sales, d.pieces]);
    }
  });

  it("sorts server-side and pages", async () => {
    const r = await dailySales.run(prisma, admin, params({ sort: { key: "netSales", dir: "desc" }, pageSize: 25 }));
    expect(r.rows[0].date).toBe("2025-05-05");
    expect(r.rows[r.rows.length - 1].date).toBe("2025-05-09");
    const p2 = await dailySales.run(prisma, admin, params({ page: 2, pageSize: 25 }));
    expect(p2.rows).toEqual([]);
    expect(p2.total).toBe(7);
    expect(p2.totals).toMatchObject({ orders: 4 });
  });
});

describe("weekly-sales", () => {
  it("respects ShopSettings.weekStartDay and clips to the range", async () => {
    await prisma.shopSettings.update({ where: { branchId: mainBranchId }, data: { weekStartDay: 6 } }); // Saturday
    const sat = await weeklySales.run(prisma, admin, params());
    expect(sat.rows.map((x) => [x.weekStart, x.weekEnd, x.orders])).toEqual([
      ["2025-05-05", "2025-05-09", 3],
      ["2025-05-10", "2025-05-11", 1],
    ]);
    await prisma.shopSettings.update({ where: { branchId: mainBranchId }, data: { weekStartDay: 1 } }); // Monday
    const mon = await weeklySales.run(prisma, admin, params());
    expect(mon.rows.map((x) => [x.weekStart, x.weekEnd, x.orders])).toEqual([["2025-05-05", "2025-05-11", 4]]);
    expect(mon.totals).toEqual(sat.totals);
    await prisma.shopSettings.update({ where: { branchId: mainBranchId }, data: { weekStartDay: originalWeekStart } });
  });
});

describe("monthly / yearly", () => {
  it("roll the range up into one month / year with the same totals", async () => {
    const [m, y, d] = await Promise.all([
      monthlySales.run(prisma, admin, params()),
      yearlySales.run(prisma, admin, params()),
      dailySales.run(prisma, admin, params()),
    ]);
    expect(m.rows.map((x) => x.month)).toEqual(["2025-05"]);
    expect(y.rows.map((x) => x.year)).toEqual(["2025"]);
    const { date, ...metrics } = d.totals!;
    expect(date).toBeNull();
    expect(m.totals).toEqual({ month: null, ...metrics });
    expect(y.totals).toEqual({ year: null, ...metrics });
    expect(m.rows[0]).toMatchObject({ orders: 4, netSales: "740.00" });
  });
});

describe("product-sales", () => {
  it("has a row per product + variant with totals", async () => {
    const r = await productSales.run(prisma, admin, params());
    expect(r.total).toBe(3);
    expect(r.rows.find((x) => x.product === "Crispy Chicken Wings")).toMatchObject({
      variant: "5 pcs",
      orders: 2,
      quantity: 4,
      refundedQty: 1,
      pieces: 15,
      lineSales: "400.00",
      refunds: "100.00",
      netSales: "300.00",
    });
    expect(r.totals).toMatchObject({ orders: 4, quantity: 7, pieces: 31, lineSales: "860.00", refunds: "100.00", netSales: "760.00" });
  });

  it("searches, sorts and pages on the server", async () => {
    const s = await productSales.run(prisma, admin, params({ search: "steamed" }));
    expect(s.total).toBe(2);
    expect(s.totals).toMatchObject({ orders: null, quantity: 6, pieces: 31 });

    const sorted = await productSales.run(prisma, admin, params({ sort: { key: "netSales", dir: "asc" } }));
    expect(sorted.rows.map((x) => x.product)).toEqual(["Coke 250ml", "Crispy Chicken Wings", "Crispy Beef Bites"]);

    const p1 = await productSales.run(prisma, admin, params({ sort: { key: "product", dir: "asc" }, pageSize: 25 }));
    expect(p1.rows).toHaveLength(3);
    const p2 = await productSales.run(prisma, admin, params({ page: 2, pageSize: 25 }));
    expect(p2.rows).toEqual([]);
    expect(p2.total).toBe(3);

    const all = await productSales.run(prisma, admin, params({ pageSize: "all" }));
    expect(all.rows).toHaveLength(3);
  });

  it("shows soft-deleted product and category names without the suffix", async () => {
    const r = await productSales.run(prisma, admin, params({ range: customRange(D_DELETED, D_DELETED) }));
    expect(r.rows).toEqual([expect.objectContaining({ product: "Crispy Chicken Wings", category: "Old Taco", pieces: 5 })]);
    const c = await categorySales.run(prisma, admin, params({ range: customRange(D_DELETED, D_DELETED) }));
    expect(c.rows.map((x) => x.category)).toEqual(["Old Taco"]);
    const m = await getReport("item-pieces")!.run(prisma, admin, params({ range: customRange(D_DELETED, D_DELETED) }));
    expect(m.rows[0]).toMatchObject({ product: "Crispy Chicken Wings", category: "Old Taco" });
  });
});

describe("category-sales", () => {
  it("rolls up by category with share of net summing to 100", async () => {
    const r = await categorySales.run(prisma, admin, params());
    expect(r.rows).toEqual([
      expect.objectContaining({ category: "Crispy Bites", orders: 4, quantity: 6, pieces: 31, netSales: "700.00", share: 92.11 }),
      expect.objectContaining({ category: "Drinks", orders: 1, quantity: 1, pieces: 0, netSales: "60.00", share: 7.89 }),
    ]);
    expect(r.totals).toMatchObject({ orders: 4, pieces: 31, netSales: "760.00", share: 100 });
  });
});

describe("item-pieces (report 7 adapter)", () => {
  it("matches the Item Sales Report", async () => {
    const [r, taco] = await Promise.all([getReport("item-pieces")!.run(prisma, admin, params()), getItemSalesReport(prisma, admin, RANGE)]);
    expect(r.total).toBe(taco.products.length);
    expect(r.totals).toMatchObject({ orders: taco.totals.orders, pieces: taco.totals.piecesSold });
  });
});

describe("payment-methods", () => {
  it("Σ amount = Σ Payment.amount of paid orders; split payments count per row; refunds by method", async () => {
    const r = await paymentMethods.run(prisma, admin, params());
    const agg = await prisma.payment.aggregate({
      where: {
        order: {
          branchId: mainBranchId,
          status: { not: "CANCELLED" },
          paymentStatus: { in: ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"] },
          completedAt: { gte: RANGE.start, lt: RANGE.end },
        },
      },
      _sum: { amount: true },
      _count: { _all: true },
    });
    expect(r.totals!.amount).toBe(new Decimal(agg._sum.amount!.toString()).toFixed(2));
    expect(r.totals!.payments).toBe(agg._count._all);
    expect(r.totals).toMatchObject({ payments: 5, amount: "849.00", refunds: "100.00", net: "749.00", share: 100 });
    const by = Object.fromEntries(r.rows.map((x) => [x.method, x]));
    expect(by.Cash).toMatchObject({ payments: 3, amount: "600.00", refunds: "100.00", net: "500.00" });
    expect(by.bKash).toMatchObject({ payments: 1, amount: "60.00" });
    expect(by.Card).toMatchObject({ payments: 1, amount: "189.00" });
  });
});
