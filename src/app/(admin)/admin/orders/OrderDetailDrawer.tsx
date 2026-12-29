"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import Drawer from "@mui/material/Drawer";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import { Ban, Printer, RotateCcw, Undo2 } from "lucide-react";
import { paymentLabel } from "@/components/dashboard/chart-utils";
import { orderTypeLabel } from "@/components/pos/order-ui";
import PrintFailedDialog from "@/components/pos/PrintFailedDialog";
import { usePrintTask, type Printing } from "@/components/pos/use-printing";
import Badge from "@/components/ui/Badge";
import DrawerHeader from "@/components/ui/DrawerHeader";
import { displayName } from "@/lib/display";
import { formatBDT } from "@/lib/money";
import { modifierText } from "@/server/pos/modifiers";
import type { OrderDetail } from "@/server/orders/queries";
import { srOnly, ui, type Tone, tabular } from "@/theme/tokens";
import { getOrderDetailAction } from "./actions";

/* ------------------------------------------------------------ formatting */

const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Dhaka",
});
const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Dhaka" });

/** "12 Dec 2026, 7:05 pm" in Dhaka time. */
export const fmtDateTime = (d: Date | string) => dateTimeFmt.format(new Date(d));
export const fmtTime = (d: Date | string) => timeFmt.format(new Date(d));

const CHIP: Record<string, { label: string; tone: Tone }> = {
  PENDING: { label: "New", tone: "neutral" },
  PREPARING: { label: "Preparing", tone: "warn" },
  READY: { label: "Ready", tone: "good" },
  SERVED: { label: "Served", tone: "info" },
  COMPLETED: { label: "Completed", tone: "good" },
  CANCELLED: { label: "Cancelled", tone: "bad" },
  REFUNDED: { label: "Refunded", tone: "bad" },
  PARTIALLY_REFUNDED: { label: "Partly refunded", tone: "warn" },
  UNPAID: { label: "Unpaid", tone: "accent" },
  PAID: { label: "Paid", tone: "good" },
};

/** Order status / payment status label (`kind` is only read out). */
export function OrderChip({ value, kind = "status" }: { value: string; kind?: "status" | "payment" }) {
  const m = CHIP[value] ?? { label: value, tone: "neutral" as const };
  return (
    <Badge tone={m.tone}>
      <Box component="span" sx={srOnly}>
        {kind === "payment" ? "Payment: " : "Status: "}
      </Box>
      {m.label}
    </Badge>
  );
}

const PRINT_KIND: Record<string, string> = { RECEIPT: "Receipt", REPRINT: "Reprint", BILL: "Bill", KITCHEN: "Kitchen ticket", TEST: "Test page", REFUND: "Refund slip" };
const PRINT_STATUS: Record<string, { label: string; color: string }> = {
  PENDING: { label: "Pending", color: ui.muted },
  SUCCESS: { label: "Printed", color: ui.good },
  FAILED: { label: "Failed", color: ui.bad },
};

/** "Table 4 · Rahim", "Delivery · Rahim" or just "Takeaway". */
export function orderPlace(o: { tableNo: string | null; customerName: string | null; orderType: string }): string {
  return [o.tableNo ? `Table ${o.tableNo}` : orderTypeLabel(o.orderType), o.customerName].filter(Boolean).join(" · ");
}

const money = (v: string) => formatBDT(v);

/* ----------------------------------------------------------------- data */

type DetailState = { id: number | null; detail: OrderDetail | null; error: string | null; loading: boolean };

/** Loads an order's detail through `getOrderDetailAction`; `reload` re-fetches (e.g. after a refund). */
export function useOrderDetail(id: number | null) {
  const [state, setState] = useState<DetailState>({ id: null, detail: null, error: null, loading: false });
  const seq = useRef(0);

  const load = useCallback(async (orderId: number) => {
    const n = ++seq.current;
    setState((s) => ({ id: orderId, detail: s.id === orderId ? s.detail : null, error: null, loading: true }));
    let res: Awaited<ReturnType<typeof getOrderDetailAction>>;
    try {
      res = await getOrderDetailAction({ id: orderId });
    } catch {
      res = { ok: false, error: "Couldn't reach the server. Please try again." };
    }
    if (n !== seq.current) return;
    setState(
      res.ok
        ? { id: orderId, detail: res.data, error: null, loading: false }
        : { id: orderId, detail: null, error: res.error, loading: false },
    );
  }, []);

  useEffect(() => {
    if (id === null) return;
    const t = window.setTimeout(() => void load(id), 0);
    return () => window.clearTimeout(t);
  }, [id, load]);

  const reload = useCallback(() => {
    if (id !== null) void load(id);
  }, [id, load]);

  // While closing (id → null) keep showing the last order; another order's error or
  // finished load never shows for a newly selected one (it is loading until its own result).
  const current = id === null || state.id === id;
  return {
    ...state,
    detail: current ? state.detail : null,
    error: current ? state.error : null,
    loading: current ? state.loading : true,
    reload,
  };
}

