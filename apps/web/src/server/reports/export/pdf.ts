import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import { DHAKA_TZ } from "@/lib/dates";
import { formatBDT } from "@/lib/money";
import type { ColumnKind, ReportCell, ReportColumn, ReportResult } from "../framework";
import type { MomoSalesReport } from "../momo-sales";
import {
  isNumericCell,
  LINE_SALES_NOTE,
  plainCell,
  productTotalCells,
  REPORT_TITLE,
  summaryCells,
  totalsCells,
  type Cell,
  type ExportMeta,
} from "./columns";

const NUMERIC = new Set<ColumnKind>(["number", "money", "percent"]);

dayjs.extend(utc);
dayjs.extend(timezone);

/*
 * A4 portrait PDF with pdfkit's built-in Helvetica. Helvetica (WinAnsi) has no
 * ৳ glyph and no Bangla script, so amounts print as "Tk 1,234.00" (no font
 * file is bundled). Names are printed as stored; non-Latin names would need a
 * bundled Unicode font.
 */

const MARGIN = 40;

// apps/web/public/brand/momobucks-logo.png, derived from this file (src/server/reports/export/pdf.ts).
const LOGO_FILE = path.resolve(/*turbopackIgnore: true*/ path.dirname(fileURLToPath(import.meta.url)), "../../../../public/brand/momobucks-logo.png");
const LOGO_W = 96;
const LOGO_H = Math.round((LOGO_W * 350) / 640);

/** Momobucks logo centred at the top of the first page; returns the y where the content can start (a missing file is skipped). */
export function drawLogo(doc: PDFKit.PDFDocument): number {
  if (!fs.existsSync(LOGO_FILE)) return MARGIN;
  doc.image(LOGO_FILE, (doc.page.width - LOGO_W) / 2, MARGIN - 6, { width: LOGO_W });
  return MARGIN - 6 + LOGO_H + 10;
}
/** Table/summary row pitch; every cell is clipped to one line inside it. */
export const ROW_H = 16;
const CELL_PAD_Y = 4;
const FONT = "Helvetica";
const BOLD = "Helvetica-Bold";

const tk = (v: string) => formatBDT(v, { symbol: "Tk" });
const n = (v: number) => v.toLocaleString("en-US");
const plain = (v: string) => formatBDT(v, { symbol: "Tk" }).replace("Tk ", "");

type Col = { header: string; width: number; align: "left" | "right" };

/**
 * One-line cell: pdfkit wraps even with lineBreak:false, so the text box gets
 * a fixed height (ROW_H − padding) and an ellipsis; a long name is cut, never
 * spilled into the next row.
 */
export function drawCell(
  doc: PDFKit.PDFDocument,
  value: string,
  x: number,
  y: number,
  width: number,
  align: "left" | "right" = "left",
) {
  doc.text(value, x, y, { width, height: ROW_H - CELL_PAD_Y, align, ellipsis: true });
}

function show(c: Cell): string {
  if (c.kind === "money") return tk(c.value);
  if (c.kind === "int") return n(c.value);
  return c.value;
}

