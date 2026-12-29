import Decimal from "decimal.js";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { DHAKA_TZ, type DateRange } from "@/lib/dates";
import { roundMoney } from "@/lib/money";
import { assertPermission } from "@/lib/rbac/check";
import { sellableVariantWhere } from "@/server/pos/menu";
import { PAID_SQL, PIECES_SQL, snapshotKeySql } from "@/server/analytics/sql";

dayjs.extend(utc);
dayjs.extend(timezone);

/*
 * Daily item sales report (pure server code: no Next imports).
 *
 * Definitions (binding, see Phase 5 global constraints; same as the dashboard):
 * - "sale" = paid order: status ≠ CANCELLED and paymentStatus in
 *   (PAID, PARTIALLY_REFUNDED, REFUNDED), dated by completedAt within the Dhaka
 *   range (end exclusive), branch = the user's branch.
 * - Per product + variant (OrderItem snapshot names): orders = distinct sale
 *   orders containing it; quantity = Σ quantity; refundedQty = Σ refundedQty;
 *   netQuantity = quantity − refundedQty; pieces = Σ (quantity − refundedQty) ×
 *   piecesPerUnit for lines counted in pieces (0 otherwise); grossRevenue = Σ lineTotal.
 * - Refund money is dated by Refund.createdAt (dashboard contract): a row's
 *   `refunds` = Σ RefundItem.amount of the branch's refunds created in range,
 *   attributed to the refunded line's product + variant — even when the line
 *   was sold before the range (RF5). Such a refund-only row has zero
 *   orders/quantity/pieces and a negative net revenue. Pieces, being net of
 *   refundedQty, always stay on the sale day.
 * - Totals mirror the dashboard KPIs: grossSales = Σ Order.total, discounts =
 *   item + order discounts, refunds = Σ Refund.amount in range, netSales =
 *   grossSales − tax − refunds, piecesSold = Σ row pieces.
 */

export type ProductRow = {
  /** Current catalog linkage of the line (null when the product/variant was removed). */
  productId: number | null;
  variantId: number | null;
  productName: string;
  variantName: string;
  categoryName: string;
  countsPieces: boolean;
  piecesPerUnit: number;
  orders: number;
  quantity: number;
  refundedQty: number;
  netQuantity: number;
  pieces: number;
  grossRevenue: string;
  refunds: string;
  netRevenue: string;
};

export type CategoryRow = {
  categoryName: string;
  orders: number;
  quantity: number;
  refundedQty: number;
  netQuantity: number;
  pieces: number;
  grossRevenue: string;
  refunds: string;
  netRevenue: string;
};

export type SlowMoverRow = {
  productId: number;
  variantId: number;
  productName: string;
  variantName: string;
  categoryName: string;
  countsPieces: boolean;
  netQuantity: number;
  pieces: number;
};

export type ItemSalesReport = {
  /** start/end: UTC instants (end exclusive); from/to: inclusive Dhaka days (YYYY-MM-DD). */
  range: { start: string; end: string; from: string; to: string };
  totals: {
    orders: number;
    grossSales: string;
    discounts: string;
    tax: string;
    refunds: string;
    netSales: string;
    piecesSold: number;
  };
  products: ProductRow[];
  categories: CategoryRow[];
  bestByPieces: ProductRow[];
  bestByRevenue: ProductRow[];
  slowMovers: SlowMoverRow[];
};

const PAID_PAYMENT_STATUSES = ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"] as const;
const UNCATEGORIZED = "Uncategorized";
const TOP_N = 5;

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

/** Inclusive Dhaka days of a [start, end) range. */
export function rangeDays(range: DateRange): { from: string; to: string } {
  const from = dayjs(range.start).tz(DHAKA_TZ).format("YYYY-MM-DD");
  const to = dayjs(new Date(range.end.getTime() - 1)).tz(DHAKA_TZ).format("YYYY-MM-DD");
  return { from, to };
}

/** `dinetill-item-sales-YYYYMMDD-YYYYMMDD.<ext>` from the inclusive Dhaka days. */
export function reportFilename(report: Pick<ItemSalesReport, "range">, ext: string): string {
  const compact = (ymd: string) => ymd.replaceAll("-", "");
  return `dinetill-item-sales-${compact(report.range.from)}-${compact(report.range.to)}.${ext}`;
}

