import Decimal from "decimal.js";
import { Prisma, type KitchenStatus, type ShopSettings } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { assertAnyPermission, assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/check";
import { assertManualAllowed, assertSameCampaignPrice } from "@/server/campaigns/apply";
import { posCampaigns } from "@/server/campaigns/campaigns";
import { campaignUnitDiscount, type Campaign } from "@/server/campaigns/rules";
import { DomainError } from "@/server/errors";
import { moveStock, stockChanges } from "@/server/stock/movements";
import { inTx, money, type Db, type Tx } from "./db";
import { nextInvoiceNo } from "./invoice";
import { modifierGroupArgs, sellableVariantWhere, toMenuGroups } from "./menu";
import { getOpenShift } from "./shifts";
import { chosenModifiers, customisationKey, modifierError, priceWithModifiers, readModifiers, type LineModifier, type MenuModifierGroup } from "./modifiers";
import {
  computeTotals,
  discountPercent,
  PricingError,
  type OrderDiscount,
  type PricingLine,
  type PricingOrderType,
  type PricingSettings,
  type Totals,
} from "./pricing";
import {
  cancelOrderInput,
  cartItemsInput,
  CUSTOMER_NOT_FOUND,
  idSchema,
  OPEN_SHIFT_FIRST,
  ORDER_CLOSED,
  ORDER_STATUS_BACKWARDS,
  isBackwardStatus,
  ORDER_NOT_FOUND,
  REQUEST_KEY_REUSED,
  requestKeySchema,
  orderDetailsInput,
  orderStatusInput,
  placeOrderInput,
  TABLE_NOT_FOUND,
  updateItemInput,
  type CancelOrderInput,
  type CartItemInput,
  type OpenOrderStatus,
  type OrderDetailsData,
  type OrderDetailsInput,
  type OrderTypeKey,
  type PlaceOrderInput,
  type UpdateItemInput,
} from "./schemas";

/* ------------------------------------------------------------------ types */

export type OrderLineView = {
  id: number;
  productId: number | null;
  variantId: number | null;
  productName: string;
  variantName: string;
  categoryId: number | null;
  categoryName: string | null;
  countsPieces: boolean;
  piecesPerUnit: number;
  unitPrice: string;
  quantity: number;
  itemDiscountAmount: string;
  /** Campaign discount per unit, and for the whole line. */
  campaignUnitDiscount: string;
  campaignDiscountAmount: string;
  lineTotal: string;
  modifiers: LineModifier[];
  note: string | null;
  kitchenSentAt: Date | null;
  kitchenDoneAt: Date | null;
};

export type OrderPaymentView = {
  id: number;
  method: string;
  amount: string;
  reference: string | null;
  receivedAt: Date;
  receivedByName: string | null;
};

export type OrderView = {
  id: number;
  branchId: number;
  invoiceNo: string;
  orderType: OrderTypeKey;
  tableId: number | null;
  tableNo: string | null;
  customerId: number | null;
  customerName: string | null;
  customerPhone: string | null;
  deliveryAddress: string | null;
  note: string | null;
  status: string;
  kitchenStatus: KitchenStatus;
  paymentStatus: string;
  cashierId: number;
  cashierName: string;
  createdAt: Date;
  completedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  items: OrderLineView[];
  /** Σ unitPrice × qty (before any discount), as stored in `Order.subtotal`. */
  subtotal: string;
  itemDiscountTotal: string;
  orderDiscountType: "NONE" | "PERCENT" | "FIXED";
  orderDiscountValue: string;
  orderDiscountAmount: string;
  taxRate: string;
  taxAmount: string;
  /** Packaging (takeaway, delivery), service charge (dine-in) and delivery fee. */
  packagingCharge: string;
  serviceCharge: string;
  deliveryCharge: string;
  roundingAdjustment: string;
  total: string;
  paidAmount: string;
  changeAmount: string;
  payments: OrderPaymentView[];
};

export type OpenOrderCard = {
  id: number;
  invoiceNo: string;
  orderType: OrderTypeKey;
  tableId: number | null;
  tableNo: string | null;
  customerName: string | null;
  status: string;
  total: string;
  /** Σ quantity over the lines. */
  itemCount: number;
  createdAt: Date;
  cashierName: string;
};

/* ---------------------------------------------------------------- helpers */

const OPEN_STATUSES = ["PENDING", "PREPARING", "READY", "SERVED"] as const;

const viewInclude = {
  items: { orderBy: { id: "asc" } },
  payments: { orderBy: { id: "asc" }, include: { receivedBy: { select: { name: true } } } },
  cashier: { select: { name: true } },
} satisfies Prisma.OrderInclude;

type OrderWithView = Prisma.OrderGetPayload<{ include: typeof viewInclude }>;

function toView(o: OrderWithView): OrderView {
  return {
    id: o.id,
    branchId: o.branchId,
    invoiceNo: o.invoiceNo,
    orderType: o.orderType,
    tableId: o.tableId,
    tableNo: o.tableNo,
    customerId: o.customerId,
    customerName: o.customerName,
    customerPhone: o.customerPhone,
    deliveryAddress: o.deliveryAddress,
    note: o.note,
    status: o.status,
    kitchenStatus: o.kitchenStatus,
    paymentStatus: o.paymentStatus,
    cashierId: o.cashierId,
    cashierName: o.cashier.name,
    createdAt: o.createdAt,
    completedAt: o.completedAt,
    cancelledAt: o.cancelledAt,
    cancelReason: o.cancelReason,
    items: o.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      variantId: i.variantId,
      productName: i.productName,
      variantName: i.variantName,
      categoryId: i.categoryId,
      categoryName: i.categoryName,
      countsPieces: i.countsPieces,
      piecesPerUnit: i.piecesPerUnit,
      unitPrice: money(i.unitPrice),
      quantity: i.quantity,
      itemDiscountAmount: money(i.itemDiscountAmount),
      campaignUnitDiscount: money(i.campaignUnitDiscount),
      campaignDiscountAmount: new Decimal(money(i.campaignUnitDiscount)).mul(i.quantity).toFixed(2),
      lineTotal: money(i.lineTotal),
      modifiers: readModifiers(i.modifiers),
      note: i.note,
      kitchenSentAt: i.kitchenSentAt,
      kitchenDoneAt: i.kitchenDoneAt,
    })),
    subtotal: money(o.subtotal),
    itemDiscountTotal: money(o.itemDiscountTotal),
    orderDiscountType: o.orderDiscountType,
    orderDiscountValue: money(o.orderDiscountValue),
    orderDiscountAmount: money(o.orderDiscountAmount),
    taxRate: money(o.taxRate),
    taxAmount: money(o.taxAmount),
    packagingCharge: money(o.packagingCharge),
    serviceCharge: money(o.serviceCharge),
    deliveryCharge: money(o.deliveryCharge),
    roundingAdjustment: money(o.roundingAdjustment),
    total: money(o.total),
    paidAmount: money(o.paidAmount),
    changeAmount: money(o.changeAmount),
    payments: o.payments.map((p) => ({
      id: p.id,
      method: p.method,
      amount: money(p.amount),
      reference: p.reference,
      receivedAt: p.receivedAt,
      receivedByName: p.receivedBy?.name ?? null,
    })),
  };
}

