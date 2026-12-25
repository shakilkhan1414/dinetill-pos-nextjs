import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import type { MomoSalesReport } from "@/server/reports/momo-sales";
import { reportFilename } from "@/server/reports/momo-sales";
import { toCsv } from "@/server/reports/export/csv";
import { toXlsx } from "@/server/reports/export/xlsx";
import { drawCell, ROW_H, toPdf } from "@/server/reports/export/pdf";
import { product, report } from "./report-fixture";

describe("reportFilename", () => {
  it("uses the inclusive Dhaka days", () => {
    expect(reportFilename(report, "csv")).toBe("momobucks-momo-sales-20250310-20250311.csv");
  });
});

describe("toCsv", () => {
  const csv = toCsv(report);
  const lines = csv.slice(1).split("\r\n");

  it("starts with a UTF-8 BOM and a header", () => {
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(lines[0]).toBe(
      "Category,Product,Variant,Pieces per unit,Orders,Quantity,Refunded qty,Net quantity,Momo pieces,Line sales,Refunds,Net revenue",
    );
  });

  it("has one row per product with plain-number amounts, then a total row", () => {
    expect(lines[1]).toBe("Steamed Momo,Chicken Steamed Momo,5 pcs,5,2,4,0,4,20,1400.00,0.00,1400.00");
    expect(lines[2]).toBe('Steamed Momo,"Beef, ""Spicy"" Momo",8 pcs,8,1,1,0,1,8,200.00,100.00,100.00');
    expect(lines[4]).toBe("TOTAL,,,,3,6,0,6,28,1660.00,100.00,1560.00");
    expect(csv).not.toContain("৳");
  });

  it("neutralises spreadsheet formulas in text cells, also after leading whitespace", () => {
    expect(lines[3]).toContain(",'=cmd(),");
    const spaced = toCsv({ ...report, products: [product({ productName: "  +SUM(A1)", variantName: "-5 pcs" })] });
    expect(spaced.split("\r\n")[1]).toContain(",'  +SUM(A1),'-5 pcs,");
  });
});

describe("toXlsx", () => {
  it("opens with exceljs and has Summary, Products and Categories sheets", async () => {
    const buf = await toXlsx(report);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Summary", "Products", "Categories"]);
    const products = wb.getWorksheet("Products")!;
    expect(products.getRow(1).getCell(2).value).toBe("Product");
    expect(products.getRow(2).getCell(9).value).toBe(20);
    expect(products.getRow(2).getCell(10).value).toBe(1400);
    expect(products.getRow(2).getCell(10).numFmt).toBe("#,##0.00");
    expect(products.rowCount).toBe(1 + 3 + 1); // header + rows + total
    expect(wb.getWorksheet("Categories")!.rowCount).toBe(1 + 2 + 1);
  });
});

const LONG = "Extra Special Chicken Cheese Jhol Momo With Sesame Tomato Achar And Spring Onion Topping";

const pageCount = (buf: Buffer) => (buf.toString("latin1").match(/\/Type \/Page\b(?!s)/g) ?? []).length;

describe("toPdf", () => {
  it("drawCell keeps a long name on one line inside the row", () => {
    const doc = new PDFDocument({ size: "A4", margin: 40 });
    doc.font("Helvetica").fontSize(9);
    const wrapped = doc.heightOfString(LONG, { width: 136 });
    expect(wrapped).toBeGreaterThan(ROW_H); // would wrap without clipping
    const y = 100;
    drawCell(doc, LONG, 42, y, 136);
    expect(doc.y - y).toBeLessThanOrEqual(ROW_H - 4);
    doc.fontSize(10);
    drawCell(doc, LONG, 42, 200, 120, "right");
    expect(doc.y - 200).toBeLessThanOrEqual(ROW_H - 4);
    doc.end();
  });

  it("long product names do not add pages (rows advance one line each)", async () => {
    const many = (name: string) => ({
      ...report,
      products: Array.from({ length: 60 }, (_, i) => product({ productName: `${name} ${i}` })),
    });
    const short = await toPdf(many("Momo"));
    const long = await toPdf(many(LONG));
    expect(pageCount(short)).toBeGreaterThanOrEqual(2);
    expect(pageCount(long)).toBe(pageCount(short));
  });

  it("produces a PDF document", async () => {
    const buf = await toPdf(report);
    expect(buf.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(buf.length).toBeGreaterThan(1000);
  });

  it("handles an empty report", async () => {
    const empty: MomoSalesReport = { ...report, products: [], categories: [], bestByPieces: [], bestByRevenue: [], slowMovers: [] };
    const buf = await toPdf(empty);
    expect(buf.subarray(0, 4).toString("latin1")).toBe("%PDF");
  });
});
