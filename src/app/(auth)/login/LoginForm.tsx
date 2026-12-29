"use client";

import { useState, useTransition, type ReactNode } from "react";
import { unstable_rethrow, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Eye, EyeOff, LockKeyhole } from "lucide-react";
import Logo from "@/components/brand/Logo";
import {
  LOGIN_ERROR_MESSAGES,
  loginErrorFromParams,
  loginSchema,
  type LoginError,
  type LoginInput,
} from "@/lib/auth/login-schema";
import { ui } from "@/theme/tokens";
import { loginAction } from "./actions";

/** Heading shared by the form and its Suspense fallback (same footprint, no layout shift). */
export function LoginCard({ children }: { children?: ReactNode }) {
  return (
    <Box sx={{ minHeight: 390 }}>
      <Box sx={{ display: { md: "none" }, mb: 4 }}>
        <Logo size={40} />
      </Box>
      <Typography component="h1" sx={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.03em", lineHeight: 1.2 }}>
        Sign in
      </Typography>
      <Typography sx={{ color: ui.muted, mt: 0.75, mb: 3.5 }}>Use the username your manager gave you.</Typography>
      {children}
    </Box>
  );
}

export default function LoginForm() {
  const params = useSearchParams();
  const next = params.get("next");
  const [pending, startTransition] = useTransition();
  const [showPassword, setShowPassword] = useState(false);
  // Initial error comes from the no-JS Auth.js callback redirect (?error=…&code=…).
  const [error, setError] = useState<LoginError | null>(() =>
    loginErrorFromParams(params.get("error"), params.get("code")),
  );

  const {
    register,
    handleSubmit,
    setFocus,
    resetField,
    formState: { errors },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { username: "", password: "" },
  });

  const onSubmit = handleSubmit((values) => {
    setError(null);
    startTransition(async () => {
      try {
        const result = await loginAction({ ...values, next });
        if (result?.error) {
          setError(result.error);
          resetField("password");
          setFocus("password");
        }
      } catch (e) {
        unstable_rethrow(e); // signed in: the redirect
        setError("unavailable");
      }
    });
  });

  return (
    <LoginCard>
        {/* post: if someone submits before the page is interactive, the password must not end up in the URL. */}
        <Box component="form" method="post" noValidate onSubmit={onSubmit} sx={{ display: "grid", gap: 2.25 }}>
          {!error && params.get("changed") === "1" ? (
            <Alert severity="success">Password changed. Sign in with your new password.</Alert>
          ) : null}
          {error ? (
            <Alert severity={error === "invalid" ? "error" : "warning"} icon={<LockKeyhole size={20} />}>
              {LOGIN_ERROR_MESSAGES[error]}
            </Alert>
          ) : null}
          <TextField
            label="Username"
            autoComplete="username"
            autoFocus
            fullWidth
            disabled={pending}
            error={!!errors.username}
            helperText={errors.username?.message}
            slotProps={{ htmlInput: { autoCapitalize: "none", spellCheck: false } }}
            {...register("username")}
          />
          <TextField
            label="Password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            fullWidth
            disabled={pending}
            error={!!errors.password}
            helperText={errors.password?.message}
            slotProps={{
              input: {
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      onClick={() => setShowPassword((s) => !s)}
                      edge="end"
                      size="small"
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </IconButton>
                  </InputAdornment>
                ),
              },
            }}
            {...register("password")}
          />
          <Button
            type="submit"
            variant="contained"
            size="large"
            disabled={pending}
            sx={{ mt: 0.5 }}
            startIcon={pending ? <CircularProgress size={18} color="inherit" /> : null}
          >
            {pending ? "Signing in…" : "Sign in"}
          </Button>
        </Box>
    </LoginCard>
  );
}
