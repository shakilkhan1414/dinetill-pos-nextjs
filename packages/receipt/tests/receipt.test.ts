import { describe, expect, it } from "vitest";
import {
  buildKitchenTicket,
  buildReceipt,
  buildTestPage,
  DEFAULT_RECEIPT_FIELDS,
  formatDhakaDate,
  formatDhakaTime,
  layout,
  money,
  RECEIPT_FIELD_KEYS,
  resolveFields,
  sanitizeForPrinter,
  sanitizeLines,
  toEscPos,
  toHtml,
  type KitchenTicketData,
  type LaidOutLine,
  type Line,
  type ReceiptData,
} from "../src/index";

// 10-Dec-2026 14:05 in Dhaka (UTC+6).
const AT = "2026-12-10T08:05:00.000Z";

const example: ReceiptData = {
  shop: {
    name: "MOMOBUCKS",
    tagline: "Fresh & Delicious Momo",
    footer: "THANK YOU!\nVISIT MOMOBUCKS AGAIN",
    currencySymbol: "৳",
    printCurrencyLabel: "Tk",
  },
  invoiceNo: "MB-20261210-001",
  issuedAt: AT,
  cashierName: "Employee Name",
  orderType: "DINE_IN",
  items: [
    { name: "Chicken Steamed Momo", variant: "5 pcs", quantity: 2, unitPrice: "100.00", lineTotal: "200.00" },
    { name: "Chicken Fried Momo", variant: "5 pcs", quantity: 1, unitPrice: "120.00", lineTotal: "120.00" },
  ],
  subtotal: "320.00",
  discount: "0.00",
  tax: "0.00",
  total: "320.00",
  paid: "320.00",
  change: "0.00",
  payments: [{ method: "CASH", amount: "320.00" }],
  isBill: false,
};

const texts = (laid: LaidOutLine[]) => laid.flatMap((l) => ("text" in l ? [l.text] : []));
const printed = (lines: Line[], cpl = 32, label = "Tk") => texts(layout(sanitizeLines(lines, label), cpl));
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0").toUpperCase()).join(" ");
const ascii = (b: Uint8Array) => String.fromCharCode(...b);
/** A two-column row of width w. */
const r = (l: string, rt: string, w = 32) => l + " ".repeat(w - l.length - rt.length) + rt;
const alignR = (s: string, w = 32) => " ".repeat(w - [...s].length) + s;
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

/** The owner's text layout without the logo (with the logo on, the logo replaces the shop-name text). */
const NO_LOGO = { ...DEFAULT_RECEIPT_FIELDS, logo: false };

describe("buildReceipt — owner's example at 32 chars", () => {
  const out = printed(buildReceipt(example, NO_LOGO));

  it("never exceeds 32 columns", () => {
    for (const t of out) expect(t.length).toBeLessThanOrEqual(32);
  });

  it("right-aligns money rows with the printer currency label", () => {
    expect(out).toContain(r("Subtotal:", "Tk 320.00"));
    expect(out).toContain(r("Total:", "Tk 320.00"));
    expect(out).toContain(r("Qty: 1", "Tk 120.00"));
    expect(out).toContain(r("Qty: 2 x Tk 100.00", "Tk 200.00"));
    const sub = out.find((t) => t.startsWith("Subtotal:"))!;
    expect(sub).toHaveLength(32);
    expect(sub.endsWith("Tk 320.00")).toBe(true);
  });

  it("keeps the owner's rows in order", () => {
    const want = [
      "MOMOBUCKS",
      "Fresh & Delicious Momo",
      "Invoice: MB-20261210-001",
      "Date: 10-Dec-2026",
      "Time: 02:05 PM",
      "Cashier: Employee Name",
      "Chicken Steamed Momo 5 pcs",
      "Chicken Fried Momo 5 pcs",
      r("Paid:", "Tk 320.00"),
      r("Change:", "Tk 0.00"),
      "Payment: Cash",
      "THANK YOU!",
      "VISIT MOMOBUCKS AGAIN",
    ];
    let at = -1;
    for (const w of want) {
      const i = out.indexOf(w, at + 1);
      expect(i, w).toBeGreaterThan(at);
      at = i;
    }
    expect(out).toContain("-".repeat(32));
    expect(out.some((t) => t.startsWith("Discount:"))).toBe(true);
    expect(out.some((t) => t.startsWith("Tax"))).toBe(false);
    expect(out.some((t) => t.includes("BILL"))).toBe(false);
  });

  it("marks the shop name bold double-size and centered (when there is no logo)", () => {
    const first = buildReceipt(example, NO_LOGO)[0];
    expect(first).toEqual({ kind: "text", text: "MOMOBUCKS", align: "center", bold: true, size: "double" });
  });

  it("with the logo on, the logo replaces the shop-name text", () => {
    const lines = buildReceipt(example, DEFAULT_RECEIPT_FIELDS);
    expect(lines[0]).toEqual({ kind: "logo" });
    expect(printed(lines)).not.toContain("MOMOBUCKS");
    expect(printed(lines)).toContain("Fresh & Delicious Momo"); // tagline etc. still print
  });
});