/* --------------------------------------------------------------- pieces */

function Section({ title, children, count }: { title: string; children: ReactNode; count?: number }) {
  return (
    <Box component="section" aria-label={title} sx={{ px: { xs: 2, sm: 2.5 }, py: 2 }}>
      <Typography component="h3" sx={{ fontSize: 14.5, fontWeight: 700 }}>
        {title}
        {count !== undefined ? (
          <Box component="span" sx={{ ml: 0.75, fontWeight: 500, color: ui.muted }}>
            {count}
          </Box>
        ) : null}
      </Typography>
      <Box sx={{ mt: 1 }}>{children}</Box>
    </Box>
  );
}

function Row({ label, value, strong, tone }: { label: ReactNode; value: ReactNode; strong?: boolean; tone?: "red" | "muted" }) {
  return (
    <Box
      sx={{
        display: "flex",
        justifyContent: "space-between",
        gap: 2,
        py: 0.4,
        fontWeight: strong ? 700 : 500,
        fontSize: strong ? 17 : 14.5,
        color: tone === "red" ? ui.bad : tone === "muted" ? "text.secondary" : "text.primary",
      }}
    >
      <span>{label}</span>
      <Box component="span" sx={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
        {value}
      </Box>
    </Box>
  );
}

const nonZero = (v: string) => Number(v) !== 0;
const Muted = ({ children }: { children: ReactNode }) => (
  <Typography variant="body2" sx={{ color: "text.secondary" }}>
    {children}
  </Typography>
);

/** The read-only body of an order: header, items, totals, payments, refunds, prints, timeline. */
export function OrderDetailBody({ d, onReprintRefund, reprintingRefund }: { d: OrderDetail; onReprintRefund?: (refundId: number) => void; reprintingRefund?: boolean }) {
  return (
    <>
      <Box sx={{ px: { xs: 2, sm: 2.5 }, pt: 2, pb: 2 }}>
        <Box sx={{ display: "flex", gap: 0.75, flexWrap: "wrap", mb: 1 }}>
          <OrderChip value={d.status} />
          {d.paymentStatus !== d.status ? <OrderChip value={d.paymentStatus} kind="payment" /> : null}
        </Box>
        <Typography sx={{ fontWeight: 700 }}>{orderPlace(d)}</Typography>
        <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
          Taken by {d.cashierName}, opened {fmtDateTime(d.createdAt)}
        </Typography>
        {d.customerPhone ? (
          <Typography variant="body2" sx={{ mt: 0.5 }}>
            Phone {d.customerPhone}
          </Typography>
        ) : null}
        {d.deliveryAddress ? (
          <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
            Deliver to {d.deliveryAddress}
          </Typography>
        ) : null}
        {d.completedAt ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Paid {fmtDateTime(d.completedAt)}
          </Typography>
        ) : null}
        {d.cancelledAt ? (
          <Alert severity="error" variant="outlined" sx={{ mt: 1.5 }}>
            Cancelled {fmtDateTime(d.cancelledAt)}
            {d.cancelReason ? `: ${d.cancelReason}` : ""}
          </Alert>
        ) : null}
        {d.note ? (
          <Typography variant="body2" sx={{ mt: 1 }}>
            Note: {d.note}
          </Typography>
        ) : null}
      </Box>
      <Divider />

      <Section title="Items" count={d.items.reduce((n, i) => n + i.quantity, 0)}>
        <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1 }}>
          {d.items.map((i) => (
            <Box component="li" key={i.id} sx={{ display: "flex", gap: 1.5, alignItems: "flex-start" }}>
              <Typography sx={{ fontWeight: 650, minWidth: 34, ...tabular }}>{i.quantity} ×</Typography>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 600, lineHeight: 1.35 }}>
                  {displayName(i.productName)}{" "}
                  <Box component="span" sx={{ color: "text.secondary", fontWeight: 500 }}>
                    ({i.variantName})
                  </Box>
                </Typography>
                <Typography variant="caption" sx={{ color: "text.secondary" }}>
                  {money(i.unitPrice)} each
                  {Number(i.itemDiscountAmount) + Number(i.campaignDiscountAmount) > 0
                    ? ` · discount ${money((Number(i.itemDiscountAmount) + Number(i.campaignDiscountAmount)).toFixed(2))}`
                    : ""}
                </Typography>
                {i.modifiers.length ? <Typography sx={{ fontSize: 13, color: ui.muted }}>+ {modifierText(i.modifiers)}</Typography> : null}
                {i.note ? <Typography sx={{ fontSize: 13, color: ui.accentInk }}>“{i.note}”</Typography> : null}
                {i.refundedQty > 0 ? (
                  <Box sx={{ mt: 0.5 }}>
                    <Badge tone="bad">{i.refundedQty} refunded</Badge>
                  </Box>
                ) : null}
              </Box>
              <Typography sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{money(i.lineTotal)}</Typography>
            </Box>
          ))}
        </Box>
      </Section>
      <Divider />

      <Section title="Totals">
        <Row label="Subtotal" value={money(d.subtotal)} />
        {nonZero(d.itemDiscountTotal) ? <Row label="Item discounts" value={`−${money(d.itemDiscountTotal)}`} /> : null}
        {nonZero(d.orderDiscountAmount) ? (
          <Row
            label={d.orderDiscountType === "PERCENT" ? `Order discount (${Number(d.orderDiscountValue)}%)` : "Order discount"}
            value={`−${money(d.orderDiscountAmount)}`}
          />
        ) : null}
        {nonZero(d.taxAmount) ? <Row label={`Tax (${Number(d.taxRate)}%)`} value={money(d.taxAmount)} /> : null}
        {nonZero(d.packagingCharge) ? <Row label="Packaging" value={money(d.packagingCharge)} /> : null}
        {nonZero(d.serviceCharge) ? <Row label="Service charge" value={money(d.serviceCharge)} /> : null}
        {nonZero(d.deliveryCharge) ? <Row label="Delivery" value={money(d.deliveryCharge)} /> : null}
        {nonZero(d.roundingAdjustment) ? <Row label="Rounding" value={money(d.roundingAdjustment)} /> : null}
        <Row label="Total" value={money(d.total)} strong />
        {d.paymentStatus !== "UNPAID" ? (
          <>
            <Row label="Paid" value={money(d.paidAmount)} tone="muted" />
            {nonZero(d.changeAmount) ? <Row label="Change" value={money(d.changeAmount)} tone="muted" /> : null}
          </>
        ) : null}
        {nonZero(d.refundedAmount) ? <Row label="Refunded" value={`−${money(d.refundedAmount)}`} tone="red" /> : null}
      </Section>
      <Divider />

      <Section title="Payments" count={d.payments.length}>
        {d.payments.length === 0 ? (
          <Muted>No payment yet.</Muted>
        ) : (
          <Box sx={{ display: "grid", gap: 1 }}>
            {d.payments.map((p) => (
              <Box key={p.id} sx={{ display: "flex", justifyContent: "space-between", gap: 2 }}>
                <Box>
                  <Typography sx={{ fontWeight: 700 }}>
                    {paymentLabel(p.method)}
                    {p.reference ? (
                      <Box component="span" sx={{ color: "text.secondary", fontWeight: 500 }}>
                        {" "}
                        · {p.reference}
                      </Box>
                    ) : null}
                  </Typography>
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    {fmtDateTime(p.receivedAt)}
                    {p.receivedByName ? ` · by ${p.receivedByName}` : ""}
                  </Typography>
                </Box>
                <Typography sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{money(p.amount)}</Typography>
              </Box>
            ))}
          </Box>
        )}
      </Section>

      {d.refunds.length > 0 ? (
        <>
          <Divider />
          <Section title="Refunds" count={d.refunds.length}>
            <Box sx={{ display: "grid", gap: 1.5 }}>
              {d.refunds.map((r) => (
                <Box key={r.id} sx={{ p: 1.5, borderRadius: "12px", bgcolor: ui.badSoft }}>
                  <Box sx={{ display: "flex", justifyContent: "space-between", gap: 2 }}>
                    <Typography sx={{ fontWeight: 700, color: ui.bad }}>
                      {money(r.amount)} · {paymentLabel(r.method)}
                    </Typography>
                  </Box>
                  <Typography variant="body2" sx={{ mt: 0.5 }}>
                    {r.reason}
                  </Typography>
                  {r.items.length > 0 ? (
                    <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
                      {r.items.map((i) => `${i.quantity} × ${displayName(i.productName)} (${displayName(i.variantName)})`).join(", ")}
                    </Typography>
                  ) : null}
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    {fmtDateTime(r.createdAt)} · by {r.createdByName}
                  </Typography>
                  {onReprintRefund ? (
                    <Box sx={{ mt: 1 }}>
                      <Button size="small" variant="outlined" startIcon={<Printer size={16} />} disabled={reprintingRefund} onClick={() => onReprintRefund(r.id)}>
                        {reprintingRefund ? "Printing…" : "Reprint refund slip"}
                      </Button>
                    </Box>
                  ) : null}
                </Box>
              ))}
            </Box>
          </Section>
        </>
      ) : null}
      <Divider />

      <Section title="Print history" count={d.printJobs.length}>
        {d.printJobs.length === 0 ? (
          <Muted>Nothing printed yet.</Muted>
        ) : (
          <Box sx={{ display: "grid", gap: 0.5 }}>
            {d.printJobs.map((j) => {
              const s = PRINT_STATUS[j.status] ?? { label: j.status, color: ui.muted };
              return (
                <Box key={j.id} sx={{ display: "flex", justifyContent: "space-between", gap: 2, fontSize: 14 }}>
                  <span>
                    <strong>{PRINT_KIND[j.kind] ?? j.kind}</strong> · {fmtDateTime(j.createdAt)}
                  </span>
                  <Box component="span" sx={{ color: s.color, fontWeight: 700, whiteSpace: "nowrap" }}>
                    {s.label}
                  </Box>
                </Box>
              );
            })}
          </Box>
        )}
      </Section>
    </>
  );
}

