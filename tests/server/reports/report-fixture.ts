import type { ItemSalesReport, ProductRow } from "@/server/reports/item-sales";

/** Hand-built report shared by the export and route unit tests. */
export const product = (p: Partial<ProductRow>): ProductRow => ({
  productId: 1,
  variantId: 1,
  productName: "Crispy Chicken Wings",
  variantName: "5 pcs",
  categoryName: "Crispy Bites",
  countsPieces: true,
  piecesPerUnit: 5,
  orders: 2,
  quantity: 4,
  refundedQty: 0,
  netQuantity: 4,
  pieces: 20,
  grossRevenue: "1400.00",
  refunds: "0.00",
  netRevenue: "1400.00",
  ...p,
});

export const report: ItemSalesReport = {
  range: { start: "2025-03-09T18:00:00.000Z", end: "2025-03-11T18:00:00.000Z", from: "2025-03-10", to: "2025-03-11" },
  totals: {
    orders: 3,
    grossSales: "1660.00",
    discounts: "0.00",
    tax: "0.00",
    refunds: "100.00",
    netSales: "1560.00",
    piecesSold: 28,
  },
  products: [
    product({}),
    product({ productId: 2, variantId: 7, productName: "Beef, \"Spicy\" Taco", variantName: "8 pcs", piecesPerUnit: 8, orders: 1, quantity: 1, netQuantity: 1, pieces: 8, grossRevenue: "200.00", refunds: "100.00", netRevenue: "100.00" }),
    product({ productId: 3, variantId: 9, productName: "=cmd()", variantName: "250ml", categoryName: "Drinks", countsPieces: false, piecesPerUnit: 0, orders: 1, quantity: 1, netQuantity: 1, pieces: 0, grossRevenue: "60.00", netRevenue: "60.00" }),
  ],
  categories: [
    { categoryName: "Crispy Bites", orders: 3, quantity: 5, refundedQty: 0, netQuantity: 5, pieces: 28, grossRevenue: "1600.00", refunds: "100.00", netRevenue: "1500.00" },
    { categoryName: "Drinks", orders: 1, quantity: 1, refundedQty: 0, netQuantity: 1, pieces: 0, grossRevenue: "60.00", refunds: "0.00", netRevenue: "60.00" },
  ],
  bestByPieces: [],
  bestByRevenue: [],
  slowMovers: [
    { productId: 4, variantId: 11, productName: "Cheese Taco", variantName: "5 pcs", categoryName: "Cheese Taco", countsPieces: true, netQuantity: 0, pieces: 0 },
  ],
};
report.bestByPieces = report.products.slice(0, 2);
report.bestByRevenue = report.products.slice(0, 3);
