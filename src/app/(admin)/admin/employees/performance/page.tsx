import type { Metadata } from "next";
import { Suspense } from "react";
import { inclusiveDhakaDates, rangeLabel, toQueryString } from "@/components/dashboard/range";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { parseRangeParams } from "@/server/analytics/dashboard";
import { getEmployeePerformance } from "@/server/employees/performance";
import PageSkeleton from "@/components/admin/PageSkeleton";
import PerformanceClient from "./PerformanceClient";

export const metadata: Metadata = { title: "Employee performance" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function Performance({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser("employees.manage", "/admin/employees/performance");
  const sp = await searchParams;
  const settings = await prisma.shopSettings.findUnique({ where: { branchId: user.branchId }, select: { weekStartDay: true } });
  const { preset, range } = parseRangeParams(
    { preset: one(sp.preset), from: one(sp.from), to: one(sp.to) },
    new Date(),
    settings?.weekStartDay ?? 6,
  );
  const data = await getEmployeePerformance(prisma, user, range);
  const { from, to } = inclusiveDhakaDates(range);
  return (
    <PerformanceClient
      data={data}
      preset={preset}
      from={from}
      to={to}
      label={rangeLabel(preset, range)}
      exportHref={`/api/reports/employee-performance${toQueryString(preset, range)}&format=csv`}
    />
  );
}

export default function PerformancePage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<PageSkeleton label="performance" filters />}>
      <Performance searchParams={searchParams} />
    </Suspense>
  );
}