describe("buildReceipt — business info", () => {
  const withInfo: ReceiptData = { ...example, shop: { ...example.shop, phone: "01700-000000", businessInfo: "BIN: 123456789\nTrade licence 42" } };
  it("prints BIN / licence lines centred under the phone, on receipts and bills", () => {
    for (const data of [withInfo, { ...withInfo, isBill: true, payments: [], paid: "0.00" }]) {
      const lines = buildReceipt(data, DEFAULT_RECEIPT_FIELDS);
      expect(lines).toContainEqual({ kind: "text", text: "BIN: 123456789", align: "center" });
      expect(lines).toContainEqual({ kind: "text", text: "Trade licence 42", align: "center" });
      const out = printed(lines);
      expect(out.indexOf("BIN: 123456789")).toBe(out.indexOf("01700-000000") + 1);
    }
  });
  it("prints nothing extra when empty or unset", () => {
    const base = printed(buildReceipt(example, DEFAULT_RECEIPT_FIELDS));
    expect(printed(buildReceipt({ ...example, shop: { ...example.shop, businessInfo: "  " } }, DEFAULT_RECEIPT_FIELDS))).toEqual(base);
  });
});

describe("buildReceipt — variants", () => {
  it("bill: 'BILL — UNPAID' banner, no paid / change / payment", () => {
    const lines = buildReceipt({ ...example, isBill: true, payments: [], paid: "0.00" }, DEFAULT_RECEIPT_FIELDS);
    expect(lines).toContainEqual({ kind: "text", text: "BILL — UNPAID", align: "center", bold: true });
    const out = printed(lines);
    expect(out).toContain("BILL - UNPAID");
    expect(out.some((t) => /^(Paid|Change|Payment)/.test(t))).toBe(false);
    expect(out.some((t) => t.startsWith("Total:"))).toBe(true);
  });

  it("tax (only when > 0), rounding, item and order discounts, table and split payments", () => {
    const out = printed(
      buildReceipt(
        {
          ...example,
          tableNo: "4",
          items: [
            { ...example.items[0], gross: "200.00", discount: "20.00", lineTotal: "180.00" },
            example.items[1],
          ],
          discount: "35.00",
          tax: "14.25",
          taxLabel: "VAT 5%",
          rounding: "-0.25",
          total: "299.00",
          paid: "350.00",
          change: "51.00",
          payments: [
            { method: "BKASH", amount: "200.00" },
            { method: "CASH", amount: "150.00" },
          ],
        },
        DEFAULT_RECEIPT_FIELDS,
      ),
    );
    expect(out).toContain("Table: 4");
    expect(out).toContain(r("Qty: 2 x Tk 100.00", "Tk 200.00"));
    expect(out).toContain(r("  Item discount", "-Tk 20.00"));
    expect(out).toContain(r("Discount:", "Tk 35.00"));
    expect(out).toContain(r("VAT 5%:", "Tk 14.25"));
    expect(out).toContain(r("Rounding:", "-Tk 0.25"));
    const i = out.indexOf("Payment:");
    expect(out.slice(i, i + 3)).toEqual(["Payment:", r("  bKash", "Tk 200.00"), r("  Cash", "Tk 150.00")]);
  });

  it("toggling unitPrices:false and cashier:false removes those rows", () => {
    const fields = { ...DEFAULT_RECEIPT_FIELDS, unitPrices: false, cashier: false };
    const out = printed(buildReceipt(example, fields));
    expect(out.some((t) => t.startsWith("Cashier"))).toBe(false);
    expect(out.some((t) => t.includes(" x Tk"))).toBe(false);
    expect(out).toContain(r("Qty: 2", "Tk 200.00"));
  });

  it("other toggles drop their rows; the logo is on by default and can be switched off", () => {
    const off = Object.fromEntries(RECEIPT_FIELD_KEYS.map((k) => [k, false])) as typeof DEFAULT_RECEIPT_FIELDS;
    expect(buildReceipt(example, off).filter((l) => l.kind === "text" || l.kind === "row")).toEqual([]);
    expect(buildReceipt(example, DEFAULT_RECEIPT_FIELDS)[0]).toEqual({ kind: "logo" });
    expect(buildReceipt(example, { ...DEFAULT_RECEIPT_FIELDS, logo: false }).some((l) => l.kind === "logo")).toBe(false);
  });

  it("quantities off puts the amount on the item's name line", () => {
    const out = printed(buildReceipt(example, { ...DEFAULT_RECEIPT_FIELDS, quantities: false, unitPrices: false }));
    // 26-char name + amount is too wide: the name stays whole, the amount goes right-aligned below.
    const i = out.indexOf("Chicken Steamed Momo 5 pcs");
    expect(out[i + 1]).toBe(alignR("Tk 200.00"));
    expect(out).toContain("Chicken Fried Momo 5 pcs");
    expect(out.some((t) => / 5$/.test(t) || t.startsWith("pcs"))).toBe(false);
  });

  it("reprint is marked", () => {
    expect(printed(buildReceipt({ ...example, isReprint: true }, DEFAULT_RECEIPT_FIELDS))).toContain("REPRINT");
  });
});

