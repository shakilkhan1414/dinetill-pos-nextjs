import type { MomoSalesReport } from "../momo-sales";
import type { ColumnKind, ReportCell, ReportResult } from "../framework";
import { isNumericCell, plainCell, PRODUCT_HEADERS, productCells, productTotalCells, totalsCells, type Cell } from "./columns";

const BOM = "\uFEFF";

/** RFC 4180 quoting; text starting with = + - @ (after optional whitespace) is prefixed with ' so spreadsheets never run it. */
export function textField(s: string): string {
  const safe = /^\s*[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function field(c: Cell): string {
  return c.kind === "text" ? textField(c.value) : String(c.value); // amounts: plain 2dp numbers, no ৳
}

/** Product/variant table of the report as UTF-8 CSV (with BOM for Excel), CRLF line ends, total row last. */
export function toCsv(report: MomoSalesReport): string {
  const lines = [
    PRODUCT_HEADERS.map(textField).join(","),
    ...report.products.map((p) => productCells(p).map(field).join(",")),
    productTotalCells(report).map(field).join(","),
  ];
  return BOM + lines.join("\r\n") + "\r\n";
}

/**
 * Any report as UTF-8 CSV (BOM, CRLF): header labels, every row, totals row
 * last. Numeric cells (number/money/percent) are written as plain numbers;
 * every other cell goes through the formula-safe `textField`.
 */
export function reportToCsv(result: ReportResult): string {
  const cell = (kind: ColumnKind, v: ReportCell) => (isNumericCell(kind, v) ? plainCell(kind, v) : textField(plainCell(kind, v)));
  const line = (cells: ReportCell[]) => cells.map((v, i) => cell(result.columns[i].kind, v)).join(",");
  const lines = [
    result.columns.map((c) => textField(c.label)).join(","),
    ...result.rows.map((r) => line(result.columns.map((c) => r[c.key] ?? null))),
  ];
  const totals = totalsCells(result);
  if (totals) lines.push(line(totals));
  return BOM + lines.join("\r\n") + "\r\n";
}
