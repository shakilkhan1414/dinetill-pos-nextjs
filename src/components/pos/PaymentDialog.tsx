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
import Typography from "@mui/material/Typography";
import useMediaQuery from "@mui/material/useMediaQuery";
import { BadgePercent, Banknote, Check, CheckCircle2, CreditCard, Delete, Plus, Printer, Smartphone, X } from "lucide-react";
import { payOrderAction } from "@/app/(pos)/pos/actions";
import type { OrderView } from "@/server/pos/orders";
import type { PayOrderResult } from "@/server/pos/payments";
import { computeTotals, discountPercent, PricingError, type OrderDiscount, type PaymentMethod, type PricingLine, type PricingOrderType, type PricingSettings, type Totals } from "@/server/pos/pricing";
import { tabular, ui } from "@/theme/tokens";
import { taka } from "./cart-store";
import DiscountDialog, { type DiscountChoice } from "./DiscountDialog";
import { orderTitle } from "./order-ui";
import { buildPayInput, keypadPress, METHODS, methodLabel, paymentPreview, quickCashOptions, type KeypadKey, type TenderRow } from "./payment-form";
import PrintFailedDialog from "./PrintFailedDialog";
import { buildReceiptLines } from "./receipt-lines";
import ReceiptPreview from "./ReceiptPreview";
import type { PosSettings } from "./use-till";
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
  "Couldn't reach the server, so we can't tell if the payment went through. Tap Confirm again (or reopen payment): if it did go through you'll see the receipt. It is never charged twice.";
const MAX_ROWS = 5;

function Stat({ label, value, tone }: { label: string; value: string; tone?: "due" | "change" }) {
  return (
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography sx={{ fontSize: 13, color: ui.muted }}>{label}</Typography>
      <Typography sx={{ fontWeight: 750, fontSize: { xs: 18, sm: 20 }, letterSpacing: "-0.02em", color: tone === "due" ? ui.accentInk : tone === "change" ? ui.good : ui.text, ...tabular }}>{value}</Typography>
    </Box>
  );
}

function MethodIcon({ method }: { method: PaymentMethod }) {
  if (method === "CASH") return <Banknote size={20} aria-hidden />;
  if (method === "CARD") return <CreditCard size={20} aria-hidden />;
  return <Smartphone size={20} aria-hidden />;
}

