"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { ListPlus, Pencil, Plus, Trash2, X } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import PageHeader from "@/components/admin/PageHeader";
import Badge from "@/components/ui/Badge";
import EmptyState from "@/components/ui/EmptyState";
import Panel from "@/components/ui/Panel";
import Segmented from "@/components/ui/Segmented";
import { useToast } from "@/components/ui/Toast";
import { callAction } from "@/lib/call-action";
import { formatBDT } from "@/lib/money";
import type { ModifierGroupRow } from "@/server/catalog/modifiers";
import { ui, tabular } from "@/theme/tokens";
import { createModifierGroupAction, deleteModifierGroupAction, updateModifierGroupAction } from "./actions";

type OptionDraft = { key: number; id?: number; name: string; price: string; isActive: boolean };

/** How many may be chosen, in words. */
export function ruleText(g: Pick<ModifierGroupRow, "minSelect" | "maxSelect">): string {
  if (g.minSelect === 0) return g.maxSelect === 1 ? "Optional, one at most" : `Optional, up to ${g.maxSelect}`;
  return g.minSelect === g.maxSelect ? `Must choose ${g.minSelect}` : `Must choose ${g.minSelect} to ${g.maxSelect}`;
}

function GroupForm({ group, nextSort, onClose, onSaved }: { group: ModifierGroupRow | null; nextSort: number; onClose: () => void; onSaved: (name: string) => void }) {
  const [name, setName] = useState(group?.name ?? "");
  const [required, setRequired] = useState((group?.minSelect ?? 0) > 0);
  const [min, setMin] = useState(String(Math.max(1, group?.minSelect ?? 1)));
  const [max, setMax] = useState(String(group?.maxSelect ?? 1));
  const [isActive, setActive] = useState(group?.isActive ?? true);
  const nextKey = useRef((group?.options.length ?? 0) + 1);
  const [options, setOptions] = useState<OptionDraft[]>(() => group?.options.map((o, i) => ({ key: i, ...o })) ?? [{ key: 0, name: "", price: "0", isActive: true }]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();

  const patch = (key: number, p: Partial<OptionDraft>) => setOptions((os) => os.map((o) => (o.key === key ? { ...o, ...p } : o)));
  const add = () => setOptions((os) => [...os, { key: nextKey.current++, name: "", price: "0", isActive: true }]);
  const int = (s: string) => (s === "" ? Number.NaN : Number(s));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const input = {
      name,
      minSelect: required ? int(min) : 0,
      maxSelect: int(max),
      sortOrder: group?.sortOrder ?? nextSort,
      isActive,
      options: options.map((o) => ({ id: o.id, name: o.name, price: o.price.trim() || "0", isActive: o.isActive })),
    };
    start(async () => {
      const r = await callAction(() => (group ? updateModifierGroupAction({ id: group.id, ...input }) : createModifierGroupAction(input)));
      if (r.ok) return onSaved(name.trim());
      setErrors(r.fieldErrors ?? {});
      setError(r.error);
    });
  };

  return (
    <Box component="form" onSubmit={submit} noValidate sx={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
      <DialogTitle>{group ? "Edit add-on group" : "Add-on group"}</DialogTitle>
      <DialogContent sx={{ display: "grid", gap: 2, alignContent: "start", "&&": { pt: 1 } }}>
        {error ? <Alert severity="error">{error}</Alert> : null}
        <TextField autoFocus={!group} label="Name" placeholder="Extras, Spice level, Dips" value={name} onChange={(e) => setName(e.target.value)} error={!!errors.name} helperText={errors.name} slotProps={{ htmlInput: { maxLength: 60 } }} />
        <Box sx={{ display: "grid", gap: 1.5 }}>
          <Segmented
            fullWidth
            ariaLabel="Must the customer choose?"
            value={required ? "yes" : "no"}
            onChange={(v) => setRequired(v === "yes")}
            options={[
              { value: "no", label: "Optional" },
              { value: "yes", label: "Must choose" },
            ]}
          />
          <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: "1fr 1fr" }}>
            {required ? <TextField label="At least" value={min} onChange={(e) => setMin(e.target.value.replace(/\D/g, "").slice(0, 2))} error={!!errors.minSelect} helperText={errors.minSelect} slotProps={{ htmlInput: { inputMode: "numeric" } }} /> : null}
            <TextField label="At most" value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, "").slice(0, 2))} error={!!errors.maxSelect} helperText={errors.maxSelect} slotProps={{ htmlInput: { inputMode: "numeric" } }} />
          </Box>
        </Box>
        <Box role="group" aria-label="Options" sx={{ display: "grid", gap: 1.25 }}>
          <Typography component="h3" sx={{ fontSize: 14.5, fontWeight: 700 }}>
            Options
          </Typography>
          {errors.options ? <Alert severity="error">{errors.options}</Alert> : null}
          {options.map((o, i) => (
            <Box key={o.key} sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 116px auto auto", gap: 1, alignItems: "start" }}>
              <TextField label={`Option ${i + 1}`} value={o.name} onChange={(e) => patch(o.key, { name: e.target.value })} error={!!errors[`options.${i}.name`]} helperText={errors[`options.${i}.name`]} slotProps={{ htmlInput: { maxLength: 60 } }} />
              <TextField
                label="Extra price"
                value={o.price}
                onChange={(e) => patch(o.key, { price: e.target.value.replace(/[^\d.]/g, "") })}
                onFocus={(e) => e.target.select()}
                error={!!errors[`options.${i}.price`]}
                helperText={errors[`options.${i}.price`]}
                slotProps={{ htmlInput: { inputMode: "decimal", maxLength: 10 }, input: { startAdornment: <InputAdornment position="start">৳</InputAdornment> } }}
              />
              <Switch checked={o.isActive} onChange={(_, v) => patch(o.key, { isActive: v })} slotProps={{ input: { "aria-label": `${o.name || `Option ${i + 1}`} available` } }} />
              <IconButton aria-label={`Remove ${o.name || `option ${i + 1}`}`} disabled={options.length === 1} onClick={() => setOptions((os) => os.filter((x) => x.key !== o.key))}>
                <X size={17} />
              </IconButton>
            </Box>
          ))}
          <Button size="small" startIcon={<Plus size={16} />} onClick={add} disabled={options.length >= 30} sx={{ justifySelf: "start" }}>
            Add option
          </Button>
        </Box>
        <FormControlLabel control={<Switch checked={isActive} onChange={(_, v) => setActive(v)} />} label="Ask this at the till" />
      </DialogContent>
      <DialogActions>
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

