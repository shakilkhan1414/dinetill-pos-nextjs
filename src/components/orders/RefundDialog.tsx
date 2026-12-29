"use client";

import { useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Minus, Plus, Undo2 } from "lucide-react";
import { refundOrderAction } from "@/app/(admin)/admin/orders/actions";
import { paymentLabel } from "@/components/dashboard/chart-utils";
import { newIdempotencyKey } from "@/components/pos/cart-store";
import PrintFailedDialog from "@/components/pos/PrintFailedDialog";
import { usePrintTask, type Printing } from "@/components/pos/use-printing";
import { formatBDT } from "@/lib/money";
import type { OrderDetail } from "@/server/orders/queries";
import type { RefundMethod } from "@/server/orders/refund-math";
import { brand } from "@/theme/theme";
import {
  buildRefundInput,
  initialRefundForm,
  isEverything,
  refundEverything,
  refundFormErrors,
  refundMethodOptions,
  refundPreview,
  setQuantity,
  type RefundFormState,
} from "./refund-form";

const SERVER_UNREACHABLE = "Couldn't reach the server. Please try again.";

export type RefundDialogProps = {
  /** The order to refund; keep the last one while the dialog closes. */
  order: OrderDetail | null;
  open: boolean;
  printing: Printing;
  onClose: () => void;
  /** After a successful refund, with the refreshed order detail and the refunded amount. */
  onRefunded: (order: OrderDetail, amount: string) => void;
  /** After the slip's print attempt ended (its job status is final). */
  onSlipPrinted?: () => void;
  /** The server could not be reached: the refund may or may not exist, so re-fetch the order. */
  onStale?: () => void;
};

/**
 * Refund items of a paid order: remaining-quantity steppers, "Refund
 * everything", method (the order's methods with money left), reason, return
 * to stock and a live amount preview. One idempotency key per refund attempt:
 * reused on retry, and kept when the dialog is closed and reopened for the same
 * order after a failed attempt (e.g. the server was unreachable but the refund
 * went through), so a second try can never refund twice. On success the refund slip prints
 * (REFUND job); a failed slip shows the usual "Print failed" dialog.
 */
export default function RefundDialog({ order, open, printing, onClose, onRefunded, onSlipPrinted, onStale }: RefundDialogProps) {
  const slip = usePrintTask(printing);
  const [busy, setBusy] = useState(false);
  // The key of an attempt that did not succeed, per order; cleared on success.
  const [pending, setPending] = useState<{ orderId: number; key: string } | null>(null);

  return (
    <>
      <Dialog
        open={open && order !== null}
        onClose={busy ? undefined : onClose}
        maxWidth="sm"
        fullWidth
        slotProps={{ paper: { sx: { borderRadius: "20px" } } }}
      >
        {order ? (
          <RefundForm
            order={order}
            idempotencyKey={pending?.orderId === order.id ? pending.key : undefined}
            onFailed={(key, unreachable) => {
              setPending({ orderId: order.id, key });
              if (unreachable) onStale?.();
            }}
            busy={busy}
            setBusy={setBusy}
            onClose={onClose}
            onDone={(detail, refundId, amount) => {
              setPending(null);
              onRefunded(detail, amount);
              void slip.start({ kind: "REFUND", refundId }, { copies: 1 }).then(() => onSlipPrinted?.());
            }}
          />
        ) : null}
      </Dialog>
      <PrintFailedDialog task={slip} what="The refund slip" note="The refund is saved — nothing about it changes if the slip doesn't print." />
    </>
  );
}