type SaleRow = {
  productName: string;
  variantName: string;
  categoryName: string | null;
  productId: unknown;
  variantId: unknown;
  countsPieces: unknown;
  piecesPerUnit: unknown;
  orders: unknown;
  quantity: unknown;
  refundedQty: unknown;
  pieces: unknown;
  gross: unknown;
};

type RefundRow = {
  productName: string;
  variantName: string;
  categoryName: string | null;
  productId: unknown;
  variantId: unknown;
  countsPieces: unknown;
  piecesPerUnit: unknown;
  amount: unknown;
};

/**
 * Sale lines grouped by snapshot product + variant (+ category).
 * MAX(countsPieces) / MAX(piecesPerUnit) / MAX(ids) only pick a display value for
 * the group: if a variant's piecesPerUnit changed within the range, the
 * column shows the largest one, but `pieces` is still exact because it is
 * summed per line with each line's own snapshot (PIECES_SQL).
 */
async function saleRows(db: PrismaClient, branchId: number, range: DateRange): Promise<SaleRow[]> {
  // Fast path: aggregate per hashed snapshot names, then group the few groups
  // by the real names (snapshotKeySql). A per-group distinct order count can
  // only be summed when no two hash groups merged (names differing only by
  // case); otherwise use the plain query.
  const fast = await db.$queryRaw<(SaleRow & { parts: unknown })[]>`
    SELECT s.productName AS productName, s.variantName AS variantName, s.categoryName AS categoryName,
      MAX(g.productId) AS productId, MAX(g.variantId) AS variantId,
      MAX(g.countsPieces) AS countsPieces, MAX(g.piecesPerUnit) AS piecesPerUnit,
      SUM(g.orders) AS orders, SUM(g.quantity) AS quantity, SUM(g.refundedQty) AS refundedQty,
      SUM(g.pieces) AS pieces, SUM(g.gross) AS gross, COUNT(*) AS parts
    FROM (
      SELECT MIN(oi.id) AS sampleId,
        MAX(oi.productId) AS productId, MAX(oi.variantId) AS variantId,
        MAX(oi.countsPieces) AS countsPieces, MAX(oi.piecesPerUnit) AS piecesPerUnit,
        COUNT(DISTINCT oi.orderId) AS orders,
        COALESCE(SUM(oi.quantity), 0) AS quantity,
        COALESCE(SUM(oi.refundedQty), 0) AS refundedQty,
        COALESCE(SUM(${PIECES_SQL}), 0) AS pieces,
        COALESCE(SUM(oi.lineTotal), 0) AS gross
      FROM \`OrderItem\` oi
      JOIN \`Order\` o ON o.id = oi.orderId
      WHERE o.branchId = ${branchId} AND o.completedAt >= ${range.start} AND o.completedAt < ${range.end} AND ${PAID_SQL}
      GROUP BY ${snapshotKeySql(["productName", "variantName", "categoryName"])}
    ) g
    JOIN \`OrderItem\` s ON s.id = g.sampleId
    GROUP BY s.productName, s.variantName, s.categoryName`;
  const merged = fast.filter((r) => num(r.parts) > 1);
  if (merged.length === 0) return fast;
  // Only the merged names (equal under the column collation, differing by
  // case/accents) need an exact distinct-order recount: the plain query
  // restricted to those names, compared with the column collation.
  const nameMatch = Prisma.join(
    merged.map(
      (r) =>
        Prisma.sql`(oi.productName = ${r.productName} AND oi.variantName = ${r.variantName} AND oi.categoryName <=> ${r.categoryName})`,
    ),
    " OR ",
  );
  const recount = await db.$queryRaw<SaleRow[]>`
    SELECT oi.productName AS productName, oi.variantName AS variantName, oi.categoryName AS categoryName,
      MAX(oi.productId) AS productId, MAX(oi.variantId) AS variantId,
      MAX(oi.countsPieces) AS countsPieces, MAX(oi.piecesPerUnit) AS piecesPerUnit,
      COUNT(DISTINCT oi.orderId) AS orders,
      COALESCE(SUM(oi.quantity), 0) AS quantity,
      COALESCE(SUM(oi.refundedQty), 0) AS refundedQty,
      COALESCE(SUM(${PIECES_SQL}), 0) AS pieces,
      COALESCE(SUM(oi.lineTotal), 0) AS gross
    FROM \`OrderItem\` oi
    JOIN \`Order\` o ON o.id = oi.orderId
    WHERE o.branchId = ${branchId} AND o.completedAt >= ${range.start} AND o.completedAt < ${range.end} AND ${PAID_SQL}
      AND (${nameMatch})
    GROUP BY oi.productName, oi.variantName, oi.categoryName`;
  return [...fast.filter((r) => num(r.parts) === 1), ...recount];
}

