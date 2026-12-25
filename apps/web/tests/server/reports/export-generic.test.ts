import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { genericFilename, type ExportMeta } from "@/server/reports/export/columns";
import { reportToCsv } from "@/server/reports/export/csv";
import { pdfTable, reportToPdf } from "@/server/reports/export/pdf";
import { reportToXlsx } from "@/server/reports/export/xlsx";
import type { ReportResult } from "@/server/reports/framework";

const meta: ExportMeta = { slug: "product-sales", title: "Product sales", from: "2025-03-10", to: "2025-03-11" };

const result: ReportResult = {
  columns: [
    { key: "product", label: "Product", kind: "text" },
    { key: "day", label: "Day", kind: "date" },
    { key: "at", label: "At", kind: "datetime" },
    { key: "qty", label: "Qty", kind: "number" },
    { key: "net", label: "Net", kind: "money" },
    { key: "share", label: "Share %", kind: "percent" },
  ],
  rows: [
    { product: "Chicken Momo", day: "2025-03-10", at: "2025-03-10T06:00:00.000Z", qty: 4, net: "400.00", share: 80 },
    { product: '=HYPERLINK("x")', day: "2025-03-11", at: null, qty: 1, net: "-100.00", share: 20 },
    { product: "  +SUM(A1)", day: null, at: null, qty: 0, net: "0.00", share: 0 },
    { product: "@cmd, \"quoted\"", day: null, at: null, qty: 2, net: "200.50", share: 0 },
  ],
  total: 4,
  totals: { product: null, day: null, at: null, qty: 7, net: "500.50", share: 100 },
  notes: ["Line sales note."],
};

describe("genericFilename", () => {
  it("uses slug and inclusive days", () => {
    expect(genericFilename(meta, "csv")).toBe("momobucks-product-sales-20250310-20250311.csv");
  });
});

describe("reportToCsv", () => {
  const csv = reportToCsv(result);
  const lines = csv.slice(1).split("\r\n");

  it("has a BOM, header, every row and the totals row", () => {
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(lines[0]).toBe("Product,Day,At,Qty,Net,Share %");
    expect(lines[1]).toBe("Chicken Momo,2025-03-10,2025-03-10 12:00,4,400.00,80");
    expect(lines[5]).toBe("TOTAL,,,7,500.50,100");
    expect(lines).toHaveLength(7); // header + 4 rows + total + trailing ""
  });

  it("is formula-safe for text but keeps negative money numeric (RF5)", () => {
    expect(lines[2]).toBe(`"'=HYPERLINK(""x"")",2025-03-11,,1,-100.00,20`);
    expect(lines[3].startsWith("'  +SUM(A1),")).toBe(true);
    expect(lines[4].startsWith(`"'@cmd, ""quoted""",`)).toBe(true);
  });

  it("neutralises a formula hidden in a non-numeric money cell", () => {
    const bad: ReportResult = { ...result, rows: [{ ...result.rows[0], net: "=1+1" }], totals: undefined };
    expect(reportToCsv(bad).split("\r\n")[1]).toContain(",'=1+1,");
  });
});

describe("reportToXlsx", () => {
  it("has the table with every row, a bold totals row, numeric cells and an About sheet", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await reportToXlsx(result, meta)) as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Product sales", "About"]);
    const ws = wb.worksheets[0];
    expect(ws.rowCount).toBe(1 + 4 + 1);
    expect(ws.getRow(1).getCell(1).value).toBe("Product");
    expect(ws.getRow(2).getCell(5).value).toBe(400);
    expect(ws.getRow(2).getCell(5).numFmt).toBe("#,##0.00");
    expect(ws.getRow(3).getCell(5).value).toBe(-100);
    // Text that looks like a formula stays a plain string cell (RF5).
    expect(ws.getRow(3).getCell(1).value).toBe('=HYPERLINK("x")');
    expect(ws.getRow(3).getCell(1).type).toBe(ExcelJS.ValueType.String);
    const total = ws.getRow(6);
    expect(total.getCell(1).value).toBe("TOTAL");
    expect(total.getCell(4).value).toBe(7);
    expect(total.getCell(5).value).toBe(500.5);
    expect(total.font?.bold).toBe(true);
  });
});

describe("reportToPdf", () => {
  it("prints every row and the totals row", () => {
    const t = pdfTable(result);
    expect(t.headers).toEqual(["Product", "Day", "At", "Qty", "Net (Tk)", "Share %"]);
    expect(t.rows).toHaveLength(4);
    expect(t.rows[0]).toEqual(["Chicken Momo", "2025-03-10", "2025-03-10 12:00", "4", "400.00", "80.00%"]);
    expect(t.total).toEqual(["TOTAL", "", "", "7", "500.50", "100.00%"]);
  });

  it("is a valid PDF and paginates long reports", async () => {
    const small = await reportToPdf(result, meta);
    expect(small.subarray(0, 5).toString()).toBe("%PDF-");
    expect(small.subarray(-6).toString()).toContain("%%EOF");
    const many = { ...result, rows: Array.from({ length: 300 }, () => result.rows[0]), total: 300 };
    const big = await reportToPdf(many, meta);
    const pages = (big.toString("latin1").match(/\/Type \/Page\b(?!s)/g) ?? []).length;
    expect(pages).toBeGreaterThan(1);
  });

  it("handles an empty report", async () => {
    const empty = await reportToPdf({ ...result, rows: [], total: 0 }, meta);
    expect(empty.subarray(0, 5).toString()).toBe("%PDF-");
  });
});
