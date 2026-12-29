import Decimal from "decimal.js";
import { z } from "zod";

/** Shared Zod schemas for catalog forms (client, via RHF) and server actions/services. */

/** Trim and collapse internal whitespace, so "  Cheese   Burger " is stored as "Cheese Burger". */
const cleanName = (min: number, max: number, label = "Name") =>
  z
    .string()
    .transform((s) => s.trim().replace(/\s+/g, " "))
    .pipe(
      z
        .string()
        .min(min, `${label} must be at least ${min} characters`)
        .max(max, `${label} must be at most ${max} characters`),
    );

/** Only URLs produced by `saveImage` are accepted. */
export const mediaUrl = (kind: "categories" | "products") =>
  z
    .string()
    .regex(new RegExp(`^/media/${kind}/[A-Za-z0-9-]+\\.(jpg|png|webp)$`), "Invalid image");

export const categoryInput = z.object({
  name: cleanName(2, 60),
  countsPieces: z.boolean(),
  isActive: z.boolean(),
  sortOrder: z
    .number({ error: "Sort order must be a number" })
    .int("Sort order must be a whole number")
    .min(0, "Sort order must be 0 or more")
    .max(9999, "Sort order must be 9999 or less"),
  /** `undefined` keeps the current image on update; `null` removes it. */
  image: mediaUrl("categories").nullable().optional(),
});

export type CategoryInput = z.input<typeof categoryInput>;

export const idSchema = z.number().int().positive();

export const CATEGORY_NAME_TAKEN = "A category with this name already exists";
export const CATEGORY_HAS_PRODUCTS = "Move or delete its products first";
export const CATEGORY_NOT_FOUND = "Category not found";
export const CATEGORY_LIST_STALE = "The category list has changed. Refresh and try again.";

/* ---------------------------------------------------------------- products */

/** Trimmed optional text; blank → null. */
const optionalText = (max: number, label: string) =>
  z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(max, `${label} must be at most ${max} characters`))
    .transform((s) => (s === "" ? null : s))
    .nullable()
    .optional();

/** Money as a decimal string with at most 2 decimals (never a JS float). */
const MONEY_RE = /^\d{1,10}(\.\d{1,2})?$/;
const money = (label: string) =>
  z
    .string({ error: `${label} is required` })
    .transform((s) => s.trim())
    .pipe(z.string().min(1, `${label} is required`).regex(MONEY_RE, `${label} must be a number with up to 2 decimals`));

const sortOrder = z
  .number({ error: "Sort order must be a number" })
  .int("Sort order must be a whole number")
  .min(0, "Sort order must be 0 or more")
  .max(9999, "Sort order must be 9999 or less");

export const PRICE_MAX = "99999.99";

export const variantInput = z.object({
  id: z.number().int().positive().optional(),
  name: cleanName(1, 40),
  piecesPerUnit: z
    .number({ error: "Pieces must be a number" })
    .int("Pieces must be a whole number")
    .min(0, "Pieces must be 0 or more")
    .max(100, "Pieces must be 100 or less"),
  price: money("Price").refine((s) => !MONEY_RE.test(s) || (new Decimal(s).gt(0) && new Decimal(s).lte(PRICE_MAX)), {
    message: `Price must be more than 0 and at most ${PRICE_MAX}`,
  }),
  costPrice: money("Cost"),
  sku: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(64, "SKU must be at most 64 characters"))
    .transform((s) => (s === "" ? null : s))
    .nullable()
    .optional(),
  isActive: z.boolean(),
  sortOrder,
});

export const VARIANT_NAME_DUPLICATE = "Size names must be unique";
export const SKU_DUPLICATE = "This SKU is already in use";

export const productInput = z
  .object({
    categoryId: z.number({ error: "Choose a category" }).int().positive("Choose a category"),
    name: cleanName(2, 80),
    description: optionalText(1000, "Description"),
    /** `undefined` keeps the current image on update; `null` removes it. */
    image: mediaUrl("products").nullable().optional(),
    /** Omitted → taken from the category. */
    countsPieces: z.boolean().optional(),
    isPopular: z.boolean(),
    isFeatured: z.boolean(),
    isAvailable: z.boolean(),
    prepNote: optionalText(500, "Prep note"),
    sortOrder,
    /** Add-on groups asked when it is ordered, in this order. Omitted → unchanged on update. */
    modifierGroupIds: z.array(z.number().int().positive()).max(12, "At most 12 add-on groups").optional(),
    variants: z.array(variantInput).min(1, "Add at least one size").max(30, "At most 30 sizes"),
  })
  .superRefine((p, ctx) => {
    const names = new Set<string>();
    const skus = new Set<string>();
    p.variants.forEach((v, i) => {
      const n = v.name.toLowerCase();
      if (names.has(n)) ctx.addIssue({ code: "custom", path: ["variants", i, "name"], message: VARIANT_NAME_DUPLICATE });
      names.add(n);
      if (v.sku) {
        const s = v.sku.toLowerCase();
        if (skus.has(s)) ctx.addIssue({ code: "custom", path: ["variants", i, "sku"], message: SKU_DUPLICATE });
        skus.add(s);
      }
    });
  });

export type VariantInput = z.input<typeof variantInput>;
export type VariantData = z.output<typeof variantInput>;
export type ProductInput = z.input<typeof productInput>;
export type ProductData = z.output<typeof productInput>;

/* ---------------------------------------------------------------- add-ons */

export const modifierGroupInput = z
  .object({
    name: cleanName(2, 60),
    minSelect: z.number({ error: "Minimum must be a number" }).int("Minimum must be a whole number").min(0, "Minimum must be 0 or more").max(20, "Minimum must be 20 or less"),
    maxSelect: z.number({ error: "Maximum must be a number" }).int("Maximum must be a whole number").min(1, "Maximum must be at least 1").max(20, "Maximum must be 20 or less"),
    sortOrder,
    isActive: z.boolean(),
    options: z
      .array(
        z.object({
          id: z.number().int().positive().optional(),
          name: cleanName(1, 60, "Option"),
          price: money("Price").refine((s) => !MONEY_RE.test(s) || new Decimal(s).lte(PRICE_MAX), { message: `Price must be at most ${PRICE_MAX}` }),
          isActive: z.boolean(),
        }),
      )
      .min(1, "Add at least one option")
      .max(30, "At most 30 options"),
  })
  .superRefine((g, ctx) => {
    if (g.maxSelect < g.minSelect) ctx.addIssue({ code: "custom", path: ["maxSelect"], message: "Maximum can't be less than the minimum" });
    if (g.minSelect > g.options.length) ctx.addIssue({ code: "custom", path: ["minSelect"], message: "There aren't that many options" });
    const seen = new Set<string>();
    g.options.forEach((o, i) => {
      const n = o.name.toLowerCase();
      if (seen.has(n)) ctx.addIssue({ code: "custom", path: ["options", i, "name"], message: "Option names must be unique" });
      seen.add(n);
    });
  });
export type ModifierGroupInput = z.input<typeof modifierGroupInput>;

export const GROUP_NAME_TAKEN = "An add-on group with this name already exists";
export const GROUP_NOT_FOUND = "Add-on group not found";
export const GROUP_STALE = "This add-on group has changed. Refresh and try again.";

export const PRODUCT_NAME_TAKEN = "A product with this name already exists";
export const PRODUCT_NOT_FOUND = "Product not found";
export const PRODUCT_STALE = "This product has changed. Refresh and try again.";
