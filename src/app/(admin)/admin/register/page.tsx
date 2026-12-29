import type { Metadata } from "next";
import { Suspense } from "react";
import { prisma } from "@/lib/db";
import { inclusiveDhakaDates, rangeLabel } from "@/components/dashboard/range";
import { requirePageUser } from "@/lib/rbac/page";
import { parseRangeParams } from "@/server/analytics/dashboard";
import { parseRegisterUrl } from "@/server/register/schemas";
import { listRegistersAdmin, listSessions } from "@/server/register/sessions";
import PageSkeleton from "@/components/admin/PageSkeleton";
import RegisterClient from "./RegisterClient";

export const metadata: Metadata = { title: "Daily cash" };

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
  const [first, tills] = await Promise.all([query(url.page), listRegistersAdmin(prisma, user)]);
  const lastPage = Math.max(1, Math.ceil(first.total / url.pageSize));
  const page = Math.min(url.page, lastPage);
  const result = page === url.page ? first : await query(page);

  return (
    <RegisterClient
      rows={result.rows}
      tills={tills}
      total={result.total}
      state={{ status: url.status, page, pageSize: url.pageSize }}
      preset={preset}
      from={from}
      to={to}
      label={rangeLabel(preset, range)}
    />
  );
}

export default function RegisterPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<PageSkeleton label="daily cash" filters />}>
      <Register searchParams={searchParams} />
    </Suspense>
  );
}
