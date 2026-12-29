import { describe, expect, it, vi } from "vitest";
import { DEFAULT_RECEIPT_FIELDS, type ReceiptData } from "@/lib/receipt";
import { BROWSER_PRINT_FAILED, BROWSER_PRINT_TIMEOUT_MS, browserPrint, printTicket } from "@/lib/print";
import type { PrinterConfig } from "@/server/printing/printers";
import type { PrintJobTicket } from "@/server/printing/jobs";

const printer = (over: Partial<PrinterConfig> = {}): PrinterConfig => ({
  id: 7,
  name: "Counter",
  paperWidthMm: 58,
  charsPerLine: 32,
  isDefault: true,
  printsKitchenTickets: false,
  autoPrint: true,
  copies: 1,
  receiptFields: { ...DEFAULT_RECEIPT_FIELDS },
  isActive: true,
  ...over,
});

const LOGO = "/media/shop/a.png";
const receipt: ReceiptData = {
  shop: { name: "DineTill", logoUrl: LOGO, currencySymbol: "৳" },
  invoiceNo: "DT-0001",
  issuedAt: "2026-12-13T08:00:00.000Z",
  cashierName: "Rina",
  orderType: "TAKEAWAY",
  items: [{ name: "Chicken Burger Box", variant: "8 pcs", quantity: 2, unitPrice: "6172.50", lineTotal: "12345.00" }],
  subtotal: "12345.00",
  discount: "0.00",
  tax: "0.00",
  total: "12345.00",
  paid: "12345.00",
  change: "0.00",
  payments: [{ method: "CASH", amount: "12345.00" }],
  isBill: false,
};

const ticket = (p: PrinterConfig = printer()): PrintJobTicket => ({
  jobId: 42,
  printer: p,
  payload: { type: "receipt", data: receipt, fields: p.receiptFields },
});

const fakes = () => ({
  browserPrint: vi.fn(async (html: string) => void html),
  report: vi.fn(async (jobId: number, status: string, error?: string) => void [jobId, status, error]),
});
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

describe("printTicket", () => {
  it("prints the receipt page and reports SUCCESS once", async () => {
    const d = fakes();
    expect(await printTicket(ticket(), d)).toEqual({ status: "SUCCESS" });
    const html = d.browserPrint.mock.calls[0][0];
    expect(html).toContain("DT-0001");
    expect(html).toContain("৳12,345.00");
    expect(html).toContain("size: 58mm auto");
    expect(html).toContain(LOGO);
    expect(d.report.mock.calls).toEqual([[42, "SUCCESS", undefined]]);
  });

  it("leaves the logo out when the printer's logo field is off", async () => {
    const d = fakes();
    await printTicket(ticket(printer({ receiptFields: { ...DEFAULT_RECEIPT_FIELDS, logo: false } })), d);
    expect(d.browserPrint.mock.calls[0][0]).not.toContain(LOGO);
  });

  it("uses the printer's copies for receipts, unless told otherwise", async () => {
    const d = fakes();
    await printTicket(ticket(printer({ copies: 2 })), d);
    await printTicket(ticket(printer({ copies: 2 })), { ...d, copies: 1 });
    expect(d.browserPrint.mock.calls.map(([html]) => count(html, "DT-0001"))).toEqual([2, 1]);
  });

  it("reports FAILED once with the reason when printing fails", async () => {
    const d = fakes();
    d.browserPrint.mockRejectedValueOnce(new Error("Pop-ups blocked"));
    expect(await printTicket(ticket(), d)).toEqual({ status: "FAILED", error: "Pop-ups blocked" });
    expect(d.report.mock.calls).toEqual([[42, "FAILED", "Pop-ups blocked"]]);
  });

  it("still returns the print result when reporting fails", async () => {
    const d = fakes();
    d.report.mockRejectedValueOnce(new Error("offline"));
    await expect(printTicket(ticket(), d)).resolves.toEqual({ status: "SUCCESS" });
  });

  it("does nothing when there is nothing to print", async () => {
    const d = fakes();
    expect(await printTicket({ nothing: true }, d)).toEqual({ status: "SUCCESS" });
    expect(d.browserPrint).not.toHaveBeenCalled();
    expect(d.report).not.toHaveBeenCalled();
  });

  it("prints test pages, kitchen tickets and refund slips once each", async () => {
    const t = ticket(printer({ copies: 3 }));
    const d = fakes();
    await printTicket({ ...t, payload: { type: "test", info: { printerName: "Counter", charsPerLine: 32, paperWidthMm: 58 } } }, d);
    await printTicket(
      {
        ...t,
        payload: {
          type: "kitchen",
          data: { invoiceNo: "DT-0002", issuedAt: receipt.issuedAt, orderType: "DINE_IN", cashierName: "Rina", items: [{ name: "Veg Taco", variant: "", quantity: 3 }] },
        },
      },
      d,
    );
    await printTicket(
      {
        ...t,
        payload: {
          type: "refund",
          fields: t.printer.receiptFields,
          data: {
            shop: receipt.shop,
            invoiceNo: "DT-0001",
            refundId: 9,
            refundedAt: receipt.issuedAt,
            staffName: "Manager",
            items: [{ name: "Chicken Burger Box", variant: "8 pcs", quantity: 1, amount: "6172.50" }],
            total: "6172.50",
            method: "CASH",
            reason: "Cold food",
          },
        },
      },
      d,
    );
    const [test, kitchen, refund] = d.browserPrint.mock.calls.map(([html]) => html);
    expect(count(test, "TEST PRINT")).toBe(1);
    expect(count(kitchen, "3 x Veg Taco")).toBe(1);
    expect(refund).toContain("REFUND");
    expect(refund).toContain("৳6,172.50");
  });
});

describe("browserPrint", () => {
  it("gives up (removes the iframe and rejects) when the frame never loads", async () => {
    vi.useFakeTimers();
    const frame = { setAttribute: vi.fn(), style: {} as Record<string, string>, remove: vi.fn(), tabIndex: 0, onload: null, srcdoc: "" };
    vi.stubGlobal("document", { createElement: () => frame, body: { appendChild: vi.fn() } });
    try {
      const p = browserPrint("<p>hi</p>");
      const check = expect(p).rejects.toThrow(BROWSER_PRINT_FAILED);
      await vi.advanceTimersByTimeAsync(BROWSER_PRINT_TIMEOUT_MS + 1);
      await check;
      expect(frame.remove).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
