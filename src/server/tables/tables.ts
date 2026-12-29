import Decimal from "decimal.js";
import type { AuthUser } from "@/lib/auth/login";
import { assertAnyPermission, assertPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { inTx, money, type Db, type Tx } from "@/server/pos/db";
import {
  TABLE_BUSY,
  TABLE_MISSING,
  TABLE_NAME_TAKEN,
  tableBatchInput,
  tableInput,
  type TableBatchInput,
  type TableInput,
} from "./schemas";

export type TableRow = {
  id: number;
  name: string;
  area: string;
  seats: number;
  sortOrder: number;
  isActive: boolean;
  /** Unpaid orders at the table right now, and what they come to. */
  openOrders: number;
  openTotal: string;
};

export type FloorTable = Pick<TableRow, "id" | "name" | "area" | "seats">;

const byFloor = [{ area: "asc" as const }, { sortOrder: "asc" as const }, { id: "asc" as const }];

const openOrders = { where: { paymentStatus: "UNPAID" as const, status: { not: "CANCELLED" as const } }, select: { total: true } };

/** Tables to choose from at the till. */
export function listFloor(db: Db, user: AuthUser): Promise<FloorTable[]> {
  assertAnyPermission(user, ["pos.sell", "tables.manage"]);
  return db.diningTable.findMany({
    where: { branchId: user.branchId, isActive: true },
    orderBy: byFloor,
    select: { id: true, name: true, area: true, seats: true },
  });
}

export async function listTables(db: Db, user: AuthUser): Promise<TableRow[]> {
  assertPermission(user, "tables.manage");
  const rows = await db.diningTable.findMany({ where: { branchId: user.branchId }, orderBy: byFloor, include: { orders: openOrders } });
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    area: t.area,
    seats: t.seats,
    sortOrder: t.sortOrder,
    isActive: t.isActive,
    openOrders: t.orders.length,
    openTotal: money(t.orders.reduce((sum, o) => sum.plus(o.total.toString()), new Decimal(0))),
  }));
}

async function assertNameFree(tx: Tx, branchId: number, names: string[], exceptId?: number) {
  const clash = await tx.diningTable.findFirst({
    where: { branchId, name: { in: names }, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
    select: { name: true },
  });
  if (clash) throw new DomainError(names.length > 1 ? `Table ${clash.name} already exists` : TABLE_NAME_TAKEN, "name");
}

async function find(tx: Tx, user: AuthUser, id: number) {
  const t = await tx.diningTable.findFirst({ where: { id, branchId: user.branchId }, include: { orders: openOrders } });
  if (!t) throw new DomainError(TABLE_MISSING);
  return t;
}

export async function createTable(db: Db, user: AuthUser, input: TableInput): Promise<void> {
  assertPermission(user, "tables.manage");
  const data = tableInput.parse(input);
  await inTx(db, async (tx) => {
    await assertNameFree(tx, user.branchId, [data.name]);
    await tx.diningTable.create({ data: { ...data, branchId: user.branchId } });
  });
}

export async function createTables(db: Db, user: AuthUser, input: TableBatchInput): Promise<void> {
  assertPermission(user, "tables.manage");
  const { area, prefix, from, count, seats } = tableBatchInput.parse(input);
  const numbers = Array.from({ length: count }, (_, i) => from + i);
  await inTx(db, async (tx) => {
    await assertNameFree(tx, user.branchId, numbers.map((n) => `${prefix}${n}`));
    await tx.diningTable.createMany({
      data: numbers.map((n) => ({ branchId: user.branchId, name: `${prefix}${n}`, area, seats, sortOrder: n })),
    });
  });
}

export async function updateTable(db: Db, user: AuthUser, id: number, input: TableInput): Promise<void> {
  assertPermission(user, "tables.manage");
  const data = tableInput.parse(input);
  await inTx(db, async (tx) => {
    const table = await find(tx, user, id);
    if (!data.isActive && table.orders.length) throw new DomainError(TABLE_BUSY);
    await assertNameFree(tx, user.branchId, [data.name], id);
    await tx.diningTable.update({ where: { id }, data });
  });
}

/** Past orders keep the table's name. */
export async function deleteTable(db: Db, user: AuthUser, id: number): Promise<void> {
  assertPermission(user, "tables.manage");
  await inTx(db, async (tx) => {
    if ((await find(tx, user, id)).orders.length) throw new DomainError(TABLE_BUSY);
    await tx.diningTable.delete({ where: { id } });
  });
}
