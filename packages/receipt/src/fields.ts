/** `Printer.receiptFields` toggles. */
export const RECEIPT_FIELD_KEYS = [
  "logo",
  "shopName",
  "tagline",
  "address",
  "phone",
  "invoice",
  "dateTime",
  "cashier",
  "items",
  "quantities",
  "unitPrices",
  "subtotal",
  "discount",
  "tax",
  "grandTotal",
  "paymentMethod",
  "paidAmount",
  "changeAmount",
  "footer",
] as const;

export type ReceiptFieldKey = (typeof RECEIPT_FIELD_KEYS)[number];
export type ReceiptFields = Record<ReceiptFieldKey, boolean>;

/** Everything on, including the shop logo at the top of every receipt, bill and refund slip. */
export const DEFAULT_RECEIPT_FIELDS: ReceiptFields = Object.freeze(
  Object.fromEntries(RECEIPT_FIELD_KEYS.map((k) => [k, true])) as ReceiptFields,
) as ReceiptFields;

/** Stored JSON (object or JSON string) → full toggles; missing / non-boolean keys use defaults, unknown keys are dropped. */
export function resolveFields(json: unknown): ReceiptFields {
  let src = json;
  if (typeof src === "string") {
    try {
      src = JSON.parse(src);
    } catch {
      src = null;
    }
  }
  const obj = src && typeof src === "object" && !Array.isArray(src) ? (src as Record<string, unknown>) : {};
  const out = { ...DEFAULT_RECEIPT_FIELDS };
  for (const k of RECEIPT_FIELD_KEYS) {
    if (typeof obj[k] === "boolean") out[k] = obj[k] as boolean;
  }
  return out;
}
