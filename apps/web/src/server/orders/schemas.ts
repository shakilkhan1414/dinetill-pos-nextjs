import { z } from "zod";

/**
 * Inputs of the order query services (client-safe: no server imports).
 * Enum value lists mirror the Prisma enums.
 */

export const PAYMENT_METHODS = ["CASH", "CARD", "BKASH", "NAGAD", "ROCKET"] as const;
export type PaymentMethodKey = (typeof PAYMENT_METHODS)[number];

export const ORDER_STATUSES = [
  "PENDING",
  "PREPARING",
  "READY",
  "SERVED",
  "COMPLETED",
  "CANCELLED",
  "REFUNDED",
  "PARTIALLY_REFUNDED",
] as const;
export type OrderStatusKey = (typeof ORDER_STATUSES)[number];

/** Not yet paid and not cancelled (PENDING … SERVED + UNPAID). */
export const OPEN_ORDER_STATUSES = ["PENDING", "PREPARING", "READY", "SERVED"] as const;

export const PAYMENT_STATUSES = ["UNPAID", "PAID", "PARTIALLY_REFUNDED", "REFUNDED"] as const;
export type PaymentStatusKey = (typeof PAYMENT_STATUSES)[number];

export const PAGE_SIZES = [25, 50, 100, 5000] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

export const SEARCH_MAX = 60;

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const ymd = z
  .string()
  .regex(YMD_RE, "Use a YYYY-MM-DD date")
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), "Invalid date");

export const orderIdSchema = z.number().int().positive();

/**
 * Order list filter. Dates are inclusive Dhaka calendar days applied to
 * `Order.createdAt` (one column for every state, so an order never jumps between
 * days when it gets paid). `own` is forced on for users without `orders.view_all`.
 * `paidOnly` = paymentStatus PAID / PARTIALLY_REFUNDED / REFUNDED (POS "My sales").
 */
export const orderListFilter = z.object({
  search: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(SEARCH_MAX, `Search must be at most ${SEARCH_MAX} characters`))
    .transform((s) => (s === "" ? undefined : s))
    .optional(),
  cashierId: orderIdSchema.optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  status: z.enum([...ORDER_STATUSES, "OPEN"]).optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  paidOnly: z.boolean().optional(),
  from: ymd.optional(),
  to: ymd.optional(),
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.union([z.literal(25), z.literal(50), z.literal(100), z.literal(5000)]).default(25),
  own: z.boolean().optional(),
});
export type OrderListFilter = z.input<typeof orderListFilter>;
export type ParsedOrderListFilter = z.output<typeof orderListFilter>;

/* ------------------------------------------------------ URL search params */

type Sp = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The non-date part of the Orders page URL state (`q`, `cashier`, `method`, `status`, `page`, `size`). */
export type OrdersUrlState = {
  search: string;
  cashierId: number | null;
  method: PaymentMethodKey | null;
  status: OrderStatusKey | "OPEN" | null;
  /** `payment=UNPAID` (dashboard "unpaid open orders" link): open unpaid orders of any date. */
  payment: "UNPAID" | null;
  page: number;
  pageSize: PageSize;
};

/** Lenient parse of the Orders page search params: anything invalid falls back to "no filter". */
export function parseOrdersUrl(sp: Sp): OrdersUrlState {
  const search = (one(sp.q) ?? "").trim().slice(0, SEARCH_MAX);
  const cashier = Number(one(sp.cashier));
  const method = PAYMENT_METHODS.find((m) => m === one(sp.method)) ?? null;
  const statusRaw = one(sp.status);
  const status = statusRaw === "OPEN" ? "OPEN" : (ORDER_STATUSES.find((s) => s === statusRaw) ?? null);
  const payment = one(sp.payment) === "UNPAID" ? "UNPAID" : null;
  const page = Number(one(sp.page));
  const size = Number(one(sp.size));
  return {
    search,
    cashierId: Number.isInteger(cashier) && cashier > 0 ? cashier : null,
    method,
    status,
    payment,
    page: Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : 1,
    pageSize: PAGE_SIZES.find((s) => s === size) ?? 25,
  };
}

/** Inverse of `parseOrdersUrl` (defaults omitted). */
export function ordersUrlParams(s: OrdersUrlState): Record<string, string> {
  const out: Record<string, string> = {};
  if (s.search.trim()) out.q = s.search.trim();
  if (s.cashierId) out.cashier = String(s.cashierId);
  if (s.method) out.method = s.method;
  if (s.status) out.status = s.status;
  if (s.payment) out.payment = s.payment;
  if (s.page > 1) out.page = String(s.page);
  if (s.pageSize !== 25) out.size = String(s.pageSize);
  return out;
}
