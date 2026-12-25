"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toHtml, type Line } from "@momobucks/receipt";
import { createPrintJobAction, getPrinterStatusAction, reportPrintJobAction } from "@/app/(pos)/pos/print-actions";
import { bridgeClient } from "@/lib/print/bridge-client";
import { browserPrint, printTicket, runPrint, type PrintOutcome, type PrintStatus } from "@/lib/print/print";
import type { PrintJobTicket } from "@/server/printing/jobs";
import type { PrintJobInput } from "@/server/printing/schemas";
import type { PrinterStatus } from "@/server/printing/status";
import { DEFAULT_PAPER, type Paper } from "./PrintableReceipt";

/**
 * POS printing: printer status chip (polled), print jobs (create → print via
 * bridge / browser → report) and the small state machine behind
 * "Printing… / Printed ✓ / Print failed — Retry / Print via browser".
 * Printing never touches the order or payment: a failure only shows a message.
 */

/* ------------------------------------------------------------ pure parts */

type DefaultPrinter = PrinterStatus["defaultPrinter"];
export type BridgeHealth = "ok" | "down" | null;
export type ChipState = "checking" | "online" | "offline" | "browser" | "none";

export const CHIP_LABEL: Record<ChipState, string> = {
  checking: "Checking printer…",
  online: "Bridge online",
  offline: "Bridge offline (fallback: browser)",
  browser: "Browser printing",
  none: "No printer set up",
};

/** Auto-print after payment only when the default receipt printer has it on. */
export function shouldAutoPrint(p: DefaultPrinter | undefined): boolean {
  return !!p && p.autoPrint;
}

/** Send a kitchen ticket after place / add? Unknown status → ask the server (a no-op when off). */
export function shouldSendKitchen(status: Pick<PrinterStatus, "kitchenTickets"> | null): boolean {
  return status === null || status.kitchenTickets;
}

/** Chip state from the printer status and the last bridge health check. */
export function chipState(status: Pick<PrinterStatus, "defaultPrinter"> | null, health: BridgeHealth): ChipState {
  if (!status) return "checking";
  const p = status.defaultPrinter;
  if (!p) return "none";
  if (p.connectionType === "BROWSER") return "browser";
  if (health === null) return "checking";
  return health === "ok" ? "online" : "offline";
}

/** The last receipt job of an order on this screen: its kind and how it ended. */
export type LastReceipt = { kind: PrintJobInput["kind"]; status: PrintStatus } | null;

/**
 * P4-R7: while no receipt has reached paper (nothing printed yet, or the last
 * RECEIPT job failed: no paper, no drawer), the next print is a RECEIPT again
 * (drawer kick, no REPRINT banner); after that every print is a REPRINT.
 */
export function nextReceiptKind(last: LastReceipt): "RECEIPT" | "REPRINT" {
  if (!last) return "RECEIPT";
  return last.kind === "RECEIPT" && last.status === "FAILED" ? "RECEIPT" : "REPRINT";
}

/** The job a "Retry" creates: receipts per `nextReceiptKind`; kitchen re-prints what was sent. */
export function retryInputFor(input: PrintJobInput, last?: PrintOutcome): PrintJobInput {
  if (input.kind === "RECEIPT" || input.kind === "REPRINT") {
    return { kind: last ? nextReceiptKind({ kind: input.kind, status: last.status }) : "REPRINT", orderId: input.orderId };
  }
  if (input.kind === "KITCHEN") return { kind: "KITCHEN", orderId: input.orderId, reprint: true };
  return { ...input };
}

/**
 * The success screen's manual "Print receipt" / "Reprint". Claims the order's
 * auto-print slot first, so a printer status that loads late can't fire a second
 * automatic RECEIPT (M1). RECEIPT uses the printer's copies; reprints print once.
 */
export function manualReceiptJob(orderId: number, paid: boolean, last: LastReceipt): { input: PrintJobInput; copies: number | undefined } {
  claimAutoPrint(orderId);
  const kind = paid ? nextReceiptKind(last) : "REPRINT";
  return { input: { kind, orderId }, copies: kind === "RECEIPT" ? undefined : 1 };
}

/**
 * Recovering a failed kitchen ticket: if a job was created its items are already
 * marked sent, so re-print them; if not (the request itself failed), send the unsent items.
 */
export function kitchenRetry(run: Pick<PrintRun, "ticket">): { reprint: boolean } {
  return { reprint: run.ticket !== null };
}

/** "Send to kitchen": tickets on, nothing waiting in the draft, and some item never sent. */
export function showSendToKitchen(kitchenOn: boolean, items: { kitchenSentAt: Date | string | null }[], draftEmpty: boolean): boolean {
  return kitchenOn && draftEmpty && items.some((i) => i.kitchenSentAt == null);
}

