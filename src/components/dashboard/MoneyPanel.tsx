import Box from "@mui/material/Box";
import Panel from "@/components/ui/Panel";
import { formatBDT } from "@/lib/money";
import type { DashboardData } from "@/server/analytics/types";
import { tabular, ui } from "@/theme/tokens";

type Row = { label: string; hint?: string; value: string; sign?: "−"; strong?: boolean; color?: string };

/** From sales to what is left. Costs and profit are only there for roles that may see them. */
export default function MoneyPanel({ kpis: k }: { kpis: DashboardData["kpis"] }) {
  const rows: Row[] = [
    { label: "Discounts given", value: k.discounts },
    { label: "Refunds paid back", value: k.refunds },
    { label: "Net sales", hint: "Sales less VAT and refunds", value: k.netSales, strong: true },
  ];
  if (k.estimatedProfit !== undefined) {
    rows.push(
      { label: "Cost of items sold", hint: "From the cost price of each size", value: k.cogs ?? "0", sign: "−" },
      { label: "Purchases", hint: "Ingredients bought", value: k.purchases ?? "0", sign: "−" },
      { label: "Expenses", hint: "Rent, salary, gas and so on", value: k.expenses ?? "0", sign: "−" },
      { label: "Estimated profit", value: k.estimatedProfit, strong: true, color: Number(k.estimatedProfit) < 0 ? ui.bad : ui.good },
    );
  }
  return (
    <Panel title="Money">
      <Box component="dl" sx={{ m: 0 }}>
        {rows.map((r) => (
          <Box key={r.label} sx={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 2, py: 0.9, ...(r.strong ? { borderTop: `1px solid ${ui.line}`, mt: 0.5, pt: 1.25 } : {}) }}>
            <Box component="dt" sx={{ minWidth: 0, fontWeight: r.strong ? 700 : 500 }}>
              {r.label}
              {r.hint ? (
                <Box component="span" sx={{ display: "block", fontSize: 13, fontWeight: 400, color: ui.muted }}>
                  {r.hint}
                </Box>
              ) : null}
            </Box>
            <Box component="dd" sx={{ m: 0, whiteSpace: "nowrap", fontWeight: r.strong ? 700 : 600, fontSize: r.strong ? 17 : undefined, color: r.color, ...tabular }}>
              {r.sign && Number(r.value) !== 0 ? `${r.sign} ` : ""}
              {formatBDT(r.value)}
            </Box>
          </Box>
        ))}
      </Box>
    </Panel>
  );
}