export function DetailSkeleton() {
  return (
    <Box sx={{ p: 3 }} aria-busy="true" aria-label="Loading order">
      <Skeleton variant="rounded" width={160} height={22} sx={{ mb: 1.5 }} />
      <Skeleton variant="text" width="60%" />
      <Skeleton variant="text" width="80%" sx={{ mb: 2 }} />
      {Array.from({ length: 4 }, (_, i) => (
        <Skeleton key={i} variant="rounded" height={44} sx={{ mb: 1 }} />
      ))}
      <Skeleton variant="rounded" height={120} sx={{ mt: 2 }} />
    </Box>
  );
}

/* ------------------------------------------------------- print buttons */

/** Reprint (paid/refunded) or "Print bill" (unpaid) for one order, with the failed dialog. */
export function usePrintActions(printing: Printing, d: OrderDetail | null, onPrinted: () => void) {
  const reprint = usePrintTask(printing);
  const bill = usePrintTask(printing);
  const slip = usePrintTask(printing);
  const isPaid = !!d && d.paymentStatus !== "UNPAID";
  const isOpenUnpaid = !!d && d.paymentStatus === "UNPAID" && d.status !== "CANCELLED";
  const run = (task: typeof reprint, kind: "REPRINT" | "BILL") => {
    if (!d) return;
    void task.start({ kind, orderId: d.id }, { copies: kind === "REPRINT" ? 1 : undefined }).then(() => onPrinted());
  };
  const dialogs = (
    <>
      <PrintFailedDialog task={reprint} what={d ? `The receipt for ${d.invoiceNo}` : "The receipt"} note="Nothing about the order changed." />
      <PrintFailedDialog task={slip} what="The refund slip" note="The refund is saved. You can print the slip again any time." />
      <PrintFailedDialog task={bill} what={d ? `The bill for ${d.invoiceNo}` : "The bill"} note="The order is saved. You can print the bill again any time." />
    </>
  );
  return {
    isPaid,
    isOpenUnpaid,
    reprinting: reprint.state.phase === "printing",
    billing: bill.state.phase === "printing",
    reprint: () => run(reprint, "REPRINT"),
    printBill: () => run(bill, "BILL"),
    reprintingSlip: slip.state.phase === "printing",
    reprintSlip: (refundId: number) => void slip.start({ kind: "REFUND", refundId }, { copies: 1 }).then(() => onPrinted()),
    dialogs,
  };
}

