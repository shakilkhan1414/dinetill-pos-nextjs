import { buildReceipt, DEFAULT_RECEIPT_FIELDS, type Line, type ReceiptFields } from "@/lib/receipt";
import { toReceiptPayload, type ReceiptOrder, type ReceiptShop } from "@/server/printing/payload";

/** On-screen receipts and bills: the same document the printer gets. */

export type { Line } from "@/lib/receipt";
export type { ReceiptOrder, ReceiptShop } from "@/server/printing/payload";

/** Receipt / bill lines with the given field toggles (default: everything on). */
export function buildReceiptLines(order: ReceiptOrder, shop: ReceiptShop, fields: ReceiptFields = DEFAULT_RECEIPT_FIELDS): Line[] {
  return buildReceipt(toReceiptPayload(order, shop), fields);
}

