import Decimal from "decimal.js";
import { z } from "zod";

/**
 * Expense inputs, messages and URL state (client-safe: no server imports).
 * Expenses are running costs (rent, salary, electricity, gas, water …);
 * ingredients bought are recorded as Purchases.
 * Money is 2dp, sent as strings.
 */

export const EXPENSE_PAYMENT_METHODS = ["CASH", "CARD", "BKASH", "NAGAD", "ROCKET"] as const;
export type ExpensePaymentMethod = (typeof EXPENSE_PAYMENT_METHODS)[number];
export const EXPENSE_PAGE_SIZES = [25, 50, 100, 5000] as const;
export const EXPENSE_SUMMARY_MODES = ["daily", "monthly"] as const;
export type ExpenseSummaryMode = (typeof EXPENSE_SUMMARY_MODES)[number];

export const EXPENSE_NOT_FOUND = "Expense not found";
export const EXPENSE_DATE_FUTURE = "Expense date cannot be in the future";
export const EXPENSE_CATEGORY_INVALID = "Choose an active category";
export const EXPENSE_REGISTER_NEEDS_CASH = "Only cash can be paid from the register";
export const EXPENSE_SHIFT_CLOSED = "Shift already closed — record a deposit instead";
export const EXPENSE_LOCKED_CLOSED =
  "This expense was paid from a shift that is already closed — its amount, date and register payment can't change";
export const EXPENSE_LOCKED_OTHER = "This expense is on another cashier's open shift. Ask them to close it first.";
export const EXPENSE_METHOD_LOCKED = "An expense paid from the register must stay cash";
export const EXPENSE_CATEGORY_NOT_FOUND = "Category not found";
export const EXPENSE_CATEGORY_NAME_TAKEN = "A category with this name already exists";

/** Largest storable Decimal(12,2) amount. */
export const EXPENSE_MONEY_MAX = new Decimal("9999999999.99");

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
export const ymd = z
  .string()
  .regex(YMD_RE, "Use a YYYY-MM-DD date")
  .refine(
    (s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s),
    "Invalid date",
  );

/** > 0 money, up to 10 integer digits and 2 decimals (Decimal(12,2)). */
export const expenseAmount = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, "Enter an amount with up to 2 decimals"))
  .refine((s) => new Decimal(s).gt(0), "Amount must be more than 0")
  .transform((s) => new Decimal(s).toFixed(2));

const note = z
  .string()
  .transform((s) => s.trim())
  .pipe(z.string().max(2000, "Note must be at most 2000 characters"))
  .transform((s) => (s === "" ? null : s))
  .nullable()
  .optional();

/** A stored receipt URL (`/media/receipts/<file>`) or null to clear; undefined keeps the current one. */
export const attachmentUrl = z
  .string()
  .regex(/^\/media\/receipts\/[A-Za-z0-9][A-Za-z0-9._-]*$/, "Invalid receipt")
  .max(500)
  .nullable()
  .optional();

const fields = {
  categoryId: z.number({ error: "Choose a category" }).int().positive("Choose a category"),
  amount: expenseAmount,
  /** Dhaka calendar date. */
  date: ymd,
  paymentMethod: z.enum(EXPENSE_PAYMENT_METHODS, { error: "Choose how it was paid" }),
  paidFromRegister: z.boolean().default(false),
  note,
  attachment: attachmentUrl,
};

const cashOnly = (e: { paidFromRegister: boolean; paymentMethod: ExpensePaymentMethod }, ctx: z.RefinementCtx) => {
  if (e.paidFromRegister && e.paymentMethod !== "CASH")
    ctx.addIssue({ code: "custom", path: ["paidFromRegister"], message: EXPENSE_REGISTER_NEEDS_CASH });
};

export const createExpenseInput = z
  .object({ idempotencyKey: z.uuid("Invalid request key"), ...fields })
  .superRefine(cashOnly);
export type CreateExpenseInput = z.input<typeof createExpenseInput>;

export const updateExpenseInput = z.object({ id: z.number().int().positive(), ...fields }).superRefine(cashOnly);
export type UpdateExpenseInput = z.input<typeof updateExpenseInput>;

/** Form fields shared by the add/edit dialog (no key, no id). */
export const expenseFormInput = z.object(fields).superRefine(cashOnly);
export type ExpenseFormInput = z.input<typeof expenseFormInput>;

export const expenseListFilter = z.object({
  search: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(80))
    .optional(),
  categoryId: z.number().int().positive().optional(),
  method: z.enum(EXPENSE_PAYMENT_METHODS).optional(),
  from: ymd.optional(),
  to: ymd.optional(),
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.union([z.literal(25), z.literal(50), z.literal(100), z.literal(5000)]).default(25),
});
export type ExpenseListFilter = z.input<typeof expenseListFilter>;

export const expenseCategoryInput = z.object({
  name: z
    .string()
    .transform((s) => s.trim().replace(/\s+/g, " "))
    .pipe(z.string().min(2, "Name must be at least 2 characters").max(80, "Name must be at most 80 characters")),
  isActive: z.boolean().default(true),
});
export type ExpenseCategoryInput = z.input<typeof expenseCategoryInput>;

/* ------------------------------------------------------ URL search params */

type Sp = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export type ExpensesUrlState = {
  search: string;
  categoryId: number | null;
  method: ExpensePaymentMethod | null;
  from: string | null;
  to: string | null;
  summary: ExpenseSummaryMode;
  page: number;
  pageSize: 25 | 50 | 100 | 5000;
};

/** Lenient parse of the Expenses page search params: anything invalid means "no filter". */
export function parseExpensesUrl(sp: Sp): ExpensesUrlState {
  const category = Number(one(sp.category));
  const date = (v: string | undefined) => (v && ymd.safeParse(v).success ? v : null);
  const page = Number(one(sp.page));
  const size = Number(one(sp.size));
  let from = date(one(sp.from));
  let to = date(one(sp.to));
  if (from && to && from > to) [from, to] = [to, from];
  return {
    search: (one(sp.q) ?? "").trim().slice(0, 80),
    categoryId: Number.isInteger(category) && category > 0 ? category : null,
    method: EXPENSE_PAYMENT_METHODS.find((m) => m === one(sp.method)) ?? null,
    from,
    to,
    summary: one(sp.summary) === "monthly" ? "monthly" : "daily",
    page: Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : 1,
    pageSize: EXPENSE_PAGE_SIZES.find((s) => s === size) ?? 25,
  };
}

/** Inverse of `parseExpensesUrl` (defaults omitted). */
export function expensesUrlParams(s: ExpensesUrlState): Record<string, string> {
  const out: Record<string, string> = {};
  if (s.search) out.q = s.search;
  if (s.categoryId) out.category = String(s.categoryId);
  if (s.method) out.method = s.method;
  if (s.from) out.from = s.from;
  if (s.to) out.to = s.to;
  if (s.summary !== "daily") out.summary = s.summary;
  if (s.page > 1) out.page = String(s.page);
  if (s.pageSize !== 25) out.size = String(s.pageSize);
  return out;
}

/** The list filter for a URL state (paging included). */
export function filterFromUrl(s: ExpensesUrlState): ExpenseListFilter {
  return {
    search: s.search || undefined,
    categoryId: s.categoryId ?? undefined,
    method: s.method ?? undefined,
    from: s.from ?? undefined,
    to: s.to ?? undefined,
    page: s.page,
    pageSize: s.pageSize,
  };
}
