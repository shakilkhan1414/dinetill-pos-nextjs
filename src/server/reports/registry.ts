import Decimal from "decimal.js";
import { displayName } from "@/lib/display";
import { assertPermission } from "@/lib/rbac/check";
import { LINE_SALES_NOTE } from "./export/columns";
import { applyTableParams, registerReport, type ReportColumn, type ReportDefinition, type ReportRow } from "./framework";
import { getItemSalesReport } from "./item-sales";
import { SALES_REPORTS } from "./sales-reports";
// Operations & finance reports (9–15) register themselves on import (their own groups).
import "./ops-reports";
import "./finance-reports";

/*
 * Registers every report. Import this module (not framework.ts) wherever the
 * registry is read, so all definitions are present. Registration order is the
 * display order within each group on /admin/reports.
 */

const ITEM_COLUMNS: ReportColumn[] = [
  { key: "category", label: "Category", kind: "text" },
  { key: "product", label: "Product", kind: "text", width: 2 },
  { key: "variant", label: "Variant", kind: "text" },
  { key: "piecesPerUnit", label: "Pieces per unit", kind: "number", align: "right" },
  { key: "orders", label: "Orders", kind: "number", align: "right" },
  { key: "quantity", label: "Quantity", kind: "number", align: "right" },
  { key: "refundedQty", label: "Refunded qty", kind: "number", align: "right" },
  { key: "netQuantity", label: "Net quantity", kind: "number", align: "right" },
  { key: "pieces", label: "Pieces sold", kind: "number", align: "right" },
  { key: "lineSales", label: "Line sales", kind: "money", align: "right" },
  { key: "refunds", label: "Refunds", kind: "money", align: "right" },
  { key: "netRevenue", label: "Net revenue", kind: "money", align: "right" },
];

const sum = (rows: ReportRow[], key: string) => rows.reduce((s, r) => s + Number(r[key] ?? 0), 0);

/** Report 7: the Phase 5 Item Sales Report (product table) as a framework report. */
export const piecesSold: ReportDefinition = {
  slug: "item-pieces",
  title: "Item Sales Report",
  description: "Pieces sold, orders and revenue by product and variant (the Phase 5 item sales report).",
  group: "Sales",
  permission: "reports.sales",
  async run(db, user, p) {
    assertPermission(user, "reports.sales");
    // Only the product rows and period totals are shown: skip the category and slow-mover scans.
    const report = await getItemSalesReport(db, user, p.range, { categories: false, slowMovers: false });
    const rows: ReportRow[] = report.products.map((r) => ({
      category: displayName(r.categoryName),
      product: displayName(r.productName),
      variant: displayName(r.variantName),
      piecesPerUnit: r.piecesPerUnit,
      orders: r.orders,
      quantity: r.quantity,
      refundedQty: r.refundedQty,
      netQuantity: r.netQuantity,
      pieces: r.pieces,
      lineSales: r.grossRevenue,
      refunds: r.refunds,
      netRevenue: r.netRevenue,
    }));
    const filtered = applyTableParams(rows, ITEM_COLUMNS, { search: p.search, sort: p.sort, page: 1, pageSize: "all" }).rows;
    const page = applyTableParams(filtered, ITEM_COLUMNS, { page: p.page, pageSize: p.pageSize });
    const searching = Boolean(p.search?.trim());
    const money = (key: string) => filtered.reduce((s, r) => s.add(String(r[key] ?? 0)), new Decimal(0));
    return {
      columns: ITEM_COLUMNS,
      rows: page.rows,
      total: page.total,
      totals: {
        category: null,
        product: null,
        variant: null,
        piecesPerUnit: null,
        orders: searching ? null : report.totals.orders,
        quantity: sum(filtered, "quantity"),
        refundedQty: sum(filtered, "refundedQty"),
        netQuantity: sum(filtered, "netQuantity"),
        pieces: sum(filtered, "pieces"),
        lineSales: money("lineSales").toFixed(2),
        refunds: money("refunds").toFixed(2),
        netRevenue: money("netRevenue").toFixed(2),
      },
      notes: [
        LINE_SALES_NOTE,
        `Period totals: gross sales ${report.totals.grossSales}, discounts ${report.totals.discounts}, tax ${report.totals.tax}, refunds ${report.totals.refunds}, net sales ${report.totals.netSales}.`,
      ],
    };
  },
};

const [daily, weekly, monthly, yearly, product, category, payments] = SALES_REPORTS;
for (const def of [daily, weekly, monthly, yearly, product, category, piecesSold, payments]) registerReport(def);