import type { ReactNode } from "react";
import Box from "@mui/material/Box";
import EmptyState from "@/components/ui/EmptyState";
import { series, ui, tabular } from "@/theme/tokens";

export type RankedRow = { key: string; label: string; value: number; valueText: string; detail?: string };

/**
 * One measure compared across a few named things: label and value in text, a bar
 * underneath for the size. Every number is written out, so it is its own table.
 */
export default function RankedBars({ rows, label, empty, icon }: { rows: RankedRow[]; label: string; empty: string; icon?: ReactNode }) {
  const max = Math.max(...rows.map((r) => r.value), 0);
  if (max <= 0) return <EmptyState compact icon={icon} title={empty} />;
  return (
    <Box component="ul" aria-label={label} sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.5 }}>
      {rows.map((r) => (
        <Box component="li" key={r.key}>
          <Box sx={{ display: "flex", alignItems: "baseline", gap: 1.5, fontSize: 14.5 }}>
            <Box component="span" sx={{ flex: 1, minWidth: 0, fontWeight: 550, overflowWrap: "anywhere" }}>
              {r.label}
            </Box>
            {r.detail ? (
              <Box component="span" sx={{ fontSize: 13.5, color: ui.muted, whiteSpace: "nowrap", ...tabular }}>
                {r.detail}
              </Box>
            ) : null}
            <Box component="span" sx={{ fontWeight: 650, whiteSpace: "nowrap", ...tabular }}>
              {r.valueText}
            </Box>
          </Box>
          <Box aria-hidden sx={{ mt: 0.75, height: 8, borderRadius: "4px", bgcolor: ui.sunken }}>
            <Box sx={{ height: "100%", borderRadius: "0 4px 4px 0", bgcolor: series[0], width: `${(Math.max(0, r.value) / max) * 100}%`, minWidth: r.value > 0 ? "3px" : 0 }} />
          </Box>
        </Box>
      ))}
    </Box>
  );
}
