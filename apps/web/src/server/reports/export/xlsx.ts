import ExcelJS from "exceljs";
import type { ColumnKind, ReportCell, ReportResult } from "../framework";
import type { MomoSalesReport, ProductRow, SlowMoverRow } from "../momo-sales";
import {
  isNumericCell,
  plainCell,
  totalsCells,
  type ExportMeta,
  CATEGORY_HEADERS,
  LINE_SALES_NOTE,
  categoryCells,
  categoryTotalCells,
  PRODUCT_HEADERS,
  productCells,
  productTotalCells,
  REPORT_TITLE,
  summaryCells,
  type Cell,
} from "./columns";

const MONEY_FMT = "#,##0.00";
const INT_FMT = "#,##0";

function cellValue(c: Cell): string | number {
  return c.kind === "money" ? Number(c.value) : c.value;
}

function format(cell: ExcelJS.Cell, c: Cell) {
  if (c.kind === "money") cell.numFmt = MONEY_FMT;
  else if (c.kind === "int") cell.numFmt = INT_FMT;
}

function addRow(ws: ExcelJS.Worksheet, cells: Cell[], bold = false) {
  const row = ws.addRow(cells.map(cellValue));
  cells.forEach((c, i) => format(row.getCell(i + 1), c));
  if (bold) row.font = { bold: true };
  return row;
}

function table(ws: ExcelJS.Worksheet, headers: readonly string[], rows: Cell[][], total: Cell[], textCols: number) {
  const head = ws.addRow([...headers]);
  head.font = { bold: true };
  for (const r of rows) addRow(ws, r);
  addRow(ws, total, true);
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.columns.forEach((col, i) => {
    col.width = i < textCols ? 24 : 14;
  });
}

const label = (p: Pick<ProductRow | SlowMoverRow, "productName" | "variantName">) => `${p.productName} — ${p.variantName}`;

/** Workbook: Summary (totals, best sellers, slow movers), Products, Categories. */
export async function toXlsx(report: MomoSalesReport): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Momobucks POS";
  wb.created = new Date();

  const summary = wb.addWorksheet("Summary");
  summary.addRow([REPORT_TITLE]).font = { bold: true, size: 14 };
  summary.addRow([]);
  for (const [name, c] of summaryCells(report)) {
    const row = summary.addRow([name, cellValue(c)]);
    format(row.getCell(2), c);
  }
  summary.addRow([]);
  summary.addRow([LINE_SALES_NOTE]).font = { italic: true, color: { argb: "FF555555" } };
  const section = (title: string, headers: string[], rows: (string | number)[][], moneyCol?: number) => {
    summary.addRow([]);
    summary.addRow([title]).font = { bold: true };
    summary.addRow(headers).font = { bold: true };
    if (rows.length === 0) summary.addRow(["No sales in this period"]);
    for (const r of rows) {
      const row = summary.addRow(r);
      row.getCell(2).numFmt = moneyCol === 2 ? MONEY_FMT : INT_FMT;
    }
  };
  section(
    "Best sellers by momo pieces",
    ["Product", "Momo pieces"],
    report.bestByPieces.map((p) => [label(p), p.pieces]),
  );
  section(
    "Best sellers by net revenue",
    ["Product", "Net revenue"],
    report.bestByRevenue.map((p) => [label(p), Number(p.netRevenue)]),
    2,
  );
  section(
    "Slow movers (lowest net quantity)",
    ["Product", "Net quantity"],
    report.slowMovers.map((s) => [label(s), s.netQuantity]),
  );
  summary.getColumn(1).width = 40;
  summary.getColumn(2).width = 16;

  table(wb.addWorksheet("Products"), PRODUCT_HEADERS, report.products.map(productCells), productTotalCells(report), 3);
  table(
    wb.addWorksheet("Categories"),
    CATEGORY_HEADERS,
    report.categories.map(categoryCells),
    categoryTotalCells(report),
    1,
  );

  return Buffer.from(await wb.xlsx.writeBuffer());
}

const PERCENT_FMT = '0.00"%"';

function genericValue(kind: ColumnKind, v: ReportCell): string | number | null {
  if (v === null || v === "") return null;
  if (isNumericCell(kind, v)) return Number(v);
  return plainCell(kind, v); // text stays a string cell (never a formula)
}

function genericFormat(cell: ExcelJS.Cell, kind: ColumnKind, v: ReportCell) {
  if (!isNumericCell(kind, v)) return;
  if (kind === "money") cell.numFmt = MONEY_FMT;
  else if (kind === "percent") cell.numFmt = PERCENT_FMT;
  else if (Number.isInteger(Number(v))) cell.numFmt = INT_FMT;
}

/** Sheet names: ≤ 31 chars, none of : \ / ? * [ ] */
const sheetName = (s: string) => s.replace(/[:\\/?*[\]]/g, " ").slice(0, 31) || "Report";

/** Any report as a workbook: the table (header, rows, bold totals) and an "About" sheet (title, period, notes). */
export async function reportToXlsx(result: ReportResult, meta: ExportMeta): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Momobucks POS";
  wb.created = new Date();

  const ws = wb.addWorksheet(sheetName(meta.title));
  ws.addRow(result.columns.map((c) => c.label)).font = { bold: true };
  const add = (cells: ReportCell[], bold = false) => {
    const row = ws.addRow(cells.map((v, i) => genericValue(result.columns[i].kind, v)));
    cells.forEach((v, i) => genericFormat(row.getCell(i + 1), result.columns[i].kind, v));
    if (bold) row.font = { bold: true };
  };
  for (const r of result.rows) add(result.columns.map((c) => r[c.key] ?? null));
  const totals = totalsCells(result);
  if (totals) add(totals, true);
  ws.views = [{ state: "frozen", ySplit: 1 }];
  result.columns.forEach((c, i) => {
    ws.getColumn(i + 1).width = c.kind === "text" ? 24 * (c.width ?? 1) : c.kind === "datetime" ? 18 : 14;
  });

  const about = wb.addWorksheet("About");
  about.addRow([`Momobucks — ${meta.title}`]).font = { bold: true, size: 14 };
  about.addRow(["From", meta.from]);
  about.addRow(["To", meta.to]);
  about.addRow(["Rows", result.rows.length]);
  for (const n of result.notes ?? []) about.addRow([n]).font = { italic: true, color: { argb: "FF555555" } };
  about.getColumn(1).width = 40;
  about.getColumn(2).width = 16;

  return Buffer.from(await wb.xlsx.writeBuffer());
}
