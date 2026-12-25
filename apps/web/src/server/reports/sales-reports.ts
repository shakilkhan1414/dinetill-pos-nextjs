import Decimal from "decimal.js";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { DHAKA_TZ, type DateRange } from "@/lib/dates";
import { displayName } from "@/lib/display";
import { roundMoney } from "@/lib/money";
import { assertPermission } from "@/lib/rbac/check";
import { DHAKA_DAY_SQL, PAID_SQL, PIECES_SQL } from "@/server/analytics/sql";
import { LINE_SALES_NOTE } from "./export/columns";
import { applyTableParams, type ReportColumn, type ReportDefinition, type ReportParams, type ReportResult, type ReportRow } from "./framework";
import { getMomoSalesReport } from "./momo-sales";

dayjs.extend(utc);
dayjs.extend(timezone);

/*
 * Sales reports 1–6 and 8 (pure server code: no Next imports).
 *
 * Same definitions as the dashboard (binding): paid order = status ≠ CANCELLED
 * and paymentStatus in (PAID, PARTIALLY_REFUNDED, REFUNDED), dated by the
 * Dhaka day of completedAt, branch = the user's branch; refunds are dated by
 * Refund.createdAt; net sales = Σ total − tax − refunds; pieces are net of
 * refundedQty (PIECES_SQL). So for any range the time-series totals equal the
 * dashboard KPIs (orders, net sales, momo pieces).
 *
 * Totals rows follow the search filter (they total the rows the user sees
 * across every page); counts that cannot be summed (distinct orders) are left
 * empty when a search is active.
 */

function dec(v: unknown): Decimal {
  if (v === null || v === undefined) return new Decimal(0);
  return new Decimal(String(v));
}

function num(v: unknown): number {
  if (v === null || v === undefined) return 0;
  return Number(typeof v === "object" ? String(v) : v);
}

const money = (v: Decimal.Value) => roundMoney(v).toFixed(2);
/** Percent with 2 decimals as a number (12.5 = 12.5 %); 0 when the whole is 0. */
const pct = (part: Decimal.Value, whole: Decimal.Value) =>
  new Decimal(whole).isZero() ? 0 : new Decimal(part).div(whole).mul(100).toDecimalPlaces(2).toNumber();

const dhaka = (d: Date) => dayjs(d).tz(DHAKA_TZ);

/** Every Dhaka calendar day (YYYY-MM-DD) whose start lies in [start, end) — same as the dashboard. */
export function dhakaDays(range: DateRange): string[] {
  const days: string[] = [];
  let d = dhaka(range.start).startOf("day");
  if (d.toDate() < range.start) d = d.add(1, "day");
  for (; d.toDate() < range.end; d = d.add(1, "day")) days.push(d.format("YYYY-MM-DD"));
  return days;
}

/** Search + sort over all rows, then the page; `filtered` is every matching row (for totals). */
function finish(rows: ReportRow[], columns: ReportColumn[], p: ReportParams) {
  const filtered = applyTableParams(rows, columns, { search: p.search, sort: p.sort, page: 1, pageSize: "all" }).rows;
  const page = applyTableParams(filtered, columns, { page: p.page, pageSize: p.pageSize });
  return { filtered, rows: page.rows, total: page.total, searching: Boolean(p.search?.trim()) };
}

const sumMoney = (rows: ReportRow[], key: string) => money(rows.reduce((s, r) => s.add(dec(r[key])), new Decimal(0)));
const sumInt = (rows: ReportRow[], key: string) => rows.reduce((s, r) => s + num(r[key]), 0);

// ───────────────────────────── Time series (1–4) ─────────────────────────────

type DayAgg = { orders: number; gross: Decimal; discounts: Decimal; tax: Decimal; pieces: number; refunds: Decimal };

const emptyAgg = (): DayAgg => ({
  orders: 0,
  gross: new Decimal(0),
  discounts: new Decimal(0),
  tax: new Decimal(0),
  pieces: 0,
  refunds: new Decimal(0),
});

const REFUND_DAY_SQL = Prisma.sql`DATE_FORMAT(DATE(CONVERT_TZ(r.createdAt,'+00:00','+06:00')),'%Y-%m-%d')`;