describe("layout", () => {
  it("RF3: a 40-char name at 32 chars wraps to 2 lines with Tk 12,345.00 right-aligned on the last", () => {
    const name = "Special Cheese Chicken Momo Family Platt"; // 40 chars
    expect(name).toHaveLength(40);
    const out = printed(buildReceipt(
      {
        ...example,
        items: [{ name, variant: "", quantity: 1, unitPrice: "12345.00", lineTotal: "12345.00" }],
        subtotal: "12345.00",
        total: "12345.00",
        paid: "12345.00",
      },
      { ...DEFAULT_RECEIPT_FIELDS, quantities: false, unitPrices: false },
    ));
    for (const t of out) expect(t.length).toBeLessThanOrEqual(32);
    const i = out.findIndex((t) => t.startsWith("Special"));
    expect(out[i]).toBe("Special Cheese Chicken Momo");
    expect(out[i + 1]).toHaveLength(32);
    expect(out[i + 1]).toBe(r("Family Platt", "Tk 12,345.00"));
    expect(out).toContain(r("Total:", "Tk 12,345.00"));
  });

  it("puts the amount on its own line when the label's last line is too long", () => {
    const laid = layout([{ kind: "row", left: "x".repeat(28), right: "Tk 9.00" }], 32);
    expect(texts(laid)).toEqual(["x".repeat(28), " ".repeat(25) + "Tk 9.00"]);
  });

  it("hard-breaks words longer than the width", () => {
    expect(texts(layout([{ kind: "text", text: "A".repeat(70) }], 32))).toEqual(["A".repeat(32), "A".repeat(32), "A".repeat(6)]);
  });

  it("double-size text halves the columns", () => {
    const laid = layout([{ kind: "text", text: "1 x Chicken Steamed Momo 10 pcs", size: "double", bold: true }], 32);
    expect(texts(laid)).toEqual(["1 x Chicken", "Steamed", "Momo 10 pcs"]);
    for (const l of laid) expect(l).toMatchObject({ size: "double", bold: true, align: "left" });
  });

  it("separators fill the width; feed, logo and cut pass through", () => {
    expect(layout([{ kind: "separator", char: "=" }, { kind: "feed", lines: 2 }, { kind: "logo" }, { kind: "cut" }], 48)).toEqual([
      { text: "=".repeat(48), align: "left", bold: false, size: "normal" },
      { kind: "feed", lines: 2 },
      { kind: "logo" },
      { kind: "cut" },
    ]);
  });

  it("never splits '5 pcs' at 32 cpl: whole label, amount right-aligned below", () => {
    const out = texts(layout([{ kind: "row", left: "Chicken Fried Momo 5 pcs", right: "Tk 120.00" }], 32));
    expect(out).toEqual(["Chicken Fried Momo 5 pcs", alignR("Tk 120.00")]);
    // Fits beside a shorter amount on one line.
    expect(texts(layout([{ kind: "row", left: "Chicken Fried Momo 5 pcs", right: "Tk 1.00" }], 32))).toEqual([
      r("Chicken Fried Momo 5 pcs", "Tk 1.00"),
    ]);
  });

  it("wrapped labels move only the last group down beside the amount", () => {
    const left = "Chicken Cheese Special Steamed Momo 10 pcs"; // wraps at 32 → "...Steamed" / "Momo 10 pcs"
    expect(texts(layout([{ kind: "row", left, right: "Tk 12,345.00" }], 24))).toEqual([
      "Chicken Cheese Special",
      "Steamed",
      r("Momo 10 pcs", "Tk 12,345.00", 24),
    ]);
    // Last line "Special Steamed" cannot sit beside the amount: only "Steamed" moves down.
    expect(texts(layout([{ kind: "row", left: "Chicken Cheese Momo Special Steamed", right: "Tk 12,345.00" }], 24))).toEqual([
      "Chicken Cheese Momo",
      "Special",
      r("Steamed", "Tk 12,345.00", 24),
    ]);
  });

  it("at 24 cpl the Qty row never splits a token", () => {
    const lines = buildReceipt(
      {
        ...example,
        items: [{ name: "Beef Momo", variant: "10 pcs", quantity: 3, unitPrice: "4115.00", lineTotal: "12345.00" }],
      },
      DEFAULT_RECEIPT_FIELDS,
    );
    const out = printed(lines, 24);
    for (const t of out) expect(t.length).toBeLessThanOrEqual(24);
    expect(out).toContain("Qty: 3 x Tk 4,115.00");
    expect(out).toContain(alignR("Tk 12,345.00", 24));
    expect(out.some((t) => /Tk$/.test(t) || /^\s*4,115/.test(t))).toBe(false);
    // Same on screen with ৳.
    const html = texts(layout(lines, 24));
    expect(html).toContain("Qty: 3 x ৳4,115.00");
    expect(html).toContain(alignR("৳12,345.00", 24));
  });

  it("an amount wider than the row breaks after the currency label, each piece right-aligned", () => {
    expect(texts(layout([{ kind: "row", left: "Total:", right: "Tk 1,234,567.00" }], 12))).toEqual([
      "Total:",
      alignR("Tk", 12),
      alignR("1,234,567.00", 12),
    ]);
  });

  it("treats newlines and other whitespace as spaces in rows; text splits on newlines", () => {
    expect(texts(layout([{ kind: "row", left: "Note\nline\ttab\u00a0x", right: "Tk 1.00" }], 32))).toEqual([
      r("Note line tab x", "Tk 1.00"),
    ]);
    expect(texts(layout([{ kind: "row", left: "A", right: "Tk\n1.00" }], 32))).toEqual([r("A", "Tk 1.00")]);
    expect(texts(layout([{ kind: "text", text: "one\r\ntwo\rthree\tfour" }], 32))).toEqual(["one", "two", "three four"]);
    const html = toHtml([{ kind: "row", left: "a\nb", right: "c" }], { paperWidthMm: 58, charsPerLine: 32 });
    expect(html).toContain(">" + r("a b", "c") + "<");
  });

  it("keeps the indent of a short row label", () => {
    expect(texts(layout([{ kind: "row", left: "  Cash", right: "Tk 1.00" }], 24))).toEqual([r("  Cash", "Tk 1.00", 24)]);
  });
});

