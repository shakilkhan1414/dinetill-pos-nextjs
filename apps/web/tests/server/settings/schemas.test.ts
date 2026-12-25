import { describe, expect, it } from "vitest";
import { BACKUP_FOLDER_INVALID, BACKUP_FOLDER_UNC, normaliseBackupFolder, settingsInput } from "@/server/settings/schemas";

const ok = (input: Record<string, unknown>) => settingsInput.parse(input);
const fails = (input: Record<string, unknown>) => {
  const r = settingsInput.safeParse(input);
  expect(r.success).toBe(false);
  return r.error!.issues[0];
};

describe("settingsInput — bounds", () => {
  it("shopName 2..80, trimmed and collapsed", () => {
    expect(ok({ shopName: "  Momo   Bucks " }).shopName).toBe("Momo Bucks");
    fails({ shopName: "M" });
    expect(ok({ shopName: "x".repeat(80) }).shopName).toHaveLength(80);
    fails({ shopName: "x".repeat(81) });
  });

  it("phone ≤ 30, blank → null", () => {
    expect(ok({ phone: "" }).phone).toBeNull();
    expect(ok({ phone: "1".repeat(30) }).phone).toHaveLength(30);
    fails({ phone: "1".repeat(31) });
  });

  it("taxRate 0..100 with ≤ 2 decimals, as 2dp string", () => {
    expect(ok({ taxRate: "0" }).taxRate).toBe("0.00");
    expect(ok({ taxRate: 7.5 }).taxRate).toBe("7.50");
    expect(ok({ taxRate: "100" }).taxRate).toBe("100.00");
    fails({ taxRate: "100.01" });
    fails({ taxRate: "-1" });
    fails({ taxRate: "5.125" });
    fails({ taxRate: "abc" });
  });

  it("invoicePrefix ^[A-Z0-9]{1,10}$ (uppercased)", () => {
    expect(ok({ invoicePrefix: " mb2 " }).invoicePrefix).toBe("MB2");
    expect(ok({ invoicePrefix: "ABCDEFGHIJ" }).invoicePrefix).toBe("ABCDEFGHIJ");
    fails({ invoicePrefix: "" });
    fails({ invoicePrefix: "ABCDEFGHIJK" });
    fails({ invoicePrefix: "MB-" });
    fails({ invoicePrefix: "M B" });
  });

  it("invoicePadding 1..8, weekStartDay 0..6", () => {
    expect(ok({ invoicePadding: 1, weekStartDay: 0 })).toMatchObject({ invoicePadding: 1, weekStartDay: 0 });
    expect(ok({ invoicePadding: 8, weekStartDay: 6 })).toMatchObject({ invoicePadding: 8, weekStartDay: 6 });
    fails({ invoicePadding: 0 });
    fails({ invoicePadding: 9 });
    fails({ invoicePadding: 2.5 });
    fails({ weekStartDay: 7 });
    fails({ weekStartDay: -1 });
  });

  it("totalRounding ∈ {0,1,5}", () => {
    for (const n of [0, 1, 5]) expect(ok({ totalRounding: n }).totalRounding).toBe(n);
    fails({ totalRounding: 2 });
    fails({ totalRounding: 10 });
  });

  it("passwordMinLength 6..64, sessionTimeoutMinutes 15..10080", () => {
    expect(ok({ passwordMinLength: 6, sessionTimeoutMinutes: 15 })).toBeTruthy();
    expect(ok({ passwordMinLength: 64, sessionTimeoutMinutes: 10080 })).toBeTruthy();
    fails({ passwordMinLength: 5 });
    fails({ passwordMinLength: 65 });
    fails({ sessionTimeoutMinutes: 14 });
    fails({ sessionTimeoutMinutes: 10081 });
  });

  it("backupKeepDays 1..365, backupTime HH:MM", () => {
    expect(ok({ backupKeepDays: 1, backupTime: "00:00" })).toMatchObject({ backupKeepDays: 1, backupTime: "00:00" });
    expect(ok({ backupKeepDays: 365, backupTime: "23:59" })).toMatchObject({ backupKeepDays: 365 });
    fails({ backupKeepDays: 0 });
    fails({ backupKeepDays: 366 });
    for (const t of ["24:00", "2:00", "02:60", "0200", "02:00:00", "ab:cd"]) fails({ backupTime: t });
  });

  it("receipt texts: ≤ 500 chars, ≤ 12 lines, CRLF/control chars normalised, blank → null", () => {
    expect(ok({ receiptFooter: "  Thanks!  \r\nCome again\t\u0007" }).receiptFooter).toBe("  Thanks!\nCome again");
    expect(ok({ receiptHeader: "\n\n   \n" }).receiptHeader).toBeNull();
    expect(ok({ businessInfo: "x".repeat(500) }).businessInfo).toHaveLength(500);
    fails({ businessInfo: "x".repeat(501) });
    fails({ receiptHeader: Array.from({ length: 13 }, (_, i) => `l${i}`).join("\n") });
  });

  it("printCurrencyLabel 1..8 printable ASCII", () => {
    expect(ok({ printCurrencyLabel: " Tk " }).printCurrencyLabel).toBe("Tk");
    fails({ printCurrencyLabel: "" });
    fails({ printCurrencyLabel: "৳" });
    fails({ printCurrencyLabel: "TAKATAKAT" });
  });

  it("refuses unknown keys such as the print-bridge token", () => {
    expect(settingsInput.safeParse({ printBridgeToken: "secret" }).success).toBe(false);
    expect(settingsInput.safeParse({ id: 5 }).success).toBe(false);
  });

  it("an empty object is a valid (no-op) partial", () => {
    expect(ok({})).toEqual({});
  });
});

