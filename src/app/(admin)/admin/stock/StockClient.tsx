"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import Alert from "@mui/material/Alert";
import Autocomplete from "@mui/material/Autocomplete";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Drawer from "@mui/material/Drawer";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { AlertTriangle, Boxes, CircleSlash, History, PackageCheck, Plus } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import DataTable from "@/components/admin/DataTable";
import FilterBar from "@/components/admin/FilterBar";
import PageHeader from "@/components/admin/PageHeader";
import { newIdempotencyKey } from "@/components/pos/cart-store";
import Badge from "@/components/ui/Badge";
import DrawerHeader from "@/components/ui/DrawerHeader";
import EmptyState from "@/components/ui/EmptyState";
import SearchField from "@/components/ui/SearchField";
import Segmented from "@/components/ui/Segmented";
import StatTile, { StatGrid } from "@/components/ui/StatTile";
import { useToast } from "@/components/ui/Toast";
import { callAction } from "@/lib/call-action";
import type { StockAction } from "@/server/stock/schemas";
import { stockLevel, type StockLevel } from "@/server/stock/level";
import type { StockMovementRow, StockRow } from "@/server/stock/stock";
import { ui, type Tone, tabular } from "@/theme/tokens";
import { changeStockAction, listMovementsAction, setStockTrackingAction } from "./actions";

const LEVEL: Record<StockLevel, { label: string; tone: Tone }> = {
  ok: { label: "In stock", tone: "good" },
  low: { label: "Low", tone: "warn" },
  out: { label: "Sold out", tone: "bad" },
};

const ACTIONS: { value: StockAction; label: string; field: string; hint: string }[] = [
  { value: "RECEIVE", label: "Delivery", field: "How many came in", hint: "Added to what is there" },
  { value: "WASTE", label: "Waste", field: "How many were lost", hint: "Taken off, e.g. broken or expired" },
  { value: "COUNT", label: "Count", field: "How many are on the shelf", hint: "Replaces the number in the system" },
];

const MOVEMENT: Record<string, string> = { SALE: "Sold", RETURN: "Cancelled or taken off an order", RECEIVE: "Delivery", WASTE: "Waste", ADJUST: "Counted" };
const when = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Dhaka" });

const itemName = (r: StockRow) => (r.variant && r.variant.toLowerCase() !== "regular" ? `${r.product} (${r.variant})` : r.product);
const digits = (s: string) => s.replace(/\D/g, "").slice(0, 6);
const num = (s: string) => (s === "" ? Number.NaN : Number(s));

function useSubmit(onSaved: () => void) {
  const [saving, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const submit = (action: () => ReturnType<typeof changeStockAction>) =>
    start(async () => {
      const r = await callAction(action);
      if (r.ok) return onSaved();
      setErrors(r.fieldErrors ?? {});
      setError(r.fieldErrors && Object.keys(r.fieldErrors).length ? null : r.error);
    });
  return { saving, errors, error, submit };
}

function ChangeForm({ row, onClose, onSaved, onStop }: { row: StockRow; onClose: () => void; onSaved: () => void; onStop: () => void }) {
  const [action, setAction] = useState<StockAction>("RECEIVE");
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [lowAt, setLowAt] = useState(String(row.lowStockAt));
  // One key per form: a retry after a lost connection isn't counted twice.
  const [idempotencyKey] = useState(newIdempotencyKey);
  const { saving, errors, error, submit } = useSubmit(onSaved);
  const a = ACTIONS.find((x) => x.value === action)!;
  const n = num(quantity);
  const after = Number.isNaN(n) ? null : action === "RECEIVE" ? row.quantity + n : action === "WASTE" ? row.quantity - n : n;
  const levelChanged = num(lowAt) !== row.lowStockAt;

  const save = (e: FormEvent) => {
    e.preventDefault();
    submit(async () => {
      if (levelChanged) {
        const r = await setStockTrackingAction({ variantId: row.variantId, trackStock: true, lowStockAt: num(lowAt) });
        if (!r.ok || quantity === "") return r;
      }
      return changeStockAction({ variantId: row.variantId, action, quantity: n, note: note || undefined, idempotencyKey });
    });
  };

  return (
    <Box component="form" onSubmit={save} noValidate>
      <DialogTitle>{itemName(row)}</DialogTitle>
      <DialogContent sx={{ display: "grid", gap: 2 }}>
        <Typography sx={{ color: ui.muted }}>{row.quantity} in stock now</Typography>
        {error ? <Alert severity="error">{error}</Alert> : null}
        <Segmented fullWidth ariaLabel="What happened" value={action} onChange={setAction} options={ACTIONS} />
        <TextField autoFocus label={a.field} value={quantity} onChange={(e) => setQuantity(digits(e.target.value))} error={!!errors.quantity} helperText={errors.quantity ?? (after === null ? a.hint : `${after} in stock afterwards`)} slotProps={{ htmlInput: { inputMode: "numeric" } }} />
        <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} error={!!errors.note} helperText={errors.note} slotProps={{ htmlInput: { maxLength: 200 } }} />
        <TextField label="Warn when this many or fewer are left" value={lowAt} onChange={(e) => setLowAt(digits(e.target.value))} error={!!errors.lowStockAt} helperText={errors.lowStockAt} slotProps={{ htmlInput: { inputMode: "numeric" } }} />
      </DialogContent>
      <DialogActions>
        <Button color="inherit" onClick={onStop} disabled={saving} sx={{ mr: "auto", color: ui.muted }}>
          Stop counting
        </Button>
        <Button onClick={onClose} disabled={saving} color="inherit">
          Cancel
        </Button>
        <Button type="submit" variant="contained" disabled={saving || (quantity === "" && !levelChanged)}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </DialogActions>
    </Box>
  );
}