/** Add-on groups (extras, spice level, dips) that products can ask for at the till. */
export default function AddonsClient({ groups }: { groups: ModifierGroupRow[] }) {
  const toast = useToast();
  const [form, setForm] = useState<{ group: ModifierGroupRow | null } | null>(null);
  const [toDelete, setToDelete] = useState<ModifierGroupRow | null>(null);
  const [deleting, startDelete] = useTransition();
  const nextSort = groups.reduce((n, g) => Math.max(n, g.sortOrder), 0) + 1;
  const addButton = (
    <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => setForm({ group: null })}>
      Add group
    </Button>
  );
  return (
    <>
      <PageHeader title="Add-ons" description="Extras and choices the till asks for, such as toppings or spice level. Attach a group to a product on the product's page." actions={addButton} />
      {groups.length === 0 ? (
        <Panel>
          <EmptyState icon={<ListPlus size={24} />} title="No add-ons yet" hint="Create a group once, such as “Burger extras”, and use it on every burger." action={addButton} />
        </Panel>
      ) : (
        <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "repeat(auto-fill, minmax(min(340px, 100%), 1fr))" }}>
          {groups.map((g) => (
            <Panel
              key={g.id}
              title={g.name}
              subtitle={ruleText(g)}
              action={
                <Box sx={{ display: "flex", alignItems: "center", gap: 0.25, mr: -1 }}>
                  {g.isActive ? null : <Badge>Off</Badge>}
                  <IconButton aria-label={`Edit ${g.name}`} onClick={() => setForm({ group: g })}>
                    <Pencil size={17} />
                  </IconButton>
                  <IconButton aria-label={`Delete ${g.name}`} onClick={() => setToDelete(g)}>
                    <Trash2 size={17} />
                  </IconButton>
                </Box>
              }
            >
              <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
                {g.options.map((o) => (
                  <Box component="li" key={o.id} sx={{ display: "flex", justifyContent: "space-between", gap: 2, py: 0.6, fontSize: 14.5, color: o.isActive ? ui.text : ui.muted }}>
                    <span>
                      {o.name}
                      {o.isActive ? "" : " (off)"}
                    </span>
                    <Box component="span" sx={{ color: ui.muted, ...tabular }}>
                      {Number(o.price) > 0 ? `+${formatBDT(o.price)}` : "Free"}
                    </Box>
                  </Box>
                ))}
              </Box>
              <Typography sx={{ mt: 1.5, pt: 1.5, borderTop: `1px solid ${ui.line}`, fontSize: 13.5, color: ui.muted }}>
                {g.products.length === 0 ? "Not on any product yet" : g.products.length > 3 ? `On ${g.products.slice(0, 3).join(", ")} and ${g.products.length - 3} more` : `On ${g.products.join(", ")}`}
              </Typography>
            </Panel>
          ))}
        </Box>
      )}
      <Dialog open={form !== null} onClose={() => setForm(null)} maxWidth="sm" fullWidth>
        {form ? (
          <GroupForm
            group={form.group}
            nextSort={nextSort}
            onClose={() => setForm(null)}
            onSaved={(name) => {
              setForm(null);
              toast({ severity: "success", message: `${name} saved` });
            }}
          />
        ) : null}
      </Dialog>
      <ConfirmDialog
        open={toDelete !== null}
        title={`Delete ${toDelete?.name ?? "group"}?`}
        message={toDelete?.products.length ? `The till stops asking it for ${toDelete.products.length} ${toDelete.products.length === 1 ? "product" : "products"}. Past orders keep their add-ons.` : "Past orders keep their add-ons."}
        confirmLabel="Delete"
        tone="danger"
        loading={deleting}
        onClose={() => setToDelete(null)}
        onConfirm={() =>
          startDelete(async () => {
            if (!toDelete) return;
            const r = await callAction(() => deleteModifierGroupAction({ id: toDelete.id }));
            setToDelete(null);
            toast(r.ok ? { severity: "success", message: `${toDelete.name} deleted` } : { severity: "error", message: r.error });
          })
        }
      />
    </>
  );
}
