import type { StockMovementType } from "@/generated/prisma/client";
import { DomainError } from "@/server/errors";
import type { Tx } from "@/server/pos/db";

export const outOfStockMessage = (name: string, left: number) =>
  left <= 0 ? `${name} is sold out` : `Only ${left} of ${name} left`;

type Movement = {
  branchId: number;
  userId: number;
  type: StockMovementType;
  /** variantId → signed quantity (negative takes stock out). Items that aren't counted are skipped. */
  changes: Map<number, number>;
  orderId?: number;
  note?: string | null;
  idempotencyKey?: string;
  now?: Date;
};

/**
 * Changes counted stock and writes the ledger, inside the caller's transaction.
 * Rows are locked in id order, so two tills selling the last bottle can't both
 * succeed and can't deadlock on each other.
 */
export async function moveStock(tx: Tx, m: Movement): Promise<void> {
  const ids = [...m.changes].filter(([, q]) => q !== 0).map(([id]) => id).sort((a, b) => a - b);
  for (const id of ids) {
    const [row] = await tx.$queryRaw<{ trackStock: number | boolean; stockQty: number }[]>`
      SELECT trackStock, stockQty FROM \`ProductVariant\` WHERE id = ${id} FOR UPDATE`;
    if (!row || !Number(row.trackStock)) continue;
    const quantity = m.changes.get(id)!;
    const before = Number(row.stockQty);
    const balance = before + quantity;
    if (quantity < 0 && balance < 0) {
      const v = await tx.productVariant.findUniqueOrThrow({ where: { id }, select: { name: true, product: { select: { name: true } } } });
      throw new DomainError(outOfStockMessage(`${v.product.name} (${v.name})`, before), "items");
    }
    await tx.productVariant.update({ where: { id }, data: { stockQty: balance } });
    await tx.stockMovement.create({
      data: {
        branchId: m.branchId,
        variantId: id,
        type: m.type,
        quantity,
        balance,
        orderId: m.orderId ?? null,
        note: m.note ?? null,
        idempotencyKey: m.idempotencyKey ?? null,
        userId: m.userId,
        ...(m.now ? { createdAt: m.now } : {}),
      },
    });
  }
}

/** Σ quantity per variant of the given lines, times `sign`. */
export function stockChanges(lines: { variantId: number | null; quantity: number }[], sign: 1 | -1): Map<number, number> {
  const out = new Map<number, number>();
  for (const l of lines) {
    if (l.variantId !== null) out.set(l.variantId, (out.get(l.variantId) ?? 0) + sign * l.quantity);
  }
  return out;
}
