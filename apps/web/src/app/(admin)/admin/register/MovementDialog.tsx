"use client";

import { useState, type FormEvent } from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { ArrowDownToLine, ArrowUpFromLine } from "lucide-react";
import { recordCashMovementAction } from "@/app/(admin)/admin/register/actions";
import { newIdempotencyKey } from "@/components/pos/cart-store";
import { cashMovementInput } from "@/server/register/schemas";
import type { CashMovementResult } from "@/server/register/transactions";

type Props = {
  open: boolean;
  /** Shown in the title, e.g. "Counter 1". */
  registerName?: string;
  onClose: () => void;
  onDone: (result: CashMovementResult) => void;
  onError?: (message: string) => void;
};

const NETWORK_ERROR = "Couldn't reach the server. Try again — it is recorded only once.";

/**
 * Cash in (deposit, e.g. float top-up) or cash out (withdrawal, e.g. cash
 * taken to the bank) on the user's own open shift, with a reason. One request
 * key per opening, so a retry never records twice.
 */
export default function MovementDialog({ open, registerName, onClose, onDone, onError }: Props) {
  const [type, setType] = useState<"DEPOSIT" | "WITHDRAWAL">("DEPOSIT");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [key, setKey] = useState(newIdempotencyKey);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);

  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setType("DEPOSIT");
      setAmount("");
      setReason("");
      setKey(newIdempotencyKey());
      setErrors({});
      setError(null);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const input = { type, amount, reason, idempotencyKey: key };
    const parsed = cashMovementInput.safeParse(input);
    if (!parsed.success) {
      const fe: Record<string, string> = {};
      for (const i of parsed.error.issues) fe[String(i.path[0])] ??= i.message;
      setErrors(fe);
      return;
    }
    setErrors({});
    setError(null);
    setSaving(true);
    try {
      const res = await recordCashMovementAction(input);
      if (res.ok) onDone(res.data);
      else {
        setError(res.error);
        onError?.(res.error);
        setErrors(res.fieldErrors ?? {});
      }
    } catch {
      setError(NETWORK_ERROR);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={saving ? undefined : onClose}
      maxWidth="xs"
      fullWidth
      aria-labelledby="movement-title"
      slotProps={{ paper: { sx: { borderRadius: "22px" } } }}
    >
      <form onSubmit={submit} noValidate>
        <DialogTitle id="movement-title" sx={{ pb: 0.5 }}>
          Cash in / out
          {registerName ? (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {registerName}
            </Typography>
          ) : null}
        </DialogTitle>
        <DialogContent sx={{ display: "flex", flexDirection: "column", gap: 2, pt: "8px !important" }}>
          <ToggleButtonGroup
            exclusive
            fullWidth
            color="primary"
            value={type}
            onChange={(_, v: "DEPOSIT" | "WITHDRAWAL" | null) => v && setType(v)}
            aria-label="Movement type"
          >
            <ToggleButton value="DEPOSIT" sx={{ gap: 1, minHeight: 48, fontWeight: 700 }}>
              <ArrowDownToLine size={18} /> Cash in
            </ToggleButton>
            <ToggleButton value="WITHDRAWAL" sx={{ gap: 1, minHeight: 48, fontWeight: 700 }}>
              <ArrowUpFromLine size={18} /> Cash out
            </ToggleButton>
          </ToggleButtonGroup>
          <TextField
            autoFocus
            label="Amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
            placeholder="0"
            error={!!errors.amount}
            helperText={errors.amount ?? " "}
            slotProps={{
              htmlInput: { inputMode: "decimal", maxLength: 13 },
              input: { startAdornment: <InputAdornment position="start">৳</InputAdornment>, sx: { fontSize: 20, fontWeight: 700 } },
            }}
          />
          <TextField
            label="Reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={type === "DEPOSIT" ? "e.g. Float top-up" : "e.g. Cash sent to bank"}
            error={!!errors.reason}
            helperText={errors.reason ?? " "}
            slotProps={{ htmlInput: { maxLength: 500 } }}
          />
          {error ? <Alert severity="error">{error}</Alert> : null}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={saving}
            startIcon={saving ? <CircularProgress size={18} sx={{ color: "inherit" }} /> : null}
            sx={{ minHeight: 44 }}
          >
            {saving ? "Saving…" : type === "DEPOSIT" ? "Record cash in" : "Record cash out"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
