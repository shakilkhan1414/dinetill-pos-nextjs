import dayjs from "dayjs";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import Decimal from "decimal.js";
import { DHAKA_TZ } from "@/lib/dates";
import type { AuthUser } from "@/lib/auth/login";
import { DomainError } from "@/server/errors";
import { money, type Db } from "@/server/pos/db";
import { computeExpected, SESSION_NOT_FOUND, subtotalsByType, TXN_DIRECTION, type RegisterTxnTypeKey } from "./schemas";
import { assertCanActOn } from "./sessions";

dayjs.extend(utc);
dayjs.extend(timezone);

/**
 * Cash closing report of one shift: header, opening, every transaction (with
 * links to its order / refund / expense / purchase), subtotals per type,
 * expected (stored at close, live while open), counted and difference.
 * The shift's owner or a user with `register.manage`; branch-scoped.
 */

export type ReportTxn = {
  id: number;
  type: RegisterTxnTypeKey;
  amount: string;
  /** +amount for cash in, −amount for cash out. */
  signedAmount: string;
  /** Expected cash after this transaction. */
  runningBalance: string;
  createdAt: Date;
  note: string | null;
  userName: string;
  orderId: number | null;
  invoiceNo: string | null;
  /** Dhaka calendar day the order was placed (order history filters on it). */
  orderYmd: string | null;
  refundId: number | null;
  expenseId: number | null;
  expenseCategory: string | null;
  purchaseId: number | null;
  supplierName: string | null;
};

export type SessionReport = {
  id: number;
  branchName: string;
  registerName: string;
  cashierName: string;
  status: "OPEN" | "CLOSED";
  openedAt: Date;
  closedAt: Date | null;
  closedByName: string | null;
  note: string | null;
  openingBalance: string;
  transactions: ReportTxn[];
  subtotals: Record<RegisterTxnTypeKey, string>;
  totalIn: string;
  totalOut: string;
  expectedBalance: string;
  countedBalance: string | null;
  difference: string | null;
  /** Closed shifts only: true when the stored expected no longer matches its transactions (should never happen). */
  expectedMismatch: boolean;
};

export async function getSessionReport(db: Db, user: AuthUser, sessionId: number): Promise<SessionReport> {
  const s = await db.cashRegisterSession.findFirst({
    where: { id: sessionId, branchId: user.branchId },
    include: {
      branch: { select: { name: true } },
      register: { select: { name: true } },
      user: { select: { name: true } },
      closedBy: { select: { name: true } },
    },
  });
  if (!s) throw new DomainError(SESSION_NOT_FOUND);
  assertCanActOn(user, s.userId);

  const txns = await db.cashRegisterTransaction.findMany({
    where: { sessionId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: {
      user: { select: { name: true } },
      order: { select: { invoiceNo: true, createdAt: true } },
      expense: { select: { category: { select: { name: true } } } },
    },
  });

  let running = new Decimal(s.openingBalance.toString());
  let totalIn = new Decimal(0);
  let totalOut = new Decimal(0);
  const rows: ReportTxn[] = txns.map((t) => {
    const amount = new Decimal(t.amount.toString());
    const dir = TXN_DIRECTION[t.type];
    running = running.plus(amount.times(dir));
    if (dir > 0) totalIn = totalIn.plus(amount);
    else totalOut = totalOut.plus(amount);
    return {
      id: t.id,
      type: t.type,
      amount: amount.toFixed(2),
      signedAmount: amount.times(dir).toFixed(2),
      runningBalance: running.toFixed(2),
      createdAt: t.createdAt,
      note: t.note,
      userName: t.user.name,
      orderId: t.orderId,
      invoiceNo: t.order?.invoiceNo ?? null,
      orderYmd: t.order ? dayjs(t.order.createdAt).tz(DHAKA_TZ).format("YYYY-MM-DD") : null,
      refundId: t.refundId,
      expenseId: t.expenseId,
      expenseCategory: t.expense?.category.name ?? null,
      purchaseId: t.purchaseId,
      supplierName: null,
    };
  });

  const live = computeExpected(s.openingBalance, txns);
  const stored = s.expectedBalance ? money(s.expectedBalance) : null;
  return {
    id: s.id,
    branchName: s.branch.name,
    registerName: s.register.name,
    cashierName: s.user.name,
    status: s.status,
    openedAt: s.openedAt,
    closedAt: s.closedAt,
    closedByName: s.closedBy?.name ?? null,
    note: s.note,
    openingBalance: money(s.openingBalance),
    transactions: rows,
    subtotals: subtotalsByType(txns),
    totalIn: totalIn.toFixed(2),
    totalOut: totalOut.toFixed(2),
    expectedBalance: stored ?? live,
    countedBalance: s.countedBalance ? money(s.countedBalance) : null,
    difference: s.difference ? money(s.difference) : null,
    expectedMismatch: stored !== null && stored !== live,
  };
}
