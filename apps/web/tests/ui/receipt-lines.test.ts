import { describe, expect, it } from "vitest";
import { DEFAULT_RECEIPT_FIELDS, toEscPos, toHtml } from "@momobucks/receipt";
import {
  buildReceiptLines,
  receiptDate,
  receiptText,
  toReceiptData,
  type ReceiptOrder,
  type ReceiptShop,
} from "@/components/pos/receipt-lines";

const shop: ReceiptShop = {
  shopName: "MOMOBUCKS",
  tagline: "Fresh & Delicious Momo",
  receiptHeader: null,
  receiptFooter: "THANK YOU!\nVISIT MOMOBUCKS AGAIN",
  address: null,
  phone: null,
  taxInclusive: false,
};

// 10-Dec-2026 14:05 in Dhaka (UTC+6).
const at = new Date("2026-12-10T08:05:00Z");

const line = (productName: string, unitPrice: string, quantity: number, lineTotal: string, itemDiscountAmount = "0.00") => ({
  productName,
  variantName: "5 pcs",
  unitPrice,
  quantity,
  itemDiscountAmount,
  lineTotal,
});

const example: ReceiptOrder = {
  invoiceNo: "MB-20261210-001",
  createdAt: at,
  completedAt: at,
  cashierName: "Employee Name",
  tableNo: null,
  paymentStatus: "PAID",
  items: [line("Chicken Steamed Momo", "100.00", 2, "200.00"), line("Chicken Fried Momo", "120.00", 1, "120.00")],
  subtotal: "320.00",
  itemDiscountTotal: "0.00",
  orderDiscountAmount: "0.00",
  taxRate: "0.00",
  taxAmount: "0.00",
  roundingAdjustment: "0.00",
  total: "320.00",
  paidAmount: "320.00",
  changeAmount: "0.00",
  payments: [{ method: "CASH", amount: "320.00", receivedByName: "Employee Name" }],
};

/** A two-column row of width w. */
const r = (l: string, rt: string, w = 32) => l + " ".repeat(w - [...l].length - [...rt].length) + rt;

describe("toReceiptData", () => {
  it("maps the owner's example order", () => {
    expect(toReceiptData(example, shop)).toMatchObject({
      shop: { name: "MOMOBUCKS", tagline: "Fresh & Delicious Momo", currencySymbol: "৳", printCurrencyLabel: "Tk" },
      invoiceNo: "MB-20261210-001",
      issuedAt: "2026-12-10T08:05:00.000Z",
      cashierName: "Employee Name",
      items: [
        { name: "Chicken Steamed Momo", variant: "5 pcs", quantity: 2, unitPrice: "100.00", gross: "200.00", lineTotal: "200.00" },
        { name: "Chicken Fried Momo", variant: "5 pcs", quantity: 1, unitPrice: "120.00", gross: "120.00", lineTotal: "120.00" },
      ],
      subtotal: "320.00",
      discount: "0.00",
      tax: "0.00",
      total: "320.00",
      paid: "320.00",
      change: "0.00",
      payments: [{ method: "CASH", amount: "320.00" }],
      isBill: false,
    });
  });

  it("bill: unpaid → isBill, created time, order cashier, no payments", () => {
    const later = new Date("2026-12-10T09:00:00Z");
    const d = toReceiptData({ ...example, paymentStatus: "UNPAID", completedAt: later, payments: [] }, shop);
    expect(d).toMatchObject({ isBill: true, issuedAt: at.toISOString(), payments: [], paid: "0.00", change: "0.00" });
  });

  it("sums item + order discounts, folds rounding into the discount, labels VAT and the payment cashier", () => {
    const d = toReceiptData(
      {
        ...example,
        items: [line("Chicken Steamed Momo", "100.00", 2, "180.00", "20.00")],
        itemDiscountTotal: "20.00",
        orderDiscountAmount: "15.00",
        taxRate: "5.00",
        taxAmount: "14.25",
        roundingAdjustment: "-0.25",
        payments: [{ method: "BKASH", amount: "200.00", receivedByName: "Rina" }],
      },
      { ...shop, taxInclusive: true },
    );
    expect(d).toMatchObject({ discount: "35.25", tax: "14.25", taxLabel: "Incl. VAT 5%", cashierName: "Rina" });
    expect(d.rounding).toBeUndefined();
    expect(d.items[0]).toMatchObject({ gross: "200.00", discount: "20.00", lineTotal: "180.00" });
  });
});

