import dayjs from "dayjs";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import Decimal from "decimal.js";
import type { Prisma } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { customRange, DHAKA_TZ } from "@/lib/dates";
import { assertPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { inTx, type Db, type Tx } from "@/server/pos/db";
import { isRetryableTxError, isUniqueViolation } from "@/server/pos/orders";
import { OPEN_SHIFT_FIRST } from "@/server/pos/schemas";
import { textField } from "@/server/reports/export/csv";
import {
  createExpenseInput,
  EXPENSE_CATEGORY_INVALID,
  EXPENSE_DATE_FUTURE,
  EXPENSE_LOCKED_CLOSED,
  EXPENSE_NOT_FOUND,
  EXPENSE_SHIFT_CLOSED,
  expenseListFilter,
  updateExpenseInput,
  type CreateExpenseInput,
  type ExpenseListFilter,
  type ExpensePaymentMethod,
  type ExpenseSummaryMode,
  type UpdateExpenseInput,
} from "./schemas";

dayjs.extend(utc);
dayjs.extend(timezone);

/**
 * Expenses: running costs of a branch (rent, salary, electricity, gas, water …);
 * ingredients are recorded as Purchases. An expense paid
 * from the till (`paidFromRegister`, cash only) is booked as a CASH_EXPENSE
 * transaction on the acting user's open shift in the same transaction; once
 * that shift is closed, the expense's amount and register payment are frozen
 * (a correction is a register deposit). Every service asserts its permission
 * and is scoped to the user's branch; every mutation is audited in its
 * transaction.
 */

const MANAGE = "expenses.manage" as const;
const DELETE = "expenses.delete" as const;
/** CSV export cap (rows). */
export const EXPENSE_EXPORT_MAX = 10_000;

export type ExpenseRegisterBooking = {
  sessionId: number;
  status: "OPEN" | "CLOSED";
  cashierName: string;
  /** The booking is on the viewer's own open shift (amount still editable there). */
  mine: boolean;
};

export type ExpenseView = {
  id: number;
  categoryId: number;
  categoryName: string;
  amount: string;
  /** Dhaka calendar date, YYYY-MM-DD. */
  date: string;
  paymentMethod: ExpensePaymentMethod;
  paidFromRegister: boolean;
  note: string | null;
  attachment: string | null;
  createdByName: string;
  createdAt: string;
  deleted: boolean;
  register: ExpenseRegisterBooking | null;
  /** Amount / register payment cannot change (booked to a closed or another cashier's shift). */
  locked: boolean;
};

export type ExpenseCategoryTotal = { categoryId: number; name: string; amount: string; count: number };
export type ExpenseList = {
  rows: ExpenseView[];
  total: number;
  /** Σ amount of every row matching the filter (not just this page). */
  totalAmount: string;
  byCategory: ExpenseCategoryTotal[];
};
export type ExpenseSummaryRow = { period: string; amount: string; count: number };

/** Dhaka calendar date → the instant of Dhaka midnight (stored in Expense.date). */
const dhakaMidnight = (ymd: string) => dayjs.tz(ymd, DHAKA_TZ).startOf("day").toDate();
/** Dhaka calendar date (YYYY-MM-DD) of an instant. */
const toYmd = (d: Date) => dayjs(d).tz(DHAKA_TZ).format("YYYY-MM-DD");
export const toDhakaYmd = toYmd;
const dec = (v: { toString(): string } | null | undefined) => new Decimal(v ? v.toString() : 0);

const viewInclude = {
  category: { select: { name: true } },
  createdBy: { select: { name: true } },
  registerTransactions: {
    where: { type: "CASH_EXPENSE" },
    orderBy: { id: "asc" },
    take: 1,
    select: { sessionId: true, session: { select: { status: true, userId: true, user: { select: { name: true } } } } },
  },
} satisfies Prisma.ExpenseInclude;

type ExpenseWithView = Prisma.ExpenseGetPayload<{ include: typeof viewInclude }>;

function toView(e: ExpenseWithView): ExpenseView {
  const b = e.registerTransactions[0];
  const register: ExpenseRegisterBooking | null = b
    ? {
        sessionId: b.sessionId,
        status: b.session.status,
        cashierName: b.session.user.name,
        mine: b.session.status === "OPEN", // one shared drawer: today's open day is editable by anyone with expenses.manage
      }
    : null;
  return {
    id: e.id,
    categoryId: e.categoryId,
    categoryName: e.category.name,
    amount: e.amount.toFixed(2),
    date: toYmd(e.date),
    paymentMethod: e.paymentMethod,
    paidFromRegister: e.paidFromRegister,
    note: e.note,
    attachment: e.attachment,
    createdByName: e.createdBy.name,
    createdAt: e.createdAt.toISOString(),
    deleted: e.deletedAt !== null,
    register,
    locked: register !== null && !register.mine,
  };
}

async function readView(db: Db, user: AuthUser, id: number): Promise<ExpenseView | null> {
  const e = await db.expense.findFirst({ where: { id, branchId: user.branchId }, include: viewInclude });
  return e ? toView(e) : null;
}

/** Retries our own transaction on deadlock / write conflict (never inside a caller's transaction). */
async function withRetry<T>(db: Db, run: () => Promise<T>, onUnique?: () => Promise<T | null>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      // Same idempotency key committed by a concurrent request: return that expense.
      if (onUnique && isUniqueViolation(e)) {
        const raced = await onUnique();
        if (raced) return raced;
      }
      if (attempt < 3 && "$transaction" in db && isRetryableTxError(e)) continue;
      throw e;
    }
  }
}

