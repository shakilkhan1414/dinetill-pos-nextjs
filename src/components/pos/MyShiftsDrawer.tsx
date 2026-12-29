"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Drawer from "@mui/material/Drawer";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import { CalendarClock, RotateCcw } from "lucide-react";
import { listMyShiftsAction } from "@/app/(admin)/admin/register/actions";
import Badge from "@/components/ui/Badge";
import DrawerHeader from "@/components/ui/DrawerHeader";
import EmptyState from "@/components/ui/EmptyState";
import { formatBDT } from "@/lib/money";
import type { MyShift } from "@/server/register/sessions";
import { tabular, ui } from "@/theme/tokens";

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
      <Typography variant="body2" sx={{ fontWeight: 600, ...tabular, color: tone === "red" ? ui.bad : tone === "green" ? ui.good : undefined }}>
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
      slotProps={{ paper: { sx: { width: { xs: "100%", sm: 440 }, display: "flex", flexDirection: "column" } } }}
    >
      <DrawerHeader title="Past days" subtitle="Cash figures show once a day is closed" onClose={onClose} />
      <Box sx={{ flex: 1, overflowY: "auto", p: { xs: 2, sm: 2.5 } }}>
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
          <Box aria-busy="true" aria-label="Loading past days">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} variant="rounded" height={110} sx={{ mb: 1, borderRadius: "14px" }} />
            ))}
          </Box>
        ) : rows.length === 0 ? (
          <EmptyState icon={<CalendarClock size={24} />} title="No days yet" hint="Days you open at the till are listed here." />
        ) : (
          <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.25 }}>
            {rows.map((s) => {
              const diff = s.difference;
              const neg = diff !== null && diff.startsWith("-");
              const zero = diff !== null && Number(diff) === 0;
              return (
                <Box component="li" key={s.id} sx={{ p: 1.5, borderRadius: "14px", border: `1px solid ${ui.line}`, display: "grid", gap: 0.5 }}>
                  <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1 }}>
                    <Typography sx={{ fontWeight: 700 }}>{s.registerName}</Typography>
                    <Badge tone={s.status === "OPEN" ? "good" : "neutral"}>{s.status === "OPEN" ? "Open" : "Closed"}</Badge>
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
                    <Typography variant="body2">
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
