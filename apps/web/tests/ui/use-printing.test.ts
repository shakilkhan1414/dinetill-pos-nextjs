import { describe, expect, it, vi } from "vitest";

// The hook's server actions are never called here (pure helpers only).
vi.mock("@/app/(pos)/pos/print-actions", () => ({}));

import {
  CHIP_LABEL,
  chipState,
  claimAutoPrint,
  kitchenRetry,
  kitchenToast,
  manualReceiptJob,
  nextReceiptKind,
  showSendToKitchen,
  retryInputFor,
  shouldAutoPrint,
  shouldSendKitchen,
} from "@/components/pos/use-printing";
import type { PrinterStatus } from "@/server/printing/status";

type DefaultPrinter = NonNullable<PrinterStatus["defaultPrinter"]>;

const printer = (over: Partial<DefaultPrinter> = {}): DefaultPrinter => ({
  id: 1,
  name: "Counter",
  connectionType: "NETWORK",
  paperWidthMm: 80,
  charsPerLine: 48,
  autoPrint: true,
  copies: 1,
  ...over,
});

const status = (over: Partial<PrinterStatus> = {}): PrinterStatus => ({
  bridgeUrl: "http://127.0.0.1:17777",
  defaultPrinter: printer(),
  kitchenTickets: false,
  logoUrl: null,
  printCurrencyLabel: "Tk",
  ...over,
});

describe("shouldAutoPrint", () => {
  it("only when a default printer exists and has autoPrint on", () => {
    expect(shouldAutoPrint(printer())).toBe(true);
    expect(shouldAutoPrint(printer({ autoPrint: false }))).toBe(false);
    expect(shouldAutoPrint(printer({ connectionType: "BROWSER" }))).toBe(true);
    expect(shouldAutoPrint(null)).toBe(false);
    expect(shouldAutoPrint(undefined)).toBe(false);
  });
});

describe("shouldSendKitchen", () => {
  it("follows the status flag; unknown status lets the server decide (it no-ops when off)", () => {
    expect(shouldSendKitchen(status({ kitchenTickets: true }))).toBe(true);
    expect(shouldSendKitchen(status({ kitchenTickets: false }))).toBe(false);
    expect(shouldSendKitchen(null)).toBe(true);
  });
});

describe("chipState", () => {
  it("maps printer + bridge health to the chip", () => {
    expect(chipState(null, null)).toBe("checking");
    expect(chipState(status(), null)).toBe("checking");
    expect(chipState(status(), "ok")).toBe("online");
    expect(chipState(status(), "down")).toBe("offline");
    expect(chipState(status({ defaultPrinter: printer({ connectionType: "USB" }) }), "down")).toBe("offline");
    expect(chipState(status({ defaultPrinter: printer({ connectionType: "BROWSER" }) }), "down")).toBe("browser");
    expect(chipState(status({ defaultPrinter: printer({ connectionType: "BROWSER" }) }), null)).toBe("browser");
    expect(chipState(status({ defaultPrinter: null }), "ok")).toBe("none");
  });

  it("uses the agreed labels", () => {
    expect(CHIP_LABEL.online).toBe("Bridge online");
    expect(CHIP_LABEL.offline).toBe("Bridge offline (fallback: browser)");
    expect(CHIP_LABEL.browser).toBe("Browser printing");
  });
});

describe("retryInputFor", () => {
  it("a retried receipt is a new REPRINT job; bills stay bills; kitchen retries re-print what was sent", () => {
    expect(retryInputFor({ kind: "RECEIPT", orderId: 5 })).toEqual({ kind: "REPRINT", orderId: 5 });
    expect(retryInputFor({ kind: "REPRINT", orderId: 5 })).toEqual({ kind: "REPRINT", orderId: 5 });
    expect(retryInputFor({ kind: "BILL", orderId: 5 })).toEqual({ kind: "BILL", orderId: 5 });
    expect(retryInputFor({ kind: "KITCHEN", orderId: 5 })).toEqual({ kind: "KITCHEN", orderId: 5, reprint: true });
    expect(retryInputFor({ kind: "TEST", printerId: 2 })).toEqual({ kind: "TEST", printerId: 2 });
  });
});

