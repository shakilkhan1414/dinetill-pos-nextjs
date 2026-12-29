"use client";

import { useMemo } from "react";
import type { OrderView } from "@/server/pos/orders";
import { ReceiptDialog, type Paper } from "./PrintableReceipt";
import { buildReceiptLines, type ReceiptShop } from "./receipt-lines";

/** Unpaid bill for the customer to check ("BILL — UNPAID"), view only. */
export default function BillPreview({
  order,
  shop,
  paper,
  onClose,
}: {
  order: OrderView | null;
  shop: ReceiptShop;
  paper?: Paper;
  onClose: () => void;
}) {
  const rows = useMemo(() => (order ? buildReceiptLines({ ...order, paymentStatus: "UNPAID" }, shop) : null), [order, shop]);
  return (
    <ReceiptDialog
      open={order !== null}
      title={order ? `Bill · ${order.invoiceNo}` : "Bill"}
      rows={rows}
      paper={paper}
      onClose={onClose}
    />
  );
}
