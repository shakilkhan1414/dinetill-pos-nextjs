import { formatBDT } from "@/lib/money";
import type { ProductRow } from "@/server/reports/item-sales";

/** Pure, client-safe helpers for the Item Sales report UI. */

export type ExportFormat = "csv" | "xlsx" | "pdf";

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** "5 pcs · 20 orders · 100 pieces · ৳2,000.00" */
export function formatVariantLine(row: Pick<ProductRow, "variantName" | "orders" | "pieces" | "netRevenue">): string {
  return [
    row.variantName,
    plural(row.orders, "order", "orders"),
    plural(row.pieces, "piece", "pieces"),
    formatBDT(row.netRevenue),
  ].join(" · ");
}

export function exportUrl(params: { preset: string; from?: string; to?: string }, format: ExportFormat): string {
  const qs = new URLSearchParams({ preset: params.preset });
  if (params.preset === "custom") {
    if (params.from) qs.set("from", params.from);
    if (params.to) qs.set("to", params.to);
  }
  qs.set("format", format);
  return `/api/reports/item-sales?${qs.toString()}`;
}

/**
 * Export link for exactly the range on screen (inclusive Dhaka dates): always
 * preset=custom, so a click after midnight still exports what is displayed.
 */
export function exportUrlForRange(from: string, to: string, format: ExportFormat): string {
  return exportUrl({ preset: "custom", from, to }, format);
}

export function groupByCategory(rows: ProductRow[]): { category: string; rows: ProductRow[] }[] {
  const map = new Map<string, ProductRow[]>();
  for (const r of rows) {
    const list = map.get(r.categoryName);
    if (list) list.push(r);
    else map.set(r.categoryName, [r]);
  }
  return [...map.entries()].map(([category, rs]) => ({ category, rows: rs }));
}

export function filterProducts(rows: ProductRow[], query: string): ProductRow[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((r) => `${r.productName} ${r.variantName} ${r.categoryName}`.toLowerCase().includes(q));
}