/** Paid-order and refund aggregates per Dhaka day of the range. */
async function dailyAggregates(db: PrismaClient, branchId: number, range: DateRange): Promise<Map<string, DayAgg>> {
  // Order sums and momo pieces are two index-only scans (no correlated subquery per order).
  const [orders, pieces, refunds] = await Promise.all([
    db.$queryRaw<{ k: string; orders: unknown; gross: unknown; discounts: unknown; tax: unknown }[]>`
      SELECT ${DHAKA_DAY_SQL} AS k, COUNT(*) AS orders, COALESCE(SUM(o.total), 0) AS gross,
        COALESCE(SUM(o.itemDiscountTotal + o.orderDiscountAmount), 0) AS discounts, COALESCE(SUM(o.taxAmount), 0) AS tax
      FROM \`Order\` o
      WHERE o.branchId = ${branchId} AND o.completedAt >= ${range.start} AND o.completedAt < ${range.end} AND ${PAID_SQL}
      GROUP BY k`,
    db.$queryRaw<{ k: string; pieces: unknown }[]>`
      SELECT ${DHAKA_DAY_SQL} AS k, COALESCE(SUM(${PIECES_SQL}), 0) AS pieces
      FROM \`Order\` o
      JOIN \`OrderItem\` oi ON oi.orderId = o.id
      WHERE o.branchId = ${branchId} AND o.completedAt >= ${range.start} AND o.completedAt < ${range.end} AND ${PAID_SQL}
      GROUP BY k`,
    db.$queryRaw<{ k: string; amount: unknown }[]>`
      SELECT ${REFUND_DAY_SQL} AS k, COALESCE(SUM(r.amount), 0) AS amount
      FROM \`Refund\` r
      WHERE r.branchId = ${branchId} AND r.createdAt >= ${range.start} AND r.createdAt < ${range.end}
      GROUP BY k`,
  ]);
  const out = new Map<string, DayAgg>();
  const get = (k: string) => {
    let a = out.get(k);
    if (!a) out.set(k, (a = emptyAgg()));
    return a;
  };
  for (const o of orders) {
    const a = get(String(o.k));
    a.orders += num(o.orders);
    a.gross = a.gross.add(dec(o.gross));
    a.discounts = a.discounts.add(dec(o.discounts));
    a.tax = a.tax.add(dec(o.tax));
  }
  for (const p of pieces) get(String(p.k)).pieces += num(p.pieces);
  for (const r of refunds) {
    const a = get(String(r.k));
    a.refunds = a.refunds.add(dec(r.amount));
  }
  return out;
}

const addAgg = (into: DayAgg, a: DayAgg | undefined) => {
  if (!a) return;
  into.orders += a.orders;
  into.gross = into.gross.add(a.gross);
  into.discounts = into.discounts.add(a.discounts);
  into.tax = into.tax.add(a.tax);
  into.pieces += a.pieces;
  into.refunds = into.refunds.add(a.refunds);
};

const METRIC_COLUMNS: ReportColumn[] = [
  { key: "orders", label: "Orders", kind: "number", align: "right" },
  { key: "grossSales", label: "Gross sales", kind: "money", align: "right" },
  { key: "discounts", label: "Discounts", kind: "money", align: "right" },
  { key: "tax", label: "Tax", kind: "money", align: "right" },
  { key: "refunds", label: "Refunds", kind: "money", align: "right" },
  { key: "netSales", label: "Net sales", kind: "money", align: "right" },
  { key: "avgOrderValue", label: "Avg order value", kind: "money", align: "right" },
  { key: "momoPieces", label: "Momo pieces", kind: "number", align: "right" },
];

function metrics(a: DayAgg): ReportRow {
  return {
    orders: a.orders,
    grossSales: money(a.gross),
    discounts: money(a.discounts),
    tax: money(a.tax),
    refunds: money(a.refunds),
    netSales: money(a.gross.sub(a.tax).sub(a.refunds)),
    avgOrderValue: money(a.orders > 0 ? a.gross.div(a.orders) : 0),
    momoPieces: a.pieces,
  };
}

/** Totals of the (filtered) period rows; AOV = Σ gross / Σ orders (dashboard formula). */
function metricTotals(rows: ReportRow[]): ReportRow {
  const orders = sumInt(rows, "orders");
  const gross = dec(sumMoney(rows, "grossSales"));
  return {
    orders,
    grossSales: money(gross),
    discounts: sumMoney(rows, "discounts"),
    tax: sumMoney(rows, "tax"),
    refunds: sumMoney(rows, "refunds"),
    netSales: sumMoney(rows, "netSales"),
    avgOrderValue: money(orders > 0 ? gross.div(orders) : 0),
    momoPieces: sumInt(rows, "momoPieces"),
  };
}

