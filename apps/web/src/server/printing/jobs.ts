import type { Printer, ShopSettings } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { inTx, type Db, type Tx } from "@/server/pos/db";
import { getOrder, isRetryableTxError, loadSettings, lockOrder, readOrderView, type OrderView } from "@/server/pos/orders";
import { ORDER_NOT_FOUND } from "@/server/pos/schemas";
import { readRefundView } from "@/server/orders/refunds";
import { toKitchenPayload, toReceiptPayload, toRefundSlipPayload } from "./payload";
import { toPrinterConfig, type PrinterConfig } from "./printers";
import type { KitchenTicketData, ReceiptData, ReceiptFields, RefundSlipData, TestPageInfo } from "@momobucks/receipt";
import {
  BILL_NEEDS_UNPAID,
  RECEIPT_REFUNDED,
  NO_PRINTER,
  ORDER_CANCELLED,
  PRINT_JOB_NOT_FOUND,
  PRINTER_NOT_FOUND,
  printJobInput,
  REFUND_NOT_FOUND,
  printJobReportInput,
  RECEIPT_NEEDS_PAID,
  type PrintJobInput,
  type PrintJobReportInput,
} from "./schemas";

export type PrintPayload =
  | { type: "receipt"; data: ReceiptData; fields: ReceiptFields }
  | { type: "kitchen"; data: KitchenTicketData }
  | { type: "refund"; data: RefundSlipData; fields: ReceiptFields }
  | { type: "test"; info: TestPageInfo };

export type PrintJobTicket = {
  jobId: number;
  printer: PrinterConfig;
  /** Local print bridge; the token is only handed out with a print job. */
  bridge: { url: string; token: string | null };
  payload: PrintPayload;
};

export type CreatePrintJobResult = PrintJobTicket | { nothing: true };

export type PrintJobView = {
  id: number;
  kind: string;
  status: string;
  error: string | null;
  attempts: number;
  orderId: number | null;
  printerId: number;
};

/* ---------------------------------------------------------------- helpers */

/** `printerId` (active, own branch) or the branch's active default. */
/** `opts.allowInactive`: test pages may target a switched-off printer (same branch only). */
async function pickPrinter(
  db: Db,
  user: AuthUser,
  printerId: number | undefined,
  kitchen = false,
  opts: { allowInactive?: boolean } = {},
): Promise<Printer> {
  if (printerId !== undefined) {
    const p = await db.printer.findUnique({ where: { id: printerId } });
    if (!p || p.branchId !== user.branchId || (!p.isActive && !opts.allowInactive)) throw new DomainError(PRINTER_NOT_FOUND);
    return p;
  }
  if (kitchen) {
    const k = await db.printer.findFirst({
      where: { branchId: user.branchId, isActive: true, printsKitchenTickets: true },
      orderBy: [{ isDefault: "asc" }, { id: "asc" }], // a dedicated kitchen printer before the counter default
    });
    if (k) return k;
  }
  const d = await db.printer.findFirst({ where: { branchId: user.branchId, isActive: true, isDefault: true } });
  if (!d) throw new DomainError(NO_PRINTER);
  return d;
}

const bridgeOf = (s: ShopSettings) => ({ url: s.printBridgeUrl, token: s.printBridgeToken });

async function createJob(tx: Db, user: AuthUser, kind: PrintJobInput["kind"], printerId: number, orderId: number | null) {
  return tx.printJob.create({ data: { kind, printerId, orderId, userId: user.id, status: "PENDING", attempts: 0 } });
}

/**
 * KITCHEN (RF2): under the order row lock, takes the order's unsent lines, marks
 * them `kitchenSentAt = now` and records the job in the same transaction, so a
 * repeated / concurrent request never sends an item twice. `reprint` re-sends
 * the already-sent lines and marks nothing.
 */
async function kitchenJob(tx: Tx, user: AuthUser, orderId: number, printerId: number | undefined, reprint: boolean, now: Date) {
  // The lock must be the transaction's first read so the item snapshot below sees committed sends.
  const order = await lockOrder(tx, user, orderId, { allowClosed: true });
  if (order.status === "CANCELLED") throw new DomainError(ORDER_CANCELLED);
  const s = await loadSettings(tx, user.branchId);
  // Kitchen tickets switched off: a no-op (nothing marked), so the POS can call this unconditionally.
  if (!s.kitchenTicketEnabled) return { nothing: true as const };

  const lines = order.items.filter((i) => (reprint ? i.kitchenSentAt !== null : i.kitchenSentAt === null));
  if (lines.length === 0) return { nothing: true as const };
  const printer = await pickPrinter(tx, user, printerId, true);

  if (!reprint) {
    const ids = lines.map((i) => i.id);
    const marked = await tx.orderItem.updateMany({ where: { id: { in: ids }, kitchenSentAt: null }, data: { kitchenSentAt: now } });
    // Defensive: the lock makes this impossible; abort rather than double-send.
    if (marked.count !== ids.length) throw new Error("Kitchen items changed while sending; try again");
  }
  const job = await createJob(tx, user, "KITCHEN", printer.id, order.id);
  const view = await readOrderView(tx, order.id);
  const data = toKitchenPayload(
    view,
    lines.map((l) => ({ productName: l.productName, variantName: l.variantName, quantity: l.quantity })),
    now,
    { isReprint: reprint },
  );
  return {
    jobId: job.id,
    printer: toPrinterConfig(printer),
    bridge: bridgeOf(s),
    payload: { type: "kitchen" as const, data },
  };
}