describe("backup folder validation", () => {
  it("accepts absolute drive paths, normalising slashes and the trailing separator", () => {
    expect(normaliseBackupFolder("D:\\Momobucks\\Backups\\")).toBe("D:\\Momobucks\\Backups");
    expect(normaliseBackupFolder("D:/Momobucks Backups")).toBe("D:\\Momobucks Backups");
    expect(ok({ backupFolder: "  E:\\bk " }).backupFolder).toBe("E:\\bk");
    expect(ok({ backupFolder: "" }).backupFolder).toBeNull();
    expect(ok({ backupFolder: null }).backupFolder).toBeNull();
  });

  it("rejects traversal, relative paths, drive roots, wildcards and device tricks", () => {
    for (const bad of [
      "D:\\Backups\\..\\Windows",
      "D:\\Backups\\.\\x",
      "..\\Backups",
      "Backups",
      "\\Backups",
      "D:",
      "D:\\",
      "D:Backups",
      "D:\\Back*ups",
      "D:\\Back?ups",
      "D:\\a<b",
      "D:\\a|b",
      "D:\\a\u0000b",
      "D:\\a\\b:stream",
      "\\\\?\\C:\\x",
      "\\\\.\\PhysicalDrive0",
      "\\\\server",
      "D:\\trailingdot.\\x",
      "x".repeat(301),
    ]) {
      expect(normaliseBackupFolder(bad), bad).toBeNull();
    }
    fails({ backupFolder: "C:\\Backups\\..\\..\\Windows\\System32" });
  });

  it("refuses UNC network paths with a clear message (local drive letters only)", () => {
    for (const unc of ["\\\\nas\\backups\\pos", "\\\\nas\\backups", "//nas/backups", "\\\\192.168.1.5\\share\\pos"]) {
      expect(normaliseBackupFolder(unc), unc).toBeNull();
      const r = settingsInput.safeParse({ backupFolder: unc });
      expect(r.success, unc).toBe(false);
      if (!r.success) expect(r.error.issues[0].message).toBe(BACKUP_FOLDER_UNC);
    }
    const local = settingsInput.safeParse({ backupFolder: "D:\\a<b" });
    expect(!local.success && local.error.issues[0].message).toBe(BACKUP_FOLDER_INVALID);
  });
});
