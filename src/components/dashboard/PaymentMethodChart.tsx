"use client";

import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Decimal from "decimal.js";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { formatBDT } from "@/lib/money";
import type { PaymentMethodRow } from "@/server/analytics/types";
import ChartTooltip from "./ChartTooltip";
import Panel, { EmptyState } from "./Panel";
import { CHART, PAYMENT_METHODS, plot } from "./chart-utils";

type Datum = { key: string; label: string; color: string; amount: string; count: number; value: number; share: string };

/** Donut of payment amounts; every method is always listed in the legend. */
export default function PaymentMethodChart({ rows }: { rows: PaymentMethodRow[] }) {
  const total = rows.reduce((s, r) => s.add(r.amount), new Decimal(0));
  const data: Datum[] = PAYMENT_METHODS.map((m) => {
    const r = rows.find((x) => x.method === m.key);
    const amount = r?.amount ?? "0.00";
    const share = total.isZero() ? "0" : new Decimal(amount).div(total).mul(100).toDecimalPlaces(0).toString();
    return { key: m.key, label: m.label, color: m.color, amount, count: r?.count ?? 0, value: plot(amount), share };
  });
  const empty = total.isZero();
  const slices = data.filter((d) => d.value > 0);

  return (
    <Panel title="Payment methods" subtitle="Collected in this period">
      {empty ? (
        <EmptyState title="No payments yet" hint="Cash, card and mobile wallet takings will appear here." />
      ) : (
        <Box sx={{ display: "flex", flexDirection: { xs: "column", sm: "row", md: "column", xl: "row" }, gap: 2, alignItems: "center" }}>
          <Box sx={{ position: "relative", width: 190, height: 190, flexShrink: 0 }}>
            <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 190, height: 190 }}>
              <PieChart>
                <Pie
                  data={slices}
                  dataKey="value"
                  nameKey="label"
                  innerRadius={62}
                  outerRadius={90}
                  paddingAngle={slices.length > 1 ? 2 : 0}
                  stroke={CHART.surface}
                  strokeWidth={2}
                  startAngle={90}
                  endAngle={-270}
                  isAnimationActive={false}
                >
                  {slices.map((d) => (
                    <Cell key={d.key} fill={d.color} />
                  ))}
                </Pie>
                <Tooltip
                  content={({ active, payload }) => {
                    const d = active ? (payload?.[0]?.payload as Datum | undefined) : undefined;
                    if (!d) return null;
                    return (
                      <ChartTooltip
                        title={d.label}
                        rows={[
                          { label: "Amount", value: formatBDT(d.amount), color: d.color },
                          { label: "Payments", value: String(d.count) },
                          { label: "Share", value: `${d.share}%` },
                        ]}
                      />
                    );
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
            <Box sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none", textAlign: "center" }}>
              <Box>
                <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                  Total
                </Typography>
                <Typography sx={{ fontWeight: 700, fontSize: 15, fontVariantNumeric: "tabular-nums" }}>{formatBDT(total)}</Typography>
              </Box>
            </Box>
          </Box>
          <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, width: "100%", display: "grid", gap: 0.75 }} aria-label="Payment method totals">
            {data.map((d) => (
              <Box
                component="li"
                key={d.key}
                // Unused methods are muted with colour, not opacity (faded text fails WCAG contrast).
                sx={{ display: "flex", alignItems: "center", gap: 1, color: d.value > 0 ? "text.primary" : "text.secondary" }}
              >
                <Box sx={{ width: 10, height: 10, borderRadius: "3px", bgcolor: d.color, flexShrink: 0, opacity: d.value > 0 ? 1 : 0.4 }} aria-hidden />
                <Typography variant="body2" sx={{ fontWeight: 600, flex: 1 }}>
                  {d.label}
                </Typography>
                <Typography variant="body2" sx={{ color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
                  {d.share}%
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums", minWidth: 92, textAlign: "right", color: "inherit" }}>
                  {formatBDT(d.amount)}
                </Typography>
              </Box>
            ))}
          </Box>
        </Box>
      )}
    </Panel>
  );
}
