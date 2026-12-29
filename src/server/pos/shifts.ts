import Decimal from "decimal.js";
import type { AuthUser } from "@/lib/auth/login";
import { assertPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { registerBusyMessage } from "@/server/register/schemas";
import { inTx, money, type Db } from "./db";
import { openShiftInput, REGISTER_NOT_FOUND, type OpenShiftInput } from "./schemas";

export type RegisterOption = { id: number; name: string };
export type OpenShift = { id: number; registerId: number; registerName: string; openedAt: Date; openingBalance: string };

/** Active registers of a branch, by name. */
export async function listRegisters(db: Db, branchId: number): Promise<RegisterOption[]> {
  return db.cashRegister.findMany({
    where: { branchId, isActive: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
}

type LockedSessionRow = { id: number; registerId: number; openedAt: Date; openingBalance: { toString(): string } };

/**
 * The branch's OPEN register session (the drawer's current "day"), if any — the most
 * recent one should several exist. There is one drawer: a sale, a refund by the manager,
 * an expense or a purchase all book to it, whoever opened the day.
 *
 * Always a locking read (shared lock; it also sees the latest committed
 * state). Inside a transaction, a cash sale/refund/expense/purchase that books
 * to the session holds the lock until commit, so `closeShift` (exclusive lock)
 * either waits for it — and counts it — or has already closed the shift, and
 * then this returns null ("Open your shift first") instead of booking cash to
 * a closed shift. Outside a transaction the lock is released at once.
 */
export async function getOpenShift(db: Db, user: { id: number; branchId: number }): Promise<OpenShift | null> {
  const [row] = await db.$queryRaw<LockedSessionRow[]>`
    SELECT id, registerId, openedAt, openingBalance FROM \`CashRegisterSession\`
    WHERE branchId = ${user.branchId} AND status = 'OPEN'
    ORDER BY openedAt DESC, id DESC LIMIT 1 LOCK IN SHARE MODE`;
  if (!row) return null;
  const register = await db.cashRegister.findUniqueOrThrow({ where: { id: Number(row.registerId) }, select: { name: true } });
  return {
    id: Number(row.id),
    registerId: Number(row.registerId),
    registerName: register.name,
    openedAt: new Date(row.openedAt),
    openingBalance: new Decimal(row.openingBalance.toString()).toFixed(2),
  };
}

/**
 * Opens a shift (the day) on one of the user's branch registers; if the user already has one open it is
 * returned unchanged. One OPEN session per
 * user AND per register: enforced under locks on the user's row, then the
 * register's row (MySQL has no partial unique index). A register another user
 * has open → DomainError naming them.
 */
export async function openShift(db: Db, user: AuthUser, input: OpenShiftInput, now = new Date()): Promise<OpenShift> {
  assertPermission(user, "pos.sell");
  const data = openShiftInput.parse(input);
  return inTx(db, async (tx) => {
    await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${user.id} FOR UPDATE`;
    const [locked] = await tx.$queryRaw<{ id: number }[]>`
      SELECT id FROM \`CashRegister\`
      WHERE id = ${data.registerId} AND branchId = ${user.branchId} AND isActive = 1 FOR UPDATE`;
    if (!locked) throw new DomainError(REGISTER_NOT_FOUND, "registerId");
    // Plain reads from here on: the transaction's snapshot starts after both locks are held,
    // and every open for this user / register is serialised by them (no gap locks needed).
    const register = await tx.cashRegister.findUniqueOrThrow({ where: { id: data.registerId } });
    // The day is already open (e.g. the cashier signed out without ending it and the page showed the
    // start dialog again): resume it instead of failing — the opening cash is never overwritten.
    const mine = await tx.cashRegisterSession.findFirst({
      where: { userId: user.id, status: "OPEN" },
      include: { register: { select: { name: true } } },
    });
    if (mine) {
      return { id: mine.id, registerId: mine.registerId, registerName: mine.register.name, openedAt: mine.openedAt, openingBalance: money(mine.openingBalance) };
    }
    const busy = await tx.cashRegisterSession.findFirst({
      where: { registerId: register.id, status: "OPEN" },
      select: { user: { select: { name: true } } },
    });
    if (busy) throw new DomainError(registerBusyMessage(register.name, busy.user.name), "registerId");
    const s = await tx.cashRegisterSession.create({
      data: {
        branchId: user.branchId,
        registerId: register.id,
        userId: user.id,
        status: "OPEN",
        openedAt: now,
        openingBalance: data.openingBalance,
      },
    });
    return {
      id: s.id,
      registerId: register.id,
      registerName: register.name,
      openedAt: s.openedAt,
      openingBalance: money(s.openingBalance),
    };
  });
}
