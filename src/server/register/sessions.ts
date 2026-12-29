import Decimal from "decimal.js";
import type { Prisma } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { customRange } from "@/lib/dates";
import { assertAnyPermission, assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { inTx, money, type Db, type Tx } from "@/server/pos/db";
import { isRetryableTxError, isUniqueViolation } from "@/server/pos/orders";
import { OPEN_ORDER_STATUSES } from "@/server/pos/schemas";
import { getOpenShift } from "@/server/pos/shifts";
import {
  CLOSE_KEY_REUSED,
  closeShiftInput,
  computeDifference,
  correctCountInput,
  MONEY_MAX,
  type CorrectCountInput,
  computeExpected,
  createRegisterInput,
  listSessionsInput,
  REGISTER_HAS_OPEN_SHIFT,
  REGISTER_NAME_TAKEN,
  renameRegisterInput,
  SESSION_NOT_FOUND,
  setRegisterActiveInput,
  SHIFT_ALREADY_CLOSED,
  type CloseShiftInput,
  type ListSessionsInput,
} from "./schemas";

/**
 * Register sessions (shifts): close with expected vs counted cash, lists, and
 * register admin. Expected cash always comes from `computeExpected` (the
 * binding formula) over the session's transactions. Everything is scoped to
 * the acting user's branch.
 */

const MANAGE = "register.manage" as const;
const SELL = "pos.sell" as const;
const TX_TIMEOUT_MS = 15_000;

export type SessionSummary = {
  id: number;
  registerId: number;
  registerName: string;
  userId: number;
  userName: string;
  status: "OPEN" | "CLOSED";
  openedAt: Date;
  closedAt: Date | null;
  closedByName: string | null;
  openingBalance: string;
  /** Stored at close; live (from the formula) while the shift is open. */
  expectedBalance: string;
  countedBalance: string | null;
  difference: string | null;
  note: string | null;
};

export type UnpaidOrderWarning = { id: number; invoiceNo: string; total: string; customerName: string | null; tableNo: string | null };
export type CloseShiftResult = { session: SessionSummary; unpaidOrders: UnpaidOrderWarning[] };

const summaryInclude = {
  register: { select: { name: true } },
  user: { select: { name: true } },
  closedBy: { select: { name: true } },
} satisfies Prisma.CashRegisterSessionInclude;
type SessionRow = Prisma.CashRegisterSessionGetPayload<{ include: typeof summaryInclude }>;

function toSummary(s: SessionRow, liveExpected: string | null): SessionSummary {
  return {
    id: s.id,
    registerId: s.registerId,
    registerName: s.register.name,
    userId: s.userId,
    userName: s.user.name,
    status: s.status,
    openedAt: s.openedAt,
    closedAt: s.closedAt,
    closedByName: s.closedBy?.name ?? null,
    openingBalance: money(s.openingBalance),
    expectedBalance: s.expectedBalance ? money(s.expectedBalance) : (liveExpected ?? money(s.openingBalance)),
    countedBalance: s.countedBalance ? money(s.countedBalance) : null,
    difference: s.difference ? money(s.difference) : null,
    note: s.note,
  };
}

/** Live expected cash of a session from its transactions (the binding formula). */
export async function expectedFor(db: Db, sessionId: number, openingBalance: { toString(): string }): Promise<string> {
  const txns = await db.cashRegisterTransaction.findMany({ where: { sessionId }, select: { type: true, amount: true } });
  return computeExpected(openingBalance, txns);
}

/** The owner (with pos.sell) or a register manager may act on a session. */
export function assertCanActOn(user: AuthUser, sessionUserId: number): void {
  if (hasPermission(user, MANAGE)) return;
  assertPermission(user, SELL);
  if (sessionUserId !== user.id) throw new ForbiddenError();
}

/** As `assertCanActOn`, and while a day is open also anyone who sells from that same drawer. */
async function assertCanUse(db: Db, user: AuthUser, s: { id: number; userId: number; status: string }): Promise<void> {
  const other = s.userId !== user.id && !hasPermission(user, MANAGE) && hasPermission(user, SELL);
  if (other && s.status === "OPEN" && (await getOpenShift(db, user))?.id === s.id) return;
  assertCanActOn(user, s.userId);
}

async function unpaidOrdersOf(db: Db, branchId: number, userId: number): Promise<UnpaidOrderWarning[]> {
  const orders = await db.order.findMany({
    where: { branchId, cashierId: userId, paymentStatus: "UNPAID", status: { in: [...OPEN_ORDER_STATUSES] } },
    orderBy: { id: "asc" },
    take: 50,
    select: { id: true, invoiceNo: true, total: true, customerName: true, tableNo: true },
  });
  return orders.map((o) => ({ ...o, total: money(o.total) }));
}

async function readSummary(db: Db, id: number): Promise<SessionSummary> {
  const s = await db.cashRegisterSession.findUniqueOrThrow({ where: { id }, include: summaryInclude });
  return toSummary(s, s.status === "OPEN" ? await expectedFor(db, s.id, s.openingBalance) : null);
}

/**
 * Closes a shift: under an exclusive lock on the session row, expected =
 * computeExpected(opening, transactions), difference = counted − expected,
 * status CLOSED + closedAt/closedBy. Its owner, whoever shares
 * the drawer, or a user with `register.manage` may close it. Idempotent by `idempotencyKey`: the same
 * key returns the closed session; any other close of a closed shift is
 * refused, so a double or concurrent close closes once. Open orders don't
 * block the close; the owner's unpaid open orders come back as warnings.
 */
export async function closeShift(db: Db, user: AuthUser, input: CloseShiftInput, now = new Date()): Promise<CloseShiftResult> {
  assertAnyPermission(user, [MANAGE, SELL]);
  const data = closeShiftInput.parse(input);

  const replay = async (): Promise<CloseShiftResult | null> => {
    const done = await db.cashRegisterSession.findUnique({ where: { idempotencyKey: data.idempotencyKey }, include: summaryInclude });
    if (!done) return null;
    if (done.branchId !== user.branchId || done.id !== data.sessionId) throw new DomainError(CLOSE_KEY_REUSED);
    if (done.closedById !== user.id) assertCanActOn(user, done.userId);
    return { session: toSummary(done, null), unpaidOrders: await unpaidOrdersOf(db, done.branchId, done.userId) };
  };
  const first = await replay();
  if (first) return first;

  const run = () =>
    inTx(
      db,
      async (tx: Tx) => {
        const [row] = await tx.$queryRaw<{ id: number; branchId: number; userId: number; status: string; idempotencyKey: string | null }[]>`
          SELECT id, branchId, userId, status, idempotencyKey FROM \`CashRegisterSession\` WHERE id = ${data.sessionId} FOR UPDATE`;
        if (!row || Number(row.branchId) !== user.branchId) throw new DomainError(SESSION_NOT_FOUND);
        await assertCanUse(tx, user, { id: Number(row.id), userId: Number(row.userId), status: row.status });
        if (row.status !== "OPEN") {
          if (row.idempotencyKey === data.idempotencyKey) return null; // a concurrent duplicate won: replay below
          throw new DomainError(SHIFT_ALREADY_CLOSED);
        }
        // Locking read of the transactions too: the snapshot may predate the session lock.
        const txns = await tx.$queryRaw<{ type: string; amount: { toString(): string } }[]>`
          SELECT type, amount FROM \`CashRegisterTransaction\` WHERE sessionId = ${data.sessionId} LOCK IN SHARE MODE`;
        const [opening] = await tx.$queryRaw<{ openingBalance: { toString(): string } }[]>`
          SELECT openingBalance FROM \`CashRegisterSession\` WHERE id = ${data.sessionId} LOCK IN SHARE MODE`;
        const expected = computeExpected(opening.openingBalance, txns);
        const counted = new Decimal(data.countedBalance).toFixed(2);
        const difference = computeDifference(counted, expected);
        await tx.cashRegisterSession.update({
          where: { id: data.sessionId },
          data: {
            status: "CLOSED",
            closedAt: now,
            closedById: user.id,
            expectedBalance: expected,
            countedBalance: counted,
            difference,
            note: data.note ?? null,
            idempotencyKey: data.idempotencyKey,
          },
        });
        const session = await tx.cashRegisterSession.findUniqueOrThrow({ where: { id: data.sessionId }, include: summaryInclude });
        return { session: toSummary(session, null), unpaidOrders: await unpaidOrdersOf(tx, session.branchId, session.userId) };
      },
      { timeout: TX_TIMEOUT_MS },
    );

  for (let attempt = 1; ; attempt++) {
    try {
      const res = await run();
      if (res) return res;
      const replayed = await replay();
      if (replayed) return replayed;
      throw new DomainError(SHIFT_ALREADY_CLOSED);
    } catch (e) {
      if (isUniqueViolation(e)) {
        // The key was taken by a concurrent close of another shift (or this one).
        const replayed = await replay();
        if (replayed) return replayed;
      }
      if (attempt < 3 && "$transaction" in db && isRetryableTxError(e)) continue;
      throw e;
    }
  }
}

/**
 * Corrects the counted cash of a CLOSED day (`register.manage`: owner or manager), e.g. when the
 * cashier typed the wrong amount at "End day". Expected cash is never recomputed — it stays as stored
 * at close — so the difference is simply new count − expected. The
 * correction (old → new, who, when, why) is appended to the day's note.
 */
export async function correctCount(db: Db, user: AuthUser, input: CorrectCountInput, now = new Date()): Promise<SessionSummary> {
  assertPermission(user, MANAGE);
  const data = correctCountInput.parse(input);
  const counted = new Decimal(data.countedBalance).toFixed(2);
  if (new Decimal(counted).gt(MONEY_MAX)) throw new DomainError("Amount is too large", "countedBalance");
  return inTx(db, async (tx: Tx) => {
    const [row] = await tx.$queryRaw<{ id: number; branchId: number; status: string }[]>`
      SELECT id, branchId, status FROM \`CashRegisterSession\` WHERE id = ${data.sessionId} FOR UPDATE`;
    if (!row || Number(row.branchId) !== user.branchId) throw new DomainError(SESSION_NOT_FOUND);
    if (row.status !== "CLOSED") throw new DomainError("Only a closed day's count can be corrected. End the day first.");
    const s = await tx.cashRegisterSession.findUniqueOrThrow({ where: { id: data.sessionId } });
    const expected = s.expectedBalance!.toFixed(2);
    const before = s.countedBalance ? s.countedBalance.toFixed(2) : "none";
    const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" }).format(now);
    const line = `Count corrected ${before} → ${counted} by ${user.name} on ${when}: ${data.reason}`;
    const note = [s.note, line].filter(Boolean).join("\n").slice(-500);
    const updated = await tx.cashRegisterSession.update({
      where: { id: data.sessionId },
      data: { countedBalance: counted, difference: computeDifference(counted, expected), note },
      include: summaryInclude,
    });
    return toSummary(updated, null);
  });
}

/* ------------------------------------------------------------------- lists */

export type SessionListResult = { rows: SessionSummary[]; total: number };

/**
 * Shifts of the branch, newest first. Without `register.manage` a user sees
 * only their own shifts (any `userId` filter is ignored). Dates filter
 * `openedAt` by Dhaka calendar day (inclusive).
 */
export async function listSessions(db: Db, user: AuthUser, input: ListSessionsInput): Promise<SessionListResult> {
  const manager = hasPermission(user, MANAGE);
  if (!manager) assertPermission(user, SELL);
  const f = listSessionsInput.parse(input);
  const openedAt: Prisma.DateTimeFilter = {};
  if (f.from) openedAt.gte = customRange(f.from, f.from).start;
  if (f.to) openedAt.lt = customRange(f.to, f.to).end;
  const where: Prisma.CashRegisterSessionWhereInput = {
    branchId: user.branchId,
    userId: manager ? f.userId : user.id,
    registerId: f.registerId,
    status: f.status,
    ...(f.from || f.to ? { openedAt } : {}),
  };
  const [total, rows] = await Promise.all([
    db.cashRegisterSession.count({ where }),
    db.cashRegisterSession.findMany({
      where,
      orderBy: [{ openedAt: "desc" }, { id: "desc" }],
      skip: (f.page - 1) * f.pageSize,
      take: f.pageSize,
      include: summaryInclude,
    }),
  ]);
  const openIds = rows.filter((r) => r.status === "OPEN").map((r) => r.id);
  const live = new Map<number, string>();
  if (openIds.length > 0) {
    const txns = await db.cashRegisterTransaction.findMany({
      where: { sessionId: { in: openIds } },
      select: { sessionId: true, type: true, amount: true },
    });
    for (const r of rows.filter((x) => x.status === "OPEN")) {
      live.set(r.id, computeExpected(r.openingBalance, txns.filter((t) => t.sessionId === r.id)));
    }
  }
  return { rows: rows.map((r) => toSummary(r, live.get(r.id) ?? null)), total };
}

/** One session summary (owner, shared open drawer, or register.manage), or null when missing / another branch. */
export async function getSessionSummary(db: Db, user: AuthUser, id: number): Promise<SessionSummary | null> {
  const s = await db.cashRegisterSession.findFirst({ where: { id, branchId: user.branchId }, select: { id: true, userId: true, status: true } });
  if (!s) return null;
  await assertCanUse(db, user, s);
  return readSummary(db, s.id);
}

/* --------------------------------------------------------------- registers */

export type RegisterAdminRow = {
  id: number;
  name: string;
  isActive: boolean;
  openSession: { id: number; userName: string; openedAt: Date } | null;
  lastClosedAt: Date | null;
};

export async function listRegistersAdmin(db: Db, user: AuthUser): Promise<RegisterAdminRow[]> {
  assertPermission(user, MANAGE);
  const regs = await db.cashRegister.findMany({
    where: { branchId: user.branchId },
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
    include: {
      sessions: {
        where: { status: "OPEN" },
        orderBy: { openedAt: "desc" },
        take: 1,
        select: { id: true, openedAt: true, user: { select: { name: true } } },
      },
    },
  });
  const last = await db.cashRegisterSession.groupBy({
    by: ["registerId"],
    where: { branchId: user.branchId, status: "CLOSED" },
    _max: { closedAt: true },
  });
  const lastBy = new Map(last.map((l) => [l.registerId, l._max.closedAt]));
  return regs.map((r) => ({
    id: r.id,
    name: r.name,
    isActive: r.isActive,
    openSession: r.sessions[0] ? { id: r.sessions[0].id, userName: r.sessions[0].user.name, openedAt: r.sessions[0].openedAt } : null,
    lastClosedAt: lastBy.get(r.id) ?? null,
  }));
}

type RegisterView = { id: number; name: string; isActive: boolean };

async function nameClash<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isUniqueViolation(e)) throw new DomainError(REGISTER_NAME_TAKEN, "name");
    throw e;
  }
}

