import Decimal from "decimal.js";
import type { PrismaClient } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { displayName } from "@/lib/display";
import { assertPermission } from "@/lib/rbac/check";
import { computeEmployeePerformance } from "@/server/employees/performance";
import { registerReport, visibleColumns, type ReportColumn, type ReportDefinition, type ReportParams, type ReportResult } from "./framework";
import { dec, filterRows, money, sumMoneyOf, type Row } from "./report-rows";

/*
 * Operations reports (9, 12, 13, 14): employee sales, refunds & cancellations. Branch = the user's branch. Financial
 * cells (cash differences, costs, stock value) are computed and returned only
 * with `reports.financial`; without it the column is absent from `columns`
 * and its key from every row.
 */

/* ------------------------------------------------------------ employee-sales */

const EMPLOYEE_COLUMNS: ReportColumn[] = [
  { key: "employee", label: "Employee", kind: "text" },
  { key: "orders", label: "Orders", kind: "number", align: "right" },
  { key: "sales", label: "Sales", kind: "money", align: "right" },
  { key: "pieces", label: "Momo pieces", kind: "number", align: "right" },
  { key: "avgOrderValue", label: "Average order", kind: "money", align: "right" },
  { key: "discounts", label: "Discounts", kind: "money", align: "right" },
  { key: "refundCount", label: "Refunds issued", kind: "number", align: "right" },
  { key: "refundAmount", label: "Refunded amount", kind: "money", align: "right" },
  { key: "cancels", label: "Cancels", kind: "number", align: "right" },
  { key: "cashDifference", label: "Cash difference", kind: "money", align: "right", financial: true },
];

export const employeeSalesReport: ReportDefinition = {
  slug: "employee-sales",
  title: "Employee sales",
  description: "Orders, sales, momo pieces, discounts, refunds and cancels per cashier.",
  group: "Operations",
  permission: "reports.sales",
  async run(db: PrismaClient, user: AuthUser, p: ReportParams): Promise<ReportResult> {
    assertPermission(user, "reports.sales");
    const perf = await computeEmployeePerformance(db, user, p.range);
    const columns = visibleColumns(EMPLOYEE_COLUMNS, user);
    const rows: Row[] = perf.rows.map((r) => {
      const row: Row = {
        employee: displayName(r.name),
        orders: r.orders,
        sales: r.sales,
        pieces: r.pieces,
        avgOrderValue: r.avgOrderValue,
        discounts: r.discounts,
        refundCount: r.refundCount,
        refundAmount: r.refundAmount,
        cancels: r.voids,
      };
      if (perf.financial) row.cashDifference = r.cashDifference ?? "0.00";
      return row;
    });
    // Totals follow the search (matching employees only).
    const f = filterRows(rows, columns, p);
    const sumInt = (k: string) => f.filtered.reduce((s, r) => s + Number(r[k] ?? 0), 0);
    const orders = sumInt("orders");
    const sales = sumMoneyOf(f.filtered, "sales");
    const totals: Row = {
      employee: "Total",
      orders,
      sales,
      pieces: sumInt("pieces"),
      avgOrderValue: money(orders > 0 ? dec(sales).div(orders) : 0),
      discounts: sumMoneyOf(f.filtered, "discounts"),
      refundCount: sumInt("refundCount"),
      refundAmount: sumMoneyOf(f.filtered, "refundAmount"),
      cancels: sumInt("cancels"),
    };
    if (perf.financial) totals.cashDifference = sumMoneyOf(f.filtered, "cashDifference");
    return {
      columns,
      rows: f.rows,
      total: f.total,
      totals,
      notes: [
        "Sales are paid orders by completion time; refunds by the day they were issued, credited to whoever issued them.",
        ...(perf.financial ? ["Cash difference = Σ (counted − expected) of the employee's shifts closed in the range."] : []),
      ],
    };
  },
};

/* ----------------------------------------------------- refunds-cancellations */

const REFUND_COLUMNS: ReportColumn[] = [
  { key: "type", label: "Type", kind: "text" },
  { key: "invoiceNo", label: "Invoice", kind: "text" },
  { key: "date", label: "Date", kind: "datetime" },
  { key: "amount", label: "Amount", kind: "money", align: "right" },
  { key: "method", label: "Method", kind: "text" },
  { key: "reason", label: "Reason", kind: "text" },
  { key: "by", label: "By", kind: "text" },
  { key: "approvedBy", label: "Approved by", kind: "text" },
];

export const REFUND_TYPE = { full: "Full refund", partial: "Partial refund", cancel: "Cancellation" } as const;

