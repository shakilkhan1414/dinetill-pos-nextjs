import Decimal from "decimal.js";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { DHAKA_TZ } from "@/lib/dates";
import type { ColumnKind, ReportCell, ReportResult } from "../framework";
import type { CategoryRow, MomoSalesReport, ProductRow } from "../momo-sales";

dayjs.extend(utc);
dayjs.extend(timezone);

/** Shared column layout of the product / category tables in every export format. */
export type Cell = { kind: "text"; value: string } | { kind: "int"; value: number } | { kind: "money"; value: string };

const text = (value: string): Cell => ({ kind: "text", value });
const int = (value: number): Cell => ({ kind: "int", value });
const amount = (value: string): Cell => ({ kind: "money", value });

export const PRODUCT_HEADERS = [
  "Category",
  "Product",
  "Variant",
  "Pieces per unit",
  "Orders",
  "Quantity",
  "Refunded qty",
  "Net quantity",
  "Momo pieces",
  "Line sales",
  "Refunds",
  "Net revenue",
] as const;

export function productCells(p: ProductRow): Cell[] {
  return [
    text(p.categoryName),
    text(p.productName),
    text(p.variantName),
    int(p.piecesPerUnit),
    int(p.orders),
    int(p.quantity),
    int(p.refundedQty),
    int(p.netQuantity),
    int(p.pieces),
    amount(p.grossRevenue),
    amount(p.refunds),
    amount(p.netRevenue),
  ];
}

const sumMoney = (xs: string[]) => xs.reduce((s, x) => s.add(x), new Decimal(0)).toFixed(2);
const sumInt = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

/**
 * Total row of the product table: orders = distinct sale orders (report
 * totals); quantities, pieces and revenue are column sums.
 */
export function productTotalCells(r: MomoSalesReport): Cell[] {
  const ps = r.products;
  return [
    text("TOTAL"),
    text(""),
    text(""),
    text(""),
    int(r.totals.orders),
    int(sumInt(ps.map((p) => p.quantity))),
    int(sumInt(ps.map((p) => p.refundedQty))),
    int(sumInt(ps.map((p) => p.netQuantity))),
    int(r.totals.momoPieces),
    amount(sumMoney(ps.map((p) => p.grossRevenue))),
    amount(sumMoney(ps.map((p) => p.refunds))),
    amount(sumMoney(ps.map((p) => p.netRevenue))),
  ];
}

export const CATEGORY_HEADERS = [
  "Category",
  "Orders",
  "Quantity",
  "Refunded qty",
  "Net quantity",
  "Momo pieces",
  "Line sales",
  "Refunds",
  "Net revenue",
] as const;

export function categoryCells(c: CategoryRow): Cell[] {
  return [
    text(c.categoryName),
    int(c.orders),
    int(c.quantity),
    int(c.refundedQty),
    int(c.netQuantity),
    int(c.pieces),
    amount(c.grossRevenue),
    amount(c.refunds),
    amount(c.netRevenue),
  ];
}

/** Category total row: orders = distinct sale orders, the rest are column sums. */
export function categoryTotalCells(r: MomoSalesReport): Cell[] {
  const cs = r.categories;
  return [
    text("TOTAL"),
    int(r.totals.orders),
    int(sumInt(cs.map((c) => c.quantity))),
    int(sumInt(cs.map((c) => c.refundedQty))),
    int(sumInt(cs.map((c) => c.netQuantity))),
    int(r.totals.momoPieces),
    amount(sumMoney(cs.map((c) => c.grossRevenue))),
    amount(sumMoney(cs.map((c) => c.refunds))),
    amount(sumMoney(cs.map((c) => c.netRevenue))),
  ];
}

/** Summary lines (label, cell) shared by the XLSX summary sheet and the PDF. */
export function summaryCells(r: MomoSalesReport): [string, Cell][] {
  return [
    ["From", text(r.range.from)],
    ["To", text(r.range.to)],
    ["Orders", int(r.totals.orders)],
    ["Momo pieces sold", int(r.totals.momoPieces)],
    ["Gross sales", amount(r.totals.grossSales)],
    ["Discounts", amount(r.totals.discounts)],
    ["Tax", amount(r.totals.tax)],
    ["Refunds", amount(r.totals.refunds)],
    ["Net sales", amount(r.totals.netSales)],
  ];
}

export const REPORT_TITLE = "Momobucks — Momo Sales Report";

/** "Line sales" = Σ OrderItem.lineTotal (after item discounts). */
export const LINE_SALES_NOTE =
  "Line sales = sum of item line totals (after item discounts); they exclude order-level discount and tax, so they can differ from gross sales.";

// ───────────────────── Generic (any ReportResult) ─────────────────────

/** What every generic export needs besides the result. */
export type ExportMeta = {
  slug: string;
  title: string;
  /** Inclusive Dhaka days (YYYY-MM-DD). */
  from: string;
  to: string;
};

const NUMERIC_KINDS = new Set<ColumnKind>(["number", "money", "percent"]);

/** True when a cell of `kind` holds a real number (safe to write unquoted / as a number). */
export function isNumericCell(kind: ColumnKind, v: ReportCell): v is string | number {
  if (!NUMERIC_KINDS.has(kind) || v === null || v === "") return false;
  return Number.isFinite(Number(v));
}

/**
 * Dhaka "YYYY-MM-DD HH:mm" for datetime cells; date cells are calendar days
 * (YYYY-MM-DD, unchanged; a full ISO instant becomes its Dhaka day); text unchanged.
 */
export function plainCell(kind: ColumnKind, v: ReportCell): string {
  if (v === null) return "";
  if (kind === "datetime") {
    const d = dayjs(String(v));
    return d.isValid() ? d.tz(DHAKA_TZ).format("YYYY-MM-DD HH:mm") : String(v);
  }
  if (kind === "date" && String(v).includes("T")) {
    const d = dayjs(String(v));
    return d.isValid() ? d.tz(DHAKA_TZ).format("YYYY-MM-DD") : String(v);
  }
  if (kind === "money" && isNumericCell(kind, v)) return new Decimal(String(v)).toFixed(2);
  return String(v);
}

/**
 * Totals row cells in column order; the first column reads "TOTAL" when the
 * report leaves it empty (it always should for label columns).
 */
export function totalsCells(result: ReportResult): ReportCell[] | null {
  if (!result.totals) return null;
  return result.columns.map((c, i) => {
    const v = result.totals![c.key] ?? null;
    return i === 0 && (v === null || v === "") ? "TOTAL" : v;
  });
}

/** `momobucks-<slug>-YYYYMMDD-YYYYMMDD.<ext>` */
export function genericFilename(meta: ExportMeta, ext: string): string {
  const compact = (ymd: string) => ymd.replaceAll("-", "");
  const slug = meta.slug.replace(/[^a-z0-9-]/gi, "");
  return `momobucks-${slug}-${compact(meta.from)}-${compact(meta.to)}.${ext}`;
}
