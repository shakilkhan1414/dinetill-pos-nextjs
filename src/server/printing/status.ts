import type { AuthUser } from "@/lib/auth/login";
import { assertAnyPermission } from "@/lib/rbac/check";
import type { Db } from "@/server/pos/db";
import { loadSettings } from "@/server/pos/orders";

/** What the POS needs to pick the paper and decide on auto-print / kitchen tickets. */
export type PrinterStatus = {
  defaultPrinter: {
    id: number;
    name: string;
    paperWidthMm: number;
    charsPerLine: number;
    autoPrint: boolean;
    copies: number;
  } | null;
  /** Kitchen tickets are on and there is a printer for them: an active kitchen printer, else the active default (as `createPrintJob` picks). */
  kitchenTickets: boolean;
};

export async function getPrinterStatus(db: Db, user: AuthUser): Promise<PrinterStatus> {
  assertAnyPermission(user, ["pos.sell", "orders.view_all", "orders.refund"]);
  const s = await loadSettings(db, user.branchId);
  const d = await db.printer.findFirst({
    where: { branchId: user.branchId, isActive: true, isDefault: true },
    select: { id: true, name: true, paperWidthMm: true, charsPerLine: true, autoPrint: true, copies: true },
  });
  const kitchen =
    s.kitchenTicketEnabled &&
    (d !== null ||
      (await db.printer.count({ where: { branchId: user.branchId, isActive: true, printsKitchenTickets: true } })) > 0);
  return {
    defaultPrinter: d,
    kitchenTickets: kitchen,
  };
}
