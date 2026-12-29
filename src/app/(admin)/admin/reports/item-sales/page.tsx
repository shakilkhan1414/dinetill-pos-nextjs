import type { Metadata } from "next";
import { Suspense } from "react";
import { inclusiveDhakaDates, rangeLabel } from "@/components/dashboard/range";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { parseRangeParams } from "@/server/analytics/dashboard";
import { getItemSalesReport } from "@/server/reports/item-sales";
import PageSkeleton from "@/components/admin/PageSkeleton";
import ItemSalesClient from "./ItemSalesClient";

export const metadata: Metadata = { title: "Item sales" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function ItemSales({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser("reports.sales", "/admin/reports/item-sales");
  const sp = await searchParams;
  const settings = await prisma.shopSettings.findUnique({ where: { branchId: user.branchId }, select: { weekStartDay: true } });
  const { preset, range } = parseRangeParams(
    { preset: one(sp.preset), from: one(sp.from), to: one(sp.to) },
    new Date(),
    settings?.weekStartDay ?? 6,
  );
  const report = await getItemSalesReport(prisma, user, range);
  const { from, to } = inclusiveDhakaDates(range);
  return (
    <ItemSalesClient
      report={report}
      preset={preset}
      from={from}
      to={to}
      label={rangeLabel(preset, range)}
    />
  );
}

export default function ItemSalesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<PageSkeleton label="item sales" tiles={6} />}>
      <ItemSales searchParams={searchParams} />
    </Suspense>
  );
}
