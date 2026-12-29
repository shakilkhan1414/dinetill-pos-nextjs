import { connection } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/rbac/guard";
import { exportExpensesCsv } from "@/server/expenses/expenses";
import { filterFromUrl, parseExpensesUrl } from "@/server/expenses/schemas";
import { toHttpError } from "@/server/http";

/**
 * GET /api/reports/expenses?format=csv&q=&category=&method=&from=&to= — the
 * Expenses page's current view (same URL params, paging ignored) as CSV.
 * The proxy skips /api, so expenses.manage is checked here; always scoped to
 * the session user's branch. Text cells go through the formula-safe writer.
 */
export async function GET(request: Request): Promise<Response> {
  await connection();
  try {
    const user = await requirePermission("expenses.manage");
    const url = new URL(request.url);
    const format = url.searchParams.get("format") ?? "csv";
    if (format !== "csv") return Response.json({ error: "Unknown format." }, { status: 400 });
    const state = parseExpensesUrl(Object.fromEntries(url.searchParams));
    const { csv, truncated } = await exportExpensesCsv(prisma, user, filterFromUrl(state));
    const span = state.from || state.to ? `${state.from ?? "start"}_${state.to ?? "today"}` : "all";
    return new Response(csv, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="expenses-${span}.csv"`,
        ...(truncated ? { "X-Export-Truncated": "true" } : {}),
      },
    });
  } catch (e) {
    return toHttpError(e);
  }
}
