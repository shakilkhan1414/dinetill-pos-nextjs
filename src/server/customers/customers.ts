import { Prisma } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { normalisePhone } from "@/lib/phone";
import { assertAnyPermission, assertPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { inTx, money, type Db, type Tx } from "@/server/pos/db";
import type { OrderTypeKey } from "@/server/pos/schemas";
import { CUSTOMER_MISSING, customerInput, customerListFilter, PHONE_TAKEN, type CustomerInput, type CustomerListFilter } from "./schemas";

export type CustomerCard = { id: number; name: string; phone: string; address: string | null; note: string | null };

export type CustomerRow = CustomerCard & {
  /** Paid orders, and what they came to after refunds. */
  orders: number;
  spent: string;
  lastOrderAt: Date | null;
};

export type CustomerDetail = CustomerRow & {
  createdAt: Date;
  favourites: { name: string; quantity: number }[];
  recentOrders: { id: number; invoiceNo: string; orderType: OrderTypeKey; status: string; total: string; createdAt: Date }[];
};

const card = { id: true, name: true, phone: true, address: true, note: true } as const;

/** Both the till (adding a regular, a delivery address) and the back office. */
const EITHER = ["pos.sell", "customers.manage"] as const;

/** LIKE wildcards in what the user typed are plain characters. */
const like = (s: string) => `%${s.replace(/[\\%_]/g, "\\$&")}%`;

/** Matches a name, or a phone number however it is spelled. */
function matches(search: string): Prisma.Sql {
  const phone = normalisePhone(search);
  return /\d{3,}/.test(phone)
    ? Prisma.sql`(c.name LIKE ${like(search)} OR c.phone LIKE ${like(phone)})`
    : Prisma.sql`c.name LIKE ${like(search)}`;
}

/** Quick lookup at the till: up to 8 matches, most recent customers first. */
export async function searchCustomers(db: Db, user: AuthUser, query: string): Promise<CustomerCard[]> {
  assertAnyPermission(user, EITHER);
  const q = query.trim().slice(0, 100);
  const where = q ? Prisma.sql`AND ${matches(q)}` : Prisma.empty;
  return db.$queryRaw<CustomerCard[]>`
    SELECT c.id, c.name, c.phone, c.address, c.note
    FROM \`Customer\` c
    WHERE c.branchId = ${user.branchId} ${where}
    ORDER BY (SELECT MAX(o.completedAt) FROM \`Order\` o WHERE o.customerId = c.id) DESC, c.updatedAt DESC
    LIMIT 8`;
}

const stats = Prisma.sql`
  SELECT customerId, COUNT(*) AS orders, SUM(total - refundedAmount) AS spent, MAX(completedAt) AS lastOrderAt
  FROM \`Order\` WHERE customerId IS NOT NULL AND completedAt IS NOT NULL GROUP BY customerId`;

type RawRow = CustomerCard & { orders: bigint | number | null; spent: Prisma.Decimal | null; lastOrderAt: Date | null };

const toRow = (r: RawRow): CustomerRow => ({ ...r, orders: Number(r.orders ?? 0), spent: r.spent ? money(new Prisma.Decimal(r.spent)) : "0.00" });

const ORDER_BY = {
  recent: Prisma.sql`COALESCE(s.lastOrderAt, c.createdAt) DESC, c.id DESC`,
  spent: Prisma.sql`COALESCE(s.spent, 0) DESC, c.id DESC`,
  orders: Prisma.sql`COALESCE(s.orders, 0) DESC, c.id DESC`,
  name: Prisma.sql`c.name ASC, c.id ASC`,
} as const;

export async function listCustomers(db: Db, user: AuthUser, filter: CustomerListFilter = {}): Promise<{ rows: CustomerRow[]; total: number }> {
  assertPermission(user, "customers.manage");
  const f = customerListFilter.parse(filter);
  const where = Prisma.sql`c.branchId = ${user.branchId} ${f.search ? Prisma.sql`AND ${matches(f.search)}` : Prisma.empty}`;
  const [rows, [count]] = await Promise.all([
    db.$queryRaw<RawRow[]>`
      SELECT c.id, c.name, c.phone, c.address, c.note, s.orders, s.spent, s.lastOrderAt
      FROM \`Customer\` c LEFT JOIN (${stats}) s ON s.customerId = c.id
      WHERE ${where} ORDER BY ${ORDER_BY[f.sort]}
      LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`,
    db.$queryRaw<{ n: bigint | number }[]>`SELECT COUNT(*) AS n FROM \`Customer\` c WHERE ${where}`,
  ]);
  return { rows: rows.map(toRow), total: Number(count.n) };
}

export async function getCustomer(db: Db, user: AuthUser, id: number): Promise<CustomerDetail> {
  assertPermission(user, "customers.manage");
  const c = await db.customer.findFirst({ where: { id, branchId: user.branchId } });
  if (!c) throw new DomainError(CUSTOMER_MISSING);
  const [[s], favourites, recentOrders] = await Promise.all([
    db.$queryRaw<Pick<RawRow, "orders" | "spent" | "lastOrderAt">[]>`
      SELECT COUNT(*) AS orders, SUM(total - refundedAmount) AS spent, MAX(completedAt) AS lastOrderAt
      FROM \`Order\` WHERE customerId = ${id} AND completedAt IS NOT NULL`,
    db.orderItem.groupBy({
      by: ["productName"],
      where: { order: { customerId: id, completedAt: { not: null } } },
      _sum: { quantity: true },
      orderBy: { _sum: { quantity: "desc" } },
      take: 5,
    }),
    db.order.findMany({
      where: { customerId: id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 15,
      select: { id: true, invoiceNo: true, orderType: true, status: true, total: true, createdAt: true },
    }),
  ]);
  return {
    ...toRow({ id: c.id, name: c.name, phone: c.phone, address: c.address, note: c.note, ...s }),
    createdAt: c.createdAt,
    favourites: favourites.map((f) => ({ name: f.productName, quantity: f._sum.quantity ?? 0 })),
    recentOrders: recentOrders.map((o) => ({ ...o, total: money(o.total) })),
  };
}

async function assertPhoneFree(tx: Tx, branchId: number, phone: string, exceptId?: number) {
  const clash = await tx.customer.findUnique({ where: { branchId_phone: { branchId, phone } }, select: { id: true } });
  if (clash && clash.id !== exceptId) throw new DomainError(PHONE_TAKEN, "phone");
}

export async function createCustomer(db: Db, user: AuthUser, input: CustomerInput): Promise<CustomerCard> {
  assertAnyPermission(user, EITHER);
  const data = customerInput.parse(input);
  return inTx(db, async (tx) => {
    await assertPhoneFree(tx, user.branchId, data.phone);
    return tx.customer.create({ data: { ...data, branchId: user.branchId }, select: card });
  });
}

export async function updateCustomer(db: Db, user: AuthUser, id: number, input: CustomerInput): Promise<CustomerCard> {
  assertPermission(user, "customers.manage");
  const data = customerInput.parse(input);
  return inTx(db, async (tx) => {
    if (!(await tx.customer.findFirst({ where: { id, branchId: user.branchId }, select: { id: true } }))) throw new DomainError(CUSTOMER_MISSING);
    await assertPhoneFree(tx, user.branchId, data.phone, id);
    return tx.customer.update({ where: { id }, data: { ...data, address: data.address ?? null, note: data.note ?? null }, select: card });
  });
}

/** Removes the customer; their past orders stay, with the name printed on the receipt. */
export async function deleteCustomer(db: Db, user: AuthUser, id: number): Promise<void> {
  assertPermission(user, "customers.manage");
  const { count } = await db.customer.deleteMany({ where: { id, branchId: user.branchId } });
  if (count === 0) throw new DomainError(CUSTOMER_MISSING);
}
