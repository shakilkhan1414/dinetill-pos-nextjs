import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let dir: string;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "uploads-"));
  process.env.UPLOAD_DIR = dir;
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
const file = (bytes: number[] | Uint8Array, name: string, type = "image/png") =>
  new File([new Uint8Array(bytes)], name, { type });

describe("saveImage", () => {
  it("rejects html disguised as png", async () => {
    const { saveImage } = await import("@/server/uploads");
    const f = new File(["<html><script>alert(1)</script></html>"], "x.png", { type: "image/png" });
    await expect(saveImage(f, "products")).rejects.toMatchObject({
      message: "Image must be JPG, PNG or WebP under 2 MB",
      field: "image",
    });
  });
  it("accepts a PNG and writes it", async () => {
    const { saveImage } = await import("@/server/uploads");
    const url = await saveImage(file(PNG, "a.png"), "products");
    expect(url).toMatch(/^\/media\/products\/[0-9a-f-]{36}\.png$/);
    expect(fs.existsSync(path.join(dir, "products", path.basename(url)))).toBe(true);
  });
  it("detects jpeg and webp", async () => {
    const { saveImage } = await import("@/server/uploads");
    const jpg = await saveImage(file([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0], "a.png"), "categories");
    expect(jpg).toMatch(/\.jpg$/);
    const webp = await saveImage(
      file([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50], "a.jpg"),
      "categories",
    );
    expect(webp).toMatch(/\.webp$/);
  });
  it("rejects > 2 MB, accepts exactly 2 MB", async () => {
    const { saveImage } = await import("@/server/uploads");
    const mk = (n: number) => {
      const b = new Uint8Array(n);
      b.set(PNG);
      return file(b, "big.png");
    };
    await expect(saveImage(mk(2 * 1024 * 1024 + 1), "products")).rejects.toMatchObject({ field: "image" });
    await expect(saveImage(mk(2 * 1024 * 1024), "products")).resolves.toMatch(/\.png$/);
  });
  it("rejects empty file", async () => {
    const { saveImage } = await import("@/server/uploads");
    await expect(saveImage(file([], "e.png"), "products")).rejects.toMatchObject({ field: "image" });
  });
});

describe("resolveMediaPath", () => {
  it("blocks traversal and odd segments", async () => {
    const { resolveMediaPath } = await import("@/server/uploads");
    expect(resolveMediaPath(["..", "..", ".env"])).toBeNull();
    expect(resolveMediaPath(["products", ".hidden"])).toBeNull();
    expect(resolveMediaPath(["products", "..\\x.png"])).toBeNull();
    expect(resolveMediaPath(["/etc", "passwd"])).toBeNull();
    expect(resolveMediaPath(["C:", "x"])).toBeNull();
    expect(resolveMediaPath(["products", "a%2f..%2fb"])).toBeNull();
    expect(resolveMediaPath([])).toBeNull();
    expect(resolveMediaPath(["secrets", "a.png"])).toBeNull();
  });
  it("resolves a valid path inside the root", async () => {
    const { resolveMediaPath } = await import("@/server/uploads");
    const p = resolveMediaPath(["products", "a.png"]);
    expect(p).toBe(path.join(path.resolve(dir), "products", "a.png"));
  });
});

describe("default root", () => {
  it("ends with storage/uploads", async () => {
    delete process.env.UPLOAD_DIR;
    const { resolveMediaPath } = await import("@/server/uploads");
    expect(resolveMediaPath(["products", "a.png"])?.replaceAll("\\", "/")).toMatch(/storage\/uploads\/products\/a\.png$/);
    process.env.UPLOAD_DIR = dir;
  });
});

const PDF = [...Buffer.from("%PDF-1.7\n%âãÏÓ\n1 0 obj\n<<>>\nendobj\n", "latin1")];

describe("saveReceipt", () => {
  it("accepts a PDF (by magic bytes) and writes it under receipts/", async () => {
    const { saveReceipt } = await import("@/server/uploads");
    const url = await saveReceipt(file(PDF, "bill.pdf", "application/pdf"));
    expect(url).toMatch(/^\/media\/receipts\/[0-9a-f-]{36}\.pdf$/);
    expect(fs.readFileSync(path.join(dir, "receipts", path.basename(url))).subarray(0, 5).toString()).toBe("%PDF-");
  });
  it("accepts images too", async () => {
    const { saveReceipt } = await import("@/server/uploads");
    await expect(saveReceipt(file(PNG, "r.png"))).resolves.toMatch(/^\/media\/receipts\/.+\.png$/);
  });
  it("rejects HTML named .pdf", async () => {
    const { saveReceipt, BAD_RECEIPT } = await import("@/server/uploads");
    const f = new File(["<html><script>alert(1)</script></html>"], "x.pdf", { type: "application/pdf" });
    await expect(saveReceipt(f)).rejects.toMatchObject({ message: BAD_RECEIPT, field: "attachment" });
  });
  it("rejects 5 MB + 1, accepts exactly 5 MB", async () => {
    const { saveReceipt } = await import("@/server/uploads");
    const mk = (n: number) => {
      const b = new Uint8Array(n);
      b.set(PDF);
      return file(b, "big.pdf", "application/pdf");
    };
    await expect(saveReceipt(mk(5 * 1024 * 1024 + 1))).rejects.toMatchObject({ field: "attachment" });
    await expect(saveReceipt(mk(5 * 1024 * 1024))).resolves.toMatch(/\.pdf$/);
  });
  it("rejects an empty file", async () => {
    const { saveReceipt } = await import("@/server/uploads");
    await expect(saveReceipt(file([], "e.pdf", "application/pdf"))).rejects.toMatchObject({ field: "attachment" });
  });
  it("resolveMediaPath allows receipts and still blocks traversal there", async () => {
    const { resolveMediaPath } = await import("@/server/uploads");
    expect(resolveMediaPath(["receipts", "a.pdf"])).toBe(path.join(path.resolve(dir), "receipts", "a.pdf"));
    expect(resolveMediaPath(["receipts", "..", "x"])).toBeNull();
    expect(resolveMediaPath(["receipts", "..\\..\\.env"])).toBeNull();
    expect(resolveMediaPath(["receipts", ".htaccess"])).toBeNull();
  });
  it("removeMediaFile deletes a stored receipt and ignores foreign URLs", async () => {
    const { saveReceipt, removeMediaFile } = await import("@/server/uploads");
    const url = await saveReceipt(file(PDF, "bill.pdf", "application/pdf"));
    const full = path.join(dir, "receipts", path.basename(url));
    await removeMediaFile("https://evil.example/media/receipts/x.pdf");
    await removeMediaFile("/media/../../.env");
    expect(fs.existsSync(full)).toBe(true);
    await removeMediaFile(url);
    expect(fs.existsSync(full)).toBe(false);
  });
});