/* --------------------------------------------------------------- services */

/**
 * Records a PENDING print job and returns everything the browser needs to print
 * it: printer config, bridge address/token and the document data.
 * - RECEIPT / REPRINT: paid order → default printer; BILL: unpaid open order → default printer.
 * - KITCHEN: unsent lines (marked sent here) → kitchen printer, else default; none → `{ nothing: true }`.
 * - TEST: `printerId` test page (`printers.manage`).
 * - REFUND: `refundId` (own branch) refund slip → default printer (needs both `orders.refund` and `pos.sell`);
 *   the job is recorded on the refund's order.
 */
export async function createPrintJob(db: Db, user: AuthUser, input: PrintJobInput, now = new Date()): Promise<CreatePrintJobResult> {
  const data = printJobInput.parse(input);

  if (data.kind === "TEST") {
    assertPermission(user, "printers.manage");
    const printer = await pickPrinter(db, user, data.printerId, false, { allowInactive: true });
    const s = await loadSettings(db, user.branchId);
    const job = await createJob(db, user, "TEST", printer.id, null);
    return {
      jobId: job.id,
      printer: toPrinterConfig(printer),
      bridge: bridgeOf(s),
      payload: { type: "test", info: { printerName: printer.name, charsPerLine: printer.charsPerLine, paperWidthMm: printer.paperWidthMm } },
    };
  }

  if (data.kind === "REFUND") {
    assertPermission(user, "orders.refund");
    assertPermission(user, "pos.sell");
    const id = data.refundId!;
    const head = await db.refund.findUnique({ where: { id }, select: { id: true, branchId: true } });
    if (!head || head.branchId !== user.branchId) throw new DomainError(REFUND_NOT_FOUND);
    const refund = await readRefundView(db, head.id);
    const s = await loadSettings(db, user.branchId);
    const printer = await pickPrinter(db, user, data.printerId);
    const job = await createJob(db, user, "REFUND", printer.id, refund.orderId);
    const printerConfig = toPrinterConfig(printer);
    return {
      jobId: job.id,
      printer: printerConfig,
      bridge: bridgeOf(s),
      payload: { type: "refund", data: toRefundSlipPayload(refund, s), fields: printerConfig.receiptFields },
    };
  }

  assertPermission(user, "pos.sell");
  const orderId = data.orderId!;

  if (data.kind === "KITCHEN") {
    for (let attempt = 1; ; attempt++) {
      try {
        return await inTx(db, (tx) => kitchenJob(tx, user, orderId, data.printerId, data.reprint ?? false, now));
      } catch (e) {
        if (attempt < 3 && "$transaction" in db && isRetryableTxError(e)) continue;
        throw e;
      }
    }
  }

  const order: OrderView | null = await getOrder(db, user, orderId);
  if (!order) throw new DomainError(ORDER_NOT_FOUND);
  if (data.kind === "BILL") {
    if (order.paymentStatus !== "UNPAID") throw new DomainError(BILL_NEEDS_UNPAID);
    if (order.status === "CANCELLED") throw new DomainError(ORDER_CANCELLED);
  } else if (order.paymentStatus === "UNPAID") {
    throw new DomainError(RECEIPT_NEEDS_PAID);
  } else if (data.kind === "RECEIPT" && order.paymentStatus !== "PAID") {
    // A (partly) refunded sale only gets reprints.
    throw new DomainError(RECEIPT_REFUNDED);
  }
  const s = await loadSettings(db, user.branchId);
  const printer = await pickPrinter(db, user, data.printerId);
  const job = await createJob(db, user, data.kind, printer.id, order.id);
  const printerConfig = toPrinterConfig(printer);
  return {
    jobId: job.id,
    printer: printerConfig,
    bridge: bridgeOf(s),
    payload: {
      type: "receipt",
      data: toReceiptPayload(order, s, { isReprint: data.kind === "REPRINT" }),
      fields: printerConfig.receiptFields,
    },
  };
}

/** Records the browser's outcome of a print job of the user's branch; each report counts one attempt. */
export async function reportPrintJob(db: Db, user: AuthUser, jobId: number, input: PrintJobReportInput): Promise<PrintJobView> {
  if (!hasPermission(user, "pos.sell") && !hasPermission(user, "printers.manage") && !hasPermission(user, "orders.refund")) {
    throw new ForbiddenError();
  }
  const data = printJobReportInput.parse(input);
  const job =
    Number.isInteger(jobId) && jobId > 0
      ? await db.printJob.findUnique({ where: { id: jobId }, include: { printer: { select: { branchId: true } } } })
      : null;
  if (!job || job.printer.branchId !== user.branchId) throw new DomainError(PRINT_JOB_NOT_FOUND);
  const updated = await db.printJob.update({
    where: { id: job.id },
    data: { status: data.status, error: data.status === "SUCCESS" ? null : (data.error ?? null), attempts: { increment: 1 } },
  });
  return {
    id: updated.id,
    kind: updated.kind,
    status: updated.status,
    error: updated.error,
    attempts: updated.attempts,
    orderId: updated.orderId,
    printerId: updated.printerId,
  };
}