function Methods({ value, onChange, disabled, label }: { value: PaymentMethod; onChange: (m: PaymentMethod) => void; disabled: boolean; label: string }) {
  return (
    <Box role="group" aria-label={label} sx={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 0.75 }}>
      {METHODS.map((m) => {
        const on = m.id === value;
        return (
          <ButtonBase
            key={m.id}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onChange(m.id)}
            sx={{
              flexDirection: "column",
              gap: 0.25,
              minHeight: 58,
              borderRadius: "12px",
              fontSize: { xs: 12.5, sm: 13.5 },
              fontWeight: on ? 700 : 600,
              color: on ? ui.primaryStrong : ui.muted,
              border: `1px solid ${on ? ui.primary : ui.line}`,
              boxShadow: on ? `inset 0 0 0 1px ${ui.primary}` : "none",
              bgcolor: on ? ui.primarySoft : ui.surface,
              "&:hover": { borderColor: ui.primary },
              "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: 2 },
            }}
          >
            <MethodIcon method={m.id} />
            {m.label}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

const KEYS: KeypadKey[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"];

/** Number pad for touch tills; the same amounts can be typed on a keyboard. */
function Keypad({ onKey, disabled }: { onKey: (k: KeypadKey) => void; disabled: boolean }) {
  return (
    <Box role="group" aria-label="Number pad" sx={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 1 }}>
      {KEYS.map((k) => (
        <ButtonBase
          key={k}
          type="button"
          disabled={disabled}
          aria-label={k === "back" ? "Delete last digit" : k === "." ? "Decimal point" : undefined}
          onClick={() => onKey(k)}
          sx={{
            minHeight: 56,
            borderRadius: "12px",
            fontSize: 22,
            fontWeight: 600,
            bgcolor: ui.sunken,
            "&:hover": { bgcolor: ui.hover },
            "&:active": { bgcolor: ui.primarySoft },
            "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: 2 },
            ...tabular,
          }}
        >
          {k === "back" ? <Delete size={22} aria-hidden /> : k}
        </ButtonBase>
      ))}
    </Box>
  );
}

function discountText(d: OrderDiscount): string {
  if (d.type === "NONE") return "Add discount";
  const v = new Decimal(d.value).toString();
  return d.type === "PERCENT" ? `${v}% off` : `${taka(new Decimal(d.value).toFixed(2))} off`;
}

/** Same engine and settings as the server's recomputation at payment. */
function priceOrder(lines: PricingLine[], d: OrderDiscount, pricing: PricingSettings, orderType: PricingOrderType): { totals: Totals | null; error: string | null } {
  try {
    return { totals: computeTotals(lines, d, pricing, orderType), error: null };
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
  /** The row whose amount is being keyed in; any other row starts over at the first key. */
  const [keying, setKeying] = useState<number | null>(null);
  // On a touch screen the number pad below replaces the on-screen keyboard.
  const touch = useMediaQuery("(pointer: coarse)", { noSsr: true });
  const roomForPad = useMediaQuery("(min-width:600px)", { noSsr: true });

  // The order keeps the delivery fee it was placed with.
  const pricing: PricingSettings = { ...settings.pricing, deliveryCharge: order.deliveryCharge };
  const lines = useMemo(
    () => order.items.map((i) => ({ unitPrice: i.unitPrice, quantity: i.quantity, itemDiscount: i.itemDiscountAmount, campaignUnitDiscount: i.campaignUnitDiscount })),
    [order.items],
  );
  const priced = priceOrder(lines, discount.discount, pricing, order.orderType);
  const total = priced.totals?.total ?? order.total;
  const storedTotals = priceOrder(lines, stored, pricing, order.orderType).totals;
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
    setKeying(null);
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
    setKeying(null);
  }

  function pressKey(k: KeypadKey) {
    patch(active.id, { amount: keypadPress(keying === active.id ? active.amount : "", k) });
    setKeying(active.id);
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

  return (
    <>
      <Box component="form" onSubmit={confirm} noValidate sx={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
        <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1, pl: { xs: 2, sm: 3 }, pr: 1.5, pt: 2 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography component="h2" noWrap sx={{ fontSize: 15, fontWeight: 600, color: ui.muted }}>
              {orderTitle(order)} · {order.invoiceNo}
            </Typography>
            <Typography component="p" data-testid="pay-total" sx={{ fontSize: "clamp(2.4rem, 1.9rem + 2.4vw, 3.1rem)", fontWeight: 750, letterSpacing: "-0.04em", lineHeight: 1.15, ...tabular }}>
              {taka(total)}
            </Typography>
            {discountTotal && discountTotal.gt(0) ? <Typography sx={{ fontSize: 13.5, color: ui.good }}>After {taka(discountTotal.toFixed(2))} discount</Typography> : null}
          </Box>
          <IconButton aria-label="Close" onClick={onClose} disabled={submitting}>
            <X size={20} />
          </IconButton>
        </Box>

        <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: { xs: 2, sm: 3 }, py: 2, display: "grid", gap: 3, alignItems: "start", gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "minmax(0, 1fr) 232px" } }}>
          <Box sx={{ display: "grid", gap: 1.5, minWidth: 0 }}>
            {effective.map((r, idx) => (
              <Box
                key={r.id}
                onFocusCapture={() => setActiveId(r.id)}
                sx={split ? { p: 1.5, borderRadius: "14px", border: `1px solid ${r.id === active.id ? ui.primary : ui.line}`, display: "grid", gap: 1.25 } : { display: "grid", gap: 1.5 }}
              >
                {split ? (
                  <Box sx={{ display: "flex", alignItems: "center", my: -0.5 }}>
                    <Typography sx={{ fontWeight: 700, fontSize: 14, flex: 1 }}>Payment {idx + 1}</Typography>
                    <IconButton aria-label={`Remove payment ${idx + 1}`} onClick={() => removeRow(r.id)} disabled={submitting}>
                      <X size={17} />
                    </IconButton>
                  </Box>
                ) : null}
                <Methods label={split ? `Method of payment ${idx + 1}` : "Payment method"} value={r.method} onChange={(m) => setMethod(r.id, m)} disabled={submitting} />
                <TextField
                  autoFocus={idx === 0 && !touch}
                  fullWidth
                  size="medium"
                  label={r.method === "CASH" ? "Cash received" : `${methodLabel(r.method)} amount`}
                  value={r.amount}
                  onChange={(e) => {
                    setKeying(null);
                    patch(r.id, { amount: e.target.value });
                  }}
                  onFocus={(e) => e.target.select()}
                  slotProps={{
                    htmlInput: { inputMode: touch && roomForPad ? "none" : "decimal", maxLength: 13, "aria-label": `Payment ${idx + 1} amount` },
                    input: { startAdornment: <InputAdornment position="start">৳</InputAdornment>, sx: { "& input": { fontSize: 22, fontWeight: 700, ...tabular } } },
                  }}
                />
                {r.method !== "CASH" ? (
                  <TextField
                    label="Reference (optional)"
                    placeholder="Transaction ID or last 4 digits"
                    value={r.reference}
                    onChange={(e) => patch(r.id, { reference: e.target.value })}
                    fullWidth
                    slotProps={{ htmlInput: { maxLength: 100, autoComplete: "off" } }}
                  />
                ) : null}
                {r.id === active.id && quick.length > 0 ? (
                  <Box role="group" aria-label="Quick cash" sx={{ display: "grid", gap: 0.75, gridTemplateColumns: "repeat(auto-fill, minmax(92px, 1fr))" }}>
                    {quick.map((q, i) => {
                      const on = r.amount === q;
                      return (
                        <ButtonBase
                          key={q}
                          type="button"
                          aria-pressed={on}
                          disabled={submitting}
                          onClick={() => {
                            setKeying(null);
                            patch(r.id, { amount: q });
                          }}
                          sx={{
                            minHeight: 46,
                            borderRadius: "11px",
                            fontWeight: 650,
                            fontSize: 15,
                            border: `1px solid ${on ? ui.primary : ui.line}`,
                            bgcolor: on ? ui.primarySoft : ui.surface,
                            color: on ? ui.primaryStrong : ui.text,
                            "&:hover": { borderColor: ui.primary },
                            "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: 2 },
                            ...tabular,
                          }}
                        >
                          {i === 0 ? "Exact" : taka(q)}
                        </ButtonBase>
                      );
                    })}
                  </Box>
                ) : null}
              </Box>
            ))}
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, ml: -1 }}>
              <Button size="small" onClick={addRow} disabled={submitting || rows.length >= MAX_ROWS} startIcon={<Plus size={16} />}>
                Split payment
              </Button>
              {canDiscount || storedOverLimit ? (
                <Button size="small" onClick={() => setDiscountOpen(true)} disabled={submitting} startIcon={<BadgePercent size={16} />}>
                  {discountText(discount.discount)}
                </Button>
              ) : null}
            </Box>
          </Box>
          <Box sx={{ display: { xs: "none", sm: "block" } }}>
            <Keypad onKey={pressKey} disabled={submitting} />
          </Box>
        </Box>

        <Box sx={{ px: { xs: 2, sm: 3 }, pt: 1.5, pb: 2.5, display: "grid", gap: 1.5, borderTop: `1px solid ${ui.line}` }}>
          <Box sx={{ display: "flex", gap: 2 }} aria-live="polite">
            <Stat label="Due" value={taka(preview.due)} tone={preview.due !== "0.00" ? "due" : undefined} />
            <Stat label="Received" value={taka(preview.paid)} />
            <Stat label="Change" value={taka(preview.change)} tone={preview.change !== "0.00" ? "change" : undefined} />
          </Box>
          {priced.error || preview.error ? (
            <Typography role="alert" sx={{ color: ui.bad, fontWeight: 600, fontSize: 14 }}>
              {priced.error ?? preview.error}
            </Typography>
          ) : null}
          {error ? <Alert severity="error">{error}</Alert> : null}
          <Button
            type="submit"
            variant="contained"
            size="large"
            disabled={submitting || !preview.ok || priced.error !== null}
            startIcon={submitting ? <CircularProgress size={18} sx={{ color: "inherit" }} /> : <Check size={20} />}
            sx={{ minHeight: 56, fontSize: 17, ...tabular }}
          >
            {submitting ? "Taking payment…" : preview.ok ? `Confirm ${taka(total)}` : preview.due !== "0.00" ? `${taka(preview.due)} still due` : "Check the amounts"}
          </Button>
        </Box>
      </Box>
      <DiscountDialog
        open={discountOpen}
        lines={lines}
        pricing={pricing}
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
  if (s.phase === "idle") return null;
  const printed = s.phase === "done" && s.outcome.status === "SUCCESS";
  const text = s.phase === "printing" ? "Printing…" : printed ? "Receipt printed" : "Receipt not printed";
  const color = s.phase === "printing" ? ui.muted : printed ? ui.good : ui.bad;
  return (
    <Typography role="status" sx={{ mt: 1.5, fontSize: 14, fontWeight: 600, color, display: "flex", alignItems: "center", justifyContent: "center", gap: 1 }}>
      {s.phase === "printing" ? <CircularProgress size={15} sx={{ color: "inherit" }} /> : printed ? <Check size={16} aria-hidden /> : null}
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

  // Manual print: a RECEIPT until one has reached paper (P4-R7), then reprints.
  // It also claims the auto-print slot, so a late status load can't auto-print a second RECEIPT (M1).
  const lastReceipt = task.lastJob ? { kind: task.lastJob.input.kind, status: task.lastJob.status } : null;
  const printReceipt = () => {
    const job = manualReceiptJob(order.id, order.paymentStatus === "PAID", lastReceipt);
    void start(job.input, { copies: job.copies, fallbackLines });
  };
  const receiptLabel = nextReceiptKind(lastReceipt) === "RECEIPT" ? "Print receipt" : "Reprint";
  const isPrinting = task.state.phase === "printing";

  return (
    <Box sx={{ px: { xs: 2, sm: 4 }, pt: 4, pb: 3, textAlign: "center" }}>
      <Box sx={{ width: 64, height: 64, mx: "auto", borderRadius: "50%", display: "grid", placeItems: "center", bgcolor: ui.goodSoft, color: ui.good }}>
        <CheckCircle2 size={34} aria-hidden />
      </Box>
      <Typography component="h2" sx={{ mt: 1.5, fontSize: 18, fontWeight: 700 }}>
        Payment complete
      </Typography>
      <Typography sx={{ fontSize: 14, color: ui.muted }}>
        {order.invoiceNo} · {order.payments.map((p) => methodLabel(p.method)).join(" + ")}
      </Typography>
      <Typography component="p" sx={{ mt: 3, fontSize: 15, fontWeight: 600, color: ui.muted }}>
        {hasChange ? "Give change" : "No change due"}
      </Typography>
      <Typography component="p" data-testid="pay-change" sx={{ fontSize: "clamp(3rem, 2.4rem + 3vw, 4rem)", fontWeight: 750, letterSpacing: "-0.045em", lineHeight: 1.1, color: hasChange ? ui.good : ui.text, ...tabular }}>
        {taka(changeAmount)}
      </Typography>
      <Typography sx={{ mt: 0.5, fontSize: 14, color: ui.muted, ...tabular }}>
        {taka(order.total)} total, {taka(order.paidAmount)} received
      </Typography>
      <PrintState task={task} />
      <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: 1, mt: 3 }}>
        <Button variant="outlined" size="large" onClick={printReceipt} disabled={isPrinting} startIcon={<Printer size={18} />} sx={{ minHeight: 54 }}>
          {receiptLabel}
        </Button>
        <Button autoFocus variant="contained" size="large" onClick={onClose} startIcon={<Plus size={19} />} sx={{ minHeight: 54 }}>
          New order
        </Button>
      </Box>
      <Button size="small" onClick={() => setReceipt(true)} sx={{ mt: 1 }}>
        View receipt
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
      <PrintFailedDialog task={task} what="The receipt" note="The payment is saved. Nothing needs to be redone." />
    </Box>
  );
}

/**
 * Take payment (F9): the total, Cash / Card / bKash / Nagad / Rocket, split
 * rows, quick cash and a number pad, live Due / Received / Change, optional final discount, then a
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
      maxWidth={shown ? "xs" : "sm"}
      fullWidth
      slotProps={{
        // The dialog has no title element: name it on the role="dialog" paper (a root aria-label names nothing).
        paper: { "aria-label": "Take payment", sx: { maxWidth: shown ? 440 : 680 } },
        transition: { onExited: props.onExited },
      }}
    >
      {shown ? <Done result={shown} settings={props.settings} printing={props.printing} onClose={props.onClose} /> : <PayForm {...props} onDone={setResult} onBusy={setBusy} />}
    </Dialog>
  );
}
