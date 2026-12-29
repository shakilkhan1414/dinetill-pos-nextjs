import type { PrismaClient } from "@/generated/prisma/client";
import type { DateRange } from "@/lib/dates";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import Decimal from "decimal.js";
import { DHAKA_TZ } from "@/lib/dates";
import { PAID_SQL } from "./sql";
import type { HourPoint, OrderTypeRow, PreviousPeriod } from "./types";

dayjs.extend(utc);
dayjs.extend(timezone);

const money = (d: Decimal) => d.toFixed(2);

/** Paid orders of the range by Dhaka hour of day and by order type (one grouped scan for both). */
export async function hourAndType(db: PrismaClient, branchId: number, range: DateRange): Promise<{ byHour: HourPoint[]; byOrderType: OrderTypeRow[] }> {
  const rows = await db.$queryRaw<{ h: unknown; t: string; n: unknown; s: unknown }[]>`
    SELECT HOUR(CONVERT_TZ(o.completedAt,'+00:00','+06:00')) AS h, o.orderType AS t, COUNT(*) AS n, COALESCE(SUM(o.total), 0) AS s
    FROM \`Order\` o
    WHERE o.branchId = ${branchId} AND o.completedAt >= ${range.start} AND o.completedAt < ${range.end} AND ${PAID_SQL}
    GROUP BY h, t`;
  const hours = Array.from({ length: 24 }, () => ({ orders: 0, sales: new Decimal(0) }));
  const types = new Map<string, { orders: number; sales: Decimal }>();
  for (const r of rows) {
    const n = Number(String(r.n));
    const sales = new Decimal(String(r.s));
    const hour = hours[Number(String(r.h))];
    hour.orders += n;
    hour.sales = hour.sales.add(sales);
    const type = types.get(r.t) ?? { orders: 0, sales: new Decimal(0) };
    types.set(r.t, { orders: type.orders + n, sales: type.sales.add(sales) });
  }
  return {
    byHour: hours.map((x, hour) => ({ hour, orders: x.orders, sales: money(x.sales) })),
    byOrderType: [...types]
      .map(([type, x]) => ({ type, orders: x.orders, sales: money(x.sales) }))
      .sort((a, b) => Number(b.sales) - Number(a.sales) || a.type.localeCompare(b.type)),
  };
}

/**
 * The period just before `range`: the calendar month before a whole month, else
 * the same number of days. A period still running is compared up to the same
 * moment, so this morning isn't measured against all of yesterday.
 */
export function previousRange(range: DateRange, now: Date): DateRange {
  const start = dayjs(range.start).tz(DHAKA_TZ);
  const wholeMonth = start.date() === 1 && start.add(1, "month").valueOf() === range.end.getTime();
  const end = new Date(Math.min(range.end.getTime(), Math.max(range.start.getTime(), now.getTime())));
  if (wholeMonth) {
    const prev = start.subtract(1, "month");
    return { start: prev.toDate(), end: new Date(Math.min(prev.valueOf() + (end.getTime() - range.start.getTime()), range.start.getTime())) };
  }
  const span = range.end.getTime() - range.start.getTime();
  return { start: new Date(range.start.getTime() - span), end: new Date(end.getTime() - span) };
}

export async function previousPeriod(db: PrismaClient, branchId: number, range: DateRange, now: Date): Promise<PreviousPeriod> {
  const { start, end } = previousRange(range, now);
  const agg = await db.order.aggregate({
    where: { branchId, status: { not: "CANCELLED" }, paymentStatus: { in: ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"] }, completedAt: { gte: start, lt: end } },
    _count: { _all: true },
    _sum: { total: true },
  });
  return { sales: money(new Decimal(String(agg._sum.total ?? 0))), orders: agg._count._all };
}
