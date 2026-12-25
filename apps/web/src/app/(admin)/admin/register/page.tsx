import type { Metadata } from "next";
import { Suspense } from "react";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import { prisma } from "@/lib/db";
import { inclusiveDhakaDates, rangeLabel } from "@/components/dashboard/range";
import { requirePageUser } from "@/lib/rbac/page";
import { parseRangeParams } from "@/server/analytics/dashboard";
import { parseRegisterUrl } from "@/server/register/schemas";
import { listSessions } from "@/server/register/sessions";
import RegisterClient from "./RegisterClient";

export const metadata: Metadata = { title: "Daily cash · Momobucks POS" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function Register({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser("register.manage", "/admin/register");
  const sp = await searchParams;
  const url = parseRegisterUrl(sp);
  const settings = await prisma.shopSettings.findUnique({ where: { branchId: user.branchId }, select: { weekStartDay: true } });
  // Today / yesterday / this week / this month / last month / custom — same filter as the reports.
  const { preset, range } = parseRangeParams(
    { preset: one(sp.preset), from: one(sp.from), to: one(sp.to) },
    new Date(),
    settings?.weekStartDay ?? 6,
  );
  const { from, to } = inclusiveDhakaDates(range);
  const query = (page: number) =>
    listSessions(prisma, user, { status: url.status ?? undefined, from, to, page, pageSize: url.pageSize });
  const first = await query(url.page);
  const lastPage = Math.max(1, Math.ceil(first.total / url.pageSize));
  const page = Math.min(url.page, lastPage);
  const result = page === url.page ? first : await query(page);

  return (
    <RegisterClient
      rows={result.rows}
      total={result.total}
      state={{ status: url.status, page, pageSize: url.pageSize }}
      preset={preset}
      from={from}
      to={to}
      label={rangeLabel(preset, range)}
    />
  );
}

function RegisterSkeleton() {
  return (
    <Box sx={{ maxWidth: 1360 }} aria-busy="true" aria-label="Loading the cash register">
      <Skeleton variant="rounded" width={120} height={16} sx={{ mb: 1 }} />
      <Skeleton variant="rounded" width={260} height={40} sx={{ mb: 3 }} />
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 2, mb: 3 }}>
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} variant="rounded" height={120} sx={{ borderRadius: "18px" }} />
        ))}
      </Box>
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} variant="rounded" height={56} sx={{ mb: 1, borderRadius: "14px" }} />
      ))}
    </Box>
  );
}

export default function RegisterPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<RegisterSkeleton />}>
      <Register searchParams={searchParams} />
    </Suspense>
  );
}
