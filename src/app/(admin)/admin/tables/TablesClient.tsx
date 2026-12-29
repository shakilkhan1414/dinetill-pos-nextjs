"use client";

import { useState, useTransition, type FormEvent } from "react";
import Alert from "@mui/material/Alert";
import Autocomplete from "@mui/material/Autocomplete";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Armchair, Plus, Rows3, Trash2, Users } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import PageHeader from "@/components/admin/PageHeader";
import EmptyState from "@/components/ui/EmptyState";
import Panel from "@/components/ui/Panel";
import { useToast } from "@/components/ui/Toast";
import { callAction } from "@/lib/call-action";
import { formatBDT } from "@/lib/money";
import type { ActionResult } from "@/server/action";
import type { TableRow } from "@/server/tables/tables";
import { ui, tabular } from "@/theme/tokens";
import { createTableAction, createTablesAction, deleteTableAction, updateTableAction } from "./actions";

/** Digits only; "" while the field is empty. */
const digits = (s: string) => s.replace(/\D/g, "").slice(0, 4);
const num = (s: string) => (s === "" ? Number.NaN : Number(s));

function AreaField({ value, areas, onChange, error }: { value: string; areas: string[]; onChange: (v: string) => void; error?: string }) {
  return (
    <Autocomplete
      freeSolo
      options={areas}
      inputValue={value}
      onInputChange={(_, v) => onChange(v)}
      renderInput={(params) => <TextField {...params} label="Area" placeholder="Main hall" error={!!error} helperText={error ?? "e.g. Main hall, Rooftop"} />}
    />
  );
}

type FormProps = { areas: string[]; onClose: () => void; onSaved: (message: string) => void };

function useSave({ onSaved }: Pick<FormProps, "onSaved">) {
  const [saving, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const save = (action: () => Promise<ActionResult<void>>, message: string) =>
    start(async () => {
      const r = await callAction(action);
      if (r.ok) return onSaved(message);
      setErrors(r.fieldErrors ?? {});
      setError(r.fieldErrors && Object.keys(r.fieldErrors).length ? null : r.error);
    });
  return { saving, errors, error, save };
}

function TableForm({ table, areas, nextSort, onClose, onSaved, onDelete }: FormProps & { table: TableRow | null; nextSort: number; onDelete: (t: TableRow) => void }) {
  const [name, setName] = useState(table?.name ?? "");
  const [area, setArea] = useState(table?.area ?? areas[0] ?? "Main hall");
  const [seats, setSeats] = useState(String(table?.seats ?? 4));
  const [isActive, setActive] = useState(table?.isActive ?? true);
  const { saving, errors, error, save } = useSave({ onSaved });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const input = { name, area, seats: num(seats), sortOrder: table?.sortOrder ?? nextSort, isActive };
    save(() => (table ? updateTableAction({ id: table.id, ...input }) : createTableAction(input)), `Table ${name.trim()} saved`);
  };
  return (
    <Box component="form" onSubmit={submit} noValidate>
      <DialogTitle>{table ? `Table ${table.name}` : "Add a table"}</DialogTitle>
      <DialogContent sx={{ display: "grid", gap: 2, "&&": { pt: 1 } }}>
        {error ? <Alert severity="error">{error}</Alert> : null}
        <TextField autoFocus={!table} label="Name or number" value={name} onChange={(e) => setName(e.target.value)} error={!!errors.name} helperText={errors.name} slotProps={{ htmlInput: { maxLength: 20 } }} />
        <AreaField value={area} areas={areas} onChange={setArea} error={errors.area} />
        <TextField label="Seats" value={seats} onChange={(e) => setSeats(digits(e.target.value))} error={!!errors.seats} helperText={errors.seats} slotProps={{ htmlInput: { inputMode: "numeric" } }} />
        <FormControlLabel control={<Switch checked={isActive} onChange={(_, v) => setActive(v)} />} label="Show at the till" />
      </DialogContent>
      <DialogActions>
        {table ? (
          <Button color="error" startIcon={<Trash2 size={16} />} onClick={() => onDelete(table)} disabled={saving} sx={{ mr: "auto" }}>
            Delete
          </Button>
        ) : null}
        <Button onClick={onClose} disabled={saving} color="inherit">
          Cancel
        </Button>
        <Button type="submit" variant="contained" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </DialogActions>
    </Box>
  );
}

function BatchForm({ areas, onClose, onSaved }: FormProps) {
  const [area, setArea] = useState("");
  const [prefix, setPrefix] = useState("T");
  const [from, setFrom] = useState("1");
  const [count, setCount] = useState("10");
  const [seats, setSeats] = useState("4");
  const { saving, errors, error, save } = useSave({ onSaved });
  const last = num(from) + num(count) - 1;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save(() => createTablesAction({ area, prefix, from: num(from), count: num(count), seats: num(seats) }), `${count} tables added`);
  };
  const field = (label: string, value: string, set: (v: string) => void, key: string) => (
    <TextField label={label} value={value} onChange={(e) => set(digits(e.target.value))} error={!!errors[key]} helperText={errors[key]} slotProps={{ htmlInput: { inputMode: "numeric" } }} />
  );
  return (
    <Box component="form" onSubmit={submit} noValidate>
      <DialogTitle>Add several tables</DialogTitle>
      <DialogContent sx={{ display: "grid", gap: 2, "&&": { pt: 1 } }}>
        {error ? <Alert severity="error">{error}</Alert> : null}
        <AreaField value={area} areas={areas} onChange={setArea} error={errors.area} />
        <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "1fr 1fr" }}>
          <TextField label="Letters before the number" value={prefix} onChange={(e) => setPrefix(e.target.value)} error={!!errors.prefix} helperText={errors.prefix} slotProps={{ htmlInput: { maxLength: 12 } }} />
          {field("First number", from, setFrom, "from")}
          {field("How many", count, setCount, "count")}
          {field("Seats each", seats, setSeats, "seats")}
        </Box>
        {Number.isFinite(last) && last >= num(from) ? (
          <Typography role="status" sx={{ fontSize: 14, color: ui.muted }}>
            Creates {prefix.trim()}
            {from} to {prefix.trim()}
            {last}.
          </Typography>
        ) : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving} color="inherit">
          Cancel
        </Button>
        <Button type="submit" variant="contained" disabled={saving}>
          {saving ? "Adding…" : "Add tables"}
        </Button>
      </DialogActions>
    </Box>
  );
}

