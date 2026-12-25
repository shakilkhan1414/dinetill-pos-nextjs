import { describe, expect, it, vi } from "vitest";
import { DEFAULT_RECEIPT_FIELDS, type ReceiptData } from "@momobucks/receipt";
import type { PrinterConfig } from "@/server/printing/printers";
import type { PrintJobTicket } from "@/server/printing/jobs";
import { BRIDGE_PRINT_TIMEOUT_MS, BRIDGE_TIMEOUT_MS, BridgeError, bridgeClient, type BridgeTarget } from "@/lib/print/bridge-client";
import {
  BROWSER_PRINT_FAILED,
  BROWSER_PRINT_TIMEOUT_MS,
  BUSY_RETRIES,
  BUSY_RETRY_DELAY_MS,
  browserPrint,
  PRINTER_BUSY_RETRYING,
  runPrint,
  targetFor,
  type PrintDeps,
} from "@/lib/print/print";
import { toMonoBitmap, logoMaxWidthDots } from "@/lib/print/logo";

const printer = (over: Partial<PrinterConfig> = {}): PrinterConfig => ({
  id: 7,
  name: "Counter",
  connectionType: "NETWORK",
  systemPrinterName: null,
  comPort: null,
  baudRate: null,
  ipAddress: "192.168.1.50",
  port: 9100,
  paperWidthMm: 58,
  charsPerLine: 32,
  codePage: null,
  isDefault: true,
  printsKitchenTickets: false,
  autoPrint: true,
  copies: 1,
  autoCut: true,
  openDrawer: false,
  fallbackToBrowser: true,
  receiptFields: { ...DEFAULT_RECEIPT_FIELDS },
  isActive: true,
  ...over,
});

const receipt: ReceiptData = {
  shop: { name: "Momobucks", currencySymbol: "৳", printCurrencyLabel: "Tk" },
  invoiceNo: "MB-0001",
  issuedAt: "2026-12-13T08:00:00.000Z",
  cashierName: "Rina",
  orderType: "TAKEAWAY",
  items: [{ name: "Chicken Steam Momo", variant: "8 pcs", quantity: 2, unitPrice: "6172.50", lineTotal: "12345.00" }],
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
  bridge: { url: "http://127.0.0.1:17777", token: "abc" },
  payload: { type: "receipt", data: receipt, fields: p.receiptFields },
});

function fakes(print: (t: BridgeTarget, bytes: Uint8Array) => Promise<void> = async () => {}) {
  const deps = {
    bridge: { print: vi.fn(print) },
    browserPrint: vi.fn(async (html: string) => void html),
    report: vi.fn(async (jobId: number, status: string, error?: string) => void [jobId, status, error]),
  };
  return deps satisfies PrintDeps;
}

const decode = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join("");

