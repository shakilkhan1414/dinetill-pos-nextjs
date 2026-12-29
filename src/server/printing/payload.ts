import Decimal from "decimal.js";
import type { ShopSettings } from "@/generated/prisma/client";
import type { OrderLineView, OrderView } from "@/server/pos/orders";
import type { RefundView } from "@/server/orders/refunds";
import type { KitchenTicketData, ReceiptData, RefundSlipData } from "@/lib/receipt";

/**
 * Maps an order (and the shop settings) to `@/lib/receipt` data, for the printer
 * and the on-screen preview alike (no DB or Node imports, so the client can use
 * it). Money comes straight from the stored columns; timestamps are UTC ISO
 * strings, printed in Dhaka time.
 */

/** The parts of an order a receipt needs; a not-yet-placed order can be previewed with just these. */
export type ReceiptOrder = Pick<
  OrderView,
  | "invoiceNo"
  | "createdAt"
  | "completedAt"
  | "cashierName"
  | "tableNo"
  | "paymentStatus"
  | "subtotal"
  | "itemDiscountTotal"
  | "orderDiscountAmount"
  | "taxRate"
  | "taxAmount"
  | "roundingAdjustment"
  | "total"
  | "paidAmount"
  | "changeAmount"
> &
  Partial<
    Pick<OrderView, "orderType" | "customerName" | "customerPhone" | "deliveryAddress" | "packagingCharge" | "serviceCharge" | "deliveryCharge">
  > & {
    items: (Pick<OrderLineView, "productName" | "variantName" | "unitPrice" | "quantity" | "itemDiscountAmount" | "lineTotal"> &
      Partial<Pick<OrderLineView, "campaignDiscountAmount" | "modifiers">>)[];
    payments: Pick<OrderView["payments"][number], "method" | "amount" | "receivedByName">[];
  };

const fixed = (s: string) => new Decimal(s).toFixed(2);

export type ReceiptShop = Pick<
  ShopSettings,
  "shopName" | "logo" | "tagline" | "address" | "phone" | "receiptHeader" | "receiptFooter" | "businessInfo" | "currencySymbol" | "taxInclusive"
>;

const iso = (d: Date | string) => new Date(d).toISOString();

/** Receipt (paid) or bill (unpaid → no paid / change / payments). */
export function toReceiptPayload(order: ReceiptOrder, shop: ReceiptShop, opts: { isReprint?: boolean } = {}): ReceiptData {
  const paid = order.paymentStatus !== "UNPAID";
  const at = (paid ? order.completedAt : null) ?? order.createdAt;
  const cashier = (paid ? order.payments[0]?.receivedByName : null) ?? order.cashierName;
  return {
    shop: {
      name: shop.shopName,
      tagline: shop.tagline,
      header: shop.receiptHeader,
      footer: shop.receiptFooter,
      address: shop.address,
      phone: shop.phone,
      businessInfo: shop.businessInfo,
      currencySymbol: shop.currencySymbol,
    },
    invoiceNo: order.invoiceNo,
    issuedAt: iso(at),
    cashierName: cashier,
    orderType: order.orderType ?? "DINE_IN",
    tableNo: order.tableNo,
    customerName: order.customerName ?? null,
    customerPhone: order.customerPhone ?? null,
    deliveryAddress: order.deliveryAddress ?? null,
    items: order.items.map((it) => ({
      name: it.productName,
      variant: it.variantName,
      quantity: it.quantity,
      unitPrice: fixed(it.unitPrice),
      extras: (it.modifiers ?? []).map((m) => m.name),
      lineTotal: fixed(it.lineTotal),
      gross: new Decimal(it.unitPrice).mul(it.quantity).toFixed(2),
      discount: new Decimal(it.itemDiscountAmount).plus(it.campaignDiscountAmount ?? 0).toFixed(2),
    })),
    subtotal: fixed(order.subtotal),
    // Total rounding is not shown as its own row: it is folded into the discount so the receipt still adds up.
    discount: new Decimal(order.itemDiscountTotal).plus(order.orderDiscountAmount).minus(order.roundingAdjustment).toFixed(2),
    tax: fixed(order.taxAmount),
    taxLabel: `${shop.taxInclusive ? "Incl. VAT" : "VAT"} ${new Decimal(order.taxRate).toString()}%`,
    packaging: fixed(order.packagingCharge ?? "0"),
    serviceCharge: fixed(order.serviceCharge ?? "0"),
    deliveryCharge: fixed(order.deliveryCharge ?? "0"),
    total: fixed(order.total),
    paid: paid ? fixed(order.paidAmount) : "0.00",
    change: paid ? fixed(order.changeAmount) : "0.00",
    payments: paid ? order.payments.map((p) => ({ method: p.method, amount: fixed(p.amount) })) : [],
    isBill: !paid,
    isReprint: opts.isReprint || undefined,
  };
}

/** Kitchen ticket for the given lines (no prices). `printedAt` is when the ticket is made. */
export function toKitchenPayload(
  order: OrderView,
  items: Pick<OrderLineView, "productName" | "variantName" | "quantity" | "modifiers" | "note">[],
  printedAt: Date,
  opts: { isReprint?: boolean } = {},
): KitchenTicketData {
  return {
    invoiceNo: order.invoiceNo,
    issuedAt: printedAt.toISOString(),
    orderType: order.orderType,
    tableNo: order.tableNo,
    customerName: order.customerName,
    cashierName: order.cashierName,
    items: items.map((i) => ({ name: i.productName, variant: i.variantName, quantity: i.quantity, extras: i.modifiers.map((m) => m.name), note: i.note })),
    orderNote: order.note,
    isReprint: opts.isReprint || undefined,
  };
}

/** Refund slip for one refund (amounts as stored; staff = who made the refund). */
export function toRefundSlipPayload(refund: RefundView, shop: ReceiptShop): RefundSlipData {
  return {
    shop: {
      name: shop.shopName,
      tagline: shop.tagline,
      header: shop.receiptHeader,
      footer: shop.receiptFooter,
      address: shop.address,
      phone: shop.phone,
      currencySymbol: shop.currencySymbol,
    },
    invoiceNo: refund.invoiceNo,
    refundId: refund.id,
    refundedAt: refund.createdAt.toISOString(),
    staffName: refund.createdByName,
    items: refund.items.map((i) => ({ name: i.productName, variant: i.variantName, quantity: i.quantity, amount: fixed(i.amount) })),
    total: fixed(refund.amount),
    method: refund.method,
    reason: refund.reason,
  };
}
