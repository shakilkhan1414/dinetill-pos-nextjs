import Decimal from "decimal.js";
import type { AuthUser } from "@/lib/auth/login";
import { Prisma } from "@/generated/prisma/client";
import { assertPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { registerBusyMessage } from "@/server/register/schemas";
import { inTx, money, type Db } from "./db";
import { openShiftInput, REGISTER_NOT_FOUND, type OpenShiftInput } from "./schemas";

/** `openBy`: who has the till open right now, or null when it is free. */
export type RegisterOption = { id: number; name: string; openBy: string | null };
export type OpenShift = {
  id: number;
  registerId: number;
  registerName: string;
  openedAt: Date;
  openingBalance: string;
};

/** Active registers of a branch, by name. */
export async function listRegisters(db: Db, branchId: number): Promise<RegisterOption[]> {
  const rows = await db.cashRegister.findMany({
    where: { branchId, isActive: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, sessions: { where: { status: "OPEN" }, take: 1, select: { user: { select: { name: true } } } } },
  });
  return rows.map((r) => ({ id: r.id, name: r.name, openBy: r.sessions[0]?.user.name ?? null }));
}

type LockedSessionRow = { id: number; registerId: number; openedAt: Date; openingBalance: { toString(): string } };

export type DrawerUser = Pick<AuthUser, "id" | "branchId" | "permissions">;

type DrawerOptions = {
  /** FOR UPDATE instead of a shared lock: the caller will change the session or its transactions. */
  exclusive?: boolean;
  /** Session to use, when still open, for someone without a drawer of their own (a refund goes back to the till that took the money). */
  prefer?: number | null;
};

/**
 * The open day whose drawer this user's cash belongs to, or null.
 *
 * 1. Their own open day.
 * 2. A shop with one till shares it: whoever sells, refunds or pays an expense uses that drawer.
 * 3. A shop with several tills: someone who sells must start their own day (null), so their cash
 *    never lands in a colleague's drawer. Managers, who have no till, use `prefer` or the last one opened.
 *
 * Always a locking read (it also sees the latest committed state). Inside a transaction, a cash
 * movement holds the lock until commit, so `closeShift` (exclusive lock) either waits for it and
 * counts it, or has already closed the day, and then this returns null instead of booking cash to a
 * closed day. Outside a transaction the lock is released at once.
 */
export async function getOpenShift(db: Db, user: DrawerUser, { exclusive = false, prefer = null }: DrawerOptions = {}): Promise<OpenShift | null> {
  const lock = exclusive ? Prisma.sql`FOR UPDATE` : Prisma.sql`LOCK IN SHARE MODE`;
  const read = async (where: Prisma.Sql) => {
    const [row] = await db.$queryRaw<LockedSessionRow[]>`
      SELECT id, registerId, openedAt, openingBalance FROM \`CashRegisterSession\`
      WHERE ${where} AND branchId = ${user.branchId} AND status = 'OPEN'
      ORDER BY (id = ${prefer ?? 0}) DESC, openedAt DESC, id DESC LIMIT 1 ${lock}`;
    return row;
  };
  let row = await read(Prisma.sql`userId = ${user.id}`);
  if (!row) {
    const sells = user.permissions.includes("pos.sell");
    if (sells && (await db.cashRegister.count({ where: { branchId: user.branchId, isActive: true } })) > 1) return null;
    row = await read(Prisma.sql`TRUE`);
  }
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