describe("sanitizeForPrinter", () => {
  it("swaps ৳ for the label, dashes, quotes, ellipsis; other non-ASCII → ?", () => {
    expect(sanitizeForPrinter("৳320 — “x” ‘y’ – wait…", "Tk")).toBe('Tk 320 - "x" \'y\' - wait...');
    expect(sanitizeForPrinter("মোমো ok 😀", "Tk")).toBe("???? ok ?");
    expect(sanitizeForPrinter("৳5", "")).toBe("5");
  });

  it("strips control characters so text cannot inject printer commands", () => {
    expect(sanitizeForPrinter("a\x1b@b\x1dVc\td\n", "Tk")).toBe("a@bVc d");
  });
});

describe("toEscPos", () => {
  const base = { charsPerLine: 32, currencyLabel: "Tk", cut: true, openDrawer: false };
  const lines = buildReceipt(example, DEFAULT_RECEIPT_FIELDS);

  it("starts with ESC @ and ends with a partial cut when cut", () => {
    const b = toEscPos(lines, base);
    expect(hex(b.slice(0, 2))).toBe("1B 40");
    expect(hex(b)).toContain("1D 56 42 00");
    expect(hex(toEscPos(lines, { ...base, cut: false }))).not.toContain("1D 56 42 00");
  });

  it("kicks the drawer only when asked", () => {
    expect(hex(toEscPos(lines, { ...base, openDrawer: true }))).toContain("1B 70 00 19 FA");
    expect(hex(toEscPos(lines, base))).not.toContain("1B 70 00 19 FA");
  });

  it("selects a code page when given", () => {
    expect(hex(toEscPos(lines, { ...base, codePage: 16 }).slice(0, 5))).toBe("1B 40 1B 74 10");
  });

  it("is single-byte ASCII for ৳ — “x”", () => {
    const b = toEscPos([{ kind: "text", text: "৳ — “x”" }], base);
    expect(Array.from(b).filter((x) => x > 0x7f)).toEqual([]);
    expect(ascii(b)).toContain('Tk  - "x"');
  });

  it("uses ESC a / ESC E / GS ! for align, bold and double size", () => {
    const h = hex(toEscPos([{ kind: "text", text: "HI", align: "center", bold: true, size: "double" }], base));
    expect(h).toContain("1B 61 01");
    expect(h).toContain("1B 45 01");
    expect(h).toContain("1D 21 11");
    expect(h).toContain("48 49 0A");
  });

  it("encodes a 16×2 logo as GS v 0 raster", () => {
    const logo = { width: 16, height: 2, data: new Uint8Array([0xff, 0x00, 0x0f, 0xf0]) };
    const h = hex(toEscPos([{ kind: "logo" }, { kind: "text", text: "A" }], { ...base, logo }));
    expect(h).toContain("1D 76 30 00 02 00 02 00 FF 00 0F F0");
    // No logo bitmap → the logo line prints nothing.
    expect(hex(toEscPos([{ kind: "logo" }], base))).not.toContain("1D 76 30");
  });

  it("repeats the document for copies", () => {
    const one = ascii(toEscPos(lines, base));
    const two = ascii(toEscPos(lines, { ...base, copies: 2 }));
    expect(count(one, "Subtotal:")).toBe(1);
    expect(count(two, "Subtotal:")).toBe(2);
    expect(count(hex(toEscPos(lines, { ...base, copies: 2 })), "1D 56 42 00")).toBe(2);
    expect(count(hex(toEscPos(lines, { ...base, copies: 2, openDrawer: true })), "1B 70 00 19 FA")).toBe(1);
  });

  it("prints laid-out rows that fit the width", () => {
    const rows = ascii(toEscPos(lines, base)).split("\n");
    expect(rows.some((x) => x.endsWith(r("Subtotal:", "Tk 320.00")))).toBe(true);
  });
});