/** Floor plan: tables by area. Tap one to change it. */
export default function TablesClient({ tables }: { tables: TableRow[] }) {
  const toast = useToast();
  const [form, setForm] = useState<{ kind: "batch" } | { kind: "table"; table: TableRow | null } | null>(null);
  const [toDelete, setToDelete] = useState<TableRow | null>(null);
  const [deleting, startDelete] = useTransition();
  const areas = [...new Set(tables.map((t) => t.area))];
  const seats = tables.filter((t) => t.isActive).reduce((n, t) => n + t.seats, 0);
  const nextSort = Math.min(9999, tables.reduce((n, t) => Math.max(n, t.sortOrder), 0) + 1);
  const saved = (message: string) => {
    setForm(null);
    toast({ severity: "success", message });
  };
  const shared = { areas, onClose: () => setForm(null), onSaved: saved };

  return (
    <>
      <PageHeader
        title="Tables"
        description={tables.length ? `${tables.length} tables with ${seats} seats. They show on the till's floor plan.` : "Set up the floor so the till can show which tables are free."}
        actions={
          <>
            <Button variant="outlined" startIcon={<Rows3 size={18} />} onClick={() => setForm({ kind: "batch" })}>
              Add several
            </Button>
            <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => setForm({ kind: "table", table: null })}>
              Add table
            </Button>
          </>
        }
      />
      {tables.length === 0 ? (
        <Panel>
          <EmptyState icon={<Armchair size={24} />} title="No tables yet" hint="Add a whole room at once, then fine-tune names and seats." action={<Button variant="contained" onClick={() => setForm({ kind: "batch" })}>Add several tables</Button>} />
        </Panel>
      ) : (
        <Box sx={{ display: "grid", gap: 2 }}>
          {areas.map((area) => {
            const rows = tables.filter((t) => t.area === area);
            return (
              <Panel key={area} title={area} subtitle={`${rows.length} ${rows.length === 1 ? "table" : "tables"}, ${rows.reduce((n, t) => n + t.seats, 0)} seats`}>
                <Box sx={{ display: "grid", gap: 1.25, gridTemplateColumns: "repeat(auto-fill, minmax(138px, 1fr))" }}>
                  {rows.map((t) => (
                    <ButtonBase
                      key={t.id}
                      onClick={() => setForm({ kind: "table", table: t })}
                      aria-label={`Change table ${t.name}`}
                      sx={{
                        flexDirection: "column",
                        alignItems: "stretch",
                        textAlign: "left",
                        gap: 0.75,
                        p: 1.5,
                        minHeight: 92,
                        borderRadius: "14px",
                        border: `1px solid ${t.openOrders ? "transparent" : ui.line}`,
                        bgcolor: t.openOrders ? ui.accentSoft : t.isActive ? ui.surface : ui.sunken,
                        "&:hover": { borderColor: ui.primary },
                        "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: 2 },
                      }}
                    >
                      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1 }}>
                        <Typography component="span" noWrap sx={{ fontSize: 18, fontWeight: 700, color: t.isActive ? ui.text : ui.muted }}>
                          {t.name}
                        </Typography>
                        <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, fontSize: 13, color: ui.muted }}>
                          <Users size={14} aria-hidden />
                          {t.seats}
                        </Box>
                      </Box>
                      <Typography component="span" sx={{ mt: "auto", fontSize: 13.5, fontWeight: 550, color: t.openOrders ? ui.accentInk : ui.muted, ...tabular }}>
                        {!t.isActive ? "Hidden at the till" : t.openOrders ? `In use · ${formatBDT(t.openTotal)}` : "Free"}
                      </Typography>
                    </ButtonBase>
                  ))}
                </Box>
              </Panel>
            );
          })}
        </Box>
      )}
      <Dialog open={form !== null} onClose={() => setForm(null)} maxWidth="xs" fullWidth>
        {form?.kind === "batch" ? <BatchForm {...shared} /> : form ? <TableForm {...shared} table={form.table} nextSort={nextSort} onDelete={setToDelete} /> : null}
      </Dialog>
      <ConfirmDialog
        open={toDelete !== null}
        title={`Delete table ${toDelete?.name ?? ""}?`}
        message="Past orders keep the table's name. To take it off the till for a while, switch off “Show at the till” instead."
        confirmLabel="Delete"
        tone="danger"
        loading={deleting}
        onClose={() => setToDelete(null)}
        onConfirm={() =>
          startDelete(async () => {
            if (!toDelete) return;
            const r = await callAction(() => deleteTableAction({ id: toDelete.id }));
            setToDelete(null);
            if (r.ok) saved(`Table ${toDelete.name} deleted`);
            else toast({ severity: "error", message: r.error });
          })
        }
      />
    </>
  );
}
