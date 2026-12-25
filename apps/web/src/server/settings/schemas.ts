import path from "node:path";
import { z } from "zod";

/**
 * Zod input for the shop settings panel (`settings.manage`). Every field is
 * optional: the panel saves one tab at a time and omitted keys keep their
 * stored value. Unknown keys — including the print-bridge URL/token, which
 * live on the Printers page — are refused.
 */

export const SETTINGS_MISSING = "Shop settings are missing for this branch";
export const BACKUP_FOLDER_INVALID = "Backup folder must be a full Windows path like D:\\Momobucks\\Backups";
export const BACKUP_FOLDER_UNC =
  "Network paths (\\\\server\\share) are not supported: use a folder on a local drive, e.g. D:\\Momobucks\\Backups or a USB drive, and copy the archives off-site separately";

/** `\\server\share` style (UNC) path, including `\\?\` / `\\.\` device paths. */
export const isUncPath = (raw: string) => /^[\\/]{2}/.test(raw.trim());

export const ROUNDING_STEPS = [0, 1, 5] as const;
export const RECEIPT_TEXT_MAX = 500;
export const RECEIPT_TEXT_MAX_LINES = 12;

const int = (label: string, min: number, max: number) =>
  z
    .number({ error: `${label} must be a number` })
    .int(`${label} must be a whole number`)
    .min(min, `${label} must be at least ${min}`)
    .max(max, `${label} must be ${max} or less`);

/** Single-line text: trimmed, inner whitespace collapsed. */
const line = (label: string, min: number, max: number) =>
  z
    .string({ error: `${label} is required` })
    .transform((s) => s.trim().replace(/\s+/g, " "))
    .pipe(
      z
        .string()
        .min(min, min === 1 ? `${label} is required` : `${label} must be at least ${min} characters`)
        .max(max, `${label} must be at most ${max} characters`),
    );

/** Optional single-line text; blank → null. */
const optionalLine = (label: string, max: number) =>
  z
    .union([z.string(), z.null()])
    .transform((s) => (s === null ? "" : s.trim().replace(/\s+/g, " ")))
    .pipe(z.string().max(max, `${label} must be at most ${max} characters`))
    .transform((s) => (s === "" ? null : s));

/**
 * Multi-line receipt text: CRLF → LF, control characters dropped, trailing
 * spaces per line and blank leading/trailing lines removed; at most
 * RECEIPT_TEXT_MAX characters and RECEIPT_TEXT_MAX_LINES lines. Blank → null.
 */
const receiptText = (label: string) =>
  z
    .union([z.string(), z.null()])
    .transform((s) =>
      (s ?? "")
        .replace(/\r\n?/g, "\n")
        .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, "")
        .split("\n")
        .map((l) => l.trimEnd())
        .join("\n")
        .replace(/^\n+|\n+$/g, ""),
    )
    .pipe(
      z
        .string()
        .max(RECEIPT_TEXT_MAX, `${label} must be at most ${RECEIPT_TEXT_MAX} characters`)
        .refine((s) => s.split("\n").length <= RECEIPT_TEXT_MAX_LINES, `${label} can have at most ${RECEIPT_TEXT_MAX_LINES} lines`),
    )
    .transform((s) => (s === "" ? null : s));

/** Percent 0..100 with at most 2 decimals; returned as a fixed 2dp string. */
const percent = (label: string) =>
  z
    .union([z.string(), z.number()], { error: `${label} must be a number` })
    .transform((v) => (typeof v === "number" ? String(v) : v.trim()))
    .pipe(z.string().regex(/^\d{1,3}(\.\d{1,2})?$/, `${label} must be a number with at most 2 decimals`))
    .refine((s) => Number(s) <= 100, `${label} must be 100 or less`)
    .transform((s) => Number(s).toFixed(2));

