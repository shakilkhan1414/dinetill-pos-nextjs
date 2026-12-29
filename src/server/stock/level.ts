import type { StockRow } from "./stock";

/** Browser-safe: how a counted item is doing. */
export type StockLevel = "out" | "low" | "ok";
export const stockLevel = (r: Pick<StockRow, "quantity" | "lowStockAt">): StockLevel =>
  r.quantity <= 0 ? "out" : r.quantity <= r.lowStockAt ? "low" : "ok";
