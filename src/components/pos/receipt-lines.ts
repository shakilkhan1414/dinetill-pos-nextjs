import { buildReceipt, DEFAULT_RECEIPT_FIELDS, layout, type Line, type ReceiptFields } from "@/lib/receipt";
import { toReceiptPayload, type ReceiptOrder, type ReceiptShop } from "@/server/printing/payload";

/** On-screen receipts and bills: the same document the printer gets. */

export type { Line } from "@/lib/receipt";
export type { ReceiptOrder, ReceiptShop } from "@/server/printing/payload";

export const RECEIPT_WIDTH = 32;

/** Receipt / bill lines with the given field toggles (default: everything on). */
export function buildReceiptLines(order: ReceiptOrder, shop: ReceiptShop, fields: ReceiptFields = DEFAULT_RECEIPT_FIELDS): Line[] {
  return buildReceipt(toReceiptPayload(order, shop), fields);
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