function StartForm({ rows, onClose, onSaved }: { rows: StockRow[]; onClose: () => void; onSaved: () => void }) {
  const [row, setRow] = useState<StockRow | null>(null);
  const [quantity, setQuantity] = useState("");
  const [lowAt, setLowAt] = useState("10");
  const [idempotencyKey] = useState(newIdempotencyKey);
  const { saving, errors, error, submit } = useSubmit(onSaved);
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!row) return;
    submit(async () => {
      const r = await setStockTrackingAction({ variantId: row.variantId, trackStock: true, lowStockAt: num(lowAt) });
      return r.ok ? changeStockAction({ variantId: row.variantId, action: "COUNT", quantity: num(quantity), idempotencyKey }) : r;
    });
  };
  return (
    <Box component="form" onSubmit={save} noValidate>
      <DialogTitle>Count an item</DialogTitle>
      <DialogContent sx={{ display: "grid", gap: 2, "&&": { pt: 1 } }}>
        <Typography sx={{ color: ui.muted }}>Best for things you buy and sell by the piece, such as bottled drinks. The till stops selling it at zero.</Typography>
        {error ? <Alert severity="error">{error}</Alert> : null}
        <Autocomplete
          options={rows}
          value={row}
          onChange={(_, v) => setRow(v)}
          groupBy={(r) => r.category}
          getOptionLabel={itemName}
          getOptionKey={(r) => r.variantId}
          isOptionEqualToValue={(a, b) => a.variantId === b.variantId}
          renderInput={(params) => <TextField {...params} autoFocus label="Item" />}
        />
        <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "1fr 1fr", alignItems: "start" }}>
          <TextField label="In stock now" value={quantity} onChange={(e) => setQuantity(digits(e.target.value))} error={!!errors.quantity} helperText={errors.quantity} slotProps={{ htmlInput: { inputMode: "numeric" } }} />
          <TextField label="Warn at" value={lowAt} onChange={(e) => setLowAt(digits(e.target.value))} error={!!errors.lowStockAt} helperText={errors.lowStockAt} slotProps={{ htmlInput: { inputMode: "numeric" } }} />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving} color="inherit">
          Cancel
        </Button>
        <Button type="submit" variant="contained" disabled={saving || !row || quantity === ""}>
          {saving ? "Saving…" : "Start counting"}
        </Button>
      </DialogActions>
    </Box>
  );
}

