"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Decimal from "decimal.js";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { motion } from "framer-motion";
import { BadgePercent, CheckCircle2, Plus, Printer, ShoppingBag, X } from "lucide-react";
import { payOrderAction } from "@/app/(pos)/pos/actions";
import type { OrderView } from "@/server/pos/orders";
import type { PayOrderResult } from "@/server/pos/payments";
import { computeTotals, discountPercent, PricingError, type OrderDiscount, type PaymentMethod, type PricingLine, type Totals } from "@/server/pos/pricing";
import { brand } from "@/theme/theme";
import { taka } from "./cart-store";
import DiscountDialog, { type DiscountChoice } from "./DiscountDialog";
import { orderTitle } from "./OpenOrders";
import { buildPayInput, discountChanged, METHODS, methodLabel, paymentPreview, quickCashOptions, type TenderRow } from "./payment-form";
import type { PosSettings } from "./PosApp";
import PrintFailedDialog from "./PrintFailedDialog";
import { buildReceiptLines } from "./receipt-lines";
import ReceiptPreview from "./ReceiptPreview";
import { claimAutoPrint, manualReceiptJob, nextReceiptKind, shouldAutoPrint, usePrintTask, type Printing, type PrintTask } from "./use-printing";

type Props = {
  open: boolean;
  order: OrderView;
  /**
   * Payment idempotency key: reused for every retry in this dialog and, after a
   * network error, for the next opening on the same order (kept by PosApp).
   */
  paymentKey: string;
  /** Set when the order turned out to be already paid with this key (reopen after a network error). */
  paid?: PayOrderResult | null;
  settings: PosSettings;
  canDiscount: boolean;
  /** The acting user's own discount limit (percent string). */
  myLimit: string;
  onClose: () => void;
  onExited: () => void;
  onPaid: (result: PayOrderResult) => void;
  /** A definitive server answer (the key can be dropped); PosApp also refreshes stale state. */
  onServerError: (message: string) => void;
  /** No answer from the server: the payment may have gone through, so keep the key. */
  onNetworkError: () => void;
  /** POS printing (status, jobs) for the receipt after payment. */
  printing: Printing;
};

const NETWORK_ERROR =
  "Couldn't reach the server, so we can't tell if the payment went through. Tap Confirm again (or reopen payment): if it did go through you'll see the receipt — it is never charged twice.";
const MAX_ROWS = 5;

const display = "var(--font-display), Georgia, serif";

function Stat({ label, value, tone }: { label: string; value: string; tone?: "due" | "change" }) {
  const color = tone === "due" ? brand.red : tone === "change" ? "#1F7A4D" : brand.charcoal;
  return (
    <Box sx={{ flex: 1, px: 1.5, py: 1, borderRadius: "12px", bgcolor: "#fff", border: `1px solid ${brand.line}` }}>
      <Typography variant="overline" sx={{ color: "text.secondary", lineHeight: 1.6, fontSize: 11 }}>
        {label}
      </Typography>
      <Typography sx={{ fontWeight: 800, fontSize: 22, color, fontVariantNumeric: "tabular-nums", lineHeight: 1.15 }}>
        {value}
      </Typography>
    </Box>
  );
}