/** The expense an idempotency key already created (unique Expense.idempotencyKey); another branch's → not found. */
async function findByKey(db: Db, user: AuthUser, key: unknown): Promise<ExpenseView | null> {
  if (typeof key !== "string" || key.length === 0 || key.length > 64) return null;
  const e = await db.expense.findUnique({ where: { idempotencyKey: key }, include: viewInclude });
  if (!e) return null;
  if (e.branchId !== user.branchId) throw new DomainError(EXPENSE_NOT_FOUND);
  return toView(e);
}

async function lockUser(tx: Tx, userId: number) {
  await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
}

/** Locks a register session row; returns its current status/owner. */
async function lockSession(tx: Tx, sessionId: number) {
  const [s] = await tx.$queryRaw<{ id: number; userId: number; status: string }[]>`
    SELECT id, userId, status FROM \`CashRegisterSession\` WHERE id = ${sessionId} FOR UPDATE`;
  return s ? { id: Number(s.id), userId: Number(s.userId), status: s.status } : null;
}

/** The branch's OPEN shift (the drawer's current day), locked; DomainError "Open your shift first" otherwise. */
async function lockOwnOpenShift(tx: Tx, user: AuthUser): Promise<number> {
  // Exclusive lock straight away (no shared read first, so no lock-upgrade deadlock with a concurrent close).
  const [s] = await tx.$queryRaw<{ id: number }[]>`
    SELECT id FROM \`CashRegisterSession\`
    WHERE branchId = ${user.branchId} AND status = 'OPEN'
    ORDER BY openedAt DESC, id DESC LIMIT 1
    FOR UPDATE`;
  if (!s) throw new DomainError(OPEN_SHIFT_FIRST, "paidFromRegister");
  return Number(s.id);
}

async function assertActiveCategory(tx: Tx, categoryId: number) {
  const c = await tx.expenseCategory.findFirst({ where: { id: categoryId, isActive: true }, select: { id: true } });
  if (!c) throw new DomainError(EXPENSE_CATEGORY_INVALID, "categoryId");
}

const registerNote = (id: number) => `Expense #${id}`;

/**
 * Records an expense (`expenses.manage`). With `paidFromRegister` (cash only)
 * it needs the acting user's open shift and books a CASH_EXPENSE for the
 * amount on it in the same transaction — never silently skipped. Idempotent by
 * `idempotencyKey`: a repeat, or a concurrent duplicate, returns the first
 * expense unchanged.
 */
