import { z } from "zod";

const whole = (label: string, min: number, max = 100_000) =>
  z
    .number({ error: `${label} must be a number` })
    .int(`${label} must be a whole number`)
    .min(min, `${label} must be at least ${min}`)
    .max(max, `${label} must be ${max.toLocaleString("en-US")} or less`);

const id = z.number().int().positive();

/** RECEIVE adds, WASTE removes, COUNT sets the stock to what is on the shelf. */
export const STOCK_ACTIONS = ["RECEIVE", "WASTE", "COUNT"] as const;
export type StockAction = (typeof STOCK_ACTIONS)[number];

export const stockChangeInput = z
  .object({
    variantId: id,
    action: z.enum(STOCK_ACTIONS),
    quantity: whole("Quantity", 0),
    note: z.string().trim().max(200, "Note must be at most 200 characters").optional(),
    idempotencyKey: z.uuid("Invalid request key"),
  })
  .refine((d) => d.action === "COUNT" || d.quantity > 0, { path: ["quantity"], message: "Quantity must be at least 1" });
export type StockChangeInput = z.input<typeof stockChangeInput>;

export const stockTrackingInput = z.object({ variantId: id, trackStock: z.boolean(), lowStockAt: whole("Low-stock level", 0) });
export type StockTrackingInput = z.input<typeof stockTrackingInput>;

export const STOCK_ITEM_MISSING = "This item is no longer on the menu";
export const STOCK_NOT_COUNTED = "Turn on stock counting for this item first";
