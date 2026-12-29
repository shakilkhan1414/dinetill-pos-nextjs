import type { PaymentMethod, PrintJobKind, PrintJobStatus, Prisma } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { customRange } from "@/lib/dates";
import { ForbiddenError, hasPermission } from "@/lib/rbac/check";
import { money, type Db } from "@/server/pos/db";
import { readOrderView, type OrderLineView, type OrderView } from "@/server/pos/orders";
import { computeRefundAmounts, refundableByMethod, type RefundOrderLine } from "./refund-math";
import {
  OPEN_ORDER_STATUSES,
  orderListFilter,
  type OrderListFilter,
  type OrderStatusKey,
  type ParsedOrderListFilter,
} from "./schemas";

/*
 * Order search + detail for the back office (Orders page) and the POS
 * "My sales" drawer. Read-only; every query is scoped to the user's branch.
 *
 * Scope: `orders.view_all` sees every order of the branch; `orders.view_own`
 * only orders they placed (cashierId) or took a payment for
 * (Payment.receivedById). Users without view_all are always forced to "own",
 * whatever the caller passes. Out-of-scope orders are "not found" (null).
 *
 * Dates: `from`/`to` are inclusive Dhaka days applied to `Order.createdAt`
 * (a single column for open and paid orders alike).
 */

/* ------------------------------------------------------------------ types */

export type OrderListRow = {
  id: number;
  invoiceNo: string;
  createdAt: Date;
  completedAt: Date | null;
  cashierName: string;
  orderType: "DINE_IN" | "TAKEAWAY";
  tableNo: string | null;
  customerName: string | null;
  status: OrderStatusKey;
  paymentStatus: "UNPAID" | "PAID" | "PARTIALLY_REFUNDED" | "REFUNDED";
  total: string;
  refundedAmount: string;
  methods: PaymentMethod[];
  /** Σ quantity over the lines. */
  itemCount: number;
};

export type OrderDetailLine = OrderLineView & { refundedQty: number };

export type OrderDetailPayment = {
  id: number;
  method: PaymentMethod;
  amount: string;
  reference: string | null;
  receivedByName: string | null;
  receivedAt: Date;
};

export type OrderDetailRefund = {
  id: number;
  method: PaymentMethod;
  amount: string;
  reason: string;
  createdByName: string;
  createdAt: Date;
  items: { orderItemId: number; productName: string; variantName: string; quantity: number; amount: string }[];
};

export type OrderPrintJobRow = { id: number; kind: PrintJobKind; status: PrintJobStatus; createdAt: Date };

export type RefundableLine = { orderItemId: number; name: string; variant: string; remainingQty: number; unitRefund: string };
export type RefundableByMethod = { method: PaymentMethod; remaining: string };

export type OrderDetail = Omit<OrderView, "items" | "payments"> & {
  items: OrderDetailLine[];
  refundedAmount: string;
  payments: OrderDetailPayment[];
  refunds: OrderDetailRefund[];
  printJobs: OrderPrintJobRow[];
  /**
   * Lines with units left to refund (unitRefund = what one unit gives back now)
   * and per payment method what can still be refunded; both empty unless the
   * order is PAID / PARTIALLY_REFUNDED (ruling P5-R2).
   */
  refundable: RefundableLine[];
  refundableByMethod: RefundableByMethod[];
};

/* ---------------------------------------------------------------- scoping */

/** Throws without any orders.view permission; returns whether the user is limited to own orders. */
function ownOnly(user: AuthUser, requestedOwn: boolean | undefined): boolean {
  if (hasPermission(user, "orders.view_all")) return requestedOwn === true;
  if (hasPermission(user, "orders.view_own")) return true;
  throw new ForbiddenError();
}

function scopeWhere(user: AuthUser, own: boolean): Prisma.OrderWhereInput {
  if (!own) return { branchId: user.branchId };
  return {
    branchId: user.branchId,
    OR: [{ cashierId: user.id }, { payments: { some: { receivedById: user.id } } }],
  };
}

const PAID_STATUSES = ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"] as const;

function filterWhere(f: ParsedOrderListFilter): Prisma.OrderWhereInput[] {
  const and: Prisma.OrderWhereInput[] = [];
  if (f.search) {
    // LIKE wildcards in the search are plain characters.
    const s = f.search.replace(/[\\%_]/g, "\\$&");
    and.push({
      OR: [{ invoiceNo: { contains: s } }, { customerName: { contains: s } }, { tableNo: { contains: s } }],
    });
  }
  if (f.cashierId) and.push({ cashierId: f.cashierId });
  if (f.method) and.push({ payments: { some: { method: f.method } } });
  if (f.status === "OPEN") and.push({ status: { in: [...OPEN_ORDER_STATUSES] }, paymentStatus: "UNPAID" });
  else if (f.status) and.push({ status: f.status });
  if (f.paymentStatus) and.push({ paymentStatus: f.paymentStatus });
  if (f.paidOnly) and.push({ paymentStatus: { in: [...PAID_STATUSES] } });
  if (f.from || f.to) {
    const createdAt: Prisma.DateTimeFilter = {};
    if (f.from) createdAt.gte = customRange(f.from, f.from).start;
    if (f.to) createdAt.lt = customRange(f.to, f.to).end;
    and.push({ createdAt });
  }
  return and;
}

/* --------------------------------------------------------------- services */

/** Sums over every order matching the filter (all pages), cancelled orders left out. */
export type OrderListTotals = { orders: number; items: number; total: string; refunded: string; cancelled: number };

