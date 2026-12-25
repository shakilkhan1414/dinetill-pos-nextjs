import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findOrphans, referencedKeys, REFERENCE_QUERIES } from "../../../../scripts/maintenance/cleanup-uploads.mjs";

const DAY = 86_400_000;
let root = "";
const NOW = Date.now();

function put(rel: string, ageDays: number) {
  const f = path.join(root, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, "x");
  const t = new Date(NOW - ageDays * DAY);
  fs.utimesSync(f, t, t);
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "uploads-clean-"));
  put("products/used.png", 30);
  put("products/orphan-old.png", 30);
  put("products/orphan-new.png", 1);
  put("receipts/r-old.pdf", 10);
  put("categories/c-used.png", 40);
  put("elsewhere/stranger.png", 99); // not a known kind folder
  fs.mkdirSync(path.join(root, "products/subdir"));
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("cleanup-uploads", () => {
  const refs = referencedKeys(["/media/products/used.png", "/media/categories/c-used.png", null, "https://x/y.png"]);
  it("reads /media URLs only", () => {
    expect([...refs].sort()).toEqual(["categories/c-used.png", "products/used.png"]);
  });
  it("lists unreferenced files older than the minimum age, nothing else", () => {
    const keys = findOrphans(root, refs, { now: NOW }).map((o: { key: string }) => o.key).sort();
    expect(keys).toEqual(["products/orphan-old.png", "receipts/r-old.pdf"]);
  });
  it("a lower age limit includes the recent one; the dry-run listing deletes nothing", () => {
    const keys = findOrphans(root, refs, { now: NOW, minAgeDays: 0 }).map((o: { key: string }) => o.key);
    expect(keys).toContain("products/orphan-new.png");
    expect(fs.existsSync(path.join(root, "products/orphan-old.png"))).toBe(true);
  });
  it("covers every table that stores an upload URL", () => {
    const sql = REFERENCE_QUERIES.join(" ");
    for (const t of ["Category", "Product", "Expense"]) expect(sql).toContain(`FROM ${t} `);
  });
});