function Movements({ variantId }: { variantId: number }) {
  const [state, setState] = useState<{ rows: StockMovementRow[] | null; error: string | null }>({ rows: null, error: null });
  useEffect(() => {
    let alive = true;
    void callAction(() => listMovementsAction({ variantId })).then((r) => {
      if (alive) setState(r.ok ? { rows: r.data, error: null } : { rows: null, error: r.error });
    });
    return () => {
      alive = false;
    };
  }, [variantId]);
  if (state.error) return <Alert severity="error" sx={{ m: 2 }}>{state.error}</Alert>;
  if (!state.rows) {
    return (
      <Box role="status" aria-label="Loading history" sx={{ display: "grid", placeItems: "center", py: 8 }}>
        <CircularProgress size={28} />
      </Box>
    );
  }
  if (state.rows.length === 0) return <EmptyState icon={<History size={24} />} title="No changes yet" />;
  return (
    <Box component="ul" sx={{ listStyle: "none", m: 0, px: { xs: 2, sm: 2.5 }, py: 1, overflowY: "auto" }}>
      {state.rows.map((m) => (
        <Box component="li" key={m.id} sx={{ display: "flex", justifyContent: "space-between", gap: 2, py: 1.25, borderBottom: `1px solid ${ui.line}` }}>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontWeight: 600, fontSize: 14.5 }}>{MOVEMENT[m.type] ?? m.type}</Typography>
            <Typography sx={{ fontSize: 13.5, color: ui.muted }}>
              {when.format(new Date(m.createdAt))}
              {m.userName ? ` · ${m.userName}` : ""}
            </Typography>
            {m.note ? <Typography sx={{ fontSize: 13.5, overflowWrap: "anywhere" }}>{m.note}</Typography> : null}
          </Box>
          <Box sx={{ textAlign: "right", ...tabular }}>
            <Typography sx={{ fontWeight: 700, color: m.quantity > 0 ? ui.good : m.quantity < 0 ? ui.bad : ui.text }}>
              {m.quantity > 0 ? "+" : m.quantity < 0 ? "−" : ""}
              {Math.abs(m.quantity)}
            </Typography>
            <Typography sx={{ fontSize: 13.5, color: ui.muted }}>{m.balance} left</Typography>
          </Box>
        </Box>
      ))}
    </Box>
  );
}

type Show = "all" | "low";

