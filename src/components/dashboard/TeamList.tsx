import Box from "@mui/material/Box";
import { Users } from "lucide-react";
import EmptyState from "@/components/ui/EmptyState";
import Panel from "@/components/ui/Panel";
import { formatBDT } from "@/lib/money";
import type { EmployeeRow } from "@/server/analytics/types";
import { ui, tabular } from "@/theme/tokens";

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

/** Sales per cashier in the selected range. */
export default function TeamList({ rows }: { rows: EmployeeRow[] }) {
  return (
    <Panel title="Team" subtitle="Paid orders by cashier">
      {rows.length === 0 ? (
        <EmptyState compact icon={<Users size={24} />} title="No sales in this period" />
      ) : (
        <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
          {rows.map((r) => (
            <Box component="li" key={r.userId} sx={{ display: "flex", alignItems: "center", gap: 1.5, py: 1.1, "&:not(:last-of-type)": { borderBottom: `1px solid ${ui.line}` } }}>
              <Box aria-hidden sx={{ width: 36, height: 36, flexShrink: 0, borderRadius: "50%", display: "grid", placeItems: "center", bgcolor: ui.primarySoft, color: ui.primaryStrong, fontSize: 13, fontWeight: 700 }}>
                {initials(r.name)}
              </Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Box sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>{r.name}</Box>
                <Box sx={{ fontSize: 13.5, color: ui.muted, ...tabular }}>
                  {r.orders} {r.orders === 1 ? "order" : "orders"}
                </Box>
              </Box>
              <Box sx={{ fontWeight: 650, ...tabular }}>{formatBDT(r.sales)}</Box>
            </Box>
          ))}
        </Box>
      )}
    </Panel>
  );
}
