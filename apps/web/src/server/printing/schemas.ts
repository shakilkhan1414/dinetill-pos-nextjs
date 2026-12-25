import { z } from "zod";
import { resolveFields } from "@momobucks/receipt";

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

export const BAUD_RATES = [9600, 19200, 38400, 57600, 115200] as const;
export const CONNECTION_TYPES = ["USB", "BLUETOOTH", "NETWORK", "BROWSER"] as const;

const trimmed = (s: unknown) => (typeof s === "string" ? s.trim() : s);
/** Trimmed optional text; blank / null → undefined. */
const optionalText = (max: number, label: string) =>
  z.preprocess(
    (s) => {
      const t = trimmed(s);
      return t === "" || t === null ? undefined : t;
    },
    z.string().max(max, `${label} must be at most ${max} characters`).optional(),
  );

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
    connectionType: z.enum(CONNECTION_TYPES, { error: "Choose how the printer is connected" }),
    systemPrinterName: optionalText(191, "Windows printer name"),
    comPort: z.preprocess(
      (s) => {
        const t = trimmed(s);
        return t === "" || t === null ? undefined : typeof t === "string" ? t.toUpperCase() : t;
      },
      z.string().regex(/^COM\d{1,3}$/, "COM port must look like COM3").optional(),
    ),
    baudRate: z
      .number()
      .refine((n) => (BAUD_RATES as readonly number[]).includes(n), "Choose a supported baud rate")
      .optional(),
    ipAddress: z.preprocess((s) => {
      const t = trimmed(s);
      return t === "" || t === null ? undefined : t;
    }, z.ipv4("Enter a valid IP address, like 192.168.1.50").optional()),
    port: int("Port", 1, 65535).optional(),
    paperWidthMm: int("Paper width", 40, 112),
    charsPerLine: int("Characters per line", 24, 64).optional(),
    /** ESC t code page number (0..255); blank / null = printer default. */
    codePage: z
      .union([z.number(), z.string(), z.null()], { error: "Code page must be a number from 0 to 255" })
      .optional()
      .transform((v) => {
        const t = typeof v === "string" ? v.trim() : v;
        if (t === "" || t === null || t === undefined) return null;
        return typeof t === "string" && /^\d+$/.test(t) ? Number(t) : t;
      })
      .pipe(z.union([int("Code page", 0, 255), z.null()], { error: "Code page must be a number from 0 to 255" })),
    /** Omitted on update = keep the stored value (create: false). */
    isDefault: z.boolean().optional(),
    printsKitchenTickets: z.boolean().default(false),
    autoPrint: z.boolean().default(true),
    copies: int("Copies", 1, 3).default(1),
    autoCut: z.boolean().default(true),
    openDrawer: z.boolean().default(false),
    fallbackToBrowser: z.boolean().default(true),
    /** Omitted on update = keep the stored toggles (create: defaults). */
    receiptFields: z.record(z.string(), z.unknown()).optional(),
    isActive: z.boolean().default(true),
  })
  .superRefine((p, ctx) => {
    if (p.connectionType === "USB" && !p.systemPrinterName) {
      ctx.addIssue({ code: "custom", path: ["systemPrinterName"], message: "Choose the Windows printer" });
    }
    if (p.connectionType === "BLUETOOTH" && !p.comPort) {
      ctx.addIssue({ code: "custom", path: ["comPort"], message: "Choose the Bluetooth COM port" });
    }
    if (p.connectionType === "NETWORK" && !p.ipAddress) {
      ctx.addIssue({ code: "custom", path: ["ipAddress"], message: "Enter the printer's IP address" });
    }
  })
  .transform((p) => ({
    name: p.name,
    connectionType: p.connectionType,
    // Only the fields of the chosen connection are kept.
    systemPrinterName: p.connectionType === "USB" ? p.systemPrinterName! : null,
    comPort: p.connectionType === "BLUETOOTH" ? p.comPort! : null,
    baudRate: p.connectionType === "BLUETOOTH" ? (p.baudRate ?? 9600) : null,
    ipAddress: p.connectionType === "NETWORK" ? p.ipAddress! : null,
    port: p.connectionType === "NETWORK" ? (p.port ?? 9100) : null,
    paperWidthMm: p.paperWidthMm,
    charsPerLine: p.charsPerLine ?? defaultCharsPerLine(p.paperWidthMm),
    codePage: p.codePage,
    isDefault: p.isDefault,
    printsKitchenTickets: p.printsKitchenTickets,
    autoPrint: p.autoPrint,
    copies: p.copies,
    autoCut: p.autoCut,
    openDrawer: p.openDrawer,
    fallbackToBrowser: p.fallbackToBrowser,
    // Full toggle set: missing keys use defaults, unknown keys are dropped.
    receiptFields: p.receiptFields === undefined ? undefined : resolveFields(p.receiptFields),
    isActive: p.isActive,
  }));

export type PrinterInput = z.input<typeof printerInput>;
export type PrinterData = z.output<typeof printerInput>;

/** `http://127.0.0.1:<port>` or `http://localhost:<port>` (the bridge only listens locally). */
const BRIDGE_URL_RE = /^http:\/\/(127\.0\.0\.1|localhost):(\d{1,5})\/?$/;

export const printSettingsInput = z.object({
  printBridgeUrl: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => {
      const m = BRIDGE_URL_RE.exec(s);
      return !!m && Number(m[2]) >= 1 && Number(m[2]) <= 65535;
    }, "Bridge address must look like http://127.0.0.1:17777")
    .transform((s) => s.replace(/\/$/, "")),
  /** `undefined` keeps the stored token; blank clears it. */
  printBridgeToken: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(200, "Bridge token must be at most 200 characters"))
    .transform((s) => (s === "" ? null : s))
    .nullable()
    .optional(),
  kitchenTicketEnabled: z.boolean(),
  printCurrencyLabel: z
    .string()
    .transform((s) => s.trim())
    .pipe(
      z
        .string()
        .min(1, "Currency label is required")
        .max(8, "Currency label must be at most 8 characters")
        .regex(/^[\x20-\x7E]+$/, "Currency label must use plain letters (like Tk)"),
    ),
});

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
  status: z.enum(["SUCCESS", "FAILED", "FALLBACK_BROWSER"]),
  error: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(1000, "Error must be at most 1000 characters"))
    .transform((s) => (s === "" ? undefined : s))
    .optional(),
});

export type PrintJobReportInput = z.input<typeof printJobReportInput>;

