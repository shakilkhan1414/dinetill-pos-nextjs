"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { unstable_rethrow } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import TextField from "@mui/material/TextField";
import { NETWORK_ERROR } from "@/lib/call-action";
import { changePasswordSchema, type ChangePasswordInput } from "@/server/account/schemas";
import { changePasswordAction } from "./actions";

const FIELDS: { name: keyof ChangePasswordInput; label: string; autoComplete: string }[] = [
  { name: "current", label: "Current password", autoComplete: "current-password" },
  { name: "next", label: "New password", autoComplete: "new-password" },
  { name: "confirm", label: "Repeat new password", autoComplete: "new-password" },
];

/** Current + new password (twice). On success the server signs the user out and redirects to /login. */
export default function ChangePasswordForm({ minLength }: { minLength: number }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError: setFieldError,
    resetField,
    formState: { errors },
  } = useForm<ChangePasswordInput>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { current: "", next: "", confirm: "" },
  });

  const onSubmit = handleSubmit((values) => {
    setError(null);
    startTransition(async () => {
      const result = await changePasswordAction(values).catch((e) => {
        unstable_rethrow(e); // changed: the redirect
        return { error: NETWORK_ERROR, fieldErrors: undefined };
      });
      if (!result) return; // redirected
      setError(result.error);
      for (const [field, message] of Object.entries(result.fieldErrors ?? {})) {
        if (field === "current" || field === "next" || field === "confirm") setFieldError(field, { message });
      }
      resetField("current");
    });
  });

  return (
    <Box component="form" method="post" noValidate onSubmit={onSubmit} sx={{ display: "grid", gap: 2.25 }}>
      {error ? <Alert severity="error">{error}</Alert> : null}
      {FIELDS.map((f, i) => (
        <TextField
          key={f.name}
          label={f.label}
          type="password"
          autoComplete={f.autoComplete}
          autoFocus={i === 0}
          fullWidth
          disabled={pending}
          error={!!errors[f.name]}
          helperText={errors[f.name]?.message ?? (f.name === "next" ? `At least ${minLength} characters` : undefined)}
          {...register(f.name)}
        />
      ))}
      <Button
        type="submit"
        variant="contained"
        size="large"
        disabled={pending}
        sx={{ mt: 0.5, py: 1.5, fontSize: 16 }}
        startIcon={pending ? <CircularProgress size={18} color="inherit" /> : null}
      >
        {pending ? "Saving…" : "Change password"}
      </Button>
    </Box>
  );
}
