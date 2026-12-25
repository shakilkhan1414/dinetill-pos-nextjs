import { Prisma, type PrismaClient } from "@/generated/prisma/client";

/*
 * SQL fragments shared by the dashboard and the momo sales report, so both
 * read sales with one definition.
 */

/** Paid order predicate for the `o` alias (range applied separately). SQL twin of the dashboard's paidWhere. */
export const PAID_SQL = Prisma.sql`o.status <> 'CANCELLED' AND o.paymentStatus IN ('PAID','PARTIALLY_REFUNDED','REFUNDED')`;

/** Net momo pieces of one order item row (alias `oi`). */
export const PIECES_SQL = Prisma.sql`CASE WHEN oi.isMomo = 1 THEN (oi.quantity - oi.refundedQty) * oi.piecesPerUnit ELSE 0 END`;

/** Dhaka (UTC+6, no DST) calendar day of `o.completedAt` as YYYY-MM-DD. */
export const DHAKA_DAY_SQL = Prisma.sql`DATE_FORMAT(DATE(CONVERT_TZ(o.completedAt,'+00:00','+06:00')),'%Y-%m-%d')`;

export type SnapshotColumn = "productName" | "variantName" | "categoryName";

/**
 * A 16-byte group key for the given OrderItem snapshot name columns (alias
 * `oi`): MD5 over length-prefixed collation weights, NULL distinct from ''.
 *
 * Grouping ~100 000 lines by VARCHAR(191) unicode_ci columns is slow (wide
 * temporary-table keys, collation-aware hashing), so heavy aggregations
 * group by this key, keep MIN(oi.id) as a sample line, and an outer query
 * groups the few resulting rows by the sample's real names.
 *
 * The key is built from WEIGHT_STRING (the column collation's sort weights)
 * of the RTRIMmed value, so it is equal exactly when the names compare equal
 * under the column collation, including case/accent variants and the PAD
 * SPACE collations' ignored trailing spaces (MariaDB 10.4 WEIGHT_STRING keeps
 * trailing-space weights, hence the RTRIM). Inner groups then already match
 * a plain GROUP BY, and COUNT(DISTINCT …) sums stay exact. The one case the
 * key can still split is a value whose trailing spaces are followed by an
 * ignorable character; callers that need distinct counts keep checking how
 * many inner groups an outer row merged and recount just those names.
 */
export function snapshotKeySql(cols: SnapshotColumn[]): Prisma.Sql {
  const w = (c: string) => `WEIGHT_STRING(RTRIM(oi.${c}))`;
  const parts = cols.map((c) => `IF(oi.${c} IS NULL, '-', CONCAT(LENGTH(${w(c)}), ':', ${w(c)}))`);
  return Prisma.raw(`UNHEX(MD5(CONCAT(${parts.join(", '|', ")})))`);
}

/** Dhaka calendar year of `o.completedAt` as YYYY. */
export const DHAKA_YEAR_SQL = Prisma.sql`DATE_FORMAT(CONVERT_TZ(o.completedAt,'+00:00','+06:00'),'%Y')`;

type PaidOrderGroup = { orders: unknown; sales: unknown; pieces: unknown };
type GroupRange = { start: Date | null; end: Date | null } | null;

/**
 * Paid orders of the branch grouped by `key` (an expression over alias `o`):
 * order count and Σ total from Order alone, momo pieces from a join with
 * OrderItem — two index-only scans instead of a correlated subquery per order.
 * Keys come back in ascending order; `range` null = all time, a null bound =
 * open on that side (start inclusive, end exclusive).
 *
 * With a PrismaClient both scans run in one REPEATABLE READ transaction, so
 * order sums and pieces come from one snapshot (a refund committing between
 * them cannot make a day's sales and pieces disagree). The scans then run one
 * after the other on one connection; with a transaction client they run on
 * the caller's connection and snapshot.
 */
export async function paidOrderGroups(
  db: Pick<Prisma.TransactionClient, "$queryRaw"> & Partial<Pick<PrismaClient, "$transaction">>,
  key: Prisma.Sql,
  branchId: number,
  range: GroupRange,
): Promise<Map<string, PaidOrderGroup>> {
  const rangeSql = Prisma.sql`${range?.start ? Prisma.sql`AND o.completedAt >= ${range.start}` : Prisma.empty} ${range?.end ? Prisma.sql`AND o.completedAt < ${range.end}` : Prisma.empty}`;
  const scans = (q: Pick<Prisma.TransactionClient, "$queryRaw">) =>
    [
      () => q.$queryRaw<{ k: string; orders: unknown; sales: unknown }[]>`
      SELECT ${key} AS k, COUNT(*) AS orders, COALESCE(SUM(o.total), 0) AS sales
      FROM \`Order\` o
      WHERE o.branchId = ${branchId} AND o.completedAt IS NOT NULL AND ${PAID_SQL} ${rangeSql}
      GROUP BY k`,
      () => q.$queryRaw<{ k: string; pieces: unknown }[]>`
      SELECT ${key} AS k, COALESCE(SUM(${PIECES_SQL}), 0) AS pieces
      FROM \`Order\` o
      JOIN \`OrderItem\` oi ON oi.orderId = o.id
      WHERE o.branchId = ${branchId} AND o.completedAt IS NOT NULL AND ${PAID_SQL} ${rangeSql}
      GROUP BY k`,
    ] as const;
  const run = async (q: Pick<Prisma.TransactionClient, "$queryRaw">) => {
    const [o, p] = scans(q);
    const orders = await o();
    return [orders, await p()] as const;
  };
  const [orders, pieces] = db.$transaction
    ? await db.$transaction((tx) => run(tx), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
    : await run(db);
  const byKey = new Map(pieces.map((p) => [String(p.k), p.pieces]));
  const out = new Map<string, PaidOrderGroup>();
  for (const o of [...orders].sort((a, b) => (String(a.k) < String(b.k) ? -1 : String(a.k) > String(b.k) ? 1 : 0))) {
    out.set(String(o.k), { orders: o.orders, sales: o.sales, pieces: byKey.get(String(o.k)) ?? 0 });
  }
  return out;
}
