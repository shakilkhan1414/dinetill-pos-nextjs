#!/usr/bin/env node
/**
 * Orphaned upload cleanup: lists files in the upload folder that no database
 * row refers to (Category.image, Product.image,
 * Expense.attachment, Purchase.attachment). A failed save or a replaced image
 * can leave such files behind.
 *
 *   node scripts/maintenance/cleanup-uploads.mjs            dry run: only lists
 *   node scripts/maintenance/cleanup-uploads.mjs --apply    deletes the listed files
 *   --min-age-days <n>   only files older than n days count (default 7; a file
 *                        uploaded a moment ago may not be saved to its row yet)
 *   --env <path>         env file with DATABASE_URL / UPLOAD_DIR (default apps/web/.env)
 *
 * Only regular files directly inside the known kind folders
 * (categories, products, receipts) are considered; symbolic links and
 * everything else are left alone. Exit code 0 = ok, 1 = failure.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const KINDS = ["categories", "products", "receipts"];
export const DEFAULT_MIN_AGE_DAYS = 7;

/** Queries whose rows hold `/media/<kind>/<file>` URLs. */
export const REFERENCE_QUERIES = [
  "SELECT image AS url FROM Category WHERE image IS NOT NULL",
  "SELECT image AS url FROM Product WHERE image IS NOT NULL",
  "SELECT attachment AS url FROM Expense WHERE attachment IS NOT NULL",
];

/** Normalises referenced URLs to `<kind>/<file>` keys. */
export function referencedKeys(urls) {
  const keys = new Set();
  for (const u of urls) {
    if (typeof u === "string" && u.startsWith("/media/")) keys.add(u.slice("/media/".length));
  }
  return keys;
}

/**
 * Files below `root` (kind folders only) that are not in `referenced` and are
 * older than `minAgeDays`. Returns [{ key, file, size, ageDays }].
 */
export function findOrphans(root, referenced, { minAgeDays = DEFAULT_MIN_AGE_DAYS, now = Date.now() } = {}) {
  const out = [];
  for (const kind of KINDS) {
    const dir = path.join(root, kind);
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.isFile()) continue; // symlinks, folders: never touched
      const key = `${kind}/${e.name}`;
      if (referenced.has(key)) continue;
      const file = path.join(dir, e.name);
      const st = fs.statSync(file);
      const ageDays = (now - st.mtimeMs) / 86_400_000;
      if (ageDays < minAgeDays) continue;
      out.push({ key, file, size: st.size, ageDays });
    }
  }
  return out;
}

function parseEnv(file) {
  const env = {};
  if (!fs.existsSync(file)) return env;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let v = m[2];
    const q = v.match(/^(["'])(.*?)\1/);
    v = q ? q[2] : v.replace(/\s+#.*$/, "");
    env[m[1]] = v;
  }
  return env;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const minAgeDays = Number(opt("--min-age-days", DEFAULT_MIN_AGE_DAYS));
  if (!Number.isFinite(minAgeDays) || minAgeDays < 0) throw new Error("--min-age-days must be a number >= 0");
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const appDir = path.join(repo, "apps/web");
  const env = { ...parseEnv(path.resolve(opt("--env", path.join(appDir, ".env")))), ...process.env };
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is not set (and not in the env file)");
  const root = path.resolve(appDir, env.UPLOAD_DIR || "storage/uploads");
  if (!fs.existsSync(root)) {
    console.log(`No upload folder at ${root}; nothing to do.`);
    return;
  }

  const mariadb = await import("mariadb");
  const conn = await (mariadb.default ?? mariadb).createConnection(env.DATABASE_URL.replace(/^mysql:/, "mariadb:"));
  const urls = [];
  try {
    for (const sql of REFERENCE_QUERIES) for (const r of await conn.query(sql)) urls.push(r.url);
  } finally {
    await conn.end();
  }

  const orphans = findOrphans(root, referencedKeys(urls), { minAgeDays });
  const bytes = orphans.reduce((n, o) => n + o.size, 0);
  console.log(`${apply ? "DELETING" : "DRY RUN:"} ${orphans.length} unreferenced file(s) older than ${minAgeDays} day(s) in ${root} (${bytes} bytes)`);
  for (const o of orphans) {
    console.log(`  ${o.key}  ${o.size} bytes  ${Math.floor(o.ageDays)} days old`);
    if (apply) fs.unlinkSync(o.file);
  }
  if (!apply && orphans.length) console.log("Nothing was deleted. Re-run with --apply to delete these files.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`cleanup-uploads failed: ${e.message}`);
    process.exit(1);
  });
}
