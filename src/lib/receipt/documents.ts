import type { ReceiptFields } from "./fields";
import { formatDhakaDate, formatDhakaTime, isZero, money } from "./text";
import type { KitchenTicketData, Line, ReceiptData, RefundSlipData, TestPageInfo } from "./types";

export const BILL_BANNER = "BILL — UNPAID";
export const REPRINT_BANNER = "REPRINT";

const METHOD_LABELS: Record<string, string> = { CASH: "Cash", CARD: "Card", BKASH: "bKash", NAGAD: "Nagad", ROCKET: "Rocket" };
export const paymentMethodLabel = (m: string) => METHOD_LABELS[m] ?? m;

/** "DINE_IN" → "DINE IN". */
export const orderTypeLabel = (t: string) => t.replace(/_/g, " ").toUpperCase();

/** Non-empty trimmed lines of a multi-line setting. */
const paragraphs = (s: string | null | undefined) =>
  (s ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

const center = (text: string, extra: { bold?: boolean; size?: "double" } = {}): Line => ({ kind: "text", text, align: "center", ...extra });
const text = (t: string): Line => ({ kind: "text", text: t });
const row = (left: string, right: string, bold?: boolean): Line => (bold ? { kind: "row", left, right, bold } : { kind: "row", left, right });
const itemName = (name: string, variant: string) => `${name} ${variant}`.trim();

/**
 * Receipt (paid) or bill ("BILL — UNPAID": no paid / change / payment) in the
 * owner's 32-column style; each block obeys its `fields` toggle.
 */
export function buildReceipt(data: ReceiptData, fields: ReceiptFields): Line[] {
  const f = fields;
  const cur = (amount: string) => money(amount, data.shop.currencySymbol);
  const out: Line[] = [];

  if (f.logo && data.shop.logoUrl) out.push({ kind: "logo", src: data.shop.logoUrl });
  if (f.shopName && data.shop.name.trim()) out.push(center(data.shop.name.trim(), { bold: true, size: "double" }));
  const sub = [
    ...(f.tagline ? paragraphs(data.shop.tagline) : []),
    ...paragraphs(data.shop.header),
    ...(f.address ? paragraphs(data.shop.address) : []),
    ...(f.phone ? paragraphs(data.shop.phone) : []),
    ...paragraphs(data.shop.businessInfo),
  ];
  for (const t of sub) out.push(center(t));
  if (out.length) out.push({ kind: "feed", lines: 1 });

  if (data.isBill) out.push(center(BILL_BANNER, { bold: true }), { kind: "feed", lines: 1 });
  if (data.isReprint) out.push(center(REPRINT_BANNER, { bold: true }));

  const info: Line[] = [];
  if (f.invoice) info.push(text(`Invoice: ${data.invoiceNo}`));
  if (f.dateTime) info.push(text(`Date: ${formatDhakaDate(data.issuedAt)}`), text(`Time: ${formatDhakaTime(data.issuedAt)}`));
  if (f.invoice && data.orderType !== "DINE_IN") info.push(text(`Order: ${orderTypeLabel(data.orderType)}`));
  if (f.invoice && data.tableNo) info.push(text(`Table: ${data.tableNo}`));
  if (f.invoice && data.customerName) info.push(text(`Customer: ${data.customerName}`));
  if (f.invoice && data.customerPhone) info.push(text(`Phone: ${data.customerPhone}`));
  if (f.invoice && data.deliveryAddress) info.push(text(`Deliver to: ${paragraphs(data.deliveryAddress).join(", ")}`));
  if (f.cashier) info.push(text(`Cashier: ${data.cashierName}`));
  if (info.length) out.push(...info, { kind: "separator" });

  if (f.items && data.items.length) {
    for (const it of data.items) {
      const name = itemName(it.name, it.variant);
      const amount = cur(it.gross ?? it.lineTotal);
      const unit = f.unitPrices && it.quantity > 1 ? ` x ${cur(it.unitPrice)}` : "";
      if (f.quantities) {
        out.push(text(name), row(`Qty: ${it.quantity}${unit}`, amount));
      } else if (unit) {
        out.push(text(name), row(unit.trim(), amount));
      } else {
        out.push(row(name, amount));
      }
      for (const x of it.extras ?? []) out.push(text(`  + ${x}`));
      if (f.discount && it.discount && !isZero(it.discount)) out.push(row("  Item discount", `-${cur(it.discount)}`));
    }
    out.push({ kind: "separator" });
  }

  const totals: Line[] = [];
  if (f.subtotal) totals.push(row("Subtotal:", cur(data.subtotal)));
  if (f.discount) totals.push(row("Discount:", cur(data.discount)));
  if (f.tax && !isZero(data.tax)) totals.push(row(`${data.taxLabel ?? "Tax"}:`, cur(data.tax)));
  if (f.grandTotal) {
    for (const [label, amount] of [
      ["Service charge:", data.serviceCharge],
      ["Packaging:", data.packaging],
      ["Delivery:", data.deliveryCharge],
    ] as const) {
      if (amount && !isZero(amount)) totals.push(row(label, cur(amount)));
    }
    if (data.rounding && !isZero(data.rounding)) totals.push(row("Rounding:", cur(data.rounding)));
    totals.push(row("Total:", cur(data.total), true));
  }
  out.push(...totals);

  if (!data.isBill) {
    if (f.paidAmount) out.push(row("Paid:", cur(data.paid)));
    if (f.changeAmount) out.push(row("Change:", cur(data.change)));
    // One method: "Payment: Cash". Split: a "Payment:" heading, then each method with its amount.
    if (f.paymentMethod && data.payments.length === 1) {
      out.push(text(`Payment: ${paymentMethodLabel(data.payments[0].method)}`));
    } else if (f.paymentMethod && data.payments.length > 1) {
      out.push(text("Payment:"));
      for (const p of data.payments) out.push(row(`  ${paymentMethodLabel(p.method)}`, cur(p.amount)));
    }
  }

  const footer = f.footer ? paragraphs(data.shop.footer) : [];
  if (footer.length) {
    out.push({ kind: "separator" });
    for (const t of footer) out.push(center(t));
  }
  // Trim a trailing separator/feed left by toggled-off blocks.
  while (out.length && (out[out.length - 1].kind === "separator" || out[out.length - 1].kind === "feed")) out.pop();
  return out;
}

export const REFUND_BANNER = "REFUND";

/**
 * Refund slip: shop header (branding toggles from `fields`), a big "REFUND"
 * banner, the original invoice, refund time and staff, each refunded line
 * (`qty x item` with its amount), the total, method and reason, then the
 * footer. The refund details always print, whatever the receipt toggles.
 */
export function buildRefundSlip(data: RefundSlipData, fields: ReceiptFields): Line[] {
  const f = fields;
  const cur = (amount: string) => money(amount, data.shop.currencySymbol);
  const out: Line[] = [];

  if (f.logo && data.shop.logoUrl) out.push({ kind: "logo", src: data.shop.logoUrl });
  if (f.shopName && data.shop.name.trim()) out.push(center(data.shop.name.trim(), { bold: true, size: "double" }));
  const sub = [
    ...(f.tagline ? paragraphs(data.shop.tagline) : []),
    ...(f.address ? paragraphs(data.shop.address) : []),
    ...(f.phone ? paragraphs(data.shop.phone) : []),
  ];
  for (const t of sub) out.push(center(t));
  if (out.length) out.push({ kind: "feed", lines: 1 });

  out.push(center(REFUND_BANNER, { bold: true, size: "double" }), { kind: "feed", lines: 1 });
  out.push(
    text(`Invoice: ${data.invoiceNo}`),
    text(`Refund no: ${data.refundId}`),
    text(`Date: ${formatDhakaDate(data.refundedAt)}`),
    text(`Time: ${formatDhakaTime(data.refundedAt)}`),
    text(`Staff: ${data.staffName}`),
    { kind: "separator" },
  );

  for (const it of data.items) out.push(row(`${it.quantity} x ${itemName(it.name, it.variant)}`, cur(it.amount)));
  if (data.items.length) out.push({ kind: "separator" });

  out.push(row("Total refunded:", cur(data.total), true), text(`Method: ${paymentMethodLabel(data.method)}`));
  const reason = data.reason.trim();
  if (reason) out.push(text(`Reason: ${reason}`));

  const footer = f.footer ? paragraphs(data.shop.footer) : [];
  if (footer.length) {
    out.push({ kind: "separator" });
    for (const t of footer) out.push(center(t));
  }
  return out;
}

/** Kitchen ticket: big invoice no., order info, `qty x item` in double size with notes; no prices. */
export function buildKitchenTicket(data: KitchenTicketData): Line[] {
  const out: Line[] = [];
  if (data.isReprint) out.push(center(REPRINT_BANNER, { bold: true }));
  out.push(center(data.invoiceNo, { bold: true, size: "double" }), center(orderTypeLabel(data.orderType), { bold: true }));
  if (data.tableNo) out.push(text(`Table: ${data.tableNo}`));
  if (data.customerName) out.push(text(`Customer: ${data.customerName}`));
  out.push(
    text(`Time: ${formatDhakaDate(data.issuedAt)} ${formatDhakaTime(data.issuedAt)}`),
    text(`Cashier: ${data.cashierName}`),
    { kind: "separator", char: "=" },
  );
  for (const it of data.items) {
    out.push({ kind: "text", text: `${it.quantity} x ${itemName(it.name, it.variant)}`, bold: true, size: "double" });
    for (const x of it.extras ?? []) out.push({ kind: "text", text: `  + ${x}`, bold: true });
    if (it.note) out.push({ kind: "text", text: `  ! ${it.note}`, bold: true });
  }
  out.push({ kind: "separator", char: "=" });
  const notes = paragraphs(data.orderNote);
  if (notes.length) out.push({ kind: "text", text: `Note: ${notes.join(" ")}`, bold: true });
  return out;
}

/** Printer self-test: ruler, alignment, bold and double-size samples. */
export function buildTestPage(info: TestPageInfo): Line[] {
  const cpl = Math.max(1, Math.floor(info.charsPerLine));
  const ruler = "1234567890".repeat(Math.ceil(cpl / 10)).slice(0, cpl);
  return [
    center("TEST PRINT", { bold: true, size: "double" }),
    center(info.printerName),
    center(`Paper ${info.paperWidthMm}mm, ${cpl} chars/line`),
    { kind: "separator" },
    text(ruler),
    { kind: "separator", char: "=" },
    text("Left aligned"),
    center("Centered"),
    { kind: "text", text: "Right aligned", align: "right" },
    { kind: "text", text: "Bold text", bold: true },
    { kind: "text", text: "Double size", size: "double" },
    row("Amount:", money("1234.50", "৳")),
    { kind: "separator" },
    center("If you can read this, printing works", { bold: true }),
  ];
}
