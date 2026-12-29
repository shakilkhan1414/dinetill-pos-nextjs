import { z } from "zod";
import { resolveFields } from "@/lib/receipt";

/** Zod inputs for printer admin, print settings and print jobs (shared by forms and server actions). */

export const NO_PRINTER = "No printer set up — add one in Settings → Printers";
export const PRINTER_NOT_FOUND = "Printer not found";
export const PRINTER_NAME_TAKEN = "A printer with this name already exists";
export const PRINT_JOB_NOT_FOUND = "Print job not found";
export const KITCHEN_TICKETS_OFF = "Kitchen tickets are turned off in Settings";
export const RECEIPT_NEEDS_PAID = "This order is not paid yet — print the bill instead";
export const BILL_NEEDS_UNPAID = "This order is already paid — print the receipt instead";
export const ORDER_CANCELLED = "This order was cancelled";
export const RECEIPT_REFUNDED = "This sale was refunded — use Reprint";
export const REFUND_NOT_FOUND = "Refund not found";

const int = (label: string, min: number, max: number) =>
  z
    .number({ error: `${label} must be a number` })
    .int(`${label} must be a whole number`)
    .min(min, `${label} must be at least ${min}`)
    .max(max, `${label} must be ${max} or less`);

/** Default columns for a paper width: 32 on 58mm, 48 on 80mm (and wider/other). */
export const defaultCharsPerLine = (paperWidthMm: number) => (paperWidthMm <= 58 ? 32 : 48);

export const printerInput = z
  .object({
    name: z
      .string()
      .transform((s) => s.trim().replace(/\s+/g, " "))
      .pipe(z.string().min(2, "Name must be at least 2 characters").max(60, "Name must be at most 60 characters")),
    paperWidthMm: int("Paper width", 40, 112),
    charsPerLine: int("Characters per line", 24, 64).optional(),
    /** Omitted on update = keep the stored value (create: false). */
    isDefault: z.boolean().optional(),
    printsKitchenTickets: z.boolean().default(false),
    autoPrint: z.boolean().default(true),
    copies: int("Copies", 1, 3).default(1),
    /** Omitted on update = keep the stored toggles (create: defaults). */
    receiptFields: z.record(z.string(), z.unknown()).optional(),
    isActive: z.boolean().default(true),
  })
  .transform((p) => ({
    name: p.name,
    paperWidthMm: p.paperWidthMm,
    charsPerLine: p.charsPerLine ?? defaultCharsPerLine(p.paperWidthMm),
    isDefault: p.isDefault,
    printsKitchenTickets: p.printsKitchenTickets,
    autoPrint: p.autoPrint,
    copies: p.copies,
    // Full toggle set: missing keys use defaults, unknown keys are dropped.
    receiptFields: p.receiptFields === undefined ? undefined : resolveFields(p.receiptFields),
    isActive: p.isActive,
  }));

export type PrinterInput = z.input<typeof printerInput>;
export type PrinterData = z.output<typeof printerInput>;

export const printSettingsInput = z.object({ kitchenTicketEnabled: z.boolean() });

export type PrintSettingsInput = z.input<typeof printSettingsInput>;

export const PRINT_JOB_KINDS = ["RECEIPT", "BILL", "REPRINT", "KITCHEN", "TEST", "REFUND"] as const;

export const printJobInput = z
  .object({
    kind: z.enum(PRINT_JOB_KINDS),
    orderId: z.number().int().positive().optional(),
    printerId: z.number().int().positive().optional(),
    /** REFUND only: the refund whose slip is printed (its order is recorded on the job). */
    refundId: z.number().int().positive().optional(),
    /** KITCHEN only: re-print every item already sent (header "REPRINT"); marks nothing. */
    reprint: z.boolean().optional(),
  })
  .superRefine((j, ctx) => {
    if (j.kind === "TEST" && j.printerId === undefined) {
      ctx.addIssue({ code: "custom", path: ["printerId"], message: "Choose a printer to test" });
    }
    if (j.kind === "REFUND" && j.refundId === undefined) {
      ctx.addIssue({ code: "custom", path: ["refundId"], message: "Refund is required" });
    }
    if (j.kind !== "TEST" && j.kind !== "REFUND" && j.orderId === undefined) {
      ctx.addIssue({ code: "custom", path: ["orderId"], message: "Order is required" });
    }
  });

export type PrintJobInput = z.input<typeof printJobInput>;

export const printJobReportInput = z.object({
  status: z.enum(["SUCCESS", "FAILED"]),
  error: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(1000, "Error must be at most 1000 characters"))
    .transform((s) => (s === "" ? undefined : s))
    .optional(),
});

export type PrintJobReportInput = z.input<typeof printJobReportInput>;