/** Toast for a fire-and-forget kitchen ticket; `null` = say nothing. */
export function kitchenToast(o: PrintOutcome): { message: string; severity: "info" | "error" } | null {
  if (o.status === "SUCCESS") return null;
  if (o.status === "FALLBACK_BROWSER") return { message: "Kitchen ticket printed via browser", severity: "info" };
  return { message: `Kitchen ticket didn't print — ${o.error ?? "unknown error"}`, severity: "error" };
}

const autoPrinted = new Set<number>();
/** True the first time for an order: its receipt auto-prints once per page load, whatever remounts. */
export function claimAutoPrint(orderId: number): boolean {
  if (autoPrinted.has(orderId)) return false;
  autoPrinted.add(orderId);
  return true;
}

/* ------------------------------------------------------------------ hook */

export const STATUS_POLL_MS = 30_000;
const SERVER_UNREACHABLE = "Couldn't reach the server";

/** One print attempt: the outcome plus the job ticket (null when no job was created). */
export type PrintRun = { outcome: PrintOutcome; ticket: PrintJobTicket | null; nothing?: boolean; copies?: number };

export type PrintOptions = { copies?: number; onStatus?: (message: string) => void };

export type Printing = {
  status: PrinterStatus | null;
  chip: ChipState;
  /** Paper of the default printer (for previews and local browser prints). */
  paper: Paper;
  refresh: () => void;
  print: (input: PrintJobInput, opts?: PrintOptions) => Promise<PrintRun>;
  /** Prints a failed run through the browser (same document, job recorded FALLBACK_BROWSER); `lines` when no job exists. */
  viaBrowser: (run: PrintRun, lines?: () => Line[]) => Promise<PrintOutcome>;
};

const report = async (jobId: number, status: PrintStatus, error?: string) => {
  const res = await reportPrintJobAction({ jobId, status, error: error?.slice(0, 1000) });
  if (!res.ok) throw new Error(res.error);
};

