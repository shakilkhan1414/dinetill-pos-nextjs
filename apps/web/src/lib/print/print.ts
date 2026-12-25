import {
  buildKitchenTicket,
  buildReceipt,
  buildRefundSlip,
  buildTestPage,
  isZero,
  toEscPos,
  toHtml,
  type Line,
} from "@momobucks/receipt";
import type { CreatePrintJobResult, PrintJobTicket } from "@/server/printing/jobs";
import type { PrinterConfig } from "@/server/printing/printers";
import { BridgeError, bridgeClient, type BridgeClient, type BridgeTarget } from "./bridge-client";
import { loadLogoBitmap, logoMaxWidthDots, type Bitmap } from "./logo";

/**
 * Client print orchestrator: turns a print-job ticket from `createPrintJob`
 * into ESC/POS bytes for the local bridge (or HTML for the browser), applies
 * the fallback rule and reports the outcome exactly once.
 */

export type PrintStatus = "SUCCESS" | "FALLBACK_BROWSER" | "FAILED";
export type PrintOutcome = { status: PrintStatus; error?: string };

export type PrintDeps = {
  bridge: Pick<BridgeClient, "print">;
  browserPrint: (html: string) => Promise<void>;
  report: (jobId: number, status: PrintStatus, error?: string) => Promise<unknown>;
  loadLogo?: () => Promise<Bitmap | undefined>;
  /** Logo image for browser (HTML) printing. */
  logoUrl?: string | null;
  /** Printed instead of `৳` when the payload has none (test pages); default "Tk". */
  currencyLabel?: string;
  /** Overrides the copy count (default: printer copies for receipts, else 1). */
  copies?: number;
  /** Progress for the cashier, e.g. "Printer busy — retrying…". */
  onStatus?: (message: string) => void;
  /** Waits between busy retries (tests pass a fake). */
  sleep?: (ms: number) => Promise<void>;
};

export const BROWSER_PRINT_FAILED = "Browser printing failed";

/**
 * A "busy" bridge answer (HTTP 503) guarantees the job was not printed, so the
 * same bytes are sent again: up to 3 retries, 2 s apart. Worst case ≈ 4 tries ×
 * the bridge's 4 s wait + 3 × 2 s ≈ 22 s, under 30 s. Then the fallback rules apply.
 */
export const BUSY_RETRIES = 3;
export const BUSY_RETRY_DELAY_MS = 2_000;
export const PRINTER_BUSY_RETRYING = "Printer busy — retrying…";
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Bridge target for a printer; `null` for BROWSER printers. */
export function targetFor(p: PrinterConfig): BridgeTarget | null {
  switch (p.connectionType) {
    case "USB":
      return { type: "WINDOWS", printerName: p.systemPrinterName ?? "" };
    case "BLUETOOTH":
      return { type: "SERIAL", path: p.comPort ?? "", baudRate: p.baudRate ?? 9600 };
    case "NETWORK":
      return { type: "NETWORK", host: p.ipAddress ?? "", port: p.port ?? 9100 };
    default:
      return null;
  }
}

function documentLines(t: PrintJobTicket): Line[] {
  const p = t.payload;
  if (p.type === "receipt") return buildReceipt(p.data, p.fields);
  if (p.type === "kitchen") return buildKitchenTicket(p.data);
  if (p.type === "refund") return buildRefundSlip(p.data, p.fields);
  return buildTestPage(p.info);
}

const codePageOf = (cp: unknown): number | undefined => {
  if (typeof cp === "number" && Number.isInteger(cp) && cp >= 0 && cp <= 255) return cp;
  if (typeof cp === "string" && /^\d{1,3}$/.test(cp.trim())) return codePageOf(Number(cp.trim()));
  return undefined;
};

/** The same document repeated `copies` times for HTML (a cut between copies = page break). */
function repeat(lines: Line[], copies: number): Line[] {
  const out: Line[] = [];
  for (let i = 0; i < copies; i++) {
    if (i > 0) out.push({ kind: "cut" });
    out.push(...lines);
  }
  return out;
}

const messageOf = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : typeof e === "string" && e ? e : fallback;

