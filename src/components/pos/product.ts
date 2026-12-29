import type { MenuCategory, MenuProduct } from "@/server/pos/menu";
import { taka } from "./cart-store";

/** Pure helpers for menu items at the till (no React / DOM). */

export type PosProduct = MenuProduct & { categoryId: number; categoryName: string };

export const flattenMenu = (menu: MenuCategory[]): PosProduct[] =>
  menu.flatMap((c) => c.products.map((p) => ({ ...p, categoryId: c.id, categoryName: c.name })));

/** "৳100" or "৳100 – ৳180". */
export function priceRange(p: Pick<MenuProduct, "variants">): string {
  const sorted = p.variants.map((v) => v.price).sort((a, b) => Number(a) - Number(b));
  const lo = sorted[0];
  const hi = sorted[sorted.length - 1];
  return lo === hi ? taka(lo) : `${taka(lo)} – ${taka(hi)}`;
}

/** The range after campaign discounts, or null when no size is discounted. */
export function saleRange(p: Pick<MenuProduct, "variants">): string | null {
  if (!p.variants.some((v) => v.salePrice)) return null;
  return priceRange({ variants: p.variants.map((v) => ({ ...v, price: v.salePrice ?? v.price })) });
}

/** Units left over all sizes; null when any size isn't counted (so it can always be sold). */
export function stockLeft(p: Pick<MenuProduct, "variants">): number | null {
  let sum = 0;
  for (const v of p.variants) {
    if (v.stock === null) return null;
    sum += Math.max(0, v.stock);
  }
  return sum;
}

/** From this many left the till starts showing the count. */
export const LOW_AT = 10;

/** Needs the item sheet: there is a size or an add-on to choose. */
export const hasChoices = (p: Pick<MenuProduct, "variants" | "modifierGroups">): boolean => p.variants.length > 1 || p.modifierGroups.length > 0;

/** Products whose name, category or SKU contain every word. */
export function searchProducts<T extends PosProduct>(products: T[], query: string): T[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return products;
  return products.filter((p) => {
    const hay = `${p.name} ${p.categoryName} ${p.variants.map((v) => v.sku ?? "").join(" ")}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The size whose SKU is exactly what was typed or scanned (barcode scanners type the code, then Enter). */
export function findBySku<T extends PosProduct>(products: T[], code: string): { product: T; variant: T["variants"][number] } | null {
  const sku = code.trim().toLowerCase();
  if (!sku) return null;
  for (const product of products) {
    const variant = product.variants.find((v) => v.sku?.toLowerCase() === sku);
    if (variant) return { product, variant };
  }
  return null;
}