export async function createRegister(db: Db, user: AuthUser, input: { name: string }): Promise<RegisterView> {
  assertPermission(user, MANAGE);
  const { name } = createRegisterInput.parse(input);
  return nameClash(() =>
    inTx(db, async (tx) => {
      const r = await tx.cashRegister.create({ data: { branchId: user.branchId, name }, select: { id: true, name: true, isActive: true } });
      return r;
    }),
  );
}

async function lockRegister(tx: Tx, user: AuthUser, id: number) {
  const [row] = await tx.$queryRaw<{ id: number; branchId: number }[]>`
    SELECT id, branchId FROM \`CashRegister\` WHERE id = ${id} FOR UPDATE`;
  if (!row || Number(row.branchId) !== user.branchId) throw new DomainError("Till not found");
  return tx.cashRegister.findUniqueOrThrow({ where: { id }, select: { id: true, name: true, isActive: true } });
}

export async function renameRegister(db: Db, user: AuthUser, input: { id: number; name: string }): Promise<RegisterView> {
  assertPermission(user, MANAGE);
  const data = renameRegisterInput.parse(input);
  return nameClash(() =>
    inTx(db, async (tx) => {
      await lockRegister(tx, user, data.id);
      const r = await tx.cashRegister.update({ where: { id: data.id }, data: { name: data.name }, select: { id: true, name: true, isActive: true } });
      return r;
    }),
  );
}

