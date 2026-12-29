import Decimal from "decimal.js";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { customRange, DHAKA_TZ, dhakaIsoDay, presetRange, type DateRange, type RangePreset } from "@/lib/dates";
import { roundMoney } from "@/lib/money";
import { hasPermission } from "@/lib/rbac/check";
import { hourAndType, previousPeriod } from "./breakdowns";
import { DHAKA_DAY_SQL, DHAKA_YEAR_SQL, PAID_SQL, PIECES_SQL, paidOrderGroups, snapshotKeySql } from "./sql";
import type {
  CategoryRow,
  DailyPoint,
  DashboardData,
  DashboardKpis,
  EmployeeRow,
  MonthlyPoint,
  PaymentMethodRow,
  ProductRow,
  RecentOrderRow,
  SeriesPoint,
  WeeklyPoint,
  YearlyPoint,
} from "./types";

dayjs.extend(utc);
dayjs.extend(timezone);

/*
 * Dashboard read-side queries (pure server code: no Next imports).
 *
 * Paid order (binding definition): status ≠ CANCELLED and paymentStatus in
 * (PAID, PARTIALLY_REFUNDED, REFUNDED), dated by completedAt within the Dhaka
 * range (end exclusive), branchId = the user's branch.
 *
 * Raw SQL is always the tagged-template form (parameterised). Dhaka days are
 * derived with CONVERT_TZ(col,'+00:00','+06:00') — XAMPP has no tz tables and
 * Bangladesh has no DST — and the UTC bounds are passed as parameters.
 * The MariaDB adapter returns SUM/COUNT as Decimal, BigInt, number or string
 * depending on the column type, so every value is normalised via dec()/num().
 */

const PAID_PAYMENT_STATUSES = ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"] as const;
const UNCATEGORIZED = "Uncategorized";

function paidWhere(branchId: number, range: DateRange): Prisma.OrderWhereInput {
  return {
    branchId,
    status: { not: "CANCELLED" },
    paymentStatus: { in: [...PAID_PAYMENT_STATUSES] },
    completedAt: { gte: range.start, lt: range.end },
  };
}

/** "YYYY-MM-DD|cashierId" of a paid order (Dhaka day of completedAt). */
const DAY_CASHIER_SQL = Prisma.sql`CONCAT(${DHAKA_DAY_SQL}, '|', o.cashierId)`;
const CASHIER_SQL = Prisma.sql`CAST(o.cashierId AS CHAR)`;

function dec(v: unknown): Decimal {
  if (v === null || v === undefined) return new Decimal(0);
  return new Decimal(String(v));
}

function num(v: unknown): number {
  if (v === null || v === undefined) return 0;
  return Number(typeof v === "object" ? String(v) : v);
}

function money(v: Decimal.Value): string {
  return roundMoney(v).toFixed(2);
}

const dhaka = (d: Date) => dayjs(d).tz(DHAKA_TZ);

type Agg = { orders: number; sales: Decimal; pieces: number };

/**
 * Paid orders of the branch grouped by `key` (an expression over alias `o`),
 * keys ascending. Counts/sales and pieces are two index-only scans (see
 * paidOrderGroups).
 */
async function groupPaidOrders(
  db: PrismaClient,
  key: Prisma.Sql,
  branchId: number,
  range: { start: Date | null; end: Date | null } | null,
): Promise<Map<string, Agg>> {
  const rows = await paidOrderGroups(db, key, branchId, range);
  const out = new Map<string, Agg>();
  for (const [k, r] of rows) out.set(k, { orders: num(r.orders), sales: dec(r.sales), pieces: num(r.pieces) });
  return out;
}

const point = (a: Agg | undefined): SeriesPoint => ({
  sales: money(a?.sales ?? 0),
  orders: a?.orders ?? 0,
  pieces: a?.pieces ?? 0,
});

/** Every Dhaka calendar day (YYYY-MM-DD) whose start lies in [start, end). */
function dhakaDays(range: DateRange): string[] {
  const days: string[] = [];
  let d = dhaka(range.start).startOf("day");
  if (d.toDate() < range.start) d = d.add(1, "day");
  for (; d.toDate() < range.end; d = d.add(1, "day")) days.push(d.format("YYYY-MM-DD"));
  return days;
}

function normaliseWeekStart(v: unknown): number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 6 ? v : 6;
}