describe("buildReceiptLines / receiptText", () => {
  it("formats as 32-column text like the printed example (keeps ৳ on screen)", () => {
    const rows = receiptText(buildReceiptLines(example, shop)).split("\n");
    expect(rows).toContain("-".repeat(32));
    expect(rows).toContain(r("Qty: 1", "৳120.00"));
    expect(rows).toContain(r("Qty: 2 x ৳100.00", "৳200.00"));
    expect(rows).toContain(r("Subtotal:", "৳320.00"));
    expect(rows).toContain("Time: 02:05 PM");
    expect(rows).toContain("Payment: Cash");
    expect(rows).toContain("           THANK YOU!");
    for (const x of rows) expect([...x].length).toBeLessThanOrEqual(32);
  });

  it("marks an unpaid bill and leaves out paid / change / payment", () => {
    const rows = receiptText(buildReceiptLines({ ...example, paymentStatus: "UNPAID", completedAt: null, payments: [] }, shop)).split("\n");
    expect(rows.map((x) => x.trim())).toContain("BILL — UNPAID");
    expect(rows.some((x) => /^(Paid|Change|Payment)/.test(x))).toBe(false);
    expect(rows.some((x) => x.startsWith("Total:"))).toBe(true);
  });

  it("honours field toggles", () => {
    const rows = receiptText(buildReceiptLines(example, shop, { ...DEFAULT_RECEIPT_FIELDS, cashier: false })).split("\n");
    expect(rows.some((x) => x.startsWith("Cashier"))).toBe(false);
  });

  it("renders to ESC/POS with Tk and to HTML with ৳", () => {
    const lines = buildReceiptLines(example, shop);
    const bytes = toEscPos(lines, { charsPerLine: 32, currencyLabel: "Tk", cut: true, openDrawer: false });
    expect(String.fromCharCode(...bytes)).toContain(r("Total:", "Tk 320.00"));
    expect(toHtml(lines, { paperWidthMm: 80, charsPerLine: 48 })).toContain("৳320.00");
  });

  it("uses fixed three-letter months (never 'Sept') in Dhaka time", () => {
    expect(receiptDate(new Date("2026-09-30T19:00:00Z"))).toBe("01-Oct-2026"); // 01:00 in Dhaka
    expect(receiptDate(new Date("2026-09-05T06:00:00Z"))).toBe("05-Sep-2026");
    expect(receiptDate(new Date("2026-06-15T06:00:00Z"))).toBe("15-Jun-2026");
  });
});

describe("business info (BIN / licence) from Settings", () => {
  it("is printed on the POS receipt and bill preview", () => {
    const withInfo = { ...shop, businessInfo: "BIN: 123456789\nTrade licence 42" };
    expect(toReceiptData(example, withInfo).shop.businessInfo).toBe("BIN: 123456789\nTrade licence 42");
    const texts = buildReceiptLines(example, withInfo).flatMap((l) => (l.kind === "text" ? [l.text] : []));
    expect(texts).toContain("BIN: 123456789");
    expect(texts).toContain("Trade licence 42");
  });
  it("prints nothing without it", () => {
    const texts = buildReceiptLines(example, shop).flatMap((l) => (l.kind === "text" ? [l.text] : []));
    expect(texts.some((t) => t.includes("BIN"))).toBe(false);
  });
});

describe("campaign discount on a receipt line", () => {
  const items = [{ ...line("Chicken Steamed Momo", "150.00", 2, "270.00"), campaignDiscountAmount: "30.00" }];
  it("is shown as the line's discount", () => {
    expect(toReceiptData({ ...example, items }, shop).items[0].discount).toBe("30.00");
  });
});
