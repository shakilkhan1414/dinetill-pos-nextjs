import type { ReactNode } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { ui } from "@/theme/tokens";

/** What a list shows when it has nothing: what would be here, and what to do about it. */
export default function EmptyState({ icon, title, hint, action, compact }: { icon?: ReactNode; title: string; hint?: ReactNode; action?: ReactNode; compact?: boolean }) {
  return (
    <Box sx={{ display: "grid", justifyItems: "center", textAlign: "center", gap: 0.5, py: compact ? 3 : 6, px: 2 }}>
      {icon ? (
        <Box aria-hidden sx={{ width: 52, height: 52, mb: 1, borderRadius: "16px", display: "grid", placeItems: "center", bgcolor: ui.sunken, color: ui.muted }}>
          {icon}
        </Box>
      ) : null}
      <Typography sx={{ fontWeight: 650 }}>{title}</Typography>
      {hint ? <Typography sx={{ color: ui.muted, fontSize: 14, maxWidth: 380 }}>{hint}</Typography> : null}
      {action ? <Box sx={{ mt: 1.5 }}>{action}</Box> : null}
    </Box>
  );
}
