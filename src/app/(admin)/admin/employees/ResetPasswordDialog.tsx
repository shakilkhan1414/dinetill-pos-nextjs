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
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import { Eye, EyeOff } from "lucide-react";
import type { ActionResult } from "@/server/action";
import type { EmployeeRow } from "@/server/employees/employees";
import { validatePassword } from "@/server/employees/passwords";
import { resetPasswordAction } from "./actions";

/** Sets a new password for an employee's login; also unlocks it. The value never leaves this dialog except to the action. */
export default function ResetPasswordDialog({
  employee,
  passwordMinLength,
  onClose,
  onDone,
}: {
  employee: EmployeeRow;
  passwordMinLength: number;
  onClose: () => void;
  onDone: (row: EmployeeRow) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState<{ password?: string; confirm?: string; form?: string }>({});

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const pw = validatePassword(password, passwordMinLength);
    if (pw) return setError({ password: pw });
    if (password !== confirm) return setError({ confirm: "Passwords do not match" });
    setError({});
    startTransition(async () => {
      let result: ActionResult<EmployeeRow>;
      try {
        result = await resetPasswordAction({ id: employee.id, password });
      } catch {
        result = { ok: false, error: "Could not reach the server. Please try again." };
      }
      if (result.ok) {
        setPassword("");
        setConfirm("");
        return onDone(result.data);
      }
      const fe = result.fieldErrors?.password;
      setError(fe ? { password: fe } : { form: result.error });
    });
  };

  const adornment = (
    <InputAdornment position="end">
      <IconButton size="small" aria-label={show ? "Hide password" : "Show password"} onClick={() => setShow((s) => !s)} edge="end">
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </IconButton>
    </InputAdornment>
  );

  return (
    <Dialog open onClose={pending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="reset-pw-title">
      <Box component="form" noValidate onSubmit={submit} autoComplete="off">
        <DialogTitle id="reset-pw-title" sx={{ fontWeight: 700 }}>
          Reset password
        </DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
          <DialogContentText>
            Set a new password for <strong>{employee.name}</strong> ({employee.account?.username}). Their old password stops
            working and any login lock is cleared.
          </DialogContentText>
          {error.form ? <Alert severity="error">{error.form}</Alert> : null}
          <TextField
            label="New password"
            type={show ? "text" : "password"}
            autoComplete="new-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={pending}
            error={!!error.password}
            helperText={error.password ?? `At least ${passwordMinLength} characters`}
            slotProps={{ input: { endAdornment: adornment } }}
          />
          <TextField
            label="Confirm password"
            type={show ? "text" : "password"}
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            disabled={pending}
            error={!!error.confirm}
            helperText={error.confirm}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={onClose} disabled={pending} color="inherit">
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={pending} startIcon={pending ? <CircularProgress size={16} color="inherit" /> : undefined}>
            Set password
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