describe("kitchenToast", () => {
  it("is silent on success, informs on browser fallback, errors on failure", () => {
    expect(kitchenToast({ status: "SUCCESS" })).toBeNull();
    expect(kitchenToast({ status: "FALLBACK_BROWSER", error: "offline" })).toMatchObject({ severity: "info" });
    const failed = kitchenToast({ status: "FAILED", error: "Printer is offline" });
    expect(failed).toMatchObject({ severity: "error" });
    expect(failed!.message).toContain("Printer is offline");
  });
});

describe("claimAutoPrint", () => {
  it("lets a paid order auto-print only once (remounts / StrictMode double effects)", () => {
    expect(claimAutoPrint(901)).toBe(true);
    expect(claimAutoPrint(901)).toBe(false);
    expect(claimAutoPrint(902)).toBe(true);
  });
});

describe("receipt retry semantics (P4-R7)", () => {
  it("a RECEIPT that reached nothing is retried as a RECEIPT (drawer, no banner); anything else becomes a REPRINT", () => {
    expect(nextReceiptKind(null)).toBe("RECEIPT");
    expect(nextReceiptKind({ kind: "RECEIPT", status: "FAILED" })).toBe("RECEIPT");
    expect(nextReceiptKind({ kind: "RECEIPT", status: "SUCCESS" })).toBe("REPRINT");
    expect(nextReceiptKind({ kind: "RECEIPT", status: "FALLBACK_BROWSER" })).toBe("REPRINT");
    expect(nextReceiptKind({ kind: "REPRINT", status: "FAILED" })).toBe("REPRINT");
    expect(nextReceiptKind({ kind: "REPRINT", status: "SUCCESS" })).toBe("REPRINT");
  });

  it("retryInputFor follows the last outcome", () => {
    expect(retryInputFor({ kind: "RECEIPT", orderId: 5 }, { status: "FAILED", error: "x" })).toEqual({ kind: "RECEIPT", orderId: 5 });
    expect(retryInputFor({ kind: "RECEIPT", orderId: 5 }, { status: "FALLBACK_BROWSER" })).toEqual({ kind: "REPRINT", orderId: 5 });
    expect(retryInputFor({ kind: "REPRINT", orderId: 5 }, { status: "FAILED" })).toEqual({ kind: "REPRINT", orderId: 5 });
  });

  it("manual receipt print: claims the auto-print slot, first/failed → RECEIPT with printer copies, else REPRINT ×1", () => {
    expect(manualReceiptJob(950, true, null)).toEqual({ input: { kind: "RECEIPT", orderId: 950 }, copies: undefined });
    expect(claimAutoPrint(950)).toBe(false); // a late status load can't fire a second RECEIPT
    expect(manualReceiptJob(950, true, { kind: "RECEIPT", status: "FAILED" }).input.kind).toBe("RECEIPT");
    expect(manualReceiptJob(950, true, { kind: "RECEIPT", status: "SUCCESS" })).toEqual({ input: { kind: "REPRINT", orderId: 950 }, copies: 1 });
    // A refunded / not fully paid order can only be reprinted.
    expect(manualReceiptJob(951, false, null)).toEqual({ input: { kind: "REPRINT", orderId: 951 }, copies: 1 });
  });
});

describe("kitchen recovery (I1)", () => {
  it("retry re-prints when a job existed (items already marked sent), else sends the unsent items", () => {
    expect(kitchenRetry({ ticket: null })).toEqual({ reprint: false });
    expect(kitchenRetry({ ticket: {} as never })).toEqual({ reprint: true });
  });

  it("Send to kitchen shows when tickets are on, the draft is empty and an item is unsent", () => {
    const sent = { kitchenSentAt: new Date() };
    const unsent = { kitchenSentAt: null };
    expect(showSendToKitchen(true, [sent, unsent], true)).toBe(true);
    expect(showSendToKitchen(true, [sent], true)).toBe(false);
    expect(showSendToKitchen(false, [unsent], true)).toBe(false);
    expect(showSendToKitchen(true, [unsent], false)).toBe(false);
  });
});
