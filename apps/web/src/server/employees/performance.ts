import Decimal from "decimal.js";
import type { AuthUser } from "@/lib/auth/login";
import type { DateRange } from "@/lib/dates";
import { roundMoney } from "@/lib/money";
import { ForbiddenError, hasPermission } from "@/lib/rbac/check";
import { DHAKA_DAY_SQL, PAID_SQL, PIECES_SQL } from "@/server/analytics/sql";
import type { Db } from "@/server/pos/db";


/*
 * Per-cashier performance. Sales numbers come from the same paid-order
 * definition and SQL fragments as the dashboard (analytics/sql.ts), dated by
 * completedAt, so they equal the dashboard's byEmployee for the same range.
 * Cash differences (closed register sessions) are financial: only users with
 * reports.financial get them.
 */

export type PerformanceRow = {
  userId: number;
  name: string;
  orders: number;
  /** Σ Order.total of paid orders. */
  sales: string;
  pieces: number;
  avgOrderValue: string;
  /** Item + order discounts on paid orders. */
  discounts: string;
  refundCount: number;
  refundAmount: string;
  /** Orders this user cancelled in the range. */
  voids: number;
  /** Σ difference of sessions closed in the range; present only with reports.financial. */
  cashDifference?: string;
  /** Sales per Dhaka day with at least one paid order. */
  daily: { date: string; sales: string; orders: number }[];
};

export type EmployeePerformance = { financial: boolean; rows: PerformanceRow[] };

const dec = (v: unknown) => (v === null || v === undefined ? new Decimal(0) : new Decimal(String(v)));
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(typeof v === "object" ? String(v) : v));
const money = (v: Decimal.Value) => roundMoney(v).toFixed(2);

type Acc = {
  orders: number;
  sales: Decimal;
  pieces: number;
  discounts: Decimal;
  refundCount: number;
  refundAmount: Decimal;
  voids: number;
  cash: Decimal;
  daily: { date: string; sales: Decimal; orders: number }[];
};

export async function getEmployeePerformance(db: Db, user: AuthUser, range: DateRange): Promise<EmployeePerformance> {
  if (!hasPermission(user, "employees.manage")) throw new ForbiddenError();
  return computeEmployeePerformance(db, user, range);
}

/**
 * The performance rows without the employees.manage check, for callers that
 * assert their own permission (the employee sales report: reports.sales).
 * Cash differences still require reports.financial.
 */