export function toPdf(report: MomoSalesReport): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "A4",
    layout: "portrait",
    margin: MARGIN,
    info: { Title: REPORT_TITLE, Author: "Momobucks POS" },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const left = MARGIN;
  const width = doc.page.width - MARGIN * 2;
  const bottom = () => doc.page.height - MARGIN;

  // Title + range
  doc.font(BOLD).fontSize(16).text(REPORT_TITLE, left, drawLogo(doc), { width });
  const period = report.range.from === report.range.to ? report.range.from : `${report.range.from} to ${report.range.to}`;
  doc.font(FONT).fontSize(10).fillColor("#444").text(`Period: ${period} (Asia/Dhaka)`, { width });
  doc.text(`Generated: ${dayjs().tz(DHAKA_TZ).format("YYYY-MM-DD HH:mm")}`, { width });
  doc.fillColor("black").moveDown(0.8);

  // Summary (two columns of label/value pairs)
  doc.font(BOLD).fontSize(12).text("Summary", left, doc.y, { width });
  doc.moveDown(0.3);
  const items = summaryCells(report).filter(([label]) => label !== "From" && label !== "To");
  const half = Math.ceil(items.length / 2);
  const top = doc.y;
  const colW = width / 2;
  items.forEach(([label, c], i) => {
    const x = left + (i < half ? 0 : colW);
    const y = top + (i % half) * ROW_H;
    doc.font(FONT).fontSize(10);
    drawCell(doc, label, x, y, colW * 0.5);
    doc.font(BOLD);
    drawCell(doc, show(c), x + colW * 0.5, y, colW * 0.45, "right");
  });
  doc.y = top + half * ROW_H + 4;
  doc.font(FONT).fontSize(8).fillColor("#555").text(LINE_SALES_NOTE, left, doc.y, { width });
  doc.fillColor("black");
  doc.y += 10;

  // Product table
  const cols: Col[] = [
    { header: "Product — Variant", width: 140, align: "left" },
    { header: "Orders", width: 40, align: "right" },
    { header: "Qty", width: 35, align: "right" },
    { header: "Refunded", width: 50, align: "right" },
    { header: "Pieces", width: 45, align: "right" },
    { header: "Line sales (Tk)", width: 75, align: "right" },
    { header: "Refunds (Tk)", width: 65, align: "right" },
    { header: "Net (Tk)", width: 65, align: "right" },
  ];
  const tableW = cols.reduce((s, c) => s + c.width, 0);

  const drawRow = (values: string[], bold: boolean) => {
    if (doc.y + ROW_H > bottom()) {
      doc.addPage();
      doc.y = MARGIN;
      drawHeader();
    }
    const y = doc.y;
    let x = left;
    doc.font(bold ? BOLD : FONT).fontSize(9);
    values.forEach((v, i) => {
      drawCell(doc, v, x + 2, y + CELL_PAD_Y, cols[i].width - 4, cols[i].align);
      x += cols[i].width;
    });
    doc.moveTo(left, y + ROW_H).lineTo(left + tableW, y + ROW_H).strokeColor("#dddddd").lineWidth(0.5).stroke();
    doc.y = y + ROW_H;
  };
  function drawHeader() {
    const y = doc.y;
    doc.rect(left, y, tableW, ROW_H).fill("#eeeeee").fillColor("black");
    let x = left;
    doc.font(BOLD).fontSize(9);
    for (const c of cols) {
      drawCell(doc, c.header, x + 2, y + CELL_PAD_Y, c.width - 4, c.align);
      x += c.width;
    }
    doc.y = y + ROW_H;
  }

  doc.font(BOLD).fontSize(12).text("Sales by product", left, doc.y, { width });
  doc.moveDown(0.3);
  if (report.products.length === 0) {
    doc.font(FONT).fontSize(10).text("No sales in this period.", left, doc.y, { width });
  } else {
    drawHeader();
    for (const p of report.products) {
      drawRow(
        [
          `${p.productName} — ${p.variantName}`,
          n(p.orders),
          n(p.quantity),
          n(p.refundedQty),
          n(p.pieces),
          plain(p.grossRevenue),
          plain(p.refunds),
          plain(p.netRevenue),
        ],
        false,
      );
    }
    const t = productTotalCells(report);
    const cell = (i: number) => {
      const c = t[i];
      return c.kind === "money" ? plain(c.value) : show(c);
    };
    drawRow(["Total", cell(4), cell(5), cell(6), cell(8), cell(9), cell(10), cell(11)],
      true,
    );
  }

  doc.end();
  return done;
}

// ───────────────────── Generic (any ReportResult) ─────────────────────

/** Display text of one generic cell (money without the symbol: the header says Tk). */
function genericShow(kind: ColumnKind, v: ReportCell): string {
  if (v === null || v === "") return "";
  if (isNumericCell(kind, v)) {
    if (kind === "money") return plain(String(v));
    if (kind === "percent") return `${Number(v).toFixed(2)}%`;
    return Number(v).toLocaleString("en-US", { maximumFractionDigits: 3 });
  }
  return plainCell(kind, v);
}