/** Prints one job (bridge or browser, with fallback) and reports the outcome once. */
export async function runPrint(job: CreatePrintJobResult, deps: PrintDeps): Promise<PrintOutcome> {
  if ("nothing" in job) return { status: "SUCCESS" };
  const { printer, payload } = job;

  let reported = false;
  const finish = async (outcome: PrintOutcome): Promise<PrintOutcome> => {
    if (!reported) {
      reported = true;
      try {
        await deps.report(job.jobId, outcome.status, outcome.error);
      } catch {
        // The print itself is done; a lost report must not hide that from the cashier.
      }
    }
    return outcome;
  };

  let lines: Line[];
  try {
    lines = documentLines(job);
  } catch (e) {
    return finish({ status: "FAILED", error: messageOf(e, "Could not build the document") });
  }

  const isReceipt = payload.type === "receipt";
  const isRefund = payload.type === "refund";
  const copies = Math.max(1, Math.min(3, Math.floor(deps.copies ?? (isReceipt ? printer.copies : 1))));
  const showLogo = (isReceipt || isRefund) && payload.fields.logo;
  const html = () =>
    toHtml(repeat(lines, copies), {
      paperWidthMm: printer.paperWidthMm,
      charsPerLine: printer.charsPerLine,
      logoUrl: showLogo && deps.logoUrl ? deps.logoUrl : undefined,
    });

  const viaBrowser = async (): Promise<string | undefined> => {
    try {
      await deps.browserPrint(html());
      return undefined;
    } catch (e) {
      return messageOf(e, BROWSER_PRINT_FAILED);
    }
  };

  const target = targetFor(printer);
  if (!target) {
    const err = await viaBrowser();
    return finish(err ? { status: "FAILED", error: err } : { status: "SUCCESS" });
  }

  try {
    let logo: Bitmap | undefined;
    if (showLogo && deps.loadLogo) logo = await deps.loadLogo().catch(() => undefined);
    const currencyLabel =
      isReceipt || isRefund ? payload.data.shop.printCurrencyLabel : (deps.currencyLabel ?? "Tk");
    // The drawer opens only for a paid sale's receipt or a cash refund's slip (money changes
    // hands), never for bills, reprints, tickets or tests.
    const drawer =
      printer.openDrawer &&
      ((isReceipt && !payload.data.isBill && !payload.data.isReprint) ||
        (isRefund && payload.data.method === "CASH" && !isZero(payload.data.total)));
    const bytes = toEscPos(lines, {
      charsPerLine: printer.charsPerLine,
      currencyLabel,
      codePage: codePageOf(printer.codePage),
      logo,
      cut: printer.autoCut,
      openDrawer: drawer,
      copies,
    });
    const jobName = `Momobucks ${payload.type} #${job.jobId}`;
    for (let attempt = 0; ; attempt++) {
      try {
        await deps.bridge.print(target, bytes, jobName);
        break;
      } catch (e) {
        if (!(e instanceof BridgeError && e.kind === "busy") || attempt >= BUSY_RETRIES) throw e;
        deps.onStatus?.(PRINTER_BUSY_RETRYING);
        await (deps.sleep ?? defaultSleep)(BUSY_RETRY_DELAY_MS);
      }
    }
    return finish({ status: "SUCCESS" });
  } catch (e) {
    const error = messageOf(e, "Printing failed");
    if (!printer.fallbackToBrowser) return finish({ status: "FAILED", error });
    const browserErr = await viaBrowser();
    if (browserErr) return finish({ status: "FAILED", error: `${error}; ${browserErr}` });
    return finish({ status: "FALLBACK_BROWSER", error });
  }
}

/** Short user-facing text for an outcome. */
export function outcomeMessage(o: PrintOutcome): string {
  if (o.status === "SUCCESS") return "Printed";
  if (o.status === "FALLBACK_BROWSER") return `Printed via browser (${o.error ?? "printer not reachable"})`;
  return `Print failed — ${o.error ?? "unknown error"}`;
}

/** Longest wait for the hidden print frame to load before giving up (so a job is always reported). */
export const BROWSER_PRINT_TIMEOUT_MS = 10_000;

/**
 * Prints `html` through a hidden iframe and removes the iframe afterwards.
 * Waits for images (logo) to load first. Browser only. Always settles: if the
 * frame has not loaded within `timeoutMs` it is removed and the promise rejects.
 */
export function browserPrint(html: string, timeoutMs = BROWSER_PRINT_TIMEOUT_MS): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof document === "undefined") {
      reject(new Error(BROWSER_PRINT_FAILED));
      return;
    }
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none";
    let removed = false;
    const remove = () => {
      if (removed) return;
      removed = true;
      frame.remove();
    };
    let settled = false;
    const fail = (e?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      remove();
      reject(e instanceof Error ? e : new Error(BROWSER_PRINT_FAILED));
    };
    const guard = setTimeout(() => fail(), timeoutMs);
    frame.onload = async () => {
      if (settled) return;
      const win = frame.contentWindow;
      const doc = frame.contentDocument;
      if (!win || !doc) {
        fail();
        return;
      }
      try {
        await Promise.all(
          Array.from(doc.images, (img) =>
            img.complete
              ? null
              : new Promise<void>((r) => {
                  img.addEventListener("load", () => r(), { once: true });
                  img.addEventListener("error", () => r(), { once: true });
                  setTimeout(r, 3000);
                }),
          ),
        );
        if (settled) return;
        // Loaded: from here the print dialog may legitimately stay open for a long time.
        settled = true;
        clearTimeout(guard);
        win.addEventListener("afterprint", () => setTimeout(remove, 100), { once: true });
        win.focus();
        win.print();
        // Chrome blocks in print(); others return at once — remove late enough for either.
        setTimeout(remove, 60_000);
        resolve();
      } catch (e) {
        settled = false;
        fail(e);
      }
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}

/**
 * Real wiring for the POS / admin: bridge from the ticket, hidden-iframe
 * browser printing, logo bitmap from `logoUrl`, and the given `report` action.
 */
export function printTicket(
  job: CreatePrintJobResult,
  opts: { report: PrintDeps["report"]; logoUrl?: string | null; currencyLabel?: string; copies?: number; onStatus?: (message: string) => void },
): Promise<PrintOutcome> {
  if ("nothing" in job) return Promise.resolve({ status: "SUCCESS" });
  const logoUrl = opts.logoUrl ?? null;
  return runPrint(job, {
    bridge: bridgeClient(job.bridge.url, job.bridge.token),
    browserPrint,
    report: opts.report,
    logoUrl,
    loadLogo: logoUrl ? () => loadLogoBitmap(logoUrl, logoMaxWidthDots(job.printer.paperWidthMm)) : undefined,
    currencyLabel: opts.currencyLabel,
    copies: opts.copies,
    onStatus: opts.onStatus,
  });
}

export { BridgeError };
