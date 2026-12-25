import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import { ShoppingCart } from "lucide-react";
import LinkButton from "@/components/LinkButton";
import PageHeader from "@/components/admin/PageHeader";
import BreakdownChart from "@/components/dashboard/BreakdownChart";
import DateRangeFilter from "@/components/dashboard/DateRangeFilter";
import EmployeeTable from "@/components/dashboard/EmployeeTable";
import KpiGrid, { type KpiItem } from "@/components/dashboard/KpiGrid";
import PaymentMethodChart from "@/components/dashboard/PaymentMethodChart";
import RecentOrders from "@/components/dashboard/RecentOrders";
import SalesTrendChart from "@/components/dashboard/SalesTrendChart";
import { CHART } from "@/components/dashboard/chart-utils";
import { inclusiveDhakaDates, rangeLabel } from "@/components/dashboard/range";
import { prisma } from "@/lib/db";
import { formatBDT } from "@/lib/money";
import { hasPermission } from "@/lib/rbac/guard";
import { requirePageUser } from "@/lib/rbac/page";
import { getDashboard, parseRangeParams } from "@/server/analytics/dashboard";
import type { DashboardData } from "@/server/analytics/types";

export const metadata: Metadata = { title: "Dashboard · Momobucks POS" };

type SearchParams = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function salesKpis(k: DashboardData["kpis"]): KpiItem[] {
  return [
    { key: "sales", icon: "sales", label: "Total sales", value: formatBDT(k.totalSales), caption: "Paid orders, incl. tax", emphasis: true },
    { key: "orders", icon: "orders", label: "Orders", value: String(k.orders), caption: "Paid · cancelled excluded", tone: "charcoal" },
    { key: "pieces", icon: "pieces", label: "Momo pieces sold", value: k.momoPieces.toLocaleString("en-US"), caption: "Net of refunded items", tone: "saffron" },
    { key: "net", icon: "net", label: "Net revenue", value: formatBDT(k.netSales), caption: "Sales − tax − refunds", tone: "green" },
    { key: "aov", icon: "aov", label: "Avg order value", value: formatBDT(k.avgOrderValue), caption: "Per paid order", tone: "charcoal" },
    { key: "discounts", icon: "discounts", label: "Discounts", value: formatBDT(k.discounts), caption: "Item + order discounts", tone: "saffron" },
    { key: "refunds", icon: "refunds", label: "Refunds", value: formatBDT(k.refunds), caption: "Issued in this period", tone: "red" },
  ];
}

function openOrdersKpi(o: DashboardData["openOrders"], canOpenOrders: boolean): KpiItem {
  return {
    key: "openOrders",
    icon: "openOrders",
    label: "Unpaid open orders",
    value: formatBDT(o.total),
    caption: o.count === 0 ? "No unpaid orders · not counted as sales" : `${o.count} unpaid ${o.count === 1 ? "order" : "orders"} · not counted as sales`,
    tone: "saffron",
    href: canOpenOrders ? "/admin/orders?payment=UNPAID" : undefined,
  };
}

function financialKpis(k: DashboardData["kpis"]): KpiItem[] | null {
  if (k.expenses === undefined || k.estimatedProfit === undefined || k.cogs === undefined) return null;
  return [
    { key: "purchases", icon: "purchases", label: "Purchases", value: formatBDT(k.purchases ?? "0"), caption: "Ingredients bought in this period", tone: "saffron" },
    { key: "expenses", icon: "expenses", label: "Expenses", value: formatBDT(k.expenses), caption: "Rent, salary, gas and other costs", tone: "red" },
    {
      key: "profit",
      icon: "profit",
      label: "Estimated profit",
      value: formatBDT(k.estimatedProfit),
      caption: "Net sales − purchases − expenses",
      tone: "green",
    },
    { key: "cost", icon: "cost", label: "Cost of items sold", value: formatBDT(k.cogs), caption: "From product cost prices (snapshot at sale)", tone: "saffron" },
  ];
}

function highlightKpis(d: DashboardData): KpiItem[] {
  return [
    {
      key: "bestMomo",
      icon: "bestMomo",
      label: "Best-selling momo",
      value: d.bestSellingMomo?.name ?? "—",
      caption: d.bestSellingMomo ? `${d.bestSellingMomo.pieces.toLocaleString("en-US")} pieces` : "No momos sold yet",
      tone: "saffron",
    },
    {
      key: "bestCategory",
      icon: "bestCategory",
      label: "Best category",
      value: d.bestCategory?.name ?? "—",
      caption: d.bestCategory ? `${formatBDT(d.bestCategory.sales)} in sales` : "No sales yet",
      tone: "red",
    },
  ];
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <Typography
      component="h2"
      variant="overline"
      sx={{ display: "block", color: "text.secondary", mt: { xs: 3.5, md: 4 }, mb: 1.25, lineHeight: 1.6 }}
    >
      {children}
    </Typography>
  );
}