async function weekStartFor(db: PrismaClient, branchId: number): Promise<number> {
  const s = await db.shopSettings.findUnique({ where: { branchId }, select: { weekStartDay: true } });
  return normaliseWeekStart(s?.weekStartDay);
}

type ItemRow = {
  productName: string;
  categoryName: string | null;
  sales: unknown;
  qty: unknown;
  pieces: unknown;
  cost: unknown;
};

/** Item sums per snapshot product + category name (hash-keyed inner aggregation, see snapshotKeySql; sums only, so exact). */
async function itemAggregates(db: PrismaClient, branchId: number, range: DateRange): Promise<ItemRow[]> {
  return db.$queryRaw<ItemRow[]>`
    SELECT s.productName AS productName, s.categoryName AS categoryName,
      COALESCE(SUM(g.sales), 0) AS sales, COALESCE(SUM(g.qty), 0) AS qty,
      COALESCE(SUM(g.pieces), 0) AS pieces, COALESCE(SUM(g.cost), 0) AS cost
    FROM (
      SELECT MIN(oi.id) AS sampleId,
        SUM(oi.lineTotal) AS sales,
        SUM(oi.quantity - oi.refundedQty) AS qty,
        SUM(${PIECES_SQL}) AS pieces,
        SUM(oi.unitCost * (oi.quantity - oi.refundedQty)) AS cost
      FROM \`OrderItem\` oi
      JOIN \`Order\` o ON o.id = oi.orderId
      WHERE o.branchId = ${branchId} AND o.completedAt >= ${range.start} AND o.completedAt < ${range.end} AND ${PAID_SQL}
      GROUP BY ${snapshotKeySql(["productName", "categoryName"])}
    ) g
    JOIN \`OrderItem\` s ON s.id = g.sampleId
    GROUP BY s.productName, s.categoryName`;
}

async function recentOrders(db: PrismaClient, branchId: number, range: DateRange): Promise<RecentOrderRow[]> {
  const rows = await db.order.findMany({
    where: paidWhere(branchId, range),
    orderBy: [{ completedAt: "desc" }, { id: "desc" }],
    take: 10,
    select: {
      id: true,
      invoiceNo: true,
      completedAt: true,
      total: true,
      cashier: { select: { name: true } },
      payments: { select: { method: true } },
    },
  });
  return rows.map((o) => ({
    id: o.id,
    invoiceNo: o.invoiceNo,
    completedAt: o.completedAt!.toISOString(),
    cashierName: o.cashier.name,
    total: money(dec(o.total)),
    paymentMethods: [...new Set(o.payments.map((p) => p.method))],
  }));
}

async function byPaymentMethod(db: PrismaClient, branchId: number, range: DateRange): Promise<PaymentMethodRow[]> {
  const rows = await db.payment.groupBy({
    by: ["method"],
    where: { order: paidWhere(branchId, range) },
    _sum: { amount: true },
    _count: { _all: true },
  });
  return rows
    .map((r) => ({ method: r.method as string, amountDec: dec(r._sum.amount), count: r._count._all }))
    .sort((a, b) => b.amountDec.comparedTo(a.amountDec) || a.method.localeCompare(b.method))
    .map(({ method, amountDec, count }) => ({ method, amount: money(amountDec), count }));
}

const add = (into: Agg, a: Agg | undefined) => {
  if (!a) return;
  into.orders += a.orders;
  into.sales = into.sales.add(a.sales);
  into.pieces += a.pieces;
};
const emptyAgg = (): Agg => ({ orders: 0, sales: new Decimal(0), pieces: 0 });

/** Paid orders per Dhaka day and cashier: day → cashierId → Agg. */
type DayCashier = Map<string, Map<number, Agg>>;

/**
 * Oldest Dhaka midnight the daily/weekly/monthly series can read: the range
 * start, the first of the last 12 weeks (week start unknown here, so the
 * latest possible week start minus 11 weeks: 83 days back covers every
 * weekStartDay) and the first of the last 12 months.
 */
function historyStartFor(range: DateRange, now: Date): Date {
  const today = dhaka(now).startOf("day");
  const candidates = [
    dhaka(range.start).startOf("day"),
    today.subtract(11 * 7 + 6, "day"),
    today.startOf("month").subtract(11, "month"),
  ];
  return new Date(Math.min(...candidates.map((c) => c.valueOf())));
}