/** A non-negative taka amount, up to 2 decimals (e.g. the takeaway packaging charge). */
const takaAmount = (label: string) =>
  z
    .union([z.string(), z.number()], { error: `${label} must be a number` })
    .transform((v) => (typeof v === "number" ? String(v) : v.trim()))
    .pipe(z.string().regex(/^\d{1,7}(\.\d{1,2})?$/, `${label} must be an amount with at most 2 decimals`))
    .transform((s) => Number(s).toFixed(2));

/**
 * A full local drive-letter path (`D:\Backups`, `D:\Momobucks Backups\pos`):
 * no `..`/`.` segments, no wildcard or reserved characters, already
 * normalised. UNC shares (`\\nas\backups`) are refused (see BACKUP_FOLDER_UNC).
 * Returned without a trailing separator.
 */
export function normaliseBackupFolder(raw: string): string | null {
  const s = raw.trim().replace(/\//g, "\\").replace(/\\+$/, "");
  if (s.length < 4 || s.length > 300) return null;
  if (/[\u0000-\u001F<>"|?*]/.test(s)) return null;
  if (!/^[A-Za-z]:(\\[^\\/:]+)+$/.test(s)) return null;
  const parts = s.split("\\");
  if (parts.some((p) => p === "." || p === ".." || p.trim() !== p || p.endsWith("."))) return null;
  if (path.win32.normalize(s) !== s) return null;
  return s;
}

const backupFolder = z
  .union([z.string(), z.null()])
  .transform((v, ctx) => {
    const t = (v ?? "").trim();
    if (t === "") return null;
    const ok = normaliseBackupFolder(t);
    if (!ok) {
      ctx.addIssue({ code: "custom", message: isUncPath(t) ? BACKUP_FOLDER_UNC : BACKUP_FOLDER_INVALID });
      return z.NEVER;
    }
    return ok;
  });

export const settingsInput = z.strictObject({
  // General
  shopName: line("Shop name", 2, 80),
  tagline: optionalLine("Tagline", 120),
  address: optionalLine("Address", 500),
  phone: optionalLine("Phone", 30),
  weekStartDay: int("Week start day", 0, 6),
  // Tax & discounts
  taxEnabled: z.boolean(),
  taxRate: percent("Tax rate"),
  taxInclusive: z.boolean(),
  totalRounding: z
    .number({ error: "Choose a rounding step" })
    .refine((n) => (ROUNDING_STEPS as readonly number[]).includes(n), "Rounding must be none, 1 or 5 taka") as z.ZodType<0 | 1 | 5, number>,
  takeawayChargePerItem: takaAmount("Service charge"),
  requireRegisterSession: z.boolean(),
  // Invoice & receipt
  invoicePrefix: z
    .string({ error: "Invoice prefix is required" })
    .transform((s) => s.trim().toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9]{1,10}$/, "Invoice prefix must be 1–10 letters or digits (A–Z, 0–9)")),
  invoicePadding: int("Invoice number digits", 1, 8),
  receiptHeader: receiptText("Receipt header"),
  receiptFooter: receiptText("Receipt footer"),
  businessInfo: receiptText("Business info"),
  printCurrencyLabel: z
    .string({ error: "Currency label is required" })
    .transform((s) => s.trim())
    .pipe(
      z
        .string()
        .min(1, "Currency label is required")
        .max(8, "Currency label must be at most 8 characters")
        .regex(/^[\x20-\x7E]+$/, "Currency label must use plain letters (like Tk)"),
    ),
  kitchenTicketEnabled: z.boolean(),
  // Security
  passwordMinLength: int("Minimum password length", 6, 64),
  sessionTimeoutMinutes: int("Session length", 15, 10080),
  // Backup
  backupFolder,
  backupKeepDays: int("Keep backups for", 1, 365),
  backupTime: z
    .string({ error: "Backup time is required" })
    .transform((s) => s.trim())
    .pipe(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Backup time must be HH:MM (24-hour), like 02:00")),
}).partial();

export type SettingsInput = z.input<typeof settingsInput>;
export type SettingsData = z.output<typeof settingsInput>;
export type SettingsKey = keyof SettingsData;
