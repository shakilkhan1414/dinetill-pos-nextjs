import type { Metadata } from "next";
import { Suspense } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { AlertTriangle, Banknote, Calculator, ClipboardList, PackageX, ReceiptText, Store } from "lucide-react";
import LinkButton from "@/components/LinkButton";
import PageHeader from "@/components/admin/PageHeader";
import PageSkeleton from "@/components/admin/PageSkeleton";
import DateRangeFilter from "@/components/dashboard/DateRangeFilter";
import MoneyPanel from "@/components/dashboard/MoneyPanel";
import RankedBars from "@/components/dashboard/RankedBars";
import RecentOrders from "@/components/dashboard/RecentOrders";
import SalesTrendChart from "@/components/dashboard/SalesTrendChart";
import TeamList from "@/components/dashboard/TeamList";
import { changePercent, paymentLabel, plot } from "@/components/dashboard/chart-utils";
import { inclusiveDhakaDates, rangeLabel } from "@/components/dashboard/range";
import { orderTypeLabel } from "@/components/pos/order-ui";
import Panel from "@/components/ui/Panel";
import StatTile, { StatGrid } from "@/components/ui/StatTile";
import { prisma } from "@/lib/db";
import { formatBDT } from "@/lib/money";
import { hasPermission } from "@/lib/rbac/guard";
import { requirePageUser } from "@/lib/rbac/page";
import { getDashboard, parseRangeParams } from "@/server/analytics/dashboard";
import { countLowStock } from "@/server/stock/stock";
import { ui } from "@/theme/tokens";

export const metadata: Metadata = { title: "Dashboard" };

type SearchParams = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const orders = (n: number) => `${n} ${n === 1 ? "order" : "orders"}`;

/** "12% more than the period before"; nothing when there is no earlier figure. */
function Change({ current, previous }: { current: string | number; previous: string | number }) {
  const change = changePercent(current, previous);
  if (change === null) return "Nothing earlier to compare with";
  if (change === 0) return "Same as the period before";
  return (
    <>
      <Box component="span" sx={{ fontWeight: 650, color: change > 0 ? ui.good : ui.bad }}>
        {change > 0 ? "▲" : "▼"} {Math.abs(change)}%
      </Box>{" "}
      {change > 0 ? "more" : "less"} than the period before
    </>
  );
}

const columns = (lg: string) => ({ display: "grid", gap: 1.75, mt: 1.75, gridTemplateColumns: { xs: "minmax(0, 1fr)", lg } }) as const;

