import { describe, expect, it } from "vitest";
import { DEFAULT_RECEIPT_FIELDS, toHtml } from "@/lib/receipt";
import {
  buildReceiptLines,
  receiptText,
  type ReceiptOrder,
  type ReceiptShop,
} from "@/components/pos/receipt-lines";
import { toReceiptPayload } from "@/server/printing/payload";

const shop: ReceiptShop = {
  shopName: "DINETILL",
  logo: null,
  tagline: "Fresh & Delicious Food",
  receiptHeader: null,
  receiptFooter: "THANK YOU!\nVISIT DINETILL AGAIN",
  address: null,
  phone: null,
  businessInfo: null,
  currencySymbol: "৳",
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
  invoiceNo: "DT-20261210-001",
  createdAt: at,
  completedAt: at,
  cashierName: "Employee Name",
  tableNo: null,
  paymentStatus: "PAID",
  items: [line("Crispy Chicken Wings", "100.00", 2, "200.00"), line("Chicken Fried Taco", "120.00", 1, "120.00")],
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

describe("toReceiptPayload", () => {
  it("maps the owner's example order", () => {
    expect(toReceiptPayload(example, shop)).toMatchObject({
      shop: { name: "DINETILL", tagline: "Fresh & Delicious Food", currencySymbol: "৳" },
      invoiceNo: "DT-20261210-001",
      issuedAt: "2026-12-10T08:05:00.000Z",
      cashierName: "Employee Name",
      items: [
        { name: "Crispy Chicken Wings", variant: "5 pcs", quantity: 2, unitPrice: "100.00", gross: "200.00", lineTotal: "200.00" },
        { name: "Chicken Fried Taco", variant: "5 pcs", quantity: 1, unitPrice: "120.00", gross: "120.00", lineTotal: "120.00" },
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
    const d = toReceiptPayload({ ...example, paymentStatus: "UNPAID", completedAt: later, payments: [] }, shop);
    expect(d).toMatchObject({ isBill: true, issuedAt: at.toISOString(), payments: [], paid: "0.00", change: "0.00" });
  });

  it("sums item + order discounts, folds rounding into the discount, labels VAT and the payment cashier", () => {
    const d = toReceiptPayload(
      {
        ...example,
        items: [line("Crispy Chicken Wings", "100.00", 2, "180.00", "20.00")],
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

  it("renders to HTML with ৳", () => {
    const lines = buildReceiptLines(example, shop);
    expect(toHtml(lines, { paperWidthMm: 80, charsPerLine: 48 })).toContain("৳320.00");
  });

  it("uses fixed three-letter months (never 'Sept') in Dhaka time", () => {
    const dateOn = (iso: string) => receiptText(buildReceiptLines({ ...example, createdAt: new Date(iso), completedAt: new Date(iso) }, shop));
    expect(dateOn("2026-09-30T19:00:00Z")).toContain("01-Oct-2026"); // 01:00 in Dhaka
    expect(dateOn("2026-09-05T06:00:00Z")).toContain("05-Sep-2026");
    expect(dateOn("2026-06-15T06:00:00Z")).toContain("15-Jun-2026");
  });
});

describe("business info (BIN / licence) from Settings", () => {
  it("is printed on the POS receipt and bill preview", () => {
    const withInfo = { ...shop, businessInfo: "BIN: 123456789\nTrade licence 42" };
    expect(toReceiptPayload(example, withInfo).shop.businessInfo).toBe("BIN: 123456789\nTrade licence 42");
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
  const items = [{ ...line("Crispy Chicken Wings", "150.00", 2, "270.00"), campaignDiscountAmount: "30.00" }];
  it("is shown as the line's discount", () => {
    expect(toReceiptPayload({ ...example, items }, shop).items[0].discount).toBe("30.00");
  });
});
