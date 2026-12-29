import { z } from "zod";

const text = (label: string, max: number) =>
  z
    .string({ error: `${label} is required` })
    .transform((s) => s.trim().replace(/\s+/g, " "))
    .pipe(z.string().min(1, `${label} is required`).max(max, `${label} must be at most ${max} characters`));

const whole = (label: string, min: number, max: number) =>
  z
    .number({ error: `${label} must be a number` })
    .int(`${label} must be a whole number`)
    .min(min, `${label} must be at least ${min}`)
    .max(max, `${label} must be ${max} or less`);

export const tableInput = z.object({
  name: text("Table name", 20),
  area: text("Area", 40),
  seats: whole("Seats", 1, 50),
  sortOrder: whole("Sort order", 0, 9999),
  isActive: z.boolean(),
});
export type TableInput = z.input<typeof tableInput>;

/** "T" + 1…12 → T1 … T12, for setting up a room in one go. */
export const tableBatchInput = z.object({
  area: text("Area", 40),
  prefix: z.string().trim().max(12, "Prefix must be at most 12 characters"),
  from: whole("First number", 1, 999),
  count: whole("How many", 1, 60),
  seats: whole("Seats", 1, 50),
});
export type TableBatchInput = z.input<typeof tableBatchInput>;

export const TABLE_NAME_TAKEN = "A table with this name already exists";
export const TABLE_MISSING = "Table not found";
export const TABLE_BUSY = "This table has an open order. Close or move the order first.";
