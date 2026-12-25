import { Prisma, type Printer } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { assertPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { inTx, type Db, type Tx } from "@/server/pos/db";
import { loadSettings } from "@/server/pos/orders";
import { resolveFields, type ReceiptFields } from "@momobucks/receipt";
import {
  printerInput,
  printSettingsInput,
  PRINTER_NAME_TAKEN,
  PRINTER_NOT_FOUND,
  type PrinterData,
  type PrinterInput,
  type PrintSettingsInput,
} from "./schemas";

/** Printer as sent to the browser (field toggles resolved). */
export type PrinterConfig = {
  id: number;
  name: string;
  connectionType: "USB" | "BLUETOOTH" | "NETWORK" | "BROWSER";
  systemPrinterName: string | null;
  comPort: string | null;
  baudRate: number | null;
  ipAddress: string | null;
  port: number | null;
  paperWidthMm: number;
  charsPerLine: number;
  /** ESC t code page number (null = printer default). */
  codePage: number | null;
  isDefault: boolean;
  printsKitchenTickets: boolean;
  autoPrint: boolean;
  copies: number;
  autoCut: boolean;
  openDrawer: boolean;
  fallbackToBrowser: boolean;
  receiptFields: ReceiptFields;
  isActive: boolean;
};

export type PrintSettings = {
  printBridgeUrl: string;
  printBridgeToken: string | null;
  kitchenTicketEnabled: boolean;
  printCurrencyLabel: string;
};


/** Stored code page (string column) → number 0..255, else null. */
function parseCodePage(s: string | null): number | null {
  if (s === null || !/^\d{1,3}$/.test(s.trim())) return null;
  const n = Number(s.trim());
  return n <= 255 ? n : null;
}

/** Parsed input → Printer columns (minus isDefault / receiptFields, which callers resolve). */
function dbFields(d: PrinterData) {
  return {
    name: d.name,
    connectionType: d.connectionType,
    systemPrinterName: d.systemPrinterName,
    comPort: d.comPort,
    baudRate: d.baudRate,
    ipAddress: d.ipAddress,
    port: d.port,
    paperWidthMm: d.paperWidthMm,
    charsPerLine: d.charsPerLine,
    codePage: d.codePage === null ? null : String(d.codePage),
    printsKitchenTickets: d.printsKitchenTickets,
    autoPrint: d.autoPrint,
    copies: d.copies,
    autoCut: d.autoCut,
    openDrawer: d.openDrawer,
    fallbackToBrowser: d.fallbackToBrowser,
    isActive: d.isActive,
  };
}

export function toPrinterConfig(p: Printer): PrinterConfig {
  return {
    id: p.id,
    name: p.name,
    connectionType: p.connectionType,
    systemPrinterName: p.systemPrinterName,
    comPort: p.comPort,
    baudRate: p.baudRate,
    ipAddress: p.ipAddress,
    port: p.port,
    paperWidthMm: p.paperWidthMm,
    charsPerLine: p.charsPerLine,
    codePage: parseCodePage(p.codePage),
    isDefault: p.isDefault,
    printsKitchenTickets: p.printsKitchenTickets,
    autoPrint: p.autoPrint,
    copies: p.copies,
    autoCut: p.autoCut,
    openDrawer: p.openDrawer,
    fallbackToBrowser: p.fallbackToBrowser,
    receiptFields: resolveFields(p.receiptFields),
    isActive: p.isActive,
  };
}

/** A printer of the user's branch (other branches are "not found"). */
async function findOwn(tx: Db, user: AuthUser, id: number): Promise<Printer> {
  const p = Number.isInteger(id) && id > 0 ? await tx.printer.findUnique({ where: { id } }) : null;
  if (!p || p.branchId !== user.branchId) throw new DomainError(PRINTER_NOT_FOUND);
  return p;
}

async function assertNameFree(tx: Tx, user: AuthUser, name: string, exceptId?: number) {
  const clash = await tx.printer.findFirst({
    where: { branchId: user.branchId, name, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash) throw new DomainError(PRINTER_NAME_TAKEN, "name");
}

/** Clears the default flag on every other printer of the branch. */
async function clearOtherDefaults(tx: Tx, branchId: number, exceptId: number) {
  await tx.printer.updateMany({ where: { branchId, isDefault: true, NOT: { id: exceptId } }, data: { isDefault: false } });
}

function nameTaken(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

async function withNameCheck<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (nameTaken(e)) throw new DomainError(PRINTER_NAME_TAKEN, "name");
    throw e;
  }
}

/** Printers of the user's branch: default first, then by name. */
export async function listPrinters(db: Db, user: AuthUser): Promise<PrinterConfig[]> {
  assertPermission(user, "printers.manage");
  const rows = await db.printer.findMany({
    where: { branchId: user.branchId },
    orderBy: [{ isDefault: "desc" }, { isActive: "desc" }, { name: "asc" }],
  });
  return rows.map(toPrinterConfig);
}

export async function createPrinter(db: Db, user: AuthUser, input: PrinterInput): Promise<PrinterConfig> {
  assertPermission(user, "printers.manage");
  const data = printerInput.parse(input);
  return withNameCheck(() =>
    inTx(db, async (tx) => {
      await assertNameFree(tx, user, data.name);
      const isDefault = (data.isDefault ?? false) && data.isActive;
      const created = await tx.printer.create({
        data: { ...dbFields(data), receiptFields: data.receiptFields ?? resolveFields({}), isDefault, branchId: user.branchId },
      });
      if (isDefault) await clearOtherDefaults(tx, user.branchId, created.id);
      return toPrinterConfig(created);
    }),
  );
}

/** Omitted `isDefault` / `receiptFields` keep the stored values. */
export async function updatePrinter(db: Db, user: AuthUser, id: number, input: PrinterInput): Promise<PrinterConfig> {
  assertPermission(user, "printers.manage");
  const data = printerInput.parse(input);
  return withNameCheck(() =>
    inTx(db, async (tx) => {
      const before = await findOwn(tx, user, id);
      await assertNameFree(tx, user, data.name, id);
      // An inactive printer can never be the default.
      const isDefault = (data.isDefault ?? before.isDefault) && data.isActive;
      const updated = await tx.printer.update({
        where: { id },
        data: { ...dbFields(data), ...(data.receiptFields ? { receiptFields: data.receiptFields } : {}), isDefault },
      });
      if (isDefault) await clearOtherDefaults(tx, user.branchId, id);
      return toPrinterConfig(updated);
    }),
  );
}

/** Makes `id` the branch's only default printer (it must be active). */
export async function setDefaultPrinter(db: Db, user: AuthUser, id: number): Promise<PrinterConfig> {
  assertPermission(user, "printers.manage");
  return inTx(db, async (tx) => {
    const p = await findOwn(tx, user, id);
    if (!p.isActive) throw new DomainError("Turn this printer on before making it the default");
    await clearOtherDefaults(tx, user.branchId, id);
    const updated = await tx.printer.update({ where: { id }, data: { isDefault: true } });
    return toPrinterConfig(updated);
  });
}

/** Hard-deletes a printer without print history; otherwise deactivates it (and drops its default flag). */
export async function deletePrinter(db: Db, user: AuthUser, id: number): Promise<{ deleted: boolean }> {
  assertPermission(user, "printers.manage");
  try {
    const done = await inTx(db, async (tx) => {
      await findOwn(tx, user, id);
      if ((await tx.printJob.count({ where: { printerId: id } })) > 0) return false;
      await tx.printer.delete({ where: { id } });
      return true;
    });
    if (done) return { deleted: true };
  } catch (e) {
    // A print job created between the count and the delete (FK violation): deactivate instead.
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003")) throw e;
  }
  return inTx(db, async (tx) => {
    await findOwn(tx, user, id);
    await tx.printer.update({ where: { id }, data: { isActive: false, isDefault: false } });
    return { deleted: false };
  });
}

/** Bridge + kitchen + currency-label settings (includes the bridge token: `printers.manage` only). */
export async function getPrintSettings(db: Db, user: AuthUser): Promise<PrintSettings> {
  assertPermission(user, "printers.manage");
  const s = await loadSettings(db, user.branchId);
  return {
    printBridgeUrl: s.printBridgeUrl,
    printBridgeToken: s.printBridgeToken,
    kitchenTicketEnabled: s.kitchenTicketEnabled,
    printCurrencyLabel: s.printCurrencyLabel,
  };
}

export async function updatePrintSettings(db: Db, user: AuthUser, input: PrintSettingsInput): Promise<PrintSettings> {
  assertPermission(user, "printers.manage");
  const data = printSettingsInput.parse(input);
  return inTx(db, async (tx) => {
    await loadSettings(tx, user.branchId);
    const s = await tx.shopSettings.update({
      where: { branchId: user.branchId },
      data: {
        printBridgeUrl: data.printBridgeUrl,
        kitchenTicketEnabled: data.kitchenTicketEnabled,
        printCurrencyLabel: data.printCurrencyLabel,
        ...(data.printBridgeToken !== undefined ? { printBridgeToken: data.printBridgeToken } : {}),
      },
    });
    // The token itself never goes into the audit log.
    return {
      printBridgeUrl: s.printBridgeUrl,
      printBridgeToken: s.printBridgeToken,
      kitchenTicketEnabled: s.kitchenTicketEnabled,
      printCurrencyLabel: s.printCurrencyLabel,
    };
  });
}