const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export function usePrinting(): Printing {
  const [status, setStatus] = useState<PrinterStatus | null>(null);
  const [health, setHealth] = useState<BridgeHealth>(null);
  const statusRef = useRef<PrinterStatus | null>(null);

  const refresh = useCallback(async () => {
    let s = statusRef.current;
    try {
      const res = await getPrinterStatusAction();
      if (res.ok) {
        s = res.data;
        statusRef.current = s;
        setStatus(s);
      }
    } catch {
      /* offline: keep the last known status */
    }
    if (!s?.defaultPrinter || s.defaultPrinter.connectionType === "BROWSER") return;
    try {
      await bridgeClient(s.bridgeUrl, null).health();
      setHealth("ok");
    } catch {
      setHealth("down");
    }
  }, []);

  useEffect(() => {
    // Initial check, then every 30 s while visible and whenever the window gets focus.
    const first = window.setTimeout(() => void refresh(), 0);
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, STATUS_POLL_MS);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  const print = useCallback(
    async (input: PrintJobInput, opts: PrintOptions = {}): Promise<PrintRun> => {
      let job;
      try {
        const res = await createPrintJobAction(input);
        if (!res.ok) return { outcome: { status: "FAILED", error: res.error }, ticket: null, copies: opts.copies };
        job = res.data;
      } catch {
        return { outcome: { status: "FAILED", error: SERVER_UNREACHABLE }, ticket: null, copies: opts.copies };
      }
      if ("nothing" in job) return { outcome: { status: "SUCCESS" }, ticket: null, nothing: true };
      const s = statusRef.current;
      const outcome = await printTicket(job, {
        report,
        logoUrl: s?.logoUrl ?? null,
        currencyLabel: s?.printCurrencyLabel,
        copies: opts.copies,
        onStatus: opts.onStatus,
      });
      // Keep the chip honest without waiting for the next poll.
      if (job.printer.connectionType !== "BROWSER") {
        if (outcome.status === "SUCCESS") setHealth("ok");
        else void refresh();
      }
      return { outcome, ticket: job, copies: opts.copies };
    },
    [refresh],
  );

  const paper: Paper = status?.defaultPrinter
    ? { paperWidthMm: status.defaultPrinter.paperWidthMm, charsPerLine: status.defaultPrinter.charsPerLine }
    : DEFAULT_PAPER;

  const viaBrowser = useCallback(
    async (run: PrintRun, lines?: () => Line[]): Promise<PrintOutcome> => {
      const s = statusRef.current;
      if (run.ticket) {
        const t = run.ticket;
        const bridgeError = run.outcome.error;
        return runPrint(
          { ...t, printer: { ...t.printer, connectionType: "BROWSER" } },
          {
            bridge: { print: () => Promise.reject(new Error("unused")) },
            browserPrint,
            // The job did reach paper, through the browser: record it as a fallback.
            report: (jobId, st, err) => report(jobId, st === "SUCCESS" ? "FALLBACK_BROWSER" : st, st === "SUCCESS" ? bridgeError : err),
            logoUrl: s?.logoUrl ?? null,
            currencyLabel: s?.printCurrencyLabel,
            copies: run.copies,
          },
        ).then((o) => (o.status === "SUCCESS" ? { status: "FALLBACK_BROWSER", error: bridgeError } : o));
      }
      if (!lines) return { status: "FAILED", error: run.outcome.error };
      try {
        const p = s?.defaultPrinter ?? DEFAULT_PAPER;
        await browserPrint(toHtml(lines(), { paperWidthMm: p.paperWidthMm, charsPerLine: p.charsPerLine }));
        return { status: "FALLBACK_BROWSER", error: run.outcome.error };
      } catch (e) {
        return { status: "FAILED", error: messageOf(e, "Browser printing failed") };
      }
    },
    [],
  );

  return { status, chip: chipState(status, health), paper, refresh: () => void refresh(), print, viaBrowser };
}

/* ------------------------------------------------- one print with a dialog */

export type PrintTaskState =
  | { phase: "idle" }
  | { phase: "printing" }
  | { phase: "done"; outcome: PrintOutcome };

export type PrintTask = {
  state: PrintTaskState;
  /** Something reached paper (or the browser) at least once. */
  printedOnce: boolean;
  /** The last job of this task and how it ended (after "Print via browser", that outcome). */
  lastJob: { input: PrintJobInput; status: PrintStatus } | null;
  /** Progress while printing, e.g. "Printer busy — retrying…" (cleared when done). */
  note: string | null;
  /** The "Print failed" dialog should be open. */
  failedOpen: boolean;
  error: string | undefined;
  start: (input: PrintJobInput, opts?: PrintOptions & { fallbackLines?: () => Line[] }) => Promise<PrintRun | null>;
  retry: () => void;
  printViaBrowser: () => void;
  dismiss: () => void;
};

/**
 * One printable thing (a receipt, a bill): runs jobs one at a time and drives
 * the failed dialog. Retry creates a new job (`retryInputFor`).
 */
export function usePrintTask(printing: Printing): PrintTask {
  const [state, setState] = useState<PrintTaskState>({ phase: "idle" });
  const [printedOnce, setPrintedOnce] = useState(false);
  const [lastJob, setLastJob] = useState<PrintTask["lastJob"]>(null);
  const [dismissed, setDismissed] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const busy = useRef(false);
  const last = useRef<{ input: PrintJobInput; run: PrintRun; copies?: number; fallbackLines?: () => Line[] } | null>(null);

  const finish = (input: PrintJobInput, outcome: PrintOutcome) => {
    if (outcome.status !== "FAILED") setPrintedOnce(true);
    setLastJob({ input, status: outcome.status });
    setNote(null);
    setDismissed(false);
    setState({ phase: "done", outcome });
  };

  const start: PrintTask["start"] = async (input, opts = {}) => {
    if (busy.current) return null;
    busy.current = true;
    setState({ phase: "printing" });
    try {
      setNote(null);
      const run = await printing.print(input, { copies: opts.copies, onStatus: setNote });
      last.current = { input, run, copies: opts.copies, fallbackLines: opts.fallbackLines };
      finish(input, run.outcome);
      return run;
    } finally {
      busy.current = false;
    }
  };

  const retry = () => {
    const l = last.current;
    if (!l) return;
    const next = retryInputFor(l.input, l.run.outcome);
    // A receipt that comes back as a REPRINT prints once; a RECEIPT keeps the printer's copies.
    const copies = next.kind === "REPRINT" && l.input.kind !== "REPRINT" ? 1 : next.kind === "RECEIPT" ? undefined : l.copies;
    void start(next, { copies, fallbackLines: l.fallbackLines });
  };

  const printViaBrowser = () => {
    const l = last.current;
    if (!l || busy.current) return;
    busy.current = true;
    setState({ phase: "printing" });
    void printing
      .viaBrowser(l.run, l.fallbackLines)
      .then((outcome) => {
        // The job's final outcome (FALLBACK_BROWSER = it reached paper through the browser).
        l.run = { ...l.run, outcome };
        finish(l.input, outcome);
      })
      .finally(() => {
        busy.current = false;
      });
  };

  const failed = state.phase === "done" && state.outcome.status === "FAILED";
  return {
    state,
    printedOnce,
    lastJob,
    note,
    failedOpen: failed && !dismissed,
    error: state.phase === "done" ? state.outcome.error : undefined,
    start,
    retry,
    printViaBrowser,
    dismiss: () => setDismissed(true),
  };
}