/**
 * Paid orders per (Dhaka day, cashier) from `from` (a Dhaka midnight) on:
 * one index-only Order scan and one OrderItem join, from which the daily,
 * per-employee, weekly and monthly series are summed (instead of four grouped
 * queries). Only the history those series need is scanned; the yearly chart
 * adds the older years from `olderYears`.
 */
async function dayCashierGroups(db: PrismaClient, branchId: number, from: Date): Promise<DayCashier> {
  const rows = await groupPaidOrders(db, DAY_CASHIER_SQL, branchId, { start: from, end: null });
  const out: DayCashier = new Map();
  for (const [k, a] of rows) {
    const [day, cashier] = k.split("|");
    let m = out.get(day);
    if (!m) out.set(day, (m = new Map()));
    m.set(Number(cashier), a);
  }
  return out;
}

/** Paid orders per Dhaka year strictly before `before`: a coarse key (a handful of groups) for the yearly chart's older history. */
function olderYears(db: PrismaClient, branchId: number, before: Date): Promise<Map<string, Agg>> {
  return groupPaidOrders(db, DHAKA_YEAR_SQL, branchId, { start: null, end: before });
}

function dayTotal(all: DayCashier, day: string): Agg | undefined {
  const m = all.get(day);
  if (!m) return undefined;
  const acc = emptyAgg();
  for (const a of m.values()) add(acc, a);
  return acc;
}

/** True when both bounds are Dhaka midnights (every preset and custom range): then "completed in range" = "Dhaka day in dhakaDays(range)". */
function isDayAligned(range: DateRange): boolean {
  const aligned = (d: Date) => dhaka(d).startOf("day").valueOf() === d.getTime();
  return aligned(range.start) && aligned(range.end);
}

async function employeeRows(db: PrismaClient, groups: Map<number, Agg>): Promise<EmployeeRow[]> {
  const ids = [...groups.keys()];
  const users = ids.length
    ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    : [];
  const names = new Map(users.map((u) => [u.id, u.name]));
  return [...groups.entries()]
    .map(([userId, a]) => ({ userId, name: names.get(userId) ?? `User #${userId}`, a }))
    .sort((x, y) => y.a.sales.comparedTo(x.a.sales) || x.name.localeCompare(y.name))
    .map(({ userId, name, a }) => ({ userId, name, orders: a.orders, sales: money(a.sales), pieces: a.pieces }));
}

/** Daily points and per-employee totals of the range: summed from the all-time groups, or queried for a range that is not day-aligned. */
async function rangeSeries(
  db: PrismaClient,
  branchId: number,
  range: DateRange,
  all: DayCashier,
): Promise<{ daily: DailyPoint[]; employees: EmployeeRow[] }> {
  const days = dhakaDays(range);
  if (!isDayAligned(range)) {
    const [byDay, byCashier] = await Promise.all([
      groupPaidOrders(db, DHAKA_DAY_SQL, branchId, range),
      groupPaidOrders(db, CASHIER_SQL, branchId, range),
    ]);
    return {
      daily: days.map((date) => ({ date, ...point(byDay.get(date)) })),
      employees: await employeeRows(db, new Map([...byCashier.entries()].map(([k, a]) => [Number(k), a]))),
    };
  }
  const perCashier = new Map<number, Agg>();
  for (const d of days) {
    for (const [cashier, a] of all.get(d) ?? []) {
      let acc = perCashier.get(cashier);
      if (!acc) perCashier.set(cashier, (acc = emptyAgg()));
      add(acc, a);
    }
  }
  return {
    daily: days.map((date) => ({ date, ...point(dayTotal(all, date)) })),
    employees: await employeeRows(db, perCashier),
  };
}

/** Last 12 weeks (the current week last), weeks starting on the shop's week start day. */
function weeklySeries(all: DayCashier, now: Date, weekStartDay: number): WeeklyPoint[] {
  const current = presetRange("this_week", now, weekStartDay);
  const first = dhaka(current.start).subtract(11 * 7, "day");
  const weeks: WeeklyPoint[] = [];
  for (let w = 0; w < 12; w++) {
    const ws = first.add(w * 7, "day");
    const acc = emptyAgg();
    for (let i = 0; i < 7; i++) add(acc, dayTotal(all, ws.add(i, "day").format("YYYY-MM-DD")));
    weeks.push({ start: ws.format("YYYY-MM-DD"), ...point(acc) });
  }
  return weeks;
}

