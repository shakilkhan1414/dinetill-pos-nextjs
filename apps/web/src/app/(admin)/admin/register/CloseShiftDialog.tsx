"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Download, Minus, Plus } from "lucide-react";
import { closeShiftAction, expectedCashAction } from "@/app/(admin)/admin/register/actions";
import { newIdempotencyKey } from "@/components/pos/cart-store";
import { formatBDT } from "@/lib/money";
import { closeShiftInput, DENOMINATIONS, sumDenominations } from "@/server/register/schemas";
import type { CloseShiftResult } from "@/server/register/sessions";
import { brand } from "@/theme/theme";

export type ClosingSession = { id: number; registerName: string; userName?: string; openedAt: Date | string };

type Props = {
  open: boolean;
  session: ClosingSession | null;
  /** Live expected cash, shown as its own line to managers. */
  expectedBalance?: string;
  /** Link to the PDF report, when the user may download it. */
  pdfHref?: (sessionId: number) => string;
  onClose: () => void;
  onClosed: (result: CloseShiftResult) => void;
  /** Called with the server message when the close fails (e.g. "already closed"). */
  onError?: (message: string) => void;
};

const NETWORK_ERROR = "Couldn't reach the server. Check the connection and try again — the day is closed only once.";
const timeFmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" });

/** Signed difference with its meaning: short (red), over (saffron) or balanced (green). */
export function DifferenceText({ value, size = 15 }: { value: string; size?: number }) {
  const n = Number(value);
  const label = n < 0 ? "short" : n > 0 ? "over" : "balanced";
  const color = n < 0 ? brand.redDark : n > 0 ? "#9A6A12" : "#2E6B2A";
  return (
    <Typography component="span" sx={{ color, fontWeight: 800, fontSize: size, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
      {n > 0 ? "+" : ""}
      {formatBDT(value)} <Box component="span" sx={{ fontWeight: 600, fontSize: "0.85em" }}>({label})</Box>
    </Typography>
  );
}

/**
 * Close a shift: the counted cash starts as the expected cash; change it by
 * counting with the denomination helper or typing the total, confirm, then see expected vs counted and the difference. One
 * request key per opening, so a retry after a timeout never closes twice.
 */
export default function CloseShiftDialog({ open, session, expectedBalance, pdfHref, onClose, onClosed, onError }: Props) {
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [manual, setManual] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [key, setKey] = useState(newIdempotencyKey);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [result, setResult] = useState<CloseShiftResult | null>(null);
  // undefined while loading; null when it could not be loaded.
  const [prefill, setPrefill] = useState<string | null | undefined>(undefined);
  const [wasOpen, setWasOpen] = useState(open);

  // Fresh state (and a fresh request key) each time the dialog opens.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setCounts({});
      setManual(null);
      setNote("");
      setKey(newIdempotencyKey());
      setConfirming(false);
      setError(null);
      setFieldError(null);
      setResult(null);
      setPrefill(undefined);
    }
  }

  const sessionId = session?.id;
  useEffect(() => {
    if (!open || sessionId === undefined) return;
    let alive = true;
    expectedCashAction({ sessionId })
      .then((res) => {
        if (alive) setPrefill(res.ok ? res.data : null);
      })
      .catch(() => {
        if (alive) setPrefill(null);
      });
    return () => {
      alive = false;
    };
  }, [open, sessionId]);

  const fromNotes = sumDenominations(counts);
  const hasNotes = Object.values(counts).some((n) => Number(n) > 0);
  // A negative expected amount can't be counted: leave the field empty then.
  const usePrefill = manual === null && !hasNotes && !!prefill && Number(prefill) >= 0;
  const counted = manual ?? (usePrefill ? prefill : fromNotes);

  const bump = (d: number, by: number) => {
    setManual(null);
    setCounts((c) => {
      const n = Math.max(0, (Number(c[d]) || 0) + by);
      return { ...c, [d]: n === 0 ? "" : String(n) };
    });
  };

  function ask(e: FormEvent) {
    e.preventDefault();
    if (!session) return;
    const parsed = closeShiftInput.safeParse({ sessionId: session.id, countedBalance: counted, note, idempotencyKey: key });
    if (!parsed.success) {
      setFieldError(parsed.error.issues.find((i) => i.path[0] === "countedBalance")?.message ?? parsed.error.issues[0].message);
      return;
    }
    setFieldError(null);
    setConfirming(true);
  }

  async function submit() {
    if (!session || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await closeShiftAction({ sessionId: session.id, countedBalance: counted, note, idempotencyKey: key });
      if (res.ok) {
        setResult(res.data);
        onClosed(res.data);
      } else {
        setError(res.error);
        setConfirming(false);
        onError?.(res.error);
      }
    } catch {
      setError(NETWORK_ERROR);
      setConfirming(false);
    } finally {
      setSaving(false);
    }
  }

  const row = (label: string, value: ReactNode, strong = false) => (
    <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 2, py: 0.75 }}>
      <Typography sx={{ color: "text.secondary", fontWeight: strong ? 700 : 500 }}>{label}</Typography>
      <Box sx={{ fontWeight: strong ? 800 : 600, fontVariantNumeric: "tabular-nums" }}>{value}</Box>
    </Box>
  );

  return (
    <Dialog
      open={open}
      onClose={saving ? undefined : onClose}
      maxWidth="sm"
      fullWidth
      aria-labelledby="close-shift-title"
      slotProps={{ paper: { sx: { borderRadius: "22px" } } }}
    >
      <DialogTitle id="close-shift-title" sx={{ pb: 0.5 }}>
        {result ? "Day closed" : "End day"}
        {session ? (
          <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.25 }}>
            {session.registerName}
            {session.userName ? ` · ${session.userName}` : ""} · opened {timeFmt.format(new Date(session.openedAt))}
          </Typography>
        ) : null}
      </DialogTitle>

      {result ? (
        <>
          <DialogContent>
            <Box sx={{ border: 1, borderColor: "divider", borderRadius: "16px", px: 2, py: 1, mb: 2 }}>
              {row("Opening cash", formatBDT(result.session.openingBalance))}
              {row("Expected in drawer", formatBDT(result.session.expectedBalance))}
              {row("Counted", formatBDT(result.session.countedBalance ?? "0"))}
              <Box sx={{ borderTop: 1, borderColor: "divider", mt: 0.5 }} />
              {row("Difference", <DifferenceText value={result.session.difference ?? "0"} size={17} />, true)}
            </Box>
            {result.unpaidOrders.length > 0 ? (
              <Alert severity="warning" sx={{ borderRadius: "14px" }}>
                {result.unpaidOrders.length === 1 ? "1 order is" : `${result.unpaidOrders.length} orders are`} still open and unpaid:{" "}
                {result.unpaidOrders
                  .slice(0, 8)
                  .map((o) => `${o.invoiceNo} (${formatBDT(o.total)})`)
                  .join(", ")}
                {result.unpaidOrders.length > 8 ? "…" : ""}. Take payment tomorrow or cancel them.
              </Alert>
            ) : null}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2.5 }}>
            {pdfHref ? (
              <Button href={pdfHref(result.session.id)} download variant="outlined" startIcon={<Download size={18} />}>
                Download PDF
              </Button>
            ) : null}
            <Button variant="contained" onClick={onClose} sx={{ minHeight: 44 }}>
              Done
            </Button>
          </DialogActions>
        </>
      ) : (
        <Box component="form" onSubmit={ask} noValidate>
          <DialogContent sx={{ pt: 1 }}>
            <Typography variant="overline" sx={{ color: "text.secondary" }}>
              Count the drawer
            </Typography>
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, columnGap: 2, rowGap: 0.75, mb: 2 }}>
              {DENOMINATIONS.map((d) => {
                const n = Number(counts[d]) || 0;
                return (
                  <Box key={d} sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
                    <Typography sx={{ width: 64, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>৳{d}</Typography>
                    <IconButton size="small" aria-label={`One less ৳${d}`} onClick={() => bump(d, -1)} disabled={n === 0}>
                      <Minus size={16} />
                    </IconButton>
                    <TextField
                      size="small"
                      value={counts[d] ?? ""}
                      onChange={(e) => {
                        setManual(null);
                        const v = e.target.value.replace(/\D/g, "").slice(0, 5);
                        setCounts((c) => ({ ...c, [d]: v }));
                      }}
                      placeholder="0"
                      slotProps={{ htmlInput: { inputMode: "numeric", "aria-label": `Number of ৳${d}`, style: { textAlign: "center" } } }}
                      sx={{ width: 68 }}
                    />
                    <IconButton size="small" aria-label={`One more ৳${d}`} onClick={() => bump(d, 1)}>
                      <Plus size={16} />
                    </IconButton>
                    <Typography variant="body2" sx={{ ml: "auto", color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
                      {n > 0 ? formatBDT(d * n) : ""}
                    </Typography>
                  </Box>
                );
              })}
            </Box>
            <TextField
              fullWidth
              label="Counted cash"
              value={counted === "0.00" && manual === null ? "" : counted}
              onChange={(e) => setManual(e.target.value.replace(/[^\d.]/g, ""))}
              placeholder="0"
              error={!!fieldError}
              helperText={
                fieldError ??
                (manual !== null
                  ? "Typed total (overrides the notes)"
                  : usePrefill
                    ? "Expected cash — change it if the drawer differs"
                    : "Filled from the notes above — or type the total")
              }
              slotProps={{
                htmlInput: { inputMode: "decimal", maxLength: 13 },
                input: { startAdornment: <InputAdornment position="start">৳</InputAdornment>, sx: { fontSize: 22, fontWeight: 800 } },
              }}
            />
            {expectedBalance !== undefined ? (
              <Typography variant="body2" sx={{ mt: 1, color: "text.secondary" }}>
                Expected in drawer now: <b>{formatBDT(expectedBalance)}</b>
              </Typography>
            ) : null}
            <TextField
              fullWidth
              label="Note (optional)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              multiline
              minRows={2}
              sx={{ mt: 2 }}
              slotProps={{ htmlInput: { maxLength: 500 } }}
            />
            {confirming ? (
              <Alert severity="info" sx={{ mt: 2, borderRadius: "14px" }}>
                End the day with <b>{formatBDT(counted || "0")}</b> counted? This can&apos;t be undone.
              </Alert>
            ) : null}
            {error ? (
              <Alert severity="error" sx={{ mt: 2, borderRadius: "14px" }}>
                {error}
              </Alert>
            ) : null}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2.5 }}>
            <Button onClick={confirming ? () => setConfirming(false) : onClose} disabled={saving}>
              {confirming ? "Back" : "Cancel"}
            </Button>
            {confirming ? (
              <Button
                variant="contained"
                onClick={submit}
                disabled={saving}
                startIcon={saving ? <CircularProgress size={18} sx={{ color: "inherit" }} /> : null}
                sx={{ minHeight: 44 }}
              >
                {saving ? "Closing…" : "Yes, end day"}
              </Button>
            ) : (
              <Button type="submit" variant="contained" disabled={prefill === undefined} sx={{ minHeight: 44 }}>
                End day
              </Button>
            )}
          </DialogActions>
        </Box>
      )}
    </Dialog>
  );
}
