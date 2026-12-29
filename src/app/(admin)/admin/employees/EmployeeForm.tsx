"use client";

import DateField from "@/components/ui/DateField";
import { useState, useTransition } from "react";
import { Controller, useForm, useWatch, type Control, type UseFormRegister, type UseFormRegisterReturn } from "react-hook-form";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Divider from "@mui/material/Divider";
import FormControlLabel from "@mui/material/FormControlLabel";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import MenuItem from "@mui/material/MenuItem";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Eye, EyeOff } from "lucide-react";
import type { ActionResult } from "@/server/action";
import type { EmployeeRow } from "@/server/employees/employees";
import { validatePassword } from "@/server/employees/passwords";
import { NON_ADMIN_DISCOUNT_CAP, accountInput, roleLabel, employeeInput, employeeUpdateInput } from "@/server/employees/schemas";
import type { RoleOption } from "@/server/employees/users";
import { createAccountAction, createEmployeeAction, updateEmployeeAction } from "./actions";

type AccountFields = { username: string; password: string; roleId: string };
type FormValues = {
  name: string;
  phone: string;
  designation: string;
  joinDate: string;
  nid: string;
  address: string;
  salary: string;
  maxDiscountPercent: string;
  withAccount: boolean;
  account: AccountFields;
};

function accountPayload(a: AccountFields) {
  return { ...a, roleId: Number(a.roleId) };
}

const NETWORK_ERROR = "Could not reach the server. Please try again.";

function PasswordField({
  label,
  error,
  helperText,
  disabled,
  inputProps,
}: {
  label: string;
  error?: boolean;
  helperText?: string;
  disabled?: boolean;
  inputProps: UseFormRegisterReturn;
}) {
  const [show, setShow] = useState(false);
  return (
    <TextField
      label={label}
      type={show ? "text" : "password"}
      autoComplete="new-password"
      disabled={disabled}
      error={error}
      helperText={helperText}
      slotProps={{
        input: {
          endAdornment: (
            <InputAdornment position="end">
              <IconButton size="small" aria-label={show ? "Hide password" : "Show password"} onClick={() => setShow((s) => !s)} edge="end">
                {show ? <EyeOff size={16} /> : <Eye size={16} />}
              </IconButton>
            </InputAdornment>
          ),
        },
      }}
      {...inputProps}
    />
  );
}

/** Maps "a.b" field paths from Zod/server errors onto the form. */
function applyErrors(
  fe: Record<string, string>,
  setError: (name: never, e: { message: string }) => void,
  known: readonly string[],
): boolean {
  let any = false;
  for (const [k, v] of Object.entries(fe)) {
    if (known.includes(k)) {
      setError(k as never, { message: v });
      any = true;
    }
  }
  return any;
}

const EMPLOYEE_FIELDS = ["name", "phone", "designation", "joinDate", "nid", "address", "salary", "maxDiscountPercent"] as const;
const ACCOUNT_FIELDS = ["account.username", "account.password", "account.roleId"] as const;