async function Dashboard({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requirePageUser("dashboard.view", "/admin");
  const sp = await searchParams;
  const settings = await prisma.shopSettings.findUnique({ where: { branchId: user.branchId }, select: { weekStartDay: true } });
  const now = new Date();
  const { preset, range } = parseRangeParams({ preset: first(sp.preset), from: first(sp.from), to: first(sp.to) }, now, settings?.weekStartDay ?? 6);
  const [data, stock] = await Promise.all([getDashboard(prisma, user, range, now), countLowStock(prisma, user)]);
  const label = rangeLabel(preset, range);
  const { from, to } = inclusiveDhakaDates(range);
  const { kpis: k, series: s, openOrders: open, previous } = data;
  const seesOrders = hasPermission(user, "orders.view_all");
  const collected = s.byPaymentMethod.reduce((n, r) => n + plot(r.amount), 0);

  return (
    <>
      <PageHeader
        title={`Hello, ${user.name.trim().split(/\s+/)[0]}`}
        description="How the shop is doing."
        actions={
          hasPermission(user, "pos.sell") ? (
            <LinkButton href="/pos" variant="contained" startIcon={<Store size={18} />}>
              Open the till
            </LinkButton>
          ) : null
        }
      />
      <Box sx={{ mb: 2 }}>
        <DateRangeFilter key={`${preset}:${from}:${to}`} preset={preset} from={from} to={to} label={label} />
      </Box>

      <StatGrid min={215}>
        <StatTile label="Sales" value={formatBDT(k.totalSales)} caption={<Change current={k.totalSales} previous={previous.sales} />} icon={<Banknote size={16} />} tone="primary" />
        <StatTile label="Orders" value={k.orders.toLocaleString("en-US")} caption={<Change current={k.orders} previous={previous.orders} />} icon={<ReceiptText size={16} />} tone="info" />
        <StatTile label="Average order" value={formatBDT(k.avgOrderValue)} caption={`${k.piecesSold.toLocaleString("en-US")} pieces sold`} icon={<Calculator size={16} />} />
        <StatTile
          label="Waiting for payment"
          value={formatBDT(open.total)}
          caption={open.count ? `${orders(open.count)} open right now` : "No open orders right now"}
          icon={<ClipboardList size={16} />}
          tone={open.count ? "warn" : "neutral"}
          href={seesOrders ? "/admin/orders?payment=UNPAID" : undefined}
        />
        {stock && stock.low + stock.out > 0 ? (
          <StatTile
            label="Stock to refill"
            value={stock.low + stock.out}
            caption={stock.out ? `${stock.out} sold out, ${stock.low} running low` : "Running low"}
            icon={stock.out ? <PackageX size={16} /> : <AlertTriangle size={16} />}
            tone={stock.out ? "bad" : "warn"}
            href="/admin/stock"
          />
        ) : null}
      </StatGrid>

      <Box sx={columns("minmax(0, 2fr) minmax(0, 1fr)")}>
        <SalesTrendChart key={label} series={s} rangeLabel={label} />
        <Panel title="Order types">
          <RankedBars label="Sales by order type" empty="No orders in this period" rows={s.byOrderType.map((r) => ({ key: r.type, label: orderTypeLabel(r.type), value: plot(r.sales), valueText: formatBDT(r.sales), detail: orders(r.orders) }))} />
          <Typography component="h3" sx={{ mt: 3, mb: 1.5, fontSize: 15, fontWeight: 700 }}>
            Paid by
          </Typography>
          <RankedBars
            label="Payments by method"
            empty="No payments in this period"
            rows={s.byPaymentMethod.map((r) => ({ key: r.method, label: paymentLabel(r.method), value: plot(r.amount), valueText: formatBDT(r.amount), detail: collected ? `${Math.round((plot(r.amount) / collected) * 100)}%` : undefined }))}
          />
        </Panel>
      </Box>

      <Box sx={columns("repeat(2, minmax(0, 1fr))")}>
        <Panel title="Best sellers" subtitle="By sales">
          <RankedBars label="Best sellers by sales" empty="Nothing sold in this period" rows={s.byProduct.slice(0, 8).map((r) => ({ key: r.name, label: r.name, value: plot(r.sales), valueText: formatBDT(r.sales), detail: `${r.quantity} sold` }))} />
        </Panel>
        <Panel title="Categories" subtitle="By sales">
          <RankedBars label="Sales by category" empty="Nothing sold in this period" rows={s.byCategory.slice(0, 8).map((r) => ({ key: r.name, label: r.name, value: plot(r.sales), valueText: formatBDT(r.sales) }))} />
        </Panel>
      </Box>

      <Box sx={columns("repeat(2, minmax(0, 1fr))")}>
        <RecentOrders rows={data.recentOrders} allHref={seesOrders ? "/admin/orders" : undefined} />
        <Box sx={{ display: "grid", gap: 1.75, alignContent: "start" }}>
          <MoneyPanel kpis={k} />
          <TeamList rows={s.byEmployee} />
        </Box>
      </Box>
    </>
  );
}

export default function AdminHomePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<PageSkeleton label="dashboard" filters tiles={4} rows={2} rowHeight={340} />}>
      <Dashboard searchParams={searchParams} />
    </Suspense>
  );
}
