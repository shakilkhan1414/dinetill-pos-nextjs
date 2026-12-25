import Decimal from "decimal.js";
import {
  buildReceipt,
  DEFAULT_RECEIPT_FIELDS,
  formatDhakaDate,
  formatDhakaTime,
  layout,
  type Line,
  type ReceiptData,
  type ReceiptFields,
} from "@momobucks/receipt";
import type { OrderView } from "@/server/pos/orders";

/**
 * Maps an order + shop settings to `@momobucks/receipt` data. The package lays
 * the receipt out (owner's example format) for the on-screen preview, browser
 * print and ESC/POS; money is computed here (Decimal), never in the package.
 */

export { BILL_BANNER } from "@momobucks/receipt";
export type { Line } from "@momobucks/receipt";

export type ReceiptShop = {
  shopName: string;
  tagline: string | null;
  receiptHeader: string | null;
  receiptFooter: string | null;
  address: string | null;
  phone: string | null;
  businessInfo?: string | null;
  taxInclusive: boolean;
  /** Screen / browser symbol (default ৳). */
  currencySymbol?: string;
  /** Printed instead of ৳ on thermal printers (default Tk). */
  printCurrencyLabel?: string;
};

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
  Partial<Pick<OrderView, "orderType" | "customerName" | "packagingCharge">> & {
    items: (Pick<OrderView["items"][number], "productName" | "variantName" | "unitPrice" | "quantity" | "itemDiscountAmount" | "lineTotal"> &
      Partial<Pick<OrderView["items"][number], "campaignDiscountAmount">>)[];
    payments: Pick<OrderView["payments"][number], "method" | "amount" | "receivedByName">[];
  };

export const RECEIPT_WIDTH = 32;

/** "10-Dec-2026" in Dhaka. */
export const receiptDate = (d: Date | string) => formatDhakaDate(d);
/** "02:05 PM" in Dhaka. */
export const receiptTime = (d: Date | string) => formatDhakaTime(d);

const fixed = (s: string) => new Decimal(s).toFixed(2);
const iso = (d: Date | string) => new Date(d).toISOString();

/** Receipt (paid) or bill (unpaid → "BILL — UNPAID", no paid / change / payment). */
export function toReceiptData(order: ReceiptOrder, shop: ReceiptShop, opts: { isReprint?: boolean } = {}): ReceiptData {
  const paid = order.paymentStatus !== "UNPAID";
  const at = (paid ? order.completedAt : null) ?? order.createdAt;
  const cashier = (paid ? order.payments[0]?.receivedByName : null) ?? order.cashierName;
  const tax = new Decimal(order.taxAmount);
  return {
    shop: {
      name: shop.shopName,
      tagline: shop.tagline,
      header: shop.receiptHeader,
      footer: shop.receiptFooter,
      address: shop.address,
      phone: shop.phone,
      businessInfo: shop.businessInfo,
      currencySymbol: shop.currencySymbol ?? "৳",
      printCurrencyLabel: shop.printCurrencyLabel ?? "Tk",
    },
    invoiceNo: order.invoiceNo,
    issuedAt: iso(at),
    cashierName: cashier,
    orderType: order.orderType ?? "DINE_IN",
    tableNo: order.tableNo,
    customerName: order.customerName ?? null,
    items: order.items.map((it) => ({
      name: it.productName,
      variant: it.variantName,
      quantity: it.quantity,
      unitPrice: fixed(it.unitPrice),
      lineTotal: fixed(it.lineTotal),
      gross: new Decimal(it.unitPrice).mul(it.quantity).toFixed(2),
      discount: new Decimal(it.itemDiscountAmount).plus(it.campaignDiscountAmount ?? 0).toFixed(2),
    })),
    subtotal: fixed(order.subtotal),
    // Total rounding is not shown as its own row: it is folded into the discount so the receipt still adds up.
    discount: new Decimal(order.itemDiscountTotal).plus(order.orderDiscountAmount).minus(order.roundingAdjustment).toFixed(2),
    tax: tax.toFixed(2),
    taxLabel: `${shop.taxInclusive ? "Incl. VAT" : "VAT"} ${new Decimal(order.taxRate).toString()}%`,
    packaging: fixed(order.packagingCharge ?? "0"),
    total: fixed(order.total),
    paid: paid ? fixed(order.paidAmount) : "0.00",
    change: paid ? fixed(order.changeAmount) : "0.00",
    payments: paid ? order.payments.map((p) => ({ method: p.method, amount: fixed(p.amount) })) : [],
    isBill: !paid,
    isReprint: opts.isReprint,
  };
}

/** Receipt / bill lines with the given field toggles (default: all but the logo). */
export function buildReceiptLines(order: ReceiptOrder, shop: ReceiptShop, fields: ReceiptFields = DEFAULT_RECEIPT_FIELDS): Line[] {
  return buildReceipt(toReceiptData(order, shop), fields);
}

/** Plain monospaced text of the lines (`width` columns, keeps ৳). */
export function receiptText(lines: Line[], width = RECEIPT_WIDTH): string {
  return layout(lines, width)
    .map((l) => {
      if (!("text" in l)) return l.kind === "feed" ? "\n".repeat(l.lines - 1) : "";
      const pad = width / (l.size === "double" ? 2 : 1) - [...l.text].length;
      if (l.align === "center") return " ".repeat(Math.max(0, Math.floor(pad / 2))) + l.text;
      if (l.align === "right") return " ".repeat(Math.max(0, pad)) + l.text;
      return l.text;
    })
    .join("\n");
}
