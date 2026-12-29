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
import { AppMark } from "@/components/brand/Logo";
import LinkButton from "@/components/LinkButton";
import { signOutAction } from "@/lib/auth/actions";
import { openShiftInput } from "@/server/pos/schemas";
import type { OpenShift, RegisterOption } from "@/server/pos/shifts";
import { ui } from "@/theme/tokens";

type Props = {
  open: boolean;
  registers: RegisterOption[];
  onOpened: (shift: OpenShift) => void;
  /** Show a "Back to admin" link so admins are not trapped behind the dialog. */
  canAdmin?: boolean;
};

const NETWORK_ERROR = "Couldn't reach the server. Check the connection and try again.";

/** Blocking "start your day" dialog: pick a till, count the opening cash. */
export default function ShiftDialog({ open, registers, onOpened, canAdmin = false }: Props) {
  const free = registers.filter((r) => r.openBy === null);
  const [picked, setPicked] = useState<number | null>(null);
  const registerId = free.some((r) => r.id === picked) ? picked : free.length === 1 ? free[0].id : null;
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
      if (registerId === null) fe.registerId = "Choose a till";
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
      slotProps={{ backdrop: { sx: { backdropFilter: "blur(4px)" } } }}
    >
      <Box sx={{ px: { xs: 2, sm: 3 }, pt: 2.5 }}>
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <AppMark size={40} />
          {/* Escape hatch: the dialog blocks selling but never traps the user. */}
          {canAdmin ? (
            <LinkButton href="/admin" size="small" startIcon={<LayoutDashboard size={16} />}>
              Back office
            </LinkButton>
          ) : (
            <Box component="form" action={signOutAction}>
              <Button type="submit" size="small" startIcon={<LogOut size={16} />}>
                Sign out
              </Button>
            </Box>
          )}
        </Box>
        <Typography id="shift-title" component="h2" sx={{ mt: 2, fontSize: 22, fontWeight: 700, letterSpacing: "-0.02em" }}>
          Start your day
        </Typography>
        <Typography sx={{ fontSize: 14.5, color: ui.muted }}>Count the cash in the drawer and enter it as your opening cash.</Typography>
      </Box>
      <Box component="form" onSubmit={submit} noValidate sx={{ px: { xs: 2, sm: 3 }, py: 2.5, display: "flex", flexDirection: "column", gap: 2 }}>
        {registers.length === 0 ? (
          <Alert severity="warning">No tills are set up yet. Ask a manager to add one under Daily cash.</Alert>
        ) : (
          <Box role="radiogroup" aria-label="Till">
            <Typography sx={{ fontSize: 14, fontWeight: 600 }}>Till</Typography>
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 1, mt: 0.5 }}>
              {registers.map((r) => {
                const active = r.id === registerId;
                return (
                  <ButtonBase
                    key={r.id}
                    role="radio"
                    aria-checked={active}
                    disabled={r.openBy !== null}
                    onClick={() => setPicked(r.id)}
                    sx={{
                      justifyContent: "flex-start",
                      gap: 1,
                      minHeight: 56,
                      px: 1.5,
                      borderRadius: "12px",
                      border: `1px solid ${active ? ui.primary : ui.line}`,
                      boxShadow: active ? `inset 0 0 0 1px ${ui.primary}` : "none",
                      bgcolor: active ? ui.primarySoft : ui.surface,
                      "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: 2 },
                      fontWeight: 600,
                      fontSize: 15,
                      textAlign: "left",
                      "&.Mui-disabled": { bgcolor: ui.sunken, color: ui.muted },
                    }}
                  >
                    {active ? <CheckCircle2 size={19} color={ui.primary} /> : <Monitor size={19} color={ui.muted} />}
                    <Box component="span" sx={{ minWidth: 0 }}>
                      <Box component="span" sx={{ display: "block", overflowWrap: "anywhere" }}>
                        {r.name}
                      </Box>
                      {r.openBy ? (
                        <Box component="span" sx={{ display: "block", fontSize: 13, fontWeight: 450 }}>
                          Open, {r.openBy}
                        </Box>
                      ) : null}
                    </Box>
                  </ButtonBase>
                );
              })}
            </Box>
            {free.length === 0 ? (
              <Alert severity="info" sx={{ mt: 1 }}>
                Every till is in use. Ask a colleague to end their day, or a manager to add a till.
              </Alert>
            ) : null}
            {errors.registerId ? (
              <Typography variant="body2" sx={{ color: ui.bad, mt: 0.5 }}>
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
          size="medium"
          error={!!errors.openingBalance}
          helperText={errors.openingBalance ?? " "}
          slotProps={{
            htmlInput: { inputMode: "decimal", maxLength: 13 },
            input: { startAdornment: <InputAdornment position="start">৳</InputAdornment>, sx: { "& input": { fontSize: 20, fontWeight: 700 } } },
          }}
        />
        {error ? <Alert severity="error">{error}</Alert> : null}
        <Button
          type="submit"
          variant="contained"
          size="large"
          disabled={saving || free.length === 0}
          startIcon={saving ? <CircularProgress size={18} sx={{ color: "inherit" }} /> : null}
        >
          {saving ? "Starting…" : "Start day"}
        </Button>
      </Box>
    </Dialog>
  );
}
