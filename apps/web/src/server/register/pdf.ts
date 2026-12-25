import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import PDFDocument from "pdfkit";
import { DHAKA_TZ } from "@/lib/dates";
import { formatBDT } from "@/lib/money";
import { drawCell, drawLogo, ROW_H } from "@/server/reports/export/pdf";
import type { SessionReport } from "./report";
import { REGISTER_TXN_TYPES, TXN_DIRECTION, TXN_LABEL, type RegisterTxnTypeKey } from "./schemas";

dayjs.extend(utc);
dayjs.extend(timezone);

/*
 * A4 portrait cash closing report (same content as the print page) with pdfkit's
 * built-in Helvetica: no ৳ glyph, so amounts print as "Tk 1,234.00".
 */

const MARGIN = 40;
const FONT = "Helvetica";
const BOLD = "Helvetica-Bold";
const PAD_Y = 4;

const SHORT: Record<RegisterTxnTypeKey, string> = {
  CASH_SALE: "Sale",
  CASH_REFUND: "Refund",
  CASH_EXPENSE: "Expense",
  CASH_PURCHASE: "Purchase",
  DEPOSIT: "Cash in",
  WITHDRAWAL: "Cash out",
};

const tk = (v: string) => formatBDT(v, { symbol: "Tk" });
const stamp = (d: Date) => dayjs(d).tz(DHAKA_TZ).format("DD MMM YYYY, HH:mm");
const clock = (d: Date) => dayjs(d).tz(DHAKA_TZ).format("HH:mm");

export function sessionPdfFilename(r: Pick<SessionReport, "id" | "openedAt">): string {
  return `cash-report-day-${r.id}-${dayjs(r.openedAt).tz(DHAKA_TZ).format("YYYY-MM-DD")}.pdf`;
}

function source(t: SessionReport["transactions"][number]): string {
  if (t.invoiceNo) return `${t.invoiceNo}${t.refundId ? ` · refund #${t.refundId}` : ""}`;
  if (t.purchaseId) return `Purchase #${t.purchaseId}${t.supplierName ? ` · ${t.supplierName}` : ""}`;
  if (t.expenseId) return `Expense #${t.expenseId}${t.expenseCategory ? ` · ${t.expenseCategory}` : ""}`;
  return t.note ?? "-";
}