/** The strings the PDF table prints: header labels, every row and the totals row. */
export function pdfTable(result: ReportResult): { headers: string[]; rows: string[][]; total: string[] | null } {
  const line = (cells: ReportCell[]) => cells.map((v, i) => genericShow(result.columns[i].kind, v));
  const totals = totalsCells(result);
  return {
    headers: result.columns.map((c) => (c.kind === "money" ? `${c.label} (Tk)` : c.label)),
    rows: result.rows.map((r) => line(result.columns.map((c) => r[c.key] ?? null))),
    total: totals ? line(totals) : null,
  };
}

const weight = (c: ReportColumn) => c.width ?? (c.kind === "text" ? 1.6 : c.kind === "datetime" ? 1.3 : 1);

/** Any report as an A4 PDF (landscape beyond 7 columns): title, period, table with repeated header, totals, notes. */
export function reportToPdf(result: ReportResult, meta: ExportMeta): Promise<Buffer> {
  const landscape = result.columns.length > 7;
  const title = `Momobucks — ${meta.title}`;
  const doc = new PDFDocument({
    size: "A4",
    layout: landscape ? "landscape" : "portrait",
    margin: MARGIN,
    info: { Title: title, Author: "Momobucks POS" },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const left = MARGIN;
  const width = doc.page.width - MARGIN * 2;
  const bottom = () => doc.page.height - MARGIN;

  doc.font(BOLD).fontSize(16).text(title, left, drawLogo(doc), { width });
  const period = meta.from === meta.to ? meta.from : `${meta.from} to ${meta.to}`;
  doc.font(FONT).fontSize(10).fillColor("#444").text(`Period: ${period} (Asia/Dhaka)`, { width });
  doc.text(`Generated: ${dayjs().tz(DHAKA_TZ).format("YYYY-MM-DD HH:mm")}`, { width });
  doc.fillColor("black").moveDown(0.8);

  const table = pdfTable(result);
  const totalWeight = result.columns.reduce((s, c) => s + weight(c), 0);
  const cols: Col[] = result.columns.map((c, i) => ({
    header: table.headers[i],
    width: (width * weight(c)) / totalWeight,
    align: c.align ?? (NUMERIC.has(c.kind) ? "right" : "left"),
  }));

  function drawHeader() {
    const y = doc.y;
    doc.rect(left, y, width, ROW_H).fill("#eeeeee").fillColor("black");
    let x = left;
    doc.font(BOLD).fontSize(8);
    for (const c of cols) {
      drawCell(doc, c.header, x + 2, y + CELL_PAD_Y, c.width - 4, c.align);
      x += c.width;
    }
    doc.y = y + ROW_H;
  }
  const drawRow = (values: string[], bold: boolean) => {
    if (doc.y + ROW_H > bottom()) {
      doc.addPage();
      doc.y = MARGIN;
      drawHeader();
    }
    const y = doc.y;
    let x = left;
    doc.font(bold ? BOLD : FONT).fontSize(8);
    values.forEach((v, i) => {
      drawCell(doc, v, x + 2, y + CELL_PAD_Y, cols[i].width - 4, cols[i].align);
      x += cols[i].width;
    });
    doc.moveTo(left, y + ROW_H).lineTo(left + width, y + ROW_H).strokeColor("#dddddd").lineWidth(0.5).stroke();
    doc.y = y + ROW_H;
  };

  if (table.rows.length === 0) {
    doc.font(FONT).fontSize(10).text("No data for this period.", left, doc.y, { width });
  } else {
    drawHeader();
    for (const r of table.rows) drawRow(r, false);
    if (table.total) drawRow(table.total, true);
  }

  const notes = result.notes ?? [];
  if (notes.length) {
    doc.y += 8;
    doc.font(FONT).fontSize(8).fillColor("#555");
    for (const n of notes) {
      if (doc.y + ROW_H > bottom()) {
        doc.addPage();
        doc.y = MARGIN;
      }
      doc.text(n, left, doc.y, { width });
    }
    doc.fillColor("black");
  }

  doc.end();
  return done;
}