/** Create/edit dialog. The login section is optional and only shown when creating. */
export default function EmployeeForm({
  editing,
  roles,
  canSeeSalary,
  isAdmin,
  passwordMinLength,
  onClose,
  onSaved,
}: {
  editing: EmployeeRow | null;
  roles: RoleOption[];
  canSeeSalary: boolean;
  isAdmin: boolean;
  passwordMinLength: number;
  onClose: () => void;
  onSaved: (row: EmployeeRow, created: boolean) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string>();
  const defaultRole = roles.find((r) => r.name === "CASHIER") ?? roles[0];
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<FormValues>({
    defaultValues: {
      name: editing?.name ?? "",
      phone: editing?.phone ?? "",
      designation: editing?.designation ?? "",
      joinDate: editing?.joinDate ?? "",
      nid: editing?.nid ?? "",
      address: editing?.address ?? "",
      salary: editing?.salary ?? "",
      maxDiscountPercent: editing ? editing.maxDiscountPercent.replace(/\.00$/, "") : "0",
      withAccount: false,
      account: { username: "", password: "", roleId: defaultRole ? String(defaultRole.id) : "" },
    },
  });
  const withAccount = useWatch({ control, name: "withAccount" });

  const submit = handleSubmit((v) => {
    setFormError(undefined);
    const base = {
      name: v.name,
      phone: v.phone,
      designation: v.designation,
      joinDate: v.joinDate,
      nid: v.nid,
      address: v.address,
      maxDiscountPercent: v.maxDiscountPercent,
      ...(canSeeSalary && v.salary.trim() !== "" ? { salary: v.salary } : {}),
    };
    const payload = editing
      ? base
      : {
          ...base,
          ...(v.withAccount ? { account: accountPayload(v.account) } : {}),
        };
    // Client-side checks mirror the server (which re-validates everything).
    const parsed = (editing ? employeeUpdateInput : employeeInput).safeParse(payload);
    const fe: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) fe[i.path.join(".")] ??= i.message;
    if (!editing && v.withAccount) {
      const pw = validatePassword(v.account.password, passwordMinLength);
      if (pw) fe["account.password"] ??= pw;
    }
    if (Object.keys(fe).length > 0) {
      applyErrors(fe, setError as never, [...EMPLOYEE_FIELDS, ...ACCOUNT_FIELDS]);
      return;
    }
    startTransition(async () => {
      let result: ActionResult<EmployeeRow>;
      try {
        result = editing ? await updateEmployeeAction({ ...payload, id: editing.id }) : await createEmployeeAction(payload);
      } catch {
        result = { ok: false, error: NETWORK_ERROR };
      }
      if (result.ok) return onSaved(result.data, !editing);
      if (!applyErrors(result.fieldErrors ?? {}, setError as never, [...EMPLOYEE_FIELDS, ...ACCOUNT_FIELDS])) setFormError(result.error);
    });
  });

  return (
    <Dialog open onClose={pending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="employee-dialog-title">
      <Box component="form" noValidate onSubmit={submit} autoComplete="off">
        <DialogTitle id="employee-dialog-title" sx={{ fontWeight: 700 }}>
          {editing ? "Edit employee" : "Add employee"}
        </DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 2.25, pt: "8px !important" }}>
          {formError ? <Alert severity="error">{formError}</Alert> : null}
          <TextField
            label="Full name"
            autoFocus
            disabled={pending}
            error={!!errors.name}
            helperText={errors.name?.message}
            slotProps={{ htmlInput: { maxLength: 80 } }}
            {...register("name")}
          />
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}>
            <TextField label="Phone" disabled={pending} error={!!errors.phone} helperText={errors.phone?.message} slotProps={{ htmlInput: { maxLength: 30, inputMode: "tel" } }} {...register("phone")} />
            <TextField label="Designation" disabled={pending} error={!!errors.designation} helperText={errors.designation?.message ?? "e.g. Cashier, Cook"} slotProps={{ htmlInput: { maxLength: 80 } }} {...register("designation")} />
            <Controller
              control={control}
              name="joinDate"
              render={({ field }) => (
                <DateField
                  label="Join date"
                  clearable
                  disabled={pending}
                  error={!!errors.joinDate}
                  helperText={errors.joinDate?.message}
                  value={field.value ?? ""}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                />
              )}
            />
            <TextField label="NID" disabled={pending} error={!!errors.nid} helperText={errors.nid?.message} slotProps={{ htmlInput: { maxLength: 40 } }} {...register("nid")} />
          </Box>
          <TextField label="Address" multiline minRows={2} disabled={pending} error={!!errors.address} helperText={errors.address?.message} slotProps={{ htmlInput: { maxLength: 500 } }} {...register("address")} />
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}>
            {canSeeSalary ? (
              <TextField
                label="Monthly salary"
                disabled={pending}
                error={!!errors.salary}
                helperText={errors.salary?.message}
                slotProps={{ htmlInput: { inputMode: "decimal" }, input: { startAdornment: <InputAdornment position="start">৳</InputAdornment> } }}
                {...register("salary")}
              />
            ) : null}
            <TextField
              label="Max discount"
              disabled={pending}
              error={!!errors.maxDiscountPercent}
              helperText={errors.maxDiscountPercent?.message ?? (isAdmin ? "0–100" : `0–${NON_ADMIN_DISCOUNT_CAP}`)}
              slotProps={{ htmlInput: { inputMode: "decimal" }, input: { endAdornment: <InputAdornment position="end">%</InputAdornment> } }}
              {...register("maxDiscountPercent")}
            />
          </Box>

          {editing ? null : (
            <>
              <Divider />
              <Controller
                control={control}
                name="withAccount"
                render={({ field }) => (
                  <FormControlLabel
                    control={<Switch checked={field.value} onChange={(_, c) => field.onChange(c)} disabled={pending} />}
                    label={
                      <Box>
                        <Typography sx={{ fontWeight: 600 }}>Give this employee a login</Typography>
                        <Typography variant="body2" sx={{ color: "text.secondary" }}>
                          Kitchen and helper staff can work without one.
                        </Typography>
                      </Box>
                    }
                  />
                )}
              />
              {withAccount ? (
                <AccountFieldsSection
                  register={register}
                  control={control}
                  errors={errors.account}
                  roles={roles}
                  pending={pending}
                  passwordMinLength={passwordMinLength}
                      />
              ) : null}
            </>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={onClose} disabled={pending} color="inherit">
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={pending} startIcon={pending ? <CircularProgress size={16} color="inherit" /> : undefined}>
            {editing ? "Save changes" : "Add employee"}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

type AccountErrors = Partial<Record<keyof AccountFields, { message?: string }>> | undefined;

function AccountFieldsSection({
  register,
  control,
  errors,
  roles,
  pending,
  passwordMinLength,
}: {
  register: UseFormRegister<FormValues>;
  control: Control<FormValues>;
  errors: AccountErrors;
  roles: RoleOption[];
  pending: boolean;
  passwordMinLength: number;
}) {
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}>
      <TextField
        label="Username"
        disabled={pending}
        error={!!errors?.username}
        helperText={errors?.username?.message ?? "a–z, 0–9, . _ - (3–32)"}
        slotProps={{ htmlInput: { maxLength: 32, autoCapitalize: "none", spellCheck: false } }}
        {...register("account.username")}
      />
      <Controller
        control={control}
        name="account.roleId"
        render={({ field }) => (
          <TextField select label="Role" disabled={pending} error={!!errors?.roleId} helperText={errors?.roleId?.message} {...field}>
            {roles.map((r) => (
              <MenuItem key={r.id} value={String(r.id)}>
                {roleLabel(r.name)}
              </MenuItem>
            ))}
          </TextField>
        )}
      />
      <PasswordField
        label="Password"
        disabled={pending}
        error={!!errors?.password}
        helperText={errors?.password?.message ?? `At least ${passwordMinLength} characters`}
        inputProps={register("account.password")}
      />
    </Box>
  );
}

