import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ZodError } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { ForbiddenError, loadAuthUser } from "@/lib/rbac/check";
import type { AuthUser } from "@/lib/auth/login";
import { refreshAuthToken, type AuthTokenFields } from "@/lib/auth/token";
import { clearSessionTimeoutCache, sessionTimeoutMinutes } from "@/lib/auth/session-timeout";
import { passwordMinLength } from "@/server/employees/employees";
import { validatePassword } from "@/server/employees/passwords";
import { loadSettings, placeOrder, pricingSettingsOf } from "@/server/pos/orders";
import { payOrder } from "@/server/pos/payments";
import { computeTotals } from "@/server/pos/pricing";
import type { PlaceOrderInput } from "@/server/pos/schemas";
import { openShift } from "@/server/pos/shifts";
import { getBackupStatus } from "@/server/settings/backup";
import { getSettings, setShopLogo, updateSettings } from "@/server/settings/settings";
import { resetTestDb } from "../reset";

const DAY1 = new Date("2032-02-10T06:00:00Z");
const DAY1_LATER = new Date("2032-02-10T07:00:00Z");

let admin: AuthUser;
let manager: AuthUser;
let cashier: AuthUser;
let wings5: number;
let coke: number;
let tmp: string;

async function user(username: string): Promise<AuthUser> {
  const id = (await prisma.user.findUniqueOrThrow({ where: { username } })).id;
  return (await loadAuthUser(id, prisma))!;
}

/** 2 × Crispy Chicken Wings 5 pcs (100) + 1 Coke (60) = 260. */
const order260 = (): PlaceOrderInput => ({
  idempotencyKey: randomUUID(),
  orderType: "TAKEAWAY",
  items: [
    { variantId: wings5, quantity: 2 },
    { variantId: coke, quantity: 1 },
  ],
});


beforeAll(async () => {
  await resetTestDb();
  admin = await user("admin");
  manager = await user("manager");
  cashier = await user("cashier");
  wings5 = (await prisma.productVariant.findFirstOrThrow({ where: { name: "5 pcs", product: { slug: "crispy-chicken-wings" } } })).id;
  coke = (await prisma.productVariant.findFirstOrThrow({ where: { name: "250ml", product: { slug: "coke-250ml" } } })).id;
  const registerId = (await prisma.cashRegister.findFirstOrThrow({ where: { name: "Counter 1" } })).id;
  await openShift(prisma, cashier, { registerId, openingBalance: "0" });
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dt-settings-")));
});

afterAll(async () => {
  fs.rmSync(tmp, { recursive: true, force: true });
  clearSessionTimeoutCache();
  await resetTestDb();
});

describe("shop logo", () => {
  it("is set, replaced and removed, returning the image it replaced; managers may not", async () => {
    await expect(setShopLogo(prisma, manager, "/media/shop/x.png")).rejects.toBeInstanceOf(ForbiddenError);
    expect(await setShopLogo(prisma, admin, "/media/shop/a.png")).toBeNull();
    expect((await getSettings(prisma, admin)).logo).toBe("/media/shop/a.png");
    expect(await setShopLogo(prisma, admin, null)).toBe("/media/shop/a.png");
    await expect(updateSettings(prisma, admin, { logo: "https://example.com/x.png" } as never)).rejects.toBeInstanceOf(ZodError);
    expect((await getSettings(prisma, admin)).logo).toBeNull();
  });
});

