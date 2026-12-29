import { describe, expect, it } from "vitest";
import type { ProductRow } from "@/server/reports/item-sales";
import { exportUrl, exportUrlForRange, filterProducts, formatVariantLine, groupByCategory } from "@/components/reports/item-report";

const row = (o: Partial<ProductRow> = {}): ProductRow => ({
  productId: 1,
  variantId: 2,
  productName: "Crispy Chicken Wings",
  variantName: "5 pcs",
  categoryName: "Bites",
  countsPieces: true,
  piecesPerUnit: 5,
  orders: 20,
  quantity: 20,
  refundedQty: 0,
  netQuantity: 20,
  pieces: 100,
  grossRevenue: "2000.00",
  refunds: "0.00",
  netRevenue: "2000.00",
  ...o,
});

describe("formatVariantLine", () => {
  it("formats variant, orders, pieces and net revenue", () => {
    expect(formatVariantLine(row())).toBe("5 pcs · 20 orders · 100 pieces · ৳2,000.00");
  });
  it("uses singular nouns and shows negative net", () => {
    expect(formatVariantLine(row({ orders: 1, pieces: 1, netRevenue: "-120.00" }))).toBe(
      "5 pcs · 1 order · 1 piece · -৳120.00",
    );
  });
});

describe("exportUrl", () => {
  it("builds a preset url", () => {
    expect(exportUrl({ preset: "today" }, "csv")).toBe("/api/reports/item-sales?preset=today&format=csv");
  });
  it("carries custom from/to", () => {
    expect(exportUrl({ preset: "custom", from: "2026-12-01", to: "2026-12-10" }, "xlsx")).toBe(
      "/api/reports/item-sales?preset=custom&from=2026-12-01&to=2026-12-10&format=xlsx",
    );
  });
});

describe("exportUrlForRange", () => {
  it("always pins the displayed range as a custom range", () => {
    expect(exportUrlForRange("2026-12-13", "2026-12-13", "pdf")).toBe("/api/reports/item-sales?preset=custom&from=2026-12-13&to=2026-12-13&format=pdf");
  });
});

describe("groupByCategory / filterProducts", () => {
  const rows = [row(), row({ variantId: 3, variantName: "10 pcs" }), row({ productName: "Coke", categoryName: "Drinks", countsPieces: false, pieces: 0 })];
  it("groups preserving order", () => {
    const g = groupByCategory(rows);
    expect(g.map((x) => x.category)).toEqual(["Bites", "Drinks"]);
    expect(g[0].rows).toHaveLength(2);
  });
  it("searches product, variant and category case-insensitively", () => {
    expect(filterProducts(rows, "coke")).toHaveLength(1);
    expect(filterProducts(rows, "10 PCS")).toHaveLength(1);
    expect(filterProducts(rows, "bites")).toHaveLength(2);
    expect(filterProducts(rows, "  ")).toHaveLength(3);
  });
});
