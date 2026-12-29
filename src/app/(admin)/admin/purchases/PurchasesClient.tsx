"use client";

import DateField from "@/components/ui/DateField";
import { PAGE_SIZE_OPTIONS } from "@/lib/page-size";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Alert from "@mui/material/Alert";
import Autocomplete from "@mui/material/Autocomplete";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Snackbar from "@mui/material/Snackbar";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TablePagination from "@mui/material/TablePagination";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import Decimal from "decimal.js";
import { Plus, Search, ShoppingBasket, Trash2, X } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import PageHeader from "@/components/admin/PageHeader";
import { paymentLabel } from "@/components/dashboard/chart-utils";
import { newIdempotencyKey } from "@/components/pos/cart-store";
import { formatBDT } from "@/lib/money";
import type { PurchaseList, PurchaseView } from "@/server/purchases/purchases";
import {
  createPurchaseInput,
  lineTotalOf,
  PURCHASE_MAX_LINES,
  PURCHASE_PAYMENT_METHODS,
  PURCHASE_UNITS,
  purchasesUrlParams,
  type PurchasesUrlState,
} from "@/server/purchases/schemas";
import { brand } from "@/theme/theme";
import { createPurchaseAction, deletePurchaseAction } from "./actions";

type Suggestion = { name: string; unit: string; unitPrice: string };
type Line = { name: string; quantity: string; unit: string; unitPrice: string };
const emptyLine = (): Line => ({ name: "", quantity: "", unit: "kg", unitPrice: "" });

const lineTotal = (l: Line): Decimal => {
  try {
    const q = new Decimal(l.quantity || 0);
    const p = new Decimal(l.unitPrice || 0);
    return q.isNaN() || p.isNaN() ? new Decimal(0) : lineTotalOf(q, p);
  } catch {
    return new Decimal(0);
  }
};

const fmtDate = (ymd: string) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

