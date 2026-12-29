import { describe, expect, it } from "vitest";
import { findBySku, hasChoices, priceRange, saleRange, searchProducts, stockLeft, type PosProduct } from "@/components/pos/product";
import { stockLevel } from "@/server/stock/level";

type Variant = PosProduct["variants"][number];
const size = (v: Partial<Variant>): Variant => ({ id: 1, name: "Regular", price: "100.00", salePrice: null, sku: null, stock: null, ...v }) as Variant;
const product = (p: Partial<PosProduct>): PosProduct => ({ id: 1, name: "Burger", categoryId: 1, categoryName: "Burgers", modifierGroups: [], variants: [size({})], ...p }) as PosProduct;

const burger = product({ variants: [size({ id: 1, price: "250.00", sku: "BRG-L" }), size({ id: 2, price: "180.00", salePrice: "150.00", sku: "BRG-S" })] });
const cola = product({ id: 2, name: "Cola", categoryName: "Drinks", variants: [size({ id: 3, sku: "COLA", stock: 4 })] });

describe("menu items at the till", () => {
  it("shows the lowest and highest price, and the campaign prices when there are any", () => {
    expect(priceRange(burger)).toBe("৳180 – ৳250");
    expect(saleRange(burger)).toBe("৳150 – ৳250");
    expect([priceRange(cola), saleRange(cola)]).toEqual(["৳100", null]);
  });
  it("counts stock only when every size is counted", () => {
    expect(stockLeft(cola)).toBe(4);
    expect(stockLeft(product({ variants: [size({ stock: 4 }), size({ id: 2, stock: null })] }))).toBeNull();
    expect(stockLeft(product({ variants: [size({ stock: -2 }), size({ id: 2, stock: 3 })] }))).toBe(3);
  });
  it("opens the item sheet only when there is something to choose", () => {
    expect(hasChoices(burger)).toBe(true);
    expect(hasChoices(cola)).toBe(false);
  });
  it("finds by every word over name, category and SKU", () => {
    expect(searchProducts([burger, cola], "drinks co")).toEqual([cola]);
    expect(searchProducts([burger, cola], "brg-s")).toEqual([burger]);
    expect(searchProducts([burger, cola], " ")).toHaveLength(2);
  });
  it("matches a scanned code exactly", () => {
    expect(findBySku([burger, cola], "brg-s ")?.variant.id).toBe(2);
    expect(findBySku([burger, cola], "brg")).toBeNull();
    expect(findBySku([burger, cola], "")).toBeNull();
  });
  it("grades the stock left", () => {
    expect([0, -1, 5, 6].map((quantity) => stockLevel({ quantity, lowStockAt: 5 }))).toEqual(["out", "out", "low", "ok"]);
  });
});