/** Full view of an order (no branch check — callers have already scoped it). */
export async function readOrderView(db: Db, id: number): Promise<OrderView> {
  return toView(await db.order.findUniqueOrThrow({ where: { id }, include: viewInclude }));
}

export async function loadSettings(db: Db, branchId: number): Promise<ShopSettings> {
  const s = await db.shopSettings.findUnique({ where: { branchId } });
  if (!s) throw new DomainError("Shop settings are missing for this branch");
  return s;
}

/** `deliveryCharge` is the fee agreed for one order; without it the shop's usual fee applies. */
export function pricingSettingsOf(s: ShopSettings, deliveryCharge?: string): PricingSettings {
  const step = s.totalRounding === 1 || s.totalRounding === 5 ? s.totalRounding : 0;
  return {
    taxEnabled: s.taxEnabled,
    taxRate: s.taxRate.toString(),
    taxInclusive: s.taxInclusive,
    totalRounding: step,
    takeawayChargePerItem: s.takeawayChargePerItem.toFixed(2),
    serviceChargeRate: s.serviceChargeRate.toFixed(2),
    deliveryCharge: deliveryCharge ?? s.deliveryCharge.toFixed(2),
  };
}

/** computeTotals with PricingError mapped to a user-facing DomainError. */
export function totalsOrThrow(
  lines: PricingLine[],
  discount: OrderDiscount,
  s: ShopSettings,
  orderType: PricingOrderType = "DINE_IN",
  deliveryCharge?: string,
): Totals {
  try {
    return computeTotals(lines, discount, pricingSettingsOf(s, deliveryCharge), orderType);
  } catch (e) {
    if (e instanceof PricingError) {
      throw new DomainError(e.message, /discount/i.test(e.message) ? "discount" : undefined);
    }
    throw e;
  }
}

/** Order-level totals columns derived from `Totals` (`subtotal` stores the gross Σ unitPrice × qty). */
export function totalsData(t: Totals, s: ShopSettings) {
  return {
    subtotal: t.grossTotal,
    itemDiscountTotal: t.itemDiscountTotal,
    campaignDiscountTotal: t.campaignDiscountTotal,
    orderDiscountAmount: t.orderDiscountAmount,
    taxRate: s.taxEnabled ? s.taxRate.toString() : "0",
    taxAmount: t.taxAmount,
    packagingCharge: t.packagingCharge,
    serviceCharge: t.serviceCharge,
    deliveryCharge: t.deliveryCharge,
    roundingAdjustment: t.roundingAdjustment,
    total: t.total,
  };
}

