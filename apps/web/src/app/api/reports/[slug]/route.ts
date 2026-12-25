import { connection } from "next/server";
import { inclusiveDhakaDates } from "@/components/dashboard/range";
import { prisma } from "@/lib/db";
import { assertPermission, getSessionUser, UnauthorizedError } from "@/lib/rbac/guard";
import { toHttpError } from "@/server/http";
import { genericFilename } from "@/server/reports/export/columns";
import { reportToCsv } from "@/server/reports/export/csv";
import { reportToPdf } from "@/server/reports/export/pdf";
import { reportToXlsx } from "@/server/reports/export/xlsx";
import { getReport, MAX_PDF_ROWS, tooManyPdfRowsMessage } from "@/server/reports/framework";
import { parseReportParams } from "@/server/reports/params";
import "@/server/reports/registry";

// pdfkit / exceljs need Node APIs; Node is the default route runtime.

const FORMATS = ["json", "csv", "xlsx", "pdf"] as const;
type Format = (typeof FORMATS)[number];

const CONTENT_TYPES: Record<Exclude<Format, "json">, string> = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
};

/**
 * GET /api/reports/<slug>?preset=…|preset=custom&from&to (≤ 366 days)
 *   &q=&sort=&dir=&page=&pageSize=25|50|100|all&<filters>&format=json|csv|xlsx|pdf
 * Any registered report. The proxy skips /api, so the session and the
 * definition's permission are checked here (401 → 404 unknown → 403); the
 * report runs for the session user's branch. File formats always export every
 * row (pageSize all; more than 50 000 rows → 400 with a clear message; PDF
 * more than 5 000 → 400 suggesting CSV / Excel).
 * Static siblings (momo-sales, expenses, employee-performance) take precedence.
 */
export async function GET(request: Request, ctx: { params: Promise<{ slug: string }> }): Promise<Response> {
  await connection();
  try {
    const { slug } = await ctx.params;
    const user = await getSessionUser();
    if (!user) throw new UnauthorizedError();
    const def = getReport(slug);
    if (!def) return Response.json({ error: "Unknown report." }, { status: 404 });
    assertPermission(user, def.permission);

    const sp = new URL(request.url).searchParams;
    const format = (sp.get("format") ?? "json") as Format;
    if (!FORMATS.includes(format)) return Response.json({ error: "Unknown format." }, { status: 400 });

    const settings = await prisma.shopSettings.findUnique({
      where: { branchId: user.branchId },
      select: { weekStartDay: true },
    });
    const parsed = parseReportParams((k) => sp.get(k) ?? undefined, def, settings?.weekStartDay ?? 6, new Date(), true);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
    const params = format === "json" ? parsed.value.params : { ...parsed.value.params, page: 1, pageSize: "all" as const };

    const result = await def.run(prisma, user, params);
    const noStore = { "Cache-Control": "private, no-store" };
    if (format === "json") {
      return Response.json({ slug: def.slug, title: def.title, page: params.page, pageSize: params.pageSize, ...result }, { headers: noStore });
    }

    // PDFs draw every row: a lower cap than CSV / Excel (50 000).
    if (format === "pdf" && result.total > MAX_PDF_ROWS) return Response.json({ error: tooManyPdfRowsMessage(result.total) }, { status: 400 });

    const meta = { slug: def.slug, title: def.title, ...inclusiveDhakaDates(params.range) };
    const body: string | Buffer =
      format === "csv" ? reportToCsv(result) : format === "xlsx" ? await reportToXlsx(result, meta) : await reportToPdf(result, meta);
    return new Response(typeof body === "string" ? body : new Uint8Array(body), {
      headers: {
        ...noStore,
        "Content-Type": CONTENT_TYPES[format],
        "Content-Disposition": `attachment; filename="${genericFilename(meta, format)}"`,
      },
    });
  } catch (e) {
    return toHttpError(e);
  }
}
