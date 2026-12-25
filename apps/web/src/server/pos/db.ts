import type { Prisma, PrismaClient } from "@/generated/prisma/client";

export type Db = PrismaClient | Prisma.TransactionClient;
export type Tx = Prisma.TransactionClient;

/** Runs `fn` in a transaction (with optional timeout/maxWait in ms), or directly when `db` already is one. */
export function inTx<T>(
  db: Db,
  fn: (tx: Tx) => Promise<T>,
  options?: { timeout?: number; maxWait?: number },
): Promise<T> {
  return "$transaction" in db ? db.$transaction(fn, options) : fn(db);
}

/** Prisma Decimal → 2dp money string. */
export const money = (d: Prisma.Decimal | { toFixed(n: number): string }) => d.toFixed(2);