/** Last 12 Dhaka months (current last) and every Dhaka year with sales: sums of their Dhaka days (+ the pre-`from` years). */
function monthlyAndYearlySeries(
  all: DayCashier,
  older: Map<string, Agg>,
  now: Date,
): { monthly: MonthlyPoint[]; yearly: YearlyPoint[] } {
  const months = new Map<string, Agg>();
  for (const day of [...all.keys()].sort()) {
    const k = day.slice(0, 7);
    let acc = months.get(k);
    if (!acc) months.set(k, (acc = emptyAgg()));
    add(acc, dayTotal(all, day));
  }
  const current = presetRange("this_month", now);
  const first = dhaka(current.start).subtract(11, "month");
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const month = first.add(i, "month").format("YYYY-MM");
    return { month, ...point(months.get(month)) };
  });
  const years = new Map<string, Agg>();
  for (const [year, a] of older) {
    const acc = emptyAgg();
    add(acc, a);
    years.set(year, acc);
  }
  for (const [month, a] of months) {
    const y = month.slice(0, 4);
    let acc = years.get(y);
    if (!acc) years.set(y, (acc = emptyAgg()));
    add(acc, a);
  }
  return {
    monthly,
    yearly: [...years.entries()].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([year, a]) => ({ year, ...point(a) })),
  };
}

export async function getDashboard(
  db: PrismaClient,
  user: AuthUser,
  range: DateRange,
  now: Date = new Date(),
): Promise<DashboardData> {
  const branchId = user.branchId;
  const financial = hasPermission(user, "reports.financial");
  const where = paidWhere(branchId, range);
  const historyStart = historyStartFor(range, now);

  const [totals, refundAgg, items, weekStartDay, recent, payments, all, older, openAgg, split, previous] = await Promise.all([
    db.order.aggregate({
      where,
      _count: { _all: true },
      _sum: { total: true, itemDiscountTotal: true, orderDiscountAmount: true, taxAmount: true },
    }),
    db.refund.aggregate({
      where: { branchId, createdAt: { gte: range.start, lt: range.end } },
      _sum: { amount: true },
    }),
    itemAggregates(db, branchId, range),
    weekStartFor(db, branchId),
    recentOrders(db, branchId, range),
    byPaymentMethod(db, branchId, range),
    dayCashierGroups(db, branchId, historyStart),
    olderYears(db, branchId, historyStart),
    // "Now" figure: every unpaid, non-cancelled order of the branch, whatever its date.
    db.order.aggregate({
      where: { branchId, paymentStatus: "UNPAID", status: { not: "CANCELLED" } },
      _count: { _all: true },
      _sum: { total: true },
      _min: { createdAt: true },
    }),
    hourAndType(db, branchId, range),
    previousPeriod(db, branchId, range, now),
  ]);
  const { daily, employees } = await rangeSeries(db, branchId, range, all);
  const weekly = weeklySeries(all, now, weekStartDay);
  const { monthly, yearly } = monthlyAndYearlySeries(all, older, now);

  // KPIs
  const orders = totals._count._all;
  const totalSales = dec(totals._sum.total);
  const tax = dec(totals._sum.taxAmount);
  const refunds = dec(refundAgg._sum.amount);
  const netSales = totalSales.sub(tax).sub(refunds);
  let piecesSold = 0;
  let cogs = new Decimal(0);
  for (const r of items) {
    piecesSold += num(r.pieces);
    cogs = cogs.add(dec(r.cost));
  }
  const kpis: DashboardKpis = {
    totalSales: money(totalSales),
    orders,
    piecesSold,
    netSales: money(netSales),
    discounts: money(dec(totals._sum.itemDiscountTotal).add(dec(totals._sum.orderDiscountAmount))),
    tax: money(tax),
    refunds: money(refunds),
    avgOrderValue: money(orders > 0 ? totalSales.div(orders) : 0),
  };
  if (financial) {
    const [expenseAgg, purchaseAgg] = await Promise.all([
      db.expense.aggregate({
        where: { branchId, deletedAt: null, date: { gte: range.start, lt: range.end } },
        _sum: { amount: true },
      }),
      db.purchase.aggregate({
        where: {
          branchId,
          deletedAt: null,
          purchaseDate: { gte: new Date(`${dhakaIsoDay(range.start)}T00:00:00Z`), lt: new Date(`${dhakaIsoDay(range.end)}T00:00:00Z`) },
        },
        _sum: { total: true },
      }),
    ]);
    const expenses = dec(expenseAgg._sum.amount);
    const purchases = dec(purchaseAgg._sum.total);
    kpis.expenses = money(expenses);
    kpis.purchases = money(purchases);
    kpis.cogs = money(cogs);
    kpis.estimatedProfit = money(netSales.sub(cogs).sub(purchases).sub(expenses));
  }

  // Product / category breakdowns (snapshot names).
  const products = new Map<string, { sales: Decimal; quantity: number; pieces: number }>();
  const categories = new Map<string, { sales: Decimal; pieces: number }>();
  for (const r of items) {
    const p = products.get(r.productName) ?? { sales: new Decimal(0), quantity: 0, pieces: 0 };
    p.sales = p.sales.add(dec(r.sales));
    p.quantity += num(r.qty);
    p.pieces += num(r.pieces);
    products.set(r.productName, p);
    const cname = r.categoryName ?? UNCATEGORIZED;
    const c = categories.get(cname) ?? { sales: new Decimal(0), pieces: 0 };
    c.sales = c.sales.add(dec(r.sales));
    c.pieces += num(r.pieces);
    categories.set(cname, c);
  }
  const productList = [...products.entries()].sort(
    ([an, a], [bn, b]) => b.sales.comparedTo(a.sales) || an.localeCompare(bn),
  );
  const categoryList = [...categories.entries()].sort(
    ([an, a], [bn, b]) => b.sales.comparedTo(a.sales) || an.localeCompare(bn),
  );
  const byProduct: ProductRow[] = productList
    .slice(0, 10)
    .map(([name, p]) => ({ name, sales: money(p.sales), quantity: p.quantity, pieces: p.pieces }));
  const byCategory: CategoryRow[] = categoryList.map(([name, c]) => ({
    name,
    sales: money(c.sales),
    pieces: c.pieces,
  }));

  const topItem = [...products.entries()]
    .filter(([, p]) => p.pieces > 0)
    .sort(([an, a], [bn, b]) => b.pieces - a.pieces || an.localeCompare(bn))[0];
  const topCategory = categoryList[0];

  return {
    range: { start: range.start.toISOString(), end: range.end.toISOString() },
    kpis,
    previous,
    bestSellingItem: topItem ? { name: topItem[0], pieces: topItem[1].pieces } : null,
    bestCategory: topCategory ? { name: topCategory[0], sales: money(topCategory[1].sales) } : null,
    openOrders: {
      count: openAgg._count._all,
      total: money(dec(openAgg._sum.total)),
      oldestOpenedAt: openAgg._min.createdAt ? openAgg._min.createdAt.toISOString() : null,
    },
    recentOrders: recent,
    series: {
      ...split,
      daily,
      weekly,
      monthly,
      yearly,
      byCategory,
      byProduct,
      byPaymentMethod: payments,
      byEmployee: employees,
    },
  };
}

