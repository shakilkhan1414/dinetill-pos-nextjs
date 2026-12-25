import { describe, expect, it } from "vitest";
import { sampleReceipt, type SampleShop } from "@/app/(admin)/admin/printers/sample-receipt";

const shop: SampleShop = {
  name: "Momobucks",
  tagline: null,
  address: null,
  phone: null,
  header: null,
  footer: null,
  businessInfo: null,
  currencySymbol: "৳",
  taxEnabled: true,
  taxRate: "7.5",
  taxInclusive: false,
  totalRounding: 0,
};
const NOW = new Date("2026-12-14T06:00:00Z");

describe("printer preview sample receipt", () => {
  it("uses the configured exclusive tax rate in label and amounts (not a hard-coded 5%)", () => {
    const r = sampleReceipt(shop, "Tk", NOW);
    // subtotal 700, order discount 20 → base 680; 7.5% = 51.00
    expect([r.subtotal, r.discount, r.tax, r.total]).toEqual(["700.00", "20.00", "51.00", "731.00"]);
    expect(r.taxLabel).toBe("VAT 7.5%");
    expect([r.paid, r.change]).toEqual(["1000.00", "269.00"]);
  });

  it("inclusive tax is carved out of the total and labelled so", () => {
    const r = sampleReceipt({ ...shop, taxRate: "5", taxInclusive: true }, "Tk", NOW);
    expect([r.tax, r.total, r.taxLabel]).toEqual(["32.38", "680.00", "Incl. VAT 5%"]);
  });

  it("shows no tax line when tax is off, and honours total rounding", () => {
    const off = sampleReceipt({ ...shop, taxEnabled: false }, "Tk", NOW);
    expect([off.tax, off.total, off.taxLabel]).toEqual(["0.00", "680.00", undefined]);
    const rounded = sampleReceipt({ ...shop, taxRate: "7.3", totalRounding: 5 }, "Tk", NOW);
    expect(Number(rounded.total) % 5).toBe(0);
    expect(rounded.rounding).not.toBe("0.00");
  });
});
