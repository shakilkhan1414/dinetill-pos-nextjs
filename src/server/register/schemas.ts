import Decimal from "decimal.js";
import { z } from "zod";

/**
 * Cash register: client-safe inputs, messages and the binding cash formula.
 * No server imports here (the POS and admin clients import this file).
 */

export const REGISTER_TXN_TYPES = [
  "CASH_SALE",
  "CASH_REFUND",
  "CASH_EXPENSE",
  "CASH_PURCHASE",
  "DEPOSIT",
  "WITHDRAWAL",
] as const;
export type RegisterTxnTypeKey = (typeof REGISTER_TXN_TYPES)[number];

/** Cash into the drawer (+) or out of it (−). Stored amounts are always positive. */
export const TXN_DIRECTION: Record<RegisterTxnTypeKey, 1 | -1> = {
  CASH_SALE: 1,
  CASH_REFUND: -1,
  CASH_EXPENSE: -1,
  CASH_PURCHASE: -1,
  DEPOSIT: 1,
  WITHDRAWAL: -1,
};

export const TXN_LABEL: Record<RegisterTxnTypeKey, string> = {
  CASH_SALE: "Cash sales",
  CASH_REFUND: "Cash refunds",
  CASH_EXPENSE: "Expenses paid",
  CASH_PURCHASE: "Supplier purchases paid",
  DEPOSIT: "Cash in (deposits)",
  WITHDRAWAL: "Cash out (withdrawals)",
};

type Amount = string | number | { toString(): string };
export type TxnLike = { type: string; amount: Amount };

/**
 * Binding formula: expected = opening + Σ CASH_SALE − Σ CASH_REFUND
 * − Σ CASH_EXPENSE − Σ CASH_PURCHASE + Σ DEPOSIT − Σ WITHDRAWAL, to the paisa.
 * An unknown type throws (never silently ignored).
 */
export function computeExpected(opening: Amount, txns: readonly TxnLike[]): string {
  let total = new Decimal(opening.toString());
  for (const t of txns) {
    const dir = TXN_DIRECTION[t.type as RegisterTxnTypeKey];
    if (dir === undefined) throw new Error(`Unknown register transaction type: ${t.type}`);
    total = total.plus(new Decimal(t.amount.toString()).times(dir));
  }
  return total.toFixed(2);
}

/** Σ amount per type (every type present, "0.00" when none). */
export function subtotalsByType(txns: readonly TxnLike[]): Record<RegisterTxnTypeKey, string> {
  const sums = Object.fromEntries(REGISTER_TXN_TYPES.map((t) => [t, new Decimal(0)])) as Record<RegisterTxnTypeKey, Decimal>;
  for (const t of txns) {
    if (!(t.type in sums)) throw new Error(`Unknown register transaction type: ${t.type}`);
    sums[t.type as RegisterTxnTypeKey] = sums[t.type as RegisterTxnTypeKey].plus(t.amount.toString());
  }
  return Object.fromEntries(REGISTER_TXN_TYPES.map((t) => [t, sums[t].toFixed(2)])) as Record<RegisterTxnTypeKey, string>;
}

/** counted − expected (positive = over, negative = short). */
export function computeDifference(counted: Amount, expected: Amount): string {
  return new Decimal(counted.toString()).minus(expected.toString()).toFixed(2);
}

/** Bangladeshi notes and coins for the counting helper, largest first. */
export const DENOMINATIONS = [1000, 500, 200, 100, 50, 20, 10, 5, 2, 1] as const;

/** Σ denomination × count (blank / invalid counts are 0). */
export function sumDenominations(counts: Partial<Record<number, number | string>>): string {
  let total = new Decimal(0);
  for (const d of DENOMINATIONS) {
    const raw = counts[d];
    const n = typeof raw === "number" ? raw : Number(raw ?? 0);
    if (Number.isInteger(n) && n > 0) total = total.plus(new Decimal(d).times(n));
  }
  return total.toFixed(2);
}

/* ------------------------------------------------------------------ inputs */

const MONEY_RE = /^\d{1,10}(\.\d{1,2})?$/;
/** Largest amount a Decimal(12,2) column holds. */
export const MONEY_MAX = "9999999999.99";
const money = (label: string) =>
  z
    .string({ error: `${label} is required` })
    .transform((s) => s.trim())
    .pipe(z.string().min(1, `${label} is required`).regex(MONEY_RE, `${label} must be a number with up to 2 decimals`));

const key = z.uuid("Invalid request key");
const id = z.number().int().positive();

