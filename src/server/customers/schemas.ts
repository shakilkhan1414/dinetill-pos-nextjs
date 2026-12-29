import { z } from "zod";
import { isPhone, normalisePhone } from "@/lib/phone";

const optionalText = (label: string, max: number) =>
  z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(max, `${label} must be at most ${max} characters`))
    .transform((s) => (s === "" ? null : s))
    .nullable()
    .optional();

export const customerInput = z.object({
  name: z
    .string({ error: "Name is required" })
    .transform((s) => s.trim().replace(/\s+/g, " "))
    .pipe(z.string().min(1, "Name is required").max(100, "Name must be at most 100 characters")),
  phone: z
    .string({ error: "Phone is required" })
    .min(1, "Phone is required")
    .transform(normalisePhone)
    .refine(isPhone, "Enter a valid phone number"),
  address: optionalText("Address", 500),
  note: optionalText("Note", 500),
});
export type CustomerInput = z.input<typeof customerInput>;

export const CUSTOMER_SORTS = ["recent", "spent", "orders", "name"] as const;
export const customerListFilter = z.object({
  search: z.string().trim().max(100).optional(),
  sort: z.enum(CUSTOMER_SORTS).default("recent"),
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
});
export type CustomerListFilter = z.input<typeof customerListFilter>;

export const PHONE_TAKEN = "A customer with this phone number is already on file";
export const CUSTOMER_MISSING = "Customer not found";
