"use server";

import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import { createPrintJob, reportPrintJob, type CreatePrintJobResult, type PrintJobView } from "@/server/printing/jobs";
import { printJobInput, printJobReportInput, type PrintJobInput, type PrintJobReportInput } from "@/server/printing/schemas";
import { getPrinterStatus, type PrinterStatus } from "@/server/printing/status";
import type { PermissionKey } from "@/lib/rbac/permissions";

/**
 * POS print actions. A job is created (PENDING) on the server, printed by the
 * browser (bridge or browser fallback) and then reported. Test pages need
 * `printers.manage`, refund slips `orders.refund` plus `pos.sell` (the service asserts both); everything else `pos.sell`.
 */

const idSchema = z.number().int().positive();

function permissionFor(input: PrintJobInput): PermissionKey {
  const kind = input && typeof input === "object" ? input.kind : undefined;
  if (kind === "TEST") return "printers.manage";
  if (kind === "REFUND") return "orders.refund";
  return "pos.sell";
}

export async function createPrintJobAction(input: PrintJobInput): Promise<ActionResult<CreatePrintJobResult>> {
  return runAction({
    permission: permissionFor(input),
    schema: printJobInput,
    input,
    run: (data, user) => createPrintJob(prisma, user, data),
  });
}

export async function reportPrintJobAction(
  input: { jobId: number } & PrintJobReportInput,
): Promise<ActionResult<PrintJobView>> {
  return runAction({
    // Any user who may create some print job may report it (the service checks the same set).
    permission: ["pos.sell", "orders.refund", "printers.manage"],
    schema: printJobReportInput.extend({ jobId: idSchema }),
    input,
    run: ({ jobId, ...report }, user) => reportPrintJob(prisma, user, jobId, report),
  });
}

/** Bridge address + default printer summary for the POS status chip (no token). */
export async function getPrinterStatusAction(): Promise<ActionResult<PrinterStatus>> {
  return runAction({
    permission: "pos.sell",
    schema: z.undefined().optional(),
    input: undefined,
    run: (_, user) => getPrinterStatus(prisma, user),
  });
}
