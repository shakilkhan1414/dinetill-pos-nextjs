import {
  buildKitchenTicket,
  buildReceipt,
  buildRefundSlip,
  buildTestPage,
  RECEIPT_LOGO_URL,
  toHtml,
  type Line,
} from "@/lib/receipt";
import type { CreatePrintJobResult, PrintJobTicket } from "@/server/printing/jobs";

/**
 * Browser printing: turns a print-job ticket from `createPrintJob` into a
 * receipt page, prints it through a hidden iframe and reports the outcome once.
 */

export type PrintStatus = "SUCCESS" | "FAILED";
export type PrintOutcome = { status: PrintStatus; error?: string };

export type PrintDeps = {
  report: (jobId: number, status: PrintStatus, error?: string) => Promise<unknown>;
  /** Overrides the copy count (default: printer copies for receipts, else 1). */
  copies?: number;
  /** Tests pass a fake; default: the hidden-iframe print below. */
  browserPrint?: (html: string) => Promise<void>;
};

export const BROWSER_PRINT_FAILED = "Browser printing failed";

function documentLines(t: PrintJobTicket): Line[] {
  const p = t.payload;
  if (p.type === "receipt") return buildReceipt(p.data, p.fields);
  if (p.type === "kitchen") return buildKitchenTicket(p.data);
  if (p.type === "refund") return buildRefundSlip(p.data, p.fields);
  return buildTestPage(p.info);
}

/** The same document repeated `copies` times (a cut between copies = page break). */
function repeat(lines: Line[], copies: number): Line[] {
  const out: Line[] = [];
  for (let i = 0; i < copies; i++) {
    if (i > 0) out.push({ kind: "cut" });
    out.push(...lines);
  }
  return out;
}

const messageOf = (e: unknown) => (e instanceof Error && e.message ? e.message : BROWSER_PRINT_FAILED);

/** Prints one job and reports the outcome once. */
export async function printTicket(job: CreatePrintJobResult, deps: PrintDeps): Promise<PrintOutcome> {
  if ("nothing" in job) return { status: "SUCCESS" };
  const { printer, payload } = job;
  const copies = Math.max(1, Math.min(3, Math.floor(deps.copies ?? (payload.type === "receipt" ? printer.copies : 1))));

  let outcome: PrintOutcome;
  try {
    const html = toHtml(repeat(documentLines(job), copies), {
      paperWidthMm: printer.paperWidthMm,
      charsPerLine: printer.charsPerLine,
      logoUrl: RECEIPT_LOGO_URL,
    });
    await (deps.browserPrint ?? browserPrint)(html);
    outcome = { status: "SUCCESS" };
  } catch (e) {
    outcome = { status: "FAILED", error: messageOf(e) };
  }
  try {
    await deps.report(job.jobId, outcome.status, outcome.error);
  } catch {
    // The print itself is done; a lost report must not hide that from the cashier.
  }
  return outcome;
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