/** The dialog body; mounted per opening, so its form state starts fresh each time. */
function RefundForm({
  order,
  idempotencyKey,
  onFailed,
  busy,
  setBusy,
  onClose,
  onDone,
}: {
  order: OrderDetail;
  /** Key of an earlier failed attempt on this order (reused), else a new one is made. */
  idempotencyKey?: string;
  onFailed: (key: string, unreachable: boolean) => void;
  busy: boolean;
  setBusy: (b: boolean) => void;
  onClose: () => void;
  onDone: (order: OrderDetail, refundId: number, amount: string) => void;
}) {
  const [key] = useState(() => idempotencyKey ?? newIdempotencyKey());
  const [form, setForm] = useState<RefundFormState>(() => initialRefundForm(order));
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverFields, setServerFields] = useState<Record<string, string>>({});

  const preview = refundPreview(order, form);
  const errors = touched ? { ...refundFormErrors(order, form), ...serverFields } : serverFields;
  const methods = refundMethodOptions(order, preview?.total ?? (Number(order.total) === 0 ? "0.00" : undefined));
  const everything = isEverything(order, form);

  const update = (next: RefundFormState) => {
    setForm(next);
    setServerFields({});
  };

  const submit = async () => {
    setTouched(true);
    if (Object.keys(refundFormErrors(order, form)).length > 0) return;
    setBusy(true);
    setServerError(null);
    let res: Awaited<ReturnType<typeof refundOrderAction>>;
    let unreachable = false;
    try {
      res = await refundOrderAction(buildRefundInput(order, form, key));
    } catch {
      unreachable = true;
      res = { ok: false, error: SERVER_UNREACHABLE };
    }
    setBusy(false);
    if (!res.ok) {
      onFailed(key, unreachable);
      setServerError(res.error);
      setServerFields(res.fieldErrors ?? {});
      return;
    }
    onDone(res.data.order, res.data.refund.id, res.data.refund.amount);
    onClose();
  };

  return (
    <>
      <DialogTitle sx={{ fontFamily: "var(--font-display), Georgia, serif", fontSize: 24, pb: 0.5 }}>Refund {order.invoiceNo}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
          Total {formatBDT(order.total)}
          {Number(order.refundedAmount) > 0 ? ` · already refunded ${formatBDT(order.refundedAmount)}` : ""}. Amounts are what the
          customer actually paid per item (discounts and tax included).
        </Typography>

        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 1 }}>
          <Typography variant="overline" sx={{ color: "text.secondary", fontWeight: 800, letterSpacing: "0.1em" }}>
            Items to refund
          </Typography>
          <Button size="small" onClick={() => update(refundEverything(order, form))} disabled={busy || everything}>
            Refund everything
          </Button>
        </Box>
        <Box
          component="ul"
          aria-label="Items to refund"
          sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1, border: 1, borderColor: errors.items ? "error.main" : "divider", borderRadius: "14px", px: 1.5, py: 1 }}
        >
          {order.refundable.map((l) => {
            const q = form.quantities[l.orderItemId] ?? 0;
            const amount = preview?.perItem[l.orderItemId];
            const label = `${l.name} (${l.variant})`;
            return (
              <Box component="li" key={l.orderItemId} sx={{ display: "flex", alignItems: "center", gap: 1.5, py: 0.5 }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 700, lineHeight: 1.3 }}>
                    {l.name}{" "}
                    <Box component="span" sx={{ color: "text.secondary", fontWeight: 500 }}>
                      ({l.variant})
                    </Box>
                  </Typography>
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    {l.remainingQty} left · {formatBDT(l.unitRefund)} each
                  </Typography>
                </Box>
                <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                  <IconButton
                    aria-label={`One less ${label}`}
                    onClick={() => update(setQuantity(order, form, l.orderItemId, q - 1))}
                    disabled={busy || q === 0}
                    sx={{ width: 44, height: 44, border: 1, borderColor: "divider" }}
                  >
                    <Minus size={18} />
                  </IconButton>
                  <Typography
                    aria-label={`Refund quantity for ${label}`}
                    aria-live="polite"
                    sx={{ minWidth: 28, textAlign: "center", fontWeight: 800, fontSize: 18, fontVariantNumeric: "tabular-nums" }}
                  >
                    {q}
                  </Typography>
                  <IconButton
                    aria-label={`One more ${label}`}
                    onClick={() => update(setQuantity(order, form, l.orderItemId, q + 1))}
                    disabled={busy || q >= l.remainingQty}
                    sx={{ width: 44, height: 44, border: 1, borderColor: "divider" }}
                  >
                    <Plus size={18} />
                  </IconButton>
                </Box>
                <Typography sx={{ minWidth: 84, textAlign: "right", fontWeight: 700, fontVariantNumeric: "tabular-nums", color: amount ? brand.redDark : "text.disabled" }}>
                  {amount ? formatBDT(amount) : "—"}
                </Typography>
              </Box>
            );
          })}
        </Box>
        {errors.items ? (
          <Typography variant="caption" role="alert" sx={{ color: "error.main", display: "block", mt: 0.5, ml: 1.5 }}>
            {errors.items}
          </Typography>
        ) : null}

        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2, mt: 2.5 }}>
          <TextField
            select
            label="Refund by"
            value={form.method}
            onChange={(e) => update({ ...form, method: e.target.value as RefundMethod })}
            disabled={busy}
            error={!!errors.method}
            helperText={errors.method ?? (methods.length === 0 ? "Nothing left to refund by any method" : " ")}
          >
            {methods.map((m) => (
              <MenuItem key={m.method} value={m.method}>
                {paymentLabel(m.method)} · up to {formatBDT(m.remaining)}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label="Reason"
            placeholder="e.g. wrong item served"
            value={form.reason}
            onChange={(e) => update({ ...form, reason: e.target.value })}
            disabled={busy}
            error={!!errors.reason}
            helperText={errors.reason ?? " "}
            slotProps={{ htmlInput: { maxLength: 500 } }}
          />
        </Box>
        <Box
          aria-live="polite"
          sx={{ mt: 2, p: 2, borderRadius: "14px", bgcolor: preview ? "#FBEDEA" : brand.cream, display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 2 }}
        >
          <Box>
            <Typography sx={{ fontWeight: 800 }}>Refund total</Typography>
            {preview?.isFinal ? (
              <Typography variant="caption" sx={{ color: "text.secondary" }}>
                Refunds everything left on this order.
              </Typography>
            ) : null}
          </Box>
          <Typography sx={{ fontWeight: 800, fontSize: 24, color: brand.redDark, fontVariantNumeric: "tabular-nums" }}>
            {formatBDT(preview?.total ?? "0")}
          </Typography>
        </Box>
        {form.method === "CASH" && preview && Number(preview.total) > 0 ? (
          <Typography variant="body2" sx={{ color: "text.secondary", mt: 1 }}>
            Cash comes out of your open shift&apos;s drawer.
          </Typography>
        ) : null}
        {preview?.error && !errors.method && !errors.items ? (
          <Alert severity="warning" sx={{ mt: 1.5 }}>
            {preview.error}
          </Alert>
        ) : null}
        {serverError ? (
          <Alert severity="error" role="alert" sx={{ mt: 1.5 }}>
            {serverError}
          </Alert>
        ) : null}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
        <Button onClick={onClose} disabled={busy} sx={{ minHeight: 44 }}>
          Keep order
        </Button>
        <Button
          variant="contained"
          color="error"
          disabled={busy}
          onClick={() => void submit()}
          startIcon={busy ? <CircularProgress size={16} sx={{ color: "inherit" }} /> : <Undo2 size={16} />}
          sx={{ minHeight: 44 }}
        >
          {busy ? "Refunding…" : preview ? `Refund ${formatBDT(preview.total)}` : "Refund"}
        </Button>
      </DialogActions>
    </>
  );
}