export async function createExpense(
  db: Db,
  user: AuthUser,
  input: CreateExpenseInput,
  now: Date = new Date(),
): Promise<ExpenseView> {
  assertPermission(user, MANAGE);
  const key = (input as { idempotencyKey?: unknown })?.idempotencyKey;
  const existing = await findByKey(db, user, key);
  if (existing) return existing;

  const data = createExpenseInput.parse(input);
  if (data.date > toYmd(now)) throw new DomainError(EXPENSE_DATE_FUTURE, "date");

  const run = () =>
    inTx(db, async (tx) => {
      // Lock order: register session BEFORE the User row, like payments, refunds and shift
      // close (they hold the session and then need a shared lock on the User row for their
      // audit/FK inserts). Taking User first deadlocked with those by the same user.
      let sessionId: number | null = null;
      if (data.paidFromRegister) {
        try {
          sessionId = await lockOwnOpenShift(tx, user);
        } catch (e) {
          // The shift may have closed since the first attempt of this same request: replay it.
          const replay = await findByKey(tx, user, data.idempotencyKey);
          if (replay) return replay;
          throw e;
        }
      }
      // Serialises this user's creates; a concurrent duplicate key then replays (or hits the unique key).
      await lockUser(tx, user.id);
      const raced = await findByKey(tx, user, data.idempotencyKey);
      if (raced) return raced;
      await assertActiveCategory(tx, data.categoryId);

      const expense = await tx.expense.create({
        data: {
          branchId: user.branchId,
          categoryId: data.categoryId,
          amount: data.amount,
          date: dhakaMidnight(data.date),
          paymentMethod: data.paymentMethod,
          paidFromRegister: data.paidFromRegister,
          note: data.note ?? null,
          attachment: data.attachment ?? null,
          idempotencyKey: data.idempotencyKey,
          createdById: user.id,
          createdAt: now,
        },
        select: { id: true },
      });
      if (sessionId !== null) {
        await tx.cashRegisterTransaction.create({
          data: {
            sessionId,
            type: "CASH_EXPENSE",
            amount: data.amount,
            expenseId: expense.id,
            note: registerNote(expense.id),
            userId: user.id,
            createdAt: now,
          },
          select: { id: true },
        });
      }
      return (await readView(tx, user, expense.id))!;
    });

  return withRetry(db, run, () => findByKey(db, user, data.idempotencyKey));
}

type Booking = { txnId: number; sessionId: number; amount: Decimal; status: string; sessionUserId: number };

/** Locks the expense row (must be live and in the user's branch) and its register booking's session. */
async function lockExpense(tx: Tx, user: AuthUser, id: number) {
  const [row] = await tx.$queryRaw<{ id: number; branchId: number; deletedAt: Date | null }[]>`
    SELECT id, branchId, deletedAt FROM \`Expense\` WHERE id = ${id} FOR UPDATE`;
  if (!row || Number(row.branchId) !== user.branchId || row.deletedAt !== null) throw new DomainError(EXPENSE_NOT_FOUND);
  const before = await tx.expense.findUniqueOrThrow({ where: { id } });
  const txn = await tx.cashRegisterTransaction.findFirst({
    where: { expenseId: id, type: "CASH_EXPENSE" },
    orderBy: { id: "asc" },
  });
  let booking: Booking | null = null;
  if (txn) {
    const s = await lockSession(tx, txn.sessionId);
    booking = {
      txnId: txn.id,
      sessionId: txn.sessionId,
      amount: dec(txn.amount),
      status: s?.status ?? "CLOSED",
      sessionUserId: s?.userId ?? 0,
    };
  }
  return { before, booking };
}

/**
 * Edits an expense (`expenses.manage`): category, amount, date, method, note,
 * receipt (`attachment` undefined keeps it, null removes it) and whether it
 * was paid from the register.
 * - Booked to a CLOSED shift: amount, date and register payment are locked
 *   (EXPENSE_LOCKED_CLOSED); category, method, note and receipt can change.
 * - Booked to another cashier's open shift: amount and register payment are
 *   locked (EXPENSE_LOCKED_OTHER).
 * - Booked to the user's own open shift: a new amount adjusts the CASH_EXPENSE
 *   row in place; unticking "paid from register" removes that row.
 * - Not booked: ticking "paid from register" books it on the user's open shift.
 */