describe("buildKitchenTicket", () => {
  const ticket: KitchenTicketData = {
    invoiceNo: "MB-20261210-007",
    issuedAt: AT,
    orderType: "DINE_IN",
    tableNo: "5",
    cashierName: "Rina",
    items: [
      { name: "Chicken Steamed Momo", variant: "8 pcs", quantity: 2 },
      { name: "Coke 250ml", variant: "", quantity: 1 },
    ],
    orderNote: "Serve together",
  };

  it("has no prices or currency", () => {
    const lines = buildKitchenTicket(ticket);
    const all = JSON.stringify(lines);
    expect(all).not.toContain("Tk");
    expect(all).not.toContain("৳");
    const out = printed(lines);
    expect(out).toContain("MB-20261210-007");
    expect(out).toContain("DINE IN");
    expect(out).toContain("Table: 5");
    expect(out).toContain("Time: 10-Dec-2026 02:05 PM");
    expect(out).toContain("Cashier: Rina");
    expect(out).toContain("Note: Serve together");
    expect(lines).toContainEqual({ kind: "text", text: "2 x Chicken Steamed Momo 8 pcs", bold: true, size: "double" });
    expect(lines).toContainEqual({ kind: "text", text: "1 x Coke 250ml", bold: true, size: "double" });
    expect(out).not.toContain("REPRINT");
  });

  it("marks reprints and shows the customer for takeaway", () => {
    const out = printed(buildKitchenTicket({ ...ticket, isReprint: true, orderType: "TAKEAWAY", tableNo: undefined, customerName: "Arif" }));
    expect(out[0]).toBe("REPRINT");
    expect(out).toContain("TAKEAWAY");
    expect(out).toContain("Customer: Arif");
  });
});

