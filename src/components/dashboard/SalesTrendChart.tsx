"use client";

import { useState } from "react";
import dayjs from "dayjs";
import Box from "@mui/material/Box";
import { ChartColumn } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import EmptyState from "@/components/ui/EmptyState";
import Panel from "@/components/ui/Panel";
import Segmented from "@/components/ui/Segmented";
import { formatBDT } from "@/lib/money";
import type { DashboardSeries } from "@/server/analytics/types";
import { series as palette, srOnly, ui } from "@/theme/tokens";
import ChartTooltip from "./ChartTooltip";
import { compactBDT, hourLabel, plot } from "./chart-utils";

type View = "byHour" | "daily" | "weekly" | "monthly" | "yearly";
type Datum = { key: string; tick: string; title: string; sales: number; salesText: string; orders: number; pieces?: number };

const LABELS: Record<View, string> = { byHour: "Hours", daily: "Days", weekly: "Weeks", monthly: "Months", yearly: "Years" };

// Series keys are already Dhaka calendar dates; parse them as plain dates.
function toData(s: Pick<DashboardSeries, View>, view: View): Datum[] {
  const base = (p: { sales: string; orders: number; pieces?: number }) => ({ sales: plot(p.sales), salesText: formatBDT(p.sales), orders: p.orders, pieces: p.pieces });
  switch (view) {
    case "byHour": {
      // From the first to the last hour with a sale, so closed hours don't squeeze the chart.
      const from = s.byHour.findIndex((p) => p.orders > 0);
      const to = s.byHour.findLastIndex((p) => p.orders > 0);
      return from < 0 ? [] : s.byHour.slice(Math.max(0, Math.min(from, to - 6)), Math.min(24, Math.max(to, from + 6) + 1)).map((p) => ({ key: String(p.hour), tick: hourLabel(p.hour), title: `${hourLabel(p.hour)} to ${hourLabel((p.hour + 1) % 24)}`, ...base(p) }));
    }
    case "daily":
      return s.daily.map((p) => ({ key: p.date, tick: dayjs(p.date).format("D MMM"), title: dayjs(p.date).format("ddd, D MMM YYYY"), ...base(p) }));
    case "weekly":
      return s.weekly.map((p) => ({ key: p.start, tick: dayjs(p.start).format("D MMM"), title: `${dayjs(p.start).format("D MMM")} to ${dayjs(p.start).add(6, "day").format("D MMM YYYY")}`, ...base(p) }));
    case "monthly":
      return s.monthly.map((p) => ({ key: p.month, tick: dayjs(`${p.month}-01`).format("MMM"), title: dayjs(`${p.month}-01`).format("MMMM YYYY"), ...base(p) }));
    case "yearly":
      return s.yearly.map((p) => ({ key: p.year, tick: p.year, title: p.year, ...base(p) }));
  }
}

/** Sales over time. Hours and days follow the selected range; weeks, months and years end today. */
export default function SalesTrendChart({ series, rangeLabel }: { series: Pick<DashboardSeries, View>; rangeLabel: string }) {
  const oneDay = series.daily.length <= 1;
  const [view, setView] = useState<View>(oneDay ? "byHour" : "daily");
  const data = toData(series, view);
  const empty = data.every((d) => d.sales === 0 && d.orders === 0);
  const subtitle = { byHour: `${rangeLabel}, by hour of the day`, daily: rangeLabel, weekly: "Last 12 weeks", monthly: "Last 12 months", yearly: "All years" }[view];
  // One day has a single bar: nothing to compare.
  const views = (Object.keys(LABELS) as View[]).filter((v) => v !== "daily" || !oneDay);

  return (
    <Panel
      title="Sales"
      subtitle={subtitle}
      sx={{ containerType: "inline-size" }}
      action={<Segmented ariaLabel="Group sales by" value={view} onChange={setView} options={views.map((value) => ({ value, label: LABELS[value] }))} sx={{ "@container (max-width: 480px)": { display: "grid", width: "100%", "& button": { px: 0.5 } } }} />}
    >
      {empty ? (
        <EmptyState icon={<ChartColumn size={24} />} title="No sales here yet" hint="Paid orders show up as soon as they go through the till." />
      ) : (
        <>
          <Box sx={{ height: { xs: 230, sm: 280, lg: "100%" }, minHeight: { lg: 280 } }} aria-hidden>
            <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 600, height: 280 }}>
              <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="22%">
                <CartesianGrid vertical={false} stroke={ui.line} />
                <XAxis dataKey="tick" tickLine={false} axisLine={{ stroke: ui.lineStrong }} tick={{ fill: ui.muted, fontSize: 12.5 }} interval="preserveStartEnd" minTickGap={12} />
                <YAxis tickFormatter={compactBDT} tickLine={false} axisLine={false} tick={{ fill: ui.muted, fontSize: 12.5 }} width={52} allowDecimals={false} />
                <Tooltip
                  cursor={{ fill: ui.hover }}
                  content={({ active, payload }) => {
                    const d = active ? (payload?.[0]?.payload as Datum | undefined) : undefined;
                    if (!d) return null;
                    return (
                      <ChartTooltip
                        title={d.title}
                        rows={[
                          { label: "Sales", value: d.salesText, color: palette[0] },
                          { label: "Orders", value: String(d.orders) },
                          ...(d.pieces === undefined ? [] : [{ label: "Pieces", value: String(d.pieces) }]),
                        ]}
                      />
                    );
                  }}
                />
                <Bar dataKey="sales" name="Sales" fill={palette[0]} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </Box>
          <Box component="table" sx={srOnly}>
            <caption>Sales, {subtitle}</caption>
            <thead>
              <tr>
                <th>Period</th>
                <th>Sales</th>
                <th>Orders</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.key}>
                  <td>{d.title}</td>
                  <td>{d.salesText}</td>
                  <td>{d.orders}</td>
                </tr>
              ))}
            </tbody>
          </Box>
        </>
      )}
    </Panel>
  );
}
