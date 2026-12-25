import type { Metadata } from "next";
import { Suspense } from "react";
import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import Link from "next/link";
import PageHeader from "@/components/admin/PageHeader";
import { requirePageUser } from "@/lib/rbac/page";
import { listReports, type ReportGroup } from "@/server/reports/framework";
import "@/server/reports/registry";

export const metadata: Metadata = { title: "Reports · Momobucks POS" };

const GROUPS: ReportGroup[] = ["Sales", "Operations", "Finance"];

/** Reports with a richer dedicated page than the generic table. */
const HREF_OVERRIDES: Record<string, string> = { "momo-pieces": "/admin/reports/momo-sales" };

async function Reports() {
  const user = await requirePageUser("reports.sales", "/admin/reports");
  const reports = listReports(user);
  return (
    <Box sx={{ maxWidth: 1100 }}>
      <PageHeader
        overline="Reports"
        title="Reports"
        description="Sales, operations and finance reports for this branch, in Dhaka time. Every report exports to Excel, CSV and PDF."
      />
      {reports.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 4, textAlign: "center" }}>
          <Typography sx={{ fontWeight: 700 }}>No reports available</Typography>
          <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
            Your role has no report permissions. Ask the owner if you need access.
          </Typography>
        </Paper>
      ) : null}
      {GROUPS.map((group) => {
        const items = reports.filter((r) => r.group === group);
        if (items.length === 0) return null;
        return (
          <Box component="section" key={group} aria-labelledby={`reports-${group}`} sx={{ mb: 4 }}>
            <Typography
              id={`reports-${group}`}
              component="h2"
              variant="overline"
              sx={{ display: "block", color: "text.secondary", mb: 1.25, lineHeight: 1.6 }}
            >
              {group}
            </Typography>
            <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", md: "repeat(3, 1fr)" } }}>
              {items.map((r) => (
                // Link wraps the card: a function `component` prop cannot cross the server → client boundary.
                <Link
                  key={r.slug}
                  href={HREF_OVERRIDES[r.slug] ?? `/admin/reports/${r.slug}`}
                  className="report-card"
                  style={{ textDecoration: "none", color: "inherit", display: "block", borderRadius: 14 }}
                >
                  <Paper
                    variant="outlined"
                    sx={{
                      p: 2.5,
                      height: "100%",
                      ".report-card:hover > &, .report-card:focus-visible > &": { borderColor: "primary.main" },
                    }}
                  >
                    <Typography component="h3" sx={{ fontWeight: 700, fontSize: 17 }}>
                      {r.title}
                    </Typography>
                    <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
                      {r.description}
                    </Typography>
                  </Paper>
                </Link>
              ))}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

export default function ReportsPage() {
  return (
    <Suspense fallback={<Skeleton variant="rounded" height={200} sx={{ maxWidth: 1100 }} />}>
      <Reports />
    </Suspense>
  );
}