type Bucket = { key: string; label: ReportRow; days: string[] };

async function weekStartFor(db: PrismaClient, branchId: number): Promise<number> {
  const s = await db.shopSettings.findUnique({ where: { branchId }, select: { weekStartDay: true } });
  const v = s?.weekStartDay;
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 6 ? v : 6;
}

function timeReport(
  slug: string,
  title: string,
  description: string,
  periodColumns: ReportColumn[],
  buckets: (days: string[], db: PrismaClient, user: AuthUser) => Promise<Bucket[]>,
): ReportDefinition {
  const columns = [...periodColumns, ...METRIC_COLUMNS];
  return {
    slug,
    title,
    description,
    group: "Sales",
    permission: "reports.sales",
    async run(db, user, p): Promise<ReportResult> {
      assertPermission(user, "reports.sales");
      const [aggs, groups] = await Promise.all([
        dailyAggregates(db, user.branchId, p.range),
        buckets(dhakaDays(p.range), db, user),
      ]);
      const rows = groups.map((b) => {
        const acc = emptyAgg();
        for (const d of b.days) addAgg(acc, aggs.get(d));
        return { ...b.label, ...metrics(acc) };
      });
      const r = finish(rows, columns, p);
      const totals: ReportRow = { ...Object.fromEntries(periodColumns.map((c) => [c.key, null])), ...metricTotals(r.filtered) };
      return {
        columns,
        rows: r.rows,
        total: r.total,
        totals,
        notes: [
          "Paid orders by the Dhaka day they were completed; refunds by the day they were issued.",
          "Net sales = gross sales − tax − refunds. Avg order value = gross sales ÷ orders.",
        ],
      };
    },
  };
}

/** Groups consecutive days by `keyOf`, keeping range order. */
function groupDays(days: string[], keyOf: (d: string) => string, label: (key: string, ds: string[]) => ReportRow): Bucket[] {
  const map = new Map<string, string[]>();
  for (const d of days) {
    const k = keyOf(d);
    const list = map.get(k);
    if (list) list.push(d);
    else map.set(k, [d]);
  }
  return [...map.entries()].map(([key, ds]) => ({ key, days: ds, label: label(key, ds) }));
}

export const dailySales = timeReport(
  "daily-sales",
  "Daily sales",
  "One row per day: orders, gross and net sales, discounts, tax, refunds, average order value and momo pieces.",
  [{ key: "date", label: "Date", kind: "date" }],
  async (days) => days.map((d) => ({ key: d, days: [d], label: { date: d } })),
);

export const weeklySales = timeReport(
  "weekly-sales",
  "Weekly sales",
  "Sales per week (weeks start on the shop's week start day), limited to the selected range.",
  [
    { key: "weekStart", label: "Week from", kind: "date" },
    { key: "weekEnd", label: "Week to", kind: "date" },
  ],
  async (days, db, user) => {
    const wsd = await weekStartFor(db, user.branchId);
    const weekOf = (d: string) => {
      const day = dayjs.utc(d);
      return day.subtract((day.day() - wsd + 7) % 7, "day").format("YYYY-MM-DD");
    };
    // Clipped to the range: the first/last week may be partial.
    return groupDays(days, weekOf, (_k, ds) => ({ weekStart: ds[0], weekEnd: ds[ds.length - 1] }));
  },
);

export const monthlySales = timeReport(
  "monthly-sales",
  "Monthly sales",
  "Sales per calendar month, limited to the selected range.",
  [{ key: "month", label: "Month", kind: "text" }],
  async (days) => groupDays(days, (d) => d.slice(0, 7), (k) => ({ month: k })),
);

export const yearlySales = timeReport(
  "yearly-sales",
  "Yearly sales",
  "Sales per calendar year, limited to the selected range.",
  [{ key: "year", label: "Year", kind: "text" }],
  async (days) => groupDays(days, (d) => d.slice(0, 4), (k) => ({ year: k })),
);

// ───────────────────────────── Product / category (5–6) ─────────────────────────────

