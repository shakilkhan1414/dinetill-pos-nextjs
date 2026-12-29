"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RECEIPT_LOGO_URL, toHtml, type Line } from "@/lib/receipt";
import { createPrintJobAction, getPrinterStatusAction, reportPrintJobAction } from "@/app/(pos)/pos/print-actions";
import { browserPrint, printTicket, type PrintOutcome, type PrintStatus } from "@/lib/print";
import type { PrintJobTicket } from "@/server/printing/jobs";
import type { PrintJobInput } from "@/server/printing/schemas";
import type { PrinterStatus } from "@/server/printing/status";
import { DEFAULT_PAPER, type Paper } from "./PrintableReceipt";

/**
 * POS printing: printer status (polled), print jobs (create → print in the
 * browser → report) and the small state machine behind
 * "Printing… / Printed ✓ / Print failed — Retry".
 * Printing never touches the order or payment: a failure only shows a message.
 */

/* ------------------------------------------------------------ pure parts */

type DefaultPrinter = PrinterStatus["defaultPrinter"];

/** Auto-print after payment only when the default receipt printer has it on. */
export function shouldAutoPrint(p: DefaultPrinter | undefined): boolean {
  return !!p && p.autoPrint;
}

/** Send a kitchen ticket after place / add? Unknown status → ask the server (a no-op when off). */
export function shouldSendKitchen(status: Pick<PrinterStatus, "kitchenTickets"> | null): boolean {
  return status === null || status.kitchenTickets;
}

/** The last receipt job of an order on this screen: its kind and how it ended. */
export type LastReceipt = { kind: PrintJobInput["kind"]; status: PrintStatus } | null;

/**
 * P4-R7: while no receipt has reached paper (nothing printed yet, or the last
 * RECEIPT job failed), the next print is a RECEIPT again
 * (no REPRINT banner); after that every print is a REPRINT.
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
export function kitchenToast(o: PrintOutcome): { message: string; severity: "error" } | null {
  if (o.status === "SUCCESS") return null;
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
export type PrintRun = { outcome: PrintOutcome; ticket: PrintJobTicket | null; nothing?: boolean };

export type PrintOptions = { copies?: number };

export type Printing = {
  status: PrinterStatus | null;
  /** Paper of the default printer (for previews and local browser prints). */
  paper: Paper;
  print: (input: PrintJobInput, opts?: PrintOptions) => Promise<PrintRun>;
  /** Prints lines built on this screen, without a job (the server could not create one). */
  printLines: (lines: Line[]) => Promise<PrintOutcome>;
};

const report = async (jobId: number, status: PrintStatus, error?: string) => {
  const res = await reportPrintJobAction({ jobId, status, error: error?.slice(0, 1000) });
  if (!res.ok) throw new Error(res.error);
};

const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export function usePrinting(): Printing {
  const [status, setStatus] = useState<PrinterStatus | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await getPrinterStatusAction();
      if (res.ok) setStatus(res.data);
    } catch {
      /* offline: keep the last known status */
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

  const print = useCallback(async (input: PrintJobInput, opts: PrintOptions = {}): Promise<PrintRun> => {
    let job;
    try {
      const res = await createPrintJobAction(input);
      if (!res.ok) return { outcome: { status: "FAILED", error: res.error }, ticket: null };
      job = res.data;
    } catch {
      return { outcome: { status: "FAILED", error: SERVER_UNREACHABLE }, ticket: null };
    }
    if ("nothing" in job) return { outcome: { status: "SUCCESS" }, ticket: null, nothing: true };
    return { outcome: await printTicket(job, { report, copies: opts.copies }), ticket: job };
  }, []);

  const defaultPrinter = status?.defaultPrinter;
  const paper: Paper = defaultPrinter
    ? { paperWidthMm: defaultPrinter.paperWidthMm, charsPerLine: defaultPrinter.charsPerLine }
    : DEFAULT_PAPER;

  const printLines = async (lines: Line[]): Promise<PrintOutcome> => {
    try {
      await browserPrint(toHtml(lines, { ...paper, logoUrl: RECEIPT_LOGO_URL }));
      return { status: "SUCCESS" };
    } catch (e) {
      return { status: "FAILED", error: messageOf(e, "Browser printing failed") };
    }
  };

  return { status, paper, print, printLines };
}

/* ------------------------------------------------- one print with a dialog */

export type PrintTaskState =
  | { phase: "idle" }
  | { phase: "printing" }
  | { phase: "done"; outcome: PrintOutcome };

export type PrintTask = {
  state: PrintTaskState;
  /** Something was printed at least once. */
  printedOnce: boolean;
  /** The last job of this task and how it ended (after "Print anyway", that outcome). */
  lastJob: { input: PrintJobInput; status: PrintStatus } | null;
  /** The "Print failed" dialog should be open. */
  failedOpen: boolean;
  error: string | undefined;
  start: (input: PrintJobInput, opts?: PrintOptions & { fallbackLines?: () => Line[] }) => Promise<PrintRun | null>;
  retry: () => void;
  /** Prints the copy built on this screen; only when the server could not create the job. */
  printAnyway?: () => void;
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
  const busy = useRef(false);
  const [last, setLast] = useState<{ input: PrintJobInput; run: PrintRun; copies?: number; fallbackLines?: () => Line[] } | null>(null);

  const finish = (input: PrintJobInput, outcome: PrintOutcome) => {
    if (outcome.status !== "FAILED") setPrintedOnce(true);
    setLastJob({ input, status: outcome.status });
    setDismissed(false);
    setState({ phase: "done", outcome });
  };

  const start: PrintTask["start"] = async (input, opts = {}) => {
    if (busy.current) return null;
    busy.current = true;
    setState({ phase: "printing" });
    try {
      const run = await printing.print(input, { copies: opts.copies });
      setLast({ input, run, copies: opts.copies, fallbackLines: opts.fallbackLines });
      finish(input, run.outcome);
      return run;
    } finally {
      busy.current = false;
    }
  };

  const retry = () => {
    if (!last) return;
    const next = retryInputFor(last.input, last.run.outcome);
    // A receipt that comes back as a REPRINT prints once; a RECEIPT keeps the printer's copies.
    const copies = next.kind === "REPRINT" && last.input.kind !== "REPRINT" ? 1 : next.kind === "RECEIPT" ? undefined : last.copies;
    void start(next, { copies, fallbackLines: last.fallbackLines });
  };

  const lines = last && !last.run.ticket ? last.fallbackLines : undefined;
  const printAnyway =
    last && lines
      ? () => {
          if (busy.current) return;
          busy.current = true;
          setState({ phase: "printing" });
          void printing
            .printLines(lines())
            .then((outcome) => {
              setLast({ ...last, run: { ...last.run, outcome } });
              finish(last.input, outcome);
            })
            .finally(() => {
              busy.current = false;
            });
        }
      : undefined;

  const failed = state.phase === "done" && state.outcome.status === "FAILED";
  return {
    state,
    printedOnce,
    lastJob,
    failedOpen: failed && !dismissed,
    error: state.phase === "done" ? state.outcome.error : undefined,
    start,
    retry,
    printAnyway,
    dismiss: () => setDismissed(true),
  };
}
