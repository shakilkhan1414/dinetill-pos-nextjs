import { z } from "zod";
import { computeTotals, PricingError, type OrderDiscount, type PricingOrderType, type PricingSettings, type Totals } from "@/server/pos/pricing";
import type { CartItemInput, PlaceOrderInput } from "@/server/pos/schemas";

/**
 * Pure POS cart state (no React / DOM): reducer, localStorage (de)serialisation
 * and export to the place-order payload. Randomness (idempotency keys) is
 * passed in by the caller so the reducer stays deterministic.
 */

export const MAX_QTY = 99;

export type CartProduct = {
  productId: number;
  variantId: number;
  productName: string;
  variantName: string;
  /** Menu price at the time of adding (display only; the server re-prices). */
  unitPrice: string;
};

export type CartLine = CartProduct & {
  /** Stable line id within the cart. */
  key: string;
  quantity: number;
  /** Raw item-discount amount as typed ("" = none). */
  itemDiscount: string;
};

export type OrderType = "DINE_IN" | "TAKEAWAY";

export type Cart = {
  v: 1;
  /** Generated with the cart, reused on retries, replaced after success. */
  idempotencyKey: string;
  /** Next line-key sequence number. */
  seq: number;
  lines: CartLine[];
  orderType: OrderType;
  tableNo: string;
  customerName: string;
  note: string;
  /** Discount on the whole order: "%" of the subtotal or a fixed ৳ amount. */
  discountType: "PERCENT" | "FIXED";
  /** Raw discount value as typed ("" = none). */
  discountValue: string;
  /**
   * Set when a place attempt was sent with `idempotencyKey`. An unchanged
   * retry reuses that key; the first edit after it switches to `nextKey`, so a
   * changed cart is never answered with the order of the earlier attempt.
   */
  attemptedKey?: string;
  nextKey?: string;
};

export type CartMeta = Pick<Cart, "orderType" | "tableNo" | "customerName" | "note" | "discountType" | "discountValue">;

export type CartAction =
  | { type: "add"; item: CartProduct; quantity?: number }
  | { type: "increment"; key: string }
  | { type: "decrement"; key: string }
  | { type: "remove"; key: string }
  | { type: "setItemDiscount"; key: string; amount: string }
  | { type: "setMeta"; patch: Partial<CartMeta> }
  /** A campaign started: forget the typed discount, keeping the request key of an earlier attempt. */
  | { type: "dropDiscount" }
  | { type: "clear"; newKey: string }
  | { type: "placed"; newKey: string }
  | { type: "replace"; cart: Cart }
  /** Dispatch right before sending a place request; `nextKey` is used if the cart changes afterwards. */
  | { type: "attempted"; nextKey: string };

const MUTATIONS = new Set<CartAction["type"]>([
  "add",
  "increment",
  "decrement",
  "remove",
  "setItemDiscount",
  "setMeta",
]);

export function createCart(idempotencyKey: string): Cart {
  return { v: 1, idempotencyKey, seq: 1, lines: [], orderType: "DINE_IN", tableNo: "", customerName: "", note: "", discountType: "PERCENT", discountValue: "" };
}

/** The cart's order-level discount in pricing form ("NONE" while blank or zero). */
export function cartDiscount(cart: Pick<Cart, "discountType" | "discountValue">): OrderDiscount {
  const v = cart.discountValue.trim();
  if (v === "" || /^0*(\.0*)?$/.test(v)) return { type: "NONE", value: "0" };
  return { type: cart.discountType, value: v };
}

const isPlain = (l: CartLine) => l.itemDiscount.trim() === "";

function mapLine(cart: Cart, key: string, fn: (l: CartLine) => CartLine | null): Cart {
  const lines: CartLine[] = [];
  for (const l of cart.lines) {
    if (l.key !== key) lines.push(l);
    else {
      const next = fn(l);
      if (next) lines.push(next);
    }
  }
  return { ...cart, lines };
}

export function cartReducer(cart: Cart, action: CartAction): Cart {
  if (action.type === "attempted") {
    // A retry of the same attempt keeps the key (and the reserved next key).
    if (cart.attemptedKey === cart.idempotencyKey) return cart;
    return { ...cart, attemptedKey: cart.idempotencyKey, nextKey: action.nextKey };
  }
  const next = applyAction(cart, action);
  if (MUTATIONS.has(action.type) && cart.nextKey && cart.attemptedKey === cart.idempotencyKey) {
    return { ...next, idempotencyKey: cart.nextKey, attemptedKey: undefined, nextKey: undefined };
  }
  return next;
}

function applyAction(cart: Cart, action: Exclude<CartAction, { type: "attempted" }>): Cart {
  switch (action.type) {
    case "add": {
      const qty = Math.max(1, Math.min(MAX_QTY, Math.trunc(action.quantity ?? 1)));
      const target = cart.lines.find(
        (l) => l.variantId === action.item.variantId && isPlain(l) && l.quantity + qty <= MAX_QTY,
      );
      if (target) return mapLine(cart, target.key, (l) => ({ ...l, quantity: l.quantity + qty }));
      const line: CartLine = { ...action.item, key: `l${cart.seq}`, quantity: qty, itemDiscount: "" };
      return { ...cart, seq: cart.seq + 1, lines: [...cart.lines, line] };
    }
    case "increment":
      return mapLine(cart, action.key, (l) => ({ ...l, quantity: Math.min(MAX_QTY, l.quantity + 1) }));
    case "decrement":
      return mapLine(cart, action.key, (l) => (l.quantity <= 1 ? null : { ...l, quantity: l.quantity - 1 }));
    case "remove":
      return mapLine(cart, action.key, () => null);
    case "setItemDiscount":
      return mapLine(cart, action.key, (l) => ({ ...l, itemDiscount: action.amount }));
    case "setMeta":
      return { ...cart, ...action.patch };
    case "dropDiscount":
      return { ...cart, discountValue: "" };
    case "clear":
    case "placed":
      return createCart(action.newKey);
    case "replace":
      return action.cart;
  }
}