/** The acting user's own discount limit: Employee.maxDiscountPercent (0 without an active one). */
export async function discountLimitFor(db: Db, userId: number): Promise<Decimal> {
  const emp = await db.employee.findFirst({
    where: { userId, deletedAt: null, isActive: true },
    select: { maxDiscountPercent: true },
  });
  return emp ? new Decimal(emp.maxDiscountPercent.toString()) : new Decimal(0);
}

export function assertWithinLimit(percent: Decimal, limit: Decimal): void {
  if (percent.gt(limit)) throw new DomainError(`Your discount limit is ${limit.toDecimalPlaces(2).toString()}%`, "discount");
}

/**
 * Limit that applies at payment. A payer who does not raise the order's discount
 * may collect one that whoever placed the order was allowed to give; raising it
 * needs the payer's own limit.
 */
export function paymentLimit(a: { payer: Decimal; creator: Decimal; percent: Decimal; stored: Decimal; changed: boolean }): Decimal {
  const raised = a.changed && a.percent.gt(a.stored.plus(PERCENT_TOLERANCE));
  return raised ? a.payer : Decimal.max(a.payer, a.creator);
}

/**
 * Discount rules at place/edit time:
 * - only checked when a discount input changes (a new/changed item discount or
 *   an order discount); adding/removing plain items or editing quantity
 *   keeps the stored discount even if rounding nudges the effective percent;
 * - a non-zero discount needs `pos.discount`;
 * - when the effective percent rises by more than 0.01pp, it must stay within the
 *   user's limit.
 * Lowering an existing discount is always allowed.
 */
async function checkDiscount(
  tx: Tx,
  user: AuthUser,
  totals: Totals,
  opts: { previousPercent: Decimal; setsDiscount: boolean },
) {
  if (!opts.setsDiscount) return;
  const pct = new Decimal(discountPercent(totals));
  if (pct.gt(0) && !hasPermission(user, "pos.discount")) {
    throw new ForbiddenError("You are not allowed to give discounts");
  }
  // Tolerance: stored and recomputed percents are both rounded to 2dp.
  if (!pct.gt(opts.previousPercent.plus(PERCENT_TOLERANCE))) return;
  const now = new Date();
  assertManualAllowed(await posCampaigns(tx, user.branchId, now), now, opts.previousPercent, pct);
  assertWithinLimit(pct, await discountLimitFor(tx, user.id));
}

export const PERCENT_TOLERANCE = new Decimal("0.01");

const isNonZero = (v: string | undefined) => v !== undefined && !new Decimal(v).isZero();

