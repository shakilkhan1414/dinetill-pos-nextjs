"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import { ClipboardList, RotateCcw, X } from "lucide-react";
import { listMyShiftsAction } from "@/app/(admin)/admin/register/actions";
import { formatBDT } from "@/lib/money";
import type { MyShift } from "@/server/register/sessions";
import { brand } from "@/theme/theme";

const dateTime = new Intl.DateTimeFormat("en-US", {
  day: "2-digit",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Dhaka",
});

function Line({ label, value, tone }: { label: string; value: string; tone?: "red" | "green" }) {
  return (
    <Box sx={{ display: "flex", justifyContent: "space-between", gap: 2 }}>
      <Typography variant="body2" sx={{ color: "text.secondary" }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 700, color: tone === "red" ? brand.redDark : tone === "green" ? "#1E6B35" : undefined }}>
        {value}
      </Typography>
    </Box>
  );
}

/** The cashier's own shifts, newest first. Counted / expected / difference show only after close. */
export default function MyShiftsDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [rows, setRows] = useState<MyShift[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    setError(null);
    let res: Awaited<ReturnType<typeof listMyShiftsAction>>;
    try {
      res = await listMyShiftsAction();
    } catch {
      res = { ok: false, error: "Couldn't reach the server. Please try again." };
    }
    if (n !== seq.current) return;
    setLoading(false);
    if (res.ok) setRows(res.data.rows);
    else setError(res.error);
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(t);
  }, [open, load]);

  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      slotProps={{ paper: { sx: { width: { xs: "100%", sm: 440 }, bgcolor: brand.cream, display: "flex", flexDirection: "column" } } }}
    >
      <Box
        sx={{
          px: 2.5,
          py: 2,
          display: "flex",
          alignItems: "center",
          gap: 1,
          bgcolor: brand.charcoal,
          color: brand.cream,
          backgroundImage: "radial-gradient(20rem 8rem at 0% 0%, rgba(178,58,40,0.55), transparent 70%)",
        }}
      >
        <ClipboardList size={22} color={brand.saffron} aria-hidden />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="h2" sx={{ fontFamily: "var(--font-display), Georgia, serif", fontSize: 22, lineHeight: 1.2 }} noWrap>
            My shifts
          </Typography>
          <Typography variant="caption" sx={{ color: "rgba(251,246,238,0.7)" }}>
            Cash figures show once a shift is closed
          </Typography>
        </Box>
        <IconButton onClick={onClose} aria-label="Close my shifts" sx={{ color: brand.cream }}>
          <X size={22} />
        </IconButton>
      </Box>
      <Box sx={{ flex: 1, overflowY: "auto", p: 2.5 }}>
        {error ? (
          <Alert
            severity="error"
            action={
              <Button color="inherit" size="small" startIcon={<RotateCcw size={16} />} onClick={() => void load()}>
                Retry
              </Button>
            }
          >
            {error}
          </Alert>
        ) : loading && rows.length === 0 ? (
          <Box aria-busy="true" aria-label="Loading my shifts">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} variant="rounded" height={110} sx={{ mb: 1, borderRadius: "14px" }} />
            ))}
          </Box>
        ) : rows.length === 0 ? (
          <Box sx={{ display: "grid", justifyItems: "center", gap: 1, py: 6, textAlign: "center" }}>
            <ClipboardList size={40} color={brand.muted} aria-hidden />
            <Typography sx={{ fontWeight: 700 }}>No shifts yet</Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Shifts you open will be listed here.
            </Typography>
          </Box>
        ) : (
          <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.25 }}>
            {rows.map((s) => {
              const diff = s.difference;
              const neg = diff !== null && diff.startsWith("-");
              const zero = diff !== null && Number(diff) === 0;
              return (
                <Box component="li" key={s.id} sx={{ p: 1.5, borderRadius: "14px", bgcolor: "#FFFFFF", border: 1, borderColor: "divider", display: "grid", gap: 0.5 }}>
                  <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1 }}>
                    <Typography sx={{ fontWeight: 800 }}>{s.registerName}</Typography>
                    <Chip size="small" label={s.status === "OPEN" ? "Open" : "Closed"} sx={{ height: 22, fontWeight: 700, bgcolor: s.status === "OPEN" ? "#DDF0E0" : "#EEE7DA" }} />
                  </Box>
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    {dateTime.format(new Date(s.openedAt))}
                    {s.closedAt ? ` → ${dateTime.format(new Date(s.closedAt))}` : " → now"}
                  </Typography>
                  <Line label="Opening cash" value={formatBDT(s.openingBalance)} />
                  {s.status === "CLOSED" ? (
                    <>
                      {s.expectedBalance !== null ? <Line label="Expected" value={formatBDT(s.expectedBalance)} /> : null}
                      {s.countedBalance !== null ? <Line label="Counted" value={formatBDT(s.countedBalance)} /> : null}
                      {diff !== null ? (
                        <Line label="Difference" value={`${zero ? "" : neg ? "" : "+"}${formatBDT(diff)}`} tone={zero ? "green" : "red"} />
                      ) : null}
                    </>
                  ) : null}
                  {s.note ? (
                    <Typography variant="body2" sx={{ fontStyle: "italic" }}>
                      {s.note}
                    </Typography>
                  ) : null}
                </Box>
              );
            })}
          </Box>
        )}
      </Box>
    </Drawer>
  );
}
