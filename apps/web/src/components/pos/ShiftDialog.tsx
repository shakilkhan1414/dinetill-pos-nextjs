"use client";

import { useState, type FormEvent } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { CheckCircle2, LayoutDashboard, LogOut, Monitor } from "lucide-react";
import { openShiftAction } from "@/app/(pos)/pos/actions";
import { MomoGlyph } from "@/components/brand/Logo";
import LinkButton from "@/components/LinkButton";
import { signOutAction } from "@/lib/auth/actions";
import { openShiftInput } from "@/server/pos/schemas";
import type { OpenShift, RegisterOption } from "@/server/pos/shifts";
import { brand } from "@/theme/theme";

type Props = {
  open: boolean;
  registers: RegisterOption[];
  onOpened: (shift: OpenShift) => void;
  /** Show a "Back to admin" link so admins are not trapped behind the dialog. */
  canAdmin?: boolean;
};

const NETWORK_ERROR = "Couldn't reach the server. Check the connection and try again.";

/** Blocking "start your shift" dialog: pick a register, count the opening cash. */
export default function ShiftDialog({ open, registers, onOpened, canAdmin = false }: Props) {
  const [registerId, setRegisterId] = useState<number | null>(registers.length === 1 ? registers[0].id : null);
  const [cash, setCash] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const input = { registerId: registerId ?? 0, openingBalance: cash === "" ? "0" : cash };
    const parsed = openShiftInput.safeParse(input);
    if (!parsed.success) {
      const fe: Record<string, string> = {};
      for (const i of parsed.error.issues) fe[String(i.path[0])] ??= i.message;
      if (registerId === null) fe.registerId = "Choose a register";
      setErrors(fe);
      return;
    }
    setErrors({});
    setError(null);
    setSaving(true);
    try {
      const res = await openShiftAction(input);
      if (res.ok) onOpened(res.data);
      else {
        setError(res.error);
        setErrors(res.fieldErrors ?? {});
      }
    } catch {
      setError(NETWORK_ERROR);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      maxWidth="xs"
      fullWidth
      aria-labelledby="shift-title"
      slotProps={{
        paper: { sx: { borderRadius: "24px", overflowX: "hidden", overflowY: "auto" } },
        backdrop: { sx: { bgcolor: "rgba(43,37,35,0.72)", backdropFilter: "blur(6px)" } },
      }}
    >
      <Box
        sx={{
          px: 3,
          pt: 3,
          pb: 2.5,
          bgcolor: brand.charcoal,
          color: brand.cream,
          backgroundImage: "radial-gradient(24rem 10rem at 0% 0%, rgba(178,58,40,0.6), transparent 70%)",
        }}
      >
        <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
          <MomoGlyph size={44} />
          {/* Escape hatch: the dialog blocks selling but never traps the user. */}
          {canAdmin ? (
            <LinkButton href="/admin" size="small" startIcon={<LayoutDashboard size={16} />} sx={{ color: brand.cream }}>
              Back office
            </LinkButton>
          ) : (
            <Box component="form" action={signOutAction}>
              <Button type="submit" size="small" startIcon={<LogOut size={16} />} sx={{ color: brand.cream }}>
                Sign out
              </Button>
            </Box>
          )}
        </Box>
        <Typography id="shift-title" variant="h5" component="h2" sx={{ fontSize: 26, mt: 1.5 }}>
          Start your day
        </Typography>
        <Typography variant="body2" sx={{ color: "rgba(251,246,238,0.72)" }}>
          Count the cash in the drawer and enter it as your opening cash.
        </Typography>
      </Box>
      <Box component="form" onSubmit={submit} noValidate sx={{ p: 3, display: "flex", flexDirection: "column", gap: 2 }}>
        {registers.length === 0 ? (
          <Alert severity="warning">No cash registers are set up for this branch. Ask a manager to add one.</Alert>
        ) : (
          <Box role="radiogroup" aria-label="Register">
            <Typography variant="overline" sx={{ color: "text.secondary" }}>
              Register
            </Typography>
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 1, mt: 0.5 }}>
              {registers.map((r) => {
                const active = r.id === registerId;
                return (
                  <ButtonBase
                    key={r.id}
                    role="radio"
                    aria-checked={active}
                    onClick={() => setRegisterId(r.id)}
                    sx={{
                      justifyContent: "flex-start",
                      gap: 1,
                      minHeight: 56,
                      px: 1.5,
                      borderRadius: "14px",
                      border: 2,
                      borderColor: active ? "primary.main" : "divider",
                      bgcolor: active ? "rgba(178,58,40,0.06)" : brand.cream,
                      fontWeight: 700,
                      fontSize: 15,
                      textAlign: "left",
                    }}
                  >
                    {active ? <CheckCircle2 size={19} color={brand.red} /> : <Monitor size={19} color={brand.muted} />}
                    {r.name}
                  </ButtonBase>
                );
              })}
            </Box>
            {errors.registerId ? (
              <Typography variant="body2" sx={{ color: "error.main", mt: 0.5 }}>
                {errors.registerId}
              </Typography>
            ) : null}
          </Box>
        )}
        <TextField
          label="Opening cash"
          value={cash}
          onChange={(e) => setCash(e.target.value.replace(/[^\d.]/g, ""))}
          placeholder="0"
          error={!!errors.openingBalance}
          helperText={errors.openingBalance ?? " "}
          slotProps={{
            htmlInput: { inputMode: "decimal", maxLength: 13 },
            input: { startAdornment: <InputAdornment position="start">৳</InputAdornment>, sx: { fontSize: 20, fontWeight: 700 } },
          }}
        />
        {error ? <Alert severity="error">{error}</Alert> : null}
        <Button
          type="submit"
          variant="contained"
          size="large"
          disabled={saving || registers.length === 0}
          startIcon={saving ? <CircularProgress size={18} sx={{ color: "inherit" }} /> : null}
          sx={{ minHeight: 56, fontSize: 17, borderRadius: "16px" }}
        >
          {saving ? "Starting…" : "Start day"}
        </Button>
      </Box>
    </Dialog>
  );
}
