import { readFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/rbac/guard";
import { toHttpError } from "@/server/http";
import { PRIVATE_MEDIA_KINDS, resolveMediaPath, resolveMediaRealPath } from "@/server/uploads";

// Product, category and shop logo images are public on purpose (shown on the POS and the login-free shell). Expense receipts are private: expenses.manage, and only
// for a receipt attached to an expense of the user's own branch.
const TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
};

export async function GET(_req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path: segments } = await ctx.params;
  const file = resolveMediaPath(segments);
  const ext = file ? path.extname(file).toLowerCase() : "";
  const type = file ? TYPES[ext] : undefined;
  if (!file || !type) return new Response("Not found", { status: 404 });
  const isPrivate = PRIVATE_MEDIA_KINDS.includes(segments[0]);
  // PDFs are only ever stored as receipts.
  if (ext === ".pdf" && !isPrivate) return new Response("Not found", { status: 404 });
  if (isPrivate) {
    try {
      const user = await requirePermission("expenses.manage");
      // Deleted expenses included (their receipts stay viewable); any other branch → 404.
      const owner = await prisma.expense.findFirst({
        where: { attachment: `/media/${segments[0]}/${segments[1]}` },
        select: { branchId: true },
      });
      if (!owner || owner.branchId !== user.branchId) return new Response("Not found", { status: 404 });
    } catch (e) {
      return toHttpError(e);
    }
  }
  try {
    // Symlink/junction containment: read only what really lives inside the upload root.
    const real = await resolveMediaRealPath(segments);
    if (!real) return new Response("Not found", { status: 404 });
    const body = await readFile(real);
    return new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": type,
        "Cache-Control": isPrivate ? "private, no-store" : "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        // Images (public and private) load nothing and run nothing, even if opened directly.
        // PDFs are NOT sandboxed: a CSP `sandbox` stops the browser's built-in PDF viewer. A PDF
        // served as application/pdf with `nosniff` cannot execute as HTML on our origin.
        ...(type === "application/pdf" ? {} : { "Content-Security-Policy": "default-src 'none'; sandbox" }),
        ...(isPrivate ? { "Content-Disposition": `inline; filename="${path.basename(file)}"` } : {}),
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