describe("runPrint", () => {
  it("prints through the bridge and reports SUCCESS once", async () => {
    const d = fakes();
    const r = await runPrint(ticket(), d);
    expect(r).toEqual({ status: "SUCCESS" });
    expect(d.bridge.print).toHaveBeenCalledTimes(1);
    const [target, bytes, jobName] = d.bridge.print.mock.calls[0] as unknown as [BridgeTarget, Uint8Array, string];
    expect(target).toEqual({ type: "NETWORK", host: "192.168.1.50", port: 9100 });
    expect(decode(bytes)).toContain("MB-0001");
    expect(decode(bytes)).toContain("Tk 12,345.00");
    expect(decode(bytes)).not.toContain("৳");
    expect(jobName).toMatch(/42/);
    expect(d.browserPrint).not.toHaveBeenCalled();
    expect(d.report).toHaveBeenCalledTimes(1);
    expect(d.report).toHaveBeenCalledWith(42, "SUCCESS", undefined);
  });

  it("falls back to the browser when the bridge is unreachable", async () => {
    const d = fakes(async () => {
      throw new BridgeError("unreachable", "Print bridge is not running");
    });
    const r = await runPrint(ticket(), d);
    expect(r.status).toBe("FALLBACK_BROWSER");
    expect(d.browserPrint).toHaveBeenCalledTimes(1);
    expect(d.browserPrint.mock.calls[0][0]).toContain("৳"); // HTML keeps the taka sign
    expect(d.report).toHaveBeenCalledTimes(1);
    expect(d.report.mock.calls[0][0]).toBe(42);
    expect(d.report.mock.calls[0][1]).toBe("FALLBACK_BROWSER");
    expect(d.report.mock.calls[0][2]).toMatch(/not running/);
  });

  it("fails without touching the browser when fallback is off", async () => {
    const d = fakes(async () => {
      throw new BridgeError("unreachable", "Print bridge is not running");
    });
    const r = await runPrint(ticket(printer({ fallbackToBrowser: false })), d);
    expect(r.status).toBe("FAILED");
    expect(r.error).toMatch(/not running/);
    expect(d.browserPrint).not.toHaveBeenCalled();
    expect(d.report).toHaveBeenCalledTimes(1);
    expect(d.report).toHaveBeenCalledWith(42, "FAILED", r.error);
  });

  it("printer busy then free → retries the same bytes, SUCCESS with one report and a status message", async () => {
    let calls = 0;
    const d = fakes(async () => {
      if (++calls === 1) throw new BridgeError("busy", "Printer was busy with other jobs for more than 4 s - try again");
    });
    const sleep = vi.fn(async (ms: number) => void ms);
    const onStatus = vi.fn((msg: string) => void msg);
    const r = await runPrint(ticket(), { ...d, sleep, onStatus });
    expect(r).toEqual({ status: "SUCCESS" });
    expect(d.bridge.print).toHaveBeenCalledTimes(2);
    expect(decode(d.bridge.print.mock.calls[1][1] as Uint8Array)).toBe(decode(d.bridge.print.mock.calls[0][1] as Uint8Array));
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(BUSY_RETRY_DELAY_MS);
    expect(onStatus).toHaveBeenCalledWith(PRINTER_BUSY_RETRYING);
    expect(PRINTER_BUSY_RETRYING).toBe("Printer busy — retrying…");
    expect(d.browserPrint).not.toHaveBeenCalled();
    expect(d.report).toHaveBeenCalledTimes(1);
    expect(d.report).toHaveBeenCalledWith(42, "SUCCESS", undefined);
  });

  it("printer busy 4 times → gives up after 3 retries and applies the fallback rules", async () => {
    const busy = async () => {
      throw new BridgeError("busy", "Printer was busy with other jobs for more than 4 s - try again");
    };
    const sleep = vi.fn(async (ms: number) => void ms);

    const d = fakes(busy);
    const r = await runPrint(ticket(), { ...d, sleep });
    expect(d.bridge.print).toHaveBeenCalledTimes(1 + BUSY_RETRIES);
    expect(BUSY_RETRIES).toBe(3);
    expect(sleep).toHaveBeenCalledTimes(BUSY_RETRIES);
    expect(r.status).toBe("FALLBACK_BROWSER");
    expect(r.error).toMatch(/busy/);
    expect(d.browserPrint).toHaveBeenCalledTimes(1);
    expect(d.report).toHaveBeenCalledTimes(1);

    const off = fakes(busy);
    const r2 = await runPrint(ticket(printer({ fallbackToBrowser: false })), { ...off, sleep });
    expect(r2.status).toBe("FAILED");
    expect(off.browserPrint).not.toHaveBeenCalled();
    expect(off.report).toHaveBeenCalledWith(42, "FAILED", r2.error);
  });

  it("does not retry other bridge errors", async () => {
    const d = fakes(async () => {
      throw new BridgeError("printer", "Printer is offline");
    });
    const sleep = vi.fn(async () => {});
    await runPrint(ticket(), { ...d, sleep });
    expect(d.bridge.print).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("sends a BROWSER printer straight to HTML", async () => {
    const d = fakes();
    const p = printer({ connectionType: "BROWSER", ipAddress: null, port: null });
    const r = await runPrint(ticket(p), d);
    expect(r).toEqual({ status: "SUCCESS" });
    expect(d.bridge.print).not.toHaveBeenCalled();
    expect(d.browserPrint).toHaveBeenCalledTimes(1);
    expect(d.report).toHaveBeenCalledTimes(1);
    expect(d.report).toHaveBeenCalledWith(42, "SUCCESS", undefined);
  });

  it("surfaces the printer error message from the bridge", async () => {
    const d = fakes(async () => {
      throw new BridgeError("printer", "Printer is out of paper");
    });
    const r = await runPrint(ticket(printer({ fallbackToBrowser: false })), d);
    expect(r).toEqual({ status: "FAILED", error: expect.stringContaining("Printer is out of paper") });
    expect(d.report).toHaveBeenCalledWith(42, "FAILED", expect.stringContaining("Printer is out of paper"));
  });

  it("reports FAILED once when the fallback browser print also fails", async () => {
    const d = fakes(async () => {
      throw new BridgeError("printer", "Printer is offline");
    });
    d.browserPrint.mockRejectedValueOnce(new Error("Pop-ups blocked"));
    const r = await runPrint(ticket(), d);
    expect(r.status).toBe("FAILED");
    expect(r.error).toMatch(/Printer is offline/);
    expect(d.report).toHaveBeenCalledTimes(1);
    expect(d.report.mock.calls[0][1]).toBe("FAILED");
  });

  it("still returns the print result when reporting fails", async () => {
    const d = fakes();
    d.report.mockRejectedValueOnce(new Error("offline"));
    await expect(runPrint(ticket(), d)).resolves.toEqual({ status: "SUCCESS" });
  });

  it("kicks the drawer only on a paid receipt and cuts per printer setting", async () => {
    const d = fakes();
    await runPrint(ticket(printer({ openDrawer: true, autoCut: false })), d);
    const bytes = decode(d.bridge.print.mock.calls[0][1] as Uint8Array);
    expect(bytes).toContain("\x1bp\x00");
    expect(bytes).not.toContain("\x1dVB");

    const bill = fakes();
    const t = ticket(printer({ openDrawer: true }));
    await runPrint({ ...t, payload: { type: "receipt", data: { ...receipt, isBill: true }, fields: t.printer.receiptFields } }, bill);
    expect(decode(bill.bridge.print.mock.calls[0][1] as Uint8Array)).not.toContain("\x1bp\x00");
  });

  it("prints a test page and a kitchen ticket", async () => {
    const d = fakes();
    await runPrint({ ...ticket(), payload: { type: "test", info: { printerName: "Counter", charsPerLine: 32, paperWidthMm: 58 } } }, d);
    expect(decode(d.bridge.print.mock.calls[0][1] as Uint8Array)).toContain("TEST PRINT");

    const k = fakes();
    await runPrint(
      {
        ...ticket(),
        payload: {
          type: "kitchen",
          data: { invoiceNo: "MB-0002", issuedAt: receipt.issuedAt, orderType: "DINE_IN", cashierName: "Rina", items: [{ name: "Veg Momo", variant: "", quantity: 3 }] },
        },
      },
      k,
    );
    expect(decode(k.bridge.print.mock.calls[0][1] as Uint8Array)).toContain("3 x Veg Momo");
  });

  it("prints a refund slip with the printer currency label; the drawer opens only for a cash refund", async () => {
    const slip = {
      shop: receipt.shop,
      invoiceNo: "MB-0001",
      refundId: 9,
      refundedAt: receipt.issuedAt,
      staffName: "Manager",
      items: [{ name: "Chicken Steam Momo", variant: "8 pcs", quantity: 1, amount: "6172.50" }],
      total: "6172.50",
      method: "CASH",
      reason: "Cold food",
    };
    const t = ticket(printer({ openDrawer: true }));
    const cash = fakes();
    await expect(runPrint({ ...t, payload: { type: "refund", data: slip, fields: t.printer.receiptFields } }, cash)).resolves.toEqual({
      status: "SUCCESS",
    });
    const bytes = decode(cash.bridge.print.mock.calls[0][1] as Uint8Array);
    expect(bytes).toContain("REFUND");
    expect(bytes).toContain("Tk 6,172.50");
    expect(bytes).toContain("\x1bp\x00");
    expect(cash.report).toHaveBeenCalledWith(42, "SUCCESS", undefined);

    const bkash = fakes();
    await runPrint({ ...t, payload: { type: "refund", data: { ...slip, method: "BKASH" }, fields: t.printer.receiptFields } }, bkash);
    expect(decode(bkash.bridge.print.mock.calls[0][1] as Uint8Array)).not.toContain("\x1bp\x00");
  });

  it("uses the logo bitmap when the receipt shows the logo", async () => {
    const d = fakes();
    const p = printer({ receiptFields: { ...DEFAULT_RECEIPT_FIELDS, logo: true } });
    const loadLogo = vi.fn(async () => ({ width: 8, height: 1, data: Uint8Array.from([0xff]) }));
    await runPrint(ticket(p), { ...d, loadLogo });
    expect(loadLogo).toHaveBeenCalledTimes(1);
    expect(decode(d.bridge.print.mock.calls[0][1] as Uint8Array)).toContain("\x1dv0\x00");
  });
});

describe("targetFor", () => {
  it("maps each connection to a bridge target", () => {
    expect(targetFor(printer({ connectionType: "USB", systemPrinterName: "POS-80 (copy 1)" }))).toEqual({
      type: "WINDOWS",
      printerName: "POS-80 (copy 1)",
    });
    expect(targetFor(printer({ connectionType: "BLUETOOTH", comPort: "COM5", baudRate: null }))).toEqual({
      type: "SERIAL",
      path: "COM5",
      baudRate: 9600,
    });
    expect(targetFor(printer({ port: null }))).toEqual({ type: "NETWORK", host: "192.168.1.50", port: 9100 });
    expect(targetFor(printer({ connectionType: "BROWSER" }))).toBeNull();
  });
});

describe("bridgeClient", () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  it("sends base64 data with the token header", async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      void url;
      void init;
      return json(200, { ok: true });
    });
    await bridgeClient("http://127.0.0.1:17777/", "tok", { fetch: fetchFn }).print(
      { type: "NETWORK", host: "127.0.0.1", port: 9100 },
      Uint8Array.from([0x1b, 0x40, 0xff]),
      "Job 1",
    );
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:17777/print");
    expect((init!.headers as Record<string, string>)["X-Bridge-Token"]).toBe("tok");
    expect(JSON.parse(init!.body as string)).toEqual({
      target: { type: "NETWORK", host: "127.0.0.1", port: 9100 },
      data: "G0D/",
      jobName: "Job 1",
    });
  });

  it("maps failures to typed errors", async () => {
    const down = bridgeClient("http://127.0.0.1:1", "t", {
      fetch: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    await expect(down.health()).rejects.toMatchObject({ kind: "unreachable" });

    const wrongToken = bridgeClient("http://127.0.0.1:1", "t", { fetch: async () => json(403, { ok: false, error: "Missing or wrong bridge token" }) });
    await expect(wrongToken.devices()).rejects.toMatchObject({ kind: "unauthorized" });

    const busy = bridgeClient("http://127.0.0.1:1", "t", {
      fetch: async () => json(503, { ok: false, error: "Printer was busy with other jobs for more than 4 s - try again" }),
    });
    await expect(busy.print({ type: "NETWORK", host: "127.0.0.1", port: 9100 }, Uint8Array.from([1]))).rejects.toMatchObject({
      kind: "busy",
      message: expect.stringContaining("busy"),
    });

    const jammed = bridgeClient("http://127.0.0.1:1", "t", { fetch: async () => json(502, { ok: false, error: "Printer is offline" }) });
    await expect(jammed.print({ type: "WINDOWS", printerName: "X" }, Uint8Array.from([1]))).rejects.toMatchObject({
      kind: "printer",
      message: expect.stringContaining("Printer is offline"),
    });
  });

  it("times out as unreachable", async () => {
    const hang = bridgeClient("http://127.0.0.1:1", "t", {
      timeoutMs: 20,
      fetch: (_u, init) =>
        new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    });
    await expect(hang.health()).rejects.toMatchObject({ kind: "unreachable" });
  });

  it("gives /print 20 s (not the 8 s of health/devices)", async () => {
    vi.useFakeTimers();
    try {
      let aborted = false;
      let answer: (r: Response) => void = () => {};
      const fetchFn = (_u: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          answer = resolve;
          init!.signal!.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException("aborted", "AbortError"));
          });
        });
      const c = bridgeClient("http://127.0.0.1:1", "t", { fetch: fetchFn });
      const printing = c.print({ type: "NETWORK", host: "127.0.0.1", port: 9100 }, Uint8Array.from([1]));
      await vi.advanceTimersByTimeAsync(BRIDGE_TIMEOUT_MS + 1_000);
      expect(aborted).toBe(false);
      answer(json(200, { ok: true }));
      await expect(printing).resolves.toBeUndefined();

      const slow = c.print({ type: "NETWORK", host: "127.0.0.1", port: 9100 }, Uint8Array.from([1]));
      const check = expect(slow).rejects.toMatchObject({ kind: "unreachable" });
      await vi.advanceTimersByTimeAsync(BRIDGE_PRINT_TIMEOUT_MS + 1);
      await check;
      expect(BRIDGE_PRINT_TIMEOUT_MS).toBe(20_000);

      aborted = false;
      const health = c.health();
      const hc = expect(health).rejects.toMatchObject({ kind: "unreachable" });
      await vi.advanceTimersByTimeAsync(BRIDGE_TIMEOUT_MS + 1);
      await hc;
      expect(aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a health answer from something that is not the bridge", async () => {
    const other = bridgeClient("http://127.0.0.1:1", null, { fetch: async () => json(200, { hello: "world" }) });
    await expect(other.health()).rejects.toMatchObject({ kind: "unreachable" });
  });
});