export const closeShiftInput = z.object({
  sessionId: id,
  countedBalance: money("Counted cash"),
  note: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(500, "Note must be at most 500 characters"))
    .transform((s) => (s === "" ? undefined : s))
    .optional(),
  idempotencyKey: key,
});
export type CloseShiftInput = z.input<typeof closeShiftInput>;

/** Fix a wrongly typed closing count on a closed day (owner/manager): new count + the reason. */
export const correctCountInput = z.object({
  sessionId: id,
  countedBalance: money("Counted cash"),
  reason: z
    .string({ error: "Give a reason" })
    .transform((s) => s.trim())
    .pipe(z.string().min(3, "Give a reason (at least 3 characters)").max(300, "Reason must be at most 300 characters")),
});
export type CorrectCountInput = z.input<typeof correctCountInput>;

export const cashMovementInput = z.object({
  type: z.enum(["DEPOSIT", "WITHDRAWAL"]),
  amount: money("Amount").refine((s) => new Decimal(s).gt(0), "Amount must be more than 0"),
  reason: z
    .string({ error: "Give a reason" })
    .transform((s) => s.trim())
    .pipe(z.string().min(3, "Give a reason (at least 3 characters)").max(500, "Reason must be at most 500 characters")),
  idempotencyKey: key,
});
export type CashMovementInput = z.input<typeof cashMovementInput>;

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date");

export const SESSION_STATUSES = ["OPEN", "CLOSED"] as const;
export type SessionStatusKey = (typeof SESSION_STATUSES)[number];

export const listSessionsInput = z.object({
  registerId: id.optional(),
  userId: id.optional(),
  status: z.enum(SESSION_STATUSES).optional(),
  from: ymd.optional(),
  to: ymd.optional(),
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.union([z.literal(25), z.literal(50), z.literal(100), z.literal(5000)]).default(25),
});
export type ListSessionsInput = z.input<typeof listSessionsInput>;

export const registerNameInput = z
  .string({ error: "Name is required" })
  .transform((s) => s.trim().replace(/\s+/g, " "))
  .pipe(z.string().min(2, "Name must be at least 2 characters").max(60, "Name must be at most 60 characters"));

export const createRegisterInput = z.object({ name: registerNameInput });
export const renameRegisterInput = z.object({ id, name: registerNameInput });
export const setRegisterActiveInput = z.object({ id, isActive: z.boolean() });

/* --------------------------------------------------------- URL search params */

type Sp = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const posInt = (v: string | undefined) => (v && /^\d{1,9}$/.test(v) && Number(v) > 0 ? Number(v) : null);
const validYmd = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);

export type RegisterUrlState = {
  registerId: number | null;
  userId: number | null;
  status: SessionStatusKey | null;
  from: string | null;
  to: string | null;
  page: number;
  pageSize: 25 | 50 | 100 | 5000;
};

/** Lenient parse of the sessions list URL: anything invalid falls back to its default. */
export function parseRegisterUrl(sp: Sp): RegisterUrlState {
  const status = one(sp.status);
  const size = Number(one(sp.pageSize));
  const from = validYmd(one(sp.from));
  const to = validYmd(one(sp.to));
  return {
    registerId: posInt(one(sp.registerId)),
    userId: posInt(one(sp.userId)),
    status: status === "OPEN" || status === "CLOSED" ? status : null,
    from,
    to: from && to && to < from ? null : to,
    page: posInt(one(sp.page)) ?? 1,
    pageSize: size === 50 || size === 100 || size === 5000 ? size : 25,
  };
}

/* ---------------------------------------------------------------- messages */

export const SESSION_NOT_FOUND = "Shift not found";
export const SHIFT_ALREADY_CLOSED = "This shift is already closed";
export const CLOSE_KEY_REUSED = "This close request was already used for another shift";
export const REGISTER_NAME_TAKEN = "A register with this name already exists";
export const REGISTER_HAS_OPEN_SHIFT = "Close the open shift on this register first";
export const MOVEMENT_TOO_LARGE = "Amount is too large";
export const registerBusyMessage = (registerName: string, userName: string) =>
  `${registerName} already has an open shift (${userName})`;

export const REGISTER_PAGE_SIZES = [25, 50, 100, 5000] as const;

/** URL search params for a sessions-list state (defaults omitted). */
export function registerUrlParams(s: RegisterUrlState): Record<string, string> {
  const out: Record<string, string> = {};
  if (s.registerId) out.registerId = String(s.registerId);
  if (s.userId) out.userId = String(s.userId);
  if (s.status) out.status = s.status;
  if (s.from) out.from = s.from;
  if (s.to) out.to = s.to;
  if (s.page > 1) out.page = String(s.page);
  if (s.pageSize !== 25) out.pageSize = String(s.pageSize);
  return out;
}