const PRODUCT_COLUMNS: ReportColumn[] = [
  { key: "category", label: "Category", kind: "text" },
  { key: "product", label: "Product", kind: "text", width: 2 },
  { key: "variant", label: "Variant", kind: "text" },
  { key: "orders", label: "Orders", kind: "number", align: "right" },
  { key: "quantity", label: "Quantity", kind: "number", align: "right" },
  { key: "refundedQty", label: "Refunded qty", kind: "number", align: "right" },
  { key: "pieces", label: "Momo pieces", kind: "number", align: "right" },
  { key: "lineSales", label: "Line sales", kind: "money", align: "right" },
  { key: "refunds", label: "Refunds", kind: "money", align: "right" },
  { key: "netSales", label: "Net sales", kind: "money", align: "right" },
];

export const productSales: ReportDefinition = {
  slug: "product-sales",
  title: "Product sales",
  description: "Per product and variant: orders, quantity, momo pieces, line sales, refunds and net.",
  group: "Sales",
  permission: "reports.sales",
  async run(db, user, p) {
    assertPermission(user, "reports.sales");
    const report = await getMomoSalesReport(db, user, p.range, { categories: false, slowMovers: false });
    const rows: ReportRow[] = report.products.map((r) => ({
      category: displayName(r.categoryName),
      product: displayName(r.productName),
      variant: displayName(r.variantName),
      orders: r.orders,
      quantity: r.quantity,
      refundedQty: r.refundedQty,
      pieces: r.pieces,
      lineSales: r.grossRevenue,
      refunds: r.refunds,
      netSales: r.netRevenue,
    }));
    const f = finish(rows, PRODUCT_COLUMNS, p);
    return {
      columns: PRODUCT_COLUMNS,
      rows: f.rows,
      total: f.total,
      totals: {
        category: null,
        product: null,
        variant: null,
        orders: f.searching ? null : report.totals.orders,
        quantity: sumInt(f.filtered, "quantity"),
        refundedQty: sumInt(f.filtered, "refundedQty"),
        pieces: sumInt(f.filtered, "pieces"),
        lineSales: sumMoney(f.filtered, "lineSales"),
        refunds: sumMoney(f.filtered, "refunds"),
        netSales: sumMoney(f.filtered, "netSales"),
      },
      notes: [
        LINE_SALES_NOTE,
        "Refunds are dated by the day they were issued, so a refund of an earlier sale shows as a row with refunds only.",
        "Total orders = distinct paid orders (an order with several products is counted once).",
      ],
    };
  },
};

const CATEGORY_COLUMNS: ReportColumn[] = [
  { key: "category", label: "Category", kind: "text", width: 2 },
  { key: "orders", label: "Orders", kind: "number", align: "right" },
  { key: "quantity", label: "Quantity", kind: "number", align: "right" },
  { key: "pieces", label: "Momo pieces", kind: "number", align: "right" },
  { key: "lineSales", label: "Line sales", kind: "money", align: "right" },
  { key: "refunds", label: "Refunds", kind: "money", align: "right" },
  { key: "netSales", label: "Net sales", kind: "money", align: "right" },
  { key: "share", label: "Share of net %", kind: "percent", align: "right" },
];

export const categorySales: ReportDefinition = {
  slug: "category-sales",
  title: "Category sales",
  description: "Per category: orders, quantity, momo pieces, line sales, net and share of the total.",
  group: "Sales",
  permission: "reports.sales",
  async run(db, user, p) {
    assertPermission(user, "reports.sales");
    const report = await getMomoSalesReport(db, user, p.range, { slowMovers: false });
    const allNet = report.categories.reduce((s, c) => s.add(c.netRevenue), new Decimal(0));
    const rows: ReportRow[] = report.categories.map((c) => ({
      category: displayName(c.categoryName),
      orders: c.orders,
      quantity: c.quantity,
      pieces: c.pieces,
      lineSales: c.grossRevenue,
      refunds: c.refunds,
      netSales: c.netRevenue,
      share: pct(c.netRevenue, allNet),
    }));
    const f = finish(rows, CATEGORY_COLUMNS, p);
    const net = sumMoney(f.filtered, "netSales");
    return {
      columns: CATEGORY_COLUMNS,
      rows: f.rows,
      total: f.total,
      totals: {
        category: null,
        orders: f.searching ? null : report.totals.orders,
        quantity: sumInt(f.filtered, "quantity"),
        pieces: sumInt(f.filtered, "pieces"),
        lineSales: sumMoney(f.filtered, "lineSales"),
        refunds: sumMoney(f.filtered, "refunds"),
        netSales: net,
        share: pct(net, allNet),
      },
      notes: [
        LINE_SALES_NOTE,
        "Share = category net sales ÷ net line sales of all categories.",
        "Total orders = distinct paid orders (an order spanning several categories is counted once).",
      ],
    };
  },
};

