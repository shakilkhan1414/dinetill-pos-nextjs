import dayjs from "dayjs";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import Decimal from "decimal.js";
import type { Prisma } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { DHAKA_TZ } from "@/lib/dates";
import { assertPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { inTx, type Db } from "@/server/pos/db";
import { getOpenShift } from "@/server/pos/shifts";
import { isUniqueViolation } from "@/server/pos/orders";
import {
  createPurchaseInput,
  lineTotalOf,
  PURCHASE_DATE_FUTURE,
  PURCHASE_NOT_FOUND,
  purchaseListFilter,
  type CreatePurchaseInput,
  type PurchaseListFilter,
} from "./schemas";

dayjs.extend(utc);
dayjs.extend(timezone);

/**
 * Purchases: ingredients bought for the shop (onion, oil, sauce, chicken …) as
 * plain item lines, no suppliers and no stock. They are counted in profit & loss
 * on the purchase date, next to expenses (rent, salary, gas …). A cash purchase made while
 * the day is open is taken out of the drawer (CASH_PURCHASE on the open shift), so the
 * end-of-day expected cash is right. Every service
 * asserts `purchases.manage`, is scoped to the user's branch and audits its
 * mutation in the same transaction.
 */

const PERMISSION = "purchases.manage" as const;

const dec = (v: { toString(): string } | null | undefined) => new Decimal(v ? v.toString() : 0);
const todayYmd = (now: Date) => dayjs(now).tz(DHAKA_TZ).format("YYYY-MM-DD");
/** `Purchase.purchaseDate` is a @db.Date: store the calendar day as its UTC midnight. */
const dayDate = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const ymdOf = (d: Date) => d.toISOString().slice(0, 10);

export type PurchaseItemView = { id: number; name: string; quantity: string; unit: string; unitPrice: string; lineTotal: string };
export type PurchaseView = {
  id: number;
  date: string;
  total: string;
  paymentMethod: string;
  note: string | null;
  createdByName: string;
  createdAt: Date;
  items: PurchaseItemView[];
};
export type PurchaseItemTotal = { name: string; unit: string; quantity: string; amount: string };
export type PurchaseList = {
  rows: PurchaseView[];
  total: number;
  totalAmount: string;
  /** What was bought most (by money) across everything matching, top 8. */
  topItems: PurchaseItemTotal[];
};

const viewInclude = {
  createdBy: { select: { name: true } },
  items: { orderBy: { id: "asc" } },
} satisfies Prisma.PurchaseInclude;

type Loaded = Prisma.PurchaseGetPayload<{ include: typeof viewInclude }>;

function toView(p: Loaded): PurchaseView {
  return {
    id: p.id,
    date: ymdOf(p.purchaseDate),
    total: dec(p.total).toFixed(2),
    paymentMethod: p.paymentMethod,
    note: p.note,
    createdByName: p.createdBy.name,
    createdAt: p.createdAt,
    items: p.items.map((i) => ({
      id: i.id,
      name: i.name,
      quantity: dec(i.quantity).toFixed(3).replace(/\.?0+$/, ""),
      unit: i.unit,
      unitPrice: dec(i.unitPrice).toFixed(2),
      lineTotal: dec(i.lineTotal).toFixed(2),
    })),
  };
}

async function findByKey(db: Db, user: AuthUser, key: unknown): Promise<PurchaseView | null> {
  if (typeof key !== "string" || key === "") return null;
  const row = await db.purchase.findFirst({ where: { idempotencyKey: key, branchId: user.branchId }, include: viewInclude });
  return row ? toView(row) : null;
}

/** Records a purchase. Idempotent by `idempotencyKey`: a repeat returns the first purchase unchanged. */
export async function createPurchase(db: Db, user: AuthUser, input: CreatePurchaseInput, now: Date = new Date()): Promise<PurchaseView> {
  assertPermission(user, PERMISSION);
  const existing = await findByKey(db, user, (input as { idempotencyKey?: unknown })?.idempotencyKey);
  if (existing) return existing;

  const data = createPurchaseInput.parse(input);
  if (data.date > todayYmd(now)) throw new DomainError(PURCHASE_DATE_FUTURE, "date");
  const lines = data.items.map((i) => ({ ...i, lineTotal: lineTotalOf(i.quantity, i.unitPrice) }));
  const total = lines.reduce((s, l) => s.plus(l.lineTotal), new Decimal(0));
  if (total.gt("9999999999.99")) throw new DomainError("This purchase total is too large", "items");

  try {
    return await inTx(db, async (tx) => {
      const row = await tx.purchase.create({
        data: {
          branchId: user.branchId,
          purchaseDate: dayDate(data.date),
          total: total.toFixed(2),
          paymentMethod: data.paymentMethod,
          note: data.note ?? null,
          idempotencyKey: data.idempotencyKey,
          createdById: user.id,
          createdAt: now,
          items: {
            create: lines.map((l) => ({ name: l.name, quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice, lineTotal: l.lineTotal.toFixed(2) })),
          },
        },
        include: viewInclude,
      });
      // Cash paid while the day is open comes out of the drawer.
      if (data.paymentMethod === "CASH" && total.gt(0)) {
        const shift = await getOpenShift(tx, user);
        if (shift) {
          await tx.cashRegisterTransaction.create({
            data: { sessionId: shift.id, type: "CASH_PURCHASE", amount: total.toFixed(2), purchaseId: row.id, note: `Purchase #${row.id}`, userId: user.id, createdAt: now },
          });
        }
      }
      return toView(row);
    });
  } catch (e) {
    // A concurrent duplicate submit hit the unique key: replay the first purchase.
    if (isUniqueViolation(e)) {
      const replay = await findByKey(db, user, data.idempotencyKey);
      if (replay) return replay;
    }
    throw e;
  }
}

/** Soft-deletes a purchase (it stops counting in the reports). */
export async function deletePurchase(db: Db, user: AuthUser, id: number, now: Date = new Date()): Promise<void> {
  assertPermission(user, PERMISSION);
  if (!Number.isInteger(id) || id <= 0) throw new DomainError(PURCHASE_NOT_FOUND);
  await inTx(db, async (tx) => {
    const row = await tx.purchase.findFirst({ where: { id, branchId: user.branchId, deletedAt: null }, include: viewInclude });
    if (!row) throw new DomainError(PURCHASE_NOT_FOUND);
    await tx.purchase.update({ where: { id }, data: { deletedAt: now } });
    // Give the cash back to today's drawer; a purchase already counted in a closed day stays (record a deposit instead).
    await tx.cashRegisterTransaction.deleteMany({ where: { purchaseId: id, type: "CASH_PURCHASE", session: { status: "OPEN" } } });
  });
}

function whereOf(user: AuthUser, f: ReturnType<typeof purchaseListFilter.parse>): Prisma.PurchaseWhereInput {
  const date: Prisma.DateTimeFilter = {};
  if (f.from) date.gte = dayDate(f.from);
  if (f.to) date.lte = dayDate(f.to);
  return {
    branchId: user.branchId,
    deletedAt: null,
    ...(f.from || f.to ? { purchaseDate: date } : {}),
    ...(f.search ? { OR: [{ note: { contains: f.search } }, { items: { some: { name: { contains: f.search } } } }] } : {}),
  };
}

/** One page of the branch's live purchases (newest first) with the totals of everything matching. */
export async function listPurchases(db: Db, user: AuthUser, filter: PurchaseListFilter): Promise<PurchaseList> {
  assertPermission(user, PERMISSION);
  const f = purchaseListFilter.parse(filter);
  const where = whereOf(user, f);
  const [total, sum, rows, lines] = await Promise.all([
    db.purchase.count({ where }),
    db.purchase.aggregate({ where, _sum: { total: true } }),
    db.purchase.findMany({
      where,
      orderBy: [{ purchaseDate: "desc" }, { id: "desc" }],
      skip: (f.page - 1) * f.pageSize,
      take: f.pageSize,
      include: viewInclude,
    }),
    db.purchaseItem.groupBy({
      by: ["name", "unit"],
      where: { purchase: where },
      _sum: { quantity: true, lineTotal: true },
    }),
  ]);
  const topItems = lines
    .map((l) => ({ name: l.name, unit: l.unit, quantity: dec(l._sum.quantity).toFixed(3).replace(/\.?0+$/, ""), amount: dec(l._sum.lineTotal).toFixed(2) }))
    .sort((a, b) => new Decimal(b.amount).comparedTo(a.amount) || a.name.localeCompare(b.name))
    .slice(0, 8);
  return { rows: rows.map(toView), total, totalAmount: dec(sum._sum.total).toFixed(2), topItems };
}

/** Distinct item names bought before, most used first — feeds the form's suggestions. */
export async function listPurchaseItemNames(db: Db, user: AuthUser): Promise<{ name: string; unit: string; unitPrice: string }[]> {
  assertPermission(user, PERMISSION);
  const rows = await db.purchaseItem.findMany({
    where: { purchase: { branchId: user.branchId, deletedAt: null } },
    orderBy: { id: "desc" },
    take: 500,
    select: { name: true, unit: true, unitPrice: true },
  });
  const seen = new Map<string, { name: string; unit: string; unitPrice: string }>();
  for (const r of rows) {
    const key = r.name.toLowerCase();
    if (!seen.has(key)) seen.set(key, { name: r.name, unit: r.unit, unitPrice: dec(r.unitPrice).toFixed(2) }); // newest price/unit wins
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 200);
}