async function Dashboard({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requirePageUser("dashboard.view", "/admin");
  const sp = await searchParams;
  const settings = await prisma.shopSettings.findUnique({
    where: { branchId: user.branchId },
    select: { weekStartDay: true },
  });
  const now = new Date();
  const { preset, range } = parseRangeParams(
    { preset: first(sp.preset), from: first(sp.from), to: first(sp.to) },
    now,
    settings?.weekStartDay ?? 6,
  );
  const data = await getDashboard(prisma, user, range, now);
  const label = rangeLabel(preset, range);
  const { from, to } = inclusiveDhakaDates(range);
  const firstName = user.name.trim().split(/\s+/)[0] || user.name;
  const financial = financialKpis(data.kpis);
  const s = data.series;

  return (
    <Box sx={{ maxWidth: 1360 }}>
      <PageHeader
        overline="Dashboard"
        title={`Welcome, ${firstName}`}
        description="How the shop is doing — real orders only, in Dhaka time."
        actions={
          hasPermission(user, "pos.sell") ? (
            <LinkButton href="/pos" variant="contained" startIcon={<ShoppingCart size={18} />}>
              Open the POS
            </LinkButton>
          ) : null
        }
      />

      <DateRangeFilter key={`${preset}:${from}:${to}`} preset={preset} from={from} to={to} label={label} />

      <SectionLabel>Open now</SectionLabel>
      <KpiGrid items={[openOrdersKpi(data.openOrders, hasPermission(user, "orders.view_all"))]} columns={4} />

      <SectionLabel>Sales</SectionLabel>
      <KpiGrid items={salesKpis(data.kpis)} columns={4} />

      {financial ? (
        <>
          <SectionLabel>Financials</SectionLabel>
          <KpiGrid items={financial} columns={3} />
        </>
      ) : null}

      <SectionLabel>Highlights</SectionLabel>
      <KpiGrid items={highlightKpis(data)} columns={3} />

      <SectionLabel>Performance</SectionLabel>
      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "minmax(0, 2fr) minmax(0, 1fr)" } }}>
        <SalesTrendChart series={{ daily: s.daily, weekly: s.weekly, monthly: s.monthly, yearly: s.yearly }} rangeLabel={label} />
        <PaymentMethodChart rows={s.byPaymentMethod} />
      </Box>
      <Box sx={{ display: "grid", gap: 2, mt: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "repeat(2, minmax(0, 1fr))" } }}>
        <BreakdownChart title="Sales by category" subtitle={label} rows={s.byCategory} emptyTitle="No category sales yet" />
        <BreakdownChart
          title="Top products"
          subtitle="Top 10 by sales"
          rows={s.byProduct}
          color={CHART.secondary}
          emptyTitle="No products sold yet"
        />
      </Box>
      <Box sx={{ display: "grid", gap: 2, mt: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "repeat(2, minmax(0, 1fr))" } }}>
        <EmployeeTable rows={s.byEmployee} />
      </Box>
      <Box sx={{ mt: 2 }}>
        <RecentOrders rows={data.recentOrders} />
      </Box>
    </Box>
  );
}

function DashboardSkeleton() {
  const card = (k: number, h = 132) => <Skeleton key={k} variant="rounded" height={h} sx={{ borderRadius: "14px" }} />;
  return (
    <Box sx={{ maxWidth: 1360 }} aria-busy="true" aria-label="Loading dashboard">
      <Skeleton variant="text" width={120} />
      <Skeleton variant="rounded" height={42} width={300} sx={{ mb: 4 }} />
      <Skeleton variant="rounded" height={36} sx={{ maxWidth: 620, mb: 4 }} />
      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", md: "repeat(4, 1fr)" } }}>
        {Array.from({ length: 8 }, (_, i) => card(i))}
      </Box>
      <Box sx={{ display: "grid", gap: 2, mt: 4, gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "2fr 1fr" } }}>
        {card(100, 360)}
        {card(101, 360)}
      </Box>
    </Box>
  );
}

export default function AdminHomePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <Dashboard searchParams={searchParams} />
    </Suspense>
  );
}