// ───────────────────────────── Payment methods (8) ─────────────────────────────

const METHOD_LABELS: Record<string, string> = { CASH: "Cash", CARD: "Card", BKASH: "bKash", NAGAD: "Nagad", ROCKET: "Rocket" };
const METHOD_ORDER = Object.keys(METHOD_LABELS);

const PAYMENT_COLUMNS: ReportColumn[] = [
  { key: "method", label: "Method", kind: "text" },
  { key: "payments", label: "Payments", kind: "number", align: "right" },
  { key: "amount", label: "Amount", kind: "money", align: "right" },
  { key: "share", label: "Share %", kind: "percent", align: "right" },
  { key: "refunds", label: "Refunds", kind: "money", align: "right" },
  { key: "net", label: "Net", kind: "money", align: "right" },
];

export const paymentMethods: ReportDefinition = {
  slug: "payment-methods",
  title: "Payment methods",
  description: "Per payment method: payments, amount, share, refunds and net. Split payments count once per method.",
  group: "Sales",
  permission: "reports.sales",
  async run(db, user, p) {
    assertPermission(user, "reports.sales");
    const branchId = user.branchId;
    const [payments, refunds] = await Promise.all([
      db.payment.groupBy({
        by: ["method"],
        where: {
          order: {
            branchId,
            status: { not: "CANCELLED" },
            paymentStatus: { in: ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"] },
            completedAt: { gte: p.range.start, lt: p.range.end },
          },
        },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      db.refund.groupBy({
        by: ["method"],
        where: { branchId, createdAt: { gte: p.range.start, lt: p.range.end } },
        _sum: { amount: true },
      }),
    ]);
    const methods = new Map<string, { count: number; amount: Decimal; refunds: Decimal }>();
    const get = (m: string) => {
      let v = methods.get(m);
      if (!v) methods.set(m, (v = { count: 0, amount: new Decimal(0), refunds: new Decimal(0) }));
      return v;
    };
    for (const r of payments) {
      const v = get(r.method);
      v.count += r._count._all;
      v.amount = v.amount.add(dec(r._sum.amount));
    }
    for (const r of refunds) get(r.method).refunds = get(r.method).refunds.add(dec(r._sum.amount));
    const allAmount = [...methods.values()].reduce((s, v) => s.add(v.amount), new Decimal(0));
    const rows: ReportRow[] = [...methods.entries()]
      .sort(([a, x], [b, y]) => y.amount.comparedTo(x.amount) || METHOD_ORDER.indexOf(a) - METHOD_ORDER.indexOf(b))
      .map(([m, v]) => ({
        method: METHOD_LABELS[m] ?? m,
        payments: v.count,
        amount: money(v.amount),
        share: pct(v.amount, allAmount),
        refunds: money(v.refunds),
        net: money(v.amount.sub(v.refunds)),
      }));
    const f = finish(rows, PAYMENT_COLUMNS, p);
    const amount = sumMoney(f.filtered, "amount");
    return {
      columns: PAYMENT_COLUMNS,
      rows: f.rows,
      total: f.total,
      totals: {
        method: null,
        payments: sumInt(f.filtered, "payments"),
        amount,
        share: pct(amount, allAmount),
        refunds: sumMoney(f.filtered, "refunds"),
        net: sumMoney(f.filtered, "net"),
      },
      notes: [
        "Payments of paid orders completed in the period; a split payment counts once per payment row.",
        "Refunds by the method they were paid out with, dated by the day they were issued.",
      ],
    };
  },
};

/** Reports 1–6 and 8 in display order (momo-pieces, report 7, is the momo-sales adapter in registry.ts). */
export const SALES_REPORTS: ReportDefinition[] = [
  dailySales,
  weeklySales,
  monthlySales,
  yearlySales,
  productSales,
  categorySales,
  paymentMethods,
];