/* ---------------------------------------------------------- persistence */

export const cartStorageKey = (userId: number) => `mb.cart.${userId}`;

const lineSchema = z.object({
  key: z.string().min(1),
  productId: z.number().int(),
  variantId: z.number().int().positive(),
  productName: z.string(),
  variantName: z.string(),
  unitPrice: z.string(),
  quantity: z.number().int().min(1).max(MAX_QTY),
  itemDiscount: z.string().max(20),
});

const cartSchema = z.object({
  v: z.literal(1),
  idempotencyKey: z.uuid(),
  seq: z.number().int().min(1),
  lines: z.array(lineSchema).max(100),
  orderType: z.enum(["DINE_IN", "TAKEAWAY"]),
  tableNo: z.string().max(20),
  customerName: z.string().max(100),
  note: z.string().max(500),
  discountType: z.enum(["PERCENT", "FIXED"]).default("PERCENT"),
  discountValue: z.string().max(20).default(""),
  attemptedKey: z.uuid().optional(),
  nextKey: z.uuid().optional(),
});

export function serializeCart(cart: Cart): string {
  return JSON.stringify(cart);
}

/** Restores a stored cart; anything missing or malformed yields a fresh cart with `fallbackKey`. */
export function deserializeCart(raw: string | null, fallbackKey: string): Cart {
  if (!raw) return createCart(fallbackKey);
  try {
    const parsed = cartSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return createCart(fallbackKey);
    const c = parsed.data;
    // Keep line keys unique even if the stored seq lags behind.
    const maxSeq = c.lines.reduce((n, l) => Math.max(n, Number(l.key.replace(/^l/, "")) || 0), 0);
    return { ...c, seq: Math.max(c.seq, maxSeq + 1) };
  } catch {
    return createCart(fallbackKey);
  }
}

/* --------------------------------------------------------------- export */

const blankToUndef = (s: string) => {
  const t = s.trim();
  return t === "" ? undefined : t;
};

export function toCartItems(lines: CartLine[]): CartItemInput[] {
  return lines.map((l) => ({
    variantId: l.variantId,
    quantity: l.quantity,
    itemDiscount: blankToUndef(l.itemDiscount),
  }));
}

export function toPlaceOrderInput(cart: Cart, orderDiscount: OrderDiscount = cartDiscount(cart)): PlaceOrderInput {
  const input: PlaceOrderInput = {
    idempotencyKey: cart.idempotencyKey,
    orderType: cart.orderType,
    tableNo: blankToUndef(cart.tableNo),
    customerName: blankToUndef(cart.customerName),
    note: blankToUndef(cart.note),
    items: toCartItems(cart.lines),
  };
  if (orderDiscount && orderDiscount.type !== "NONE") input.orderDiscount = orderDiscount;
  return input;
}

/** Live preview with the same engine the server uses; pricing errors are returned, not thrown. */
export function previewTotals(
  lines: (Pick<CartLine, "unitPrice" | "quantity" | "itemDiscount"> & { productId?: number })[],
  settings: PricingSettings,
  discount: OrderDiscount = { type: "NONE", value: "0" },
  orderType: PricingOrderType = "DINE_IN",
  /** Campaign discount per unit of a product (see useCampaigns). */
  campaignOff?: (productId: number, unitPrice: string) => string,
): { totals: Totals | null; error: string | null } {
  try {
    const totals = computeTotals(
      lines.map((l) => ({
        unitPrice: l.unitPrice,
        quantity: l.quantity,
        itemDiscount: l.itemDiscount.trim() || undefined,
        campaignUnitDiscount: campaignOff?.(l.productId ?? 0, l.unitPrice),
      })),
      discount,
      settings,
      orderType,
    );
    return { totals, error: null };
  } catch (e) {
    if (e instanceof PricingError) return { totals: null, error: e.message };
    throw e;
  }
}

/* -------------------------------------------------------------- helpers */

/**
 * RFC 4122 v4 UUID from `crypto.getRandomValues` (unlike `crypto.randomUUID`
 * it also works when the till opens the app over plain http on the LAN).
 */
export function newIdempotencyKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** "1250.00" → "৳1,250"; keeps paisa only when non-zero ("99.50" → "৳99.50"). */
export function taka(amount: string): string {
  const neg = amount.trim().startsWith("-");
  const [int, frac = "00"] = amount.trim().replace(/^-/, "").split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const body = /^0*$/.test(frac) ? grouped : `${grouped}.${frac.padEnd(2, "0").slice(0, 2)}`;
  return `${neg ? "-" : ""}৳${body}`;
}

/** Shown after placing when the server charged something else (a campaign started, ended or was stopped). */
export function priceChangedNotice(shown: string | undefined, actual: string): string | null {
  if (shown === undefined || Number(shown) === Number(actual)) return null;
  return `Price changed: now ${taka(actual)} (was ${taka(shown)})`;
}