/** Effective discount percent of an order from its stored totals. */
export function storedPercent(o: {
  subtotal: Prisma.Decimal;
  itemDiscountTotal: Prisma.Decimal;
  campaignDiscountTotal: Prisma.Decimal;
  orderDiscountAmount: Prisma.Decimal;
}) {
  const gross = new Decimal(o.subtotal.toString()).minus(o.campaignDiscountTotal.toString());
  if (gross.isZero()) return new Decimal(0);
  return new Decimal(o.itemDiscountTotal.toString()).minus(o.campaignDiscountTotal.toString()).plus(o.orderDiscountAmount.toString()).div(gross).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

function isClosed(o: { status: string; paymentStatus: string }) {
  return o.paymentStatus !== "UNPAID" || !(OPEN_STATUSES as readonly string[]).includes(o.status);
}

/**
 * Locks the order row (`SELECT … FOR UPDATE`) and returns it with its items.
 * Orders of other branches are "not found"; paid/cancelled ones are closed.
 */
export async function lockOrder(tx: Tx, user: AuthUser, orderId: number, opts: { allowClosed?: boolean } = {}) {
  const parsed = idSchema.safeParse(orderId);
  if (!parsed.success) throw new DomainError(ORDER_NOT_FOUND);
  const id = parsed.data;
  await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${id} FOR UPDATE`;
  const order = await tx.order.findUnique({ where: { id }, include: { items: { orderBy: { id: "asc" } } } });
  if (!order || order.branchId !== user.branchId) throw new DomainError(ORDER_NOT_FOUND);
  if (!opts.allowClosed && isClosed(order)) throw new DomainError(ORDER_CLOSED);
  return order;
}

/** Re-prices an order from its stored lines with current settings and persists line + order totals. */
async function recalc(
  tx: Tx,
  order: {
    id: number;
    orderType: PricingOrderType;
    orderDiscountType: "NONE" | "PERCENT" | "FIXED";
    orderDiscountValue: Prisma.Decimal;
    deliveryCharge: Prisma.Decimal;
  },
  s: ShopSettings,
): Promise<Totals> {
  const items = await tx.orderItem.findMany({ where: { orderId: order.id }, orderBy: { id: "asc" } });
  const totals = totalsOrThrow(
    items.map((i) => ({ unitPrice: money(i.unitPrice), quantity: i.quantity, itemDiscount: money(i.itemDiscountAmount), campaignUnitDiscount: money(i.campaignUnitDiscount) })),
    { type: order.orderDiscountType, value: money(order.orderDiscountValue) },
    s,
    order.orderType,
    money(order.deliveryCharge),
  );
  for (const [k, i] of items.entries()) {
    if (money(i.lineTotal) !== totals.lines[k].lineTotal) {
      await tx.orderItem.update({ where: { id: i.id }, data: { lineTotal: totals.lines[k].lineTotal } });
    }
  }
  await tx.order.update({ where: { id: order.id }, data: totalsData(totals, s) });
  return totals;
}

type Snapshot = {
  productId: number;
  variantId: number;
  productName: string;
  variantName: string;
  categoryId: number;
  categoryName: string;
  countsPieces: boolean;
  piecesPerUnit: number;
  /** Size price, without add-ons. */
  unitPrice: string;
  modifierGroups: MenuModifierGroup[];
};

/** Current DB snapshot per requested variant; unsellable ones are rejected by name. */
async function sellableSnapshots(tx: Tx, variantIds: number[]): Promise<Map<number, Snapshot>> {
  const ids = [...new Set(variantIds)];
  const rows = await tx.productVariant.findMany({
    where: { id: { in: ids }, ...sellableVariantWhere },
    include: { product: { include: { category: true, modifierGroups: modifierGroupArgs } } },
  });
  const found = new Map(
    rows.map((v) => [
      v.id,
      {
        productId: v.productId,
        variantId: v.id,
        productName: v.product.name,
        variantName: v.name,
        categoryId: v.product.categoryId,
        categoryName: v.product.category.name,
        countsPieces: v.product.countsPieces,
        piecesPerUnit: v.piecesPerUnit,
        unitPrice: money(v.price),
        modifierGroups: toMenuGroups(v.product.modifierGroups),
      },
    ]),
  );
  const missing = ids.find((id) => !found.has(id));
  if (missing !== undefined) {
    const v = await tx.productVariant.findUnique({ where: { id: missing }, include: { product: true } });
    throw new DomainError(
      v ? `${v.product.name} (${v.name}) is no longer available` : "An item in the order is no longer available",
      "items",
    );
  }
  return found;
}

type NewLine = Omit<Snapshot, "modifierGroups"> & {
  quantity: number;
  itemDiscount: string;
  campaignUnitDiscount: string;
  modifiers: LineModifier[];
  note: string | null;
};

/**
 * Mergeable = no item discount; merges same variant, add-ons, note and unit
 * price, up to 99, and never into a line already sent to the kitchen.
 */
function mergeInto(
  lines: {
    variantId: number | null;
    itemDiscount: string;
    unitPrice: string;
    campaignUnitDiscount: string;
    quantity: number;
    modifiers: LineModifier[];
    note: string | null;
    kitchenSentAt?: Date | null;
  }[],
  add: NewLine,
): boolean {
  if (isNonZero(add.itemDiscount)) return false;
  const custom = customisationKey(add.modifiers, add.note);
  const target = lines.find(
    (l) =>
      !l.kitchenSentAt &&
      l.variantId === add.variantId &&
      !isNonZero(l.itemDiscount) &&
      l.unitPrice === add.unitPrice &&
      l.campaignUnitDiscount === add.campaignUnitDiscount &&
      customisationKey(l.modifiers, l.note) === custom &&
      l.quantity + add.quantity <= 99,
  );
  if (!target) return false;
  target.quantity += add.quantity;
  return true;
}

function toNewLines(
  items: ReturnType<typeof cartItemsInput.parse>,
  snaps: Map<number, Snapshot>,
  campaigns: Campaign[],
  now: Date,
): NewLine[] {
  return items.map((it) => {
    const { modifierGroups, ...snap } = snaps.get(it.variantId)!;
    const chosen = it.modifierIds ?? [];
    const problem = modifierError(modifierGroups, chosen);
    if (problem) throw new DomainError(`${snap.productName}: ${problem}`, "items");
    const modifiers = chosenModifiers(modifierGroups, chosen);
    const unitPrice = priceWithModifiers(snap.unitPrice, modifiers);
    return {
      ...snap,
      unitPrice,
      quantity: it.quantity,
      itemDiscount: it.itemDiscount ?? "0",
      campaignUnitDiscount: campaignUnitDiscount(campaigns, snap.productId, unitPrice, now),
      modifiers,
      note: it.note ?? null,
    };
  });
}

/** Stored form of the chosen add-ons (null = none). */
const modifiersJson = (m: LineModifier[]) => (m.length ? (m as Prisma.InputJsonValue) : Prisma.DbNull);

/**
 * Order columns for the type, table, customer and delivery details. The table
 * must be an active one of this branch and the customer must be on file; their
 * names are copied onto the order so its history survives later edits.
 */
async function resolveDetails(tx: Tx, user: AuthUser, d: OrderDetailsData, s: ShopSettings) {
  let tableId: number | null = null;
  let tableNo: string | null = null;
  if (d.orderType === "DINE_IN") {
    tableNo = d.tableNo ?? null;
    if (d.tableId) {
      const table = await tx.diningTable.findFirst({ where: { id: d.tableId, branchId: user.branchId, isActive: true } });
      if (!table) throw new DomainError(TABLE_NOT_FOUND, "tableId");
      tableId = table.id;
      tableNo = table.name;
    }
  }
  const customer = d.customerId ? await tx.customer.findFirst({ where: { id: d.customerId, branchId: user.branchId } }) : null;
  if (d.customerId && !customer) throw new DomainError(CUSTOMER_NOT_FOUND, "customerId");
  const delivery = d.orderType === "DELIVERY";
  return {
    orderType: d.orderType,
    tableId,
    tableNo,
    customerId: customer?.id ?? null,
    customerName: d.customerName ?? customer?.name ?? null,
    customerPhone: d.customerPhone ?? customer?.phone ?? null,
    deliveryAddress: delivery ? (d.deliveryAddress ?? null) : null,
    deliveryCharge: delivery ? (d.deliveryCharge ?? money(s.deliveryCharge)) : "0.00",
    note: d.note ?? null,
  };
}

export function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

export function isRetryableTxError(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034") return true;
  const msg = e instanceof Error ? e.message : "";
  return /deadlock|1213|try restarting transaction/i.test(msg);
}

/* --------------------------------------------------------------- services */

/**
 * Places an unpaid order. Idempotent by `idempotencyKey`: a repeat (or a
 * concurrent duplicate) returns the existing order unchanged, before any validation.
 */
export async function placeOrder(db: Db, user: AuthUser, input: PlaceOrderInput, now = new Date()): Promise<OrderView> {
  assertPermission(user, "pos.sell");
  const findExisting = async () => {
    const key = (input as { idempotencyKey?: unknown })?.idempotencyKey;
    if (typeof key !== "string") return null;
    const o = await db.order.findUnique({ where: { idempotencyKey: key }, include: viewInclude });
    if (o && o.branchId !== user.branchId) throw new DomainError(ORDER_NOT_FOUND);
    return o ? toView(o) : null;
  };
  const existing = await findExisting();
  if (existing) return existing;

  const data = placeOrderInput.parse(input);
  const discount: OrderDiscount = data.orderDiscount ?? { type: "NONE", value: "0" };

  const run = () =>
    inTx(db, async (tx) => {
      const s = await loadSettings(tx, user.branchId);
      if (s.requireRegisterSession && !(await getOpenShift(tx, user))) throw new DomainError(OPEN_SHIFT_FIRST);
      const details = await resolveDetails(tx, user, data, s);
      const snaps = await sellableSnapshots(
        tx,
        data.items.map((i) => i.variantId),
      );
      const lines: NewLine[] = [];
      const campaigns = await posCampaigns(tx, user.branchId, now);
      for (const l of toNewLines(data.items, snaps, campaigns, now)) if (!mergeInto(lines, l)) lines.push(l);

      const totals = totalsOrThrow(
        lines.map((l) => ({
          unitPrice: l.unitPrice,
          quantity: l.quantity,
          itemDiscount: l.itemDiscount,
          campaignUnitDiscount: l.campaignUnitDiscount,
        })),
        discount,
        s,
        data.orderType,
        details.deliveryCharge,
      );
      await checkDiscount(tx, user, totals, {
        previousPercent: new Decimal(0),
        setsDiscount: discount.type !== "NONE" || lines.some((l) => isNonZero(l.itemDiscount)),
      });

      const invoiceNo = await nextInvoiceNo(tx, user.branchId, now);
      const created = await tx.order.create({
        data: {
          branchId: user.branchId,
          invoiceNo,
          idempotencyKey: data.idempotencyKey,
          cashierId: user.id,
          status: "PENDING",
          paymentStatus: "UNPAID",
          ...details,
          orderDiscountType: discount.type,
          orderDiscountValue: discount.type === "NONE" ? "0" : discount.value,
          ...totalsData(totals, s),
          createdAt: now,
          items: {
            create: lines.map((l, k) => ({
              productId: l.productId,
              variantId: l.variantId,
              productName: l.productName,
              variantName: l.variantName,
              categoryId: l.categoryId,
              categoryName: l.categoryName,
              countsPieces: l.countsPieces,
              piecesPerUnit: l.piecesPerUnit,
              unitPrice: l.unitPrice,
              quantity: l.quantity,
              itemDiscountAmount: totals.lines[k].itemDiscount,
              campaignUnitDiscount: l.campaignUnitDiscount,
              lineTotal: totals.lines[k].lineTotal,
              modifiers: modifiersJson(l.modifiers),
              note: l.note,
              createdAt: now,
            })),
          },
        },
        include: viewInclude,
      });
      await moveStock(tx, { branchId: user.branchId, userId: user.id, type: "SALE", changes: stockChanges(lines, -1), orderId: created.id, now });
      return toView(created);
    });

  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      if (isUniqueViolation(e)) {
        const raced = await findExisting();
        if (raced) return raced;
      }
      // Retry only transactions we own: inside a caller's Tx the transaction is already aborted.
      if (attempt < 3 && "$transaction" in db && isRetryableTxError(e)) continue;
      throw e;
    }
  }
}

const ADD_ITEMS_ACTION = "order.items_add";

/**
 * Adds items to an open unpaid order (merging plain repeats into an existing line).
 * Idempotent by the optional `requestKey`: a key already applied to this order
 * returns the order unchanged (even if it has been paid/closed since); a key
 * used for another order is refused.
 */
export async function addItems(
  db: Db,
  user: AuthUser,
  orderId: number,
  items: CartItemInput[],
  requestKey?: string,
): Promise<OrderView> {
  assertPermission(user, "pos.sell");
  const key = requestKeySchema.optional().parse(requestKey);
  const data = cartItemsInput.parse(items);
  try {
    return await addItemsTx(db, user, orderId, data, key);
  } catch (e) {
    // Two concurrent requests with the same key: the loser re-reads the winner's result.
    if (key && isUniqueViolation(e)) {
      const applied = await db.orderRequest.findUnique({ where: { key } });
      if (applied && applied.orderId === orderId) {
        const view = await getOrder(db, user, orderId);
        if (view) return view;
      }
      if (applied) throw new DomainError(REQUEST_KEY_REUSED);
    }
    throw e;
  }
}

async function addItemsTx(
  db: Db,
  user: AuthUser,
  orderId: number,
  data: ReturnType<typeof cartItemsInput.parse>,
  key: string | undefined,
): Promise<OrderView> {
  return inTx(db, async (tx) => {
    const order = await lockOrder(tx, user, orderId, { allowClosed: key !== undefined });
    if (key !== undefined) {
      const applied = await tx.orderRequest.findUnique({ where: { key } });
      if (applied) {
        if (applied.orderId !== order.id) throw new DomainError(REQUEST_KEY_REUSED);
        return readOrderView(tx, order.id);
      }
      if (isClosed(order)) throw new DomainError(ORDER_CLOSED);
      await tx.orderRequest.create({ data: { key, orderId: order.id, action: ADD_ITEMS_ACTION } });
    }
    const s = await loadSettings(tx, user.branchId);
    const snaps = await sellableSnapshots(
      tx,
      data.map((i) => i.variantId),
    );
    const existing = order.items.map((i) => ({
      id: i.id,
      variantId: i.variantId,
      itemDiscount: money(i.itemDiscountAmount),
      unitPrice: money(i.unitPrice),
      campaignUnitDiscount: money(i.campaignUnitDiscount),
      quantity: i.quantity,
      original: i.quantity,
      modifiers: readModifiers(i.modifiers),
      note: i.note,
      kitchenSentAt: i.kitchenSentAt,
    }));
    // Once the kitchen has started, extra portions are new lines: a changed number on a ticket being cooked is easy to miss.
    const mergeable = order.kitchenStatus === "NEW" ? existing : [];
    const fresh: NewLine[] = [];
    const now = new Date();
    const incoming = toNewLines(data, snaps, await posCampaigns(tx, user.branchId, now), now);
    for (const l of incoming) if (!mergeInto(mergeable, l) && !mergeInto(fresh, l)) fresh.push(l);

    for (const l of existing) {
      if (l.quantity !== l.original) await tx.orderItem.update({ where: { id: l.id }, data: { quantity: l.quantity } });
    }
    for (const l of fresh) {
      await tx.orderItem.create({
        data: {
          orderId: order.id,
          productId: l.productId,
          variantId: l.variantId,
          productName: l.productName,
          variantName: l.variantName,
          categoryId: l.categoryId,
          categoryName: l.categoryName,
          countsPieces: l.countsPieces,
          piecesPerUnit: l.piecesPerUnit,
          unitPrice: l.unitPrice,
          quantity: l.quantity,
          itemDiscountAmount: l.itemDiscount,
          campaignUnitDiscount: l.campaignUnitDiscount,
          lineTotal: "0", // set by recalc
          modifiers: modifiersJson(l.modifiers),
          note: l.note,
        },
      });
    }
    await moveStock(tx, { branchId: user.branchId, userId: user.id, type: "SALE", changes: stockChanges(incoming, -1), orderId: order.id, now });
    await backToKitchen(tx, order);
    const totals = await recalc(tx, order, s);
    await checkDiscount(tx, user, totals, {
      previousPercent: storedPercent(order),
      setsDiscount: incoming.some((l) => isNonZero(l.itemDiscount)),
    });
    return readOrderView(tx, order.id);
  });
}

/** New work on an order the kitchen had finished puts it back on the display. */
async function backToKitchen(tx: Tx, order: { id: number; kitchenStatus: KitchenStatus }): Promise<void> {
  if (order.kitchenStatus === "READY" || order.kitchenStatus === "DONE") {
    await tx.order.update({ where: { id: order.id }, data: { kitchenStatus: "NEW" } });
  }
}

/**
 * Changes the type, table, customer, delivery details or note of an open order
 * (moving tables, "make it takeaway") and re-prices it, since charges depend on
 * the order type.
 */
export async function updateOrderDetails(db: Db, user: AuthUser, orderId: number, input: OrderDetailsInput): Promise<OrderView> {
  assertPermission(user, "pos.sell");
  const data = orderDetailsInput.parse(input);
  return inTx(db, async (tx) => {
    const order = await lockOrder(tx, user, orderId);
    const s = await loadSettings(tx, user.branchId);
    const details = await resolveDetails(tx, user, data, s);
    const updated = await tx.order.update({ where: { id: order.id }, data: details });
    await recalc(tx, updated, s);
    return readOrderView(tx, order.id);
  });
}

/**
 * Taking an item off (or lowering its quantity) on an open order needs `orders.modify`,
 * except that the cashier who sells may fix a PENDING order (nothing is paid and the
 * kitchen has not started). Once it is preparing or later, a manager must do it.
 */
function assertCanReduce(user: AuthUser, status: string): void {
  if (hasPermission(user, "orders.modify")) return;
  if (hasPermission(user, "pos.sell") && status === "PENDING") return;
  throw new ForbiddenError();
}

/** Changes a line's quantity or item discount. Decreasing quantity: see assertCanReduce. */
export async function updateItem(
  db: Db,
  user: AuthUser,
  orderId: number,
  itemId: number,
  input: UpdateItemInput,
): Promise<OrderView> {
  assertPermission(user, "pos.sell");
  const data = updateItemInput.parse(input);
  return inTx(db, async (tx) => {
    const order = await lockOrder(tx, user, orderId);
    const item = order.items.find((i) => i.id === itemId);
    if (!item) throw new DomainError("Item not found");
    if (data.quantity !== undefined && data.quantity < item.quantity) assertCanReduce(user, order.status);
    if (data.quantity !== undefined && data.quantity > item.quantity) {
      // Selling more of it: the item must still be sellable (the line keeps its snapshot price).
      if (item.variantId === null) {
        throw new DomainError(`${item.productName} (${item.variantName}) is no longer available`, "items");
      }
      await sellableSnapshots(tx, [item.variantId]);
      const now = new Date();
      assertSameCampaignPrice(
        { productId: item.productId, unitPrice: money(item.unitPrice), campaignUnitDiscount: money(item.campaignUnitDiscount) },
        await posCampaigns(tx, user.branchId, now),
        now,
      );
    }
    const s = await loadSettings(tx, user.branchId);

    const before = { quantity: item.quantity, itemDiscount: money(item.itemDiscountAmount) };
    const after = {
      quantity: data.quantity ?? item.quantity,
      itemDiscount: data.itemDiscount === undefined ? before.itemDiscount : new Decimal(data.itemDiscount).toFixed(2),
    };
    await tx.orderItem.update({
      where: { id: item.id },
      data: {
        quantity: after.quantity,
        itemDiscountAmount: after.itemDiscount,
        ...(after.quantity > before.quantity ? { kitchenDoneAt: null } : {}),
      },
    });
    const added = after.quantity - before.quantity;
    if (added !== 0) {
      const changes = stockChanges([{ variantId: item.variantId, quantity: added }], -1);
      await moveStock(tx, { branchId: user.branchId, userId: user.id, type: added > 0 ? "SALE" : "RETURN", changes, orderId: order.id });
    }
    if (added > 0) await backToKitchen(tx, order);
    const totals = await recalc(tx, order, s);
    await checkDiscount(tx, user, totals, {
      previousPercent: storedPercent(order),
      setsDiscount: after.itemDiscount !== before.itemDiscount && isNonZero(after.itemDiscount),
    });
    return readOrderView(tx, order.id);
  });
}

/** Removes a placed line (`orders.modify`, or the cashier on a PENDING order); the last line cannot be removed — cancel the order instead. */
export async function removeItem(db: Db, user: AuthUser, orderId: number, itemId: number): Promise<OrderView> {
  assertAnyPermission(user, ["orders.modify", "pos.sell"]);
  return inTx(db, async (tx) => {
    const order = await lockOrder(tx, user, orderId);
    assertCanReduce(user, order.status);
    const item = order.items.find((i) => i.id === itemId);
    if (!item) throw new DomainError("Item not found");
    if (order.items.length <= 1) {
      throw new DomainError("An order needs at least one item. Cancel the order instead.");
    }
    const s = await loadSettings(tx, user.branchId);
    await tx.orderItem.delete({ where: { id: item.id } });
    await moveStock(tx, { branchId: user.branchId, userId: user.id, type: "RETURN", changes: stockChanges([item], 1), orderId: order.id });
    const totals = await recalc(tx, order, s);
    await checkDiscount(tx, user, totals, { previousPercent: storedPercent(order), setsDiscount: false });
    return readOrderView(tx, order.id);
  });
}

/** What a status set at the till means for the kitchen display. */
const KITCHEN_OF: Record<OpenOrderStatus, KitchenStatus> = { PENDING: "NEW", PREPARING: "PREPARING", READY: "READY", SERVED: "DONE" };

/** Kitchen/service progress of an open order. */
export async function setOrderStatus(db: Db, user: AuthUser, orderId: number, status: OpenOrderStatus): Promise<OrderView> {
  assertPermission(user, "pos.sell");
  const next = orderStatusInput.parse(status);
  return inTx(db, async (tx) => {
    const order = await lockOrder(tx, user, orderId);
    if (isBackwardStatus(order.status, next)) throw new DomainError(ORDER_STATUS_BACKWARDS);
    if (order.status !== next) {
      await tx.order.update({ where: { id: order.id }, data: { status: next, kitchenStatus: KITCHEN_OF[next] } });
    }
    return readOrderView(tx, order.id);
  });
}

/**
 * Cancels an unpaid order. A PENDING order (the kitchen has not started) is deleted
 * outright, by the cashier who sells or by a manager; the returned view is the order
 * as it was, marked CANCELLED. Once it is preparing or later it is kept as CANCELLED
 * with the reason, and that needs `orders.cancel`.
 */
export async function cancelOrder(
  db: Db,
  user: AuthUser,
  orderId: number,
  input: CancelOrderInput,
  now = new Date(),
): Promise<OrderView> {
  assertAnyPermission(user, ["orders.cancel", "pos.sell"]);
  const data = cancelOrderInput.parse(input);
  return inTx(db, async (tx) => {
    const order = await lockOrder(tx, user, orderId);
    if (order.status !== "PENDING") assertPermission(user, "orders.cancel");
    await moveStock(tx, { branchId: user.branchId, userId: user.id, type: "RETURN", changes: stockChanges(order.items, 1), orderId: order.id, now });
    if (order.status === "PENDING") {
      const before = await readOrderView(tx, order.id);
      // Kitchen tickets of the order are removed with it; items cascade.
      await tx.printJob.deleteMany({ where: { orderId: order.id } });
      await tx.order.delete({ where: { id: order.id } });
      return { ...before, status: "CANCELLED" };
    }
    await tx.order.update({
      where: { id: order.id },
      data: { status: "CANCELLED", cancelledAt: now, cancelledById: user.id, cancelReason: data.reason || null },
    });
    return readOrderView(tx, order.id);
  });
}

/** Unpaid, not-cancelled orders of the user's branch, oldest first. */
export async function listOpenOrders(db: Db, user: AuthUser): Promise<OpenOrderCard[]> {
  assertPermission(user, "pos.sell");
  const rows = await db.order.findMany({
    where: { branchId: user.branchId, paymentStatus: "UNPAID", status: { in: [...OPEN_STATUSES] } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: { items: { select: { quantity: true } }, cashier: { select: { name: true } } },
  });
  return rows.map((o) => ({
    id: o.id,
    invoiceNo: o.invoiceNo,
    orderType: o.orderType,
    tableId: o.tableId,
    tableNo: o.tableNo,
    customerName: o.customerName,
    status: o.status,
    total: money(o.total),
    itemCount: o.items.reduce((n, i) => n + i.quantity, 0),
    createdAt: o.createdAt,
    cashierName: o.cashier.name,
  }));
}

/** An order of the user's branch (any state), or null. */
export async function getOrder(db: Db, user: AuthUser, id: number): Promise<OrderView | null> {
  assertAnyPermission(user, ["pos.sell", "orders.view_all"]);
  if (!Number.isInteger(id) || id <= 0) return null;
  const o = await db.order.findFirst({ where: { id, branchId: user.branchId }, include: viewInclude });
  return o ? toView(o) : null;
}