/** Refund money created in range, attributed to the refunded line's snapshot. */
function refundRows(db: PrismaClient, branchId: number, range: DateRange) {
  return db.$queryRaw<RefundRow[]>`
    SELECT oi.productName AS productName, oi.variantName AS variantName, oi.categoryName AS categoryName,
      MAX(oi.productId) AS productId, MAX(oi.variantId) AS variantId,
      MAX(oi.countsPieces) AS countsPieces, MAX(oi.piecesPerUnit) AS piecesPerUnit,
      COALESCE(SUM(ri.amount), 0) AS amount
    FROM \`RefundItem\` ri
    JOIN \`Refund\` r ON r.id = ri.refundId
    JOIN \`OrderItem\` oi ON oi.id = ri.orderItemId
    WHERE r.branchId = ${branchId} AND r.createdAt >= ${range.start} AND r.createdAt < ${range.end}
    GROUP BY oi.productName, oi.variantName, oi.categoryName`;
}

/** Distinct sale orders per snapshot category (an order can hold several products of one category). */
async function categoryOrderCounts(db: PrismaClient, branchId: number, range: DateRange) {
  // Hash-keyed fast path as in saleRows; falls back when groups merged.
  const fast = await db.$queryRaw<{ categoryName: string | null; orders: unknown; parts: unknown }[]>`
    SELECT s.categoryName AS categoryName, SUM(g.orders) AS orders, COUNT(*) AS parts
    FROM (
      SELECT MIN(oi.id) AS sampleId, COUNT(DISTINCT oi.orderId) AS orders
      FROM \`OrderItem\` oi
      JOIN \`Order\` o ON o.id = oi.orderId
      WHERE o.branchId = ${branchId} AND o.completedAt >= ${range.start} AND o.completedAt < ${range.end} AND ${PAID_SQL}
      GROUP BY ${snapshotKeySql(["categoryName"])}
    ) g
    JOIN \`OrderItem\` s ON s.id = g.sampleId
    GROUP BY s.categoryName`;
  const merged = fast.filter((r) => num(r.parts) > 1);
  if (merged.length === 0) return fast;
  const nameMatch = Prisma.join(merged.map((r) => Prisma.sql`oi.categoryName <=> ${r.categoryName}`), " OR ");
  const recount = await db.$queryRaw<{ categoryName: string | null; orders: unknown }[]>`
    SELECT oi.categoryName AS categoryName, COUNT(DISTINCT oi.orderId) AS orders
    FROM \`OrderItem\` oi
    JOIN \`Order\` o ON o.id = oi.orderId
    WHERE o.branchId = ${branchId} AND o.completedAt >= ${range.start} AND o.completedAt < ${range.end} AND ${PAID_SQL}
      AND (${nameMatch})
    GROUP BY oi.categoryName`;
  return [...fast.filter((r) => num(r.parts) === 1), ...recount];
}

/** Net quantity / pieces sold in range per current variant id. */
function variantSales(db: PrismaClient, branchId: number, range: DateRange) {
  return db.$queryRaw<{ variantId: unknown; qty: unknown; pieces: unknown }[]>`
    SELECT oi.variantId AS variantId,
      COALESCE(SUM(oi.quantity - oi.refundedQty), 0) AS qty,
      COALESCE(SUM(${PIECES_SQL}), 0) AS pieces
    FROM \`OrderItem\` oi
    JOIN \`Order\` o ON o.id = oi.orderId
    WHERE o.branchId = ${branchId} AND o.completedAt >= ${range.start} AND o.completedAt < ${range.end} AND ${PAID_SQL}
      AND oi.variantId IS NOT NULL
    GROUP BY oi.variantId`;
}