export const refundsCancellationsReport: ReportDefinition = {
  slug: "refunds-cancellations",
  title: "Refunds & cancellations",
  description: "Every refund issued and order cancelled in the period, with reasons and who did it.",
  group: "Operations",
  permission: "reports.sales",
  filters: [
    {
      key: "kind",
      label: "Type",
      options: [
        { value: "", label: "All" },
        { value: "refund", label: "Refunds" },
        { value: "cancel", label: "Cancellations" },
      ],
    },
  ],
  async run(db: PrismaClient, user: AuthUser, p: ReportParams): Promise<ReportResult> {
    assertPermission(user, "reports.sales");
    const kind = p.extra?.kind;
    const branchId = user.branchId;
    const inRange = { gte: p.range.start, lt: p.range.end };
    const [refunds, cancels] = await Promise.all([
      kind === "cancel"
        ? Promise.resolve([])
        : db.refund.findMany({
            where: { branchId, createdAt: inRange },
            select: {
              id: true,
              orderId: true,
              amount: true,
              method: true,
              reason: true,
              createdAt: true,
              order: { select: { invoiceNo: true, total: true } },
              createdBy: { select: { name: true } },
              approvedBy: { select: { name: true } },
            },
          }),
      kind === "refund"
        ? Promise.resolve([])
        : db.order.findMany({
            where: { branchId, status: "CANCELLED", cancelledAt: inRange },
            select: {
              id: true,
              invoiceNo: true,
              total: true,
              cancelledAt: true,
              cancelReason: true,
              cancelledBy: { select: { name: true } },
              payments: { select: { method: true } },
            },
          }),
    ]);

    // Full vs partial: a refund is "Full" when the order's refunds up to and
    // including it (by createdAt, then id; earlier refunds outside the range
    // count too) reach the order total.
    const cumulative = new Map<number, Decimal>();
    if (refunds.length) {
      const all = await db.refund.findMany({
        where: { orderId: { in: [...new Set(refunds.map((r) => r.orderId))] } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, orderId: true, amount: true },
      });
      const running = new Map<number, Decimal>();
      for (const x of all) {
        const sum = (running.get(x.orderId) ?? new Decimal(0)).add(dec(x.amount));
        running.set(x.orderId, sum);
        cumulative.set(x.id, sum);
      }
    }

    type RefundRow = Row & { _t: number; _id: number; _kind: "refund" | "cancel" };
    const rows: RefundRow[] = [];
    for (const r of refunds) {
      const amount = dec(r.amount);
      const upTo = cumulative.get(r.id) ?? amount;
      rows.push({
        _t: r.createdAt.getTime(),
        _id: r.id,
        _kind: "refund",
        type: upTo.gte(dec(r.order.total)) ? REFUND_TYPE.full : REFUND_TYPE.partial,
        invoiceNo: r.order.invoiceNo,
        date: r.createdAt.toISOString(),
        amount: money(amount),
        method: r.method,
        reason: r.reason,
        by: displayName(r.createdBy.name),
        approvedBy: displayName(r.approvedBy?.name ?? null),
      });
    }
    for (const o of cancels) {
      const methods = [...new Set(o.payments.map((x) => x.method))];
      rows.push({
        _t: o.cancelledAt!.getTime(),
        _id: -o.id,
        _kind: "cancel",
        type: REFUND_TYPE.cancel,
        invoiceNo: o.invoiceNo,
        date: o.cancelledAt!.toISOString(),
        amount: money(dec(o.total)),
        method: methods.length ? methods.join(", ") : null,
        reason: o.cancelReason,
        by: displayName(o.cancelledBy?.name ?? null),
        approvedBy: null,
      });
    }
    rows.sort((a, b) => b._t - a._t || b._id - a._id);
    const columns = REFUND_COLUMNS;
    // Totals and the notes follow the search (matching rows only).
    const f = filterRows(rows, columns, p);
    const matchedRefunds = f.filtered.filter((r) => r._kind === "refund");
    const matchedCancels = f.filtered.filter((r) => r._kind === "cancel");
    const refundTotal = sumMoneyOf(matchedRefunds, "amount");
    return {
      columns,
      rows: f.rows,
      total: f.total,
      totals: { type: "Refunds total", amount: refundTotal },
      notes: [
        `Refunds: ${matchedRefunds.length}, totalling ${refundTotal} (dated by when they were issued; matches the dashboard refunds).`,
        `Cancellations: ${matchedCancels.length} orders worth ${sumMoneyOf(matchedCancels, "amount")} (cancelled orders never count as sales).`,
        "Full refund = the order's refunds up to and including this one reach the order total; otherwise partial.",
      ],
    };
  },
};

for (const def of [employeeSalesReport, refundsCancellationsReport]) registerReport(def);
