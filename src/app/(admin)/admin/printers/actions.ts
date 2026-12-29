"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import { createPrintJob, reportPrintJob, type CreatePrintJobResult, type PrintJobView } from "@/server/printing/jobs";
import {
  createPrinter,
  deletePrinter,
  setDefaultPrinter,
  updatePrinter,
  updatePrintSettings,
  type PrinterConfig,
  type PrintSettings,
} from "@/server/printing/printers";
import {
  printJobReportInput,
  printSettingsInput,
  type PrinterInput,
  type PrintJobReportInput,
  type PrintSettingsInput,
} from "@/server/printing/schemas";

/**
 * Printer admin actions (`printers.manage`). Inputs are validated by the
 * services' own schemas (the `run` callbacks re-parse), so the action schemas
 * only pick out the id / envelope.
 */

const PERMISSION = "printers.manage" as const;
const PATH = "/admin/printers";
const idSchema = z.number().int().positive();
/** Passed through untouched; the service parses it with `printerInput`. */
const anyObject = z.record(z.string(), z.unknown());

export async function savePrintSettingsAction(input: PrintSettingsInput): Promise<ActionResult<PrintSettings>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: printSettingsInput,
    input,
    // Parsed output is a valid input again (idempotent transforms).
    run: (data, user) => updatePrintSettings(prisma, user, data),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function createPrinterAction(input: PrinterInput): Promise<ActionResult<PrinterConfig>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: anyObject,
    input,
    run: (data, user) => createPrinter(prisma, user, data as PrinterInput),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function updatePrinterAction(input: { id: number; printer: PrinterInput }): Promise<ActionResult<PrinterConfig>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: z.object({ id: idSchema, printer: anyObject }),
    input,
    run: ({ id, printer }, user) => updatePrinter(prisma, user, id, printer as PrinterInput),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function setDefaultPrinterAction(input: { id: number }): Promise<ActionResult<PrinterConfig>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: z.object({ id: idSchema }),
    input,
    run: ({ id }, user) => setDefaultPrinter(prisma, user, id),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function deletePrinterAction(input: { id: number }): Promise<ActionResult<{ deleted: boolean }>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: z.object({ id: idSchema }),
    input,
    run: ({ id }, user) => deletePrinter(prisma, user, id),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

/** Creates a TEST print job for `printerId`; the browser prints it and reports back. */
export async function createTestPrintAction(input: { printerId: number }): Promise<ActionResult<CreatePrintJobResult>> {
  return runAction({
    permission: PERMISSION,
    schema: z.object({ printerId: idSchema }),
    input,
    run: ({ printerId }, user) => createPrintJob(prisma, user, { kind: "TEST", printerId }),
  });
}

export async function reportTestPrintAction(input: { jobId: number } & PrintJobReportInput): Promise<ActionResult<PrintJobView>> {
  return runAction({
    permission: PERMISSION,
    schema: printJobReportInput.extend({ jobId: idSchema }),
    input,
    run: ({ jobId, ...report }, user) => reportPrintJob(prisma, user, jobId, report),
  });
}
