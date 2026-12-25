import { connection } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/rbac/guard";
import { toHttpError } from "@/server/http";
import { sessionPdfFilename, sessionToPdf } from "@/server/register/pdf";
import { getSessionReport } from "@/server/register/report";

// pdfkit needs Node APIs (fs, streams, Buffer); Node is the default route runtime.

/**
 * GET /api/register/<id>/pdf — the cash closing report of one day as a PDF download.
 * The proxy skips /api, so the permission (register.manage, like the old print page)
 * is checked here; the report is scoped to the user's branch.
 */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  await connection();
  try {
    const user = await requirePermission("register.manage");
    const { id: raw } = await ctx.params;
    const id = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "Day not found." }, { status: 404 });
    const report = await getSessionReport(prisma, user, id);
    const body = await sessionToPdf(report);
    return new Response(new Uint8Array(body), {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${sessionPdfFilename(report)}"`,
      },
    });
  } catch (e) {
    return toHttpError(e);
  }
}