export async function computeEmployeePerformance(db: Db, user: AuthUser, range: DateRange): Promise<EmployeePerformance> {
  const financial = hasPermission(user, "reports.financial");
  const branchId = user.branchId;

  // Order sums and momo pieces per (cashier, Dhaka day): two index-only scans, no correlated subquery per order.
  const [orderRows, pieceRows, refunds, voids, sessions] = await Promise.all([
    db.$queryRaw<{ uid: unknown; d: string; orders: unknown; sales: unknown; discounts: unknown }[]>`
      SELECT o.cashierId AS uid, ${DHAKA_DAY_SQL} AS d, COUNT(*) AS orders, COALESCE(SUM(o.total), 0) AS sales,
        COALESCE(SUM(o.itemDiscountTotal + o.orderDiscountAmount), 0) AS discounts
      FROM \`Order\` o
      WHERE o.branchId = ${branchId} AND o.completedAt IS NOT NULL AND ${PAID_SQL}
        AND o.completedAt >= ${range.start} AND o.completedAt < ${range.end}
      GROUP BY uid, d
      ORDER BY uid, d`,
    db.$queryRaw<{ uid: unknown; d: string; pieces: unknown }[]>`
      SELECT o.cashierId AS uid, ${DHAKA_DAY_SQL} AS d, COALESCE(SUM(${PIECES_SQL}), 0) AS pieces
      FROM \`Order\` o
      JOIN \`OrderItem\` oi ON oi.orderId = o.id
      WHERE o.branchId = ${branchId} AND o.completedAt IS NOT NULL AND ${PAID_SQL}
        AND o.completedAt >= ${range.start} AND o.completedAt < ${range.end}
      GROUP BY uid, d`,
    db.refund.groupBy({
      by: ["createdById"],
      where: { branchId, createdAt: { gte: range.start, lt: range.end } },
      _count: { _all: true },
      _sum: { amount: true },
    }),
    db.order.groupBy({
      by: ["cancelledById"],
      where: { branchId, status: "CANCELLED", cancelledAt: { gte: range.start, lt: range.end }, cancelledById: { not: null } },
      _count: { _all: true },
    }),
    financial
      ? db.cashRegisterSession.groupBy({
          by: ["userId"],
          where: { branchId, status: "CLOSED", closedAt: { gte: range.start, lt: range.end } },
          _sum: { difference: true },
        })
      : Promise.resolve([]),
  ]);

  const acc = new Map<number, Acc>();
  const get = (id: number): Acc => {
    let a = acc.get(id);
    if (!a) {
      a = { orders: 0, sales: new Decimal(0), pieces: 0, discounts: new Decimal(0), refundCount: 0, refundAmount: new Decimal(0), voids: 0, cash: new Decimal(0), daily: [] };
      acc.set(id, a);
    }
    return a;
  };
  const piecesOf = new Map(pieceRows.map((p) => [`${num(p.uid)}|${String(p.d)}`, num(p.pieces)]));
  for (const r of orderRows) {
    const a = get(num(r.uid));
    const sales = dec(r.sales);
    a.orders += num(r.orders);
    a.sales = a.sales.add(sales);
    a.pieces += piecesOf.get(`${num(r.uid)}|${String(r.d)}`) ?? 0;
    a.discounts = a.discounts.add(dec(r.discounts));
    a.daily.push({ date: String(r.d), sales, orders: num(r.orders) });
  }
  for (const r of refunds) {
    const a = get(r.createdById);
    a.refundCount += r._count._all;
    a.refundAmount = a.refundAmount.add(dec(r._sum.amount));
  }
  for (const r of voids) if (r.cancelledById !== null) get(r.cancelledById).voids += r._count._all;
  for (const r of sessions) get(r.userId).cash = get(r.userId).cash.add(dec(r._sum.difference));

  const ids = [...acc.keys()];
  const users = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const names = new Map(users.map((u) => [u.id, u.name]));

  const rows = ids
    .map((id): PerformanceRow => {
      const a = acc.get(id)!;
      const row: PerformanceRow = {
        userId: id,
        name: names.get(id) ?? `User #${id}`,
        orders: a.orders,
        sales: money(a.sales),
        pieces: a.pieces,
        avgOrderValue: money(a.orders > 0 ? a.sales.div(a.orders) : 0),
        discounts: money(a.discounts),
        refundCount: a.refundCount,
        refundAmount: money(a.refundAmount),
        voids: a.voids,
        daily: a.daily.map((d) => ({ date: d.date, sales: money(d.sales), orders: d.orders })),
      };
      if (financial) row.cashDifference = money(a.cash);
      return row;
    })
    .sort((x, y) => new Decimal(y.sales).comparedTo(x.sales) || x.name.localeCompare(y.name) || x.userId - y.userId);
  return { financial, rows };
}

/** CSV (UTF-8 BOM, CRLF) of the performance table; formula-leading text is neutralised. */
export function performanceCsv(p: EmployeePerformance): string {
  const text = (s: string) => {
    const safe = /^\s*[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  const head = ["Employee", "Orders", "Sales", "Momo pieces", "Average order", "Discounts", "Refunds", "Refunded amount", "Voids"];
  if (p.financial) head.push("Cash difference");
  const lines = [head.join(",")];
  for (const r of p.rows) {
    const cells = [text(r.name), r.orders, r.sales, r.pieces, r.avgOrderValue, r.discounts, r.refundCount, r.refundAmount, r.voids];
    if (p.financial) cells.push(r.cashDifference ?? "0.00");
    lines.push(cells.join(","));
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}

