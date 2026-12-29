import type { KitchenStatus } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { assertPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { inTx, type Db, type Tx } from "@/server/pos/db";
import { readModifiers, type LineModifier } from "@/server/pos/modifiers";
import { lockOrder } from "@/server/pos/orders";
import { isBackwardStatus, type OpenOrderStatus, type OrderTypeKey } from "@/server/pos/schemas";

/*
 * Kitchen display. `Order.kitchenStatus` moves NEW → PREPARING → READY → DONE on
 * its own track, because a prepaid order is already COMPLETED at the till while
 * it is still being cooked. For orders that are still open the till's status
 * follows along, so the cashier sees "Ready" without asking.
 */

export type KitchenItem = {
  id: number;
  name: string;
  variant: string;
  quantity: number;
  modifiers: LineModifier[];
  note: string | null;
  done: boolean;
};

export type KitchenTicket = {
  id: number;
  invoiceNo: string;
  orderType: OrderTypeKey;
  tableNo: string | null;
  customerName: string | null;
  note: string | null;
  kitchenStatus: KitchenStatus;
  paid: boolean;
  /** When the oldest unfinished item was ordered (the order itself once all are done). */
  since: Date;
  items: KitchenItem[];
};

export type KitchenBoard = { active: KitchenTicket[]; recent: KitchenTicket[] };

/** Orders older than this never show: a ticket nobody bumped yesterday isn't work for today. */
const BOARD_HOURS = 18;
const RECENT_HOURS = 3;

const include = { items: { orderBy: { id: "asc" as const } } };

type Row = Awaited<ReturnType<typeof readRows>>[number];

function readRows(db: Db, user: AuthUser, now: Date, done: boolean) {
  const since = new Date(now.getTime() - (done ? RECENT_HOURS : BOARD_HOURS) * 3_600_000);
  return db.order.findMany({
    where: {
      branchId: user.branchId,
      kitchenStatus: done ? "DONE" : { not: "DONE" },
      status: { notIn: ["CANCELLED", "REFUNDED"] },
      createdAt: { gte: since },
    },
    orderBy: done ? [{ updatedAt: "desc" }, { id: "desc" }] : [{ createdAt: "asc" }, { id: "asc" }],
    take: done ? 12 : 100,
    include,
  });
}

function toTicket(o: Row): KitchenTicket {
  const waiting = o.items.filter((i) => !i.kitchenDoneAt).map((i) => i.createdAt.getTime());
  return {
    id: o.id,
    invoiceNo: o.invoiceNo,
    orderType: o.orderType,
    tableNo: o.tableNo,
    customerName: o.customerName,
    note: o.note,
    kitchenStatus: o.kitchenStatus,
    paid: o.paymentStatus !== "UNPAID",
    since: waiting.length ? new Date(Math.min(...waiting)) : o.createdAt,
    items: o.items.map((i) => ({
      id: i.id,
      name: i.productName,
      variant: i.variantName,
      quantity: i.quantity - i.refundedQty,
      modifiers: readModifiers(i.modifiers),
      note: i.note,
      done: i.kitchenDoneAt !== null,
    })),
  };
}

/** Orders to cook (oldest first) and the last few finished ones, for bringing one back. */
export async function getKitchenBoard(db: Db, user: AuthUser, now = new Date()): Promise<KitchenBoard> {
  assertPermission(user, "kitchen.view");
  const [active, recent] = await Promise.all([readRows(db, user, now, false), readRows(db, user, now, true)]);
  const tickets = (rows: Row[]) => rows.map(toTicket).map((t) => ({ ...t, items: t.items.filter((i) => i.quantity > 0) }));
  return { active: tickets(active).filter((t) => t.items.length > 0), recent: tickets(recent) };
}

const TILL_STATUS: Record<KitchenStatus, OpenOrderStatus> = { NEW: "PENDING", PREPARING: "PREPARING", READY: "READY", DONE: "SERVED" };

async function setStatus(tx: Tx, order: { id: number; status: string; paymentStatus: string }, kitchenStatus: KitchenStatus) {
  const till = TILL_STATUS[kitchenStatus];
  // Open orders only move forward at the till; bringing a ticket back changes the kitchen's side alone.
  const follow = order.paymentStatus === "UNPAID" && !isBackwardStatus(order.status, till);
  await tx.order.update({ where: { id: order.id }, data: { kitchenStatus, ...(follow ? { status: till } : {}) } });
}

async function lockTicket(tx: Tx, user: AuthUser, orderId: number) {
  const order = await lockOrder(tx, user, orderId, { allowClosed: true });
  if (order.status === "CANCELLED") throw new DomainError("This order was cancelled");
  return order;
}

/** Moves a whole ticket. READY and DONE tick off every item. */
export async function setKitchenStatus(db: Db, user: AuthUser, orderId: number, status: KitchenStatus, now = new Date()): Promise<void> {
  assertPermission(user, "kitchen.view");
  await inTx(db, async (tx) => {
    const order = await lockTicket(tx, user, orderId);
    if (status === "READY" || status === "DONE") {
      await tx.orderItem.updateMany({ where: { orderId: order.id, kitchenDoneAt: null }, data: { kitchenDoneAt: now } });
    }
    await setStatus(tx, order, status);
  });
}

/** Ticks one item off (or back on). Starting an item starts the ticket; finishing the last one makes it ready. */
export async function setKitchenItemDone(
  db: Db,
  user: AuthUser,
  orderId: number,
  itemId: number,
  done: boolean,
  now = new Date(),
): Promise<void> {
  assertPermission(user, "kitchen.view");
  await inTx(db, async (tx) => {
    const order = await lockTicket(tx, user, orderId);
    if (!order.items.some((i) => i.id === itemId)) throw new DomainError("Item not found");
    await tx.orderItem.update({ where: { id: itemId }, data: { kitchenDoneAt: done ? now : null } });
    const allDone = done && order.items.every((i) => i.id === itemId || i.kitchenDoneAt !== null);
    await setStatus(tx, order, allDone ? "READY" : "PREPARING");
  });
}
