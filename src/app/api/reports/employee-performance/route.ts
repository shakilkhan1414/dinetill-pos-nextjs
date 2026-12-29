import { connection } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/rbac/guard";
import { inclusiveDhakaDates } from "@/components/dashboard/range";
import { parseRangeParams } from "@/server/analytics/dashboard";
import { getEmployeePerformance, performanceCsv } from "@/server/employees/performance";
import { toHttpError } from "@/server/http";

/**
 * GET /api/reports/employee-performance?preset=today|…|custom&from=&to=&format=json|csv
 * Needs employees.manage (the proxy skips /api, so it is checked here). The cash
 * difference column is only included for users with reports.financial.
 */
export async function GET(request: Request): Promise<Response> {
  await connection();
  try {
    const user = await requirePermission("employees.manage");
    const sp = new URL(request.url).searchParams;
    const format = sp.get("format") ?? "json";
    if (format !== "json" && format !== "csv") return Response.json({ error: "Unknown format." }, { status: 400 });
    const settings = await prisma.shopSettings.findUnique({ where: { branchId: user.branchId }, select: { weekStartDay: true } });
    const params = { preset: sp.get("preset") ?? undefined, from: sp.get("from") ?? undefined, to: sp.get("to") ?? undefined };
    const parsed = parseRangeParams(params, new Date(), settings?.weekStartDay ?? 6);
    if (params.preset === "custom" && parsed.preset !== "custom") {
      return Response.json({ error: "Invalid date range (YYYY-MM-DD, from ≤ to, at most 366 days)." }, { status: 400 });
    }
    if (params.preset !== undefined && parsed.preset !== params.preset) {
      return Response.json({ error: "Unknown date preset." }, { status: 400 });
    }
    if (params.preset !== "custom" && (params.from !== undefined || params.to !== undefined)) {
      return Response.json({ error: "Use preset=custom with from/to." }, { status: 400 });
    }
    const data = await getEmployeePerformance(prisma, user, parsed.range);
    const noStore = { "Cache-Control": "private, no-store" };
    if (format === "json") return Response.json(data, { headers: noStore });
    const { from, to } = inclusiveDhakaDates(parsed.range);
    return new Response(performanceCsv(data), {
      headers: {
        ...noStore,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="employee-performance-${from}_${to}.csv"`,
      },
    });
  } catch (e) {
    return toHttpError(e);
  }
}
