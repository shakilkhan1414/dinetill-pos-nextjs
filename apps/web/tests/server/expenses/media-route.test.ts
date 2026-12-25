import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ForbiddenError, UnauthorizedError } from "@/lib/rbac/check";

const mocks = vi.hoisted(() => ({ requirePermission: vi.fn(), findFirst: vi.fn() }));
vi.mock("@/lib/rbac/guard", () => ({ requirePermission: mocks.requirePermission }));
vi.mock("@/lib/db", () => ({ prisma: { expense: { findFirst: mocks.findFirst } } }));

let dir: string;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "media-"));
  process.env.UPLOAD_DIR = dir;
  fs.mkdirSync(path.join(dir, "receipts"));
  fs.mkdirSync(path.join(dir, "products"));
  fs.writeFileSync(path.join(dir, "receipts", "r1.pdf"), "%PDF-1.7\n");
  fs.writeFileSync(path.join(dir, "receipts", "r2.png"), "png");
  fs.writeFileSync(path.join(dir, "products", "p.png"), "png");
  fs.writeFileSync(path.join(dir, "products", "sneaky.pdf"), "%PDF-1.7\n");
});
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.UPLOAD_DIR;
});
beforeEach(() => {
  mocks.requirePermission.mockReset().mockResolvedValue({ id: 1, branchId: 1 });
  mocks.findFirst.mockReset().mockResolvedValue({ branchId: 1 });
});

const { GET } = await import("@/app/media/[...path]/route");
const get = (...segments: string[]) =>
  GET(new Request(`http://localhost/media/${segments.join("/")}`), { params: Promise.resolve({ path: segments }) });

describe("GET /media/receipts/*", () => {
  it("serves a PDF receipt inline with application/pdf + nosniff, private", async () => {
    const res = await get("receipts", "r1.pdf");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Disposition")).toBe('inline; filename="r1.pdf"');
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    // No CSP sandbox on PDFs: it would break the browser's built-in PDF viewer.
    expect(res.headers.get("Content-Security-Policy")).toBeNull();
    expect(mocks.findFirst).toHaveBeenCalledWith({ where: { attachment: "/media/receipts/r1.pdf" }, select: { branchId: true } });
    expect(mocks.requirePermission).toHaveBeenCalledWith("expenses.manage");
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("%PDF-1.7\n");
  });
  it("serves an image receipt", async () => {
    const res = await get("receipts", "r2.png");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    // Receipt images stay sandboxed.
    expect(res.headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
  });
  it("401 signed out, 403 without expenses.manage", async () => {
    mocks.requirePermission.mockRejectedValueOnce(new UnauthorizedError());
    expect((await get("receipts", "r1.pdf")).status).toBe(401);
    mocks.requirePermission.mockRejectedValueOnce(new ForbiddenError());
    expect((await get("receipts", "r1.pdf")).status).toBe(403);
  });
  it("404 when no expense of the user's branch owns the receipt", async () => {
    mocks.findFirst.mockResolvedValueOnce({ branchId: 2 });
    expect((await get("receipts", "r1.pdf")).status).toBe(404);
    mocks.findFirst.mockResolvedValueOnce(null);
    expect((await get("receipts", "r1.pdf")).status).toBe(404);
  });
  it("404 for traversal, unknown files and other extensions", async () => {
    expect((await get("receipts", "..", "products", "p.png")).status).toBe(404);
    expect((await get("receipts", "missing.pdf")).status).toBe(404);
    expect((await get("receipts", "x.html")).status).toBe(404);
  });
});

describe("GET /media/products/*", () => {
  it("public images need no session and stay cacheable", async () => {
    const res = await get("products", "p.png");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("public");
    expect(mocks.requirePermission).not.toHaveBeenCalled();
    expect(res.headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
  });
  it("never serves a PDF outside receipts", async () => {
    expect((await get("products", "sneaky.pdf")).status).toBe(404);
  });
});

describe("symbolic links out of the upload root", () => {
  let outside: string;
  let linked = false;
  beforeAll(() => {
    outside = fs.mkdtempSync(path.join(os.tmpdir(), "media-outside-"));
    fs.writeFileSync(path.join(outside, "secret.png"), "secret");
    try {
      fs.symlinkSync(path.join(outside, "secret.png"), path.join(dir, "products", "link.png"), "file");
      linked = true;
    } catch {
      // Windows without symlink rights: nothing to test.
    }
  });
  afterAll(() => fs.rmSync(outside, { recursive: true, force: true }));
  it("404 for a link that points outside; real files still served", async () => {
    if (!linked) return;
    expect((await get("products", "link.png")).status).toBe(404);
    expect((await get("products", "p.png")).status).toBe(200);
  });
});