describe("permissions", () => {
  it("only settings.manage may read or write settings and the backup status", async () => {
    expect(admin.permissions).toContain("settings.manage");
    for (const u of [cashier, manager].filter((x) => !x.permissions.includes("settings.manage"))) {
      await expect(getSettings(prisma, u)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(updateSettings(prisma, u, { shopName: "Hacked" })).rejects.toBeInstanceOf(ForbiddenError);
      await expect(getBackupStatus(prisma, u)).rejects.toBeInstanceOf(ForbiddenError);
    }
    expect((await getSettings(prisma, admin)).shopName).not.toBe("Hacked");
  });
});

describe("getSettings / updateSettings", () => {
  it("returns strings for decimals", async () => {
    const s = await getSettings(prisma, admin);
    expect(s.taxRate).toMatch(/^\d+\.\d{2}$/);
  });

  it("validates (bounds) and leaves the row unchanged on a bad save", async () => {
    const before = await getSettings(prisma, admin);
    await expect(updateSettings(prisma, admin, { shopName: "Ok name", taxRate: "120" })).rejects.toBeInstanceOf(ZodError);
    await expect(updateSettings(prisma, admin, { invoicePrefix: "DT-1" })).rejects.toBeInstanceOf(ZodError);
    await expect(updateSettings(prisma, admin, { bogus: "x" } as never)).rejects.toBeInstanceOf(ZodError);
    expect((await getSettings(prisma, admin)).shopName).toBe(before.shopName);
  });


  it("an unchanged save is a no-op", async () => {
    const s = await getSettings(prisma, admin);
    await updateSettings(prisma, admin, { shopName: s.shopName, taxRate: s.taxRate });
    await updateSettings(prisma, admin, {});
  });
});

describe("Review Focus 4 — settings change only the next order / invoice / password", () => {
  it("tax + rounding change feeds the next computeTotals via loadSettings, existing (paid and open) orders keep their stored totals", async () => {
    await updateSettings(prisma, admin, { taxEnabled: false, taxRate: "0", totalRounding: 1 });
    const paid = await placeOrder(prisma, cashier, order260(), DAY1);
    await payOrder(prisma, cashier, { orderId: paid.id, paymentIdempotencyKey: randomUUID(), tenders: [{ method: "CASH", amount: "260" }] }, DAY1);
    const open = await placeOrder(prisma, cashier, order260(), DAY1);
    expect(open).toMatchObject({ total: "260.00", taxAmount: "0.00", taxRate: "0.00" });

    await updateSettings(prisma, admin, { taxEnabled: true, taxRate: "7.5", taxInclusive: false, totalRounding: 5 });

    // Next computeTotals input comes from the DB at use time.
    const s = await loadSettings(prisma, admin.branchId);
    expect(pricingSettingsOf(s)).toEqual({ taxEnabled: true, taxRate: "7.5", taxInclusive: false, totalRounding: 5, serviceChargeRate: "0.00", deliveryCharge: "0.00", takeawayChargePerItem: "0.00" });
    const preview = computeTotals([{ unitPrice: "260", quantity: 1, itemDiscount: "0" }], { type: "NONE", value: "0" }, pricingSettingsOf(s));
    expect(preview.taxAmount).toBe("19.50");

    const next = await placeOrder(prisma, cashier, order260(), DAY1_LATER);
    expect(next.taxRate).toBe("7.50");
    expect(next.taxAmount).toBe("19.50");
    expect(Number(next.total) % 5).toBe(0);
    expect(next.total).toBe(preview.total);

    // Existing orders are untouched by the settings change.
    for (const id of [paid.id, open.id]) {
      const row = await prisma.order.findUniqueOrThrow({ where: { id } });
      expect(row.total.toFixed(2)).toBe("260.00");
      expect(row.taxAmount.toFixed(2)).toBe("0.00");
      expect(row.taxRate.toFixed(2)).toBe("0.00");
    }
    await updateSettings(prisma, admin, { taxEnabled: false, taxRate: "0", totalRounding: 1 });
  });

  it("invoice prefix/padding change → the next invoice uses it; earlier numbers stay", async () => {
    await updateSettings(prisma, admin, { invoicePrefix: "DT", invoicePadding: 3 });
    const a = await placeOrder(prisma, cashier, order260(), new Date("2032-03-01T06:00:00Z"));
    expect(a.invoiceNo).toBe("DT-20320301-001");
    await updateSettings(prisma, admin, { invoicePrefix: "kt2", invoicePadding: 5 });
    const b = await placeOrder(prisma, cashier, order260(), new Date("2032-03-01T07:00:00Z"));
    expect(b.invoiceNo).toBe("KT2-20320301-00002");
    expect((await prisma.order.findUniqueOrThrow({ where: { id: a.id } })).invoiceNo).toBe("DT-20320301-001");
    await updateSettings(prisma, admin, { invoicePrefix: "DT", invoicePadding: 3 });
  });

  it("passwordMinLength change applies to the next password check", async () => {
    await updateSettings(prisma, admin, { passwordMinLength: 12 });
    expect(validatePassword("short-pass1", await passwordMinLength(prisma, admin.branchId))).toMatch(/at least 12/);
    await updateSettings(prisma, admin, { passwordMinLength: 8 });
    expect(validatePassword("short-pass1", await passwordMinLength(prisma, admin.branchId))).toBeNull();
  });
});

describe("session length (sessionTimeoutMinutes → jwt callback)", () => {
  it("ends a session older than the configured length, counted from sign-in; cached and refreshed on save", async () => {
    await updateSettings(prisma, admin, { sessionTimeoutMinutes: 60 });
    const now = Date.now();
    const fresh = { authUser: cashier, refreshedAt: now - 1_000, signedInAt: now - 59 * 60_000 };
    expect(await refreshAuthToken(fresh, now, prisma)).toBe(fresh);
    const old = { authUser: cashier, refreshedAt: now - 1_000, signedInAt: now - 61 * 60_000 };
    expect(await refreshAuthToken(old, now, prisma)).toBeNull();

    // Saving through the panel drops this process's cache at once.
    await updateSettings(prisma, admin, { sessionTimeoutMinutes: 120 });
    expect(await refreshAuthToken(old, now, prisma)).toBe(old);

    // A change made elsewhere is picked up after the 60 s TTL.
    await prisma.shopSettings.update({ where: { branchId: admin.branchId }, data: { sessionTimeoutMinutes: 30 } });
    expect(await sessionTimeoutMinutes(admin.branchId, prisma, now)).toBe(120);
    expect(await sessionTimeoutMinutes(admin.branchId, prisma, now + 61_000)).toBe(30);
    await updateSettings(prisma, admin, { sessionTimeoutMinutes: 720 });
  });

  it("stamps signedInAt on legacy tokens when they refresh", async () => {
    const now = Date.now();
    const legacy: AuthTokenFields = { authUser: cashier, refreshedAt: now - 120_000 };
    const out = await refreshAuthToken(legacy, now, prisma);
    expect(out?.signedInAt).toBe(now);
  });
});

describe("backup status", () => {
  it("not configured → missing folder → ok with the newest archive", async () => {
    await updateSettings(prisma, admin, { backupFolder: null });
    expect(await getBackupStatus(prisma, admin)).toEqual({ state: "not_configured" });

    const folder = path.join(tmp, "bk");
    await updateSettings(prisma, admin, { backupFolder: folder, backupKeepDays: 14, backupTime: "03:30" });
    expect((await getBackupStatus(prisma, admin)).state).toBe("missing");

    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, "dinetill-20261213-0330.zip"), "zip!");
    const s = await getBackupStatus(prisma, admin);
    expect(s).toMatchObject({ state: "ok", count: 1, latest: { fileName: "dinetill-20261213-0330.zip", size: 4 } });
  });

  it("a traversal path can't be saved, and a tampered stored path is never listed", async () => {
    await expect(updateSettings(prisma, admin, { backupFolder: `${tmp}\\bk\\..\\..` })).rejects.toBeInstanceOf(ZodError);
    await prisma.shopSettings.update({ where: { branchId: admin.branchId }, data: { backupFolder: `${tmp}\\bk\\..` } });
    expect((await getBackupStatus(prisma, admin)).state).toBe("invalid_folder");
    await updateSettings(prisma, admin, { backupFolder: null });
  });
});
