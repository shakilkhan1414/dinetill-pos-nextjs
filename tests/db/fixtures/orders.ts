import { randomUUID } from "node:crypto";
import Decimal from "decimal.js";
import type { OrderStatus, PaymentMethod, PaymentStatus, PrismaClient } from "@/generated/prisma/client";

/**
 * Fixture builder for read-side (analytics) tests: inserts orders directly
 * via Prisma, with snapshot columns copied from the seeded catalog the same
 * way the Phase 3 POS will. Every created id is tracked so `cleanup()` can
 * remove exactly what the test made. Every builder defaults to the seeded
 * MAIN branch; pass `branchId` to target another branch (see `branch()`).
 */

export type FixtureItem = {
  productSlug: string;
  variantName: string;
  quantity: number;
  refundedQty?: number;
  unitCost?: string;
  itemDiscountAmount?: string;
};

export type FixtureOrder = {
  branchId?: number;
  cashierId: number;
  completedAt: Date | null;
  status?: OrderStatus;
  paymentStatus?: PaymentStatus;
  items: FixtureItem[];
  payments?: { method: PaymentMethod; amount: string }[];
  orderDiscountAmount?: string;
  taxRate?: string;
  taxAmount?: string;
};

export function createFixtures(db: PrismaClient) {
  const ids = {
    orders: [] as number[],
    refunds: [] as number[],
    expenses: [] as number[],
    movements: [] as number[],
    sessions: [] as number[],
    inventories: [] as number[],
    ingredients: [] as number[],
    employees: [] as number[],
    registers: [] as number[],
    branches: [] as number[],
  };

  async function mainBranchId(): Promise<number> {
    return (await db.branch.findUniqueOrThrow({ where: { code: "MAIN" } })).id;
  }

  async function userId(username: string): Promise<number> {
    return (await db.user.findUniqueOrThrow({ where: { username } })).id;
  }

  /** A second branch with its own register and a login-less employee. */
  async function branch(code: string) {
    const b = await db.branch.create({ data: { code, name: `Fixture ${code}` } });
    ids.branches.push(b.id);
    const register = await db.cashRegister.create({ data: { branchId: b.id, name: "Fixture counter" } });
    ids.registers.push(register.id);
    const employee = await db.employee.create({ data: { branchId: b.id, name: `Fixture helper ${code}` } });
    ids.employees.push(employee.id);
    return { branchId: b.id, registerId: register.id, employeeId: employee.id };
  }

  async function order(o: FixtureOrder) {
    const branchId = o.branchId ?? (await mainBranchId());
    const items = [];
    let subtotal = new Decimal(0);
    let itemDiscountTotal = new Decimal(0);
    for (const it of o.items) {
      const variant = await db.productVariant.findFirstOrThrow({
        where: { name: it.variantName, product: { slug: it.productSlug } },
        include: { product: { include: { category: true } } },
      });
      const price = new Decimal(variant.price.toString());
      const discount = new Decimal(it.itemDiscountAmount ?? "0");
      const gross = price.mul(it.quantity);
      subtotal = subtotal.add(gross);
      itemDiscountTotal = itemDiscountTotal.add(discount);
      items.push({
        productId: variant.productId,
        variantId: variant.id,
        productName: variant.product.name,
        variantName: variant.name,
        categoryId: variant.product.categoryId,
        categoryName: variant.product.category.name,
        countsPieces: variant.product.countsPieces,
        piecesPerUnit: variant.piecesPerUnit,
        unitPrice: price.toFixed(2),
        unitCost: it.unitCost ?? "0",
        quantity: it.quantity,
        refundedQty: it.refundedQty ?? 0,
        itemDiscountAmount: discount.toFixed(2),
        lineTotal: gross.sub(discount).toFixed(2),
      });
    }
    const orderDiscount = new Decimal(o.orderDiscountAmount ?? "0");
    const tax = new Decimal(o.taxAmount ?? "0");
    const total = subtotal.sub(itemDiscountTotal).sub(orderDiscount).add(tax).toFixed(2);
    const paid = (o.paymentStatus ?? "PAID") !== "UNPAID";
    const created = await db.order.create({
      data: {
        branchId,
        invoiceNo: `T4-${randomUUID().slice(0, 18)}`,
        idempotencyKey: randomUUID(),
        cashierId: o.cashierId,
        status: o.status ?? "COMPLETED",
        paymentStatus: o.paymentStatus ?? "PAID",
        subtotal: subtotal.toFixed(2),
        itemDiscountTotal: itemDiscountTotal.toFixed(2),
        orderDiscountType: orderDiscount.gt(0) ? "FIXED" : "NONE",
        orderDiscountValue: orderDiscount.toFixed(2),
        orderDiscountAmount: orderDiscount.toFixed(2),
        taxRate: o.taxRate ?? "0",
        taxAmount: tax.toFixed(2),
        total,
        paidAmount: paid ? total : "0",
        completedAt: o.completedAt,
        items: { create: items },
        payments: paid
          ? {
              create: (o.payments ?? [{ method: "CASH" as const, amount: total }]).map((p) => ({
                method: p.method,
                amount: p.amount,
                receivedAt: o.completedAt ?? new Date(),
                receivedById: o.cashierId,
              })),
            }
          : undefined,
      },
      include: { items: true },
    });
    ids.orders.push(created.id);
    return created;
  }

  /**
   * A Refund row (no stock/register side effects). `items` optionally adds
   * RefundItems (they cascade with the refund); it does NOT touch
   * OrderItem.refundedQty — set that via FixtureItem.refundedQty.
   */
  async function refund(
    orderId: number,
    amount: string,
    createdAt: Date,
    createdById: number,
    branchId?: number,
    items?: { orderItemId: number; quantity: number; amount: string }[],
  ) {
    const r = await db.refund.create({
      data: {
        branchId: branchId ?? (await mainBranchId()),
        orderId,
        amount,
        method: "CASH",
        reason: "fixture",
        createdById,
        createdAt,
        items: items?.length ? { create: items.map((i) => ({ ...i, createdAt })) } : undefined,
      },
    });
    ids.refunds.push(r.id);
    return r;
  }

  async function expense(
    amount: string,
    date: Date,
    createdById: number,
    opts: { branchId?: number; deletedAt?: Date } = {},
  ) {
    const category = await db.expenseCategory.findFirstOrThrow({ where: { name: "Other" } });
    const e = await db.expense.create({
      data: {
        branchId: opts.branchId ?? (await mainBranchId()),
        categoryId: category.id,
        amount,
        date,
        createdById,
        deletedAt: opts.deletedAt ?? null,
      },
    });
    ids.expenses.push(e.id);
    return e;
  }

  async function openSession(uid: number, openedAt: Date, branchId?: number) {
    const bid = branchId ?? (await mainBranchId());
    const register = await db.cashRegister.findFirstOrThrow({ where: { branchId: bid } });
    const s = await db.cashRegisterSession.create({
      data: { branchId: bid, registerId: register.id, userId: uid, status: "OPEN", openedAt, openingBalance: "0" },
    });
    ids.sessions.push(s.id);
    return s;
  }

  async function cleanup() {
    await db.refund.deleteMany({ where: { id: { in: ids.refunds } } });
    await db.order.deleteMany({ where: { id: { in: ids.orders } } }); // cascades items + payments
    await db.expense.deleteMany({ where: { id: { in: ids.expenses } } });
    await db.cashRegisterSession.deleteMany({ where: { id: { in: ids.sessions } } });
    await db.employee.deleteMany({ where: { id: { in: ids.employees } } });
    await db.cashRegister.deleteMany({ where: { id: { in: ids.registers } } });
    await db.branch.deleteMany({ where: { id: { in: ids.branches } } });
  }

  return {
    ids,
    mainBranchId,
    userId,
    branch,
    order,
    refund,
    expense,
    openSession,
    cleanup,
  };
}