export async function updateExpense(
  db: Db,
  user: AuthUser,
  input: UpdateExpenseInput,
  now: Date = new Date(),
): Promise<ExpenseView> {
  assertPermission(user, MANAGE);
  const data = updateExpenseInput.parse(input);
  if (data.date > toYmd(now)) throw new DomainError(EXPENSE_DATE_FUTURE, "date");

  const run = () =>
    inTx(db, async (tx) => {
      const { before, booking } = await lockExpense(tx, user, data.id);
      const amount = new Decimal(data.amount);
      const amountChanged = !dec(before.amount).equals(amount);
      const dateChanged = data.date !== toYmd(before.date);
      if (data.categoryId !== before.categoryId) await assertActiveCategory(tx, data.categoryId);

      if (booking) {
        const editable = booking.status === "OPEN"; // one shared drawer: any user with expenses.manage may adjust today's booking
        // A counted (closed) shift also freezes the date: the cash left the till on that shift's day.
        if (booking.status !== "OPEN" && (amountChanged || dateChanged || !data.paidFromRegister)) {
          throw new DomainError(EXPENSE_LOCKED_CLOSED, amountChanged ? "amount" : dateChanged ? "date" : "paidFromRegister");
        }
        if (editable && !data.paidFromRegister) {
          await tx.cashRegisterTransaction.delete({ where: { id: booking.txnId } });
        } else if (editable && !booking.amount.equals(amount)) {
          await tx.cashRegisterTransaction.update({ where: { id: booking.txnId }, data: { amount: amount.toFixed(2) } });
        }
      } else if (data.paidFromRegister) {
        const sessionId = await lockOwnOpenShift(tx, user);
        await tx.cashRegisterTransaction.create({
          data: {
            sessionId,
            type: "CASH_EXPENSE",
            amount: amount.toFixed(2),
            expenseId: data.id,
            note: registerNote(data.id),
            userId: user.id,
            createdAt: now,
          },
          select: { id: true },
        });
      }

      await tx.expense.update({
        where: { id: data.id },
        data: {
          categoryId: data.categoryId,
          amount: amount.toFixed(2),
          date: dhakaMidnight(data.date),
          paymentMethod: data.paymentMethod,
          paidFromRegister: data.paidFromRegister,
          note: data.note ?? null,
          ...(data.attachment !== undefined ? { attachment: data.attachment } : {}),
        },
      });
      return (await readView(tx, user, data.id))!;
    });

  return withRetry(db, run);
}

/**
 * Soft-deletes an expense (`expenses.delete`). Booked to an open shift: its
 * CASH_EXPENSE row is removed too — only on the user's own open shift
 * (another cashier's → EXPENSE_LOCKED_OTHER). Booked to a closed shift:
 * refused — the cash left the till in a counted shift, so the fix is a
 * register deposit.
 */
export async function deleteExpense(db: Db, user: AuthUser, id: number, now: Date = new Date()): Promise<void> {
  assertPermission(user, DELETE);
  if (!Number.isInteger(id) || id <= 0) throw new DomainError(EXPENSE_NOT_FOUND);
  const run = () =>
    inTx(db, async (tx) => {
      const { booking } = await lockExpense(tx, user, id);
      if (booking && booking.status !== "OPEN") throw new DomainError(EXPENSE_SHIFT_CLOSED);
      if (booking) await tx.cashRegisterTransaction.delete({ where: { id: booking.txnId } });
      await tx.expense.update({ where: { id }, data: { deletedAt: now } });
    });
  await withRetry(db, run);
}

function whereOf(user: AuthUser, f: ReturnType<typeof expenseListFilter.parse>): Prisma.ExpenseWhereInput {
  const date: Prisma.DateTimeFilter = {};
  if (f.from) date.gte = customRange(f.from, f.from).start;
  if (f.to) date.lt = customRange(f.to, f.to).end;
  return {
    branchId: user.branchId,
    deletedAt: null,
    ...(f.categoryId ? { categoryId: f.categoryId } : {}),
    ...(f.method ? { paymentMethod: f.method } : {}),
    ...(f.from || f.to ? { date } : {}),
    // Case-insensitive through the column collation.
    ...(f.search ? { OR: [{ note: { contains: f.search } }, { category: { name: { contains: f.search } } }] } : {}),
  };
}

