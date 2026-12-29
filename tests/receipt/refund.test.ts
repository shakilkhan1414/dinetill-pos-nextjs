import { describe, expect, it } from "vitest";
import {
  buildRefundSlip,
  DEFAULT_RECEIPT_FIELDS,
  layout,
  REFUND_BANNER,
  toHtml,
  type LaidOutLine,
  type Line,
  type RefundSlipData,
} from "@/lib/receipt";

// Refund at 11-Dec-2026 03:30 PM in Dhaka (UTC+6).
const AT = "2026-12-11T09:30:00.000Z";

const slip: RefundSlipData = {
  shop: {
    name: "DINETILL",
    tagline: "Fresh & Delicious Food",
    address: "House 12, Road 5, Dhanmondi",
    footer: "THANK YOU!\nVISIT DINETILL AGAIN",
    currencySymbol: "৳",
  },
  invoiceNo: "DT-20261210-001",
  refundId: 42,
  refundedAt: AT,
  staffName: "Manager",
  items: [
    { name: "Crispy Chicken Wings", variant: "5 pcs", quantity: 1, amount: "100.00" },
    { name: "Coke", variant: "250ml", quantity: 1, amount: "60.00" },
  ],
  total: "160.00",
  method: "CASH",
  reason: "Customer changed mind",
};

const texts = (laid: LaidOutLine[]) => laid.flatMap((l) => ("text" in l ? [l.text] : []));
const printed = (lines: Line[], cpl = 32) => texts(layout(lines, cpl));
const r = (l: string, rt: string, w = 32) => l + " ".repeat(w - l.length - rt.length) + rt;

describe("buildRefundSlip", () => {
  const lines = buildRefundSlip(slip, { ...DEFAULT_RECEIPT_FIELDS, logo: false });
  const out = printed(lines);

  it("prints a bold REFUND banner under the shop header", () => {
    expect(REFUND_BANNER).toBe("REFUND");
    expect(lines).toContainEqual({ kind: "text", text: "REFUND", align: "center", bold: true, size: "double" });
    expect(out.indexOf("DINETILL")).toBeLessThan(out.indexOf("REFUND"));
  });

  it("lists invoice, refund time, items with amounts, total, method, reason and staff in order", () => {
    const want = [
      "DINETILL",
      "Fresh & Delicious Food",
      "REFUND",
      "Invoice: DT-20261210-001",
      "Refund no: 42",
      "Date: 11-Dec-2026",
      "Time: 03:30 PM",
      "Staff: Manager",
      r("1 x Coke 250ml", "৳60.00"),
      r("Total refunded:", "৳160.00"),
      "Method: Cash",
      "Reason: Customer changed mind",
      "THANK YOU!",
      "VISIT DINETILL AGAIN",
    ];
    let at = -1;
    for (const w of want) {
      const i = out.indexOf(w, at + 1);
      expect(i, w).toBeGreaterThan(at);
      at = i;
    }
    // The long wings line wraps; its amount stays right-aligned.
    expect(out.some((t) => t.startsWith("1 x Crispy Chicken"))).toBe(true);
    expect(out.some((t) => t.endsWith("৳100.00"))).toBe(true);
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

  it("HTML keeps the ৳ amounts", () => {
    const html = toHtml(lines, { paperWidthMm: 58, charsPerLine: 32 });
    expect(html).toContain("৳160.00");
    expect(html).toContain("REFUND");
  });

  it("obeys the shop branding toggles; the refund details always print", () => {
    const bare = printed(
      buildRefundSlip(slip, { ...DEFAULT_RECEIPT_FIELDS, shopName: false, tagline: false, address: false, footer: false }),
    );
    expect(bare).not.toContain("DINETILL");
    expect(bare).not.toContain("THANK YOU!");
    expect(bare[0]).toBe("REFUND");
    expect(bare).toContain(r("Total refunded:", "৳160.00"));
    expect(bare).toContain("Method: Cash");
    expect(bare.at(-1)).toBe("Reason: Customer changed mind");
  });

  it("shows the shop's logo unless the toggle is off", () => {
    const withLogo = { ...slip, shop: { ...slip.shop, logoUrl: "/media/shop/a.png" } };
    expect(buildRefundSlip(withLogo, DEFAULT_RECEIPT_FIELDS)[0]).toEqual({ kind: "logo", src: "/media/shop/a.png" });
    expect(buildRefundSlip(withLogo, { ...DEFAULT_RECEIPT_FIELDS, logo: false }).some((l) => l.kind === "logo")).toBe(false);
  });
});
