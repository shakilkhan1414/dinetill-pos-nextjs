"use client";

import { useState, useTransition, type FormEvent } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Pencil, Plus } from "lucide-react";
import IconAction from "@/components/admin/IconAction";
import { useToast } from "@/components/ui/Toast";
import { callAction } from "@/lib/call-action";
import type { ActionResult } from "@/server/action";
import type { RegisterAdminRow } from "@/server/register/sessions";
import { ui } from "@/theme/tokens";
import { createRegisterAction, renameRegisterAction, setRegisterActiveAction } from "./actions";

const since = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Dhaka" });

function status(t: RegisterAdminRow) {
  if (t.openSession) return `Open since ${since.format(new Date(t.openSession.openedAt))}, ${t.openSession.userName}`;
  if (!t.isActive) return "Switched off, cashiers can't pick it";
  return t.lastClosedAt ? `Closed, last used ${since.format(new Date(t.lastClosedAt))}` : "Not used yet";
}

/** Add, rename and switch off the cash drawers cashiers can start their day on. */
export default function TillsDialog({ tills, open, onClose }: { tills: RegisterAdminRow[]; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [busy, start] = useTransition();
  /** The till being renamed; "new" while adding one. */
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const edit = (target: number | "new" | null, value = "") => {
    setEditing(target);
    setName(value);
    setNameError(null);
    setError(null);
  };
  const run = (action: () => Promise<ActionResult<unknown>>, message: string) =>
    start(async () => {
      setNameError(null);
      setError(null);
      const r = await callAction(action);
      if (r.ok) {
        edit(null);
        toast({ severity: "success", message });
        return;
      }
      if (r.fieldErrors?.name) setNameError(r.fieldErrors.name);
      else setError(r.error);
    });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (editing === "new") run(() => createRegisterAction({ name }), `${name.trim()} added`);
    else if (editing !== null) run(() => renameRegisterAction({ id: editing, name }), "Till renamed");
  };
  const close = () => {
    edit(null);
    onClose();
  };

  const form = (
    <Box component="form" onSubmit={submit} noValidate sx={{ display: "flex", gap: 1, alignItems: "flex-start", flexWrap: "wrap", py: 1.5 }}>
      <TextField
        autoFocus
        label="Till name"
        placeholder="Front counter"
        value={name}
        onChange={(e) => setName(e.target.value)}
        disabled={busy}
        error={nameError !== null}
        helperText={nameError}
        slotProps={{ htmlInput: { maxLength: 60 } }}
        sx={{ flex: "1 1 200px" }}
      />
      <Box sx={{ display: "flex", gap: 1 }}>
        <Button color="inherit" onClick={() => edit(null)} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant="contained" disabled={busy}>
          {busy ? "Saving…" : editing === "new" ? "Add" : "Save"}
        </Button>
      </Box>
    </Box>
  );

  return (
    <Dialog open={open} onClose={busy ? undefined : close} maxWidth="xs" fullWidth aria-labelledby="tills-title">
      <DialogTitle id="tills-title">Tills</DialogTitle>
      <DialogContent>
        <Typography sx={{ color: ui.muted, fontSize: 14.5, mb: 1 }}>One for each cash drawer. A cashier picks one when they start the day.</Typography>
        {error ? (
          <Alert severity="error" sx={{ my: 1 }}>
            {error}
          </Alert>
        ) : null}
        <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
          {tills.map((t) => (
            <Box component="li" key={t.id} sx={{ borderBottom: `1px solid ${ui.line}` }}>
              {editing === t.id ? (
                form
              ) : (
                <Box sx={{ display: "flex", alignItems: "center", gap: 1, py: 1.25 }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 650, overflowWrap: "anywhere", color: t.isActive ? ui.text : ui.muted }}>{t.name}</Typography>
                    <Typography sx={{ fontSize: 13, color: ui.muted }}>{status(t)}</Typography>
                  </Box>
                  <IconAction title="Rename" label={`Rename ${t.name}`} icon={<Pencil size={17} />} onClick={() => edit(t.id, t.name)} disabled={busy} />
                  <Switch
                    checked={t.isActive}
                    disabled={busy}
                    onChange={(_, isActive) => run(() => setRegisterActiveAction({ id: t.id, isActive }), `${t.name} switched ${isActive ? "on" : "off"}`)}
                    slotProps={{ input: { "aria-label": `${t.name} can be used` } }}
                  />
                </Box>
              )}
            </Box>
          ))}
        </Box>
        {editing === "new" ? (
          form
        ) : (
          <Button startIcon={<Plus size={18} />} onClick={() => edit("new")} disabled={busy} sx={{ mt: 1.5 }}>
            Add till
          </Button>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={close} disabled={busy} color="inherit">
          Done
        </Button>
      </DialogActions>
    </Dialog>
  );
}
