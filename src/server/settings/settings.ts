import type { Prisma, PrismaClient, ShopSettings } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { clearSessionTimeoutCache } from "@/lib/auth/session-timeout";
import { assertPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { SETTINGS_MISSING, settingsInput, type SettingsData, type SettingsInput, type SettingsKey } from "./schemas";

export type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Shop settings of the user's branch as edited by the settings panel.
 * Decimals are 2dp strings.
 */
export type SettingsView = {
  shopName: string;
  /** Set through `setShopLogo`, not the settings form. */
  logo: string | null;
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
  serviceChargeRate: string;
  deliveryCharge: string;
  requireRegisterSession: boolean;
  invoicePrefix: string;
  invoicePadding: number;
  receiptHeader: string | null;
  receiptFooter: string | null;
  businessInfo: string | null;
  kitchenTicketEnabled: boolean;
  passwordMinLength: number;
  sessionTimeoutMinutes: number;
  backupFolder: string | null;
  backupKeepDays: number;
  backupTime: string;
  updatedAt: Date;
};

/** The keys the panel may write. */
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
  "serviceChargeRate",
  "deliveryCharge",
  "requireRegisterSession",
  "invoicePrefix",
  "invoicePadding",
  "receiptHeader",
  "receiptFooter",
  "businessInfo",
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
    logo: s.logo,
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
    serviceChargeRate: s.serviceChargeRate.toFixed(2),
    deliveryCharge: s.deliveryCharge.toFixed(2),
    requireRegisterSession: s.requireRegisterSession,
    invoicePrefix: s.invoicePrefix,
    invoicePadding: s.invoicePadding,
    receiptHeader: s.receiptHeader,
    receiptFooter: s.receiptFooter,
    businessInfo: s.businessInfo,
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
 * Saves the given keys for the user's branch (omitted keys are kept). Billing reads these at
 * use time, so the change applies to the next order/invoice/password only —
 * stored orders keep their totals and invoice numbers.
 */
export async function updateSettings(db: Db, user: AuthUser, input: SettingsInput): Promise<SettingsView> {
  assertPermission(user, "settings.manage");
  const data: SettingsData = settingsInput.parse(input);
  const result = await inTx(db, async (tx) => {
    // Row lock: concurrent saves serialise.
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

/** Sets (a stored `/media/shop/…` image) or clears (null) the shop logo; returns the image it replaced. */
export async function setShopLogo(db: Db, user: AuthUser, logo: string | null): Promise<string | null> {
  assertPermission(user, "settings.manage");
  const before = await findRow(db, user.branchId);
  await db.shopSettings.update({ where: { branchId: user.branchId }, data: { logo } });
  return before.logo;
}