function MethodTabs({ value, onChange, size }: { value: PaymentMethod; onChange: (m: PaymentMethod) => void; size: "lg" | "sm" }) {
  return (
    <ToggleButtonGroup
      exclusive
      fullWidth
      value={value}
      onChange={(_, v: PaymentMethod | null) => v && onChange(v)}
      aria-label="Payment method"
      sx={{
        "& .MuiToggleButton-root": {
          minHeight: size === "lg" ? 52 : 44,
          fontWeight: 800,
          fontSize: size === "lg" ? 15.5 : 13.5,
          textTransform: "none",
          px: 0.5,
        },
        "& .Mui-selected": { bgcolor: `${brand.charcoal} !important`, color: `${brand.cream} !important` },
      }}
    >
      {METHODS.map((m) => (
        <ToggleButton key={m.id} value={m.id}>
          {m.label}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}

function discountText(d: OrderDiscount): string {
  if (d.type === "NONE") return "No discount";
  const v = new Decimal(d.value).toString();
  return d.type === "PERCENT" ? `${v}% off` : `${taka(new Decimal(d.value).toFixed(2))} off`;
}

/** Same engine and settings as the server's recomputation at payment. */
function priceOrder(lines: PricingLine[], d: OrderDiscount, settings: PosSettings, orderType: "DINE_IN" | "TAKEAWAY"): { totals: Totals | null; error: string | null } {
  try {
    return { totals: computeTotals(lines, d, settings.pricing, orderType), error: null };
  } catch (e) {
    if (e instanceof PricingError) return { totals: null, error: e.message };
    throw e;
  }
}

/* ------------------------------------------------------------- the form */

function PayForm({
  order,
  paymentKey,
  settings,
  canDiscount,
  myLimit,
  onClose,
  onPaid,
  onServerError,
  onNetworkError,
  onDone,
  onBusy,
}: Props & { onDone: (r: PayOrderResult) => void; onBusy: (busy: boolean) => void }) {
  const stored: OrderDiscount = { type: order.orderDiscountType, value: order.orderDiscountValue };
  // null = the stored discount, untouched (never re-sent); set only from the discount dialog.
  const [choice, setChoice] = useState<DiscountChoice | null>(null);
  const discount: DiscountChoice = choice ?? { discount: stored };
  const [discountOpen, setDiscountOpen] = useState(false);
  const nextId = useRef(2);
  // A single untouched row follows the total (`auto`); typing or a quick button pins it.
  const [rows, setRows] = useState<(TenderRow & { auto?: boolean })[]>([
    { id: 1, method: "CASH", amount: "", reference: "", auto: true },
  ]);
  const [activeId, setActiveId] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const lines = useMemo(
    () => order.items.map((i) => ({ unitPrice: i.unitPrice, quantity: i.quantity, itemDiscount: i.itemDiscountAmount, campaignUnitDiscount: i.campaignUnitDiscount })),
    [order.items],
  );
  const priced = priceOrder(lines, discount.discount, settings, order.orderType);
  const total = priced.totals?.total ?? order.total;
  const storedTotals = priceOrder(lines, stored, settings, order.orderType).totals;
  const storedOverLimit = storedTotals !== null && new Decimal(discountPercent(storedTotals)).gt(new Decimal(myLimit).plus("0.01"));
  const discountTotal = priced.totals ? new Decimal(priced.totals.orderDiscountAmount).plus(priced.totals.itemDiscountTotal) : null;

  const effective: TenderRow[] = rows.map((r) => (r.auto && rows.length === 1 ? { ...r, amount: total } : r));
  const preview = paymentPreview(total, effective);
  const split = rows.length > 1;

  const active = effective.find((r) => r.id === activeId) ?? effective[0];
  const othersPaid = effective
    .filter((r) => r.id !== active.id)
    .reduce((s, r) => s.plus(/^\d+(\.\d{1,2})?$/.test(r.amount.trim()) ? r.amount.trim() : 0), new Decimal(0));
  const dueForActive = Decimal.max(new Decimal(total).minus(othersPaid), 0).toFixed(2);
  const quick = active.method === "CASH" ? quickCashOptions(dueForActive) : [];

  const patch = (id: number, p: Partial<TenderRow>) => {
    setError(null);
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...(r.auto && rs.length === 1 ? { amount: total } : {}), ...p, auto: false } : r)));
  };

  function setMethod(id: number, method: PaymentMethod) {
    setError(null);
    // Changing the method keeps an untouched single row following the total.
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, method } : r)));
    setActiveId(id);
  }

  function addRow() {
    if (rows.length >= MAX_ROWS) return;
    const id = nextId.current++;
    const used = new Set(effective.map((r) => r.method));
    const method = (["CASH", "BKASH", "CARD", "NAGAD", "ROCKET"] as const).find((m) => !used.has(m)) ?? "CASH";
    setRows((rs) => [
      ...rs.map((r) => (r.auto ? { ...r, amount: total, auto: false } : r)),
      { id, method, amount: preview.due !== "0.00" ? preview.due : "", reference: "" },
    ]);
    setActiveId(id);
  }

  function removeRow(id: number) {
    setRows((rs) => (rs.length > 1 ? rs.filter((r) => r.id !== id) : rs));
    if (activeId === id) setActiveId(rows[0].id === id ? rows[1].id : rows[0].id);
  }

  async function confirm(e?: FormEvent) {
    e?.preventDefault();
    // Only this form's own submit pays (React submit events also bubble out of portaled dialogs).
    if (e && e.target !== e.currentTarget) return;
    if (submittingRef.current || !preview.ok || priced.error) return;
    submittingRef.current = true;
    setSubmitting(true);
    onBusy(true);
    setError(null);
    try {
      const res = await payOrderAction(
        buildPayInput({
          orderId: order.id,
          key: paymentKey,
          rows: effective,
          stored,
          discount: discount.discount,
        }),
      );
      if (res.ok) {
        onPaid(res.data);
        onDone(res.data);
        return;
      }
      setError(res.error);
      onServerError(res.error);
    } catch {
      setError(NETWORK_ERROR);
      onNetworkError();
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      onBusy(false);
    }
  }

  const changedDiscount = discountChanged(stored, discount.discount);

  return (
    <>
      <Box component="form" onSubmit={confirm} noValidate sx={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
        <Box sx={{ px: 3, pt: 2.5, pb: 2, bgcolor: brand.charcoal, color: brand.cream, display: "flex", alignItems: "flex-start", gap: 2 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontWeight: 700, opacity: 0.8 }} noWrap>
              {orderTitle(order)} · {order.invoiceNo}
            </Typography>
            <Typography variant="overline" sx={{ opacity: 0.7 }}>
              Total to pay
            </Typography>
            <Box
              component={motion.div}
              key={total}
              initial={{ opacity: 0.4, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              sx={{ fontFamily: display, fontSize: 52, fontWeight: 700, lineHeight: 1, color: "#fff", fontVariantNumeric: "tabular-nums" }}
              data-testid="pay-total"
            >
              {taka(total)}
            </Box>
            {discountTotal && discountTotal.gt(0) ? (
              <Typography variant="body2" sx={{ mt: 0.5, opacity: 0.8 }}>
                Includes −{taka(discountTotal.toFixed(2))} discount
              </Typography>
            ) : null}
          </Box>
          <IconButton aria-label="Close" onClick={onClose} disabled={submitting} sx={{ color: brand.cream, width: 44, height: 44 }}>
            <X size={22} />
          </IconButton>
        </Box>

        <Box sx={{ px: 3, py: 2, flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: 1.75 }}>
          {effective.map((r, idx) => (
            <Box
              key={r.id}
              onFocusCapture={() => setActiveId(r.id)}
              sx={{
                p: split ? 1.5 : 0,
                borderRadius: "14px",
                border: split ? `1.5px solid ${r.id === active.id ? brand.saffron : brand.line}` : "none",
                display: "flex",
                flexDirection: "column",
                gap: 1.25,
              }}
            >
              {split ? (
                <Box sx={{ display: "flex", alignItems: "center" }}>
                  <Typography sx={{ fontWeight: 800, flex: 1 }}>Payment {idx + 1}</Typography>
                  <IconButton aria-label={`Remove payment ${idx + 1}`} onClick={() => removeRow(r.id)} disabled={submitting} sx={{ width: 44, height: 44 }}>
                    <X size={18} />
                  </IconButton>
                </Box>
              ) : null}
              <MethodTabs value={r.method} onChange={(m) => setMethod(r.id, m)} size={split ? "sm" : "lg"} />
              <Box sx={{ display: "flex", gap: 1.25 }}>
                <TextField
                  autoFocus={idx === 0}
                  label={r.method === "CASH" ? "Cash received" : `${methodLabel(r.method)} amount`}
                  value={r.amount}
                  onChange={(e) => patch(r.id, { amount: e.target.value })}
                  onFocus={(e) => e.target.select()}
                  sx={{ flex: 1 }}
                  slotProps={{
                    htmlInput: { inputMode: "decimal", maxLength: 13, "aria-label": `Payment ${idx + 1} amount` },
                    input: {
                      startAdornment: <InputAdornment position="start">৳</InputAdornment>,
                      sx: { fontSize: 22, fontWeight: 800, fontVariantNumeric: "tabular-nums" },
                    },
                  }}
                />
                {r.method !== "CASH" ? (
                  <TextField
                    label="Reference (optional)"
                    placeholder="Txn ID / last 4"
                    value={r.reference}
                    onChange={(e) => patch(r.id, { reference: e.target.value })}
                    sx={{ flex: 1 }}
                    slotProps={{ htmlInput: { maxLength: 100 } }}
                  />
                ) : null}
              </Box>
              {r.id === active.id && quick.length > 0 ? (
                <Box role="group" aria-label="Quick cash" sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
                  {quick.map((q, i) => (
                    <ButtonBase
                      key={q}
                      onClick={() => patch(r.id, { amount: q })}
                      disabled={submitting}
                      sx={{
                        minHeight: 48,
                        minWidth: 84,
                        px: 1.75,
                        borderRadius: "12px",
                        fontWeight: 800,
                        fontSize: 16,
                        border: `1.5px solid ${r.amount === q ? brand.red : brand.line}`,
                        bgcolor: r.amount === q ? "rgba(178,58,40,0.08)" : "#fff",
                        color: brand.charcoal,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {i === 0 ? `Exact ${taka(q)}` : taka(q)}
                    </ButtonBase>
                  ))}
                </Box>
              ) : null}
            </Box>
          ))}

          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
            <Button onClick={addRow} disabled={submitting || rows.length >= MAX_ROWS} startIcon={<Plus size={18} />} sx={{ minHeight: 44 }}>
              Split payment
            </Button>
            <Box sx={{ flex: 1 }} />
            {canDiscount || storedOverLimit ? (
              <Button
                onClick={() => setDiscountOpen(true)}
                disabled={submitting}
                startIcon={<BadgePercent size={18} />}
                sx={{ minHeight: 44 }}
                color={changedDiscount ? "secondary" : "primary"}
              >
                {discountText(discount.discount)}
              </Button>
            ) : null}
          </Box>
        </Box>

        <Box sx={{ px: 3, pb: 2.5, pt: 1.5, display: "flex", flexDirection: "column", gap: 1.25, borderTop: 1, borderColor: "divider" }}>
          <Box sx={{ display: "flex", gap: 1 }} aria-live="polite">
            <Stat label="Due" value={taka(preview.due)} tone={preview.due !== "0.00" ? "due" : undefined} />
            <Stat label="Paid" value={taka(preview.paid)} />
            <Stat label="Change" value={taka(preview.change)} tone={preview.change !== "0.00" ? "change" : undefined} />
          </Box>

          {priced.error || preview.error ? (
            <Typography role="alert" sx={{ color: "error.main", fontWeight: 700 }}>
              {priced.error ?? preview.error}
            </Typography>
          ) : null}
          {error ? (
            <Alert severity="error" sx={{ borderRadius: "12px" }}>
              {error}
            </Alert>
          ) : null}
          <ButtonBase
            type="submit"
            component={motion.button}
            nativeButton
            whileTap={{ scale: 0.98 }}
            disabled={submitting || !preview.ok || priced.error !== null}
            sx={{
              width: "100%",
              minHeight: 64,
              borderRadius: "16px",
              fontSize: 19,
              fontWeight: 800,
              color: "#fff",
              gap: 1.25,
              backgroundImage: `linear-gradient(135deg, ${brand.red} 0%, ${brand.redDark} 100%)`,
              boxShadow: "0 10px 22px rgba(142,44,30,0.28)",
              "&.Mui-disabled": { backgroundImage: "none", bgcolor: brand.creamDeep, color: brand.muted, boxShadow: "none" },
            }}
          >
            {submitting ? <CircularProgress size={22} sx={{ color: "inherit" }} /> : <CheckCircle2 size={22} />}
            {submitting
              ? "Taking payment…"
              : preview.ok
                ? `Confirm payment · ${taka(total)}`
                : preview.due !== "0.00"
                  ? `${taka(preview.due)} still due`
                  : "Check the amounts"}
          </ButtonBase>
        </Box>
      </Box>
      <DiscountDialog
        open={discountOpen}
        lines={lines}
        pricing={settings.pricing}
        orderType={order.orderType}
        stored={stored}
        current={discount.discount}
        myLimit={myLimit}
        onClose={() => setDiscountOpen(false)}
        onApply={(choice) => {
          setChoice(choice);
          setError(null);
          setDiscountOpen(false);
        }}
      />
    </>
  );
}

/* ------------------------------------------------------- success screen */

function PrintState({ task }: { task: PrintTask }) {
  const s = task.state;
  let text: string | null = null;
  let color = "text.secondary";
  if (s.phase === "printing") text = task.note ?? "Printing…";
  else if (s.phase === "done" && s.outcome.status === "SUCCESS") {
    text = "Printed ✓";
    color = "#1F7A4D";
  } else if (s.phase === "done" && s.outcome.status === "FALLBACK_BROWSER") text = "Printed via browser";
  else if (s.phase === "done") {
    text = "Receipt not printed";
    color = "error.main";
  }
  if (!text) return null;
  return (
    <Typography role="status" sx={{ mt: 1.5, fontWeight: 700, color, display: "flex", alignItems: "center", justifyContent: "center", gap: 1 }}>
      {s.phase === "printing" ? <CircularProgress size={16} sx={{ color: "inherit" }} /> : null}
      {text}
    </Typography>
  );
}

function Done({
  result,
  settings,
  printing,
  onClose,
}: {
  result: PayOrderResult;
  settings: PosSettings;
  printing: Printing;
  onClose: () => void;
}) {
  const [receipt, setReceipt] = useState(false);
  const { order, changeAmount } = result;
  const hasChange = !new Decimal(changeAmount).isZero();
  const task = usePrintTask(printing);
  const { start } = task;
  const startRef = useRef(start);
  useEffect(() => {
    startRef.current = start;
  });
  const fallbackLines = useCallback(() => buildReceiptLines(order, settings.receipt), [order, settings.receipt]);
  const auto = shouldAutoPrint(printing.status?.defaultPrinter);
  const statusKnown = printing.status !== null;

  // RF1: the payment is already saved; printing only reports back here and never blocks or undoes it.
  useEffect(() => {
    if (!statusKnown || !auto || order.paymentStatus !== "PAID") return;
    if (!claimAutoPrint(order.id)) return;
    void startRef.current({ kind: "RECEIPT", orderId: order.id }, { fallbackLines });
  }, [statusKnown, auto, order.id, order.paymentStatus, fallbackLines]);

  // Manual print: a RECEIPT until one has reached paper (opens the drawer, P4-R7), then reprints.
  // It also claims the auto-print slot, so a late status load can't auto-print a second RECEIPT (M1).
  const lastReceipt = task.lastJob ? { kind: task.lastJob.input.kind, status: task.lastJob.status } : null;
  const printReceipt = () => {
    const job = manualReceiptJob(order.id, order.paymentStatus === "PAID", lastReceipt);
    void start(job.input, { copies: job.copies, fallbackLines });
  };
  const receiptLabel = nextReceiptKind(lastReceipt) === "RECEIPT" ? "Print receipt" : "Reprint";
  const isPrinting = task.state.phase === "printing";

  return (
    <Box sx={{ px: 3, pt: 4, pb: 3, textAlign: "center" }}>
      <Box
        component={motion.div}
        initial={{ scale: 0.6, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 420, damping: 22 }}
        sx={{ width: 72, height: 72, mx: "auto", borderRadius: "50%", display: "grid", placeItems: "center", bgcolor: "#E3F4EA", color: "#1F7A4D" }}
      >
        <CheckCircle2 size={40} />
      </Box>
      <Typography sx={{ mt: 1.5, fontWeight: 700, color: "text.secondary" }}>
        Paid · {order.invoiceNo} · {order.payments.map((p) => methodLabel(p.method)).join(" + ")}
      </Typography>
      <Typography variant="overline" component="p" sx={{ mt: 2, color: "text.secondary" }}>
        {hasChange ? "Give change" : "No change due"}
      </Typography>
      <Box
        data-testid="pay-change"
        sx={{ fontFamily: display, fontSize: 72, fontWeight: 700, lineHeight: 1, color: hasChange ? "#1F7A4D" : brand.charcoal, fontVariantNumeric: "tabular-nums" }}
      >
        {taka(changeAmount)}
      </Box>
      <Typography sx={{ mt: 1, color: "text.secondary", fontWeight: 600 }}>
        Total {taka(order.total)} · received {taka(order.paidAmount)}
      </Typography>
      <PrintState task={task} />
      <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: 1.25, mt: 2.5 }}>
        <Button
          variant="outlined"
          onClick={printReceipt}
          disabled={isPrinting}
          startIcon={isPrinting ? <CircularProgress size={16} sx={{ color: "inherit" }} /> : <Printer size={18} />}
          sx={{ minHeight: 60, borderRadius: "16px", fontSize: 16 }}
        >
          {receiptLabel}
        </Button>
        <Button
          autoFocus
          variant="contained"
          onClick={onClose}
          startIcon={<ShoppingBag size={20} />}
          sx={{ minHeight: 60, borderRadius: "16px", fontSize: 17, fontWeight: 800, bgcolor: brand.charcoal, "&:hover": { bgcolor: "#1d1917" } }}
        >
          New order
        </Button>
      </Box>
      <Button size="small" onClick={() => setReceipt(true)} sx={{ mt: 1.5, minHeight: 44, color: "text.secondary" }}>
        Preview receipt
      </Button>
      <ReceiptPreview
        order={receipt ? order : null}
        shop={settings.receipt}
        paper={printing.paper}
        printing={isPrinting}
        printLabel={receiptLabel === "Reprint" ? "Reprint" : "Print"}
        onPrint={printReceipt}
        onClose={() => setReceipt(false)}
      />
      <PrintFailedDialog task={task} what="The receipt" note="The payment is saved — nothing needs to be redone." />
    </Box>
  );
}

/**
 * Take payment (F9): big total, Cash / Card / bKash / Nagad / Rocket, split
 * rows, quick cash, live Due / Paid / Change, optional final discount, then a
 * success screen with the change, "Print receipt" and "New order".
 * One idempotency key per opening (`paymentKey`): retries can never double-charge.
 */
export default function PaymentDialog(props: Props) {
  const [result, setResult] = useState<PayOrderResult | null>(null);
  const shown = result ?? props.paid ?? null;
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={props.open}
      onClose={(_, reason) => {
        if (busy) return;
        if (reason === "backdropClick" && !shown) return;
        props.onClose();
      }}
      maxWidth="sm"
      fullWidth
      slotProps={{
        // The dialog has no title element: name it on the role="dialog" paper (a root aria-label names nothing).
        paper: { "aria-label": "Take payment", sx: { borderRadius: "24px", overflowX: "hidden", overflowY: "auto", bgcolor: brand.cream } },
        transition: { onExited: props.onExited },
      }}
    >
      {shown ? <Done result={shown} settings={props.settings} printing={props.printing} onClose={props.onClose} /> : <PayForm {...props} onDone={setResult} onBusy={setBusy} />}
    </Dialog>
  );
}
