import type { Prisma, PrismaClient, ShopSettings } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { clearSessionTimeoutCache } from "@/lib/auth/session-timeout";
import { assertPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { SETTINGS_MISSING, settingsInput, type SettingsData, type SettingsInput, type SettingsKey } from "./schemas";

export type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Shop settings of the user's branch as edited by the settings panel.
 * Decimals are 2dp strings. The print-bridge URL/token are deliberately not
 * part of it (Printers page; the token never leaves that page's service).
 */
export type SettingsView = {
  shopName: string;
  tagline: string | null;
  address: string | null;
  phone: string | null;
  currencySymbol: string;
  weekStartDay: number;
  taxEnabled: boolean;
  taxRate: string;
  taxInclusive: boolean;
  totalRounding: 0 | 1 | 5;
  takeawayChargePerItem: string;
  requireRegisterSession: boolean;
  invoicePrefix: string;
  invoicePadding: number;
  receiptHeader: string | null;
  receiptFooter: string | null;
  businessInfo: string | null;
  printCurrencyLabel: string;
  kitchenTicketEnabled: boolean;
  passwordMinLength: number;
  sessionTimeoutMinutes: number;
  backupFolder: string | null;
  backupKeepDays: number;
  backupTime: string;
  updatedAt: Date;
};

/** The keys the panel may write — also exactly what the audit log records. */
const KEYS = [
  "shopName",
  "tagline",
  "address",
  "phone",
  "weekStartDay",
  "taxEnabled",
  "taxRate",
  "taxInclusive",
  "totalRounding",
  "takeawayChargePerItem",
  "requireRegisterSession",
  "invoicePrefix",
  "invoicePadding",
  "receiptHeader",
  "receiptFooter",
  "businessInfo",
  "printCurrencyLabel",
  "kitchenTicketEnabled",
  "passwordMinLength",
  "sessionTimeoutMinutes",
  "backupFolder",
  "backupKeepDays",
  "backupTime",
] as const satisfies readonly SettingsKey[];

function toView(s: ShopSettings): SettingsView {
  const step = s.totalRounding === 1 || s.totalRounding === 5 ? s.totalRounding : 0;
  return {
    shopName: s.shopName,
    tagline: s.tagline,
    address: s.address,
    phone: s.phone,
    currencySymbol: s.currencySymbol,
    weekStartDay: s.weekStartDay,
    taxEnabled: s.taxEnabled,
    taxRate: s.taxRate.toFixed(2),
    taxInclusive: s.taxInclusive,
    totalRounding: step,
    takeawayChargePerItem: s.takeawayChargePerItem.toFixed(2),
    requireRegisterSession: s.requireRegisterSession,
    invoicePrefix: s.invoicePrefix,
    invoicePadding: s.invoicePadding,
    receiptHeader: s.receiptHeader,
    receiptFooter: s.receiptFooter,
    businessInfo: s.businessInfo,
    printCurrencyLabel: s.printCurrencyLabel,
    kitchenTicketEnabled: s.kitchenTicketEnabled,
    passwordMinLength: s.passwordMinLength,
    sessionTimeoutMinutes: s.sessionTimeoutMinutes,
    backupFolder: s.backupFolder,
    backupKeepDays: s.backupKeepDays,
    backupTime: s.backupTime,
    updatedAt: s.updatedAt,
  };
}

async function findRow(db: Db, branchId: number): Promise<ShopSettings> {
  const s = await db.shopSettings.findUnique({ where: { branchId } });
  if (!s) throw new DomainError(SETTINGS_MISSING);
  return s;
}

function inTx<T>(db: Db, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return "$transaction" in db ? db.$transaction(fn) : fn(db);
}

export async function getSettings(db: Db, user: AuthUser): Promise<SettingsView> {
  assertPermission(user, "settings.manage");
  return toView(await findRow(db, user.branchId));
}

/**
 * Saves the given keys for the user's branch (omitted keys are kept) and audits
 * the changed keys before/after in the same transaction. Billing reads these at
 * use time, so the change applies to the next order/invoice/password only —
 * stored orders keep their totals and invoice numbers.
 */
export async function updateSettings(db: Db, user: AuthUser, input: SettingsInput): Promise<SettingsView> {
  assertPermission(user, "settings.manage");
  const data: SettingsData = settingsInput.parse(input);
  const result = await inTx(db, async (tx) => {
    // Row lock: concurrent saves serialise, so each audit's "before" is exact.
    await tx.$queryRaw`SELECT id FROM \`ShopSettings\` WHERE branchId = ${user.branchId} FOR UPDATE`;
    const before = toView(await findRow(tx, user.branchId));
    const changed = KEYS.filter((k) => data[k] !== undefined && data[k] !== before[k]);
    if (changed.length === 0) return before;
    const patch = Object.fromEntries(changed.map((k) => [k, data[k]])) as Prisma.ShopSettingsUpdateInput;
    const after = toView(await tx.shopSettings.update({ where: { branchId: user.branchId }, data: patch }));
    return after;
  });
  if (data.sessionTimeoutMinutes !== undefined) clearSessionTimeoutCache();
  return result;
}