const nullableId = (v: unknown) => (v === null || v === undefined ? null : num(v));
const rowKey = (productName: string, variantName: string, categoryName: string) =>
  JSON.stringify([productName, variantName, categoryName]);

type Acc = {
  productId: number | null;
  variantId: number | null;
  productName: string;
  variantName: string;
  categoryName: string;
  countsPieces: boolean;
  piecesPerUnit: number;
  orders: number;
  quantity: number;
  refundedQty: number;
  pieces: number;
  gross: Decimal;
  refunds: Decimal;
};

const byName = (a: { productName: string; variantName: string }, b: { productName: string; variantName: string }) =>
  a.productName.localeCompare(b.productName) || a.variantName.localeCompare(b.variantName);

async function slowMovers(db: PrismaClient, branchId: number, range: DateRange): Promise<SlowMoverRow[]> {
  const [variants, sales] = await Promise.all([
    db.productVariant.findMany({
      where: sellableVariantWhere,
      select: {
        id: true,
        name: true,
        productId: true,
        product: { select: { name: true, countsPieces: true, category: { select: { name: true } } } },
      },
    }),
    variantSales(db, branchId, range),
  ]);
  const sold = new Map(sales.map((s) => [num(s.variantId), { qty: num(s.qty), pieces: num(s.pieces) }]));
  return variants
    .map((v) => ({
      productId: v.productId,
      variantId: v.id,
      productName: v.product.name,
      variantName: v.name,
      categoryName: v.product.category.name,
      countsPieces: v.product.countsPieces,
      netQuantity: sold.get(v.id)?.qty ?? 0,
      pieces: sold.get(v.id)?.pieces ?? 0,
    }))
    .sort((a, b) => a.netQuantity - b.netQuantity || byName(a, b) || a.variantId - b.variantId)
    .slice(0, TOP_N);
}

/**
 * Parts a caller does not use can be skipped (each is a scan of the range's
 * order items): `categories: false` returns `categories: []` (category
 * distinct-order counts are not queried), `slowMovers: false` returns
 * `slowMovers: []`. Everything else is identical.
 */
export type ItemReportParts = { categories?: boolean; slowMovers?: boolean };

