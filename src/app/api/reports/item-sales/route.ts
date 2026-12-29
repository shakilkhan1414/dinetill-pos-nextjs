import { connection } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/rbac/guard";
import { parseRangeParams } from "@/server/analytics/dashboard";
import { toHttpError } from "@/server/http";
import { getItemSalesReport, reportFilename } from "@/server/reports/item-sales";
import { toCsv } from "@/server/reports/export/csv";
import { toPdf } from "@/server/reports/export/pdf";
import { toXlsx } from "@/server/reports/export/xlsx";

// pdfkit / exceljs need Node APIs (fs, streams, Buffer). Node is the default
// route runtime; `export const runtime` is rejected under cacheComponents.

const FORMATS = ["json", "csv", "xlsx", "pdf"] as const;
type Format = (typeof FORMATS)[number];

const CONTENT_TYPES: Record<Exclude<Format, "json">, string> = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
};

/**
 * GET /api/reports/item-sales?preset=today|yesterday|this_week|this_month|last_month
 *   | preset=custom&from=YYYY-MM-DD&to=YYYY-MM-DD (≤ 366 days) &format=json|csv|xlsx|pdf
 * The proxy skips /api, so the permission check (reports.sales) happens here;
 * the report is always scoped to the session user's branch.
 */
export async function GET(request: Request): Promise<Response> {
  // Always per-request (never prerendered); outside the try so the prerender
  // bail-out is not swallowed by toHttpError.
  await connection();
  try {
    const user = await requirePermission("reports.sales");
    const sp = new URL(request.url).searchParams;
    const format = (sp.get("format") ?? "json") as Format;
    if (!FORMATS.includes(format)) return Response.json({ error: "Unknown format." }, { status: 400 });

    const settings = await prisma.shopSettings.findUnique({
      where: { branchId: user.branchId },
      select: { weekStartDay: true },
    });
    const params = {
      preset: sp.get("preset") ?? undefined,
      from: sp.get("from") ?? undefined,
      to: sp.get("to") ?? undefined,
    };
    const parsed = parseRangeParams(params, new Date(), settings?.weekStartDay ?? 6);
    // parseRangeParams falls back to "today" on anything it cannot use; an
    // export must not silently do that. No preset (and no from/to) = today.
    if (params.preset === "custom" && parsed.preset !== "custom") {
      return Response.json({ error: "Invalid date range (YYYY-MM-DD, from ≤ to, at most 366 days)." }, { status: 400 });
    }
    if (params.preset !== undefined && parsed.preset !== params.preset) {
      return Response.json({ error: "Unknown date preset." }, { status: 400 });
    }
    if (params.preset !== "custom" && (params.from !== undefined || params.to !== undefined)) {
      return Response.json({ error: "Use preset=custom with from/to." }, { status: 400 });
    }

    const report = await getItemSalesReport(prisma, user, parsed.range);
    const noStore = { "Cache-Control": "private, no-store" };
    if (format === "json") return Response.json(report, { headers: noStore });

    const body: string | Buffer =
      format === "csv" ? toCsv(report) : format === "xlsx" ? await toXlsx(report) : await toPdf(report);
    return new Response(typeof body === "string" ? body : new Uint8Array(body), {
      headers: {
        ...noStore,
        "Content-Type": CONTENT_TYPES[format],
        "Content-Disposition": `attachment; filename="${reportFilename(report, format)}"`,
      },
    });
  } catch (e) {
    return toHttpError(e);
  }
}
