"use client";

import { useState } from "react";
import dayjs from "dayjs";
import Box from "@mui/material/Box";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatBDT } from "@/lib/money";
import type { DashboardSeries } from "@/server/analytics/types";
import ChartTooltip from "./ChartTooltip";
import Panel, { EmptyState } from "./Panel";
import { CHART, compactBDT, plot } from "./chart-utils";

type Granularity = "daily" | "weekly" | "monthly" | "yearly";

type Datum = { key: string; tick: string; title: string; sales: number; salesText: string; orders: number; pieces: number };

const TABS: { value: Granularity; label: string }[] = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

// Series keys are already Dhaka calendar dates; parse them as plain dates.
function toData(series: Pick<DashboardSeries, Granularity>, g: Granularity): Datum[] {
  const base = (s: { sales: string; orders: number; pieces: number }) => ({
    sales: plot(s.sales),
    salesText: formatBDT(s.sales),
    orders: s.orders,
    pieces: s.pieces,
  });
  switch (g) {
    case "daily":
      return series.daily.map((p) => {
        const d = dayjs(p.date);
        return { key: p.date, tick: d.format("D MMM"), title: d.format("ddd, D MMM YYYY"), ...base(p) };
      });
    case "weekly":
      return series.weekly.map((p) => {
        const d = dayjs(p.start);
        return {
          key: p.start,
          tick: d.format("D MMM"),
          title: `Week of ${d.format("D MMM")} – ${d.add(6, "day").format("D MMM YYYY")}`,
          ...base(p),
        };
      });
    case "monthly":
      return series.monthly.map((p) => {
        const d = dayjs(`${p.month}-01`);
        return { key: p.month, tick: d.format("MMM YY"), title: d.format("MMMM YYYY"), ...base(p) };
      });
    case "yearly":
      return series.yearly.map((p) => ({ key: p.year, tick: p.year, title: p.year, ...base(p) }));
  }
}

/** Sales over time. Daily follows the selected range; the rest are anchored to today. */
export default function SalesTrendChart({
  series,
  rangeLabel,
}: {
  series: Pick<DashboardSeries, Granularity>;
  rangeLabel: string;
}) {
  const [tab, setTab] = useState<Granularity>("daily");
  const data = toData(series, tab);
  const empty = data.every((d) => d.sales === 0 && d.orders === 0);
  const subtitle = {
    daily: rangeLabel,
    weekly: "Last 12 weeks",
    monthly: "Last 12 months",
    yearly: "All years",
  }[tab];

  return (
    <Panel
      title="Sales trend"
      subtitle={subtitle}
      action={
        <Tabs
          value={tab}
          onChange={(_, v: Granularity) => setTab(v)}
          aria-label="Trend granularity"
          sx={{
            minHeight: 34,
            bgcolor: "#F7F0E5",
            borderRadius: "10px",
            p: "3px",
            "& .MuiTabs-indicator": { display: "none" },
            "& .MuiTab-root": {
              minHeight: 28,
              minWidth: 0,
              px: 1.5,
              py: 0.5,
              borderRadius: "8px",
              textTransform: "none",
              fontWeight: 600,
              fontSize: 13,
              color: "text.secondary",
            },
            "& .MuiTab-root.Mui-selected": { bgcolor: "#FFFFFF", color: "text.primary", boxShadow: "0 1px 2px rgba(43,37,35,0.12)" },
          }}
        >
          {TABS.map((t) => (
            <Tab key={t.value} value={t.value} label={t.label} disableRipple />
          ))}
        </Tabs>
      }
    >
      {empty ? (
        <EmptyState
          title={
            tab === "daily"
              ? "No sales yet in this period"
              : tab === "yearly"
                ? "No sales recorded yet"
                : `No sales in the ${subtitle.toLowerCase()}`
          }
          hint="Paid orders will chart here as soon as they ring through the till." height={280} />
      ) : (
        <Box sx={{ height: 280 }} role="img" aria-label={`Sales trend, ${subtitle}`}>
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 600, height: 280 }}>
            <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="22%">
              <CartesianGrid vertical={false} stroke={CHART.grid} />
              <XAxis
                dataKey="tick"
                tickLine={false}
                axisLine={{ stroke: CHART.grid }}
                tick={{ fill: CHART.muted, fontSize: 12 }}
                interval="preserveStartEnd"
                minTickGap={12}
              />
              <YAxis
                tickFormatter={compactBDT}
                tickLine={false}
                axisLine={false}
                tick={{ fill: CHART.muted, fontSize: 12 }}
                width={56}
                allowDecimals={false}
              />
              <Tooltip
                cursor={{ fill: "rgba(178,58,40,0.06)" }}
                content={({ active, payload }) => {
                  const d = active ? (payload?.[0]?.payload as Datum | undefined) : undefined;
                  if (!d) return null;
                  return (
                    <ChartTooltip
                      title={d.title}
                      rows={[
                        { label: "Sales", value: d.salesText, color: CHART.primary },
                        { label: "Orders", value: String(d.orders) },
                        { label: "Pieces sold", value: String(d.pieces) },
                      ]}
                    />
                  );
                }}
              />
              <Bar dataKey="sales" name="Sales" fill={CHART.primary} radius={[4, 4, 0, 0]} maxBarSize={40} />
            </BarChart>
          </ResponsiveContainer>
        </Box>
      )}
    </Panel>
  );
}