describe("logo bitmap", () => {
  it("thresholds RGBA to 1bpp, white behind transparency", () => {
    // 8x1: black, white, transparent, dark grey, light grey, black, black, white
    const px = [
      [0, 0, 0, 255],
      [255, 255, 255, 255],
      [0, 0, 0, 0],
      [40, 40, 40, 255],
      [220, 220, 220, 255],
      [0, 0, 0, 255],
      [0, 0, 0, 255],
      [255, 255, 255, 255],
    ].flat();
    const bmp = toMonoBitmap(Uint8ClampedArray.from(px), 8, 1);
    expect(bmp).toEqual({ width: 8, height: 1, data: Uint8Array.from([0b10010110]) });
  });

  it("prints the brand orange solid black (it must not vanish into the white paper)", () => {
    const orange = [255, 90, 0, 255];
    const maroon = [170, 10, 10, 255];
    const bmp = toMonoBitmap(Uint8ClampedArray.from([...orange, ...maroon, 255, 255, 255, 255, 220, 220, 220, 255, ...orange, ...orange, ...orange, ...orange]), 8, 1);
    expect(bmp.data[0]).toBe(0b11001111);
  });

  it("limits width by paper", () => {
    expect(logoMaxWidthDots(58)).toBe(384);
    expect(logoMaxWidthDots(80)).toBe(576);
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
