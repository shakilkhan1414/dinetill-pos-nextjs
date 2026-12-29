"use client";

import { useState, useTransition } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import type { ActionResult } from "@/server/action";
import type { EmployeeRow } from "@/server/employees/employees";
import type { RoleOption } from "@/server/employees/users";
import { changeRoleAction } from "./actions";
import { roleLabel } from "@/server/employees/schemas";

const NETWORK_ERROR = "Could not reach the server. Please try again.";

async function call<T>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await fn();
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
}

/** Super admin only: moves a login to another role. */
export function RoleDialog({
  employee,
  roles,
  onClose,
  onDone,
}: {
  employee: EmployeeRow;
  roles: RoleOption[];
  onClose: () => void;
  onDone: (row: EmployeeRow) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [roleId, setRoleId] = useState(String(employee.account?.roleId ?? ""));
  const [error, setError] = useState<string>();

  return (
    <Dialog open onClose={pending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="role-title">
      <Box
        component="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setError(undefined);
          startTransition(async () => {
            const r = await call(() => changeRoleAction({ id: employee.id, roleId: Number(roleId) }));
            if (r.ok) return onDone(r.data);
            setError(r.error);
          });
        }}
      >
        <DialogTitle id="role-title" sx={{ fontWeight: 700 }}>
          Change role
        </DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
          <DialogContentText>
            {employee.name}&apos;s permissions change within a minute, on their next request.
          </DialogContentText>
          {error ? <Alert severity="error">{error}</Alert> : null}
          <TextField select label="Role" value={roleId} onChange={(e) => setRoleId(e.target.value)} disabled={pending}>
            {roles.map((r) => (
              <MenuItem key={r.id} value={String(r.id)}>
                {roleLabel(r.name)}
              </MenuItem>
            ))}
          </TextField>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={onClose} disabled={pending} color="inherit">
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={pending || roleId === String(employee.account?.roleId)}
            startIcon={pending ? <CircularProgress size={16} color="inherit" /> : undefined}
          >
            Change role
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
