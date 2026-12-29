"use client";

import { useMemo } from "react";
import type { OrderView } from "@/server/pos/orders";
import { ReceiptDialog, type Paper } from "./PrintableReceipt";
import { buildReceiptLines, type ReceiptShop } from "./receipt-lines";

/** Receipt of a paid order; "Reprint" creates a REPRINT print job. */
export default function ReceiptPreview({
  order,
  shop,
  paper,
  printing,
  printLabel = "Reprint",
  onPrint,
  onClose,
}: {
  order: OrderView | null;
  shop: ReceiptShop;
  paper?: Paper;
  printing?: boolean;
  printLabel?: string;
  onPrint?: (order: OrderView) => void;
  onClose: () => void;
}) {
  const rows = useMemo(() => (order ? buildReceiptLines(order, shop) : null), [order, shop]);
  return (
    <ReceiptDialog
      open={order !== null}
      title={order ? `Receipt · ${order.invoiceNo}` : "Receipt"}
      rows={rows}
      paper={paper}
      printing={printing}
      printLabel={printLabel}
      onPrint={order && onPrint ? () => onPrint(order) : undefined}
      onClose={onClose}
    />
  );
}