/** Activates / deactivates a register; deactivating one with an OPEN shift is refused (same lock as openShift). */
export async function setRegisterActive(db: Db, user: AuthUser, input: { id: number; isActive: boolean }): Promise<RegisterView> {
  assertPermission(user, MANAGE);
  const data = setRegisterActiveInput.parse(input);
  return inTx(db, async (tx) => {
    await lockRegister(tx, user, data.id);
    if (!data.isActive) {
      const open = await tx.cashRegisterSession.count({ where: { registerId: data.id, status: "OPEN" } });
      if (open > 0) throw new DomainError(REGISTER_HAS_OPEN_SHIFT);
    }
    const r = await tx.cashRegister.update({ where: { id: data.id }, data: { isActive: data.isActive }, select: { id: true, name: true, isActive: true } });
    return r;
  });
}

/* -------------------------------------------------------------- my shifts */

/** A shift as the cashier sees it on the POS: figures only once it is closed. */
export type MyShift = {
  id: number;
  registerName: string;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  closedAt: string | null;
  openingBalance: string;
  expectedBalance: string | null;
  countedBalance: string | null;
  difference: string | null;
  note: string | null;
};

/** Leaves the live expected cash of an open shift out of the past-days list. */
export function toMyShift(s: SessionSummary): MyShift {
  const closed = s.status === "CLOSED";
  return {
    id: s.id,
    registerName: s.registerName,
    status: s.status,
    openedAt: s.openedAt.toISOString(),
    closedAt: s.closedAt?.toISOString() ?? null,
    openingBalance: s.openingBalance,
    expectedBalance: closed ? s.expectedBalance : null,
    countedBalance: closed ? s.countedBalance : null,
    difference: closed ? s.difference : null,
    note: s.note,
  };
}

/** The acting user's own latest shifts (always own-only, even for managers). */
export async function listMyShifts(db: Db, user: AuthUser): Promise<{ rows: MyShift[]; total: number }> {
  const { rows, total } = await listSessions(db, user, { userId: user.id, pageSize: 25 });
  return { rows: rows.map(toMyShift), total };
}