describe("buildTestPage", () => {
  it("prints a ruler of the full width and the success line", () => {
    const out = printed(buildTestPage({ printerName: "Counter “XP-58”", charsPerLine: 32, paperWidthMm: 58 }));
    expect(out).toContain("12345678901234567890123456789012");
    expect(out).toContain("If you can read this, printing");
    for (const t of out) expect(t.length).toBeLessThanOrEqual(32);
    const lines = buildTestPage({ printerName: "x", charsPerLine: 48, paperWidthMm: 80 });
    expect(lines.some((l) => l.kind === "text" && l.size === "double")).toBe(true);
    expect(lines.some((l) => l.kind === "text" && l.align === "right")).toBe(true);
    expect(texts(layout(lines, 48))).toContain("If you can read this, printing works");
  });
});

describe("toHtml", () => {
  it("keeps ৳, sizes the page to the paper and escapes text", () => {
    const html = toHtml(buildReceipt({ ...example, cashierName: "<b>Rina</b>" }, DEFAULT_RECEIPT_FIELDS), { paperWidthMm: 58, charsPerLine: 32 });
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain("৳320.00");
    expect(html).toContain("width:58mm");
    expect(html).toContain("@page { size: 58mm auto; margin: 0 }");
    expect(html).toContain("&lt;b&gt;Rina&lt;/b&gt;");
    expect(html).not.toContain("<b>Rina");
    expect(html).toContain('<meta charset="utf-8">');
  });

  it("shows the logo only with a logo URL", () => {
    const lines: Line[] = [{ kind: "logo" }, { kind: "text", text: "x" }];
    expect(toHtml(lines, { paperWidthMm: 80, charsPerLine: 48 })).not.toContain("<img");
    expect(toHtml(lines, { paperWidthMm: 80, charsPerLine: 48, logoUrl: "/logo.png?a=1&b=2" })).toContain('<img src="/logo.png?a=1&amp;b=2"');
  });
});

describe("resolveFields", () => {
  it("defaults everything on, logo included; ignores unknown and non-boolean keys", () => {
    expect(RECEIPT_FIELD_KEYS).toHaveLength(19);
    expect(resolveFields(null)).toEqual(DEFAULT_RECEIPT_FIELDS);
    expect(DEFAULT_RECEIPT_FIELDS.logo).toBe(true);
    expect(Object.entries(DEFAULT_RECEIPT_FIELDS).filter(([, v]) => !v)).toEqual([]);
    const f = resolveFields({ cashier: false, logo: false, bogus: false, tax: "no" });
    expect(f.cashier).toBe(false);
    expect(f.logo).toBe(false);
    expect(f.tax).toBe(true);
    expect("bogus" in f).toBe(false);
    expect(resolveFields('{"footer":false}').footer).toBe(false);
    expect(resolveFields([false])).toEqual(DEFAULT_RECEIPT_FIELDS);
  });
});

describe("money and Dhaka time", () => {
  it("formats 2dp strings with grouping, never recomputing", () => {
    expect(money("12345.00", "৳")).toBe("৳12,345.00");
    expect(money("-0.25", "৳")).toBe("-৳0.25");
    expect(money("1234567.5", "৳")).toBe("৳1,234,567.50");
    expect(money("0", "৳")).toBe("৳0.00");
  });

  it("uses fixed months (never 'Sept') and UTC+6", () => {
    expect(formatDhakaDate("2026-09-30T19:00:00Z")).toBe("01-Oct-2026");
    expect(formatDhakaDate("2026-09-05T06:00:00Z")).toBe("05-Sep-2026");
    expect(formatDhakaTime("2026-12-10T08:05:00Z")).toBe("02:05 PM");
    expect(formatDhakaTime("2026-12-10T18:30:00Z")).toBe("12:30 AM");
    expect(formatDhakaTime("2026-12-10T06:00:00Z")).toBe("12:00 PM");
  });
});
