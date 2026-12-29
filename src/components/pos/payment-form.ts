import Decimal from "decimal.js";
import { PricingError, settlePayments, type OrderDiscount, type PaymentMethod } from "@/server/pos/pricing";
import type { PayOrderInput } from "@/server/pos/schemas";

/**
 * Pure helpers behind the payment dialog (no React / DOM): quick-cash notes,
 * the live Due / Paid / Change preview (same engine as the server) and the
 * pay-request payload.
 */

export type TenderRow = { id: number; method: PaymentMethod; amount: string; reference: string };

export const METHODS: { id: PaymentMethod; label: string }[] = [
  { id: "CASH", label: "Cash" },
  { id: "CARD", label: "Card" },
  { id: "BKASH", label: "bKash" },
  { id: "NAGAD", label: "Nagad" },
  { id: "ROCKET", label: "Rocket" },
];

export const methodLabel = (m: string) => METHODS.find((x) => x.id === m)?.label ?? m;

const AMOUNT_RE = /^\d+(\.\d{1,2})?$/;

function amountOf(s: string): Decimal | null {
  const v = s.trim();
  if (v === "") return new Decimal(0);
  return AMOUNT_RE.test(v) ? new Decimal(v) : null;
}

const ceilTo = (d: Decimal, step: number) => d.div(step).ceil().mul(step);

/**
 * Cash buttons for `due`: exact, then the next multiple of ৳50, ৳100, ৳500 and
 * ৳1000 (each ≥ due), ascending and deduped. Empty when nothing is due.
 */
export function quickCashOptions(due: string): string[] {
  const d = amountOf(due);
  if (!d || d.lte(0)) return [];
  const all = [d, ceilTo(d, 50), ceilTo(d, 100), ceilTo(d, 500), ceilTo(d, 1000)].map((x) => x.toFixed(2));
  return [...new Set(all)].sort((a, b) => new Decimal(a).cmp(b));
}

export type KeypadKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "." | "back";

/** The amount after one key of the number pad: at most two decimals, no leading zeros. */
export function keypadPress(amount: string, key: KeypadKey): string {
  if (key === "back") return amount.slice(0, -1);
  if (key === ".") return amount.includes(".") ? amount : `${amount || "0"}.`;
  if (/\.\d{2}$/.test(amount) || amount.replace(".", "").length >= 10) return amount;
  return amount === "0" ? key : amount + key;
}

export type PaymentPreview = {
  /** True when the tenders settle the total exactly (with change only from cash). */
  ok: boolean;
  /** Σ tendered. */
  paid: string;
  /** Still to collect (0 when covered). */
  due: string;
  change: string;
  /** Engine error to show inline; underpayment is not an error, it shows as `due`. */
  error: string | null;
};

/** Live Due / Paid / Change for the dialog, via `settlePayments`. */
export function paymentPreview(total: string, rows: TenderRow[]): PaymentPreview {
  let paid = new Decimal(0);
  for (const r of rows) {
    const a = amountOf(r.amount);
    if (a) paid = paid.plus(a);
  }
  const t = amountOf(total) ?? new Decimal(0);
  const due = Decimal.max(t.minus(paid), 0).toFixed(2);
  const base = { paid: paid.toFixed(2), due, change: "0.00" };
  try {
    const s = settlePayments(total, toTenders(rows));
    return { ok: true, ...base, paid: s.paidAmount, change: s.changeAmount, error: null };
  } catch (e) {
    if (!(e instanceof PricingError)) throw e;
    const underpaid = e.message === "Amount paid is less than the total";
    return { ok: false, ...base, error: underpaid ? null : e.message };
  }
}

function toTenders(rows: TenderRow[]) {
  return rows
    .filter((r) => {
      const a = amountOf(r.amount);
      return a === null || !a.isZero();
    })
    .map((r) => {
      const reference = r.reference.trim();
      return reference ? { method: r.method, amount: r.amount.trim(), reference } : { method: r.method, amount: r.amount.trim() };
    });
}

const norm = (d: OrderDiscount) => {
  if (d.type === "NONE") return "NONE";
  const v = amountOf(d.value);
  return `${d.type}:${v ? v.toFixed(2) : d.value}`;
};

/** Whether the cashier really changed the order discount (formatting differences don't count). */
export function discountChanged(stored: OrderDiscount, next: OrderDiscount): boolean {
  return norm(stored) !== norm(next);
}

/**
 * The pay request. Zero rows are dropped; the order discount is only sent when
 * it was changed in the dialog.
 */
export function buildPayInput(args: {
  orderId: number;
  key: string;
  rows: TenderRow[];
  stored: OrderDiscount;
  discount: OrderDiscount;
}): PayOrderInput {
  const input: PayOrderInput = { orderId: args.orderId, paymentIdempotencyKey: args.key, tenders: toTenders(args.rows) };
  if (discountChanged(args.stored, args.discount)) {
    input.orderDiscount = args.discount.type === "NONE" ? { type: "NONE", value: "0" } : args.discount;
  }
  return input;
}