/** Stock of items counted by the piece: what is left, deliveries, waste and counts. */
export default function StockClient({ rows }: { rows: StockRow[] }) {
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [change, setChange] = useState<StockRow | null>(null);
  const [starting, setStarting] = useState(false);
  const [stop, setStop] = useState<StockRow | null>(null);
  const [stopping, startStop] = useTransition();
  const [history, setHistory] = useState<StockRow | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const counted = rows.filter((r) => r.trackStock);
  const level = (l: StockLevel) => counted.filter((r) => stockLevel(r) === l).length;
  const q = query.trim().toLowerCase();
  const shown = counted.filter((r) => (show === "all" || stockLevel(r) !== "ok") && (!q || `${itemName(r)} ${r.category}`.toLowerCase().includes(q)));
  const saved = (message: string) => toast({ severity: "success", message });

  const openHistory = useRef((r: StockRow) => {
    setHistory(r);
    setHistoryOpen(true);
  });
  const columns = useMemo<ColumnDef<StockRow>[]>(
    () => [
      {
        id: "item",
        header: "Item",
        cell: ({ row }) => (
          <Box>
            <Box sx={{ fontWeight: 650 }}>{itemName(row.original)}</Box>
            <Box sx={{ fontSize: 13, fontWeight: 400, color: ui.muted }}>{row.original.category}</Box>
          </Box>
        ),
      },
      {
        id: "level",
        header: "Status",
        cell: ({ row }) => {
          const l = LEVEL[stockLevel(row.original)];
          return <Badge tone={l.tone}>{l.label}</Badge>;
        },
      },
      { id: "quantity", header: "In stock", meta: { align: "right" }, cell: ({ row }) => <strong>{row.original.quantity}</strong> },
      { id: "low", header: "Warn at", meta: { align: "right" }, cell: ({ row }) => row.original.lowStockAt },
      {
        id: "actions",
        header: "",
        meta: { align: "right", label: "" },
        cell: ({ row }) => (
          <Box sx={{ display: "inline-flex", gap: 0.5 }}>
            <Button size="small" startIcon={<History size={16} />} onClick={() => openHistory.current(row.original)} sx={{ color: ui.muted }}>
              History
            </Button>
            <Button size="small" variant="outlined" onClick={() => setChange(row.original)}>
              Update
            </Button>
          </Box>
        ),
      },
    ],
    [],
  );

  const startButton = (
    <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => setStarting(true)}>
      Count an item
    </Button>
  );

  return (
    <>
      <PageHeader title="Stock" description="Items you count by the piece. Every sale takes them off automatically, and cancelled orders put them back." actions={counted.length ? startButton : undefined} />
      {counted.length === 0 ? (
        <Box sx={{ borderRadius: "16px", border: `1px solid ${ui.line}`, bgcolor: ui.surface }}>
          <EmptyState icon={<Boxes size={24} />} title="Nothing is counted yet" hint="Start with bottled drinks or packed desserts: the till shows what is left and stops at zero." action={startButton} />
        </Box>
      ) : (
        <>
          <Box sx={{ mb: 2.5 }}>
            <StatGrid min={170}>
              <StatTile label="Counted items" value={counted.length} icon={<PackageCheck size={16} />} tone="primary" />
              <StatTile label="Running low" value={level("low")} icon={<AlertTriangle size={16} />} tone={level("low") ? "warn" : "neutral"} />
              <StatTile label="Sold out" value={level("out")} icon={<CircleSlash size={16} />} tone={level("out") ? "bad" : "neutral"} />
            </StatGrid>
          </Box>
          <FilterBar label="stock">
            <SearchField value={query} onChange={setQuery} placeholder="Search items" />
            <Segmented
              ariaLabel="Show"
              value={show}
              onChange={setShow}
              options={[
                { value: "all", label: "All" },
                { value: "low", label: "Low or sold out" },
              ]}
            />
          </FilterBar>
          <DataTable
            ariaLabel="Stock"
            columns={columns}
            data={shown}
            getRowId={(r) => String(r.variantId)}
            emptyState={<EmptyState icon={<PackageCheck size={24} />} title={q ? "No item matches" : "Nothing is running low"} />}
          />
        </>
      )}

      <Dialog open={change !== null} onClose={() => setChange(null)} maxWidth="xs" fullWidth>
        {change ? (
          <ChangeForm
            key={change.variantId}
            row={change}
            onClose={() => setChange(null)}
            onStop={() => {
              setStop(change);
              setChange(null);
            }}
            onSaved={() => {
              saved(`${itemName(change)} updated`);
              setChange(null);
            }}
          />
        ) : null}
      </Dialog>
      <Dialog open={starting} onClose={() => setStarting(false)} maxWidth="xs" fullWidth>
        {starting ? (
          <StartForm
            rows={rows.filter((r) => !r.trackStock)}
            onClose={() => setStarting(false)}
            onSaved={() => {
              setStarting(false);
              saved("Counting started");
            }}
          />
        ) : null}
      </Dialog>
      <Drawer anchor="right" open={historyOpen} onClose={() => setHistoryOpen(false)} slotProps={{ paper: { sx: { width: { xs: "100%", sm: 440 }, display: "flex", flexDirection: "column" } } }}>
        <DrawerHeader title={history ? itemName(history) : "History"} subtitle="Latest changes first" onClose={() => setHistoryOpen(false)} />
        {history && historyOpen ? <Movements key={history.variantId} variantId={history.variantId} /> : null}
      </Drawer>
      <ConfirmDialog
        open={stop !== null}
        title={`Stop counting ${stop ? itemName(stop) : ""}?`}
        message="The till sells it without a limit again. Its history is kept."
        confirmLabel="Stop counting"
        loading={stopping}
        onClose={() => setStop(null)}
        onConfirm={() =>
          startStop(async () => {
            if (!stop) return;
            const r = await callAction(() => setStockTrackingAction({ variantId: stop.variantId, trackStock: false, lowStockAt: stop.lowStockAt }));
            setStop(null);
            toast(r.ok ? { severity: "success", message: "Counting stopped" } : { severity: "error", message: r.error });
          })
        }
      />
    </>
  );
}
