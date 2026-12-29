import Decimal from "decimal.js";
import type { ReceiptData } from "@/lib/receipt";
import { computeTotals, type PricingSettings } from "@/server/pos/pricing";

/** What the sample receipt needs from the shop: business info plus the configured tax / rounding. */
export type SampleShop = PricingSettings & {
  name: string;
  logoUrl: string | null;
  tagline: string | null;
  address: string | null;
  phone: string | null;
  header: string | null;
  footer: string | null;
  businessInfo: string | null;
  currencySymbol: string;
};

const SAMPLE_ITEMS = [
  { name: "Crispy Chicken Wings", variant: "8 pcs", quantity: 2, unitPrice: "220.00" },
  { name: "Classic Beef Burger", variant: "Single", quantity: 1, unitPrice: "180.00" },
  { name: "Iced Lemon Tea", variant: "", quantity: 2, unitPrice: "40.00" },
] as const;

/**
 * A realistic sample order for the printer layout preview. Every amount is run
 * through the same pricing engine as a real sale with the shop's configured tax
 * (on/off, rate, inclusive/exclusive) and rounding, so the preview never shows a
 * tax line the shop would not print.
 */
export function sampleReceipt(shop: SampleShop, now: Date = new Date()): ReceiptData {
  const t = computeTotals(
    SAMPLE_ITEMS.map((i) => ({ unitPrice: i.unitPrice, quantity: i.quantity })),
    { type: "FIXED", value: "20.00" },
    shop,
  );
  const paid = Decimal.max(new Decimal(1000), new Decimal(t.total).div(100).ceil().mul(100));
  return {
    shop: {
      name: shop.name,
      logoUrl: shop.logoUrl,
      tagline: shop.tagline,
      address: shop.address,
      phone: shop.phone,
      header: shop.header,
      footer: shop.footer,
      businessInfo: shop.businessInfo,
      currencySymbol: shop.currencySymbol,
    },
    invoiceNo: "DT-000123",
    issuedAt: now.toISOString(),
    cashierName: "Cashier",
    orderType: "DINE_IN",
    tableNo: "4",
    items: SAMPLE_ITEMS.map((i, k) => ({ ...i, lineTotal: t.lines[k].lineTotal })),
    subtotal: t.subtotal,
    discount: new Decimal(t.itemDiscountTotal).plus(t.orderDiscountAmount).toFixed(2),
    tax: t.taxAmount,
    taxLabel: shop.taxEnabled ? `${shop.taxInclusive ? "Incl. VAT" : "VAT"} ${new Decimal(shop.taxRate).toString()}%` : undefined,
    rounding: t.roundingAdjustment,
    total: t.total,
    paid: paid.toFixed(2),
    change: paid.minus(t.total).toFixed(2),
    payments: [{ method: "CASH", amount: paid.toFixed(2) }],
    isBill: false,
  };
}
