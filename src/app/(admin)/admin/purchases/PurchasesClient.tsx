"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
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
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import Decimal from "decimal.js";
import { Plus, ShoppingBasket, Trash2, X } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import DateField from "@/components/ui/DateField";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import PageHeader from "@/components/admin/PageHeader";
import { paymentLabel } from "@/components/dashboard/chart-utils";
import { newIdempotencyKey } from "@/components/pos/cart-store";
import { formatBDT } from "@/lib/money";
import type { PurchaseList, PurchaseView } from "@/server/purchases/purchases";
import { createPurchaseInput, lineTotalOf, PURCHASE_MAX_LINES, PURCHASE_PAYMENT_METHODS, PURCHASE_UNITS, purchasesUrlParams, type PurchasesUrlState } from "@/server/purchases/schemas";
import { ui, tabular } from "@/theme/tokens";
import FilterBar from "@/components/admin/FilterBar";
import Pager from "@/components/admin/Pager";
import IconAction from "@/components/admin/IconAction";
import DataTable from "@/components/admin/DataTable";
import EmptyState from "@/components/ui/EmptyState";
import SearchField from "@/components/ui/SearchField";
import StatTile from "@/components/ui/StatTile";
import { useToast } from "@/components/ui/Toast";
import { callAction } from "@/lib/call-action";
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
      const res = await callAction(() => createPurchaseAction(input));
      if (res.ok) onSaved();
      else setError(res.fieldErrors ? Object.values(res.fieldErrors)[0] : res.error);
    });
  };

  return (
    <Dialog open onClose={pending ? undefined : onClose} maxWidth="md" fullWidth aria-labelledby="purchase-dialog-title">
      <DialogTitle id="purchase-dialog-title">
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

        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", p: 2, borderRadius: "14px", bgcolor: ui.sunken }}>
          <Typography sx={{ fontWeight: 700 }}>Total</Typography>
          <Typography sx={{ fontWeight: 700, fontSize: 24, fontVariantNumeric: "tabular-nums" }}>{formatBDT(total)}</Typography>
        </Box>
      </DialogContent>
      <DialogActions>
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
  const [navigating, startNav] = useTransition();
  const [adding, setAdding] = useState(false);
  const [toDelete, setToDelete] = useState<PurchaseView | null>(null);
  const [deleting, startDelete] = useTransition();
  const toast = useToast();
  const [search, setSearch] = useState(state.search);

  const go = (patch: Partial<PurchasesUrlState>) => {
    const next = { ...state, page: 1, ...patch };
    const qs = new URLSearchParams(purchasesUrlParams(next)).toString();
    startNav(() => router.replace(qs ? `/admin/purchases?${qs}` : "/admin/purchases", { scroll: false }));
  };
  // Debounce the search box into the URL.
  useEffect(() => {
    if (search.trim() === state.search) return;
    const t = setTimeout(() => go({ search: search.trim() }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `go` closes over the latest filter
  }, [search]);

  const confirmDelete = () => {
    if (!toDelete) return;
    startDelete(async () => {
      const res = await callAction(() => deletePurchaseAction({ id: toDelete.id }));
      setToDelete(null);
      if (res.ok) {
        toast({ severity: "success", message: "Purchase deleted" });
        router.refresh();
      } else toast({ severity: "error", message: res.error });
    });
  };

  const columns = useMemo<ColumnDef<PurchaseView>[]>(
    () => [
      { id: "date", header: "Date", cell: ({ row }) => <Box sx={{ whiteSpace: "nowrap", fontWeight: 650 }}>{fmtDate(row.original.date)}</Box> },
      {
        id: "items",
        header: "Items",
        meta: { label: "" },
        cell: ({ row }) => (
          <Box sx={{ width: "100%", textAlign: "left" }}>
            {row.original.items.map((i) => (
              <Box key={i.id} sx={{ ...tabular }}>
                <Box component="span" sx={{ fontWeight: 600 }}>
                  {i.name}
                </Box>{" "}
                <Box component="span" sx={{ color: ui.muted }}>
                  {i.quantity} {i.unit} × {formatBDT(i.unitPrice)}
                </Box>
              </Box>
            ))}
            {row.original.note ? <Box sx={{ mt: 0.25, fontSize: 13.5, color: ui.muted }}>{row.original.note}</Box> : null}
          </Box>
        ),
      },
      { id: "method", header: "Paid by", cell: ({ row }) => paymentLabel(row.original.paymentMethod) },
      { id: "by", header: "Added by", meta: { hideOnMobile: true }, cell: ({ row }) => row.original.createdByName },
      { id: "total", header: "Total", meta: { align: "right" }, cell: ({ row }) => <strong>{formatBDT(row.original.total)}</strong> },
      {
        id: "actions",
        header: "",
        meta: { align: "right", width: 64 },
        cell: ({ row }) => <IconAction title="Delete" label={`Delete purchase #${row.original.id}`} danger icon={<Trash2 size={17} />} onClick={() => setToDelete(row.original)} />,
      },
    ],
    [],
  );

  return (
    <>
      <PageHeader
        title="Purchases"
        description="Ingredients and supplies you buy. Rent, salary, gas and other running costs go in Expenses."
        actions={
          <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => setAdding(true)}>
            Add purchase
          </Button>
        }
      />

      <FilterBar label="purchases" loading={navigating}>
        <SearchField value={search} onChange={setSearch} placeholder="Item or note" />
        <DateField label="From" clearable value={state.from ?? ""} onChange={(v) => go({ from: v || null })} max={state.to ?? undefined} />
        <DateField label="To" clearable value={state.to ?? ""} onChange={(v) => go({ to: v || null })} min={state.from ?? undefined} />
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
      </FilterBar>

      <Box sx={{ display: "grid", gap: 1.75, mb: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(220px, 1fr) minmax(0, 2.4fr)" } }}>
        <StatTile label={state.from || state.to || state.search ? "Spent (matching)" : "Spent in total"} value={formatBDT(list.totalAmount)} caption={`${list.total} ${list.total === 1 ? "purchase" : "purchases"}`} icon={<ShoppingBasket size={16} />} tone="primary" />
        <Box sx={{ p: { xs: 1.75, sm: 2.25 }, borderRadius: "14px", border: `1px solid ${ui.line}`, bgcolor: ui.surface }}>
          <Typography sx={{ fontSize: 13.5, fontWeight: 550, color: ui.muted, mb: 1 }}>Most spent on</Typography>
          {list.topItems.length === 0 ? (
            <Typography sx={{ color: ui.muted }}>Nothing yet.</Typography>
          ) : (
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
              {list.topItems.map((t) => (
                <Box key={`${t.name}|${t.unit}`} sx={{ px: 1.5, py: 0.75, borderRadius: "10px", bgcolor: ui.sunken }}>
                  <Typography sx={{ fontWeight: 650, fontSize: 14 }}>{t.name}</Typography>
                  <Typography sx={{ fontSize: 13, color: ui.muted, ...tabular }}>
                    {t.quantity} {t.unit} · {formatBDT(t.amount)}
                  </Typography>
                </Box>
              ))}
            </Box>
          )}
        </Box>
      </Box>

      <DataTable
        ariaLabel="Purchases"
        columns={columns}
        data={list.rows}
        getRowId={(p) => String(p.id)}
        rowSx={() => ({ "& td": { verticalAlign: "top" } })}
        emptyState={
          <EmptyState
            icon={<ShoppingBasket size={24} />}
            title={state.search || state.from || state.to ? "No purchase matches" : "No purchases yet"}
            hint={state.search || state.from || state.to ? "Try another search or date." : "List what you bought for the kitchen and what it cost."}
          />
        }
      />
      <Pager total={list.total} page={state.page} pageSize={state.pageSize} onPage={(page) => go({ page })} onPageSize={(n) => go({ pageSize: n as PurchasesUrlState["pageSize"] })} />

      {adding ? (
        <PurchaseDialog
          today={today}
          suggestions={suggestions}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            toast({ severity: "success", message: "Purchase saved" });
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
    </>
  );
}
