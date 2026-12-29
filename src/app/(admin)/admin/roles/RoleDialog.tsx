"use client";

import { useMemo, useState, useTransition } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import type { PermissionKey } from "@/lib/rbac/permissions";
import { roleLabel } from "@/lib/rbac/role-label";
import type { ActionResult } from "@/server/action";
import type { RoleRow } from "@/server/roles/roles";
import { PERMISSION_INFO, permissionsByArea, roleChangeWarnings } from "@/server/roles/schemas";
import { brand } from "@/theme/theme";
import { createRoleAction, updateRoleAction } from "./actions";

const NETWORK_ERROR = "Could not reach the server. Please try again.";
const AREAS = permissionsByArea();

type Props = {
  /** null = create a new role. */
  role: RoleRow | null;
  onClose: () => void;
  onSaved: (row: RoleRow, created: boolean) => void;
  /** Keys the actor may add (null = any). Keys already on the role can always be removed. */
  grantable: PermissionKey[] | null;
};

/** Create / edit a role: name, description and permissions grouped by area. SUPER_ADMIN opens read-only. */
export default function RoleDialog({ role, onClose, onSaved, grantable }: Props) {
  const [pending, startTransition] = useTransition();
  const readOnly = role?.readOnly ?? false;
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [keys, setKeys] = useState<Set<PermissionKey>>(new Set(role?.permissionKeys ?? []));
  const [error, setError] = useState<{ name?: string; description?: string; form?: string }>({});

  const ownLock = !!role?.isOwn && role.permissionKeys.includes("roles.manage");
  const warnings = useMemo(
    () => (role ? roleChangeWarnings(role.name, role.permissionKeys, [...keys]) : []),
    [role, keys],
  );

  const toggle = (k: PermissionKey, on: boolean) =>
    setKeys((prev) => {
      const next = new Set(prev);
      if (on) next.add(k);
      else next.delete(k);
      return next;
    });
  const initial = new Set(role?.permissionKeys ?? []);
  const cannotGrant = (k: PermissionKey) => grantable !== null && !grantable.includes(k) && !initial.has(k);
  const locked = (k: PermissionKey) => readOnly || (ownLock && k === "roles.manage") || cannotGrant(k);

  const save = () => {
    setError({});
    const payload = {
      ...(role?.isSystem ? {} : { name }),
      description,
      permissionKeys: [...keys],
    };
    startTransition(async () => {
      let r: ActionResult<RoleRow>;
      try {
        r = role ? await updateRoleAction({ id: role.id, ...payload }) : await createRoleAction(payload);
      } catch {
        r = { ok: false, error: NETWORK_ERROR };
      }
      if (r.ok) return onSaved(r.data, role === null);
      setError({ name: r.fieldErrors?.name, description: r.fieldErrors?.description, form: r.fieldErrors?.name || r.fieldErrors?.description ? undefined : r.error });
    });
  };

  const title = role === null ? "New role" : readOnly ? roleLabel(role.name) : `Edit ${role.isSystem ? roleLabel(role.name) : role.name}`;

  return (
    <Dialog open onClose={pending ? undefined : onClose} maxWidth="md" fullWidth scroll="paper" aria-labelledby="role-dialog-title">
      <DialogTitle id="role-dialog-title" sx={{ fontWeight: 700 }}>
        {title}
      </DialogTitle>
      <DialogContent dividers>
        {readOnly ? (
          <Alert severity="info" sx={{ mb: 2 }}>
            The Super Admin role always has every permission. It cannot be edited, renamed or deleted, so the owner can never be locked out.
          </Alert>
        ) : null}
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1.4fr" }, gap: 2, mb: 2.5 }}>
          <TextField
            label="Role name"
            value={role?.isSystem ? roleLabel(name) : name}
            onChange={(e) => setName(e.target.value)}
            disabled={pending || !!role?.isSystem}
            error={!!error.name}
            helperText={error.name ?? (role?.isSystem ? "Built-in roles keep their name" : "e.g. Shift lead")}
            slotProps={{ htmlInput: { maxLength: 40 } }}
            autoFocus={role === null}
            required
          />
          <TextField
            label="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            disabled={pending || readOnly}
            error={!!error.description}
            helperText={error.description ?? "Optional — what this role is for"}
            slotProps={{ htmlInput: { maxLength: 160 } }}
          />
        </Box>

        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 2 }}>
          {AREAS.map(({ area, keys: areaKeys }) => {
            const on = areaKeys.filter((k) => keys.has(k)).length;
            const editable = areaKeys.filter((k) => !locked(k));
            return (
              <Box key={area} component="fieldset" sx={{ border: `1px solid ${brand.line}`, borderRadius: "14px", p: 1.5, m: 0, minWidth: 0 }}>
                <Box component="legend" sx={{ px: 0.75, display: "flex", alignItems: "center", gap: 0.5 }}>
                  <Checkbox
                    size="small"
                    checked={on === areaKeys.length}
                    indeterminate={on > 0 && on < areaKeys.length}
                    disabled={pending || editable.length === 0}
                    onChange={(e) => editable.forEach((k) => toggle(k, e.target.checked))}
                    slotProps={{ input: { "aria-label": `All ${area} permissions` } }}
                    sx={{ p: 0.5 }}
                  />
                  <Typography sx={{ fontWeight: 800, fontSize: 14 }}>{area}</Typography>
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    {on}/{areaKeys.length}
                  </Typography>
                </Box>
                {areaKeys.map((k) => {
                  const info = PERMISSION_INFO[k];
                  return (
                    <FormControlLabel
                      key={k}
                      sx={{ display: "flex", alignItems: "flex-start", m: 0, py: 0.5 }}
                      control={
                        <Checkbox
                          size="small"
                          checked={keys.has(k)}
                          onChange={(e) => toggle(k, e.target.checked)}
                          disabled={pending || locked(k)}
                          sx={{ p: 0.5, mr: 1 }}
                        />
                      }
                      label={
                        <Box sx={{ pt: 0.25 }}>
                          <Typography sx={{ fontWeight: 700, fontSize: 14 }}>{info.label}</Typography>
                          <Typography variant="caption" sx={{ color: "text.secondary", display: "block", lineHeight: 1.35 }}>
                            {info.description}
                            {ownLock && k === "roles.manage" ? " You cannot remove this from your own role." : ""}
                            {!readOnly && cannotGrant(k) ? (k === "roles.manage" ? " Only a Super Admin can grant this." : " Your own role does not have this, so you cannot grant it.") : ""}
                          </Typography>
                        </Box>
                      }
                    />
                  );
                })}
              </Box>
            );
          })}
        </Box>

        {warnings.length > 0 ? (
          <Alert severity="warning" sx={{ mt: 2 }}>
            {warnings.map((w) => (
              <div key={w}>{w}</div>
            ))}
          </Alert>
        ) : null}
        {!readOnly && role && role.userCount > 0 ? (
          <Typography variant="body2" sx={{ color: "text.secondary", mt: 2 }}>
            Changes apply to {role.userCount} account{role.userCount === 1 ? "" : "s"} on their next action (within a minute).
          </Typography>
        ) : null}
        {error.form ? (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error.form}
          </Alert>
        ) : null}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={pending} color="inherit">
          {readOnly ? "Close" : "Cancel"}
        </Button>
        {readOnly ? null : (
          <Button
            variant="contained"
            onClick={save}
            disabled={pending || (!role?.isSystem && name.trim().length < 2)}
            startIcon={pending ? <CircularProgress size={16} color="inherit" /> : undefined}
          >
            {role === null ? "Create role" : warnings.length ? "Save anyway" : "Save changes"}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
