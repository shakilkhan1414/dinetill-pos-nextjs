"use client";

import Box from "@mui/material/Box";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatBDT } from "@/lib/money";
import ChartTooltip, { type TooltipRow } from "./ChartTooltip";
import Panel, { EmptyState } from "./Panel";
import { CHART, compactBDT, plot } from "./chart-utils";

export type BreakdownRow = {
  name: string;
  /** 2-dp money string. */
  sales: string;
  pieces: number;
  /** Units sold (products only). */
  quantity?: number;
};

type Datum = BreakdownRow & { value: number };

const ROW_HEIGHT = 34;

/**
 * Horizontal bar breakdown by sales (one series, so one colour and no legend).
 * Tooltip adds momo pieces (and units for products).
 */
export default function BreakdownChart({
  title,
  subtitle,
  rows,
  color = CHART.primary,
  emptyTitle,
}: {
  title: string;
  subtitle?: string;
  rows: BreakdownRow[];
  color?: string;
  emptyTitle: string;
}) {
  const data: Datum[] = rows.map((r) => ({ ...r, value: plot(r.sales) }));
  const empty = data.every((d) => d.value === 0 && d.pieces === 0);
  const height = Math.max(160, data.length * ROW_HEIGHT + 32);
  const longest = data.reduce((m, d) => Math.max(m, d.name.length), 0);
  const labelWidth = Math.min(170, Math.max(80, longest * 7));

  return (
    <Panel title={title} subtitle={subtitle}>
      {empty ? (
        <EmptyState title={emptyTitle} hint="Nothing sold in this period yet." />
      ) : (
        <Box sx={{ height }} role="img" aria-label={`${title}: ${data.map((d) => `${d.name} ${formatBDT(d.sales)}`).join(", ")}`}>
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 480, height }}>
            <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 0 }} barCategoryGap={8}>
              <CartesianGrid horizontal={false} stroke={CHART.grid} />
              <XAxis
                type="number"
                tickFormatter={compactBDT}
                tickLine={false}
                axisLine={false}
                tick={{ fill: CHART.muted, fontSize: 12 }}
                allowDecimals={false}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={labelWidth}
                tickLine={false}
                axisLine={false}
                tick={{ fill: CHART.text, fontSize: 12 }}
                interval={0}
              />
              <Tooltip
                cursor={{ fill: "rgba(43,37,35,0.04)" }}
                content={({ active, payload }) => {
                  const d = active ? (payload?.[0]?.payload as Datum | undefined) : undefined;
                  if (!d) return null;
                  const rows: TooltipRow[] = [{ label: "Sales", value: formatBDT(d.sales), color }];
                  if (d.quantity !== undefined) rows.push({ label: "Units", value: String(d.quantity) });
                  rows.push({ label: "Momo pieces", value: String(d.pieces) });
                  return <ChartTooltip title={d.name} rows={rows} />;
                }}
              />
              <Bar dataKey="value" name="Sales" fill={color} radius={[0, 4, 4, 0]} maxBarSize={22} />
            </BarChart>
          </ResponsiveContainer>
        </Box>
      )}
    </Panel>
  );
}