export function sessionToPdf(r: SessionReport): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", layout: "portrait", margin: MARGIN, info: { Title: `Cash closing report - day #${r.id}`, Author: "Momobucks POS" } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const left = MARGIN;
  const width = doc.page.width - MARGIN * 2;
  const bottom = () => doc.page.height - MARGIN;

  // Header
  const y0 = drawLogo(doc);
  doc.font(BOLD).fontSize(15).text(r.branchName, left, y0, { width, align: "center" });
  doc.font(BOLD).fontSize(10).fillColor("#444").text("CASH CLOSING REPORT", left, doc.y + 1, { width, align: "center", characterSpacing: 1 });
  doc.fillColor("black").moveDown(0.8);

  // Facts (two columns)
  const facts = [
    `Day #${r.id}`,
    `Register: ${r.registerName}`,
    `Cashier: ${r.cashierName}`,
    `Status: ${r.status === "OPEN" ? "OPEN (not closed yet)" : "Closed"}`,
    `Opened: ${stamp(r.openedAt)}`,
    `Closed: ${r.closedAt ? stamp(r.closedAt) : "-"}${r.closedByName ? ` by ${r.closedByName}` : ""}`,
  ];
  const factsTop = doc.y;
  doc.font(FONT).fontSize(10);
  facts.forEach((f, i) => drawCell(doc, f, left + (i % 2) * (width / 2), factsTop + Math.floor(i / 2) * ROW_H, width / 2 - 8));
  doc.y = factsTop + Math.ceil(facts.length / 2) * ROW_H + 8;

  // Summary box
  const lines: { label: string; value: string; bold?: boolean }[] = [
    { label: "Opening cash", value: tk(r.openingBalance) },
    ...REGISTER_TXN_TYPES.map((t) => ({ label: `${TXN_DIRECTION[t] > 0 ? "+" : "-"} ${TXN_LABEL[t]}`, value: tk(r.subtotals[t]) })),
    { label: r.status === "OPEN" ? "Expected so far" : "Expected in drawer", value: tk(r.expectedBalance), bold: true },
  ];
  if (r.countedBalance !== null) lines.push({ label: "Counted", value: tk(r.countedBalance), bold: true });
  if (r.difference !== null) lines.push({ label: "Difference", value: tk(r.difference), bold: true });
  const boxTop = doc.y;
  const boxH = lines.length * ROW_H + 12;
  doc.roundedRect(left, boxTop, width, boxH, 6).strokeColor("#cccccc").lineWidth(0.8).stroke();
  lines.forEach((l, i) => {
    const y = boxTop + 6 + i * ROW_H;
    doc.font(l.bold ? BOLD : FONT).fontSize(10).fillColor("black");
    drawCell(doc, l.label, left + 10, y + 2, width * 0.55);
    drawCell(doc, l.value, left + width * 0.55, y + 2, width * 0.45 - 10, "right");
  });
  doc.y = boxTop + boxH + 10;
  if (r.note) {
    doc.font(FONT).fontSize(10).text(`Note: ${r.note}`, left, doc.y, { width });
    doc.moveDown(0.6);
  }

  // Transactions
  doc.font(BOLD).fontSize(12).fillColor("black").text(`Transactions (${r.transactions.length})`, left, doc.y, { width });
  doc.moveDown(0.3);
  if (r.transactions.length === 0) {
    doc.font(FONT).fontSize(10).text("No cash moved on this day.", left, doc.y, { width });
  } else {
    const cols = [
      { h: "Time", w: 40, a: "left" as const },
      { h: "Type", w: 55, a: "left" as const },
      { h: "Details", w: 150, a: "left" as const },
      { h: "By", w: 85, a: "left" as const },
      { h: "Amount", w: 90, a: "right" as const },
      { h: "Balance", w: 95, a: "right" as const },
    ];
    const tableW = cols.reduce((s, c) => s + c.w, 0);
    const row = (vals: string[], bold: boolean, shade = false) => {
      const y = doc.y;
      if (shade) doc.rect(left, y, tableW, ROW_H).fill("#eeeeee").fillColor("black");
      let x = left;
      doc.font(bold ? BOLD : FONT).fontSize(9);
      vals.forEach((v, i) => {
        drawCell(doc, v, x + 2, y + PAD_Y, cols[i].w - 4, cols[i].a);
        x += cols[i].w;
      });
      if (!shade) doc.moveTo(left, y + ROW_H).lineTo(left + tableW, y + ROW_H).strokeColor("#dddddd").lineWidth(0.5).stroke();
      doc.y = y + ROW_H;
    };
    const header = () => row(cols.map((c) => c.h), true, true);
    header();
    for (const t of r.transactions) {
      if (doc.y + ROW_H > bottom() - 70) {
        doc.addPage();
        doc.y = MARGIN;
        header();
      }
      row([clock(t.createdAt), SHORT[t.type], source(t), t.userName, `${t.signedAmount.startsWith("-") ? "-" : "+"}${tk(t.amount)}`, tk(t.runningBalance)], false);
    }
  }

  // Signatures
  if (doc.y + 70 > bottom()) {
    doc.addPage();
    doc.y = MARGIN;
  }
  const sy = doc.y + 44;
  const sw = width / 2 - 30;
  doc.moveTo(left, sy).lineTo(left + sw, sy).moveTo(left + width - sw, sy).lineTo(left + width, sy).strokeColor("#000000").lineWidth(0.7).stroke();
  doc.font(FONT).fontSize(9).fillColor("black");
  doc.text("Cashier signature", left, sy + 3, { width: sw, align: "center" });
  doc.text("Manager signature", left + width - sw, sy + 3, { width: sw, align: "center" });
  doc.fontSize(8).fillColor("#555").text(`Generated ${stamp(new Date())}`, left, sy + 26, { width, align: "left" });

  doc.end();
  return done;
}
