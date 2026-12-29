import { z } from "zod";

/** Zod inputs for the POS services (shared by server actions and the client cart). */

/** Money as a decimal string with at most 2 decimals (never a JS float). */
const MONEY_RE = /^\d{1,10}(\.\d{1,2})?$/;
const money = (label: string) =>
  z
    .string({ error: `${label} is required` })
    .transform((s) => s.trim())
    .pipe(z.string().min(1, `${label} is required`).regex(MONEY_RE, `${label} must be a number with up to 2 decimals`));

/** Trimmed optional text; blank → undefined. */
const optionalText = (max: number, label: string) =>
  z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(max, `${label} must be at most ${max} characters`))
    .transform((s) => (s === "" ? undefined : s))
    .optional();

export const idSchema = z.number().int().positive();

export const quantitySchema = z
  .number({ error: "Quantity must be a number" })
  .int("Quantity must be a whole number")
  .min(1, "Quantity must be at least 1")
  .max(99, "Quantity must be 99 or less");

export const cartItemInput = z.object({
  variantId: idSchema,
  quantity: quantitySchema,
  itemDiscount: money("Item discount").optional(),
});
export type CartItemInput = z.input<typeof cartItemInput>;

export const orderDiscountInput = z
  .object({ type: z.enum(["NONE", "PERCENT", "FIXED"]), value: money("Discount") })
  .refine((d) => d.type !== "PERCENT" || Number(d.value) <= 100, {
    message: "Discount percent cannot be more than 100",
    path: ["value"],
  });

export const cartItemsInput = z
  .array(cartItemInput)
  .min(1, "Add at least one item")
  .max(100, "An order can have at most 100 items");

/** Client-generated key that makes a repeated order request (retry after a timeout) a no-op. */
export const requestKeySchema = z.uuid("Invalid request key");

export const addItemsInput = z.object({
  orderId: idSchema,
  items: cartItemsInput,
  requestKey: requestKeySchema.optional(),
});
export type AddItemsInput = z.input<typeof addItemsInput>;

export const placeOrderInput = z.object({
  idempotencyKey: z.uuid("Invalid request key"),
  orderType: z.enum(["DINE_IN", "TAKEAWAY"]),
  tableNo: optionalText(20, "Table"),
  customerName: optionalText(100, "Customer name"),
  note: optionalText(500, "Note"),
  items: cartItemsInput,
  orderDiscount: orderDiscountInput.optional(),
});
export type PlaceOrderInput = z.input<typeof placeOrderInput>;

export const updateItemInput = z
  .object({
    quantity: quantitySchema.optional(),
    itemDiscount: money("Item discount").optional(),
  })
  .refine((u) => u.quantity !== undefined || u.itemDiscount !== undefined, {
    message: "Nothing to change",
  });
export type UpdateItemInput = z.input<typeof updateItemInput>;

export const OPEN_ORDER_STATUSES = ["PENDING", "PREPARING", "READY", "SERVED"] as const;
export const orderStatusInput = z.enum(OPEN_ORDER_STATUSES);
/** Open orders only move forward: PENDING → PREPARING → READY → SERVED (skipping ahead is fine). */
export const ORDER_STATUS_BACKWARDS = "An order status cannot go back to an earlier step";
export const isBackwardStatus = (from: string, to: OpenOrderStatus): boolean =>
  OPEN_ORDER_STATUSES.indexOf(from as OpenOrderStatus) > OPEN_ORDER_STATUSES.indexOf(to);
export type OpenOrderStatus = z.infer<typeof orderStatusInput>;

/** No reason is asked for; `reason` is optional (kept on the order only when a manager cancels a started order). */
export const cancelOrderInput = z.object({
  reason: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(500, "Reason must be at most 500 characters"))
    .optional(),
});
export type CancelOrderInput = z.input<typeof cancelOrderInput>;

export const openShiftInput = z.object({
  registerId: idSchema,
  openingBalance: money("Opening cash"),
});
export type OpenShiftInput = z.input<typeof openShiftInput>;

export const ORDER_NOT_FOUND = "Order not found";
export const ORDER_CLOSED = "This order is already closed";
export const REQUEST_KEY_REUSED = "This request was already used for another order";
export const OPEN_SHIFT_FIRST = "Open your shift first";
export const SHIFT_ALREADY_OPEN = "You already have an open shift";
export const REGISTER_NOT_FOUND = "Register not found";

export const tenderInput = z.object({
  method: z.enum(["CASH", "CARD", "BKASH", "NAGAD", "ROCKET"]),
  amount: money("Amount"),
  reference: optionalText(100, "Reference"),
});
export type TenderInputData = z.input<typeof tenderInput>;

export const payOrderInput = z.object({
  orderId: idSchema,
  paymentIdempotencyKey: z.uuid("Invalid request key"),
  tenders: z.array(tenderInput).max(10, "Too many payment lines"),
  orderDiscount: orderDiscountInput.optional(),
});
export type PayOrderInput = z.input<typeof payOrderInput>;

export const ALREADY_PAID = "This order is already paid";
export const PAYMENT_KEY_REUSED = "This payment request was already used for another order";
