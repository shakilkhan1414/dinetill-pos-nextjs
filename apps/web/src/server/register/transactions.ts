import Decimal from "decimal.js";
import type { AuthUser } from "@/lib/auth/login";
import { assertAnyPermission, hasPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { inTx, type Db } from "@/server/pos/db";
import { isRetryableTxError } from "@/server/pos/orders";
import { OPEN_SHIFT_FIRST } from "@/server/pos/schemas";
import { WITHDRAWAL_TOO_MUCH_VAGUE } from "@/lib/copy";
import { cashMovementInput, computeExpected, MONEY_MAX, MOVEMENT_TOO_LARGE, type CashMovementInput } from "./schemas";

/**
 * Manual cash movements (deposit = cash in, withdrawal = cash out) on the
 * acting user's own open shift. Idempotent by the client key, which is kept
 * on the movement itself (`idempotencyKey`) — a replay returns the first movement. Movements on one session are serialised by an exclusive
 * lock on the session row (the same lock `closeShift` takes).
 */

const MANAGE = "register.manage" as const;
const SELL = "pos.sell" as const;

export type CashMovementResult = {
  transactionId: number;
  sessionId: number;
  type: "DEPOSIT" | "WITHDRAWAL";
  amount: string;
  /** Live expected cash after the movement; `null` without `register.manage` (so a cashier cannot probe the drawer). */
  expectedBalance: string | null;
};

type Row = { id: number; registerId: number; openingBalance: { toString(): string } };

async function findByKey(db: Db, user: AuthUser, key: string): Promise<CashMovementResult | null> {
  const t = await db.cashRegisterTransaction.findFirst({
    where: { userId: user.id, idempotencyKey: key },
    include: { session: { select: { openingBalance: true } } },
  });
  if (!t || (t.type !== "DEPOSIT" && t.type !== "WITHDRAWAL")) return null;
  const all = await db.cashRegisterTransaction.findMany({ where: { sessionId: t.sessionId }, select: { type: true, amount: true } });
  return {
    transactionId: t.id,
    sessionId: t.sessionId,
    type: t.type,
    amount: t.amount.toFixed(2),
    expectedBalance: hasPermission(user, MANAGE) ? computeExpected(t.session.openingBalance, all) : null,
  };
}

/**
 * Records a deposit or withdrawal (amount > 0, reason ≥ 3 chars) on the
 * user's open shift (`pos.sell` or `register.manage`). Without
 * `register.manage` a withdrawal may not exceed the current expected cash.
 */
export async function recordCashMovement(db: Db, user: AuthUser, input: CashMovementInput, now = new Date()): Promise<CashMovementResult> {
  assertAnyPermission(user, [SELL, MANAGE]);
  const data = cashMovementInput.parse(input);
  if (new Decimal(data.amount).gt(MONEY_MAX)) throw new DomainError(MOVEMENT_TOO_LARGE, "amount");
  const existing = await findByKey(db, user, data.idempotencyKey);
  if (existing) return existing;

  const run = () =>
    inTx(db, async (tx) => {
      const [s] = await tx.$queryRaw<Row[]>`
        SELECT id, registerId, openingBalance FROM \`CashRegisterSession\`
        WHERE userId = ${user.id} AND branchId = ${user.branchId} AND status = 'OPEN'
        ORDER BY openedAt DESC, id DESC LIMIT 1 FOR UPDATE`;
      if (!s) throw new DomainError(OPEN_SHIFT_FIRST);
      const sessionId = Number(s.id);
      // A concurrent duplicate committed while we waited for the lock.
      const raced = await findByKey(tx, user, data.idempotencyKey);
      if (raced) return raced;

      const txns = await tx.$queryRaw<{ type: string; amount: { toString(): string } }[]>`
        SELECT type, amount FROM \`CashRegisterTransaction\` WHERE sessionId = ${sessionId} LOCK IN SHARE MODE`;
      const before = computeExpected(s.openingBalance, txns);
      if (data.type === "WITHDRAWAL" && !hasPermission(user, MANAGE) && new Decimal(data.amount).gt(before)) {
        throw new DomainError(WITHDRAWAL_TOO_MUCH_VAGUE, "amount");
      }
      const t = await tx.cashRegisterTransaction.create({
        data: { sessionId, type: data.type, amount: data.amount, note: data.reason, userId: user.id, idempotencyKey: data.idempotencyKey, createdAt: now },
      });
      const after = computeExpected(s.openingBalance, [...txns, { type: data.type, amount: data.amount }]);
      return { transactionId: t.id, sessionId, type: data.type, amount: new Decimal(data.amount).toFixed(2), expectedBalance: hasPermission(user, MANAGE) ? after : null };
    });

  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      if (attempt < 3 && "$transaction" in db && isRetryableTxError(e)) continue;
      throw e;
    }
  }
}