/** Adds a login to an existing employee without one. */
export function AddLoginDialog({
  employee,
  roles,
  passwordMinLength,
  onClose,
  onSaved,
}: {
  employee: EmployeeRow;
  roles: RoleOption[];
  passwordMinLength: number;
  onClose: () => void;
  onSaved: (row: EmployeeRow) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string>();
  const defaultRole = roles.find((r) => r.name === "CASHIER") ?? roles[0];
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<FormValues>({
    defaultValues: { account: { username: "", password: "", roleId: defaultRole ? String(defaultRole.id) : "" } },
  });

  const submit = handleSubmit((v) => {
    setFormError(undefined);
    const payload = accountPayload(v.account);
    const parsed = accountInput.safeParse(payload);
    const fe: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) fe[`account.${i.path.join(".")}`] ??= i.message;
    const pw = validatePassword(v.account.password, passwordMinLength);
    if (pw) fe["account.password"] ??= pw;
    if (Object.keys(fe).length > 0) {
      applyErrors(fe, setError as never, ACCOUNT_FIELDS);
      return;
    }
    startTransition(async () => {
      let result: ActionResult<EmployeeRow>;
      try {
        result = await createAccountAction({ ...payload, id: employee.id });
      } catch {
        result = { ok: false, error: NETWORK_ERROR };
      }
      if (result.ok) return onSaved(result.data);
      const mapped = Object.fromEntries(Object.entries(result.fieldErrors ?? {}).map(([k, m]) => [`account.${k}`, m]));
      if (!applyErrors(mapped, setError as never, ACCOUNT_FIELDS)) setFormError(result.error);
    });
  });

  return (
    <Dialog open onClose={pending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="add-login-title">
      <Box component="form" noValidate onSubmit={submit} autoComplete="off">
        <DialogTitle id="add-login-title" sx={{ fontWeight: 700 }}>
          Add login for {employee.name}
        </DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
          {formError ? <Alert severity="error">{formError}</Alert> : null}
          <AccountFieldsSection
            register={register}
            control={control}
            errors={errors.account}
            roles={roles}
            pending={pending}
            passwordMinLength={passwordMinLength}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={onClose} disabled={pending} color="inherit">
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={pending} startIcon={pending ? <CircularProgress size={16} color="inherit" /> : undefined}>
            Create login
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
