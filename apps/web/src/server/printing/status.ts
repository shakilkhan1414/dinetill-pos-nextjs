import type { AuthUser } from "@/lib/auth/login";
import { assertPermission } from "@/lib/rbac/check";
import type { Db } from "@/server/pos/db";
import { RECEIPT_LOGO_URL } from "@/lib/print/logo";
import { loadSettings } from "@/server/pos/orders";

/** What the POS needs to show its printer chip and decide on auto-print. Never contains the bridge token. */
export type PrinterStatus = {
  bridgeUrl: string;
  defaultPrinter: {
    id: number;
    name: string;
    connectionType: "USB" | "BLUETOOTH" | "NETWORK" | "BROWSER";
    paperWidthMm: number;
    charsPerLine: number;
    autoPrint: boolean;
    copies: number;
  } | null;
  /** Kitchen tickets are on and there is a printer for them: an active kitchen printer, else the active default (as `createPrintJob` picks). */
  kitchenTickets: boolean;
  /** Logo URL (the fixed Momobucks logo) for printed receipts with the logo field on. */
  logoUrl: string | null;
  printCurrencyLabel: string;
};

export async function getPrinterStatus(db: Db, user: AuthUser): Promise<PrinterStatus> {
  assertPermission(user, "pos.sell");
  const s = await loadSettings(db, user.branchId);
  const d = await db.printer.findFirst({
    where: { branchId: user.branchId, isActive: true, isDefault: true },
    select: { id: true, name: true, connectionType: true, paperWidthMm: true, charsPerLine: true, autoPrint: true, copies: true },
  });
  const kitchen =
    s.kitchenTicketEnabled &&
    (d !== null ||
      (await db.printer.count({ where: { branchId: user.branchId, isActive: true, printsKitchenTickets: true } })) > 0);
  return {
    bridgeUrl: s.printBridgeUrl,
    defaultPrinter: d,
    kitchenTickets: kitchen,
    logoUrl: RECEIPT_LOGO_URL,
    printCurrencyLabel: s.printCurrencyLabel,
  };
}