/* --------------------------------------------------------------- drawer */

export type OrderDetailDrawerProps = {
  orderId: number | null;
  onClose: () => void;
  printing: Printing;
  /** `pos.sell` or `orders.view_all`: reprint receipts and print bills. */
  canPrint: boolean;
  canCancel: boolean;
  canRefund: boolean;
  /** Open the cancel / refund dialogs. */
  onCancel: (order: OrderDetail, reload: () => void) => void;
  onRefund: (order: OrderDetail, reload: () => void) => void;
  /** Bump to re-fetch the open order (e.g. after a refund elsewhere). */
  refreshKey?: number;
};

const REFUNDABLE = new Set(["PAID", "PARTIALLY_REFUNDED"]);

/** Right drawer with one order's full detail and its actions (Orders page). */
export default function OrderDetailDrawer({
  orderId,
  onClose,
  printing,
  canPrint,
  canCancel,
  canRefund,
  onCancel,
  onRefund,
  refreshKey = 0,
}: OrderDetailDrawerProps) {
  const { detail: d, error, loading, reload } = useOrderDetail(orderId);
  const prints = usePrintActions(printing, d, reload);
  const lastKey = useRef(refreshKey);
  useEffect(() => {
    if (lastKey.current === refreshKey) return;
    lastKey.current = refreshKey;
    reload();
  }, [refreshKey, reload]);

  const refundable = !!d && d.status !== "CANCELLED" && REFUNDABLE.has(d.paymentStatus);

  return (
    <Drawer
      anchor="right"
      open={orderId !== null}
      onClose={onClose}
      slotProps={{ paper: { sx: { width: { xs: "100%", sm: 500 }, display: "flex", flexDirection: "column" } } }}
    >
      <DrawerHeader title={d?.invoiceNo ?? (loading ? "Loading…" : "Order")} subtitle={d ? `${orderTypeLabel(d.orderType)} order` : undefined} onClose={onClose} />

      <Box sx={{ flex: 1, overflowY: "auto" }}>
        {error ? (
          <Box sx={{ p: 2.5 }}>
            <Alert
              severity="error"
              action={
                <Button color="inherit" size="small" startIcon={<RotateCcw size={16} />} onClick={reload}>
                  Retry
                </Button>
              }
            >
              {error}
            </Alert>
          </Box>
        ) : d ? (
          <OrderDetailBody d={d} onReprintRefund={canRefund ? prints.reprintSlip : undefined} reprintingRefund={prints.reprintingSlip} />
        ) : (
          <DetailSkeleton />
        )}
      </Box>

      {d ? (
        <Box
          sx={{
            px: { xs: 2, sm: 2.5 },
            py: 1.75,
            display: "flex",
            flexWrap: "wrap",
            gap: 1,
            justifyContent: "flex-end",
            borderTop: `1px solid ${ui.line}`,
            "& > .MuiButton-root": { flex: { xs: 1, sm: "none" } },
          }}
        >
          {canPrint && prints.isPaid ? (
            <Button variant="outlined" startIcon={<Printer size={18} />} onClick={prints.reprint} disabled={prints.reprinting}>
              {prints.reprinting ? "Printing…" : "Reprint receipt"}
            </Button>
          ) : null}
          {canPrint && prints.isOpenUnpaid ? (
            <Button variant="outlined" startIcon={<Printer size={18} />} onClick={prints.printBill} disabled={prints.billing}>
              {prints.billing ? "Printing…" : "Print bill"}
            </Button>
          ) : null}
          {canCancel && prints.isOpenUnpaid ? (
            <Button color="error" variant="outlined" startIcon={<Ban size={18} />} onClick={() => onCancel(d, reload)}>
              Cancel order
            </Button>
          ) : null}
          {canRefund && refundable ? (
            <Button color="error" variant="contained" startIcon={<Undo2 size={18} />} onClick={() => onRefund(d, reload)}>
              Refund
            </Button>
          ) : null}
        </Box>
      ) : null}
      {prints.dialogs}
    </Drawer>
  );
}