/** One page of orders (newest first), the total matching count and the sums of everything matching. */
export async function listOrders(
  db: Db,
  user: AuthUser,
  filter: OrderListFilter,
): Promise<{ rows: OrderListRow[]; total: number; totals: OrderListTotals }> {
  const own = ownOnly(user, filter?.own);
  const f = orderListFilter.parse(filter);
  const where: Prisma.OrderWhereInput = { AND: [scopeWhere(user, own), ...filterWhere(f)] };
  const counted: Prisma.OrderWhereInput = { AND: [where, { status: { not: "CANCELLED" } }] };
  const [total, rows, sums, itemSums, cancelled] = await Promise.all([
    db.order.count({ where }),
    db.order.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (f.page - 1) * f.pageSize,
      take: f.pageSize,
      include: {
        cashier: { select: { name: true } },
        items: { select: { quantity: true } },
        payments: { select: { method: true }, orderBy: { id: "asc" } },
      },
    }),
    db.order.aggregate({ where: counted, _count: { _all: true }, _sum: { total: true, refundedAmount: true } }),
    db.orderItem.aggregate({ where: { order: counted }, _sum: { quantity: true } }),
    db.order.count({ where: { AND: [where, { status: "CANCELLED" }] } }),
  ]);
  return {
    total,
    totals: {
      orders: sums._count._all,
      items: itemSums._sum.quantity ?? 0,
      total: money(sums._sum.total ?? 0),
      refunded: money(sums._sum.refundedAmount ?? 0),
      cancelled,
    },
    rows: rows.map((o) => ({
      id: o.id,
      invoiceNo: o.invoiceNo,
      createdAt: o.createdAt,
      completedAt: o.completedAt,
      cashierName: o.cashier.name,
      orderType: o.orderType,
      tableNo: o.tableNo,
      customerName: o.customerName,
      status: o.status,
      paymentStatus: o.paymentStatus,
      total: money(o.total),
      refundedAmount: money(o.refundedAmount),
      methods: [...new Set(o.payments.map((p) => p.method))],
      itemCount: o.items.reduce((n, i) => n + i.quantity, 0),
    })),
  };
}

/** Full detail of one order in the user's scope, or null (missing, other branch, not own). */
export async function getOrderDetail(db: Db, user: AuthUser, id: number): Promise<OrderDetail | null> {
  const own = ownOnly(user, undefined);
  if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) return null;
  const head = await db.order.findFirst({
    where: { AND: [{ id }, scopeWhere(user, own)] },
    select: { id: true, refundedAmount: true },
  });
  if (!head) return null;

  const [view, refundedQty, refunds, printJobs] = await Promise.all([
    readOrderView(db, id),
    db.orderItem.findMany({ where: { orderId: id }, select: { id: true, refundedQty: true } }),
    db.refund.findMany({
      where: { orderId: id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: {
        createdBy: { select: { name: true } },
        items: { orderBy: { id: "asc" }, include: { orderItem: { select: { productName: true, variantName: true } } } },
      },
    }),
    db.printJob.findMany({
      where: { orderId: id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, kind: true, status: true, createdAt: true },
    }),
  ]);
  const refundedById = new Map(refundedQty.map((i) => [i.id, i.refundedQty]));
  const items = view.items.map((i) => ({ ...i, refundedQty: refundedById.get(i.id) ?? 0 }));
  const payments = view.payments.map((p) => ({
    id: p.id,
    method: p.method as PaymentMethod,
    amount: p.amount,
    reference: p.reference,
    receivedByName: p.receivedByName,
    receivedAt: p.receivedAt,
  }));
  const canRefund = view.status !== "CANCELLED" && (view.paymentStatus === "PAID" || view.paymentStatus === "PARTIALLY_REFUNDED");
  const priorRefunds = refunds.map((r) => ({ method: r.method, amount: money(r.amount) }));

  return {
    ...view,
    items,
    refundedAmount: money(head.refundedAmount),
    payments,
    refunds: refunds.map((r) => ({
      id: r.id,
      method: r.method,
      amount: money(r.amount),
      reason: r.reason,
      createdByName: r.createdBy.name,
      createdAt: r.createdAt,
      items: r.items.map((ri) => ({
        orderItemId: ri.orderItemId,
        productName: ri.orderItem.productName,
        variantName: ri.orderItem.variantName,
        quantity: ri.quantity,
        amount: money(ri.amount),
      })),
    })),
    printJobs,
    refundable: canRefund ? refundableLines({ total: view.total, items }, priorRefunds) : [],
    refundableByMethod: canRefund ? refundableByMethod(payments, priorRefunds) : [],
  };
}

/** Lines with units left and what refunding one unit gives back now (computeRefundAmounts). */
function refundableLines(
  order: { total: string; items: (RefundOrderLine & { productName: string; variantName: string })[] },
  prior: { amount: string }[],
): RefundableLine[] {
  const out: RefundableLine[] = [];
  for (const i of order.items) {
    const remainingQty = i.quantity - i.refundedQty;
    if (remainingQty <= 0) continue;
    const unit = computeRefundAmounts(order, [{ orderItemId: i.id, quantity: 1 }], prior);
    out.push({ orderItemId: i.id, name: i.productName, variant: i.variantName, remainingQty, unitRefund: unit.total });
  }
  return out;
}

/* ------------------------------------------------------------------ labels */

export const ORDER_STATUS_LABELS: Record<string, string> = {
  PENDING: "Pending",
  PREPARING: "Preparing",
  READY: "Ready",
  SERVED: "Served",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  REFUNDED: "Refunded",
  PARTIALLY_REFUNDED: "Partly refunded",
};