// ───────────────────────────── Range params ─────────────────────────────

const PRESETS: readonly RangePreset[] = ["today", "yesterday", "this_week", "this_month", "last_month"];
const MAX_CUSTOM_DAYS = 366;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

function validYmd(s: unknown): s is string {
  return typeof s === "string" && YMD.test(s) && dayjs.utc(s).isValid() && dayjs.utc(s).format("YYYY-MM-DD") === s;
}

/**
 * Dashboard filter from URL search params. Defaults to `today`; an invalid
 * custom range (bad/impossible dates, from > to, or > 366 days inclusive)
 * also falls back to `today`.
 */
export function parseRangeParams(
  params: { preset?: string; from?: string; to?: string },
  now: Date,
  weekStartDay: number,
): { preset: RangePreset | "custom"; range: DateRange } {
  const wsd = normaliseWeekStart(weekStartDay);
  const today = { preset: "today" as const, range: presetRange("today", now, wsd) };
  if (params.preset === "custom") {
    const { from, to } = params;
    if (!validYmd(from) || !validYmd(to)) return today;
    const span = dayjs.utc(to).diff(dayjs.utc(from), "day") + 1;
    if (span < 1 || span > MAX_CUSTOM_DAYS) return today;
    return { preset: "custom", range: customRange(from, to) };
  }
  const preset = PRESETS.find((p) => p === params.preset);
  if (!preset) return today;
  return { preset, range: presetRange(preset, now, wsd) };
}
