import type { Metadata } from "next";
import { Suspense } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { BarChart3 } from "lucide-react";
import PageHeader from "@/components/admin/PageHeader";
import { requirePageUser } from "@/lib/rbac/page";
import { listReports, type ReportGroup } from "@/server/reports/framework";
import PageSkeleton from "@/components/admin/PageSkeleton";
import EmptyState from "@/components/ui/EmptyState";
import Panel from "@/components/ui/Panel";
import ReportCard from "./ReportCard";
import "@/server/reports/registry";

export const metadata: Metadata = { title: "Reports" };

const GROUPS: ReportGroup[] = ["Sales", "Operations", "Finance"];

/** Reports with a richer dedicated page than the generic table. */
const HREF_OVERRIDES: Record<string, string> = { "item-pieces": "/admin/reports/item-sales" };

async function Reports() {
  const user = await requirePageUser("reports.sales", "/admin/reports");
  const reports = listReports(user);
  return (
    <>
      <PageHeader
        title="Reports"
        description="Open a report, pick the dates, and download it as Excel, CSV or PDF."
      />
      {reports.length === 0 ? (
        <Panel>
          <EmptyState icon={<BarChart3 size={24} />} title="No reports available" hint="Your role has no report permissions. Ask the owner if you need access." />
        </Panel>
      ) : null}
      {GROUPS.map((group) => {
        const items = reports.filter((r) => r.group === group);
        if (items.length === 0) return null;
        return (
          <Box component="section" key={group} aria-labelledby={`reports-${group}`} sx={{ mb: 4 }}>
            <Typography
              id={`reports-${group}`}
              component="h2"
              sx={{ mb: 1.25, fontSize: 16.5, fontWeight: 700 }}
            >
              {group}
            </Typography>
            <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: "repeat(auto-fill, minmax(min(280px, 100%), 1fr))" }}>
              {items.map((r) => (
                <ReportCard key={r.slug} href={HREF_OVERRIDES[r.slug] ?? `/admin/reports/${r.slug}`} title={r.title} description={r.description} />
              ))}
            </Box>
          </Box>
        );
      })}
    </>
  );
}

export default function ReportsPage() {
  return (
    <Suspense fallback={<PageSkeleton label="reports" rows={6} rowHeight={92} />}>
      <Reports />
    </Suspense>
  );
}
