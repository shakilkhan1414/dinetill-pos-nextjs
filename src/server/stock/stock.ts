import type { StockMovementType } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { assertPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { inTx, type Db } from "@/server/pos/db";
import { moveStock } from "./movements";
import {
  STOCK_ITEM_MISSING,
  STOCK_NOT_COUNTED,
  stockChangeInput,
  stockTrackingInput,
  type StockChangeInput,
  type StockTrackingInput,
} from "./schemas";
import { stockLevel } from "./level";

export type StockRow = {
  variantId: number;
  product: string;
  variant: string;
  category: string;
  trackStock: boolean;
  quantity: number;
  lowStockAt: number;
};

export type StockMovementRow = {
  id: number;
  type: StockMovementType;
  quantity: number;
  balance: number;
  note: string | null;
  userName: string | null;
  createdAt: Date;
};

const live = { deletedAt: null, product: { deletedAt: null } } as const;

/** Every size on the menu; the page shows counted ones and offers the rest to start counting. */
export async function listStock(db: Db, user: AuthUser): Promise<StockRow[]> {
  assertPermission(user, "stock.manage");
  const rows = await db.productVariant.findMany({
    where: live,
    orderBy: [{ product: { category: { sortOrder: "asc" } } }, { product: { sortOrder: "asc" } }, { sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      trackStock: true,
      stockQty: true,
      lowStockAt: true,
      product: { select: { name: true, category: { select: { name: true } } } },
    },
  });
  return rows.map((v) => ({
    variantId: v.id,
    product: v.product.name,
    variant: v.name,
    category: v.product.category.name,
    trackStock: v.trackStock,
    quantity: v.stockQty,
    lowStockAt: v.lowStockAt,
  }));
}

/** Counted items that are low or sold out (dashboard alert); null without the permission. */
export async function countLowStock(db: Db, user: AuthUser): Promise<{ low: number; out: number } | null> {
  if (!user.permissions.includes("stock.manage")) return null;
  const rows = await db.productVariant.findMany({ where: { ...live, trackStock: true }, select: { stockQty: true, lowStockAt: true } });
  const levels = rows.map((r) => stockLevel({ quantity: r.stockQty, lowStockAt: r.lowStockAt }));
  return { low: levels.filter((l) => l === "low").length, out: levels.filter((l) => l === "out").length };
}

export async function setStockTracking(db: Db, user: AuthUser, input: StockTrackingInput): Promise<void> {
  assertPermission(user, "stock.manage");
  const { variantId, ...data } = stockTrackingInput.parse(input);
  const { count } = await db.productVariant.updateMany({ where: { id: variantId, ...live }, data });
  if (count === 0) throw new DomainError(STOCK_ITEM_MISSING);
}

/** Delivery received, items thrown away, or a shelf count. Idempotent by `idempotencyKey`. */
export async function changeStock(db: Db, user: AuthUser, input: StockChangeInput): Promise<void> {
  assertPermission(user, "stock.manage");
  const d = stockChangeInput.parse(input);
  await inTx(db, async (tx) => {
    const [row] = await tx.$queryRaw<{ trackStock: number | boolean; stockQty: number }[]>`
      SELECT trackStock, stockQty FROM \`ProductVariant\` WHERE id = ${d.variantId} AND deletedAt IS NULL FOR UPDATE`;
    if (!row) throw new DomainError(STOCK_ITEM_MISSING);
    if (!Number(row.trackStock)) throw new DomainError(STOCK_NOT_COUNTED);
    if (await tx.stockMovement.findUnique({ where: { idempotencyKey: d.idempotencyKey }, select: { id: true } })) return;
    const quantity = d.action === "RECEIVE" ? d.quantity : d.action === "WASTE" ? -d.quantity : d.quantity - Number(row.stockQty);
    await moveStock(tx, {
      branchId: user.branchId,
      userId: user.id,
      type: d.action === "COUNT" ? "ADJUST" : d.action,
      changes: new Map([[d.variantId, quantity]]),
      note: d.note || null,
      idempotencyKey: d.idempotencyKey,
    });
  });
}

/** Latest movements of one item, newest first. */
export async function listMovements(db: Db, user: AuthUser, variantId: number): Promise<StockMovementRow[]> {
  assertPermission(user, "stock.manage");
  const rows = await db.stockMovement.findMany({
    where: { variantId, branchId: user.branchId },
    orderBy: { id: "desc" },
    take: 60,
    include: { user: { select: { name: true } } },
  });
  return rows.map((m) => ({
    id: m.id,
    type: m.type,
    quantity: m.quantity,
    balance: m.balance,
    note: m.note,
    userName: m.user?.name ?? null,
    createdAt: m.createdAt,
  }));
}
