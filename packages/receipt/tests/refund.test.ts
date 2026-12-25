import { describe, expect, it } from "vitest";
import {
  buildRefundSlip,
  DEFAULT_RECEIPT_FIELDS,
  layout,
  REFUND_BANNER,
  sanitizeLines,
  toEscPos,
  toHtml,
  type LaidOutLine,
  type Line,
  type RefundSlipData,
} from "../src/index";

// Refund at 11-Dec-2026 03:30 PM in Dhaka (UTC+6).
const AT = "2026-12-11T09:30:00.000Z";

const slip: RefundSlipData = {
  shop: {
    name: "MOMOBUCKS",
    tagline: "Fresh & Delicious Momo",
    address: "House 12, Road 5, Dhanmondi",
    footer: "THANK YOU!\nVISIT MOMOBUCKS AGAIN",
    currencySymbol: "৳",
    printCurrencyLabel: "Tk",
  },
  invoiceNo: "MB-20261210-001",
  refundId: 42,
  refundedAt: AT,
  staffName: "Manager",
  items: [
    { name: "Chicken Steamed Momo", variant: "5 pcs", quantity: 1, amount: "100.00" },
    { name: "Coke", variant: "250ml", quantity: 1, amount: "60.00" },
  ],
  total: "160.00",
  method: "CASH",
  reason: "Customer changed mind",
};

const texts = (laid: LaidOutLine[]) => laid.flatMap((l) => ("text" in l ? [l.text] : []));
const printed = (lines: Line[], cpl = 32, label = "Tk") => texts(layout(sanitizeLines(lines, label), cpl));
const r = (l: string, rt: string, w = 32) => l + " ".repeat(w - l.length - rt.length) + rt;
const ascii = (b: Uint8Array) => String.fromCharCode(...b);

describe("buildRefundSlip", () => {
  const lines = buildRefundSlip(slip, { ...DEFAULT_RECEIPT_FIELDS, logo: false });
  const out = printed(lines);

  it("prints a bold REFUND banner under the shop header", () => {
    expect(REFUND_BANNER).toBe("REFUND");
    expect(lines).toContainEqual({ kind: "text", text: "REFUND", align: "center", bold: true, size: "double" });
    expect(out.indexOf("MOMOBUCKS")).toBeLessThan(out.indexOf("REFUND"));
  });

  it("lists invoice, refund time, items with amounts, total, method, reason and staff in order", () => {
    const want = [
      "MOMOBUCKS",
      "Fresh & Delicious Momo",
      "REFUND",
      "Invoice: MB-20261210-001",
      "Refund no: 42",
      "Date: 11-Dec-2026",
      "Time: 03:30 PM",
      "Staff: Manager",
      r("1 x Coke 250ml", "Tk 60.00"),
      r("Total refunded:", "Tk 160.00"),
      "Method: Cash",
      "Reason: Customer changed mind",
      "THANK YOU!",
      "VISIT MOMOBUCKS AGAIN",
    ];
    let at = -1;
    for (const w of want) {
      const i = out.indexOf(w, at + 1);
      expect(i, w).toBeGreaterThan(at);
      at = i;
    }
    // The long momo line wraps; its amount stays right-aligned.
    expect(out.some((t) => t.startsWith("1 x Chicken Steamed"))).toBe(true);
    expect(out.some((t) => t.endsWith("Tk 100.00"))).toBe(true);
  });

  it("never exceeds the printer width (32 and 48 columns)", () => {
    for (const t of out) expect(t.length).toBeLessThanOrEqual(32);
    for (const t of printed(lines, 48)) expect(t.length).toBeLessThanOrEqual(48);
    const long = buildRefundSlip(
      { ...slip, reason: "A very long reason that explains in detail why the customer was refunded today", staffName: "Abdullah Al Mamun Chowdhury" },
      DEFAULT_RECEIPT_FIELDS,
    );
    for (const t of printed(long)) expect(t.length).toBeLessThanOrEqual(32);
  });

  it("ESC/POS output uses the printer currency label, never ৳", () => {
    const bytes = ascii(toEscPos(lines, { charsPerLine: 32, currencyLabel: "Tk", cut: true, openDrawer: false }));
    expect(bytes).toContain("Tk 160.00");
    expect(bytes).toContain("Tk 60.00");
    expect(bytes).toContain("REFUND");
    expect(bytes).not.toContain("৳");
  });

  it("HTML keeps the ৳ amounts", () => {
    const html = toHtml(lines, { paperWidthMm: 58, charsPerLine: 32 });
    expect(html).toContain("৳160.00");
    expect(html).toContain("REFUND");
  });

  it("obeys the shop branding toggles; the refund details always print", () => {
    const bare = printed(
      buildRefundSlip(slip, { ...DEFAULT_RECEIPT_FIELDS, shopName: false, tagline: false, address: false, footer: false }),
    );
    expect(bare).not.toContain("MOMOBUCKS");
    expect(bare).not.toContain("THANK YOU!");
    expect(bare[0]).toBe("REFUND");
    expect(bare).toContain(r("Total refunded:", "Tk 160.00"));
    expect(bare).toContain("Method: Cash");
    expect(bare.at(-1)).toBe("Reason: Customer changed mind");
  });

  it("shows the logo line unless the toggle is off", () => {
    expect(buildRefundSlip(slip, DEFAULT_RECEIPT_FIELDS)[0]).toEqual({ kind: "logo" });
    expect(buildRefundSlip(slip, { ...DEFAULT_RECEIPT_FIELDS, logo: false }).some((l) => l.kind === "logo")).toBe(false);
  });
});
