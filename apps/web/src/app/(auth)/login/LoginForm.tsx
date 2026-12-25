"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { motion, useReducedMotion } from "framer-motion";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import Paper from "@mui/material/Paper";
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
import { loginAction } from "./actions";

/** Card chrome shared by the form and its Suspense fallback (same footprint, no layout shift). */
export function LoginCardFrame({ children }: { children?: ReactNode }) {
  return (
    <Paper
      variant="outlined"
      sx={{
        p: { xs: 3, sm: 4.5 },
        borderRadius: "14px",
        boxShadow: "0 1px 0 rgba(43,37,35,0.04), 0 24px 48px -24px rgba(142,44,30,0.28)",
        position: "relative",
        overflow: "hidden",
        "&::before": {
          content: '""',
          position: "absolute",
          inset: "0 0 auto 0",
          height: 5,
          background: "linear-gradient(90deg, #B23A28 0%, #B23A28 62%, #E8A33D 62%, #E8A33D 100%)",
        },
        minHeight: 470,
      }}
    >
      <Box sx={{ mb: 3.5, display: "flex", justifyContent: "center" }}>
        <Logo size={42} caption="Point of Sale" />
      </Box>
      <Typography variant="h4" component="h1" sx={{ fontSize: 30, mb: 0.75 }}>
        Welcome back
      </Typography>
      <Typography sx={{ color: "text.secondary", mb: 3 }}>Sign in to open the till.</Typography>
      {children}
    </Paper>
  );
}

export default function LoginForm() {
  const params = useSearchParams();
  const next = params.get("next");
  const reduceMotion = useReducedMotion();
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
      const result = await loginAction({ ...values, next });
      if (result?.error) {
        setError(result.error);
        resetField("password");
        setFocus("password");
      }
    });
  });

  return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0, y: 18, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
    >
      <LoginCardFrame>
        <Box component="form" noValidate onSubmit={onSubmit} sx={{ display: "grid", gap: 2.25 }}>
          {!error && params.get("changed") === "1" ? (
            <Alert severity="success">Password changed. Sign in with your new password.</Alert>
          ) : null}
          {error ? (
            <motion.div
              key={error}
              initial={reduceMotion ? false : { opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.25 }}
            >
              <Alert severity={error === "locked" ? "warning" : "error"} icon={<LockKeyhole size={20} />}>
                {LOGIN_ERROR_MESSAGES[error]}
              </Alert>
            </motion.div>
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
            sx={{ mt: 0.5, py: 1.5, fontSize: 16 }}
            startIcon={pending ? <CircularProgress size={18} color="inherit" /> : null}
          >
            {pending ? "Signing in…" : "Sign in"}
          </Button>
        </Box>
      </LoginCardFrame>
    </motion.div>
  );
}