export async function getItemSalesReport(
  db: PrismaClient,
  user: AuthUser,
  range: DateRange,
  parts: ItemReportParts = {},
): Promise<ItemSalesReport> {
  assertPermission(user, "reports.sales");
  const withCategories = parts.categories !== false;
  const branchId = user.branchId;
  const [totals, refundAgg, sales, refunds, catOrders, slow] = await Promise.all([
    db.order.aggregate({
      where: {
        branchId,
        status: { not: "CANCELLED" },
        paymentStatus: { in: [...PAID_PAYMENT_STATUSES] },
        completedAt: { gte: range.start, lt: range.end },
      },
      _count: { _all: true },
      _sum: { total: true, itemDiscountTotal: true, orderDiscountAmount: true, taxAmount: true },
    }),
    db.refund.aggregate({
      where: { branchId, createdAt: { gte: range.start, lt: range.end } },
      _sum: { amount: true },
    }),
    saleRows(db, branchId, range),
    refundRows(db, branchId, range),
    withCategories ? categoryOrderCounts(db, branchId, range) : Promise.resolve([]),
    parts.slowMovers === false ? Promise.resolve([]) : slowMovers(db, branchId, range),
  ]);

  const rows = new Map<string, Acc>();
  const acc = (r: SaleRow | RefundRow): Acc => {
    const categoryName = r.categoryName ?? UNCATEGORIZED;
    const key = rowKey(r.productName, r.variantName, categoryName);
    let a = rows.get(key);
    if (!a) {
      a = {
        productId: nullableId(r.productId),
        variantId: nullableId(r.variantId),
        productName: r.productName,
        variantName: r.variantName,
        categoryName,
        countsPieces: num(r.countsPieces) === 1,
        piecesPerUnit: num(r.piecesPerUnit),
        orders: 0,
        quantity: 0,
        refundedQty: 0,
        pieces: 0,
        gross: new Decimal(0),
        refunds: new Decimal(0),
      };
      rows.set(key, a);
    }
    return a;
  };
  for (const s of sales) {
    const a = acc(s);
    a.orders += num(s.orders);
    a.quantity += num(s.quantity);
    a.refundedQty += num(s.refundedQty);
    a.pieces += num(s.pieces);
    a.gross = a.gross.add(dec(s.gross));
  }
  for (const r of refunds) {
    const a = acc(r);
    a.refunds = a.refunds.add(dec(r.amount));
  }

  const net = (a: Acc) => a.gross.sub(a.refunds);
  const products: ProductRow[] = [...rows.values()]
    .sort((a, b) => b.pieces - a.pieces || net(b).comparedTo(net(a)) || byName(a, b))
    .map((a) => ({
      productId: a.productId,
      variantId: a.variantId,
      productName: a.productName,
      variantName: a.variantName,
      categoryName: a.categoryName,
      countsPieces: a.countsPieces,
      piecesPerUnit: a.piecesPerUnit,
      orders: a.orders,
      quantity: a.quantity,
      refundedQty: a.refundedQty,
      netQuantity: a.quantity - a.refundedQty,
      pieces: a.pieces,
      grossRevenue: money(a.gross),
      refunds: money(a.refunds),
      netRevenue: money(net(a)),
    }));

  // Category rollup (snapshot category names).
  const orderCounts = new Map(catOrders.map((c) => [c.categoryName ?? UNCATEGORIZED, num(c.orders)]));
  const cats = new Map<string, Omit<CategoryRow, "grossRevenue" | "refunds" | "netRevenue"> & { gross: Decimal; refunds: Decimal }>();
  for (const a of rows.values()) {
    const c = cats.get(a.categoryName) ?? {
      categoryName: a.categoryName,
      orders: orderCounts.get(a.categoryName) ?? 0,
      quantity: 0,
      refundedQty: 0,
      netQuantity: 0,
      pieces: 0,
      gross: new Decimal(0),
      refunds: new Decimal(0),
    };
    c.quantity += a.quantity;
    c.refundedQty += a.refundedQty;
    c.netQuantity += a.quantity - a.refundedQty;
    c.pieces += a.pieces;
    c.gross = c.gross.add(a.gross);
    c.refunds = c.refunds.add(a.refunds);
    cats.set(a.categoryName, c);
  }
  const categories: CategoryRow[] = !withCategories ? [] : [...cats.values()]
    .sort(
      (a, b) =>
        b.pieces - a.pieces ||
        b.gross.sub(b.refunds).comparedTo(a.gross.sub(a.refunds)) ||
        a.categoryName.localeCompare(b.categoryName),
    )
    .map(({ gross, refunds: r, ...c }) => ({
      ...c,
      grossRevenue: money(gross),
      refunds: money(r),
      netRevenue: money(gross.sub(r)),
    }));

  // Best sellers: rows actually sold in range (refund-only rows excluded).
  const sold = products.filter((p) => p.quantity > 0);
  const bestByPieces = sold
    .filter((p) => p.countsPieces && p.pieces > 0)
    .sort((a, b) => b.pieces - a.pieces || byName(a, b))
    .slice(0, TOP_N);
  const bestByRevenue = sold
    .filter((p) => dec(p.netRevenue).gt(0))
    .sort((a, b) => dec(b.netRevenue).comparedTo(dec(a.netRevenue)) || byName(a, b))
    .slice(0, TOP_N);

  const grossSales = dec(totals._sum.total);
  const tax = dec(totals._sum.taxAmount);
  const refundTotal = dec(refundAgg._sum.amount);
  return {
    range: { start: range.start.toISOString(), end: range.end.toISOString(), ...rangeDays(range) },
    totals: {
      orders: totals._count._all,
      grossSales: money(grossSales),
      discounts: money(dec(totals._sum.itemDiscountTotal).add(dec(totals._sum.orderDiscountAmount))),
      tax: money(tax),
      refunds: money(refundTotal),
      netSales: money(grossSales.sub(tax).sub(refundTotal)),
      piecesSold: products.reduce((s, p) => s + p.pieces, 0),
    },
    products,
    categories,
    bestByPieces,
    bestByRevenue,
    slowMovers: slow,
  };
}