/** Add-purchase dialog: a list of ingredient lines (name, quantity, unit, price) with a live total. */
function PurchaseDialog({
  today,
  suggestions,
  onClose,
  onSaved,
}: {
  today: string;
  suggestions: Suggestion[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [date, setDate] = useState(today);
  const [method, setMethod] = useState<(typeof PURCHASE_PAYMENT_METHODS)[number]>("CASH");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [key] = useState(newIdempotencyKey);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  const total = useMemo(() => lines.reduce((s, l) => s.plus(lineTotal(l)), new Decimal(0)), [lines]);
  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const byName = useMemo(() => new Map(suggestions.map((s) => [s.name.toLowerCase(), s])), [suggestions]);

  const pickName = (i: number, name: string) => {
    const known = byName.get(name.trim().toLowerCase());
    // A known item brings back its last unit and price (still editable).
    setLines((ls) => ls.map((l, k) => (k === i ? { ...l, name, ...(known && !l.unitPrice ? { unit: known.unit, unitPrice: known.unitPrice } : {}) } : l)));
  };

  const submit = () => {
    setError(undefined);
    const filled = lines.filter((l) => l.name.trim() || l.quantity || l.unitPrice);
    const input = { idempotencyKey: key, date, paymentMethod: method, note, items: filled };
    const parsed = createPurchaseInput.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = typeof issue.path[1] === "number" ? `Item ${issue.path[1] + 1}: ` : "";
      setError(`${where}${issue.message}`);
      return;
    }
    start(async () => {
      const res = await createPurchaseAction(input);
      if (res.ok) onSaved();
      else setError(res.fieldErrors ? Object.values(res.fieldErrors)[0] : res.error);
    });
  };

  return (
    <Dialog open onClose={pending ? undefined : onClose} maxWidth="md" fullWidth aria-labelledby="purchase-dialog-title">
      <DialogTitle id="purchase-dialog-title" sx={{ fontWeight: 700 }}>
        Add purchase
      </DialogTitle>
      <DialogContent sx={{ display: "grid", gap: 2.5, pt: "8px !important" }}>
        {error ? <Alert severity="error">{error}</Alert> : null}
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}>
          <DateField label="Date" value={date} onChange={setDate} disabled={pending} max={today} />
          <TextField select label="Paid by" value={method} onChange={(e) => setMethod(e.target.value as typeof method)} disabled={pending}>
            {PURCHASE_PAYMENT_METHODS.map((m) => (
              <MenuItem key={m} value={m}>
                {paymentLabel(m)}
              </MenuItem>
            ))}
          </TextField>
        </Box>

        <Box sx={{ display: "grid", gap: 1.5 }}>
          <Typography sx={{ fontWeight: 700 }}>Items bought</Typography>
          {lines.map((l, i) => (
            <Box
              key={i}
              sx={{ display: "grid", gap: 1, alignItems: "start", gridTemplateColumns: { xs: "1fr 1fr", md: "minmax(180px, 2.4fr) 1fr 1fr 1.2fr 1.2fr auto" } }}
            >
              <Autocomplete
                freeSolo
                options={suggestions.map((s) => s.name)}
                inputValue={l.name}
                onInputChange={(_, v, reason) => (reason === "reset" ? pickName(i, v) : setLine(i, { name: v }))}
                disabled={pending}
                sx={{ gridColumn: { xs: "1 / -1", md: "auto" } }}
                renderInput={(params) => <TextField {...params} label={`Item ${i + 1}`} placeholder="Onion, oil, chicken…" />}
              />
              <TextField
                label="Quantity"
                value={l.quantity}
                onChange={(e) => setLine(i, { quantity: e.target.value })}
                disabled={pending}
                slotProps={{ htmlInput: { inputMode: "decimal", "aria-label": `Quantity of item ${i + 1}` } }}
              />
              <TextField select label="Unit" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} disabled={pending}>
                {PURCHASE_UNITS.map((u) => (
                  <MenuItem key={u} value={u}>
                    {u}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                label={`Price per ${l.unit}`}
                value={l.unitPrice}
                onChange={(e) => setLine(i, { unitPrice: e.target.value })}
                disabled={pending}
                slotProps={{ input: { startAdornment: <InputAdornment position="start">৳</InputAdornment> }, htmlInput: { inputMode: "decimal" } }}
              />
              <TextField label="Line total" value={lineTotal(l).toFixed(2)} disabled slotProps={{ input: { startAdornment: <InputAdornment position="start">৳</InputAdornment> } }} />
              <IconButton
                aria-label={`Remove item ${i + 1}`}
                onClick={() => setLines((ls) => (ls.length === 1 ? [emptyLine()] : ls.filter((_, k) => k !== i)))}
                disabled={pending}
                sx={{ mt: 0.5 }}
              >
                <X size={18} />
              </IconButton>
            </Box>
          ))}
          <Box>
            <Button startIcon={<Plus size={16} />} onClick={() => setLines((ls) => [...ls, emptyLine()])} disabled={pending || lines.length >= PURCHASE_MAX_LINES}>
              Add another item
            </Button>
          </Box>
        </Box>

        <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} disabled={pending} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />

        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", p: 2, borderRadius: "14px", bgcolor: brand.cream }}>
          <Typography sx={{ fontWeight: 700 }}>Total</Typography>
          <Typography sx={{ fontWeight: 800, fontSize: 22, fontVariantNumeric: "tabular-nums" }}>{formatBDT(total)}</Typography>
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button variant="contained" onClick={submit} disabled={pending}>
          {pending ? "Saving…" : "Save purchase"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default function PurchasesClient({
  list,
  state,
  suggestions,
  today,
}: {
  list: PurchaseList;
  state: PurchasesUrlState;
  suggestions: Suggestion[];
  today: string;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [toDelete, setToDelete] = useState<PurchaseView | null>(null);
  const [deleting, startDelete] = useTransition();
  const [toast, setToast] = useState<string | null>(null);
  const [search, setSearch] = useState(state.search);

  const go = (patch: Partial<PurchasesUrlState>) => {
    const next = { ...state, page: 1, ...patch };
    const qs = new URLSearchParams(purchasesUrlParams(next)).toString();
    router.replace(qs ? `/admin/purchases?${qs}` : "/admin/purchases");
  };

  const confirmDelete = () => {
    if (!toDelete) return;
    startDelete(async () => {
      const res = await deletePurchaseAction({ id: toDelete.id });
      setToDelete(null);
      if (res.ok) {
        setToast("Purchase deleted");
        router.refresh();
      } else setToast(res.error);
    });
  };

  return (
    <Box sx={{ maxWidth: 1360 }}>
      <PageHeader
        overline="Money out"
        title="Purchases"
        description="Ingredients you buy for the shop — onion, oil, sauce, chicken and so on. Rent, salary, gas and other running costs go in Expenses."
        actions={
          <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => setAdding(true)}>
            Add purchase
          </Button>
        }
      />

      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, mb: 2, alignItems: "center" }}>
        <TextField
          size="small"
          placeholder="Search item or note"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && go({ search: search.trim() })}
          onBlur={() => search.trim() !== state.search && go({ search: search.trim() })}
          sx={{ minWidth: 260, bgcolor: "background.paper" }}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><Search size={16} /></InputAdornment> } }}
        />
        <DateField size="small" label="From" clearable fullWidth={false} value={state.from ?? ""} onChange={(v) => go({ from: v || null })} max={state.to ?? undefined} sx={{ bgcolor: "background.paper", width: 190 }} />
        <DateField size="small" label="To" clearable fullWidth={false} value={state.to ?? ""} onChange={(v) => go({ to: v || null })} min={state.from ?? undefined} sx={{ bgcolor: "background.paper", width: 190 }} />
        {state.search || state.from || state.to ? (
          <Button
            onClick={() => {
              setSearch("");
              go({ search: "", from: null, to: null });
            }}
          >
            Clear filters
          </Button>
        ) : null}
      </Box>

      <Box sx={{ display: "grid", gap: 2, mb: 2, gridTemplateColumns: { xs: "1fr", md: "minmax(220px, 1fr) 2fr" } }}>
        <Paper variant="outlined" sx={{ p: 2.5, borderRadius: "14px" }}>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Total spent{state.from || state.to || state.search ? " (matching)" : ""}
          </Typography>
          <Typography sx={{ fontWeight: 800, fontSize: 28, fontVariantNumeric: "tabular-nums" }}>{formatBDT(list.totalAmount)}</Typography>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {list.total} {list.total === 1 ? "purchase" : "purchases"}
          </Typography>
        </Paper>
        <Paper variant="outlined" sx={{ p: 2.5, borderRadius: "14px" }}>
          <Typography variant="body2" sx={{ color: "text.secondary", mb: 1 }}>
            Most spent on
          </Typography>
          {list.topItems.length === 0 ? (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Nothing yet.
            </Typography>
          ) : (
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
              {list.topItems.map((t) => (
                <Box key={`${t.name}|${t.unit}`} sx={{ px: 1.5, py: 0.75, borderRadius: "10px", bgcolor: brand.cream }}>
                  <Typography sx={{ fontWeight: 700, fontSize: 14 }}>{t.name}</Typography>
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    {t.quantity} {t.unit} · {formatBDT(t.amount)}
                  </Typography>
                </Box>
              ))}
            </Box>
          )}
        </Paper>
      </Box>

      <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: "14px", overflowX: "auto" }}>
        <Table size="small" aria-label="Purchases">
          <TableHead>
            <TableRow>
              {["Date", "Items", "Paid by", "Total", "Added by", ""].map((h, i) => (
                <TableCell
                  key={i}
                  align={h === "Total" ? "right" : "left"}
                  sx={{ bgcolor: brand.creamDeep, color: "text.secondary", fontWeight: 700, fontSize: 12, letterSpacing: "0.08em", textTransform: "uppercase", whiteSpace: "nowrap" }}
                >
                  {h}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {list.rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} sx={{ py: 6, textAlign: "center", border: 0 }}>
                  <Box sx={{ display: "grid", justifyItems: "center", gap: 1 }}>
                    <ShoppingBasket size={40} color={brand.muted} aria-hidden />
                    <Typography sx={{ fontWeight: 700 }}>No purchases yet</Typography>
                    <Typography variant="body2" sx={{ color: "text.secondary" }}>
                      Press “Add purchase” and list what you bought.
                    </Typography>
                  </Box>
                </TableCell>
              </TableRow>
            ) : (
              list.rows.map((p) => (
                <TableRow key={p.id} hover>
                  <TableCell sx={{ whiteSpace: "nowrap", verticalAlign: "top" }}>{fmtDate(p.date)}</TableCell>
                  <TableCell sx={{ minWidth: 320 }}>
                    {p.items.map((i) => (
                      <Typography key={i.id} variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
                        <strong>{i.name}</strong> — {i.quantity} {i.unit} × {formatBDT(i.unitPrice)} = {formatBDT(i.lineTotal)}
                      </Typography>
                    ))}
                    {p.note ? (
                      <Typography variant="caption" sx={{ color: "text.secondary", fontStyle: "italic" }}>
                        {p.note}
                      </Typography>
                    ) : null}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: "nowrap", verticalAlign: "top" }}>{paymentLabel(p.paymentMethod)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 800, whiteSpace: "nowrap", verticalAlign: "top", fontVariantNumeric: "tabular-nums" }}>
                    {formatBDT(p.total)}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: "nowrap", verticalAlign: "top" }}>{p.createdByName}</TableCell>
                  <TableCell align="right" sx={{ verticalAlign: "top" }}>
                    <IconButton aria-label={`Delete purchase #${p.id}`} onClick={() => setToDelete(p)} size="small">
                      <Trash2 size={17} />
                    </IconButton>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>
      {list.total > 0 ? (
        <TablePagination
          component="div"
          count={list.total}
          page={state.page - 1}
          rowsPerPage={state.pageSize}
          rowsPerPageOptions={PAGE_SIZE_OPTIONS}
          onPageChange={(_, p) => go({ page: p + 1 })}
          onRowsPerPageChange={(e) => go({ pageSize: Number(e.target.value) as PurchasesUrlState["pageSize"] })}
          labelRowsPerPage="Per page"
        />
      ) : null}

      {adding ? (
        <PurchaseDialog
          today={today}
          suggestions={suggestions}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            setToast("Purchase saved");
            router.refresh();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={toDelete !== null}
        title="Delete purchase?"
        message={toDelete ? `Purchase #${toDelete.id} of ${formatBDT(toDelete.total)} (${fmtDate(toDelete.date)}) will stop counting in the reports.` : ""}
        confirmLabel="Delete"
        tone="danger"
        loading={deleting}
        onConfirm={confirmDelete}
        onClose={() => setToDelete(null)}
      />
      <Snackbar open={toast !== null} autoHideDuration={3500} onClose={() => setToast(null)} message={toast ?? ""} />
    </Box>
  );
}
