"use client";

import { useState } from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Ban } from "lucide-react";
import { cancelOrderAction } from "@/app/(pos)/pos/actions";
import { formatBDT } from "@/lib/money";

const SERVER_UNREACHABLE = "Couldn't reach the server. Please try again.";

export type CancelOrderDialogProps = {
  /** The unpaid order to cancel; keep the last one while the dialog closes. */
  order: { id: number; invoiceNo: string; total: string } | null;
  open: boolean;
  onClose: () => void;
  /** After the order was cancelled. */
  onCancelled: () => void;
};

/**
 * Cancel an unpaid order from the back office: reason + "food was prepared"
 * (records the recipe ingredients as wastage). Reuses the POS
 * `cancelOrderAction` (`orders.cancel`).
 */
export default function CancelOrderDialog({ order, open, onClose, onCancelled }: CancelOrderDialogProps) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open && order !== null}
      onClose={busy ? undefined : onClose}
      maxWidth="xs"
      fullWidth
      slotProps={{ paper: { sx: { borderRadius: "20px" } } }}
    >
      {order ? <CancelForm order={order} busy={busy} setBusy={setBusy} onClose={onClose} onCancelled={onCancelled} /> : null}
    </Dialog>
  );
}

function CancelForm({
  order,
  busy,
  setBusy,
  onClose,
  onCancelled,
}: {
  order: NonNullable<CancelOrderDialogProps["order"]>;
  busy: boolean;
  setBusy: (b: boolean) => void;
  onClose: () => void;
  onCancelled: () => void;
}) {
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const invalid = reason.trim().length < 3;

  const submit = async () => {
    setTouched(true);
    if (invalid) return;
    setBusy(true);
    setError(null);
    let res: Awaited<ReturnType<typeof cancelOrderAction>>;
    try {
      res = await cancelOrderAction({ orderId: order.id, reason });
    } catch {
      res = { ok: false, error: SERVER_UNREACHABLE };
    }
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onCancelled();
    onClose();
  };

  return (
    <>
      <DialogTitle sx={{ fontFamily: "var(--font-display), Georgia, serif", fontSize: 24 }}>Cancel {order.invoiceNo}?</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
          This unpaid order ({formatBDT(order.total)}) leaves the open list. This is recorded with your name.
        </Typography>
        <TextField
          autoFocus
          fullWidth
          label="Reason"
          placeholder="e.g. customer left"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onBlur={() => setTouched(true)}
          disabled={busy}
          error={touched && invalid}
          helperText={touched && invalid ? "Reason must be at least 3 characters" : " "}
          slotProps={{ htmlInput: { maxLength: 500 } }}
        />
        {error ? (
          <Alert severity="error" role="alert" sx={{ mt: 1.5 }}>
            {error}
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
          startIcon={busy ? <CircularProgress size={16} sx={{ color: "inherit" }} /> : <Ban size={16} />}
          sx={{ minHeight: 44 }}
        >
          Cancel order
        </Button>
      </DialogActions>
    </>
  );
}
