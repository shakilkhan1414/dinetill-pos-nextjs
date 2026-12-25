import type { Metadata } from "next";
import { Suspense } from "react";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import { inclusiveDhakaDates, rangeLabel, toSearchParams } from "@/components/dashboard/range";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/check";
import { requirePageUser } from "@/lib/rbac/page";
import { parseRangeParams } from "@/server/analytics/dashboard";
import { listOrders } from "@/server/orders/queries";
import { parseOrdersUrl } from "@/server/orders/schemas";
import OrdersClient from "./OrdersClient";

export const metadata: Metadata = { title: "Orders · Momobucks POS" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function Orders({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser("orders.view_all", "/admin/orders");
  const sp = await searchParams;
  const settings = await prisma.shopSettings.findUnique({ where: { branchId: user.branchId }, select: { weekStartDay: true } });
  const { preset, range } = parseRangeParams(
    { preset: one(sp.preset), from: one(sp.from), to: one(sp.to) },
    new Date(),
    settings?.weekStartDay ?? 6,
  );
  const { from, to } = inclusiveDhakaDates(range);
  const parsed = parseOrdersUrl(sp);
  // payment=UNPAID means open unpaid orders (cancelled ones are not "open"); an unpaid bill can be
  // from any day, so without an explicit date range the dates are not applied.
  const url = parsed.payment && !parsed.status ? { ...parsed, status: "OPEN" as const } : parsed;
  const anyDate = !!parsed.payment && !one(sp.preset);

  const query = (page: number) =>
    listOrders(prisma, user, {
      search: url.search || undefined,
      cashierId: url.cashierId ?? undefined,
      method: url.method ?? undefined,
      status: url.status ?? undefined,
      from: anyDate ? undefined : from,
      to: anyDate ? undefined : to,
      page,
      pageSize: url.pageSize,
    });
  const [first, cashiers] = await Promise.all([
    query(url.page),
    prisma.user.findMany({
      where: { branchId: user.branchId },
      select: { id: true, name: true, deletedAt: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
  ]);
  // A page past the end (e.g. a stale link) shows the last page instead of "no orders".
  const lastPage = Math.max(1, Math.ceil(first.total / url.pageSize));
  const page = Math.min(url.page, lastPage);
  const result = page === url.page ? first : await query(page);

  const rangeParams = Object.fromEntries(Object.entries(toSearchParams(preset, range)).filter(([, v]) => v !== undefined)) as Record<
    string,
    string
  >;

  return (
    <OrdersClient
      rows={result.rows}
      total={result.total}
      totals={result.totals}
      state={{ ...url, page }}
      range={{ preset, from, to, label: rangeLabel(preset, range), params: rangeParams }}
      cashiers={cashiers.map((c) => ({ id: c.id, name: c.deletedAt ? `${c.name} (removed)` : c.name }))}
      can={{
        print: hasPermission(user, "pos.sell"),
        cancel: hasPermission(user, "orders.cancel"),
        refund: hasPermission(user, "orders.refund"),
      }}
    />
  );
}

function OrdersSkeleton() {
  return (
    <Box sx={{ maxWidth: 1360 }} aria-busy="true" aria-label="Loading orders">
      <Skeleton variant="rounded" width={120} height={16} sx={{ mb: 1 }} />
      <Skeleton variant="rounded" width={220} height={40} sx={{ mb: 3 }} />
      <Skeleton variant="rounded" height={40} sx={{ mb: 2, maxWidth: 640, borderRadius: "14px" }} />
      <Skeleton variant="rounded" height={56} sx={{ mb: 2, borderRadius: "14px" }} />
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} variant="rounded" height={56} sx={{ mb: 1, borderRadius: "14px" }} />
      ))}
    </Box>
  );
}

export default function OrdersPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<OrdersSkeleton />}>
      <Orders searchParams={searchParams} />
    </Suspense>
  );
}
