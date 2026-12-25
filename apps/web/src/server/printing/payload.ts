import Decimal from "decimal.js";
import type { ShopSettings } from "@/generated/prisma/client";
import type { OrderLineView, OrderView } from "@/server/pos/orders";
import type { RefundView } from "@/server/orders/refunds";
import type { KitchenTicketData, ReceiptData, RefundSlipData } from "@momobucks/receipt";

/**
 * Maps DB rows (OrderView + ShopSettings) to `@momobucks/receipt` data.
 * Money comes straight from the stored 2dp columns; timestamps are UTC ISO
 * strings (the package prints them in Dhaka time).
 */

const fixed = (s: string) => new Decimal(s).toFixed(2);

type ShopFields = Pick<
  ShopSettings,
  "shopName" | "tagline" | "address" | "phone" | "receiptHeader" | "receiptFooter" | "businessInfo" | "currencySymbol" | "printCurrencyLabel" | "taxInclusive"
>;

/** Receipt (paid) or bill (unpaid → no paid / change / payments). */
export function toReceiptPayload(order: OrderView, shop: ShopFields, opts: { isReprint?: boolean } = {}): ReceiptData {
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
      printCurrencyLabel: shop.printCurrencyLabel,
    },
    invoiceNo: order.invoiceNo,
    issuedAt: at.toISOString(),
    cashierName: cashier,
    orderType: order.orderType,
    tableNo: order.tableNo,
    customerName: order.customerName,
    items: order.items.map((it) => ({
      name: it.productName,
      variant: it.variantName,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      lineTotal: it.lineTotal,
      gross: new Decimal(it.unitPrice).mul(it.quantity).toFixed(2),
      discount: new Decimal(it.itemDiscountAmount).plus(it.campaignDiscountAmount).toFixed(2),
    })),
    subtotal: order.subtotal,
    // Total rounding is not shown as its own row: it is folded into the discount so the receipt still adds up.
    discount: new Decimal(order.itemDiscountTotal).plus(order.orderDiscountAmount).minus(order.roundingAdjustment).toFixed(2),
    tax: order.taxAmount,
    taxLabel: `${shop.taxInclusive ? "Incl. VAT" : "VAT"} ${new Decimal(order.taxRate).toString()}%`,
    packaging: order.packagingCharge,
    total: order.total,
    paid: paid ? order.paidAmount : "0.00",
    change: paid ? order.changeAmount : "0.00",
    payments: paid ? order.payments.map((p) => ({ method: p.method, amount: fixed(p.amount) })) : [],
    isBill: !paid,
    isReprint: opts.isReprint || undefined,
  };
}

/** Kitchen ticket for the given lines (no prices). `printedAt` is when the ticket is made. */
export function toKitchenPayload(
  order: OrderView,
  items: Pick<OrderLineView, "productName" | "variantName" | "quantity">[],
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
    items: items.map((i) => ({ name: i.productName, variant: i.variantName, quantity: i.quantity })),
    orderNote: order.note,
    isReprint: opts.isReprint || undefined,
  };
}

/** Refund slip for one refund (amounts as stored; staff = who made the refund). */
export function toRefundSlipPayload(refund: RefundView, shop: ShopFields): RefundSlipData {
  return {
    shop: {
      name: shop.shopName,
      tagline: shop.tagline,
      header: shop.receiptHeader,
      footer: shop.receiptFooter,
      address: shop.address,
      phone: shop.phone,
      currencySymbol: shop.currencySymbol,
      printCurrencyLabel: shop.printCurrencyLabel,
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