/** One page of the branch's live expenses (newest date first) with the totals of everything matching. */
export async function listExpenses(db: Db, user: AuthUser, filter: ExpenseListFilter): Promise<ExpenseList> {
  assertPermission(user, MANAGE);
  const f = expenseListFilter.parse(filter);
  const where = whereOf(user, f);
  const [total, sum, groups, rows] = await Promise.all([
    db.expense.count({ where }),
    db.expense.aggregate({ where, _sum: { amount: true } }),
    db.expense.groupBy({ by: ["categoryId"], where, _sum: { amount: true }, _count: { _all: true } }),
    db.expense.findMany({
      where,
      orderBy: [{ date: "desc" }, { id: "desc" }],
      skip: (f.page - 1) * f.pageSize,
      take: f.pageSize,
      include: viewInclude,
    }),
  ]);
  const names = new Map(
    (
      await db.expenseCategory.findMany({
        where: { id: { in: groups.map((g) => g.categoryId) } },
        select: { id: true, name: true },
      })
    ).map((c) => [c.id, c.name]),
  );
  const byCategory = groups
    .map((g) => ({
      categoryId: g.categoryId,
      name: names.get(g.categoryId) ?? "—",
      amount: dec(g._sum.amount).toFixed(2),
      count: g._count._all,
    }))
    .sort((a, b) => new Decimal(b.amount).comparedTo(a.amount) || a.name.localeCompare(b.name));
  return {
    rows: rows.map((r) => toView(r)),
    total,
    totalAmount: dec(sum._sum.amount).toFixed(2),
    byCategory,
  };
}

/** Totals of the matching expenses per Dhaka day (YYYY-MM-DD) or month (YYYY-MM), newest first. */
export async function expenseSummary(
  db: Db,
  user: AuthUser,
  filter: ExpenseListFilter,
  mode: ExpenseSummaryMode,
): Promise<ExpenseSummaryRow[]> {
  assertPermission(user, MANAGE);
  const f = expenseListFilter.parse(filter);
  // Expense.date is always a Dhaka midnight, so grouping by it groups by Dhaka day.
  const groups = await db.expense.groupBy({
    by: ["date"],
    where: whereOf(user, f),
    _sum: { amount: true },
    _count: { _all: true },
  });
  const out = new Map<string, { amount: Decimal; count: number }>();
  for (const g of groups) {
    const day = toYmd(g.date);
    const period = mode === "monthly" ? day.slice(0, 7) : day;
    const cur = out.get(period) ?? { amount: new Decimal(0), count: 0 };
    out.set(period, { amount: cur.amount.plus(dec(g._sum.amount)), count: cur.count + g._count._all });
  }
  return [...out.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([period, v]) => ({ period, amount: v.amount.toFixed(2), count: v.count }));
}

/** One expense of the user's branch (deleted ones included), or null. */
export async function getExpense(db: Db, user: AuthUser, id: number): Promise<ExpenseView | null> {
  assertPermission(user, MANAGE);
  if (!Number.isInteger(id) || id <= 0) return null;
  return readView(db, user, id);
}

const CSV_HEADERS = ["Date", "Expense #", "Category", "Amount", "Payment method", "Paid from register", "Note", "Receipt", "Recorded by"];

/**
 * Every expense matching the filter (paging ignored, newest first, at most
 * EXPENSE_EXPORT_MAX rows) as UTF-8 CSV with BOM and a total row; text cells
 * go through the formula-safe report writer.
 */
export async function exportExpensesCsv(db: Db, user: AuthUser, filter: ExpenseListFilter): Promise<{ csv: string; truncated: boolean }> {
  assertPermission(user, MANAGE);
  const f = expenseListFilter.parse({ ...filter, page: 1, pageSize: 25 });
  const rows = await db.expense.findMany({
    where: whereOf(user, f),
    orderBy: [{ date: "desc" }, { id: "desc" }],
    take: EXPENSE_EXPORT_MAX + 1,
    include: { category: { select: { name: true } }, createdBy: { select: { name: true } } },
  });
  const truncated = rows.length > EXPENSE_EXPORT_MAX;
  const shown = rows.slice(0, EXPENSE_EXPORT_MAX);
  const total = shown.reduce((s, r) => s.plus(dec(r.amount)), new Decimal(0));
  const lines = [
    CSV_HEADERS.map(textField).join(","),
    ...shown.map((r) =>
      [
        textField(toYmd(r.date)),
        String(r.id),
        textField(r.category.name),
        r.amount.toFixed(2),
        textField(r.paymentMethod),
        textField(r.paidFromRegister ? "Yes" : "No"),
        textField(r.note ?? ""),
        textField(r.attachment ?? ""),
        textField(r.createdBy.name),
      ].join(","),
    ),
    [textField("Total"), "", "", total.toFixed(2), "", "", "", "", ""].join(","),
  ];
  return { csv: "\uFEFF" + lines.join("\r\n") + "\r\n", truncated };
}
