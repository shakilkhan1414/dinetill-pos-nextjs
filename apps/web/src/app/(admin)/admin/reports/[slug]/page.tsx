import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import { inclusiveDhakaDates, rangeLabel } from "@/components/dashboard/range";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/check";
import { requirePageUser } from "@/lib/rbac/page";
import { DomainError } from "@/server/errors";
import { getReport } from "@/server/reports/framework";
import { parseReportParams } from "@/server/reports/params";
import "@/server/reports/registry";
import ReportClient from "./ReportClient";

export const metadata: Metadata = { title: "Report · Momobucks POS" };

type Params = Promise<{ slug: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function Report({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { slug } = await params;
  // Signed-in admin user first (same gate as every /admin page); the
  // definition's own permission (reports.sales / reports.financial /
  // expenses.manage …) decides below.
  const user = await requirePageUser("dashboard.view", `/admin/reports/${slug}`);
  const def = getReport(slug);
  if (!def) notFound();
  if (!hasPermission(user, def.permission)) redirect("/forbidden");

  const sp = await searchParams;
  const settings = await prisma.shopSettings.findUnique({ where: { branchId: user.branchId }, select: { weekStartDay: true } });
  const parsed = parseReportParams((k) => one(sp[k]), def, settings?.weekStartDay ?? 6);
  if (!parsed.ok) notFound(); // lenient parsing never fails
  const { params: p, preset, warning } = parsed.value;

  let result;
  let error: string | null = null;
  try {
    result = await def.run(prisma, user, p);
    // A page past the end (stale link) shows the last page.
    if (p.pageSize !== "all" && result.rows.length === 0 && result.total > 0) {
      p.page = Math.max(1, Math.ceil(result.total / p.pageSize));
      result = await def.run(prisma, user, p);
    }
  } catch (e) {
    if (!(e instanceof DomainError)) throw e;
    error = e.message;
    result = { columns: [], rows: [], total: 0 };
  }

  const { from, to } = inclusiveDhakaDates(p.range);
  return (
    <ReportClient
      key={slug}
      report={{ slug: def.slug, title: def.title, description: def.description, group: def.group, filters: def.filters ?? [] }}
      result={result}
      error={error}
      warning={warning ?? null}
      state={{ preset, from, to, label: rangeLabel(preset, p.range), search: p.search ?? "", sort: p.sort ?? null, page: p.page, pageSize: p.pageSize, extra: p.extra ?? {} }}
    />
  );
}

function Skel() {
  return (
    <Box sx={{ maxWidth: 1360 }} aria-busy="true" aria-label="Loading report">
      <Skeleton variant="text" width={120} />
      <Skeleton variant="rounded" height={42} width={300} sx={{ mb: 4 }} />
      <Skeleton variant="rounded" height={36} sx={{ maxWidth: 620, mb: 3 }} />
      <Skeleton variant="rounded" height={420} sx={{ borderRadius: "14px" }} />
    </Box>
  );
}

export default function ReportPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  return (
    <Suspense fallback={<Skel />}>
      <Report params={params} searchParams={searchParams} />
    </Suspense>
  );
}
