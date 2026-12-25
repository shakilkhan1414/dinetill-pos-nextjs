import type { Metadata } from "next";
import { Suspense } from "react";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import { inclusiveDhakaDates, rangeLabel } from "@/components/dashboard/range";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { parseRangeParams } from "@/server/analytics/dashboard";
import { getMomoSalesReport } from "@/server/reports/momo-sales";
import MomoSalesClient from "./MomoSalesClient";

export const metadata: Metadata = { title: "Momo Sales Report · Momobucks POS" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function MomoSales({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser("reports.sales", "/admin/reports/momo-sales");
  const sp = await searchParams;
  const settings = await prisma.shopSettings.findUnique({ where: { branchId: user.branchId }, select: { weekStartDay: true } });
  const { preset, range } = parseRangeParams(
    { preset: one(sp.preset), from: one(sp.from), to: one(sp.to) },
    new Date(),
    settings?.weekStartDay ?? 6,
  );
  const report = await getMomoSalesReport(prisma, user, range);
  const { from, to } = inclusiveDhakaDates(range);
  return (
    <MomoSalesClient
      report={report}
      preset={preset}
      from={from}
      to={to}
      label={rangeLabel(preset, range)}
    />
  );
}

function Skel() {
  return (
    <Box sx={{ maxWidth: 1360 }} aria-busy="true" aria-label="Loading report">
      <Skeleton variant="text" width={120} />
      <Skeleton variant="rounded" height={42} width={300} sx={{ mb: 4 }} />
      <Skeleton variant="rounded" height={36} sx={{ maxWidth: 620, mb: 3 }} />
      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", md: "repeat(3, 1fr)" } }}>
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} variant="rounded" height={110} sx={{ borderRadius: "14px" }} />
        ))}
      </Box>
      <Skeleton variant="rounded" height={320} sx={{ mt: 3, borderRadius: "14px" }} />
    </Box>
  );
}

export default function MomoSalesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<Skel />}>
      <MomoSales searchParams={searchParams} />
    </Suspense>
  );
}
