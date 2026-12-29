import Decimal from "decimal.js";
import { z } from "zod";

/**
 * Purchase inputs and URL state (client-safe: no server imports). A purchase is
 * a plain list of ingredient lines (name, quantity, unit, price) — no suppliers,
 * no stock. Money is 2dp, quantities 3dp, sent as strings.
 */

export const PURCHASE_UNITS = ["kg", "g", "l", "ml", "pcs", "pack", "dozen", "box"] as const;
export const PURCHASE_PAYMENT_METHODS = ["CASH", "CARD", "BKASH", "NAGAD", "ROCKET"] as const;
export type PurchasePaymentMethod = (typeof PURCHASE_PAYMENT_METHODS)[number];
export const PURCHASE_PAGE_SIZES = [25, 50, 100, 5000] as const;

export const PURCHASE_NOT_FOUND = "Purchase not found";
export const PURCHASE_DATE_FUTURE = "Purchase date cannot be in the future";
export const PURCHASE_MAX_LINES = 50;

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
export const ymd = z
  .string()
  .regex(YMD_RE, "Use a YYYY-MM-DD date")
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), "Invalid date");

const decimalString = (re: RegExp, msg: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .pipe(z.string().regex(re, msg));

/** > 0 quantity, up to 9 integer digits and 3 decimals. */
export const purchaseQuantity = decimalString(/^\d{1,9}(\.\d{1,3})?$/, "Enter a quantity with up to 3 decimals")
  .refine((s) => new Decimal(s).gt(0), "Quantity must be more than 0")
  .transform((s) => new Decimal(s).toFixed(3));

/** ≥ 0 price per unit, up to 8 integer digits and 2 decimals. */
export const purchasePrice = decimalString(/^\d{1,8}(\.\d{1,2})?$/, "Enter a price with up to 2 decimals").transform((s) => new Decimal(s).toFixed(2));

export const purchaseLineInput = z.object({
  name: z
    .string()
    .transform((s) => s.trim().replace(/\s+/g, " "))
    .pipe(z.string().min(1, "Enter the item name").max(120, "Item name must be at most 120 characters")),
  quantity: purchaseQuantity,
  unit: z
    .string()
    .transform((s) => s.trim().toLowerCase())
    .pipe(z.string().min(1, "Choose a unit").max(20, "Unit must be at most 20 characters")),
  unitPrice: purchasePrice,
});
export type PurchaseLineInput = z.input<typeof purchaseLineInput>;

/** Line total: quantity × unit price, rounded half up to 2dp. */
export function lineTotalOf(quantity: Decimal.Value, unitPrice: Decimal.Value): Decimal {
  return new Decimal(quantity).mul(unitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

const note = z
  .string()
  .transform((s) => s.trim())
  .pipe(z.string().max(500, "Note must be at most 500 characters"))
  .transform((s) => (s === "" ? null : s))
  .nullable()
  .optional();

export const createPurchaseInput = z.object({
  idempotencyKey: z.uuid("Invalid request key"),
  /** Dhaka calendar date. */
  date: ymd,
  paymentMethod: z.enum(PURCHASE_PAYMENT_METHODS, { error: "Choose how it was paid" }).default("CASH"),
  note,
  items: z.array(purchaseLineInput).min(1, "Add at least one item").max(PURCHASE_MAX_LINES, `At most ${PURCHASE_MAX_LINES} items`),
});
export type CreatePurchaseInput = z.input<typeof createPurchaseInput>;

export const purchaseListFilter = z.object({
  search: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(80))
    .optional(),
  from: ymd.optional(),
  to: ymd.optional(),
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.union([z.literal(25), z.literal(50), z.literal(100), z.literal(5000)]).default(25),
});
export type PurchaseListFilter = z.input<typeof purchaseListFilter>;

/* ------------------------------------------------------ URL search params */

type Sp = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export type PurchasesUrlState = {
  search: string;
  from: string | null;
  to: string | null;
  page: number;
  pageSize: 25 | 50 | 100 | 5000;
};

/** Lenient parse of the Purchases page search params: anything invalid means "no filter". */
export function parsePurchasesUrl(sp: Sp): PurchasesUrlState {
  const date = (v: string | undefined) => (v && ymd.safeParse(v).success ? v : null);
  const page = Number(one(sp.page));
  const size = Number(one(sp.size));
  let from = date(one(sp.from));
  let to = date(one(sp.to));
  if (from && to && from > to) [from, to] = [to, from];
  return {
    search: (one(sp.q) ?? "").trim().slice(0, 80),
    from,
    to,
    page: Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : 1,
    pageSize: PURCHASE_PAGE_SIZES.find((s) => s === size) ?? 25,
  };
}

/** Inverse of `parsePurchasesUrl` (defaults omitted). */
export function purchasesUrlParams(s: PurchasesUrlState): Record<string, string> {
  const out: Record<string, string> = {};
  if (s.search) out.q = s.search;
  if (s.from) out.from = s.from;
  if (s.to) out.to = s.to;
  if (s.page > 1) out.page = String(s.page);
  if (s.pageSize !== 25) out.size = String(s.pageSize);
  return out;
}

export function filterFromUrl(s: PurchasesUrlState): PurchaseListFilter {
  return { search: s.search || undefined, from: s.from ?? undefined, to: s.to ?? undefined, page: s.page, pageSize: s.pageSize };
}
